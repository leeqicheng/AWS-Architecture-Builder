/**
 * Follows connector lines from the border of each recognised item: straight on over crossings, dash gaps
 * and captions, turning where the line turns, until another item is reached. Whatever does not end on an
 * item (or, for a long arrow, in empty space) is left to the background picture.
 */
import type { Rect } from './image-raster.ts';

export interface LineItem {
  rect: Rect;
  kind: 'icon' | 'box' | 'group';
  outline: 'rect' | 'ellipse' | 'diamond';
  /** Outline thickness in picture pixels. */
  thickness: number;
  /** The caption under an icon: lines may end on it too. */
  caption?: Rect;
}

export interface FoundLine {
  /** Index into the items, or -1 for a free end. */
  from: number;
  to: number;
  /** The traced path: both ends and every corner between them. */
  points: Array<[number, number]>;
  arrowStart: boolean;
  arrowEnd: boolean;
  dashed: boolean;
  /** Colour and thickness (picture pixels), where they were measured. */
  color?: string;
  thickness?: number;
}

type Pt = [number, number];

const MAX_STARTS = 600;
const MAX_LINES = 250;
/** Widest run across a line that is still looked at (arrowheads, crossings). */
const WIDE = 40;

/** Distance from a point to an item's outline: negative inside. */
function distance(item: LineItem, x: number, y: number): number {
  const r = item.rect;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const hw = Math.max(1, r.w / 2), hh = Math.max(1, r.h / 2);
  const dx = Math.abs(x - cx), dy = Math.abs(y - cy);
  if (item.outline === 'ellipse') return (Math.hypot(dx / hw, dy / hh) - 1) * Math.min(hw, hh);
  if (item.outline === 'diamond') return (dx / hw + dy / hh - 1) * ((hw * hh) / Math.hypot(hw, hh));
  const ox = dx - hw, oy = dy - hh;
  return ox > 0 || oy > 0 ? Math.hypot(Math.max(ox, 0), Math.max(oy, 0)) : Math.max(ox, oy);
}

const inRect = (r: Rect, x: number, y: number, pad: number) => x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;

/** How far outside an item's outline the line pixels begin (the outline itself is erased). */
const reach = (item: LineItem) => (item.kind === 'icon' ? 2 : item.thickness / 2 + 2.5);

/** Takes the items' own drawing out of the mask, so only lines (and clutter) remain. */
export function eraseItems(mask: Uint8Array, width: number, height: number, items: LineItem[]): void {
  for (const item of items) {
    const band = reach(item);
    const r = item.rect;
    const x0 = Math.max(0, Math.floor(r.x - band - 1)), x1 = Math.min(width - 1, Math.ceil(r.x + r.w + band + 1));
    const y0 = Math.max(0, Math.floor(r.y - band - 1)), y1 = Math.min(height - 1, Math.ceil(r.y + r.h + band + 1));
    // A shape with nothing in it holds no lines, only its own text; a boundary does hold lines.
    const whole = item.kind !== 'group';
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = distance(item, x + 0.5, y + 0.5);
        if (d <= band - 0.5 && (whole || d >= -band)) mask[y * width + x] = 0;
      }
    }
    if (item.caption) {
      const c = item.caption;
      for (let y = Math.max(0, Math.floor(c.y)); y < Math.min(height, c.y + c.h); y++) {
        for (let x = Math.max(0, Math.floor(c.x)); x < Math.min(width, c.x + c.w); x++) mask[y * width + x] = 0;
      }
    }
  }
}

interface Walk {
  points: Pt[];
  end: number;
  widths: number[];
  dashGaps: number;
  length: number;
}

class Tracer {
  private readonly mask: Uint8Array;
  private readonly ink: Uint8Array;
  private readonly width: number;
  private readonly height: number;
  private readonly items: LineItem[];

  constructor(mask: Uint8Array, ink: Uint8Array, width: number, height: number, items: LineItem[]) {
    this.mask = mask;
    this.ink = ink;
    this.width = width;
    this.height = height;
    this.items = items;
  }

  on(x: number, y: number): boolean {
    const i = Math.floor(x), j = Math.floor(y);
    return i >= 0 && j >= 0 && i < this.width && j < this.height && this.mask[j * this.width + i] === 1;
  }

  private inked(x: number, y: number): boolean {
    const i = Math.floor(x), j = Math.floor(y);
    return i >= 0 && j >= 0 && i < this.width && j < this.height && this.ink[j * this.width + i] === 1;
  }

  /** The run of line pixels across direction d at or near p: how far off centre it is, and how wide. */
  private across(x: number, y: number, dx: number, dy: number, slack = 2): { off: number; width: number } | null {
    const nx = -dy, ny = dx;
    for (let s = 0; s <= slack * 2; s++) {
      const o = s % 2 ? (s + 1) / 2 : -s / 2;
      if (!this.on(x + nx * o, y + ny * o)) continue;
      let lo = o, hi = o;
      while (hi - o < WIDE && this.on(x + nx * (hi + 1), y + ny * (hi + 1))) hi++;
      while (o - lo < WIDE && this.on(x + nx * (lo - 1), y + ny * (lo - 1))) lo--;
      return { off: (lo + hi) / 2, width: hi - lo + 1 };
    }
    return null;
  }

  /** An item (not `skip`) that the line runs into within a few pixels. */
  private hit(x: number, y: number, dx: number, dy: number, skip: number, ahead: number): number {
    let found = -1;
    let size = Infinity;
    for (let k = 0; k < this.items.length; k++) {
      const item = this.items[k];
      if (k === skip || item.kind === 'group') continue;
      for (let t = 0; t <= ahead; t++) {
        const px = x + dx * t, py = y + dy * t;
        if (distance(item, px, py) <= reach(item) + 0.5 || (item.caption && inRect(item.caption, px, py, 1))) {
          const area = item.rect.w * item.rect.h;
          if (area < size) (found = k), (size = area);
          break;
        }
      }
    }
    return found;
  }

  /** A boundary's outline just ahead that the line does not carry on beyond. */
  private boundaryAhead(x: number, y: number, dx: number, dy: number, skip: number): number {
    for (let k = 0; k < this.items.length; k++) {
      const item = this.items[k];
      if (k === skip || item.kind !== 'group') continue;
      const band = reach(item);
      for (let t = 0; t <= band + 4; t++) {
        if (Math.abs(distance(item, x + dx * t, y + dy * t)) > band) continue;
        // Beyond the band on the far side?
        for (let u = t + 1; u <= t + 2 * band + 8; u++) if (this.across(x + dx * u, y + dy * u, dx, dy, 1)) return -1;
        return k;
      }
    }
    return -1;
  }

  /** Length of a thin arm leaving p sideways: where the line turns. */
  private arm(x: number, y: number, ax: number, ay: number, t0: number, gaps: number): number {
    let gap = 0, seen = 0, last = 0;
    const from = Math.ceil(t0 / 2) + 1;
    for (let k = from; k <= 60; k++) {
      if (this.across(x + ax * k, y + ay * k, ax, ay, 1)) {
        seen++;
        gap = 0;
        last = k;
      } else if (++gap > gaps) break;
    }
    if (seen < 7) return 0;
    // The arm must be thin along the incoming direction: an arrowhead's side is not a turn.
    for (const at of [Math.min(last, from + 9), Math.min(last, from + 15)]) {
      const m = this.across(x + ax * at, y + ay * at, ax, ay, 2);
      if (m && m.width > Math.max(9, t0 + 4)) return 0;
    }
    return last;
  }

  walk(start: Pt, dir: Pt, source: number): Walk {
    let [x, y] = start;
    let [dx, dy] = dir;
    const points: Pt[] = [start];
    const widths: number[] = [];
    let corner: Pt = start;
    let dashGaps = 0;
    let length = 0;
    let t0 = 3;
    const done = (end: number): Walk => {
      points.push([x, y]);
      return { points, end, widths, dashGaps, length };
    };
    for (let guard = 0; guard < 8000; guard++) {
      const reached = this.hit(x, y, dx, dy, length < 40 ? source : -1, 2);
      if (reached >= 0) return done(reached);
      const m = this.across(x + dx, y + dy, dx, dy, 1);
      if (m) {
        x += dx;
        y += dy;
        length++;
        if (m.width <= t0 + 2) {
          const c = Math.max(-0.5, Math.min(0.5, m.off));
          x -= dy * c;
          y += dx * c;
        }
        widths.push(m.width);
        if (widths.length === 6 || (widths.length > 6 && widths.length % 32 === 0)) t0 = Math.max(1, Math.min(9, [...widths].sort((a, b) => a - b)[widths.length >> 1]));
        // A slanted line: aim from the last corner, which averages out the pixel steps.
        const run = Math.hypot(x - corner[0], y - corner[1]);
        if (dx !== 0 && dy !== 0 && run > 24 && widths.length % 8 === 0 && m.width <= t0 + 2) {
          dx = (x - corner[0]) / run;
          dy = (y - corner[1]) / run;
        }
        continue;
      }
      const boundary = this.boundaryAhead(x, y, dx, dy, length < 40 ? source : -1);
      if (boundary >= 0) return done(boundary);
      const ahead = this.hit(x, y, dx, dy, length < 40 ? source : -1, 9);

      // A turn: a thin arm to one side, found at or just before here.
      const turn = (gaps: number): boolean => {
        let best: { back: number; ax: number; ay: number; len: number } | null = null;
        for (let back = 0; back <= t0 + 4; back++) {
          for (const sign of [1, -1]) {
            const ax = -dy * sign, ay = dx * sign;
            const len = this.arm(x - dx * back, y - dy * back, ax, ay, t0, gaps);
            if (len > (best?.len ?? 0)) best = { back, ax, ay, len };
          }
        }
        if (!best || best.len < 14) return false;
        const { ax, ay } = best;
        // The corner is where the two centre lines cross.
        const probe = Math.ceil(t0 / 2) + 6;
        let cx = x - dx * best.back, cy = y - dy * best.back;
        const side = this.across(cx + ax * probe, cy + ay * probe, ax, ay, t0 + 3);
        if (side) {
          cx += -ay * side.off;
          cy += ax * side.off;
        }
        x = cx;
        y = cy;
        points.push([x, y]);
        corner = [x, y];
        [dx, dy] = [ax, ay];
        x += dx * (Math.ceil(t0 / 2) + 1);
        y += dy * (Math.ceil(t0 / 2) + 1);
        return true;
      };
      if (ahead < 0 && points.length < 24 && turn(0)) continue;
      // The next dash.
      let jumped = false;
      for (let k = 2; k <= 22 && !jumped; k++) {
        const n = this.across(x + dx * k, y + dy * k, dx, dy, 1);
        if (!n || n.width > t0 + 3 || Math.abs(n.off) > 1.5) continue;
        let inked = 0;
        for (let u = 1; u < k; u++) if (this.inked(x + dx * u, y + dy * u)) inked++;
        if (inked < 0.3 * (k - 1) && k > 2) dashGaps++;
        x += dx * k;
        y += dy * k;
        length += k;
        jumped = true;
      }
      if (jumped) continue;
      if (ahead >= 0) return done(ahead);
      // Over a caption written across the line: the same thin line must carry on beyond it.
      for (let k = 23; k <= 180 && !jumped; k++) {
        let run = 0;
        for (let u = 0; u < 12; u++) {
          const n = this.across(x + dx * (k + u), y + dy * (k + u), dx, dy, 1);
          if (n && n.width <= t0 + 2 && Math.abs(n.off) <= 1) run++;
        }
        if (run < 11) continue;
        let lettering = 0;
        for (let u = 4; u < k - 4; u++) for (let v = -6; v <= 6; v += 2) if (this.inked(x + dx * u - dy * v, y + dy * u + dx * v)) lettering++;
        if (lettering < 8) break;
        x += dx * k;
        y += dy * k;
        length += k;
        jumped = true;
      }
      if (jumped) continue;
      if (points.length < 24 && turn(12)) continue;
      return done(-1);
    }
    return done(-1);
  }

  /** The direction a line leaves a start pixel in: towards the line pixels furthest from it. */
  direction(start: Pt, source: number): Pt | null {
    const [sx, sy] = start.map(Math.floor);
    const item = this.items[source];
    const out = distance(item, sx + 0.5, sy + 0.5) < 0 ? -1 : 1;
    const R = 30;
    const seen = new Set<number>([sy * this.width + sx]);
    const queue: Array<[number, number]> = [[sx, sy]];
    let far = 0;
    let ends: Pt[] = [];
    for (let i = 0; i < queue.length; i++) {
      const [x, y] = queue[i];
      const d = Math.hypot(x - sx, y - sy);
      if (d > far + 1.5) (far = d), (ends = [[x - sx, y - sy]]);
      else if (d >= far - 1.5) ends.push([x - sx, y - sy]);
      if (d >= R) continue;
      // Small gaps (dashes) are stepped over.
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          let nx = x + dx, ny = y + dy;
          for (let skip = 0; skip < 14 && (dx || dy); skip++, nx += dx, ny += dy) {
            if (!this.on(nx, ny)) continue;
            const key = ny * this.width + nx;
            // Stay on this side of the outline.
            if (!seen.has(key) && out * distance(item, nx + 0.5, ny + 0.5) >= 0) {
              seen.add(key);
              queue.push([nx, ny]);
            }
            break;
          }
        }
      }
    }
    if (far < 7) return null;
    const mx = ends.reduce((s, e) => s + e[0], 0) / ends.length;
    const my = ends.reduce((s, e) => s + e[1], 0) / ends.length;
    const len = Math.hypot(mx, my);
    if (len < 4) return null;
    const angle = Math.atan2(my, mx);
    const axis = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
    // A turn close to the item bends the estimate: within 20 degrees of an axis, leave along the axis.
    if (Math.abs(angle - axis) < (far < R - 2 ? 0.55 : 0.14)) return [Math.round(Math.cos(axis)), Math.round(Math.sin(axis))];
    return [mx / len, my / len];
  }

  /** Where lines leave an item: clusters of line pixels around it. */
  starts(source: number): Pt[] {
    const item = this.items[source];
    const out: Pt[] = [];
    const scan = (path: Pt[]) => {
      let run: Pt[] = [];
      const flush = () => {
        if (run.length && run.length <= 34) out.push(run[run.length >> 1]);
        run = [];
      };
      for (const p of path) {
        if (this.on(p[0], p[1])) run.push(p);
        else flush();
      }
      flush();
    };
    const ring = (r: Rect, outline: LineItem['outline']): Pt[] => {
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, hw = r.w / 2, hh = r.h / 2;
      const corners: Pt[] = outline === 'diamond' ? [[cx, cy - hh], [cx + hw, cy], [cx, cy + hh], [cx - hw, cy]] : [[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]];
      const path: Pt[] = [];
      if (outline === 'ellipse') {
        const n = Math.ceil(2 * Math.PI * Math.max(hw, hh));
        for (let i = 0; i < n; i++) path.push([cx + hw * Math.cos((2 * Math.PI * i) / n), cy + hh * Math.sin((2 * Math.PI * i) / n)]);
        return path;
      }
      for (let k = 0; k < 4; k++) {
        const a = corners[k], b = corners[(k + 1) % 4];
        const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
        for (let i = 0; i < n; i++) path.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
      }
      return path;
    };
    const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
    const off = reach(item) + 1.5;
    scan(ring(grow(item.rect, off), item.outline));
    if (item.kind === 'group') scan(ring(grow(item.rect, -off), item.outline));
    if (item.caption) scan(ring(grow(item.caption, 2), 'rect'));
    return out;
  }
}

/** Samples at one end that are much wider than the line: an arrowhead. */
function hasHead(widths: number[], atStart: boolean): boolean {
  if (widths.length < 6) return false;
  const sorted = [...widths].sort((a, b) => a - b);
  const t0 = Math.max(1, sorted[Math.floor(sorted.length * 0.4)]);
  const window = Math.max(34, t0 * 9);
  const end = atStart ? widths.slice(0, window) : widths.slice(-window);
  const wide = Math.max(t0 + 3, t0 * 1.9);
  let run = 0, best = 0;
  for (const w of end) {
    run = w >= wide && w < 2 * WIDE ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best >= Math.max(4, t0 + 2);
}

/** Drops corners that are not corners, so a straight line has two points. */
function tidy(points: Pt[]): Pt[] {
  const out: Pt[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [ax, ay] = out[out.length - 1], [bx, by] = points[i], [cx, cy] = points[i + 1];
    const len = Math.hypot(cx - ax, cy - ay) || 1;
    if (Math.abs((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / len > 4) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Whether a point lies on a traced path. */
function onPath(points: Pt[], [x, y]: Pt): boolean {
  return points.some(([ax, ay], i) => {
    if (!i) return false;
    const [px, py] = points[i - 1];
    const len = (ax - px) ** 2 + (ay - py) ** 2 || 1;
    const t = Math.max(0, Math.min(1, ((x - px) * (ax - px) + (y - py) * (ay - py)) / len));
    return Math.hypot(px + t * (ax - px) - x, py + t * (ay - py) - y) <= 6;
  });
}

export function findLines(mask: Uint8Array, ink: Uint8Array, width: number, height: number, items: LineItem[]): FoundLine[] {
  const tracer = new Tracer(mask, ink, width, height, items);
  const found: FoundLine[] = [];
  const used: Pt[] = [];
  let tried = 0;
  const near = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= 14;
  // Lines are read from icons and shapes first; boundaries only pick up what is left.
  const order = items.map((_, i) => i).sort((a, b) => Number(items[a].kind === 'group') - Number(items[b].kind === 'group'));
  for (const source of order) {
    for (const start of tracer.starts(source)) {
      if (++tried > MAX_STARTS || found.length >= MAX_LINES) return found;
      // A boundary's edge is crossed by lines that have already been read.
      if (used.some((p) => near(p, start)) || (items[source].kind === 'group' && found.some((l) => onPath(l.points, start)))) continue;
      const dir = tracer.direction(start, source);
      if (!dir) continue;
      // Back up to the border, so the whole of an arrowhead is measured.
      let [x, y] = start;
      for (let i = 0; i < 6 && tracer.on(x - dir[0], y - dir[1]) && distance(items[source], x - dir[0], y - dir[1]) > 0.5; i++) {
        x -= dir[0];
        y -= dir[1];
      }
      const walk = tracer.walk([x, y], dir, source);
      const last = walk.points[walk.points.length - 1];
      const arrowStart = hasHead(walk.widths, true);
      const arrowEnd = hasHead(walk.widths, false);
      if (walk.length < 8) continue;
      if (walk.end < 0 && !((arrowStart || arrowEnd) && walk.length >= 70)) continue;
      if (walk.end === source && walk.length < 60) continue;
      // The same line, already read from its other end.
      if (walk.end >= 0 && found.some((l) => (l.from === walk.end && l.to === source && near(l.points[0], last)) || (l.from === source && l.to === walk.end && near(l.points[0], start)))) continue;
      used.push(start, [x, y], last);
      found.push({ from: source, to: walk.end, points: tidy(walk.points), arrowStart, arrowEnd, dashed: walk.dashGaps >= 3 });
    }
  }
  return found;
}
