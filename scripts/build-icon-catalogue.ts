/**
 * Build-time catalogue generator.
 *
 * Reads the vendored official AWS package (vendor/aws-icon-package/*.zip),
 * recursively discovers every asset and writes:
 *   icon-library/aws-icons-manifest.json   complete manifest (icons, categories, variants)
 *   icon-library/source-inventory.json     disposition of every file in the package
 *   icon-library/assets/**                 the bundled assets, byte-for-byte copies of the source
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildCatalogue } from '../src/icon-library/core/catalogue.ts';

const ROOT = resolve(import.meta.dirname, '..');
const VENDOR = join(ROOT, 'vendor', 'aws-icon-package');
const OUT = join(ROOT, 'icon-library');

export function locatePackage(): { zipPath: string; info: Record<string, any> } {
  const zips = existsSync(VENDOR) ? readdirSync(VENDOR).filter((f) => f.toLowerCase().endsWith('.zip')) : [];
  if (zips.length !== 1) {
    throw new Error(
      `Expected exactly one official package in ${VENDOR} (found ${zips.length}).\n` +
        'Run `npm run icons:fetch` (or `npm run icons:fetch -- --file <Icon-package.zip>` offline).',
    );
  }
  const infoPath = join(VENDOR, 'package-info.json');
  const info = existsSync(infoPath) ? JSON.parse(readFileSync(infoPath, 'utf8')) : {};
  return { zipPath: join(VENDOR, zips[0]), info: { ...info, fileName: zips[0] } };
}

async function main() {
  const { zipPath, info } = locatePackage();
  const bytes = new Uint8Array(readFileSync(zipPath));
  if (info.sha256) {
    const { createHash } = await import('node:crypto');
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== info.sha256) throw new Error(`Package checksum mismatch: expected ${info.sha256}, got ${actual}`);
  }
  console.log(`Building catalogue from ${zipPath}`);
  const build = await buildCatalogue(bytes, {
    packageInfo: {
      fileName: info.fileName,
      sourceUrl: info.sourceUrl,
      sourcePage: info.sourcePage,
      downloadedAt: info.downloadedAt,
    },
  });
  rmSync(join(OUT, 'assets'), { recursive: true, force: true });
  for (const [key, payload] of Object.entries(build.payloads)) {
    const file = join(OUT, 'assets', key);
    mkdirSync(dirname(file), { recursive: true });
    const meta = build.manifest.assets[key];
    writeFileSync(file, meta.mime === 'image/png' ? Buffer.from(payload, 'base64') : payload);
  }
  writeFileSync(join(OUT, 'aws-icons-manifest.json'), JSON.stringify(build.manifest, null, 1) + '\n');
  writeFileSync(join(OUT, 'source-inventory.json'), JSON.stringify(build.inventory, null, 1) + '\n');
  const s = build.manifest.stats;
  console.log(
    `Package ${build.manifest.package.version}: ${s.sourceEntries} entries, ${s.sourceImageFiles} image files -> ` +
      `${s.uniqueIcons} unique icons (${Object.entries(s.byKind).map(([k, v]) => `${v} ${k}`).join(', ')}), ` +
      `${s.bundledAssets} bundled assets, ${build.manifest.categories.length} categories.`,
  );
  if (build.manifest.anomalies.length) {
    console.log(`Anomalies (${build.manifest.anomalies.length}):`);
    for (const a of build.manifest.anomalies) console.log(`  - ${a}`);
  }
}

if (import.meta.main ?? process.argv[1]?.endsWith('build-icon-catalogue.ts')) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
