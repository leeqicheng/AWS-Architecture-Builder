/** Diagram document model and pure editing operations. */
import type { BoundaryStyle } from '../icon-library/groups.ts';

/** Appearance of a free-form shape or text (mostly from imported draw.io diagrams). */
export interface BoxStyle {
  shape: 'rect' | 'rounded' | 'ellipse' | 'text';
  fill: string;
  stroke: string;
  dash: string;
  fontColor: string;
  fontSize: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
}

export type NodeType = 'icon' | 'group' | 'box' | 'image';

export interface DiagramNode {
  id: string;
  /** icon: catalogue icon; group: boundary; box: shape/text; image: picture (e.g. a traced background). */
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
}

export interface DiagramEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  /** 'orthogonal' (default): right-angled, routed around shapes. 'straight': direct line. */
  route?: 'orthogonal' | 'straight';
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
}

export function emptyDiagram(name = 'Untitled architecture'): Diagram {
  return { format: 'aws-architecture-builder', version: 1, name, nodes: [], edges: [] };
}

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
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

/** Canvas layer of a node: pictures and boundaries below connections, icons and shapes above. */
export function layerOf(n: DiagramNode): 'group' | 'icon' {
  return n.type === 'group' || n.type === 'image' ? 'group' : 'icon';
}

/** Draw order: images, then groups by nesting depth (outermost first), then icons and shapes. Stable otherwise. */
export function drawOrder(d: Diagram): DiagramNode[] {
  const base = (n: DiagramNode) => (n.type === 'image' ? -1000 : n.type === 'group' ? 0 : 1000);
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
  // Bend points travel with connections whose both ends moved.
  for (const e of d.edges) {
    if (e.points && moved.has(e.from) && moved.has(e.to)) for (const p of e.points) (p.x += dx), (p.y += dy);
  }
}

export function resizeNode(d: Diagram, id: string, rect: { x: number; y: number; w: number; h: number }, keepAspect = false): void {
  const n = byId(d, id);
  if (!n || n.locked) return;
  const min = n.type === 'group' ? 80 : n.type === 'box' ? 8 : 16;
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
      ...(n.style && typeof n.style === 'object' ? { style: sanitizeStyle(n.style) } : {}),
      ...(n.type === 'box' ? { box: sanitizeBox(n.box) } : {}),
    });
  }
  for (const n of nodes) if (n.parentId && !ids.has(n.parentId)) n.parentId = null;
  const edges = d.edges
    .filter((e) => e && typeof e.id === 'string' && ids.has(e.from) && ids.has(e.to))
    .map((e) => {
      const points = Array.isArray(e.points)
        ? e.points.filter((p) => p && num(p.x) && num(p.y)).slice(0, 100).map((p) => ({ x: p.x, y: p.y }))
        : [];
      return {
        id: e.id,
        from: e.from,
        to: e.to,
        ...(e.label ? { label: String(e.label).slice(0, 200) } : {}),
        ...(e.dashed ? { dashed: true } : {}),
        ...(e.route === 'straight' ? { route: 'straight' as const } : {}),
        ...(points.length ? { points } : {}),
      };
    });
  const embedded: Record<string, EmbeddedIcon> = {};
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
  };
}

const NODE_TYPES: string[] = ['icon', 'group', 'box', 'image'];
export const EMBED_MIMES = ['image/svg+xml', 'image/png', 'image/jpeg'];

const COLOR = /^(#[0-9a-fA-F]{3,8}|none|transparent|[a-zA-Z]{3,20})$/;

export function sanitizeBox(b: any): BoxStyle {
  const c = (v: unknown, dflt: string) => (typeof v === 'string' && COLOR.test(v) ? v : dflt);
  const pick = <T extends string>(v: unknown, opts: readonly T[], dflt: T): T => (opts.includes(v as T) ? (v as T) : dflt);
  b = b && typeof b === 'object' ? b : {};
  return {
    shape: pick(b.shape, ['rect', 'rounded', 'ellipse', 'text'] as const, 'rect'),
    fill: c(b.fill, 'none'),
    stroke: c(b.stroke, 'none'),
    dash: typeof b.dash === 'string' && /^[\d.\s]*$/.test(b.dash) ? b.dash : '',
    fontColor: c(b.fontColor, '#232F3E'),
    fontSize: typeof b.fontSize === 'number' && b.fontSize >= 4 && b.fontSize <= 200 ? b.fontSize : 12,
    ...(b.bold ? { bold: true } : {}),
    align: pick(b.align, ['left', 'center', 'right'] as const, 'center'),
    valign: pick(b.valign, ['top', 'middle', 'bottom'] as const, 'middle'),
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
  };
}
