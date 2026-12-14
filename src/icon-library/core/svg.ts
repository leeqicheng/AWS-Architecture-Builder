/**
 * SVG inspection and sanitisation (no DOM required, works in Node and browsers).
 *
 * Icons are always displayed through <img>/<image> elements (where SVG cannot
 * execute script), so this is defence in depth for imported packages and
 * user-supplied custom icons. Official AWS assets are expected to pass
 * unchanged; the audit reports any asset that had to be modified.
 */

const DANGEROUS_ELEMENTS = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video', 'handler', 'listener'];

export interface SvgInspection {
  ok: boolean;
  issues: string[];
}

export function inspectSvg(text: string): SvgInspection {
  const issues: string[] = [];
  if (!/<svg[\s>]/i.test(text)) issues.push('no <svg> root element');
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) issues.push('DOCTYPE/ENTITY declaration');
  for (const el of DANGEROUS_ELEMENTS) {
    if (new RegExp(`<${el}[\\s>/]`, 'i').test(text)) issues.push(`<${el}> element`);
  }
  if (/\son[a-z]+\s*=/i.test(text)) issues.push('event handler attribute');
  if (/javascript:/i.test(text)) issues.push('javascript: URL');
  const hrefs = text.match(/(?:xlink:)?href\s*=\s*("[^"]*"|'[^']*')/gi) ?? [];
  for (const h of hrefs) {
    const v = h.replace(/^[^=]*=\s*/, '').slice(1, -1).trim();
    if (!v.startsWith('#') && !/^data:image\/(png|jpeg|gif|webp);base64,/i.test(v)) issues.push(`external reference ${v.slice(0, 60)}`);
  }
  if (/url\(\s*['"]?(?!#)[^)]/i.test(text)) issues.push('external url() reference');
  if (/@import/i.test(text)) issues.push('@import');
  return { ok: issues.length === 0, issues };
}

export function sanitizeSvg(text: string): string {
  let s = text.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, '').replace(/<!ENTITY[\s\S]*?>/gi, '');
  for (const el of DANGEROUS_ELEMENTS) {
    s = s.replace(new RegExp(`<${el}[\\s\\S]*?<\\/${el}\\s*>`, 'gi'), '');
    s = s.replace(new RegExp(`<${el}[^>]*\\/?>`, 'gi'), '');
  }
  s = s.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/((?:xlink:)?href)\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, _attr, _q, d, sq) => {
    const v = (d ?? sq ?? '').trim();
    return v.startsWith('#') || /^data:image\/(png|jpeg|gif|webp);base64,/i.test(v) ? m : '';
  });
  s = s.replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none');
  s = s.replace(/@import[^;]*;?/gi, '');
  s = s.replace(/javascript:/gi, '');
  return s;
}

/** Intrinsic size of an SVG from its width/height or viewBox. */
export function svgSize(text: string): { width: number; height: number } {
  const head = text.slice(0, 2000);
  const root = head.match(/<svg[^>]*>/i)?.[0] ?? '';
  const vb = root.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  const w = root.match(/\swidth\s*=\s*["']\s*([\d.]+)/i);
  const h = root.match(/\sheight\s*=\s*["']\s*([\d.]+)/i);
  const width = w ? parseFloat(w[1]) : vb ? parseFloat(vb[1]) : 0;
  const height = h ? parseFloat(h[1]) : vb ? parseFloat(vb[2]) : 0;
  return { width, height };
}

/** Intrinsic size of a PNG from its IHDR chunk. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return { width: 0, height: 0 };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
