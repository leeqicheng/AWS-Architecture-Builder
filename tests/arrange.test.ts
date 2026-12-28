import { describe, expect, it } from 'vitest';
import { align, arrangeable, bringToFront, distribute, sendToBack, type Alignment } from '../src/app/arrange.ts';
import { byId, drawOrder, emptyDiagram, validateDiagram, type Diagram, type DiagramNode } from '../src/app/model.ts';

const node = (id: string, x: number, y: number, w = 40, h = 40, extra: Partial<DiagramNode> = {}): DiagramNode =>
  ({ id, type: 'icon', x, y, w, h, label: id, parentId: null, ...extra });
const diagram = (...nodes: DiagramNode[]): Diagram => ({ ...emptyDiagram(), nodes });
const get = (d: Diagram, id: string) => byId(d, id)!;
const three = () => diagram(node('a', 0, 10, 40, 20), node('b', 100, 200, 60, 60), node('c', 301, 90, 20, 30));
const ids = ['a', 'b', 'c'];
const order = (d: Diagram) => drawOrder(d).map((n) => n.id);

describe('align', () => {
  const cases: Array<[Alignment, 'x' | 'y', number[]]> = [
    ['left', 'x', [0, 0, 0]],
    ['center', 'x', [141, 131, 151]],
    ['right', 'x', [281, 261, 301]],
    ['top', 'y', [10, 10, 10]],
    ['middle', 'y', [125, 105, 120]],
    ['bottom', 'y', [240, 200, 230]],
  ];
  it.each(cases)('%s', (how, axis, expected) => {
    const d = three();
    const other = axis === 'x' ? 'y' : 'x';
    const before = d.nodes.map((n) => n[other]);
    expect(align(d, ids, how)).toBe(true);
    expect(d.nodes.map((n) => n[axis])).toEqual(expected);
    expect(d.nodes.map((n) => n[other])).toEqual(before);
    // A second time there is nothing left to do.
    expect(align(d, ids, how)).toBe(false);
  });

  it('needs two shapes; lines and unknown ids do not count', () => {
    const d = three();
    d.edges.push({ id: 'e', from: 'a', to: 'b' });
    expect(align(d, ['a', 'e', 'nope'], 'left')).toBe(false);
    expect(d).toEqual({ ...three(), edges: [{ id: 'e', from: 'a', to: 'b' }] });
  });

  it('leaves a locked shape where it is and lines the others up with it', () => {
    const d = diagram(node('a', 0, 0, 40, 40, { locked: true }), node('b', 100, 100));
    expect(align(d, ['a', 'b'], 'top')).toBe(true);
    expect([get(d, 'a').y, get(d, 'b').y]).toEqual([0, 0]);
    expect(align(d, ['a', 'b'], 'bottom')).toBe(false);
  });

  it('puts a step where asked even when the component it points at moves too', () => {
    const d = diagram(node('s', 0, 300, 28, 28, { type: 'step', step: { n: 1, color: '#D13212', target: 'a' } }), node('a', 100, 100), node('b', 200, 0));
    align(d, ['s', 'a', 'b'], 'top');
    expect(d.nodes.map((n) => n.y)).toEqual([0, 0, 0]);
  });
});

describe('distribute', () => {
  it.each([['horizontal', 'x', 'w'], ['vertical', 'y', 'h']] as const)('%s: equal gaps between unequal shapes, ends fixed', (axis, pos, size) => {
    const d = three();
    expect(distribute(d, ids, axis)).toBe(true);
    const sorted = [...d.nodes].sort((a, b) => a[pos] - b[pos]);
    const gaps = sorted.slice(1).map((n, i) => n[pos] - (sorted[i][pos] + sorted[i][size]));
    expect(Math.abs(gaps[0] - gaps[1])).toBeLessThanOrEqual(1);
    const ends = three().nodes.sort((a, b) => a[pos] - b[pos]);
    expect([sorted[0][pos], sorted[2][pos]]).toEqual([ends[0][pos], ends[2][pos]]);
    expect(d.nodes.every((n) => Number.isInteger(n.x) && Number.isInteger(n.y))).toBe(true);
    expect(distribute(d, ids, axis)).toBe(false);
  });

  it('needs three shapes', () => {
    const d = three();
    expect(distribute(d, ['a', 'b'], 'horizontal')).toBe(false);
    expect(d).toEqual(three());
  });
});

/** A boundary holding one icon, and two loose icons. */
const nested = () =>
  diagram(
    node('g', 100, 100, 200, 200, { type: 'group' }),
    node('child', 150, 150, 40, 40, { parentId: 'g' }),
    node('p', 500, 20),
    node('q', 700, 400),
  );

describe('containers', () => {
  it('move with their contents', () => {
    const d = nested();
    expect(align(d, ['g', 'p'], 'top')).toBe(true);
    expect([get(d, 'g').y, get(d, 'child').y, get(d, 'p').y]).toEqual([20, 70, 20]);
    expect(get(d, 'child').parentId).toBe('g');
  });

  it('a child of a selected container is not moved twice, nor counted', () => {
    const d = nested();
    expect(arrangeable(d, ['g', 'child', 'p']).map((n) => n.id)).toEqual(['g', 'p']);
    align(d, ['g', 'child', 'p'], 'left');
    expect([get(d, 'g').x, get(d, 'child').x, get(d, 'p').x]).toEqual([100, 150, 100]);
    expect(align(nested(), ['g', 'child'], 'left')).toBe(false);
    expect(distribute(nested(), ['g', 'child', 'p'], 'horizontal')).toBe(false);
  });
});

describe('bring to front and send to back', () => {
  const row = () => diagram(node('a', 0, 0), node('b', 10, 10), node('c', 20, 20), node('d', 30, 30));

  it('keeps the relative order of the moved shapes', () => {
    const front = row();
    expect(bringToFront(front, ['c', 'a'])).toBe(true);
    expect(order(front)).toEqual(['b', 'd', 'a', 'c']);
    const back = row();
    expect(sendToBack(back, ['d', 'b'])).toBe(true);
    expect(order(back)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('changes nothing when the shapes are already there, or none are given', () => {
    const d = row();
    expect(bringToFront(d, ['d'])).toBe(false);
    expect(sendToBack(d, ['a'])).toBe(false);
    expect(bringToFront(d, ['nope'])).toBe(false);
    expect(d).toEqual(row());
  });

  it('never breaks the layers: contents stay above their boundary, steps above everything', () => {
    const d = diagram(
      node('g', 0, 0, 200, 200, { type: 'group' }),
      node('child', 50, 50, 40, 40, { parentId: 'g' }),
      node('h', 100, 100, 200, 200, { type: 'group' }),
      node('s', 0, 0, 28, 28, { type: 'step', step: { n: 1, color: '#D13212' } }),
      node('p', 150, 150),
    );
    expect(sendToBack(d, ['child'])).toBe(false);
    expect(bringToFront(d, ['g'])).toBe(true);
    expect(order(d)).toEqual(['h', 'g', 'p', 'child', 's']);
    expect(sendToBack(d, ['s'])).toBe(false);
  });

  it('the order and the arrangement survive saving and validation', () => {
    const d = row();
    bringToFront(d, ['a']);
    align(d, ['a', 'b'], 'left');
    const again = validateDiagram(JSON.parse(JSON.stringify(d)));
    expect(order(again)).toEqual(['b', 'c', 'd', 'a']);
    expect(again.nodes.map((n) => [n.x, n.y])).toEqual(d.nodes.map((n) => [n.x, n.y]));
  });
});
