/**
 * Diagram -> SVG markup. Used both for the interactive canvas and for exports,
 * so what is exported is exactly what is shown. Every icon is embedded as a
 * data: URI, which makes exported diagrams fully self-contained.
 */
import type { IconLibrary } from '../icon-library/library.ts';
import { toDataUrl } from '../icon-library/library.ts';
import { drawOrder, byId, layerOf, type Diagram, type DiagramNode } from './model.ts';

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface ResolvedImage {
  href: string | null;
  provenance: string;
  /** 'library' | 'embedded' (from the diagram file) | 'missing'. */
  via: 'library' | 'embedded' | 'missing';
  name: string;
}

export function resolveImage(lib: IconLibrary, d: Diagram, ref: string | undefined, theme: 'light' | 'dark' = 'light'): ResolvedImage {
  if (!ref) return { href: null, provenance: '', via: 'missing', name: '' };
  const item = lib.resolve(ref);
  if (item) {
    const href = lib.itemImage(item, theme);
    if (href) return { href, provenance: item.provenance, via: 'library', name: item.name };
  }
  const emb = (theme === 'dark' ? d.embeddedIcons?.[`${ref}#dark`] : undefined) ?? d.embeddedIcons?.[ref];
  if (emb) return { href: toDataUrl(emb.mime, emb.payload), provenance: `${emb.provenance} (embedded in diagram)`, via: 'embedded', name: emb.name };
  return { href: null, provenance: 'Missing icon', via: 'missing', name: ref };
}

const FONT = "font-family=\"'Amazon Ember', 'Helvetica Neue', Arial, sans-serif\"";

function wrapLabel(text: string, maxChars: number, maxLines = 60): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

function lockGlyph(x: number, y: number): string {
  return `<g class="lock" transform="translate(${x},${y})"><rect x="0" y="5" width="10" height="8" rx="1" fill="#5F6B7A"/><path d="M2.5 5V3.5a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="#5F6B7A" stroke-width="1.5"/></g>`;
}

function renderGroup(lib: IconLibrary, d: Diagram, n: DiagramNode): string {
  const st = n.style ?? { stroke: '#7D8998', fill: 'none', dash: '6 4', labelColor: '#232F3E', strokeWidth: 2 };
  const img = n.iconRef ? resolveImage(lib, d, n.iconRef) : null;
  const iconSize = 28;
  const hasIcon = !!img?.href;
  let s = `<g class="node group" data-id="${esc(n.id)}">`;
  s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="${esc(st.fill)}" stroke="${esc(st.stroke)}" stroke-width="${st.strokeWidth}"${st.dash ? ` stroke-dasharray="${esc(st.dash)}"` : ''}/>`;
  if (hasIcon) s += `<image x="${n.x}" y="${n.y}" width="${iconSize}" height="${iconSize}" href="${img!.href}" preserveAspectRatio="xMidYMid meet"/>`;
  else if (img && img.via === 'missing') s += `<rect x="${n.x}" y="${n.y}" width="${iconSize}" height="${iconSize}" fill="#fff" stroke="#D13212" stroke-dasharray="3 2"/>`;
  const lx = n.x + (img ? iconSize + 8 : 10);
  s += `<text x="${lx}" y="${n.y + 18}" ${FONT} font-size="13" font-weight="600" fill="${esc(st.labelColor)}">${esc(n.label)}</text>`;
  if (n.locked) s += lockGlyph(n.x + n.w - 16, n.y + 4);
  return s + '</g>';
}

function renderIcon(lib: IconLibrary, d: Diagram, n: DiagramNode): string {
  const img = resolveImage(lib, d, n.iconRef, n.theme);
  let s = `<g class="node icon" data-id="${esc(n.id)}" data-via="${img.via}">`;
  if (img.href) {
    s += `<image x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" href="${img.href}" preserveAspectRatio="xMidYMid meet"><title>${esc(img.provenance)}</title></image>`;
  } else {
    s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="#FFF5F5" stroke="#D13212" stroke-dasharray="4 3"/>`;
    s += `<text x="${n.x + n.w / 2}" y="${n.y + n.h / 2}" ${FONT} font-size="10" fill="#D13212" text-anchor="middle">missing icon</text>`;
  }
  const lines = n.label.split('\n').flatMap((l) => wrapLabel(l, Math.max(14, Math.round(n.w / 4.2)))).slice(0, 4);
  lines.forEach((line, i) => {
    s += `<text x="${n.x + n.w / 2}" y="${n.y + n.h + 15 + i * 14}" ${FONT} font-size="12" fill="#232F3E" text-anchor="middle">${esc(line)}</text>`;
  });
  if (n.locked) s += lockGlyph(n.x + n.w - 6, n.y - 8);
  return s + '</g>';
}

function renderBox(n: DiagramNode): string {
  const b = n.box ?? { shape: 'rect', fill: 'none', stroke: '#545B64', dash: '', fontColor: '#232F3E', fontSize: 12 };
  let s = `<g class="node box" data-id="${esc(n.id)}">`;
  const dash = b.dash ? ` stroke-dasharray="${esc(b.dash)}"` : '';
  // Text boxes keep a transparent hit area so they can be selected.
  const fill = b.shape === 'text' ? 'transparent' : esc(b.fill === 'none' ? 'transparent' : b.fill);
  const stroke = b.shape === 'text' ? 'none' : esc(b.stroke);
  if (b.shape === 'ellipse') s += `<ellipse cx="${n.x + n.w / 2}" cy="${n.y + n.h / 2}" rx="${n.w / 2}" ry="${n.h / 2}" fill="${fill}" stroke="${stroke}"${dash}/>`;
  else s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}"${b.shape === 'rounded' ? ' rx="8"' : ''} fill="${fill}" stroke="${stroke}"${dash}/>`;
  const fs = b.fontSize;
  const lines = n.label
    .split('\n')
    .flatMap((l) => (l.trim() ? wrapLabel(l, Math.max(4, Math.floor(n.w / (fs * 0.55)))) : ['']))
    .slice(0, 60);
  const lh = fs * 1.25;
  const total = lines.length * lh;
  const top = b.valign === 'top' ? n.y + 4 : b.valign === 'bottom' ? n.y + n.h - total - 4 : n.y + (n.h - total) / 2;
  const anchor = b.align === 'left' ? 'start' : b.align === 'right' ? 'end' : 'middle';
  const tx = b.align === 'left' ? n.x + 4 : b.align === 'right' ? n.x + n.w - 4 : n.x + n.w / 2;
  lines.forEach((line, i) => {
    if (line) s += `<text x="${tx}" y="${top + (i + 0.8) * lh}" ${FONT} font-size="${fs}"${b.bold ? ' font-weight="600"' : ''} fill="${esc(b.fontColor)}" text-anchor="${anchor}">${esc(line)}</text>`;
  });
  if (n.locked) s += lockGlyph(n.x + n.w - 12, n.y + 2);
  return s + '</g>';
}

function renderImage(lib: IconLibrary, d: Diagram, n: DiagramNode): string {
  const img = resolveImage(lib, d, n.iconRef);
  let s = `<g class="node image" data-id="${esc(n.id)}" data-via="${img.via}">`;
  if (img.href) s += `<image x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" href="${img.href}" preserveAspectRatio="none"/>`;
  else s += `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="#FFF5F5" stroke="#D13212" stroke-dasharray="4 3"/>`;
  if (n.locked) s += lockGlyph(n.x + n.w - 14, n.y + 4);
  return s + '</g>';
}

/** Point where the segment from the centre of `n` towards (tx,ty) leaves its rectangle. */
function boundaryPoint(n: DiagramNode, tx: number, ty: number): [number, number] {
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return [cx, cy];
  const sx = dx !== 0 ? n.w / 2 / Math.abs(dx) : Infinity;
  const sy = dy !== 0 ? n.h / 2 / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return [cx + dx * s, cy + dy * s];
}

export function renderEdges(d: Diagram, selected: Set<string> = new Set()): string {
  let s = '';
  for (const e of d.edges) {
    const a = byId(d, e.from);
    const b = byId(d, e.to);
    if (!a || !b) continue;
    const [x1, y1] = boundaryPoint(a, b.x + b.w / 2, b.y + b.h / 2);
    const [x2, y2] = boundaryPoint(b, a.x + a.w / 2, a.y + a.h / 2);
    const sel = selected.has(e.id);
    s += `<g class="edge${sel ? ' selected' : ''}" data-edge="${esc(e.id)}">`;
    s += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="12"/>`;
    s += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${sel ? '#0972D3' : '#545B64'}" stroke-width="${sel ? 2.5 : 1.6}"${e.dashed ? ' stroke-dasharray="6 4"' : ''} marker-end="url(#arrow)"/>`;
    if (e.label) {
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const w = e.label.length * 6.4 + 10;
      s += `<rect x="${mx - w / 2}" y="${my - 9}" width="${w}" height="18" rx="3" fill="#fff" opacity="0.9"/><text x="${mx}" y="${my + 4}" ${FONT} font-size="11" fill="#232F3E" text-anchor="middle">${esc(e.label)}</text>`;
    }
    s += '</g>';
  }
  return s;
}

export function renderNodes(lib: IconLibrary, d: Diagram, kind: 'group' | 'icon'): string {
  return drawOrder(d)
    .filter((n) => layerOf(n) === kind)
    .map((n) =>
      n.type === 'group' ? renderGroup(lib, d, n) : n.type === 'box' ? renderBox(n) : n.type === 'image' ? renderImage(lib, d, n) : renderIcon(lib, d, n),
    )
    .join('');
}

export const ARROW_DEFS = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#545B64"/></marker></defs>`;

export function diagramBounds(d: Diagram): { x: number; y: number; w: number; h: number } {
  if (!d.nodes.length) return { x: 0, y: 0, w: 400, h: 300 };
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of d.nodes) {
    x1 = Math.min(x1, n.x);
    y1 = Math.min(y1, n.y - 12);
    x2 = Math.max(x2, n.x + n.w);
    y2 = Math.max(y2, n.y + n.h + (n.type === 'icon' ? 60 : 0));
    x1 = Math.min(x1, n.type === 'icon' ? n.x - 40 : n.x);
    x2 = Math.max(x2, n.type === 'icon' ? n.x + n.w + 40 : n.x + n.w);
  }
  const pad = 30;
  return { x: x1 - pad, y: y1 - pad, w: x2 - x1 + pad * 2, h: y2 - y1 + pad * 2 };
}

/** A standalone SVG document with no external references. */
export function exportSvg(lib: IconLibrary, d: Diagram): string {
  const b = diagramBounds(d);
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${Math.ceil(b.w)}" height="${Math.ceil(b.h)}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}">` +
    `<title>${esc(d.name)}</title>` +
    `<desc>Created with AWS Architecture Builder. Icons: official AWS Architecture Icons package ${esc(lib.installed.manifest.package.version)}; resource shapes and generic symbols are not AWS icons.</desc>` +
    ARROW_DEFS +
    `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#ffffff"/>` +
    renderNodes(lib, d, 'group') +
    renderEdges(d) +
    renderNodes(lib, d, 'icon') +
    `</svg>\n`
  );
}

/** Diagram JSON with snapshots of every referenced icon (self-contained). */
export function exportJson(lib: IconLibrary, d: Diagram): string {
  const embeddedIcons: NonNullable<Diagram['embeddedIcons']> = {};
  for (const n of d.nodes) {
    if (!n.iconRef || embeddedIcons[n.iconRef]) continue;
    const item = lib.resolve(n.iconRef);
    if (item) {
      for (const theme of ['light', 'dark'] as const) {
        const key = theme === 'dark' ? item.assets.dark : item.assets.light;
        if (!key) continue;
        const a = lib.asset(key);
        if (a) embeddedIcons[theme === 'dark' ? `${n.iconRef}#dark` : n.iconRef] = { name: item.name, mime: a.mime, payload: a.payload, provenance: item.provenance };
      }
    } else if (d.embeddedIcons?.[n.iconRef]) {
      embeddedIcons[n.iconRef] = d.embeddedIcons[n.iconRef];
    }
  }
  const out: Diagram = { ...d, iconPackage: lib.installed.manifest.package.version, embeddedIcons };
  return JSON.stringify(out, null, 1);
}

export function exportHtml(lib: IconLibrary, d: Diagram): string {
  const svg = exportSvg(lib, d).replace(/^<\?xml[^>]*>\s*/, '');
  return (
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">` +
    `<title>${esc(d.name)}</title><style>body{margin:0;background:#f2f3f3;display:flex;justify-content:center;padding:24px}svg{background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.2);max-width:100%;height:auto}</style>` +
    `</head><body>${svg}</body></html>\n`
  );
}
