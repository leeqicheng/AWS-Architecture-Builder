import { describe, expect, it } from 'vitest';
import { readVsdx, OLD_VISIO, LIMITS } from '../src/app/vsdx-import.ts';
import { exportVsdx } from '../src/app/vsdx-export.ts';
import { readZip } from '../src/icon-library/core/zip.ts';
import { parseXml } from '../src/app/drawio.ts';
import { flatten } from '../src/app/outline.ts';
import { SHAPES } from '../src/app/shapes.ts';
import { renderNodes, exportSvg, exportJson } from '../src/app/render.ts';
import { routeAll } from '../src/app/routing.ts';
import { emptyDiagram, layerOf, validateDiagram, type Diagram, type DiagramNode } from '../src/app/model.ts';
import { Artwork, restoreSnapshot, snapshot } from '../src/app/history.ts';
import { insertFragment, selectedFragment } from '../src/app/clipboard.ts';
import { protect, unlock } from '../src/app/protect.ts';
import { IconLibrary } from '../src/icon-library/library.ts';
import { loadInstalled, makeZip } from './helpers.ts';
import { c, geo, makeVsdx, PNG, poly, rectGeo, row, shape, stencil } from './vsdx-fixtures.ts';

const lib = new IconLibrary(loadInstalled(), []);
const near = (actual: number, expected: number, what = '') => expect(Math.abs(actual - expected), `${what}: ${actual} not ${expected}`).toBeLessThan(1);
const at = (n: DiagramNode, x: number, y: number, w: number, h: number) => {
  near(n.x, x, `${n.label} x`);
  near(n.y, y, `${n.label} y`);
  near(n.w, w, `${n.label} w`);
  near(n.h, h, `${n.label} h`);
};
const text = (t: string) => `<Text><cp IX="0"/>${t}<pp IX="0"/>\n</Text>`;
const fileShape = (d: Diagram, n: DiagramNode) => d.fileShapes![n.box!.shape.slice(5)];
const points = (d: Diagram, n: DiagramNode) => fileShape(d, n).paths.flatMap((p) => flatten(p.d).flat());

/** Every kind of shape on one 11 × 8 inch page: a shape centred at (x, y) lands at 96x, 96(8 − y). */
function page(): Uint8Array {
  const shapes = [
    shape(1, 1, 7, 1, 0.5, rectGeo(1, 0.5) + c('FillForegnd', '#ff0000') + c('LineColor', '2') + c('LinePattern', 2) + c('LineWeight', 0.03125) + `<Section N="Character"><Row IX="0">${c('Color', '#0000ff')}${c('Size', 0.25)}${c('Style', 1)}</Row></Section>` + text('Rect')),
    shape(2, 3, 7, 1, 0.5, geo(row('Ellipse', 1, { X: 0.5, Y: 0.25, A: 1, B: 0.25, C: 0.5, D: 0.5 })) + text('Oval')),
    shape(3, 5, 7, 1, 1, geo(poly([0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5], [0.5, 0])) + text('Diamond')),
    shape(4, 7, 7, 2, 1, geo(row('RelMoveTo', 1, { X: 0, Y: 0 }) + row('RelLineTo', 2, { X: 1, Y: 0 }) + row('RelLineTo', 3, { X: 0.5, Y: 1 }) + row('RelLineTo', 4, { X: 0, Y: 0 })) + text('Rel')),
    // A half disc: the arc bulges 0.5 above the chord at y = 0.5.
    shape(5, 1, 5, 1, 1, geo(poly([0, 0], [1, 0], [1, 0.5]) + row('ArcTo', 4, { X: 0, Y: 0.5, A: 0.5 }) + row('LineTo', 5, { X: 0, Y: 0 })) + text('Arc')),
    // Half an ellipse twice as wide as high, on top of a flat base.
    shape(6, 3, 5, 2, 1, geo(row('MoveTo', 1, { X: 0, Y: 0 }) + row('EllipticalArcTo', 2, { X: 2, Y: 0, A: 1, B: 1, C: 0, D: 1 }) + row('LineTo', 3, { X: 0, Y: 0 })) + text('Elliptic')),
    shape(7, 5, 5, 1, 1, geo(poly([0, 0], [1, 0], [0, 1], [0, 0])) + c('Angle', Math.PI / 2) + text('Turned')),
    // An instance of the master that only says its place and width; the rest is inherited.
    `<Shape ID="8" Master="3" NameU="Sheet.8">${c('PinX', 7)}${c('PinY', 5)}${c('Width', 2)}${text('Instance')}</Shape>`,
    `<Shape ID="9" Type="Group">${c('PinX', 2)}${c('PinY', 3)}${c('Width', 2)}${c('Height', 1)}${c('LocPinX', 1)}${c('LocPinY', 0.5)}<Shapes>` +
      shape(10, 0.5, 0.5, 1, 1, rectGeo(1, 1) + text('Left')) + shape(11, 1.5, 0.5, 1, 1, rectGeo(1, 1) + text('Right')) + '</Shapes></Shape>',
    shape(12, 5, 3, 1.5, 0.5, c('LinePattern', 0) + c('FillPattern', 0) + text('Just words')),
    `<Shape ID="13">${c('BeginX', 1.5)}${c('BeginY', 7)}${c('EndX', 2.5)}${c('EndY', 7)}${c('PinX', 2)}${c('PinY', 7)}${c('Width', 1)}${c('Height', 0)}${c('EndArrow', 4)}${geo(poly([0, 0], [1, 0]), 0, { NoFill: 1 })}${text('flows')}</Shape>`,
    `<Shape ID="14">${c('BeginX', 1)}${c('BeginY', 1)}${c('EndX', 3)}${c('EndY', 2)}${c('BeginArrow', 4)}${c('LinePattern', 2)}${geo(poly([0, 0], [2, 1]), 0, { NoFill: 1 })}</Shape>`,
    `<Shape ID="15" Type="Foreign">${c('PinX', 8)}${c('PinY', 2)}${c('Width', 3)}${c('Height', 2)}<ForeignData ForeignType="Bitmap" CompressionType="PNG"><Rel r:id="rId1"/></ForeignData></Shape>`,
  ].join('');
  const connects = `<Connect FromSheet="13" FromCell="BeginX" ToSheet="1" ToCell="PinX"/><Connect FromSheet="13" FromCell="EndX" ToSheet="2" ToCell="PinX"/>`;
  const master = shape(5, 1, 1, 1, 1, geo(row('MoveTo', 1, { X: 0, Y: 0 }) + `<Row T="LineTo" IX="2">${c('X', 1, 'Width*1')}${c('Y', 0)}</Row>` + row('LineTo', 3, { X: 0.25, Y: 1 }) + row('LineTo', 4, { X: 0, Y: 0 })) + c('FillForegnd', '#00ff00'));
  return makeVsdx({ pages: [{ name: 'Main', shapes, connects, rels: [['image', '../media/image1.png']] }], masters: [{ id: 3, name: 'Wedge', shapes: master }], media: { 'image1.png': PNG } });
}

describe('opening a Visio drawing', () => {
  it('draws every shape from the file, in the app’s coordinates', async () => {
    const { pages, report } = await readVsdx(page(), 'test.vsdx');
    expect(pages.map((p) => p.name)).toEqual(['Main']);
    const d = pages[0].diagram;
    const by = (label: string) => d.nodes.find((n) => n.label === label)!;

    at(by('Rect'), 48, 72, 96, 48);
    expect(by('Rect').box).toMatchObject({ shape: 'rect', fill: '#ff0000', stroke: '#FF0000', dash: '6 4', strokeWidth: 3, fontColor: '#0000ff', fontSize: 24, bold: true });
    at(by('Oval'), 240, 72, 96, 48);
    expect(by('Oval').box!.shape).toBe('ellipse');
    expect(by('Oval').box).toMatchObject({ fill: '#FFFFFF', stroke: '#545B64' });

    for (const label of ['Diamond', 'Rel', 'Arc', 'Elliptic', 'Turned', 'Instance']) {
      expect(by(label).box!.shape, label).toMatch(/^file:/);
      for (const [x, y] of points(d, by(label))) {
        for (const v of [x, y]) expect(v > -0.001 && v < 1.001, `${label} ${x},${y}`).toBe(true);
      }
    }
    at(by('Diamond'), 432, 48, 96, 96);
    expect(fileShape(d, by('Diamond')).paths).toEqual([{ d: 'M0.5 1L1 0.5L0.5 0L0 0.5L0.5 1Z', fill: true, stroke: true }]);
    at(by('Rel'), 576, 48, 192, 96);
    expect(fileShape(d, by('Rel')).paths[0].d).toBe('M0 1L1 1L0.5 0L0 1Z');
    // The arc reaches the top of the box, above its middle.
    at(by('Arc'), 48, 240, 96, 96);
    near(Math.min(...points(d, by('Arc')).map((p) => p[1])) * 96, 0, 'arc top');
    at(by('Elliptic'), 192, 240, 192, 96);
    near(Math.min(...points(d, by('Elliptic')).map((p) => p[1])) * 96, 0, 'ellipse top');
    expect(points(d, by('Elliptic')).some(([x, y]) => Math.abs(x - 0.5) < 0.02 && y < 0.02)).toBe(true);
    // Turned a quarter anticlockwise: the right angle goes from bottom left to bottom right.
    at(by('Turned'), 432, 240, 96, 96);
    expect(fileShape(d, by('Turned')).paths[0].d).toBe('M1 1L1 0L0 1L1 1Z');
    at(by('Instance'), 576, 240, 192, 96);
    expect(by('Instance').box!.fill).toBe('#00ff00');
    expect(fileShape(d, by('Instance')).name).toBe('Wedge');
    // The master's "follows the width" corner is scaled; the constant one is not.
    expect(fileShape(d, by('Instance')).paths[0].d).toBe('M0 1L1 1L0.125 0L0 1Z');

    at(by('Left'), 96, 432, 96, 96);
    at(by('Right'), 192, 432, 96, 96);
    expect(by('Just words').box).toMatchObject({ shape: 'text', fill: 'none', stroke: 'none' });
    at(by('Just words'), 408, 456, 144, 48);

    const picture = d.nodes.find((n) => n.type === 'image')!;
    at(picture, 624, 480, 288, 192);
    expect(d.embeddedIcons![picture.iconRef!]).toMatchObject({ mime: 'image/png', payload: Buffer.from(PNG).toString('base64') });

    expect(d.edges).toHaveLength(2);
    expect(d.edges[0]).toMatchObject({ from: by('Rect').id, to: by('Oval').id, label: 'flows' });
    expect(d.edges[0].arrowheads).toBeUndefined();
    expect(d.edges[1]).toMatchObject({ from: '', to: '', fromPoint: { x: 96, y: 672 }, toPoint: { x: 288, y: 576 }, dashed: true, arrowheads: 'start', route: 'straight' });
    expect(report).toMatchObject({ file: 'test.vsdx', connectors: 2, pictures: 1, shapes: 11 });
    // The result survives its own validation, and draws.
    expect(validateDiagram(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(renderNodes(lib, d, 'icon').match(/<path class="shape"/g)!.length).toBe(6);
  });

  it('reads a stencil as shapes to add', async () => {
    const r = await readVsdx(stencil(), 'tools.vssx');
    expect(r.pages).toEqual([]);
    const shapes = Object.values(r.stencil!);
    expect(shapes.map((s) => s.name)).toEqual(['Test triangle', 'Test badge']);
    expect(shapes[0]).toMatchObject({ w: 96, h: 96, paths: [{ d: 'M0 1L1 1L0.5 0L0 1Z', fill: true, stroke: true }] });
    expect(shapes[1]).toMatchObject({ w: 192, h: 96 });
    expect(shapes[1].paths.map((p) => p.fill)).toEqual([true, false]);
  });

  it('makes one page of each, and leaves a stencil alone when the pages have shapes', async () => {
    const one = shape(1, 1, 1, 1, 1, rectGeo(1, 1));
    const r = await readVsdx(makeVsdx({ pages: [{ name: 'A', shapes: one }, { name: 'Empty', shapes: '' }, { name: 'B', shapes: one }] }));
    expect(r.pages.map((p) => p.name)).toEqual(['A', 'B']);
    expect(r.stencil).toBeUndefined();
    expect(r.report.notes.join()).toContain('Empty');
  });

  it('marks what it cannot show instead of dropping it', async () => {
    const shapes = shape(1, 1, 1, 1, 1, geo(row('Mystery', 1, { X: 1, Y: 1 })), 'NameU="Odd.3"') + `<Shape ID="2" Type="Foreign">${c('PinX', 3)}${c('PinY', 1)}${c('Width', 1)}${c('Height', 1)}<ForeignData ForeignType="EnhMetaFile"><Rel r:id="rId1"/></ForeignData></Shape>`;
    const r = await readVsdx(makeVsdx({ pages: [{ name: 'A', shapes, rels: [['image', '../media/a.emf']] }], media: { 'a.emf': new Uint8Array([1, 0, 0, 0, 9, 9]) } }));
    expect(r.pages[0].diagram.nodes.map((n) => [n.type, n.label])).toEqual([['box', 'Odd'], ['box', 'Picture']]);
    expect(r.report.notes.join(' ')).toMatch(/Mystery.*Odd.*EMF/s);
  });
});

describe('a hostile file', () => {
  it('is refused when it is not a ZIP package or is the old binary format', async () => {
    await expect(readVsdx(new TextEncoder().encode('just text'))).rejects.toThrow(OLD_VISIO);
    await expect(readVsdx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).rejects.toThrow(OLD_VISIO);
    await expect(readVsdx(makeZip({ 'hello.txt': 'hi' }))).rejects.toThrow('not a Visio drawing');
  });

  it('is refused when a part says it is bigger than the cap, or holds entity declarations', async () => {
    const zip = makeZip({ 'visio/document.xml': '<VisioDocument/>' });
    const view = new DataView(zip.buffer);
    for (let i = 0; i + 46 < zip.length; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, LIMITS.xml + 1, true);
    await expect(readVsdx(zip)).rejects.toThrow('size limit');
    await expect(readVsdx(makeZip({ 'visio/document.xml': '<!DOCTYPE a [<!ENTITY x "y">]><VisioDocument/>' }))).rejects.toThrow('not allowed');
    await expect(readVsdx(makeZip({ 'visio/document.xml': '<VisioDocument>' + '<a>'.repeat(100_000) }))).rejects.toThrow('cannot be read');
    await expect(readVsdx(makeZip({ 'visio/document.xml': `<VisioDocument><a ${'x'.repeat(100_000)}/></VisioDocument>` }))).rejects.toThrow('cannot be read');
  });

  it('cannot put markup into a path or a colour', async () => {
    const shapes = shape(1, 1, 1, 1, 1, geo(row('MoveTo', 1, { X: '0&quot; onload=&quot;x', Y: 0 }) + row('LineTo', 2, { X: '&lt;script&gt;', Y: 1 }) + row('LineTo', 3, { X: 1, Y: 0 })) + c('FillForegnd', '&quot;&gt;&lt;script&gt;') + c('LineColor', 'url(javascript:x)'));
    const d = (await readVsdx(makeVsdx({ pages: [{ name: 'A', shapes }] }))).pages[0].diagram;
    const out = exportSvg(lib, d);
    expect(out).not.toMatch(/script|onload|javascript/);
  });

  it('is capped at thousands of shapes without hanging', async () => {
    const shapes = Array.from({ length: 100_000 }, (_, i) => `<Shape ID="${i}">${c('PinX', 1)}${c('PinY', 1)}${c('Width', 1)}${c('Height', 1)}<Text>x</Text></Shape>`).join('');
    const r = await readVsdx(makeVsdx({ pages: [{ name: 'A', shapes }] }));
    expect(r.pages[0].diagram.nodes.length).toBe(LIMITS.shapes);
    expect(r.report.notes.join()).toContain(`first ${LIMITS.shapes}`);
  }, 30_000);
});

describe('file shapes in a diagram', () => {
  const good = { name: 'Arc', w: 40, h: 20, paths: [{ d: 'M0 0A0.5 0.5 0 0 1 1 0L1 1Z', fill: true, stroke: true }] };
  const node = (shapeId: string): DiagramNode => ({ id: shapeId, type: 'box', x: 0, y: 0, w: 40, h: 20, label: '', parentId: null, box: { shape: shapeId, fill: '#FFFFFF', stroke: '#000000', dash: '', fontColor: '#000000', fontSize: 12 } });
  const sample = (): Diagram => validateDiagram({
    ...emptyDiagram(),
    nodes: [node('file:ok'), node('file:bad'), node('file:missing'), node('file:__proto__')],
    fileShapes: { ok: good, bad: { ...good, paths: [{ d: 'M0 0"/><script>', fill: true, stroke: true }] }, spare: good, 'no good key': good },
  });

  it('keeps valid ones, drops bad path data and turns a missing one into a rectangle', () => {
    const d = sample();
    expect(Object.keys(d.fileShapes!)).toEqual(['ok', 'spare']);
    expect(d.nodes.map((n) => n.box!.shape)).toEqual(['file:ok', 'rect', 'rect', 'rect']);
    // Arcs are stored as curves.
    expect(d.fileShapes!.ok.paths[0].d).toMatch(/^M0 0C[-\d. C]+L1 1Z$/);
    expect(validateDiagram(JSON.parse(JSON.stringify(d)))).toEqual(d);
    for (const bad of ['M0 0l1 1', 'M0 0L1e9 0', 'L0 0', 'M0', 'M0 0H5']) {
      expect(validateDiagram({ ...emptyDiagram(), nodes: [], fileShapes: { x: { ...good, paths: [{ d: bad }] } } }).fileShapes, bad).toBeUndefined();
    }
  });

  it('travels with undo snapshots, copy and paste, saving and the password signature', async () => {
    const d = sample();
    const artwork = new Artwork();
    const json = snapshot(d, artwork);
    expect(json).not.toContain('M0 0C');
    expect(restoreSnapshot(json, artwork)).toEqual(d);
    expect(validateDiagram(JSON.parse(exportJson(lib, d))).fileShapes).toEqual(d.fileShapes);
    const fragment = selectedFragment(d, new Set(['file:ok']));
    expect(Object.keys(fragment.fileShapes!)).toEqual(['ok']);
    const other = emptyDiagram();
    insertFragment(lib, other, validateDiagram(JSON.parse(exportJson(lib, fragment))), 0, 0);
    expect(other.fileShapes![other.nodes[0].box!.shape.slice(5)]).toEqual(d.fileShapes!.ok);
    // Another shape under the same key keeps its own.
    const clash = validateDiagram({ ...emptyDiagram(), nodes: [], fileShapes: { ok: { ...good, paths: [{ d: 'M0 0L1 1', fill: false, stroke: true }] } } });
    insertFragment(lib, clash, fragment, 0, 0);
    expect(clash.nodes[0].box!.shape).not.toBe('file:ok');
    expect(Object.keys(clash.fileShapes!)).toHaveLength(2);

    d.protection = (await protect(d, 'secret', 1000)).protection;
    expect((await unlock(validateDiagram(JSON.parse(JSON.stringify(d))), 'secret'))!.intact).toBe(true);
    const tampered = JSON.parse(JSON.stringify(d));
    tampered.fileShapes.ok.paths[0].d = 'M0 0L1 1L0 1Z';
    expect((await unlock(validateDiagram(tampered), 'secret'))!.intact).toBe(false);
  });

  it('ends lines on the outline', () => {
    const d = validateDiagram({ ...emptyDiagram(), nodes: [{ ...node('file:t'), id: 't', w: 100, h: 100 }], edges: [{ id: 'e', from: '', fromPoint: { x: -100, y: 20 }, to: 't', route: 'straight' }], fileShapes: { t: { name: 'T', w: 1, h: 1, paths: [{ d: 'M0.5 0L1 1L0 1Z', fill: true, stroke: true }] } } });
    const end = routeAll(d).get('e')!.at(-1)!;
    // The left side of the triangle runs from (50, 0) to (0, 100).
    near(end[0], 50 - end[1] / 2, 'on the side');
  });
});

/** One node of each type and every catalogue shape, with lines of every kind. */
function everything(): Diagram {
  const d = emptyDiagram('Round <trip> & "back"');
  const box = (id: string, shapeId: string, x: number, y: number, label: string): DiagramNode => ({ id, type: 'box', x, y, w: 120, h: 80, label, parentId: null, box: { shape: shapeId, fill: shapeId === 'text' ? 'none' : '#FFEECC', stroke: shapeId === 'text' ? 'none' : '#123456', dash: '', fontColor: '#232F3E', fontSize: 12, align: 'center', valign: 'middle' } });
  SHAPES.forEach((s, i) => d.nodes.push(box(`s${i}`, s.id, (i % 8) * 160, Math.floor(i / 8) * 120, `${s.name} <&>`)));
  d.nodes.push({ id: 'g', type: 'group', x: -20, y: 900, w: 500, h: 260, label: 'VPC "one"', iconRef: 'aws/service/aws-lambda', parentId: null, style: { stroke: '#8C4FFF', fill: 'none', dash: '6 4', labelColor: '#8C4FFF', strokeWidth: 2 } });
  d.nodes.push({ id: 'i', type: 'icon', x: 60, y: 980, w: 64, h: 64, label: 'Handler\nLambda', iconRef: 'aws/service/aws-lambda', parentId: 'g' });
  d.nodes.push({ id: 'j', type: 'icon', x: 300, y: 980, w: 64, h: 64, label: 'Second', iconRef: 'aws/service/aws-lambda', parentId: 'g' });
  d.embeddedIcons = { 'import/p': { name: 'p', mime: 'image/png', payload: Buffer.from(PNG).toString('base64'), provenance: 'test' } };
  d.nodes.push({ id: 'p', type: 'image', x: 600, y: 900, w: 300, h: 200, label: 'photo.png', iconRef: 'import/p', parentId: null });
  d.nodes.push({ id: 'n', type: 'step', x: 160, y: 940, w: 28, h: 28, label: 'First it runs', parentId: null, step: { n: 1, color: '#D13212', target: 'i' } });
  d.nodes.push({ id: 'l', type: 'legend', x: 950, y: 900, w: 320, h: 60, label: 'Steps', parentId: null });
  d.edges.push(
    { id: 'e1', from: 'i', to: 'j', label: 'calls <it>' },
    { id: 'e2', from: 'j', to: 's0', arrowheads: 'both', dashed: true },
    { id: 'e3', from: 's4', to: 's9', arrowheads: 'none' },
    { id: 'e4', from: 's20', to: '', toPoint: { x: 1400, y: 300 }, arrowheads: 'start' },
    { id: 'e5', from: '', fromPoint: { x: 1400, y: 500 }, to: '', toPoint: { x: 1500, y: 600 }, route: 'straight' },
  );
  return d;
}

describe('round trip through Visio', () => {
  it('exports a well-formed package whose relationships all resolve', async () => {
    const bytes = await exportVsdx(lib, everything(), async () => PNG);
    const entries = new Map(readZip(bytes).map((e) => [e.path, e]));
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'docProps/app.xml', 'visio/document.xml', 'visio/pages/pages.xml', 'visio/pages/page1.xml']) expect(entries.has(part), part).toBe(true);
    for (const [path, e] of entries) {
      if (!/\.(xml|rels)$/.test(path)) continue;
      const source = new TextDecoder().decode(await e.read());
      expect(source.startsWith('<?xml'), path).toBe(true);
      expect(wellFormed(source), path).toBe(true);
      // Visio wants each cell of a shape once.
      for (const [own] of source.matchAll(/<Shape [^>]*>.*?<\/Shape>/gs)) {
        const cells = [...own.replace(/<Section.*?<\/Section>/gs, '').matchAll(/<Cell N="(\w+)"/g)].map((m) => m[1]);
        expect(cells.length, own.slice(0, 80)).toBe(new Set(cells).size);
      }
      if (!path.endsWith('.rels')) continue;
      const base = path.replace(/_rels\/[^/]*$/, '');
      for (const r of parseXml(source).children[0].children) {
        const target = new URL(r.attrs.Target, `http://x/${base}`).pathname.slice(1);
        expect(entries.has(target), `${path} -> ${r.attrs.Target}`).toBe(true);
      }
    }
  });

  it('gives back the same shapes and lines', async () => {
    const d = everything();
    const { pages, report } = await readVsdx(await exportVsdx(lib, d, async () => PNG));
    const back = pages[0].diagram;
    expect(back.nodes).toHaveLength(d.nodes.length);
    expect(back.edges).toHaveLength(d.edges.length);
    expect(report.notes).toEqual([]);
    // Draw order: boundaries and pictures first, the rest in order, annotations last.
    const order = [...d.nodes.filter((n) => n.type === 'image'), ...d.nodes.filter((n) => n.type === 'group'), ...d.nodes.filter((n) => n.type === 'box'), ...d.nodes.filter((n) => n.type === 'icon'), ...d.nodes.filter((n) => n.type === 'step' || n.type === 'legend')];
    const dx = back.nodes[order.findIndex((n) => n.id === 'i')].x - d.nodes.find((n) => n.id === 'i')!.x;
    const dy = back.nodes[order.findIndex((n) => n.id === 'i')].y - d.nodes.find((n) => n.id === 'i')!.y;
    const idOf = new Map<string, string>();
    order.forEach((n, i) => {
      const m = back.nodes[i];
      idOf.set(n.id, m.id);
      expect(m.type, n.id).toBe(n.type);
      expect(m.label, n.id).toBe(n.label);
      at(m, n.x + dx, n.y + dy, n.w, n.h);
    });
    d.edges.forEach((e, i) => {
      const m = back.edges[i];
      expect([m.from, m.to], e.id).toEqual([e.from ? idOf.get(e.from) : '', e.to ? idOf.get(e.to) : '']);
      expect(m.arrowheads ?? 'end', e.id).toBe(e.arrowheads ?? 'end');
      expect(!!m.dashed, e.id).toBe(!!e.dashed);
      expect(m.label ?? '', e.id).toBe(e.label ?? '');
      if (e.toPoint) {
        near(m.toPoint!.x, e.toPoint.x + dx, e.id);
        near(m.toPoint!.y, e.toPoint.y + dy, e.id);
      }
    });
    const step = back.nodes.find((n) => n.type === 'step')!;
    expect(step.step).toEqual({ n: 1, color: '#D13212', target: idOf.get('i') });
    const group = back.nodes.find((n) => n.type === 'group')!;
    expect(group.style).toMatchObject({ stroke: '#8C4FFF', fill: 'none', dash: '6 4', labelColor: '#8C4FFF', strokeWidth: 2 });
    expect(back.embeddedIcons![group.iconRef!].mime).toBe('image/png');
    expect(back.nodes.find((n) => n.id === idOf.get('i'))!.parentId).toBe(group.id);
    const kinds = new Map(order.map((n, i) => [n.box?.shape, back.nodes[i].box?.shape]));
    for (const id of ['rect', 'rounded', 'ellipse', 'text']) expect(kinds.get(id), id).toBe(id);
    expect(kinds.get('diamond')).toMatch(/^file:/);
    expect(kinds.get('cylinder')).toMatch(/^file:/);
  });

  it('keeps file shapes and their outline', async () => {
    const first = (await readVsdx(page())).pages[0].diagram;
    const again = (await readVsdx(await exportVsdx(lib, first, async () => PNG))).pages[0].diagram;
    const outline = (d: Diagram, label: string) => {
      const n = d.nodes.find((m) => m.label === label)!;
      return flatten(fileShape(d, n).paths.map((p) => p.d).join('')).flat();
    };
    for (const label of ['Diamond', 'Arc', 'Turned']) {
      const [a, b] = [outline(first, label), outline(again, label)];
      expect(b.length, label).toBe(a.length);
      a.forEach(([x, y], i) => expect(Math.hypot(x - b[i][0], y - b[i][1]), label).toBeLessThan(0.01));
    }
  });
});

/** Every tag closed in order, and no stray markup characters. */
function wellFormed(source: string): boolean {
  const stack: string[] = [];
  const rest = source.replace(/<\?[^>]*\?>/g, '').replace(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g, (_m, close, name, _a, self) => {
    if (close) {
      if (stack.pop() !== name) stack.push('!');
    } else if (!self) stack.push(name);
    return '';
  });
  return !stack.length && !/[<>]/.test(rest) && !/&(?!(amp|lt|gt|quot|#39|#10);)/.test(source);
}

/** Style sheets as Visio writes them: "Normal" takes its line, fill and text from "Theme", which says Themed. */
const themedStyles = (() => {
  const sheet = (id: number, parent: number | null, body: string) => `<StyleSheet ID="${id}"${parent === null ? '' : ` LineStyle="${parent}" FillStyle="${parent}" TextStyle="${parent}"`}>${body}</StyleSheet>`;
  return (
    '<StyleSheets>' +
    sheet(0, null, c('LinePattern', 1) + c('FillPattern', 1) + c('VerticalAlign', 1)) +
    sheet(6, 0, c('LinePattern', 'Themed') + c('LineColor', 'Themed') + c('FillPattern', 'Themed') + c('FillForegnd', 'Themed') + `<Section N="Character"><Row IX="0">${c('Color', 'Themed')}${c('Style', 'Themed')}${c('Size', 0.125)}</Row></Section>`) +
    sheet(3, 6, '') +
    sheet(8, 3, c('LinePattern', 3) + c('LineColor', '#008000')) +
    '</StyleSheets>'
  );
})();
const styled = 'LineStyle="3" FillStyle="3" TextStyle="3"';
const lines = (x1: number, y1: number, x2: number, y2: number) => c('BeginX', x1) + c('BeginY', y1) + c('EndX', x2) + c('EndY', y2);

describe('inherited styles, groups and free lines', () => {
  const read = async (shapes: string, masters?: Array<{ id: number; name: string; shapes: string }>) =>
    (await readVsdx(makeVsdx({ document: themedStyles, pages: [{ name: 'P', shapes }], masters }))).pages[0].diagram;

  it('follows the style sheets, and draws what is Themed solid in the default colours', async () => {
    const d = await read(
      shape(1, 1, 7, 1, 1, rectGeo(1, 1) + text('Plain'), styled) +
        shape(2, 3, 7, 1, 1, rectGeo(1, 1) + text('Named'), 'LineStyle="8" FillStyle="8" TextStyle="3"') +
        shape(3, 5, 7, 1, 1, rectGeo(1, 1) + c('LinePattern', 'Themed') + text('Own')) +
        `<Shape ID="4" Master="2">${c('PinX', 7)}${c('PinY', 7)}${text('Copy')}</Shape>`,
      [{ id: 2, name: 'Box', shapes: shape(5, 0.5, 0.5, 1, 1, rectGeo(1, 1), 'LineStyle="8" FillStyle="3" TextStyle="3"') }],
    );
    const box = (label: string) => d.nodes.find((n) => n.label === label)!.box!;
    for (const label of ['Plain', 'Own']) expect(box(label), label).toMatchObject({ dash: '', stroke: '#545B64', fill: '#FFFFFF', fontColor: '#232F3E', fontSize: 12 });
    for (const label of ['Named', 'Copy']) expect(box(label), label).toMatchObject({ dash: '3 3', stroke: '#008000' });
  });

  it('keeps a group’s own text, on top of its shapes and where its text block says', async () => {
    const group = (id: number, x: number, body: string, label: string) =>
      `<Shape ID="${id}" Type="Group" ${styled}>${c('PinX', x)}${c('PinY', 5)}${c('Width', 2)}${c('Height', 1)}${c('LocPinX', 1)}${c('LocPinY', 0.5)}${body}${text(label)}<Shapes>${shape(id + 1, 1, 0.5, 2, 1, rectGeo(2, 1), styled)}</Shapes></Shape>`;
    const d = await read(
      group(1, 2, c('VerticalAlign', 0) + `<Section N="Paragraph"><Row IX="0">${c('HorzAlign', 0)}</Row></Section>`, 'Over') +
        group(3, 6, c('TxtPinX', 1, 'Width*0.5') + c('TxtPinY', -0.25) + c('TxtWidth', 2, 'Width*1') + c('TxtHeight', 0.5) + c('TxtLocPinX', 1, 'TxtWidth*0.5') + c('TxtLocPinY', 0.25, 'TxtHeight*0.5'), 'Under'),
    );
    const at2 = (label: string) => d.nodes.findIndex((n) => n.label === label);
    const over = d.nodes[at2('Over')];
    expect(over.box).toMatchObject({ shape: 'text', align: 'left', valign: 'top' });
    at(over, 96, 240, 192, 96);
    // Drawn after the group's own rectangle, so it is not covered.
    expect(at2('Over')).toBeGreaterThan(0);
    at(d.nodes[at2('Under')], 480, 336, 192, 48);
  });

  it('shows a line in a group that lies on a filled box', async () => {
    const d = await read(
      `<Shape ID="1" Type="Group">${c('PinX', 3)}${c('PinY', 3)}${c('Width', 4)}${c('Height', 2)}${c('LocPinX', 2)}${c('LocPinY', 1)}<Shapes>` +
        shape(2, 2, 1, 4, 2, rectGeo(4, 2), styled) +
        `<Shape ID="3" ${styled}>${lines(0.5, 0.5, 2.5, 1.5)}${c('PinX', 1.5)}${c('PinY', 1)}${c('Width', 2.236)}${c('Height', 0)}${c('Angle', 0.4636)}${geo(poly([0, 0], [2.236, 0]), 0, { NoFill: 1 })}${text('Across')}</Shape>` +
        '</Shapes></Shape>',
    );
    // The ends are in the group's coordinates: the group's corner is at (1, 2) on an 8 inch page.
    expect(d.edges).toMatchObject([{ label: 'Across', fromPoint: { x: 144, y: 528 }, toPoint: { x: 336, y: 432 } }]);
    expect(d.edges[0].dashed).toBeUndefined();
    // The app draws boxes over lines, so the white box underneath is left unfilled.
    expect(d.nodes[0].box!.fill).toBe('none');
  });
});

describe('faults found with real drawings', () => {
  const line = (id: number, from: [number, number], to: [number, number], extra = '') => {
    const [w, h] = [to[0] - from[0], to[1] - from[1]];
    return `<Shape ID="${id}">${c('BeginX', from[0])}${c('BeginY', from[1])}${c('EndX', to[0])}${c('EndY', to[1])}${c('PinX', from[0] + w / 2)}${c('PinY', from[1] + h / 2)}${c('Width', w)}${c('Height', h)}${c('LocPinX', w / 2)}${c('LocPinY', h / 2)}${extra || geo(poly([0, 0], [w, h]), 0, { NoFill: 1 })}</Shape>`;
  };
  const read = async (shapes: string, extra: { connects?: string; rels?: [string, string][] } = {}) =>
    (await readVsdx(makeVsdx({ pages: [{ name: 'P', shapes, ...extra }], media: { 'image1.png': PNG } }), 'x.vsdx')).pages[0].diagram;

  it('puts a filled shape that lines cross behind them, with what lies under it', async () => {
    const d = await read(
      shape(1, 4, 4, 6, 4, rectGeo(6, 4) + c('FillForegnd', '#e4ffff') + text('Cloud')) +
        shape(2, 3, 4, 2, 2, rectGeo(2, 2) + c('FillForegnd', '#f7cbac') + text('VPC')) +
        shape(3, 3, 4, 0.5, 0.5, rectGeo(0.5, 0.5) + c('FillForegnd', '#d86613') + text('Server')) +
        shape(4, 9, 4, 1, 1, rectGeo(1, 1) + c('FillForegnd', '#d86613') + text('Apart')) +
        `<Shape ID="5" Type="Foreign">${c('PinX', 5.5)}${c('PinY', 4)}${c('Width', 0.5)}${c('Height', 0.5)}<ForeignData ForeignType="Bitmap" CompressionType="PNG"><Rel r:id="rId1"/></ForeignData></Shape>` +
        line(6, [3.25, 4], [8.5, 4]),
      { rels: [['image', '../media/image1.png']] },
    );
    const by = (label: string) => d.nodes.find((n) => n.label === label)!;
    expect(['Cloud', 'VPC', 'Server', 'Apart'].map((l) => !!by(l).box!.behind)).toEqual([true, true, false, false]);
    expect(by('Cloud').box!.fill).toBe('#e4ffff');
    // Behind the lines means under the icon layer, outermost first; the picture on the fill stays in sight.
    expect([by('Cloud'), by('VPC'), by('Server')].map(layerOf)).toEqual(['group', 'group', 'icon']);
    expect(renderNodes(lib, d, 'icon')).not.toContain('Cloud');
    expect(renderNodes(lib, d, 'group').indexOf('Cloud')).toBeLessThan(renderNodes(lib, d, 'group').indexOf('VPC'));
    expect(d.nodes.find((n) => n.iconRef)!.type).toBe('icon');
    expect(validateDiagram(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });

  it('cuts holes where filled parts of one shape overlap', async () => {
    const d = await read(shape(1, 2, 2, 1, 1, rectGeo(1, 1) + geo(poly([0.25, 0.25], [0.75, 0.25], [0.5, 0.75], [0.25, 0.25]), 1) + c('FillForegnd', '#3b48cc')));
    expect(fileShape(d, d.nodes[0]).paths).toHaveLength(1);
    expect(fileShape(d, d.nodes[0]).paths[0].d.match(/M/g)).toHaveLength(2);
  });

  it('keeps small lettering small', async () => {
    const tiny = (size: number) => `<Section N="Character"><Row IX="0">${c('Size', size)}</Row></Section>`;
    const d = await read(shape(1, 2, 2, 1, 1, rectGeo(1, 1) + tiny(3 / 72) + text('three')) + shape(2, 4, 2, 1, 1, rectGeo(1, 1) + tiny(1 / 72) + text('one')));
    expect(d.nodes.map((n) => n.box!.fontSize)).toEqual([4, 4]);
  });

  it('runs a connector where it is drawn, keeping its corners', async () => {
    // The ends say (1,1) to (5,5); the outline, which is what Visio shows, goes right and then up to (3,3).
    const bent = `<Shape ID="1">${c('BeginX', 1)}${c('BeginY', 1)}${c('EndX', 5)}${c('EndY', 5)}${c('PinX', 2)}${c('PinY', 2)}${c('Width', 2)}${c('Height', 2)}${c('LocPinX', 1)}${c('LocPinY', 1)}${geo(poly([0, 0], [1, 0], [2, 0], [2, 2]), 0, { NoFill: 1 })}</Shape>`;
    const d = await read(bent);
    expect(d.edges[0]).toMatchObject({ fromPoint: { x: 96, y: 672 }, toPoint: { x: 288, y: 480 }, points: [{ x: 288, y: 672 }] });
    expect(d.edges[0].route).toBeUndefined();
  });

  it('glues a line meeting a captioned group to its drawing, not to the caption', async () => {
    const d = await read(
      `<Shape ID="1" Type="Group">${c('PinX', 2)}${c('PinY', 2)}${c('Width', 1)}${c('Height', 1)}${c('LocPinX', 0.5)}${c('LocPinY', 0.5)}${text('Server')}<Shapes>${shape(2, 0.5, 0.5, 1, 1, rectGeo(1, 1))}</Shapes></Shape>` + line(3, [2.5, 2], [5, 2]),
      { connects: '<Connect FromSheet="3" FromCell="BeginX" ToSheet="1" ToCell="PinX"/>' },
    );
    const drawing = d.nodes.find((n) => n.box!.shape !== 'text')!;
    expect(d.edges[0].from).toBe(drawing.id);
  });

  it('puts a caption pushed down by blank lines under its drawing', async () => {
    const d = await read(`<Shape ID="1" Type="Group">${c('PinX', 2)}${c('PinY', 2)}${c('Width', 1)}${c('Height', 1)}${c('LocPinX', 0.5)}${c('LocPinY', 0.5)}${text('\n\n\n\n\n\nDrivers')}<Shapes>${shape(2, 0.5, 0.5, 1, 1, rectGeo(1, 1))}</Shapes></Shape>`);
    const [drawing, caption] = [d.nodes.find((n) => n.box!.shape !== 'text')!, d.nodes.find((n) => n.label === 'Drivers')!];
    expect(caption.y + caption.h / 2).toBeGreaterThan(drawing.y + drawing.h * 0.8);
  });
});
