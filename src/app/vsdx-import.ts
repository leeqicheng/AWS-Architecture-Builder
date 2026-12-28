/**
 * Visio (.vsdx, .vssx and their siblings) importer. Every shape is drawn from the geometry stored in the
 * person's own file, its own or inherited from its master; nothing of Visio's is bundled with the app.
 *
 * The file is untrusted: part sizes, shape counts and nesting are capped, formulas are not evaluated and
 * XML declarations that could define entities are refused. Pure module: no DOM, so it runs in tests too.
 */
import { readZip, type ZipEntry } from '../icon-library/core/zip.ts';
import { bytesToBase64, inspectSvg, sanitizeSvg } from '../icon-library/core/svg.ts';
import { parseXml, type XmlEl } from './drawio.ts';
import { flatten } from './outline.ts';
import { addFileShape, FILE_PREFIX, formatPath, sanitizeFileShape, type FilePath, type FileShape, type FileShapes, type Pt, type Segment } from './file-shapes.ts';
import { sectionGeometry, type Row } from './vsdx-geometry.ts';
import { byId, emptyDiagram, nearestSide, newId, randomKey, reparentAll, STEP_COLOR, validateDiagram, type Arrowheads, type BoxStyle, type Diagram, type DiagramEdge, type DiagramNode, type Side } from './model.ts';
import { clampWidth, LINE_WIDTH, lineColor, lineWidth } from './line-style.ts';

export const OLD_VISIO = 'This is the older Visio format. In Visio, use Save As > Visio Drawing (.vsdx), then open that file.';

export const LIMITS = {
  entries: 5000,
  /** Bytes of one XML part, one picture, and everything read from a file. */
  xml: 32 * 1024 * 1024,
  media: 8 * 1024 * 1024,
  total: 160 * 1024 * 1024,
  shapes: 5000,
  depth: 20,
  xmlDepth: 200,
  pages: 50,
};

export interface VisioReport {
  file: string;
  pages: string[];
  shapes: number;
  connectors: number;
  pictures: number;
  notes: string[];
}

export interface VisioResult {
  pages: Array<{ name: string; diagram: Diagram }>;
  /** The masters of a stencil (or of a drawing with nothing on its pages), as shapes to add from. */
  stencil?: FileShapes;
  report: VisioReport;
}

const PX = 96;
const DEFAULT_LINE = '#545B64';
const DEFAULT_TEXT = '#232F3E';
/** The first colours of Visio's standard palette, for files that give a number and no table. */
const PALETTE = ['#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#FF00FF', '#00FFFF', '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#C0C0C0', '#E6E6E6', '#CDCDCD', '#B3B3B3', '#9A9A9A', '#808080', '#666666', '#4D4D4D', '#333333', '#1A1A1A'];

/* ================================================================ package */

export const isOldVisio = (b: Uint8Array) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

/** Refuses XML that could make the parser expand, recurse or backtrack without limit. */
function checkXml(s: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw new Error('The file holds XML declarations that are not allowed');
  const bad = () => new Error('The file holds XML that cannot be read');
  const stack: string[] = [];
  let tags = 0;
  for (let i = s.indexOf('<'); i >= 0; i = s.indexOf('<', i)) {
    if (s.startsWith('<!--', i) || s.startsWith('<![CDATA[', i)) {
      const end = s.indexOf(s[i + 2] === '-' ? '-->' : ']]>', i + 4);
      if (end < 0) throw bad();
      i = end + 3;
      continue;
    }
    let j = i + 1;
    let quote = '';
    let run = 0;
    for (; j < s.length; j++) {
      const c = s[j];
      if (quote) {
        if (c === quote) quote = '';
        continue;
      }
      if (c === '"' || c === "'") (quote = c), (run = 0);
      else if (c === '>') break;
      else if (c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '=') run = 0;
      else if (++run > 1000) throw bad();
    }
    if (j >= s.length || ++tags > 2_000_000) throw bad();
    const next = s[i + 1];
    if (next === '/') {
      if (stack.pop() !== s.slice(i + 2, j).trim()) throw bad();
    } else if (next !== '?' && next !== '!' && s[j - 1] !== '/') {
      stack.push(/^[^\s/>]*/.exec(s.slice(i + 1, i + 200))![0]);
      if (stack.length > LIMITS.xmlDepth) throw bad();
    }
    i = j + 1;
  }
}

interface Rel {
  type: string;
  target: string;
}

class Package {
  private entries = new Map<string, ZipEntry>();
  private total = 0;

  constructor(bytes: Uint8Array) {
    const list = readZip(bytes);
    if (list.length > LIMITS.entries) throw new Error('The file holds too many parts');
    for (const e of list) this.entries.set(e.path.toLowerCase().replace(/^\//, ''), e);
  }

  has(path: string): boolean {
    return this.entries.has(path.toLowerCase());
  }

  async bytes(path: string, max: number): Promise<Uint8Array | null> {
    const entry = this.entries.get(path.toLowerCase());
    if (!entry) return null;
    this.total += entry.size;
    if (entry.size > max || this.total > LIMITS.total) throw new Error('The file is too large to open (a part of it is over the size limit)');
    return entry.read();
  }

  async xml(path: string): Promise<XmlEl | null> {
    const raw = await this.bytes(path, LIMITS.xml);
    if (!raw) return null;
    const utf16 = raw[0] === 0xff && raw[1] === 0xfe;
    const text = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(raw);
    checkXml(text);
    // Formatting marks inside a text: what stands between them is the text.
    const doc = parseXml(text.replace(/<(?:cp|pp|tp|fld)\b[^<>]*>|<\/(?:cp|pp|tp|fld)>/g, ''));
    return doc.children[0] ?? null;
  }

  /** The relationships of a part, targets resolved to paths in the package. */
  async rels(part: string): Promise<Map<string, Rel>> {
    const at = part.lastIndexOf('/') + 1;
    const root = await this.xml(`${part.slice(0, at)}_rels/${part.slice(at)}.rels`);
    const out = new Map<string, Rel>();
    for (const r of root?.children ?? []) {
      const { Id, Type, Target, TargetMode } = r.attrs;
      if (!Id || !Target || TargetMode === 'External') continue;
      const path: string[] = [];
      for (const step of (Target.startsWith('/') ? Target : part.slice(0, at) + Target).split('/')) {
        if (step === '..') path.pop();
        else if (step && step !== '.') path.push(step);
      }
      out.set(Id, { type: Type ?? '', target: path.join('/') });
    }
    return out;
  }
}

const child = (el: XmlEl | undefined, name: string) => el?.children.find((c) => c.name === name);
const childrenOf = (el: XmlEl | undefined, name: string) => el?.children.filter((c) => c.name === name) ?? [];
const relId = (el: XmlEl | undefined) => child(el, 'Rel')?.attrs['r:id'] ?? '';

/* ================================================================ sheets */

interface Cell {
  v: string;
  f?: string;
}
type Cells = Map<string, Cell>;
interface SheetRow {
  type?: string;
  del?: boolean;
  cells: Cells;
}
interface Section {
  name: string;
  del?: boolean;
  cells: Cells;
  rows: Map<string, SheetRow>;
}
/** The cells, sections and text of a shape or style sheet. */
interface Sheet {
  cells: Cells;
  sections: Map<string, Section>;
  text?: string;
}

function readCells(el: XmlEl): Cells {
  const out: Cells = new Map();
  for (const c of el.children) if (c.name === 'Cell' && c.attrs.N && c.attrs.V !== undefined) out.set(c.attrs.N, { v: c.attrs.V, f: c.attrs.F });
  return out;
}

function readSheet(el: XmlEl): Sheet {
  const sections = new Map<string, Section>();
  for (const s of childrenOf(el, 'Section')) {
    const name = s.attrs.N ?? '';
    const rows = new Map<string, SheetRow>();
    childrenOf(s, 'Row').forEach((r, i) => rows.set(r.attrs.IX ?? r.attrs.N ?? String(i), { type: r.attrs.T, del: r.attrs.Del === '1', cells: readCells(r) }));
    sections.set(`${name}:${s.attrs.IX ?? '0'}`, { name, del: s.attrs.Del === '1', cells: readCells(s), rows });
  }
  const text = child(el, 'Text');
  return { cells: readCells(el), sections, ...(text ? { text: text.text } : {}) };
}

/**
 * A value taken over from a master whose formula says it follows the width or height is scaled to the
 * size of the shape that takes it: Visio would work the formula out, which is not done here.
 */
function scaled(c: Cell, sx: number, sy: number): Cell {
  const f = c.f ?? '';
  const wide = f.includes('Width');
  const k = wide === f.includes('Height') ? 1 : wide ? sx : sy;
  return k === 1 ? c : { v: String(Number(c.v) * k), f };
}

/** A shape's own sheet over its master's: what it does not say itself, it inherits. */
function inherit(own: Sheet, base: Sheet, sx: number, sy: number): Sheet {
  const cells: Cells = new Map();
  // TxtPinX and the like follow the shape's size; those worked out from the text block itself do not.
  const sized = (k: string, c: Cell) => k.startsWith('LocPin') || (/^Txt(Pin|Width|Height)/.test(k) && !c.f?.includes('Txt'));
  for (const [k, c] of base.cells) cells.set(k, sized(k, c) ? scaled(c, sx, sy) : c);
  for (const [k, c] of own.cells) cells.set(k, c);
  const sections = new Map<string, Section>();
  for (const key of new Set([...base.sections.keys(), ...own.sections.keys()])) {
    const a = base.sections.get(key);
    const b = own.sections.get(key);
    if (b?.del) continue;
    const geometry = key.startsWith('Geometry:');
    const rows = new Map<string, SheetRow>();
    for (const [ix, r] of a?.rows ?? []) rows.set(ix, { ...r, cells: new Map([...r.cells].map(([k, c]) => [k, geometry ? scaled(c, sx, sy) : c])) });
    for (const [ix, r] of b?.rows ?? []) {
      if (r.del) rows.delete(ix);
      else {
        const was = rows.get(ix);
        rows.set(ix, { type: r.type ?? was?.type, cells: new Map([...(was?.cells ?? []), ...r.cells]) });
      }
    }
    sections.set(key, { name: (b ?? a)!.name, cells: new Map([...(a?.cells ?? []), ...(b?.cells ?? [])]), rows });
  }
  return { cells, sections, text: own.text ?? base.text };
}

/* ================================================================ shapes */

/** An affine transform: (x, y) -> (a x + c y + e, b x + d y + f). */
type Matrix = [number, number, number, number, number, number];

const apply = ([a, b, c, d, e, f]: Matrix, [x, y]: Pt): Pt => [a * x + c * y + e, b * x + d * y + f];
const compose = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

interface Master {
  name: string;
  shapes: XmlEl[];
  byId: Map<string, XmlEl>;
  rels: Map<string, Rel>;
}

type StyleKind = 'LineStyle' | 'FillStyle' | 'TextStyle';
interface Style {
  sheet: Sheet;
  parents: Record<StyleKind, string | undefined>;
}

interface Doc {
  masters: Map<string, Master>;
  styles: Map<string, Style>;
  colors: string[];
  notes: Set<string>;
  count: number;
  ignored: Record<string, number>;
}

/** One shape, with inheritance worked out. */
interface Shape {
  id: string;
  /** Universal name without the number Visio adds to copies. */
  name: string;
  group: boolean;
  sheet: Sheet;
  styles: Record<StyleKind, string | undefined>;
  /** Place in the file's drawing order: a later shape lies on top. */
  order: number;
  /** From the shape's own coordinates, and from its parent's, to pixels (y down). */
  matrix: Matrix;
  parent: Matrix;
  w: number;
  h: number;
  foreign?: { rid: string; rels: Map<string, Rel> };
  children: Shape[];
}

interface Walk {
  doc: Doc;
  /** Relationships of the part the elements are in. */
  rels: Map<string, Rel>;
  master?: Master;
  /** Set for sub-shapes taken from a master: the master's part holds their pictures. */
  fromMaster?: boolean;
  matrix: Matrix;
  depth: number;
}

const value = (s: Sheet, name: string) => s.cells.get(name)?.v;
function num(s: Sheet, name: string, dflt: number): number {
  const v = value(s, name);
  const x = v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(x) && Math.abs(x) < 1e6 ? x : dflt;
}

const baseName = (s: string) => s.replace(/\.\d+$/, '').trim();

/** The shape's own name; "Sheet.5" says nothing, so an unnamed copy of a master is named after it. */
function shapeName(el: XmlEl, master: Master | undefined): string {
  const own = baseName(el.attrs.NameU ?? el.attrs.Name ?? '');
  return own && own !== 'Sheet' ? own : (master?.name ?? '');
}

function resolve(el: XmlEl, ctx: Walk): Shape | null {
  const { doc } = ctx;
  if (++doc.count > LIMITS.shapes) {
    doc.notes.add(`Only the first ${LIMITS.shapes} shapes were read`);
    return null;
  }
  const master = el.attrs.Master !== undefined ? doc.masters.get(el.attrs.Master) : ctx.master;
  let base: XmlEl | undefined;
  if (!ctx.fromMaster) base = el.attrs.MasterShape !== undefined ? master?.byId.get(el.attrs.MasterShape) : el.attrs.Master !== undefined ? master?.shapes[0] : undefined;
  let sheet = readSheet(el);
  let [sx, sy] = [1, 1];
  if (base) {
    const from = readSheet(base);
    const ratio = (name: string) => {
      const [a, b] = [num(sheet, name, 0), num(from, name, 0)];
      return a && b ? a / b : 1;
    };
    [sx, sy] = [ratio('Width'), ratio('Height')];
    sheet = inherit(sheet, from, sx, sy);
  }
  const w = num(sheet, 'Width', 0);
  const h = num(sheet, 'Height', 0);
  const angle = num(sheet, 'Angle', 0);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [fx, fy] = [value(sheet, 'FlipX') === '1' ? -1 : 1, value(sheet, 'FlipY') === '1' ? -1 : 1];
  const lx = num(sheet, 'LocPinX', w / 2);
  const ly = num(sheet, 'LocPinY', h / 2);
  const local: Matrix = [cos * fx, sin * fx, -sin * fy, cos * fy, 0, 0];
  local[4] = num(sheet, 'PinX', lx) - (local[0] * lx + local[2] * ly);
  local[5] = num(sheet, 'PinY', ly) - (local[1] * lx + local[3] * ly);
  const style = (k: StyleKind) => el.attrs[k] ?? base?.attrs[k];
  const data = child(el, 'ForeignData') ?? child(base, 'ForeignData');
  const rels = child(el, 'ForeignData') && !ctx.fromMaster ? ctx.rels : (master?.rels ?? ctx.rels);
  const shape: Shape = {
    id: el.attrs.ID ?? '',
    name: shapeName(el, el.attrs.Master !== undefined ? master : undefined),
    group: (el.attrs.Type ?? base?.attrs.Type) === 'Group',
    sheet,
    order: doc.count,
    styles: { LineStyle: style('LineStyle'), FillStyle: style('FillStyle'), TextStyle: style('TextStyle') },
    matrix: compose(ctx.matrix, local),
    parent: ctx.matrix,
    w,
    h,
    ...(data ? { foreign: { rid: relId(data), rels } } : {}),
    children: [],
  };
  let kids = childrenOf(child(el, 'Shapes'), 'Shape');
  let matrix = shape.matrix;
  let fromMaster = ctx.fromMaster;
  // A group that lists no sub-shapes of its own has its master's, at the master's size.
  if (!kids.length && base && child(base, 'Shapes')) {
    kids = childrenOf(child(base, 'Shapes'), 'Shape');
    matrix = compose(matrix, [sx, 0, 0, sy, 0, 0]);
    fromMaster = true;
  }
  if (kids.length && ctx.depth >= LIMITS.depth) doc.notes.add('Groups nested too deeply were cut off');
  else {
    for (const k of kids) {
      const sub = resolve(k, { ...ctx, master, matrix, fromMaster, depth: ctx.depth + 1 });
      if (!sub) break;
      shape.children.push(sub);
    }
  }
  return shape;
}

/**
 * A cell of the shape, else of the style sheet it names and that style's parents. "Themed" means the value
 * comes from the theme, which is not read: the app's default (a solid line, default colours) stands in.
 */
function styled(doc: Doc, shape: Shape, kind: StyleKind, pick: (s: Sheet) => string | undefined): string | undefined {
  let v = pick(shape.sheet);
  let id = shape.styles[kind];
  for (let k = 0; v === undefined && id !== undefined && k < 20; k++) {
    const style = doc.styles.get(id);
    if (!style) break;
    v = pick(style.sheet);
    id = style.parents[kind] === id ? undefined : style.parents[kind];
  }
  return v === 'Themed' ? undefined : v;
}

const cellOf = (doc: Doc, shape: Shape, kind: StyleKind, name: string) => styled(doc, shape, kind, (s) => value(s, name));
const rowCell = (doc: Doc, shape: Shape, section: string, name: string) =>
  styled(doc, shape, 'TextStyle', (s) => s.sections.get(`${section}:0`)?.rows.values().next().value?.cells.get(name)?.v);

function color(doc: Doc, v: string | undefined, dflt: string): string {
  if (v === undefined) return dflt;
  if (/^#[0-9a-fA-F]{6}$/.test(v)) return v;
  if (/^\d{1,3}$/.test(v)) return doc.colors[Number(v)] ?? PALETTE[Number(v)] ?? dflt;
  return dflt;
}

/** Fill, outline and text as this app's boxes have them. Themed values that give nothing get defaults. */
function boxStyle(doc: Doc, shape: Shape, kind: string, filled: boolean, lined: boolean): BoxStyle {
  const fillPattern = Number(cellOf(doc, shape, 'FillStyle', 'FillPattern') ?? 1);
  const linePattern = Number(cellOf(doc, shape, 'LineStyle', 'LinePattern') ?? 1);
  const weight = Math.round(Number(cellOf(doc, shape, 'LineStyle', 'LineWeight') ?? 0) * PX);
  const size = Number(rowCell(doc, shape, 'Character', 'Size') ?? 0) * PX;
  const horz = rowCell(doc, shape, 'Paragraph', 'HorzAlign');
  const vert = cellOf(doc, shape, 'TextStyle', 'VerticalAlign');
  const lineShown = lined && linePattern !== 0;
  return {
    shape: kind,
    fill: filled && fillPattern !== 0 ? color(doc, cellOf(doc, shape, 'FillStyle', 'FillForegnd'), '#FFFFFF') : 'none',
    stroke: lineShown ? color(doc, cellOf(doc, shape, 'LineStyle', 'LineColor'), DEFAULT_LINE) : 'none',
    dash: lineShown ? dashOf(linePattern) : '',
    fontColor: color(doc, rowCell(doc, shape, 'Character', 'Color'), DEFAULT_TEXT),
    // Small lettering stays small (3 pt is 3.99999 px, under the app's smallest size of 4).
    fontSize: size > 0 ? Math.min(200, Math.max(4, Math.round(size * 100) / 100)) : 12,
    ...(Number(rowCell(doc, shape, 'Character', 'Style') ?? 0) & 1 ? { bold: true } : {}),
    align: horz === '0' ? 'left' : horz === '2' ? 'right' : 'center',
    valign: vert === '0' ? 'top' : vert === '2' ? 'bottom' : 'middle',
    ...(lineShown && weight > 1 ? { strokeWidth: Math.min(6, weight) } : {}),
  };
}

const dashOf = (pattern: number) => (!(pattern > 1) ? '' : pattern === 3 ? '3 3' : pattern === 4 ? '10 4 2 4' : '6 4');

const textOf = (s: Shape) => (value(s.sheet, 'HideText') === '1' ? '' : (s.sheet.text ?? '')).replace(/\r\n?|\u2028/g, '\n').replace(/^\n+|[\s\n]+$/g, '').slice(0, 2000);

/** A value of the shape's User section, where the app's own export keeps what Visio has no place for. */
const user = (s: Shape, row: string) => s.sheet.sections.get('User:0')?.rows.get(row)?.cells.get('Value')?.v;

interface Part {
  segments: Segment[];
  fill: boolean;
  stroke: boolean;
  ellipse: boolean;
}

/** The visible geometry of one shape (without its sub-shapes), in pixels. */
function geometry(doc: Doc, shape: Shape): Part[] {
  const sections = [...shape.sheet.sections.entries()].filter(([k]) => k.startsWith('Geometry:')).sort((a, b) => Number(a[0].slice(9)) - Number(b[0].slice(9)));
  const out: Part[] = [];
  for (const [, s] of sections) {
    const flag = (n: string) => s.cells.get(n)?.v === '1';
    if (flag('NoShow')) continue;
    const rows: Row[] = [...s.rows.entries()]
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([, r]) => ({ type: r.type ?? '', cells: Object.fromEntries([...r.cells].map(([k, c]) => [k, c.v])) }));
    const g = sectionGeometry(rows, shape.w, shape.h);
    if (g.unknown.length) doc.notes.add(`Geometry rows of type ${g.unknown[0].slice(0, 40) || '(none)'} are not drawn`);
    const segments = g.segments.map((x) => ({ c: x.c, p: x.p.map((p) => apply(shape.matrix, p)) }) as Segment);
    if (segments.length > 1) out.push({ segments, fill: !flag('NoFill'), stroke: !flag('NoLine'), ellipse: g.ellipse });
  }
  return out;
}

function bounds(points: Pt[]): { x: number; y: number; w: number; h: number } {
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    x1 = Math.min(x1, x);
    y1 = Math.min(y1, y);
    x2 = Math.max(x2, x);
    y2 = Math.max(y2, y);
  }
  return x1 > x2 ? { x: 0, y: 0, w: 0, h: 0 } : { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

const pointsOf = (parts: Part[]): Pt[] => (parts.length ? flatten(parts.map((p) => formatPath(p.segments)).join('')).flat() : []);
const corners = (s: Shape): Pt[] => ([[0, 0], [s.w, 0], [s.w, s.h], [0, s.h]] as Pt[]).map((p) => apply(s.matrix, p));

/** Whether the shape's sides stay horizontal and vertical (not rotated, or by a multiple of 90°). */
function upright([a, b, c, d]: Matrix): boolean {
  const eps = 1e-6 * PX;
  return (Math.abs(b) < eps && Math.abs(c) < eps) || (Math.abs(a) < eps && Math.abs(d) < eps);
}

type Box = ReturnType<typeof bounds>;

const tidy = (b: Box): Box => {
  const r = (v: number) => Math.round(v * 100) / 100;
  return { x: r(b.x), y: r(b.y), w: Math.max(1, r(b.w)), h: Math.max(1, r(b.h)) };
};

/** The outline as a file shape, its paths normalised to the box. */
function fileShape(name: string, parts: Part[], box: Box): FileShape | null {
  const norm = ([x, y]: Pt): Pt => [(x - box.x) / box.w, (y - box.y) / box.h];
  const paths: FilePath[] = [];
  for (const part of parts) {
    const d = formatPath(part.segments.map((s) => ({ c: s.c, p: s.p.map(norm) }) as Segment));
    const last = paths[paths.length - 1];
    // Sections drawn alike share one path: as in Visio, where filled ones overlap they cut a hole.
    if (last && last.fill === part.fill && last.stroke === part.stroke) last.d += d;
    else paths.push({ d, fill: part.fill, stroke: part.stroke });
  }
  return sanitizeFileShape({ name: name || 'Shape', w: box.w, h: box.h, paths });
}

/** Whether the outline is exactly the four sides of the box. */
function isRect(part: Part, box: Box): boolean {
  const pts = part.segments.filter((s) => s.c !== 'Z').map((s) => s.p[s.p.length - 1] as Pt);
  if (part.segments.some((s) => s.c === 'C' || s.c === 'Q') || part.segments.filter((s) => s.c === 'M').length !== 1) return false;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  if (pts.length === 5 && near(pts[0][0], pts[4][0]) && near(pts[0][1], pts[4][1])) pts.pop();
  else if (part.segments[part.segments.length - 1].c !== 'Z') return false;
  if (pts.length !== 4) return false;
  const corner = new Set<number>();
  pts.forEach(([x, y], i) => {
    const [nx, ny] = pts[(i + 1) % 4];
    const ix = near(x, box.x) ? 0 : near(x, box.x + box.w) ? 1 : -9;
    const iy = near(y, box.y) ? 0 : near(y, box.y + box.h) ? 2 : -9;
    if (near(x, nx) !== near(y, ny)) corner.add(ix + iy);
  });
  return [0, 1, 2, 3].every((c) => corner.has(c));
}

/** Where the shape's text block is, if the file places it; otherwise the text goes in the middle of the shape. */
function textBlock(s: Shape): Box | null {
  if (!['TxtPinX', 'TxtPinY', 'TxtWidth', 'TxtHeight'].some((n) => s.sheet.cells.has(n))) return null;
  const w = num(s.sheet, 'TxtWidth', s.w);
  const h = num(s.sheet, 'TxtHeight', s.h);
  // An inherited "half the text block" has to follow this shape's block, not the master's.
  const half = (name: string, size: number, of: string) => (s.sheet.cells.get(name)?.f === `${of}*0.5` ? size / 2 : num(s.sheet, name, size / 2));
  const x = num(s.sheet, 'TxtPinX', s.w / 2) - half('TxtLocPinX', w, 'TxtWidth');
  const y = num(s.sheet, 'TxtPinY', s.h / 2) - half('TxtLocPinY', h, 'TxtHeight');
  return tidy(bounds(([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as Pt[]).map((p) => apply(s.matrix, p))));
}

/** Widens a text block that is only just too narrow for this app's font, so a short label does not wrap. */
function fitText(at: Box, label: string, fontSize: number): Box {
  const need = Math.max(...label.split('\n').map((l) => l.length)) * fontSize * 0.55 + 12;
  return need > at.w && need <= at.w * 1.4 ? tidy({ x: at.x - (need - at.w) / 2, y: at.y, w: need, h: at.h }) : at;
}

/**
 * Text that does not belong inside its own box: a group's, which Visio draws over the group's shapes, and a
 * text block moved off the shape (a caption under it). It becomes a text box of its own, drawn last.
 */
function placeText(doc: Doc, page: Page, shape: Shape, label: string): void {
  const d = page.diagram;
  const own = byId(d, page.nodeOf.get(shape.id));
  if (own && own.type !== 'box') return;
  const block = textBlock(shape);
  const over = shape.group && shape.children.some((c) => page.nodeOf.has(c.id));
  const outside = !!block && !!own && (block.x + block.w / 2 < own.x || block.x + block.w / 2 > own.x + own.w || block.y + block.h / 2 < own.y || block.y + block.h / 2 > own.y + own.h);
  const bare = own?.box?.shape === 'text';
  const style = boxStyle(doc, shape, 'text', false, false);
  // Blank lines around the words are how a caption is often pushed under (or over) its picture.
  const raw = (shape.sheet.text ?? '').replace(/\r\n?|\u2028/g, '\n');
  const lead = /^\n*/.exec(raw)![0].length;
  const trail = /[\s\n]*$/.exec(raw)![0].split('\n').length - 1;
  const down = Math.abs(lead - trail) >= 2 ? ((lead - trail) * style.fontSize * 1.2) / 2 : 0;
  const pushed = !!own && Math.abs(down) > own.h / 4;
  if (!over && !outside && !pushed && !(bare && block)) return;
  const fitted = fitText(block ?? tidy(bounds(corners(shape))), label, style.fontSize);
  const at = down ? tidy({ ...fitted, y: fitted.y + down }) : fitted;
  if (bare) {
    d.nodes.splice(d.nodes.indexOf(own!), 1);
    d.nodes.push(Object.assign(own!, at));
    return;
  }
  if (own) own.label = '';
  const text: DiagramNode = { id: newId('n'), type: 'box', label, parentId: null, ...at, box: style };
  d.nodes.push(text);
  if (!own) page.nodeOf.set(shape.id, text.id);
}

/* ================================================================ pages */

interface Connect {
  sheet: string;
  cell: string;
}

const isOneD = (s: Shape) => ['BeginX', 'BeginY', 'EndX', 'EndY'].every((n) => value(s.sheet, n) !== undefined);

interface Page {
  diagram: Diagram;
  nodeOf: Map<string, string>;
  pictures: Map<string, string | null>;
  connectors: Shape[];
  /** Shapes that are glued to something (lines), and shapes something is glued to. */
  glued: Set<string>;
  targets: Set<string>;
  containers: DiagramNode[];
  /** Drawing order of each box, to tell which boxes a line was drawn on top of. */
  order: Map<string, number>;
  /** Filled boxes that the file draws lines over. */
  under: Set<DiagramNode>;
  /** Saved by this app, which routes its lines afresh. */
  own: boolean;
  /** Step badges pointing at shape ids, and boundary header icons, settled when everything is read. */
  later: Array<() => void>;
}

function sniff(b: Uint8Array): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/bmp' | 'image/svg+xml' | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  return /<svg[\s>]/i.test(new TextDecoder().decode(b.subarray(0, 4096))) ? 'image/svg+xml' : null;
}

/** Stores a picture in the diagram and returns its reference, or null if it is of a kind that cannot be shown. */
async function embed(pkg: Package, page: Page, shape: Shape, name: string): Promise<string | null> {
  const path = shape.foreign?.rels.get(shape.foreign.rid)?.target;
  if (!path) return null;
  let ref = page.pictures.get(path);
  if (ref !== undefined) return ref;
  ref = null;
  const bytes = await pkg.bytes(path, LIMITS.media);
  const mime = bytes && sniff(bytes);
  if (bytes && mime) {
    let payload = '';
    if (mime === 'image/svg+xml') {
      const text = new TextDecoder().decode(bytes);
      const clean = inspectSvg(text).ok ? text : sanitizeSvg(text);
      if (inspectSvg(clean).ok) payload = clean;
    } else payload = bytesToBase64(bytes);
    if (payload) {
      ref = `import/${randomKey()}`;
      (page.diagram.embeddedIcons ??= {})[ref] = { name: name || 'Picture from Visio', mime, payload, provenance: 'Picture imported from Visio' };
    }
  }
  page.pictures.set(path, ref);
  return ref;
}

/** Adds a node (or a connector to the list) for a shape and its sub-shapes. */
async function place(pkg: Package, doc: Doc, page: Page, shape: Shape, top: boolean): Promise<void> {
  const d = page.diagram;
  const marker = shape.name.startsWith('AWSAB ') ? shape.name.slice(6) : '';
  if (marker === 'Step text' || marker === 'Step pointer') return;
  count(doc, shape);
  const label = textOf(shape);
  const add = (node: Omit<DiagramNode, 'id' | 'label' | 'parentId'> & { label?: string }): DiagramNode => {
    const n: DiagramNode = { id: newId('n'), label, parentId: null, ...node };
    d.nodes.push(n);
    page.nodeOf.set(shape.id, n.id);
    page.order.set(n.id, shape.order);
    return n;
  };

  if (!shape.group && isOneD(shape)) {
    // A block arrow and the like is also "one-dimensional": it has an inside, and nothing is glued to it.
    const solid = geometry(doc, shape).some((p) => p.fill && p.segments[p.segments.length - 1].c === 'Z');
    if (page.glued.has(shape.id) || !solid) return void page.connectors.push(shape);
  }

  const parts = geometry(doc, shape);
  const box = () => {
    const pts = pointsOf(parts);
    // A rotated shape takes the box around its outline; otherwise its own size is kept.
    return tidy(bounds(upright(shape.matrix) || !pts.length ? [...pts, ...corners(shape)] : pts));
  };

  let candidate: DiagramNode | undefined;
  if (shape.foreign) {
    const at = tidy(bounds(corners(shape)));
    const ref = await embed(pkg, page, shape, label);
    if (marker === 'Boundary icon') {
      const owner = user(shape, 'awsabOwner');
      if (ref && owner) {
        page.later.push(() => {
          const g = byId(d, page.nodeOf.get(owner));
          if (g?.type === 'group') g.iconRef = ref;
        });
      }
      return;
    }
    if (!ref) {
      doc.notes.add(`A picture${label ? ` "${label.slice(0, 40)}"` : ''} of a kind that cannot be shown (such as EMF or WMF) is a labelled box`);
      // A small one gets no made-up name: it would be written over the shapes around it.
      add({ type: 'box', ...at, label: label || (at.w >= 96 ? shape.name || 'Picture' : ''), box: { ...boxStyle(doc, shape, 'rect', false, true), stroke: DEFAULT_LINE, dash: '6 4' } });
    } else if (marker !== 'Picture' && (marker === 'Icon' || label || page.targets.has(shape.id) || (at.w <= 128 && at.h <= 128))) {
      // Small or labelled pictures behave as icons: they keep their label, and lines meet them.
      add({ type: 'icon', ...at, iconRef: ref });
    } else add({ type: 'image', ...at, iconRef: ref, label: user(shape, 'awsabTitle') ?? label });
    if (!upright(shape.matrix)) doc.notes.add('Rotated pictures are shown upright');
  } else if (marker === 'Step') {
    const node = add({ type: 'step', ...box(), label: user(shape, 'awsabStepText') ?? '', step: { n: Number(user(shape, 'awsabStepN')) || 1, color: user(shape, 'awsabStepColor') ?? STEP_COLOR, ...(user(shape, 'awsabStepHide') === '1' ? { hideText: true } : {}) } });
    const target = user(shape, 'awsabStepTarget');
    if (target) page.later.push(() => (node.step!.target = page.nodeOf.get(target)));
    return;
  } else if (marker === 'Legend') {
    add({ type: 'legend', ...box(), label: user(shape, 'awsabTitle') ?? 'Steps' });
    return;
  } else {
    const visible = parts.filter((p) => p.fill || p.stroke);
    const lineShown = Number(cellOf(doc, shape, 'LineStyle', 'LinePattern') ?? 1) !== 0;
    const filled = visible.some((p) => p.fill);
    const lined = visible.some((p) => p.stroke);
    const at = box();
    const one = visible.length === 1 ? visible[0] : undefined;
    const rect = one && isRect(one, at) ? one : undefined;
    const container = shape.group || user(shape, 'msvStructureType') === 'Container';
    if (marker === 'Boundary' || marker === 'Text') {
      if (marker === 'Text') add({ type: 'box', ...at, box: boxStyle(doc, shape, 'text', false, false) });
      else {
        const s = boxStyle(doc, shape, 'rect', filled, lined);
        add({ type: 'group', ...at, style: { stroke: s.stroke, fill: s.fill, dash: s.dash, labelColor: s.fontColor, strokeWidth: s.strokeWidth ?? (lined && lineShown ? 1 : 2) } });
      }
    } else if (!visible.length) {
      if (label) add({ type: 'box', ...at, box: boxStyle(doc, shape, 'text', false, false) });
      else if (!shape.children.length && [...shape.sheet.sections.keys()].some((k) => k.startsWith('Geometry:')) && !parts.length && !shape.sheet.sections.get('Geometry:0')?.cells.has('NoShow')) {
        doc.notes.add(`The outline of "${shape.name || `shape ${shape.id}`}" could not be read: it is a labelled box`);
        add({ type: 'box', ...at, label: shape.name || 'Shape', box: boxStyle(doc, shape, 'rect', true, true) });
      }
    } else {
      let kind = 'rect';
      if (rect) kind = Number(cellOf(doc, shape, 'LineStyle', 'Rounding') ?? 0) > 0 ? 'rounded' : 'rect';
      else if (one?.ellipse && upright(shape.matrix)) kind = 'ellipse';
      else {
        const outline = fileShape(shape.name, visible, at);
        const key = outline && addFileShape((d.fileShapes ??= {}), outline);
        if (key) kind = FILE_PREFIX + key;
        else doc.notes.add(outline ? 'Too many different shapes: some are plain rectangles' : `The outline of "${shape.name}" could not be read: it is a labelled box`);
      }
      const node = add({ type: 'box', ...at, box: boxStyle(doc, shape, kind, filled, lined) });
      // A group or Visio container that is only a rectangle may turn out to be a boundary.
      if (top && container && rect) candidate = node;
    }
  }

  const own = page.nodeOf.get(shape.id);
  for (const c of shape.children) await place(pkg, doc, page, c, false);
  // A group that draws more than its own outline is not a mere container.
  if (candidate && shape.children.every((c) => !page.nodeOf.has(c.id))) page.containers.push(candidate);
  if (label && !marker && !shape.foreign) placeText(doc, page, shape, label);
  // Lines glued to a group that draws only its caption, or nothing, go to its largest part.
  if (!own || (shape.group && byId(d, own)?.box?.shape === 'text')) {
    const parts = shape.children.map((c) => byId(d, page.nodeOf.get(c.id))).filter((n): n is DiagramNode => !!n && n.box?.shape !== 'text');
    const largest = parts.sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (largest) page.nodeOf.set(shape.id, largest.id);
  }
}

/** Counts what is not carried over, to say so once. */
function count(doc: Doc, s: Shape): void {
  const has = (name: string) => [...s.sheet.sections.keys()].some((k) => k.startsWith(name));
  const add = (k: string, yes: boolean) => yes && (doc.ignored[k] = (doc.ignored[k] ?? 0) + 1);
  add('shape data', has('Property:'));
  add('hyperlinks', has('Hyperlink:'));
  add('gradients', value(s.sheet, 'FillGradientEnabled') === '1');
  add('shadows', Number(value(s.sheet, 'ShdwPattern') ?? 0) > 0);
}

/** The corners of a connector drawn with straight pieces only, from its beginning to its end; else null. */
function turns(parts: Part[], begin: Pt, finish: Pt): Pt[] | null {
  if (parts.length !== 1) return null;
  const segments = parts[0].segments;
  if (segments.some((s, i) => s.c !== (i ? 'L' : 'M'))) return null;
  const path = segments.map((s) => s.p[0] as Pt);
  const far = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  if (far(path[0], finish) < far(path[0], begin)) path.reverse();
  // Points that do not turn the line are not corners.
  for (let i = path.length - 2; i > 0; i--) {
    const [[ax, ay], [x, y], [bx, by]] = [path[i - 1], path[i], path[i + 1]];
    if (Math.abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) <= 2 * Math.hypot(bx - ax, by - ay)) path.splice(i, 1);
  }
  return path;
}

/**
 * A connector's colour, thickness and dashes. A drawing from elsewhere keeps the app's plain line unless
 * the file says something of its own: black, hairline to 0.75 pt and theme colours are what Visio draws
 * by default. A file this app wrote is read back as written.
 */
function lineLook(doc: Doc, s: Shape, own: boolean): Pick<DiagramEdge, 'color' | 'width' | 'dashed' | 'dash'> {
  const pattern = Number(cellOf(doc, s, 'LineStyle', 'LinePattern') ?? 1);
  const themed = !!styled(doc, s, 'LineStyle', (sheet) => sheet.cells.get('LineColor')?.f)?.includes('THEMEVAL');
  const stroke = themed ? undefined : lineColor(color(doc, cellOf(doc, s, 'LineStyle', 'LineColor'), ''));
  const plain = stroke === DEFAULT_LINE || (!own && stroke === '#000000');
  const px = Number(cellOf(doc, s, 'LineStyle', 'LineWeight') ?? 0) * PX;
  const usual = !(px > 0) || Math.abs(px - LINE_WIDTH) < 0.05 || (!own && px <= 1.1);
  const width = usual ? undefined : lineWidth(clampWidth(px));
  return {
    ...(stroke && !plain ? { color: stroke } : {}),
    ...(width ? { width } : {}),
    ...(pattern > 1 ? { dashed: true } : {}),
    ...(pattern === 3 ? { dash: 'dotted' as const } : {}),
  };
}

function connect(doc: Doc, page: Page, s: Shape, connects: Map<string, { from?: Connect; to?: Connect }>): void {
  const d = page.diagram;
  const at = (x: string, y: string) => apply(s.parent, [num(s.sheet, x, 0), num(s.sheet, y, 0)]);
  const parts = geometry(doc, s);
  // Without a pin the outline cannot be placed, and only the ends are known.
  const placed = s.sheet.cells.has('PinX') && s.sheet.cells.has('PinY');
  const path = placed ? turns(parts, at('BeginX', 'BeginY'), at('EndX', 'EndY')) : null;
  // What is drawn is what counts: some tools write ends that their own outline does not have.
  const drawnEnd = (cell: Pt, p: Pt | undefined) => (p && Math.hypot(p[0] - cell[0], p[1] - cell[1]) > 2 ? p : cell);
  const a = drawnEnd(at('BeginX', 'BeginY'), path?.[0]);
  const b = drawnEnd(at('EndX', 'EndY'), path?.[path.length - 1]);
  const c = connects.get(s.id);
  const round = ([x, y]: Pt) => ({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
  const linked = (link: Connect | undefined) => {
    const n = byId(d, link ? page.nodeOf.get(link.sheet) : undefined);
    return n && n.type !== 'step' && n.type !== 'legend' ? n : undefined;
  };
  const inside = (n: DiagramNode | undefined, [x, y]: Pt) => !!n && x > n.x - 2 && x < n.x + n.w + 2 && y > n.y - 2 && y < n.y + n.h + 2;
  const ends = [linked(c?.from), linked(c?.to)];
  const bends = page.own || !path ? [] : path.slice(1, -1).filter((p) => !inside(ends[0], p) && !inside(ends[1], p)).slice(0, 20);
  const end = (link: Connect | undefined, n: DiagramNode | undefined, p: Pt): { id: string; side?: Side; point?: { x: number; y: number } } => {
    // Glued to a connection point, or met by a line that keeps its corners: that side. Else the app chooses.
    if (n) return { id: n.id, ...(link!.cell.startsWith('Connections') || bends.length ? { side: nearestSide(n, p[0], p[1]) } : {}) };
    return { id: '', point: round(p) };
  };
  const from = end(c?.from, ends[0], a);
  const to = end(c?.to, ends[1], b);
  const begin = Number(cellOf(doc, s, 'LineStyle', 'BeginArrow') ?? 0) > 0;
  const finish = Number(cellOf(doc, s, 'LineStyle', 'EndArrow') ?? 0) > 0;
  const arrowheads: Arrowheads = begin ? (finish ? 'both' : 'start') : finish ? 'end' : 'none';
  const single = parts.length === 1 && parts[0].segments.length === 2 && parts[0].segments[1].c === 'L';
  const straight = (path ? path.length === 2 : single) && Math.abs(a[0] - b[0]) > 1 && Math.abs(a[1] - b[1]) > 1;
  const label = textOf(s).slice(0, 200);
  const edge: DiagramEdge = {
    id: newId('e'),
    from: from.id,
    to: to.id,
    ...(from.point ? { fromPoint: from.point } : {}),
    ...(to.point ? { toPoint: to.point } : {}),
    ...(from.side ? { fromSide: from.side } : {}),
    ...(to.side ? { toSide: to.side } : {}),
    ...(label ? { label } : {}),
    ...lineLook(doc, s, page.own),
    ...(arrowheads !== 'end' ? { arrowheads } : {}),
    ...(straight ? { route: 'straight' as const } : {}),
    ...(bends.length ? { points: bends.map(round) } : {}),
  };
  d.edges.push(edge);
  page.nodeOf.delete(s.id);
  const drawn = placed ? pointsOf(parts) : [];
  uncover(page, s, drawn.length > 1 ? drawn : [a, b], [from.id, to.id]);
}

const isWhite = (colour: string) => /^#f{6}$/i.test(colour);

/**
 * The app draws lines under boxes, Visio in the file's order. A box that a later line runs across is noted:
 * a white one is left unfilled (it looks the same on the white canvas), others are put behind the lines.
 */
function uncover(page: Page, s: Shape, path: Pt[], ends: string[]): void {
  const along = path.slice(1).flatMap(([x, y], i) => Array.from({ length: 19 }, (_, k) => [path[i][0] + ((x - path[i][0]) * (k + 1)) / 20, path[i][1] + ((y - path[i][1]) * (k + 1)) / 20]));
  for (const n of page.diagram.nodes) {
    if (n.type !== 'box' || !n.box || n.box.fill === 'none' || n.box.shape === 'text' || ends.includes(n.id)) continue;
    if ((page.order.get(n.id) ?? Infinity) > s.order) continue;
    if (!along.some(([x, y]) => x > n.x + 2 && x < n.x + n.w - 2 && y > n.y + 2 && y < n.y + n.h - 2)) continue;
    if (isWhite(n.box.fill)) n.box.fill = 'none';
    else page.under.add(n);
  }
}

/**
 * Puts filled shapes that lines cross, or that hold other things, behind the lines, with every filled shape
 * lying under one of them. A picture on such a fill becomes an icon, which is drawn over it.
 */
function layer(page: Page): void {
  const nodes = page.diagram.nodes;
  const order = (n: DiagramNode) => page.order.get(n.id) ?? Infinity;
  const overlaps = (a: DiagramNode, b: DiagramNode) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const holds = (a: DiagramNode, b: DiagramNode) => {
    const [x, y] = [b.x + b.w / 2, b.y + b.h / 2];
    return a !== b && b.w * b.h < 0.8 * a.w * a.h && order(b) > order(a) && x > a.x && x < a.x + a.w && y > a.y && y < a.y + a.h;
  };
  const filled = nodes.filter((n) => n.type === 'box' && n.box!.shape !== 'text' && n.box!.fill !== 'none');
  const behind = nodes.filter((n) => n.type === 'group' && n.style!.fill !== 'none');
  for (const n of [...filled].sort((a, b) => order(b) - order(a))) {
    const lined = page.under.has(n) || (!isWhite(n.box!.fill) && nodes.some((m) => holds(n, m)));
    if (!lined && !behind.some((m) => order(m) > order(n) && overlaps(m, n))) continue;
    n.box!.behind = true;
    behind.push(n);
  }
  for (const n of nodes) {
    if (n.type !== 'image' || !behind.some((m) => order(m) < order(n) && overlaps(m, n))) continue;
    n.type = 'icon';
    n.label = '';
  }
}

async function convertPage(pkg: Package, doc: Doc, part: string, height: number, name: string, own: boolean): Promise<Diagram> {
  const root = await pkg.xml(part);
  if (!root) throw new Error('A page of the drawing is missing from the file');
  const rels = await pkg.rels(part);
  const connects = new Map<string, { from?: Connect; to?: Connect }>();
  const glued = new Set<string>();
  const targets = new Set<string>();
  for (const c of childrenOf(child(root, 'Connects'), 'Connect')) {
    const { FromSheet, FromCell, ToSheet, ToCell } = c.attrs;
    const end = /^Begin/.test(FromCell ?? '') ? 'from' : /^End/.test(FromCell ?? '') ? 'to' : null;
    if (!end || !FromSheet || !ToSheet) continue;
    const entry = connects.get(FromSheet) ?? {};
    entry[end] = { sheet: ToSheet, cell: ToCell ?? '' };
    connects.set(FromSheet, entry);
    glued.add(FromSheet);
    targets.add(ToSheet);
  }
  const page: Page = { diagram: emptyDiagram(name), nodeOf: new Map(), pictures: new Map(), connectors: [], glued, targets, containers: [], order: new Map(), under: new Set(), own, later: [] };
  const matrix: Matrix = [PX, 0, 0, -PX, 0, height * PX];
  for (const el of childrenOf(child(root, 'Shapes'), 'Shape')) {
    const shape = resolve(el, { doc, rels, matrix, depth: 0 });
    if (!shape) break;
    await place(pkg, doc, page, shape, true);
  }
  for (const s of page.connectors) connect(doc, page, s, connects);
  for (const f of page.later) f();
  const d = page.diagram;
  for (const node of page.containers.slice(0, 200)) {
    const inside = (n: DiagramNode) => {
      const [x, y] = [n.x + n.w / 2, n.y + n.h / 2];
      return n !== node && n.w * n.h < node.w * node.h && x >= node.x && x <= node.x + node.w && y >= node.y && y <= node.y + node.h;
    };
    if (!d.nodes.some(inside)) continue;
    const b = node.box!;
    node.type = 'group';
    node.style = { stroke: b.stroke, fill: b.fill, dash: b.dash, labelColor: b.fontColor, strokeWidth: b.strokeWidth ?? 2 };
    delete node.box;
  }
  layer(page);
  if (d.nodes.some((n) => n.type === 'group')) reparentAll(d);
  return validateDiagram(d);
}

/* ================================================================ stencils */

/** Every master as one shape: the outlines of all its parts together. */
function stencilShapes(doc: Doc): FileShapes {
  const out: FileShapes = {};
  let skipped = 0;
  let cut = 0;
  for (const master of doc.masters.values()) {
    const parts: Part[] = [];
    const extent: Pt[] = [];
    const walk = (s: Shape) => {
      count(doc, s);
      // Connector masters are lines, not shapes to place.
      if (isOneD(s) && !geometry(doc, s).some((p) => p.fill)) return;
      parts.push(...geometry(doc, s).filter((p) => p.fill || p.stroke));
      if (!s.foreign && upright(s.matrix)) extent.push(...corners(s));
      s.children.forEach(walk);
    };
    for (const el of master.shapes) {
      const shape = resolve(el, { doc, rels: master.rels, master, fromMaster: true, matrix: [PX, 0, 0, -PX, 0, 0], depth: 0 });
      if (shape) walk(shape);
    }
    const pts = pointsOf(parts);
    const shape = pts.length ? fileShape(master.name, parts, tidy(bounds([...pts, ...extent]))) : null;
    if (!shape) skipped++;
    else if (!addFileShape(out, shape)) cut++;
  }
  if (cut) doc.notes.add(`${cut} master${cut === 1 ? '' : 's'} did not fit (limit reached)`);
  if (skipped) doc.notes.add(`${skipped} master${skipped === 1 ? '' : 's'} without an outline that can be drawn (such as lines and pictures) ${skipped === 1 ? 'was' : 'were'} left out`);
  return out;
}

/* ================================================================ file */

export async function readVsdx(bytes: Uint8Array, file = 'drawing.vsdx'): Promise<VisioResult> {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error(OLD_VISIO);
  const pkg = new Package(bytes);
  const root = await pkg.rels('');
  const main = [...root.values()].find((r) => r.type.endsWith('/relationships/document'))?.target ?? 'visio/document.xml';
  const document = await pkg.xml(main);
  if (!document || document.name !== 'VisioDocument') throw new Error('This is not a Visio drawing');
  const types = await pkg.xml('[Content_Types].xml');
  const stencil = !!types?.children.some((c) => c.attrs.ContentType?.includes('ms-visio.stencil.main'));

  const doc: Doc = { masters: new Map(), styles: new Map(), colors: [], notes: new Set(), count: 0, ignored: {} };
  for (const c of childrenOf(child(document, 'Colors'), 'ColorEntry')) {
    const ix = Number(c.attrs.IX);
    if (ix >= 0 && ix < 1000 && /^#[0-9a-fA-F]{6}$/.test(c.attrs.RGB ?? '')) doc.colors[ix] = c.attrs.RGB;
  }
  for (const s of childrenOf(child(document, 'StyleSheets'), 'StyleSheet').slice(0, 1000)) {
    const { ID, LineStyle, FillStyle, TextStyle } = s.attrs;
    if (ID !== undefined) doc.styles.set(ID, { sheet: readSheet(s), parents: { LineStyle, FillStyle, TextStyle } });
  }

  const rels = await pkg.rels(main);
  const partOf = (suffix: string) => [...rels.values()].find((r) => r.type.endsWith(suffix))?.target;

  const mastersPart = partOf('/masters');
  if (mastersPart) {
    const list = await pkg.xml(mastersPart);
    const masterRels = await pkg.rels(mastersPart);
    for (const m of childrenOf(list ?? undefined, 'Master').slice(0, 1000)) {
      const part = masterRels.get(relId(m))?.target;
      const content = part ? await pkg.xml(part) : null;
      if (!content) continue;
      const shapes = childrenOf(child(content, 'Shapes'), 'Shape');
      const ids = new Map<string, XmlEl>();
      const index = (els: XmlEl[], depth: number) => {
        for (const e of els) {
          ids.set(e.attrs.ID ?? '', e);
          if (depth < LIMITS.depth) index(childrenOf(child(e, 'Shapes'), 'Shape'), depth + 1);
        }
      };
      index(shapes, 0);
      doc.masters.set(m.attrs.ID ?? '', { name: baseName(m.attrs.Name ?? m.attrs.NameU ?? ''), shapes, byId: ids, rels: await pkg.rels(part!) });
    }
  }

  const app = await pkg.bytes('docProps/app.xml', LIMITS.xml);
  const own = !!app && new TextDecoder().decode(app.subarray(0, 4096)).includes('AWS Architecture Builder');

  const pages: VisioResult['pages'] = [];
  const pagesPart = partOf('/pages');
  if (pagesPart && !stencil) {
    const list = await pkg.xml(pagesPart);
    const pageRels = await pkg.rels(pagesPart);
    const all = childrenOf(list ?? undefined, 'Page');
    if (all.length > LIMITS.pages) doc.notes.add(`Only the first ${LIMITS.pages} pages were read`);
    for (const [i, p] of all.slice(0, LIMITS.pages).entries()) {
      const name = (p.attrs.Name ?? p.attrs.NameU ?? `Page-${i + 1}`).slice(0, 80);
      const part = pageRels.get(relId(p))?.target;
      if (!part) continue;
      const sheet = child(p, 'PageSheet');
      const height = Number(childrenOf(sheet, 'Cell').find((c) => c.attrs.N === 'PageHeight')?.attrs.V ?? 11);
      if (childrenOf(sheet, 'Section').some((s) => s.attrs.N === 'Layer')) doc.notes.add('Layers are not kept: every shape is shown');
      const diagram = await convertPage(pkg, doc, part, Number.isFinite(height) && height > 0 && height < 10_000 ? height : 11, name, own);
      if (diagram.nodes.length || diagram.edges.length) pages.push({ name, diagram });
      else if (all.length > 1) doc.notes.add(`Page "${name}" is empty`);
    }
  }

  let shapes: FileShapes | undefined;
  if (!pages.length) {
    if (!doc.masters.size) {
      if (stencil) throw new Error('The stencil holds no shapes');
      pages.push({ name: 'Page-1', diagram: emptyDiagram() });
      doc.notes.add('The drawing has no shapes on its pages');
    } else {
      doc.count = 0;
      shapes = stencilShapes(doc);
    }
  }
  for (const [what, n] of Object.entries(doc.ignored)) if (n >= 3) doc.notes.add(`Not carried over: ${what} (on ${n} shapes)`);

  const nodes = pages.flatMap((p) => p.diagram.nodes);
  const pictures = nodes.filter((n) => n.type === 'image' || (n.type === 'icon' && n.iconRef)).length;
  const report: VisioReport = {
    file,
    pages: pages.map((p) => p.name),
    shapes: nodes.length - pictures,
    connectors: pages.reduce((n, p) => n + p.diagram.edges.length, 0),
    pictures,
    notes: [...doc.notes].slice(0, 40),
  };
  return { pages, ...(shapes ? { stencil: shapes } : {}), report };
}
