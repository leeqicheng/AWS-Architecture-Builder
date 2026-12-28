/**
 * Export to Visio (.vsdx), written here from the published file format: one page, shapes with their own
 * geometry so that they can be resized in Visio, lines glued to their ends, icons and pictures embedded.
 *
 * What Visio has no place for (boundaries, steps, the legend) is named `AWSAB …` and carries a few User
 * cells, so that opening the file here gives the same things back.
 */
import type { IconLibrary } from '../icon-library/library.ts';
import { writeZip } from '../icon-library/core/zip.ts';
import { drawOrder, layerOf, STEP_COLOR, type Diagram, type DiagramNode } from './model.ts';
import { LINE_COLOR, LINE_WIDTH } from './line-style.ts';
import { diagramBounds, esc, labelArea, legendLayout, resolveImage, stepPointer, stepTextLines, syncLegends } from './render.ts';
import { midpoint, routeAll } from './routing.ts';
import { iconLabelBox } from './labels.ts';
import { shapeById } from './shapes.ts';
import { fileShapeOf, scalePath } from './file-shapes.ts';

/** Turns any picture the app can show into PNG bytes, `w` by `h` diagram pixels; null if it cannot. */
export type Rasterise = (href: string, w: number, h: number, keepAspect: boolean) => Promise<Uint8Array | null>;

const PX = 96;
const NS = 'http://schemas.microsoft.com/office/visio/2012/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const MS = 'http://schemas.microsoft.com/visio/2010/relationships';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Text safe inside XML: control characters and halves of surrogate pairs are not allowed there. */
const xml = (s: string) => esc(s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/\p{Surrogate}/gu, ''));
const attr = (s: string) => xml(s).replace(/\n/g, '&#10;');

const round = (v: number) => String(Math.round(v * 1e6) / 1e6 + 0);
const cell = (name: string, v: number | string, formula?: string) => `<Cell N="${name}" V="${typeof v === 'number' ? round(v) : attr(v)}"${formula ? ` F="${formula}"` : ''}/>`;
const inches = (name: string, px: number) => cell(name, px / PX);

const NAMED: Record<string, string> = { white: '#FFFFFF', black: '#000000', red: '#FF0000', green: '#008000', blue: '#0000FF', yellow: '#FFFF00', orange: '#FFA500', gray: '#808080', grey: '#808080', silver: '#C0C0C0', purple: '#800080', navy: '#000080', teal: '#008080' };

/** A colour as Visio takes it, or null for none. */
function hex(c: string): string | null {
  if (/^#[0-9a-fA-F]{6}/.test(c)) return c.slice(0, 7).toUpperCase();
  const short = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])/.exec(c);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
  return NAMED[c.toLowerCase()] ?? null;
}

interface Look {
  fill: string;
  stroke: string;
  dash?: string;
  width?: number;
}

function lookCells({ fill, stroke, dash = '', width = 1 }: Look): string {
  const [f, s] = [hex(fill), hex(stroke)];
  const pattern = !s ? 0 : !dash ? 1 : dash === '3 3' ? 3 : dash === '10 4 2 4' ? 4 : 2;
  return cell('FillForegnd', f ?? '#FFFFFF') + cell('FillPattern', f ? 1 : 0) + cell('LineColor', s ?? '#000000') + cell('LinePattern', pattern) + inches('LineWeight', width);
}

interface TextLook {
  color: string;
  size: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
}

function textSections(t: TextLook): string {
  const horz = t.align === 'left' ? 0 : t.align === 'right' ? 2 : 1;
  const vert = t.valign === 'top' ? 0 : t.valign === 'bottom' ? 2 : 1;
  return (
    cell('VerticalAlign', vert) +
    `<Section N="Character"><Row IX="0">${cell('Color', hex(t.color) ?? '#232F3E')}${inches('Size', t.size)}${cell('Style', t.bold ? 1 : 0)}</Row></Section>` +
    `<Section N="Paragraph"><Row IX="0">${cell('HorzAlign', horz)}</Row></Section>`
  );
}

const userSection = (values: Record<string, string | number | undefined>) =>
  `<Section N="User">${Object.entries(values)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `<Row N="${k}">${cell('Value', String(v))}</Row>`)
    .join('')}</Section>`;

/** A text block of its own, given in pixels from the shape's top-left corner; `h` is the shape's height. */
function textBlock(x: number, y: number, w: number, bh: number, h: number): string {
  return inches('TxtPinX', x + w / 2) + inches('TxtPinY', h - y - bh / 2) + inches('TxtWidth', w) + inches('TxtHeight', bh) + inches('TxtLocPinX', w / 2) + inches('TxtLocPinY', bh / 2);
}

/* ------------------------------------------------------------ geometry */

type Pt = [number, number];

interface Outline {
  /** Path data in pixels in a w by h box: M, L, C, Q and Z only. */
  d: string;
  fill: boolean;
  stroke: boolean;
  /** Keep the subpaths in one section (holes), instead of a section each. */
  together?: boolean;
}

/** Geometry sections with rows as fractions of the width and height, so that the shape stays resizable. */
function geometry(outlines: Outline[], w: number, h: number, noFill: boolean): string {
  const at = ([x, y]: Pt, a = 'X', b = 'Y') => cell(a, x / w) + cell(b, 1 - y / h);
  const sections: Array<{ rows: string[]; fill: boolean; stroke: boolean }> = [];
  for (const o of outlines) {
    const subpaths = o.together ? [o.d] : o.d.split(/(?=M)/);
    for (const sub of subpaths) {
      const rows: string[] = [];
      let start: Pt = [0, 0];
      let last: Pt = [0, 0];
      let closed = false;
      const row = (type: string, cells: string) => rows.push(`<Row T="${type}" IX="${rows.length + 1}">${cells}</Row>`);
      for (const [, cmd, args] of sub.matchAll(/([MLCQZ])([^MLCQZ]*)/g)) {
        const v = args.trim().split(/[\s,]+/).map(Number);
        const p = (i: number): Pt => [v[i], v[i + 1]];
        const from = last;
        if (v.length > 1) last = p(v.length - 2);
        if (cmd === 'M') row('RelMoveTo', at((start = p(0))));
        else if (cmd === 'L') row('RelLineTo', at(p(0)));
        else if (cmd === 'C') row('RelCubBezTo', at(p(4)) + at(p(0), 'A', 'B') + at(p(2), 'C', 'D'));
        else if (cmd === 'Q') row('RelQuadBezTo', at(p(2)) + at(p(0), 'A', 'B'));
        else {
          if (Math.hypot(from[0] - start[0], from[1] - start[1]) > 0.001) row('RelLineTo', at(start));
          last = start;
          closed = true;
        }
      }
      sections.push({ rows, fill: o.fill && closed && !noFill, stroke: o.stroke });
    }
  }
  return sections
    .map((s, i) => `<Section N="Geometry" IX="${i}">${cell('NoFill', s.fill ? 0 : 1)}${cell('NoLine', s.stroke ? 0 : 1)}${cell('NoShow', 0)}${s.rows.join('')}</Section>`)
    .join('');
}

const rectOutline = (w: number, h: number, fill = true, stroke = true): Outline[] => [{ d: `M0 0L${w} 0L${w} ${h}L0 ${h}Z`, fill, stroke }];

function ellipseGeometry(w: number, h: number, noFill: boolean): string {
  const c = (n: string, px: number, f: string) => cell(n, px / PX, f);
  return (
    `<Section N="Geometry" IX="0">${cell('NoFill', noFill ? 1 : 0)}${cell('NoLine', 0)}${cell('NoShow', 0)}<Row T="Ellipse" IX="1">` +
    c('X', w / 2, 'Width*0.5') + c('Y', h / 2, 'Height*0.5') + c('A', w, 'Width*1') + c('B', h / 2, 'Height*0.5') + c('C', w / 2, 'Width*0.5') + c('D', h, 'Height*1') +
    '</Row></Section>'
  );
}

/* ------------------------------------------------------------ package */

const rels = (list: Array<[string, string]>) =>
  `${DECL}<Relationships xmlns="${PKG}/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`;

function dataUrlBytes(href: string): { mime: string; bytes: Uint8Array } | null {
  const m = /^data:([^;,]+);base64,(.*)$/.exec(href);
  if (!m) return null;
  const bin = atob(m[2]);
  return { mime: m[1], bytes: Uint8Array.from(bin, (c) => c.charCodeAt(0)) };
}

/** Draws a picture on a canvas and takes it back as PNG. Browser only. */
const canvasRasterise: Rasterise = async (href, w, h, keepAspect) => {
  if (typeof document === 'undefined') return null;
  const img = new Image();
  const loaded = new Promise<boolean>((resolve) => {
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
  });
  img.src = href;
  if (!(await loaded)) return null;
  // Sharp when enlarged in Visio, without making huge files.
  const scale = Math.min(4, 2048 / Math.max(w, h, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  let [dw, dh] = [canvas.width, canvas.height];
  if (keepAspect && img.width && img.height) {
    const k = Math.min(dw / img.width, dh / img.height);
    [dw, dh] = [img.width * k, img.height * k];
  }
  canvas.getContext('2d')!.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
  return dataUrlBytes(canvas.toDataURL('image/png'))?.bytes ?? null;
};

export async function exportVsdx(lib: IconLibrary, d: Diagram, rasterise: Rasterise = canvasRasterise): Promise<Uint8Array> {
  syncLegends(d);
  const b = diagramBounds(d);
  const toX = (x: number) => (x - b.x) / PX;
  const toY = (y: number) => (b.y + b.h - y) / PX;
  const order = drawOrder(d);
  const ids = new Map(order.map((n, i) => [n.id, i + 1]));
  let nextId = order.length + 1;
  const names = new Set<string>();
  /** Visio's universal names are unique on a page: copies get the shape's number after a dot. */
  const nameU = (name: string, id: number) => {
    const n = names.has(name) ? `${name}.${id}` : name;
    names.add(name);
    return n;
  };

  const media: Array<{ name: string; mime: string; bytes: Uint8Array }> = [];
  const mediaOf = new Map<string, number | null>();
  const picture = async (href: string, w: number, h: number, keepAspect: boolean): Promise<number | null> => {
    const key = `${href}|${keepAspect ? `${w}x${h}` : ''}`;
    let at = mediaOf.get(key);
    if (at !== undefined) return at;
    const data = dataUrlBytes(href);
    let mime = data?.mime ?? '';
    let bytes = data?.bytes;
    if (mime !== 'image/png' && mime !== 'image/jpeg') {
      const png = await rasterise(href, w, h, keepAspect);
      // Without a canvas the picture goes in as it is.
      if (png) [mime, bytes] = ['image/png', png];
    }
    at = null;
    if (bytes) {
      const ext = mime === 'image/svg+xml' ? 'svg' : mime.slice(6);
      at = media.push({ name: `image${media.length + 1}.${ext}`, mime, bytes }) - 1;
    }
    mediaOf.set(key, at);
    return at;
  };

  const shapes: string[] = [];
  const shape = (id: number, name: string, box: { x: number; y: number; w: number; h: number }, body: string, text = '', type = 'Shape', data = '') => {
    const w = box.w / PX;
    const h = box.h / PX;
    shapes.push(
      `<Shape ID="${id}" NameU="${attr(nameU(name, id))}" Type="${type}">` +
        cell('PinX', toX(box.x) + w / 2) + cell('PinY', toY(box.y) - h / 2) + cell('Width', w) + cell('Height', h) +
        cell('LocPinX', w / 2, 'Width*0.5') + cell('LocPinY', h / 2, 'Height*0.5') + cell('Angle', 0) +
        body + (text ? `<Text>${xml(text)}</Text>` : '') + data + '</Shape>',
    );
  };

  /** A one-dimensional shape along the points; the points are in diagram pixels. */
  const line = (id: number, name: string, pts: Pt[], body: string, text = '', at?: number) => {
    const X = (p: Pt) => toX(p[0]);
    const Y = (p: Pt) => toY(p[1]);
    const [a, z] = [pts[0], pts[pts.length - 1]];
    const [bx, by, ex, ey] = [X(a), Y(a), X(z), Y(z)];
    const [w, h] = [ex - bx, ey - by];
    const rows = pts.map((p, i) => `<Row T="${i ? 'LineTo' : 'MoveTo'}" IX="${i + 1}">${cell('X', X(p) - bx)}${cell('Y', Y(p) - by)}</Row>`).join('');
    let textCells = '';
    if (text) {
      const [mx, my] = midpoint(pts, at);
      // Room to spare, without margins: Visio measures text its own way.
      const tw = (Math.max(...text.split('\n').map((l) => l.length)) * 7 + 12) / PX;
      textCells = cell('LeftMargin', 0) + cell('RightMargin', 0) + cell('TxtPinX', toX(mx) - bx) + cell('TxtPinY', toY(my) - by) + cell('TxtWidth', tw) + cell('TxtHeight', 18 / PX) + cell('TxtLocPinX', tw / 2) + cell('TxtLocPinY', 9 / PX) + cell('TextBkgnd', '#FFFFFF') + textSections({ color: '#232F3E', size: 11 });
    }
    shapes.push(
      `<Shape ID="${id}" NameU="${attr(nameU(name, id))}" Type="Shape">` +
        cell('PinX', (bx + ex) / 2) + cell('PinY', (by + ey) / 2) + cell('Width', w) + cell('Height', h) +
        cell('LocPinX', w / 2) + cell('LocPinY', h / 2) + cell('Angle', 0) +
        cell('BeginX', bx) + cell('BeginY', by) + cell('EndX', ex) + cell('EndY', ey) +
        body + textCells +
        `<Section N="Geometry" IX="0">${cell('NoFill', 1)}${cell('NoLine', 0)}${cell('NoShow', 0)}${rows}</Section>` +
        (text ? `<Text>${xml(text)}</Text>` : '') + '</Shape>',
    );
  };

  /** An embedded picture as a shape; returns false if there is nothing to embed. */
  const foreign = async (id: number, name: string, box: { x: number; y: number; w: number; h: number }, href: string | null, keepAspect: boolean, extra = '', text = '') => {
    const at = href ? await picture(href, box.w, box.h, keepAspect) : null;
    if (at === null) return false;
    const type = media[at].mime.slice(6).replace('+xml', '').toUpperCase();
    shape(
      id,
      name,
      box,
      lookCells({ fill: 'none', stroke: 'none' }) + cell('ImgOffsetX', 0) + cell('ImgOffsetY', 0) + inches('ImgWidth', box.w) + inches('ImgHeight', box.h) + extra +
        geometry(rectOutline(box.w, box.h, false, false), box.w, box.h, true),
      text,
      'Foreign',
      `<ForeignData ForeignType="Bitmap" CompressionType="${type}"><Rel r:id="rId${at + 1}"/></ForeignData>`,
    );
    return true;
  };

  const node = async (n: DiagramNode) => {
    const id = ids.get(n.id)!;
    const w = Math.max(1, n.w);
    const h = Math.max(1, n.h);
    const at = { x: n.x, y: n.y, w, h };
    if (n.type === 'group') {
      const st = n.style ?? { stroke: '#7D8998', fill: 'none', dash: '6 4', labelColor: '#232F3E', strokeWidth: 2 };
      const icon = n.iconRef ? resolveImage(lib, d, n.iconRef).href : null;
      shape(
        id,
        'AWSAB Boundary',
        at,
        lookCells({ fill: st.fill, stroke: st.stroke, dash: st.dash, width: st.strokeWidth }) + inches('LeftMargin', icon ? 34 : 6) +
          textSections({ color: st.labelColor, size: 13, bold: true, align: st.labelAlign ?? 'left', valign: st.labelValign ?? 'top' }) + geometry(rectOutline(w, h), w, h, !hex(st.fill)),
        n.label,
      );
      if (icon) await foreign(nextId++, 'AWSAB Boundary icon', { x: n.x, y: n.y, w: 28, h: 28 }, icon, true, userSection({ awsabOwner: id }));
    } else if (n.type === 'icon' || n.type === 'image') {
      const href = resolveImage(lib, d, n.iconRef, n.theme).href;
      let extra = '';
      if (n.type === 'icon' && n.label) {
        // The label stands under the picture, as it does here.
        const drawn = iconLabelBox(n);
        const tw = Math.max(w, drawn?.w ?? w);
        extra = textBlock((w - tw) / 2, h + 2, tw, drawn?.h ?? 17, h) + textSections({ color: '#232F3E', size: 12, valign: 'top' });
      } else if (n.type === 'image') {
        extra = (n.opacity ? cell('Transparency', 1 - n.opacity) : '') + (n.label ? userSection({ awsabTitle: n.label }) : '');
      }
      if (!(await foreign(id, n.type === 'icon' ? 'AWSAB Icon' : 'AWSAB Picture', at, href, n.type === 'icon', extra, n.type === 'icon' ? n.label : ''))) {
        shape(id, 'Rectangle', at, lookCells({ fill: '#FFF5F5', stroke: '#D13212', dash: '6 4' }) + textSections({ color: '#D13212', size: 10 }) + geometry(rectOutline(w, h), w, h, false), n.label);
      }
    } else if (n.type === 'step') {
      const st = n.step ?? { n: 0, color: STEP_COLOR };
      const color = st.color || STEP_COLOR;
      const target = st.target ? ids.get(st.target) : undefined;
      shape(
        id,
        'AWSAB Step',
        at,
        lookCells({ fill: color, stroke: '#FFFFFF', width: 2 }) + textSections({ color: '#FFFFFF', size: Math.max(9, Math.round(w * 0.48)), bold: true }) +
          userSection({ awsabStepN: st.n, awsabStepColor: color, awsabStepText: n.label, awsabStepTarget: target, awsabStepHide: st.hideText ? 1 : undefined }) +
          ellipseGeometry(w, h, false),
        String(st.n),
      );
      const lines = stepTextLines(n);
      if (lines.length) {
        const tw = Math.max(...lines.map((l) => l.length)) * 6.6 + 8;
        const th = lines.length * 14 + 4;
        shape(nextId++, 'AWSAB Step text', { x: n.x + w + 3, y: n.y + h / 2 - th / 2, w: tw, h: th }, lookCells({ fill: '#FFFFFF', stroke: 'none' }) + textSections({ color: '#232F3E', size: 12, align: 'left' }) + geometry(rectOutline(tw, th), tw, th, false), lines.join('\n'));
      }
      const ptr = stepPointer(d, n);
      if (ptr) line(nextId++, 'AWSAB Step pointer', [ptr.from, ptr.to], lookCells({ fill: 'none', stroke: color, width: 2 }) + cell('EndArrow', 4));
    } else if (n.type === 'legend') {
      const rows = legendLayout(d, n).rows.map((r) => `${r.step.step!.n}. ${r.step.label}`);
      shape(
        id,
        'AWSAB Legend',
        at,
        lookCells({ fill: '#FFFFFF', stroke: '#545B64' }) + inches('LeftMargin', 10) + inches('TopMargin', 8) + textSections({ color: '#232F3E', size: 12, align: 'left', valign: 'top' }) + userSection({ awsabTitle: n.label }) + geometry(rectOutline(w, h), w, h, false),
        [n.label || 'Steps', ...rows].join('\n'),
      );
    } else {
      const box = n.box!;
      const file = fileShapeOf(box.shape, d.fileShapes);
      const def = file ? undefined : (shapeById(box.shape) ?? shapeById('rect')!);
      const text = box.shape === 'text';
      const area = labelArea(n);
      const look = lookCells({ fill: text ? 'none' : box.fill, stroke: text ? 'none' : box.stroke, dash: box.dash, width: box.strokeWidth }) + (box.shape === 'rounded' ? inches('Rounding', Math.min(8, w / 2, h / 2)) : '');
      const noFill = text || !hex(box.fill);
      let sections: string;
      if (file) sections = geometry(file.paths.map((p) => ({ d: scalePath(p.d, w, h), fill: p.fill, stroke: p.stroke, together: true })), w, h, noFill);
      else if (['ellipse', 'circle', 'connector'].includes(def!.id)) sections = ellipseGeometry(w, h, noFill);
      else if (def!.id === 'rounded') sections = geometry(rectOutline(w, h), w, h, noFill);
      else if (text) sections = geometry(rectOutline(w, h, false, false), w, h, true);
      else sections = geometry([{ d: def!.path(w, h), fill: !def!.open, stroke: true }], w, h, noFill);
      shape(
        id,
        text ? 'AWSAB Text' : (file?.name ?? def!.visio?.[0] ?? def!.name),
        at,
        look + (area === n ? '' : textBlock(area.x - n.x, area.y - n.y, area.w, area.h, h)) +
          textSections({ color: box.fontColor, size: box.fontSize, bold: box.bold, align: box.align, valign: box.valign }) + sections,
        n.label,
      );
    }
  };

  // As the canvas draws them: pictures and boundaries, then lines, then everything else.
  const below = (n: DiagramNode) => layerOf(n) === 'group';
  for (const n of order.filter(below)) await node(n);

  const connects: string[] = [];
  const routes = routeAll(d);
  for (const e of d.edges) {
    const pts = routes.get(e.id);
    if (!pts || pts.length < 2) continue;
    const id = nextId++;
    const arrows = e.arrowheads ?? 'end';
    line(
      id,
      'Dynamic connector',
      pts,
      cell('ObjType', 2) + lookCells({ fill: 'none', stroke: e.color ?? LINE_COLOR, dash: e.dash === 'dotted' ? '3 3' : e.dashed ? '6 4' : '', width: e.width ?? LINE_WIDTH }) +
        // Heads grow with a thickness that was chosen (Visio's sizes run from 0 to 6; 2 is medium).
        (e.width ? cell('BeginArrowSize', Math.min(5, Math.max(1, Math.ceil(e.width)))) + cell('EndArrowSize', Math.min(5, Math.max(1, Math.ceil(e.width)))) : '') +
        cell('BeginArrow', arrows === 'start' || arrows === 'both' ? 4 : 0) + cell('EndArrow', arrows === 'end' || arrows === 'both' ? 4 : 0),
      e.label ?? '',
      e.labelAt,
    );
    for (const [end, part, target] of [['BeginX', 9, e.from], ['EndX', 12, e.to]] as const) {
      const to = target ? ids.get(target) : undefined;
      if (to) connects.push(`<Connect FromSheet="${id}" FromCell="${end}" FromPart="${part}" ToSheet="${to}" ToCell="PinX" ToPart="3"/>`);
    }
  }
  for (const n of order.filter((n) => !below(n))) await node(n);

  const pageWidth = b.w / PX;
  const pageHeight = b.h / PX;
  const title = xml(d.name);
  const parts: Array<[string, string]> = [
    [
      '[Content_Types].xml',
      `${DECL}<Types xmlns="${PKG}/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="svg" ContentType="image/svg+xml"/><Default Extension="gif" ContentType="image/gif"/><Default Extension="bmp" ContentType="image/bmp"/>` +
        `<Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/>` +
        `<Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/>` +
        `<Override PartName="/visio/pages/page1.xml" ContentType="application/vnd.ms-visio.page+xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
        `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    ],
    ['_rels/.rels', rels([[`${MS}/document`, 'visio/document.xml'], [`${PKG}/relationships/metadata/core-properties`, 'docProps/core.xml'], [`${R}/extended-properties`, 'docProps/app.xml']])],
    [
      'docProps/core.xml',
      `${DECL}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title></cp:coreProperties>`,
    ],
    ['docProps/app.xml', `${DECL}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>AWS Architecture Builder</Application></Properties>`],
    [
      'visio/document.xml',
      `${DECL}<VisioDocument xmlns="${NS}" xmlns:r="${R}" xml:space="preserve"><DocumentSettings/><StyleSheets><StyleSheet ID="0" NameU="No Style" Name="No Style">` +
        cell('EnableLineProps', 1) + cell('EnableFillProps', 1) + cell('EnableTextProps', 1) + cell('LineWeight', 1 / PX) + cell('LineColor', '#000000') + cell('LinePattern', 1) +
        cell('FillForegnd', '#FFFFFF') + cell('FillPattern', 1) + cell('VerticalAlign', 1) + `</StyleSheet></StyleSheets></VisioDocument>`,
    ],
    ['visio/_rels/document.xml.rels', rels([[`${MS}/pages`, 'pages/pages.xml']])],
    [
      'visio/pages/pages.xml',
      `${DECL}<Pages xmlns="${NS}" xmlns:r="${R}" xml:space="preserve"><Page ID="0" NameU="Page-1" Name="Page-1"><PageSheet>` +
        cell('PageWidth', pageWidth) + cell('PageHeight', pageHeight) + cell('PageScale', 1) + cell('DrawingScale', 1) +
        `</PageSheet><Rel r:id="rId1"/></Page></Pages>`,
    ],
    ['visio/pages/_rels/pages.xml.rels', rels([[`${MS}/page`, 'page1.xml']])],
    [
      'visio/pages/page1.xml',
      `${DECL}<PageContents xmlns="${NS}" xmlns:r="${R}" xml:space="preserve"><Shapes>${shapes.join('')}</Shapes>${connects.length ? `<Connects>${connects.join('')}</Connects>` : ''}</PageContents>`,
    ],
  ];
  if (media.length) parts.push(['visio/pages/_rels/page1.xml.rels', rels(media.map((m) => [`${R}/image`, `../media/${m.name}`]))]);

  const enc = new TextEncoder();
  return writeZip([...parts.map(([path, text]) => ({ path, data: enc.encode(text) })), ...media.map((m) => ({ path: `visio/media/${m.name}`, data: m.bytes }))]);
}
