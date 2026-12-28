/**
 * Shapes that came from a person's own file (Visio): outlines saved inside the diagram, so they can be
 * drawn, resized and added again. A diagram file is untrusted and path data ends up in SVG, so every
 * path is rebuilt here from its numbers. Pure module.
 */

export interface FilePath {
  /** Path data in a 0,0,1,1 box, so that it scales with the shape. */
  d: string;
  fill: boolean;
  stroke: boolean;
}

export interface FileShape {
  name: string;
  /** The size it had in the file, in pixels: what a new one gets. */
  w: number;
  h: number;
  paths: FilePath[];
}

/** `box.shape` of a node drawn from `Diagram.fileShapes[key]` is this and the key. */
export const FILE_PREFIX = 'file:';
export const MAX_FILE_SHAPES = 500;
/** Characters of path data all the shapes of a diagram may hold together. */
export const MAX_PATH_TOTAL = 4_000_000;
const MAX_PATH_ONE = 200_000;
const MAX_PATHS = 200;
/** Control points may leave the box a little; nothing may leave it far. */
const LIMIT = 8;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;

export type FileShapes = Record<string, FileShape>;

/** The shape a `box.shape` value refers to, if it is a file shape the diagram holds. */
export function fileShapeOf(shape: string | undefined, shapes: FileShapes | undefined): FileShape | undefined {
  if (!shape?.startsWith(FILE_PREFIX) || !shapes) return undefined;
  const key = shape.slice(FILE_PREFIX.length);
  return Object.hasOwn(shapes, key) ? shapes[key] : undefined;
}

export const round5 = (v: number) => Math.round(v * 1e5) / 1e5 + 0;

/* ------------------------------------------------------------ paths */

export type Pt = [number, number];
/** A path reduced to moves, lines, curves and closes, in absolute coordinates. */
export type Segment = { c: 'M' | 'L'; p: [Pt] } | { c: 'C'; p: [Pt, Pt, Pt] } | { c: 'Q'; p: [Pt, Pt] } | { c: 'Z'; p: [] };

/** An SVG elliptical arc as cubic curves (the conversion in the SVG specification, appendix B). */
export function arcToCubics(from: Pt, rx: number, ry: number, degrees: number, large: boolean, sweep: boolean, to: Pt): Segment[] {
  const line: Segment[] = [{ c: 'L', p: [to] }];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (!rx || !ry || (from[0] === to[0] && from[1] === to[1])) return line;
  const phi = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const x = cos * dx + sin * dy;
  const y = -sin * dx + cos * dy;
  const grow = Math.sqrt(Math.max(1, (x * x) / (rx * rx) + (y * y) / (ry * ry)));
  rx *= grow;
  ry *= grow;
  const under = rx * rx * y * y + ry * ry * x * x;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - under) / under));
  const cx1 = (k * rx * y) / ry;
  const cy1 = (-k * ry * x) / rx;
  const cx = cos * cx1 - sin * cy1 + (from[0] + to[0]) / 2;
  const cy = sin * cx1 + cos * cy1 + (from[1] + to[1]) / 2;
  const a0 = Math.atan2((y - cy1) / ry, (x - cx1) / rx);
  let turn = Math.atan2((-y - cy1) / ry, (-x - cx1) / rx) - a0;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  if (!Number.isFinite(cx + cy + turn)) return line;
  const at = ([u, v]: Pt): Pt => [cx + cos * rx * u - sin * ry * v, cy + sin * rx * u + cos * ry * v];
  const out = ellipseArc(a0, turn).map((s): Segment => ({ c: 'C', p: [at(s[0]), at(s[1]), at(s[2])] }));
  (out[out.length - 1].p as Pt[])[2] = to;
  return out;
}

/** An arc of the unit circle from angle `a0` through `turn` radians, as cubic control points. */
export function ellipseArc(a0: number, turn: number): Array<[Pt, Pt, Pt]> {
  const n = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9));
  const step = turn / n;
  const k = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: n }, (_, i) => {
    const a = a0 + i * step;
    const b = a + step;
    return [
      [Math.cos(a) - k * Math.sin(a), Math.sin(a) + k * Math.cos(a)],
      [Math.cos(b) + k * Math.sin(b), Math.sin(b) - k * Math.cos(b)],
      [Math.cos(b), Math.sin(b)],
    ];
  });
}

const COUNTS: Record<string, number> = { M: 2, L: 2, C: 6, Q: 4, A: 7, Z: 0 };
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

/**
 * Reads path data made of the absolute commands M L C Q A Z and nothing else; null if it holds anything
 * more, or numbers far outside the box. Arcs become curves, so that the shape scales by its numbers.
 */
export function parsePath(d: unknown): Segment[] | null {
  if (typeof d !== 'string' || !d.length || d.length > MAX_PATH_ONE) return null;
  const tokens = d.match(/[A-Za-z]|[^A-Za-z\s,]+(?:e[+-]?\d+)?/g);
  if (!tokens || tokens[0] !== 'M') return null;
  const out: Segment[] = [];
  let last: Pt = [0, 0];
  let start: Pt = [0, 0];
  let i = 0;
  while (i < tokens.length) {
    const c = tokens[i++];
    if (!Object.hasOwn(COUNTS, c)) return null;
    const v: number[] = [];
    for (let k = 0; k < COUNTS[c]; k++) {
      const t = tokens[i++];
      const x = t !== undefined && NUMBER.test(t) ? Number(t) : NaN;
      if (!(Math.abs(x) <= LIMIT) && !(c === 'A' && k === 2 && Math.abs(x) <= 360)) return null;
      v.push(x);
    }
    if (c === 'Z') {
      out.push({ c, p: [] });
      last = start;
    } else if (c === 'A') {
      out.push(...arcToCubics(last, v[0], v[1], v[2], !!v[3], !!v[4], [v[5], v[6]]));
      last = [v[5], v[6]];
    } else {
      const p: Pt[] = [];
      for (let k = 0; k < v.length; k += 2) p.push([v[k], v[k + 1]]);
      out.push({ c, p } as Segment);
      last = p[p.length - 1];
      if (c === 'M') start = last;
    }
  }
  return out;
}

export function formatPath(segments: Segment[]): string {
  return segments.map((s) => s.c + s.p.map(([x, y]) => `${round5(x)} ${round5(y)}`).join(' ')).join('');
}

/** The path for a shape `w` by `h`: sanitised data only holds pairs of x and y. */
export function scalePath(d: string, w: number, h: number): string {
  let i = 0;
  return d.replace(/-?\d*\.?\d+(e-?\d+)?|[MLCQZ]/gi, (t) => {
    if (/^[MLCQZ]$/.test(t)) {
      i = 0;
      return t;
    }
    const v = Math.round(Number(t) * (i++ % 2 ? h : w) * 1000) / 1000;
    return (i > 1 ? ' ' : '') + v;
  });
}

/* ------------------------------------------------------------ a diagram's shapes */

const total = (s: FileShape) => s.paths.reduce((n, p) => n + p.d.length, 0);

export function sanitizeFileShape(x: unknown): FileShape | null {
  const s = x as FileShape;
  if (!s || typeof s !== 'object' || !Array.isArray(s.paths)) return null;
  const paths: FilePath[] = [];
  for (const p of s.paths.slice(0, MAX_PATHS)) {
    const segments = parsePath(p?.d);
    if (segments) paths.push({ d: formatPath(segments), fill: !!p.fill, stroke: !!p.stroke });
  }
  if (!paths.length) return null;
  const size = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(1, Math.min(4000, Math.round(v * 100) / 100)) : 100);
  return { name: String(s.name ?? '').slice(0, 200) || 'Shape', w: size(s.w), h: size(s.h), paths };
}

/** The usable shapes of a saved `fileShapes` record, within the caps. */
export function sanitizeFileShapes(x: unknown): FileShapes {
  const out: FileShapes = {};
  if (!x || typeof x !== 'object' || Array.isArray(x)) return out;
  let count = 0;
  let chars = 0;
  for (const [key, value] of Object.entries(x)) {
    if (count >= MAX_FILE_SHAPES) break;
    if (!KEY.test(key) || key === '__proto__') continue;
    const s = sanitizeFileShape(value);
    if (!s || chars + total(s) > MAX_PATH_TOTAL) continue;
    chars += total(s);
    count++;
    out[key] = s;
  }
  return out;
}

/** A short key made from the geometry, so that identical shapes are stored once. */
function hash(s: FileShape): string {
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (const p of s.paths) {
    const t = `${p.fill ? 'f' : ''}${p.stroke ? 's' : ''}${p.d}`;
    for (let i = 0; i < t.length; i++) {
      a = Math.imul(a ^ t.charCodeAt(i), 16777619);
      b = Math.imul(b ^ t.charCodeAt(i), 2246822519);
    }
  }
  return `g${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

const sameGeometry = (a: FileShape, b: FileShape) =>
  a.paths.length === b.paths.length && a.paths.every((p, i) => p.d === b.paths[i].d && p.fill === b.paths[i].fill && p.stroke === b.paths[i].stroke);

/**
 * Stores a shape (already sanitised) and returns its key: the one of an identical shape if there is one,
 * or null when the diagram holds as many shapes or as much path data as it may.
 */
export function addFileShape(shapes: FileShapes, shape: FileShape, wanted = hash(shape)): string | null {
  let key = KEY.test(wanted) && wanted !== '__proto__' ? wanted : hash(shape);
  for (let n = 2; Object.hasOwn(shapes, key); n++) {
    if (sameGeometry(shapes[key], shape)) return key;
    key = `${hash(shape)}_${n}`;
  }
  const have = Object.values(shapes);
  const same = Object.keys(shapes).find((k) => sameGeometry(shapes[k], shape));
  if (same) return same;
  if (have.length >= MAX_FILE_SHAPES || have.reduce((n, s) => n + total(s), 0) + total(shape) > MAX_PATH_TOTAL) return null;
  shapes[key] = shape;
  return key;
}
