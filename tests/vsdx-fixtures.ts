/** Small Visio packages written by hand for the tests; nothing here comes from Microsoft's files. */
import { makeZip } from './helpers.ts';

const NS = 'http://schemas.microsoft.com/office/visio/2012/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const MS = 'http://schemas.microsoft.com/visio/2010/relationships';
const DECL = '<?xml version="1.0" encoding="UTF-8"?>';

export const c = (n: string, v: number | string, f?: string) => `<Cell N="${n}" V="${v}"${f ? ` F="${f}"` : ''}/>`;
export const row = (t: string, ix: number, cells: Record<string, number | string>) => `<Row T="${t}" IX="${ix}">${Object.entries(cells).map(([n, v]) => c(n, v)).join('')}</Row>`;
export const geo = (rows: string, ix = 0, flags: Record<string, number> = {}) => `<Section N="Geometry" IX="${ix}">${Object.entries(flags).map(([n, v]) => c(n, v)).join('')}${rows}</Section>`;

/** A 2-D shape whose centre is at (x, y) inches on the page. */
export function shape(id: number, x: number, y: number, w: number, h: number, body: string, attrs = ''): string {
  return `<Shape ID="${id}" ${attrs}>${c('PinX', x)}${c('PinY', y)}${c('Width', w)}${c('Height', h)}${c('LocPinX', w / 2, 'Width*0.5')}${c('LocPinY', h / 2, 'Height*0.5')}${body}</Shape>`;
}

export const poly = (...pts: Array<[number, number]>) => pts.map(([x, y], i) => row(i ? 'LineTo' : 'MoveTo', i + 1, { X: x, Y: y })).join('');
export const rectGeo = (w: number, h: number) => geo(poly([0, 0], [w, 0], [w, h], [0, h], [0, 0]));

export interface VsdxParts {
  pages?: Array<{ name: string; shapes: string; connects?: string; height?: number; rels?: Array<[string, string]> }>;
  masters?: Array<{ id: number; name: string; shapes: string }>;
  media?: Record<string, Uint8Array>;
  stencil?: boolean;
  document?: string;
}

const rels = (list: Array<[string, string]>) =>
  `${DECL}<Relationships xmlns="${PKG}/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`;

export function makeVsdx({ pages = [], masters = [], media = {}, stencil = false, document = '' }: VsdxParts): Uint8Array {
  const files: Record<string, string | Uint8Array> = {
    '[Content_Types].xml': `${DECL}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.${stencil ? 'stencil' : 'drawing'}.main+xml"/></Types>`,
    '_rels/.rels': rels([[`${MS}/document`, 'visio/document.xml']]),
    'visio/document.xml': `${DECL}<VisioDocument xmlns="${NS}">${document}</VisioDocument>`,
    'visio/_rels/document.xml.rels': rels([...(pages.length ? [[`${MS}/pages`, 'pages/pages.xml'] as [string, string]] : []), ...(masters.length ? [[`${MS}/masters`, 'masters/masters.xml'] as [string, string]] : [])]),
  };
  if (pages.length) {
    files['visio/pages/pages.xml'] = `${DECL}<Pages xmlns="${NS}" xmlns:r="${R}">${pages.map((p, i) => `<Page ID="${i}" Name="${p.name}"><PageSheet>${c('PageWidth', 11)}${c('PageHeight', p.height ?? 8)}</PageSheet><Rel r:id="rId${i + 1}"/></Page>`).join('')}</Pages>`;
    files['visio/pages/_rels/pages.xml.rels'] = rels(pages.map((_, i) => [`${MS}/page`, `page${i + 1}.xml`]));
    pages.forEach((p, i) => {
      files[`visio/pages/page${i + 1}.xml`] = `${DECL}<PageContents xmlns="${NS}" xmlns:r="${R}"><Shapes>${p.shapes}</Shapes>${p.connects ? `<Connects>${p.connects}</Connects>` : ''}</PageContents>`;
      if (p.rels) files[`visio/pages/_rels/page${i + 1}.xml.rels`] = rels(p.rels);
    });
  }
  if (masters.length) {
    files['visio/masters/masters.xml'] = `${DECL}<Masters xmlns="${NS}" xmlns:r="${R}">${masters.map((m, i) => `<Master ID="${m.id}" NameU="${m.name}" Name="${m.name}"><Rel r:id="rId${i + 1}"/></Master>`).join('')}</Masters>`;
    files['visio/masters/_rels/masters.xml.rels'] = rels(masters.map((_, i) => [`${MS}/master`, `master${i + 1}.xml`]));
    masters.forEach((m, i) => (files[`visio/masters/master${i + 1}.xml`] = `${DECL}<MasterContents xmlns="${NS}" xmlns:r="${R}"><Shapes>${m.shapes}</Shapes></MasterContents>`));
  }
  for (const [name, data] of Object.entries(media)) files[`visio/media/${name}`] = data;
  return makeZip(files);
}

/** A 1×1 red PNG. */
export const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));

/** Two masters: a triangle, and a two-part badge. */
export const stencil = () =>
  makeVsdx({
    stencil: true,
    masters: [
      { id: 2, name: 'Test triangle', shapes: shape(5, 0.5, 0.5, 1, 1, geo(poly([0, 0], [1, 0], [0.5, 1], [0, 0]))) },
      { id: 4, name: 'Test badge', shapes: `<Shape ID="1" Type="Group">${c('PinX', 1)}${c('PinY', 0.5)}${c('Width', 2)}${c('Height', 1)}<Shapes>${shape(2, 0.5, 0.5, 1, 1, rectGeo(1, 1))}${shape(3, 1.5, 0.5, 1, 1, geo(row('Ellipse', 1, { X: 0.5, Y: 0.5, A: 1, B: 0.5, C: 0.5, D: 1 }), 0, { NoFill: 1 }))}</Shapes></Shape>` },
    ],
  });
