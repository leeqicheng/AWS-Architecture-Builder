import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHAPES, SHAPE_GROUPS, searchShapes, shapeById } from '../src/app/shapes.ts';
import { clipEnds, flatten, outlineHit } from '../src/app/outline.ts';
import { boxTextLayout, labelArea, renderEdges, renderNodes, stepPointer } from '../src/app/render.ts';
import { routeAll } from '../src/app/routing.ts';
import { emptyDiagram, sanitizeBox, validateDiagram, type Diagram, type DiagramNode } from '../src/app/model.ts';
import { ROOT } from './helpers.ts';

const lib = {} as any;
const SIZES: Array<[number, number]> = [[1, 1], [8, 8], [40, 40], [300, 80], [80, 300]];

const node = (id: string, shape: string, x = 0, y = 0, w = 100, h = 100, label = ''): DiagramNode => ({
  id, type: 'box', x, y, w, h, label, parentId: null,
  box: { shape, fill: '#FFFFFF', stroke: '#545B64', dash: '', fontColor: '#232F3E', fontSize: 12 },
});
const diagram = (nodes: DiagramNode[], edges: Diagram['edges'] = []): Diagram => ({ ...emptyDiagram(), nodes, edges });

describe('shape catalogue', () => {
  it('has unique ids and names, in kebab-case and in a known group', () => {
    expect(new Set(SHAPES.map((s) => s.id)).size).toBe(SHAPES.length);
    expect(new Set(SHAPES.map((s) => s.name)).size).toBe(SHAPES.length);
    for (const s of SHAPES) {
      expect(s.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(SHAPE_GROUPS).toContain(s.group);
      expect(s.defaultSize.w * s.defaultSize.h).toBeGreaterThan(0);
    }
  });

  it('gives no Visio name to two shapes', () => {
    const names = SHAPES.flatMap((s) => (s.visio ?? []).map((v) => v.toLowerCase()));
    expect(new Set(names).size).toBe(names.length);
  });

  it('is searched by name, keyword and Visio name', () => {
    expect(searchShapes('subprocess').map((s) => s.id)).toEqual(['predefined-process']);
    expect(searchShapes('start/end').map((s) => s.id)).toEqual(['terminator']);
    expect(searchShapes('rhombus').map((s) => s.id)).toEqual(['diamond']);
    expect(searchShapes('can').map((s) => s.id)).toContain('cylinder');
    expect(searchShapes('')).toHaveLength(SHAPES.length);
    expect(searchShapes('no such thing')).toEqual([]);
  });

  it('draws finite paths that start with M and stay inside the box', () => {
    for (const s of SHAPES) {
      for (const [w, h] of SIZES) {
        const d = s.path(w, h);
        expect(d, s.id).toMatch(/^M[-\d. MLCQZ]+$/);
        const v = d.split(/[ MLCQZ]+/).filter(Boolean).map(Number);
        expect(v.length % 2, s.id).toBe(0);
        v.forEach((n, i) => {
          expect(Number.isFinite(n), s.id).toBe(true);
          expect(n, `${s.id} ${w}x${h}: ${d}`).toBeGreaterThanOrEqual(-0.001);
          expect(n, `${s.id} ${w}x${h}: ${d}`).toBeLessThanOrEqual((i % 2 ? h : w) + 0.001);
        });
      }
    }
  });

  it('never cuts a hole in a fill with a detail line', () => {
    // Winding number of every subpath together, implicitly closed as SVG fills them.
    const winding = (subs: Array<Array<[number, number]>>, x: number, y: number) => {
      let n = 0;
      for (const sub of subs) {
        sub.forEach(([ax, ay], i) => {
          const [bx, by] = sub[(i + 1) % sub.length];
          if (ay <= y !== by <= y && ax + ((y - ay) / (by - ay)) * (bx - ax) > x) n += by > ay ? 1 : -1;
        });
      }
      return n;
    };
    for (const s of SHAPES) {
      if (s.open) continue;
      const subs = flatten(s.path(100, 100));
      for (let x = 0.37; x < 100; x += 3.1) {
        for (let y = 0.53; y < 100; y += 3.1) {
          if (winding([subs[0]], x, y) !== 0) expect(winding(subs, x, y), `${s.id} at ${x},${y}`).not.toBe(0);
        }
      }
    }
  });

  it('keeps every id when a diagram is opened, and turns unknown ones into rectangles', () => {
    const d = validateDiagram(diagram([...SHAPES.map((s, i) => node(`n${i}`, s.id)), node('bad', 'dodecahedron'), node('odd', '__proto__')]));
    expect(d.nodes.map((n) => n.box!.shape)).toEqual([...SHAPES.map((s) => s.id), 'rect', 'rect']);
  });

  it('keeps an outline thickness of 2 to 6 only', () => {
    expect([1, 2, 6, 7, -3, '4'].map((strokeWidth) => sanitizeBox({ shape: 'star', strokeWidth }).strokeWidth)).toEqual([undefined, 2, 6, undefined, undefined, undefined]);
  });

  it('renders every shape as well-formed SVG, honouring fill, outline, dash and thickness', () => {
    for (const s of SHAPES) {
      const n = node('n', s.id, 10, 20, s.defaultSize.w, s.defaultSize.h, 'A <label> & more');
      n.box = { ...n.box!, fill: '#FF0000', stroke: '#00FF00', dash: '6 4', strokeWidth: 3, bold: true };
      const svg = renderNodes(lib, diagram([n]), 'icon');
      const stack: string[] = [];
      for (const [, close, tag, self] of svg.matchAll(/<(\/?)([a-z]+)\b[^<>]*?(\/?)>/g)) {
        if (close) expect(stack.pop(), s.id).toBe(tag);
        else if (!self) stack.push(tag);
      }
      expect(stack, s.id).toEqual([]);
      expect(svg).not.toMatch(/NaN|undefined/);
      expect(svg).toContain('&lt;label&gt;');
      if (s.id === 'text') continue;
      expect(svg, s.id).toContain('stroke="#00FF00"');
      expect(svg, s.id).toContain('stroke-width="3"');
      expect(svg, s.id).toContain('stroke-dasharray="6 4"');
      expect(svg.includes('fill="#FF0000"'), s.id).toBe(!s.open);
    }
  });

  it('keeps the label of every shape inside its box', () => {
    for (const s of SHAPES) {
      const n = node('n', s.id, 0, 0, s.defaultSize.w, s.defaultSize.h, 'Hi');
      const a = labelArea(n);
      expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= n.w + 0.001 && a.y + a.h <= n.h + 0.001, s.id).toBe(true);
      expect(boxTextLayout(n).lines).toEqual(['Hi']);
    }
  });

  it('draws diagrams saved before the catalogue byte for byte as before', () => {
    const { diagram: saved, svg } = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'legacy-boxes.json'), 'utf8'));
    const d = validateDiagram(saved);
    expect(renderNodes(lib, d, 'icon') + renderEdges(d)).toBe(svg);
  });
});

describe('lines end on the outline', () => {
  const near = (p: [number, number] | null, x: number, y: number) => {
    expect(p).not.toBeNull();
    expect(p![0]).toBeCloseTo(x, 1);
    expect(p![1]).toBeCloseTo(y, 1);
  };
  const diamond = node('d', 'diamond');

  it('of a diamond from each side', () => {
    near(outlineHit([-50, 25], [0, 25], diamond), 25, 25);
    near(outlineHit([150, 25], [100, 25], diamond), 75, 25);
    near(outlineHit([25, -50], [25, 0], diamond), 25, 25);
    near(outlineHit([25, 150], [25, 100], diamond), 25, 75);
  });

  it('of an ellipse from each side', () => {
    const e = node('e', 'ellipse');
    // At a quarter of the height the circle of radius 50 starts 50 - sqrt(50² - 25²) in.
    const inset = 50 - Math.sqrt(2500 - 625);
    near(outlineHit([-50, 25], [0, 25], e), inset, 25);
    near(outlineHit([150, 25], [100, 25], e), 100 - inset, 25);
    near(outlineHit([25, -50], [25, 0], e), 25, inset);
    near(outlineHit([25, 150], [25, 100], e), 25, 100 - inset);
  });

  it('of a triangle from each side', () => {
    const t = node('t', 'triangle');
    near(outlineHit([-50, 50], [0, 50], t), 25, 50);
    near(outlineHit([150, 50], [100, 50], t), 75, 50);
    near(outlineHit([25, -50], [25, 0], t), 25, 50);
    near(outlineHit([25, 150], [25, 100], t), 25, 100);
  });

  it('keeps the end where there is nothing to meet, and for plain boxes', () => {
    expect(outlineHit([-50, -20], [0, -20], diamond)).toBeNull(); // the ray misses
    expect(outlineHit([50, 50], [100, 50], diamond)).toBeNull(); // starts inside
    for (const shape of ['rect', 'rounded', 'text', 'process', 'left-brace']) expect(outlineHit([-50, 3], [0, 3], node('r', shape)), shape).toBeNull();
    const pts: Array<[number, number]> = [[-50, 25], [0, 25]];
    expect(clipEnds(pts, undefined, node('r', 'rect'))).toBe(pts);
    expect(clipEnds(pts, undefined, undefined)).toBe(pts);
  });

  it('is applied to both ends of a routed line, and follows a change of shape', () => {
    const d = diagram([node('a', 'diamond', 0, 0), node('b', 'cylinder', 300, 40)], [{ id: 'e', from: 'a', to: 'b', fromSide: 'right', toSide: 'left', route: 'straight' }]);
    expect(routeAll(d).get('e')![0]).toEqual([100, 50]); // the diamond's point is its side middle
    d.edges[0] = { id: 'e', from: 'a', to: 'b', route: 'straight' };
    const [start] = routeAll(d).get('e')!;
    expect(Math.abs(start[0] - 50) + Math.abs(start[1] - 50)).toBeCloseTo(50, 1); // on the diamond
    d.nodes[0].box!.shape = 'rect';
    expect(routeAll(d).get('e')![0][0]).toBe(100); // on the box again, not the cached diamond
  });

  it('keeps a manual bend that sits on the box, running the line on from it', () => {
    const bend = { x: 0, y: 20 };
    const d = diagram([diamond], [{ id: 'e', from: '', to: 'd', fromPoint: { x: -80, y: 20 }, points: [bend], route: 'straight' }]);
    const pts = routeAll(d).get('e')!;
    expect(pts).toContainEqual([0, 20]);
    expect(clipEnds([[-80, 20], [0, 20]], undefined, diamond, [bend])).toEqual([[-80, 20], [0, 20], [30, 20]]);
  });

  it('for a step pointer too', () => {
    const step: DiagramNode = { id: 's', type: 'step', x: -60, y: -60, w: 28, h: 28, label: '', parentId: null, step: { n: 1, color: '#D13212', target: 'd' } };
    const [x, y] = stepPointer(diagram([diamond, step]), step)!.to;
    expect(Math.abs(x - 50) + Math.abs(y - 50)).toBeCloseTo(50, 1);
  });

  it('costs next to nothing on a large diagram', () => {
    const nodes = Array.from({ length: 200 }, (_, i) => node(`n${i}`, i % 2 ? 'cloud' : 'diamond', (i % 20) * 200, Math.floor(i / 20) * 200));
    const lines = Array.from({ length: 300 }, (_, i) => [nodes[i % 200], nodes[(i * 7 + 3) % 200]] as const);
    const t = performance.now();
    for (const [a, b] of lines) clipEnds([[a.x - 500, a.y + 30], [a.x, a.y + 30], [b.x, b.y + 30], [b.x + 600, b.y + 30]], a, b);
    expect(performance.now() - t).toBeLessThan(500);
    expect(shapeById('cloud')).toBeDefined();
  });
});
