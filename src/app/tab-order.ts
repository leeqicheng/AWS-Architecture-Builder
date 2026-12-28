/** Where tabs go when they are dragged, and whose order wins when two windows merge. */

/** A copy of the list with the item at `from` moved so that it ends up at `to`. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= list.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

/** The position a dragged tab would take: after every other tab whose middle is left of the pointer. */
export function dropIndex(otherMiddles: number[], x: number): number {
  return otherMiddles.filter((m) => m < x).length;
}

/** Puts the items in the stored order. One the stored list does not know stays after its neighbour. */
export function followOrder<T extends { id: string }>(items: T[], stored: string[]): T[] {
  const groups: Array<{ rank: number; items: T[] }> = [{ rank: -1, items: [] }];
  for (const item of items) {
    const rank = stored.indexOf(item.id);
    if (rank < 0) groups[groups.length - 1].items.push(item);
    else groups.push({ rank, items: [item] });
  }
  return groups.sort((a, b) => a.rank - b.rank).flatMap((g) => g.items);
}
