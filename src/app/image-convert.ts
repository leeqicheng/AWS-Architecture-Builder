/**
 * Reads a flat picture (a PNG or JPEG, for example exported from Visio) into editable items over a faded
 * copy of the picture. This is the browser side: decoding, matching icons against the installed package,
 * reading text with the add-on; the recognition of shapes and lines is in image-build.ts.
 */
import type { IconLibrary } from '../icon-library/library.ts';
import { bytesToBase64, pngSize } from '../icon-library/core/svg.ts';
import { AddonError } from './addons.ts';
import { recogniseText } from './ocr.ts';
import { backgroundColour, commonColour, flatten, glyphError, hex, isDark, tileGlyph, type Raster, type Rect } from './image-raster.ts';
import type { Flat } from './image-flat.ts';
import { buildDiagram, readStructure, type FoundIcon } from './image-build.ts';
import { assignText, textBlocksFromOcr } from './image-text.ts';
import { assignFlatText, findParagraphs, rowImage, textFromSheet, type SheetSlot } from './image-flat-text.ts';
import { newId, randomKey, type Diagram } from './model.ts';

interface IconTemplate {
  id: string;
  name: string;
  pixels: Uint8ClampedArray;
  /** A sharper sample, for telling close candidates apart. */
  fine: Uint8ClampedArray;
  /** The white drawing of a tile icon, for matching it in other colours. */
  glyph: Float32Array | null;
  /** Bounds of the coloured artwork, as fractions of the full image. */
  ink: Rect;
}

const SAMPLE = 24;
const FINE = 48;
const TEMPLATE_SIZE = 72;
const GLYPH_ERROR = 0.085;
const GLYPH_MARGIN = 0.01;
const MAX_SCAN_SIDE = 2000;
/** The longest side text recognition is given. */
const MAX_TEXT_SIDE = 3200;
/** How faded the picture underneath is drawn. */
export const BACKGROUND_OPACITY = 0.35;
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

/** The part of a picture in `box`, on white, reduced to the size of the context. */
function sample(ctx: CanvasRenderingContext2D, image: CanvasImageSource, box: Rect): Uint8ClampedArray {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, box.x, box.y, box.w, box.h, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

async function buildTemplates(lib: IconLibrary): Promise<IconTemplate[]> {
  const thumb = canvas(SAMPLE, SAMPLE);
  const sharp = canvas(FINE, FINE);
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
      const fine = sample(sharp, ctx.canvas, box);
      result.push({ id: item.id, name: item.name, pixels: sample(thumb, ctx.canvas, box), fine, glyph: tileGlyph(fine),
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

/** A tile whose colour matches no icon, told by its white drawing alone: closer and clearer than others. */
function identifyGlyph(sharp: Uint8ClampedArray, catalogue: IconTemplate[]): IconTemplate | undefined {
  const glyph = tileGlyph(sharp);
  if (!glyph) return undefined;
  const scores = catalogue.flatMap((icon) => (icon.glyph ? [{ icon, error: glyphError(glyph, icon.glyph) }] : [])).sort((a, b) => a.error - b.error);
  const best = scores[0];
  if (!best || best.error > GLYPH_ERROR) return undefined;
  const second = scores.find(({ icon }) => icon.name !== best.icon.name);
  return !second || second.error - best.error >= GLYPH_MARGIN ? best.icon : undefined;
}

/** Mean difference of two samples, 0 to 1. */
function error(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let total = 0;
  for (let i = 0; i < a.length; i += 4) total += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return total / ((a.length / 4) * 3 * 255);
}

function identify(pixels: Uint8ClampedArray, sharp: () => Uint8ClampedArray, catalogue: IconTemplate[]): IconTemplate | undefined {
  const scores = catalogue.map((icon) => ({ icon, error: error(pixels, icon.pixels) })).sort((a, b) => a.error - b.error);
  const best = scores[0];
  if (!best || best.error > 0.115) return undefined;
  const runnerUp = scores.find(({ icon }) => icon.name !== best.icon.name);
  if (!runnerUp || runnerUp.error - best.error >= 0.012) return best.icon;
  // Related services (S3 and S3 Glacier) look much alike when small: compare the close ones again, sharper.
  const fine = sharp();
  const close = scores.filter((s) => s.error <= best.error + 0.012).slice(0, 12).map((s) => ({ icon: s.icon, error: error(fine, s.icon.fine) })).sort((a, b) => a.error - b.error);
  const second = close.find(({ icon }) => icon.name !== close[0].icon.name);
  return !second || second.error - close[0].error >= 0.009 ? close[0].icon : undefined;
}

export interface ConvertSummary {
  icons: number;
  shapes: number;
  boundaries: number;
  lines: number;
  texts: number;
  /** Why the text was not read, in words for the report; empty when it was. */
  textNote: string;
  dark: boolean;
}

export interface ConvertOptions {
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

export const NO_ADDON_NOTE = 'Text was not read because the add-on folder assets/TAD is not available; the words stay visible in the background picture. It is kept at full strength so they stay readable.';

/** Lets the page redraw (the progress line, a press of Cancel) between stages. */
async function pause(signal?: AbortSignal): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  signal?.throwIfAborted();
}

/** The picture drawn on white at a given scale. */
function draw(img: HTMLImageElement, scale: number): CanvasRenderingContext2D {
  const ctx = canvas(Math.max(1, Math.round(img.naturalWidth * scale)), Math.max(1, Math.round(img.naturalHeight * scale)));
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx;
}

/** How much the lines of a flat drawing are enlarged to be read. */
const ROW_SCALE = 4;
const MAX_SHEET = 12_000_000;

/**
 * Reads the lines of text of a flat drawing: each is cleaned, enlarged and set on one sheet, one under
 * the other, which is read in one go.
 */
async function readRows(raster: Raster, flat: Flat, options: { signal?: AbortSignal; onProgress?: (message: string) => void }) {
  const paras = findParagraphs(raster, flat.lettering, flat.rects);
  const images = paras.flatMap((p) => p.rows).map((row) => rowImage(raster, flat.lettering, row));
  const gap = 24;
  const width = Math.min(3000, Math.max(100, ...images.map((i) => i.width * ROW_SCALE + 2 * gap)));
  const height = images.reduce((sum, i) => sum + i.height * ROW_SCALE + gap, gap);
  if (!images.length || width * height > MAX_SHEET) return [];
  const sheet = canvas(width, height);
  sheet.fillStyle = '#fff';
  sheet.fillRect(0, 0, width, height);
  sheet.imageSmoothingQuality = 'high';
  const slots: SheetSlot[] = [];
  let y = gap;
  for (const image of images) {
    const small = canvas(image.width, image.height);
    small.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
    sheet.drawImage(small.canvas, gap, y, image.width * ROW_SCALE, image.height * ROW_SCALE);
    slots.push({ y: y - gap / 2, h: image.height * ROW_SCALE + gap });
    y += image.height * ROW_SCALE + gap;
  }
  const lines = await recogniseText(sheet.getImageData(0, 0, width, height), {
    signal: options.signal,
    pageMode: 6,
    onProgress: (p) => options.onProgress?.(p.status === 'reading' ? `Reading text… ${Math.round(p.progress * 100)}%` : 'Reading text: starting…'),
  });
  return textFromSheet(paras, slots, lines);
}

export async function convertFlatImage(file: File, lib: IconLibrary, options: ConvertOptions = {}): Promise<{ diagram: Diagram; summary: ConvertSummary }> {
  const { signal, onProgress } = options;
  const step = async (message: string) => {
    onProgress?.(message);
    await pause(signal);
  };
  const url = URL.createObjectURL(file);
  try {
    await step('Opening the picture…');
    const img = await loadImage(url);
    const scale = Math.min(1, MAX_SCAN_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const source = draw(img, scale);
    const data = source.getImageData(0, 0, source.canvas.width, source.canvas.height);
    const raster = flatten(data);
    const bg = backgroundColour(raster);

    await step('Looking for AWS icons…');
    const found: FoundIcon[] = [];
    const boxes = candidates(data);
    /** Looks each place up among the icons and adds the ones recognised to `found`. */
    const match = async (places: Rect[]) => {
      if (!places.length) return;
      let pending = templates.get(lib);
      if (!pending) {
        pending = buildTemplates(lib);
        templates.set(lib, pending);
      }
      const catalogue = await pending;
      signal?.throwIfAborted();
      const thumb = canvas(SAMPLE, SAMPLE);
      thumb.imageSmoothingQuality = 'high';
      const detail = canvas(FINE, FINE);
      detail.imageSmoothingQuality = 'high';
      for (const [i, box] of places.entries()) {
        if (i % 10 === 9) await pause(signal);
        let icon = identify(sample(thumb, source.canvas, box), () => sample(detail, source.canvas, box), catalogue);
        // A square tile in an earlier AWS colour.
        if (!icon && Math.abs(box.w - box.h) <= 0.1 * box.w) icon = identifyGlyph(sample(detail, source.canvas, box), catalogue);
        if (!icon) continue;
        const w = box.w / icon.ink.w, h = box.h / icon.ink.h;
        found.push({ id: icon.id, name: icon.name, rect: { x: box.x - icon.ink.x * w, y: box.y - icon.ink.y * h, w, h } });
      }
    };
    await match(boxes);

    await step('Reading shapes and lines…');
    let structure = readStructure(raster, bg, found);
    // A tile on a coloured fill runs into it above; as a filled square among the shapes it stands apart.
    const before = found.length;
    await match(structure.shapes.filter((s) => s.fill && !s.boundary && s.w >= 16 && s.w <= 160 && Math.abs(s.w - s.h) <= 0.1 * s.w));
    if (found.length > before) structure = readStructure(raster, bg, found);
    const stem = file.name.replace(/\.[^.]+$/, '');
    const { diagram, paths, nodes } = buildDiagram(structure, scale, stem);
    const { flat } = structure;

    await step('Reading text…');
    let texts = 0;
    let textNote = '';
    try {
      if (flat) {
        const paras = await readRows(raster, flat, { signal, onProgress });
        texts = assignFlatText(diagram, nodes!, paths, paras, scale, hex(bg));
      } else {
        // Small lettering reads better enlarged; very large pictures are brought down.
        const longest = Math.max(img.naturalWidth, img.naturalHeight);
        const textScale = Math.min(MAX_TEXT_SIDE / longest, longest < 1500 ? 2 : 1);
        const words = draw(img, textScale);
        // Icon artwork would be read as junk, and outlines close to lettering spoil the reading of it.
        words.fillStyle = hex(bg);
        for (const { rect } of structure.icons) words.fillRect((rect.x / scale) * textScale, (rect.y / scale) * textScale, (rect.w / scale) * textScale, (rect.h / scale) * textScale);
        words.setTransform(textScale / scale, 0, 0, textScale / scale, 0, 0);
        for (const s of structure.shapes) {
          if (!s.stroke) continue;
          words.strokeStyle = s.fill ?? hex(bg);
          words.lineWidth = s.thickness + 3;
          words.beginPath();
          if (s.kind === 'ellipse') words.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, 2 * Math.PI);
          else if (s.kind === 'diamond') {
            words.moveTo(s.x + s.w / 2, s.y);
            words.lineTo(s.x + s.w, s.y + s.h / 2);
            words.lineTo(s.x + s.w / 2, s.y + s.h);
            words.lineTo(s.x, s.y + s.h / 2);
            words.closePath();
          } else words.roundRect(s.x, s.y, s.w, s.h, s.kind === 'rounded' ? Math.min(16, s.w / 4, s.h / 4) : 0);
          words.stroke();
        }
        words.setTransform(1, 0, 0, 1, 0, 0);
        const lines = await recogniseText(words.getImageData(0, 0, words.canvas.width, words.canvas.height), {
          signal,
          onProgress: (p) => onProgress?.(p.status === 'reading' ? `Reading text… ${Math.round(p.progress * 100)}%` : 'Reading text: starting…'),
        });
        const around = (b: Rect) => {
          const offsets: number[] = [];
          const x0 = Math.round(b.x * scale) - 3, x1 = Math.round((b.x + b.w) * scale) + 3;
          const y0 = Math.round(b.y * scale) - 3, y1 = Math.round((b.y + b.h) * scale) + 3;
          const put = (x: number, y: number) => {
            if (x >= 0 && y >= 0 && x < raster.width && y < raster.height) offsets.push((y * raster.width + x) * 4);
          };
          for (let x = x0; x <= x1; x++) put(x, y0), put(x, y1);
          for (let y = y0; y <= y1; y++) put(x0, y), put(x1, y);
          return hex(commonColour(raster.data, offsets).colour);
        };
        texts = assignText(diagram, paths, textBlocksFromOcr(lines, textScale), around);
      }
    } catch (e) {
      if (signal?.aborted) throw e;
      textNote = e instanceof AddonError && e.kind === 'missing' ? NO_ADDON_NOTE : `Text was not read (${(e as Error).message}); the background picture is kept at full strength so the words stay readable.`;
    }

    const count = (type: string) => diagram.nodes.filter((n) => n.type === type).length;
    const summary: ConvertSummary = {
      icons: count('icon'),
      shapes: flat ? flat.rects.filter((s) => !s.container).length : structure.shapes.filter((s) => !s.boundary).length,
      boundaries: count('group'),
      lines: diagram.edges.length,
      texts,
      textNote,
      dark: isDark(bg),
    };

    // The picture itself, at its own size, underneath everything.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ref = `import/${randomKey()}`;
    diagram.embeddedIcons = { [ref]: { name: file.name, mime: pngSize(bytes).width ? 'image/png' : 'image/jpeg', payload: bytesToBase64(bytes), provenance: 'Picture imported for tracing' } };
    diagram.nodes.unshift({ id: newId('n'), type: 'image', x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight, label: file.name, iconRef: ref, locked: true,
      // Unread words are only in the picture, so then it is not faded. The opacity, even 1, marks it as the background.
      opacity: textNote ? 1 : BACKGROUND_OPACITY, parentId: null });
    signal?.throwIfAborted();
    return { diagram, summary };
  } finally {
    URL.revokeObjectURL(url);
  }
}
