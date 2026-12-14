/**
 * Label layout shared by the canvas and the router, so lines keep clear of
 * labels exactly as they are drawn.
 */
import type { DiagramNode } from './model.ts';

export function wrapLabel(text: string, maxChars: number, maxLines = 60): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

/** The lines of text under an icon (font size 12, 14 px apart, at most 4). */
export function iconLabelLines(n: DiagramNode): string[] {
  return n.label
    .split('\n')
    .flatMap((l) => wrapLabel(l, Math.max(14, Math.round(n.w / 4.2))))
    .slice(0, 4);
}

/** Widest a character of the 12 px label font is on average, generously. */
const CHAR_W = 6.8;

/** Area the label under an icon covers, or null when it has none. */
export function iconLabelBox(n: DiagramNode): { x: number; y: number; w: number; h: number } | null {
  const lines = iconLabelLines(n);
  if (!lines.length) return null;
  const w = Math.max(...lines.map((l) => l.length)) * CHAR_W + 6;
  return { x: n.x + n.w / 2 - w / 2, y: n.y + n.h + 2, w, h: 17 + (lines.length - 1) * 14 };
}
