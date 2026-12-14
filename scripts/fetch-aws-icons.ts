/**
 * Development-time download of the official AWS Architecture Icons package.
 *
 *   npm run icons:fetch                  # discover the latest package on the official page and download it
 *   npm run icons:fetch -- --file x.zip  # register a package you downloaded yourself (fully offline)
 *
 * The application itself never contacts the internet; this script is only run
 * by developers to refresh the vendored source package.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const VENDOR = join(ROOT, 'vendor', 'aws-icon-package');
const OFFICIAL_PAGE = 'https://aws.amazon.com/architecture/icons/';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  mkdirSync(VENDOR, { recursive: true });
  const local = arg('--file');
  let bytes: Buffer;
  let fileName: string;
  let sourceUrl: string | undefined;
  if (local) {
    bytes = readFileSync(local);
    fileName = basename(local);
    sourceUrl = arg('--source-url');
  } else {
    console.log(`Reading ${OFFICIAL_PAGE}`);
    const page = await (await fetch(OFFICIAL_PAGE)).text();
    const urls = [...new Set(page.match(/https:\/\/[^"'\s<>]+Icon-package[^"'\s<>]*\.zip/gi) ?? [])];
    if (urls.length === 0) throw new Error('No Icon-package_*.zip link found on the official page');
    if (urls.length > 1) console.warn(`Several packages linked; using the first:\n  ${urls.join('\n  ')}`);
    sourceUrl = urls[0];
    console.log(`Downloading ${sourceUrl}`);
    const res = await fetch(sourceUrl);
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    bytes = Buffer.from(await res.arrayBuffer());
    // Strip the CDN content hash: Icon-package_07312026.<hash>.zip -> Icon-package_07312026.zip
    fileName = basename(new URL(sourceUrl).pathname).replace(/\.[0-9a-f]{32,}\.zip$/i, '.zip');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  for (const f of readdirSync(VENDOR)) if (f.endsWith('.zip')) rmSync(join(VENDOR, f));
  const target = join(VENDOR, fileName);
  if (local) copyFileSync(local, target);
  else writeFileSync(target, bytes);
  const info = {
    fileName,
    sourcePage: OFFICIAL_PAGE,
    sourceUrl: sourceUrl ?? 'local file',
    downloadedAt: new Date().toISOString(),
    sha256,
    bytes: bytes.byteLength,
  };
  writeFileSync(join(VENDOR, 'package-info.json'), JSON.stringify(info, null, 2) + '\n');
  console.log(`Saved ${target}\nSHA-256 ${sha256}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
