/**
 * Mandatory AWS icon completeness audit.
 *
 * Compares the original official package against:
 *   1. the extracted source assets      (icon-library/source-inventory.json + assets)
 *   2. the generated icon manifest      (icon-library/aws-icons-manifest.json)
 *   3. the bundled application assets   (dist/aws-icon-library.js and the standalone HTML)
 *   4. the searchable catalogue         (IconLibrary built from the bundled data)
 *   5. renderable canvas resources      (headless browser against the built app, offline)
 *
 * Writes aws-icon-audit.json and AWS-ICON-AUDIT.md and exits non-zero if any
 * acceptance criterion fails.
 *
 *   npm run build && npm run audit:icons [-- --skip-browser]
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readZip } from '../src/icon-library/core/zip.ts';
import { exclusionReason } from '../src/icon-library/core/catalogue.ts';
import type { IconManifest, InventoryRecord } from '../src/icon-library/core/types.ts';
import { IconLibrary } from '../src/icon-library/library.ts';
import { search } from '../src/icon-library/search.ts';
import { REQUIRED_COMPONENTS, REQUIRED_SEARCHES } from '../src/icon-library/required-components.ts';
import { REQUIRED_BOUNDARIES } from '../src/icon-library/groups.ts';
import { locatePackage } from './build-icon-catalogue.ts';
import { runBrowserChecks, type BrowserCheckResult } from './lib/browser-checks.ts';

const ROOT = resolve(import.meta.dirname, '..');
const LIB = join(ROOT, 'icon-library');
const DIST = join(ROOT, 'dist');
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

/** Categories named in the specification, mapped to how they are represented in the package. */
const SPEC_CATEGORIES = [
  'Analytics', 'Application Integration', 'Artificial Intelligence', 'Machine Learning', 'Blockchain',
  'Business Applications', 'Cloud Financial Management', 'Compute', 'Containers', 'Customer Enablement', 'Database',
  'Developer Tools', 'End User Computing', 'Front-End Web and Mobile', 'Games', 'Internet of Things',
  'Management and Governance', 'Media Services', 'Migration and Modernization', 'Networking and Content Delivery',
  'Quantum Technologies', 'Robotics', 'Satellite', 'Security, Identity and Compliance', 'Storage', 'General Resources',
  'Architecture Groups',
];

interface Check {
  id: string;
  description: string;
  pass: boolean;
  detail: string;
}

async function main() {
  const skipBrowser = process.argv.includes('--skip-browser');
  const checks: Check[] = [];
  const check = (id: string, description: string, pass: boolean, detail: string) => checks.push({ id, description, pass, detail });

  // ------------------------------------------------------------ Stage 0: package
  const { zipPath, info } = locatePackage();
  const zipBytes = new Uint8Array(readFileSync(zipPath));
  const zipSha = sha(zipBytes);
  const manifest: IconManifest = JSON.parse(readFileSync(join(LIB, 'aws-icons-manifest.json'), 'utf8'));
  const inventory: InventoryRecord[] = JSON.parse(readFileSync(join(LIB, 'source-inventory.json'), 'utf8'));
  check('package.checksum', 'Vendored package matches the recorded download checksum', !info.sha256 || info.sha256 === zipSha, `sha256 ${zipSha}`);
  check('package.manifest-match', 'Manifest was generated from this exact package', manifest.package.sha256 === zipSha, `manifest ${manifest.package.sha256}`);

  // ------------------------------------------------------------ Stage 1: package -> extracted sources
  const entries = readZip(zipBytes);
  const invByPath = new Map(inventory.map((r) => [r.path, r]));
  const unaccounted: string[] = [];
  const hashMismatch: string[] = [];
  let images = 0;
  let svgCount = 0;
  let pngCount = 0;
  const excludedReasons = new Map<string, number>();
  for (const e of entries) {
    const rec = invByPath.get(e.path);
    if (!rec) {
      unaccounted.push(e.path);
      continue;
    }
    if (e.isDirectory) continue;
    const reason = exclusionReason(e.path);
    if (reason) {
      excludedReasons.set(reason, (excludedReasons.get(reason) ?? 0) + 1);
      if (rec.disposition !== 'excluded') unaccounted.push(e.path);
      continue;
    }
    images++;
    if (/\.svg$/i.test(e.path)) svgCount++;
    else pngCount++;
    const data = await e.read();
    if (rec.sha256 !== sha(data)) hashMismatch.push(e.path);
  }
  const stale = inventory.filter((r) => !entries.some((e) => e.path === r.path)).map((r) => r.path);
  check('stage1.all-entries-accounted', 'Every entry of the official package has exactly one recorded disposition', unaccounted.length === 0 && stale.length === 0 && inventory.length === entries.length, `${entries.length} package entries, ${inventory.length} inventory records, ${unaccounted.length} unaccounted, ${stale.length} stale`);
  check('stage1.source-hashes', 'Every extracted icon file matches the package byte-for-byte', hashMismatch.length === 0, `${images} image files hashed, ${hashMismatch.length} mismatches`);
  const unexplainedExclusions = inventory.filter((r) => r.disposition === 'excluded' && !r.reason);
  const reviewExclusions = inventory.filter((r) => r.disposition === 'excluded' && r.reason?.includes('recorded for review'));
  check('stage1.exclusions-explained', 'Every excluded file has a reason and none are unrecognised file types', unexplainedExclusions.length === 0 && reviewExclusions.length === 0, `${inventory.filter((r) => r.disposition === 'excluded').length} excluded`);

  // ------------------------------------------------------------ Stage 2: sources -> manifest
  const iconIds = new Set(manifest.icons.map((i) => i.id));
  const imageRecords = inventory.filter((r) => r.disposition !== 'excluded' && r.disposition !== 'directory');
  const orphanFiles = imageRecords.filter((r) => !r.iconId || !iconIds.has(r.iconId));
  const iconsWithoutSource = manifest.icons.filter((i) => !imageRecords.some((r) => r.iconId === i.id));
  const primaries = imageRecords.filter((r) => r.disposition === 'primary');
  const dupPrimary = manifest.icons.filter((i) => primaries.filter((p) => p.iconId === i.id).length !== 1);
  check('stage2.every-file-mapped', 'Every source image maps to an icon in the manifest', orphanFiles.length === 0 && images === imageRecords.length, `${imageRecords.length} image files -> ${manifest.icons.length} unique icons; ${orphanFiles.length} orphan files`);
  check('stage2.every-icon-sourced', 'Every manifest icon has exactly one primary source asset', iconsWithoutSource.length === 0 && dupPrimary.length === 0, `${iconsWithoutSource.length} without source, ${dupPrimary.length} without exactly one primary`);

  // Unique-name cross-check, independent of the generator: strip size/scale/theme/format from file names.
  const independentKeys = new Set<string>();
  for (const r of imageRecords) {
    const file = r.path.split('/').pop()!.replace(/\.(svg|png)$/i, '');
    const top = /Resource-Icons/i.test(r.path) ? 'R' : /Category-Icons/i.test(r.path) ? 'C' : /Group-Icons/i.test(r.path) ? 'G' : 'S';
    independentKeys.add(`${top}|${file.replace(/(_(16|32|48|64)(@\dx)?|_(Light|Dark))+$/i, '').replace(/_(Light|Dark)(?=_)/i, '').replace(/\s+/g, '').toLowerCase()}`);
  }
  const splitIcons = manifest.icons.filter((i) => i.id.includes('~')).length;
  const splitNames = new Set(manifest.icons.filter((i) => i.id.includes('~')).map((i) => i.id.split('~')[0])).size;
  const expectedUnique = independentKeys.size + splitIcons - splitNames;
  check('stage2.unique-count', 'Unique icon count agrees with an independent file-name derivation', expectedUnique === manifest.icons.length, `independent: ${independentKeys.size} names + ${splitIcons - splitNames} distinct-artwork splits = ${expectedUnique}; manifest: ${manifest.icons.length}`);

  // ------------------------------------------------------------ Stage 3: manifest -> bundled assets
  const libJsPath = join(DIST, 'aws-icon-library.js');
  const standalonePath = join(DIST, 'AWS-Architecture-Builder.html');
  if (!existsSync(libJsPath) || !existsSync(standalonePath)) throw new Error('Build output missing: run `npm run build` first');
  const libJs = readFileSync(libJsPath, 'utf8');
  const bundled = JSON.parse(libJs.slice(libJs.indexOf('=') + 1).trim().replace(/;$/, '').replace(/<\\\/script/g, '</script')) as { manifest: IconManifest; payloads: Record<string, string> };
  const brokenRefs: string[] = [];
  const assetMismatch: string[] = [];
  const notByteIdentical: string[] = [];
  const srcHashByPath = new Map(inventory.map((r) => [r.path, r.sha256]));
  for (const icon of manifest.icons) {
    for (const key of [icon.assets.light, icon.assets.dark].filter((k): k is string => !!k)) {
      const meta = manifest.assets[key];
      const file = join(LIB, 'assets', key);
      const payload = bundled.payloads[key];
      if (!meta || !existsSync(file) || payload === undefined) {
        brokenRefs.push(`${icon.id} -> ${key}`);
        continue;
      }
      const fileSha = sha(readFileSync(file));
      const bundleSha = meta.mime === 'image/png' ? sha(Buffer.from(payload, 'base64')) : sha(payload);
      if (fileSha !== meta.sha256 || bundleSha !== meta.sha256) assetMismatch.push(key);
      if (srcHashByPath.get(meta.sourcePath) !== meta.sha256) notByteIdentical.push(key);
    }
  }
  const bundledIds = new Set(bundled.manifest.icons.map((i) => i.id));
  const notBundled = manifest.icons.filter((i) => !bundledIds.has(i.id)).map((i) => i.id);
  const standalone = readFileSync(standalonePath, 'utf8');
  const standaloneHasLib = standalone.includes(libJs.slice(0, 2000).split('window.__AWS_ICON_LIBRARY__=')[1]?.slice(0, 500) ?? '###');
  check('stage3.all-bundled', 'Every unique icon is in the application bundle', notBundled.length === 0, `${bundledIds.size} bundled of ${manifest.icons.length}`);
  check('stage3.no-broken-refs', 'Zero broken icon references (manifest -> asset file -> bundle payload)', brokenRefs.length === 0, `${Object.keys(manifest.assets).length} assets, ${brokenRefs.length} broken`);
  check('stage3.asset-integrity', 'Bundled assets match the manifest hashes', assetMismatch.length === 0, `${assetMismatch.length} mismatches`);
  check('stage3.original-artwork', 'Bundled assets are byte-identical to the official source files (original colours and proportions)', notByteIdentical.length === 0, `${notByteIdentical.length} modified`);
  check('stage3.standalone', 'Standalone offline HTML embeds the complete icon library', standaloneHasLib, `${(standalone.length / 1048576).toFixed(1)} MiB`);

  // ------------------------------------------------------------ Stage 4: searchable catalogue
  const lib = new IconLibrary({ manifest: bundled.manifest, payloads: bundled.payloads, renames: {}, origin: 'bundled' });
  const allTab = new Set(lib.query({ tab: 'all' }).map((i) => i.id));
  const notInCatalogue = manifest.icons.filter((i) => !allTab.has(i.id)).map((i) => i.id);
  const notFoundByName: string[] = [];
  for (const icon of manifest.icons) {
    const res = search(lib.items, icon.fullName).map((i) => i.id);
    if (!res.includes(icon.id)) notFoundByName.push(icon.id);
  }
  const categoriesUnsearchable = lib.categories.filter((c) => c.id !== 'architecture-groups' && lib.query({ tab: 'all', query: c.name }).filter((i) => i.categories.includes(c.id)).length === 0).map((c) => c.name);
  const searchFailures = REQUIRED_SEARCHES.filter((s) => !search(lib.items, s.query, 10).some((i) => i.id === s.expect)).map((s) => `${s.query} -> ${s.expect}`);
  const componentFailures = REQUIRED_COMPONENTS.filter((c) => {
    const it = lib.resolve(c.itemId);
    if (!it) return true;
    if (c.representation === 'shape' ? it.official || it.source !== 'shape' : it.source !== 'aws') return true;
    return !search(lib.items, c.query ?? c.name).some((i) => i.id === c.itemId);
  }).map((c) => `${c.family} / ${c.name}`);
  const presets = lib.items.filter((i) => i.source === 'boundary');
  const missingBoundaries = REQUIRED_BOUNDARIES.filter((n) => !presets.some((p) => p.name.toLowerCase() === n.toLowerCase() || p.aliases.some((a) => a.toLowerCase() === n.toLowerCase())));
  check('stage4.catalogue-complete', '100% of bundled unique icons are listed in the catalogue (All AWS Icons)', notInCatalogue.length === 0, `${allTab.size} listed; ${notInCatalogue.length} missing`);
  check('stage4.searchable', 'Every icon is found by searching its name', notFoundByName.length === 0, `${manifest.icons.length - notFoundByName.length}/${manifest.icons.length} found`);
  check('stage4.categories', 'Every icon category is searchable', categoriesUnsearchable.length === 0, `${lib.categories.length} categories; unsearchable: ${categoriesUnsearchable.join(', ') || 'none'}`);
  check('stage4.example-searches', 'All example searches from the specification return the expected item', searchFailures.length === 0, `${REQUIRED_SEARCHES.length - searchFailures.length}/${REQUIRED_SEARCHES.length}; failures: ${searchFailures.join('; ') || 'none'}`);
  check('stage4.mandatory-components', 'All mandatory networking/security components are available', componentFailures.length === 0, `${REQUIRED_COMPONENTS.length - componentFailures.length}/${REQUIRED_COMPONENTS.length}; failures: ${componentFailures.join('; ') || 'none'}`);
  check('stage4.boundaries', 'All required architecture group boundaries are available', missingBoundaries.length === 0, `${presets.length} boundary presets; missing: ${missingBoundaries.join(', ') || 'none'}`);
  check('stage4.lattice', 'Amazon VPC Lattice is available as an official icon', !!lib.resolve('aws/service/amazon-vpc-lattice')?.official, 'aws/service/amazon-vpc-lattice');

  // ------------------------------------------------------------ Stage 5: canvas rendering (browser)
  let browser: BrowserCheckResult | null = null;
  if (!skipBrowser) {
    console.log('Stage 5: dragging every catalogue item onto the canvas and rendering it (offline browser)…');
    browser = await runBrowserChecks(standalonePath);
    const rendered = new Set(browser.renderedRefs);
    const officialNotRendered = manifest.icons.filter((i) => !rendered.has(i.id)).map((i) => i.id);
    check('stage5.drag', 'Every catalogue entry can be dragged onto the canvas', browser.dragged.failed.length === 0 && browser.dragged.attempted === lib.items.length, `${browser.dragged.succeeded}/${browser.dragged.attempted} dragged (${lib.items.length} catalogue items)`);
    check('stage5.render', 'Zero failed icon rendering tests', browser.render.failed.length === 0, `${browser.render.checked} canvas images decoded and painted; ${browser.render.failed.length} failed`);
    check('stage5.official-rendered', 'Every official icon rendered on the canvas', officialNotRendered.length === 0, `${manifest.icons.length - officialNotRendered.length}/${manifest.icons.length}`);
    check('stage5.export-svg', 'Exported SVG is self-contained, valid and renders', browser.exportSvg.externalRefs.length === 0 && browser.exportSvg.parseOk && browser.exportSvg.renders, `${(browser.exportSvg.bytes / 1048576).toFixed(1)} MiB, ${browser.exportSvg.images} embedded images, ${browser.exportSvg.externalRefs.length} external refs`);
    check('stage5.export-json', 'Exported diagram reloads with every icon embedded (no library needed)', browser.exportJson.reloadOk && browser.exportJson.missingAfterReload === 0, `${browser.exportJson.embeddedIcons} embedded icon snapshots; ${browser.exportJson.missingAfterReload} unresolved after reload`);
    check('stage5.export-html', 'Exported HTML has no external references', browser.exportHtml.externalRefs.length === 0, `${browser.exportHtml.externalRefs.length} external refs`);
    check('stage5.offline', 'No network requests while running (offline mode)', browser.networkRequests.length === 0, `${browser.networkRequests.length} requests`);
    check('stage5.console', 'No console errors', browser.consoleErrors.length === 0, browser.consoleErrors.slice(0, 5).join(' | ') || 'none');
  }

  // ------------------------------------------------------------ Report
  const byKind = manifest.stats.byKind;
  const dispositions = (d: string) => inventory.filter((r) => r.disposition === d).length;
  const themeVariants = manifest.icons.filter((i) => i.assets.dark).length;
  const applicable = manifest.icons.length;
  const bundledUnique = manifest.icons.filter((i) => bundledIds.has(i.id) && !brokenRefs.some((b) => b.startsWith(i.id + ' '))).length;
  const coverage = (bundledUnique / applicable) * 100;
  const categoriesReport = SPEC_CATEGORIES.map((name) => {
    const n = name.toLowerCase();
    const cat = manifest.categories.find((c) => c.name.toLowerCase() === n || c.aliases.some((a) => a.toLowerCase() === n));
    const count = cat ? manifest.icons.filter((i) => i.categories.includes(cat.id)).length : 0;
    return { requested: name, category: cat ? cat.name : null, icons: count, note: cat ? (cat.name.toLowerCase() === n ? '' : `merged into "${cat.name}" in the official package`) : 'not present in the official package release' };
  });
  const extraCategories = manifest.categories.filter((c) => !categoriesReport.some((r) => r.category === c.name)).map((c) => c.name);

  const audit = {
    generatedAt: new Date().toISOString(),
    officialPackage: {
      version: manifest.package.version,
      fileName: manifest.package.fileName,
      downloadSource: manifest.package.sourceUrl,
      sourcePage: manifest.package.sourcePage,
      downloadDate: manifest.package.downloadedAt,
      sha256: zipSha,
      bytes: zipBytes.byteLength,
    },
    totals: {
      packageEntries: entries.length,
      directories: dispositions('directory'),
      discoveredSourceAssets: images,
      svgFiles: svgCount,
      pngFiles: pngCount,
      uniqueIcons: applicable,
      serviceIcons: byKind.service,
      resourceIcons: byKind.resource,
      generalIcons: byKind.general,
      categoryIcons: byKind.category,
      architectureGroupIcons: byKind.group,
      darkThemeVariantsBundled: themeVariants,
      bundledIcons: bundledUnique,
      bundledAssetFiles: Object.keys(manifest.assets).length,
      searchableIcons: manifest.icons.length - notFoundByName.length,
      catalogueItemsIncludingShapesAndBoundaries: lib.items.length,
      resourceShapes: lib.items.filter((i) => i.source === 'shape').length,
      boundaryPresets: presets.length,
      genericEnterpriseSymbols: lib.items.filter((i) => i.source === 'enterprise').length,
      categories: manifest.categories.length,
    },
    duplicates: {
      sizeVariants: dispositions('size-variant'),
      formatVariants: dispositions('format-variant'),
      resolutionVariants: dispositions('resolution-variant'),
      themeVariantsBundled: dispositions('theme-variant'),
      crossCategoryDuplicates: dispositions('cross-category-duplicate'),
      sameNameDifferentArtwork: manifest.icons.filter((i) => i.id.includes('~')).map((i) => i.id),
    },
    missingIcons: [...notBundled, ...notInCatalogue],
    brokenReferences: brokenRefs,
    excludedAssets: [...excludedReasons.entries()].map(([reason, count]) => ({ reason, count })),
    renderFailures: browser?.render.failed ?? null,
    dragFailures: browser?.dragged.failed ?? null,
    coveragePercent: Math.round(coverage * 100) / 100,
    coverageBasis: 'unique applicable icons (size, format, resolution and theme variants of one icon count once)',
    anomalies: manifest.anomalies,
    categories: { requested: categoriesReport, additionalInPackage: extraCategories },
    mandatoryComponents: REQUIRED_COMPONENTS.map((c) => ({ family: c.family, component: c.name, representation: c.representation, item: c.itemId, name: lib.resolve(c.itemId)?.fullName ?? null })),
    browser: browser && { ...browser, renderedRefs: undefined },
    checks,
    pass: checks.every((c) => c.pass),
  };
  writeFileSync(join(ROOT, 'aws-icon-audit.json'), JSON.stringify(audit, null, 2) + '\n');
  writeFileSync(join(ROOT, 'AWS-ICON-AUDIT.md'), markdown(audit, skipBrowser));
  for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.description} — ${c.detail}`);
  console.log(`\nCoverage: ${audit.coveragePercent}% of ${applicable} unique icons. Result: ${audit.pass ? 'PASS' : 'FAIL'}`);
  if (!audit.pass) process.exit(1);
}

function markdown(a: any, skipBrowser: boolean): string {
  const t = a.totals;
  const row = (k: string, v: unknown) => `| ${k} | ${v} |`;
  const kinds: Record<string, string> = { official: 'Official AWS icon', shared: 'Official icon of its resource family', shape: 'Labelled resource shape (not AWS artwork)' };
  return `# AWS Icon Completeness Audit

Generated ${a.generatedAt} by \`npm run audit:icons\`. Machine-readable results: [aws-icon-audit.json](aws-icon-audit.json).

**Result: ${a.pass ? 'PASS' : 'FAIL'} — coverage ${a.coveragePercent}% of unique applicable icons** (${a.coverageBasis}).

## Official package

| | |
|---|---|
${row('Package version', a.officialPackage.version)}
${row('File', a.officialPackage.fileName)}
${row('Download source', a.officialPackage.downloadSource)}
${row('Source page', a.officialPackage.sourcePage)}
${row('Download date', a.officialPackage.downloadDate)}
${row('SHA-256', `\`${a.officialPackage.sha256}\``)}
${row('Size', `${a.officialPackage.bytes} bytes`)}

## Totals

| Measure | Count |
|---|---|
${row('Package entries (files + folders)', t.packageEntries)}
${row('Discovered source image assets (SVG + PNG)', `${t.discoveredSourceAssets} (${t.svgFiles} SVG, ${t.pngFiles} PNG)`)}
${row('**Unique icons**', `**${t.uniqueIcons}**`)}
${row('Service icons', t.serviceIcons)}
${row('Resource icons', t.resourceIcons)}
${row('General icons', t.generalIcons)}
${row('Category icons', t.categoryIcons)}
${row('Architecture group icons', t.architectureGroupIcons)}
${row('Dark-theme variants bundled', t.darkThemeVariantsBundled)}
${row('**Bundled icons**', `**${t.bundledIcons}** (${t.bundledAssetFiles} asset files)`)}
${row('**Searchable icons**', `**${t.searchableIcons}**`)}
${row('Categories', t.categories)}
${row('Additional catalogue items', `${t.resourceShapes} resource shapes, ${t.boundaryPresets} boundary presets, ${t.genericEnterpriseSymbols} generic enterprise symbols`)}

## Duplicate variants (not counted as separate icons)

| Variant type | Files |
|---|---|
${row('Size variants (16/32/48/64 of the same icon)', a.duplicates.sizeVariants)}
${row('Format variants (PNG renderings of bundled SVGs)', a.duplicates.formatVariants)}
${row('Resolution variants (@5x PNG exports)', a.duplicates.resolutionVariants)}
${row('Theme variants (dark, bundled alongside light)', a.duplicates.themeVariantsBundled)}
${row('Cross-category duplicates (identical artwork listed in two categories)', a.duplicates.crossCategoryDuplicates)}

Same file name with **different** artwork in two category folders is kept as separate icons: ${a.duplicates.sameNameDifferentArtwork.map((x: string) => `\`${x}\``).join(', ') || 'none'}.

## Missing, broken, excluded, failed

| | |
|---|---|
${row('Missing icons', a.missingIcons.length ? a.missingIcons.join(', ') : '0')}
${row('Broken icon references', a.brokenReferences.length || 0)}
${row('Icons that failed rendering', skipBrowser ? 'not run (--skip-browser)' : a.renderFailures.length)}
${row('Catalogue entries that failed drag-and-drop', skipBrowser ? 'not run (--skip-browser)' : a.dragFailures.length)}

Excluded package entries (not icon assets):

| Reason | Files |
|---|---|
${a.excludedAssets.map((e: any) => row(e.reason, e.count)).join('\n')}

Package notes: ${a.anomalies.length ? '\n\n' + a.anomalies.map((x: string) => `- ${x}`).join('\n') : 'none'}

## Acceptance checks

| Result | Check | Detail |
|---|---|---|
${a.checks.map((c: any) => `| ${c.pass ? '✅ PASS' : '❌ FAIL'} | ${c.description} | ${c.detail.replace(/\|/g, '\\|')} |`).join('\n')}

## Categories

| Requested category | In the official package | Icons | Note |
|---|---|---|---|
${a.categories.requested.map((c: any) => `| ${c.requested} | ${c.category ?? '—'} | ${c.icons} | ${c.note} |`).join('\n')}

Additional categories discovered in the package: ${a.categories.additionalInPackage.join(', ') || 'none'}.

## Mandatory components

| Family | Component | Representation | Catalogue item |
|---|---|---|---|
${a.mandatoryComponents.map((c: any) => `| ${c.family} | ${c.component} | ${kinds[c.representation]} | ${c.name} (\`${c.item}\`) |`).join('\n')}
${a.browser ? `
## Browser run (stage 5)

Standalone build opened from disk with networking disabled; ${a.browser.dragged.attempted} catalogue entries dragged through the real drag-and-drop handlers, ${a.browser.render.checked} canvas images decoded and painted, whole diagram exported as SVG (${(a.browser.exportSvg.bytes / 1048576).toFixed(1)} MiB, ${a.browser.exportSvg.images} embedded images), JSON (${a.browser.exportJson.embeddedIcons} embedded icons) and HTML. Network requests: ${a.browser.networkRequests.length}. Duration: ${(a.browser.durationMs / 1000).toFixed(1)} s.
` : ''}`;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
