/**
 * Plain pixel operations shared by the picture readers. No DOM: a picture is its size and RGBA bytes,
 * so the recognition can be tested in Node on drawn pictures.
 */

export interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Rgb = [number, number, number];

/** How far a pixel must be from the page colour to count as drawn: above JPEG noise, below light grey lines. */
export const INK_DIFF = 36;

/** A copy with transparency resolved against white, as the picture is seen. */
export function flatten(src: Raster): Raster {
  const data = new Uint8ClampedArray(src.data);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a === 1) continue;
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * a + 255 * (1 - a);
    data[i + 3] = 255;
  }
  return { width: src.width, height: src.height, data };
}

export const diff = (a: ArrayLike<number>, b: ArrayLike<number>): number =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

export function pixel(r: Raster, x: number, y: number): Rgb {
  const i = (y * r.width + x) * 4;
  return [r.data[i], r.data[i + 1], r.data[i + 2]];
}

export const hex = (c: ArrayLike<number>): string =>
  `#${[0, 1, 2].map((i) => Math.round(c[i]).toString(16).padStart(2, '0')).join('')}`;

/** The most frequent colour of a set of pixels (given as byte offsets), averaged within its bucket. */
export function commonColour(data: Uint8ClampedArray, offsets: number[]): { colour: Rgb; share: number } {
  const buckets = new Map<number, [number, number, number, number]>();
  let best: [number, number, number, number] = [0, 0, 0, 0];
  for (const i of offsets) {
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = [0, 0, 0, 0]));
    b[0] += data[i];
    b[1] += data[i + 1];
    b[2] += data[i + 2];
    if (++b[3] > best[3]) best = b;
  }
  const n = best[3] || 1;
  return { colour: best[3] ? [best[0] / n, best[1] / n, best[2] / n] : [255, 255, 255], share: best[3] / Math.max(1, offsets.length) };
}

/** The page colour: what most of the picture's edge is made of. */
export function backgroundColour(r: Raster): Rgb {
  const offsets: number[] = [];
  const step = Math.max(1, Math.floor((r.width + r.height) / 1500));
  for (let x = 0; x < r.width; x += step) offsets.push(x * 4, ((r.height - 1) * r.width + x) * 4);
  for (let y = 0; y < r.height; y += step) offsets.push(y * r.width * 4, (y * r.width + r.width - 1) * 4);
  return commonColour(r.data, offsets).colour;
}

export const isDark = (c: Rgb): boolean => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] < 100;

/** 1 where a pixel stands out from the page. */
export function inkMask(r: Raster, bg: Rgb): Uint8Array {
  const out = new Uint8Array(r.width * r.height);
  const d = r.data;
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    if (Math.abs(d[p] - bg[0]) > INK_DIFF || Math.abs(d[p + 1] - bg[1]) > INK_DIFF || Math.abs(d[p + 2] - bg[2]) > INK_DIFF) out[i] = 1;
  }
  return out;
}

/** Sets a rectangle of a mask to 0, clipped to the picture. */
export function eraseRect(mask: Uint8Array, width: number, height: number, r: Rect): void {
  const x0 = Math.max(0, Math.floor(r.x));
  const x1 = Math.min(width, Math.ceil(r.x + r.w));
  if (x1 <= x0) return;
  for (let y = Math.max(0, Math.floor(r.y)); y < Math.min(height, Math.ceil(r.y + r.h)); y++) mask.fill(0, y * width + x0, y * width + x1);
}

export interface Component extends Rect {
  pixels: number;
}

/** 8-connected islands of a mask. */
export function components(mask: Uint8Array, width: number, height: number): Component[] {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const out: Component[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    seen[start] = 1;
    queue[0] = start;
    let end = 1;
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let j = 0; j < end; j++) {
      const p = queue[j];
      const x = p % width;
      const y = (p - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        if (y + dy < 0 || y + dy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (x + dx < 0 || x + dx >= width) continue;
          const q = p + dy * width + dx;
          if (mask[q] && !seen[q]) {
            seen[q] = 1;
            queue[end++] = q;
          }
        }
      }
    }
    out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, pixels: end });
  }
  return out;
}

/**
 * Blocks that look like words: letters side by side, or one joined-up word. Lines and shape outlines are
 * large or thin components, so they are not taken. Used to keep lettering out of the line tracing.
 */
export function textBlocks(mask: Uint8Array, width: number, height: number): Rect[] {
  const glyphs = components(mask, width, height)
    .filter((c) => c.h >= 6 && c.h <= 56 && c.w >= 2 && c.w <= 260 && c.pixels >= 6)
    // A stretch of line with its arrowhead is long and nearly empty; a joined-up word is not.
    .filter((c) => !(c.w > 3 * c.h && c.pixels < 0.3 * c.w * c.h))
    .sort((a, b) => a.x - b.x)
    .slice(0, 20000);
  const open: Array<Rect & { n: number; pixels: number }> = [];
  const done: typeof open = [];
  for (const g of glyphs) {
    let into: (typeof open)[number] | undefined;
    for (let i = open.length - 1; i >= 0; i--) {
      const b = open[i];
      const gap = g.x - (b.x + b.w);
      if (gap > 40) {
        done.push(...open.splice(i, 1));
        continue;
      }
      const overlap = Math.min(b.y + b.h, g.y + g.h) - Math.max(b.y, g.y);
      if (!into && gap <= Math.max(5, 0.7 * Math.min(b.h, g.h)) && overlap >= 0.5 * Math.min(b.h, g.h) && g.h < 2.2 * b.h && b.h < 2.2 * g.h) into = b;
    }
    if (!into) {
      open.push({ x: g.x, y: g.y, w: g.w, h: g.h, n: 1, pixels: g.pixels });
      continue;
    }
    const right = Math.max(into.x + into.w, g.x + g.w);
    const bottom = Math.max(into.y + into.h, g.y + g.h);
    into.y = Math.min(into.y, g.y);
    into.w = right - into.x;
    into.h = bottom - into.y;
    into.n++;
    into.pixels += g.pixels;
  }
  return [...done, ...open]
    .filter((b) => {
      const density = b.pixels / (b.w * b.h);
      if (b.h < 7 || density < 0.12 || density > 0.8) return false;
      return b.n >= 3 ? b.w >= b.h * 0.9 : b.w >= 1.3 * b.h && density >= 0.2;
    })
    .map(({ x, y, w, h }) => ({ x, y, w, h }));
}

/**
 * The white drawing on a one-colour icon tile, as 0 (tile) to 1 (white), so that icons compare by their
 * drawing whatever the colour: Visio's stencils and older diagrams use earlier AWS colours. Null when the
 * sample is not such a tile.
 */
export function tileGlyph(data: Uint8ClampedArray): Float32Array | null {
  const n = data.length / 4;
  const low = new Uint8Array(n);
  let coloured = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    low[i] = Math.min(r, g, b);
    if (Math.max(r, g, b) - low[i] >= 42) coloured++;
  }
  if (coloured < n * 0.55) return null;
  const floor = Uint8Array.from(low).sort()[Math.floor(n * 0.15)];
  const out = new Float32Array(n);
  let white = 0;
  for (let i = 0; i < n; i++) {
    out[i] = Math.max(0, Math.min(1, (low[i] - floor) / Math.max(40, 235 - floor)));
    if (out[i] > 0.5) white++;
  }
  return white >= n * 0.04 && white <= n * 0.5 ? out : null;
}

/** Mean difference of two tile drawings, 0 to 1. */
export function glyphError(a: Float32Array, b: Float32Array): number {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length;
}
