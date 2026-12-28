/** Copy and insert native diagram fragments. The system clipboard carries diagram JSON. */
import { newId, nextStepNumber, reparent, reparentAll, usedIconRefs, type Diagram, type DiagramEdge, type DiagramNode } from './model.ts';
import type { IconLibrary } from '../icon-library/library.ts';
import { addFileShape, FILE_PREFIX, fileShapeOf, type FileShapes } from './file-shapes.ts';
import { routeAll } from './routing.ts';

export function selectedFragment(d: Diagram, selection: Set<string>, includeFree = true): Diagram {
  const children = new Map<string, string[]>();
  for (const n of d.nodes) {
    if (!n.parentId) continue;
    let ids = children.get(n.parentId);
    if (!ids) children.set(n.parentId, ids = []);
    ids.push(n.id);
  }
  const included = new Set<string>();
  const pending = [...selection];
  while (pending.length) {
    const id = pending.pop()!;
    if (included.has(id)) continue;
    included.add(id);
    for (const child of children.get(id) ?? []) pending.push(child);
  }
  const nodes = d.nodes.filter((n) => included.has(n.id));
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: DiagramEdge[] = [];
  let routes: ReturnType<typeof routeAll> | undefined;
  for (const e of d.edges) {
    const fromIncluded = nodeIds.has(e.from);
    const toIncluded = nodeIds.has(e.to);
    if (fromIncluded && toIncluded) {
      edges.push(e);
    } else if (includeFree && (selection.has(e.id) || (fromIncluded && e.toPoint) || (toIncluded && e.fromPoint))) {
      const path = (routes ??= routeAll(d)).get(e.id);
      if (!path?.length) continue;
      const [startX, startY] = path[0];
      const [endX, endY] = path[path.length - 1];
      edges.push({
        ...e,
        ...(!fromIncluded ? { from: '', fromSide: undefined, fromPoint: e.fromPoint ?? { x: startX, y: startY } } : {}),
        ...(!toIncluded ? { to: '', toSide: undefined, toPoint: e.toPoint ?? { x: endX, y: endY } } : {}),
      });
    }
  }
  // Only the file shapes the copied nodes use travel with them.
  const used: FileShapes = {};
  for (const n of nodes) {
    const shape = fileShapeOf(n.box?.shape, d.fileShapes);
    if (shape) used[n.box!.shape.slice(FILE_PREFIX.length)] = shape;
  }
  return { ...d, nodes, edges, fileShapes: Object.keys(used).length ? used : undefined };
}

/** Keep a pasted snapshot separate when another embedded asset already uses its ID. */
function mergeSnapshots(lib: IconLibrary, destination: Diagram, fragment: Diagram): Map<string, string> {
  const refs = new Map<string, string>();
  for (const ref of usedIconRefs(fragment)) {
    if (lib.resolve(ref) || !fragment.embeddedIcons) continue;
    const bag = fragment.embeddedIcons;
    const keys = [ref, `${ref}#dark`].filter((key) => Object.hasOwn(bag, key));
    if (!keys.length) continue;
    const embedded = destination.embeddedIcons ??= {};
    const collides = keys.some((key) => {
      const present = Object.hasOwn(embedded, key) ? embedded[key] : undefined;
      return present && (present.mime !== bag[key].mime || present.payload !== bag[key].payload);
    });
    const target = collides ? `paste/${newId('icon')}` : ref;
    refs.set(ref, target);
    for (const key of keys) {
      const targetKey = key === ref ? target : `${target}#dark`;
      Object.defineProperty(embedded, targetKey, { value: bag[key], enumerable: true, configurable: true, writable: true });
    }
  }
  return refs;
}

/** Give pasted items independent IDs, translate geometry and reconnect their references. */
export function insertFragment(
  lib: IconLibrary, d: Diagram, fragment: Diagram, dx: number, dy: number, duplicateSelection?: Set<string>,
): Set<string> {
  const refs = duplicateSelection ? new Map<string, string>() : mergeSnapshots(lib, d, fragment);
  const ids = new Map<string, string>();
  const selected = new Set<string>();
  const nodes: DiagramNode[] = [];
  const roots: string[] = [];
  let hasLegend = d.nodes.some((n) => n.type === 'legend');
  let step = nextStepNumber(d);
  for (const n of fragment.nodes) {
    if (n.type === 'legend' && hasLegend) continue;
    if (n.type === 'legend') hasLegend = true;
    ids.set(n.id, newId('n'));
    nodes.push(n);
  }
  for (const n of nodes) {
    const clone = structuredClone(n);
    clone.id = ids.get(n.id)!;
    clone.x += dx;
    clone.y += dy;
    clone.locked = false;
    clone.parentId = (n.parentId && ids.get(n.parentId)) || null;
    if (n.iconRef) clone.iconRef = refs.get(n.iconRef) ?? n.iconRef;
    if (clone.step) {
      clone.step.n = step++;
      if (clone.step.target) {
        const target = ids.get(clone.step.target);
        if (target) clone.step.target = target;
        else if (!duplicateSelection) delete clone.step.target;
      }
    }
    const shape = duplicateSelection ? undefined : fileShapeOf(clone.box?.shape, fragment.fileShapes);
    if (shape) {
      const key = addFileShape((d.fileShapes ??= {}), shape, clone.box!.shape.slice(FILE_PREFIX.length));
      clone.box!.shape = key ? FILE_PREFIX + key : 'rect';
    }
    if (!clone.parentId) roots.push(clone.id);
    if (duplicateSelection ? duplicateSelection.has(n.id) : !clone.parentId) selected.add(clone.id);
    d.nodes.push(clone);
  }
  const offset = ({ x, y }: { x: number; y: number }) => ({ x: x + dx, y: y + dy });
  for (const e of fragment.edges) {
    const from = ids.get(e.from) ?? '';
    const to = ids.get(e.to) ?? '';
    if ((!from && !e.fromPoint) || (!to && !e.toPoint)) continue;
    const clone: DiagramEdge = {
      ...e, id: newId('e'), from, to,
      fromPoint: e.fromPoint && offset(e.fromPoint),
      toPoint: e.toPoint && offset(e.toPoint),
      points: e.points?.map(offset),
    };
    if (!from && !to) selected.add(clone.id);
    d.edges.push(clone);
  }
  if (duplicateSelection) reparentAll(d);
  else for (const id of roots) reparent(d, id);
  return selected;
}
