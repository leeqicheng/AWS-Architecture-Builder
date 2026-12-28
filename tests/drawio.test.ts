import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadInstalled } from './helpers.ts';
import { IconLibrary } from '../src/icon-library/library.ts';
import { AwsIconMatcher } from '../src/app/drawio-match.ts';
import {
  convertPage,
  imageDiagram,
  jpegSize,
  labelText,
  parseStyle,
  parseXml,
  readDrawioPages,
  type ImportContext,
  type ImportReport,
} from '../src/app/drawio.ts';
import { byId, validateDiagram, type Diagram, type DiagramNode } from '../src/app/model.ts';

const FIXTURE = readFileSync(join(ROOT, 'tests', 'fixtures', 'aws-sample.drawio'), 'utf8');
const enc = new TextEncoder();

let lib: IconLibrary;
let ctx: ImportContext;
beforeAll(() => {
  lib = new IconLibrary(loadInstalled());
  ctx = { matcher: new AwsIconMatcher(lib.icons.values()), presets: lib.items.flatMap((i) => (i.boundary ? [i.boundary] : [])) };
});

async function importBytes(bytes: Uint8Array, page = 0): Promise<{ diagram: Diagram; report: ImportReport; pages: string[] }> {
  const found = await readDrawioPages(bytes);
  if (!found) throw new Error('no draw.io data');
  const pages = found.pages.map((p) => p.name);
  return { ...convertPage(found.pages[page], ctx, { file: 'sample.drawio', source: found.source, pages }), pages };
}

const byLabel = (d: Diagram, label: string): DiagramNode => {
  const n = d.nodes.find((x) => x.label === label);
  if (!n) throw new Error(`no node "${label}" in ${d.nodes.map((x) => x.label).join(', ')}`);
  return n;
};

async function deflateRaw(text: string): Promise<Uint8Array> {
  const s = new Blob([enc.encode(text)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function deflateZlib(bytes: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

/** draw.io's compressed page format: base64(deflateRaw(encodeURIComponent(xml))). */
async function compressedMxfile(xml: string): Promise<string> {
  const pages = [...xml.matchAll(/<diagram ([^>]*)>([\s\S]*?)<\/diagram>/g)];
  let out = '<mxfile host="app.diagrams.net">';
  for (const [, attrs, body] of pages) out += `<diagram ${attrs}>${b64(await deflateRaw(encodeURIComponent(body.trim())))}</diagram>`;
  return out + '</mxfile>';
}

function pngWithChunk(type: 'tEXt' | 'zTXt' | 'iTXt', data: Uint8Array): Uint8Array {
  const chunk = (t: string, d: Uint8Array) => {
    const out = new Uint8Array(12 + d.length);
    new DataView(out.buffer).setUint32(0, d.length);
    out.set(enc.encode(t), 4);
    out.set(d, 8);
    return out; // CRC left as zero: not checked by the importer
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, 1);
  new DataView(ihdr.buffer).setUint32(4, 1);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk(type, data), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

it('preserves which ends of a draw.io connection have arrowheads', async () => {
  const xml = `<mxGraphModel><root>
    <mxCell id="0"/><mxCell id="1" parent="0"/>
    <mxCell id="a" vertex="1" parent="1"><mxGeometry x="0" y="0" width="80" height="60" as="geometry"/></mxCell>
    <mxCell id="b" vertex="1" parent="1"><mxGeometry x="240" y="0" width="80" height="60" as="geometry"/></mxCell>
    ${['', 'startArrow=block;endArrow=classic;', 'startArrow=block;endArrow=none;', 'startArrow=none;endArrow=none;']
      .map((style, index) => `<mxCell id="e${index}" edge="1" parent="1" source="a" target="b" style="${style}"/>`).join('')}
  </root></mxGraphModel>`;
  const { diagram } = await importBytes(enc.encode(xml));
  expect(diagram.edges.map((e) => e.arrowheads ?? 'end')).toEqual(['end', 'both', 'start', 'none']);
  expect(validateDiagram(diagram).edges.map((e) => e.arrowheads ?? 'end')).toEqual(['end', 'both', 'start', 'none']);
});

describe('draw.io XML helpers', () => {
  it('parses elements, attributes, entities, comments and CDATA', () => {
    const doc = parseXml('<?xml version="1.0"?><!-- c --><a x="1 &amp; 2" y=\'&lt;b&gt;\'><b/><c><![CDATA[<raw>]]>t&#233;xt</c></a>');
    const a = doc.children[0];
    expect(a.name).toBe('a');
    expect(a.attrs).toEqual({ x: '1 & 2', y: '<b>' });
    expect(a.children.map((c) => c.name)).toEqual(['b', 'c']);
    expect(a.children[1].text).toBe('<raw>téxt');
  });

  it('parses styles and HTML labels', () => {
    expect(parseStyle('text;html=1;fontSize=20;').name).toBe('text');
    expect(parseStyle('shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.lambda;').map).toMatchObject({ shape: 'mxgraph.aws4.resourceIcon', resIcon: 'mxgraph.aws4.lambda' });
    expect(labelText('Prod <b>Architecture</b><br>v2', true)).toBe('Prod Architecture\nv2');
    expect(labelText('<div>a&nbsp;b</div><div>c</div>', true)).toBe('a b\nc');
    expect(labelText('plain <b>', false)).toBe('plain <b>');
  });
});

describe('draw.io import (uncompressed .drawio)', () => {
  let d: Diagram;
  let r: ImportReport;
  let pages: string[];
  beforeAll(async () => {
    ({ diagram: d, report: r, pages } = await importBytes(enc.encode(FIXTURE)));
  });

  it('lists every page and imports the first by default', () => {
    expect(pages).toEqual(['Production', 'Disaster recovery']);
    expect(d.name).toBe('Production');
  });

  it('maps AWS shapes onto official icons', () => {
    expect(byLabel(d, 'NAT gateway').iconRef).toBe('aws/resource/amazon-vpc.nat-gateway');
    expect(byLabel(d, 'Order handler').iconRef).toBe('aws/service/aws-lambda');
    expect(byLabel(d, 'Orders table').iconRef).toBe('aws/service/amazon-dynamodb');
    expect(byLabel(d, 'Assets').iconRef).toBe('aws/service/amazon-simple-storage-service');
    expect(byLabel(d, 'Users').iconRef).toBe('aws/general/users');
    expect(r.icons).toBe(5);
    expect(r.exact).toBe(5);
    for (const n of d.nodes.filter((x) => x.type === 'icon')) expect(lib.resolve(n.iconRef!)?.official).toBe(true);
  });

  it('maps AWS groups and labelled plain rectangles onto boundary presets', () => {
    expect(byLabel(d, 'AWS Cloud').preset).toBe('boundary/aws-cloud');
    expect(byLabel(d, 'VPC 10.0.0.0/16').preset).toBe('boundary/virtual-private-cloud-vpc');
    expect(byLabel(d, 'Public subnet').preset).toBe('boundary/public-subnet');
    expect(byLabel(d, 'Private subnet').preset).toBe('boundary/private-subnet');
    // A plain dashed rectangle drawn around other shapes becomes a boundary, keeping draw.io's style.
    const az = byLabel(d, 'Availability Zone 1');
    expect(az.type).toBe('group');
    expect(az.style?.stroke).toBe('#147EBA');
    expect(az.style?.dash).not.toBe('');
    expect(r.groups).toBe(5);
  });

  it('converts relative geometry to absolute and rebuilds nesting', () => {
    const fn = byLabel(d, 'Order handler');
    expect([fn.x, fn.y, fn.w, fn.h]).toEqual([460, 220, 78, 78]);
    expect(byId(d, fn.parentId)?.label).toBe('Private subnet');
    expect(byId(d, byLabel(d, 'NAT gateway').parentId)?.label).toBe('Public subnet');
    expect(byId(d, byLabel(d, 'Public subnet').parentId)?.label).toBe('Availability Zone 1');
    expect(byId(d, byLabel(d, 'Availability Zone 1').parentId)?.label).toBe('VPC 10.0.0.0/16');
    expect(byId(d, byLabel(d, 'VPC 10.0.0.0/16').parentId)?.label).toBe('AWS Cloud');
    expect(byLabel(d, 'Users').parentId).toBeNull();
  });

  it('keeps text, shapes and pictures', () => {
    const title = byLabel(d, 'Prod Architecture\nv2');
    expect(title.type).toBe('box');
    expect(title.box).toMatchObject({ shape: 'text', fontSize: 20, bold: true, align: 'left' });
    expect(byLabel(d, 'Runbook').box).toMatchObject({ shape: 'rounded', fill: '#fff2cc', stroke: '#d6b656' });
    // Children of an invisible draw.io group are placed absolutely.
    const onPrem = byLabel(d, 'On-prem');
    expect([onPrem.x, onPrem.y, onPrem.box?.shape]).toEqual([-160, 420, 'ellipse']);
    expect(byLabel(d, 'Cloud').x).toBe(-80);
    expect(byLabel(d, 'Cloud').box?.shape).toBe('cloud');
    expect(r.skipped.some((s) => s.includes('cloud'))).toBe(false);
    const pic = d.nodes.find((n) => n.type === 'image')!;
    expect(d.embeddedIcons?.[pic.iconRef!]?.mime).toBe('image/png');
    expect(r.images).toBe(1);
  });

  it('reports AWS shapes without an official icon instead of guessing', () => {
    expect(r.unmapped).toEqual([{ label: 'Legacy thing', drawio: 'totally_unknown_widget' }]);
    expect(byLabel(d, 'Legacy thing').type).toBe('box');
  });

  it('keeps connections with labels, dash style and free endpoints', () => {
    const id = (l: string) => byLabel(d, l).id;
    const edge = (a: string, b: string) => d.edges.find((e) => e.from === id(a) && e.to === id(b));
    expect(edge('Users', 'NAT gateway')?.label).toBe('HTTPS');
    expect(edge('NAT gateway', 'Order handler')).toMatchObject({ label: 'egress', dashed: true });
    expect(edge('Order handler', 'Orders table')).toBeTruthy();
    // draw.io waypoints are kept; a straight draw.io edge with waypoints stays straight through them.
    expect(edge('Order handler', 'Assets')).toMatchObject({ route: 'straight', points: [{ x: 860, y: 120 }] });
    // Edges without waypoints are routed around shapes.
    expect(edge('Users', 'NAT gateway')?.route).toBeUndefined();
    expect(edge('On-prem', 'Cloud')).toBeTruthy();
    expect(r.edges).toBe(6);
    expect(d.edges.find((e) => e.label === 'dangling')).toMatchObject({ from: id('Assets'), toPoint: { x: 1100, y: 300 } });
  });

  it('produces a valid diagram that survives save and reopen', () => {
    const again = validateDiagram(JSON.parse(JSON.stringify(d)));
    expect(again.nodes.length).toBe(d.nodes.length);
    expect(again.edges.length).toBe(d.edges.length);
    expect(again.nodes.find((n) => n.type === 'box')?.box).toBeTruthy();
    expect(Object.keys(again.embeddedIcons ?? {})).toEqual(Object.keys(d.embeddedIcons ?? {}));
  });

  it('imports another page on request', async () => {
    const { diagram } = await importBytes(enc.encode(FIXTURE), 1);
    expect(diagram.name).toBe('Disaster recovery');
    expect(diagram.nodes.map((n) => n.iconRef)).toEqual(['aws/service/amazon-simple-storage-service']);
  });
});

describe('draw.io import: drawing shapes', () => {
  const cases: Array<[string, string]> = [
    ['rhombus;', 'diamond'],
    ['shape=hexagon;', 'hexagon'],
    ['shape=cylinder3;', 'cylinder'],
    ['ellipse;shape=cloud;', 'cloud'],
    ['shape=parallelogram;', 'parallelogram'],
    ['shape=trapezoid;', 'trapezoid'],
    ['shape=document;', 'document'],
    ['shape=process;', 'predefined-process'],
    ['shape=callout;', 'callout'],
    ['shape=note;', 'note'],
    ['shape=cube;', 'cube'],
    ['shape=step;', 'chevron'],
    ['triangle;direction=north;', 'triangle'],
    ['triangle;direction=south;', 'merge'],
    ['shape=mxgraph.flowchart.decision;', 'decision'],
    ['shape=mxgraph.flowchart.on-page_reference;', 'connector'],
    ['shape=mxgraph.flowchart.summing_function;', 'summing-junction'],
  ];

  async function convert(cells: string) {
    const xml = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`;
    return convertPage((await readDrawioPages(enc.encode(xml)))!.pages[0], ctx, { file: 'x', source: 'drawio', pages: [] });
  }
  const cell = (id: string, style: string, x = 0, size = 80) => `<mxCell id="${id}" value="${id}" style="${style}" vertex="1" parent="1"><mxGeometry x="${x}" y="0" width="${size}" height="${size}" as="geometry"/></mxCell>`;

  it('maps common shapes onto the drawing shapes, without reporting them', async () => {
    const { diagram, report } = await convert(cases.map(([style], i) => cell(`c${i}`, style, i * 100)).join(''));
    expect(diagram.nodes.map((n) => n.box?.shape)).toEqual(cases.map(([, shape]) => shape));
    expect(report.skipped).toEqual([]);
    expect(validateDiagram(diagram).nodes.map((n) => n.box?.shape)).toEqual(cases.map(([, shape]) => shape));
  });

  it('keeps a diamond drawn around another shape, and still reports what it cannot draw', async () => {
    const { diagram, report } = await convert(cell('big', 'rhombus;', 0, 300) + cell('small', 'rounded=0;', 100, 40) + cell('east', 'triangle;', 600));
    expect(diagram.nodes.map((n) => [n.type, n.box?.shape])).toEqual([['box', 'diamond'], ['box', 'rect'], ['box', 'rect']]);
    expect(report.skipped).toEqual([]);
  });
});

describe('draw.io import: other containers', () => {
  const summary = (d: Diagram) => d.nodes.map((n) => `${n.type}:${n.label}:${n.iconRef ?? n.preset ?? ''}:${n.x},${n.y}`).sort();
  let reference: string[];
  beforeAll(async () => {
    reference = summary((await importBytes(enc.encode(FIXTURE))).diagram).map((s) => s.replace(/import\/[0-9a-f-]+/, 'import'));
  });
  const same = (d: Diagram) => expect(summary(d).map((s) => s.replace(/import\/[0-9a-f-]+/, 'import'))).toEqual(reference);

  it('reads compressed pages (draw.io "Compressed" option)', async () => {
    const xml = await compressedMxfile(FIXTURE);
    expect(xml).not.toContain('mxGraphModel');
    const { diagram, pages } = await importBytes(enc.encode(xml));
    expect(pages).toEqual(['Production', 'Disaster recovery']);
    same(diagram);
  });

  it('reads PNG exports with the diagram embedded (tEXt and zTXt)', async () => {
    const text = pngWithChunk('tEXt', enc.encode(`mxfile\0${encodeURIComponent(FIXTURE)}`));
    same((await importBytes(text)).diagram);
    const z = await deflateZlib(enc.encode(encodeURIComponent(await compressedMxfile(FIXTURE))));
    const ztxt = pngWithChunk('zTXt', new Uint8Array([...enc.encode('mxfile'), 0, 0, ...z]));
    const found = await readDrawioPages(ztxt);
    expect(found?.source).toBe('png');
    same(convertPage(found!.pages[0], ctx, { file: 'x.png', source: 'png', pages: [] }).diagram);
  });

  it('reads older desktop CLI PNGs with raw DEFLATE and form-encoded XML', async () => {
    const xml = await compressedMxfile(FIXTURE);
    const raw = await deflateRaw(encodeURIComponent(xml).replace(/%20/g, '+'));
    const png = pngWithChunk('zTXt', new Uint8Array([...enc.encode('mxfile'), 0, 0, ...raw]));
    same((await importBytes(png)).diagram);
  });

  it('reads double-encoded metadata in large draw.io PNG exports', async () => {
    const xml = `<!--${'diagram notes '.repeat(15000)}-->${FIXTURE}`;
    const png = pngWithChunk('tEXt', enc.encode(`mxfile\0${encodeURIComponent(encodeURIComponent(xml))}`));
    same((await importBytes(png)).diagram);
  });

  it('reads UTF-8 PNG metadata without changing percent escapes inside raw XML', async () => {
    const xml = '<mxfile><diagram name="設計 100%20"><mxGraphModel/></diagram></mxfile>';
    const png = pngWithChunk('iTXt', enc.encode(`mxfile\0\0\0ja\0設計\0${xml}`));
    expect((await readDrawioPages(png))?.pages[0].name).toBe('設計 100%20');
  });

  it('reads SVG exports with the diagram embedded', async () => {
    const attr = FIXTURE.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" content="${attr}"><rect width="10" height="10"/></svg>`;
    const found = await readDrawioPages(enc.encode(svg));
    expect(found?.source).toBe('svg');
    same(convertPage(found!.pages[0], ctx, { file: 'x.svg', source: 'svg', pages: [] }).diagram);
  });

  it('accepts a bare mxGraphModel', async () => {
    const model = FIXTURE.slice(FIXTURE.indexOf('<mxGraphModel'), FIXTURE.indexOf('</mxGraphModel>') + 15);
    same((await importBytes(enc.encode(model))).diagram);
  });

  it('recognises plain pictures (no draw.io data) and places them locked for tracing', async () => {
    const plain = pngWithChunk('tEXt', enc.encode('Software\0paint'));
    expect(await readDrawioPages(plain)).toBeNull();
    expect(await readDrawioPages(enc.encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    const { diagram, report } = imageDiagram('whiteboard.png', 'image/png', b64(plain), { width: 1, height: 1 });
    expect(report.source).toBe('image');
    expect(diagram.nodes).toHaveLength(1);
    expect(diagram.nodes[0]).toMatchObject({ type: 'image', locked: true });
    const back = validateDiagram(JSON.parse(JSON.stringify(diagram)));
    expect(back.embeddedIcons?.[back.nodes[0].iconRef!]?.mime).toBe('image/png');
  });

  it('reads JPEG dimensions', () => {
    const sof = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x01, 0x2c, 0x02, 0x58, 3, 0, 0, 0]);
    expect(jpegSize(sof)).toEqual({ width: 600, height: 300 });
  });
});

describe('draw.io AWS shape coverage', () => {
  const data = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'drawio-aws4-shapes.json'), 'utf8')) as { shapes: Array<[string, string, string]> };
  const pref = (kind: string) => (kind === 'resIcon' ? (['service', 'resource', 'general', 'group', 'category'] as const) : (['resource', 'general', 'service', 'group', 'category'] as const));

  it('maps at least 96% of draw.io AWS shapes onto official icons, from the shape name alone', async () => {
    // A real file stores only the shape name; the importer looks up draw.io's title itself.
    let mapped = 0;
    const missed: string[] = [];
    for (const [k, n] of data.shapes) {
      const style = k === 'resIcon' ? `shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.${n};` : `shape=mxgraph.aws4.${n};`;
      const xml = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="a" value="" style="${style}" vertex="1" parent="1"><mxGeometry width="48" height="48" as="geometry"/></mxCell></root></mxGraphModel>`;
      const { report } = convertPage((await readDrawioPages(enc.encode(xml)))!.pages[0], ctx, { file: 'x', source: 'drawio', pages: [] });
      if (report.icons === 1) mapped++;
      else missed.push(n);
    }
    expect(data.shapes.length).toBeGreaterThan(800);
    expect(mapped / data.shapes.length, missed.join(', ')).toBeGreaterThanOrEqual(0.96);
  });

  it('does not guess between same-named icons of different services', () => {
    // "Instance" exists for EC2, Aurora and RDS; only the EC2 shape name says which.
    expect(ctx.matcher.match(['instance2'], ['resource', 'general', 'service'])?.icon.id).toBe('aws/resource/amazon-ec2.instance');
    expect(ctx.matcher.match(['topic'], ['resource', 'general', 'service'])).toBeNull();
  });

  it('picks the right icon for well-known shapes', () => {
    const m = ctx.matcher;
    const cases: Array<[string, string, string]> = [
      ['resIcon', 'lambda', 'aws/service/aws-lambda'],
      ['resIcon', 'ec2', 'aws/service/amazon-ec2'],
      ['resIcon', 'vpc', 'aws/service/amazon-virtual-private-cloud'],
      ['resIcon', 'elastic_file_system', 'aws/service/amazon-efs'],
      ['resIcon', 'glacier', 'aws/service/amazon-simple-storage-service-glacier'],
      ['resIcon', 'cloudfront', 'aws/service/amazon-cloudfront'],
      ['shape', 'lambda_function', 'aws/resource/aws-lambda.lambda-function'],
      ['shape', 'internet_gateway', 'aws/resource/amazon-vpc.internet-gateway'],
      ['shape', 'application_load_balancer', 'aws/resource/elastic-load-balancing.application-load-balancer'],
      ['shape', 'generic_database', 'aws/general/database'],
      ['shape', 'c5_instance', 'aws/resource/amazon-ec2.instance'],
      ['shape', 'instance2', 'aws/resource/amazon-ec2.instance'],
      ['shape', 'rds_instance', 'aws/resource/amazon-aurora.amazon-rds-instance'],
      ['shape', 'documents3', 'aws/resource/aws-systems-manager.documents'],
    ];
    for (const [kind, name, id] of cases) {
      const title = data.shapes.find(([k, n]) => k === kind && n === name)?.[2];
      expect(m.match([name, title], [...pref(kind)])?.icon.id, name).toBe(id);
    }
  });
});

describe('shipped example', () => {
  it('examples/three-tier-web-app.drawio imports completely', async () => {
    const bytes = new Uint8Array(readFileSync(join(ROOT, 'examples', 'three-tier-web-app.drawio')));
    const { diagram, report } = await importBytes(bytes);
    expect(report).toMatchObject({ icons: 12, groups: 11, edges: 10, unmapped: [], skipped: [] });
    expect(report.approximate.map((a) => a.icon)).toEqual(['Amazon EC2 Instance', 'Amazon EC2 Instance']);
    expect(byId(diagram, byLabel(diagram, 'Primary database').parentId)?.label).toBe('Private data subnet A');
  });
});
