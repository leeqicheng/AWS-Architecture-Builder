import { createHash, webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AddonError, createAddons, DISK_MESSAGE, MISMATCH_MESSAGE, MISSING_MESSAGE, parseAddonList } from '../src/app/addons.ts';
import { parseTsv } from '../src/app/ocr.ts';

const good = new TextEncoder().encode('var TesseractCore = 1;\n');
const sha256 = createHash('sha256').update(good).digest('hex');
const files = [{ addon: 'ocr', name: 'a.bin', size: good.length, sha256 }];
const PAGE = 'http://sharepoint.test/sites/x/TAD.aspx?web=1#top';

function setup(serve: () => Response | Promise<Response>, { subtle = false, pageUrl = PAGE } = {}) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const addons = createAddons({
    files,
    pageUrl: () => pageUrl,
    subtle: () => (subtle ? (webcrypto.subtle as unknown as SubtleCrypto) : undefined),
    fetch: async (url, init) => {
      requests.push({ url, init });
      return serve();
    },
  });
  return { addons, requests };
}
const bytes = (b: Uint8Array, status = 200) => new Response(b.slice(), { status });

describe('add-on folder loader', () => {
  it('asks for nothing until a feature does', () => {
    const { addons, requests } = setup(() => bytes(good));
    expect(addons.state()).toBeUndefined();
    expect(requests).toHaveLength(0);
  });

  for (const subtle of [false, true]) {
    it(`accepts matching bytes (${subtle ? 'Web Crypto' : 'built-in SHA-256, as on plain http'})`, async () => {
      const { addons, requests } = setup(() => bytes(good), { subtle });
      expect((await addons.load('ocr')).get('a.bin')).toEqual(good);
      expect(addons.state()).toBe('found');
      expect(requests[0].url).toBe('http://sharepoint.test/sites/x/assets/TAD/a.bin');
      expect(requests[0].init).toMatchObject({ credentials: 'same-origin', redirect: 'error' });
      await addons.load('ocr');
      expect(requests).toHaveLength(1);
    });
  }

  const tampered = good.slice();
  tampered[3] ^= 1;
  const refused: Array<[string, () => Response | Promise<Response>, string]> = [
    ['one byte changed', () => bytes(tampered), MISMATCH_MESSAGE],
    ['wrong size', () => bytes(good.slice(1)), MISMATCH_MESSAGE],
    ['an HTML error page with status 200', () => new Response('\ufeff\r\n<!DOCTYPE html><html>Not found</html>'), MISSING_MESSAGE],
    ['status 404', () => bytes(good, 404), MISSING_MESSAGE],
    ['a failed request or redirect', () => Promise.reject(new TypeError('Failed to fetch')), MISSING_MESSAGE],
  ];
  for (const [name, serve, message] of refused) {
    it(`refuses ${name}`, async () => {
      const { addons, requests } = setup(serve);
      const error = await addons.load('ocr').catch((e) => e);
      expect(error).toBeInstanceOf(AddonError);
      expect(error.message).toBe(message);
      expect(addons.state()).toBe(message === MISSING_MESSAGE ? 'missing' : 'mismatch');
      // Nothing wrong is kept: the next request looks again.
      expect(await addons.available('ocr')).toBe(false);
      expect(requests).toHaveLength(2);
    });
  }

  it('does not try to read from disk', async () => {
    const { addons, requests } = setup(() => bytes(good), { pageUrl: 'file:///C:/app/page.html' });
    await expect(addons.load('ocr')).rejects.toThrow(DISK_MESSAGE);
    expect(requests).toHaveLength(0);
  });

  it('stops with an AbortError when cancelled', async () => {
    const abort = new AbortController();
    const { addons } = setup(() => {
      abort.abort();
      return Promise.reject(abort.signal.reason);
    });
    await expect(addons.load('ocr', { signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(addons.state()).toBeUndefined();
  });

  it('reads the list the build writes', () => {
    expect(parseAddonList(`AWSAB-ADDONS|ocr:a.bin:${good.length}:${sha256}|END`)).toEqual(files);
  });
});

describe('text recognition result', () => {
  it('groups words into lines with boxes', () => {
    const tsv = [
      '4\t1\t1\t1\t1\t0\t10\t20\t100\t12\t-1\t',
      '5\t1\t1\t1\t1\t1\t10\t20\t40\t12\t90\tPrivate',
      '5\t1\t1\t1\t1\t2\t56\t21\t44\t13\t80\tsubnet',
      '5\t1\t2\t1\t1\t1\t200\t90\t20\t10\t70\tS3',
      '5\t1\t3\t1\t1\t1\t0\t0\t5\t5\t0\t ',
      '',
    ].join('\n');
    const lines = parseTsv(tsv);
    expect(lines.map((l) => l.text)).toEqual(['Private subnet', 'S3']);
    expect(lines[0]).toMatchObject({ x: 10, y: 20, w: 90, h: 14, confidence: 85, block: 1 });
    expect(lines[0].words).toHaveLength(2);
    expect(lines[1].block).toBe(2);
  });
});
