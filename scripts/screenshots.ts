/**
 * Regenerates the README screenshots (docs/images/) and the example exports
 * (examples/) from the built standalone app, offline, in headless Chromium.
 *
 *   npm run build && npm run docs:screenshots
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPlaywright } from './lib/playwright.ts';

const ROOT = resolve(import.meta.dirname, '..');
const IMG = join(ROOT, 'docs', 'images');
const EX = join(ROOT, 'examples');
mkdirSync(IMG, { recursive: true });

const { chromium } = loadPlaywright();
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2, offline: true, acceptDownloads: true });
await context.route('**/*', (r: any) => (/^(file|data|blob):/.test(r.request().url()) ? r.continue() : r.abort()));
const page = await context.newPage();
await page.goto(pathToFileURL(join(ROOT, 'dist', 'AWS-Architecture-Builder.html')).href);
await page.waitForSelector('.tile');
const shot = async (name: string, opts: Record<string, unknown> = {}) => {
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(IMG, name), ...opts });
  console.log(`docs/images/${name}`);
};
const closeDialogs = () => page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => (d as HTMLDialogElement).close()));

// 1. Import the example draw.io file: report, then the editable result.
const example = join(EX, 'three-tier-web-app.drawio');
await page.setInputFiles('#open-file', example);
await page.waitForSelector('#import-report[open]');
await shot('drawio-import-report.png');
await page.click('#import-report button.primary');
await page.click('[data-act="fit"]');
await page.fill('#search', 'Lambda');
await page.waitForTimeout(200);
await shot('editor.png');

// 2. Exports of the imported example.
await page.click('[data-act="export-menu"]');
const [svg] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="export-svg"]')]);
writeFileSync(join(EX, 'three-tier-web-app.svg'), readFileSync(await svg.path()));
const [json] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="save"]')]);
writeFileSync(join(EX, 'three-tier-web-app.awsarch.json'), readFileSync(await json.path()));
console.log('examples/three-tier-web-app.svg, examples/three-tier-web-app.awsarch.json');

// 3. Search with abbreviations.
await page.fill('#search', 'TGW');
await page.waitForTimeout(200);
await shot('search.png', { clip: { x: 0, y: 0, width: 340, height: 700 } });

// 4. Boundaries tab.
await page.fill('#search', '');
await page.click('[data-tab="groups"]');
await page.waitForTimeout(200);
await shot('boundaries.png', { clip: { x: 0, y: 0, width: 340, height: 700 } });
await page.click('[data-tab="all"]');

// 5. Numbered steps for a walkthrough (e.g. a TRA), with the steps legend.
const walkthrough: Array<[string, string]> = [
  ['Users', 'Users reach the site over HTTPS through CloudFront'],
  ['AWS WAF', 'AWS WAF filters malicious requests'],
  ['Application Load Balancer', 'The load balancer spreads traffic across both AZs'],
  ['Web/app server A', 'App servers run in private subnets with no public IP'],
  ['Primary database', 'Data is encrypted in RDS and replicated to the standby'],
];
await page.evaluate((steps: Array<[string, string]>) => {
  const a = (window as any).__awsab;
  for (const [label, text] of steps) {
    const n = a.diagram.nodes.find((x: any) => x.label.replace(/\n/g, ' ') === label);
    const id = a.addStep(n?.id);
    a.diagram.nodes.find((x: any) => x.id === id).label = text;
  }
  a.selection.clear();
  a.addLegend();
  a.selection.clear();
  a.commit();
}, walkthrough);
await page.click('[data-act="fit"]');
await page.waitForTimeout(200);
// Crop to the drawing itself.
const drawn = await page.evaluate(() => {
  const r = document.querySelector('#viewport')!.getBoundingClientRect();
  const c = document.querySelector('#canvas')!.getBoundingClientRect();
  const x = Math.max(c.left, r.left - 16);
  const y = Math.max(c.top, r.top - 16);
  return { x, y, width: Math.min(c.right, r.right + 16) - x, height: Math.min(c.bottom, r.bottom + 16) - y };
});
await shot('steps.png', { clip: drawn });

// 6. Offline icon library management.
await page.click('[data-act="admin"]');
await page.waitForSelector('#admin[open]');
await shot('icon-library.png');
await closeDialogs();

await browser.close();
