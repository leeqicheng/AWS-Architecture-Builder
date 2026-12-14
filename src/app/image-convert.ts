import type { IconLibrary } from '../icon-library/library.ts';
import { emptyDiagram, newId, type Diagram, type DiagramNode } from './model.ts';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface IconTemplate {
  id: string;
  name: string;
  pixels: Uint8ClampedArray;
  /** Bounds of the coloured artwork, as fractions of the full image. */
  ink: Rect;
}

const SAMPLE = 24;
const TEMPLATE_SIZE = 72;
const MAX_SCAN_SIDE = 1800;
const templates = new WeakMap<IconLibrary, Promise<IconTemplate[]>>();

function canvas(w: number, h: number): CanvasRenderingContext2D {
  const surface = document.createElement('canvas');
  surface.width = w;
  surface.height = h;
  return surface.getContext('2d', { willReadFrequently: true })!;
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

function isColour(pixels: Uint8ClampedArray, i: number): boolean {
  const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
  return pixels[i + 3] > 160 && Math.max(r, g, b) - Math.min(r, g, b) >= 42;
}

function colourBounds({ data, width, height }: ImageData): Rect | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isColour(data, (y * width + x) * 4)) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return x1 < x0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function sample(ctx: CanvasRenderingContext2D, image: CanvasImageSource, box: Rect): Uint8ClampedArray {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, SAMPLE, SAMPLE);
  ctx.drawImage(image, box.x, box.y, box.w, box.h, 0, 0, SAMPLE, SAMPLE);
  return ctx.getImageData(0, 0, SAMPLE, SAMPLE).data;
}

async function buildTemplates(lib: IconLibrary): Promise<IconTemplate[]> {
  const thumb = canvas(SAMPLE, SAMPLE);
  const result: IconTemplate[] = [];
  // Batch decoding so the browser doesn't allocate surfaces for the whole catalogue at once.
  const icons = lib.items.filter((item) => item.official && !item.legacy && ['service', 'resource'].includes(item.kind));
  for (let i = 0; i < icons.length; i += 24) {
    const images = await Promise.all(icons.slice(i, i + 24).map(async (item) => {
      const src = lib.itemImage(item);
      if (!src) return null;
      const image = await loadImage(src).catch(() => null);
      return image ? { item, image } : null;
    }));
    for (const entry of images) {
      if (!entry) continue;
      const { item, image } = entry;
      const scale = TEMPLATE_SIZE / Math.max(image.naturalWidth, image.naturalHeight);
      const w = Math.max(1, Math.round(image.naturalWidth * scale));
      const h = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas(w, h);
      ctx.drawImage(image, 0, 0, w, h);
      const box = colourBounds(ctx.getImageData(0, 0, w, h));
      if (!box || box.w < 10 || box.h < 10) continue;
      result.push({ id: item.id, name: item.name, pixels: sample(thumb, ctx.canvas, box),
        ink: { x: box.x / w, y: box.y / h, w: box.w / w, h: box.h / h } });
    }
  }
  return result;
}

/** Find separate, icon-sized islands of colour. Ignore thin outlines and neutral text/lines. */
function candidates({ width, height, data }: ImageData): Rect[] {
  const available = new Uint8Array(width * height);
  for (let i = 0; i < available.length; i++) available[i] = Number(isColour(data, i * 4));
  const queue = new Int32Array(available.length);
  const result: Rect[] = [];
  const add = (next: number) => {
    if (!available[next]) return;
    available[next] = 0;
    queue[end++] = next;
  };
  let end = 0;
  for (let i = 0; i < available.length; i++) {
    if (!available[i]) continue;
    end = 0;
    add(i);
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let j = 0; j < end; j++) {
      const p = queue[j];
      const x = p % width, y = Math.floor(p / width);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      if (x > 0) add(p - 1);
      if (x + 1 < width) add(p + 1);
      if (y > 0) add(p - width);
      if (y + 1 < height) add(p + width);
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (Math.min(w, h) < 18 || Math.max(w, h) > 2 * Math.min(w, h) || end < w * h * 0.12) continue;
    result.push({ x: x0, y: y0, w, h });
  }
  return result.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 150);
}

function identify(pixels: Uint8ClampedArray, catalogue: IconTemplate[]): IconTemplate | undefined {
  const scores: { icon: IconTemplate; error: number }[] = [];
  for (const icon of catalogue) {
    let total = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      total += Math.abs(pixels[i] - icon.pixels[i]) + Math.abs(pixels[i + 1] - icon.pixels[i + 1]) +
        Math.abs(pixels[i + 2] - icon.pixels[i + 2]);
    }
    scores.push({ icon, error: total / (SAMPLE * SAMPLE * 3 * 255) });
  }
  scores.sort((a, b) => a.error - b.error);
  const best = scores[0];
  if (!best || best.error > 0.115) return undefined;
  const runnerUp = scores.find(({ icon }) => icon.name !== best.icon.name);
  return !runnerUp || runnerUp.error - best.error >= 0.012 ? best.icon : undefined;
}

interface Match {
  box: Rect;
  node: DiagramNode;
}

/** Read straight horizontal/vertical arrows between aligned icons. Require a visible arrowhead. */
function connect(d: Diagram, matches: Match[], image: ImageData): void {
  const dark = (x: number, y: number) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return false;
    const i = (y * image.width + x) * 4;
    return image.data[i + 3] > 160 && !isColour(image.data, i) && Math.max(image.data[i], image.data[i + 1], image.data[i + 2]) < 175;
  };
  for (let i = 0; i < matches.length; i++) {
    for (const other of matches.slice(i + 1)) {
      const first = matches[i];
      const a = first.box, b = other.box;
      const horizontal = Math.abs(a.y + a.h / 2 - b.y - b.h / 2) <= 4;
      const vertical = Math.abs(a.x + a.w / 2 - b.x - b.w / 2) <= 4;
      if (horizontal === vertical) continue;
      const axis = (box: Rect) => horizontal ? box.x : box.y;
      const length = (box: Rect) => horizontal ? box.w : box.h;
      const cross = Math.round(horizontal ? a.y + a.h / 2 : a.x + a.w / 2);
      const [start, end] = axis(a) < axis(b) ? [first, other] : [other, first];
      const lo = axis(start.box) + length(start.box);
      const hi = axis(end.box);
      if (hi - lo < 24 || matches.some(({ box }) => axis(box) > lo && axis(box) < hi &&
        (horizontal ? box.y <= cross && cross < box.y + box.h : box.x <= cross && cross < box.x + box.w))) continue;
      const ink = (along: number, across: number) => horizontal ? dark(along, across) : dark(across, along);
      let coverage = 0;
      for (let p = lo + 2; p < hi - 2; p++) {
        if (ink(p, cross) || ink(p, cross - 1) || ink(p, cross + 1)) coverage++;
      }
      if (coverage / (hi - lo) < 0.58) continue;
      if (![lo + 3, hi - 3].every((p) => ink(p, cross) || ink(p, cross - 1) || ink(p, cross + 1))) continue;
      const arrow = (p: number, step: number) => {
        for (let n = 4; n <= Math.min(22, (hi - lo) / 3); n++) {
          if (ink(p + step * n, cross - 3) && ink(p + step * n, cross + 3)) return true;
        }
        return false;
      };
      const atStart = arrow(lo, 1);
      const atEnd = arrow(hi, -1);
      if (atStart === atEnd) continue;
      d.edges.push({ id: newId('e'), from: (atEnd ? start : end).node.id, to: (atEnd ? end : start).node.id, route: 'straight' });
    }
  }
}

export async function convertFlatImage(file: File, lib: IconLibrary): Promise<Diagram> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, MAX_SCAN_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const source = canvas(Math.max(1, Math.round(img.naturalWidth * scale)), Math.max(1, Math.round(img.naturalHeight * scale)));
    source.fillStyle = '#fff';
    source.fillRect(0, 0, source.canvas.width, source.canvas.height);
    source.drawImage(img, 0, 0, source.canvas.width, source.canvas.height);
    const data = source.getImageData(0, 0, source.canvas.width, source.canvas.height);
    const diagram = emptyDiagram(file.name.replace(/\.[^.]+$/, ''));
    const boxes = candidates(data);
    if (!boxes.length) return diagram;
    let pending = templates.get(lib);
    if (!pending) {
      pending = buildTemplates(lib);
      templates.set(lib, pending);
    }
    const catalogue = await pending;
    const thumb = canvas(SAMPLE, SAMPLE);
    const matches: Match[] = [];
    for (const box of boxes) {
      const icon = identify(sample(thumb, source.canvas, box), catalogue);
      if (!icon) continue;
      const w = box.w / icon.ink.w, h = box.h / icon.ink.h;
      const node: DiagramNode = {
        id: newId('n'), type: 'icon', iconRef: icon.id, label: icon.name, parentId: null,
        x: Math.round((box.x - icon.ink.x * w) / scale), y: Math.round((box.y - icon.ink.y * h) / scale),
        w: Math.round(w / scale), h: Math.round(h / scale),
      };
      diagram.nodes.push(node);
      matches.push({ box, node });
    }
    connect(diagram, matches, data);
    return diagram;
  } finally {
    URL.revokeObjectURL(url);
  }
}
