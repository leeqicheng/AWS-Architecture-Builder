/**
 * Reads "flat drawings": pictures of rectangles with thin outlines on pale fills, joined by level and
 * upright connectors that are often dotted, as Visio draws layered architectures. The general readers
 * (image-shapes.ts, image-lines.ts) are made for icons and solid lines and lose most of such a picture,
 * so this one finds rectangles by local contrast and builds the connectors as a graph of straight pieces,
 * which follows corners, crossings, captions written over a line and lines that branch. Pure module.
 */
import { commonColour, components, diff, hex, pixel, INK_DIFF, type Component, type Raster, type Rect, type Rgb } from './image-raster.ts';

export interface FlatRect extends Rect {
  fill: string;
  stroke: string;
  /** Holds other rectangles. */
  container: boolean;
}

export interface FlatLine {
  /** Index into the rectangles, or -1 for a free end. */
  from: number;
  to: number;
  points: Array<[number, number]>;
  arrowStart: boolean;
  arrowEnd: boolean;
  dash: 'solid' | 'dashed' | 'dotted';
  color: string;
  thickness: number;
}

export interface Flat {
  rects: FlatRect[];
  lines: FlatLine[];
  /** 1 where there is ink that is neither an outline nor a connector: the lettering. */
  lettering: Uint8Array;
}

const MAX_RECTS = 250;
const MAX_LINES = 250;
const MAX_PIECES = 4000;
const MAX_HEADS = 600;
/** How much darker than what lies a few pixels to each side an outline must be. */
const EDGE = 8;

type Pt = [number, number];

/* ---------------------------------------------------------------- rectangles */

interface Side {
  pos: number;
  a: number;
  b: number;
}

function luminance(r: Raster): Int16Array {
  const out = new Int16Array(r.width * r.height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = (r.data[p] * 3 + r.data[p + 1] * 6 + r.data[p + 2]) / 10;
  return out;
}

/** 1 on a thin line running along one axis, however pale: darker than both of its sides. */
function edgeMask(lum: Int16Array, width: number, height: number, horizontal: boolean): Uint8Array {
  const out = new Uint8Array(lum.length);
  const step = horizontal ? width : 1;
  const across = horizontal ? height : width;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const j = horizontal ? y : x;
      const v = lum[i];
      // The lightest of the next few pixels: a dotted line or lettering may run close beside an outline.
      let before = j >= 5 ? 0 : 255, after = j + 5 < across ? 0 : 255;
      for (let d = 2; d <= 5; d++) {
        if (j >= d) before = Math.max(before, lum[i - d * step]);
        if (j + d < across) after = Math.max(after, lum[i + d * step]);
      }
      if (v + EDGE > before || v + EDGE > after) continue;
      if ((j > 0 && v > lum[i - step] + 3) || (j + 1 < across && v > lum[i + step] + 3)) continue;
      out[i] = 1;
    }
  }
  return out;
}

/** The long upright lines: candidates for the sides of rectangles. */
function uprights(mask: Uint8Array, ink: Uint8Array, width: number, height: number): Side[] {
  const runs: Array<Side & { covered: number }> = [];
  for (let x = 0; x < width; x++) {
    let list: Array<Side & { covered: number }> = [];
    for (let y = 0; y < height; y++) {
      if (!mask[y * width + x]) continue;
      let end = y + 1;
      while (end < height && mask[end * width + x]) end++;
      if (end - y >= 4) {
        const last = list[list.length - 1];
        let joined = false;
        if (last) {
          const gap = y - last.b;
          // A gap is bridged only when something crosses it; the space between two boxes is empty.
          let crossed = 0;
          for (let k = last.b; k < y && gap <= 16; k++) if (ink[k * width + x]) crossed++;
          joined = gap <= 3 || (gap <= 16 && crossed >= 0.25 * gap);
        }
        if (joined) (last.b = end), (last.covered += end - y);
        else list.push({ pos: x, a: y, b: end, covered: end - y });
      }
      y = end;
    }
    runs.push(...list.filter((s) => s.b - s.a >= 16 && s.covered >= 0.7 * (s.b - s.a)));
    list = [];
  }
  // The neighbouring columns of one soft line are one side.
  const out: Side[] = [];
  for (const s of runs) {
    const near = out.find((o) => s.pos - o.pos <= 2 && Math.abs(o.a - s.a) <= 6 && Math.abs(o.b - s.b) <= 6);
    if (near) (near.a = Math.min(near.a, s.a)), (near.b = Math.max(near.b, s.b));
    else out.push({ pos: s.pos, a: s.a, b: s.b });
    if (out.length >= 3000) break;
  }
  return out;
}

/** The row near `y` on which an outline runs from x0 to x1, corner to corner; -1 when there is none. */
function acrossSide(mask: Uint8Array, width: number, height: number, x0: number, x1: number, y: number): number {
  const on = (x: number, row: number) => mask[row * width + x] || (row > 0 && mask[(row - 1) * width + x]) || (row + 1 < height && mask[(row + 1) * width + x]);
  const share = (from: number, to: number, row: number) => {
    let n = 0;
    for (let x = from; x < to; x++) if (on(x, row)) n++;
    return n / Math.max(1, to - from);
  };
  let best = -1, most = 0.82;
  for (let d = 0; d <= 5; d++) {
    for (const row of d ? [y - d, y + d] : [y]) {
      if (row < 0 || row >= height) continue;
      const s = share(x0 + 2, x1 - 2, row);
      // Both ends must be drawn: two boxes with a gap between them do not make a third.
      if (s > most && share(x0 + 3, x0 + 11, row) >= 0.5 && share(x1 - 11, x1 - 3, row) >= 0.5) (best = row), (most = s);
    }
  }
  return best;
}

export function findFlatRects(r: Raster, bg: Rgb, ink: Uint8Array): FlatRect[] {
  const { width, height } = r;
  const lum = luminance(r);
  const flat = edgeMask(lum, width, height, true);
  const sides = uprights(edgeMask(lum, width, height, false), ink, width, height).sort((a, b) => a.pos - b.pos);
  const found: Array<Rect> = [];
  for (let i = 0; i < sides.length && found.length < MAX_RECTS; i++) {
    const left = sides[i];
    for (let j = i + 1; j < sides.length; j++) {
      const right = sides[j];
      if (right.pos - left.pos < 26 || Math.abs(right.a - left.a) > 6 || Math.abs(right.b - left.b) > 6) continue;
      const x0 = left.pos, x1 = right.pos;
      const top = acrossSide(flat, width, height, x0, x1, Math.round((left.a + right.a) / 2) - 1);
      const bottom = top < 0 ? -1 : acrossSide(flat, width, height, x0, x1, Math.round((left.b + right.b) / 2));
      if (top < 0 || bottom < 0 || bottom - top < 16) continue;
      const box = { x: x0, y: top, w: x1 - x0, h: bottom - top };
      if (!found.some((o) => Math.abs(o.x - box.x) <= 5 && Math.abs(o.y - box.y) <= 5 && Math.abs(o.w - box.w) <= 8 && Math.abs(o.h - box.h) <= 8)) found.push(box);
      break;
    }
  }
  const margin = 4;
  return found
    .filter((s) => !(s.x <= margin && s.y <= margin && s.x + s.w >= width - margin && s.y + s.h >= height - margin))
    .sort((a, b) => b.w * b.h - a.w * a.h)
    .map((s) => {
      // The fill is read just inside the outline, where no child box or label lies.
      const inside: number[] = [];
      const edge: number[] = [];
      for (let x = s.x + 3; x < s.x + s.w - 3; x++) {
        for (const d of [3, 4, 5]) inside.push(((s.y + d) * width + x) * 4, ((s.y + s.h - d) * width + x) * 4);
        edge.push((s.y * width + x) * 4);
      }
      for (let y = s.y + 3; y < s.y + s.h - 3; y++) {
        for (const d of [3, 4, 5]) inside.push((y * width + s.x + d) * 4, (y * width + s.x + s.w - d) * 4);
        edge.push((y * width + s.x) * 4);
      }
      const fill = commonColour(r.data, inside).colour;
      return {
        ...s,
        fill: hex(diff(fill, bg) <= 3 ? bg : fill),
        stroke: hex(commonColour(r.data, edge).colour),
        container: found.some((o) => o !== s && o.w * o.h < 0.8 * s.w * s.h && o.x >= s.x - 2 && o.y >= s.y - 2 && o.x + o.w <= s.x + s.w + 2 && o.y + o.h <= s.y + s.h + 2),
      };
    });
}

/** Whether a picture is this kind of drawing: enough thin-outlined rectangles, several of them pale-filled. */
export function isFlatDrawing(rects: FlatRect[], bg: Rgb): boolean {
  const pale = rects.filter((s) => {
    const fill = [1, 3, 5].map((i) => parseInt(s.fill.slice(i, i + 2), 16));
    return diff(fill, bg) > 3 && Math.min(...fill) > 180;
  });
  return rects.length >= 5 && pale.length >= 3;
}

/* ---------------------------------------------------------------- connectors */

/** A level or upright piece of a connector: `pos` across it, `a` to `b` along it. */
interface Piece {
  flat: boolean;
  pos: number;
  a: number;
  b: number;
  /** Ink actually on it, for telling dotted from dashed and solid. */
  marks: number[];
  thick: number;
}

interface Head extends Rect {
  /** The way it points. */
  dir: Pt;
  tip: Pt;
  base: Pt;
}

/** What stands out from whatever it is drawn on: the page, or the fill of the rectangle around it. */
export function drawnMask(r: Raster, bg: Rgb, rects: FlatRect[]): Uint8Array {
  const { width, height } = r;
  const under = new Int16Array(width * height);
  const fills: Rgb[] = [bg];
  for (let k = 0; k < rects.length; k++) {
    const s = rects[k];
    fills.push([1, 3, 5].map((i) => parseInt(s.fill.slice(i, i + 2), 16)) as Rgb);
    for (let y = s.y; y <= s.y + s.h && y < height; y++) under.fill(k + 1, y * width + s.x, y * width + Math.min(width, s.x + s.w + 1));
  }
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const f = fills[under[i]];
    if (Math.max(Math.abs(r.data[p] - f[0]), Math.abs(r.data[p + 1] - f[1]), Math.abs(r.data[p + 2] - f[2])) > INK_DIFF) out[i] = 1;
  }
  // The outlines themselves are not ink; an arrowhead or a dot lying on one is, being much darker.
  for (const s of rects) {
    const line = [1, 3, 5].map((i) => parseInt(s.stroke.slice(i, i + 2), 16));
    const limit = line[0] * 0.3 + line[1] * 0.6 + line[2] * 0.1 - 40;
    const clear = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const p = (y * width + x) * 4;
      if (r.data[p] * 0.3 + r.data[p + 1] * 0.6 + r.data[p + 2] * 0.1 > limit) out[y * width + x] = 0;
    };
    for (let d = -1; d <= 1; d++) {
      for (let x = s.x - 1; x <= s.x + s.w + 1; x++) clear(x, s.y + d), clear(x, s.y + s.h + d);
      for (let y = s.y - 1; y <= s.y + s.h + 1; y++) clear(s.x + d, y), clear(s.x + s.w + d, y);
    }
  }
  return out;
}

/** Small solid triangles. Opening the mask takes away dots and lines; what is left is tested for shape. */
function arrowheads(ink: Uint8Array, width: number, height: number): Head[] {
  const core = new Uint8Array(ink.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (ink[i] && ink[i - 1] && ink[i + 1] && ink[i - width] && ink[i + width] && ink[i - width - 1] + ink[i - width + 1] + ink[i + width - 1] + ink[i + width + 1] >= 3) core[i] = 1;
    }
  }
  const grown = new Uint8Array(ink.length);
  for (let i = 0; i < core.length; i++) {
    if (!core[i]) continue;
    for (const d of [0, -1, 1, -width, width, -width - 1, -width + 1, width - 1, width + 1]) if (ink[i + d]) grown[i + d] = 1;
  }
  // Grown once more within the ink, which gives the sharp corners back; a dot touching the head then
  // joins it, so both sizes are tried.
  const twice = grown.slice();
  for (let i = width + 1; i < grown.length - width - 1; i++) {
    if (grown[i]) for (const d of [-1, 1, -width, width]) if (ink[i + d]) twice[i + d] = 1;
  }
  const out: Head[] = [];
  for (const mask of [twice, grown]) {
    for (const c of components(mask, width, height)) {
      if (c.w < 8 || c.h < 8 || c.w + c.h < 18 || c.w > 22 || c.h > 22 || out.length >= MAX_HEADS) continue;
      if (out.some((h) => c.x < h.x + h.w && h.x < c.x + c.w && c.y < h.y + h.h && h.y < c.y + c.h)) continue;
      const head = holes(mask, width, c) > 1 ? null : triangle(mask, width, c);
      if (head) out.push(head);
    }
  }
  return out;
}

/** Pixels shut in by the blob on every side: the eye of an e or an a, which a solid head never has. */
function holes(mask: Uint8Array, width: number, c: Component): number {
  const outside = new Uint8Array(c.w * c.h);
  const queue: number[] = [];
  const visit = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= c.w || y >= c.h || outside[y * c.w + x] || mask[(c.y + y) * width + c.x + x]) return;
    outside[y * c.w + x] = 1;
    queue.push(y * c.w + x);
  };
  for (let x = 0; x < c.w; x++) visit(x, 0), visit(x, c.h - 1);
  for (let y = 0; y < c.h; y++) visit(0, y), visit(c.w - 1, y);
  for (let i = 0; i < queue.length; i++) {
    const x = queue[i] % c.w, y = (queue[i] - x) / c.w;
    visit(x - 1, y), visit(x + 1, y), visit(x, y - 1), visit(x, y + 1);
  }
  let n = 0;
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) if (!outside[y * c.w + x] && !mask[(c.y + y) * width + c.x + x]) n++;
  return n;
}

/** The arrowhead a blob is, if it narrows steadily to a point along one of the four directions. */
function triangle(mask: Uint8Array, width: number, c: Component): Head | null {
  let sx = 0, sy = 0, count = 0;
  for (let y = c.y; y < c.y + c.h; y++) {
    for (let x = c.x; x < c.x + c.w; x++) if (mask[y * width + x]) (sx += x - c.x), (sy += y - c.y), count++;
  }
  let best: { head: Head; score: number } | null = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as Pt[]) {
    const length = dx ? c.w : c.h, across = dx ? c.h : c.w;
    let widths: number[] = [];
    let spans: Array<[number, number]> = [];
    let beside = 0;
    for (let t = 0; t < length; t++) {
      // From the base towards the tip.
      const u = dx + dy > 0 ? t : length - 1 - t;
      // Of each cross-section only the run nearest the middle: a dot beside the head is not part of it.
      const middle = (dx ? sy : sx) / Math.max(1, count);
      let lo = -1, hi = -1, far = Infinity;
      for (let v = 0, from = -1; v <= across; v++) {
        if (v < across && mask[(c.y + (dx ? v : u)) * width + c.x + (dx ? u : v)]) {
          if (from < 0) from = v;
          continue;
        }
        if (from < 0) continue;
        const off = Math.max(from - middle, middle - v + 1, 0);
        if (off < far) (lo = from), (hi = v - 1), (far = off);
        from = -1;
      }
      for (let v = 0; v < across; v++) if ((v < lo || v > hi) && mask[(c.y + (dx ? v : u)) * width + c.x + (dx ? u : v)]) beside++;
      widths.push(lo < 0 ? 0 : hi - lo + 1);
      spans.push([lo, hi]);
    }
    // A bit of the line itself behind the head is not part of it.
    let stem = 0;
    while (stem < widths.length && widths[stem] <= 3) stem++;
    const along = widths.length - stem;
    if (along < 6) continue;
    widths = widths.slice(stem);
    spans = spans.slice(stem);
    const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
    const centre = median(spans.slice(along >> 1).filter(([lo]) => lo >= 0).map(([lo, hi]) => (lo + hi) / 2));
    // A head is alike on both sides of its axis, so what sticks out on one side (a dot) does not count.
    let uneven = 0;
    widths = spans.map(([lo, hi], i) => {
      const even = lo < 0 ? 0 : Math.max(0, Math.min(widths[i], 2 * Math.min(centre - lo, hi - centre) + 2));
      uneven += widths[i] - even;
      return even;
    });
    const third = Math.max(2, Math.round(along / 3));
    const mean = (v: number[]) => v.reduce((s, n) => s + n, 0) / v.length;
    const base = mean(widths.slice(0, third)), tip = mean(widths.slice(-third));
    const widest = Math.max(...widths);
    const fill = mean(widths) / widest;
    if (beside + uneven > 0.16 * mean(widths) * along || widest < 6 || base < 1.6 * tip || tip > 0.55 * widest || fill < 0.35 || fill > 0.8) continue;
    const mid = (dx ? c.y : c.x) + centre + 0.5;
    const front = dx + dy > 0 ? (dx ? c.x + c.w : c.y + c.h) : dx ? c.x : c.y;
    const back = front - (dx + dy) * along;
    const lo = Math.max(0, Math.floor(centre - widest / 2)), size = Math.round(widest) + 1;
    const tight = dx ? { x: c.x, y: c.y + lo, w: c.w, h: size } : { x: c.x + lo, y: c.y, w: size, h: c.h };
    const head: Head = { ...tight, dir: [dx, dy], tip: dx ? [front, mid] : [mid, front], base: dx ? [back, mid] : [mid, back] };
    const score = base / Math.max(1, tip);
    if (!best || score > best.score) best = { head, score };
  }
  return best?.head ?? null;
}

/** The point at `t` along a piece. */
const point = (s: Piece, t: number): Pt => (s.flat ? [t, s.pos] : [s.pos, t]);

/** Runs of dots or dashes, and long thin solid strokes, along one axis. */
function pieces(dots: Component[], ink: Uint8Array, lettering: Uint8Array, width: number, height: number, flat: boolean): Piece[] {
  const along = (c: Component) => (flat ? c.x : c.y);
  const long = (c: Component) => (flat ? c.w : c.h);
  const thick = (c: Component) => (flat ? c.h : c.w);
  const mid = (c: Component) => (flat ? c.y + c.h / 2 : c.x + c.w / 2);
  const chains: Array<{ parts: Component[]; end: number; pos: number }> = [];
  const open: typeof chains = [];
  for (const c of dots.filter((d) => thick(d) <= 4).sort((a, b) => along(a) - along(b))) {
    let into: (typeof chains)[number] | undefined;
    for (let i = open.length - 1; i >= 0; i--) {
      const chain = open[i];
      const gap = along(c) - chain.end;
      if (gap > 9) {
        open.splice(i, 1);
        continue;
      }
      if (gap >= -1 && Math.abs(chain.pos - mid(c)) <= 1.6 && (!into || chain.end > into.end)) into = chain;
    }
    if (into) {
      into.parts.push(c);
      into.end = along(c) + long(c);
    } else {
      const chain = { parts: [c], end: along(c) + long(c), pos: mid(c) };
      chains.push(chain);
      open.push(chain);
    }
    if (chains.length > MAX_PIECES * 3) break;
  }
  const out: Piece[] = chains
    .filter((c) => c.parts.length >= 3)
    .map((c) => {
      const sorted = c.parts.map(mid).sort((a, b) => a - b);
      return {
        flat,
        pos: sorted[sorted.length >> 1],
        a: along(c.parts[0]),
        b: c.end,
        marks: c.parts.map(long),
        thick: c.parts.map(thick).sort((a, b) => a - b)[c.parts.length >> 1],
      };
    });
  // Solid strokes: long runs that are thin across.
  const across = flat ? height : width, length = flat ? width : height;
  const at = flat ? (i: number, j: number) => j * width + i : (i: number, j: number) => i * width + j;
  const solid: Piece[] = [];
  for (let j = 0; j < across; j++) {
    for (let i = 0; i < length; i++) {
      if (!ink[at(i, j)]) continue;
      let k = i + 1;
      while (k < length && ink[at(k, j)]) k++;
      if (k - i >= 16) {
        const near = solid.find((s) => j + 0.5 - s.pos <= s.thick / 2 + 1 && s.a < k && s.b > i);
        if (near) {
          near.pos = (near.pos * near.thick + j + 0.5) / (near.thick + 1);
          near.thick++;
          near.a = Math.min(near.a, i);
          near.b = Math.max(near.b, k);
        } else if (solid.length < MAX_PIECES) solid.push({ flat, pos: j + 0.5, a: i, b: k, marks: [k - i], thick: 1 });
      }
      i = k;
    }
  }
  const mostlyLetters = (s: Piece) => {
    let n = 0;
    for (let t = s.a; t < s.b; t++) n += lettering[at(t, Math.floor(s.pos))];
    return n > 0.5 * (s.b - s.a);
  };
  return out.concat(solid.filter((s) => s.thick <= 5 && !mostlyLetters(s))).slice(0, MAX_PIECES);
}

/** Joins the pieces of one line: across a crossing, an arrowhead, or a caption written over it. */
function joinPieces(list: Piece[], others: Piece[], rects: FlatRect[], lettering: Uint8Array, width: number, height: number): Piece[] {
  list.sort((x, y) => x.a - y.a);
  const out: Piece[] = [];
  for (const p of list) {
    const near = out.find((q) => {
      if (Math.abs(q.pos - p.pos) > 2.5) return false;
      const gap = p.a - q.b;
      if (gap <= 12) return true;
      // Where another line meets it, the dots of the corner leave a wider space.
      if (gap <= 22 && others.some((o) => Math.abs(o.pos - q.b - gap / 2) <= gap / 2 + 2 && o.a - 7 <= q.pos && o.b + 7 >= q.pos)) return true;
      // Nothing runs through a box that has no boxes inside.
      const mid = (p.a + q.b) / 2;
      if (gap > 220 || insideLeaf(rects, q.flat ? [mid, q.pos] : [q.pos, mid])) return false;
      // Only lettering can hide a long stretch of a line.
      let empty = 0, longest = 0, seen = 0;
      for (let i = Math.floor(q.b); i < p.a; i++) {
        let any = false;
        for (let v = -7; v <= 7 && !any; v++) {
          const x = q.flat ? i : Math.round(q.pos + v), y = q.flat ? Math.round(q.pos + v) : i;
          any = x >= 0 && y >= 0 && x < width && y < height && lettering[y * width + x] === 1;
        }
        if (any) (empty = 0), seen++;
        else longest = Math.max(longest, ++empty);
      }
      return seen > 6 && longest <= 22;
    });
    if (near) {
      near.b = Math.max(near.b, p.b);
      near.marks.push(...p.marks);
    } else out.push({ ...p, marks: [...p.marks] });
  }
  return out;
}

/** Whether a point is well inside a rectangle that holds no others: only that box's own text is there. */
function insideLeaf(rects: FlatRect[], [x, y]: Pt): boolean {
  return rects.some((s) => !s.container && x > s.x + 2 && x < s.x + s.w - 2 && y > s.y + 2 && y < s.y + s.h - 2);
}

/** Distance from a point to a rectangle's outline. */
export function toOutline(s: Rect, x: number, y: number): number {
  const ox = Math.max(s.x - x, x - s.x - s.w), oy = Math.max(s.y - y, y - s.y - s.h);
  if (ox > 0 || oy > 0) return Math.hypot(Math.max(ox, 0), Math.max(oy, 0));
  return -Math.max(ox, oy);
}

/** The rectangle a connector ending at p stands on. */
function rectAt(rects: FlatRect[], [x, y]: Pt, reach: number): number {
  let best = -1, far = reach;
  for (let k = 0; k < rects.length; k++) {
    const d = toOutline(rects[k], x, y);
    // Equally near: the smaller one, which the list holds later.
    if (d < far + 1.5) (best = k), (far = Math.min(far, d));
  }
  return best;
}

interface Station {
  p: Pt;
  next: Array<{ to: number; dot: boolean }>;
}

interface Terminal {
  station: number;
  rect: number;
  head: boolean;
  /** The arrowhead's blob, where one was seen. */
  tip?: Head;
}

export function findFlatLines(r: Raster, rects: FlatRect[], ink: Uint8Array): { lines: FlatLine[]; lettering: Uint8Array } {
  const { width, height } = r;
  const heads = arrowheads(ink, width, height);
  const rest = ink.slice();
  const wipe = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(width, Math.ceil(x1)); x++) rest[y * width + x] = 0;
    }
  };
  // Only blobs with something leading up to them; a triangle among lettering stays lettering.
  const inked = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && ink[Math.floor(y) * width + Math.floor(x)] === 1;
  /** Whether what is met going (dx, dy) from p is a line: thin across, unlike lettering. */
  const thinLine = ([x, y]: Pt, dx: number, dy: number, from: number, to: number) => {
    let thin = 0, thick = 0;
    for (let t = from; t <= to; t++) {
      const cx = x + dx * t, cy = y + dy * t;
      const at = [0, -1, 1, -2, 2].find((v) => inked(cx - dy * v, cy + dx * v));
      if (at === undefined) continue;
      let lo = at, hi = at;
      while (hi - at < 6 && inked(cx - dy * (hi + 1), cy + dx * (hi + 1))) hi++;
      while (at - lo < 6 && inked(cx - dy * (lo - 1), cy + dx * (lo - 1))) lo--;
      if (hi - lo < 4) thin++;
      else thick++;
    }
    return thin >= 2 && thin > 2 * thick;
  };
  const led = heads.filter((h) => {
    const [dx, dy] = h.dir;
    if (thinLine(h.base, -dx, -dy, 2, 12)) return true;
    // Or a line runs into its side: the head stands on a corner.
    const half = (dx ? h.h : h.w) / 2;
    const [mx, my] = [(h.base[0] + h.tip[0]) / 2, (h.base[1] + h.tip[1]) / 2];
    return [-1, 1].some((side) => [-2, 0, 2, 4, 6].some((u) => thinLine([mx - dx * u, my - dy * u], -dy * side, dx * side, Math.ceil(half) + 2, Math.ceil(half) + 14)));
  });
  for (const h of led) wipe(h.x - 1, h.y - 1, h.x + h.w + 1, h.y + h.h + 1);
  const all = components(rest, width, height);
  // Letters are taller than dots; the dot of an i and a full stop sit right against them.
  const letters = all.filter((c) => c.h >= 7 && c.w >= 2 && c.h <= 40);
  const beside = (c: Component) => letters.some((l) => c.x + c.w / 2 > l.x - 3 && c.x + c.w / 2 < l.x + l.w + 3 && c.y + c.h / 2 > l.y - 4 && c.y + c.h / 2 < l.y + l.h + 2 && !(l.w <= 4 || l.h > 3 * l.w));
  const dots = all.filter((c) => c.pixels >= 2 && ((c.w <= 6 && c.h <= 6) || (c.h <= 4 && c.w <= 14) || (c.w <= 4 && c.h <= 14)) && !beside(c));
  const lettering = new Uint8Array(ink.length);
  const small = new Set(dots);
  for (const c of letters) {
    // A soft dotted line runs together into one tall thin mark, which no letter is.
    if (small.has(c) || c.h > 3 * c.w + 12 || c.w > 120 || (c.w <= 5 && c.h >= 14)) continue;
    for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) if (rest[y * width + x]) lettering[y * width + x] = 1;
  }
  const found = [true, false].flatMap((flat) => pieces(dots, rest, lettering, width, height, flat));
  // A very short line shows only a dot or two behind its arrowhead: too few to be a run by themselves.
  for (const h of led) {
    const flat = h.dir[0] !== 0;
    const sign = flat ? h.dir[0] : h.dir[1];
    const at = flat ? h.base[1] : h.base[0];
    let end = flat ? h.base[0] : h.base[1];
    if (found.some((s) => s.flat === flat && Math.abs(s.pos - at) <= 3.5 && Math.abs((sign > 0 ? s.b : s.a) - end) <= 12)) continue;
    const marks: number[] = [];
    let far = end;
    for (let step = 0; step < 40; step++) {
      const near = dots.find((c) => {
        const mid = flat ? c.y + c.h / 2 : c.x + c.w / 2;
        const gap = sign > 0 ? far - (flat ? c.x + c.w : c.y + c.h) : (flat ? c.x : c.y) - far;
        return Math.abs(mid - at) <= 2.5 && (flat ? c.h : c.w) <= 4 && gap >= -2 && gap <= 8;
      });
      if (!near) break;
      marks.push(flat ? near.w : near.h);
      far = sign > 0 ? (flat ? near.x : near.y) - 0.5 : (flat ? near.x + near.w : near.y + near.h) + 0.5;
    }
    if (marks.length) found.push({ flat, pos: at, a: Math.min(far, end), b: Math.max(far, end), marks, thick: 2 });
  }
  const drawn = found.filter((s) => !(insideLeaf(rects, point(s, s.a)) && insideLeaf(rects, point(s, s.b))));
  const list = [true, false]
    .flatMap((flat) => joinPieces(drawn.filter((s) => s.flat === flat), drawn.filter((s) => s.flat !== flat), rects, lettering, width, height))
    .slice(0, MAX_PIECES);

  /* The graph: stations on the pieces, joined along them, at corners and T-junctions, and to the heads. */
  const stations: Station[] = [];
  const station = (p: Pt) => stations.push({ p, next: [] }) - 1;
  const link = (a: number, b: number) => {
    stations[a].next.push({ to: b, dot: false });
    stations[b].next.push({ to: a, dot: false });
  };
  const marks: Array<Array<{ t: number; station: number }>> = list.map(() => []);
  const on = (k: number, t: number) => {
    const s = list[k];
    const near = marks[k].find((m) => Math.abs(m.t - t) <= 1);
    if (near) return near.station;
    const id = station(point(s, t));
    marks[k].push({ t, station: id });
    return id;
  };
  const taken = list.map(() => [false, false]);
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    for (const [e, end] of [a.a, a.b].entries()) {
      for (let j = 0; j < list.length; j++) {
        const b = list[j];
        // Two ends making a corner may stop further short of it than an end meeting the side of a line.
        const corner = Math.min(Math.abs(a.pos - b.a), Math.abs(a.pos - b.b)) <= 12;
        const reach = corner ? 12 : 7;
        if (a.flat === b.flat || b.pos < end - reach || b.pos > end + reach || a.pos < b.a - reach || a.pos > b.b + reach) continue;
        // The piece ends here: turn onto the other one, where the two centre lines cross.
        link(on(i, b.pos), on(j, a.pos));
        taken[i][e] = true;
        for (const [f, other] of [b.a, b.b].entries()) if (Math.abs(a.pos - other) <= reach) taken[j][f] = true;
      }
    }
  }
  const headAt: Terminal[] = [];
  const real = new Set<Head>();
  for (const h of led) {
    const flat = h.dir[0] !== 0;
    const sign = flat ? h.dir[0] : h.dir[1];
    const [bx, by] = h.base;
    let joined = -1;
    for (let k = 0; k < list.length; k++) {
      const s = list[k];
      if (s.flat === flat) {
        const e = sign > 0 ? 1 : 0;
        const end = e ? s.b : s.a;
        const gap = sign * ((flat ? bx : by) - end);
        if (Math.abs(s.pos - (flat ? by : bx)) <= 3.5 && gap >= -9 && gap <= 12) {
          joined = on(k, end);
          taken[k][e] = true;
          break;
        }
      } else if (Math.abs(s.pos - (flat ? bx : by)) <= 9 && Math.min(Math.abs((flat ? by : bx) - s.a), Math.abs((flat ? by : bx) - s.b)) <= 14) {
        // A head straight on a corner or a junction.
        joined = on(k, flat ? by : bx);
        for (const [e, end] of [s.a, s.b].entries()) if (Math.abs((flat ? by : bx) - end) <= 14) taken[k][e] = true;
      }
    }
    if (joined < 0) continue;
    real.add(h);
    const tip = station(h.tip);
    link(joined, tip);
    headAt.push({ station: tip, rect: rectAt(rects, h.tip, 12), head: true, tip: h });
  }
  const terminals = headAt;
  list.forEach((s, k) => {
    for (const [e, end] of [s.a, s.b].entries()) {
      let p = point(s, end);
      let rect = rectAt(rects, p, 10);
      if (taken[k][e]) {
        // An end that carries on past the corner and touches a box stops there as well.
        const past = marks[k].every((m) => (e ? end - m.t : m.t - end) >= 3);
        if (past && rectAt(rects, p, 4) >= 0) terminals.push({ station: on(k, end), rect: rectAt(rects, p, 4), head: false });
        continue;
      }
      let t = end, head = false;
      // A box's title can hide the end of a line that goes on to a box inside it.
      if (rect < 0 || rects[rect].container) {
        // The rest of the way to a box may be hidden by a caption written over the line.
        const sign = e ? 1 : -1;
        for (let step = 1, clear = 0, seen = 0; step <= 60 && clear <= 8; step++) {
          const q = point(s, end + sign * step);
          let any = false;
          for (let v = -6; v <= 6 && !any; v++) {
            const x = Math.floor(s.flat ? q[0] : q[0] + v), y = Math.floor(s.flat ? q[1] + v : q[1]);
            any = x >= 0 && y >= 0 && x < width && y < height && lettering[y * width + x] === 1;
          }
          if (any) (clear = 0), seen++;
          else clear++;
          const at = rectAt(rects, q, 1);
          if (at >= 0 && at !== rect && seen >= 4) {
            rect = at;
            t = end + sign * step;
            // What is left of an arrowhead shows as a mark right against the outline.
            const tip = point(s, t - sign * 3);
            head = ink[Math.floor(tip[1]) * width + Math.floor(tip[0])] === 1;
            break;
          }
        }
      }
      if (rect < 0) continue;
      const id = on(k, t);
      terminals.push({ station: id, rect, head });
    }
  });
  const styles: Array<{ a: number; b: number; piece: Piece }> = [];
  list.forEach((s, k) => {
    const sorted = marks[k].sort((p, q) => p.t - q.t);
    for (let i = 1; i < sorted.length; i++) {
      link(sorted[i - 1].station, sorted[i].station);
      styles.push({ a: sorted[i - 1].station, b: sorted[i].station, piece: s });
    }
  });
  const pieceOf = new Map(styles.map((s) => [`${Math.min(s.a, s.b)}-${Math.max(s.a, s.b)}`, s.piece]));

  /** Shortest way between two stations. */
  const way = (from: number, to: number): { path: number[]; length: number } | null => {
    const dist = new Map<number, number>([[from, 0]]);
    const before = new Map<number, number>();
    const todo = new Set([from]);
    for (let guard = 0; todo.size && guard < 3000; guard++) {
      let at = -1;
      for (const n of todo) if (at < 0 || dist.get(n)! < dist.get(at)!) at = n;
      todo.delete(at);
      if (at === to) break;
      for (const { to: n } of stations[at].next) {
        const d = dist.get(at)! + Math.hypot(stations[n].p[0] - stations[at].p[0], stations[n].p[1] - stations[at].p[1]);
        if (d >= (dist.get(n) ?? Infinity)) continue;
        dist.set(n, d);
        before.set(n, at);
        todo.add(n);
      }
    }
    if (!dist.has(to)) return null;
    const path = [to];
    while (path[0] !== from) path.unshift(before.get(path[0])!);
    return { path, length: dist.get(to)! };
  };

  const seen = new Set<number>();
  const lines: FlatLine[] = [];
  const emit = (from: Terminal, to: Terminal) => {
    if (lines.length >= MAX_LINES || (from.rect === to.rect && from.rect >= 0)) return;
    const route = way(from.station, to.station);
    if (!route || route.length < 8) return;
    const used: Piece[] = [];
    for (let i = 1; i < route.path.length; i++) {
      const piece = pieceOf.get(`${Math.min(route.path[i - 1], route.path[i])}-${Math.max(route.path[i - 1], route.path[i])}`);
      if (piece && !used.includes(piece)) used.push(piece);
    }
    const marked = used.flatMap((p) => p.marks).sort((a, b) => a - b);
    const usual = marked[Math.floor(marked.length * 0.4)] ?? 99;
    const dash = marked.length < 2 || usual > 16 ? 'solid' : usual <= 4 ? 'dotted' : 'dashed';
    const channels: number[][] = [[], [], []];
    for (const s of used) {
      for (let t = Math.floor(s.a); t < s.b; t++) {
        const x = Math.floor(s.flat ? t : s.pos), y = Math.floor(s.flat ? s.pos : t);
        if (x >= 0 && y >= 0 && x < width && y < height && ink[y * width + x]) pixel(r, x, y).forEach((v, c) => channels[c].push(v));
      }
    }
    // Thin soft dots wash the colour out; a solid arrowhead shows it as it is.
    const solid: number[][] = [[], [], []];
    for (const h of [from, to].flatMap((t) => (t.head ? [t.tip] : []))) {
      if (!h) continue;
      for (let y = h.y; y < h.y + h.h; y++) for (let x = h.x; x < h.x + h.w; x++) if (ink[y * width + x]) pixel(r, x, y).forEach((v, c) => solid[c].push(v));
    }
    const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1];
    const color = solid[0].length > 8 ? hex(solid.map(median)) : channels[0].length ? hex(channels.map((v) => v.sort((a, b) => a - b)[Math.floor(v.length * 0.3)])) : '#545b64';
    const points = squared(route.path.map((n) => stations[n].p));
    lines.push({ from: from.rect, to: to.rect, points, arrowStart: from.head, arrowEnd: to.head, dash, color, thickness: used[0]?.thick ?? 2 });
  };

  for (const t of terminals) {
    if (seen.has(t.station)) continue;
    const reached = [t.station];
    seen.add(t.station);
    for (let i = 0; i < reached.length; i++) {
      for (const { to } of stations[reached[i]].next) {
        if (!seen.has(to)) seen.add(to), reached.push(to);
      }
    }
    const group = new Set(reached);
    let ends = terminals.filter((e) => group.has(e.station));
    // One end per rectangle and place; a head there counts.
    ends = ends.sort((a, b) => Number(b.head) - Number(a.head)).filter((e, i) => ends.findIndex((o) => o.rect === e.rect && Math.hypot(stations[o.station].p[0] - stations[e.station].p[0], stations[o.station].p[1] - stations[e.station].p[1]) <= 16) === i);
    if (ends.length > 12) continue;
    const attached = ends.filter((e) => e.rect >= 0);
    // A long arrow into empty space keeps a free end.
    if (attached.length === 1 && ends.length === 2) {
      const free = ends.find((e) => e.rect < 0)!;
      if (free.head && (way(attached[0].station, free.station)?.length ?? 0) >= 60) emit(attached[0], free);
      continue;
    }
    const to = attached.filter((e) => e.head), from = attached.filter((e) => !e.head);
    if (to.length && from.length) {
      // A branching line becomes one connection per arrowhead, sharing the way there.
      if (from.length <= to.length) {
        for (const e of to) emit(nearest(from, e), e);
      } else for (const e of from) emit(e, nearest(to, e));
    } else if (attached.length >= 2) {
      // All ends alike: the two furthest apart, and each other one joined to the nearer of them.
      let pair: [Terminal, Terminal] = [attached[0], attached[1]], longest = -1;
      for (const a of attached) {
        for (const b of attached) {
          const d = a.station < b.station ? (way(a.station, b.station)?.length ?? -1) : -1;
          if (d > longest) (longest = d), (pair = [a, b]);
        }
      }
      emit(pair[0], pair[1]);
      for (const e of attached) if (!pair.includes(e)) emit(nearest(pair, e), e);
    }
  }
  function nearest(among: Terminal[], e: Terminal): Terminal {
    if (among.length === 1) return among[0];
    return among.map((c) => ({ c, d: way(c.station, e.station)?.length ?? Infinity })).sort((a, b) => a.d - b.d)[0].c;
  }

  // Two ways between the same two boxes that arrive at the same place are one connection.
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    const end = l.points[l.points.length - 1];
    const twin = lines.findIndex((o, j) => j < i && o.from === l.from && o.to === l.to && Math.hypot(o.points[o.points.length - 1][0] - end[0], o.points[o.points.length - 1][1] - end[1]) <= 3);
    if (twin >= 0) {
      if (l.points.length < lines[twin].points.length) lines[twin] = l;
      lines.splice(i, 1);
    }
  }

  // What the connectors are made of is not lettering. A blob that no line leads to was not an
  // arrowhead after all (a T, say): it goes back to the lettering.
  const clean = rest.slice();
  for (const h of led) {
    if (real.has(h)) continue;
    for (let y = Math.max(0, h.y - 1); y < Math.min(height, h.y + h.h + 1); y++) {
      for (let x = Math.max(0, h.x - 1); x < Math.min(width, h.x + h.w + 1); x++) clean[y * width + x] = ink[y * width + x];
    }
  }
  for (const s of list) {
    for (let t = Math.floor(s.a) - 1; t <= s.b; t++) {
      for (let v = -Math.ceil(s.thick / 2); v <= Math.ceil(s.thick / 2); v++) {
        const x = s.flat ? t : Math.floor(s.pos) + v, y = s.flat ? Math.floor(s.pos) + v : t;
        // A letter standing across the line keeps its pixels.
        if (x >= 0 && y >= 0 && x < width && y < height && !lettering[y * width + x]) clean[y * width + x] = 0;
      }
    }
  }
  return { lines, lettering: clean };
}

/** Makes every leg level or upright and drops points that are not corners. */
function squared(path: Pt[]): Pt[] {
  const pts = path.map(([x, y]): Pt => [x, y]);
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = out[out.length - 1];
    const [x, y] = pts[i];
    const flat = Math.abs(x - px) >= Math.abs(y - py);
    if (Math.hypot(x - px, y - py) < 3) continue;
    const next: Pt = flat ? [x, py] : [px, y];
    const prev = out[out.length - 2];
    if (prev && (flat ? prev[1] === py : prev[0] === px)) out[out.length - 1] = next;
    else out.push(next);
  }
  return out;
}

export function readFlat(r: Raster, bg: Rgb, rects: FlatRect[]): Flat {
  const ink = drawnMask(r, bg, rects);
  return { rects, ...findFlatLines(r, rects, ink) };
}
