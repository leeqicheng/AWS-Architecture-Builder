/**
 * draw.io / diagrams.net importer.
 *
 * Reads `.drawio` / `.xml` files and PNG or SVG images exported from draw.io
 * with "Include a copy of my diagram" (the default), and converts a page into
 * an editable diagram:
 *
 * - AWS shapes (mxgraph.aws4 / aws3 libraries) become official icons of the
 *   installed package, matched by name (see drawio-match.ts).
 * - AWS group shapes become the matching boundary presets.
 * - Containers and plain rectangles drawn around other shapes become boundaries.
 * - Text, rectangles and ellipses become editable shapes; embedded pictures
 *   are kept as image nodes.
 * - Connections keep their labels and dashed style.
 *
 * Everything not converted faithfully is listed in the import report; nothing
 * is silently dropped. Pure module: no DOM, so it runs in tests and the browser.
 */
import type { BoundaryPreset } from '../icon-library/groups.ts';
import type { IconKind } from '../icon-library/core/types.ts';
import { bytesToBase64, inspectSvg, sanitizeSvg } from '../icon-library/core/svg.ts';
import { AwsIconMatcher } from './drawio-match.ts';
import { DRAWIO_AWS_TITLES } from './drawio-aws-titles.ts';
import { emptyDiagram, newId, randomKey, reparentAll, type BoxStyle, type Diagram, type DiagramEdge, type DiagramNode, type EmbeddedIcon, type Side } from './model.ts';
import { clampWidth, lineColor, lineWidth } from './line-style.ts';

/* ================================================================ XML */

export interface XmlEl {
  name: string;
  attrs: Record<string, string>;
  children: XmlEl[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Minimal non-validating XML parser (elements, attributes, text). No DTDs or entities are expanded. */
export function parseXml(src: string): XmlEl {
  const root: XmlEl = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlEl[] = [root];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      stack[stack.length - 1].text += decodeEntities(src.slice(i));
      break;
    }
    if (lt > i) stack[stack.length - 1].text += decodeEntities(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const e = src.indexOf('-->', lt + 4);
      i = e < 0 ? n : e + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt + 9);
      stack[stack.length - 1].text += src.slice(lt + 9, e < 0 ? n : e);
      i = e < 0 ? n : e + 3;
    } else if (src[lt + 1] === '?' || src[lt + 1] === '!') {
      const e = src.indexOf('>', lt);
      i = e < 0 ? n : e + 1;
    } else if (src[lt + 1] === '/') {
      const e = src.indexOf('>', lt);
      const name = src.slice(lt + 2, e < 0 ? n : e).trim();
      // Pop to the matching element (tolerates unbalanced input).
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      }
      i = e < 0 ? n : e + 1;
    } else {
      // Start tag: scan to '>' outside quotes.
      let j = lt + 1;
      let q = '';
      while (j < n) {
        const c = src[j];
        if (q) {
          if (c === q) q = '';
        } else if (c === '"' || c === "'") q = c;
        else if (c === '>') break;
        j++;
      }
      const body = src.slice(lt + 1, j);
      const selfClose = body.endsWith('/');
      const m = /^([^\s/>]+)/.exec(body);
      if (!m) {
        i = j + 1;
        continue;
      }
      const el: XmlEl = { name: m[1], attrs: {}, children: [], text: '' };
      const re = /([^\s=/]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let a: RegExpExecArray | null;
      const rest = body.slice(m[1].length);
      while ((a = re.exec(rest))) el.attrs[a[1]] = decodeEntities(a[3] ?? a[4] ?? '');
      stack[stack.length - 1].children.push(el);
      if (!selfClose) stack.push(el);
      i = j + 1;
    }
  }
  return root;
}

function find(el: XmlEl, name: string): XmlEl | undefined {
  for (const c of el.children) {
    if (c.name === name) return c;
    const f = find(c, name);
    if (f) return f;
  }
  return undefined;
}

/* ====================================================== file decoding */

export interface DrawioPage {
  name: string;
  model: XmlEl; // <mxGraphModel>
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  return inflate(bytes, 'deflate-raw');
}

async function inflate(bytes: Uint8Array, format: 'deflate' | 'deflate-raw'): Promise<Uint8Array> {
  const ds = new DecompressionStream(format);
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);

/** Decodes the text content of a compressed `<diagram>` element. */
export async function decodeCompressedDiagram(text: string): Promise<string> {
  const raw = utf8(await inflateRaw(base64ToBytes(text.trim())));
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Older draw.io CLI exports used raw DEFLATE for the zTXt chunk. */
async function inflatePngText(body: Uint8Array, allowRaw: boolean): Promise<string> {
  try {
    return utf8(await inflate(body, 'deflate'));
  } catch (err) {
    if (!allowRaw) throw err;
    return utf8(await inflateRaw(body));
  }
}

async function readPngText(type: string, data: Uint8Array, start: number): Promise<string> {
  if (type === 'tEXt') return new TextDecoder('latin1').decode(data.subarray(start));
  if (type === 'zTXt' && data[start] === 0) return inflatePngText(data.subarray(start + 1), true);
  if (type === 'iTXt' && (data[start] === 0 || data[start] === 1) && data[start + 1] === 0) {
    const languageEnd = data.indexOf(0, start + 2);
    const translatedEnd = languageEnd < 0 ? -1 : data.indexOf(0, languageEnd + 1);
    if (translatedEnd >= 0) {
      const body = data.subarray(translatedEnd + 1);
      return data[start] === 1 ? inflatePngText(body, false) : utf8(body);
    }
  }
  throw new Error('Invalid PNG text metadata');
}

/** Reads draw.io diagram XML embedded in a PNG export (tEXt / zTXt / iTXt). */
export async function mxfileFromPng(bytes: Uint8Array): Promise<string | null> {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8 || sig.some((b, i) => bytes[i] !== b)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  while (p + 12 <= bytes.length) {
    const len = dv.getUint32(p);
    const end = p + 12 + len;
    if (end > bytes.length) throw new Error('This PNG is incomplete. Try the original draw.io export.');
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    if (type === 'IEND') break;
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const data = bytes.subarray(p + 8, end - 4);
      const nul = data.indexOf(0);
      // PNG keywords are at most 79 bytes.
      if (nul > 0 && nul <= 79) {
        const key = String.fromCharCode(...data.subarray(0, nul));
        if (key === 'mxfile' || key === 'mxGraphModel') {
          try {
            let value = (await readPngText(type, data, nul + 1)).trimStart();
            // draw.io accepts both single- and double-encoded metadata.
            for (let i = 0; i < 2 && value.startsWith('%'); i++) {
              value = decodeURIComponent(type === 'zTXt' ? value.replace(/\+/g, ' ') : value).trimStart();
            }
            if (value) return value;
          } catch {
            // Recognised diagram metadata should never be mistaken for a plain image.
          }
          throw new Error('This PNG contains draw.io data that could not be read. Try exporting again or opening the .drawio file.');
        }
      }
    }
    p = end;
  }
  return null;
}

/** Reads draw.io diagram XML embedded in an SVG export (`content` attribute of the root). */
export function mxfileFromSvg(text: string): string | null {
  const m = /<svg\b[^>]*?\scontent\s*=\s*("([^"]*)"|'([^']*)')/i.exec(text);
  if (!m) return null;
  const v = decodeEntities(m[2] ?? m[3] ?? '').trim();
  if (v.startsWith('<')) return v;
  try {
    return utf8(base64ToBytes(v));
  } catch {
    return null;
  }
}

export type DrawioSource = 'drawio' | 'png' | 'svg';

/**
 * Finds draw.io pages in a file. Returns null when the file holds no draw.io
 * data (e.g. a plain picture).
 */
export async function readDrawioPages(bytes: Uint8Array): Promise<{ source: DrawioSource; pages: DrawioPage[] } | null> {
  let source: DrawioSource = 'drawio';
  let xml: string | null = null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    source = 'png';
    xml = await mxfileFromPng(bytes);
  } else {
    const text = utf8(bytes.subarray(0, Math.min(bytes.length, 64 * 1024 * 1024)));
    const head = text.slice(0, 4096);
    if (/<svg[\s>]/i.test(head) && !/<mxfile|<mxGraphModel/.test(head)) {
      source = 'svg';
      xml = mxfileFromSvg(text);
    } else if (/<mxfile|<mxGraphModel/.test(text)) xml = text;
  }
  if (!xml) return null;
  const doc = parseXml(xml);
  const pages: DrawioPage[] = [];
  const mxfile = find(doc, 'mxfile');
  if (mxfile) {
    let k = 0;
    for (const d of mxfile.children.filter((c) => c.name === 'diagram')) {
      k++;
      let model = find(d, 'mxGraphModel');
      if (!model && d.text.trim()) {
        const inner = await decodeCompressedDiagram(d.text);
        model = find(parseXml(inner), 'mxGraphModel');
      }
      if (model) pages.push({ name: d.attrs.name || `Page-${k}`, model });
    }
  } else {
    const model = find(doc, 'mxGraphModel');
    if (model) pages.push({ name: 'Page-1', model });
  }
  if (!pages.length) throw new Error('The file contains draw.io data but no diagram pages could be read');
  return { source, pages };
}

/* ======================================================== conversion */

export interface ImportReport {
  file: string;
  source: DrawioSource | 'image';
  page: string;
  pages: string[];
  icons: number;
  /** Icons matched by name or alias. */
  exact: number;
  approximate: Array<{ label: string; drawio: string; icon: string }>;
  unmapped: Array<{ label: string; drawio: string }>;
  groups: number;
  shapes: number;
  images: number;
  edges: number;
  skipped: string[];
}

export interface ImportContext {
  matcher: AwsIconMatcher;
  presets: BoundaryPreset[];
}

interface Cell {
  id: string;
  parent: string;
  value: string;
  style: Record<string, string>;
  styleName: string; // first bare token, e.g. "text", "edgeLabel", "group"
  vertex: boolean;
  edge: boolean;
  source?: string;
  target?: string;
  geo: { x: number; y: number; w: number; h: number; relative: boolean };
  sourcePoint?: DiagramEdge['fromPoint'];
  targetPoint?: DiagramEdge['toPoint'];
  /** Edge waypoints (relative to the edge's parent). */
  points: Array<{ x: number; y: number }>;
  attrs: Record<string, string>;
}

export function parseStyle(style: string): { name: string; map: Record<string, string> } {
  const map: Record<string, string> = {};
  let name = '';
  for (const part of style.split(';')) {
    const p = part.trim();
    if (!p) continue;
    const eq = p.indexOf('=');
    if (eq < 0) {
      if (!name) name = p;
      map[p] = '1';
    } else map[p.slice(0, eq).trim()] = p.slice(eq + 1).trim();
  }
  return { name, map };
}

/** Plain text of a draw.io label (which may be HTML). */
export function labelText(value: string, html: boolean): string {
  if (!html) return value.replace(/\r/g, '').trim();
  return decodeEntities(
    value
      .replace(/\r?\n/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(div|p|li|h\d|tr)>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  )
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function collectCells(model: XmlEl): Cell[] {
  const root = find(model, 'root') ?? model;
  const cells: Cell[] = [];
  for (const el of root.children) {
    let cellEl: XmlEl | undefined = el;
    let attrs: Record<string, string> = {};
    let id = el.attrs.id;
    let value = el.attrs.value ?? '';
    if (el.name === 'object' || el.name === 'UserObject') {
      cellEl = el.children.find((c) => c.name === 'mxCell');
      attrs = el.attrs;
      id = el.attrs.id;
      value = el.attrs.label ?? '';
    } else if (el.name !== 'mxCell') continue;
    if (!cellEl || !id) continue;
    const a = cellEl.attrs;
    const { name, map } = parseStyle(a.style ?? '');
    const g = cellEl.children.find((c) => c.name === 'mxGeometry');
    const num = (v: string | undefined) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : 0);
    const endpoint = (name: string) => {
      const point = g?.children.find((c) => c.name === 'mxPoint' && c.attrs.as === name);
      return point ? { x: num(point.attrs.x), y: num(point.attrs.y) } : undefined;
    };
    cells.push({
      id,
      parent: a.parent ?? '',
      value,
      style: map,
      styleName: name,
      vertex: a.vertex === '1',
      edge: a.edge === '1',
      ...(a.source ? { source: a.source } : {}),
      ...(a.target ? { target: a.target } : {}),
      geo: { x: num(g?.attrs.x), y: num(g?.attrs.y), w: num(g?.attrs.width), h: num(g?.attrs.height), relative: g?.attrs.relative === '1' },
      sourcePoint: endpoint('sourcePoint'),
      targetPoint: endpoint('targetPoint'),
      points: (g?.children.find((c) => c.name === 'Array' && c.attrs.as === 'points')?.children ?? [])
        .filter((c) => c.name === 'mxPoint')
        .map((c) => ({ x: num(c.attrs.x), y: num(c.attrs.y) })),
      attrs,
    });
  }
  return cells;
}

const AWS_SHAPE = /^mxgraph\.aws\d*\.(.+)$/;

function awsGroupKey(c: Cell): string | null {
  const shape = c.style.shape ?? '';
  if (shape === 'mxgraph.aws4.group' || shape === 'mxgraph.aws4.groupCenter') {
    return (c.style.grIcon ?? '').replace(/^mxgraph\.aws4\./, '') || 'group';
  }
  return null;
}

/** draw.io AWS group icon -> boundary preset slug. Subnets and AZs are told apart by colour, as in draw.io's sidebar. */
function boundaryForGroup(grIcon: string, c: Cell): string | null {
  const stroke = (c.style.strokeColor ?? '').toUpperCase();
  switch (grIcon) {
    case 'group_aws_cloud':
    case 'group_aws_cloud_alt':
      return 'aws-cloud';
    case 'group_region':
      return 'region';
    case 'group_vpc':
    case 'group_vpc2':
      return 'virtual-private-cloud-vpc';
    case 'group_security_group':
      if (stroke === '#7AA116' || stroke === '#248814') return 'public-subnet';
      if (stroke === '#00A4A6' || stroke === '#147EBA') return 'private-subnet';
      if (stroke === '#DD3522' || stroke === '#DD344C') return 'security-group';
      return 'private-subnet';
    case 'group_auto_scaling_group':
      return 'auto-scaling-group';
    case 'group_account':
      return 'aws-account';
    case 'group_corporate_data_center':
      return 'corporate-data-center';
    case 'group_on_premise':
      return 'server-contents';
    case 'group_ec2_instance_contents':
      return 'ec2-instance-contents';
    case 'group_spot_fleet':
      return 'spot-fleet';
    case 'group_iot_greengrass_deployment':
    case 'group_iot_greengrass':
      return 'aws-iot-greengrass-deployment';
    case 'group_availability_zone':
      return 'availability-zone';
    case 'group_subnet':
      return 'private-subnet';
    default:
      return null;
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function color(v: string | undefined, dflt: string): string {
  if (!v || v === 'default') return dflt;
  if (v === 'none') return 'none';
  return /^#[0-9a-fA-F]{3,8}$/.test(v) || /^[a-zA-Z]{3,20}$/.test(v) ? v : dflt;
}

function dashOf(c: Cell): string {
  if (c.style.dashed !== '1') return '';
  const p = c.style.dashPattern;
  return p && /^[\d.\s]+$/.test(p) ? p : '6 4';
}

/** A connection's colour, thickness and dashes. draw.io's defaults stay this app's plain line. */
function edgeLook(c: Cell): Pick<DiagramEdge, 'color' | 'width' | 'dashed' | 'dash'> {
  const stroke = lineColor(c.style.strokeColor);
  const size = Number(c.style.strokeWidth);
  const width = size > 0 && size !== 1 ? lineWidth(clampWidth(size)) : undefined;
  const dashed = c.style.dashed === '1';
  return {
    ...(stroke ? { color: stroke } : {}),
    ...(width ? { width } : {}),
    ...(dashed ? { dashed: true } : {}),
    // A pattern of 1-pixel strokes is what draw.io calls dotted.
    ...(dashed && /^1\s/.test(c.style.dashPattern ?? '') ? { dash: 'dotted' as const } : {}),
  };
}

function nameOfShape(c: Cell): { name: string; title?: string; kind: IconKind[] } | null {
  const s = c.style;
  const shape = s.shape ?? '';
  const service: IconKind[] = ['service', 'resource', 'general', 'group', 'category'];
  const resource: IconKind[] = ['resource', 'general', 'service', 'group', 'category'];
  if (/^mxgraph\.aws\d*\.resourceIcon$/.test(shape) && s.resIcon) {
    const name = s.resIcon.replace(AWS_SHAPE, '$1');
    return { name, title: DRAWIO_AWS_TITLES[`r:${name}`], kind: service };
  }
  if (/^mxgraph\.aws\d*\.productIcon$/.test(shape) && s.prIcon) {
    const name = s.prIcon.replace(AWS_SHAPE, '$1');
    return { name, title: DRAWIO_AWS_TITLES[`r:${name}`], kind: service };
  }
  const m = AWS_SHAPE.exec(shape);
  if (m && !/^group/.test(m[1])) return { name: m[1], title: DRAWIO_AWS_TITLES[`s:${m[1]}`], kind: resource };
  // Pictures from draw.io's AWS image library, e.g. img/lib/aws/compute/Lambda.svg
  if (shape === 'image' && s.image && /img\/lib\/(aws|mscae\/aws)/i.test(s.image)) {
    const file = s.image.split('/').pop()!.replace(/\.(svg|png)$/i, '');
    return { name: file.replace(/^(Arch|Res)_/, '').replace(/_(16|32|48|64)$/, ''), kind: service };
  }
  return null;
}

/** Converts one draw.io page into a diagram plus a report of what happened to every element. */
export function convertPage(page: DrawioPage, ctx: ImportContext, meta: { file: string; source: DrawioSource; pages: string[] }): { diagram: Diagram; report: ImportReport } {
  const cells = collectCells(page.model);
  const byId = new Map(cells.map((c) => [c.id, c]));
  const report: ImportReport = {
    file: meta.file,
    source: meta.source,
    page: page.name,
    pages: meta.pages,
    icons: 0,
    exact: 0,
    approximate: [],
    unmapped: [],
    groups: 0,
    shapes: 0,
    images: 0,
    edges: 0,
    skipped: [],
  };
  const presets = new Map(ctx.presets.map((p) => [p.id, p]));
  const diagram = emptyDiagram(page.name && !/^Page-\d+$/.test(page.name) ? page.name : meta.file.replace(/\.[^.]+$/, '').replace(/\.drawio$/, ''));
  const embedded: Record<string, EmbeddedIcon> = {};

  // Absolute geometry: vertex geometry is relative to a vertex parent.
  const abs = new Map<string, { x: number; y: number }>();
  const absOf = (c: Cell, depth = 0): { x: number; y: number } => {
    const got = abs.get(c.id);
    if (got) return got;
    const p = byId.get(c.parent);
    const base = p && p.vertex && depth < 50 ? absOf(p, depth + 1) : { x: 0, y: 0 };
    const r = { x: base.x + c.geo.x, y: base.y + c.geo.y };
    abs.set(c.id, r);
    return r;
  };

  const vertices = cells.filter((c) => c.vertex && !(byId.get(c.parent)?.edge));
  const hasChildren = new Set(vertices.map((c) => c.parent));
  const nodeOf = new Map<string, string>(); // cell id -> node id
  const label = (c: Cell) => labelText(c.value, c.style.html === '1');

  const rectOf = (c: Cell) => ({ ...absOf(c), w: c.geo.w, h: c.geo.h });
  const inside = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;

  const presetByName = (text: string) => {
    const t = norm(text);
    if (!t) return undefined;
    return ctx.presets.find((p) => norm(p.name) === t || norm(p.label) === t || p.aliases.some((a) => norm(a) === t));
  };

  const groupNode = (c: Cell, presetSlug: string | null, fallback: { stroke: string; fill: string; dash: string; font: string }): DiagramNode => {
    const r = rectOf(c);
    const preset = presetSlug ? presets.get(`boundary/${presetSlug}`) : presetByName(label(c));
    const text = label(c) || preset?.label || '';
    report.groups++;
    if (preset) {
      return { id: newId('g'), type: 'group', ...r, label: text, preset: preset.id, style: { ...preset.style }, ...(preset.iconId ? { iconRef: preset.iconId } : {}), parentId: null };
    }
    return {
      id: newId('g'),
      type: 'group',
      ...r,
      label: text,
      preset: 'boundary/custom-boundary',
      style: { stroke: fallback.stroke === 'none' ? '#7D8998' : fallback.stroke, fill: fallback.fill, dash: fallback.dash, labelColor: fallback.font, strokeWidth: 2 },
      parentId: null,
    };
  };

  for (const c of vertices) {
    if (c.geo.w <= 0 || c.geo.h <= 0) {
      if (label(c)) report.skipped.push(`"${label(c)}" has no size`);
      continue;
    }
    const s = c.style;
    const r = rectOf(c);
    let node: DiagramNode | null = null;
    const grKey = awsGroupKey(c);
    if (grKey) {
      const slug = boundaryForGroup(grKey, c);
      node = groupNode(c, slug, { stroke: color(s.strokeColor, '#7D8998'), fill: color(s.fillColor, 'none'), dash: dashOf(c), font: color(s.fontColor, '#232F3E') });
    } else if (c.styleName === 'group' && hasChildren.has(c.id) && !label(c)) {
      continue; // invisible draw.io grouping: children are positioned absolutely already
    } else {
      const aws = nameOfShape(c);
      if (aws) {
        const text = label(c);
        // The shape name decides; the user's own label is only a last resort (always reported).
        let hit = ctx.matcher.match([aws.name, aws.title], aws.kind);
        if (!hit && text) {
          const byLabel = ctx.matcher.match([text], aws.kind);
          if (byLabel?.via === 'name') hit = { icon: byLabel.icon, via: 'approximate' };
        }
        if (hit) {
          report.icons++;
          if (hit.via === 'approximate') report.approximate.push({ label: text || hit.icon.name, drawio: aws.name, icon: hit.icon.fullName });
          else report.exact++;
          node = { id: newId('n'), type: 'icon', ...r, label: text, iconRef: hit.icon.id, parentId: null };
        } else {
          report.unmapped.push({ label: text, drawio: aws.name });
          report.shapes++;
          node = {
            id: newId('n'),
            type: 'box',
            ...r,
            label: text || aws.name.replace(/_/g, ' '),
            box: { shape: 'rounded', fill: '#F2F3F3', stroke: '#7D8998', dash: '4 3', fontColor: '#232F3E', fontSize: 11, align: 'center', valign: 'middle' },
            parentId: null,
          };
        }
      } else if (s.shape === 'image' || c.styleName === 'image') {
        node = imageNode(c, r, embedded, report);
      } else {
        const text = label(c);
        const isText = c.styleName === 'text' || s.text === '1' || (s.strokeColor === 'none' && (s.fillColor === 'none' || !s.fillColor) && !!text);
        const container = s.container === '1' || c.styleName === 'swimlane' || hasChildren.has(c.id);
        const enclosesOthers = !isText && vertices.some((o) => o !== c && o.geo.w > 0 && o.geo.w * o.geo.h < c.geo.w * c.geo.h && inside(rectOf(o), r));
        // A diamond and the like keeps its shape even around other shapes: only rectangles become boundaries.
        const knownShape = !drawingShape(c) && (!s.shape || ['rectangle', 'rect', 'swimlane', 'label'].includes(s.shape) || c.styleName === 'swimlane' || c.styleName === 'rounded');
        if (!isText && knownShape && (container || enclosesOthers)) {
          node = groupNode(c, null, {
            stroke: color(s.strokeColor, '#000000'),
            fill: color(s.fillColor, 'none'),
            dash: dashOf(c),
            font: color(s.fontColor, '#232F3E'),
          });
        } else {
          node = boxNode(c, r, text, isText, report);
        }
      }
    }
    if (!node) continue;
    if (s.locked === '1') node.locked = true;
    nodeOf.set(c.id, node.id);
    diagram.nodes.push(node);
  }

  // Connections.
  const edgeLabels = new Map<string, string[]>();
  for (const c of cells) {
    const p = byId.get(c.parent);
    if (c.vertex && p?.edge) {
      const t = label(c);
      if (t) edgeLabels.set(p.id, [...(edgeLabels.get(p.id) ?? []), t]);
    }
  }
  const resolveEnd = (id: string | undefined): string | undefined => {
    let cur = id ? byId.get(id) : undefined;
    for (let k = 0; cur && k < 20; k++) {
      const nid = nodeOf.get(cur.id);
      if (nid) return nid;
      cur = byId.get(cur.parent); // e.g. an invisible group: attach to its nearest converted ancestor
    }
    return undefined;
  };
  for (const c of cells.filter((x) => x.edge)) {
    const from = resolveEnd(c.source);
    const to = resolveEnd(c.target);
    const text = [label(c), ...(edgeLabels.get(c.id) ?? [])].filter(Boolean).join(' ');
    // Edge geometry is relative to the edge's parent (a layer or container).
    const parent = byId.get(c.parent);
    const off = parent?.vertex ? absOf(parent) : { x: 0, y: 0 };
    const absolute = (p: { x: number; y: number }) => ({ x: Math.round(p.x + off.x), y: Math.round(p.y + off.y) });
    const fromPoint = !from && c.sourcePoint ? absolute(c.sourcePoint) : undefined;
    const toPoint = !to && c.targetPoint ? absolute(c.targetPoint) : undefined;
    if ((!from && !fromPoint) || (!to && !toPoint)) {
      report.skipped.push(`Line${text ? ` "${text}"` : ''} is missing an endpoint`);
      continue;
    }
    const points = c.points.map(absolute);
    // draw.io's default edge is a straight line; with waypoints it is drawn through them. Without
    // waypoints, lines are routed around shapes (right angles) so they do not cut through the diagram.
    const es = c.style.edgeStyle ?? '';
    const straight = points.length > 0 && (es === '' || es === 'none') && c.style.orthogonal !== '1';
    const e: DiagramEdge = {
      id: newId('e'),
      from: from ?? '',
      to: to ?? '',
      ...(fromPoint ? { fromPoint } : {}),
      ...(toPoint ? { toPoint } : {}),
      ...(text ? { label: text.slice(0, 200) } : {}),
      ...edgeLook(c),
      ...(straight ? { route: 'straight' as const } : {}),
      ...(points.length ? { points: points.slice(0, 100) } : {}),
    };
    // draw.io defaults to an end arrow unless the style explicitly disables it.
    const hasStart = !!c.style.startArrow && c.style.startArrow !== 'none';
    const hasEnd = c.style.endArrow !== 'none';
    if (hasStart) e.arrowheads = hasEnd ? 'both' : 'start';
    else if (!hasEnd) e.arrowheads = 'none';
    // Lines pinned to a side in draw.io (exitX/exitY, entryX/entryY) stay pinned to that side.
    const fromSide = sideOf(c.style.exitX, c.style.exitY);
    const toSide = sideOf(c.style.entryX, c.style.entryY);
    if (fromSide && e.from) e.fromSide = fromSide;
    if (toSide && e.to) e.toSide = toSide;
    diagram.edges.push(e);
    report.edges++;
  }

  if (Object.keys(embedded).length) diagram.embeddedIcons = embedded;
  reparentAll(diagram);
  return { diagram, report };
}

/** draw.io shape names (the `shape` style, or the style name) that have a shape of our own. */
const DRAWIO_SHAPES: Record<string, string> = {
  rhombus: 'diamond',
  hexagon: 'hexagon',
  cylinder: 'cylinder',
  cylinder3: 'cylinder',
  cloud: 'cloud',
  parallelogram: 'parallelogram',
  trapezoid: 'trapezoid',
  document: 'document',
  // draw.io's "process" is the box with a bar down each side.
  process: 'predefined-process',
  callout: 'callout',
  note: 'note',
  cube: 'cube',
  cross: 'cross',
  step: 'chevron',
  card: 'card',
  tape: 'paper-tape',
  datastore: 'database',
  dataStorage: 'stored-data',
  manualInput: 'manual-input',
  internalStorage: 'internal-storage',
  delay: 'delay',
  display: 'display',
  offPageConnector: 'off-page-connector',
  'mxgraph.flowchart.process': 'process',
  'mxgraph.flowchart.decision': 'decision',
  'mxgraph.flowchart.terminator': 'terminator',
  'mxgraph.flowchart.start_1': 'terminator',
  'mxgraph.flowchart.start_2': 'circle',
  'mxgraph.flowchart.data': 'data',
  'mxgraph.flowchart.document': 'document',
  'mxgraph.flowchart.multi-document': 'multi-document',
  'mxgraph.flowchart.predefined_process': 'predefined-process',
  'mxgraph.flowchart.manual_input': 'manual-input',
  'mxgraph.flowchart.manual_operation': 'manual-operation',
  'mxgraph.flowchart.preparation': 'preparation',
  'mxgraph.flowchart.stored_data': 'stored-data',
  'mxgraph.flowchart.database': 'database',
  'mxgraph.flowchart.internal_storage': 'internal-storage',
  'mxgraph.flowchart.display': 'display',
  'mxgraph.flowchart.delay': 'delay',
  'mxgraph.flowchart.on-page_reference': 'connector',
  'mxgraph.flowchart.off-page_reference': 'off-page-connector',
  'mxgraph.flowchart.merge_or_storage': 'merge',
  'mxgraph.flowchart.extract_or_measurement': 'extract',
  'mxgraph.flowchart.summing_function': 'summing-junction',
  'mxgraph.flowchart.or': 'or',
  'mxgraph.flowchart.card': 'card',
  'mxgraph.flowchart.paper_tape': 'paper-tape',
};

/** Our shape for a draw.io one, if there is one. */
function drawingShape(c: Cell): string | undefined {
  const name = c.style.shape ?? c.styleName;
  // draw.io's triangle points right unless turned; ours are the ones pointing up and down.
  if (name === 'triangle') return c.style.direction === 'north' ? 'triangle' : c.style.direction === 'south' ? 'merge' : undefined;
  return Object.hasOwn(DRAWIO_SHAPES, name) ? DRAWIO_SHAPES[name] : undefined;
}

function boxNode(c: Cell, r: { x: number; y: number; w: number; h: number }, text: string, isText: boolean, report: ImportReport): DiagramNode {
  const s = c.style;
  const drawn = isText ? undefined : drawingShape(c);
  const shape: BoxStyle['shape'] = isText ? 'text' : (drawn ?? (c.styleName === 'ellipse' || s.shape === 'ellipse' ? 'ellipse' : s.rounded === '1' ? 'rounded' : 'rect'));
  const known = isText || drawn || !s.shape || ['ellipse', 'rectangle', 'rect', 'label'].includes(s.shape) || ['ellipse', 'rounded'].includes(c.styleName);
  if (!known) report.skipped.push(`Shape "${s.shape}"${text ? ` ("${text}")` : ''} drawn as a ${shape === 'rounded' ? 'rounded ' : ''}rectangle`);
  report.shapes++;
  const fs = Number(s.fontSize);
  const align = s.align === 'left' || s.align === 'right' ? s.align : 'center';
  const valign = s.verticalAlign === 'top' || s.verticalAlign === 'bottom' ? s.verticalAlign : 'middle';
  return {
    id: newId('n'),
    type: 'box',
    ...r,
    label: text,
    box: {
      shape,
      fill: isText ? 'none' : color(s.fillColor, '#FFFFFF'),
      stroke: isText ? 'none' : color(s.strokeColor, '#000000'),
      dash: dashOf(c),
      fontColor: color(s.fontColor, '#232F3E'),
      fontSize: Number.isFinite(fs) && fs >= 4 && fs <= 200 ? fs : 12,
      ...(Number(s.fontStyle) & 1 ? { bold: true } : {}),
      align,
      valign,
    },
    parentId: null,
  };
}

function imageNode(c: Cell, r: { x: number; y: number; w: number; h: number }, embedded: Record<string, EmbeddedIcon>, report: ImportReport): DiagramNode | null {
  const src = c.style.image ?? '';
  const m = /^data:image\/(png|jpeg|jpg|svg\+xml)(;base64)?,(.*)$/i.exec(src);
  let mime: EmbeddedIcon['mime'] | undefined;
  let payload = '';
  if (m) {
    const kind = m[1].toLowerCase();
    if (kind === 'svg+xml') {
      // draw.io writes base64 SVG without ";base64".
      let text = '';
      try {
        text = m[2] || /^[A-Za-z0-9+/=\s]+$/.test(m[3]) ? new TextDecoder().decode(base64ToBytes(m[3])) : decodeURIComponent(m[3]);
      } catch {
        text = '';
      }
      const clean = text && (inspectSvg(text).ok ? text : sanitizeSvg(text));
      if (clean && inspectSvg(clean).ok) {
        mime = 'image/svg+xml';
        payload = clean;
      }
    } else if (m[2] || /^[A-Za-z0-9+/=]+$/.test(m[3])) {
      // draw.io also omits ";base64" for raster images.
      mime = kind === 'png' ? 'image/png' : 'image/jpeg';
      payload = m[3];
    }
  }
  const text = labelText(c.value, c.style.html === '1');
  if (!mime) {
    report.skipped.push(`Picture${text ? ` "${text}"` : ''} links to an external file (${src.slice(0, 60) || 'no source'}) and was not imported`);
    return null;
  }
  const ref = `import/${randomKey()}`;
  embedded[ref] = { name: text || 'Imported picture', mime, payload, provenance: 'Picture imported from draw.io' };
  report.images++;
  return { id: newId('n'), type: 'image', ...r, label: text, iconRef: ref, parentId: null };
}

/* ======================================================= plain images */

/** A plain picture (no draw.io data) as a locked background image to trace over. */
export function imageDiagram(file: string, mime: 'image/png' | 'image/jpeg' | 'image/svg+xml', payload: string, size: { width: number; height: number }): { diagram: Diagram; report: ImportReport } {
  const diagram = emptyDiagram(file.replace(/\.[^.]+$/, ''));
  const ref = `import/${randomKey()}`;
  diagram.embeddedIcons = { [ref]: { name: file, mime, payload, provenance: 'Picture imported for tracing' } };
  const w = Math.max(50, Math.round(size.width || 800));
  const h = Math.max(50, Math.round(size.height || 600));
  diagram.nodes.push({ id: newId('n'), type: 'image', x: 0, y: 0, w, h, label: file, iconRef: ref, locked: true, parentId: null });
  return {
    diagram,
    report: { file, source: 'image', page: '', pages: [], icons: 0, exact: 0, approximate: [], unmapped: [], groups: 0, shapes: 0, images: 1, edges: 0, skipped: [] },
  };
}

/** Size of a JPEG from its SOF marker. */
export function jpegSize(b: Uint8Array): { width: number; height: number } {
  if (b[0] !== 0xff || b[1] !== 0xd8) return { width: 0, height: 0 };
  let p = 2;
  while (p + 9 < b.length) {
    if (b[p] !== 0xff) {
      p++;
      continue;
    }
    const marker = b[p + 1];
    const len = (b[p + 2] << 8) | b[p + 3];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[p + 5] << 8) | b[p + 6], width: (b[p + 7] << 8) | b[p + 8] };
    }
    p += 2 + len;
  }
  return { width: 0, height: 0 };
}

export { bytesToBase64 };

/** The side of a shape a draw.io connection point (fractions of width and height) lies on, if any. */
export function sideOf(fx: string | undefined, fy: string | undefined): Side | undefined {
  const x = fx === undefined ? NaN : Number(fx);
  const y = fy === undefined ? NaN : Number(fy);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  if (x === 0) return 'left';
  if (x === 1) return 'right';
  if (y === 0) return 'top';
  if (y === 1) return 'bottom';
  return undefined;
}
