/**
 * Post-build: produce dist/AWS-Architecture-Builder.html, a single
 * self-contained file (application + complete icon library) that runs from
 * disk (file://) with no server and no network access. Inline scripts are
 * allowed by exact SHA-256 hashes in the Content-Security-Policy.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DIST = resolve(import.meta.dirname, '..', 'dist');
let html = readFileSync(join(DIST, 'index.html'), 'utf8');
const hashes: string[] = [];
const sha = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const safe = (js: string) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

// Stylesheets.
html = html.replace(/<link rel="stylesheet"[^>]*href="\.?\/?([^"]+)"[^>]*>/g, (_m, href) => `<style>${readFileSync(join(DIST, href), 'utf8')}</style>`);
// Classic icon library script.
html = html.replace(/<script src="\.\/aws-icon-library\.js"><\/script>/, () => {
  const js = safe(readFileSync(join(DIST, 'aws-icon-library.js'), 'utf8'));
  hashes.push(sha(js));
  return `<script>${js}</script>`;
});
// Application module.
html = html.replace(/<script type="module"[^>]*src="\.?\/?([^"]+)"[^>]*><\/script>/, (_m, src) => {
  const js = safe(readFileSync(join(DIST, src), 'utf8'));
  hashes.push(sha(js));
  return `<script type="module">${js}</script>`;
});
if (hashes.length !== 2 || /<script[^>]+src=/.test(html) || /<link rel="stylesheet"/.test(html)) {
  throw new Error('Standalone build: could not inline all scripts/styles');
}
html = html.replace(/script-src 'self'/, `script-src ${hashes.join(' ')}`);
html = html.replace(/default-src 'self'/, "default-src 'none'").replace(/img-src 'self' data: blob:/, 'img-src data: blob:').replace(/font-src 'self' data:/, 'font-src data:');
writeFileSync(join(DIST, 'AWS-Architecture-Builder.html'), html);
console.log(`Standalone build: dist/AWS-Architecture-Builder.html (${(html.length / 1048576).toFixed(1)} MiB)`);
