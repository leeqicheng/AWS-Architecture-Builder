/**
 * The geometry rows of a Visio shape as path segments, in the shape's own coordinates (inches, origin
 * bottom-left, y up). Follows the row types of Microsoft's published file format reference. Cell formulas
 * are never evaluated; only the number lists of the NURBS(…) and POLYLINE(…) values are read. Pure module.
 */
import { ellipseArc, type Pt, type Segment } from './file-shapes.ts';

export interface Row {
  type: string;
  /** Cached values of the row's cells. */
  cells: Record<string, string>;
}

const MAX_POINTS = 500;

/** The circular arc from `p0` through `mid` to `p1` as cubic curves; a line if the three are in a line. */
function threePointArc(p0: Pt, mid: Pt, p1: Pt): Segment[] {
  const line: Segment[] = [{ c: 'L', p: [p1] }];
  const [ax, ay] = [mid[0] - p0[0], mid[1] - p0[1]];
  const [bx, by] = [p1[0] - p0[0], p1[1] - p0[1]];
  const cross = 2 * (ax * by - ay * bx);
  if (Math.abs(cross) <= 1e-9 * Math.hypot(ax, ay) * Math.hypot(bx, by) || !Number.isFinite(cross)) return line;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const cx = p0[0] + (by * a2 - ay * b2) / cross;
  const cy = p0[1] + (ax * b2 - bx * a2) / cross;
  const r = Math.hypot(p0[0] - cx, p0[1] - cy);
  const angle = (p: Pt) => Math.atan2(p[1] - cy, p[0] - cx);
  const a0 = angle(p0);
  const ccw = (a: number) => (((a - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  let turn = ccw(angle(p1));
  if (ccw(angle(mid)) > turn) turn -= 2 * Math.PI;
  const at = ([u, v]: Pt): Pt => [cx + r * u, cy + r * v];
  const out = ellipseArc(a0, turn).map((s): Segment => ({ c: 'C', p: [at(s[0]), at(s[1]), at(s[2])] }));
  (out[out.length - 1].p as Pt[])[2] = p1;
  return out;
}

/** An arc bulging `bow` from the middle of its chord; positive runs anticlockwise. */
function bowArc(p0: Pt, p1: Pt, bow: number): Segment[] {
  const [dx, dy] = [p1[0] - p0[0], p1[1] - p0[1]];
  const chord = Math.hypot(dx, dy);
  if (!chord || Math.abs(bow) < 1e-6) return [{ c: 'L', p: [p1] }];
  const mid: Pt = [p0[0] + dx / 2 + (bow * dy) / chord, p0[1] + dy / 2 - (bow * dx) / chord];
  return threePointArc(p0, mid, p1);
}

/** An elliptical arc through `ctrl`: the major axis at `angle`, `ratio` times the minor one. */
function ellipticalArc(p0: Pt, p1: Pt, ctrl: Pt, angle: number, ratio: number): Segment[] {
  if (!(ratio > 0) || !Number.isFinite(angle)) return [{ c: 'L', p: [p1] }];
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  // Turned and stretched so that the ellipse is a circle, then back.
  const to = ([x, y]: Pt): Pt => [x * cos + y * sin, (y * cos - x * sin) * ratio];
  const back = ([u, v]: Pt): Pt => [u * cos - (v / ratio) * sin, u * sin + (v / ratio) * cos];
  return threePointArc(to(p0), to(ctrl), to(p1)).map((s) => ({ c: s.c, p: s.p.map(back) }) as Segment);
}

/** A whole ellipse from its centre and the ends of two radii. */
export function ellipseSegments([cx, cy]: Pt, a: Pt, b: Pt): Segment[] {
  const [ux, uy] = [a[0] - cx, a[1] - cy];
  const [vx, vy] = [b[0] - cx, b[1] - cy];
  const at = ([s, t]: Pt): Pt => [cx + ux * s + vx * t, cy + uy * s + vy * t];
  return [{ c: 'M', p: [at([1, 0])] }, ...ellipseArc(0, 2 * Math.PI).map((s): Segment => ({ c: 'C', p: [at(s[0]), at(s[1]), at(s[2])] })), { c: 'Z', p: [] }];
}

/** The numbers of a `NAME(1, 2, …)` value; empty if it is anything else. */
function numberList(name: string, value: string | undefined): number[] {
  const m = new RegExp(`^\\s*${name}\\s*\\(([-+0-9eE.,\\s]*)\\)\\s*$`, 'i').exec(value ?? '');
  if (!m) return [];
  const list = m[1].split(',').slice(0, 4 * MAX_POINTS + 4).map(Number);
  return list.every(Number.isFinite) ? list : [];
}

/** Points along a rational B-spline (Cox–de Boor). */
function nurbs(ctrl: Array<{ p: Pt; knot: number; w: number }>, lastKnot: number, degree: number): Pt[] {
  const n = ctrl.length;
  const fallback = ctrl.map((c) => c.p);
  degree = Math.min(Math.round(degree), n - 1);
  if (!(degree >= 1 && degree <= 9)) return fallback;
  const knots = ctrl.map((c) => c.knot);
  while (knots.length < n + degree + 1) knots.push(lastKnot);
  if (knots.some((k, i) => i && k < knots[i - 1])) return fallback;
  const [lo, hi] = [knots[degree], knots[n]];
  if (!(hi > lo)) return fallback;
  const samples = Math.min(600, n * 12);
  const out: Pt[] = [];
  let span = degree;
  for (let s = 0; s <= samples; s++) {
    const t = s === samples ? hi - (hi - lo) * 1e-9 : lo + ((hi - lo) * s) / samples;
    while (span < n - 1 && t >= knots[span + 1]) span++;
    const pts: number[][] = [];
    for (let j = 0; j <= degree; j++) {
      const c = ctrl[span - degree + j];
      pts.push([c.p[0] * c.w, c.p[1] * c.w, c.w]);
    }
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = span - degree + j;
        const den = knots[i + degree - r + 1] - knots[i];
        const a = den ? (t - knots[i]) / den : 0;
        pts[j] = pts[j].map((v, k) => (1 - a) * pts[j - 1][k] + a * v);
      }
    }
    const [x, y, w] = pts[degree];
    if (!w) return fallback;
    out.push([x / w, y / w]);
  }
  return out;
}

export interface Geometry {
  segments: Segment[];
  /** The section is a single whole ellipse. */
  ellipse: boolean;
  /** Row types that could not be drawn. */
  unknown: string[];
}

/** The segments of one geometry section of a shape `W` by `H`. */
export function sectionGeometry(rows: Row[], W: number, H: number): Geometry {
  const out: Segment[] = [];
  const unknown: string[] = [];
  let last: Pt = [0, 0];
  let start: Pt = [0, 0];
  let open = false;
  let ellipses = 0;
  const finish = () => {
    // A subpath that ends where it started is closed.
    if (open && out[out.length - 1]?.c !== 'M' && Math.hypot(last[0] - start[0], last[1] - start[1]) < 1e-4) out.push({ c: 'Z', p: [] });
  };
  const move = (p: Pt) => {
    finish();
    out.push({ c: 'M', p: [p] });
    last = start = p;
    open = true;
  };
  const draw = (...segments: Segment[]) => {
    if (!open) move(last);
    out.push(...segments);
    const p = segments[segments.length - 1]?.p;
    if (p?.length) last = p[p.length - 1];
  };
  const lines = (pts: Pt[]) => pts.length && draw(...pts.map((p): Segment => ({ c: 'L', p: [p] })));

  for (const { type, cells } of rows.slice(0, 4 * MAX_POINTS)) {
    const v = (name: string) => {
      const x = Number(cells[name] ?? 0);
      return Number.isFinite(x) ? x : 0;
    };
    const rel = type.startsWith('Rel');
    const at = (x: string, y: string): Pt => [v(x) * (rel ? W : 1), v(y) * (rel ? H : 1)];
    switch (type) {
      case 'MoveTo':
      case 'RelMoveTo':
        move(at('X', 'Y'));
        break;
      case 'LineTo':
      case 'RelLineTo':
        draw({ c: 'L', p: [at('X', 'Y')] });
        break;
      case 'ArcTo':
        draw(...bowArc(last, at('X', 'Y'), v('A')));
        break;
      case 'EllipticalArcTo':
        draw(...ellipticalArc(last, at('X', 'Y'), at('A', 'B'), v('C'), v('D')));
        break;
      case 'RelEllipticalArcTo':
        draw(...ellipticalArc(last, at('X', 'Y'), at('A', 'B'), v('C'), v('D')));
        break;
      case 'RelCubBezTo':
        draw({ c: 'C', p: [at('A', 'B'), at('C', 'D'), at('X', 'Y')] });
        break;
      case 'RelQuadBezTo':
        draw({ c: 'Q', p: [at('A', 'B'), at('X', 'Y')] });
        break;
      case 'Ellipse':
        finish();
        open = false;
        ellipses++;
        out.push(...ellipseSegments(at('X', 'Y'), at('A', 'B'), at('C', 'D')));
        break;
      case 'PolylineTo': {
        const [xType, yType, ...list] = numberList('POLYLINE', cells.E ?? cells.A);
        const pts: Pt[] = [];
        for (let i = 0; i + 1 < list.length; i += 2) pts.push([list[i] * (xType ? 1 : W), list[i + 1] * (yType ? 1 : H)]);
        lines([...pts, at('X', 'Y')]);
        break;
      }
      case 'NURBSTo': {
        const [lastKnot, degree, xType, yType, ...list] = numberList('NURBS', cells.E);
        const ctrl = [{ p: last, knot: v('C'), w: v('D') || 1 }];
        for (let i = 0; i + 3 < list.length && ctrl.length < MAX_POINTS; i += 4) {
          ctrl.push({ p: [list[i] * (xType ? 1 : W), list[i + 1] * (yType ? 1 : H)], knot: list[i + 2], w: list[i + 3] || 1 });
        }
        ctrl.push({ p: at('X', 'Y'), knot: v('A'), w: v('B') || 1 });
        const pts = ctrl.length > 2 ? nurbs(ctrl, lastKnot, degree) : [];
        lines([...pts.slice(1), at('X', 'Y')]);
        break;
      }
      // Splines are drawn straight from point to point.
      case 'SplineStart':
      case 'SplineKnot':
        draw({ c: 'L', p: [at('X', 'Y')] });
        break;
      default:
        unknown.push(type);
    }
  }
  finish();
  return { segments: out, ellipse: ellipses === 1 && rows.length === 1, unknown };
}
