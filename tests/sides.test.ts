import { describe, expect, it } from 'vitest';
import { edgePath } from '../src/app/routing.ts';
import { emptyDiagram, nearestSide, validateDiagram, type Diagram, type DiagramNode, type Side } from '../src/app/model.ts';
import { sideOf } from '../src/app/drawio.ts';

const icon = (id: string, x: number, y: number): DiagramNode => ({ id, type: 'icon', x, y, w: 48, h: 48, label: id, iconRef: 'aws/service/aws-lambda', parentId: null });
const diagram = (nodes: DiagramNode[], edges: Diagram['edges']): Diagram => ({ ...emptyDiagram(), nodes, edges });

/** Whether a point lies on the given side of a 48 px icon (the label hangs below, so bottom is at the label's foot or lower). */
function onSide(n: DiagramNode, [x, y]: [number, number], side: Side): boolean {
  if (side === 'left') return x === n.x && y >= n.y && y <= n.y + n.h;
  if (side === 'right') return x === n.x + n.w && y >= n.y && y <= n.y + n.h;
  if (side === 'top') return y === n.y && x >= n.x && x <= n.x + n.w;
  return y >= n.y + n.h && x >= n.x - 40 && x <= n.x + n.w + 40;
}

describe('pinned connection sides', () => {
  it('picks the side facing a point', () => {
    const n = { x: 0, y: 0, w: 100, h: 50 };
    expect(nearestSide(n, 120, 25)).toBe('right');
    expect(nearestSide(n, -5, 30)).toBe('left');
    expect(nearestSide(n, 50, -10)).toBe('top');
    expect(nearestSide(n, 60, 70)).toBe('bottom');
  });

  it('keeps valid sides and drops invalid ones on load', () => {
    const d = validateDiagram(
      diagram([icon('a', 0, 0), icon('b', 300, 0)], [
        { id: 'e1', from: 'a', to: 'b', fromSide: 'top', toSide: 'bottom' },
        { id: 'e2', from: 'a', to: 'b', fromSide: 'middle' as Side },
      ]),
    );
    expect(d.edges[0]).toMatchObject({ fromSide: 'top', toSide: 'bottom' });
    expect(d.edges[1].fromSide).toBeUndefined();
  });

  it('reads draw.io exit and entry points as sides', () => {
    expect(sideOf('0', '0.5')).toBe('left');
    expect(sideOf('1', '0.5')).toBe('right');
    expect(sideOf('0.5', '0')).toBe('top');
    expect(sideOf('0.5', '1')).toBe('bottom');
    expect(sideOf(undefined, undefined)).toBeUndefined();
  });

  for (const fromSide of ['top', 'right', 'bottom', 'left'] as Side[]) {
    for (const toSide of ['top', 'right', 'bottom', 'left'] as Side[]) {
      it(`leaves from ${fromSide} and arrives at ${toSide}`, () => {
        const a = icon('a', 0, 100);
        const b = icon('b', 400, 300);
        const d = diagram([a, b], [{ id: 'e', from: 'a', to: 'b', fromSide, toSide }]);
        const pts = edgePath(d, d.edges[0])!;
        expect(pts.every((p, k) => k === 0 || p[0] === pts[k - 1][0] || p[1] === pts[k - 1][1])).toBe(true);
        expect(onSide(a, pts[0], fromSide)).toBe(true);
        expect(onSide(b, pts[pts.length - 1], toSide)).toBe(true);
      });
    }
  }
});
