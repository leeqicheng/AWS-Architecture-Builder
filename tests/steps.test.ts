import { describe, expect, it } from 'vitest';
import {
  deleteNodes,
  emptyDiagram,
  moveNodes,
  nextStepNumber,
  renumberSteps,
  reparentAll,
  stepsInOrder,
  validateDiagram,
  type Diagram,
  type DiagramNode,
} from '../src/app/model.ts';
import { diagramBounds, legendLayout, renderNodes, stepPointer, syncLegends } from '../src/app/render.ts';
import { footprint, obstaclesOf, routeAll, segmentHitsRect } from '../src/app/routing.ts';
import { placeStep, stepArea } from '../src/app/steps.ts';

const icon = (id: string, x: number, y: number): DiagramNode => ({ id, type: 'icon', x, y, w: 48, h: 48, label: id, iconRef: 'aws/service/aws-lambda', parentId: null });
const step = (id: string, n: number, x: number, y: number, target?: string, label = ''): DiagramNode => ({
  id,
  type: 'step',
  x,
  y,
  w: 28,
  h: 28,
  label,
  parentId: null,
  step: { n, color: '#D13212', ...(target ? { target } : {}) },
});
const legend = (x = 600, y = 0): DiagramNode => ({ id: 'L', type: 'legend', x, y, w: 300, h: 60, label: 'Steps', parentId: null });
const diagram = (nodes: DiagramNode[], edges: Diagram['edges'] = []): Diagram => ({ ...emptyDiagram(), nodes, edges });
// renderNodes only needs the library for icons and boundaries.
const noLib = { resolve: () => undefined, itemImage: () => null } as never;

describe('steps (numbered callouts)', () => {
  it('numbers new steps after the highest, and renumbers 1, 2, 3… in order', () => {
    const d = diagram([step('a', 4, 0, 0), step('b', 2, 0, 0), step('c', 9, 0, 0)]);
    expect(nextStepNumber(d)).toBe(10);
    renumberSteps(d);
    expect(stepsInOrder(d).map((n) => [n.id, n.step!.n])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 3],
    ]);
    expect(nextStepNumber(diagram([icon('x', 0, 0)]))).toBe(1);
  });

  it('a step follows the component it points at, and is never nested in a boundary', () => {
    const g: DiagramNode = { id: 'g', type: 'group', x: 0, y: 0, w: 400, h: 300, label: 'VPC', parentId: null };
    const a = icon('a', 100, 100);
    const s = step('s', 1, 60, 60, 'a');
    const d = diagram([g, a, s]);
    reparentAll(d);
    expect(a.parentId).toBe('g');
    expect(s.parentId).toBeNull();
    moveNodes(d, ['a'], 30, 20);
    expect([s.x, s.y]).toEqual([90, 80]);
    // Moving the boundary moves the component, and so the step, once.
    moveNodes(d, ['g'], 10, 10);
    expect([s.x, s.y]).toEqual([100, 90]);
    // Moving the step and its component together does not move the step twice.
    moveNodes(d, ['a', 's'], 5, 5);
    expect([s.x, s.y]).toEqual([105, 95]);
  });

  it('a locked step stays put when its component moves', () => {
    const s = step('s', 1, 60, 60, 'a');
    s.locked = true;
    const d = diagram([icon('a', 100, 100), s]);
    moveNodes(d, ['a'], 30, 20);
    expect([s.x, s.y]).toEqual([60, 60]);
  });

  it('deleting the component keeps the step but drops its pointer', () => {
    const s = step('s', 1, 0, 0, 'a');
    const d = diagram([icon('a', 100, 100), s]);
    deleteNodes(d, ['a']);
    expect(d.nodes).toEqual([s]);
    expect(s.step!.target).toBeUndefined();
  });

  it('survives save and load; bad data is cleaned', () => {
    const d = diagram([icon('a', 0, 0), step('s', 3, 0, 0, 'a', 'User signs in'), legend()]);
    const back = validateDiagram(JSON.parse(JSON.stringify(d)));
    expect(back.nodes.find((n) => n.id === 's')).toMatchObject({ type: 'step', label: 'User signs in', step: { n: 3, target: 'a', color: '#D13212' } });
    expect(back.nodes.find((n) => n.id === 'L')?.type).toBe('legend');
    const bad = validateDiagram({
      ...d,
      nodes: [
        icon('a', 0, 0),
        { ...step('s1', 1, 0, 0, 'ghost'), step: { n: 'x', target: 'ghost', color: 'url(javascript:alert(1))' } },
        step('s2', 2, 0, 0, 's1'), // pointing at another step is not allowed
        legend(),
      ],
      edges: [
        { id: 'e1', from: 'a', to: 's2' },
        { id: 'e2', from: 'L', to: 'a' },
      ],
    });
    const s1 = bad.nodes.find((n) => n.id === 's1')!;
    expect(s1.step).toEqual({ n: 1, color: '#D13212' });
    expect(bad.nodes.find((n) => n.id === 's2')!.step!.target).toBeUndefined();
    expect(bad.edges).toEqual([]); // connections to steps and legends are dropped
  });

  it('the pointer runs from the badge edge to the nearest point of the component', () => {
    const a = icon('a', 100, 100);
    const s = step('s', 1, 20, 100, 'a'); // left of the icon, level with its top half
    const d = diagram([a, s]);
    const ptr = stepPointer(d, s)!;
    expect(ptr.to).toEqual([100, 114]);
    expect(ptr.from[0]).toBeCloseTo(48);
    expect(ptr.from[1]).toBeCloseTo(114);
    // A badge placed on the component itself needs no pointer.
    expect(stepPointer(d, step('t', 2, 110, 110, 'a'))).toBeNull();
    expect(stepPointer(d, step('u', 3, 0, 0))).toBeNull();
  });

  it('is drawn with its number, pointer and description, escaped', () => {
    const d = diagram([icon('a', 100, 100), step('s', 7, 20, 20, 'a', 'Request <goes> to "ALB"')]);
    const svg = renderNodes(noLib, d, 'icon');
    expect(svg).toContain('data-step="7"');
    expect(svg).toMatch(/>7<\/text>/);
    expect(svg).toContain('class="step-pointer"');
    expect(svg).toContain('Request &lt;goes&gt; to &quot;ALB&quot;');
    // Steps are drawn last, on top of icons.
    expect(svg.indexOf('data-id="s"')).toBeGreaterThan(svg.indexOf('data-id="a"'));
    // Hidden description.
    d.nodes[1].step!.hideText = true;
    expect(renderNodes(noLib, d, 'icon')).not.toContain('Request');
  });

  it('the export area includes the description beside a badge', () => {
    const s = step('s', 1, 500, 0, undefined, 'A rather long description of this step');
    const b = diagramBounds(diagram([icon('a', 0, 0), s]));
    expect(b.x + b.w).toBeGreaterThan(500 + 28 + 30 * 6);
  });
});

describe('steps legend', () => {
  it('lists the steps in number order and grows with them', () => {
    const L = legend();
    const d = diagram([step('b', 2, 0, 0, undefined, 'Second'), step('a', 1, 0, 0, undefined, 'First'), L]);
    syncLegends(d);
    const h1 = L.h;
    const all = renderNodes(noLib, d, 'icon');
    const svg = all.slice(all.indexOf('class="node legend"'));
    expect(svg.indexOf('First')).toBeGreaterThan(0);
    expect(svg.indexOf('First')).toBeLessThan(svg.indexOf('Second'));
    d.nodes.push(step('c', 3, 0, 0, undefined, 'A third step with a description long enough to wrap onto more than one line in the legend'));
    syncLegends(d);
    expect(L.h).toBeGreaterThan(h1 + 30);
    expect(legendLayout(d, L).rows.at(-1)!.lines.length).toBeGreaterThan(1);
  });

  it('says how to add steps when there are none', () => {
    const d = diagram([legend()]);
    syncLegends(d);
    expect(renderNodes(noLib, d, 'icon')).toContain('No steps yet');
  });

  it('connections route around the legend, and steps do not block them', () => {
    const d = diagram([icon('a', 0, 100), icon('b', 600, 100), legend(250, 40), step('s', 1, 150, 120)]);
    syncLegends(d);
    expect(obstaclesOf(d).map((o) => o.id)).toEqual(['a', 'b', 'L']);
    d.edges.push({ id: 'e', from: 'a', to: 'b' });
    const pts = routeAll(d).get('e')!;
    const L = d.nodes[2];
    const through = pts.some((p, k) => k > 0 && Math.min(p[0], pts[k - 1][0]) < L.x + L.w && Math.max(p[0], pts[k - 1][0]) > L.x && Math.min(p[1], pts[k - 1][1]) < L.y + L.h && Math.max(p[1], pts[k - 1][1]) > L.y);
    expect(through).toBe(false);
  });
});

describe('placing a new step', () => {
  const area = (p: { x: number; y: number }) => stepArea(p.x, p.y, 28, 190, 30);
  const hits = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it('goes above-left of a lone component, far enough for a visible pointer', () => {
    const a = icon('a', 300, 300);
    const d = diagram([a]);
    const p = placeStep(d, a);
    expect(p).toEqual({ x: 246, y: 259 });
    const s = step('s', 1, p.x, p.y, 'a');
    const ptr = stepPointer(diagram([a, s]), s)!;
    expect(Math.hypot(ptr.to[0] - ptr.from[0], ptr.to[1] - ptr.from[1])).toBeGreaterThan(12);
  });

  it('avoids icons, labels, lines and other steps around the component', () => {
    const a = icon('a', 300, 300);
    const above = icon('above', 250, 200); // sits where the first choice would go
    const b = icon('b', 700, 300);
    const d = diagram([a, above, b], [{ id: 'e', from: 'a', to: 'b' }]);
    const p = placeStep(d, a);
    const r = area(p);
    for (const n of [a, above, b]) expect(hits(r, footprint(n)), n.id).toBe(false);
    const pts = routeAll(d).get('e')!;
    expect(pts.some((q, k) => k > 0 && segmentHitsRect(pts[k - 1], q, r))).toBe(false);
    // A second step for the same component does not land on the first.
    d.nodes.push(step('s1', 1, p.x, p.y, 'a', 'First step text'));
    const p2 = placeStep(d, a);
    expect(hits(area(p2), area(p))).toBe(false);
  });
});
