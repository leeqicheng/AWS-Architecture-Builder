/**
 * Finds drawn shapes in a picture. Two readings are combined:
 *  - rectangles from their sides: long thin horizontal and vertical strokes, dashes joined, that meet
 *    at four corners (rounded corners leave the strokes short of them). This survives dashed outlines and
 *    lines crossing the box.
 *  - everything else from the area inside: each patch of one colour is compared with the outline a
 *    rectangle, ellipse or diamond of its size would have, then its outline is sampled around it.
 * Anything that fits neither stays in the background picture.
 */
import { commonColour, diff, hex, pixel, type Raster, type Rect, type Rgb } from './image-raster.ts';

export interface FoundShape extends Rect {
  kind: 'rect' | 'rounded' | 'ellipse' | 'diamond';
  stroke: string | null;
  fill: string | null;
  dashed: boolean;
  /** Outline thickness in picture pixels (0 when there is none). */
  thickness: number;
}

/** Strokes thicker than this across are areas, not lines. */
const MAX_THICK = 12;
const MAX_PIECES = 30000;
const MAX_SHAPES = 250;

export interface Segment {
  /** Position across the stroke (y of a horizontal one), at its middle. */
  pos: number;
  /** Start and end along it (end exclusive). */
  a: number;
  b: number;
  thick: number;
  dashed: boolean;
}

interface Piece {
  a: number;
  b: number;
  lo: number;
  hi: number;
  area: number;
  sum: number;
}

/**
 * Long thin strokes along one axis. Pixels whose run across the stroke is short are kept, so a crossing
 * line or a filled area leaves a hole; holes that are still ink are bridged, and so are dash gaps.
 */
export function segments(ink: Uint8Array, width: number, height: number, horizontal: boolean): Segment[] {
  const along = horizontal ? width : height;
  const across = horizontal ? height : width;
  const at = horizontal ? (i: number, j: number) => j * width + i : (i: number, j: number) => i * width + j;
  const thin = new Uint8Array(ink.length);
  for (let i = 0; i < along; i++) {
    for (let j = 0; j < across; j++) {
      if (!ink[at(i, j)]) continue;
      let k = j + 1;
      while (k < across && ink[at(i, k)]) k++;
      if (k - j <= MAX_THICK) for (let n = j; n < k; n++) thin[at(i, n)] = 1;
      j = k;
    }
  }
  // Runs along the axis, joined with the runs beside them.
  const pieces: Piece[] = [];
  let previous: Array<{ a: number; b: number; piece: Piece }> = [];
  for (let j = 0; j < across; j++) {
    const current: typeof previous = [];
    let p = 0;
    for (let i = 0; i < along; i++) {
      if (!thin[at(i, j)]) continue;
      let k = i + 1;
      while (k < along && thin[at(k, j)]) k++;
      const len = k - i;
      while (p < previous.length && previous[p].b <= i) p++;
      const near = previous[p];
      const overlap = near ? Math.min(near.b, k) - Math.max(near.a, i) : 0;
      let piece: Piece;
      // Joined when they mostly cover each other; the steps of a slant or a rounded corner do not.
      if (near && overlap >= 0.5 * Math.max(len, near.b - near.a)) {
        piece = near.piece;
        piece.a = Math.min(piece.a, i);
        piece.b = Math.max(piece.b, k);
        piece.hi = j;
      } else {
        piece = { a: i, b: k, lo: j, hi: j, area: 0, sum: 0 };
        pieces.push(piece);
      }
      piece.area += len;
      piece.sum += len * (j + 0.5);
      current.push({ a: i, b: k, piece });
      i = k;
    }
    previous = current;
  }
  let usable = pieces.filter((s) => s.b - s.a >= 3 && s.hi - s.lo < MAX_THICK && s.b - s.a >= s.hi - s.lo + 1);
  if (usable.length > MAX_PIECES) usable = usable.sort((x, y) => y.b - y.a - (x.b - x.a)).slice(0, MAX_PIECES);
  usable.sort((x, y) => x.a - y.a);

  interface Chain {
    pos: number;
    a: number;
    b: number;
    area: number;
    covered: number;
    gaps: number;
    last: number;
  }
  const chains: Chain[] = [];
  const near = new Map<number, Chain[]>();
  for (const s of usable) {
    const pos = s.sum / s.area;
    const len = s.b - s.a;
    const key = Math.round(pos);
    let chain: Chain | undefined;
    let dashGap = false;
    for (let k = key - 2; k <= key + 2 && !chain; k++) {
      for (const c of near.get(k) ?? []) {
        const gap = s.a - c.b;
        if (Math.abs(c.pos - pos) > 1.6 || gap < -2 || gap > 22) continue;
        let inked = 0;
        for (let i = c.b; i < s.a; i++) if (ink[at(i, Math.floor(c.pos))] || ink[at(i, key < across ? Math.floor(pos) : across - 1)]) inked++;
        const bridged = gap <= 2 || inked >= 0.8 * gap;
        // Dashes are short pieces; two boxes side by side have long edges and stay apart.
        if (!bridged && !(c.last <= 48 && len <= 48)) continue;
        chain = c;
        dashGap = !bridged;
        break;
      }
    }
    if (!chain) {
      chain = { pos, a: s.a, b: s.b, area: s.area, covered: len, gaps: 0, last: len };
      chains.push(chain);
      let list = near.get(key);
      if (!list) near.set(key, (list = []));
      list.push(chain);
      continue;
    }
    if (dashGap) chain.gaps++;
    chain.b = Math.max(chain.b, s.b);
    chain.area += s.area;
    chain.covered += len;
    chain.last = len;
  }
  return chains
    .filter((c) => c.b - c.a >= 24 && c.covered >= 0.4 * (c.b - c.a))
    .map((c) => ({
      pos: c.pos,
      a: c.a,
      b: c.b,
      thick: Math.max(1, Math.round(c.area / Math.max(1, c.covered))),
      dashed: c.gaps >= 3 && c.covered <= 0.9 * (c.b - c.a),
    }))
    .slice(0, 3000);
}

/** The colour of a stroke: the pixel across it that stands out most, taken at several places. */
function strokeColour(r: Raster, bg: Rgb, sides: Array<[Segment, boolean]>): string {
  const found: Rgb[] = [];
  for (const [s, horizontal] of sides) {
    for (let k = 1; k < 16; k++) {
      const i = Math.round(s.a + ((s.b - s.a) * k) / 16);
      let best: Rgb | null = null;
      let most = 36;
      for (let j = Math.floor(s.pos - s.thick / 2 - 1); j <= s.pos + s.thick / 2 + 1; j++) {
        const x = horizontal ? i : j;
        const y = horizontal ? j : i;
        if (x < 0 || y < 0 || x >= r.width || y >= r.height) continue;
        const c = pixel(r, x, y);
        if (diff(c, bg) > most) {
          most = diff(c, bg);
          best = c;
        }
      }
      if (best) found.push(best);
    }
  }
  if (!found.length) return '#545b64';
  return hex([0, 1, 2].map((c) => found.map((p) => p[c]).sort((a, b) => a - b)[found.length >> 1]));
}

/** The main colour inside a rectangle, or null when it is the page colour. */
function fillColour(r: Raster, bg: Rgb, box: Rect, inset: number): string | null {
  const offsets: number[] = [];
  const x0 = Math.max(0, Math.round(box.x + inset));
  const x1 = Math.min(r.width, Math.round(box.x + box.w - inset));
  const y0 = Math.max(0, Math.round(box.y + inset));
  const y1 = Math.min(r.height, Math.round(box.y + box.h - inset));
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 2000)));
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) offsets.push((y * r.width + x) * 4);
  if (!offsets.length) return null;
  const { colour, share } = commonColour(r.data, offsets);
  return share >= 0.35 && diff(colour, bg) > 9 ? hex(colour) : null;
}

const mostlyDashed = (...sides: Segment[]) => sides.filter((s) => s.dashed).length >= 2;

/** Rectangles whose four sides are strokes. */
function rectsFromSides(r: Raster, bg: Rgb, ink: Uint8Array): FoundShape[] {
  const hs = segments(ink, r.width, r.height, true).sort((a, b) => a.pos - b.pos);
  const vs = segments(ink, r.width, r.height, false).sort((a, b) => a.pos - b.pos);
  const firstAt = (pos: number) => {
    let lo = 0, hi = vs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (vs[mid].pos < pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  /** A vertical stroke close to x that runs from the top side to the bottom side and no further. */
  const side = (x: number, from: number, to: number, top: number, bottom: number, radius: number): Segment | undefined => {
    let best: Segment | undefined;
    for (let i = firstAt(from); i < vs.length && vs[i].pos <= to; i++) {
      const v = vs[i];
      if (v.a > top + radius || v.b < bottom - radius || v.a < top - 14 || v.b > bottom + 14) continue;
      if (!best || Math.abs(v.pos - x) < Math.abs(best.pos - x)) best = v;
    }
    return best;
  };
  const byStart = new Map<number, Segment[]>();
  for (const s of hs) {
    const k = s.a >> 6;
    let list = byStart.get(k);
    if (!list) byStart.set(k, (list = []));
    list.push(s);
  }
  const out: FoundShape[] = [];
  for (const top of hs) {
    if (out.length >= MAX_SHAPES * 2) break;
    const candidates: Segment[] = [];
    for (let k = (top.a >> 6) - 1; k <= (top.a >> 6) + 1; k++) candidates.push(...(byStart.get(k) ?? []));
    candidates.sort((a, b) => a.pos - b.pos);
    for (const bottom of candidates) {
      if (bottom.pos - top.pos < 18 || Math.abs(bottom.a - top.a) > 14 || Math.abs(bottom.b - top.b) > 14) continue;
      const x0 = Math.min(top.a, bottom.a);
      const x1 = Math.max(top.b, bottom.b);
      const radius = Math.min(36, (x1 - x0) * 0.3, (bottom.pos - top.pos) * 0.3) + 5;
      const left = side(x0, x0 - radius, x0 + 7, top.pos, bottom.pos, radius);
      const right = side(x1, x1 - 7, x1 + radius, top.pos, bottom.pos, radius);
      if (!left || !right || right.pos - left.pos < 26) continue;
      const thickness = Math.max(1, Math.round((top.thick + bottom.thick + left.thick + right.thick) / 4));
      const insets = [top.a - left.pos, right.pos - top.b, bottom.a - left.pos, right.pos - bottom.b, left.a - top.pos, bottom.pos - left.b];
      const corner = insets.map((n) => Math.max(0, n)).sort((a, b) => a - b)[1];
      // A rounded corner is as deep as it is wide; the curved ends of a cylinder are not.
      const middle = (n: number[]) => n.map((v) => Math.max(0, v)).sort((a, b) => a - b)[1];
      const wide = middle(insets.slice(0, 4)), deep = middle(insets.slice(4).concat(insets.slice(4)));
      if (!mostlyDashed(top, bottom, left, right) && wide > 2 * deep + 8) continue;
      const dashed = mostlyDashed(top, bottom, left, right);
      const box = { x: left.pos, y: top.pos, w: right.pos - left.pos, h: bottom.pos - top.pos };
      out.push({
        ...box,
        kind: corner >= (dashed ? 10 : Math.max(4, thickness * 1.8)) ? 'rounded' : 'rect',
        stroke: strokeColour(r, bg, [[top, true], [bottom, true], [left, false], [right, false]]),
        fill: fillColour(r, bg, box, thickness + 2),
        dashed,
        thickness,
      });
      break;
    }
  }
  return out;
}

interface Region extends Rect {
  label: number;
  pixels: number;
}

/** Patches of one colour that do not reach the picture's edge and are large enough to be inside a shape. */
function regions(r: Raster): { labels: Int32Array; found: Region[] } {
  const { width, height, data } = r;
  const labels = new Int32Array(width * height);
  const queue = new Int32Array(width * height);
  const found: Region[] = [];
  let label = 0;
  for (let start = 0; start < labels.length; start++) {
    if (labels[start]) continue;
    labels[start] = ++label;
    queue[0] = start;
    let end = 1;
    const s = start * 4;
    const sr = data[s], sg = data[s + 1], sb = data[s + 2];
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    const visit = (q: number) => {
      if (labels[q]) return;
      const i = q * 4;
      if (Math.abs(data[i] - sr) > 24 || Math.abs(data[i + 1] - sg) > 24 || Math.abs(data[i + 2] - sb) > 24) return;
      labels[q] = label;
      queue[end++] = q;
    };
    for (let j = 0; j < end; j++) {
      const p = queue[j];
      const x = p % width;
      const y = (p - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0) visit(p - 1);
      if (x + 1 < width) visit(p + 1);
      if (y > 0) visit(p - width);
      if (y + 1 < height) visit(p + width);
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w < 26 || h < 18 || x0 === 0 || y0 === 0 || x1 === width - 1 || y1 === height - 1 || end < w * h * 0.25) continue;
    found.push({ label, x: x0, y: y0, w, h, pixels: end });
  }
  return { labels, found: found.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 600) };
}

/** Which outline the patch's left and right (and top and bottom) limits follow. */
function classify(labels: Int32Array, width: number, region: Region): FoundShape['kind'] | null {
  const { x, y, w, h, label } = region;
  const lo = new Int32Array(h).fill(w), hi = new Int32Array(h).fill(-1);
  const top = new Int32Array(w).fill(h), bottom = new Int32Array(w).fill(-1);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (labels[(y + j) * width + x + i] !== label) continue;
      if (i < lo[j]) lo[j] = i;
      hi[j] = i;
      if (j < top[i]) top[i] = j;
      bottom[i] = j;
    }
  }
  const measure = (from: Int32Array, to: Int32Array, across: number) => {
    const n = from.length;
    let full = 0, ellipse = 0, diamond = 0, centre = 0, filled = 0;
    for (let k = 0; k < n; k++) {
      const len = Math.max(0, to[k] - from[k] + 1);
      const t = Math.abs((k + 0.5) / n - 0.5) * 2;
      filled += len;
      if (len >= across - 3) full++;
      ellipse += Math.abs(len - across * Math.sqrt(Math.max(0, 1 - t * t))) / across;
      diamond += Math.abs(len - across * (1 - t)) / across;
      if (len) centre += Math.abs((from[k] + to[k] + 1) / 2 - across / 2) / across;
    }
    return { full: full / n, ellipse: ellipse / n, diamond: diamond / n, centre: centre / n, area: filled / (n * across) };
  };
  const rows = measure(lo, hi, w);
  const cols = measure(top, bottom, h);
  // The limits must be a solid area, not a ring or a thin winding shape.
  const solid = region.pixels / (rows.area * w * h || 1);
  if (rows.centre > 0.05 || cols.centre > 0.05 || solid < 0.45) return null;
  if (rows.area >= 0.985 && cols.area >= 0.985) return 'rect';
  if (rows.area >= 0.9 && rows.full >= 0.6 && cols.full >= 0.6) {
    const corner = lo[0];
    return corner >= 4 && w - 1 - hi[0] >= 4 ? 'rounded' : 'rect';
  }
  if (h >= 22 && w >= 26 && w < 5 * h && h < 5 * w) {
    if (rows.ellipse < 0.05 && cols.ellipse < 0.05) return 'ellipse';
    if (rows.diamond < 0.075 && cols.diamond < 0.075) return 'diamond';
  }
  return null;
}

/** Shapes read from the area inside them: ellipses, diamonds, filled rectangles. */
function shapesFromAreas(r: Raster, bg: Rgb): FoundShape[] {
  const { labels, found } = regions(r);
  const out: FoundShape[] = [];
  for (const region of found) {
    if (out.length >= MAX_SHAPES * 2) break;
    const kind = classify(labels, r.width, region);
    if (!kind) continue;
    const { x, y, w, h, label } = region;
    const sample: number[] = [];
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 1500)));
    for (let j = y; j < y + h; j += step) for (let i = x; i < x + w; i += step) if (labels[j * r.width + i] === label) sample.push((j * r.width + i) * 4);
    const inside = commonColour(r.data, sample).colour;
    const filled = diff(inside, bg) > 9;
    // Walk out of the patch at several places and see what stands between it and the page.
    const cx = x + w / 2, cy = y + h / 2;
    const colours: Rgb[] = [];
    const widths: number[] = [];
    let probes = 0;
    for (let k = 0; k < 8; k++) {
      const angle = (k * Math.PI) / 4 + (kind === 'diamond' || kind === 'ellipse' ? Math.PI / 8 : 0);
      if (kind !== 'diamond' && kind !== 'ellipse' && k % 2) continue;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      // To the last pixel of the patch in this direction.
      let edge = -1;
      for (let t = Math.max(w, h); t >= 0; t--) {
        const px = Math.round(cx + dx * t - 0.5), py = Math.round(cy + dy * t - 0.5);
        if (px >= x && py >= y && px < x + w && py < y + h && labels[py * r.width + px] === label) {
          edge = t;
          break;
        }
      }
      if (edge < 0) continue;
      probes++;
      const band: Rgb[] = [];
      for (let t = edge + 1; t <= edge + 18; t++) {
        const px = Math.round(cx + dx * t - 0.5), py = Math.round(cy + dy * t - 0.5);
        if (px < 0 || py < 0 || px >= r.width || py >= r.height) break;
        const c = pixel(r, px, py);
        if (diff(c, bg) > 30 && diff(c, inside) > 24) band.push(c);
        else if (band.length || t > edge + 3) break;
      }
      if (band.length && band.length <= MAX_THICK + 3) {
        widths.push(band.length);
        colours.push(band.reduce((a, b) => (diff(b, bg) > diff(a, bg) ? b : a)));
      }
    }
    const outlined = probes >= 3 && widths.length >= Math.ceil(probes * 0.75);
    if (!outlined && !filled) continue;
    widths.sort((a, b) => a - b);
    const thickness = outlined ? widths[widths.length >> 1] : 0;
    const slant = kind === 'diamond' ? Math.hypot(w, h) : 0;
    const gx = slant ? (thickness / 2) * (slant / h) : thickness / 2;
    const gy = slant ? (thickness / 2) * (slant / w) : thickness / 2;
    out.push({
      kind,
      x: x - gx,
      y: y - gy,
      w: w + 2 * gx,
      h: h + 2 * gy,
      stroke: outlined ? hex([0, 1, 2].map((c) => colours.map((p) => p[c]).sort((a, b) => a - b)[colours.length >> 1])) : null,
      fill: filled ? hex(inside) : null,
      dashed: false,
      thickness,
    });
  }
  return out;
}

const edgesShared = (a: Rect, b: Rect, tol: number) =>
  [a.x - b.x, a.y - b.y, a.x + a.w - b.x - b.w, a.y + a.h - b.y - b.h].filter((d) => Math.abs(d) <= tol).length;

/** Cells of a table: rectangles sharing whole sides. A group of them is left to the background. */
function withoutTables(shapes: FoundShape[]): FoundShape[] {
  const parent = shapes.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const close = (p: number, q: number) => Math.abs(p - q) <= 7;
  const area = (s: Rect) => s.w * s.h;
  for (let i = 0; i < shapes.length; i++) {
    const a = shapes[i];
    for (let j = i + 1; j < shapes.length; j++) {
      const b = shapes[j];
      const beside = close(a.y, b.y) && close(a.h, b.h) && (close(a.x + a.w, b.x) || close(b.x + b.w, a.x));
      const stacked = close(a.x, b.x) && close(a.w, b.w) && (close(a.y + a.h, b.y) || close(b.y + b.h, a.y));
      if (beside || stacked) parent[root(i)] = root(j);
    }
  }
  const groups = new Map<number, FoundShape[]>();
  shapes.forEach((s, i) => {
    let list = groups.get(root(i));
    if (!list) groups.set(root(i), (list = []));
    list.push(s);
  });
  const drop = new Set<FoundShape>();
  for (const cells of groups.values()) {
    if (cells.length < 3) continue;
    cells.forEach((c) => drop.add(c));
    const x = Math.min(...cells.map((c) => c.x)), y = Math.min(...cells.map((c) => c.y));
    const hull = { x, y, w: Math.max(...cells.map((c) => c.x + c.w)) - x, h: Math.max(...cells.map((c) => c.y + c.h)) - y };
    for (const s of shapes) if (edgesShared(s, hull, 9) === 4 && area(s) >= 0.9 * area(hull)) drop.add(s);
  }
  return shapes.filter((s) => !drop.has(s));
}

export function findShapes(r: Raster, bg: Rgb, ink: Uint8Array): FoundShape[] {
  const sides = rectsFromSides(r, bg, ink);
  const areas = shapesFromAreas(r, bg);
  // The two edges of one thick line, or the two readings of one shape, are one shape.
  const out: FoundShape[] = [];
  for (const s of sides.sort((a, b) => b.w * b.h - a.w * a.h)) {
    if (!out.some((o) => edgesShared(o, s, 11) === 4)) out.push(s);
  }
  for (const s of areas) {
    const same = out.find((o) => edgesShared(o, s, 11) === 4);
    if (same) {
      same.fill ??= s.fill;
      continue;
    }
    // A bare part of a box cut off by a line across it.
    if (!s.fill && (s.kind === 'rect' || s.kind === 'rounded') && out.some((o) => edgesShared(o, s, 9) >= 3)) continue;
    out.push(s);
  }
  const margin = Math.max(5, Math.min(r.width, r.height) * 0.012);
  return withoutTables(out)
    // A frame round the whole picture is page decoration.
    .filter((s) => !(s.x <= margin && s.y <= margin && s.x + s.w >= r.width - margin && s.y + s.h >= r.height - margin))
    .slice(0, MAX_SHAPES);
}
