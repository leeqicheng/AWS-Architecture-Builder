/**
 * Ends lines on the drawn outline of a shape. The router works with bounding boxes; for a diamond,
 * an ellipse and the like the drawing is smaller, so the end segment is run on (or cut back) along
 * its own direction until it meets the outline. Pure module (no DOM).
 */
import type { DiagramNode } from './model.ts';
import { shapeById, type ShapeDef } from './shapes.ts';
import { fileShapeOf, scalePath, type FileShape, type FileShapes } from './file-shapes.ts';

type Pt = [number, number];

/** Straight pieces a curve is cut into. */
const STEPS = 16;

/** The subpaths of a path made of absolute M, L, C, Q and Z, as polylines. */
export function flatten(path: string): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  for (const [, cmd, args] of path.matchAll(/([MLCQZ])([^MLCQZ]*)/g)) {
    const v = args.trim().split(/[\s,]+/).map(Number);
    const p = (i: number): Pt => [v[i], v[i + 1]];
    if (cmd === 'M') out.push((cur = [p(0)]));
    else if (cmd === 'L') cur.push(p(0));
    else if (cmd === 'Z') cur.push(cur[0]);
    else {
      // Bézier curve: de Casteljau at even steps.
      const ctrl = [cur[cur.length - 1], p(0), p(2), ...(cmd === 'C' ? [p(4)] : [])];
      for (let k = 1; k <= STEPS; k++) {
        const t = k / STEPS;
        let q = ctrl;
        while (q.length > 1) q = q.slice(1).map((b, i): Pt => [q[i][0] + (b[0] - q[i][0]) * t, q[i][1] + (b[1] - q[i][1]) * t]);
        cur.push(q[0]);
      }
    }
  }
  return out;
}

/** Outlines already flattened: many lines, and every redraw, ask for the same few. */
const cache = new Map<string, Pt[][]>();

function outlineOf(shape: ShapeDef, w: number, h: number): Pt[][] {
  const key = `${shape.id}|${w}|${h}`;
  let got = cache.get(key);
  if (!got) {
    if (cache.size > 500) cache.clear();
    cache.set(key, (got = flatten(shape.path(w, h))));
  }
  return got;
}

/** File shapes as catalogue-like shapes, by object: two diagrams may use one key for different outlines. */
const fileDefs = new WeakMap<FileShape, ShapeDef>();
let fileCount = 0;

function fileDef(shape: FileShape): ShapeDef | undefined {
  let def = fileDefs.get(shape);
  if (!def) {
    // Lines end on the filled parts; a mere line drawing has no inside to end on.
    const solid = shape.paths.filter((p) => p.fill);
    def = {
      id: `file#${++fileCount}`,
      name: shape.name,
      group: 'Basic',
      defaultSize: { w: shape.w, h: shape.h },
      open: !solid.length,
      path: (w, h) => solid.map((p) => scalePath(p.d, w, h)).join(''),
    };
    fileDefs.set(shape, def);
  }
  return def;
}

/** The shape of a node whose outline differs from its box, if it has one. */
export function outlinedShape(n: DiagramNode | undefined, files?: FileShapes): ShapeDef | undefined {
  if (n?.type !== 'box' || !n.box) return undefined;
  const file = fileShapeOf(n.box.shape, files);
  const s = file ? fileDef(file) : shapeById(n.box.shape);
  return s && !s.rectangular && !s.open ? s : undefined;
}

/**
 * Where a ray from `from` through `towards` first meets the node's outline. Null when it misses, when
 * the node is a plain box, or when `from` is inside the box (there is no outside to come from).
 */
export function outlineHit(from: Pt, towards: Pt, n: DiagramNode | undefined, files?: FileShapes): Pt | null {
  const shape = outlinedShape(n, files);
  if (!shape || !n) return null;
  if (from[0] > n.x && from[0] < n.x + n.w && from[1] > n.y && from[1] < n.y + n.h) return null;
  const ox = from[0] - n.x;
  const oy = from[1] - n.y;
  const dx = towards[0] - from[0];
  const dy = towards[1] - from[1];
  let best = Infinity;
  for (const sub of outlineOf(shape, n.w, n.h)) {
    for (let k = 1; k < sub.length; k++) {
      const [ax, ay] = sub[k - 1];
      const ex = sub[k][0] - ax;
      const ey = sub[k][1] - ay;
      const cross = dx * ey - dy * ex;
      if (Math.abs(cross) < 1e-9) continue; // parallel: the neighbouring pieces meet the ray
      const t = ((ax - ox) * ey - (ay - oy) * ex) / cross;
      const u = ((ax - ox) * dy - (ay - oy) * dx) / cross;
      if (t > 1e-6 && t < best && u >= -1e-6 && u <= 1 + 1e-6) best = t;
    }
  }
  return best === Infinity ? null : [from[0] + dx * best, from[1] + dy * best];
}

/**
 * The line with its first and last segment ending on the outlines of the shapes they are attached to.
 * An end that is also a manual bend point stays in the line: it is run on from there instead.
 */
export function clipEnds(pts: Pt[], a: DiagramNode | undefined, b: DiagramNode | undefined, bends: ReadonlyArray<{ x: number; y: number }> = [], files?: FileShapes): Pt[] {
  if (pts.length < 2 || (!outlinedShape(a, files) && !outlinedShape(b, files))) return pts;
  const last = pts.length - 1;
  const moved = (hit: Pt | null, p: Pt): hit is Pt => !!hit && Math.hypot(hit[0] - p[0], hit[1] - p[1]) > 0.01;
  const bend = ([x, y]: Pt) => bends.some((q) => q.x === x && q.y === y);
  const start = outlineHit(pts[1], pts[0], a, files);
  const end = outlineHit(pts[last - 1], pts[last], b, files);
  const out = pts.slice();
  if (moved(end, pts[last])) out.splice(bend(pts[last]) ? last + 1 : last, bend(pts[last]) ? 0 : 1, end);
  if (moved(start, pts[0])) out.splice(0, bend(pts[0]) ? 0 : 1, start);
  return out;
}
