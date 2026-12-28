/**
 * The lettering of a flat drawing. The lines of text are found from the pixels (the outlines and
 * connectors are already out of the way), so each can be read on its own, enlarged and cleaned, which
 * recognises small anti-aliased type far better than reading the whole page. Recognised blocks then
 * become box labels, boundary titles, line captions or free text. Pure module (no DOM).
 */
import { commonColour, components, hex, pixel, type Component, type Raster, type Rect, type Rgb } from './image-raster.ts';
import { newId, type Diagram, type DiagramEdge, type DiagramNode } from './model.ts';
import type { OcrLine, OcrWord } from './ocr.ts';
import { toOutline, type FlatRect } from './image-flat.ts';

export interface TextRow extends Rect {
  /** The letters' own islands of ink. */
  parts: Component[];
}

export interface TextPara extends Rect {
  rows: TextRow[];
  /** Index of the smallest rectangle around it, -1 on the page. */
  inside: number;
  /** Estimated font size in picture pixels. */
  size: number;
  bold: boolean;
  color: string;
  text: string;
}

const MAX_ROWS = 400;

const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

function smallestAround(rects: Rect[], x: number, y: number): number {
  let best = -1, size = Infinity;
  rects.forEach((s, i) => {
    if (x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h && s.w * s.h < size) (best = i), (size = s.w * s.h);
  });
  return best;
}

/** Lines of text, then the lines that belong together. */
export function findParagraphs(r: Raster, lettering: Uint8Array, rects: FlatRect[]): TextPara[] {
  const marks = components(lettering, r.width, r.height).filter((c) => c.h <= 30 && c.w <= 260).slice(0, 8000);
  const rows: Array<TextRow & { inside: number }> = [];
  // Letters first; punctuation, and what is left of dots, only joins a line of letters.
  const leaf = (k: number) => k >= 0 && !rects[k].container;
  const letters = marks.filter((c) => c.h >= 6).sort((a, b) => a.x - b.x);
  for (const c of letters) {
    const inside = smallestAround(rects, c.x + c.w / 2, c.y + c.h / 2);
    let into: (typeof rows)[number] | undefined;
    for (const row of rows) {
      // Words of one box stay apart from others; a caption may lie across the edge of a boundary.
      if (row.inside !== inside && (leaf(row.inside) || leaf(inside))) continue;
      const overlap = Math.min(row.y + row.h, c.y + c.h) - Math.max(row.y, c.y);
      const gap = c.x - (row.x + row.w);
      if (overlap >= 0.5 * Math.min(row.h, c.h) && gap <= Math.max(8, 0.85 * row.h) && gap > -row.w - 3 && (!into || gap < c.x - (into.x + into.w))) into = row;
    }
    if (into) {
      Object.assign(into, union(into, c));
      into.parts.push(c);
    } else if (rows.length < MAX_ROWS * 2) rows.push({ x: c.x, y: c.y, w: c.w, h: c.h, parts: [c], inside });
  }
  for (const c of marks) {
    if (c.h >= 6) continue;
    const row = rows.find((o) => c.y >= o.y - 1 && c.y + c.h <= o.y + o.h + 3 && c.x <= o.x + o.w + 8 && c.x + c.w >= o.x - 8);
    if (row) {
      Object.assign(row, union(row, c));
      row.parts.push(c);
    }
  }
  // A dot of a connector that stops beside a caption lies level with the middle of the line.
  for (const row of rows) {
    const tall = row.parts.filter((c) => c.h >= 6);
    const left = Math.min(...tall.map((c) => c.x)), right = Math.max(...tall.map((c) => c.x + c.w));
    const middle = row.y + row.h / 2;
    const stray = (c: Component) => c.h < 6 && c.w <= 6 && (c.x > right + 1 || c.x + c.w < left - 1) && Math.abs(c.y + c.h / 2 - middle) < row.h * 0.2;
    if (!row.parts.some(stray)) continue;
    row.parts = row.parts.filter((c) => !stray(c));
    Object.assign(row, row.parts.reduce<Rect>(union, row.parts[0]));
  }
  const usable = rows.filter((row) => row.h >= 7 && row.h <= 34 && row.w >= 6 && row.parts.length >= 1 && (row.parts.length > 1 || row.w > 1.2 * row.h)).slice(0, MAX_ROWS);
  usable.sort((a, b) => a.y - b.y || a.x - b.x);
  const paras: Array<Rect & { rows: TextRow[]; inside: number }> = [];
  for (const row of usable) {
    const above = paras.find((p) => {
      const last = p.rows[p.rows.length - 1];
      const gap = row.y - (last.y + last.h);
      return (
        p.inside === row.inside && gap > -4 && gap < 0.75 * Math.max(row.h, last.h) &&
        (Math.abs(row.x + row.w / 2 - last.x - last.w / 2) <= 10 || Math.abs(row.x - last.x) <= 4)
      );
    });
    if (above) {
      Object.assign(above, union(above, row));
      above.rows.push(row);
    } else paras.push({ x: row.x, y: row.y, w: row.w, h: row.h, rows: [row], inside: row.inside });
  }
  return paras.map((p) => ({ ...p, ...lookOf(r, lettering, p.rows), text: '' }));
}

/** Size, weight and colour of the lettering. */
function lookOf(r: Raster, lettering: Uint8Array, rows: TextRow[]): { size: number; bold: boolean; color: string } {
  // Capitals and tall letters: about three quarters of the font size.
  const tall = rows.flatMap((row) => {
    const heights = row.parts.map((c) => c.h).filter((h) => h >= 7).sort((a, b) => a - b);
    return heights.length ? [heights[Math.floor(heights.length * 0.6)]] : [];
  }).sort((a, b) => a - b);
  const cap = tall[tall.length >> 1] ?? 9;
  const colours: Array<{ lum: number; rgb: Rgb }> = [];
  for (const row of rows) {
    for (let y = row.y; y < row.y + row.h; y++) {
      for (let x = row.x; x < row.x + row.w; x++) {
        if (!lettering[y * r.width + x]) continue;
        const rgb = pixel(r, x, y);
        colours.push({ lum: rgb[0] * 0.3 + rgb[1] * 0.6 + rgb[2] * 0.1, rgb });
      }
    }
  }
  colours.sort((a, b) => a.lum - b.lum);
  const core = colours[Math.floor(colours.length * 0.2)]?.rgb ?? [35, 47, 62];
  // Weight: how wide the dark part of an upright stroke is, on the rows through the middle of the letters.
  const dark = (colours[Math.floor(colours.length * 0.05)]?.lum ?? 40) + 90;
  const runs: number[] = [];
  for (const row of rows) {
    for (let y = row.y; y < row.y + row.h; y++) {
      let run = 0;
      for (let x = row.x; x <= row.x + row.w; x++) {
        const p = x < r.width ? pixel(r, x, y) : ([255, 255, 255] as Rgb);
        if (x < row.x + row.w && p[0] * 0.3 + p[1] * 0.6 + p[2] * 0.1 < dark) run++;
        else {
          if (run && run <= 5) runs.push(run);
          run = 0;
        }
      }
    }
  }
  const mean = runs.reduce((s, n) => s + n, 0) / Math.max(1, runs.length);
  // Bold strokes are wide and reach nearly black; thin dark type is narrower, pale or coloured type soft.
  const black = (colours[Math.floor(colours.length * 0.05)]?.lum ?? 40) < 35;
  return { size: Math.max(8, Math.min(72, Math.round(cap / 0.75))), bold: mean >= (black ? 0.155 : 0.27) * cap, color: hex(core) };
}

/** One line of text on its own: white paper, dark letters, whatever the colours were. */
export function rowImage(r: Raster, lettering: Uint8Array, row: TextRow): { width: number; height: number; data: Uint8ClampedArray } {
  const pad = 3;
  const x0 = Math.max(0, row.x - pad), y0 = Math.max(0, row.y - pad);
  const width = Math.min(r.width, row.x + row.w + pad) - x0, height = Math.min(r.height, row.y + row.h + pad) - y0;
  const around: number[] = [];
  const lums = new Float32Array(width * height);
  const near = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y0 + y) * r.width + x0 + x;
      lums[y * width + x] = r.data[i * 4] * 0.3 + r.data[i * 4 + 1] * 0.6 + r.data[i * 4 + 2] * 0.1;
      if (!lettering[i]) around.push(i * 4);
    }
  }
  // Only the letters and their soft edges are kept; a line or an outline nearby is left white.
  for (const c of row.parts) {
    for (let y = c.y; y < c.y + c.h; y++) {
      for (let x = c.x; x < c.x + c.w; x++) {
        if (!lettering[y * r.width + x]) continue;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const u = x + dx - x0, v = y + dy - y0;
            if (u >= 0 && v >= 0 && u < width && v < height) near[v * width + u] = 1;
          }
        }
      }
    }
  }
  const paper = commonColour(r.data, around).colour;
  const back = paper[0] * 0.3 + paper[1] * 0.6 + paper[2] * 0.1;
  const inked = [...lums].filter((_, i) => near[i]).sort((a, b) => a - b);
  const light = back < 128;
  const ink = inked[Math.floor(inked.length * (light ? 0.95 : 0.05))] ?? (light ? 255 : 0);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < near.length; i++) {
    if (!near[i]) continue;
    const v = 255 * Math.max(0, Math.min(1, (lums[i] - ink) / (back - ink || 1)));
    data.fill(v, i * 4, i * 4 + 3);
  }
  return { width, height, data };
}

/** Where each row lies on the sheet the rows are read from, one under the other. */
export interface SheetSlot {
  y: number;
  h: number;
}

/** Gives each paragraph its text from what was read on the sheet; paragraphs nothing was read in go. */
export function textFromSheet(paras: TextPara[], slots: SheetSlot[], lines: OcrLine[]): TextPara[] {
  const words: OcrWord[][] = slots.map(() => []);
  for (const word of lines.flatMap((l) => l.words)) {
    const middle = word.y + word.h / 2;
    const k = slots.findIndex((s) => middle >= s.y && middle < s.y + s.h);
    if (k >= 0) words[k].push(word);
  }
  let k = 0;
  return paras.flatMap((p) => {
    const rows = p.rows.map(() => {
      const found = words[k++].sort((a, b) => a.x - b.x);
      const confidence = found.reduce((s, w) => s + w.confidence, 0) / Math.max(1, found.length);
      const text = found.map((w) => w.text).join(' ')
        // Ends of lines and outlines beside the words are read as dashes, bars and stray quotes.
        .replace(/^(?:[|_~=<>—–-]+(?:\s+|$)|[‘’'`·.,]+(?=\p{L}))+|(?:(?:\s+|^)[|_~=<>—–-]+)+$/gu, '')
        // A capital O at the start of an abbreviation is often read as a nought.
        .replace(/\b0(?=\p{Lu}{2})/gu, 'O')
        .trim();
      const solid = text.replace(/\s/g, '');
      const real = solid.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
      return confidence >= 35 && real >= 2 && real >= solid.length * 0.5 && !/(.)\1{3,}/.test(solid) ? text : '';
    });
    const text = rows.filter(Boolean).join('\n');
    return text ? [{ ...p, text }] : [];
  });
}

type Pt = [number, number];

/** How far a path is from a block of text, and how far along it the block sits. */
function alongPath(path: Pt[], block: Rect): { far: number; at: number } {
  const cx = block.x + block.w / 2, cy = block.y + block.h / 2;
  const lengths = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
  const total = lengths.reduce((s, n) => s + n, 0) || 1;
  let done = 0, far = Infinity, best = Infinity, at = 0.5;
  for (let i = 0; i < lengths.length; i++) {
    const [ax, ay] = path[i], [bx, by] = path[i + 1];
    for (let t = 0; t <= 1; t += Math.max(0.005, 2 / (lengths[i] || 1))) {
      const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
      far = Math.min(far, toOutline(block, x, y) * (x > block.x && x < block.x + block.w && y > block.y && y < block.y + block.h ? 0 : 1));
      const d = Math.hypot(x - cx, y - cy);
      if (d < best) (best = d), (at = (done + t * lengths[i]) / total);
    }
    done += lengths[i];
  }
  return { far, at };
}

const fits = (size: number, label: string, w: number) =>
  Math.max(8, Math.min(size, Math.floor((w - 4) / Math.max(1, Math.max(...label.split('\n').map((l) => l.length)) * 0.55))));

/**
 * Puts the paragraphs into the diagram; `nodes` are the nodes of the rectangles, in their order, and
 * positions are in picture pixels divided by `scale`. Returns how many blocks of text were placed.
 */
export function assignFlatText(d: Diagram, nodes: DiagramNode[], paths: Map<string, Pt[]>, paras: TextPara[], scale: number, page: string): number {
  const boxed = new Map<DiagramNode, TextPara[]>();
  const captions = new Map<DiagramEdge, Array<{ p: TextPara; at: number }>>();
  const free: TextPara[] = [];
  const titled = new Set<DiagramNode>();
  let used = 0;
  const rect = (p: TextPara): Rect => ({ x: p.x / scale, y: p.y / scale, w: p.w / scale, h: p.h / scale });
  for (const p of [...paras].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const b = rect(p);
    const line = p.size / scale;
    const node = p.inside >= 0 ? nodes[p.inside] : undefined;
    if (node?.type === 'box') {
      const list = boxed.get(node);
      if (list) list.push(p);
      else boxed.set(node, [p]);
      continue;
    }
    const near = d.edges
      .filter((e) => paths.has(e.id))
      .map((e) => ({ e, ...alongPath(paths.get(e.id)!, b) }))
      .filter((x) => x.far <= Math.max(10, 0.9 * line))
      // On a stretch several lines share, the caption is for the one it sits nearest the middle of.
      .sort((q, s) => Math.round(q.far / 3) - Math.round(s.far / 3) || Number(!!q.e.label) - Number(!!s.e.label) || Math.abs(q.at - 0.5) - Math.abs(s.at - 0.5))[0];
    // A boundary's title: at the top of it, in the middle.
    if (node?.type === 'group' && !titled.has(node) && Math.abs(b.x + b.w / 2 - node.x - node.w / 2) <= Math.max(14, node.w * 0.08) && b.y - node.y <= Math.max(2.5 * line, node.h * 0.15)) {
      titled.add(node);
      node.label = p.text.slice(0, 500);
      node.style!.labelColor = p.color;
      node.style!.labelAlign = 'center';
      if (Math.abs(b.y + b.h / 2 - node.y - node.h / 2) <= 5) node.style!.labelValign = 'middle';
      used++;
      continue;
    }
    if (near) {
      const list = captions.get(near.e) ?? [];
      list.push({ p, at: near.at });
      captions.set(near.e, list);
      continue;
    }
    free.push(p);
  }
  for (const [edge, list] of captions) {
    edge.label = list.map((c) => c.p.text).join('\n').slice(0, 200);
    const at = Math.round(list[0].at * 100) / 100;
    if (Math.abs(at - 0.5) > 0.04) edge.labelAt = at;
    used += list.length;
  }
  // A drawing uses one size for its boxes; small differences are measuring error.
  const sizes = [...boxed.values()].flat().map((p) => Math.round(p.size / scale)).sort((a, b) => a - b);
  const usual = sizes[sizes.length >> 1] ?? 12;
  for (const [n, list] of boxed) {
    n.label = list.map((p) => p.text).join('\n').slice(0, 2000);
    const b = n.box!;
    const size = list.map((p) => p.size / scale).sort((a, c) => a - c)[list.length >> 1];
    b.fontSize = fits(Math.abs(size - usual) <= 2 ? usual : Math.round(size), n.label, n.w);
    b.fontColor = list[0].color;
    if (list.filter((p) => p.bold).length * 2 >= list.length) b.bold = true;
    const first = rect(list[0]), last = rect(list[list.length - 1]);
    const middle = (first.y + last.y + last.h) / 2;
    if (middle < n.y + n.h * 0.36) b.valign = 'top';
    else if (middle > n.y + n.h * 0.66) b.valign = 'bottom';
    used += list.length;
  }
  for (const p of free) {
    const b = rect(p);
    const size = Math.max(8, Math.round(p.size / scale));
    const rows = p.text.split('\n');
    const w = Math.max(b.w + 8, Math.ceil((Math.max(...rows.map((l) => l.length)) + 1) * size * 0.58));
    const h = Math.max(b.h + 4, Math.ceil(rows.length * size * 1.25) + 2);
    const around = p.inside >= 0 ? nodes[p.inside] : undefined;
    const fill = around?.style?.fill && around.style.fill !== 'none' ? around.style.fill : page;
    d.nodes.push({
      id: newId('n'),
      type: 'box',
      x: Math.round(b.x + b.w / 2 - w / 2),
      y: Math.round(b.y + b.h / 2 - h / 2),
      w: Math.round(w),
      h: Math.round(h),
      label: p.text.slice(0, 2000),
      parentId: around?.type === 'group' ? around.id : null,
      box: { shape: 'rect', fill, stroke: 'none', dash: '', fontColor: p.color, fontSize: size, align: 'center', valign: 'middle', ...(p.bold ? { bold: true } : {}) },
    });
    used++;
  }
  return used;
}
