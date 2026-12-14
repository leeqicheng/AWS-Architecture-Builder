/**
 * Connection routing.
 *
 * Orthogonal connections (the default) are routed with horizontal and vertical
 * segments around icons, shapes and text, so lines never cut through the
 * drawing. The router builds a sparse grid from the edges of nearby obstacles
 * and runs A* over it, minimising length plus a penalty per bend. Manual bend
 * points split a connection into legs that are routed one by one.
 *
 * Pure module (no DOM): used for the canvas, every export, and tests.
 */
import type { Diagram, DiagramEdge, DiagramNode } from './model.ts';

export type Pt = [number, number];
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Height at which lines attach to the left and right sides (an icon's middle, above its label). */
  cy?: number;
}

/** Clearance kept between lines and shapes. */
const MARGIN = 14;
/** A bend costs as much as this many pixels of extra length. */
const BEND = 30;
/** Extra room around a connection's endpoints the router may use to go round obstacles. */
const CORRIDOR = 160;
/** Space below an icon taken by its label. */
const ICON_LABEL = 34;

const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m });
const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const containsRect = (outer: Rect, inner: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const inside = (r: Rect, x: number, y: number) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;

/** Area a node occupies for routing purposes (icons include their label). */
export function footprint(n: DiagramNode): Rect {
  return n.type === 'icon' ? { x: n.x - 6, y: n.y, w: n.w + 12, h: n.h + ICON_LABEL } : { x: n.x, y: n.y, w: n.w, h: n.h };
}

/** Title area at the top-left of a boundary. */
export function groupLabelBand(n: DiagramNode): Rect {
  const iconW = n.iconRef ? 36 : 10;
  return { x: n.x, y: n.y, w: Math.min(n.w, iconW + n.label.length * 7.2 + 12), h: 26 };
}

/**
 * Areas lines must not cross: icons (with their labels), shapes, text, and the
 * titles of boundaries. Boundary borders and background pictures are crossed freely.
 */
export function obstaclesOf(d: Diagram): Array<{ id: string; rect: Rect }> {
  const out: Array<{ id: string; rect: Rect }> = [];
  for (const n of d.nodes) {
    if (n.type === 'icon' || n.type === 'box') out.push({ id: n.id, rect: footprint(n) });
    else if (n.type === 'group' && n.label) out.push({ id: n.id, rect: groupLabelBand(n) });
  }
  return out;
}

/** Segments already drawn, so later lines keep off them. Keyed by rounded coordinate. */
export class UsedLanes {
  readonly h = new Map<number, Array<[number, number]>>();
  readonly v = new Map<number, Array<[number, number]>>();
  add(pts: Pt[]): void {
    for (let k = 1; k < pts.length; k++) {
      const [x1, y1] = pts[k - 1];
      const [x2, y2] = pts[k];
      if (y1 === y2) push(this.h, Math.round(y1), [Math.min(x1, x2), Math.max(x1, x2)]);
      else if (x1 === x2) push(this.v, Math.round(x1), [Math.min(y1, y2), Math.max(y1, y2)]);
    }
  }
  /** Length of overlap between a new segment and lines already drawn. */
  overlap(x1: number, y1: number, x2: number, y2: number): number {
    const horizontal = y1 === y2;
    const list = horizontal ? this.h.get(Math.round(y1)) : this.v.get(Math.round(x1));
    if (!list) return 0;
    const [a, b] = horizontal ? [Math.min(x1, x2), Math.max(x1, x2)] : [Math.min(y1, y2), Math.max(y1, y2)];
    let o = 0;
    for (const [c, e] of list) o += Math.max(0, Math.min(b, e) - Math.max(a, c));
    return o;
  }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
}

/** Gap kept between parallel lines. */
const LANE = 10;

/* --------------------------------------------------------------- A* */

type Dir = 0 | 1 | 2 | 3; // right, down, left, up
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

interface Port {
  /** Point on the shape's border (or the point itself for a waypoint). */
  at: Pt;
  /** First / last grid point, just outside the clearance. */
  stub: Pt;
  /** Direction travelling away from the shape. */
  dir: Dir;
}

function portsOf(r: Rect, isPoint: boolean, toward: Pt): Port[] {
  if (isPoint) return ([0, 1, 2, 3] as Dir[]).map((dir) => ({ at: [r.x, r.y], stub: [r.x, r.y], dir }));
  const s = MARGIN + 2;
  const cy = r.cy ?? r.y + r.h / 2;
  // Side midpoints, plus a point level with the other end when it faces this side,
  // so nearly-aligned shapes get one straight line instead of a small jog.
  const xs = [r.x + r.w / 2];
  const ys = [cy];
  const inset = Math.min(8, r.w / 4, r.h / 4);
  const sideBottom = r.cy !== undefined ? 2 * r.cy - r.y : r.y + r.h;
  if (toward[0] > r.x + inset && toward[0] < r.x + r.w - inset && Math.abs(toward[0] - xs[0]) > 0.5) xs.push(Math.round(toward[0]));
  if (toward[1] > r.y + inset && toward[1] < sideBottom - inset && Math.abs(toward[1] - cy) > 0.5) ys.push(Math.round(toward[1]));
  const out: Port[] = [];
  for (const y of ys) {
    out.push({ at: [r.x + r.w, y], stub: [r.x + r.w + s, y], dir: 0 });
    out.push({ at: [r.x, y], stub: [r.x - s, y], dir: 2 });
  }
  for (const x of xs) {
    out.push({ at: [x, r.y + r.h], stub: [x, r.y + r.h + s], dir: 1 });
    out.push({ at: [x, r.y], stub: [x, r.y - s], dir: 3 });
  }
  return out;
}

class Heap {
  private a: Array<[number, number]> = [];
  get size() {
    return this.a.length;
  }
  push(k: number, v: number) {
    const a = this.a;
    a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * Orthogonal path from `a` to `b` avoiding `blocks`. A zero-size rect is a
 * point (a manual bend). Returns null when no route exists inside `bounds`.
 */
export function routeOrthogonal(a: Rect, b: Rect, blocks: Rect[], bounds: Rect, arrivedFrom?: Pt, used?: UsedLanes): Pt[] | null {
  const aPoint = a.w === 0 && a.h === 0;
  const bPoint = b.w === 0 && b.h === 0;
  const centre = (r: Rect): Pt => [r.x + r.w / 2, r.cy ?? r.y + r.h / 2];
  let starts = portsOf(a, aPoint, centre(b));
  // Leaving a bend point straight back along the line that arrived would hide the bend.
  if (aPoint && arrivedFrom) {
    const back: Dir = arrivedFrom[0] < a.x ? 2 : arrivedFrom[0] > a.x ? 0 : arrivedFrom[1] < a.y ? 3 : 1;
    starts = starts.filter((p) => p.dir !== back);
  }
  const ends = portsOf(b, bPoint, centre(a));
  // The endpoints themselves are obstacles too (lines leave through a side, never across the shape).
  const solid = [...blocks.map((r) => inflate(r, MARGIN)), ...(aPoint ? [] : [inflate(a, MARGIN)]), ...(bPoint ? [] : [inflate(b, MARGIN)])];

  const xsSet = new Set<number>([bounds.x, bounds.x + bounds.w]);
  const ysSet = new Set<number>([bounds.y, bounds.y + bounds.h]);
  for (const p of [...starts, ...ends]) {
    xsSet.add(p.stub[0]);
    ysSet.add(p.stub[1]);
  }
  for (const r of solid) {
    xsSet.add(r.x);
    xsSet.add(r.x + r.w);
    ysSet.add(r.y);
    ysSet.add(r.y + r.h);
  }
  // Channels half-way between the two endpoints give tidy, centred elbows.
  const [acx, acy] = centre(a);
  const [bcx, bcy] = centre(b);
  xsSet.add(Math.round((acx + bcx) / 2));
  ysSet.add(Math.round((acy + bcy) / 2));
  // Lanes beside lines already drawn, so this one can run parallel instead of on top.
  if (used) {
    for (const x of used.v.keys()) if (x >= bounds.x && x <= bounds.x + bounds.w) (xsSet.add(x - LANE), xsSet.add(x + LANE));
    for (const y of used.h.keys()) if (y >= bounds.y && y <= bounds.y + bounds.h) (ysSet.add(y - LANE), ysSet.add(y + LANE));
  }
  const xs = [...xsSet].filter((x) => x >= bounds.x && x <= bounds.x + bounds.w).sort((p, q) => p - q);
  const ys = [...ysSet].filter((y) => y >= bounds.y && y <= bounds.y + bounds.h).sort((p, q) => p - q);
  const W = xs.length;
  const H = ys.length;
  const blocked = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (solid.some((r) => inside(r, xs[i], ys[j]))) blocked[j * W + i] = 1;
  const xi = new Map(xs.map((x, i) => [x, i]));
  const yi = new Map(ys.map((y, i) => [y, i]));

  // Is the step from (i,j) in direction d clear (its midpoint outside every obstacle)?
  const stepOk = (i: number, j: number, d: Dir) => {
    const ni = i + DX[d];
    const nj = j + DY[d];
    if (ni < 0 || nj < 0 || ni >= W || nj >= H || blocked[nj * W + ni]) return false;
    const mx = (xs[i] + xs[ni]) / 2;
    const my = (ys[j] + ys[nj]) / 2;
    return !solid.some((r) => inside(r, mx, my));
  };

  const N = W * H * 4;
  const cost = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const heap = new Heap();
  const goal = new Map<number, Port>();
  for (const p of ends) {
    const i = xi.get(p.stub[0]);
    const j = yi.get(p.stub[1]);
    if (i !== undefined && j !== undefined && !blocked[j * W + i]) goal.set(j * W + i, p);
  }
  const [gx, gy] = [b.x + b.w / 2, b.y + b.h / 2];
  const h = (i: number, j: number) => Math.abs(xs[i] - gx) + Math.abs(ys[j] - gy);
  for (const p of starts) {
    const i = xi.get(p.stub[0]);
    const j = yi.get(p.stub[1]);
    if (i === undefined || j === undefined || blocked[j * W + i]) continue;
    const s = (j * W + i) * 4 + p.dir;
    const c = Math.abs(p.stub[0] - p.at[0]) + Math.abs(p.stub[1] - p.at[1]);
    if (c < cost[s]) {
      cost[s] = c;
      heap.push(c + h(i, j), s);
    }
  }
  let best = -1;
  let bestCost = Infinity;
  while (heap.size) {
    const [f, s] = heap.pop();
    if (f >= bestCost) break;
    const c = cost[s];
    if (f - h(((s >> 2) % W), Math.floor((s >> 2) / W)) > c + 1e-6) continue; // stale entry
    const cell = s >> 2;
    const dir = (s & 3) as Dir;
    const i = cell % W;
    const j = (cell - i) / W;
    const g = goal.get(cell);
    if (g) {
      // Arrive travelling into the target: opposite of the port's outward direction.
      const into = ((g.dir + 2) % 4) as Dir;
      const total = c + (dir === into || bPoint ? 0 : BEND) + Math.abs(g.stub[0] - g.at[0]) + Math.abs(g.stub[1] - g.at[1]);
      if (total < bestCost) {
        bestCost = total;
        best = s;
      }
    }
    for (const nd of [0, 1, 2, 3] as Dir[]) {
      if (nd === ((dir + 2) % 4)) continue;
      if (!stepOk(i, j, nd)) continue;
      const ni = i + DX[nd];
      const nj = j + DY[nd];
      const len = Math.abs(xs[ni] - xs[i]) + Math.abs(ys[nj] - ys[j]);
      // Running on top of another line costs extra; crossing one is free.
      const shared = used ? used.overlap(xs[i], ys[j], xs[ni], ys[nj]) : 0;
      const nc = c + len + shared * 1.5 + (nd === dir ? 0 : BEND);
      const ns = (nj * W + ni) * 4 + nd;
      if (nc < cost[ns]) {
        cost[ns] = nc;
        prev[ns] = s;
        heap.push(nc + h(ni, nj), ns);
      }
    }
  }
  if (best < 0) return null;
  const cells: Pt[] = [];
  for (let s = best; s >= 0; s = prev[s]) {
    const cell = s >> 2;
    cells.push([xs[cell % W], ys[Math.floor(cell / W)]]);
  }
  cells.reverse();
  const first = cells[0];
  const startPort = starts.find((p) => p.stub[0] === first[0] && p.stub[1] === first[1])!;
  const last = cells[cells.length - 1];
  const endPort = goal.get(yi.get(last[1])! * W + xi.get(last[0])!)!;
  return simplify([startPort.at, ...cells, endPort.at]);
}

/** Removes duplicate and collinear points. */
export function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && q[0] === p[0] && q[1] === p[1]) continue;
    const r = out[out.length - 2];
    // Drop q only when it lies between r and p on one line (not where the line turns back).
    const between = (u: number, v: number, w: number) => (u <= v && v <= w) || (u >= v && v >= w);
    const vertical = r && q && r[0] === q[0] && q[0] === p[0] && between(r[1], q[1], p[1]);
    const horizontal = r && q && r[1] === q[1] && q[1] === p[1] && between(r[0], q[0], p[0]);
    if (vertical || horizontal) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

/* -------------------------------------------------------- whole edges */

/** Point where the segment from the centre of `r` towards (tx,ty) leaves the rectangle. */
export function borderPoint(r: Rect, tx: number, ty: number): Pt {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return [cx, cy];
  const sx = dx !== 0 ? r.w / 2 / Math.abs(dx) : Infinity;
  const sy = dy !== 0 ? r.h / 2 / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return [cx + dx * s, cy + dy * s];
}

const shapeRect = (n: DiagramNode): Rect => ({ x: n.x, y: n.y, w: n.w, h: n.h });

/** What a line attaches to: icons include their label, so lines never run through it. */
const endpointRect = (n: DiagramNode): Rect => (n.type === 'icon' ? { x: n.x, y: n.y, w: n.w, h: n.h + ICON_LABEL, cy: n.y + n.h / 2 } : shapeRect(n));

/** Straight polyline from shape to shape through the manual bend points. */
function straightPath(a: DiagramNode, b: DiagramNode, points: Pt[]): Pt[] {
  const ra = shapeRect(a);
  const rb = shapeRect(b);
  const first = points[0] ?? [rb.x + rb.w / 2, rb.y + rb.h / 2];
  const last = points[points.length - 1] ?? [ra.x + ra.w / 2, ra.y + ra.h / 2];
  return [borderPoint(ra, first[0], first[1]), ...points, borderPoint(rb, last[0], last[1])];
}

export interface RouteContext {
  obstacles: Array<{ id: string; rect: Rect }>;
  used: UsedLanes;
}

export function routeContext(d: Diagram): RouteContext {
  return { obstacles: obstaclesOf(d), used: new UsedLanes() };
}

/**
 * Routes every connection of a diagram, in order: each line keeps off the
 * lines routed before it. The canvas, exports and handles all use this.
 */
export function routeAll(d: Diagram): Map<string, Pt[]> {
  const ctx = routeContext(d);
  const nodes = new Map(d.nodes.map((n) => [n.id, n]));
  const out = new Map<string, Pt[]>();
  for (const e of d.edges) {
    const pts = edgePath(d, e, ctx, nodes);
    if (!pts) continue;
    out.set(e.id, pts);
    ctx.used.add(pts);
  }
  return out;
}

/** The polyline one connection is drawn with (lines already in `ctx.used` are avoided). */
export function edgePath(d: Diagram, e: DiagramEdge, ctx: RouteContext = routeContext(d), byId?: Map<string, DiagramNode>): Pt[] | null {
  const a = byId ? byId.get(e.from) : d.nodes.find((n) => n.id === e.from);
  const b = byId ? byId.get(e.to) : d.nodes.find((n) => n.id === e.to);
  if (!a || !b) return null;
  const points = (e.points ?? []).map((p) => [p.x, p.y] as Pt);
  if (e.route === 'straight') return straightPath(a, b, points);
  // Connections between a boundary and something inside it cannot leave through a side: draw them straight.
  if (containsRect(shapeRect(a), shapeRect(b)) || containsRect(shapeRect(b), shapeRect(a))) return straightPath(a, b, points);
  const stops: Rect[] = [endpointRect(a), ...points.map(([x, y]) => ({ x, y, w: 0, h: 0 })), endpointRect(b)];
  const out: Pt[] = [];
  for (let k = 0; k < stops.length - 1; k++) {
    const leg = routeLeg(stops[k], stops[k + 1], ctx, [a.id, b.id], out.length >= 2 ? out[out.length - 2] : undefined);
    if (!leg) return straightPath(a, b, points);
    out.push(...(out.length ? leg.slice(1) : leg));
  }
  return simplify(out);
}

function routeLeg(s: Rect, t: Rect, ctx: RouteContext, endpoints: string[], arrivedFrom?: Pt): Pt[] | null {
  for (const pad of [CORRIDOR, CORRIDOR * 3]) {
    const x1 = Math.min(s.x, t.x) - pad;
    const y1 = Math.min(s.y, t.y) - pad;
    const x2 = Math.max(s.x + s.w, t.x + t.w) + pad;
    const y2 = Math.max(s.y + s.h, t.y + t.h) + pad;
    const bounds = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    const blocks = ctx.obstacles
      .filter((o) => !endpoints.includes(o.id) && intersects(o.rect, bounds))
      // Never treat an area an endpoint sits in (e.g. a box under an icon) as a wall.
      .filter((o) => !intersects(o.rect, s) && !intersects(o.rect, t))
      .map((o) => o.rect);
    const path = routeOrthogonal(s, t, blocks, bounds, arrivedFrom, ctx.used);
    if (path) return path;
  }
  return null;
}

/** Point half-way along a polyline, for the label. */
export function midpoint(pts: Pt[]): Pt {
  let total = 0;
  for (let k = 1; k < pts.length; k++) total += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
  let left = total / 2;
  for (let k = 1; k < pts.length; k++) {
    const len = Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    if (len >= left && len > 0) {
      const t = left / len;
      return [pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * t, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * t];
    }
    left -= len;
  }
  return pts[0];
}

/** Does a segment pass through the interior of a rectangle? Used by tests and the audit of routes. */
export function segmentHitsRect(p: Pt, q: Pt, r: Rect): boolean {
  // Liang–Barsky clip against the open rectangle.
  let t0 = 0;
  let t1 = 1;
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const checks: Array<[number, number]> = [
    [-dx, p[0] - r.x],
    [dx, r.x + r.w - p[0]],
    [-dy, p[1] - r.y],
    [dy, r.y + r.h - p[1]],
  ];
  for (const [pp, qq] of checks) {
    if (pp === 0) {
      if (qq <= 0) return false;
    } else {
      const t = qq / pp;
      if (pp < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
  }
  return t1 - t0 > 1e-6;
}
