import { afterEach, describe, expect, it } from 'vitest';
import { edgePath, routeAll, routeContext, setQuickRouting, type Pt } from '../src/app/routing.ts';
import { emptyDiagram, moveNodes, type Diagram } from '../src/app/model.ts';
import { audit, randomEdges, rng, scatter } from './routing-stress-lib.ts';

/** Routes every line from scratch, without the cache. */
function fresh(d: Diagram): Map<string, Pt[]> {
  const ctx = routeContext(d);
  const nodes = new Map(d.nodes.map((n) => [n.id, n]));
  const out = new Map<string, Pt[]>();
  for (const e of d.edges) {
    const pts = edgePath(d, e, ctx, nodes);
    if (!pts) continue;
    out.set(e.id, pts);
    ctx.used.add(pts);
  }
  return out;
}

function big(seed: number, icons: number, lines: number): Diagram {
  const r = rng(seed);
  const nodes = scatter(r, icons, 3600, 2400);
  return { ...emptyDiagram(), avoidShapes: true, nodes, edges: randomEdges(r, nodes, lines) };
}

afterEach(() => setQuickRouting(false));

describe('quick re-routing while dragging', () => {
  it('ends a drag with exactly the routes a fresh load draws', () => {
    for (const seed of [1, 2, 3]) {
      const d = big(seed, 120, 180);
      routeAll(d);
      setQuickRouting(true);
      const id = d.nodes[seed * 7].id;
      for (let k = 0; k < 12; k++) {
        moveNodes(d, [id], 20, 10);
        expect(routeAll(d).size).toBe(d.edges.length);
      }
      setQuickRouting(false);
      const done = routeAll(d);
      expect([...done.entries()]).toEqual([...fresh(d).entries()]);
      expect(audit(d)).toEqual([]);
    }
  }, 120_000);

  it('re-routes the lines attached to what moved, and leaves far-away lines alone', () => {
    const d = big(9, 120, 180);
    const before = new Map(routeAll(d));
    setQuickRouting(true);
    const moved = d.nodes[0];
    moveNodes(d, [moved.id], 40, 0);
    const after = routeAll(d);
    for (const e of d.edges) {
      if (e.from === moved.id || e.to === moved.id) expect(after.get(e.id)).not.toEqual(before.get(e.id));
    }
    const kept = d.edges.filter((e) => after.get(e.id) === before.get(e.id)).length;
    expect(kept).toBeGreaterThan(d.edges.length / 2);
  });

  it('is much faster per frame on a big diagram', () => {
    const d = big(4, 200, 300);
    routeAll(d);
    const id = d.nodes[17].id;
    const time = (frames: number) => {
      const t = performance.now();
      for (let k = 0; k < frames; k++) {
        moveNodes(d, [id], 10, 10);
        routeAll(d);
      }
      return (performance.now() - t) / frames;
    };
    const full = time(4);
    setQuickRouting(true);
    const quick = time(8);
    setQuickRouting(false);
    console.log(`200 icons, 300 lines: full ${full.toFixed(1)} ms, quick ${quick.toFixed(1)} ms per frame`);
    expect(quick).toBeLessThan(full / 2);
  }, 120_000);
});
