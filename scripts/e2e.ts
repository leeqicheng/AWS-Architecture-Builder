/**
 * End-to-end test of the built standalone application, opened from disk with
 * networking disabled. Uses real pointer drag-and-drop and file inputs.
 *
 *   npm run build && npm run test:e2e
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { deflateRawSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPlaywright } from './lib/playwright.ts';
import { locatePackage } from './build-icon-catalogue.ts';
import { readZip } from '../src/icon-library/core/zip.ts';
import { makeZip } from '../tests/helpers.ts';
import { stencil } from '../tests/vsdx-fixtures.ts';
import { audit, rng } from '../tests/routing-stress-lib.ts';
import { routeAll } from '../src/app/routing.ts';
import { flatten } from '../src/app/outline.ts';
import { shapeById } from '../src/app/shapes.ts';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'test-results');
mkdirSync(OUT, { recursive: true });
const results: Array<{ name: string; pass: boolean; detail?: string }> = [];

async function step(name: string, fn: () => Promise<string | void>) {
  try {
    const detail = (await fn()) ?? '';
    results.push({ name, pass: true, detail });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (e) {
    results.push({ name, pass: false, detail: (e as Error).message });
    console.log(`FAIL  ${name} — ${(e as Error).message}`);
  }
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function main() {
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, offline: true, acceptDownloads: true, deviceScaleFactor: 1 });
  const external: string[] = [];
  await context.route('**/*', (r: any) => {
    const u = r.request().url();
    if (/^(file|data|blob):/.test(u)) return r.continue();
    external.push(u);
    return r.abort();
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  page.on('console', (m: any) => m.type() === 'error' && errors.push(m.text()));
  const url = pathToFileURL(join(ROOT, 'dist', 'AWS-Architecture-Builder.html')).href;
  await page.goto(url);
  await page.waitForSelector('.tile');
  const app = () => page.evaluate(() => {
    const a = (window as any).__awsab;
    return { nodes: a.diagram.nodes, edges: a.diagram.edges, selection: [...a.selection] };
  });
  const canvas = page.locator('#canvas');
  const box = (await canvas.boundingBox())!;
  const tab = async (id: string) => page.click(`[data-tab="${id}"]`);
  const searchFor = async (q: string) => {
    await page.fill('#search', q);
    await page.waitForTimeout(150);
  };
  const drag = async (item: string, x: number, y: number) => {
    await page.locator(`.tile[data-item="${item}"]`).first().dragTo(canvas, { targetPosition: { x, y } });
  };

  await step('search UI: example queries rank the expected item first', async () => {
    await tab('all');
    const expectations: Array<[string, string | string[]]> = [
      ['Lattice', 'aws/service/amazon-vpc-lattice'],
      ['TGW', 'aws/service/aws-transit-gateway'],
      ['nlb', 'aws/resource/elastic-load-balancing.network-load-balancer'],
      ['R53', 'aws/service/amazon-route-53'],
      ['Resource Gateway', 'shape/amazon-vpc-lattice-resource-gateway'],
      ['SG', ['boundary/security-group', 'shape/amazon-vpc-security-group']],
      ['Cloud WAN', 'aws/service/aws-cloud-wan'],
    ];
    const got: string[] = [];
    for (const [q, id] of expectations) {
      await searchFor(q);
      const first = await page.locator('.tile').first().getAttribute('data-item');
      got.push(`${q}→${first}`);
      assert([id].flat().includes(first!), `"${q}" first result ${first}, expected ${id}`);
    }
    return got.join(', ');
  });

  await step('tabs: every library tab lists items', async () => {
    await searchFor('');
    const counts: string[] = [];
    for (const t of ['all', 'services', 'resources', 'groups', 'networking', 'security', 'vpc-lattice', 'server-clients', 'enterprise']) {
      await tab(t);
      const n = await page.locator('.tile').count();
      counts.push(`${t}=${n}`);
      assert(n > 0, `${t} is empty`);
    }
    return counts.join(' ');
  });

  await step('drag boundaries and resources with the mouse; nesting follows geometry', async () => {
    await tab('groups');
    await searchFor('AWS Cloud');
    await drag('boundary/aws-cloud', 420, 360);
    let s = await app();
    const cloud = s.nodes[0];
    await page.evaluate((id: string) => {
      const a = (window as any).__awsab;
      const n = a.diagram.nodes.find((x: any) => x.id === id);
      Object.assign(n, { x: 0, y: 0, w: 900, h: 700 });
      a.editor.view = { x: 20, y: 20, zoom: 1 };
      a.commit();
    }, cloud.id);
    await searchFor('VPC');
    await drag('boundary/virtual-private-cloud-vpc', 20 + 300, 20 + 250);
    await searchFor('Private subnet');
    await drag('boundary/private-subnet', 20 + 300, 20 + 250);
    await tab('all');
    await searchFor('Lambda');
    await drag('aws/service/aws-lambda', 20 + 300, 20 + 250);
    await searchFor('NAT gateway');
    await drag('aws/resource/amazon-vpc.nat-gateway', 20 + 780, 20 + 600);
    s = await app();
    const by = (pred: (n: any) => boolean) => s.nodes.find(pred);
    const vpc = by((n) => n.preset === 'boundary/virtual-private-cloud-vpc');
    const subnet = by((n) => n.preset === 'boundary/private-subnet');
    const lambda = by((n) => n.iconRef === 'aws/service/aws-lambda');
    const nat = by((n) => n.iconRef === 'aws/resource/amazon-vpc.nat-gateway');
    assert(vpc && subnet && lambda && nat, 'not all nodes were dropped');
    assert(vpc.parentId === cloud.id, `VPC parent ${vpc.parentId}`);
    assert(subnet.parentId === vpc.id, `subnet parent ${subnet.parentId}`);
    assert(lambda.parentId === subnet.id, `lambda parent ${lambda.parentId}`);
    assert(nat.parentId === cloud.id, `nat parent ${nat.parentId}`);
    return `${s.nodes.length} nodes: Cloud > VPC > Private subnet > Lambda; NAT in Cloud`;
  });

  await step('moving a boundary moves its children together', async () => {
    const before = await app();
    const vpc = before.nodes.find((n: any) => n.preset === 'boundary/virtual-private-cloud-vpc');
    const lambdaBefore = before.nodes.find((n: any) => n.iconRef === 'aws/service/aws-lambda');
    // Grab the VPC border near its top-left label area.
    const sx = box.x + 20 + vpc.x + 60;
    const sy = box.y + 20 + vpc.y + 6;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 40, sy + 30, { steps: 5 });
    await page.mouse.up();
    const after = await app();
    const lambdaAfter = after.nodes.find((n: any) => n.iconRef === 'aws/service/aws-lambda');
    const vpcAfter = after.nodes.find((n: any) => n.id === vpc.id);
    assert(vpcAfter.x - vpc.x === 40 && vpcAfter.y - vpc.y === 30, `VPC moved by ${vpcAfter.x - vpc.x},${vpcAfter.y - vpc.y}`);
    assert(lambdaAfter.x - lambdaBefore.x === 40 && lambdaAfter.y - lambdaBefore.y === 30, 'child did not move with group');
    return 'VPC and nested Lambda both moved (+40,+30)';
  });

  await step('custom label, locking, resizing via handle', async () => {
    let s = await app();
    const vpc = s.nodes.find((n: any) => n.preset === 'boundary/virtual-private-cloud-vpc');
    await page.evaluate((id: string) => {
      const a = (window as any).__awsab;
      a.selection = new Set([id]);
      a.selectionChanged();
    }, vpc.id);
    await page.fill('#p-label', 'Production VPC 10.0.0.0/16');
    await page.press('#p-label', 'Enter');
    await page.locator('#p-label').blur();
    // Resize using the south-east handle.
    const h = page.locator('[data-handle="se"]');
    const hb = (await h.boundingBox())!;
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + 60, hb.y + 40, { steps: 4 });
    await page.mouse.up();
    s = await app();
    const resized = s.nodes.find((n: any) => n.id === vpc.id);
    assert(resized.label === 'Production VPC 10.0.0.0/16', `label ${resized.label}`);
    assert(resized.w > vpc.w && resized.h > vpc.h, 'resize did not grow the group');
    await page.check('#p-lock');
    const locked = (await app()).nodes.find((n: any) => n.id === vpc.id);
    const sx = box.x + 20 + locked.x + 60;
    const sy = box.y + 20 + locked.y + 6;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 50, sy + 50, { steps: 5 });
    await page.mouse.up();
    const still = (await app()).nodes.find((n: any) => n.id === vpc.id);
    assert(still.locked && still.x === locked.x && still.y === locked.y, 'locked group moved');
    return `resized to ${resized.w}x${resized.h}, locked group stayed put`;
  });

  await step('connect two nodes with the connector handle', async () => {
    const s = await app();
    const lambda = s.nodes.find((n: any) => n.iconRef === 'aws/service/aws-lambda');
    const nat = s.nodes.find((n: any) => n.iconRef === 'aws/resource/amazon-vpc.nat-gateway');
    await page.evaluate((id: string) => {
      const a = (window as any).__awsab;
      a.selection = new Set([id]);
      a.selectionChanged();
    }, lambda.id);
    const c = (await page.locator('[data-handle="connect"][data-side="right"]').boundingBox())!;
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 20 + nat.x + nat.w / 2, box.y + 20 + nat.y + nat.h / 2, { steps: 6 });
    await page.mouse.up();
    const after = await app();
    assert(after.edges.some((e: any) => e.from === lambda.id && e.to === nat.id), 'edge not created');
  });

  await step('favourites and recently used', async () => {
    await tab('all');
    await searchFor('Transit Gateway');
    await page.locator('.tile[data-item="aws/service/aws-transit-gateway"] .fav').click();
    await tab('favourites');
    const fav = await page.locator('.tile').first().getAttribute('data-item');
    await tab('recent');
    await searchFor('');
    const recent = await page.locator('.tile').allTextContents();
    assert(fav === 'aws/service/aws-transit-gateway', `favourite ${fav}`);
    assert(recent.length >= 4, `recent ${recent.length}`);
    return `favourite=${fav}, recent=${recent.length}`;
  });

  await step('custom icons: upload SVG (sanitised) and drag to canvas', async () => {
    await tab('custom');
    const evil = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" onload="alert(1)"><script>alert(2)</script><circle cx="32" cy="32" r="30" fill="#0a0"/></svg>';
    await page.setInputFiles('#custom-file', { name: 'My-Appliance.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(evil) });
    await page.waitForSelector('.tile[data-source="custom"]');
    const id = (await page.locator('.tile[data-source="custom"]').first().getAttribute('data-item'))!;
    await drag(id, 700, 150);
    const s = await app();
    assert(s.nodes.some((n: any) => n.iconRef === id), 'custom icon not dropped');
    const payload = await page.evaluate((i: string) => (window as any).__awsab.lib.asset(`custom:${i}`).payload, id);
    assert(!/script|onload/.test(payload), 'custom SVG not sanitised');
    return id;
  });

  await page.screenshot({ path: join(OUT, 'e2e-diagram.png') });

  await step('exports: SVG and JSON downloads are self-contained', async () => {
    await page.click('[data-act="export-menu"]');
    const [svgDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="export-svg"]')]);
    const svgText = readFileSync(await svgDl.path(), 'utf8');
    const ext = [...svgText.matchAll(/(?:href|src)\s*=\s*"(?!data:|#)([^"]*)"/g)];
    assert(ext.length === 0, `external refs ${ext.length}`);
    const [jsonDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="save"]')]);
    const json = JSON.parse(readFileSync(await jsonDl.path(), 'utf8'));
    const refs = new Set(json.nodes.map((n: any) => n.iconRef).filter(Boolean));
    for (const r of refs) assert(json.embeddedIcons[r as string], `not embedded: ${r}`);
    writeFileSync(join(OUT, 'e2e-diagram.svg'), svgText);
    writeFileSync(join(OUT, 'e2e-diagram.awsarch.json'), JSON.stringify(json));
    return `${svgDl.suggestedFilename()} (${svgText.length} bytes), ${refs.size} icons embedded in JSON`;
  });

  await step('PNG export', async () => {
    await page.click('[data-act="export-menu"]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="export-png"]')]);
    const buf = readFileSync(await dl.path());
    assert(buf.subarray(1, 4).toString() === 'PNG' && buf.length > 5000, 'invalid PNG');
    return `${buf.length} bytes`;
  });

  // ------------------------------------------------------------ offline updates
  const { zipPath } = locatePackage();
  const official = readFileSync(zipPath);

  await step('icon library admin: import the official ZIP offline, review and install', async () => {
    await page.click('[data-act="admin"]');
    await page.waitForSelector('#adm-zip');
    const version = await page.locator('.admin .kv dd strong').textContent();
    await page.setInputFiles('#adm-zip', { name: 'Icon-package_07312026.zip', mimeType: 'application/zip', buffer: official });
    await page.waitForSelector('#rv-install', { timeout: 60000 });
    const summary = (await page.locator('.summary').textContent())!.replace(/\s+/g, ' ').trim();
    assert(/0 added/.test(summary) && /0 removed/.test(summary) && /0 renamed/.test(summary), summary);
    await page.click('#rv-install');
    await page.waitForSelector('#adm-zip');
    const origin = await page.locator('.admin .kv dd').first().textContent();
    assert(/imported/.test(origin!), origin!);
    return `installed ${version}: ${summary}`;
  });

  await step('icon library admin: newer package with a removed + renamed icon keeps the diagram intact', async () => {
    const entries = readZip(new Uint8Array(official));
    const files: Record<string, Uint8Array> = {};
    for (const e of entries) {
      if (e.isDirectory || e.path.includes('__MACOSX') || e.path.endsWith('.DS_Store')) continue;
      if (/Res_Amazon-VPC_NAT-Gateway_48/.test(e.path)) continue; // removed in the "new" release
      const data = await e.read();
      // Renamed in the "new" release, artwork unchanged.
      const p = e.path.replace(/07312026/g, '12312026').replace('Arch_AWS-Lambda_', 'Arch_AWS-Lambda-Functions_');
      files[p] = data;
    }
    files['Architecture-Service-Icons_12312026/Arch_Robotics/64/Arch_AWS-Future-Robot_64.svg'] = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" fill="#1a8"/></svg>');
    const zip = makeZip(files);
    await page.setInputFiles('#adm-zip', { name: 'Icon-package_12312026.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
    await page.waitForSelector('#rv-install', { timeout: 60000 });
    const summary = (await page.locator('.summary').textContent())!.replace(/\s+/g, ' ').trim();
    assert(/1 added/.test(summary) && /1 renamed/.test(summary) && /1 removed/.test(summary), summary);
    await page.click('#rv-install');
    await page.waitForSelector('#adm-zip');
    await page.click('.admin [data-x]');
    const check = await page.evaluate(() => {
      const a = (window as any).__awsab;
      const res = a.diagram.nodes.filter((n: any) => n.iconRef).map((n: any) => ({ ref: n.iconRef, item: a.lib.resolve(n.iconRef)?.id, legacy: a.lib.resolve(n.iconRef)?.legacy }));
      const missing = document.querySelectorAll('#canvas [data-via="missing"]').length;
      return { res, missing, version: a.lib.installed.manifest.package.version, robot: !!a.lib.resolve('aws/service/aws-future-robot'), robotCat: a.lib.categoryName('robotics') };
    });
    assert(check.version === '12312026', `version ${check.version}`);
    assert(check.missing === 0, `${check.missing} missing icons on canvas`);
    const nat = check.res.find((r: any) => r.ref === 'aws/resource/amazon-vpc.nat-gateway');
    const lambda = check.res.find((r: any) => r.ref === 'aws/service/aws-lambda');
    assert(nat?.legacy === true, 'NAT gateway not retained as legacy');
    assert(lambda?.item === 'aws/service/aws-lambda-functions', `lambda resolved to ${lambda?.item}`);
    assert(check.robot, 'new service from new category not available');
    return `NAT Gateway → legacy, Lambda → redirected to ${lambda.item}, new "${check.robotCat}" category added, 0 missing`;
  });

  await step('installed library and diagram persist across reload (offline)', async () => {
    await page.reload();
    await page.waitForSelector('.tile');
    const r = await page.evaluate(() => {
      const a = (window as any).__awsab;
      return { v: a.lib.installed.manifest.package.version, nodes: a.diagram.nodes.length, missing: document.querySelectorAll('#canvas [data-via="missing"]').length };
    });
    assert(r.v === '12312026' && r.nodes >= 6 && r.missing === 0, JSON.stringify(r));
    await page.screenshot({ path: join(OUT, 'e2e-after-update.png') });
    return JSON.stringify(r);
  });

  await step('a saved diagram opens in a clean browser profile with the bundled library', async () => {
    const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 }, offline: true });
    const p2 = await ctx2.newPage();
    await p2.goto(url);
    await p2.waitForSelector('.tile');
    await p2.setInputFiles('#open-file', join(OUT, 'e2e-diagram.awsarch.json'));
    await p2.waitForFunction(() => (window as any).__awsab.diagram.nodes.length > 0);
    const missing = await p2.evaluate(() => document.querySelectorAll('#canvas [data-via="missing"]').length);
    const embedded = await p2.evaluate(() => document.querySelectorAll('#canvas [data-via="embedded"]').length);
    await ctx2.close();
    assert(missing === 0, `${missing} missing`);
    return `0 missing; ${embedded} rendered from embedded snapshots (custom icon)`;
  });

  // ---------------------------------------------------------------- draw.io import
  const drawio = readFileSync(join(ROOT, 'tests', 'fixtures', 'aws-sample.drawio'));
  const p3ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, offline: true, acceptDownloads: true });
  await p3ctx.route('**/*', (r: any) => {
    const u = r.request().url();
    if (/^(file|data|blob):/.test(u)) return r.continue();
    external.push(u);
    return r.abort();
  });
  const p3 = await p3ctx.newPage();
  p3.on('pageerror', (e: Error) => errors.push(e.message));
  p3.on('console', (m: any) => m.type() === 'error' && errors.push(m.text()));
  await p3.goto(url);
  await p3.waitForSelector('.tile');

  await step('draw.io import: multi-page .drawio file becomes an editable diagram', async () => {
    await p3.setInputFiles('#open-file', { name: 'aws-sample.drawio', mimeType: 'application/xml', buffer: drawio });
    await p3.waitForSelector('#import-pages[open] [data-page="0"]');
    await p3.click('#import-pages [data-page="0"]');
    await p3.waitForSelector('#import-report[open]');
    const report = await p3.textContent('#import-report');
    assert(/5 AWS icons/.test(report ?? '') && /5 boundaries/.test(report ?? '') && /6 connections/.test(report ?? ''), `report: ${report}`);
    assert(/totally_unknown_widget/.test(report ?? ''), 'unmapped shape not reported');
    await p3.screenshot({ path: join(OUT, 'e2e-drawio-report.png') });
    await p3.click('#import-report button.primary');
    const r = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      return {
        name: a.diagram.name,
        icons: a.diagram.nodes.filter((n: any) => n.type === 'icon').length,
        groups: a.diagram.nodes.filter((n: any) => n.type === 'group').length,
        edges: a.diagram.edges.length,
        missing: document.querySelectorAll('#canvas [data-via="missing"]').length,
        rendered: document.querySelectorAll('#canvas .node').length,
      };
    });
    assert(r.name === 'Production' && r.icons === 5 && r.groups === 5 && r.edges === 6 && r.missing === 0, JSON.stringify(r));
    await p3.screenshot({ path: join(OUT, 'e2e-drawio-imported.png') });
    return JSON.stringify(r);
  });

  await step('connections: routed around shapes, and bendable with the mouse', async () => {
    // Lines go through shapes by default; the diagram panel switches on routing around them.
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      a.selection = new Set();
      a.selectionChanged();
    });
    assert(!(await p3.isChecked('#p-avoid')), 'lines should go through shapes by default');
    await p3.check('#p-avoid');
    await p3.waitForFunction(() => (window as any).__awsab.diagram.avoidShapes === true);
    // Every right-angle connection on the canvas avoids every icon except its own two ends.
    const crossings = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const d = a.diagram;
      const hits = (p: number[], q: number[], r: { x: number; y: number; w: number; h: number }) => {
        let t0 = 0, t1 = 1;
        const dx = q[0] - p[0], dy = q[1] - p[1];
        for (const [pp, qq] of [[-dx, p[0] - r.x], [dx, r.x + r.w - p[0]], [-dy, p[1] - r.y], [dy, r.y + r.h - p[1]]]) {
          if (pp === 0) { if (qq <= 0) return false; } else { const t = qq / pp; if (pp < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t); }
        }
        return t1 - t0 > 1e-6;
      };
      const out: string[] = [];
      document.querySelectorAll('#canvas .edge').forEach((g) => {
        const e = d.edges.find((x: any) => x.id === g.getAttribute('data-edge'));
        if (!e || e.route === 'straight') return;
        const pts = g.querySelectorAll('polyline')[1].getAttribute('points')!.split(' ').map((s) => s.split(',').map(Number));
        for (const n of d.nodes) {
          if (n.type !== 'icon' || n.id === e.from || n.id === e.to) continue;
          for (let k = 1; k < pts.length; k++) if (hits(pts[k - 1], pts[k], { x: n.x, y: n.y, w: n.w, h: n.h })) out.push(`${e.label ?? e.id} crosses ${n.label}`);
        }
        for (let k = 1; k < pts.length; k++) if (pts[k][0] !== pts[k - 1][0] && pts[k][1] !== pts[k - 1][1]) out.push(`${e.id} has a diagonal segment`);
      });
      return out;
    });
    assert(crossings.length === 0, crossings.join('; '));
    // Bend the Users -> NAT gateway line by dragging its middle handle, then remove the bend.
    const edgeId = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const e = a.diagram.edges.find((x: any) => x.label === 'HTTPS');
      a.selection = new Set([e.id]);
      a.selectionChanged();
      return e.id;
    });
    const handle = p3.locator('#canvas .bend-add').first();
    const hb = (await handle.boundingBox())!;
    await p3.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(hb.x + hb.width / 2, hb.y + 120, { steps: 6 });
    await p3.mouse.up();
    const bent = await p3.evaluate((id: string) => (window as any).__awsab.diagram.edges.find((x: any) => x.id === id).points, edgeId);
    assert(bent?.length === 1, `points ${JSON.stringify(bent)}`);
    await p3.screenshot({ path: join(OUT, 'e2e-bend.png') });
    await p3.dblclick('#canvas .bend');
    const after = await p3.evaluate((id: string) => (window as any).__awsab.diagram.edges.find((x: any) => x.id === id).points, edgeId);
    assert(!after, 'bend not removed');
    // Straight style from the properties panel.
    await p3.selectOption('#p-route', 'straight');
    const route = await p3.evaluate((id: string) => (window as any).__awsab.diagram.edges.find((x: any) => x.id === id).route, edgeId);
    assert(route === 'straight', `route ${route}`);
    await p3.selectOption('#p-route', 'orthogonal');
    return `0 crossings; bend added at ${JSON.stringify(bent[0])} and removed; straight/orthogonal toggled`;
  });

  await step('connections under stress: shapes dragged about, bends added and removed, undo and redo', async () => {
    const start = await p3.evaluate(() => JSON.stringify((window as any).__awsab.diagram));
    const history0: number = await p3.evaluate(() => (window as any).__awsab.undoStack.length);
    const problems: string[] = [];
    // The lines on screen must be exactly the routed lines, and every route must keep the routing rules.
    const checkLines = async (when: string) => {
      const { d, drawn } = await p3.evaluate(() => {
        const drawn: Record<string, string> = {};
        document.querySelectorAll('#canvas .edge').forEach((g) => (drawn[g.getAttribute('data-edge')!] = g.querySelectorAll('polyline')[1].getAttribute('points')!));
        return { d: (window as any).__awsab.diagram, drawn };
      });
      const routes = routeAll(d);
      const r1 = (v: number) => Math.round(v * 10) / 10;
      for (const e of d.edges) {
        const want = routes.get(e.id)?.map((q) => `${r1(q[0])},${r1(q[1])}`).join(' ');
        if (drawn[e.id] !== want) problems.push(`${when}: ${e.id} drawn as ${drawn[e.id]}, routed as ${want}`);
      }
      for (const q of audit(d)) problems.push(`${when}: ${q}`);
    };
    const r = rng(7);
    // Stay inside the visible canvas: anything dragged under the side panels cannot be grabbed again.
    const view = (await p3.locator('.canvas-wrap').boundingBox())!;
    const visible = (x: number, y: number) => x > view.x + 40 && x < view.x + view.width - 40 && y > view.y + 40 && y < view.y + view.height - 40;
    const clampX = (x: number) => Math.min(Math.max(x, view.x + 80), view.x + view.width - 80);
    const clampY = (y: number) => Math.min(Math.max(y, view.y + 80), view.y + view.height - 80);
    const icons: string[] = await p3.evaluate(() => (window as any).__awsab.diagram.nodes.filter((n: any) => n.type === 'icon').map((n: any) => n.id));
    let drags = 0;
    for (let round = 0; round < 8; round++) {
      for (const id of icons) {
        const el = p3.locator(`#canvas .node.icon[data-id="${id}"] image`).first();
        const b = await el.boundingBox();
        const [dx, dy] = [r.int(-160, 160), r.int(-120, 120)];
        if (!b || !visible(b.x + b.width / 2, b.y + b.height / 2)) continue;
        await p3.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await p3.mouse.down();
        await p3.mouse.move(clampX(b.x + b.width / 2 + dx), clampY(b.y + b.height / 2 + dy), { steps: 8 });
        await p3.mouse.up();
        drags++;
        await checkLines(`after drag ${drags} (${id})`);
      }
    }
    // Bend several lines through their handles, and take the bends out again.
    const edges: string[] = await p3.evaluate(() => (window as any).__awsab.diagram.edges.map((e: any) => e.id));
    let bends = 0;
    for (const id of edges) {
      await p3.evaluate((eid: string) => {
        const a = (window as any).__awsab;
        a.selection = new Set([eid]);
        a.selectionChanged();
      }, id);
      const handle = p3.locator('#canvas .bend-add').first();
      const hb = await handle.boundingBox();
      const [dx, dy] = [r.int(-80, 80), r.int(-80, 80)];
      if (!hb || !visible(hb.x + hb.width / 2, hb.y + hb.height / 2)) continue;
      await p3.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
      await p3.mouse.down();
      await p3.mouse.move(clampX(hb.x + hb.width / 2 + dx), clampY(hb.y + hb.height / 2 + dy), { steps: 5 });
      await p3.mouse.up();
      bends++;
      await checkLines(`after bending ${id}`);
    }
    // Every move and bend can be undone, back to the starting diagram, and redone.
    const end = await p3.evaluate(() => JSON.stringify((window as any).__awsab.diagram));
    const steps: number = await p3.evaluate((h0: number) => (window as any).__awsab.undoStack.length - h0, history0);
    const undoAll = () =>
      p3.evaluate((n: number) => {
        const a = (window as any).__awsab;
        for (let k = 0; k < n; k++) a.undo();
        return JSON.stringify(a.diagram);
      }, steps);
    const undone = await undoAll();
    await checkLines('after undo');
    const redone = await p3.evaluate((n: number) => {
      const a = (window as any).__awsab;
      for (let k = 0; k < n; k++) a.redo();
      return JSON.stringify(a.diagram);
    }, steps);
    await checkLines('after redo');
    await undoAll(); // leave the diagram as it was for the next steps
    // Redrawing while dragging stays quick: time 30 re-routes in the browser.
    const ms = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const n = a.diagram.nodes.find((x: any) => x.type === 'icon');
      const t = performance.now();
      for (let k = 0; k < 30; k++) {
        n.x += 3;
        a.editor.render();
      }
      n.x -= 90;
      a.editor.render();
      return (performance.now() - t) / 31;
    });
    // The routes must not depend on the order things were done in: the start layout routes as before.
    await checkLines('back at the start');
    // A busy diagram (60 icons, about 100 connections) still redraws fast enough to drag smoothly.
    const busy = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const saved = a.diagram;
      const ref = saved.nodes.find((n: any) => n.type === 'icon').iconRef;
      const nodes: any[] = [];
      const edges: any[] = [];
      for (let i = 0; i < 10; i++) for (let j = 0; j < 6; j++) nodes.push({ id: `n${i}_${j}`, type: 'icon', x: i * 140, y: j * 130, w: 48, h: 48, label: `n${i}_${j}`, iconRef: ref, parentId: null });
      let seed = 3;
      const rnd = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % k);
      for (let i = 0; i < 10; i++)
        for (let j = 0; j < 6; j++)
          for (let t = 0; t < 2; t++) {
            const to = `n${Math.min(9, Math.max(0, i + rnd(5) - 2))}_${Math.min(5, Math.max(0, j + rnd(5) - 2))}`;
            if (to !== `n${i}_${j}`) edges.push({ id: `e${edges.length}`, from: `n${i}_${j}`, to });
          }
      a.diagram = { ...saved, nodes, edges };
      const n = nodes[27];
      const t = performance.now();
      for (let k = 0; k < 20; k++) {
        n.x += 4;
        a.editor.render();
      }
      const ms = (performance.now() - t) / 20;
      a.diagram = saved;
      a.editor.render();
      return { ms, edges: edges.length };
    });

    assert(problems.length === 0, problems.slice(0, 8).join(' | '));
    assert(drags >= 30, `only ${drags} drags`);
    assert(steps === drags + bends, `${steps} undo steps for ${drags} drags and ${bends} bends`);
    assert(undone === start, `undo did not return to the start after ${steps} steps`);
    assert(redone === end, 'redo did not return to the end');
    assert(ms < 50, `${ms.toFixed(1)} ms per redraw`);
    assert(busy.ms < 80, `${busy.ms.toFixed(1)} ms per redraw with ${busy.edges} connections`);
    return `${drags} drags and ${bends} bends, every line checked after each; undo/redo of ${steps} steps; redraw ${ms.toFixed(1)} ms, ${busy.ms.toFixed(1)} ms with 60 icons and ${busy.edges} connections`;
  });

  await step('steps: numbered callouts point at components, follow them, re-aim, and fill the legend', async () => {
    const history0: number = await p3.evaluate(() => (window as any).__awsab.undoStack.length);
    const view0 = await p3.evaluate(() => ({ ...(window as any).__awsab.editor.view }));
    const icons: Array<{ id: string; label: string }> = await p3.evaluate(() =>
      (window as any).__awsab.diagram.nodes.filter((n: any) => n.type === 'icon').map((n: any) => ({ id: n.id, label: n.label })),
    );
    const select = (id: string) =>
      p3.evaluate((nid: string) => {
        const a = (window as any).__awsab;
        a.selection = new Set([nid]);
        a.selectionChanged();
      }, id);
    // Two steps, each added for the selected component with the toolbar button, described in the panel.
    const texts = ['User request arrives over HTTPS', 'Traffic leaves through the NAT gateway'];
    for (let k = 0; k < 2; k++) {
      await select(icons[k].id);
      await p3.click('[data-act="add-step"]');
      await p3.fill('#p-label', texts[k]);
      await p3.dispatchEvent('#p-label', 'change');
    }
    const steps = await p3.evaluate(() => (window as any).__awsab.diagram.nodes.filter((n: any) => n.type === 'step').map((n: any) => ({ ...n.step, id: n.id, x: n.x, y: n.y, label: n.label })));
    assert(steps.length === 2 && steps[0].n === 1 && steps[1].n === 2, `steps ${JSON.stringify(steps)}`);
    assert(steps[0].target === icons[0].id && steps[1].target === icons[1].id, 'steps do not point at the selected components');
    assert(steps[0].label === texts[0], `description ${steps[0].label}`);
    const drawn = await p3.evaluate(() => [...document.querySelectorAll('#canvas .node.step')].map((g) => ({ n: g.getAttribute('data-step'), pointer: !!g.querySelector('.step-pointer'), text: g.textContent })));
    assert(drawn.length === 2 && drawn.every((g: { pointer: boolean }) => g.pointer), `drawn ${JSON.stringify(drawn)}`);
    assert(drawn[0].text!.includes('1') && drawn[0].text!.includes('User request arrives'), `drawn text ${drawn[0].text}`);
    // Moving the component moves its step with it.
    const el = p3.locator(`#canvas .node.icon[data-id="${icons[0].id}"] image`).first();
    // The canvas is redrawn after the panel edits above: wait for the icon rather than read a box that is not there yet.
    await el.waitFor({ state: 'visible' });
    const b = (await el.boundingBox())!;
    await p3.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2 + 40, { steps: 6 });
    await p3.mouse.up();
    const moved = await p3.evaluate((id: string) => {
      const n = (window as any).__awsab.diagram.nodes.find((x: any) => x.id === id);
      return { x: n.x, y: n.y };
    }, steps[0].id);
    assert(moved.x !== steps[0].x && moved.y !== steps[0].y, `step did not follow its component: ${JSON.stringify(moved)}`);
    // Re-aim step 2 by dragging the dot under its badge onto a third component.
    await select(steps[1].id);
    await p3.locator('#canvas .connector.aim').waitFor({ state: 'visible' });
    const aim = (await p3.locator('#canvas .connector.aim').boundingBox())!;
    const thirdIcon = p3.locator(`#canvas .node.icon[data-id="${icons[2].id}"] image`).first();
    await thirdIcon.waitFor({ state: 'visible' });
    const third = (await thirdIcon.boundingBox())!;
    await p3.mouse.move(aim.x + aim.width / 2, aim.y + aim.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(third.x + third.width / 2, third.y + third.height / 2, { steps: 8 });
    await p3.mouse.up();
    const retarget = await p3.evaluate((id: string) => (window as any).__awsab.diagram.nodes.find((x: any) => x.id === id).step.target, steps[1].id);
    assert(retarget === icons[2].id, `re-aimed at ${retarget}, expected ${icons[2].id}`);
    const edges = await p3.evaluate(() => (window as any).__awsab.diagram.edges.length);
    // The legend lists both steps, in order, and updates when a description changes.
    await p3.click('[data-act="add-legend"]');
    await select(steps[0].id);
    await p3.fill('#p-label', 'Users call the API over HTTPS');
    await p3.dispatchEvent('#p-label', 'change');
    const legendText = await p3.evaluate(() => document.querySelector('#canvas .node.legend')?.textContent ?? '');
    assert(legendText.indexOf('Users call the API over HTTPS') > 0 && legendText.indexOf('Users call') < legendText.indexOf('Traffic leaves'), `legend: ${legendText}`);
    await p3.screenshot({ path: join(OUT, 'e2e-steps.png') });
    const svg: string = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      return a.__exports.exportSvg(a.lib, a.diagram);
    });
    assert(svg.includes('data-step="1"') && svg.includes('data-step="2"') && svg.includes('class="node legend"'), 'export is missing the steps');
    // Leave the diagram as it was for the next steps.
    await p3.evaluate(
      ([h0, view]: [number, { x: number; y: number; zoom: number }]) => {
        const a = (window as any).__awsab;
        while (a.undoStack.length > h0) a.undo();
        a.selection.clear();
        a.selectionChanged();
        a.editor.view = view;
        a.editor.render();
      },
      [history0, view0] as [number, { x: number; y: number; zoom: number }],
    );
    const left = await p3.evaluate(() => (window as any).__awsab.diagram.nodes.filter((n: any) => n.type === 'step' || n.type === 'legend').length);
    assert(left === 0, 'undo did not remove the steps');
    return `steps 1 and 2 pointed at "${icons[0].label}" and "${icons[1].label}", followed a move, step 2 re-aimed at "${icons[2].label}" (${edges} connections unchanged); legend listed both; exported`;
  });

  await step('draw.io import: imported shapes can be edited, moved with their boundary and exported', async () => {
    // Edit the title text box through the properties panel.
    const titleId = await p3.evaluate(() => (window as any).__awsab.diagram.nodes.find((n: any) => n.type === 'box' && n.box.shape === 'text').id);
    await p3.evaluate((id: string) => {
      const a = (window as any).__awsab;
      a.selection = new Set([id]);
      a.selectionChanged();
    }, titleId);
    await p3.fill('#p-label', 'Production architecture');
    await p3.dispatchEvent('#p-label', 'change');
    // Drag the VPC boundary by its border: everything inside follows.
    const before = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const fn = a.diagram.nodes.find((n: any) => n.label === 'Order handler');
      return { x: fn.x, y: fn.y };
    });
    const vpc = p3.locator('#canvas .node.group', { hasText: 'VPC 10.0.0.0/16' }).locator('text').first();
    const vb = (await vpc.boundingBox())!;
    await p3.mouse.move(vb.x + 5, vb.y + vb.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(vb.x + 45, vb.y + vb.height / 2 + 20, { steps: 5 });
    await p3.mouse.up();
    const after = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const fn = a.diagram.nodes.find((n: any) => n.label === 'Order handler');
      return { x: fn.x, y: fn.y, title: a.diagram.nodes.find((n: any) => n.type === 'box' && n.box.shape === 'text').label };
    });
    assert(after.title === 'Production architecture', `title: ${after.title}`);
    assert(after.x !== before.x || after.y !== before.y, 'child did not move with the VPC');
    await p3.click('[data-act="export-menu"]');
    const [svgDl] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="export-svg"]')]);
    const svgText = readFileSync(await svgDl.path(), 'utf8');
    const ext = [...svgText.matchAll(/(?:href|src)\s*=\s*"(?!data:|#)([^"]*)"/g)];
    assert(ext.length === 0 && svgText.includes('Production architecture'), 'SVG export of imported diagram');
    return `moved child by (${after.x - before.x}, ${after.y - before.y}); SVG ${svgText.length} bytes`;
  });

  await step('draw.io import: PNG exported from draw.io (diagram embedded) imports as a diagram', async () => {
    // Older draw.io CLI builds wrote raw DEFLATE into the zTXt chunk.
    const shot = await p3.screenshot();
    const iend = shot.length - 12;
    const text = Buffer.concat([Buffer.from('mxfile\0\0'), deflateRawSync(encodeURIComponent(drawio.toString('utf8')))]);
    const chunk = Buffer.alloc(12 + text.length);
    chunk.writeUInt32BE(text.length, 0);
    chunk.write('zTXt', 4, 'ascii');
    text.copy(chunk, 8);
    const png = Buffer.concat([shot.subarray(0, iend), chunk, shot.subarray(iend)]);
    await p3.setInputFiles('#open-file', { name: 'exported.drawio.png', mimeType: 'image/png', buffer: png });
    await p3.click('#import-pages [data-page="1"]');
    await p3.waitForSelector('#import-report[open]');
    await p3.click('#import-report button.primary');
    const r = await p3.evaluate(() => (window as any).__awsab.diagram.nodes.map((n: any) => n.iconRef));
    assert(r.length === 1 && r[0] === 'aws/service/amazon-simple-storage-service', JSON.stringify(r));
    return 'page "Disaster recovery" imported from PNG';
  });

  await step('picture import: a plain image is placed as a locked background to trace over', async () => {
    const shot = await p3.screenshot({ clip: { x: 0, y: 0, width: 300, height: 200 } });
    const file = { name: 'whiteboard.png', mimeType: 'image/png', buffer: shot };
    const before = await p3.locator('#diagram-name').inputValue();
    await p3.setInputFiles('#open-file', file);
    await p3.click('#import-png [data-cancel]');
    assert(await p3.locator('#diagram-name').inputValue() === before, 'cancel replaced the current diagram');
    await p3.setInputFiles('#open-file', file);
    await p3.click('#import-png [data-place]');
    await p3.waitForSelector('#import-report[open]');
    await p3.click('#import-report button.primary');
    const r = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      return { nodes: a.diagram.nodes.map((n: any) => [n.type, n.locked, n.w, n.h]), shown: document.querySelectorAll('#canvas .node.image image').length };
    });
    assert(r.nodes.length === 1 && r.nodes[0][0] === 'image' && r.nodes[0][1] === true && r.nodes[0][2] === 300 && r.shown === 1, JSON.stringify(r));
    // Trace: drop an icon on top; it lands above the picture and is not nested in it.
    await p3.fill('#search', 'Lambda');
    await p3.waitForTimeout(150);
    await p3.locator('.tile[data-item="aws/service/aws-lambda"]').dragTo(p3.locator('#canvas'), { targetPosition: { x: 700, y: 400 } });
    const n = await p3.evaluate(() => (window as any).__awsab.diagram.nodes.length);
    assert(n === 2, `nodes ${n}`);
    await p3.screenshot({ path: join(OUT, 'e2e-picture-trace.png') });
    return JSON.stringify(r.nodes[0]);
  });
  await step('large tracing pictures survive autosave and storage failures are visible', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/><!--${'x'.repeat(6 * 1024 * 1024)}--></svg>`;
    await p3.setInputFiles('#open-file', { name: 'large-trace.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    await p3.click('#import-report button.primary');
    await p3.waitForSelector('#status[data-autosave="ready"]');
    await p3.reload();
    await p3.waitForSelector('.tile');
    assert(await p3.locator('#canvas .node.image image').count() === 1, 'large image was not restored');
    try {
      await p3.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          if (String(key).startsWith('diagram')) throw new DOMException('Test storage limit', 'QuotaExceededError');
          return put.call(this, value, key);
        };
      });
      await p3.locator('.tile').first().click();
      await p3.waitForSelector('#status[data-autosave="failed"]');
      assert((await p3.locator('#status').textContent())!.includes('Use Save'), 'no manual save guidance');
    } finally {
      await p3.reload();
      await p3.waitForSelector('.tile');
    }
  });

  await step('tabs: New opens another diagram in a new tab; each tab keeps its own drawing and undo history', async () => {
    const tabs = () => p3.evaluate(() => {
      const a = (window as any).__awsab;
      return { count: a.docs.length, active: a.docs.findIndex((d: any) => d.diagram === a.diagram), nodes: a.diagram.nodes.length };
    });
    await p3.locator('.tile').first().click();
    const first = await tabs();
    await p3.click('[data-act="new"]');
    const second = await tabs();
    assert(second.count === first.count + 1 && second.nodes === 0, `New did not open an empty tab: ${JSON.stringify(second)}`);
    assert((await p3.locator('#doc-tabs .doc-tab').count()) === second.count, 'tab strip out of step');
    // Draw in the new tab, then undo there: the first tab is untouched.
    await p3.locator('.tile').nth(1).click();
    await p3.locator('.tile').nth(2).click();
    assert((await tabs()).nodes === 2, 'could not draw in the new tab');
    await p3.click('[data-act="undo"]');
    assert((await tabs()).nodes === 1, 'undo in the new tab');
    await p3.fill('#diagram-name', 'Second diagram');
    await p3.press('#diagram-name', 'Enter');
    await p3.locator('#doc-tabs .doc-tab', { hasText: 'Second diagram' }).waitFor();
    // Switch back: the first drawing, as it was.
    await p3.locator('#doc-tabs .doc-tab').nth(first.active).click();
    const back = await tabs();
    assert(back.nodes === first.nodes, `first tab changed: ${JSON.stringify(back)}`);
    // The + button also opens a tab; closing it returns to a neighbour.
    await p3.click('#doc-tabs [data-act="new-tab"]');
    assert((await tabs()).count === second.count + 1, '+ did not add a tab');
    await p3.locator('#doc-tabs .doc-tab.active .doc-close').click();
    assert((await tabs()).count === second.count, 'close did not remove the tab');
    // Every tab comes back after a reload.
    await p3.waitForSelector('#status[data-autosave="ready"]');
    await p3.reload();
    await p3.waitForSelector('.tile');
    const names = await p3.locator('#doc-tabs .doc-name').allTextContents();
    assert(names.length === second.count && names.includes('Second diagram'), `after reload: ${JSON.stringify(names)}`);
    // Closing a tab with unsaved changes asks first.
    let asked = '';
    p3.once('dialog', (d: any) => { asked = d.message(); d.dismiss(); });
    await p3.locator('#doc-tabs .doc-tab', { hasText: 'Second diagram' }).locator('.doc-close').click();
    assert(asked.includes('Second diagram') && (await p3.locator('#doc-tabs .doc-tab').count()) === second.count, 'unsaved tab closed without asking');
    await p3.screenshot({ path: join(OUT, 'e2e-tabs.png') });
    return `${names.length} tabs restored after reload: ${names.join(' | ')}`;
  });

  await step('removing a custom icon keeps its artwork on canvas and in the next saved file', async () => {
    await p3.click('[data-tab="custom"]');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>';
    await p3.setInputFiles('#custom-file', { name: 'Company badge.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    const tile = p3.locator('.tile').filter({ hasText: 'Company badge' });
    await tile.click();
    p3.once('dialog', (d: any) => d.accept());
    await tile.locator('.remove').click();
    await tile.waitFor({ state: 'detached' });
    await p3.waitForSelector('#canvas .node.icon[data-via="embedded"] image');
    const [dl] = await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
    const saved = JSON.parse(readFileSync(await dl.path(), 'utf8'));
    const icon = saved.nodes.find((n: any) => n.label === 'Company badge');
    assert(saved.embeddedIcons[icon.iconRef]?.payload === svg, 'custom icon payload missing from the next save');
  });

  await step('duplicating a manually bent connector copies and offsets its waypoints', async () => {
    const box = (id: string, x: number) => ({ id, x, y: 0, w: 70, h: 50, type: 'box', label: id });
    const fixture = {
      format: 'aws-architecture-builder', version: 1, name: 'Bend fixture',
      nodes: [box('A', 0), box('B', 230)],
      edges: [{ id: 'edge', from: 'A', to: 'B', route: 'straight', points: [{ x: 135, y: 120 }] }],
    };
    await p3.setInputFiles('#open-file', { name: 'bend.awsarch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
    await p3.waitForFunction(() => (window as any).__awsab.diagram.name === 'Bend fixture');
    await p3.locator('#canvas').focus();
    await p3.keyboard.press('Control+a');
    await p3.keyboard.press('Control+d');
    const points = await p3.evaluate(() => (window as any).__awsab.diagram.edges.map((edge: any) => edge.points));
    assert(JSON.stringify(points) === JSON.stringify([[{ x: 135, y: 120 }], [{ x: 165, y: 150 }]]), JSON.stringify(points));
  });

  await step('draw.io self-loops and free endpoints render and survive a native save and reopen', async () => {
    const xml = `<mxGraphModel><root>
      <mxCell id="0"/><mxCell id="1" parent="0"/>
      <mxCell id="service" vertex="1" parent="1" value="Service"><mxGeometry x="50" y="50" width="100" height="70" as="geometry"/></mxCell>
      <mxCell id="loop" value="Retry loop" edge="1" source="service" target="service" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell>
      <mxCell id="loose" value="Future link" edge="1" source="service" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="260" y="100" as="targetPoint"/></mxGeometry></mxCell>
    </root></mxGraphModel>`;
    await p3.setInputFiles('#open-file', { name: 'connectors.drawio', mimeType: 'application/xml', buffer: Buffer.from(xml) });
    await p3.click('#import-report button.primary');
    const [dl] = await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
    const bytes = readFileSync(await dl.path());
    const saved = JSON.parse(bytes.toString('utf8'));
    assert(saved.edges.length === 2 && saved.edges[0].from === saved.edges[0].to, 'loop missing from save');
    assert(saved.edges[1].toPoint?.x === 260 && saved.edges[1].toPoint.y === 100, 'free endpoint missing from save');
    await p3.click('[data-act="new"]');
    await p3.setInputFiles('#open-file', { name: 'connectors.awsarch.json', mimeType: 'application/json', buffer: bytes });
    await p3.waitForFunction(() => document.querySelectorAll('#canvas .edge').length === 2);
    const paths = await p3.locator('#canvas .edge polyline[marker-end]').evaluateAll((els: Element[]) => els.map((el) => el.getAttribute('points')));
    assert(paths[0].split(' ').length >= 4 && paths[1].endsWith('260,100'), JSON.stringify(paths));
  });
  await step('flat PNG converts into editable AWS icons and a directed connector', async () => {
    await p3.setInputFiles('#open-file', join(ROOT, 'tests', 'fixtures', 'lambda-to-s3-flat.png'));
    await p3.getByRole('button', { name: 'Try converting image' }).click();
    await p3.getByRole('button', { name: 'Open editable diagram' }).click();
    await p3.waitForFunction(() => document.querySelectorAll('#canvas .node.icon image').length === 2);
    // No add-on folder here, so no text is read and the picture keeps its full strength.
    assert(await p3.locator('#canvas .node.image image[opacity="1"]').count() === 1, 'the picture is not underneath at full strength');
    const [download] = await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
    const saved = readFileSync(await download.path());
    const diagram = JSON.parse(saved.toString('utf8'));
    const node = (id: string) => diagram.nodes.find((n: any) => n.id === id);
    assert(diagram.edges.length === 1 && node(diagram.edges[0].from).iconRef === 'aws/service/aws-lambda' &&
      node(diagram.edges[0].to).iconRef === 'aws/service/amazon-simple-storage-service', 'incorrect icons or connector direction');
    await p3.click('[data-act="new"]');
    await p3.setInputFiles('#open-file', { name: 'converted.awsarch.json', mimeType: 'application/json', buffer: saved });
    await p3.waitForFunction(() => document.querySelectorAll('#canvas .node.icon image').length === 2);
    assert(await p3.locator('#canvas .edge').count() === 1, 'saved connector did not reopen');

    // The empty crop is an ordinary raster with no candidate icons.
    const blank = await p3.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 90;
      canvas.height = 60;
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const emptyPng = Buffer.from(blank, 'base64');
    await p3.setInputFiles('#open-file', { name: 'empty.png', mimeType: 'image/png', buffer: emptyPng });
    await p3.getByRole('button', { name: 'Try converting image' }).click();
    await p3.getByText('Nothing was recognised in this picture.', { exact: false }).waitFor();
    await p3.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert(await p3.locator('#canvas .node.icon').count() === 2, 'failed conversion replaced the current diagram');
  });

  /** A diagram with known content, exported as a PNG: ground truth for reading pictures. */
  let truthPng: Buffer;
  const loadTruth = async (pg: any) => {
    await pg.click('[data-act="new"]');
    await pg.evaluate(() => {
      const a = (window as any).__awsab;
      const icon = (id: string, ref: string, x: number, y: number, label: string) => ({ id, type: 'icon', iconRef: ref, x, y, w: 64, h: 64, label });
      const box = (id: string, shape: string, x: number, y: number, w: number, h: number, label: string) => ({ id, type: 'box', x, y, w, h, label, box: { shape, fill: 'none', stroke: '#232F3E', fontSize: 14 } });
      a.setDiagram(a.__exports.validateDiagram({
        format: 'aws-architecture-builder', version: 1, name: 'truth',
        nodes: [
          { id: 'g', type: 'group', x: 260, y: 60, w: 420, h: 200, label: 'Production VPC', style: { stroke: '#8C4FFF', fill: 'none', dash: '', labelColor: '#8C4FFF', strokeWidth: 2 } },
          icon('u', 'aws/service/aws-lambda', 80, 120, 'Order handler'),
          icon('e', 'aws/service/amazon-ec2', 320, 120, 'Web server'),
          icon('r', 'aws/service/amazon-rds', 560, 120, 'Orders database'),
          icon('s', 'aws/service/amazon-simple-storage-service', 80, 360, 'Archive bucket'),
          box('b', 'rect', 300, 352, 160, 80, 'Approval step'),
          box('d', 'diamond', 560, 332, 140, 120, 'Valid?'),
        ],
        edges: [
          { id: 'e1', from: 'u', to: 'e', route: 'straight' },
          { id: 'e2', from: 'e', to: 'r', route: 'straight', arrowheads: 'both' },
          { id: 'e3', from: 's', to: 'b', route: 'straight', dashed: true },
          { id: 'e4', from: 'b', to: 'd', route: 'straight' },
          { id: 'e5', from: 'd', to: 'r', fromSide: 'right', toSide: 'right', points: [{ x: 750, y: 392 }, { x: 750, y: 152 }] },
        ],
      }));
    });
    const [download] = await Promise.all([pg.waitForEvent('download'), pg.evaluate(() => void (window as any).__awsab.exportPng())]);
    truthPng = readFileSync(await download.path());
  };
  /** The picture again at another size or as a JPEG, encoded by the browser. */
  const redraw = async (scale: number, type: string): Promise<Buffer> => {
    const url: string = await p3.evaluate(async ([png, scale, type]: [string, number, string]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL(type, 0.7);
    }, [truthPng.toString('base64'), scale, type]);
    return Buffer.from(url.split(',')[1], 'base64');
  };
  /** Converts a picture and returns what the report said and what the diagram holds, in short names. */
  const convert = async (pg: any, name: string, buffer: Buffer) => {
    await pg.click('[data-act="new"]');
    await pg.setInputFiles('#open-file', { name, mimeType: name.endsWith('.jpg') ? 'image/jpeg' : 'image/png', buffer });
    await pg.click('#import-png [data-convert]');
    await pg.getByRole('button', { name: 'Open editable diagram' }).waitFor({ timeout: 60000 }).catch(async () => {
      throw new Error(`conversion did not finish: ${await pg.textContent('#import-png')}`);
    });
    const report: string = (await pg.textContent('#import-png .image-result')) ?? '';
    await pg.getByRole('button', { name: 'Open editable diagram' }).click();
    await pg.waitForFunction(() => (window as any).__awsab.diagram.nodes.some((n: any) => n.type === 'image'));
    const got = await pg.evaluate(() => {
      const d = (window as any).__awsab.diagram;
      const short = (n: any) => (!n ? 'free' : n.type === 'icon' ? n.iconRef.split('/').pop() : n.type === 'box' ? n.box.shape : n.type);
      const who = (id: string) => short(d.nodes.find((n: any) => n.id === id));
      const group = d.nodes.find((n: any) => n.type === 'group');
      return {
        icons: d.nodes.filter((n: any) => n.type === 'icon').map(short).sort(),
        boxes: d.nodes.filter((n: any) => n.type === 'box' && n.box.stroke !== 'none').map(short).sort(),
        inside: d.nodes.filter((n: any) => group && n.parentId === group.id && n.type === 'icon').map(short).sort(),
        edges: d.edges.map((e: any) => `${who(e.from)}>${who(e.to)} ${e.arrowheads ?? 'end'}${e.dashed ? ' dashed' : ''}${e.points ? ` ${e.points.length} bends` : ''}`).sort(),
        picture: d.nodes.filter((n: any) => n.type === 'image').map((n: any) => ({ locked: n.locked, opacity: n.opacity, w: n.w, first: d.nodes[0] === n })),
        labels: Object.fromEntries(d.nodes.filter((n: any) => n.type !== 'image').map((n: any) => [short(n), n.label])),
      };
    });
    return { report, ...got };
  };
  const ICONS = ['amazon-ec2', 'amazon-rds', 'amazon-simple-storage-service', 'aws-lambda'];
  const EDGES = [
    'amazon-ec2>amazon-rds both',
    'amazon-simple-storage-service>rect end dashed',
    'aws-lambda>amazon-ec2 end',
    'diamond>amazon-rds end 2 bends',
    'rect>diamond end',
  ];

  await step('picture conversion: a diagram exported as PNG is read back, without the add-on folder', async () => {
    await loadTruth(p3);
    const r = await convert(p3, 'truth.png', truthPng);
    assert(r.report.includes('Text was not read because the add-on folder assets/TAD is not available; the words stay visible in the background picture.'), r.report);
    assert(/4 AWS icons/.test(r.report) && /2 shapes/.test(r.report) && /1 boundary/.test(r.report) && /5 lines/.test(r.report), r.report);
    assert(r.icons.join() === ICONS.join(), `icons ${r.icons}`);
    assert(r.inside.join() === 'amazon-ec2,amazon-rds', `inside ${r.inside}`);
    assert(r.boxes.join() === 'diamond,rect', `shapes ${r.boxes}`);
    assert(r.edges.join() === EDGES.join(), `edges ${r.edges}`);
    assert(r.picture.length === 1 && r.picture[0].locked && (r.picture[0].opacity ?? 1) === 1 && r.picture[0].first && r.picture[0].w > 1000, JSON.stringify(r.picture));
    await p3.screenshot({ path: join(OUT, 'e2e-picture-converted.png') });

    // Removing the picture is one step, from its properties, although it is locked.
    const counts = () => p3.evaluate(() => {
      const a = (window as any).__awsab;
      return { pictures: a.diagram.nodes.filter((n: any) => n.type === 'image').length, undo: a.undoStack.length };
    });
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      a.selection = new Set([a.diagram.nodes.find((n: any) => n.type === 'image').id]);
      a.selectionChanged();
    });
    const before = await counts();
    await p3.getByRole('button', { name: 'Remove background picture' }).click();
    const after = await counts();
    assert(after.pictures === 0 && after.undo === before.undo + 1, JSON.stringify({ before, after }));
    await p3.click('[data-act="undo"]');
    assert((await counts()).pictures === 1, 'undo did not bring the picture back');
    return `${r.icons.length} icons, ${r.boxes.length} shapes, ${r.edges.length} lines`;
  });

  await step('picture conversion: the same picture at half size, double size and as a JPEG', async () => {
    const done: string[] = [];
    for (const [name, scale, type] of [['half.png', 0.5, 'image/png'], ['double.png', 2, 'image/png'], ['noisy.jpg', 1, 'image/jpeg'], ['smaller.jpg', 0.75, 'image/jpeg'], ['larger.png', 1.5, 'image/png']] as const) {
      const start = Date.now();
      const r = await convert(p3, name, await redraw(scale, type));
      assert(r.icons.join() === ICONS.join(), `${name}: icons ${r.icons}`);
      assert(r.edges.join() === EDGES.join(), `${name}: edges ${r.edges}`);
      done.push(`${name} ${Date.now() - start} ms`);
    }
    return done.join(', ');
  });

  await step('picture conversion: cancelling leaves no new tab', async () => {
    const state = () => p3.evaluate(() => {
      const a = (window as any).__awsab;
      return JSON.stringify([a.docs.length, a.tabId]);
    });
    await p3.setInputFiles('#open-file', { name: 'truth.png', mimeType: 'image/png', buffer: truthPng });
    const before = await state();
    // Both clicks in one go: the conversion is certainly still running.
    await p3.evaluate(() => {
      (document.querySelector('#import-png [data-convert]') as HTMLButtonElement).click();
      (document.querySelector('#import-png [data-cancel]') as HTMLButtonElement).click();
    });
    await p3.waitForTimeout(2500);
    assert(!(await p3.locator('#import-png[open]').count()) && (await state()) === before, `${before} -> ${await state()}`);
  });

  await step('public clients can connect through the Internet to a generic web server', async () => {
    await p3.click('[data-act="new"]');
    await p3.fill('#search', '');
    await p3.getByRole('tab', { name: 'All AWS Icons' }).click();
    await p3.fill('#search', 'laptop');
    await p3.locator('[data-item="enterprise/laptop"]').waitFor();
    await p3.fill('#search', '');
    await p3.getByRole('tab', { name: 'Servers & Clients' }).click();
    const ids = ['public-clients', 'internet', 'web-server'];
    const canvas = p3.locator('#canvas');
    for (const [i, slug] of ids.entries()) {
      await p3.locator(`[data-item="enterprise/${slug}"]`).dragTo(canvas, { targetPosition: { x: 160 + i * 220, y: 220 } });
    }
    const nodes = await p3.evaluate(() => (window as any).__awsab.diagram.nodes);
    assert(nodes.length === 3 && nodes.every((n: any, i: number) => n.iconRef === `enterprise/${ids[i]}`), 'could not place the public path symbols');
    const icons = nodes.map((n: any) => p3.locator(`#canvas .node[data-id="${n.id}"] image`));
    for (let i = 0; i < 2; i++) {
      await icons[i].click();
      const start = (await p3.locator('[data-handle="connect"][data-side="right"]').boundingBox())!;
      const end = (await icons[i + 1].boundingBox())!;
      await p3.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await p3.mouse.down();
      await p3.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 6 });
      await p3.mouse.up();
    }
    const [download] = await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
    const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
    assert(saved.edges.length === 2 && saved.edges.every((e: any, i: number) => e.from === nodes[i].id && e.to === nodes[i + 1].id), 'public traffic path is incomplete');
    assert(nodes.every((n: any) => saved.embeddedIcons[n.iconRef]?.mime === 'image/svg+xml'), 'generic SVGs missing from the saved diagram');
    return 'Public Clients → Internet → Web Server, with the SVGs embedded in the saved file';
  });

  await step('connection ends: pin a side, reconnect, unpin, and leave an end free', async () => {
    const st = () => p3.evaluate(() => {
      const a = (window as any).__awsab;
      return { edges: a.diagram.edges, nodes: a.diagram.nodes };
    });
    const { edges, nodes } = await st();
    const id = edges[0].id;
    await p3.evaluate((eid: string) => {
      const a = (window as any).__awsab;
      a.selection = new Set([eid]);
      a.selectionChanged();
    }, id);
    const drag = async (to: { x: number; y: number }) => {
      const h = (await p3.locator('#canvas .end-handle[data-end="to"]').boundingBox())!;
      await p3.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      await p3.mouse.down();
      await p3.mouse.move(to.x, to.y, { steps: 6 });
      await p3.mouse.up();
    };
    const edge = async () => (await st()).edges.find((e: any) => e.id === id);
    // Onto the top of the line's own end: pinned to that side.
    const mid = (await p3.locator(`#canvas .node[data-id="${nodes[1].id}"] image`).boundingBox())!;
    await drag({ x: mid.x + mid.width / 2, y: mid.y + 3 });
    let e = await edge();
    assert(e.to === nodes[1].id && e.toSide === 'top', `pin: ${JSON.stringify(e)}`);
    assert((await p3.locator('#canvas .end-handle.pinned[data-end="to"]').count()) === 1, 'pinned end not marked');
    // Onto another shape: reconnected.
    const far = (await p3.locator(`#canvas .node[data-id="${nodes[2].id}"] image`).boundingBox())!;
    await drag({ x: far.x + 3, y: far.y + far.height / 2 });
    e = await edge();
    assert(e.to === nodes[2].id && e.toSide === 'left', `reconnect: ${JSON.stringify(e)}`);
    // Double-click: the line picks its own side again.
    await p3.dblclick('#canvas .end-handle[data-end="to"]');
    e = await edge();
    assert(e.to === nodes[2].id && !e.toSide, `unpin: ${JSON.stringify(e)}`);
    // Onto the empty canvas: the end stays where it was let go.
    await drag({ x: far.x + far.width / 2, y: far.y + 260 });
    e = await edge();
    assert(e.to === '' && e.toPoint && !e.toSide, `free end: ${JSON.stringify(e)}`);
    await p3.keyboard.press('Control+z');
    e = await edge();
    assert(e.to === nodes[2].id, 'undo did not reattach the end');
    return 'pinned to top, reconnected on the left, unpinned, freed and undone';
  });

  await step('marquee: Shift-drag on empty canvas selects everything inside the rectangle', async () => {
    const nodes = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      a.selection = new Set();
      a.selectionChanged();
      return a.diagram.nodes;
    });
    const boxes = await Promise.all(nodes.map((n: any) => p3.locator(`#canvas .node[data-id="${n.id}"] image`).boundingBox()));
    const [first, second, third] = boxes as any[];
    // A rectangle around the first two icons only, starting on empty canvas above and left of them.
    await p3.keyboard.down('Shift');
    await p3.mouse.move(first.x - 30, first.y - 30);
    await p3.mouse.down();
    await p3.mouse.move(second.x + second.width + 40, second.y + second.height + 60, { steps: 8 });
    const live = await p3.locator('#canvas .marquee').count();
    await p3.mouse.up();
    await p3.keyboard.up('Shift');
    const sel = await p3.evaluate(() => [...(window as any).__awsab.selection]);
    assert(live === 1, 'no selection rectangle drawn');
    assert(sel.length === 2 && sel.includes(nodes[0].id) && sel.includes(nodes[1].id), `selected ${JSON.stringify(sel)}`);
    assert((await p3.locator('#canvas .marquee').count()) === 0, 'rectangle left behind');
    // Selected items move together.
    await p3.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(first.x + first.width / 2 + 40, first.y + first.height / 2 + 40, { steps: 5 });
    await p3.mouse.up();
    const after = await p3.evaluate(() => (window as any).__awsab.diagram.nodes);
    const moved = after.map((n: any, i: number) => [n.x - nodes[i].x, n.y - nodes[i].y]);
    assert(moved[0][0] === moved[1][0] && moved[0][0] !== 0 && moved[2][0] === 0, `moved ${JSON.stringify(moved)}`);
    // A plain drag on empty canvas still pans.
    const view = await p3.evaluate(() => ({ ...(window as any).__awsab.editor.view }));
    await p3.mouse.move(third.x + third.width + 80, third.y + 200);
    await p3.mouse.down();
    await p3.mouse.move(third.x + third.width + 20, third.y + 150, { steps: 4 });
    await p3.mouse.up();
    const view2 = await p3.evaluate(() => ({ ...(window as any).__awsab.editor.view }));
    assert(view2.x !== view.x, 'plain drag did not pan');
    return `selected 2 of 3 by rectangle, moved them by ${JSON.stringify(moved[0])}, plain drag still pans`;
  });

  await step('copy and paste keep nested items, artwork and bends within and across tabs', async () => {
    const fixture = {
      format: 'aws-architecture-builder', version: 1, name: 'Clipboard fixture',
      nodes: [
        { id: 'group', type: 'group', x: 0, y: 0, w: 420, h: 280, label: 'Network', style: { stroke: '#545b64' } },
        { id: 'a', type: 'icon', x: 40, y: 55, w: 60, h: 60, label: 'Embedded server', iconRef: 'import/clipboard-server', parentId: 'group' },
        { id: 'b', type: 'icon', x: 270, y: 55, w: 60, h: 60, label: 'Browser', iconRef: 'enterprise/browser-client', parentId: 'group' },
      ],
      edges: [{ id: 'connection', from: 'a', to: 'b', route: 'straight', points: [{ x: 170, y: 150 }] }],
      embeddedIcons: {
        'import/clipboard-server': {
          name: 'Embedded server', mime: 'image/svg+xml', provenance: 'Test artwork',
          payload: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="blue"/></svg>',
        },
      },
    };
    const openJson = (p: any, value: typeof fixture | object) =>
      p.setInputFiles('#open-file', { name: 'clipboard.awsarch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
    await openJson(p3, fixture);
    await p3.waitForFunction(() => (window as any).__awsab.diagram.name === 'Clipboard fixture');
    const other = await p3ctx.newPage();
    try {
      await other.goto(url);
      await other.waitForSelector('.tile');
      await openJson(other, { format: fixture.format, version: 1, name: 'Paste destination', nodes: [], edges: [] });
      await other.waitForFunction(() => (window as any).__awsab.diagram.name === 'Paste destination');
      await p3.bringToFront();
      await p3.locator('#canvas').focus();
      await p3.evaluate(() => {
        const app = (window as any).__awsab;
        app.selection = new Set(['group']);
        app.selectionChanged();
      });
      await p3.keyboard.press('Control+c');
      await p3.keyboard.press('Control+v');
      await p3.waitForFunction(() => (window as any).__awsab.diagram.nodes.length === 6);
      await p3.keyboard.press('Control+z');
      await p3.waitForFunction(() => (window as any).__awsab.diagram.nodes.length === 3);

      await other.bringToFront();
      await other.locator('#canvas').focus();
      await other.keyboard.press('Control+v');
      await other.waitForFunction(() => (window as any).__awsab.diagram.nodes.length === 3);
      const pasted = await other.evaluate(() => (window as any).__awsab.diagram);
      const group = pasted.nodes.find((n: any) => n.type === 'group');
      const server = pasted.nodes.find((n: any) => n.label === 'Embedded server');
      const client = pasted.nodes.find((n: any) => n.label === 'Browser');
      const edge = pasted.edges[0];
      assert(group.id !== 'group' && server.parentId === group.id && client.parentId === group.id, 'nested items did not get independent IDs');
      assert(edge.from === server.id && edge.to === client.id && edge.points[0].x - server.x === 130 && edge.points[0].y - server.y === 95, 'connection or bend did not travel with its nodes');
      assert(await other.locator('#canvas [data-via="embedded"] image').count() === 1, 'embedded icon did not render in the destination');

      const name = other.locator('#diagram-name');
      await name.selectText();
      await other.keyboard.press('Control+c');
      await name.press('End');
      await other.keyboard.press('Control+v');
      assert(await name.inputValue() === 'Paste destinationPaste destination', 'diagram clipboard intercepted text editing');
      assert(pasted.name === 'Paste destination', 'paste replaced the destination diagram');
    } finally {
      await other.close();
    }
  });

  await step('VPC Lattice Service Network has a usable boundary and standalone SVG', async () => {
    await p3.bringToFront();
    await p3.click('[data-act="new"]');
    await p3.waitForFunction(() => (window as any).__awsab.diagram.nodes.length === 0);
    await p3.getByRole('tab', { name: 'VPC Lattice', exact: true }).click();
    await p3.fill('#search', 'VPC Lattice Service Network');
    await p3.waitForFunction(() => (window as any).__awsab.query === 'VPC Lattice Service Network');
    await p3.locator('[data-item="boundary/vpc-lattice-service-network"]').click();
    await p3.locator('[data-item="shape/amazon-vpc-lattice-service-network"]').click();
    const nodes = await p3.evaluate(() => (window as any).__awsab.diagram.nodes);
    assert(nodes[0]?.preset === 'boundary/vpc-lattice-service-network', 'Service Network boundary was not placed');
    assert(nodes[1]?.iconRef === 'shape/amazon-vpc-lattice-service-network' && nodes[1]?.parentId === nodes[0]?.id, 'resource symbol was not nested in the group');
    const [download] = await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
    const saved = JSON.parse(readFileSync(await download.path(), 'utf8'));
    const artwork = saved.embeddedIcons[nodes[1].iconRef];
    assert(artwork?.payload.includes('SHAPE') && artwork.payload.includes('<path'), 'saved Service Network artwork lacks its graphic or label');
  });

  await step('all four connector sides and two-way arrows survive saving and reopening', async () => {
    const box = (id: string, x: number, y: number) => ({
      id, type: 'box', x, y, w: 100, h: 70, label: id, box: { shape: 'rect', fill: '#ffffff', stroke: '#232f3e' },
    });
    const fixture = {
      format: 'aws-architecture-builder', version: 1, name: 'Four sides',
      nodes: [box('hub', 260, 220), box('north', 260, 30), box('east', 500, 220), box('south', 260, 410), box('west', 20, 220)],
      edges: [],
    };
    const jsonFile = (payload: Buffer) => ({ name: 'four-sides.awsarch.json', mimeType: 'application/json', buffer: payload });
    await p3.setInputFiles('#open-file', jsonFile(Buffer.from(JSON.stringify(fixture))));
    await p3.waitForFunction(() => (window as any).__awsab.diagram.name === 'Four sides');
    await p3.locator('#canvas [data-id="hub"] text').click();
    const links = [
      ['top', 'north', 'bottom'], ['right', 'east', 'left'], ['bottom', 'south', 'top'], ['left', 'west', 'right'],
    ];
    assert(await p3.locator('#canvas [data-handle="connect"][data-side]').count() === 4, 'expected one connector per side');
    for (const [from, node, to] of links) {
      const dot = (await p3.locator(`#canvas [data-handle="connect"][data-side="${from}"]`).boundingBox())!;
      const target = (await p3.locator(`#canvas [data-id="${node}"] rect`).boundingBox())!;
      const x = to === 'left' ? target.x + 3 : to === 'right' ? target.x + target.width - 3 : target.x + target.width / 2;
      const y = to === 'top' ? target.y + 3 : to === 'bottom' ? target.y + target.height - 3 : target.y + target.height / 2;
      await p3.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
      await p3.mouse.down();
      await p3.mouse.move(x, y, { steps: 8 });
      await p3.mouse.up();
    }
    const edges = await p3.evaluate(() => (window as any).__awsab.diagram.edges);
    assert(edges.length === 4 && links.every(([from, node, to], i) => edges[i].from === 'hub' &&
      edges[i].to === node && edges[i].fromSide === from && edges[i].toSide === to), JSON.stringify(edges));
    await p3.evaluate((edgeId: string) => {
      const app = (window as any).__awsab;
      app.selection = new Set([edgeId]);
      app.selectionChanged();
    }, edges[0].id);
    const line = p3.locator(`#canvas [data-edge="${edges[0].id}"] polyline`).last();
    await p3.locator('#p-arrowheads').selectOption('start');
    assert(await line.getAttribute('marker-start') && await line.getAttribute('marker-end') === null, 'start-only arrow was not rendered');
    await p3.locator('#p-arrowheads').selectOption('none');
    assert(await line.getAttribute('marker-start') === null && await line.getAttribute('marker-end') === null, 'plain line still has an arrowhead');
    await p3.locator('#p-arrowheads').selectOption('both');
    assert(await line.getAttribute('marker-start') && await line.getAttribute('marker-end'), 'both arrowheads were not rendered');
    await p3.click('[data-act="export-menu"]');
    const [svgDl] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="export-svg"]')]);
    const svg = readFileSync(await svgDl.path(), 'utf8');
    assert(/marker-start="url\(#arrow\)" marker-end="url\(#arrow\)"/.test(svg), 'two-way arrows were missing from SVG export');
    const [jsonDl] = await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
    const saved = readFileSync(await jsonDl.path());
    await p3.click('[data-act="new"]');
    await p3.setInputFiles('#open-file', jsonFile(saved));
    await p3.waitForFunction(() => (window as any).__awsab.diagram.edges.length === 4);
    assert(await line.getAttribute('marker-start') && await line.getAttribute('marker-end'), 'two-way arrow did not survive reopening');
    const savedEdges = await p3.evaluate(() => (window as any).__awsab.diagram.edges);
    assert(links.every(([from, , to], i) => savedEdges[i].fromSide === from && savedEdges[i].toSide === to), 'endpoint sides did not survive reopening');
  });

  await step('edit password: anyone can view, editing needs the password, outside changes are flagged', async () => {
    const state = () => p3.evaluate(() => {
      const a = (window as any).__awsab;
      return { nodes: a.diagram.nodes, edges: a.diagram.edges, readOnly: a.readOnly, protection: a.diagram.protection };
    });
    // Set a password.
    await p3.click('[data-act="password"]');
    await p3.fill('#pw-new', 'Tra-2026!');
    await p3.fill('#pw-again', 'Tra-2026!');
    await p3.click('#password-dialog [type="submit"]');
    await p3.waitForFunction(() => !!(window as any).__awsab.diagram.protection);
    assert(!(await state()).readOnly, 'the person who set the password should still be editing');
    // Save: the file has the protection record and not the password.
    const [download] = await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
    const text = readFileSync(await download.path(), 'utf8');
    const saved = JSON.parse(text);
    assert(saved.protection?.kdf === 'PBKDF2-SHA256' && !text.includes('Tra-2026'), 'protection missing, or password in the file');
    writeFileSync(join(OUT, 'e2e-protected.awsarch.json'), text);
    // Reopen it: view only.
    await p3.setInputFiles('#open-file', join(OUT, 'e2e-protected.awsarch.json'));
    await p3.waitForFunction(() => (window as any).__awsab.readOnly === true);
    assert(await p3.locator('[data-act="unlock"]').isVisible(), 'no Unlock button');
    const before = await state();
    await p3.screenshot({ path: join(OUT, 'e2e-locked.png') });
    const icon = p3.locator(`#canvas .node[data-id="${before.nodes[0].id}"]`).first();
    const b = (await icon.boundingBox())!;
    await p3.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2 + 60, { steps: 6 });
    await p3.mouse.up();
    await p3.keyboard.press('Delete');
    await p3.keyboard.press('Control+z');
    const viewed = await state();
    assert(JSON.stringify(viewed.nodes) === JSON.stringify(before.nodes) && viewed.edges.length === before.edges.length, 'a locked diagram changed');
    assert((await p3.locator('#props input:not([disabled]), #props select:not([disabled])').count()) === 0, 'properties editable while locked');
    assert((await p3.locator('#canvas [data-handle]').count()) === 0, 'edit handles shown while locked');
    // Wrong password, then the right one.
    await p3.click('[data-act="unlock"]');
    await p3.fill('#pw-unlock', 'guess');
    await p3.click('#password-dialog [type="submit"]');
    await p3.locator('#password-dialog .pw-error', { hasText: 'not right' }).waitFor();
    await p3.fill('#pw-unlock', 'Tra-2026!');
    await p3.click('#password-dialog [type="submit"]');
    await p3.waitForFunction(() => (window as any).__awsab.readOnly === false);
    await p3.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2 + 60, { steps: 6 });
    await p3.mouse.up();
    const edited = await state();
    assert(edited.nodes[0].x !== before.nodes[0].x, 'could not edit after unlocking');
    // A copy changed in a text editor without the password: flagged on unlock.
    saved.nodes[0].label = 'Changed in Notepad';
    await p3.setInputFiles('#open-file', { name: 'tampered.awsarch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
    await p3.waitForFunction(() => (window as any).__awsab.readOnly === true);
    await p3.click('[data-act="unlock"]');
    await p3.fill('#pw-unlock', 'Tra-2026!');
    await p3.click('#password-dialog [type="submit"]');
    await p3.locator('#password-dialog .pw-warning').waitFor();
    await p3.click('#password-dialog [data-ok]');
    // Remove the password.
    p3.once('dialog', (d: any) => d.accept());
    await p3.click('[data-act="password"]');
    await p3.click('#password-dialog [data-remove]');
    const plain = await state();
    assert(!plain.protection && !plain.readOnly, 'password not removed');
    return 'set, saved without the password, opened view-only (drag/delete/undo blocked), wrong password refused, unlocked and edited, outside change flagged, removed';
  });

  await step("what's new: the bottom-right button lists every version with its features and fixes", async () => {
    const btn = p3.locator('#whats-new');
    const box = (await btn.boundingBox())!;
    const vp = p3.viewportSize()!;
    assert(box.x + box.width > vp.width - 40 && box.y + box.height > vp.height - 40, `not at the bottom right: ${JSON.stringify(box)}`);
    assert(await btn.locator('.dot').isVisible(), 'no dot for an unseen version');
    await btn.click();
    const dlg = p3.locator('#whats-new-dialog');
    await dlg.waitFor();
    const releases = await dlg.locator('.release').count();
    const fixes = await dlg.locator('.release h4.fixed').count();
    const first = await dlg.locator('.release .ver').first().textContent();
    assert(releases >= 10 && fixes >= 3, `${releases} releases, ${fixes} with fixes`);
    await dlg.locator('[data-x]').first().click();
    assert(!(await btn.locator('.dot').isVisible()), 'dot still shown after reading');
    return `${releases} versions, newest ${first}`;
  });

  await step('saving keeps the name of the file that was opened', async () => {
    const save = async () => {
      const [dl] = await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
      return dl.suggestedFilename();
    };
    const file = { format: 'aws-architecture-builder', version: 1, name: 'Something else entirely', nodes: [], edges: [] };
    await p3.setInputFiles('#open-file', { name: 'My Team Diagram.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
    await p3.locator('#doc-tabs .doc-tab.active', { hasText: 'Something else entirely' }).waitFor();
    const first = await save();
    assert(first === 'My Team Diagram.json', `saved as ${first}`);
    const [svg] = await Promise.all([p3.waitForEvent('download'), (async () => {
      await p3.click('[data-act="export-menu"]');
      await p3.click('[data-act="export-svg"]');
    })()]);
    assert(svg.suggestedFilename() === 'My Team Diagram.svg', `exported as ${svg.suggestedFilename()}`);
    // Still the same name after a reload.
    await p3.waitForSelector('#status[data-autosave="ready"]');
    await p3.reload();
    await p3.waitForSelector('.tile');
    const again = await save();
    assert(again === 'My Team Diagram.json', `after reload saved as ${again}`);
    // A draw.io file keeps its name as a diagram file.
    await p3.setInputFiles('#open-file', { name: 'team-sample.drawio', mimeType: 'application/xml', buffer: drawio });
    await p3.click('#import-pages [data-page="0"]');
    await p3.waitForSelector('#import-report[open]');
    await p3.click('#import-report button.primary');
    const fromDrawio = await save();
    assert(fromDrawio === 'team-sample.awsarch.json', `draw.io saved as ${fromDrawio}`);
    return `${first}, ${svg.suggestedFilename()}, ${again} after reload, ${fromDrawio}`;
  });

  const nativeFile = (name: string, extra: object = {}) => ({
    name: `${name}.awsarch.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'aws-architecture-builder', version: 1, name, nodes: [], edges: [], ...extra })),
  });

  await step('leaving the page asks only while a tab has unsaved changes', async () => {
    const asks = () => p3.evaluate(() => {
      const a = (window as any).__awsab;
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return { unsaved: a.hasUnsavedTabs(), asked: e.defaultPrevented };
    });
    // Close every tab, leaving one empty one, then save a small drawing so that nothing is unsaved.
    const accept = (d: any) => d.accept();
    p3.on('dialog', accept);
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      for (const d of [...a.docs]) a.closeTab(d.id);
    });
    p3.off('dialog', accept);
    await p3.locator('.tile').first().click();
    assert((await asks()).asked, 'no warning before the first save');
    await Promise.all([p3.waitForEvent('download'), p3.locator('[data-act="save"]').first().click()]);
    const clean = await asks();
    assert(!clean.unsaved && !clean.asked, `after saving: ${JSON.stringify(clean)}`);
    await p3.locator('.tile').first().click();
    const edited = await asks();
    assert(edited.unsaved && edited.asked, `after an edit: ${JSON.stringify(edited)}`);
  });

  await step('Ctrl+S saves the showing tab, also while typing, and not over a dialog', async () => {
    await p3.setInputFiles('#open-file', nativeFile('Keyboard save'));
    await p3.locator('#doc-tabs .doc-tab.active', { hasText: 'Keyboard save' }).waitFor();
    await p3.locator('.tile').first().click();
    assert(await p3.locator('#doc-tabs .doc-tab.active .doc-dirty').count() === 1, 'not marked unsaved');
    const press = async () => {
      const [dl] = await Promise.all([p3.waitForEvent('download'), p3.keyboard.press('Control+s')]);
      return { name: dl.suggestedFilename(), json: JSON.parse(readFileSync(await dl.path(), 'utf8')) };
    };
    const first = await press();
    assert(first.name === 'Keyboard save.awsarch.json', `saved as ${first.name}`);
    assert(await p3.locator('#doc-tabs .doc-tab.active .doc-dirty').count() === 0, 'still marked unsaved');
    // A label still being typed is saved too.
    await p3.fill('#p-label', 'Typed, not entered');
    const second = await press();
    assert(second.json.nodes[0].label === 'Typed, not entered', 'typed label not saved');
    assert(await p3.locator('#doc-tabs .doc-tab.active .doc-dirty').count() === 0, 'dirty after saving while typing');
    const prevented = await p3.evaluate(() => {
      const dlg = document.createElement('dialog');
      dlg.innerHTML = '<input>';
      document.body.appendChild(dlg);
      dlg.showModal();
      const e = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
      let saved = 0;
      const a = (window as any).__awsab;
      a.save = () => saved++;
      dlg.querySelector('input')!.dispatchEvent(e);
      delete a.save;
      dlg.remove();
      return { prevented: e.defaultPrevented, saved };
    });
    assert(prevented.prevented && prevented.saved === 0, `in a dialog: ${JSON.stringify(prevented)}`);
  });

  await step('several files chosen or dropped at once each open in their own tab', async () => {
    const names = () => p3.locator('#doc-tabs .doc-name').allTextContents();
    const before = (await names()).length;
    await p3.setInputFiles('#open-file', [nativeFile('Batch one'), nativeFile('Batch two')]);
    await p3.locator('#doc-tabs .doc-tab.active', { hasText: 'Batch two' }).waitFor();
    const chosen = await names();
    assert(chosen.length === before + 2 && chosen.includes('Batch one'), `tabs: ${JSON.stringify(chosen)}`);
    // Drop: a draw.io file, whose report has to be read before the next file opens.
    const files = [{ name: 'dropped.drawio', text: drawio.toString('utf8') }, { name: 'after.json', text: nativeFile('Dropped after').buffer.toString('utf8') }];
    await p3.evaluate((list: Array<{ name: string; text: string }>) => {
      const dt = new DataTransfer();
      for (const f of list) dt.items.add(new File([f.text], f.name));
      document.querySelector('#canvas')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, files);
    await p3.click('#import-pages [data-page="0"]');
    await p3.waitForSelector('#import-report[open]');
    assert((await names()).length === chosen.length + 1, 'the second file did not wait for the report');
    await p3.click('#import-report button.primary');
    await p3.locator('#doc-tabs .doc-tab.active', { hasText: 'Dropped after' }).waitFor();
    assert((await names()).length === chosen.length + 2, `tabs: ${JSON.stringify(await names())}`);
  });

  await step('a second window does not overwrite autosaved tabs, and takes over when the first closes', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, offline: true });
    const open = async () => {
      const pg = await ctx.newPage();
      pg.on('pageerror', (e: Error) => errors.push(e.message));
      await pg.goto(url);
      await pg.waitForSelector('.tile');
      return pg;
    };
    const stored = (pg: any): Promise<Array<{ name: string; nodes: number }>> => pg.evaluate(async () => {
      const db: IDBDatabase = await new Promise((r) => (indexedDB.open('aws-architecture-builder').onsuccess = (e: any) => r(e.target.result)));
      const get = (key: string): Promise<any> => new Promise((r) => (db.transaction('kv').objectStore('kv').get(key).onsuccess = (e: any) => r(e.target.result)));
      const out = [];
      for (const id of (await get('workspace')).tabs) {
        const d = await get(`diagram:${id}`);
        out.push({ name: d.name, nodes: d.nodes.length });
      }
      db.close();
      return out;
    });
    const rename = async (pg: any, name: string) => {
      await pg.fill('#diagram-name', name);
      await pg.press('#diagram-name', 'Enter');
    };
    try {
      const first = await open();
      await first.waitForSelector('#status[data-owner="true"]');
      await rename(first, 'Shared');
      await first.waitForSelector('#status[data-autosave="ready"]');
      const second = await open();
      await second.waitForSelector('#status[data-owner="false"]');
      assert((await second.locator('#status').textContent())!.includes('not autosaved'), 'no notice in the second window');
      // Both go on working; only the first one's work is written.
      await first.click('.tile');
      await first.waitForSelector('#status[data-autosave="ready"]');
      await second.click('.tile');
      await second.click('.tile');
      await second.click('[data-act="new"]');
      await rename(second, 'Second window');
      const kept = await stored(first);
      assert(JSON.stringify(kept) === JSON.stringify([{ name: 'Shared', nodes: 1 }]), `second window wrote: ${JSON.stringify(kept)}`);
      await first.close();
      await second.waitForSelector('#status[data-owner="true"]');
      await second.waitForSelector('#status[data-autosave="ready"]');
      assert(!(await second.locator('#status').textContent())!.includes('not autosaved'), 'notice still shown');
      // Neither window's work is lost: the tab changed in both is kept twice.
      const merged = await stored(second);
      const seen = merged.map((t) => `${t.name}:${t.nodes}`).sort();
      assert(JSON.stringify(seen) === JSON.stringify(['Second window:0', 'Shared:1', 'Shared:2']), `after takeover: ${JSON.stringify(seen)}`);
      await second.reload();
      await second.waitForSelector('#status[data-owner="true"]');
      assert(await second.locator('#doc-tabs .doc-tab').count() === 3, 'tabs not restored after takeover');
      return seen.join(', ');
    } finally {
      await ctx.close();
    }
  });

  await step('undo steps do not copy embedded pictures, and undo/redo keep them', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100"/><!--${'x'.repeat(2 * 1024 * 1024)}--></svg>`;
    await p3.setInputFiles('#open-file', { name: 'undo-trace.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    await p3.click('#import-report button.primary');
    const pictures = () => p3.locator('#canvas .node.image image').count();
    await p3.locator('.tile').first().click();
    // Delete the picture itself (unlocked first), so that undo has to bring its artwork back.
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const picture = a.diagram.nodes.find((n: any) => n.type === 'image');
      picture.locked = false;
      a.selection = new Set([picture.id]);
      a.deleteSelection();
    });
    assert(await pictures() === 0, 'picture not deleted');
    const sizes: number[] = await p3.evaluate(() => (window as any).__awsab.undoStack.map((s: string) => s.length));
    assert(sizes.length === 2 && Math.max(...sizes) < 100 * 1024, `undo snapshots: ${sizes}`);
    await p3.click('[data-act="undo"]');
    assert(await pictures() === 1, 'undo did not bring the picture back');
    await p3.click('[data-act="redo"]');
    assert(await pictures() === 0, 'redo');
    await p3.click('[data-act="undo"]');
    assert(await pictures() === 1, 'undo after redo');
    await p3.waitForSelector('#status[data-autosave="ready"]');
    await p3.reload();
    await p3.waitForSelector('.tile');
    assert(await pictures() === 1, 'picture not restored after a reload');
    return `largest of ${sizes.length} snapshots: ${Math.max(...sizes)} characters`;
  });

  const icon = (id: string, x: number, y: number) => ({ id, type: 'icon', x, y, w: 64, h: 64, label: id, iconRef: 'aws/service/aws-lambda' });
  const geometry = () => p3.evaluate(() => (window as any).__awsab.diagram.nodes.map((n: any) => ({ id: n.id, x: n.x, y: n.y, w: n.w })));
  const openShapes = async (name: string, nodes: object[]) => {
    await p3.setInputFiles('#open-file', nativeFile(name, { nodes }));
    await p3.locator('#doc-tabs .doc-tab.active', { hasText: name }).waitFor();
  };

  await step('align and distribute: three icons line up with equal gaps, one undo step each', async () => {
    await openShapes('Arrange', [icon('a', 0, 40), icon('b', 130, 210), icon('c', 500, 120)]);
    await p3.locator('#canvas').focus();
    await p3.keyboard.press('Control+a');
    await p3.click('#props [data-arrange="top"]');
    await p3.click('#props [data-arrange="horizontal"]');
    const done = await geometry();
    assert(done.every((n: any) => n.y === 40), `not aligned: ${JSON.stringify(done)}`);
    const gaps = [done[1].x - done[0].x - done[0].w, done[2].x - done[1].x - done[1].w];
    assert(gaps[0] === gaps[1] && done[0].x === 0 && done[2].x === 500, `gaps ${gaps}`);
    await p3.keyboard.press('Control+z');
    const once = await geometry();
    assert(once.every((n: any) => n.y === 40) && once[1].x === 130, `one undo: ${JSON.stringify(once)}`);
    await p3.keyboard.press('Control+z');
    const twice = await geometry();
    assert(twice[1].y === 210 && twice[2].y === 120, `two undos: ${JSON.stringify(twice)}`);
    return `gaps of ${gaps[0]}`;
  });

  const drawn = () => p3.locator('#canvas .node').evaluateAll((els: Element[]) => els.map((e) => e.getAttribute('data-id')));
  const select = (id: string) => p3.evaluate((id: string) => {
    const a = (window as any).__awsab;
    a.selection = new Set([id]);
    a.selectionChanged();
  }, id);

  await step('bring to front / send to back: the canvas order changes and survives a reload', async () => {
    await openShapes('Order', [icon('under', 0, 0), icon('over', 30, 30)]);
    assert(`${await drawn()}` === 'under,over', `start ${await drawn()}`);
    await select('under');
    await p3.click('#props [data-arrange="front"]');
    assert(`${await drawn()}` === 'over,under', `after front ${await drawn()}`);
    await p3.keyboard.press('Control+BracketLeft');
    assert(`${await drawn()}` === 'under,over', `after Ctrl+[ ${await drawn()}`);
    await p3.keyboard.press('Control+BracketRight');
    assert(`${await drawn()}` === 'over,under', `after Ctrl+] ${await drawn()}`);
    await p3.waitForSelector('#status[data-autosave="ready"]');
    await p3.reload();
    await p3.waitForSelector('.tile');
    assert(`${await drawn()}` === 'over,under', `after reload ${await drawn()}`);
  });

  await step('zoom keys: Ctrl+= and Ctrl+- zoom, Ctrl+0 fits', async () => {
    const zoom = () => p3.evaluate(() => (window as any).__awsab.editor.view.zoom);
    await p3.keyboard.press('Control+0');
    const fitted = await zoom();
    await p3.keyboard.press('Control+-');
    const out = await zoom();
    assert(out < fitted, `Ctrl+- ${fitted} -> ${out}`);
    await p3.keyboard.press('Control+=');
    await p3.keyboard.press('Control+=');
    const inn = await zoom();
    assert(inn > fitted, `Ctrl+= ${out} -> ${inn}`);
    await p3.keyboard.press('Control+0');
    assert(await zoom() === fitted, `Ctrl+0 gave ${await zoom()}, fit was ${fitted}`);
    const prevented = await p3.evaluate(() => ['=', '-', '0'].map((key) => {
      const e = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true });
      document.querySelector('#canvas')!.dispatchEvent(e);
      return e.defaultPrevented;
    }));
    assert(prevented.every(Boolean), `browser zoom not prevented: ${prevented}`);
    await p3.keyboard.press('Control+0');
  });

  await step('shortcuts list: opens from the ? button and the ? key, closes with Esc', async () => {
    const dlg = p3.locator('#shortcuts-dialog');
    await p3.click('[data-act="shortcuts"]');
    await dlg.waitFor();
    const text = (await dlg.textContent())!;
    for (const k of ['Ctrl+S', 'Ctrl+]', 'Ctrl+[', 'Bring to front', 'Send to back', 'Cmd']) assert(text.includes(k), `"${k}" not listed`);
    await p3.keyboard.press('Escape');
    await dlg.waitFor({ state: 'hidden' });
    await p3.locator('#canvas').focus();
    await p3.keyboard.press('Shift+?');
    await dlg.waitFor();
    await dlg.locator('.btns [data-x]').click();
    await dlg.waitFor({ state: 'hidden' });
  });

  await step('a locked diagram cannot be arranged or reordered', async () => {
    await openShapes('Locked order', [icon('under', 0, 0), icon('over', 30, 30), icon('far', 300, 90)]);
    await p3.click('[data-act="password"]');
    await p3.fill('#pw-new', 'Tra-2026!');
    await p3.fill('#pw-again', 'Tra-2026!');
    await p3.click('#password-dialog [type="submit"]');
    await p3.waitForFunction(() => !!(window as any).__awsab.diagram.protection);
    await p3.click('[data-act="password"]');
    await p3.click('#password-dialog [data-lock]');
    await p3.waitForFunction(() => (window as any).__awsab.readOnly === true);
    const before = JSON.stringify(await geometry());
    await select('under');
    assert(await p3.locator('#props [data-arrange]').count() === 2 && await p3.locator('#props [data-arrange]:enabled').count() === 0, 'order buttons usable');
    await p3.keyboard.press('Control+BracketRight');
    await p3.locator('#canvas').focus();
    await p3.keyboard.press('Control+a');
    assert(await p3.locator('#props [data-arrange]').count() === 10 && await p3.locator('#props [data-arrange]:enabled').count() === 0, 'arrange buttons usable');
    await p3.evaluate(() => (window as any).__awsab.arrange('top'));
    assert(JSON.stringify(await geometry()) === before && `${await drawn()}` === 'under,over,far', 'a locked diagram changed');
  });

  // ---------------------------------------------------------------- rename and tabs in place
  const field = p3.locator('#canvas-host .label-edit');
  const model = () => p3.evaluate(() => {
    const a = (window as any).__awsab;
    return { name: a.diagram.name, nodes: a.diagram.nodes, edges: a.diagram.edges, undo: a.undoStack.length, zoom: a.editor.view.zoom };
  });
  const tabNames = () => p3.locator('#doc-tabs .doc-name').allTextContents();
  const fieldState = () => field.evaluate((el: any) => ({ tag: el.tagName, value: el.value, focused: document.activeElement === el, selected: el.selectionEnd - el.selectionStart }));
  const picture = (id: string) => p3.locator(`#canvas .node[data-id="${id}"] image`);

  await step('a locked diagram opens no label field on the canvas or in its tab', async () => {
    await picture('under').dblclick({ position: { x: 5, y: 5 } });
    assert(await field.count() === 0, 'label field opened on a locked diagram');
    await p3.locator('#doc-tabs .doc-tab.active .doc-name').dblclick();
    assert(await p3.locator('#doc-tabs .doc-rename').count() === 0, 'tab rename opened on a locked diagram');
  });

  await step('rename on the canvas: double-click a shape, Enter keeps in one undo step, Esc cancels', async () => {
    await openShapes('Rename', [icon('a', 0, 0), icon('b', 300, 0),
      { id: 'g', type: 'group', x: -40, y: 160, w: 300, h: 160, label: 'Zone', style: { stroke: '#7D8998', fill: 'none', dash: '6 4', labelColor: '#232F3E', strokeWidth: 2 } },
      { id: 't', type: 'box', x: 320, y: 180, w: 160, h: 80, label: 'Note', box: { shape: 'rect', fill: 'none', stroke: '#545B64', dash: '', fontColor: '#232F3E', fontSize: 12 } }]);
    const drawnLabel = () => p3.locator('#canvas .node[data-id="a"] text').allTextContents();
    await picture('a').dblclick();
    let f = await fieldState();
    assert(f.focused && f.value === 'a' && f.selected === 1, `field: ${JSON.stringify(f)}`);
    // The field is over the label, under the icon.
    const [ib, fb] = [(await picture('a').boundingBox())!, (await field.boundingBox())!];
    assert(Math.abs(fb.x + fb.width / 2 - ib.x - ib.width / 2) < 2 && fb.y >= ib.y + ib.height - 1 && fb.y < ib.y + ib.height + 10, `placed ${JSON.stringify({ ib, fb })}`);
    // Delete and Ctrl+A belong to the field, not to the diagram.
    await p3.keyboard.press('Delete');
    await p3.keyboard.press('Control+a');
    await p3.keyboard.press('Backspace');
    assert((await model()).nodes.length === 4, 'a shape was deleted while typing');
    await p3.keyboard.type('Orders API');
    await p3.keyboard.press('Enter');
    let m = await model();
    assert(await field.count() === 0 && m.nodes[0].label === 'Orders API' && m.undo === 1, `after Enter: ${m.nodes[0].label}, ${m.undo} steps`);
    assert((await drawnLabel()).join(' ') === 'Orders API', `drawn: ${await drawnLabel()}`);
    await p3.keyboard.press('Control+z');
    assert((await model()).nodes[0].label === 'a', 'one undo did not restore the label');
    // Esc leaves no undo step; leaving the field keeps the text.
    await picture('a').dblclick();
    await p3.keyboard.type('thrown away');
    await p3.keyboard.press('Escape');
    m = await model();
    assert(await field.count() === 0 && m.nodes[0].label === 'a' && m.undo === 0, `after Esc: ${m.nodes[0].label}, ${m.undo} steps`);
    await picture('a').dblclick();
    await p3.keyboard.type('two');
    await p3.keyboard.press('Shift+Enter');
    await p3.keyboard.type('lines');
    await p3.click('#canvas', { position: { x: 700, y: 600 } });
    m = await model();
    assert(await field.count() === 0 && m.nodes[0].label === 'two\nlines' && m.undo === 1, `after clicking away: ${JSON.stringify(m.nodes[0].label)}`);
    // A boundary (single line) and a text shape.
    await p3.locator('#canvas .node[data-id="g"] > rect').first().dblclick({ position: { x: 20, y: 60 } });
    f = await fieldState();
    assert(f.tag === 'INPUT' && f.value === 'Zone' && f.focused, `boundary: ${JSON.stringify(f)}`);
    await p3.keyboard.type('VPC A');
    await p3.keyboard.press('Enter');
    await p3.locator('#canvas .node[data-id="t"]').dblclick();
    f = await fieldState();
    assert(f.tag === 'TEXTAREA' && f.value === 'Note' && f.focused, `box: ${JSON.stringify(f)}`);
    await p3.keyboard.press('Escape');
    m = await model();
    assert(m.nodes[2].label === 'VPC A' && m.nodes[3].label === 'Note', 'labels wrong');
    // Ctrl+S keeps the typed text first.
    await picture('b').dblclick();
    await p3.keyboard.type('saved name');
    const [dl] = await Promise.all([p3.waitForEvent('download'), p3.keyboard.press('Control+s')]);
    const saved = JSON.parse(readFileSync(await dl.path(), 'utf8'));
    assert(saved.nodes.find((n: any) => n.id === 'b').label === 'saved name' && await field.count() === 0, 'Ctrl+S lost the typed text');
  });

  await step('rename on the canvas: double-click a line to label it, at another zoom too', async () => {
    await p3.setInputFiles('#open-file', nativeFile('Line label', { nodes: [icon('a', 0, 0), icon('b', 300, 0)], edges: [{ id: 'e1', from: 'a', to: 'b' }] }));
    await p3.locator('#doc-tabs .doc-tab.active', { hasText: 'Line label' }).waitFor();
    await p3.keyboard.press('Control+-');
    await p3.keyboard.press('Control+-');
    const zoom = (await model()).zoom;
    assert(Math.abs(zoom - 1) > 0.05, `zoom ${zoom}`);
    // The middle of a straight line, which is also where the square that adds a bend appears.
    const middle = async () => {
      const [a, b] = [(await picture('a').boundingBox())!, (await picture('b').boundingBox())!];
      return { x: (a.x + a.width + b.x) / 2, y: a.y + a.height / 2 };
    };
    const at = await middle();
    await p3.mouse.dblclick(at.x, at.y);
    const f = await fieldState();
    assert(f.focused && f.value === '', `field: ${JSON.stringify(f)}`);
    const fb = (await field.boundingBox())!;
    assert(Math.abs(fb.x + fb.width / 2 - at.x) < 2 && Math.abs(fb.y + fb.height / 2 - at.y) < 2, `placed ${JSON.stringify({ at, fb })}`);
    const size = await field.evaluate((el: Element) => parseFloat((el as HTMLElement).style.fontSize));
    assert(Math.abs(size - 11 * zoom) < 0.01, `font ${size} at zoom ${zoom}`);
    await p3.keyboard.type('HTTPS');
    await p3.keyboard.press('Enter');
    const m = await model();
    assert(m.edges[0].label === 'HTTPS' && !m.edges[0].points && m.undo === 1, `edge ${JSON.stringify(m.edges[0])}, ${m.undo} steps`);
    assert(await p3.locator('#canvas .edge text').textContent() === 'HTTPS', 'label not drawn on the line');
    // A change of view closes the field and keeps the text; a shape's field follows the zoom too.
    await picture('a').dblclick();
    const fontSize = await field.evaluate((el: Element) => parseFloat((el as HTMLElement).style.fontSize));
    assert(Math.abs(fontSize - 12 * zoom) < 0.01, `font ${fontSize} at zoom ${zoom}`);
    await p3.keyboard.type('kept on zoom');
    await p3.keyboard.press('Control+=');
    assert(await field.count() === 0 && (await model()).nodes[0].label === 'kept on zoom', 'zooming lost the text');
    // Dragging the square still adds a bend; a click on it does not.
    await p3.keyboard.press('Control+0');
    const now = await middle();
    await p3.mouse.click(now.x, now.y);
    await p3.waitForTimeout(600);
    await p3.mouse.click(now.x, now.y);
    assert(!(await model()).edges[0].points, 'a click added a bend');
    await p3.mouse.move(now.x, now.y);
    await p3.mouse.down();
    await p3.mouse.move(now.x, now.y + 80, { steps: 5 });
    await p3.mouse.up();
    assert((await model()).edges[0].points?.length === 1, 'dragging the square did not bend the line');
    // Double-click on the bend removes it, and opens no field.
    await p3.dblclick('#canvas .bend');
    assert(!(await model()).edges[0].points && await field.count() === 0, 'bend not removed, or a field opened');
    return `zoom ${Math.round(zoom * 100)}%`;
  });

  await step('rename a tab by double-clicking it: tab, name box and diagram agree, one undo step', async () => {
    const tab = p3.locator('#doc-tabs .doc-tab', { hasText: 'Line label' });
    await p3.locator('#doc-tabs .doc-tab', { hasText: 'Rename' }).first().click();
    const undo = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      return a.docs.find((d: any) => d.diagram.name === 'Line label').undoStack.length;
    });
    const input = p3.locator('#doc-tabs .doc-rename');
    await tab.locator('.doc-name').dblclick();
    assert(await input.evaluate((el: any) => document.activeElement === el && el.value === 'Line label' && el.selectionEnd === el.value.length), 'no focused name field');
    await p3.keyboard.type('Renamed in tab');
    await p3.keyboard.press('Enter');
    let m = await model();
    assert(m.name === 'Renamed in tab' && m.undo === undo + 1, `model ${m.name}, ${m.undo} steps`);
    assert(await p3.inputValue('#diagram-name') === 'Renamed in tab', 'name box not updated');
    assert(await p3.locator('#doc-tabs .doc-tab.active .doc-name').textContent() === 'Renamed in tab', 'tab not updated');
    await p3.locator('#doc-tabs .doc-tab.active .doc-name').dblclick();
    await p3.keyboard.type('not this');
    await p3.keyboard.press('Escape');
    m = await model();
    assert(m.name === 'Renamed in tab' && m.undo === undo + 1 && await input.count() === 0, `after Esc ${m.name}`);
    // Clicking another tab keeps the text and switches at once.
    await p3.locator('#doc-tabs .doc-tab.active .doc-name').dblclick();
    await p3.keyboard.type('Kept on leaving');
    await p3.locator('#doc-tabs .doc-tab', { hasText: 'Rename' }).first().click();
    assert((await model()).name === 'Rename' && (await tabNames()).includes('Kept on leaving'), `tabs ${await tabNames()}`);
  });

  await step('tabs are reordered by moveTab and by dragging, and the order survives a reload', async () => {
    const active = (await model()).name;
    const before = await tabNames();
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      a.moveTab(a.docs[a.docs.length - 1].id, 0);
    });
    const moved = [before[before.length - 1], ...before.slice(0, -1)];
    assert(`${await tabNames()}` === `${moved}`, `moveTab: ${await tabNames()}`);
    // Drag the first tab past the middle of the third.
    const tabs = p3.locator('#doc-tabs .doc-tab');
    await p3.evaluate(() => (document.querySelector('#doc-tabs')!.scrollLeft = 0));
    const [from, to] = [(await tabs.nth(0).boundingBox())!, (await tabs.nth(2).boundingBox())!];
    await p3.mouse.move(from.x + 20, from.y + from.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(to.x + to.width * 0.75, from.y + from.height / 2, { steps: 8 });
    assert(await p3.locator('#doc-tabs .drop-before, #doc-tabs .drop-after').count() === 1, 'no mark where it will land');
    await p3.mouse.up();
    const dragged = [moved[1], moved[2], moved[0], ...moved.slice(3)];
    assert(`${await tabNames()}` === `${dragged}`, `drag: ${await tabNames()} not ${dragged}`);
    assert((await model()).name === active, 'dragging switched tabs');
    await p3.waitForSelector('#status[data-autosave="ready"]');
    await p3.reload();
    await p3.waitForSelector('.tile');
    assert(`${await tabNames()}` === `${dragged}`, `after reload: ${await tabNames()}`);
    return `${dragged.length} tabs`;
  });

  // ---------------------------------------------------------------- drawing shapes
  const shapeTile = (id: string) => p3.locator(`#grid .tile[data-item="draw:${id}"]`);
  const shapeNode = (id: string) => p3.locator(`#canvas .node[data-id="${id}"] path.shape`);
  const boxes = async () => (await model()).nodes as any[];
  const place = (id: string, x: number, y: number) => p3.evaluate(([id, x, y]: any[]) => {
    const a = (window as any).__awsab;
    Object.assign(a.diagram.nodes.find((n: any) => n.id === id), { x, y });
    a.commit();
  }, [id, x, y]);
  /** Distance of a point from the drawn outline of a shape. */
  const offOutline = (n: any, [px, py]: number[]) => {
    let best = Infinity;
    for (const sub of flatten(shapeById(n.box.shape)!.path(n.w, n.h))) {
      for (let k = 1; k < sub.length; k++) {
        const [ax, ay] = [sub[k - 1][0] + n.x, sub[k - 1][1] + n.y];
        const [dx, dy] = [sub[k][0] + n.x - ax, sub[k][1] + n.y - ay];
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
        best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
      }
    }
    return best;
  };
  const lineEnds = async () => {
    const list = (await p3.locator('#canvas g.edge polyline').last().getAttribute('points'))!.split(' ').map((p: string) => p.split(',').map(Number));
    return [list[0], list[list.length - 1]];
  };
  let diamond = '';
  let cylinder = '';

  await step('shapes tab: add by click and by drag, search by Visio name', async () => {
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      a.newTab();
      a.editor.view = { x: 0, y: 0, zoom: 1 };
      a.editor.render();
    });
    await p3.click('[data-tab="shapes"]');
    await p3.fill('#search', '');
    await p3.waitForTimeout(150);
    const all = await p3.locator('#grid .tile').count();
    assert(all > 50 && await p3.locator('#grid h4').count() === 3, `${all} shapes`);
    assert(await p3.locator('#category').isHidden(), 'icon categories shown for shapes');
    await p3.fill('#search', 'start/end');
    await p3.waitForTimeout(150);
    assert(await p3.locator('#grid .tile').count() === 1 && (await shapeTile('terminator').getAttribute('title'))!.includes('Visio: Start/End'), 'not found by its Visio name');
    await p3.fill('#search', '');
    await p3.waitForTimeout(150);
    const added: string[] = [];
    for (const [i, id] of ['diamond', 'cylinder', 'arrow-right'].entries()) {
      await shapeTile(id).click();
      const n = (await boxes()).at(-1);
      assert(n.type === 'box' && n.box.shape === id && n.box.fill === '#FFFFFF' && n.box.stroke === '#545B64', `${id}: ${JSON.stringify(n)}`);
      assert(await shapeNode(n.id).count() === 1, `${id} has no path on the canvas`);
      await place(n.id, [100, 420, 100][i], [100, 300, 420][i]);
      added.push(n.id);
    }
    [diamond, cylinder] = added;
    await shapeTile('cloud').dragTo(p3.locator('#canvas'), { targetPosition: { x: 600, y: 120 } });
    const cloud = (await boxes()).at(-1);
    assert(cloud.box.shape === 'cloud' && Math.abs(cloud.x + cloud.w / 2 - 600) < 3 && Math.abs(cloud.y + cloud.h / 2 - 120) < 3, `dropped: ${JSON.stringify(cloud)}`);
    assert(await p3.locator('#canvas .node.box path.shape').count() === 4, 'four paths expected');
    return `${all} shapes listed`;
  });

  await step('shapes: resize, label by double-click, connect to the outline', async () => {
    await p3.evaluate((id: string) => {
      const a = (window as any).__awsab;
      a.selection = new Set([id]);
      a.selectionChanged();
    }, diamond);
    const before = await shapeNode(diamond).getAttribute('d');
    const h = (await p3.locator('#canvas .handle.h-se').boundingBox())!;
    await p3.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(h.x + 60, h.y + 40, { steps: 5 });
    await p3.mouse.up();
    const n = (await boxes()).find((x) => x.id === diamond);
    assert(n.w > 100 && n.h > 100 && (await shapeNode(diamond).getAttribute('d')) !== before, `not resized: ${n.w}x${n.h}`);
    await shapeNode(diamond).dblclick();
    await p3.keyboard.type('Approved?');
    await p3.keyboard.press('Enter');
    assert((await boxes()).find((x) => x.id === diamond).label === 'Approved?', 'label not kept');
    await shapeNode(diamond).click({ position: { x: n.w / 2, y: 20 } });
    const dot = (await p3.locator('#canvas .connector[data-side="right"]').boundingBox())!;
    const target = (await shapeNode(cylinder).boundingBox())!;
    await p3.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
    await p3.mouse.down();
    await p3.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
    await p3.mouse.up();
    let m = await model();
    assert(m.edges.length === 1 && m.edges[0].from === diamond && m.edges[0].to === cylinder, `edges: ${JSON.stringify(m.edges)}`);
    // A straight, unpinned line runs at a slant: it has to stop on the sloping side, not on the box.
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      delete a.diagram.edges[0].fromSide;
      a.diagram.edges[0].route = 'straight';
      a.commit();
    });
    m = await model();
    const [a, b] = ['from', 'to'].map((k) => m.nodes.find((x: any) => x.id === m.edges[0][k]));
    const [p, q] = await lineEnds();
    const off = [offOutline(a, p), offOutline(b, q)];
    assert(off.every((d) => d < 1.5), `ends ${off.map((d) => d.toFixed(2))} from the outlines`);
    const fromBox = Math.min(p[0] - a.x, a.x + a.w - p[0], p[1] - a.y, a.y + a.h - p[1]);
    assert(fromBox > 5, `the line still ends on the bounding box (${fromBox.toFixed(1)} px inside)`);
    return `ends ${off.map((d) => d.toFixed(2)).join(' and ')} px from the outlines`;
  });

  await step('shapes: change shape and style in the panel, duplicate, save, reopen, export', async () => {
    await p3.evaluate((id: string) => {
      const a = (window as any).__awsab;
      a.selection = new Set([id]);
      a.selectionChanged();
    }, diamond);
    assert(await p3.locator('#p-bshape optgroup').count() === 3, 'shape list is not grouped');
    const before = await shapeNode(diamond).getAttribute('d');
    await p3.selectOption('#p-bshape', 'hexagon');
    assert((await shapeNode(diamond).getAttribute('d')) !== before, 'path unchanged');
    await p3.fill('#p-bfill', '#ffcc00');
    await p3.selectOption('#p-bdash', '6 4');
    await p3.selectOption('#p-bwidth', '3');
    await p3.check('#p-bbold');
    const path = shapeNode(diamond);
    assert(await path.getAttribute('fill') === '#ffcc00' && await path.getAttribute('stroke-width') === '3' && await path.getAttribute('stroke-dasharray') === '6 4', 'style not drawn');
    const hexagon = (await boxes()).find((x) => x.id === diamond);
    const [p] = await lineEnds();
    assert(offOutline(hexagon, p) < 1.5, 'the line did not follow the new outline');
    const count = (await boxes()).length;
    await p3.click('#p-dup');
    assert((await boxes()).length === count + 1 && (await boxes()).at(-1).box.shape === 'hexagon', 'not duplicated');
    await p3.keyboard.press('Control+z');
    assert((await boxes()).length === count, 'duplicate not undone');
    await p3.keyboard.press('Control+y');
    assert((await boxes()).length === count + 1, 'not redone');
    const saved = await model();
    const [download] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="save"]')]);
    const file = join(OUT, 'e2e-shapes.awsarch.json');
    await download.saveAs(file);
    await p3.click('[data-act="new"]');
    await p3.setInputFiles('#open-file', file);
    await p3.waitForFunction((n: number) => (window as any).__awsab.diagram.nodes.length === n, saved.nodes.length);
    const opened = await model();
    // Opening writes every property out: compare them whatever their order.
    const plain = (m: any) => JSON.stringify([m.nodes.map((n: any) => ({ ...n, locked: !!n.locked })), m.edges], (_k, v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);
    assert(plain(opened) === plain(saved), `reopened diagram differs: ${plain(opened)} not ${plain(saved)}`);
    await p3.click('[data-act="export-menu"]');
    const [svg] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="export-svg"]')]);
    const svgFile = join(OUT, 'e2e-shapes.svg');
    await svg.saveAs(svgFile);
    const paths = readFileSync(svgFile, 'utf8').match(/<path class="shape"/g)?.length ?? 0;
    assert(paths === saved.nodes.length, `${paths} shape paths in the SVG for ${saved.nodes.length} shapes`);
    return `${saved.nodes.length} shapes and ${saved.edges.length} line round-tripped`;
  });

  await step('a locked diagram does not accept a shape from the tab', async () => {
    await p3.click('[data-act="password"]');
    await p3.fill('#pw-new', 'Tra-2026!');
    await p3.fill('#pw-again', 'Tra-2026!');
    await p3.click('#password-dialog [type="submit"]');
    await p3.waitForFunction(() => !!(window as any).__awsab.diagram.protection);
    await p3.click('[data-act="password"]');
    await p3.click('#password-dialog [data-lock]');
    await p3.waitForFunction(() => (window as any).__awsab.readOnly === true);
    const before = JSON.stringify(await boxes());
    await shapeTile('diamond').dispatchEvent('click');
    await p3.evaluate(() => (window as any).__awsab.addItem('draw:star', 100, 100));
    assert(JSON.stringify(await boxes()) === before, 'a locked diagram changed');
    await p3.click('[data-tab="all"]');
    assert(await p3.locator('#category').isVisible(), 'icon categories did not come back');
  });

  // ---------------------------------------------------------------- Visio
  const visioFile = join(OUT, 'e2e-visio.vsdx');
  const counts = () => p3.evaluate(() => {
    const d = (window as any).__awsab.diagram;
    return { nodes: d.nodes.length, edges: d.edges.length, fileShapes: Object.keys(d.fileShapes ?? {}).length };
  });
  const closeReport = async () => {
    await p3.locator('#import-report[open]').waitFor();
    await p3.click('#import-report .btns [data-x]');
  };
  const newTab = () => p3.evaluate(() => {
    const a = (window as any).__awsab;
    a.newTab();
    a.editor.view = { x: 0, y: 0, zoom: 1 };
    a.editor.render();
  });

  await step('Visio: export a diagram, open the file again, add more of a shape from it, save and reopen', async () => {
    await newTab();
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const from = a.addShape('diamond', 150, 150);
      a.addShape('cylinder', 450, 150);
      const to = a.addItem('aws/service/aws-lambda', 450, 380);
      a.diagram.edges.push({ id: 'v1', from, to, label: 'invokes' });
      a.commit();
    });
    const before = await counts();
    await p3.click('[data-act="export-menu"]');
    const [download] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="export-vsdx"]')]);
    assert(download.suggestedFilename().endsWith('.vsdx'), download.suggestedFilename());
    await download.saveAs(visioFile);
    const parts = readZip(new Uint8Array(readFileSync(visioFile))).map((e) => e.path);
    assert(parts.includes('visio/pages/page1.xml') && parts.includes('visio/media/image1.png'), `parts: ${parts.join(' ')}`);
    await p3.setInputFiles('#open-file', visioFile);
    await closeReport();
    const after = await counts();
    assert(after.nodes === before.nodes && after.edges === before.edges, `${JSON.stringify(after)} not ${JSON.stringify(before)}`);
    assert(after.fileShapes === 2, `${after.fileShapes} file shapes`);
    await p3.click('[data-tab="shapes"]');
    assert((await p3.locator('#grid h4').first().textContent()) === 'From this file', 'no From this file group');
    const own = p3.locator('#grid .tile[data-item^="draw:file:"]');
    assert(await own.count() === 2, `${await own.count()} tiles from the file`);
    await own.first().click();
    const added = await p3.evaluate(() => (window as any).__awsab.diagram.nodes.at(-1));
    assert(added.box.shape.startsWith('file:') && await p3.locator(`#canvas .node[data-id="${added.id}"] path.shape`).count() > 0, `added: ${JSON.stringify(added)}`);
    const [saved] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="save"]')]);
    const file = join(OUT, 'e2e-visio.awsarch.json');
    await saved.saveAs(file);
    await newTab();
    assert(await own.count() === 0, 'another diagram lists these shapes');
    await p3.setInputFiles('#open-file', file);
    await p3.waitForFunction((n: number) => (window as any).__awsab.diagram.nodes.length === n, before.nodes + 1);
    assert((await counts()).fileShapes === 2 && await own.count() === 2, 'file shapes were not kept');
    return `${before.nodes} shapes and ${before.edges} line round-tripped; 2 shapes offered from the file`;
  });

  await step('Visio: a stencil adds shapes in one undo step, old files are explained, a locked diagram refuses', async () => {
    await newTab();
    const vssx = { name: 'team.vssx', mimeType: 'application/octet-stream', buffer: Buffer.from(stencil()) };
    await p3.click('[data-tab="all"]');
    await p3.setInputFiles('#open-file', vssx);
    await p3.waitForFunction(() => Object.keys((window as any).__awsab.diagram.fileShapes ?? {}).length === 2);
    assert(await p3.locator('[data-tab="shapes"]').getAttribute('aria-selected') === 'true', 'Shapes tab not shown');
    assert(await p3.locator('#grid .tile[data-item^="draw:file:"]').count() === 2, 'stencil shapes not listed');
    assert((await p3.locator('#status').textContent())!.includes('Added 2 shapes'), 'no message');
    await p3.keyboard.press('Control+z');
    assert((await counts()).fileShapes === 0 && await p3.locator('#grid .tile[data-item^="draw:file:"]').count() === 0, 'one undo did not remove them');
    const message = new Promise<string>((resolve) => p3.once('dialog', (d: any) => (resolve(d.message()), void d.accept())));
    await p3.setInputFiles('#open-file', { name: 'old.vsd', mimeType: 'application/octet-stream', buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) });
    assert((await message).includes('older Visio format'), await message);
    await p3.click('[data-act="password"]');
    await p3.fill('#pw-new', 'Tra-2026!');
    await p3.fill('#pw-again', 'Tra-2026!');
    await p3.click('#password-dialog [type="submit"]');
    await p3.waitForFunction(() => !!(window as any).__awsab.diagram.protection);
    await p3.click('[data-act="password"]');
    await p3.click('#password-dialog [data-lock]');
    await p3.waitForFunction(() => (window as any).__awsab.readOnly === true);
    const refused = new Promise<string>((resolve) => p3.once('dialog', (d: any) => (resolve(d.message()), void d.accept())));
    await p3.setInputFiles('#open-file', vssx);
    assert((await refused).includes('view-only'), await refused);
    assert((await counts()).fileShapes === 0, 'a locked diagram changed');
  });

  await step('add-on folder: text in a picture is read over plain http, from assets/TAD/ only and only when asked', async () => {
    const PAGE = '/sites/x/TAD.aspx';
    const FOLDER = '/sites/x/assets/TAD/';
    const html = readFileSync(join(ROOT, 'dist', 'AWS-Architecture-Builder.html'));
    let folder: 'ok' | 'absent' | 'error-page' | 'tampered' = 'ok';
    const served: string[] = [];
    const server = createServer((req, res) => {
      served.push(req.url!);
      const name = req.url!.startsWith(FOLDER) ? req.url!.slice(FOLDER.length) : '';
      if (req.url === PAGE) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=windows-1252' });
        res.end(html);
      } else if (/^[\w-]+\.bin$/.test(name) && (folder === 'ok' || folder === 'tampered')) {
        const body = readFileSync(join(ROOT, 'dist', 'assets', 'TAD', name));
        if (folder === 'tampered' && name === 'eng-data.bin') body[body.length >> 1] ^= 1;
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(body);
      } else {
        // SharePoint's answer for a missing file is a web page, not always with an error status.
        res.writeHead(folder === 'error-page' ? 200 : 404, { 'Content-Type': 'text/html' });
        res.end('<!DOCTYPE html><html><body>The file could not be found.</body></html>');
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const origin = `http://sharepoint.test:${(server.address() as { port: number }).port}`;
    const sp = await chromium.launch({ args: [`--host-resolver-rules=MAP sharepoint.test 127.0.0.1`, '--no-proxy-server'] });
    const open = async () => {
      const pg = await (await sp.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
      const problems: string[] = [];
      const requests: string[] = [];
      pg.on('pageerror', (e: Error) => problems.push(e.message));
      pg.on('console', (m: any) => m.type() === 'error' && problems.push(m.text()));
      pg.on('request', (r: any) => requests.push(r.url()));
      await pg.addInitScript(() => {
        (window as any).__csp = [];
        document.addEventListener('securitypolicyviolation', (e) => (window as any).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
      });
      await pg.goto(`${origin}${PAGE}`);
      await pg.waitForSelector('.tile');
      return { pg, problems, requests };
    };
    /** A picture with known words; returns what was read, or the message it was refused with. */
    const read = (pg: any, asBlob = false) =>
      pg.evaluate(async (asBlob: boolean) => {
        const c = document.createElement('canvas');
        c.width = 800;
        c.height = 300;
        const g = c.getContext('2d')!;
        // As a PNG, the background stays transparent, which counts as white.
        if (!asBlob) {
          g.fillStyle = '#fff';
          g.fillRect(0, 0, c.width, c.height);
        }
        g.fillStyle = '#000';
        g.font = '48px Arial, sans-serif';
        g.fillText('Hello Visio 123', 60, 110);
        g.font = '18px Arial, sans-serif';
        g.fillText('Private subnet', 400, 230);
        const picture = asBlob ? await new Promise<Blob>((r) => c.toBlob((b) => r(b!))) : g.getImageData(0, 0, c.width, c.height);
        const stages: string[] = [];
        const start = performance.now();
        try {
          const lines = await (window as any).__awsab.ocr(picture, { onProgress: (p: any) => stages.push(p.status) });
          return { lines, stages: [...new Set(stages)], ms: Math.round(performance.now() - start), error: '' };
        } catch (e) {
          return { lines: [], stages, ms: 0, error: (e as Error).message };
        }
      }, asBlob);
    const stateLine = async (pg: any) => {
      await pg.click('[data-act="shortcuts"]');
      const line = pg.locator('#shortcuts-dialog [data-addon-state]');
      const text = (await line.isVisible()) ? await line.textContent() : '';
      await pg.click('#shortcuts-dialog .btns [data-x]');
      return text as string;
    };
    try {
      const { pg, problems, requests } = await open();
      await pg.click('.tile');
      assert(await stateLine(pg) === '', 'the folder is mentioned before anything asked for it');
      assert(served.join() === PAGE && requests.join() === `${origin}${PAGE}`, `requests before OCR: ${served.join()} ${requests.join()}`);
      const first = await read(pg);
      assert(!first.error, first.error);
      const words = first.lines.flatMap((l: any) => l.words);
      const at = (text: string, x: number, y: number) => {
        const w = words.find((w: any) => w.text === text);
        assert(w, `"${text}" not read: ${words.map((w: any) => w.text).join(' ')}`);
        assert(Math.abs(w.x - x) < 12 && Math.abs(w.y + w.h - y) < 12 && w.confidence > 60, `"${text}" box ${w.x},${w.y} ${w.w}x${w.h} conf ${w.confidence}`);
      };
      at('Hello', 62, 110);
      at('Private', 400, 230);
      assert(first.lines.map((l: any) => l.text).join(' / ') === 'Hello Visio 123 / Private subnet', first.lines.map((l: any) => l.text).join(' / '));
      assert(['loading', 'starting', 'reading'].every((s) => first.stages.includes(s)), `progress: ${first.stages}`);
      assert(await stateLine(pg) === 'Add-on folder (assets/TAD): found.', 'folder state not shown');
      const again = await read(pg, true);
      assert(again.lines.map((l: any) => l.text).join(' / ') === 'Hello Visio 123 / Private subnet', `from a PNG: ${again.error || again.lines.map((l: any) => l.text)}`);
      const cancelled = await pg.evaluate(async () => {
        const abort = new AbortController();
        const blank = new ImageData(1600, 1200);
        return (window as any).__awsab.ocr(blank, { signal: abort.signal, onProgress: (p: any) => p.status === 'starting' && abort.abort() }).then(() => 'finished', (e: Error) => e.name);
      });
      assert(cancelled === 'AbortError', `cancel: ${cancelled}`);
      const elsewhere = [...requests.filter((u) => !u.startsWith('blob:') && u !== `${origin}${PAGE}` && !u.startsWith(`${origin}${FOLDER}`)), ...served.filter((u) => u !== PAGE && !u.startsWith(FOLDER))];
      assert(elsewhere.length === 0, `requests outside the folder: ${elsewhere.join(' ')}`);
      const violations = await pg.evaluate(() => (window as any).__csp);
      assert(violations.length === 0 && problems.length === 0, `CSP or errors: ${[...violations, ...problems].join(' | ')}`);
      const files = served.filter((u) => u.startsWith(FOLDER)).map((u) => u.slice(FOLDER.length));

      // A converted picture: the text read in it lands on the items it belongs to.
      const got = await convert(pg, 'truth.png', truthPng);
      assert(got.report.includes('Text was read'), got.report);
      const like = (a: string, b: string) => {
        const [x, y] = [a.toLowerCase(), b.toLowerCase()];
        let i = 0;
        while (i < x.length && x[i] === y[i]) i++;
        return x === y || [x.slice(i + 1) === y.slice(i + 1), x.slice(i + 1) === y.slice(i), x.slice(i) === y.slice(i + 1)].some(Boolean);
      };
      for (const [item, label] of [['amazon-ec2', 'Web server'], ['aws-lambda', 'Order handler'], ['amazon-rds', 'Orders database'], ['rect', 'Approval step'], ['group', 'Production VPC']]) {
        assert(like(got.labels[item] ?? '', label), `${item}: "${got.labels[item]}" instead of "${label}" (${JSON.stringify(got.labels)})`);
      }
      assert(problems.length === 0, problems.join(' | '));

      const refused: string[] = [];
      for (const [mode, expected, state] of [
        ['absent', 'The add-on folder (assets/TAD) was not found', 'not found'],
        ['error-page', 'The add-on folder (assets/TAD) was not found', 'not found'],
        ['tampered', 'The add-on folder holds different files than this version of the page expects. Upload the assets folder that came with this TAD.aspx.', 'do not match'],
      ] as const) {
        folder = mode;
        const other = await open();
        const got = await read(other.pg);
        assert(got.error.startsWith(expected), `${mode}: ${got.error || 'was read'}`);
        assert((await stateLine(other.pg)).includes(state), `${mode}: state line`);
        await other.pg.click('.tile');
        assert(await other.pg.evaluate(() => (window as any).__awsab.diagram.nodes.length) > 0, `${mode}: the app stopped working`);
        assert(await other.pg.evaluate(() => (window as any).__csp.length) === 0, `${mode}: CSP violation`);
        refused.push(mode);
      }
      return `read in ${first.ms} ms (second picture ${again.ms} ms) from ${files.join(', ')}; refused cleanly: ${refused.join(', ')}`;
    } finally {
      await sp.close();
      server.close();
    }
  });

  await step('add-on folder: a page opened from disk says it was not found', async () => {
    const message = await page.evaluate(() => (window as any).__awsab.ocr(new ImageData(20, 20)).then(() => '', (e: Error) => e.message));
    assert(message.startsWith('The add-on folder (assets/TAD) was not found'), message || 'no error');
    return message;
  });

  await step('line style: colour, thickness, dots, several lines, the style of new lines, saved and exported', async () => {
    await newTab();
    await p3.evaluate(() => {
      const a = (window as any).__awsab;
      const box = (id: string, x: number, y: number) => ({ id, type: 'box', x, y, w: 80, h: 48, label: id, parentId: null,
        box: { shape: 'rect', fill: '#FFFFFF', stroke: '#545B64', dash: '', fontColor: '#232F3E', fontSize: 12 } });
      a.newLineStyle = undefined;
      a.diagram.nodes.push(box('a', 60, 60), box('b', 320, 60), box('c', 60, 220), box('d', 320, 220));
      a.diagram.edges.push({ id: 'one', from: 'a', to: 'b' }, { id: 'two', from: 'c', to: 'd' });
      a.commit();
    });
    const select = (...ids: string[]) => p3.evaluate((ids: string[]) => {
      const a = (window as any).__awsab;
      a.selection = new Set(ids);
      a.selectionChanged();
    }, ids);
    const edges = () => p3.evaluate(() => (window as any).__awsab.diagram.edges);
    const drawn = (id: string) => p3.locator(`#canvas [data-edge="${id}"]`).evaluate((g: any) => {
      const l = [...g.querySelectorAll('polyline')].at(-1);
      return { stroke: l.getAttribute('stroke'), width: l.getAttribute('stroke-width'), dashes: l.getAttribute('stroke-dasharray'),
        heads: [...g.querySelectorAll('.arrowhead')].map((h: any) => h.getAttribute('fill')) };
    });
    const undo = async () => {
      await p3.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await p3.keyboard.press('Control+z');
    };

    await select('one');
    await p3.click('.linestyle [data-linecolor="#D13212"]');
    assert((await drawn('one')).stroke === '#D13212', 'swatch colour not drawn');
    await p3.locator('#p-lcolor').fill('#12ab34');
    await p3.selectOption('#p-lwidth', '4');
    let look = await drawn('one');
    assert(look.stroke === '#12AB34' && look.width === '4' && look.heads.join() === '#12AB34', `styled: ${JSON.stringify(look)}`);
    // One change, one undo step.
    await undo();
    look = await drawn('one');
    assert(look.stroke === '#12AB34' && look.width !== '4', `undo of thickness: ${JSON.stringify(look)}`);
    await undo();
    assert((await drawn('one')).stroke === '#D13212', 'undo of the custom colour');
    await undo();
    assert(!(await edges())[0].color, 'undo of the swatch');
    for (let i = 0; i < 3; i++) await p3.keyboard.press('Control+y');
    await select('one');
    await p3.selectOption('#p-ldash', 'dotted');
    look = await drawn('one');
    assert(look.width === '4' && look.dashes === '4 6', `dotted: ${JSON.stringify(look)}`);

    await select('one', 'two');
    assert((await p3.locator('.props h3').textContent()) === '2 lines selected', 'title for two lines');
    assert(await p3.locator('#p-lwidth').inputValue() === 'mixed' && await p3.locator('#p-ldash').inputValue() === 'mixed', 'not mixed');
    assert((await p3.locator('.linestyle .flabel').textContent())!.includes('Mixed'), 'colour not shown as mixed');
    await p3.selectOption('#p-lwidth', '3');
    assert((await edges()).every((e: any) => e.width === 3), 'both lines did not change');
    await undo();
    assert((await edges()).map((e: any) => e.width).join() === '4,', 'one undo did not restore both');
    await p3.keyboard.press('Control+y');
    // Shapes selected along with the lines do not hide the controls.
    await select('a', 'b', 'one', 'two');
    await p3.click('.linestyle [data-linecolor="#8C4FFF"]');
    assert((await edges()).every((e: any) => e.color === '#8C4FFF'), 'lines selected with shapes did not change');

    // A line drawn by hand takes the style of the line styled last (the second one).
    const drag = async () => {
      await select('b');
      const dot = (await p3.locator('#canvas [data-handle="connect"][data-side="bottom"]').boundingBox())!;
      const to = (await p3.locator('#canvas [data-id="d"] rect').boundingBox())!;
      await p3.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
      await p3.mouse.down();
      await p3.mouse.move(to.x + to.width / 2, to.y + 3, { steps: 8 });
      await p3.mouse.up();
      return (await edges()).at(-1);
    };
    let added = await drag();
    assert(added.color === '#8C4FFF' && added.width === 3 && !added.dashed, `new line: ${JSON.stringify(added)}`);
    await undo();
    await select();
    assert((await p3.locator('.props .newline').textContent())!.includes('3 thick'), 'no hint of the current default');
    await p3.click('#p-newline-reset');
    assert(await p3.locator('.props .newline').count() === 0, 'hint stayed after Reset');
    added = await drag();
    assert(!added.color && !added.width && added.from === 'b', `after Reset: ${JSON.stringify(added)}`);
    await select(added.id);
    await p3.click('.linestyle button.small[data-linecolor=""]');
    assert(await p3.evaluate(() => (window as any).__awsab.newLineStyle === undefined), 'a plain line should leave no default');

    await p3.click('[data-act="export-menu"]');
    const [svg] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="export-svg"]')]);
    const out = readFileSync(await svg.path(), 'utf8');
    assert(out.includes('stroke="#8C4FFF" stroke-width="3"') && /class="arrowhead"[^>]*fill="#8C4FFF"/.test(out), 'style missing from SVG export');
    const before = JSON.stringify(await edges());
    const [saved] = await Promise.all([p3.waitForEvent('download'), p3.click('[data-act="save"]')]);
    const file = { name: 'line-style.awsarch.json', mimeType: 'application/json', buffer: readFileSync(await saved.path()) };
    await newTab();
    await p3.setInputFiles('#open-file', file);
    await p3.waitForFunction(() => (window as any).__awsab.diagram.edges.length === 3);
    // Reopening may list a line's fields in another order.
    const plain = (json: string) => JSON.stringify(JSON.parse(json).map((e: any) => Object.entries(e).sort()));
    assert(plain(JSON.stringify(await edges())) === plain(before), `after reopening: ${JSON.stringify(await edges())}`);
    const opened = JSON.stringify(await edges());

    await p3.click('[data-act="password"]');
    await p3.fill('#pw-new', 'Tra-2026!');
    await p3.fill('#pw-again', 'Tra-2026!');
    await p3.click('#password-dialog [type="submit"]');
    await p3.waitForFunction(() => !!(window as any).__awsab.diagram.protection);
    await p3.click('[data-act="password"]');
    await p3.click('#password-dialog [data-lock]');
    await p3.waitForFunction(() => (window as any).__awsab.readOnly === true);
    for (const ids of [['one'], ['one', 'two']]) {
      await select(...ids);
      const open = await p3.locator('.linestyle').locator('button:not([disabled]), input:not([disabled]), select:not([disabled])').count();
      assert(open === 0 && await p3.locator('.linestyle select').count() === 3, 'a locked diagram offers line style controls');
    }
    assert(JSON.stringify(await edges()) === opened, 'a locked diagram changed');
  });

  await step('flat drawing: bold labels of several lines are read into their boxes; without the add-on the picture stays at full strength', async () => {
    const PAGE = '/sites/x/TAD.aspx';
    const FOLDER = '/sites/x/assets/TAD/';
    const html = readFileSync(join(ROOT, 'dist', 'AWS-Architecture-Builder.html'));
    let folder = true;
    const server = createServer((req, res) => {
      const name = req.url!.startsWith(FOLDER) ? req.url!.slice(FOLDER.length) : '';
      if (req.url === PAGE) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=windows-1252' });
        res.end(html);
      } else if (folder && /^[\w-]+\.bin$/.test(name)) {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(readFileSync(join(ROOT, 'dist', 'assets', 'TAD', name)));
      } else {
        res.writeHead(404, { 'Content-Type': 'text/html' });
        res.end('<!DOCTYPE html><html><body>The file could not be found.</body></html>');
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const sp = await chromium.launch({ args: [`--host-resolver-rules=MAP sharepoint.test 127.0.0.1`, '--no-proxy-server'] });
    const labels = [['Order intake', 'and checks'], ['Billing worker', '(nightly run)'], ['Report builder', 'for finance'], ['Archive store', 'seven years']];
    const convert = async () => {
      const pg = await (await sp.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
      const problems: string[] = [];
      pg.on('pageerror', (e: Error) => problems.push(e.message));
      await pg.goto(`http://sharepoint.test:${(server.address() as { port: number }).port}${PAGE}`);
      await pg.waitForSelector('.tile');
      const url: string = await pg.evaluate((labels: string[][]) => {
        const c = document.createElement('canvas');
        c.width = 900;
        c.height = 420;
        const g = c.getContext('2d')!;
        const panel = (x: number, y: number, w: number, h: number, fill: string) => {
          g.fillStyle = '#c4c8cc';
          g.fillRect(x, y, w, h);
          g.fillStyle = fill;
          g.fillRect(x + 1, y + 1, w - 2, h - 2);
        };
        const text = (t: string, x: number, y: number) => {
          g.fillStyle = '#111111';
          g.font = 'bold 13px Arial, sans-serif';
          g.textAlign = 'center';
          g.fillText(t, x, y);
        };
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, c.width, c.height);
        panel(30, 20, 840, 370, '#fefee4');
        text('Back office services', 450, 40);
        labels.forEach((rows, i) => {
          const x = 90 + (i % 2) * 480, y = 80 + Math.floor(i / 2) * 180;
          panel(x, y, 240, 90, '#e2f3fd');
          rows.forEach((row, k) => text(row, x + 120, y + 40 + k * 18));
        });
        // A dotted connector with a head, between the upper two.
        g.fillStyle = '#2b5d75';
        for (let x = 332; x < 556; x += 4) g.fillRect(x, 124, 2, 2);
        g.beginPath();
        g.moveTo(570, 125);
        g.lineTo(558, 119);
        g.lineTo(558, 131);
        g.fill();
        return c.toDataURL('image/png');
      }, labels);
      await pg.click('.tile');
      await pg.setInputFiles('#open-file', { name: 'flat.png', mimeType: 'image/png', buffer: Buffer.from(url.split(',')[1], 'base64') });
      await pg.click('#import-png [data-convert]');
      await pg.getByRole('button', { name: 'Open editable diagram' }).waitFor({ timeout: 60000 });
      const report: string = (await pg.textContent('#import-png .image-result')) ?? '';
      await pg.getByRole('button', { name: 'Open editable diagram' }).click();
      await pg.waitForFunction(() => (window as any).__awsab.diagram.nodes.some((n: any) => n.type === 'image'));
      const d = await pg.evaluate(() => (window as any).__awsab.diagram);
      assert(problems.length === 0, problems.join(' | '));
      return { d, report };
    };
    /** Letters that would have to change to turn one label into the other. */
    const apart = (a: string, b: string) => {
      let row = Array.from({ length: b.length + 1 }, (_, j) => j);
      for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
        row = next;
      }
      return row[b.length];
    };
    try {
      const { d } = await convert();
      const found: string[] = d.nodes.filter((n: any) => n.type === 'box' && n.box.stroke !== 'none').map((n: any) => n.label);
      assert(found.length === 4, `boxes: ${JSON.stringify(found)}`);
      for (const rows of labels) assert(found.some((l) => apart(l, rows.join('\n')) <= 1), `"${rows.join(' / ')}" not read: ${JSON.stringify(found)}`);
      const group = d.nodes.find((n: any) => n.type === 'group');
      assert(group && apart(group.label, 'Back office services') <= 1, `title: ${group?.label}`);
      assert(d.edges.length === 1 && d.edges[0].dash === 'dotted' && !!d.edges[0].from && !!d.edges[0].to, JSON.stringify(d.edges));
      assert(d.nodes.find((n: any) => n.type === 'image').opacity < 1, 'the picture is not faded');

      folder = false;
      const unread = await convert();
      assert(unread.report.includes('full strength') && !unread.report.includes('faded'), unread.report);
      const image = unread.d.nodes.find((n: any) => n.type === 'image');
      assert(image.opacity === 1, `opacity ${image.opacity}`);
      assert(unread.d.edges.length === 1 && unread.d.nodes.length === 6, `nodes ${unread.d.nodes.length} edges ${unread.d.edges.length}`);
    } finally {
      await sp.close();
      server.close();
    }
  });

  /**
   * Pastes into the focused element what Office puts on the clipboard: its pictures, plus HTML and plain
   * text of the same selection. Returns whether the page took the paste.
   */
  const paste = (pictures: Array<{ type: string; base64?: string; size?: number }>, text = 'Slide 3'): Promise<boolean> =>
    p3.evaluate(([pictures, text]: [Array<{ type: string; base64?: string; size?: number }>, string]) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      data.setData('text/html', '<html><body><!--StartFragment--><img src="file:///clip.png"><!--EndFragment--></body></html>');
      for (const p of pictures) {
        const bytes = p.base64 ? Uint8Array.from(atob(p.base64), (c) => c.charCodeAt(0)) : new Uint8Array(p.size ?? 0);
        data.items.add(new File([bytes], 'image', { type: p.type }));
      }
      const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
      (document.activeElement ?? document.body).dispatchEvent(event);
      return event.defaultPrevented;
    }, [pictures, text]);
  /** A picture drawn on a canvas in the page, as base64. */
  const clipPicture = (type: string, width: number, height: number): Promise<string> =>
    p3.evaluate(([type, width, height]: [string, number, number]) => {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, width, height);
      g.strokeStyle = '#232f3e';
      g.lineWidth = 3;
      g.strokeRect(20, 20, width - 40, height - 40);
      return c.toDataURL(type).split(',')[1];
    }, [type, width, height]);
  const tabs = () => p3.evaluate(() => {
    const a = (window as any).__awsab;
    return JSON.stringify([a.docs.length, a.tabId, a.diagram]);
  });
  const placePasted = async () => {
    await p3.click('#import-png [data-place]');
    await closeReport();
    return p3.evaluate(() => {
      const a = (window as any).__awsab;
      return { name: a.diagram.name, saveAs: a.saveName(), nodes: a.diagram.nodes.map((n: any) => [n.type, n.w, n.h, n.label]), mime: Object.values(a.diagram.embeddedIcons).map((i: any) => i.mime).join() };
    });
  };

  await step('paste a picture: the same dialog and results as opening a picture file', async () => {
    await p3.bringToFront();
    await newTab();
    await p3.locator('#canvas').focus();
    const png = await clipPicture('image/png', 320, 180);
    const before = await tabs();
    assert(await paste([{ type: 'image/jpeg', base64: await clipPicture('image/jpeg', 50, 50) }, { type: 'image/png', base64: png }]), 'the paste was not taken');
    await p3.locator('#import-png[open]').waitFor();
    assert(((await p3.textContent('#import-png')) ?? '').includes('Pasted picture.png'), 'the dialog does not name the pasted picture');
    // A second paste while the dialog is open is left alone.
    assert(!(await paste([{ type: 'image/png', base64: png }])), 'a paste over a dialog was taken');
    await p3.click('#import-png [data-cancel]');
    assert(await tabs() === before, 'cancel changed something');
    await paste([{ type: 'image/png', base64: png }]);
    const r = await placePasted();
    assert(r.name === 'Pasted picture' && r.saveAs === 'Pasted picture.awsarch.json' && JSON.stringify(r.nodes) === JSON.stringify([['image', 320, 180, 'Pasted picture.png']]), JSON.stringify(r));
    return JSON.stringify(r.nodes);
  });

  await step('paste a picture: a drawn diagram converts as it does from a file', async () => {
    await newTab();
    await paste([{ type: 'image/png', base64: truthPng.toString('base64') }]);
    await p3.click('#import-png [data-convert]');
    await p3.getByRole('button', { name: 'Open editable diagram' }).click({ timeout: 60000 });
    await p3.waitForFunction(() => (window as any).__awsab.diagram.nodes.some((n: any) => n.type === 'image'));
    const r = await p3.evaluate(() => {
      const a = (window as any).__awsab;
      return { saveAs: a.saveName(), icons: a.diagram.nodes.filter((n: any) => n.type === 'icon').map((n: any) => n.iconRef.split('/').pop()).sort().join(), edges: a.diagram.edges.length };
    });
    assert(r.saveAs === 'Pasted picture.awsarch.json' && r.icons === ICONS.join() && r.edges === EDGES.length, JSON.stringify(r));
    return `${r.edges} lines`;
  });

  await step('paste a picture: BMP, GIF and WebP are taken in as PNG; broken and huge ones fail as files do', async () => {
    // Chromium's canvas writes no BMP or GIF, so these are written here: a white 2x2 bitmap and a 1x1 GIF.
    const bmp = Buffer.alloc(70, 0xff);
    bmp.fill(0, 0, 54);
    bmp.write('BM');
    bmp.writeUInt32LE(70, 2);
    bmp.writeUInt32LE(54, 10);
    bmp.writeUInt32LE(40, 14);
    bmp.writeInt32LE(2, 18);
    bmp.writeInt32LE(2, 22);
    bmp.writeUInt16LE(1, 26);
    bmp.writeUInt16LE(24, 28);
    const gif = 'R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=';
    for (const [type, base64] of [['image/bmp', bmp.toString('base64')], ['image/gif', gif], ['image/webp', await clipPicture('image/webp', 120, 90)]]) {
      await newTab();
      await paste([{ type, base64 }]);
      const r = await placePasted();
      assert(r.name === 'Pasted picture' && r.mime === 'image/png' && r.nodes.length === 1, `${type}: ${JSON.stringify(r)}`);
    }
    // The same bitmap chosen as a file.
    await newTab();
    await p3.setInputFiles('#open-file', { name: 'scan.bmp', mimeType: 'image/bmp', buffer: bmp });
    await p3.click('#import-png [data-place]');
    await closeReport();
    for (const [picture, message] of [
      [{ type: 'image/png', base64: Buffer.from('not a picture').toString('base64') }, 'Not a diagram file'],
      [{ type: 'image/bmp', base64: Buffer.from('BM but broken').toString('base64') }, 'Not a diagram file'],
      [{ type: 'image/png', size: 64 * 1024 * 1024 + 1 }, 'File too large (over 64 MB)'],
    ] as const) {
      const before = await tabs();
      // Accepted as it appears: an open alert would hold up the call that pastes.
      const alerted: Promise<string> = p3.waitForEvent('dialog').then(async (d: any) => {
        const message = d.message();
        await d.accept();
        return message;
      });
      await paste([picture]);
      const said = await alerted;
      assert(said.startsWith('Could not open Pasted picture.') && said.includes(message), said);
      assert(await tabs() === before, 'a failed paste changed something');
    }
  });

  await step('paste: text fields, plain text and diagram JSON behave as before', async () => {
    await newTab();
    const png = await clipPicture('image/png', 60, 60);
    const before = await tabs();
    await p3.locator('#diagram-name').focus();
    assert(!(await paste([{ type: 'image/png', base64: png }])), 'a paste in a text field was taken');
    await p3.locator('#canvas').focus();
    assert(!(await paste([], 'just some words')) && !(await paste([], '{"not": "a diagram"}')), 'plain text was taken');
    assert(await tabs() === before && !(await p3.locator('#import-png[open]').count()), 'something changed');
    // Diagram JSON wins over a picture offered beside it.
    const json = JSON.stringify({ format: 'aws-architecture-builder', version: 1, name: 'copied', nodes: [{ id: 'x', type: 'icon', iconRef: 'aws/service/aws-lambda', x: 0, y: 0, w: 64, h: 64, label: 'Pasted item' }], edges: [] });
    assert(await paste([{ type: 'image/png', base64: png }], json), 'items were not pasted');
    const nodes = await p3.evaluate(() => (window as any).__awsab.diagram.nodes.map((n: any) => n.label));
    assert(nodes.join() === 'Pasted item' && !(await p3.locator('#import-png[open]').count()), nodes.join());
  });

  await step('paste a picture over a view-only diagram: it opens in another tab and the locked one is unchanged', async () => {
    // Also an empty locked diagram with no history, as after a reload: it must not be taken for a blank tab.
    for (const empty of [false, true]) {
      await newTab();
      if (!empty) await p3.evaluate(() => (window as any).__awsab.addItem('aws/service/aws-lambda', 100, 100));
      await p3.click('[data-act="password"]');
      await p3.fill('#pw-new', 'Tra-2026!');
      await p3.fill('#pw-again', 'Tra-2026!');
      await p3.click('#password-dialog [type="submit"]');
      await p3.waitForFunction(() => !!(window as any).__awsab.diagram.protection);
      await p3.click('[data-act="password"]');
      await p3.click('#password-dialog [data-lock]');
      await p3.waitForFunction(() => (window as any).__awsab.readOnly === true);
      const locked = await p3.evaluate((empty: boolean) => {
        const a = (window as any).__awsab;
        if (empty) a.undoStack.length = 0;
        return { id: a.tabId, diagram: JSON.stringify(a.diagram), count: a.docs.length };
      }, empty);
      await p3.locator('#canvas').focus();
      assert(await paste([{ type: 'image/png', base64: await clipPicture('image/png', 80, 60) }]), 'the paste was not taken');
      await placePasted();
      const after = await p3.evaluate((id: string) => {
        const a = (window as any).__awsab;
        return { id: a.tabId, diagram: JSON.stringify(a.docs.find((d: any) => d.id === id)?.diagram), count: a.docs.length };
      }, locked.id);
      assert(after.id !== locked.id && after.count === locked.count + 1 && after.diagram === locked.diagram, `empty ${empty}: the locked diagram changed or was replaced`);
    }
  });

  await p3ctx.close();

  await step('SharePoint-style hosting: an .aspx page over plain http with a Windows-1252 header', async () => {
    // SharePoint 2010 serves a page renamed to .aspx through ASP.NET, over http, often declaring the
    // server's code page. The app must still start, show its text correctly and run its scripts
    // (their CSP hashes break if a single character is decoded differently).
    const body = readFileSync(join(ROOT, 'dist', 'AWS-Architecture-Builder.html'));
    assert(body.every((b) => b < 128), 'the page is not pure ASCII');
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=windows-1252' });
      res.end(body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    const sp = await chromium.launch({ args: [`--host-resolver-rules=MAP sharepoint.test 127.0.0.1`, '--no-proxy-server'] });
    try {
      const ctx = await sp.newContext({ viewport: { width: 1400, height: 900 } });
      const pg = await ctx.newPage();
      const spErrors: string[] = [];
      pg.on('pageerror', (e: Error) => spErrors.push(e.message));
      pg.on('console', (m: any) => m.type() === 'error' && spErrors.push(m.text()));
      await pg.goto(`http://sharepoint.test:${port}/sites/team/Shared%20Documents/TAD.aspx`);
      await pg.waitForSelector('.tile');
      const env = await pg.evaluate(() => ({ secure: isSecureContext, subtle: !!crypto.subtle, status: document.querySelector('#status')!.textContent, charset: document.characterSet }));
      assert(env.status!.includes(' \u00b7 '), `text garbled: ${env.status}`);
      // Plain http: no Web Crypto, so the edit password uses the built-in fallback.
      await pg.click('.tile');
      await pg.click('[data-act="password"]');
      await pg.fill('#pw-new', 'share-2010');
      await pg.fill('#pw-again', 'share-2010');
      await pg.click('#password-dialog [type="submit"]');
      await pg.waitForFunction(() => !!(window as any).__awsab.diagram.protection);
      await pg.click('[data-act="password"]');
      await pg.click('#password-dialog [data-lock]');
      await pg.click('[data-act="unlock"]');
      await pg.fill('#pw-unlock', 'share-2010');
      await pg.click('#password-dialog [type="submit"]');
      await pg.waitForFunction(() => (window as any).__awsab.readOnly === false, null, { timeout: 15000 });
      const lock = await pg.locator('[data-act="unlock"]').textContent();
      assert(lock!.includes('\u{1f512}'), `lock symbol garbled: ${lock}`);
      // No Web Locks over plain http: a note in localStorage decides which window autosaves.
      assert(await pg.evaluate(() => !('locks' in navigator) || !isSecureContext), 'Web Locks are available here');
      await pg.waitForSelector('#status[data-owner="true"]');
      const second = await ctx.newPage();
      second.on('pageerror', (e: Error) => spErrors.push(e.message));
      second.on('console', (m: any) => m.type() === 'error' && spErrors.push(m.text()));
      await second.goto(pg.url());
      await second.waitForSelector('#status[data-owner="false"]');
      assert((await second.locator('#status').textContent())!.includes('not autosaved'), 'no notice in the second window');
      await second.waitForTimeout(7000);
      assert(await second.locator('#status[data-owner="false"]').count() === 1 && await pg.locator('#status[data-owner="true"]').count() === 1, 'ownership moved while the first window was open');
      const closed = Date.now();
      await pg.close();
      await second.waitForSelector('#status[data-owner="true"]', { timeout: 12000 });
      const takeover = Date.now() - closed;
      // A reload hands over to itself at once, without waiting for the note to go stale.
      await second.reload();
      await second.waitForSelector('#status[data-owner="true"]', { timeout: 3000 });
      assert(spErrors.length === 0, `errors: ${spErrors.join(' | ')}`);
      return `started as ${env.charset} over http (secure context: ${env.secure}, Web Crypto: ${env.subtle}); text intact; password set, locked and unlocked; second window waited, took over ${takeover} ms after the first closed`;
    } finally {
      await sp.close();
      server.close();
    }
  });

  await step('no network requests and no page errors', async () => {
    assert(external.length === 0, `requests: ${external.join(', ')}`);
    assert(errors.length === 0, `errors: ${errors.join(' | ')}`);
  });

  await browser.close();
  writeFileSync(join(OUT, 'e2e-results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} end-to-end checks passed`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
