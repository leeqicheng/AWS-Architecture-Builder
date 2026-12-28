/**
 * General drawing shapes (basic, block arrows, flowchart). All geometry is computed here from the
 * shape's width and height: nothing is copied from another product's artwork.
 *
 * Paths use only absolute M, L, C, Q and Z, so that outline.ts can flatten them and tests can check
 * that every coordinate stays inside the box. Extra subpaths (lid lines, folds) that enclose area
 * are wound clockwise, as the outlines are, so that they never cut holes into the fill.
 */

export type ShapeGroup = 'Basic' | 'Arrows' | 'Flowchart';
export const SHAPE_GROUPS: readonly ShapeGroup[] = ['Basic', 'Arrows', 'Flowchart'];

export interface Inset {
  l: number;
  t: number;
  r: number;
  b: number;
}

export interface ShapeDef {
  /** Saved in diagrams as `box.shape`, so it must never change. */
  id: string;
  name: string;
  group: ShapeGroup;
  /** SVG path data in a 0,0,w,h box. */
  path(w: number, h: number): string;
  /** How far the label keeps from each side. */
  textInset?: (w: number, h: number) => Inset;
  defaultSize: { w: number; h: number };
  keywords?: string;
  /** What Visio users know the shape as: searched here, and for matching shapes by name. Unique across shapes. */
  visio?: string[];
  /** A line drawing without an inside (brackets, braces): never filled. */
  open?: boolean;
  /** The outline is the box itself, so lines need no clipping. */
  rectangular?: boolean;
}

type P = [number, number];

const num = (v: number) => String(Math.round(v * 1000) / 1000);
const at = ([x, y]: P) => `${num(x)} ${num(y)}`;
const line = (...pts: P[]) => `M${at(pts[0])}` + pts.slice(1).map((p) => `L${at(p)}`).join('');
const poly = (...pts: P[]) => line(...pts) + 'Z';
const curve = (a: P, b: P, c: P) => `C${at(a)} ${at(b)} ${at(c)}`;

/** Control point distance that makes a cubic curve follow a quarter of an ellipse. */
const K = 0.5523;

/** A quarter of an ellipse around (cx, cy), from the point at offset `from` to the one at `to`. */
function quarter(cx: number, cy: number, from: P, to: P): string {
  return curve([cx + from[0] + to[0] * K, cy + from[1] + to[1] * K], [cx + to[0] + from[0] * K, cy + to[1] + from[1] * K], [cx + to[0], cy + to[1]]);
}

function ellipsePath(w: number, h: number): string {
  const [rx, ry] = [w / 2, h / 2];
  return `M${at([w, ry])}` + quarter(rx, ry, [rx, 0], [0, ry]) + quarter(rx, ry, [0, ry], [-rx, 0]) + quarter(rx, ry, [-rx, 0], [0, -ry]) + quarter(rx, ry, [0, -ry], [rx, 0]) + 'Z';
}

const rectPath = (w: number, h: number) => poly([0, 0], [w, 0], [w, h], [0, h]);

function roundedPath(w: number, h: number): string {
  const r = Math.min(8, w / 2, h / 2);
  return (
    `M${at([r, 0])}L${at([w - r, 0])}` + quarter(w - r, r, [0, -r], [r, 0]) +
    `L${at([w, h - r])}` + quarter(w - r, h - r, [r, 0], [0, r]) +
    `L${at([r, h])}` + quarter(r, h - r, [0, r], [-r, 0]) +
    `L${at([0, r])}` + quarter(r, r, [-r, 0], [0, -r]) + 'Z'
  );
}

/** A polygon given as fractions of the width and height. */
const fractions = (...pts: P[]) => (w: number, h: number) => poly(...pts.map(([x, y]): P => [x * w, y * h]));

/** A path of cubic curves given as fractions of the width and height: the start, then three points per curve. */
function curves(w: number, h: number, start: P, segments: Array<[P, P, P]>): string {
  const s = ([x, y]: P): P => [x * w, y * h];
  return `M${at(s(start))}` + segments.map(([a, b, c]) => curve(s(a), s(b), s(c))).join('') + 'Z';
}

const diamondPath = fractions([0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]);
const trianglePath = fractions([0.5, 0], [1, 1], [0, 1]);
const parallelogramPath = fractions([0.2, 0], [1, 0], [0.8, 1], [0, 1]);

function hexagonPath(w: number, h: number): string {
  const i = Math.min(w * 0.25, h * 0.5);
  return poly([i, 0], [w - i, 0], [w, h / 2], [w - i, h], [i, h], [0, h / 2]);
}

/** A five-pointed star stretched to fill the box. */
function starPath(w: number, h: number): string {
  const unit = Array.from({ length: 10 }, (_, k): P => {
    const a = (k * Math.PI) / 5 - Math.PI / 2;
    const r = k % 2 ? 0.42 : 1;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
  const xs = unit.map((p) => p[0]);
  const ys = unit.map((p) => p[1]);
  const [x1, x2, y1, y2] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return poly(...unit.map(([x, y]): P => [((x - x1) / (x2 - x1)) * w, ((y - y1) / (y2 - y1)) * h]));
}

const lidHeight = (w: number, h: number) => Math.min(h / 4, w * 0.15);

function cylinderPath(w: number, h: number): string {
  const [rx, ry] = [w / 2, lidHeight(w, h)];
  return (
    `M${at([0, ry])}` + quarter(rx, ry, [-rx, 0], [0, -ry]) + quarter(rx, ry, [0, -ry], [rx, 0]) +
    `L${at([w, h - ry])}` + quarter(rx, h - ry, [rx, 0], [0, ry]) + quarter(rx, h - ry, [0, ry], [-rx, 0]) + 'Z' +
    // The front edge of the lid.
    `M${at([w, ry])}` + quarter(rx, ry, [rx, 0], [0, ry]) + quarter(rx, ry, [0, ry], [-rx, 0])
  );
}

const cubeDepth = (w: number, h: number) => Math.min(w, h) * 0.25;

function cubePath(w: number, h: number): string {
  const d = cubeDepth(w, h);
  return poly([0, d], [d, 0], [w, 0], [w, h - d], [w - d, h], [0, h]) + line([0, d], [w - d, d], [w - d, h]) + line([w - d, d], [w, 0]);
}

const cloudPath = (w: number, h: number) =>
  curves(w, h, [0.2, 0.27], [
    [[0.2, 0.1], [0.32, 0], [0.45, 0]],
    [[0.56, 0], [0.65, 0.06], [0.69, 0.15]],
    [[0.72, 0.12], [0.76, 0.11], [0.8, 0.11]],
    [[0.92, 0.11], [0.98, 0.24], [0.94, 0.37]],
    [[0.98, 0.42], [1, 0.49], [1, 0.57]],
    [[1, 0.74], [0.9, 0.84], [0.76, 0.82]],
    [[0.74, 0.93], [0.64, 1], [0.52, 1]],
    [[0.43, 1], [0.36, 0.95], [0.32, 0.88]],
    [[0.28, 0.92], [0.24, 0.93], [0.2, 0.93]],
    [[0.08, 0.93], [0, 0.83], [0.06, 0.72]],
    [[0.02, 0.68], [0, 0.62], [0, 0.55]],
    [[0, 0.4], [0.07, 0.29], [0.2, 0.27]],
  ]);

const bubbleHeight = (h: number) => h * 0.75;

function calloutPath(w: number, h: number): string {
  const b = bubbleHeight(h);
  return poly([0, 0], [w, 0], [w, b], [w * 0.45, b], [w * 0.15, h], [w * 0.25, b], [0, b]);
}

function notePath(w: number, h: number): string {
  const f = Math.min(16, w / 4, h / 4);
  return poly([0, 0], [w - f, 0], [w, f], [w, h], [0, h]) + line([w, f], [w - f, f], [w - f, 0]);
}

const braceTurn = (w: number, h: number) => Math.min(h / 4, w / 2);

/** A curly brace with its point on the left; `mirror` turns it round. */
function bracePath(w: number, h: number, mirror: boolean): string {
  const r = braceTurn(w, h);
  const s = (x: number, y: number) => at([mirror ? w - x : x, y]);
  const m = w / 2;
  return (
    `M${s(w, 0)}Q${s(m, 0)} ${s(m, r)}L${s(m, h / 2 - r)}Q${s(m, h / 2)} ${s(0, h / 2)}` +
    `Q${s(m, h / 2)} ${s(m, h / 2 + r)}L${s(m, h - r)}Q${s(m, h)} ${s(w, h)}`
  );
}

/** A block arrow pointing right in a `len` by `across` box; `map` turns it to point another way. */
function blockArrow(len: number, across: number, map: (p: P) => P): string {
  const head = Math.min(len / 2, across * 0.6);
  const [a, b] = [across * 0.25, across * 0.75];
  return poly(...([[0, a], [len - head, a], [len - head, 0], [len, across / 2], [len - head, across], [len - head, b], [0, b]] as P[]).map(map));
}

function twoWayArrow(len: number, across: number, map: (p: P) => P): string {
  const head = Math.min(len * 0.3, across * 0.6);
  const [a, b] = [across * 0.25, across * 0.75];
  return poly(
    ...([[0, across / 2], [head, 0], [head, a], [len - head, a], [len - head, 0], [len, across / 2], [len - head, across], [len - head, b], [head, b], [head, across]] as P[]).map(map),
  );
}

const pointDepth = (w: number, h: number) => Math.min(w * 0.3, h * 0.5);

function chevronPath(w: number, h: number): string {
  const d = pointDepth(w, h);
  return poly([0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]);
}

function pentagonArrowPath(w: number, h: number): string {
  const d = pointDepth(w, h);
  return poly([0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h]);
}

function terminatorPath(w: number, h: number): string {
  const [rx, ry] = [Math.min(h / 2, w / 2), h / 2];
  return (
    `M${at([rx, 0])}L${at([w - rx, 0])}` + quarter(w - rx, ry, [0, -ry], [rx, 0]) + quarter(w - rx, ry, [rx, 0], [0, ry]) +
    `L${at([rx, h])}` + quarter(rx, ry, [0, ry], [-rx, 0]) + quarter(rx, ry, [-rx, 0], [0, -ry]) + 'Z'
  );
}

/** A page with a wavy bottom edge, `w` by `h`, with its top-left corner at (x, y). */
function page(x: number, y: number, w: number, h: number): string {
  const p = (fx: number, fy: number): P => [x + fx * w, y + fy * h];
  return (
    `M${at(p(0, 0))}L${at(p(1, 0))}L${at(p(1, 0.85))}` +
    curve(p(0.75, 0.7), p(0.65, 0.7), p(0.5, 0.85)) +
    curve(p(0.35, 1), p(0.15, 1), p(0, 0.85)) + 'Z'
  );
}

const stackStep = (w: number, h: number) => Math.min(w, h) * 0.1;

/** Three pages: the front one, and the edges of the two behind it that show. */
function multiDocumentPath(w: number, h: number): string {
  const o = stackStep(w, h);
  const [pw, ph] = [w - 2 * o, h - 2 * o];
  const foot = 0.85 * ph;
  return (
    page(0, 2 * o, pw, ph) +
    poly([o, 2 * o], [o, o], [w - o, o], [w - o, o + foot], [w - 2 * o, o + foot], [w - 2 * o, 2 * o]) +
    poly([2 * o, o], [2 * o, 0], [w, 0], [w, foot], [w - o, foot], [w - o, o])
  );
}

function storedDataPath(w: number, h: number): string {
  const [d, ry] = [w * 0.15, h / 2];
  return (
    `M${at([d, 0])}L${at([w, 0])}` + quarter(w, ry, [0, -ry], [-d, 0]) + quarter(w, ry, [-d, 0], [0, ry]) +
    `L${at([d, h])}` + quarter(d, ry, [0, ry], [-d, 0]) + quarter(d, ry, [-d, 0], [0, -ry]) + 'Z'
  );
}

function displayPath(w: number, h: number): string {
  const [d, rx, ry] = [w * 0.2, w * 0.15, h / 2];
  return `M${at([d, 0])}L${at([w - rx, 0])}` + quarter(w - rx, ry, [0, -ry], [rx, 0]) + quarter(w - rx, ry, [rx, 0], [0, ry]) + `L${at([d, h])}L${at([0, ry])}Z`;
}

function delayPath(w: number, h: number): string {
  const [rx, ry] = [Math.min(w / 2, h / 2), h / 2];
  return `M0 0L${at([w - rx, 0])}` + quarter(w - rx, ry, [0, -ry], [rx, 0]) + quarter(w - rx, ry, [rx, 0], [0, ry]) + `L${at([0, h])}Z`;
}

/** A circle's mark: a cross, upright or diagonal. */
function marked(w: number, h: number, diagonal: boolean): string {
  const [cx, cy] = [w / 2, h / 2];
  if (!diagonal) return ellipsePath(w, h) + line([cx, 0], [cx, h]) + line([0, cy], [w, cy]);
  const [dx, dy] = [cx * Math.SQRT1_2, cy * Math.SQRT1_2];
  return ellipsePath(w, h) + line([cx - dx, cy - dy], [cx + dx, cy + dy]) + line([cx + dx, cy - dy], [cx - dx, cy + dy]);
}

const paperTapePath = (w: number, h: number) =>
  `M${at([0, h * 0.1])}` +
  curve([w * 0.17, h * 0.2], [w * 0.33, h * 0.2], [w * 0.5, h * 0.1]) +
  curve([w * 0.67, 0], [w * 0.83, 0], [w, h * 0.1]) +
  `L${at([w, h * 0.9])}` +
  curve([w * 0.83, h * 0.8], [w * 0.67, h * 0.8], [w * 0.5, h * 0.9]) +
  curve([w * 0.33, h], [w * 0.17, h], [0, h * 0.9]) +
  'Z';

/** Insets given as fractions of the width (left, right) and height (top, bottom). */
const inset = (l: number, t: number, r: number, b: number) => (w: number, h: number): Inset => ({ l: l * w, t: t * h, r: r * w, b: b * h });

type Extra = Partial<Pick<ShapeDef, 'textInset' | 'keywords' | 'visio' | 'open' | 'rectangular'>>;
const define = (group: ShapeGroup) => (id: string, name: string, w: number, h: number, path: ShapeDef['path'], extra: Extra = {}): ShapeDef => ({ id, name, group, path, defaultSize: { w, h }, ...extra });
const basic = define('Basic');
const arrow = define('Arrows');
const flow = define('Flowchart');

const roundInset = inset(0.15, 0.15, 0.15, 0.15);
const diamondInset = inset(0.2, 0.2, 0.2, 0.2);
const sideInset = inset(0.2, 0, 0.2, 0);
const lidInset = (w: number, h: number): Inset => ({ l: 0, t: 2 * lidHeight(w, h), r: 0, b: lidHeight(w, h) });

export const SHAPES: readonly ShapeDef[] = [
  basic('rect', 'Rectangle', 120, 80, rectPath, { rectangular: true, keywords: 'box', visio: ['Rectangle', 'Square'] }),
  basic('rounded', 'Rounded rectangle', 120, 80, roundedPath, { rectangular: true, keywords: 'box', visio: ['Rounded Rectangle'] }),
  basic('ellipse', 'Ellipse', 120, 80, ellipsePath, { keywords: 'oval', visio: ['Ellipse'] }),
  basic('circle', 'Circle', 80, 80, ellipsePath, { textInset: roundInset, keywords: 'round', visio: ['Circle'] }),
  basic('diamond', 'Diamond', 100, 100, diamondPath, { textInset: diamondInset, keywords: 'rhombus', visio: ['Diamond'] }),
  basic('triangle', 'Triangle', 100, 80, trianglePath, { textInset: inset(0.22, 0.4, 0.22, 0), visio: ['Triangle'] }),
  basic('right-triangle', 'Right triangle', 100, 80, fractions([0, 0], [1, 1], [0, 1]), { textInset: inset(0, 0.45, 0.45, 0), visio: ['Right Triangle'] }),
  basic('parallelogram', 'Parallelogram', 120, 70, parallelogramPath, { textInset: sideInset, visio: ['Parallelogram'] }),
  basic('trapezoid', 'Trapezoid', 120, 70, fractions([0.2, 0], [0.8, 0], [1, 1], [0, 1]), { textInset: inset(0.15, 0, 0.15, 0), visio: ['Trapezoid'] }),
  basic('pentagon', 'Pentagon', 90, 86, fractions([0.5, 0], [1, 0.38], [0.81, 1], [0.19, 1], [0, 0.38]), { textInset: inset(0.15, 0.25, 0.15, 0.05), visio: ['Pentagon'] }),
  basic('hexagon', 'Hexagon', 110, 80, hexagonPath, { textInset: inset(0.15, 0, 0.15, 0), visio: ['Hexagon'] }),
  basic('octagon', 'Octagon', 90, 90, fractions([0.29, 0], [0.71, 0], [1, 0.29], [1, 0.71], [0.71, 1], [0.29, 1], [0, 0.71], [0, 0.29]), { textInset: inset(0.1, 0.1, 0.1, 0.1), visio: ['Octagon'] }),
  basic('star', 'Star', 90, 86, starPath, { textInset: inset(0.3, 0.38, 0.3, 0.22), visio: ['5-Point Star'] }),
  basic('cross', 'Cross', 80, 80, fractions([1 / 3, 0], [2 / 3, 0], [2 / 3, 1 / 3], [1, 1 / 3], [1, 2 / 3], [2 / 3, 2 / 3], [2 / 3, 1], [1 / 3, 1], [1 / 3, 2 / 3], [0, 2 / 3], [0, 1 / 3], [1 / 3, 1 / 3]), { keywords: 'plus', visio: ['Cross'] }),
  basic('cylinder', 'Cylinder', 80, 100, cylinderPath, { textInset: lidInset, keywords: 'disk storage database', visio: ['Can'] }),
  basic('cube', 'Cube', 90, 90, cubePath, { textInset: (w, h) => ({ l: 0, t: cubeDepth(w, h), r: cubeDepth(w, h), b: 0 }), keywords: '3d block', visio: ['Cube'] }),
  basic('cloud', 'Cloud', 140, 90, cloudPath, { textInset: inset(0.15, 0.2, 0.15, 0.15), keywords: 'internet', visio: ['Cloud'] }),
  basic('callout', 'Callout', 130, 90, calloutPath, { textInset: (_w, h) => ({ l: 0, t: 0, r: 0, b: h - bubbleHeight(h) }), keywords: 'speech bubble comment' }),
  basic('note', 'Note', 110, 90, notePath, { keywords: 'folded corner comment sticky' }),
  basic('left-bracket', 'Left bracket', 20, 120, (w, h) => line([w, 0], [0, 0], [0, h], [w, h]), { open: true }),
  basic('right-bracket', 'Right bracket', 20, 120, (w, h) => line([0, 0], [w, 0], [w, h], [0, h]), { open: true }),
  basic('left-brace', 'Left brace', 24, 120, (w, h) => bracePath(w, h, false), { open: true, keywords: 'curly bracket' }),
  basic('right-brace', 'Right brace', 24, 120, (w, h) => bracePath(w, h, true), { open: true, keywords: 'curly bracket' }),
  basic('text', 'Text', 120, 30, rectPath, { rectangular: true, keywords: 'label caption words' }),

  arrow('arrow-right', 'Block arrow right', 120, 60, (w, h) => blockArrow(w, h, (p) => p), { textInset: inset(0, 0.25, 0.15, 0.25) }),
  arrow('arrow-left', 'Block arrow left', 120, 60, (w, h) => blockArrow(w, h, ([a, b]) => [w - a, b]), { textInset: inset(0.15, 0.25, 0, 0.25) }),
  arrow('arrow-up', 'Block arrow up', 60, 120, (w, h) => blockArrow(h, w, ([a, b]) => [b, h - a]), { textInset: inset(0.2, 0.15, 0.2, 0) }),
  arrow('arrow-down', 'Block arrow down', 60, 120, (w, h) => blockArrow(h, w, ([a, b]) => [b, a]), { textInset: inset(0.2, 0, 0.2, 0.15) }),
  arrow('arrow-horizontal', 'Two-way arrow horizontal', 140, 60, (w, h) => twoWayArrow(w, h, (p) => p), { textInset: inset(0.15, 0.25, 0.15, 0.25), keywords: 'double both block' }),
  arrow('arrow-vertical', 'Two-way arrow vertical', 60, 140, (w, h) => twoWayArrow(h, w, ([a, b]) => [b, a]), { textInset: inset(0.2, 0.15, 0.2, 0.15), keywords: 'double both block' }),
  arrow('chevron', 'Chevron', 120, 60, chevronPath, { textInset: sideInset, keywords: 'step stage', visio: ['Chevron'] }),
  arrow('pentagon-arrow', 'Pentagon arrow (step)', 120, 60, pentagonArrowPath, { textInset: inset(0, 0, 0.15, 0), keywords: 'stage block' }),

  flow('process', 'Process', 120, 60, rectPath, { rectangular: true, keywords: 'task activity', visio: ['Process'] }),
  flow('decision', 'Decision', 120, 80, diamondPath, { textInset: diamondInset, keywords: 'diamond condition if', visio: ['Decision'] }),
  flow('terminator', 'Terminator (start/end)', 120, 48, terminatorPath, { textInset: inset(0.1, 0, 0.1, 0), keywords: 'begin stop pill', visio: ['Start/End', 'Terminator'] }),
  flow('data', 'Data (input/output)', 120, 60, parallelogramPath, { textInset: sideInset, keywords: 'parallelogram i/o', visio: ['Data'] }),
  flow('document', 'Document', 120, 70, (w, h) => page(0, 0, w, h), { textInset: inset(0, 0, 0, 0.18), keywords: 'report file', visio: ['Document'] }),
  flow('multi-document', 'Multi-document', 120, 80, multiDocumentPath, { textInset: (w, h) => ({ l: 0, t: 2 * stackStep(w, h), r: 2 * stackStep(w, h), b: 0.15 * h }), keywords: 'documents reports files' }),
  flow('predefined-process', 'Predefined process', 120, 60, (w, h) => rectPath(w, h) + line([w * 0.1, 0], [w * 0.1, h]) + line([w * 0.9, 0], [w * 0.9, h]), { rectangular: true, textInset: inset(0.1, 0, 0.1, 0), keywords: 'subroutine', visio: ['Subprocess', 'Predefined process'] }),
  flow('manual-input', 'Manual input', 120, 60, fractions([0, 0.25], [1, 0], [1, 1], [0, 1]), { textInset: inset(0, 0.25, 0, 0), keywords: 'keyboard' }),
  flow('manual-operation', 'Manual operation', 120, 60, fractions([0, 0], [1, 0], [0.8, 1], [0.2, 1]), { textInset: inset(0.15, 0, 0.15, 0) }),
  flow('preparation', 'Preparation', 120, 60, hexagonPath, { textInset: inset(0.15, 0, 0.15, 0), keywords: 'setup hexagon' }),
  flow('stored-data', 'Stored data', 120, 60, storedDataPath, { textInset: inset(0.15, 0, 0.15, 0) }),
  flow('database', 'Database', 80, 90, cylinderPath, { textInset: lidInset, keywords: 'cylinder disk storage', visio: ['Database'] }),
  flow('internal-storage', 'Internal storage', 90, 80, (w, h) => rectPath(w, h) + line([w * 0.15, 0], [w * 0.15, h]) + line([0, h * 0.15], [w, h * 0.15]), { rectangular: true, textInset: inset(0.15, 0.15, 0, 0), keywords: 'memory' }),
  flow('display', 'Display', 120, 60, displayPath, { textInset: inset(0.18, 0, 0.12, 0), keywords: 'screen monitor output' }),
  flow('delay', 'Delay', 100, 60, delayPath, { textInset: inset(0, 0, 0.15, 0), keywords: 'wait' }),
  flow('connector', 'Connector', 40, 40, ellipsePath, { textInset: inset(0.1, 0.1, 0.1, 0.1), keywords: 'circle reference', visio: ['On-page reference'] }),
  flow('off-page-connector', 'Off-page connector', 60, 60, fractions([0, 0], [1, 0], [1, 0.6], [0.5, 1], [0, 0.6]), { textInset: inset(0, 0, 0, 0.3), keywords: 'reference', visio: ['Off-page reference'] }),
  flow('merge', 'Merge', 80, 70, fractions([0, 0], [1, 0], [0.5, 1]), { textInset: inset(0.22, 0, 0.22, 0.4), keywords: 'triangle' }),
  flow('extract', 'Extract', 80, 70, trianglePath, { textInset: inset(0.22, 0.4, 0.22, 0), keywords: 'triangle' }),
  flow('summing-junction', 'Summing junction', 60, 60, (w, h) => marked(w, h, true), { textInset: roundInset, keywords: 'sum circle' }),
  flow('or', 'Or', 60, 60, (w, h) => marked(w, h, false), { textInset: roundInset, keywords: 'circle junction' }),
  flow('card', 'Card', 110, 70, (w, h) => {
    const c = Math.min(w, h) * 0.2;
    return poly([c, 0], [w, 0], [w, h], [0, h], [0, c]);
  }, { keywords: 'punched' }),
  flow('paper-tape', 'Paper tape', 120, 70, paperTapePath, { textInset: inset(0, 0.2, 0, 0.2) }),
];

const BY_ID = new Map(SHAPES.map((s) => [s.id, s]));

export const shapeById = (id: string): ShapeDef | undefined => BY_ID.get(id);

/** Shapes whose names (here or in Visio), group or keywords contain every word of the query. */
export function searchShapes(query: string): ShapeDef[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return SHAPES.filter((s) => {
    const text = `${s.id} ${s.name} ${s.group} ${s.keywords ?? ''} ${s.visio?.join(' ') ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
