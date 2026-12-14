/**
 * Placement of new step callouts: the badge and its description go in the spot
 * around the component that covers the least of the drawing (icons and their
 * labels, shapes, boundary titles, lines and other steps).
 */
import { STEP_SIZE, type Diagram, type DiagramNode } from './model.ts';
import { stepTextLines } from './render.ts';
import { footprint, groupLabelBand, routeAll, segmentHitsRect, type Rect } from './routing.ts';

/** Room assumed for a description that has not been typed yet. */
const TEXT_W = 190;
const TEXT_H = 30;
/** Gap between a component and the badge, so the pointer is clearly visible. */
const GAP = 26;

/** Area a step covers: its badge plus the description beside it. */
export function stepArea(x: number, y: number, size: number, textW: number, textH: number): Rect {
  const cy = y + size / 2;
  return { x, y: Math.min(y, cy - textH / 2), w: size + (textW ? textW + 6 : 0), h: Math.max(size, textH) };
}

function areaOfStep(n: DiagramNode): Rect {
  const lines = stepTextLines(n);
  const w = lines.length ? Math.max(...lines.map((l) => l.length)) * 6.6 + 8 : 0;
  return stepArea(n.x, n.y, n.w, w, lines.length * 14 + 4);
}

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Top-left corner for a new step's badge pointing at `t`. */
export function placeStep(d: Diagram, t: DiagramNode): { x: number; y: number } {
  const S = STEP_SIZE;
  const f = t.type === 'icon' ? footprint(t) : { x: t.x, y: t.y, w: t.w, h: t.h };
  const candidates: Array<[number, number]> = [
    [t.x - S - GAP, t.y - S - GAP / 2], // above, to the left
    [f.x + f.w + GAP, t.y - S / 2], // right, level with the top
    [t.x + t.w + GAP / 2, t.y - S - GAP / 2], // above, to the right
    [f.x + f.w + GAP, f.y + f.h - S], // right, lower down
    [t.x - S - GAP, f.y + f.h + 6], // below, to the left
    [t.x - S - GAP - TEXT_W - 6, t.y], // left, with the text before the component
  ];
  const blocks: Rect[] = [];
  for (const n of d.nodes) {
    if (n.id === t.id) blocks.push(f);
    else if (n.type === 'icon' || n.type === 'box' || n.type === 'legend') blocks.push(footprint(n));
    else if (n.type === 'group' && n.label) blocks.push(groupLabelBand(n));
    else if (n.type === 'step') blocks.push(areaOfStep(n));
  }
  const lines = [...routeAll(d).values()];
  let best = candidates[0];
  let bestScore = Infinity;
  for (const [x, y] of candidates) {
    const area = stepArea(x, y, S, TEXT_W, TEXT_H);
    let score = 0;
    for (const b of blocks) score += overlap(area, b);
    for (const pts of lines) for (let k = 1; k < pts.length; k++) if (segmentHitsRect(pts[k - 1], pts[k], area)) score += 600;
    if (score < bestScore - 1e-6) {
      bestScore = score;
      best = [x, y];
    }
  }
  return { x: Math.round(best[0]), y: Math.round(best[1]) };
}
