/**
 * Stress tests for connection routing: thousands of random and adversarial
 * diagrams, each route checked against the rules the canvas relies on.
 */
import { describe, expect, it } from 'vitest';
import { edgePath, routeAll, routeContext } from '../src/app/routing.ts';
import { emptyDiagram, type DiagramEdge, type DiagramNode } from '../src/app/model.ts';
import { audit, box, diagram, gridDiagram, group, icon, mixedDiagram, nestedDiagram, randomEdges, rng, scatter, type Stats } from './routing-stress-lib.ts';


describe('connection routing under stress', { timeout: 60_000 }, () => {
  it('random scattered diagrams: every route keeps every rule (1500 diagrams)', () => {
    const stats: Stats = { routes: 0, orthogonal: 0, fallbacks: 0 };
    const failures: string[] = [];
    for (let seed = 1; seed <= 1500; seed++) {
      const r = rng(seed);
      const nodes = scatter(r, r.int(2, 25), r.int(300, 1400), r.int(300, 900));
      const d = diagram(nodes, randomEdges(r, nodes, r.int(1, 30)));
      for (const p of audit(d, stats)) failures.push(`seed ${seed}: ${p}`);
    }
    console.log('scatter', stats);
    expect(failures.slice(0, 20)).toEqual([]);
    expect(stats.fallbacks).toBe(0);
  });

  it('grid layouts (300 diagrams)', () => {
    const stats: Stats = { routes: 0, orthogonal: 0, fallbacks: 0 };
    const failures: string[] = [];
    for (let seed = 1; seed <= 300; seed++) for (const p of audit(gridDiagram(rng(seed * 7919)), stats)) failures.push(`seed ${seed}: ${p}`);
    console.log('grid', stats);
    expect(failures.slice(0, 20)).toEqual([]);
    expect(stats.fallbacks).toBe(0);
  });

  it('nested boundaries with connections to and across them (300 diagrams)', () => {
    const stats: Stats = { routes: 0, orthogonal: 0, fallbacks: 0 };
    const failures: string[] = [];
    for (let seed = 1; seed <= 300; seed++) for (const p of audit(nestedDiagram(rng(seed * 104729)), stats)) failures.push(`seed ${seed}: ${p}`);
    console.log('nested', stats);
    expect(failures.slice(0, 20)).toEqual([]);
    expect(stats.fallbacks).toBe(0);
  });

  it('icons, shapes and text mixed, icons on top of shapes (500 diagrams)', () => {
    const stats: Stats = { routes: 0, orthogonal: 0, fallbacks: 0 };
    const failures: string[] = [];
    for (let seed = 1; seed <= 500; seed++) for (const p of audit(mixedDiagram(rng(seed * 15485863)), stats)) failures.push(`seed ${seed}: ${p}`);
    console.log('mixed', stats);
    expect(failures.slice(0, 20)).toEqual([]);
    expect(stats.fallbacks).toBe(0);
  });

  it('is deterministic: the same diagram always routes the same way', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const d = mixedDiagram(rng(seed));
      expect(JSON.stringify([...routeAll(d)])).toBe(JSON.stringify([...routeAll(structuredClone(d))]));
    }
  });

  it('does not change other lines when an unrelated diagram is routed in between (no shared state)', () => {
    const d1 = gridDiagram(rng(11));
    const before = JSON.stringify([...routeAll(d1)]);
    routeAll(nestedDiagram(rng(12)));
    expect(JSON.stringify([...routeAll(d1)])).toBe(before);
  });
});

describe('connection routing edge cases', () => {
  const one = (nodes: DiagramNode[], e: Partial<DiagramEdge> = {}) => {
    const d = diagram(nodes, [{ id: 'e', from: nodes[0].id, to: nodes[1]?.id ?? nodes[0].id, ...e }]);
    return { d, pts: routeAll(d).get('e'), issues: audit(d) };
  };

  it('a connection from a shape to itself does not crash', () => {
    const { pts } = one([icon('a', 100, 100)]);
    expect(pts).toBeTruthy();
    expect(pts!.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  });

  it('two shapes on exactly the same spot', () => {
    const { pts } = one([icon('a', 100, 100), icon('b', 100, 100)]);
    expect(pts!.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  });

  it('overlapping shapes', () => {
    const { pts } = one([icon('a', 100, 100), icon('b', 120, 110)]);
    expect(pts!.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  });

  it('shapes touching side by side, and closer than the clearance', () => {
    for (const gap of [0, 1, 5, 13, 14, 15, 27, 28, 29, 31]) {
      const { issues } = one([icon('a', 0, 0), icon('b', 48 + 12 + gap, 0)]);
      expect(issues, `gap ${gap}`).toEqual([]);
    }
    for (const gap of [0, 1, 5, 13, 14, 15, 28, 29, 31]) {
      const { issues } = one([icon('a', 0, 0), icon('b', 0, 82 + gap)]);
      expect(issues, `vertical gap ${gap}`).toEqual([]);
    }
  });

  it('a gap narrower than the usual clearance: squeezes through or goes round, never crosses a wall', () => {
    const nodes = [icon('a', 0, 200), icon('b', 600, 200), box('w1', 280, -400, 40, 595), box('w2', 280, 205 + 10, 40, 600)];
    const { issues } = one(nodes);
    expect(issues).toEqual([]);
  });

  it('a target completely walled in still gets a right-angle line, quickly, without crashing', () => {
    const nodes = [icon('a', 0, 0), icon('b', 600, 600)];
    // A ring of shapes around b, touching each other.
    nodes.push(box('top', 500, 500, 260, 40), box('bot', 500, 720, 260, 40), box('l', 500, 540, 40, 180), box('r', 720, 540, 40, 180));
    const t = performance.now();
    const { pts } = one(nodes);
    expect(performance.now() - t).toBeLessThan(500);
    expect(pts!.length).toBeGreaterThanOrEqual(2);
    expect(pts!.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  });

  it('a target far away (beyond the search corridor) behind a long wall', () => {
    const nodes = [icon('a', 0, 400), icon('b', 3000, 400), box('wall', 1400, -2000, 60, 5000)];
    const { pts } = one(nodes);
    expect(pts!.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  });

  it('negative and very large coordinates', () => {
    for (const [ox, oy] of [
      [-5000, -5000],
      [100000, 100000],
      [-123456.5, 98765.25],
    ]) {
      const { issues } = one([icon('a', ox, oy), icon('b', ox + 400, oy + 300), icon('w', ox + 200, oy + 140)]);
      expect(issues, `${ox},${oy}`).toEqual([]);
    }
  });

  it('fractional positions and sizes', () => {
    const r = rng(99);
    for (let k = 0; k < 200; k++) {
      const a = icon('a', r.next() * 500, r.next() * 500, 30 + r.next() * 40);
      const b = icon('b', 700 + r.next() * 500, r.next() * 500, 30 + r.next() * 40);
      const w = box('w', 560 + r.next() * 20, r.next() * 400, 20 + r.next() * 40, 30 + r.next() * 100);
      const { issues } = one([a, b, w]);
      expect(issues, `case ${k}`).toEqual([]);
    }
  });

  it('bend points in awkward places: inside an obstacle, on the end shapes, repeated, in a line', () => {
    const base = () => [icon('a', 0, 0), icon('b', 600, 0), box('w', 280, -60, 60, 160)];
    for (const points of [
      [{ x: 300, y: 20 }], // inside the wall
      [{ x: 24, y: 24 }], // inside the source
      [{ x: 624, y: 24 }], // inside the target
      [
        { x: 200, y: 300 },
        { x: 200, y: 300 },
      ], // the same point twice
      [
        { x: 100, y: 300 },
        { x: 200, y: 300 },
        { x: 300, y: 300 },
      ], // collinear
      [
        { x: 400, y: 300 },
        { x: 100, y: 300 },
      ], // doubling back
      [{ x: 300, y: 1e6 }], // very far away
    ]) {
      const d = diagram(base(), [{ id: 'e', from: 'a', to: 'b', points }]);
      const pts = routeAll(d).get('e')!;
      expect(pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)), JSON.stringify(points)).toBe(true);
      for (const p of points) expect(pts.some((q) => q[0] === p.x && q[1] === p.y), JSON.stringify(points)).toBe(true);
    }
  });

  it('many connections between the same two shapes stay apart', () => {
    const nodes = [icon('a', 0, 0), icon('b', 500, 300)];
    const d = diagram(
      nodes,
      Array.from({ length: 8 }, (_, k) => ({ id: `e${k}`, from: k % 2 ? 'a' : 'b', to: k % 2 ? 'b' : 'a' })),
    );
    expect(audit(d)).toEqual([]);
  });

  it('a connection to a boundary from inside it, and from outside it', () => {
    const g = group('g', 0, 0, 600, 400, 'Private subnet');
    const inner = icon('in', 200, 200);
    inner.parentId = 'g';
    const outer = icon('out', 900, 150);
    const d = diagram(
      [g, inner, outer],
      [
        { id: 'e1', from: 'in', to: 'g' },
        { id: 'e2', from: 'out', to: 'g' },
        { id: 'e3', from: 'g', to: 'out' },
      ],
    );
    expect(audit(d)).toEqual([]);
  });

  it('a connection with a missing end is skipped, not thrown', () => {
    const d = diagram([icon('a', 0, 0)], [{ id: 'e', from: 'a', to: 'ghost' }]);
    expect(() => routeAll(d)).not.toThrow();
    expect(routeAll(d).has('e')).toBe(false);
  });

  it('an empty diagram and a diagram without connections', () => {
    expect(routeAll(emptyDiagram()).size).toBe(0);
    expect(routeAll(diagram([icon('a', 0, 0)], [])).size).toBe(0);
  });

  it('routes are recomputed when a shape is moved in place or a boundary title changes (the cache is keyed on layout)', () => {
    const nodes = [icon('a', 0, 0), icon('b', 400, 0), icon('c', 200, 300)];
    const d = diagram(nodes, [{ id: 'e', from: 'a', to: 'b' }]);
    const before = routeAll(d).get('e');
    nodes[1].y += 200; // same object, mutated the way the editor drags
    const after = routeAll(d).get('e');
    expect(after).not.toEqual(before);
    expect(after![after!.length - 1][1]).toBeGreaterThan(150);
    // A line running along the top row of a boundary: with no title it goes straight across.
    const g = group('g', -100, -100, 700, 600, '');
    const d2 = diagram([g, icon('x', -300, -110), icon('y', 700, -110)], [{ id: 'e', from: 'x', to: 'y' }]);
    const short = routeAll(d2).get('e');
    g.label = 'A very long boundary title that runs right across the top of the boundary';
    expect(routeAll(d2).get('e')).not.toEqual(short);
  });

  it('routing one edge with a fresh context matches the full-diagram route for the first edge', () => {
    const d = gridDiagram(rng(5));
    expect(edgePath(d, d.edges[0], routeContext(d))).toEqual(routeAll(d).get(d.edges[0].id));
  });
});

describe('connection routing performance', { timeout: 60_000 }, () => {
  it('a large diagram (200 icons, 300 connections) routes fast enough to drag', () => {
    const r = rng(2024);
    const nodes = scatter(r, 200, 3000, 2000);
    const d = diagram(nodes, randomEdges(r, nodes, 300, 0.1));
    const t = performance.now();
    routeAll(d);
    const ms = performance.now() - t;
    console.log(`200 icons / 300 connections: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(3000);
  });

  it('the worst single connection (long, through a dense field) stays bounded', () => {
    const nodes: DiagramNode[] = [icon('a', -300, 500), icon('b', 2300, 500)];
    for (let i = 0; i < 20; i++) for (let j = 0; j < 10; j++) nodes.push(icon(`f${i}_${j}`, i * 110, j * 110 + (i % 2) * 40));
    const d = diagram(nodes, [{ id: 'e', from: 'a', to: 'b' }]);
    const t = performance.now();
    const issues = audit(d);
    const ms = performance.now() - t;
    console.log(`dense field single connection: ${ms.toFixed(0)} ms`);
    expect(issues).toEqual([]);
    expect(ms).toBeLessThan(1000);
  });
});
