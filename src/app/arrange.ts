/** Arranging several shapes at once: align, distribute, bring to front and send to back. */
import { byId, descendants, drawOrder, moveNodes, reparentAll, type Diagram, type DiagramNode } from './model.ts';

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type Axis = 'horizontal' | 'vertical';

/**
 * The shapes a command acts on, each once: lines are left out, and so is anything inside a selected
 * container, which moves with it (as when dragging a selection).
 */
export function arrangeable(d: Diagram, ids: Iterable<string>): DiagramNode[] {
  const nodes = [...new Set(ids)].map((id) => byId(d, id)).filter((n): n is DiagramNode => !!n);
  const inside = new Set(nodes.flatMap((n) => descendants(d, n.id).map((c) => c.id)));
  return nodes.filter((n) => !inside.has(n.id));
}

interface Move {
  n: DiagramNode;
  x: number;
  y: number;
}

/** Moves each shape to its new position. Returns whether anything moved. */
function apply(d: Diagram, moves: Move[]): boolean {
  let changed = false;
  // Steps last: one follows the component it points at, and must still end up where it was put.
  const ordered = [...moves].sort((a, b) => Number(a.n.type === 'step') - Number(b.n.type === 'step'));
  for (const { n, x, y } of ordered) {
    const dx = x - n.x;
    const dy = y - n.y;
    if (n.locked || (!dx && !dy)) continue;
    moveNodes(d, [n.id], dx, dy);
    changed = true;
  }
  // As after a drag: what ends up inside a boundary belongs to it.
  if (changed) reparentAll(d);
  return changed;
}

/** Lines the shapes up with an edge or centre line of the box around them. Locked shapes stay where they are. */
export function align(d: Diagram, ids: Iterable<string>, how: Alignment): boolean {
  const shapes = arrangeable(d, ids);
  if (shapes.length < 2) return false;
  const left = Math.min(...shapes.map((n) => n.x));
  const top = Math.min(...shapes.map((n) => n.y));
  const right = Math.max(...shapes.map((n) => n.x + n.w));
  const bottom = Math.max(...shapes.map((n) => n.y + n.h));
  return apply(d, shapes.map((n) => ({
    n,
    x: how === 'left' ? left : how === 'right' ? right - n.w : how === 'center' ? Math.round((left + right - n.w) / 2) : n.x,
    y: how === 'top' ? top : how === 'bottom' ? bottom - n.h : how === 'middle' ? Math.round((top + bottom - n.h) / 2) : n.y,
  })));
}

/** Spaces the shapes with equal gaps; the first and last stay put. Locked shapes are left out. */
export function distribute(d: Diagram, ids: Iterable<string>, axis: Axis): boolean {
  const [pos, size] = axis === 'horizontal' ? (['x', 'w'] as const) : (['y', 'h'] as const);
  const shapes = arrangeable(d, ids)
    .filter((n) => !n.locked)
    .sort((a, b) => a[pos] + a[size] / 2 - (b[pos] + b[size] / 2));
  if (shapes.length < 3) return false;
  const first = shapes[0];
  const last = shapes[shapes.length - 1];
  const inner = shapes.slice(1, -1);
  const gap = (last[pos] - (first[pos] + first[size]) - inner.reduce((sum, n) => sum + n[size], 0)) / (shapes.length - 1);
  let at = first[pos] + first[size] + gap;
  const moves = inner.map((n) => {
    const move = { n, x: n.x, y: n.y };
    move[pos] = Math.round(at);
    at += n[size] + gap;
    return move;
  });
  return apply(d, moves);
}

/**
 * Draw order is the order of `d.nodes` within a layer (see `drawOrder`: pictures, then boundaries, then
 * shapes, then steps and legends, each by nesting depth), so moving shapes to an end of the list puts
 * them above or below their peers without breaking those layers. A container's contents go with it.
 */
function reorder(d: Diagram, ids: Iterable<string>, where: 'front' | 'back'): boolean {
  const moving = new Set<string>();
  for (const n of arrangeable(d, ids)) for (const m of [n, ...descendants(d, n.id)]) moving.add(m.id);
  const picked = d.nodes.filter((n) => moving.has(n.id));
  const rest = d.nodes.filter((n) => !moving.has(n.id));
  const nodes = where === 'front' ? [...rest, ...picked] : [...picked, ...rest];
  // Nothing to do, and nothing to undo, when it would look the same.
  const before = drawOrder(d);
  if (drawOrder({ ...d, nodes }).every((n, i) => n === before[i])) return false;
  d.nodes = nodes;
  return true;
}

export const bringToFront = (d: Diagram, ids: Iterable<string>): boolean => reorder(d, ids, 'front');
export const sendToBack = (d: Diagram, ids: Iterable<string>): boolean => reorder(d, ids, 'back');
