/**
 * Puts the readings of a picture together: which shapes are boundaries, where the lines run, and the
 * diagram that lays them exactly over their place in the picture. Pure module (no DOM).
 */
import { components, diff, eraseRect, hex, inkMask, pixel, textBlocks, INK_DIFF, type Raster, type Rect, type Rgb } from './image-raster.ts';
import { findShapes, type FoundShape } from './image-shapes.ts';
import { eraseItems, findLines, type FoundLine, type LineItem } from './image-lines.ts';
import { emptyDiagram, newId, reparentAll, type Diagram, type DiagramEdge, type DiagramNode, type Side } from './model.ts';
import { LINE_WIDTHS, setDash } from './line-style.ts';
import { isFlatDrawing, findFlatRects, readFlat, type Flat, type FlatLine } from './image-flat.ts';

export interface FoundIcon {
  /** The whole icon tile, in picture pixels. */
  rect: Rect;
  id: string;
  name: string;
}

export interface Structure {
  icons: FoundIcon[];
  shapes: Array<FoundShape & { boundary: boolean }>;
  /** Items the lines refer to: the icons first, then the shapes. */
  lines: FoundLine[];
  /** Where lettering was seen, for keeping it away from icons' line ends and from the report. */
  captions: Array<Rect | undefined>;
  textSeen: number;
  /** Set when the picture was read as a flat drawing (image-flat.ts); shapes and lines above are then empty. */
  flat?: Flat;
}

const centreIn = (inner: Rect, outer: Rect) => {
  const x = inner.x + inner.w / 2, y = inner.y + inner.h / 2;
  return x >= outer.x && x <= outer.x + outer.w && y >= outer.y && y <= outer.y + outer.h;
};

/** The lines of lettering directly under an icon. */
function captionOf(icon: Rect, blocks: Rect[]): Rect | undefined {
  const cx = icon.x + icon.w / 2;
  let caption: Rect | undefined;
  let bottom = icon.y + icon.h;
  for (const b of [...blocks].sort((p, q) => p.y - q.y)) {
    if (b.y < bottom - 4 || b.y > bottom + Math.max(14, Math.min(40, icon.h * 0.45))) continue;
    if (Math.abs(b.x + b.w / 2 - cx) > Math.max(icon.w * 0.6, b.w * 0.25)) continue;
    const x = Math.min(b.x, caption?.x ?? b.x);
    const right = Math.max(b.x + b.w, caption ? caption.x + caption.w : 0);
    const y = caption?.y ?? b.y;
    bottom = b.y + b.h;
    caption = { x, y, w: right - x, h: bottom - y };
  }
  return caption;
}

export function readStructure(r: Raster, bg: Rgb, found: FoundIcon[]): Structure {
  const ink = inkMask(r, bg);
  if (!found.length) {
    const rects = findFlatRects(r, bg, ink);
    if (isFlatDrawing(rects, bg)) return { icons: [], shapes: [], lines: [], captions: [], textSeen: 0, flat: readFlat(r, bg, rects) };
  }
  const all = findShapes(r, bg, ink);
  // A boundary's corner badge is not a resource.
  const icons = found.filter(
    (i) => !all.some((s) => (s.kind === 'rect' || s.kind === 'rounded') && s.w > i.rect.w * 2.5 && s.h > i.rect.h * 1.5 && Math.abs(i.rect.x - s.x) <= 9 && Math.abs(i.rect.y - s.y) <= 9),
  );
  // An icon's own square and artwork are not shapes.
  const plain = all.filter((s) => !icons.some((i) => centreIn(s, i.rect) && s.w * s.h <= 2 * i.rect.w * i.rect.h));
  const shapes = plain.map((s) => {
    const holds = (o: Rect) => o.w * o.h < 0.8 * s.w * s.h && centreIn(o, s);
    const boundary = (s.kind === 'rect' || s.kind === 'rounded') && (icons.some((i) => holds(i.rect)) || plain.some((o) => o !== s && holds(o)));
    return { ...s, boundary };
  });

  // Inside a coloured fill, what is drawn differs from the fill rather than from the page.
  const drawn = ink.slice();
  for (const s of [...shapes].sort((a, b) => b.w * b.h - a.w * a.h)) {
    if (!s.fill || !s.boundary) continue;
    const fill = [1, 3, 5].map((i) => parseInt(s.fill!.slice(i, i + 2), 16));
    if (diff(fill, bg) <= INK_DIFF - 14) continue;
    for (let y = Math.max(0, Math.ceil(s.y)); y < Math.min(r.height, s.y + s.h); y++) {
      for (let x = Math.max(0, Math.ceil(s.x)); x < Math.min(r.width, s.x + s.w); x++) drawn[y * r.width + x] = diff(pixel(r, x, y), fill) > INK_DIFF ? 1 : 0;
    }
  }

  const items: LineItem[] = [
    ...icons.map((i): LineItem => ({ rect: i.rect, kind: 'icon', outline: 'rect', thickness: 0 })),
    ...shapes.map((s): LineItem => ({ rect: s, kind: s.boundary ? 'group' : 'box', outline: s.kind === 'ellipse' || s.kind === 'diamond' ? s.kind : 'rect', thickness: s.thickness })),
  ];
  const mask = drawn.slice();
  eraseItems(mask, r.width, r.height, items);
  const blocks = components(mask, r.width, r.height).length > 60000 ? [] : textBlocks(mask, r.width, r.height);
  const captions = icons.map((i, k) => (items[k].caption = captionOf(i.rect, blocks)));
  for (const b of blocks) eraseRect(mask, r.width, r.height, { x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 });
  const lines = findLines(mask, drawn, r.width, r.height, items);
  for (const line of lines) Object.assign(line, sampleLine(r, drawn, line.points));
  return { icons, shapes, lines, captions, textSeen: blocks.length };
}

const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];

/**
 * The colour and thickness of a traced line: the medians of the pixels across it, taken every few pixels
 * away from its ends (arrowheads) and corners.
 */
export function sampleLine(r: Raster, ink: Uint8Array, points: Array<[number, number]>): { color?: string; thickness?: number } {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < r.width && y < r.height && ink[Math.floor(y) * r.width + Math.floor(x)] === 1;
  const widths: number[] = [];
  const channels: number[][] = [[], [], []];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    const length = Math.hypot(bx - ax, by - ay);
    const [ux, uy] = [(bx - ax) / (length || 1), (by - ay) / (length || 1)];
    const from = i === 1 ? 30 : 8, to = length - (i === points.length - 1 ? 30 : 8);
    for (let t = from; t <= to; t += 3) {
      const x = ax + ux * t, y = ay + uy * t;
      // The traced path may run a pixel or two off the middle of a thick line.
      const off = [0, 1, -1, 2, -2, 3, -3].find((o) => on(x - uy * o, y + ux * o));
      if (off === undefined) continue;
      let lo = off, hi = off;
      while (hi - off < 24 && on(x - uy * (hi + 1), y + ux * (hi + 1))) hi++;
      while (off - lo < 24 && on(x - uy * (lo - 1), y + ux * (lo - 1))) lo--;
      widths.push(hi - lo + 1);
      const mid = (lo + hi) / 2;
      const rgb = pixel(r, Math.floor(x - uy * mid), Math.floor(y + ux * mid));
      rgb.forEach((v, c) => channels[c].push(v));
    }
  }
  if (widths.length < 3) return {};
  return { color: hex(channels.map(median)), thickness: median(widths) };
}

/** The soft edges of a thin dotted line make it measure wider than it is, and wash its colour out. */
function flatLook(line: FlatLine, scale: number): Pick<DiagramEdge, 'color' | 'width'> {
  const rgb = [1, 3, 5].map((i) => parseInt(line.color.slice(i, i + 2), 16));
  const size = line.thickness / scale;
  // Dots that touch or blur together measure thick, so only an unbroken line is given a weight.
  const width = !line.dash && size >= 3.5 ? LINE_WIDTHS.reduce((best, w) => (Math.abs(w - size + 1) < Math.abs(best - size + 1) ? w : best)) : undefined;
  return {
    ...(Math.max(...rgb) - Math.min(...rgb) >= 36 ? { color: line.color.toUpperCase() } : {}),
    ...(width ? { width } : {}),
  };
}

/** Only a line that clearly differs from the plain one gets a style: grey and black thin lines do not. */
function lineLook(line: FoundLine, scale: number): Pick<DiagramEdge, 'color' | 'width'> {
  const rgb = line.color ? [1, 3, 5].map((i) => parseInt(line.color!.slice(i, i + 2), 16)) : [0, 0, 0];
  const size = (line.thickness ?? 0) / scale;
  const width = size >= 2.6 ? LINE_WIDTHS.reduce((best, w) => (Math.abs(w - size) < Math.abs(best - size) ? w : best)) : undefined;
  return {
    ...(Math.max(...rgb) - Math.min(...rgb) >= 60 ? { color: line.color!.toUpperCase() } : {}),
    ...(width ? { width } : {}),
  };
}

export interface Built {
  diagram: Diagram;
  /** The traced path of each connection, in diagram units, for placing its label. */
  paths: Map<string, Array<[number, number]>>;
  /** For a flat drawing: the node of each rectangle, in the order the rectangles were found. */
  nodes?: DiagramNode[];
}

type Pt = [number, number];

/** How far a leg is from level or upright, in radians. */
const tilt = ([ax, ay]: Pt, [bx, by]: Pt) => {
  const a = Math.abs(Math.atan2(by - ay, bx - ax)) % (Math.PI / 2);
  return Math.min(a, Math.PI / 2 - a);
};
const slant = (a: Pt, b: Pt) => tilt(a, b) > 0.11 && Math.hypot(b[0] - a[0], b[1] - a[1]) > 12;

const sideTowards = ([ax, ay]: Pt, [bx, by]: Pt): Side => (Math.abs(bx - ax) >= Math.abs(by - ay) ? (bx > ax ? 'right' : 'left') : by > ay ? 'bottom' : 'top');

/** Bend points and pinned sides that make this app's router draw the traced path. */
function shapeEdge(edge: DiagramEdge, path: Pt[], from: DiagramNode | undefined, to: DiagramNode | undefined): void {
  const slanted = path.some((p, i) => i > 0 && slant(path[i - 1], p));
  const corners = path.slice(1, -1).map(([x, y]): Pt => [x, y]);
  if (!slanted) {
    // Make each leg exactly level or upright.
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = i === 1 ? path[0] : corners[i - 2];
      const next = corners[i - 1];
      if (!next) break;
      const [px, py] = path[i - 1];
      if (Math.abs(path[i][0] - px) >= Math.abs(path[i][1] - py)) next[1] = ay;
      else next[0] = ax;
    }
  }
  const centred = !!from && !!to && (Math.abs(from.x + from.w / 2 - to.x - to.w / 2) <= 6 || Math.abs(from.y + from.h / 2 - to.y - to.h / 2) <= 6);
  // A straight line that is not quite level is drawn as it is, not squared up.
  const tilted = !corners.length && path.length === 2 && tilt(path[0], path[1]) > 0.025 && Math.hypot(path[1][0] - path[0][0], path[1][1] - path[0][1]) > 40;
  if (slanted || tilted || (!corners.length && centred)) edge.route = 'straight';
  if (corners.length) edge.points = corners.map(([x, y]) => ({ x: Math.round(x), y: Math.round(y) }));
  if (edge.route !== 'straight') {
    if (from) edge.fromSide = sideTowards(path[0], path[1]);
    if (to) edge.toSide = sideTowards(path[path.length - 1], path[path.length - 2]);
  }
}

/** A flat drawing keeps its fills and thin outlines, so it looks the same with the picture removed. */
function buildFlat(flat: Flat, scale: number, name: string): Built {
  const diagram = emptyDiagram(name);
  const at = (v: number) => Math.round(v / scale);
  const nodes: DiagramNode[] = flat.rects.map((f): DiagramNode => {
    const base = { id: newId('n'), label: '', parentId: null, x: at(f.x), y: at(f.y), w: Math.max(8, at(f.w)), h: Math.max(8, at(f.h)) };
    if (f.container) return { ...base, type: 'group', style: { stroke: f.stroke, fill: f.fill, dash: '', labelColor: '#232F3E', strokeWidth: 1 } };
    return { ...base, type: 'box', box: { shape: 'rect', fill: f.fill, stroke: f.stroke, dash: '', fontColor: '#232F3E', fontSize: 12, align: 'center', valign: 'middle' } };
  });
  // The rectangles come largest first, which is the order they are drawn in.
  diagram.nodes = [...nodes];
  reparentAll(diagram);
  const paths = new Map<string, Pt[]>();
  for (const line of flat.lines) addEdge(diagram, paths, line, nodes, scale, line);
  return { diagram, paths, nodes };
}

/** The connection for a traced line, between the nodes its ends stand on. */
function addEdge(diagram: Diagram, paths: Map<string, Pt[]>, line: FoundLine | FlatLine, nodes: DiagramNode[], scale: number, flat?: FlatLine): void {
  let path = line.points.map(([x, y]): Pt => [x / scale, y / scale]);
  let from = line.from, to = line.to;
  const both = line.arrowStart && line.arrowEnd;
  if (line.arrowStart && !line.arrowEnd) {
    path = path.reverse();
    [from, to] = [to, from];
  }
  const a = from >= 0 ? nodes[from] : undefined;
  const b = to >= 0 ? nodes[to] : undefined;
  const point = ([x, y]: Pt) => ({ x: Math.round(x), y: Math.round(y) });
  const edge: DiagramEdge = {
    id: newId('e'),
    from: a?.id ?? '',
    to: b?.id ?? '',
    ...(a ? {} : { fromPoint: point(path[0]) }),
    ...(b ? {} : { toPoint: point(path[path.length - 1]) }),
    ...(both ? { arrowheads: 'both' as const } : !line.arrowStart && !line.arrowEnd ? { arrowheads: 'none' as const } : {}),
    ...(flat ? flatLook(flat, scale) : lineLook(line as FoundLine, scale)),
  };
  if (flat) {
    setDash(edge, flat.dash);
    // Through shapes, as drawn: going round them would not look like the picture.
    edge.route = 'through';
    // A straight line off the middle of a box is held there by a point on it.
    const [p, q] = [path[0], path[path.length - 1]];
    const off = (n: DiagramNode | undefined, [x, y]: Pt) => !!n && (Math.abs(p[0] - q[0]) < 2 ? Math.abs(n.x + n.w / 2 - x) : Math.abs(n.y + n.h / 2 - y)) > 3;
    const held: Pt[] = path.length === 2 && (off(a, p) || off(b, q)) ? [p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], q] : path;
    shapeEdge(edge, held, a, b);
    // Which side each end is on is known, so it is pinned even for a level or upright line.
    if (a) edge.fromSide = sideTowards(held[0], held[1]);
    if (b) edge.toSide = sideTowards(held[held.length - 1], held[held.length - 2]);
    edge.route = 'through';
  } else {
    if ((line as FoundLine).dashed) edge.dashed = true;
    shapeEdge(edge, path, a, b);
  }
  diagram.edges.push(edge);
  paths.set(edge.id, path);
}

export function buildDiagram(s: Structure, scale: number, name: string): Built {
  if (s.flat) return buildFlat(s.flat, scale, name);
  const diagram = emptyDiagram(name);
  const at = (v: number) => Math.round(v / scale);
  const rect = (r: Rect) => ({ x: at(r.x), y: at(r.y), w: Math.max(8, at(r.w)), h: Math.max(8, at(r.h)) });
  const width = (t: number) => Math.min(6, Math.max(1, Math.round(t / scale)));
  const nodes: DiagramNode[] = [
    ...s.icons.map((i): DiagramNode => ({ id: newId('n'), type: 'icon', iconRef: i.id, label: i.name, parentId: null, ...rect(i.rect) })),
    ...s.shapes.map((f): DiagramNode => {
      const base = { id: newId('n'), label: '', parentId: null, ...rect(f) };
      if (f.boundary) {
        const stroke = f.stroke ?? f.fill ?? '#7d8998';
        return { ...base, type: 'group', style: { stroke, fill: f.fill ?? 'none', dash: f.dashed ? '6 4' : '', labelColor: stroke, strokeWidth: width(f.thickness) || 1 } };
      }
      const t = width(f.thickness);
      return {
        ...base,
        type: 'box',
        box: {
          shape: f.kind,
          fill: f.fill ?? 'none',
          stroke: f.stroke ?? 'none',
          dash: f.dashed ? '6 4' : '',
          fontColor: f.fill && luminance(f.fill) < 120 ? '#ffffff' : '#232F3E',
          fontSize: 12,
          align: 'center',
          valign: 'middle',
          ...(t > 1 ? { strokeWidth: t } : {}),
        },
      };
    }),
  ];
  // Larger shapes first, so smaller ones are drawn over them.
  const icons = nodes.slice(0, s.icons.length);
  diagram.nodes = [...nodes.slice(s.icons.length).sort((a, b) => b.w * b.h - a.w * a.h), ...icons];
  reparentAll(diagram);

  const paths = new Map<string, Pt[]>();
  for (const line of s.lines) addEdge(diagram, paths, line, nodes, scale);
  return { diagram, paths };
}

export function luminance(colour: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b;
}
