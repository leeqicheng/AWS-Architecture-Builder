/**
 * Turns recognised text into labels: each block goes to the thing it sits under, on or in, and what
 * belongs to nothing becomes a text box of its own. Pure module (no DOM).
 */
import type { OcrLine, OcrWord } from './ocr.ts';
import { newId, type Diagram, type DiagramNode } from './model.ts';
import type { Rect } from './image-raster.ts';

export interface TextBlock extends Rect {
  text: string;
  /** Height of one line. */
  line: number;
}

const MIN_CONFIDENCE = 55;
const MAX_BLOCKS = 300;

/** Recognition of lines and artwork gives short scraps of punctuation; real labels have letters or digits. */
function junk(text: string): boolean {
  const solid = text.replace(/\s/g, '');
  const real = solid.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  return real < 2 || real < solid.length * 0.5 || /(.)\1{3,}/.test(solid);
}

/** Confident lines, split where words are far apart and joined where lines belong together. */
export function textBlocksFromOcr(lines: OcrLine[], scale: number): TextBlock[] {
  const parts: TextBlock[] = [];
  for (const l of lines) {
    const words = l.words.filter((w) => w.confidence >= 40).sort((a, b) => a.x - b.x);
    let run: OcrWord[] = [];
    const flush = () => {
      if (!run.length) return;
      const text = run.map((w) => w.text).join(' ')
        // Pieces of the lines and outlines beside a label are read as dashes and bars.
        .replace(/^(?:[|_[\]~=<>—–-]+(?:\s+|$))+|(?:(?:\s+|^)[|_[\]~=<>—–-]+)+$/g, '')
        .trim();
      const confidence = run.reduce((s, w) => s + w.confidence, 0) / run.length;
      const x = Math.min(...run.map((w) => w.x)), y = Math.min(...run.map((w) => w.y));
      const w = Math.max(...run.map((v) => v.x + v.w)) - x, h = Math.max(...run.map((v) => v.y + v.h)) - y;
      run = [];
      if (confidence < MIN_CONFIDENCE || junk(text) || h < 4) return;
      parts.push({ text, x: x / scale, y: y / scale, w: w / scale, h: h / scale, line: h / scale });
    };
    for (const word of words) {
      const last = run[run.length - 1];
      if (last && word.x - (last.x + last.w) > 1.3 * Math.max(word.h, last.h)) flush();
      run.push(word);
    }
    flush();
  }
  // Artwork read as lettering comes out as a few huge characters, and outlines caught in a label make it
  // seem several times taller than it is. Both are judged against the usual lettering of the picture.
  const heights = parts.map((p) => p.line).sort((a, b) => a - b);
  if (heights.length >= 4) {
    const usual = heights[Math.floor(heights.length / 2)];
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      const characters = p.text.replace(/\s/g, '').length;
      if (p.line > 1.6 * usual && characters <= 3) parts.splice(i, 1);
      else p.line = Math.min(p.line, 1.5 * usual);
    }
  }
  parts.sort((a, b) => a.y - b.y || a.x - b.x);
  const blocks: TextBlock[] = [];
  for (const p of parts) {
    const above = blocks.find(
      (b) =>
        p.y - (b.y + b.h) < 0.9 * b.line &&
        p.y > b.y + 0.5 * b.line &&
        Math.max(p.line, b.line) < 1.5 * Math.min(p.line, b.line) &&
        Math.abs(p.x + p.w / 2 - b.x - b.w / 2) < Math.max(p.w, b.w) * 0.3 + b.line,
    );
    if (!above) {
      blocks.push({ ...p });
      continue;
    }
    const x = Math.min(above.x, p.x);
    above.w = Math.max(above.x + above.w, p.x + p.w) - x;
    above.x = x;
    above.h = p.y + p.h - above.y;
    above.text += `\n${p.text}`;
  }
  return blocks.slice(0, MAX_BLOCKS);
}

type Pt = [number, number];

/** How far a point is from the middle stretch of a path. */
function fromMiddle(path: Pt[], x: number, y: number): number {
  const lengths = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1]));
  const total = lengths.reduce((s, n) => s + n, 0) || 1;
  let done = 0, best = Infinity;
  for (let i = 0; i < lengths.length; i++) {
    for (let t = 0; t <= 1; t += Math.max(0.01, 4 / (lengths[i] || 1))) {
      const at = (done + t * lengths[i]) / total;
      if (at < 0.2 || at > 0.8) continue;
      best = Math.min(best, Math.hypot(path[i][0] + (path[i + 1][0] - path[i][0]) * t - x, path[i][1] + (path[i + 1][1] - path[i][1]) * t - y));
    }
    done += lengths[i];
  }
  return best;
}

export interface Surroundings {
  /** The colour around a block, to hide the same words in the background picture. */
  (block: Rect): string;
}

/** Puts the blocks into the diagram; returns how many became labels or text boxes. */
export function assignText(d: Diagram, paths: Map<string, Pt[]>, blocks: TextBlock[], around: Surroundings): number {
  const icons = d.nodes.filter((n) => n.type === 'icon');
  const boxes = d.nodes.filter((n) => n.type === 'box');
  const groups = d.nodes.filter((n) => n.type === 'group').sort((a, b) => a.w * a.h - b.w * b.h);
  const captions = new Map<string, TextBlock[]>();
  const inBox = new Map<DiagramNode, TextBlock[]>();
  const free: TextBlock[] = [];
  let used = 0;
  const add = <K>(map: Map<K, TextBlock[]>, key: K, b: TextBlock) => {
    const list = map.get(key);
    if (list) list.push(b);
    else map.set(key, [b]);
  };

  for (const b of [...blocks].sort((p, q) => p.y - q.y)) {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    // Under an icon (or, failing that, just above it).
    let icon: DiagramNode | undefined;
    let best = Infinity;
    for (const n of icons) {
      if (Math.abs(cx - n.x - n.w / 2) > Math.max(n.w * 0.6, b.w * 0.25)) continue;
      const stacked = captions.get(n.id)?.reduce((m, c) => Math.max(m, c.y + c.h), 0) ?? 0;
      const below = b.y - Math.max(n.y + n.h, stacked);
      const above = n.y - (b.y + b.h);
      const gap = below >= -b.line * 0.5 && below <= Math.max(n.h * 0.6, b.line * 1.5) ? below : above >= -2 && above <= b.line ? above + n.h : Infinity;
      if (gap < best) (best = gap), (icon = n);
    }
    if (icon) {
      add(captions, icon.id, b);
      continue;
    }
    // On or beside the middle of a line.
    const near = d.edges
      .filter((e) => !e.label && paths.has(e.id))
      .map((e) => ({ e, far: fromMiddle(paths.get(e.id)!, cx, cy) }))
      .filter((x) => x.far <= b.h / 2 + b.line)
      .sort((p, q) => p.far - q.far)[0];
    const box = boxes.filter((n) => cx >= n.x && cx <= n.x + n.w && cy >= n.y && cy <= n.y + n.h).sort((p, q) => p.w * p.h - q.w * q.h)[0];
    if (near && (!box || near.far <= b.line * 0.5)) {
      near.e.label = b.text.replace(/\n/g, ' ').slice(0, 200);
      used++;
      continue;
    }
    if (box) {
      add(inBox, box, b);
      continue;
    }
    const group = groups.find((g) => !g.label && cx >= g.x && cx <= g.x + g.w && b.y >= g.y - 4 && b.y - g.y <= Math.max(2.2 * b.line, 30));
    if (group) {
      group.label = b.text.replace(/\n/g, ' ').slice(0, 500);
      used++;
      continue;
    }
    free.push(b);
  }

  for (const n of icons) {
    const list = captions.get(n.id);
    if (!list) continue;
    n.label = list.map((b) => b.text).join('\n').slice(0, 500);
    used += list.length;
  }
  for (const [n, list] of inBox) {
    // Paragraphs set apart in the picture stay apart, by one empty line.
    n.label = list.map((b, i) => (i && b.y - list[i - 1].y - list[i - 1].h > b.line ? `\n${b.text}` : b.text)).join('\n').slice(0, 2000);
    const line = list.reduce((s, b) => s + b.line, 0) / list.length;
    const longest = Math.max(...n.label.split('\n').map((l) => l.length));
    // Small enough not to wrap where the picture did not.
    n.box!.fontSize = Math.max(8, Math.min(96, Math.round(line * 1.1), Math.floor(n.w / Math.max(1, longest * 0.56))));
    const first = list[0], last = list[list.length - 1];
    const middle = (first.y + last.y + last.h) / 2;
    if (middle < n.y + n.h * 0.3) n.box!.valign = 'top';
    else if (middle > n.y + n.h * 0.7) n.box!.valign = 'bottom';
    used += list.length;
  }
  for (const b of free) {
    const size = Math.max(8, Math.min(96, Math.round(b.line * 1.1)));
    const longest = Math.max(...b.text.split('\n').map((l) => l.length));
    const lines = b.text.split('\n').length;
    const w = Math.max(b.w + 8, Math.ceil((longest + 1) * size * 0.56));
    const h = Math.max(b.h + 4, Math.ceil(lines * size * 1.25) + 2);
    const fill = around(b);
    d.nodes.push({
      id: newId('n'),
      type: 'box',
      x: Math.round(b.x + b.w / 2 - w / 2),
      y: Math.round(b.y + b.h / 2 - h / 2),
      w: Math.round(w),
      h: Math.round(h),
      label: b.text.slice(0, 2000),
      parentId: null,
      // A plain rectangle without an outline: a text shape has no fill to cover the words beneath.
      box: { shape: 'rect', fill, stroke: 'none', dash: '', fontColor: parseInt(fill.slice(1, 3), 16) < 100 ? '#ffffff' : '#232F3E', fontSize: size, align: 'center', valign: 'middle' },
    });
    used++;
  }
  return used;
}
