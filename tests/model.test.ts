import { describe, expect, it } from 'vitest';
import { deleteNodes, emptyDiagram, moveNodes, reparentAll, resizeNode, validateDiagram, type DiagramNode } from '../src/app/model.ts';
import { exportSvg, exportJson, resolveImage } from '../src/app/render.ts';
import { IconLibrary } from '../src/icon-library/library.ts';
import { loadInstalled } from './helpers.ts';

const g = (id: string, x: number, y: number, w: number, h: number): DiagramNode => ({ id, type: 'group', x, y, w, h, label: id, style: { stroke: '#000', fill: 'none', dash: '', labelColor: '#000', strokeWidth: 2 } });
const n = (id: string, x: number, y: number, iconRef = 'aws/service/amazon-vpc-lattice'): DiagramNode => ({ id, type: 'icon', x, y, w: 48, h: 48, label: id, iconRef });

function sample() {
  const d = emptyDiagram();
  d.nodes.push(g('cloud', 0, 0, 1000, 800), g('vpc', 50, 50, 600, 500), g('subnet', 100, 100, 300, 300), n('a', 150, 150), n('b', 800, 600));
  reparentAll(d);
  return d;
}

describe('groups', () => {
  it('nest by geometry', () => {
    const d = sample();
    const p = (id: string) => d.nodes.find((x) => x.id === id)!.parentId;
    expect([p('cloud'), p('vpc'), p('subnet'), p('a'), p('b')]).toEqual([null, 'cloud', 'vpc', 'subnet', 'cloud']);
  });
  it('move children together', () => {
    const d = sample();
    moveNodes(d, ['vpc'], 10, 20);
    const a = d.nodes.find((x) => x.id === 'a')!;
    expect([a.x, a.y]).toEqual([160, 170]);
    expect(d.nodes.find((x) => x.id === 'b')!.x).toBe(800);
  });
  it('locked groups do not move or delete', () => {
    const d = sample();
    d.nodes.find((x) => x.id === 'vpc')!.locked = true;
    moveNodes(d, ['vpc'], 10, 10);
    resizeNode(d, 'vpc', { x: 0, y: 0, w: 10, h: 10 });
    deleteNodes(d, ['vpc']);
    const vpc = d.nodes.find((x) => x.id === 'vpc')!;
    expect([vpc.x, vpc.w]).toEqual([50, 600]);
  });
  it('resizing a group adopts / releases children', () => {
    const d = sample();
    resizeNode(d, 'subnet', { x: 200, y: 200, w: 200, h: 200 });
    reparentAll(d);
    expect(d.nodes.find((x) => x.id === 'a')!.parentId).toBe('vpc');
  });
  it('deleting a group reattaches children to its parent', () => {
    const d = sample();
    deleteNodes(d, ['subnet']);
    expect(d.nodes.find((x) => x.id === 'a')!.parentId).toBe('vpc');
  });
});

describe('diagram files', () => {
  const lib = new IconLibrary(loadInstalled());
  it('rejects malformed input and escapes labels in exports', () => {
    expect(() => validateDiagram({ hello: 1 })).toThrow();
    const d = sample();
    d.nodes[3].label = '<script>alert(1)</script>';
    const s = exportSvg(lib, validateDiagram(JSON.parse(JSON.stringify(d))));
    expect(s).not.toContain('<script>');
    expect(s).toContain('&lt;script&gt;');
    expect(s).not.toMatch(/href="(?!data:|#)/);
  });
  it('JSON export embeds icons so it renders without the library entry', () => {
    const d = sample();
    d.nodes.push(n('gone', 0, 0, 'aws/service/does-not-exist-anymore'));
    const parsed = validateDiagram(JSON.parse(exportJson(lib, d)));
    const emptyLib = new IconLibrary({ ...loadInstalled(), manifest: { ...loadInstalled().manifest, icons: [] } });
    expect(resolveImage(emptyLib, parsed, 'aws/service/amazon-vpc-lattice').via).toBe('embedded');
    expect(resolveImage(lib, parsed, 'aws/service/does-not-exist-anymore').via).toBe('missing');
  });
});
