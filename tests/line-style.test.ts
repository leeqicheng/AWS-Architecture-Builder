import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARROW_DEFS, exportHtml, exportSvg, renderEdges } from '../src/app/render.ts';
import { emptyDiagram, validateDiagram, type Diagram, type DiagramEdge } from '../src/app/model.ts';
import { dashArray, headSize, setDash, styleOfLine } from '../src/app/line-style.ts';
import { sign, unlock } from '../src/app/protect.ts';
import { insertFragment, selectedFragment } from '../src/app/clipboard.ts';
import { Artwork, restoreSnapshot, snapshot } from '../src/app/history.ts';
import { exportVsdx } from '../src/app/vsdx-export.ts';
import { readVsdx } from '../src/app/vsdx-import.ts';
import { convertPage, readDrawioPages } from '../src/app/drawio.ts';
import { AwsIconMatcher } from '../src/app/drawio-match.ts';
import { buildDiagram, readStructure } from '../src/app/image-build.ts';
import { backgroundColour, flatten } from '../src/app/image-raster.ts';
import { IconLibrary } from '../src/icon-library/library.ts';
import { loadInstalled, ROOT } from './helpers.ts';
import { c, geo, makeVsdx, PNG, poly } from './vsdx-fixtures.ts';
import { Picture } from './image-draw.ts';

const lib = new IconLibrary(loadInstalled(), []);
// Both written by the version before lines had styles.
const fixture = (name: string) => JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', name), 'utf8'));

const box = (id: string, x: number, y: number) => ({
  id, type: 'box' as const, x, y, w: 80, h: 40, label: id, parentId: null,
  box: { shape: 'rect', fill: 'none', stroke: '#545B64', dash: '', fontColor: '#232F3E', fontSize: 12 },
});
const diagram = (...edges: DiagramEdge[]): Diagram =>
  validateDiagram({ ...emptyDiagram('Styles'), nodes: [box('a', 0, 0), box('b', 400, 0)], edges });
const line = (extra: Partial<DiagramEdge> = {}): DiagramEdge => ({ id: 'e', from: 'a', to: 'b', ...extra });
const style = (e: DiagramEdge) => ({ color: e.color, width: e.width, dashed: e.dashed, dash: e.dash });

describe('line style model', () => {
  it('keeps good values and drops bad colours, widths and dashes', () => {
    const one = (extra: object) => diagram(line(extra)).edges[0];
    expect(one({ color: '#d13212', width: 4, dash: 'dotted' })).toMatchObject({ color: '#D13212', width: 4, dashed: true, dash: 'dotted' });
    for (const color of ['red', '#f00', '#12345678', 'none', 'url(#x)', '#D13212" onload="x', 7]) expect(one({ color }), String(color)).not.toHaveProperty('color');
    for (const width of [0, 0.4, 6.5, 40, -1, NaN, '4', 1.6]) expect(one({ width }), String(width)).not.toHaveProperty('width');
    expect(one({ width: 2.3 }).width).toBe(2.5);
    expect(one({ dash: 'wavy' })).not.toHaveProperty('dash');
    expect(one({ dash: 'wavy' })).not.toHaveProperty('dashed');
    expect(one({ dash: 'dashed' })).toMatchObject({ dashed: true });
    expect(one({})).toEqual({ id: 'e', from: 'a', to: 'b' });
  });

  it('stores dotted as dashed too, and solid as nothing', () => {
    const e = line();
    setDash(e, 'dotted');
    expect(e).toMatchObject({ dashed: true, dash: 'dotted' });
    setDash(e, 'dashed');
    expect(e).toEqual({ ...line(), dashed: true });
    setDash(e, 'solid');
    expect(e).toEqual(line());
    expect(styleOfLine(e)).toBeUndefined();
  });
});

describe('diagrams saved before there were line styles', () => {
  it('render byte for byte as they did', () => {
    const d = validateDiagram(fixture('legacy-lines.json'));
    const was = fixture('legacy-lines-render.json');
    expect(ARROW_DEFS).toBe(was.defs);
    expect(renderEdges(d)).toBe(was.plain);
    expect(renderEdges(d, new Set(['e1', 'e2']))).toBe(was.selected);
  });

  it('keep dashed lines dashed, and a protected file is still intact', async () => {
    const d = validateDiagram(fixture('legacy-lines.json'));
    expect(d.edges.filter((e) => e.dashed).map((e) => e.id)).toEqual(['e2', 'e4']);
    expect((await unlock(d, 'legacy-pass-1'))?.intact).toBe(true);
  });

  it('a styled protected diagram reopens intact, and a changed colour is noticed', async () => {
    const d = validateDiagram(fixture('legacy-lines.json'));
    const { key } = (await unlock(d, 'legacy-pass-1'))!;
    Object.assign(d.edges[0], { width: 3, color: '#0972D3', dash: 'dotted', dashed: true });
    d.protection!.mac = sign(key, d);
    const again = validateDiagram(JSON.parse(JSON.stringify(d)));
    expect((await unlock(again, 'legacy-pass-1'))?.intact).toBe(true);
    again.edges[0].color = '#D13212';
    expect((await unlock(again, 'legacy-pass-1'))?.intact).toBe(false);
  });
});

describe('rendering a styled line', () => {
  it('draws colour, thickness, dots and coloured heads at both ends', () => {
    const d = diagram(line({ color: '#D13212', width: 4, dashed: true, dash: 'dotted', arrowheads: 'both', label: 'HTTPS' }));
    const svg = renderEdges(d);
    const size = headSize(4);
    expect(size).toBe(20);
    expect(svg).toContain('stroke="#D13212" stroke-width="4" stroke-linejoin="round" stroke-dasharray="4 6"');
    expect(svg).not.toContain('marker-');
    const heads = [...svg.matchAll(/<path class="arrowhead" d="M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)Z" fill="#D13212"\/>/g)].map((m) => m.slice(1).map(Number));
    expect(heads).toHaveLength(2);
    // From a's right side (80,20) to b's left side (400,20): tips on the ends, bases one head back.
    expect(heads[0]).toEqual([400, 20, 380, 30, 380, 10]);
    expect(heads[1]).toEqual([80, 20, 100, 10, 100, 30]);
    // The line stops inside each head, well short of the tips; the hit area runs the whole way.
    expect(svg).toContain('points="99,20 381,20" fill="none" stroke="#D13212"');
    expect(svg).toContain('points="80,20 400,20" fill="none" stroke="transparent"');
    expect(svg).toContain('fill="#232F3E" text-anchor="middle">HTTPS');
  });

  it('grows the head and the dashes with the thickness', () => {
    expect([0.5, 1.6, 6].map(headSize)).toEqual([9.5, 12.8, 26]);
    expect(dashArray('dashed', 1.6)).toBe('6 4');
    expect(dashArray('dashed', 6)).toBe('22.5 15');
    expect(dashArray('dotted', 6)).toBe('6 9');
    expect(dashArray('solid', 6)).toBe('');
  });

  it('keeps the colour of a selected line, with a halo around it', () => {
    const svg = renderEdges(diagram(line({ color: '#8C4FFF' })), new Set(['e']));
    expect(svg).toContain('class="edge selected"');
    expect(svg).toContain('class="halo"');
    expect(svg).toContain('stroke="#8C4FFF" stroke-width="1.6"');
  });

  it('is carried into SVG and HTML exports, which need nothing from outside', () => {
    const d = diagram(line({ color: '#ED7100', width: 5, dashed: true }));
    for (const out of [exportSvg(lib, d), exportHtml(lib, d)]) {
      expect(out).toContain('stroke="#ED7100" stroke-width="5"');
      expect(out).toContain('stroke-dasharray="18.8 12.5"');
      expect(out).toMatch(/class="arrowhead" d="[^"]+" fill="#ED7100"/);
    }
  });

  it('survives copying and the undo history', () => {
    const d = diagram(line({ color: '#ED7100', width: 5, dashed: true, dash: 'dotted' }));
    insertFragment(lib, d, selectedFragment(d, new Set(['a', 'b', 'e'])), 30, 30);
    expect(style(d.edges[1])).toEqual(style(d.edges[0]));
    const art = new Artwork();
    expect(style(restoreSnapshot(snapshot(d, art), art).edges[0])).toEqual(style(d.edges[0]));
  });
});

describe('Visio', () => {
  const back = async (d: Diagram) => (await readVsdx(await exportVsdx(lib, d, async () => PNG))).pages[0].diagram.edges[0];

  it('gets the same style back from a file it wrote', async () => {
    const styles: Array<Partial<DiagramEdge>> = [
      {},
      { color: '#D13212', width: 4 },
      { color: '#000000', width: 0.5, dashed: true },
      { width: 1.5, dashed: true, dash: 'dotted', arrowheads: 'both' },
      { color: '#8C4FFF', width: 6 },
      { width: 1 },
    ];
    for (const s of styles) expect(style(await back(diagram(line(s)))), JSON.stringify(s)).toEqual(style(line(s)));
  });

  it('leaves the lines of other drawings plain unless the file says otherwise', async () => {
    const connector = (id: number, cells: string) =>
      `<Shape ID="${id}">${c('BeginX', 1)}${c('BeginY', id)}${c('EndX', 3)}${c('EndY', id)}${c('EndArrow', 4)}${cells}${geo(poly([0, 0], [2, 0]), 0, { NoFill: 1 })}</Shape>`;
    const shapes = [
      connector(1, c('LineColor', '#000000') + c('LineWeight', 0.01)),
      connector(2, c('LineColor', '0') + c('LineWeight', 0.00333)),
      connector(3, c('LineColor', '#5b9bd5', 'THEMEVAL()') + c('LineWeight', 0.010416)),
      connector(4, c('LineColor', '#ff0000') + c('LineWeight', 0.03125) + c('LinePattern', 3)),
      connector(5, c('LineWeight', 0.5)),
    ].join('');
    const edges = (await readVsdx(makeVsdx({ pages: [{ name: 'P', shapes }] }))).pages[0].diagram.edges;
    expect(edges.slice(0, 3).map((e) => styleOfLine(e))).toEqual([undefined, undefined, undefined]);
    expect(style(edges[3])).toEqual({ color: '#FF0000', width: 3, dashed: true, dash: 'dotted' });
    expect(edges[4].width).toBe(6);
  });
});

describe('draw.io', () => {
  it('reads stroke colour, width and dots', async () => {
    const cell = (id: string, s: string) =>
      `<mxCell id="${id}" style="${s}" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="0" y="0" as="sourcePoint"/><mxPoint x="100" y="0" as="targetPoint"/></mxGeometry></mxCell>`;
    const xml = `<mxfile><diagram name="P"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${[
      cell('p', 'html=1;strokeColor=default;strokeWidth=1;'),
      cell('n', 'strokeColor=none;'),
      cell('s', 'strokeColor=#d13212;strokeWidth=3;dashed=1;dashPattern=1 4;'),
      cell('d', 'strokeWidth=12;dashed=1;dashPattern=8 8;'),
    ].join('')}</root></mxGraphModel></diagram></mxfile>`;
    const found = (await readDrawioPages(new TextEncoder().encode(xml)))!;
    const ctx = { matcher: new AwsIconMatcher(lib.icons.values()), presets: [] };
    const edges = convertPage(found.pages[0], ctx, { file: 'x.drawio', source: found.source, pages: ['P'] }).diagram.edges;
    expect(edges.map(style)).toEqual([
      { color: undefined, width: undefined, dashed: undefined, dash: undefined },
      { color: undefined, width: undefined, dashed: undefined, dash: undefined },
      { color: '#D13212', width: 3, dashed: true, dash: 'dotted' },
      { color: undefined, width: 6, dashed: true, dash: undefined },
    ]);
  });
});

describe('pictures', () => {
  it('samples a thick red line and leaves a thin grey one plain', () => {
    const p = new Picture(600, 400)
      .rect({ x: 40, y: 60, w: 100, h: 60 }).rect({ x: 440, y: 60, w: 100, h: 60 })
      .rect({ x: 40, y: 260, w: 100, h: 60 }).rect({ x: 440, y: 260, w: 100, h: 60 })
      .line([141, 90.5], [426, 90.5], '#d13212', 5).head([141, 90.5], [439, 90.5], '#d13212', 18)
      .line([141, 290], [426, 290], '#545b64', 2).head([141, 290], [439, 290]);
    const raster = flatten(p);
    const edges = buildDiagram(readStructure(raster, backgroundColour(raster), []), 1, 'p').diagram.edges;
    expect(edges).toHaveLength(2);
    const [thick, thin] = [...edges].sort((a, b) => Number(!a.color) - Number(!b.color));
    expect(thick).toMatchObject({ color: '#D13212', width: 5 });
    expect(styleOfLine(thin)).toBeUndefined();
  });
});
