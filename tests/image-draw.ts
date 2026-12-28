/** A small software rasteriser for drawing test pictures in memory. */
import type { Raster, Rect } from '../src/app/image-raster.ts';

export type Pt = [number, number];

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export class Picture implements Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;

  constructor(width = 600, height = 400, background = '#ffffff') {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
    this.paint({ x: 0, y: 0, w: width, h: height }, () => true, background);
  }

  private paint(box: Rect, inside: (x: number, y: number) => boolean, colour: string): void {
    const [r, g, b] = rgb(colour);
    for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(this.height, Math.ceil(box.y + box.h)); y++) {
      for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(this.width, Math.ceil(box.x + box.w)); x++) {
        if (inside(x + 0.5, y + 0.5)) this.data.set([r, g, b, 255], (y * this.width + x) * 4);
      }
    }
  }

  fill(box: Rect, colour: string): this {
    this.paint(box, () => true, colour);
    return this;
  }

  /** A straight stroke; `dash` is [on, off]. */
  line(a: Pt, b: Pt, colour = '#545b64', width = 2, dash?: [number, number]): this {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const len = Math.hypot(dx, dy) || 1;
    const box = { x: Math.min(a[0], b[0]) - width, y: Math.min(a[1], b[1]) - width, w: Math.abs(dx) + 2 * width, h: Math.abs(dy) + 2 * width };
    this.paint(box, (x, y) => {
      const t = ((x - a[0]) * dx + (y - a[1]) * dy) / len;
      const off = Math.abs((x - a[0]) * dy - (y - a[1]) * dx) / len;
      return t >= -0.01 && t <= len + 0.01 && off <= width / 2 && (!dash || t % (dash[0] + dash[1]) < dash[0]);
    }, colour);
    return this;
  }

  path(points: Pt[], colour = '#545b64', width = 2, dash?: [number, number]): this {
    for (let i = 1; i < points.length; i++) this.line(points[i - 1], points[i], colour, width, dash);
    return this;
  }

  /** A filled triangle with its tip at `tip`, pointing away from `from`. */
  head(from: Pt, tip: Pt, colour = '#545b64', size = 13): this {
    const len = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
    const [ux, uy] = [(tip[0] - from[0]) / len, (tip[1] - from[1]) / len];
    this.paint({ x: tip[0] - size, y: tip[1] - size, w: 2 * size, h: 2 * size }, (x, y) => {
      const back = (tip[0] - x) * ux + (tip[1] - y) * uy;
      const off = Math.abs((x - tip[0]) * uy - (y - tip[1]) * ux);
      return back >= 0 && back <= size && off <= back / 2 + 0.5;
    }, colour);
    return this;
  }

  rect(r: Rect, o: { stroke?: string; fill?: string; width?: number; dash?: [number, number]; radius?: number } = {}): this {
    const { stroke = '#232f3e', width = 2, radius = 0 } = o;
    const signed = (x: number, y: number) => {
      const qx = Math.abs(x - r.x - r.w / 2) - r.w / 2 + radius, qy = Math.abs(y - r.y - r.h / 2) - r.h / 2 + radius;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
    };
    const box = { x: r.x - width, y: r.y - width, w: r.w + 2 * width, h: r.h + 2 * width };
    if (o.fill) this.paint(box, (x, y) => signed(x, y) <= 0, o.fill);
    if (stroke === 'none') return this;
    // Distance along the outline, for dashes.
    const along = (x: number, y: number) => (Math.min(Math.abs(y - r.y), Math.abs(y - r.y - r.h)) <= width ? x - r.x : y - r.y);
    this.paint(box, (x, y) => Math.abs(signed(x, y)) <= width / 2 && (!o.dash || (along(x, y) + 1000 * (o.dash[0] + o.dash[1])) % (o.dash[0] + o.dash[1]) < o.dash[0]), stroke);
    return this;
  }

  /** A flat-filled rectangle with a one pixel outline, as drawing programs export them. */
  panel(r: Rect, fill: string, stroke = '#c4c8cc'): this {
    return this.fill(r, stroke).fill({ x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 }, fill);
  }

  /** A dotted connector of level and upright legs: 2 px dots with 2 px gaps. */
  dots(points: Pt[], colour = '#2b5d75'): this {
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1], [bx, by] = points[i];
      const length = Math.abs(bx - ax) + Math.abs(by - ay);
      for (let t = 0; t < length; t += 4) {
        const x = ax + Math.sign(bx - ax) * t, y = ay + Math.sign(by - ay) * t;
        this.fill({ x: x - 1, y: y - 1, w: 2, h: 2 }, colour);
      }
    }
    return this;
  }

  ellipse(r: Rect, o: { stroke?: string; fill?: string; width?: number } = {}): this {
    const { stroke = '#232f3e', width = 2 } = o;
    const value = (x: number, y: number, grow: number) => ((x - r.x - r.w / 2) / (r.w / 2 + grow)) ** 2 + ((y - r.y - r.h / 2) / (r.h / 2 + grow)) ** 2;
    const box = { x: r.x - width, y: r.y - width, w: r.w + 2 * width, h: r.h + 2 * width };
    if (o.fill) this.paint(box, (x, y) => value(x, y, 0) <= 1, o.fill);
    this.paint(box, (x, y) => value(x, y, width / 2) <= 1 && value(x, y, -width / 2) >= 1, stroke);
    return this;
  }

  diamond(r: Rect, o: { stroke?: string; width?: number } = {}): this {
    const [cx, cy] = [r.x + r.w / 2, r.y + r.h / 2];
    const p: Pt[] = [[cx, r.y], [r.x + r.w, cy], [cx, r.y + r.h], [r.x, cy], [cx, r.y]];
    return this.path(p, o.stroke ?? '#232f3e', o.width ?? 2);
  }

  /** Something like lettering: small blocky glyphs in a row. */
  words(x: number, y: number, count = 8, colour = '#232f3e', height = 12): this {
    for (let i = 0; i < count; i++) {
      const gx = x + i * 9;
      this.fill({ x: gx, y, w: 2, h: height }, colour);
      this.fill({ x: gx, y: y + (i % 3) * 4, w: 7, h: 2 }, colour);
      if (i % 2) this.fill({ x: gx + 5, y: y + 3, w: 2, h: height - 3 }, colour);
    }
    return this;
  }
}
