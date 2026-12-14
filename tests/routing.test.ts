import { describe, expect, it } from 'vitest';
import { edgePath, footprint, routeContext, segmentHitsRect, simplify, type Pt } from '../src/app/routing.ts';
import { emptyDiagram, moveNodes, validateDiagram, type Diagram, type DiagramNode } from '../src/app/model.ts';

const icon = (id: string, x: number, y: number, w = 48): DiagramNode => ({ id, type: 'icon', x, y, w, h: w, label: id, iconRef: 'aws/service/aws-lambda', parentId: null });

function diagram(nodes: DiagramNode[], edges: Diagram['edges']): Diagram {
  return { ...emptyDiagram(), nodes, edges };
}

const orthogonal = (pts: Pt[]) => pts.every((p, k) => k === 0 || p[0] === pts[k - 1][0] || p[1] === pts[k - 1][1]);
const crosses = (pts: Pt[], n: DiagramNode) => pts.some((p, k) => k > 0 && segmentHitsRect(pts[k - 1], p, footprint(n)));

describe('connection routing', () => {
  it('goes around a shape that sits between the two ends', () => {
    const a = icon('a', 0, 100);
    const b = icon('b', 400, 100);
    const wall = icon('wall', 200, 90, 64);
    const d = diagram([a, b, wall], [{ id: 'e', from: 'a', to: 'b' }]);
    const pts = edgePath(d, d.edges[0])!;
    expect(orthogonal(pts)).toBe(true);
    expect(crosses(pts, wall)).toBe(false);
    expect(pts.length).toBeLessThanOrEqual(6);
  });

  it('uses a single straight segment when nothing is in the way', () => {
    const d = diagram([icon('a', 0, 100), icon('b', 300, 100)], [{ id: 'e', from: 'a', to: 'b' }]);
    expect(edgePath(d, d.edges[0])).toEqual([
      [48, 124],
      [300, 124],
    ]);
  });

  it('uses one elbow for offset ends', () => {
    const d = diagram([icon('a', 0, 0), icon('b', 300, 300)], [{ id: 'e', from: 'a', to: 'b' }]);
    const pts = edgePath(d, d.edges[0])!;
    expect(orthogonal(pts)).toBe(true);
    expect(pts.length).toBeLessThanOrEqual(4);
  });

  it('avoids a row of shapes and never crosses any of them', () => {
    const nodes = [icon('a', 0, 200), icon('b', 600, 200)];
    for (let k = 0; k < 6; k++) nodes.push(icon(`w${k}`, 100 + k * 80, 180 + (k % 2) * 30, 56));
    const d = diagram(nodes, [{ id: 'e', from: 'a', to: 'b' }]);
    const pts = edgePath(d, d.edges[0])!;
    expect(orthogonal(pts)).toBe(true);
    for (const n of nodes.slice(2)) expect(crosses(pts, n), n.id).toBe(false);
  });

  it('passes through manual bend points', () => {
    const d = diagram([icon('a', 0, 0), icon('b', 400, 0)], [{ id: 'e', from: 'a', to: 'b', points: [{ x: 200, y: 300 }] }]);
    const pts = edgePath(d, d.edges[0])!;
    expect(pts.some(([x, y]) => x === 200 && y === 300)).toBe(true);
    expect(orthogonal(pts)).toBe(true);
  });

  it('draws straight connections directly, through bend points', () => {
    const d = diagram([icon('a', 0, 0), icon('b', 400, 200)], [
      { id: 'e', from: 'a', to: 'b', route: 'straight' },
      { id: 'f', from: 'a', to: 'b', route: 'straight', points: [{ x: 300, y: 0 }] },
    ]);
    expect(edgePath(d, d.edges[0])!).toHaveLength(2);
    expect(edgePath(d, d.edges[1])![1]).toEqual([300, 0]);
  });

  it('connects a boundary to something inside it with a straight line', () => {
    const g: DiagramNode = { id: 'g', type: 'group', x: 0, y: 0, w: 400, h: 300, label: 'VPC', parentId: null };
    const d = diagram([g, icon('a', 100, 100)], [{ id: 'e', from: 'g', to: 'a' }]);
    expect(edgePath(d, d.edges[0])).toHaveLength(2);
  });

  it('moves bend points with a connection whose both ends move', () => {
    const d = diagram([icon('a', 0, 0), icon('b', 400, 0)], [{ id: 'e', from: 'a', to: 'b', points: [{ x: 200, y: 100 }] }]);
    moveNodes(d, ['a', 'b'], 10, 20);
    expect(d.edges[0].points).toEqual([{ x: 210, y: 120 }]);
    moveNodes(d, ['a'], 10, 0);
    expect(d.edges[0].points).toEqual([{ x: 210, y: 120 }]);
  });

  it('keeps route and bend points through save and reopen', () => {
    const d = diagram([icon('a', 0, 0), icon('b', 400, 0)], [
      { id: 'e', from: 'a', to: 'b', route: 'straight', points: [{ x: 1, y: 2 }, { x: NaN, y: 0 } as any] },
    ]);
    expect(validateDiagram(JSON.parse(JSON.stringify(d))).edges[0]).toEqual({ id: 'e', from: 'a', to: 'b', route: 'straight', points: [{ x: 1, y: 2 }] });
  });

  it('simplifies collinear and duplicate points', () => {
    expect(simplify([[0, 0], [0, 0], [5, 0], [10, 0], [10, 5], [10, 10]])).toEqual([[0, 0], [10, 0], [10, 10]]);
  });

  it('routes a large diagram quickly enough to follow the mouse', () => {
    const nodes: DiagramNode[] = [];
    for (let i = 0; i < 10; i++) for (let j = 0; j < 8; j++) nodes.push(icon(`n${i}-${j}`, i * 140, j * 140));
    const edges = [];
    for (let k = 0; k < 100; k++) {
      const a = nodes[(k * 7) % nodes.length];
      const b = nodes[(k * 13 + 5) % nodes.length];
      if (a !== b) edges.push({ id: `e${k}`, from: a.id, to: b.id });
    }
    const d = diagram(nodes, edges);
    const t = performance.now();
    const ctx = routeContext(d);
    let crossings = 0;
    for (const e of d.edges) {
      const pts = edgePath(d, e, ctx)!;
      for (const n of nodes) if (n.id !== e.from && n.id !== e.to && crosses(pts, n)) crossings++;
    }
    const ms = performance.now() - t;
    console.log(`routed ${d.edges.length} connections among ${nodes.length} icons in ${ms.toFixed(0)} ms`);
    expect(crossings).toBe(0);
    expect(ms).toBeLessThan(1500);
  });
});
