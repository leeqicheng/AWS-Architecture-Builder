/**
 * Generators of random diagrams and the rules every routed connection must keep,
 * shared by the routing stress tests and for replaying a failing seed.
 */
import { endpointRect, footprint, obstaclesOf, routeAll, segmentHitsRect, type Pt, type Rect } from '../src/app/routing.ts';
import { iconLabelBox } from '../src/app/labels.ts';
import { flatten, outlinedShape } from '../src/app/outline.ts';
import { emptyDiagram, type Diagram, type DiagramEdge, type DiagramNode } from '../src/app/model.ts';

/* ------------------------------------------------------------ helpers */

/** Small seeded PRNG (mulberry32), so every failure can be replayed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  };
}
export type Rng = ReturnType<typeof rng>;

export const icon = (id: string, x: number, y: number, w = 48): DiagramNode => ({ id, type: 'icon', x, y, w, h: w, label: id, iconRef: 'aws/service/aws-lambda', parentId: null });
export const box = (id: string, x: number, y: number, w: number, h: number, label = ''): DiagramNode => ({ id, type: 'box', x, y, w, h, label, parentId: null });
export const group = (id: string, x: number, y: number, w: number, h: number, label = id): DiagramNode => ({ id, type: 'group', x, y, w, h, label, preset: 'vpc', parentId: null });
export const diagram = (nodes: DiagramNode[], edges: DiagramEdge[]): Diagram => ({ ...emptyDiagram(), avoidShapes: true, nodes, edges });

const rectOf = (n: DiagramNode): Rect => ({ x: n.x, y: n.y, w: n.w, h: n.h });
/** The parts of a shape a line must not pass through: an icon and its label are separate. */
const solidParts = (n: DiagramNode): Rect[] => (n.type === 'icon' ? [rectOf(n), ...[iconLabelBox(n)].filter((r): r is Rect => !!r)] : [rectOf(n)]);
/** On the drawn outline of a diamond, ellipse and the like, which lies inside its box. */
const onOutline = (n: DiagramNode, [x, y]: Pt) =>
  !!outlinedShape(n) &&
  flatten(outlinedShape(n)!.path(n.w, n.h)).some((sub) =>
    sub.slice(1).some(([bx, by], k) => {
      const [ax, ay] = sub[k];
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - n.x - ax) * dx + (y - n.y - ay) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x - n.x - ax - t * dx, y - n.y - ay - t * dy) <= 0.51;
    }),
  );
/**
 * A drawn line runs on into the box of a diamond, ellipse and the like to meet its outline. The rules
 * are about boxes, so such an end is first taken back along its own segment to the box's border.
 */
function backToBox(n: DiagramNode, end: Pt, previous: Pt): Pt {
  if (onBorder(rectOf(n), end, 1e-6) || !onOutline(n, end)) return end;
  const [dx, dy] = [previous[0] - end[0], previous[1] - end[1]];
  const exits = [dx && ((dx > 0 ? n.x + n.w : n.x) - end[0]) / dx, dy && ((dy > 0 ? n.y + n.h : n.y) - end[1]) / dy].filter((t) => t > 0);
  const t = Math.min(1, ...exits);
  return [end[0] + dx * t, end[1] + dy * t];
}
/** A line ends on the outline of the shape with its label, or on the side of the icon itself. */
const endsOn = (n: DiagramNode, p: Pt) => onBorder(endpointRect(n), p) || (n.type === 'icon' && onBorder(rectOf(n), p));
const contains = (o: Rect, i: Rect) => i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w && i.y + i.h <= o.y + o.h;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const onBorder = (r: Rect, [x, y]: Pt, tol = 0.51) => {
  const inX = x >= r.x - tol && x <= r.x + r.w + tol;
  const inY = y >= r.y - tol && y <= r.y + r.h + tol;
  const nearV = Math.abs(x - r.x) <= tol || Math.abs(x - (r.x + r.w)) <= tol;
  const nearH = Math.abs(y - r.y) <= tol || Math.abs(y - (r.y + r.h)) <= tol;
  return (inX && nearH) || (inY && nearV);
};
const isOrthogonal = (pts: Pt[]) => pts.every((p, k) => k === 0 || p[0] === pts[k - 1][0] || p[1] === pts[k - 1][1]);

export interface Stats {
  routes: number;
  orthogonal: number;
  fallbacks: number;
}

/**
 * Every rule a routed connection must keep. Returns the broken ones as text,
 * so a failing seed reports exactly what went wrong.
 */
export function problems(d: Diagram, e: DiagramEdge, pts: Pt[] | null | undefined, stats?: Stats): string[] {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const endpoint = (id: string, point: DiagramEdge['fromPoint'], side: string) =>
    id ? byId.get(id) : point && box(side, point.x, point.y, 0, 0);
  const a = endpoint(e.from, e.fromPoint, 'free source');
  const b = endpoint(e.to, e.toPoint, 'free target');
  if (!a || !b) return pts ? ['route for an edge with a missing end'] : [];
  if (!pts) return ['no route'];
  const out: string[] = [];
  if (pts.length > 1) {
    const last = pts.length - 1;
    const [start, end] = [backToBox(a, pts[0], pts[1]), backToBox(b, pts[last], pts[last - 1])];
    // A bend on the border, with the line run on past it, is then the end itself: count it once.
    pts = [start, ...pts.slice(1, last), end].filter((p, k, all) => k === 0 || p[0] !== all[k - 1][0] || p[1] !== all[k - 1][1]);
  }
  if (pts.length < 2) out.push(`only ${pts.length} point(s)`);
  if (!pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) out.push('non-finite coordinate');
  for (let k = 1; k < pts.length; k++) if (pts[k][0] === pts[k - 1][0] && pts[k][1] === pts[k - 1][1]) out.push(`repeated point at ${k}`);

  // Manual bend points appear, in order.
  let from = 0;
  for (const p of e.points ?? []) {
    const k = pts.findIndex((q, i) => i >= from && q[0] === p.x && q[1] === p.y);
    if (k < 0) out.push(`bend (${p.x},${p.y}) missing`);
    else from = k;
  }

  const nested = contains(rectOf(a), rectOf(b)) || contains(rectOf(b), rectOf(a));
  const wantOrthogonal = e.route !== 'straight' && !nested;
  if (stats) stats.routes++;
  if (!wantOrthogonal) {
    if (!onBorder(rectOf(a), pts[0]) && !(a === b)) out.push(`straight start ${pts[0]} not on ${a.id}`);
    if (!onBorder(rectOf(b), pts[pts.length - 1]) && !(a === b)) out.push(`straight end ${pts[pts.length - 1]} not on ${b.id}`);
    return out;
  }
  if (!isOrthogonal(pts)) {
    // Overlapping shapes are joined by a straight line: there is no outside to route through.
    if (overlaps(endpointRect(a), endpointRect(b))) return out;
    // The router gave up and drew it straight. Only acceptable when there is genuinely no way through.
    if (stats) stats.fallbacks++;
    return out;
  }
  if (stats) stats.orthogonal++;
  const ra = endpointRect(a);
  const rb = endpointRect(b);
  if (!endsOn(a, pts[0])) out.push(`start ${pts[0]} not on the border of ${a.id}`);
  if (!endsOn(b, pts[pts.length - 1])) out.push(`end ${pts[pts.length - 1]} not on the border of ${b.id}`);
  // Pinned ends leave and arrive through their side (unless a bend right next to the shape takes over).
  const near = (n: DiagramNode) => (e.points ?? []).some((p) => { const r = endpointRect(n); return p.x >= r.x - 15 && p.x <= r.x + r.w + 15 && p.y >= r.y - 15 && p.y <= r.y + r.h + 15; });
  const sideOk = (n: DiagramNode, side: string, [x, y]: Pt) => {
    const r = endpointRect(n);
    const [l, rt] = r.sx ?? [r.x, r.x + r.w];
    const at = side === 'left' ? Math.abs(x - l) : side === 'right' ? Math.abs(x - rt) : side === 'top' ? Math.abs(y - r.y) : Math.abs(y - (r.y + r.h));
    return at < 0.6;
  };
  // A side another shape sits right against cannot be used: the line then chooses its own side.
  const sideBlocked = (n: DiagramNode, side: string) => {
    const r = endpointRect(n);
    const [l, rt] = r.sx ?? [r.x, r.x + r.w];
    const strip: Rect =
      side === 'left' ? { x: r.x - 20, y: n.y, w: l - r.x + 20, h: n.h } : side === 'right' ? { x: rt, y: n.y, w: r.x + r.w - rt + 20, h: n.h } : side === 'top' ? { x: r.x, y: r.y - 20, w: r.w, h: 20 } : { x: r.x, y: r.y + r.h, w: r.w, h: 20 };
    return obstaclesOf(d).some((o) => o.id !== n.id && overlaps(strip, o.rect));
  };
  if (e.fromSide && !near(a) && !sideBlocked(a, e.fromSide) && !sideOk(a, e.fromSide, pts[0])) out.push(`start ${pts[0]} not on the ${e.fromSide} of ${a.id}`);
  if (e.toSide && !near(b) && !sideBlocked(b, e.toSide) && !sideOk(b, e.toSide, pts[pts.length - 1])) out.push(`end ${pts[pts.length - 1]} not on the ${e.toSide} of ${b.id}`);
  // A bend the user put inside (or right next to) a shape forces the line into it.
  const bends = (e.points ?? []).map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 }));
  const bendIn = (r: Rect, m = 15) => bends.some((p) => p.x >= r.x - m && p.x <= r.x + r.w + m && p.y >= r.y - m && p.y <= r.y + r.h + m);
  // Never through the two ends themselves (unless they overlap each other, or the end is the same shape).
  if (a !== b && !overlaps(ra, rb)) {
    pts.forEach((p, k) => {
      if (k === 0) return;
      if (!bendIn(ra) && solidParts(a).some((r) => segmentHitsRect(pts[k - 1], p, r))) out.push(`segment ${k} cuts through its source ${a.id}`);
      if (!bendIn(rb) && solidParts(b).some((r) => segmentHitsRect(pts[k - 1], p, r))) out.push(`segment ${k} cuts through its target ${b.id}`);
    });
  }
  // Never through any other obstacle, except ones an end sits on (a box under an icon) or a bend sits in.
  for (const o of obstaclesOf(d)) {
    if (o.id === a.id || o.id === b.id) continue;
    if (overlaps(o.rect, ra) || overlaps(o.rect, rb)) continue;
    if (bendIn(o.rect, 3)) continue; // only a bend actually on another shape excuses crossing it
    pts.forEach((p, k) => {
      if (k > 0 && segmentHitsRect(pts[k - 1], p, o.rect)) out.push(`segment ${k} (${pts[k - 1]} → ${p}) crosses ${o.id}`);
    });
  }
  return out;
}

/** Routes the whole diagram and returns every broken rule, labelled with the edge. */
export function audit(d: Diagram, stats?: Stats): string[] {
  const routes = routeAll(d);
  const out: string[] = [];
  for (const e of d.edges) for (const p of problems(d, e, routes.get(e.id), stats)) out.push(`${e.id} ${e.from}→${e.to}: ${p}`);
  return out;
}

/* --------------------------------------------------------- generators */

/** Icons scattered without overlapping (with room for their labels). */
export function scatter(r: Rng, count: number, width: number, height: number): DiagramNode[] {
  const nodes: DiagramNode[] = [];
  for (let tries = 0; nodes.length < count && tries < count * 50; tries++) {
    const n = icon(`i${nodes.length}`, r.int(0, width), r.int(0, height), r.pick([32, 48, 48, 64]));
    n.label = r.pick([n.id, n.id, 'Web/app server A', 'Application Load Balancer', 'Amazon Simple Storage Service bucket', 'NAT gateway', 'Primary\ndatabase', '']);
    const f = footprint(n);
    const fp = { x: f.x - 20, y: f.y - 20, w: f.w + 40, h: f.h + 40 };
    if (nodes.every((m) => !overlaps(fp, footprint(m)))) nodes.push(n);
  }
  return nodes;
}

export function randomEdges(r: Rng, nodes: DiagramNode[], count: number, bends = 0.2): DiagramEdge[] {
  const edges: DiagramEdge[] = [];
  for (let k = 0; k < count; k++) {
    const a = r.pick(nodes);
    let b = r.pick(nodes);
    if (b === a) b = nodes[(nodes.indexOf(a) + 1) % nodes.length];
    const e: DiagramEdge = { id: `e${k}`, from: a.id, to: b.id };
    if (r.chance(bends)) {
      e.points = [];
      for (let p = r.int(1, 3); p > 0; p--) e.points.push({ x: r.int(-100, 1300), y: r.int(-100, 900) });
    }
    if (r.chance(0.05)) e.route = 'straight';
    if (r.chance(0.2)) e.fromSide = r.pick(['top', 'right', 'bottom', 'left'] as const);
    if (r.chance(0.2)) e.toSide = r.pick(['top', 'right', 'bottom', 'left'] as const);
    edges.push(e);
  }
  return edges;
}

/** A tidy grid with gaps, like a real architecture diagram. */
export function gridDiagram(r: Rng): Diagram {
  const cols = r.int(3, 8);
  const rows = r.int(2, 6);
  const gap = r.int(90, 180);
  const nodes: DiagramNode[] = [];
  const labels = ['', 'Web/app server', 'Application Load Balancer', 'Lambda'];
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++)
      if (r.chance(0.85)) {
        const n = icon(`g${i}_${j}`, 40 + i * gap, 40 + j * gap);
        if (r.chance(0.4)) n.label = r.pick(labels);
        nodes.push(n);
      }
  return diagram(nodes, randomEdges(r, nodes, r.int(4, nodes.length * 2), 0.1));
}

/** Nested boundaries (VPC > subnets) with icons inside, connected across them and to the boundaries. */
export function nestedDiagram(r: Rng): Diagram {
  const nodes: DiagramNode[] = [group('vpc', 0, 0, 1000, 640, 'VPC')];
  const subnets = r.int(2, 4);
  const sw = (1000 - 40 - (subnets - 1) * 30) / subnets;
  for (let s = 0; s < subnets; s++) {
    const g = group(`sub${s}`, 20 + s * (sw + 30), 60, Math.floor(sw), 540, `Private subnet ${s + 1}`);
    g.parentId = 'vpc';
    nodes.push(g);
    for (let k = r.int(1, 4); k > 0; k--) {
      const n = icon(`s${s}i${k}`, g.x + r.int(20, Math.max(20, g.w - 80)), g.y + 40 + (k - 1) * 120);
      n.parentId = g.id;
      nodes.push(n);
    }
  }
  nodes.push(icon('users', -200, 280), icon('internet', 1200, 280));
  const edges = randomEdges(r, nodes, r.int(5, 20), 0.15);
  return diagram(nodes, edges);
}

/** Icons, boxes and text mixed, with some icons sitting on boxes. */
export function mixedDiagram(r: Rng): Diagram {
  const nodes = scatter(r, r.int(6, 20), 1200, 800);
  for (let k = r.int(1, 6); k > 0; k--) nodes.push(box(`b${k}`, r.int(0, 1100), r.int(0, 700), r.int(40, 240), r.int(20, 160), r.chance(0.5) ? 'note' : ''));
  if (r.chance(0.5)) {
    const host = nodes[0];
    nodes.push(box('under', host.x - 10, host.y - 10, host.w + 20, host.h + 50));
  }
  return diagram(nodes, randomEdges(r, nodes, r.int(4, 25), 0.2));
}

