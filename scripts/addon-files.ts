/**
 * The add-on folder assets/TAD/: libraries too big for the single file, placed beside TAD.aspx.
 *
 * The build records each file's name, size and SHA-256 in the page (vite.config.ts), and the page
 * loads nothing that does not match, so the folder and the page must come from the same build.
 * Names are short, ASCII and end in .bin because SharePoint refuses some extensions on upload.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const CORE = 'node_modules/tesseract.js-core';

/** Every file the page may load. Bundled third-party files: keep THIRD-PARTY-NOTICES.md in step. */
export const ADDON_SOURCES: Array<{ addon: string; name: string; from: string }> = [
  { addon: 'ocr', name: 'tesseract.bin', from: `${CORE}/tesseract-core-lstm.js` },
  { addon: 'ocr', name: 'tesseract-wasm.bin', from: `${CORE}/tesseract-core-lstm.wasm` },
  { addon: 'ocr', name: 'tesseract-simd.bin', from: `${CORE}/tesseract-core-simd-lstm.js` },
  { addon: 'ocr', name: 'tesseract-simd-wasm.bin', from: `${CORE}/tesseract-core-simd-lstm.wasm` },
  // English, integer LSTM model, still gzipped (the worker unpacks it).
  { addon: 'ocr', name: 'eng-data.bin', from: 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz' },
];

/** The list as baked into the page: plain text without quotes, so minifying leaves it readable. */
export function addonList(): string {
  const entries = ADDON_SOURCES.map((s) => {
    const bytes = readFileSync(join(ROOT, s.from));
    return `${s.addon}:${s.name}:${bytes.length}:${createHash('sha256').update(bytes).digest('hex')}`;
  });
  return `AWSAB-ADDONS|${entries.join('|')}|END`;
}

/** Writes the folder afresh, with the licence notices as a text file. */
export function writeAddonFolder(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const s of ADDON_SOURCES) writeFileSync(join(dir, s.name), readFileSync(join(ROOT, s.from)));
  const notices = readFileSync(join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8').replace(/\r?\n/g, '\r\n');
  writeFileSync(join(dir, 'THIRD-PARTY-NOTICES.txt'), notices);
}
