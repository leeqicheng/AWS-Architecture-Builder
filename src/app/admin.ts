/**
 * Icon library management (fully offline): inspect the installed official
 * package, import a newer official AWS Architecture Icons ZIP from disk, review
 * added / updated / renamed / removed icons, install it while retaining legacy
 * icons for existing diagrams, rebuild the catalogue and export it.
 */
import type { App } from './app.ts';
import { download } from './app.ts';
import { buildCatalogue } from '../icon-library/core/catalogue.ts';
import { diffManifests, mergeForInstall, type LibraryDiff } from '../icon-library/core/update.ts';
import type { CatalogueBuild, IconEntry, IconManifest } from '../icon-library/core/types.ts';
import { bundledLibrary, toDataUrl, type InstalledLibrary } from '../icon-library/library.ts';
import { clearInstalledOverride, loadDraft, saveInstalledOverride } from './store.ts';
import { esc } from './render.ts';
import { usedIconRefs, validateDiagram } from './model.ts';

export function openAdmin(app: App): void {
  let dlg = document.getElementById('admin') as HTMLDialogElement | null;
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'admin';
    dlg.className = 'admin';
    document.body.appendChild(dlg);
  }
  renderOverview(app, dlg);
  if (!dlg.open) dlg.showModal();
}

function kindCounts(m: IconManifest) {
  const active = m.icons.filter((i) => i.status !== 'legacy');
  const c = (k: string) => active.filter((i) => i.kind === k).length;
  return { total: active.length, service: c('service'), resource: c('resource'), general: c('general'), group: c('group'), category: c('category'), legacy: m.icons.length - active.length };
}

function renderOverview(app: App, dlg: HTMLDialogElement): void {
  const inst = app.lib.installed;
  const m = inst.manifest;
  const k = kindCounts(m);
  dlg.innerHTML = `
  <div class="admin-head"><h2>AWS Icon Library</h2><button class="close" data-x>×</button></div>
  <section>
    <h3>Installed package</h3>
    <dl class="kv">
      <dt>Version</dt><dd><strong>${esc(m.package.version)}</strong> (${inst.origin === 'bundled' ? 'bundled with the application' : `imported ${esc(inst.installedAt ?? '')}`})</dd>
      <dt>File</dt><dd>${esc(m.package.fileName)}</dd>
      <dt>Source</dt><dd>${esc(m.package.sourceUrl ?? 'unknown')}</dd>
      <dt>Downloaded</dt><dd>${esc(m.package.downloadedAt ?? 'unknown')}</dd>
      <dt>SHA-256</dt><dd><code>${esc(m.package.sha256)}</code></dd>
      <dt>Catalogue generated</dt><dd>${esc(m.generatedAt)} by ${esc(m.generator)}</dd>
      <dt>Icons</dt><dd>${k.total} unique (${k.service} services, ${k.resource} resources, ${k.general} general, ${k.group} groups, ${k.category} categories)</dd>
      <dt>Categories</dt><dd>${m.categories.length}</dd>
      <dt>Legacy icons retained</dt><dd>${k.legacy}</dd>
      <dt>Rename redirects</dt><dd>${Object.keys(inst.renames).length}</dd>
    </dl>
  </section>
  <section>
    <h3>Update from an official package (offline)</h3>
    <p>Download the latest <em>Icon package</em> ZIP from the official AWS Architecture Icons page on any connected machine,
    then import it here. Nothing is fetched by this application.</p>
    <input type="file" id="adm-zip" accept=".zip,application/zip">
    <div id="adm-progress" class="muted"></div>
  </section>
  <section>
    <h3>Maintenance</h3>
    <div class="btns">
      <button id="adm-rebuild">Rebuild searchable catalogue</button>
      <button id="adm-export">Export catalogue (manifest JSON)</button>
      <button id="adm-export-lib">Export library bundle (aws-icon-library.js)</button>
      ${inst.origin === 'imported' ? '<button id="adm-revert" class="danger">Revert to bundled package</button>' : ''}
    </div>
    <div id="adm-msg" class="muted"></div>
  </section>`;
  dlg.querySelector('[data-x]')!.addEventListener('click', () => dlg.close());
  const msg = dlg.querySelector('#adm-msg') as HTMLElement;
  dlg.querySelector('#adm-rebuild')!.addEventListener('click', () => {
    const t = performance.now();
    app.setLibrary(app.lib.installed);
    msg.textContent = `Catalogue rebuilt: ${app.lib.items.length} searchable items indexed in ${Math.round(performance.now() - t)} ms.`;
  });
  dlg.querySelector('#adm-export')!.addEventListener('click', () => {
    download(`aws-icons-manifest-${m.package.version}.json`, 'application/json', JSON.stringify({ ...m, renames: inst.renames }, null, 1));
  });
  dlg.querySelector('#adm-export-lib')!.addEventListener('click', () => {
    const runtime = { ...m, icons: m.icons.map(({ variants: _v, ...r }) => r) };
    download('aws-icon-library.js', 'text/javascript', `window.__AWS_ICON_LIBRARY__=${JSON.stringify({ manifest: runtime, payloads: inst.payloads, renames: inst.renames }).replace(/<\/script/gi, '<\\/script')};\n`);
  });
  dlg.querySelector('#adm-revert')?.addEventListener('click', async () => {
    if (!confirm('Revert to the package bundled with the application? Icons only present in the imported package will show from diagram snapshots or as missing.')) return;
    await clearInstalledOverride();
    app.setLibrary(bundledLibrary());
    renderOverview(app, dlg);
  });
  const input = dlg.querySelector('#adm-zip') as HTMLInputElement;
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    const prog = dlg.querySelector('#adm-progress') as HTMLElement;
    try {
      prog.textContent = `Reading ${f.name}…`;
      const bytes = new Uint8Array(await f.arrayBuffer());
      const build = await buildCatalogue(bytes, {
        packageInfo: { fileName: f.name, sourceUrl: 'Imported locally (offline)', downloadedAt: new Date(f.lastModified).toISOString() },
        onProgress: (d, t) => {
          if (d % 200 === 0) prog.textContent = `Scanning package… ${d} / ${t}`;
        },
      });
      if (build.manifest.icons.length === 0) throw new Error('No AWS icons found in this ZIP. Is it the official Icon package?');
      renderReview(app, dlg, build, diffManifests(m, build.manifest), await savedRefs());
    } catch (e) {
      prog.textContent = `Import failed: ${(e as Error).message}`;
    }
  });
}

function preview(entry: IconEntry, src: string | undefined, extra = ''): string {
  return `<figure class="pv" title="${esc(entry.fullName)}\n${esc(entry.sourceName)}">${src ? `<img src="${src}" alt="">` : '<span class="noimg">?</span>'}<figcaption>${esc(entry.name)}${extra}</figcaption></figure>`;
}

async function savedRefs(): Promise<Set<string>> {
  const refs = new Set<string>();
  try {
    const saved = await loadDraft();
    if (saved) usedIconRefs(validateDiagram(saved)).forEach((r) => refs.add(r));
  } catch {
    /* ignore */
  }
  return refs;
}

function renderReview(app: App, dlg: HTMLDialogElement, build: CatalogueBuild, diff: LibraryDiff, saved: Set<string>): void {
  const inst = app.lib.installed;
  const newM = build.manifest;
  const newSrc = (e: IconEntry) => toDataUrl(newM.assets[e.assets.light].mime, build.payloads[e.assets.light]);
  const oldSrc = (e: IconEntry) => app.lib.dataUrl(e.assets.light);
  const used = new Set([...saved, ...usedIconRefs(app.diagram)]);
  const older = newM.package.version.localeCompare(inst.manifest.package.version) < 0 && /^\d{8}$/.test(newM.package.version);
  const cap = 300;
  dlg.innerHTML = `
  <div class="admin-head"><h2>Review package ${esc(newM.package.version)}</h2><button class="close" data-x>×</button></div>
  <p>${esc(newM.package.fileName)} · SHA-256 <code>${esc(newM.package.sha256.slice(0, 16))}…</code> ·
     ${newM.icons.length} unique icons from ${newM.stats.sourceImageFiles} image files · ${newM.categories.length} categories</p>
  ${older ? '<p class="warn">This package looks older than the installed one.</p>' : ''}
  <div class="summary">
    <span class="pill add">${diff.added.length} added</span>
    <span class="pill upd">${diff.updated.length} updated</span>
    <span class="pill ren">${diff.renamed.length} renamed</span>
    <span class="pill rem">${diff.removed.length} removed (kept as legacy)</span>
    <span class="pill">${diff.unchanged} unchanged</span>
  </div>
  ${diff.added.length ? `<h3>New icons</h3><div class="pvgrid">${diff.added.slice(0, cap).map((e) => preview(e, newSrc(e))).join('')}</div>${diff.added.length > cap ? `<p class="muted">…and ${diff.added.length - cap} more</p>` : ''}` : ''}
  ${diff.updated.length ? `<h3>Updated icons</h3><div class="pvgrid">${diff.updated.slice(0, cap).map((u) => `<div class="pair">${preview(u.before, oldSrc(u.before), ' (before)')}${preview(u.after, newSrc(u.after), ` (${esc(u.changes.join(', '))})`)}</div>`).join('')}</div>` : ''}
  ${diff.renamed.length ? `<h3>Renamed icons</h3><ul class="list">${diff.renamed.map((r) => `<li><code>${esc(r.before.id)}</code> → <code>${esc(r.after.id)}</code>${used.has(r.before.id) ? ' <span class="pill">used in diagram – redirected</span>' : ''}</li>`).join('')}</ul>` : ''}
  ${diff.removed.length ? `<h3>Removed from the package</h3><p class="muted">Removed icons are retained as legacy icons so existing diagrams keep rendering.</p><ul class="list">${diff.removed.map((r) => `<li>${esc(r.fullName)} <code>${esc(r.id)}</code>${used.has(r.id) ? ' <span class="pill">used in diagram</span>' : ''}</li>`).join('')}</ul>` : ''}
  ${newM.anomalies.length ? `<details><summary>${newM.anomalies.length} package notes</summary><ul class="list">${newM.anomalies.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></details>` : ''}
  <div class="btns"><button id="rv-install" class="primary">Install package ${esc(newM.package.version)}</button><button id="rv-cancel">Cancel</button></div>`;
  dlg.querySelector('[data-x]')!.addEventListener('click', () => dlg.close());
  dlg.querySelector('#rv-cancel')!.addEventListener('click', () => renderOverview(app, dlg));
  dlg.querySelector('#rv-install')!.addEventListener('click', async () => {
    const merged = mergeForInstall(inst.manifest, inst.payloads, inst.renames, newM, build.payloads, diff);
    const next: InstalledLibrary = { ...merged, origin: 'imported', installedAt: new Date().toISOString() };
    try {
      await saveInstalledOverride(next);
    } catch (e) {
      alert(`Could not store the library locally: ${(e as Error).message}`);
      return;
    }
    app.setLibrary(next);
    renderOverview(app, dlg);
  });
}
