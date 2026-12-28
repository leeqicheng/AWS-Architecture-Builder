/**
 * Post-build: produce dist/AWS-Architecture-Builder.html, a single
 * self-contained file (application + complete icon library) that runs from
 * disk (file://) with no server and no network access. Inline scripts are
 * allowed by exact SHA-256 hashes in the Content-Security-Policy.
 *
 * Also writes dist/assets/TAD/, the optional add-on folder that goes beside the page on a web site.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { addonList, writeAddonFolder } from './addon-files.ts';

const DIST = resolve(import.meta.dirname, '..', 'dist');
let html = readFileSync(join(DIST, 'index.html'), 'utf8');
const hashes: string[] = [];
const sha = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const safe = (js: string) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
/**
 * Pure ASCII, so the file reads the same whatever encoding a server assumes. SharePoint serves pages
 * renamed to .aspx through ASP.NET, which reads a file without a byte-order mark in the server's
 * code page: any other character would be garbled and break the script hashes below.
 * In scripts every other character is written as a \uXXXX escape (valid in strings, templates,
 * regular expressions and comments, which is where they occur).
 */
const asciiJs = (js: string) => js.replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const asciiCss = (css: string) => css.replace(/[^\x00-\x7f]/gu, (c) => `\\${c.codePointAt(0)!.toString(16).padStart(6, '0')}`);
const asciiHtml = (h: string) => h.replace(/[^\x00-\x7f]/gu, (c) => `&#x${c.codePointAt(0)!.toString(16)};`);

// Stylesheets.
html = html.replace(/<link rel="stylesheet"[^>]*href="\.?\/?([^"]+)"[^>]*>/g, (_m, href) => `<style>${asciiCss(readFileSync(join(DIST, href), 'utf8'))}</style>`);
// Classic icon library script.
html = html.replace(/<script src="\.\/aws-icon-library\.js"><\/script>/, () => {
  const js = asciiJs(safe(readFileSync(join(DIST, 'aws-icon-library.js'), 'utf8')));
  hashes.push(sha(js));
  return `<script>${js}</script>`;
});
// Application module.
html = html.replace(/<script type="module"[^>]*src="\.?\/?([^"]+)"[^>]*><\/script>/, (_m, src) => {
  const js = asciiJs(safe(readFileSync(join(DIST, src), 'utf8')));
  hashes.push(sha(js));
  return `<script type="module">${js}</script>`;
});
if (hashes.length !== 2 || /<script[^>]+src=/.test(html) || /<link rel="stylesheet"/.test(html)) {
  throw new Error('Standalone build: could not inline all scripts/styles');
}
html = html.replace(/script-src 'self'/, `script-src ${hashes.join(' ')}`);
html = html.replace(/default-src 'self'/, "default-src 'none'").replace(/img-src 'self' data: blob:/, 'img-src data: blob:').replace(/font-src 'self' data:/, 'font-src data:');
html = asciiHtml(html);
// Hosting as a SharePoint/ASP.NET page (.aspx): nothing may look like server code to the page parser.
const serverSyntax = [/<%/, /<!--\s*#\s*include/i, /runat\s*=/i];
for (const re of serverSyntax) if (re.test(html)) throw new Error(`Standalone build: output contains ${re}, which ASP.NET would run as server code`);
if (/[^\x00-\x7f]/.test(html)) throw new Error('Standalone build: output is not pure ASCII');
if (!html.includes(addonList())) throw new Error('Standalone build: the add-on list is not in the page');
writeFileSync(join(DIST, 'AWS-Architecture-Builder.html'), html);
writeAddonFolder(join(DIST, 'assets', 'TAD'));
console.log(`Standalone build: dist/AWS-Architecture-Builder.html (${(html.length / 1048576).toFixed(1)} MiB)`);
