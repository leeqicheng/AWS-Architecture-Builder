/** Diagram document model and pure editing operations. */
import { sanitizeProtection, type Protection } from './protect.ts';
import { shapeById } from './shapes.ts';
import { fileShapeOf, sanitizeFileShapes, type FileShapes } from './file-shapes.ts';
import type { BoundaryStyle } from '../icon-library/groups.ts';
import { lineColor, lineWidth } from './line-style.ts';

/** Appearance of a free-form shape or text (mostly from imported draw.io diagrams). */
export interface BoxStyle {
  /** Id of a shape in the catalogue (shapes.ts): 'rect', 'rounded', 'ellipse', 'text', 'diamond'…, or
   *  `file:<key>` for a shape of the diagram's `fileShapes`. */
  shape: string;
  fill: string;
  stroke: string;
  dash: string;
  fontColor: string;
  fontSize: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  /** Outline thickness, 1 to 6 (unset: 1). */
  strokeWidth?: number;
  /** A filled shape that lines pass over, as a boundary's fill is: imported from a Visio drawing. */
  behind?: boolean;
}

export type NodeType = 'icon' | 'group' | 'box' | 'image' | 'step' | 'legend';

/** A numbered step callout (e.g. for a TRA walkthrough), pointing at a component. */
export interface StepInfo {
  /** The number shown in the badge. */
  n: number;
  /** Id of the component the step points at. */
  target?: string;
  /** Badge and pointer colour. */
  color: string;
  /** Hide the description beside the badge (it still appears in the steps legend). */
  hideText?: boolean;
}

/** Default colour of step badges. */
export const STEP_COLOR = '#D13212';
/** Size of a step badge. */
export const STEP_SIZE = 28;

export interface DiagramNode {
  id: string;
  /**
   * icon: catalogue icon; group: boundary; box: shape/text; image: picture (e.g. a traced background);
   * step: numbered callout (label = description); legend: list of all steps, kept up to date.
   */
  type: NodeType;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  locked?: boolean;
  parentId?: string | null;
  /** Catalogue reference for icons, and the header icon of groups. */
  iconRef?: string;
  theme?: 'light' | 'dark';
  /** Boundary preset id for groups. */
  preset?: string;
  style?: BoundaryStyle;
  box?: BoxStyle;
  step?: StepInfo;
  /** How strongly a picture is drawn, 0.05 to 1 (unset: fully). A converted picture lies faded underneath. */
  opacity?: number;
}

/** Steps and legends annotate the diagram: they are not connected, nested or routed around like components. */
export const isAnnotation = (n: DiagramNode | undefined): boolean => n?.type === 'step' || n?.type === 'legend';

/** Steps in number order (ties keep document order). */
export function stepsInOrder(d: Diagram): DiagramNode[] {
  return d.nodes.filter((n) => n.type === 'step' && n.step).sort((a, b) => a.step!.n - b.step!.n);
}

/** Number for a new step: one more than the highest so far. */
export function nextStepNumber(d: Diagram): number {
  return d.nodes.reduce((m, n) => (n.type === 'step' && n.step ? Math.max(m, n.step.n) : m), 0) + 1;
}

/** Renumbers the steps 1, 2, 3… in their current order, closing gaps and duplicates. */
export function renumberSteps(d: Diagram): void {
  stepsInOrder(d).forEach((n, i) => (n.step!.n = i + 1));
}

/** Side of a shape a connection is pinned to. */
export type Side = 'top' | 'right' | 'bottom' | 'left';
export const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];

/** The side of a shape facing a point: the one the point is furthest beyond, relative to the shape's size. */
export function nearestSide(n: { x: number; y: number; w: number; h: number }, px: number, py: number): Side {
  const dx = (px - (n.x + n.w / 2)) / Math.max(1, n.w / 2);
  const dy = (py - (n.y + n.h / 2)) / Math.max(1, n.h / 2);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'bottom' : 'top';
}

/** Arrowheads along a connection. Existing connections default to the end only. */
export type Arrowheads = 'end' | 'start' | 'both' | 'none';
export const ARROWHEADS: readonly Arrowheads[] = ['end', 'both', 'start', 'none'];

export interface DiagramEdge {
  id: string;
  /** Node IDs, or an empty string when the endpoint has a canvas position. */
  from: string;
  to: string;
  fromPoint?: { x: number; y: number };
  toPoint?: { x: number; y: number };
  /** Side of the start shape the line leaves from (default: whichever routes best). */
  fromSide?: Side;
  /** Side of the end shape the line arrives at (default: whichever routes best). */
  toSide?: Side;
  label?: string;
  /** How far along the line the label sits, 0 to 1 (unset: half way). */
  labelAt?: number;
  /** Broken line. Also set for dotted lines, which older versions then show as dashed. */
  dashed?: boolean;
  /** Set for a dotted line (with `dashed`). */
  dash?: 'dotted';
  /** Line and arrowhead colour, `#RRGGBB` (unset: grey). */
  color?: string;
  /** Thickness, 0.5 to 6 in steps of 0.5 (unset: 1.6). */
  width?: number;
  arrowheads?: Arrowheads;
  /**
   * Unset: right angles, around other shapes only if the diagram's `avoidShapes` is on.
   * 'around': right angles around other shapes. 'through': right angles straight through them.
   * 'straight': a direct line.
   */
  route?: 'orthogonal' | 'straight' | 'around' | 'through';
  /** Manual bend points the connection passes through, in canvas coordinates. */
  points?: Array<{ x: number; y: number }>;
}

export interface EmbeddedIcon {
  name: string;
  mime: string;
  payload: string;
  provenance: string;
}

export interface Diagram {
  format: 'aws-architecture-builder';
  version: 1;
  name: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** Icon library the diagram was last saved with. */
  iconPackage?: string;
  /** Snapshots of every referenced icon, so a saved file is self-contained. */
  embeddedIcons?: Record<string, EmbeddedIcon>;
  /** Outlines of shapes that came from the person's own files, in use or offered under "From this file". */
  fileShapes?: FileShapes;
  /** Edit password: anyone can view, editing needs the password (see protect.ts). */
  protection?: Protection;
  /** Right-angled lines go around other shapes (off by default: they go through, and people bend them as they like). */
  avoidShapes?: boolean;
}

export function emptyDiagram(name = 'Untitled architecture'): Diagram {
  return { format: 'aws-architecture-builder', version: 1, name, nodes: [], edges: [] };
}

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** A random key in hex. Unlike crypto.randomUUID this also works on a page served over plain http. */
export function randomKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function byId(d: Diagram, id: string | null | undefined): DiagramNode | undefined {
  return id ? d.nodes.find((n) => n.id === id) : undefined;
}

export function children(d: Diagram, id: string): DiagramNode[] {
  return d.nodes.filter((n) => n.parentId === id);
}

export function descendants(d: Diagram, id: string): DiagramNode[] {
  const out: DiagramNode[] = [];
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const c of children(d, cur)) {
      out.push(c);
      stack.push(c.id);
    }
  }
  return out;
}

export function depth(d: Diagram, n: DiagramNode): number {
  let k = 0;
  let p = byId(d, n.parentId);
  while (p && k < 100) {
    k++;
    p = byId(d, p.parentId);
  }
  return k;
}

/** Canvas layer of a node: pictures and boundaries below connections; icons, shapes and annotations above. */
export function layerOf(n: DiagramNode): 'group' | 'icon' {
  return n.type === 'group' || n.type === 'image' || n.box?.behind ? 'group' : 'icon';
}

/** Draw order: images, then groups (and filled shapes behind the lines) by nesting depth, outermost first,
 *  then icons and shapes. Stable otherwise. */
export function drawOrder(d: Diagram): DiagramNode[] {
  // Steps and legends go on top of everything so their pointers stay visible.
  const base = (n: DiagramNode) => (n.type === 'image' ? -1000 : n.type === 'group' || n.box?.behind ? 0 : isAnnotation(n) ? 2000 : 1000);
  return d.nodes
    .map((n, i) => ({ n, i, k: base(n) + depth(d, n) }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.n);
}

const contains = (g: DiagramNode, x: number, y: number) => x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h;

/** Innermost group containing the point, excluding `exclude` and its descendants. */
export function groupAt(d: Diagram, x: number, y: number, exclude?: string, minArea = 0): DiagramNode | undefined {
  const banned = new Set<string>();
  if (exclude) {
    banned.add(exclude);
    for (const n of descendants(d, exclude)) banned.add(n.id);
  }
  let best: DiagramNode | undefined;
  let bestDepth = -1;
  for (const g of d.nodes) {
    if (g.type !== 'group' || banned.has(g.id) || !contains(g, x, y) || g.w * g.h <= minArea) continue;
    const dep = depth(d, g);
    // Prefer deeper; for equal depth, the smaller area (visually innermost).
    if (dep > bestDepth || (dep === bestDepth && best && g.w * g.h < best.w * best.h)) {
      best = g;
      bestDepth = dep;
    }
  }
  return best;
}

/** Recompute the parent of a node from its centre position. */
export function reparent(d: Diagram, id: string): void {
  const n = byId(d, id);
  if (!n) return;
  if (n.locked) return;
  if (isAnnotation(n)) {
    // Steps follow the component they point at, not a boundary.
    n.parentId = null;
    return;
  }
  const g = groupAt(d, n.x + n.w / 2, n.y + n.h / 2, n.id, n.type === 'group' ? n.w * n.h : 0);
  n.parentId = g ? g.id : null;
}

/**
 * Recompute every node's parent from geometry: a node belongs to the innermost
 * (larger) group containing its centre. Run after moves, resizes and drops so
 * drawing a boundary around existing resources adopts them.
 */
export function reparentAll(d: Diagram): void {
  // Groups first, largest to smallest, so depths are settled before smaller items attach.
  const groups = d.nodes.filter((n) => n.type === 'group').sort((a, b) => b.w * b.h - a.w * a.h);
  for (let pass = 0; pass < 2; pass++) for (const g of groups) reparent(d, g.id);
  for (const n of d.nodes) if (n.type !== 'group') reparent(d, n.id);
}

/** Move nodes (and all their descendants) by dx/dy. Locked nodes do not move. */
export function moveNodes(d: Diagram, ids: string[], dx: number, dy: number): void {
  const moved = new Set<string>();
  for (const id of ids) {
    const n = byId(d, id);
    if (!n || n.locked) continue;
    for (const m of [n, ...descendants(d, id)]) {
      if (moved.has(m.id)) continue;
      moved.add(m.id);
      m.x += dx;
      m.y += dy;
    }
  }
  // A step follows the component it points at.
  for (const n of d.nodes) {
    if (n.type === 'step' && n.step?.target && moved.has(n.step.target) && !moved.has(n.id) && !n.locked) {
      moved.add(n.id);
      n.x += dx;
      n.y += dy;
    }
  }
  // Bend points travel with connections whose both ends moved.
  for (const e of d.edges) {
    if (e.points && moved.has(e.from) && moved.has(e.to)) for (const p of e.points) (p.x += dx), (p.y += dy);
  }
}

export function resizeNode(d: Diagram, id: string, rect: { x: number; y: number; w: number; h: number }, keepAspect = false): void {
  const n = byId(d, id);
  if (!n || n.locked) return;
  const min = n.type === 'group' ? 80 : n.type === 'box' ? 8 : n.type === 'legend' ? 120 : 16;
  let { x, y, w, h } = rect;
  if (keepAspect && n.w > 0 && n.h > 0) {
    const r = n.w / n.h;
    if (w / h > r) w = h * r;
    else h = w / r;
  }
  n.x = x;
  n.y = y;
  n.w = Math.max(min, w);
  n.h = Math.max(min, h);
}

/** Deletes nodes; children of a deleted group are re-attached to its parent. Locked nodes are kept. */
export function deleteNodes(d: Diagram, ids: string[]): void {
  const del = new Set(ids.filter((id) => !byId(d, id)?.locked));
  for (const id of del) {
    const n = byId(d, id)!;
    for (const c of children(d, id)) c.parentId = n.parentId ?? null;
  }
  d.nodes = d.nodes.filter((n) => !del.has(n.id));
  // Steps that pointed at a deleted component stay, pointing at nothing.
  for (const n of d.nodes) if (n.step?.target && del.has(n.step.target)) delete n.step.target;
  d.edges = d.edges.filter((e) => !del.has(e.from) && !del.has(e.to) && !del.has(e.id));
}

export function usedIconRefs(d: Diagram): string[] {
  return [...new Set(d.nodes.map((n) => n.iconRef).filter((r): r is string => !!r))];
}

export function validateDiagram(x: unknown): Diagram {
  const d = x as Diagram;
  if (!d || typeof d !== 'object' || d.format !== 'aws-architecture-builder' || !Array.isArray(d.nodes) || !Array.isArray(d.edges)) {
    throw new Error('Not an AWS Architecture Builder diagram file');
  }
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const ids = new Set<string>();
  const fileShapes = sanitizeFileShapes(d.fileShapes);
  const nodes: DiagramNode[] = [];
  for (const n of d.nodes) {
    if (!n || typeof n.id !== 'string' || ids.has(n.id) || !NODE_TYPES.includes(n.type)) continue;
    if (![n.x, n.y, n.w, n.h].every(num)) continue;
    ids.add(n.id);
    nodes.push({
      id: n.id,
      type: n.type,
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
      label: String(n.label ?? '').slice(0, 2000),
      locked: !!n.locked,
      parentId: typeof n.parentId === 'string' ? n.parentId : null,
      ...(typeof n.iconRef === 'string' ? { iconRef: n.iconRef } : {}),
      ...(n.theme === 'dark' ? { theme: 'dark' as const } : {}),
      ...(typeof n.preset === 'string' ? { preset: n.preset } : {}),
      // A boundary always has a style: the properties panel edits it in place.
      ...(n.style && typeof n.style === 'object'
        ? { style: sanitizeStyle(n.style) }
        : n.type === 'group'
          ? { style: sanitizeStyle({ stroke: '#7D8998', fill: 'none', dash: '6 4', labelColor: '#232F3E', strokeWidth: 2 }) }
          : {}),
      ...(n.type === 'box' ? { box: sanitizeBox(n.box, fileShapes) } : {}),
      ...(n.type === 'step' ? { step: sanitizeStep(n.step) } : {}),
      // 1 is kept too: it marks an imported background picture that is not faded.
      ...(n.type === 'image' && num(n.opacity) && n.opacity! <= 1 ? { opacity: Math.max(0.05, n.opacity!) } : {}),
    });
  }
  for (const n of nodes) if (n.parentId && !ids.has(n.parentId)) n.parentId = null;
  for (const n of nodes) {
    if (isAnnotation(n)) n.parentId = null;
    if (n.step?.target && (!ids.has(n.step.target) || isAnnotation(nodes.find((m) => m.id === n.step!.target)))) delete n.step.target;
  }
  const annotation = new Set(nodes.filter(isAnnotation).map((n) => n.id));
  const isPosition = (p: DiagramEdge['fromPoint']): p is NonNullable<DiagramEdge['fromPoint']> =>
    !!p && num(p.x) && num(p.y);
  const edges: DiagramEdge[] = [];
  for (const e of d.edges) {
    if (!e || typeof e.id !== 'string') continue;
    const fromPoint = e.from === '' && isPosition(e.fromPoint) ? { x: e.fromPoint.x, y: e.fromPoint.y } : undefined;
    const toPoint = e.to === '' && isPosition(e.toPoint) ? { x: e.toPoint.x, y: e.toPoint.y } : undefined;
    if (!(fromPoint || (ids.has(e.from) && !annotation.has(e.from)))) continue;
    if (!(toPoint || (ids.has(e.to) && !annotation.has(e.to)))) continue;
    const points = Array.isArray(e.points)
      ? e.points.filter(isPosition).slice(0, 100).map(({ x, y }) => ({ x, y }))
      : [];
    edges.push({
      id: e.id,
      from: e.from,
      to: e.to,
      ...(fromPoint ? { fromPoint } : {}),
      ...(toPoint ? { toPoint } : {}),
      ...(e.label ? { label: String(e.label).slice(0, 200) } : {}),
      ...(typeof e.labelAt === 'number' && e.labelAt >= 0 && e.labelAt <= 1 ? { labelAt: e.labelAt } : {}),
      ...(e.dashed || e.dash === 'dotted' || (e.dash as unknown) === 'dashed' ? { dashed: true } : {}),
      ...(e.dash === 'dotted' ? { dash: 'dotted' as const } : {}),
      ...(lineColor(e.color) ? { color: lineColor(e.color) } : {}),
      ...(lineWidth(e.width) ? { width: lineWidth(e.width) } : {}),
      ...(e.arrowheads && e.arrowheads !== 'end' && ARROWHEADS.includes(e.arrowheads) ? { arrowheads: e.arrowheads } : {}),
      ...(e.route === 'straight' || e.route === 'around' || e.route === 'through' ? { route: e.route } : {}),
      ...(SIDES.includes(e.fromSide as Side) && !fromPoint ? { fromSide: e.fromSide } : {}),
      ...(SIDES.includes(e.toSide as Side) && !toPoint ? { toSide: e.toSide } : {}),
      ...(points.length ? { points } : {}),
    });
  }
  const embedded: Record<string, EmbeddedIcon> = Object.create(null);
  for (const [k, v] of Object.entries(d.embeddedIcons ?? {})) {
    if (v && EMBED_MIMES.includes(v.mime) && typeof v.payload === 'string') {
      embedded[k] = { name: String(v.name ?? k), mime: v.mime, payload: v.payload, provenance: String(v.provenance ?? '') };
    }
  }
  return {
    format: 'aws-architecture-builder',
    version: 1,
    name: String(d.name ?? 'Untitled architecture').slice(0, 200),
    nodes,
    edges,
    ...(d.iconPackage ? { iconPackage: String(d.iconPackage) } : {}),
    ...(Object.keys(embedded).length ? { embeddedIcons: embedded } : {}),
    ...(d.avoidShapes === true ? { avoidShapes: true } : {}),
    ...(Object.keys(fileShapes).length ? { fileShapes } : {}),
    ...(sanitizeProtection(d.protection) ? { protection: sanitizeProtection(d.protection) } : {}),
  };
}

const NODE_TYPES: string[] = ['icon', 'group', 'box', 'image', 'step', 'legend'];
export const EMBED_MIMES = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/gif', 'image/bmp'];

const COLOR = /^(#[0-9a-fA-F]{3,8}|none|transparent|[a-zA-Z]{3,20})$/;

export function sanitizeBox(b: any, fileShapes?: FileShapes): BoxStyle {
  const c = (v: unknown, dflt: string) => (typeof v === 'string' && COLOR.test(v) ? v : dflt);
  const pick = <T extends string>(v: unknown, opts: readonly T[], dflt: T): T => (opts.includes(v as T) ? (v as T) : dflt);
  b = b && typeof b === 'object' ? b : {};
  return {
    shape: typeof b.shape === 'string' && (shapeById(b.shape) || fileShapeOf(b.shape, fileShapes)) ? b.shape : 'rect',
    fill: c(b.fill, 'none'),
    stroke: c(b.stroke, 'none'),
    dash: typeof b.dash === 'string' && /^[\d.\s]*$/.test(b.dash) ? b.dash : '',
    fontColor: c(b.fontColor, '#232F3E'),
    fontSize: typeof b.fontSize === 'number' && b.fontSize >= 4 && b.fontSize <= 200 ? b.fontSize : 12,
    ...(b.bold ? { bold: true } : {}),
    align: pick(b.align, ['left', 'center', 'right'] as const, 'center'),
    valign: pick(b.valign, ['top', 'middle', 'bottom'] as const, 'middle'),
    ...(typeof b.strokeWidth === 'number' && b.strokeWidth > 1 && b.strokeWidth <= 6 ? { strokeWidth: b.strokeWidth } : {}),
    ...(b.behind === true ? { behind: true } : {}),
  };
}
export function sanitizeStep(st: any): StepInfo {
  st = st && typeof st === 'object' ? st : {};
  return {
    n: typeof st.n === 'number' && Number.isFinite(st.n) ? Math.max(0, Math.min(9999, Math.round(st.n))) : 1,
    ...(typeof st.target === 'string' ? { target: st.target } : {}),
    color: typeof st.color === 'string' && COLOR.test(st.color) ? st.color : STEP_COLOR,
    ...(st.hideText ? { hideText: true } : {}),
  };
}

function sanitizeStyle(s: any): BoundaryStyle {
  const c = (v: unknown, dflt: string) => (typeof v === 'string' && COLOR.test(v) ? v : dflt);
  return {
    stroke: c(s.stroke, '#7D8998'),
    fill: c(s.fill, 'none'),
    dash: typeof s.dash === 'string' && /^[\d.\s]*$/.test(s.dash) ? s.dash : '',
    labelColor: c(s.labelColor, '#232F3E'),
    strokeWidth: typeof s.strokeWidth === 'number' && s.strokeWidth > 0 && s.strokeWidth < 20 ? s.strokeWidth : 2,
    ...(s.labelAlign === 'center' ? { labelAlign: 'center' as const } : {}),
    ...(s.labelValign === 'middle' ? { labelValign: 'middle' as const } : {}),
  };
}
