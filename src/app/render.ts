/**
 * Diagram -> SVG markup. Used both for the interactive canvas and for exports,
 * so what is exported is exactly what is shown. Every icon is embedded as a
 * data: URI, which makes exported diagrams fully self-contained.
 */
import type { IconLibrary } from '../icon-library/library.ts';
import { toDataUrl } from '../icon-library/library.ts';
import { byId, drawOrder, isAnnotation, layerOf, stepsInOrder, STEP_COLOR, type Diagram, type DiagramEdge, type DiagramNode } from './model.ts';
import { midpoint, routeAll } from './routing.ts';
import { iconLabelLines, wrapLabel } from './labels.ts';
import { shapeById } from './shapes.ts';
import { outlinedShape, outlineHit } from './outline.ts';
import { fileShapeOf, scalePath } from './file-shapes.ts';
import { dashArray, dashOfLine, headSize, isStyled, LINE_COLOR, LINE_WIDTH } from './line-style.ts';

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface ResolvedImage {
  href: string | null;
  provenance: string;
  /** 'library' | 'embedded' (from the diagram file) | 'missing'. */
  via: 'library' | 'embedded' | 'missing';
  name: string;
}

export function resolveImage(lib: IconLibrary, d: Diagram, ref: string | undefined, theme: 'light' | 'dark' = 'light'): ResolvedImage {
  if (!ref) return { href: null, provenance: '', via: 'missing', name: '' };
  const item = lib.resolve(ref);
  if (item) {
    const href = lib.itemImage(item, theme);
    if (href) return { href, provenance: item.provenance, via: 'library', name: item.name };
  }
  const emb = (theme === 'dark' ? d.embeddedIcons?.[`${ref}#dark`] : undefined) ?? d.embeddedIcons?.[ref];
  if (emb) return { href: toDataUrl(emb.mime, emb.payload), provenance: `${emb.provenance} (embedded in diagram)`, via: 'embedded', name: emb.name };
  return { href: null, provenance: 'Missing icon', via: 'missing', name: ref };
}

const FONT = "font-family=\"'Amazon Ember', 'Helvetica Neue', Arial, sans-serif\"";

function lockGlyph(x: number, y: number): string {
  return `<g class="lock" transform="translate(${x},${y})"><rect x="0" y="5" width="10" height="8" rx="1" fill="#5F6B7A"/><path d="M2.5 5V3.5a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="#5F6B7A" stroke-width="1.5"/></g>`;
}

function renderGroup(lib: IconLibrary, d: Diagram, n: DiagramNode): string {
  const st = n.style ?? { stroke: '#7D8998', fill: 'none', dash: '6 4', labelColor: '#232F3E', strokeWidth: 2 };
  const img = n.iconRef ? resolveImage(lib, d, n.iconRef) : null;
  const iconSize = 28;
  const hasIcon = !!img?.href;
  let s = `<g class="node group" data-id="${esc(n.id)}">`;
  s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="${esc(st.fill)}" stroke="${esc(st.stroke)}" stroke-width="${st.strokeWidth}"${st.dash ? ` stroke-dasharray="${esc(st.dash)}"` : ''}/>`;
  if (hasIcon) s += `<image x="${n.x}" y="${n.y}" width="${iconSize}" height="${iconSize}" href="${img!.href}" preserveAspectRatio="xMidYMid meet"/>`;
  else if (img && img.via === 'missing') s += `<rect x="${n.x}" y="${n.y}" width="${iconSize}" height="${iconSize}" fill="#fff" stroke="#D13212" stroke-dasharray="3 2"/>`;
  const centred = st.labelAlign === 'center';
  const lx = centred ? n.x + n.w / 2 : n.x + (img ? iconSize + 8 : 10);
  const rows = n.label.split('\n');
  const ly = st.labelValign === 'middle' ? n.y + n.h / 2 + 5 - (rows.length - 1) * 8 : n.y + 18;
  rows.forEach((row, i) => {
    s += `<text x="${lx}" y="${ly + i * 16}" ${FONT} font-size="13" font-weight="600" fill="${esc(st.labelColor)}"${centred ? ' text-anchor="middle"' : ''}>${esc(row)}</text>`;
  });
  if (n.locked) s += lockGlyph(n.x + n.w - 16, n.y + 4);
  return s + '</g>';
}

function renderIcon(lib: IconLibrary, d: Diagram, n: DiagramNode): string {
  const img = resolveImage(lib, d, n.iconRef, n.theme);
  let s = `<g class="node icon" data-id="${esc(n.id)}" data-via="${img.via}">`;
  if (img.href) {
    s += `<image x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" href="${img.href}" preserveAspectRatio="xMidYMid meet"><title>${esc(img.provenance)}</title></image>`;
  } else {
    s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="#FFF5F5" stroke="#D13212" stroke-dasharray="4 3"/>`;
    s += `<text x="${n.x + n.w / 2}" y="${n.y + n.h / 2}" ${FONT} font-size="10" fill="#D13212" text-anchor="middle">missing icon</text>`;
  }
  const lines = iconLabelLines(n);
  lines.forEach((line, i) => {
    s += `<text x="${n.x + n.w / 2}" y="${n.y + n.h + 15 + i * 14}" ${FONT} font-size="12" fill="#232F3E" text-anchor="middle">${esc(line)}</text>`;
  });
  if (n.locked) s += lockGlyph(n.x + n.w - 6, n.y - 8);
  return s + '</g>';
}

/** The part of a box its label stays in: all of it, less the shape's inset. */
export function labelArea(n: DiagramNode): { x: number; y: number; w: number; h: number } {
  const i = shapeById(n.box?.shape ?? 'rect')?.textInset?.(n.w, n.h);
  if (!i) return n;
  return { x: n.x + i.l, y: n.y + i.t, w: Math.max(1, n.w - i.l - i.r), h: Math.max(1, n.h - i.t - i.b) };
}

/** How a box's text is laid out: its wrapped lines and where the first one starts. */
export function boxTextLayout(n: DiagramNode): { lines: string[]; lineHeight: number; top: number; fontSize: number } {
  const fs = n.box?.fontSize ?? 12;
  const area = labelArea(n);
  const lines = n.label
    .split('\n')
    .flatMap((l) => (l.trim() ? wrapLabel(l, Math.max(4, Math.floor(area.w / (fs * 0.55)))) : ['']))
    .slice(0, 60);
  const lineHeight = fs * 1.25;
  const total = lines.length * lineHeight;
  const valign = n.box?.valign;
  const top = valign === 'top' ? area.y + 4 : valign === 'bottom' ? area.y + area.h - total - 4 : area.y + (area.h - total) / 2;
  return { lines, lineHeight, top, fontSize: fs };
}

function renderBox(d: Diagram, n: DiagramNode): string {
  const b = n.box ?? { shape: 'rect', fill: 'none', stroke: '#545B64', dash: '', fontColor: '#232F3E', fontSize: 12 };
  let s = `<g class="node box" data-id="${esc(n.id)}">`;
  const dash = (b.strokeWidth ? ` stroke-width="${b.strokeWidth}"` : '') + (b.dash ? ` stroke-dasharray="${esc(b.dash)}"` : '');
  // Text boxes keep a transparent hit area so they can be selected.
  const fill = b.shape === 'text' ? 'transparent' : esc(b.fill === 'none' ? 'transparent' : b.fill);
  const stroke = b.shape === 'text' ? 'none' : esc(b.stroke);
  const shape = shapeById(b.shape);
  const file = fileShapeOf(b.shape, d.fileShapes);
  if (file) {
    // A drawing with no filled part has no inside to click: the whole box selects it.
    if (!file.paths.some((p) => p.fill)) s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="transparent" stroke="none"/>`;
    for (const p of file.paths) {
      s += `<path class="shape" transform="translate(${n.x},${n.y})" d="${scalePath(p.d, n.w, n.h)}" fill="${p.fill ? fill : 'none'}" fill-rule="evenodd" stroke="${p.stroke ? stroke : 'none'}" stroke-linejoin="round"${dash}/>`;
    }
  } else if (b.shape === 'ellipse') s += `<ellipse cx="${n.x + n.w / 2}" cy="${n.y + n.h / 2}" rx="${n.w / 2}" ry="${n.h / 2}" fill="${fill}" stroke="${stroke}"${dash}/>`;
  else if (!shape || ['rect', 'rounded', 'text'].includes(shape.id)) s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}"${b.shape === 'rounded' ? ' rx="8"' : ''} fill="${fill}" stroke="${stroke}"${dash}/>`;
  else {
    // A line drawing has no inside to click: the whole box selects it.
    if (shape.open) s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="transparent" stroke="none"/>`;
    s += `<path class="shape" transform="translate(${n.x},${n.y})" d="${shape.path(n.w, n.h)}" fill="${shape.open ? 'none' : fill}" stroke="${stroke}" stroke-linejoin="round"${dash}/>`;
  }
  const { lines, lineHeight: lh, top, fontSize: fs } = boxTextLayout(n);
  const anchor = b.align === 'left' ? 'start' : b.align === 'right' ? 'end' : 'middle';
  const area = labelArea(n);
  const tx = b.align === 'left' ? area.x + 4 : b.align === 'right' ? area.x + area.w - 4 : area.x + area.w / 2;
  lines.forEach((line, i) => {
    if (line) s += `<text x="${tx}" y="${top + (i + 0.8) * lh}" ${FONT} font-size="${fs}"${b.bold ? ' font-weight="600"' : ''} fill="${esc(b.fontColor)}" text-anchor="${anchor}">${esc(line)}</text>`;
  });
  if (n.locked) s += lockGlyph(n.x + n.w - 12, n.y + 2);
  return s + '</g>';
}

/* ---------------------------------------------------------------- steps */

/** Characters per line of a step's description beside its badge. */
const STEP_TEXT_CHARS = 30;
/** Approximate width of one character of 12 px text. */
const CHAR_W = 6.6;

/** Where a step's pointer runs: from the badge's edge to the nearest point of its component. */
export function stepPointer(d: Diagram, n: DiagramNode): { from: [number, number]; to: [number, number] } | null {
  const t = n.step?.target ? byId(d, n.step.target) : undefined;
  if (!t || isAnnotation(t)) return null;
  const r = n.w / 2;
  const cx = n.x + r;
  const cy = n.y + n.h / 2;
  // Nearest point of the component (an icon's picture, not its label).
  let tx = Math.min(Math.max(cx, t.x), t.x + t.w);
  let ty = Math.min(Math.max(cy, t.y), t.y + t.h);
  // A diamond, star and the like: go on to the outline. (Ellipses stay as they were drawn before.)
  if (outlinedShape(t, d.fileShapes) && t.box!.shape !== 'ellipse') {
    const hit = outlineHit([cx, cy], [tx, ty], t, d.fileShapes) ?? outlineHit([cx, cy], [t.x + t.w / 2, t.y + t.h / 2], t, d.fileShapes);
    if (hit) [tx, ty] = hit;
  }
  const dist = Math.hypot(tx - cx, ty - cy);
  if (dist < r + 6) return null; // the badge sits on the component itself
  return { from: [cx + ((tx - cx) / dist) * r, cy + ((ty - cy) / dist) * r], to: [tx, ty] };
}

/** Lines of a step's description shown beside its badge. */
export function stepTextLines(n: DiagramNode): string[] {
  if (n.step?.hideText) return [];
  return n.label.split('\n').flatMap((l) => wrapLabel(l, STEP_TEXT_CHARS)).slice(0, 6);
}

function badge(cx: number, cy: number, r: number, num: number, color: string): string {
  const fs = Math.max(9, Math.round(r * 0.95));
  return (
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${esc(color)}" stroke="#ffffff" stroke-width="2"/>` +
    `<text x="${cx}" y="${cy + fs * 0.36}" ${FONT} font-size="${fs}" font-weight="700" fill="#ffffff" text-anchor="middle">${num}</text>`
  );
}

function renderStep(d: Diagram, n: DiagramNode): string {
  const st = n.step ?? { n: 0, color: STEP_COLOR };
  const color = st.color || STEP_COLOR;
  let s = `<g class="node step" data-id="${esc(n.id)}" data-step="${st.n}">`;
  const ptr = stepPointer(d, n);
  if (ptr) {
    const [[x1, y1], [x2, y2]] = [ptr.from, ptr.to];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len];
    const head = Math.min(9, len / 2);
    const [bx, by] = [x2 - ux * head, y2 - uy * head];
    s += `<line class="step-pointer" x1="${round(x1)}" y1="${round(y1)}" x2="${round(bx)}" y2="${round(by)}" stroke="${esc(color)}" stroke-width="2"/>`;
    s += `<path d="M${round(x2)} ${round(y2)}L${round(bx - uy * 4.5)} ${round(by + ux * 4.5)}L${round(bx + uy * 4.5)} ${round(by - ux * 4.5)}Z" fill="${esc(color)}"/>`;
  }
  s += badge(n.x + n.w / 2, n.y + n.h / 2, n.w / 2, st.n, color);
  const lines = stepTextLines(n);
  if (lines.length) {
    const total = lines.length * 14;
    const top = n.y + n.h / 2 - total / 2;
    const width = Math.max(...lines.map((l) => l.length)) * CHAR_W + 8;
    s += `<rect x="${n.x + n.w + 3}" y="${round(top - 2)}" width="${round(width)}" height="${total + 4}" rx="3" fill="#ffffff" opacity="0.9"/>`;
    lines.forEach((line, i) => {
      s += `<text x="${n.x + n.w + 7}" y="${round(top + 11 + i * 14)}" ${FONT} font-size="12" fill="#232F3E">${esc(line)}</text>`;
    });
  }
  if (n.locked) s += lockGlyph(n.x + n.w - 6, n.y - 10);
  return s + '</g>';
}

/** Rows of a steps legend and the height it needs at its current width. */
export function legendLayout(d: Diagram, n: DiagramNode): { rows: Array<{ step: DiagramNode; lines: string[]; y: number; h: number }>; h: number } {
  const chars = Math.max(8, Math.floor((n.w - 44) / CHAR_W));
  const rows: Array<{ step: DiagramNode; lines: string[]; y: number; h: number }> = [];
  let y = n.y + 34;
  for (const step of stepsInOrder(d)) {
    const lines = step.label.split('\n').flatMap((l) => wrapLabel(l, chars)).slice(0, 12);
    const h = Math.max(24, lines.length * 15 + 8);
    rows.push({ step, lines: lines.length ? lines : [''], y, h });
    y += h;
  }
  return { rows, h: Math.max(60, y - n.y + 8) };
}

/** Legends grow and shrink with their steps: set their height before drawing or routing. */
export function syncLegends(d: Diagram): void {
  for (const n of d.nodes) if (n.type === 'legend') n.h = legendLayout(d, n).h;
}

function renderLegend(d: Diagram, n: DiagramNode): string {
  const { rows } = legendLayout(d, n);
  let s = `<g class="node legend" data-id="${esc(n.id)}">`;
  s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="4" fill="#ffffff" stroke="#545B64" stroke-width="1"/>`;
  s += `<text x="${n.x + 12}" y="${n.y + 21}" ${FONT} font-size="13" font-weight="700" fill="#232F3E">${esc(n.label || 'Steps')}</text>`;
  if (!rows.length) s += `<text x="${n.x + 12}" y="${n.y + 46}" ${FONT} font-size="12" fill="#5F6B7A">No steps yet: select a component and click “Step”.</text>`;
  for (const r of rows) {
    s += badge(n.x + 22, r.y + 11, 10, r.step.step!.n, r.step.step!.color || STEP_COLOR);
    r.lines.forEach((line, i) => {
      s += `<text x="${n.x + 40}" y="${r.y + 15 + i * 15}" ${FONT} font-size="12" fill="#232F3E">${esc(line)}</text>`;
    });
  }
  if (n.locked) s += lockGlyph(n.x + n.w - 14, n.y + 4);
  return s + '</g>';
}

function renderImage(lib: IconLibrary, d: Diagram, n: DiagramNode): string {
  const img = resolveImage(lib, d, n.iconRef);
  let s = `<g class="node image" data-id="${esc(n.id)}" data-via="${img.via}">`;
  if (img.href) s += `<image x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" href="${img.href}" preserveAspectRatio="none"${n.opacity ? ` opacity="${Number(n.opacity)}"` : ''}/>`;
  else s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="#FFF5F5" stroke="#D13212" stroke-dasharray="4 3"/>`;
  if (n.locked) s += lockGlyph(n.x + n.w - 14, n.y + 4);
  return s + '</g>';
}

export function renderEdges(d: Diagram, selected: Set<string> = new Set()): string {
  const routes = routeAll(d);
  let s = '';
  for (const e of d.edges) {
    const pts = routes.get(e.id);
    if (!pts) continue;
    const sel = selected.has(e.id);
    const arrows = e.arrowheads ?? 'end';
    const startMarker = arrows === 'start' || arrows === 'both' ? ' marker-start="url(#arrow)"' : '';
    const endMarker = arrows === 'end' || arrows === 'both' ? ' marker-end="url(#arrow)"' : '';
    const list = pts.map((p) => `${round(p[0])},${round(p[1])}`).join(' ');
    s += `<g class="edge${sel ? ' selected' : ''}" data-edge="${esc(e.id)}">`;
    if (isStyled(e)) s += styledLine(e, pts, sel);
    else {
      s += `<polyline points="${list}" fill="none" stroke="transparent" stroke-width="12"/>`;
      s += `<polyline points="${list}" fill="none" stroke="${sel ? '#0972D3' : '#545B64'}" stroke-width="${sel ? 2.5 : 1.6}" stroke-linejoin="round"${e.dashed ? ' stroke-dasharray="6 4"' : ''}${startMarker}${endMarker}/>`;
    }
    if (e.label) {
      const [mx, my] = midpoint(pts, e.labelAt);
      const rows = e.label.split('\n');
      const w = Math.max(...rows.map((l) => l.length)) * 6.4 + 10;
      const h = 18 + (rows.length - 1) * 13;
      s += `<rect x="${round(mx - w / 2)}" y="${round(my - h / 2)}" width="${round(w)}" height="${h}" rx="3" fill="#fff" opacity="0.9"/>`;
      rows.forEach((row, i) => {
        s += `<text x="${round(mx)}" y="${round(my - h / 2 + 13 + i * 13)}" ${FONT} font-size="11" fill="#232F3E" text-anchor="middle">${esc(row)}</text>`;
      });
    }
    s += '</g>';
  }
  return s;
}

const round = (v: number) => Math.round(v * 10) / 10;

type Pt = [number, number];

/**
 * The arrowhead at the last point of `pts`, and that end drawn back to the head's base so a thick line
 * does not show past the tip. The head is a path of its own: a shared SVG marker cannot take the
 * colour of each line in every program that opens an export.
 */
function arrowhead(pts: Pt[], size: number, colour: string): string {
  let i = pts.length - 2;
  while (i >= 0 && pts[i][0] === pts[pts.length - 1][0] && pts[i][1] === pts[pts.length - 1][1]) i--;
  if (i < 0) return '';
  const [x, y] = pts[pts.length - 1];
  const length = Math.hypot(x - pts[i][0], y - pts[i][1]);
  const [ux, uy] = [(x - pts[i][0]) / length, (y - pts[i][1]) / length];
  const [bx, by] = [x - ux * size, y - uy * size];
  // One pixel inside the head, so no seam shows; never back past the last corner.
  const back = Math.min(size - 1, length);
  pts.splice(i + 1, pts.length, [x - ux * back, y - uy * back]);
  const half = size / 2;
  return `<path class="arrowhead" d="M${round(x)} ${round(y)}L${round(bx - uy * half)} ${round(by + ux * half)}L${round(bx + uy * half)} ${round(by - ux * half)}Z" fill="${esc(colour)}"/>`;
}

/** A line with its own colour, thickness or dots. */
function styledLine(e: DiagramEdge, route: Pt[], selected: boolean): string {
  const colour = e.color ?? LINE_COLOR;
  const width = e.width ?? LINE_WIDTH;
  const arrows = e.arrowheads ?? 'end';
  const list = (p: Pt[]) => p.map((q) => `${round(q[0])},${round(q[1])}`).join(' ');
  const full = list(route);
  const pts = route.map(([x, y]): Pt => [x, y]);
  let heads = '';
  if (arrows === 'end' || arrows === 'both') heads += arrowhead(pts, headSize(width), colour);
  if (arrows === 'start' || arrows === 'both') {
    pts.reverse();
    heads += arrowhead(pts, headSize(width), colour);
    pts.reverse();
  }
  let s = `<polyline points="${full}" fill="none" stroke="transparent" stroke-width="${Math.max(12, width + 8)}"/>`;
  // Selection shows around the line, so the colour being chosen stays visible.
  if (selected) s += `<polyline class="halo" points="${full}" fill="none" stroke="#0972D3" stroke-opacity="0.35" stroke-width="${width + 6}" stroke-linejoin="round"/>`;
  const dashes = dashArray(dashOfLine(e), width);
  s += `<polyline points="${list(pts)}" fill="none" stroke="${esc(colour)}" stroke-width="${width}" stroke-linejoin="round"${dashes ? ` stroke-dasharray="${dashes}"` : ''}/>`;
  return s + heads;
}

export function renderNodes(lib: IconLibrary, d: Diagram, kind: 'group' | 'icon'): string {
  return drawOrder(d)
    .filter((n) => layerOf(n) === kind)
    .map((n) =>
      n.type === 'group'
        ? renderGroup(lib, d, n)
        : n.type === 'box'
          ? renderBox(d, n)
          : n.type === 'image'
            ? renderImage(lib, d, n)
            : n.type === 'step'
              ? renderStep(d, n)
              : n.type === 'legend'
                ? renderLegend(d, n)
                : renderIcon(lib, d, n),
    )
    .join('');
}

export const ARROW_DEFS = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#545B64"/></marker></defs>`;

export function diagramBounds(d: Diagram): { x: number; y: number; w: number; h: number } {
  if (!d.nodes.length && !d.edges.length) return { x: 0, y: 0, w: 400, h: 300 };
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const points of routeAll(d).values()) {
    for (const [x, y] of points) {
      x1 = Math.min(x1, x);
      y1 = Math.min(y1, y);
      x2 = Math.max(x2, x);
      y2 = Math.max(y2, y);
    }
  }
  for (const n of d.nodes) {
    x1 = Math.min(x1, n.x);
    y1 = Math.min(y1, n.y - 12);
    x2 = Math.max(x2, n.x + n.w);
    y2 = Math.max(y2, n.y + n.h + (n.type === 'icon' ? 60 : 0));
    x1 = Math.min(x1, n.type === 'icon' ? n.x - 40 : n.x);
    x2 = Math.max(x2, n.type === 'icon' ? n.x + n.w + 40 : n.x + n.w);
    if (n.type === 'step') {
      const lines = stepTextLines(n);
      if (lines.length) x2 = Math.max(x2, n.x + n.w + 12 + Math.max(...lines.map((l) => l.length)) * CHAR_W);
      y2 = Math.max(y2, n.y + n.h / 2 + lines.length * 7 + 4);
      y1 = Math.min(y1, n.y + n.h / 2 - lines.length * 7 - 4);
    }
  }
  if (!Number.isFinite(x1)) return { x: 0, y: 0, w: 400, h: 300 };
  const pad = 30;
  return { x: x1 - pad, y: y1 - pad, w: x2 - x1 + pad * 2, h: y2 - y1 + pad * 2 };
}

/** A standalone SVG document with no external references. */
export function exportSvg(lib: IconLibrary, d: Diagram): string {
  syncLegends(d);
  const b = diagramBounds(d);
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Math.ceil(b.w)}" height="${Math.ceil(b.h)}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}">` +
    `<title>${esc(d.name)}</title>` +
    `<desc>Created with AWS Architecture Builder. Icons: official AWS Architecture Icons package ${esc(lib.installed.manifest.package.version)}; resource shapes and generic symbols are not AWS icons.</desc>` +
    ARROW_DEFS +
    `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#ffffff"/>` +
    renderNodes(lib, d, 'group') +
    renderEdges(d) +
    renderNodes(lib, d, 'icon') +
    `</svg>\n`
  );
}

/** Diagram JSON with snapshots of every referenced icon (self-contained). */
export function exportJson(lib: IconLibrary, d: Diagram): string {
  const embeddedIcons: NonNullable<Diagram['embeddedIcons']> = Object.create(null);
  for (const n of d.nodes) {
    if (!n.iconRef || embeddedIcons[n.iconRef]) continue;
    const item = lib.resolve(n.iconRef);
    if (item) {
      for (const theme of ['light', 'dark'] as const) {
        const key = theme === 'dark' ? item.assets.dark : item.assets.light;
        if (!key) continue;
        const a = lib.asset(key);
        if (a) embeddedIcons[theme === 'dark' ? `${n.iconRef}#dark` : n.iconRef] = { name: item.name, mime: a.mime, payload: a.payload, provenance: item.provenance };
      }
    } else if (d.embeddedIcons) {
      for (const key of [n.iconRef, `${n.iconRef}#dark`]) {
        if (Object.hasOwn(d.embeddedIcons, key)) embeddedIcons[key] = d.embeddedIcons[key];
      }
    }
  }
  const out: Diagram = { ...d, iconPackage: lib.installed.manifest.package.version, embeddedIcons };
  return JSON.stringify(out, null, 1);
}

export function exportHtml(lib: IconLibrary, d: Diagram): string {
  const svg = exportSvg(lib, d).replace(/^<\?xml[^>]*>\s*/, '');
  return (
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">` +
    `<title>${esc(d.name)}</title><style>body{margin:0;background:#f2f3f3;display:flex;justify-content:center;padding:24px}svg{background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.2);max-width:100%;height:auto}</style>` +
    `</head><body>${svg}</body></html>\n`
  );
}
