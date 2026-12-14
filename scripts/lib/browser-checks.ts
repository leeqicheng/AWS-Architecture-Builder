/**
 * Browser-side checks run against the BUILT standalone application
 * (dist/AWS-Architecture-Builder.html) with networking disabled.
 *
 * For every catalogue item: drag it from its library tile onto the canvas
 * (real dragstart -> dragover -> drop events through the app's own handlers),
 * then verify that every canvas image decodes and paints non-transparent
 * pixels, then export the whole diagram as SVG / JSON / HTML and verify the
 * exports are self-contained and render.
 */
import { pathToFileURL } from 'node:url';
import { loadPlaywright } from './playwright.ts';

export interface BrowserCheckResult {
  url: string;
  networkRequests: string[];
  consoleErrors: string[];
  catalogue: { tab: string; tiles: number }[];
  dragged: { attempted: number; succeeded: number; failed: string[] };
  render: { checked: number; failed: Array<{ ref: string; reason: string }> };
  renderedRefs: string[];
  exportSvg: { bytes: number; images: number; externalRefs: string[]; parseOk: boolean; renders: boolean };
  exportJson: { bytes: number; embeddedIcons: number; reloadOk: boolean; missingAfterReload: number };
  exportHtml: { bytes: number; externalRefs: string[] };
  durationMs: number;
}

export async function runBrowserChecks(standaloneHtml: string): Promise<BrowserCheckResult> {
  const t0 = Date.now();
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, offline: true });
  const networkRequests: string[] = [];
  const consoleErrors: string[] = [];
  await context.route('**/*', (route: any) => {
    const u: string = route.request().url();
    if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    networkRequests.push(u);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('console', (m: any) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e: Error) => consoleErrors.push(`pageerror: ${e.message}`));
  const url = pathToFileURL(standaloneHtml).href;
  await page.goto(url);
  await page.waitForFunction(() => (window as any).__awsab && document.querySelectorAll('.tile').length > 0);

  const result = await page.evaluate(async () => {
    const app = (window as any).__awsab;
    const grid = document.getElementById('grid')!;
    const svg = document.getElementById('canvas')!;
    const realRender = app.editor.render.bind(app.editor);
    // Rendering after each of ~900 drops is slow; defer to one render at the end.
    app.editor.render = () => {};
    const catalogue: { tab: string; tiles: number }[] = [];
    const dragged = { attempted: 0, succeeded: 0, failed: [] as string[] };
    const done = new Set<string>();
    const rect = svg.getBoundingClientRect();
    let k = 0;
    const tabs = ['all', 'services', 'resources', 'groups', 'networking', 'security', 'enterprise', 'custom'];
    for (const tab of tabs) {
      (document.querySelector(`[data-tab="${tab}"]`) as HTMLElement).click();
      const tiles = [...grid.querySelectorAll<HTMLElement>('.tile[data-item]')];
      catalogue.push({ tab, tiles: tiles.length });
      for (const tile of tiles) {
        const id = tile.dataset.item!;
        if (done.has(id)) continue;
        done.add(id);
        dragged.attempted++;
        const before = app.diagram.nodes.length;
        const dt = new DataTransfer();
        tile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
        const col = k % 30;
        const row = Math.floor(k / 30);
        k++;
        // Keep the drop inside the visible canvas; the editor maps screen -> world.
        app.editor.view = { x: -col * 140 + 200, y: -row * 140 + 200, zoom: 1 };
        const cx = rect.left + 270; // world x = 70 + col * 140
        const cy = rect.top + 270; // world y = 70 + row * 140
        const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: cx, clientY: cy });
        svg.dispatchEvent(over);
        svg.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: cx, clientY: cy }));
        const added = app.diagram.nodes.length === before + 1 ? app.diagram.nodes[app.diagram.nodes.length - 1] : null;
        const resolved = app.lib.resolve(id);
        // Boundaries carry their header icon (if any); every other item references itself.
        const expectedRef = resolved?.boundary ? resolved.boundary.iconId : id;
        if (over.defaultPrevented && added && added.iconRef === expectedRef) dragged.succeeded++;
        else dragged.failed.push(id);
      }
    }
    app.editor.render = realRender;
    app.editor.fit();
    app.editor.render();

    // Render check: decode every canvas image and paint it.
    const failed: Array<{ ref: string; reason: string }> = [];
    const renderedRefs: string[] = [];
    const cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    let checked = 0;
    for (const node of app.diagram.nodes) {
      if (!node.iconRef) continue;
      checked++;
      const g = svg.querySelector(`[data-id="${CSS.escape(node.id)}"]`);
      const imgEl = g?.querySelector('image');
      const href = imgEl?.getAttribute('href');
      if (!href) {
        failed.push({ ref: node.iconRef, reason: 'no <image> on canvas' });
        continue;
      }
      try {
        const img = new Image();
        img.src = href;
        await img.decode();
        ctx.clearRect(0, 0, 64, 64);
        ctx.drawImage(img, 0, 0, 64, 64);
        const px = ctx.getImageData(0, 0, 64, 64).data;
        let painted = 0;
        for (let i = 3; i < px.length; i += 4) if (px[i] > 0) painted++;
        if (painted < 8) failed.push({ ref: node.iconRef, reason: `blank render (${painted} px)` });
        else renderedRefs.push(node.iconRef);
      } catch (e) {
        failed.push({ ref: node.iconRef, reason: `decode failed: ${(e as Error).message}` });
      }
    }

    // Exports.
    const mods = app.__exports;
    const svgText: string = mods.exportSvg(app.lib, app.diagram);
    const extRe = /(?:href|src)\s*=\s*"(?!data:|#)([^"]*)"/g;
    const externalRefs = [...svgText.matchAll(extRe)].map((m) => m[1]);
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const parseOk = !doc.querySelector('parsererror');
    const images = doc.querySelectorAll('image').length;
    let renders = false;
    try {
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText);
      await img.decode();
      const c2 = document.createElement('canvas');
      c2.width = Math.min(4000, img.width);
      c2.height = Math.min(4000, img.height);
      const x2 = c2.getContext('2d')!;
      x2.drawImage(img, 0, 0);
      renders = c2.toDataURL('image/png').length > 1000;
    } catch {
      renders = false;
    }
    const jsonText: string = mods.exportJson(app.lib, app.diagram);
    const parsed = JSON.parse(jsonText);
    // Reload into an EMPTY library: every icon must still resolve from the embedded snapshots.
    const reloaded = mods.validateDiagram(parsed);
    const emptyLib = { resolve: () => undefined, itemImage: () => undefined };
    let missingAfterReload = 0;
    for (const n of reloaded.nodes) if (n.iconRef && mods.resolveImage(emptyLib, reloaded, n.iconRef, n.theme).via !== 'embedded') missingAfterReload++;
    const htmlText: string = mods.exportHtml(app.lib, app.diagram);
    const htmlExt = [...htmlText.matchAll(/(?:href|src)\s*=\s*"(?!data:|#)([^"]*)"/g)].map((m) => m[1]);
    return {
      catalogue,
      dragged,
      render: { checked, failed },
      renderedRefs,
      exportSvg: { bytes: svgText.length, images, externalRefs, parseOk, renders },
      exportJson: { bytes: jsonText.length, embeddedIcons: Object.keys(parsed.embeddedIcons ?? {}).length, reloadOk: reloaded.nodes.length === app.diagram.nodes.length, missingAfterReload },
      exportHtml: { bytes: htmlText.length, externalRefs: htmlExt },
    };
  });
  await browser.close();
  return { url, networkRequests, consoleErrors, ...result, durationMs: Date.now() - t0 };
}
