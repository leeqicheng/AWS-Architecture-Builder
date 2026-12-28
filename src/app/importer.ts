/**
 * Opening files: native diagrams (.json), Visio drawings and stencils, draw.io diagrams (.drawio / .xml and
 * draw.io PNG/SVG exports with an embedded diagram) and plain pictures, which
 * are placed as a locked background to trace over. Shows what was imported.
 */
import type { App } from './app.ts';
import { convertFlatImage, type ConvertSummary } from './image-convert.ts';
import { esc } from './render.ts';
import { validateDiagram, type Diagram } from './model.ts';
import { isOldVisio, OLD_VISIO, readVsdx, type VisioReport } from './vsdx-import.ts';
import { stripExtension } from './filenames.ts';
import { readZip } from '../icon-library/core/zip.ts';
import { bytesToBase64, inspectSvg, pngSize, sanitizeSvg, svgSize } from '../icon-library/core/svg.ts';
import { AwsIconMatcher } from './drawio-match.ts';
import { convertPage, imageDiagram, jpegSize, readDrawioPages, type ImportReport } from './drawio.ts';

export const OPEN_ACCEPT = '.vsdx,.vsdm,.vssx,.vssm,.vstx,.vstm,.vsd,.vss,.vst,.json,.awsarch.json,.drawio,.xml,.dio,.png,.svg,.jpg,.jpeg,.bmp,.gif,.webp,application/json,image/png,image/svg+xml,image/jpeg,image/bmp,image/gif,image/webp';
const MAX_BYTES = 64 * 1024 * 1024;

export async function openFile(app: App, file: File): Promise<ImportReport | null> {
  if (file.size > MAX_BYTES) throw new Error('File too large (over 64 MB)');
  let bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name;
  if (/\.(vs[dst][xm]?)$/i.test(name) || isOldVisio(bytes) || isVisioPackage(bytes)) {
    await openVisio(app, name, bytes);
    return null;
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart();
  if (/\.json$/i.test(name) || head.startsWith('{')) {
    app.setDiagram(validateDiagram(JSON.parse(new TextDecoder().decode(bytes))), name);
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
    if (isOtherPicture(bytes)) {
      const png = await asPng(file);
      if (png) {
        if (png.size > MAX_BYTES) throw new Error('File too large (over 64 MB)');
        file = png;
        bytes = new Uint8Array(await png.arrayBuffer());
      }
    }
    if (pngSize(bytes).width || jpegSize(bytes).width) {
      const choice = await chooseImageImport(app, file);
      if (!choice) return null;
      if (choice !== 'background') {
        app.setDiagram(choice.diagram, name);
        const picture = choice.diagram.nodes.find((n) => n.type === 'image');
        if (choice.removePicture && picture) app.removePicture(picture.id);
        return null;
      }
    }
    result = pictureDiagram(name, bytes);
  }
  app.setDiagram(result.diagram, name);
  // Waits for the report to be read, so that another file's questions do not cover it.
  await showReport(result.report);
  return result.report;
}

/** BMP, GIF or WebP: pictures a browser shows but a diagram does not hold as they are. */
function isOtherPicture(b: Uint8Array): boolean {
  const head = String.fromCharCode(...b.subarray(0, 12));
  return head.startsWith('BM') || head.startsWith('GIF8') || (head.startsWith('RIFF') && head.endsWith('WEBP'));
}

/** The picture (the first frame of an animation) as PNG, under the same name; null if it cannot be read. */
async function asPng(file: File): Promise<File | null> {
  try {
    const image = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    image.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob && new File([blob], file.name, { type: 'image/png' });
  } catch {
    return null;
  }
}

/** A Visio package under another name. */
function isVisioPackage(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  try {
    return readZip(bytes).some((e) => e.path.toLowerCase() === 'visio/document.xml');
  } catch {
    return false;
  }
}

/** A drawing opens one tab per page; a stencil adds its shapes to the showing diagram. */
async function openVisio(app: App, name: string, bytes: Uint8Array): Promise<void> {
  if (isOldVisio(bytes)) throw new Error(OLD_VISIO);
  const { pages, stencil, report } = await readVsdx(bytes, name);
  if (stencil) {
    if (!Object.keys(stencil).length) throw new Error('No shapes with an outline that can be drawn were found in this stencil');
    app.addFileShapes(stencil, name, report.notes);
    return;
  }
  const stem = stripExtension(name);
  let first = '';
  for (const page of pages) {
    const title = pages.length > 1 ? `${stem} - ${page.name.replace(/[\\/]/g, '-')}` : stem;
    page.diagram.name = title.slice(0, 200);
    app.setDiagram(page.diagram, `${title}.vsdx`);
    first ||= app.tabId;
  }
  app.switchTab(first);
  await showVisioReport(report);
}

function showVisioReport(r: VisioReport): Promise<void> {
  const count = (n: number, what: string) => `<span class="pill">${n} ${what}${n === 1 ? '' : 's'}</span>`;
  return showDialog(`<p>Opened <strong>${esc(r.file)}</strong>${r.pages.length > 1 ? `: each of its ${r.pages.length} pages is in its own tab` : ''}.</p>
    <div class="summary">${count(r.pages.length, 'page')}${count(r.shapes, 'shape')}${count(r.connectors, 'line')}${r.pictures ? count(r.pictures, 'picture') : ''}</div>
    <p class="hint">Shapes are drawn from the outlines stored in your file; rotated shapes keep their angle in the outline. Lines keep the corners stored in your file where it has them; otherwise this app routes them, so a path may differ from Visio's. Themes, gradients and shadows are not reproduced.
    More of a shape can be added from <em>Shapes › From this file</em>.</p>
    ${r.notes.length ? `<h3>Not imported or simplified</h3><ul class="report-list">${r.notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`);
}

/** The import report window; resolves when it is closed. */
function showDialog(body: string): Promise<void> {
  const dlg = dialog('import-report');
  dlg.innerHTML = `<div class="admin-head"><h2>Import complete</h2><button class="close" data-x>×</button></div>${body}
    <div class="btns"><button data-x class="primary">OK</button></div>`;
  dlg.onclick = (e) => {
    if ((e.target as Element).closest('[data-x]')) dlg.close();
  };
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(), { once: true }));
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
  throw new Error('Not a diagram file, draw.io file or picture (supported: .json, .drawio, .xml, .png, .svg, .jpg, .bmp, .gif, .webp)');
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

type ImageChoice = 'background' | { diagram: Diagram; removePicture: boolean } | null;

/** What was read from a picture, in words. */
function conversionReport(s: ConvertSummary): string {
  const count = (n: number, one: string, many = `${one}s`) => `<span class="pill">${n} ${n === 1 ? one : many}</span>`;
  const items = s.icons + s.shapes + s.boundaries + s.lines + s.texts;
  return `<div class="summary">${count(s.icons, 'AWS icon')}${count(s.shapes, 'shape')}${count(s.boundaries, 'boundary', 'boundaries')}${count(s.lines, 'line')}${count(s.texts, 'text block')}</div>
    <p class="hint">${s.textNote ? esc(s.textNote) : 'Text was read: check it, recognition makes mistakes.'} Everything that was not recognised stays in the ${s.textNote ? '' : 'faded '}background picture underneath.</p>
    ${s.dark ? '<p class="warn">This picture has a dark background, which is not supported well: expect much to be missing.</p>' : ''}
    ${items < 3 ? '<p class="warn">Very little was recognised. A Visio file (.vsdx) gives a far better result than a picture.</p>' : ''}`;
}

function chooseImageImport(app: App, file: File): Promise<ImageChoice> {
  const dlg = dialog('import-png');
  if (dlg.open) return Promise.resolve(null);
  dlg.innerHTML = `<div class="admin-head"><h2>No editable diagram found</h2></div>
    <p><strong>${esc(file.name)}</strong> has no embedded draw.io diagram. The builder can look for AWS icons, shapes, boundaries, lines and text in the picture.</p>
    <p class="hint">This is a best guess from the pixels. Sharp pictures with coloured AWS icons on a light page work best; a Visio file (.vsdx) is far better than a picture of one.</p>
    <div class="image-result" aria-live="polite"></div>
    <div class="btns"><button data-cancel autofocus>Cancel</button><button data-place>Use as background</button><button data-convert class="primary">Try converting image</button></div>`;
  return new Promise((resolve) => {
    let choice: ImageChoice = null;
    // Closing the dialog, by Cancel or Escape, stops the conversion.
    const abort = new AbortController();
    const finish = (result: ImageChoice) => {
      choice = result;
      dlg.close();
    };
    dlg.querySelector('[data-cancel]')!.addEventListener('click', () => finish(null));
    const background = dlg.querySelector<HTMLButtonElement>('[data-place]')!;
    background.addEventListener('click', () => finish('background'));
    dlg.addEventListener('close', () => {
      abort.abort();
      resolve(choice);
    }, { once: true });
    const convert = dlg.querySelector<HTMLButtonElement>('[data-convert]')!;
    const result = dlg.querySelector('.image-result')!;
    convert.addEventListener('click', async () => {
      convert.disabled = true;
      background.disabled = true;
      try {
        const { diagram, summary } = await convertFlatImage(file, app.lib, {
          signal: abort.signal,
          onProgress: (message) => (result.textContent = message),
        });
        if (abort.signal.aborted) return;
        // Only the background picture: nothing to open that "Use as background" would not give.
        if (diagram.nodes.length < 2 && !diagram.edges.length) {
          result.textContent = `Nothing was recognised in this picture. You can use the image as a background to trace over. A Visio file (.vsdx) gives a far better result than a picture.${summary.dark ? ' Dark pictures are not supported well.' : ''}`;
          return;
        }
        const labels = [...new Set(diagram.nodes.filter((n) => n.type === 'icon').map((n) => n.label))];
        result.innerHTML = `${conversionReport(summary)}
          ${labels.length ? `<ul class="report-list">${labels.map((label) => `<li>${esc(label)}</li>`).join('')}</ul>` : ''}`;
        const open = document.createElement('button');
        open.className = 'primary';
        open.textContent = 'Open editable diagram';
        open.addEventListener('click', () => finish({ diagram, removePicture: false }));
        const without = document.createElement('button');
        without.textContent = 'Remove background picture';
        without.title = 'Open without the picture underneath (Undo brings it back)';
        without.addEventListener('click', () => finish({ diagram, removePicture: true }));
        background.remove();
        convert.replaceWith(without, open);
        open.focus();
      } catch {
        if (abort.signal.aborted) return;
        result.textContent = 'The image could not be analysed. Try a smaller PNG or JPG.';
      } finally {
        if (!abort.signal.aborted) background.disabled = false;
      }
    });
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

export function showReport(r: ImportReport): Promise<void> {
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
  return showDialog(body);
}
