import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, readZip, writeZip } from '../src/icon-library/core/zip.ts';

const enc = new TextEncoder();
// Compressible, incompressible, empty and a name outside ASCII.
const files = [
  { path: 'a/text.xml', data: enc.encode('<x>'.repeat(5000)) },
  { path: 'random.bin', data: Uint8Array.from({ length: 4096 }, (_, i) => (i * 7919 + (i >> 3) * 31337 + Math.floor(Math.sin(i) * 1e6)) & 0xff) },
  { path: 'empty', data: new Uint8Array() },
  { path: 'ünï/[Content_Types].xml', data: enc.encode('hello') },
];

describe('the ZIP writer', () => {
  it('knows CRC-32', () => {
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('writes what the reader reads back byte for byte, with the right CRCs', async () => {
    const zip = await writeZip(files);
    const entries = readZip(zip);
    expect(entries.map((e) => e.path)).toEqual(files.map((f) => f.path));
    for (const [i, e] of entries.entries()) expect(await e.read()).toEqual(files[i].data);
    expect(entries[0].method).toBe(8);
    expect(entries[2].method).toBe(0);
    const view = new DataView(zip.buffer, zip.byteOffset);
    const crcs: number[] = [];
    for (let i = 0; i + 4 <= zip.length; i++) if (view.getUint32(i, true) === 0x02014b50) crcs.push(view.getUint32(i + 16, true));
    expect(crcs).toEqual(files.map((f) => crc32(f.data)));
  });

  it('is accepted by another reader, where one is installed', async () => {
    let python: string;
    try {
      execFileSync('python3', ['-I', '-c', 'import zipfile']);
      python = 'python3';
    } catch {
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'zip-'));
    try {
      const file = join(dir, 'a.zip');
      writeFileSync(file, await writeZip(files));
      const out = execFileSync(python, ['-I', '-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip(), len(z.namelist()))', file]).toString().trim();
      expect(out).toBe(`None ${files.length}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses an entry that holds more than it says', async () => {
    const zip = await writeZip([files[0]]);
    const view = new DataView(zip.buffer, zip.byteOffset);
    for (let i = 0; i + 46 < zip.length; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 10, true);
    await expect(readZip(zip)[0].read()).rejects.toThrow();
  });
});
