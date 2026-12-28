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
import type { Diagram, DiagramEdge, DiagramNode, Side } from './model.ts';
import { iconLabelBox } from './labels.ts';
import { clipEnds } from './outline.ts';

export type Pt = [number, number];
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Height at which lines attach to the left and right sides (an icon's middle, above its label). */
  cy?: number;
  /** Left and right sides lines attach to, when narrower than the rectangle (an icon under a wide label). */
  sx?: [number, number];
  /** The only side a line may attach to (a connection end pinned by the user). */
  side?: Side;
}

/** Clearance kept between lines and shapes. */
const MARGIN = 14;
/** Clearance used when shapes are packed too tightly for the usual one. */
const TIGHT_MARGIN = 3;
/** A bend costs as much as this many pixels of extra length. */
const BEND = 30;
/** Extra room around a connection's endpoints the router may use to go round obstacles. */
const CORRIDOR = 160;

const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m });
const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const containsRect = (outer: Rect, inner: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** Area a node occupies for routing purposes (icons include their label, as drawn). */
export function footprint(n: DiagramNode): Rect {
  if (n.type !== 'icon') return { x: n.x, y: n.y, w: n.w, h: n.h };
  const label = iconLabelBox(n);
  const x1 = Math.min(n.x - 6, label?.x ?? Infinity);
  const x2 = Math.max(n.x + n.w + 6, label ? label.x + label.w : -Infinity);
  const bottom = label ? label.y + label.h : n.y + n.h + 4;
  return { x: x1, y: n.y, w: x2 - x1, h: bottom - n.y };
}

/** Title area at the top-left of a boundary. */
export function groupLabelBand(n: DiagramNode): Rect {
  const iconW = n.iconRef ? 36 : 10;
  const rows = n.label.split('\n');
  const w = Math.min(n.w, iconW + Math.max(...rows.map((l) => l.length)) * 7.2 + 12);
  const h = 26 + (rows.length - 1) * 16;
  const x = n.style?.labelAlign === 'center' ? n.x + (n.w - w) / 2 : n.x;
  const y = n.style?.labelValign === 'middle' ? n.y + Math.max(0, (n.h - h) / 2) : n.y;
  return { x, y, w, h };
}

/**
 * Areas lines must not cross: icons (with their labels), shapes, text, and the
 * titles of boundaries. Boundary borders and background pictures are crossed freely.
 */
export function obstaclesOf(d: Diagram): Array<{ id: string; rect: Rect }> {
  const out: Array<{ id: string; rect: Rect }> = [];
  for (const n of d.nodes) {
    if (n.type === 'icon' || n.type === 'box' || n.type === 'legend') out.push({ id: n.id, rect: footprint(n) });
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
/** Most lines next to which a connection gets its own lane, per direction. */
const MAX_LANES = 40;
/**
 * How strongly the search heads for the goal (1 = exact shortest route). A little
 * greed makes busy diagrams an order of magnitude faster for routes that are at
 * most a few corners longer.
 */
const GREED = 1.5;
/** Most grid states one search may expand before giving up (keeps the editor responsive). */
const MAX_EXPANSIONS = 150_000;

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

function portsOf(r: Rect, isPoint: boolean, toward: Pt, margin: number): Port[] {
  if (isPoint) return ([0, 1, 2, 3] as Dir[]).map((dir) => ({ at: [r.x, r.y], stub: [r.x, r.y], dir }));
  const s = margin + 2;
  const cy = r.cy ?? r.y + r.h / 2;
  // Side midpoints, plus a point level with the other end when it faces this side,
  // so nearly-aligned shapes get one straight line instead of a small jog.
  const xs = [(r.sx ? (r.sx[0] + r.sx[1]) / 2 : r.x + r.w / 2)];
  const ys = [cy];
  const inset = Math.min(8, r.w / 4, r.h / 4);
  const sideBottom = r.cy !== undefined ? 2 * r.cy - r.y : r.y + r.h;
  const [left, right] = r.sx ?? [r.x, r.x + r.w];
  if (toward[0] > left + inset && toward[0] < right - inset && Math.abs(toward[0] - xs[0]) > 0.5) xs.push(Math.round(toward[0]));
  if (toward[1] > r.y + inset && toward[1] < sideBottom - inset && Math.abs(toward[1] - cy) > 0.5) ys.push(Math.round(toward[1]));
  const out: Port[] = [];
  for (const y of ys) {
    out.push({ at: [right, y], stub: [r.x + r.w + s, y], dir: 0 });
    out.push({ at: [left, y], stub: [r.x - s, y], dir: 2 });
  }
  for (const x of xs) {
    out.push({ at: [x, r.y + r.h], stub: [x, r.y + r.h + s], dir: 1 });
    out.push({ at: [x, r.y], stub: [x, r.y - s], dir: 3 });
  }
  return r.side ? out.filter((p) => p.dir === SIDE_DIR[r.side!]) : out;
}

/** Direction a line travels when it leaves a shape through each side. */
const SIDE_DIR: Record<Side, Dir> = { right: 0, bottom: 1, left: 2, top: 3 };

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
export function routeOrthogonal(a: Rect, b: Rect, blocks: Rect[], bounds: Rect, arrivedFrom?: Pt, used?: UsedLanes, margin = MARGIN): Pt[] | null {
  const aPoint = a.w === 0 && a.h === 0;
  const bPoint = b.w === 0 && b.h === 0;
  const centre = (r: Rect): Pt => [r.x + r.w / 2, r.cy ?? r.y + r.h / 2];
  let starts = portsOf(a, aPoint, centre(b), margin);
  // Leaving a bend point straight back along the line that arrived would hide the bend.
  if (aPoint && arrivedFrom) {
    const back: Dir = arrivedFrom[0] < a.x ? 2 : arrivedFrom[0] > a.x ? 0 : arrivedFrom[1] < a.y ? 3 : 1;
    starts = starts.filter((p) => p.dir !== back);
  }
  const ends = portsOf(b, bPoint, centre(a), margin);
  // The endpoints themselves are obstacles too (lines leave through a side, never across the shape).
  const solid = [...blocks.map((r) => inflate(r, margin)), ...(aPoint ? [] : [inflate(a, margin)]), ...(bPoint ? [] : [inflate(b, margin)])];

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
  // Only the lines nearest this connection get lanes, so a busy diagram cannot blow up the grid.
  if (used) {
    const lo = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) };
    const hi = { x: Math.max(a.x + a.w, b.x + b.w), y: Math.max(a.y + a.h, b.y + b.h) };
    const dist = (v: number, l: number, h: number) => (v < l ? l - v : v > h ? v - h : 0);
    const nearest = (keys: Iterable<number>, l: number, h: number, min: number, max: number) =>
      [...keys]
        .filter((k) => k >= min && k <= max)
        .sort((p, q) => dist(p, l, h) - dist(q, l, h) || p - q)
        .slice(0, MAX_LANES);
    for (const x of nearest(used.v.keys(), lo.x, hi.x, bounds.x, bounds.x + bounds.w)) (xsSet.add(x - LANE), xsSet.add(x + LANE));
    for (const y of nearest(used.h.keys(), lo.y, hi.y, bounds.y, bounds.y + bounds.h)) (ysSet.add(y - LANE), ysSet.add(y + LANE));
  }
  const xs = [...xsSet].filter((x) => x >= bounds.x && x <= bounds.x + bounds.w).sort((p, q) => p - q);
  const ys = [...ysSet].filter((y) => y >= bounds.y && y <= bounds.y + bounds.h).sort((p, q) => p - q);
  const W = xs.length;
  const H = ys.length;
  // Grid points inside an obstacle, and grid steps whose middle is inside one. Every
  // obstacle edge is a grid line, so a step is either wholly inside or wholly outside.
  // Marked rectangle by rectangle with binary search: cost follows the covered area,
  // not grid size times obstacle count.
  const blocked = new Uint8Array(W * H);
  const hStep = new Uint8Array(W * H); // step (i,j) → (i+1,j)
  const vStep = new Uint8Array(W * H); // step (i,j) → (i,j+1)
  const xm = xs.slice(1).map((x, i) => (x + xs[i]) / 2);
  const ym = ys.slice(1).map((y, j) => (y + ys[j]) / 2);
  for (const r of solid) {
    const [i0, i1] = openRange(xs, r.x, r.x + r.w);
    const [j0, j1] = openRange(ys, r.y, r.y + r.h);
    const [mi0, mi1] = openRange(xm, r.x, r.x + r.w);
    const [mj0, mj1] = openRange(ym, r.y, r.y + r.h);
    for (let j = j0; j < j1; j++) {
      for (let i = i0; i < i1; i++) blocked[j * W + i] = 1;
      for (let i = mi0; i < mi1; i++) hStep[j * W + i] = 1;
    }
    for (let j = mj0; j < mj1; j++) for (let i = i0; i < i1; i++) vStep[j * W + i] = 1;
  }
  const xi = new Map(xs.map((x, i) => [x, i]));
  const yi = new Map(ys.map((y, i) => [y, i]));

  // Is the step from (i,j) in direction d clear?
  const stepOk = (i: number, j: number, d: Dir) => {
    const ni = i + DX[d];
    const nj = j + DY[d];
    if (ni < 0 || nj < 0 || ni >= W || nj >= H || blocked[nj * W + ni]) return false;
    if (d === 0) return !hStep[j * W + i];
    if (d === 2) return !hStep[j * W + ni];
    if (d === 1) return !vStep[j * W + i];
    return !vStep[nj * W + i];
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
  // Lower bound of the remaining cost: distance to the nearest goal, plus the corners
  // the line must still make to get there (right-angle routes have very many equally
  // short paths, and counting corners lets the search skip almost all of them).
  const targets = [...goal.values()].map((p) => ({ x: p.stub[0], y: p.stub[1], tail: Math.abs(p.stub[0] - p.at[0]) + Math.abs(p.stub[1] - p.at[1]) }));
  const h = (i: number, j: number, d: Dir) => {
    let best = Infinity;
    for (const t of targets) {
      const v = Math.abs(t.x - xs[i]) + Math.abs(t.y - ys[j]) + t.tail + BEND * turnsNeeded(t.x - xs[i], t.y - ys[j], d);
      if (v < best) best = v;
    }
    return best;
  };
  for (const p of starts) {
    const i = xi.get(p.stub[0]);
    const j = yi.get(p.stub[1]);
    if (i === undefined || j === undefined || blocked[j * W + i]) continue;
    const s = (j * W + i) * 4 + p.dir;
    const c = Math.abs(p.stub[0] - p.at[0]) + Math.abs(p.stub[1] - p.at[1]);
    if (c < cost[s]) {
      cost[s] = c;
      heap.push(c + GREED * h(i, j, p.dir), s);
    }
  }
  let best = -1;
  let bestCost = Infinity;
  let expansions = 0;
  while (heap.size) {
    if (++expansions > MAX_EXPANSIONS) break;
    const [f, s] = heap.pop();
    const c = cost[s];
    const cell = s >> 2;
    const dir = (s & 3) as Dir;
    const i = cell % W;
    const j = (cell - i) / W;
    const rest = h(i, j, dir);
    if (f - GREED * rest > c + 1e-6) continue; // stale entry
    // Stop once the most promising state left cannot beat the route already found.
    if (c + rest >= bestCost) break;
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
        heap.push(nc + GREED * h(ni, nj, nd), ns);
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

/**
 * Fewest corners needed to reach a point (dx, dy) away when heading `d`, with
 * nothing in the way. Never more than the true number, so the search stays exact.
 */
function turnsNeeded(dx: number, dy: number, d: Dir): number {
  if (dx === 0 && dy === 0) return 0;
  const along = DX[d] * dx + DY[d] * dy; // progress available straight ahead
  const across = DX[d] === 0 ? dx : dy; // offset sideways
  if (across === 0) return along > 0 ? 0 : 2;
  return along > 0 || along === 0 ? 1 : 2;
}

/** Indices [lo, hi) of the sorted values strictly between a and b. */
function openRange(sorted: number[], a: number, b: number): [number, number] {
  const lower = (v: number, strict: boolean) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (strict ? sorted[m] <= v : sorted[m] < v) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  return [lower(a, true), lower(b, false)];
}

/** Removes duplicate and collinear points. */
export function simplify(pts: Pt[], keep?: Pt[]): Pt[] {
  const out: Pt[] = [];
  const kept = (q: Pt) => !!keep && keep.some((k) => k[0] === q[0] && k[1] === q[1]);
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && q[0] === p[0] && q[1] === p[1]) continue;
    const r = out[out.length - 2];
    // Drop q only when it lies between r and p on one line (not where the line turns back).
    const between = (u: number, v: number, w: number) => (u <= v && v <= w) || (u >= v && v >= w);
    const vertical = r && q && r[0] === q[0] && q[0] === p[0] && between(r[1], q[1], p[1]);
    const horizontal = r && q && r[1] === q[1] && q[1] === p[1] && between(r[0], q[0], p[0]);
    // Manual bend points stay as corners even on a straight run, so they keep their handle.
    if ((vertical || horizontal) && !kept(q)) out[out.length - 1] = p;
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

/** Middle of one side of a rectangle. */
export function sideMid(r: Rect, side: Side): Pt {
  return side === 'top' ? [r.x + r.w / 2, r.y] : side === 'bottom' ? [r.x + r.w / 2, r.y + r.h] : side === 'left' ? [r.x, r.y + r.h / 2] : [r.x + r.w, r.y + r.h / 2];
}

/** What a line attaches to: icons include their label, so lines never run through it. */
export function endpointRect(n: DiagramNode): Rect {
  if (n.type !== 'icon') return shapeRect(n);
  // The icon with its label; lines still attach to the icon's own sides.
  const f = footprint(n);
  const label = iconLabelBox(n);
  const x1 = Math.min(n.x, label?.x ?? Infinity);
  const x2 = Math.max(n.x + n.w, label ? label.x + label.w : -Infinity);
  return { x: x1, y: n.y, w: x2 - x1, h: f.h, cy: n.y + n.h / 2, sx: [n.x, n.x + n.w] };
}

/** Straight polyline from shape to shape through the manual bend points. */
function straightPath(ra: Rect, rb: Rect, points: Pt[], fromSide?: Side, toSide?: Side): Pt[] {
  const first = points[0] ?? (toSide ? sideMid(rb, toSide) : [rb.x + rb.w / 2, rb.y + rb.h / 2]);
  const last = points[points.length - 1] ?? (fromSide ? sideMid(ra, fromSide) : [ra.x + ra.w / 2, ra.y + ra.h / 2]);
  const start = fromSide ? sideMid(ra, fromSide) : borderPoint(ra, first[0], first[1]);
  const end = toSide ? sideMid(rb, toSide) : borderPoint(rb, last[0], last[1]);
  const pts = [start, ...points, end];
  // A bend exactly on a border would repeat that point.
  const out = pts.filter((p, k) => k === 0 || p[0] !== pts[k - 1][0] || p[1] !== pts[k - 1][1]);
  return out.length >= 2 ? out : [pts[0], pts[pts.length - 1]];
}

export interface RouteContext {
  obstacles: Array<{ id: string; rect: Rect }>;
  used: UsedLanes;
  /** The diagram's default: right-angled lines go around other shapes. */
  avoid: boolean;
}

export function routeContext(d: Diagram): RouteContext {
  return { obstacles: obstaclesOf(d), used: new UsedLanes(), avoid: !!d.avoidShapes };
}

/** Whether a right-angled line goes around other shapes: its own choice, else the diagram's. */
function avoidsShapes(e: DiagramEdge, ctx: RouteContext): boolean {
  return e.route === 'around' ? true : e.route === 'through' ? false : ctx.avoid;
}

/**
 * Routes every connection of a diagram, in order: each line keeps off the
 * lines routed before it. The canvas, exports and handles all use this.
 */
export function routeAll(d: Diagram): Map<string, Pt[]> {
  // The canvas, the bend handles and exports all ask for the same routes: compute them once per layout.
  const key = layoutKey(d);
  if (cache && cache.key === key && (cache.exact || quick)) return cache.routes;
  const snap = snapshot(d);
  const routes = quick && cache && d.edges.length >= QUICK_MIN_EDGES ? routeChanged(d, cache, snap) : routeAllUncached(d);
  cache = { key, routes, snap, exact: !(quick && cache && d.edges.length >= QUICK_MIN_EDGES) };
  return routes;
}

/** Diagrams with at least this many lines re-route only the lines a drag affects, until it ends. */
const QUICK_MIN_EDGES = 30;
let quick = false;

/**
 * While something is being dragged, re-route only the lines it affects: those attached to what moved,
 * and those passing near where it was or is. The rest keep their routes. Switching it off makes the
 * next call route everything exactly, so a drop always ends with the same lines a fresh load draws.
 */
export function setQuickRouting(on: boolean): void {
  quick = on;
}

interface Snapshot {
  /** Per node: its geometry and the routing obstacle it makes, if any. */
  nodes: Map<string, { sig: string; rects: Rect[] }>;
  /** Per edge: everything about it routing depends on. */
  edges: Map<string, string>;
}

let cache: { key: string; routes: Map<string, Pt[]>; snap: Snapshot; exact: boolean } | null = null;

function snapshot(d: Diagram): Snapshot {
  const nodes = new Map<string, { sig: string; rects: Rect[] }>();
  for (const n of d.nodes) {
    const label = n.type === 'group' ? `${n.label.length}:${n.iconRef ? 1 : 0}` : n.type === 'icon' ? n.label : '';
    const rects =
      n.type === 'icon' || n.type === 'box' || n.type === 'legend' ? [footprint(n)] : n.type === 'group' && n.label ? [groupLabelBand(n)] : [];
    nodes.set(n.id, { sig: `${n.type}|${n.x}|${n.y}|${n.w}|${n.h}|${label}|${n.box?.shape ?? ''}`, rects });
  }
  const edges = new Map<string, string>();
  for (const e of d.edges) edges.set(e.id, JSON.stringify([d.avoidShapes, e.from, e.to, e.route, e.fromSide, e.toSide, e.fromPoint, e.toPoint, e.points]));
  return { nodes, edges };
}

/** Re-routes the lines a change touches; every other line keeps its previous route. */
function routeChanged(d: Diagram, prev: { routes: Map<string, Pt[]>; snap: Snapshot }, snap: Snapshot): Map<string, Pt[]> {
  const changed = new Set<string>();
  const dirty: Rect[] = [];
  const pad = MARGIN + LANE;
  for (const [id, now] of snap.nodes) {
    const before = prev.snap.nodes.get(id);
    if (before?.sig === now.sig) continue;
    changed.add(id);
    for (const r of [...now.rects, ...(before?.rects ?? [])]) dirty.push(inflate(r, pad));
  }
  for (const [id, before] of prev.snap.nodes) {
    if (snap.nodes.has(id)) continue;
    changed.add(id);
    for (const r of before.rects) dirty.push(inflate(r, pad));
  }
  const redo = (e: DiagramEdge): boolean => {
    const old = prev.routes.get(e.id);
    if (!old || prev.snap.edges.get(e.id) !== snap.edges.get(e.id)) return true;
    if (changed.has(e.from) || changed.has(e.to)) return true;
    for (let k = 1; k < old.length; k++) for (const r of dirty) if (segmentHitsRect(old[k - 1], old[k], r)) return true;
    return false;
  };
  const ctx = routeContext(d);
  const nodes = new Map(d.nodes.map((n) => [n.id, n]));
  const out = new Map<string, Pt[]>();
  const todo: DiagramEdge[] = [];
  // Lines that stay put go in first, so the re-routed ones keep off them.
  for (const e of d.edges) {
    if (redo(e)) todo.push(e);
    else {
      const pts = prev.routes.get(e.id)!;
      out.set(e.id, pts);
      ctx.used.add(pts);
    }
  }
  for (const e of todo) {
    const pts = edgePath(d, e, ctx, nodes);
    if (!pts) continue;
    out.set(e.id, clipEnds(pts, nodes.get(e.from), nodes.get(e.to), e.points, d.fileShapes));
    ctx.used.add(pts);
  }
  // Keep the diagram's order, which the canvas draws in.
  return new Map(d.edges.filter((e) => out.has(e.id)).map((e) => [e.id, out.get(e.id)!]));
}

/** Everything routing depends on, and nothing else (colours, styles and the labels of lines do not matter). */
function layoutKey(d: Diagram): string {
  const parts: Array<string | number> = [];
  for (const n of d.nodes) parts.push(n.id, n.type, n.x, n.y, n.w, n.h, n.type === 'group' ? `${n.label.length}:${n.iconRef ? 1 : 0}` : n.type === 'icon' ? n.label : (n.box?.shape ?? ''));
  parts.push('|', d.avoidShapes ? 1 : 0);
  // Where lines end depends on the outlines of file shapes.
  for (const [k, s] of Object.entries(d.fileShapes ?? {})) parts.push(k, s.paths.map((p) => p.d.length).join());
  for (const e of d.edges) parts.push(e.id, e.from, e.to, e.route ?? '', e.fromSide ?? '', e.toSide ?? '', JSON.stringify([e.fromPoint, e.toPoint, e.points]));
  return JSON.stringify(parts);
}

function routeAllUncached(d: Diagram): Map<string, Pt[]> {
  const ctx = routeContext(d);
  const nodes = new Map(d.nodes.map((n) => [n.id, n]));
  const out = new Map<string, Pt[]>();
  for (const e of d.edges) {
    const pts = edgePath(d, e, ctx, nodes);
    if (!pts) continue;
    // Lanes are kept from the routes as planned; only what is drawn ends on the shapes' outlines.
    out.set(e.id, clipEnds(pts, nodes.get(e.from), nodes.get(e.to), e.points, d.fileShapes));
    ctx.used.add(pts);
  }
  return out;
}

/** The polyline one connection is drawn with (lines already in `ctx.used` are avoided). */
export function edgePath(d: Diagram, e: DiagramEdge, ctx: RouteContext = routeContext(d), byId?: Map<string, DiagramNode>): Pt[] | null {
  const find = (id: string) => byId ? byId.get(id) : d.nodes.find((n) => n.id === id);
  const a = e.from ? find(e.from) : undefined;
  const b = e.to ? find(e.to) : undefined;
  const ra = a ? shapeRect(a) : e.fromPoint && { ...e.fromPoint, w: 0, h: 0 };
  const rb = b ? shapeRect(b) : e.toPoint && { ...e.toPoint, w: 0, h: 0 };
  if (!ra || !rb) return null;
  const points = (e.points ?? []).map((p) => [p.x, p.y] as Pt);
  const loop = !!a && a === b;
  if (loop && !points.length) {
    const right = ra.x + ra.w;
    const midX = ra.x + ra.w / 2;
    const midY = ra.y + ra.h / 2;
    return [[right, midY], [right + 30, midY], [right + 30, ra.y - 30], [midX, ra.y - 30], [midX, ra.y]];
  }
  const fromSide = a ? e.fromSide : undefined;
  const toSide = b ? e.toSide : undefined;
  const straight = () => straightPath(ra, rb, points, fromSide, toSide);
  if (e.route === 'straight' || (!loop && (containsRect(ra, rb) || containsRect(rb, ra)))) return straight();
  const start: Rect = a ? { ...endpointRect(a), ...(fromSide ? { side: fromSide } : {}) } : ra;
  const end: Rect = b ? { ...endpointRect(b), ...(toSide ? { side: toSide } : {}) } : rb;
  const stops: Rect[] = [start, ...points.map(([x, y]) => ({ x, y, w: 0, h: 0 })), end];
  // Attached shapes are walls for the legs between bend points.
  const ends = [...(a ? [{ id: a.id, rect: start }] : []), ...(b && !loop ? [{ id: b.id, rect: end }] : [])];
  const endIds = ends.map((x) => x.id);
  const out: Pt[] = [];
  for (let k = 0; k < stops.length - 1; k++) {
    const skip = [...(k === 0 ? [e.from] : []), ...(k === stops.length - 2 ? [e.to] : [])];
    const walls = ends.filter((x) => !skip.includes(x.id) && x.rect !== stops[k] && x.rect !== stops[k + 1]);
    const [s0, s1] = [stops[k], stops[k + 1]];
    const leg = isPoint(s1) && !isPoint(s0) && nearRect(s0, s1)
      ? attach([s1.x, s1.y], s0).reverse()
      : isPoint(s0) && !isPoint(s1) && nearRect(s1, s0)
        ? attach([s0.x, s0.y], s1)
        : routeLeg(s0, s1, ctx, endIds, walls, out.length >= 2 ? out[out.length - 2] : undefined, avoidsShapes(e, ctx));
    if (!leg) return straight();
    out.push(...(out.length ? leg.slice(1) : leg));
  }
  return simplify(out, points);
}

const isPoint = (r: Rect) => r.w === 0 && r.h === 0;

/**
 * Right-angle link from a bend point placed on, inside or right next to a shape,
 * to the nearest point of that shape's border (there is no room to route around).
 */
function attach(p: Pt, r: Rect): Pt[] {
  const [x, y] = p;
  const x2 = r.x + r.w;
  const y2 = r.y + r.h;
  const inX = x >= r.x && x <= x2;
  const inY = y >= r.y && y <= y2;
  if (inX && inY) {
    // Inside: out through the nearest side.
    const d = [x - r.x, x2 - x, y - r.y, y2 - y];
    const m = d.indexOf(Math.min(...d));
    const q: Pt = m === 0 ? [r.x, y] : m === 1 ? [x2, y] : m === 2 ? [x, r.y] : [x, y2];
    return simplify([p, q]);
  }
  const cx = Math.min(Math.max(x, r.x), x2);
  const cy = Math.min(Math.max(y, r.y), y2);
  if (inX || inY) return simplify([p, [cx, cy]]);
  // Beside a corner: across, then onto the corner's side.
  return simplify([p, [cx, y], [cx, cy]]);
}

/** Is the point (zero-size rect) `p` within `m` of the rectangle `r`, border included? */
const within = (r: Rect, p: Rect, m: number) => p.x >= r.x - m && p.x <= r.x + r.w + m && p.y >= r.y - m && p.y <= r.y + r.h + m;
/** A bend this close to an end shape has no room to route round: it is joined to the shape directly. */
const nearRect = (r: Rect, p: Rect) => within(r, p, MARGIN + 1);

function routeLeg(s: Rect, t: Rect, ctx: RouteContext, endpoints: string[], walls: Array<{ id: string; rect: Rect }>, arrivedFrom?: Pt, aroundShapes = true): Pt[] | null {
  const pinned = !!(s.side || t.side);
  const tries: Array<{ pad: number; avoid: boolean; margin: number; unpin?: boolean }> = !aroundShapes
    ? [
        // Through other shapes: only the line's own ends are walls, so it never runs back through them.
        { pad: CORRIDOR, avoid: false, margin: MARGIN },
        { pad: CORRIDOR, avoid: false, margin: TIGHT_MARGIN },
        ...(pinned ? [{ pad: CORRIDOR, avoid: false, margin: TIGHT_MARGIN, unpin: true }] : []),
      ]
    : [
    { pad: CORRIDOR, avoid: true, margin: MARGIN },
    { pad: CORRIDOR * 3, avoid: true, margin: MARGIN },
    // Packed tightly: squeeze through gaps narrower than the usual clearance.
    { pad: CORRIDOR * 3, avoid: true, margin: TIGHT_MARGIN },
    // A pinned side covered by another shape: let the line choose its side rather than cut through.
    ...(pinned ? [{ pad: CORRIDOR * 3, avoid: true, margin: TIGHT_MARGIN, unpin: true }] : []),
    // Walled in: still draw right angles, just not around the other shapes.
    { pad: CORRIDOR, avoid: false, margin: MARGIN },
  ];
  for (const { pad, avoid, margin, unpin } of tries) {
    if (unpin) {
      s = { ...s, side: undefined };
      t = { ...t, side: undefined };
    }
    const x1 = Math.min(s.x, t.x) - pad;
    const y1 = Math.min(s.y, t.y) - pad;
    const x2 = Math.max(s.x + s.w, t.x + t.w) + pad;
    const y2 = Math.max(s.y + s.h, t.y + t.h) + pad;
    const bounds = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    const candidates = avoid ? [...ctx.obstacles.filter((o) => !endpoints.includes(o.id)), ...walls] : walls;
    const blocks = candidates
      .filter((o) => intersects(o.rect, bounds))
      // Never treat an area an end or a bend point sits in (e.g. a box under an icon) as a wall.
      // A bend only switches off a shape it is actually on; one merely close to a shape is
      // handled by the tight-clearance try.
      .filter((o) => (isPoint(s) ? !within(o.rect, s, TIGHT_MARGIN) : !intersects(o.rect, s)) && (isPoint(t) ? !within(o.rect, t, TIGHT_MARGIN) : !intersects(o.rect, t)))
      .map((o) => o.rect);
    const path = routeOrthogonal(s, t, blocks, bounds, arrivedFrom, ctx.used, margin);
    if (path) return path;
  }
  return null;
}

/** Point half-way along a polyline (or `at` of the way), for the label. */
export function midpoint(pts: Pt[], at = 0.5): Pt {
  let total = 0;
  for (let k = 1; k < pts.length; k++) total += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
  let left = total * at;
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
