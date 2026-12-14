/**
 * Opening files: native diagrams (.json), draw.io diagrams (.drawio / .xml and
 * draw.io PNG/SVG exports with an embedded diagram) and plain pictures, which
 * are placed as a locked background to trace over. Shows what was imported.
 */
import type { App } from './app.ts';
import { esc } from './render.ts';
import { validateDiagram, type Diagram } from './model.ts';
import { bytesToBase64, inspectSvg, pngSize, sanitizeSvg, svgSize } from '../icon-library/core/svg.ts';
import { AwsIconMatcher } from './drawio-match.ts';
import { convertPage, imageDiagram, jpegSize, readDrawioPages, type ImportReport } from './drawio.ts';

export const OPEN_ACCEPT = '.json,.awsarch.json,.drawio,.xml,.dio,.png,.svg,.jpg,.jpeg,application/json,image/png,image/svg+xml,image/jpeg';
const MAX_BYTES = 64 * 1024 * 1024;

export async function openFile(app: App, file: File): Promise<ImportReport | null> {
  if (file.size > MAX_BYTES) throw new Error('File too large (over 64 MB)');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name;
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart();
  if (/\.json$/i.test(name) || head.startsWith('{')) {
    app.setDiagram(validateDiagram(JSON.parse(new TextDecoder().decode(bytes))));
    return null;
  }
  const found = await readDrawioPages(bytes);
  let result: { diagram: Diagram; report: ImportReport };
  if (found) {
    const names = found.pages.map((p) => p.name);
    const index = found.pages.length > 1 ? await choosePage(names) : 0;
    if (index < 0) return null;
    const ctx = { matcher: new AwsIconMatcher(app.lib.icons.values()), presets: app.lib.items.flatMap((i) => (i.boundary ? [i.boundary] : [])) };
    result = convertPage(found.pages[index], ctx, { file: name, source: found.source, pages: names });
  } else {
    if (pngSize(bytes).width && !(await confirmPngBackground(name))) return null;
    result = pictureDiagram(name, bytes);
  }
  app.setDiagram(result.diagram);
  showReport(result.report);
  return result.report;
}

function pictureDiagram(name: string, bytes: Uint8Array): { diagram: Diagram; report: ImportReport } {
  const png = pngSize(bytes);
  if (png.width) return imageDiagram(name, 'image/png', bytesToBase64(bytes), png);
  const jpg = jpegSize(bytes);
  if (jpg.width) return imageDiagram(name, 'image/jpeg', bytesToBase64(bytes), jpg);
  const text = new TextDecoder().decode(bytes);
  if (/<svg[\s>]/i.test(text.slice(0, 4096))) {
    const clean = inspectSvg(text).ok ? text : sanitizeSvg(text);
    if (!inspectSvg(clean).ok) throw new Error('The SVG could not be made safe to display');
    const size = svgSize(clean);
    return imageDiagram(name, 'image/svg+xml', clean, { width: size.width || 800, height: size.height || 600 });
  }
  throw new Error('Not a diagram file, draw.io file or picture (supported: .json, .drawio, .xml, .png, .svg, .jpg)');
}

function dialog(id: string): HTMLDialogElement {
  let dlg = document.getElementById(id) as HTMLDialogElement | null;
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = id;
    dlg.className = 'admin import';
    document.body.appendChild(dlg);
  }
  return dlg;
}

function confirmPngBackground(name: string): Promise<boolean> {
  const dlg = dialog('import-png');
  dlg.innerHTML = `<div class="admin-head"><h2>No editable diagram found</h2></div>
    <p><strong>${esc(name)}</strong> has no embedded draw.io diagram. You can place it as a locked background.</p>
    <p class="hint">For editable shapes and connections, open the original <code>.drawio</code> file or export from draw.io with “Include a copy of my diagram” checked. Use the original PNG download to retain the diagram data.</p>
    <div class="btns"><button data-cancel autofocus>Cancel</button><button data-place class="primary">Use as background</button></div>`;
  return new Promise((resolve) => {
    dlg.querySelector('[data-cancel]')!.addEventListener('click', () => dlg.close());
    dlg.querySelector('[data-place]')!.addEventListener('click', () => dlg.close('background'));
    dlg.returnValue = '';
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'background'), { once: true });
    dlg.showModal();
  });
}

function choosePage(names: string[]): Promise<number> {
  const dlg = dialog('import-pages');
  dlg.innerHTML = `<div class="admin-head"><h2>Choose a page</h2><button class="close" data-x>×</button></div>
    <p>This draw.io file has ${names.length} pages. Choose the page to import.</p>
    <div class="page-list">${names.map((n, i) => `<button data-page="${i}">${esc(n)}</button>`).join('')}</div>`;
  return new Promise((resolve) => {
    const done = (v: number) => {
      dlg.close();
      resolve(v);
    };
    dlg.onclick = (e) => {
      const t = e.target as Element;
      const p = t.closest('[data-page]')?.getAttribute('data-page');
      if (p !== null && p !== undefined) done(Number(p));
      else if (t.closest('[data-x]')) done(-1);
    };
    dlg.oncancel = () => resolve(-1);
    dlg.showModal();
  });
}

export function showReport(r: ImportReport): void {
  const dlg = dialog('import-report');
  const li = (items: string[]) => (items.length ? `<ul class="report-list">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  const body =
    r.source === 'image'
      ? `<p><strong>${esc(r.file)}</strong> has no draw.io diagram data, so it was placed as a <strong>locked background picture</strong>.
         Drag AWS icons and boundaries on top of it to redraw the architecture, then select the picture and delete it (unlock it first) when you are done.</p>
         <p class="hint">Tip: in draw.io, use <em>File › Export as › PNG</em> or <em>SVG</em> with “Include a copy of my diagram” ticked, or save the <code>.drawio</code> file, and it imports as an editable diagram.</p>`
      : `<p>Imported page <strong>${esc(r.page)}</strong> from <strong>${esc(r.file)}</strong>${r.pages.length > 1 ? ` (${r.pages.length} pages in the file)` : ''}.</p>
         <div class="summary">
           <span class="pill add">${r.icons} AWS icons</span>
           <span class="pill">${r.groups} boundaries</span>
           <span class="pill">${r.shapes} shapes & text</span>
           <span class="pill">${r.edges} connections</span>
           ${r.images ? `<span class="pill">${r.images} pictures</span>` : ''}
           ${r.approximate.length ? `<span class="pill upd">${r.approximate.length} closest-match icons</span>` : ''}
           ${r.unmapped.length ? `<span class="pill rem">${r.unmapped.length} without an official icon</span>` : ''}
         </div>
         <p class="hint">Icons are taken from the installed official AWS package; draw.io colours of AWS shapes are not copied. Connections keep their draw.io bend points; the others are routed around shapes with right angles. Select a connection to bend it, or to make it straight.</p>
         ${r.approximate.length ? `<h3>Closest official icon used</h3>${li(r.approximate.map((a) => `${a.label || a.drawio} → ${a.icon}`))}` : ''}
         ${r.unmapped.length ? `<h3>No official icon found (kept as labelled grey shapes)</h3>${li(r.unmapped.map((u) => `${u.label || u.drawio} (draw.io: ${u.drawio})`))}` : ''}
         ${r.skipped.length ? `<h3>Not imported or simplified</h3>${li(r.skipped)}` : ''}`;
  dlg.innerHTML = `<div class="admin-head"><h2>Import complete</h2><button class="close" data-x>×</button></div>${body}
    <div class="btns"><button data-x class="primary">OK</button></div>`;
  dlg.onclick = (e) => {
    if ((e.target as Element).closest('[data-x]')) dlg.close();
  };
  dlg.showModal();
}
