import { describe, expect, it } from 'vitest';
import { dropIndex, followOrder, moveItem } from '../src/app/tab-order.ts';

const ids = (list: Array<{ id: string }>) => list.map((x) => x.id).join('');
const tabs = (s: string) => [...s].map((id) => ({ id }));

describe('tab order', () => {
  it('moves an item to its final position, clamped to the list', () => {
    expect(moveItem([1, 2, 3], 0, 2)).toEqual([2, 3, 1]);
    expect(moveItem([1, 2, 3], 2, 0)).toEqual([3, 1, 2]);
    expect(moveItem([1, 2, 3], 0, 99)).toEqual([2, 3, 1]);
    expect(moveItem([1, 2, 3], 1, -5)).toEqual([2, 1, 3]);
    expect(moveItem([1, 2, 3], -1, 0)).toEqual([1, 2, 3]);
  });

  it('drops after the tabs whose middle is left of the pointer', () => {
    expect(dropIndex([50, 150, 250], 10)).toBe(0);
    expect(dropIndex([50, 150, 250], 160)).toBe(2);
    expect(dropIndex([50, 150, 250], 900)).toBe(3);
  });

  it('follows a stored order, keeping unknown tabs after their neighbour', () => {
    expect(ids(followOrder(tabs('abc'), ['c', 'a', 'b']))).toBe('cab');
    expect(ids(followOrder(tabs('xaybz'), ['b', 'a']))).toBe('xbzay');
    expect(ids(followOrder(tabs('ab'), []))).toBe('ab');
  });
});
