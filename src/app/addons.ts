/**
 * Loads add-ons: libraries too big for the single file, kept in assets/TAD/ beside the page.
 *
 * Nothing is fetched until a feature asks, only from that folder on the page's own site, and nothing
 * is used unless its size and SHA-256 match the list the build put into the page.
 */
import { sha256 } from './protect.ts';

export interface AddonFile {
  addon: string;
  name: string;
  size: number;
  sha256: string;
}

export type AddonState = 'found' | 'missing' | 'mismatch';

export const MISMATCH_MESSAGE =
  'The add-on folder holds different files than this version of the page expects. Upload the assets folder that came with this TAD.aspx.';
export const MISSING_MESSAGE =
  'The add-on folder (assets/TAD) was not found beside this page. Upload the assets folder that came with TAD.aspx to the same place as the page.';
/** Browsers do not let a page opened from disk read the files next to it. */
export const DISK_MESSAGE =
  'The add-on folder (assets/TAD) was not found: a page opened from disk cannot read it. Open TAD.aspx on a web site that has the assets folder beside it.';

export class AddonError extends Error {
  readonly kind: 'missing' | 'mismatch';
  constructor(kind: 'missing' | 'mismatch', message: string) {
    super(message);
    this.name = 'AddonError';
    this.kind = kind;
  }
}

/** Reads the list written by scripts/addon-files.ts. */
export function parseAddonList(text: string): AddonFile[] {
  return text
    .split('|')
    .slice(1, -1)
    .map((entry) => {
      const [addon, name, size, hash] = entry.split(':');
      return { addon, name, size: Number(size), sha256: hash };
    });
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** SharePoint answers for a missing file or an expired sign-in with a web page, sometimes as a success. */
function looksLikeWebPage(b: Uint8Array): boolean {
  return /^(\xef\xbb\xbf)?\s*</.test(String.fromCharCode(...b.subarray(0, 64)));
}

export interface AddonEnv {
  files: AddonFile[];
  /** The page's address; the folder is found relative to it. */
  pageUrl: () => string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Web Crypto, which plain-http pages do not have. */
  subtle: () => SubtleCrypto | undefined;
}

export interface LoadOptions {
  /** Load only these files of the add-on. */
  only?: string[];
  signal?: AbortSignal;
  /** Called as files arrive, from 0 to 1. */
  onProgress?: (fraction: number) => void;
}

export function createAddons(env: AddonEnv) {
  const cache = new Map<string, Uint8Array<ArrayBuffer>>();
  let state: AddonState | undefined;

  const filesOf = (addon: string) => env.files.filter((f) => f.addon === addon);
  const missing = () => new AddonError('missing', new URL(env.pageUrl()).protocol === 'file:' ? DISK_MESSAGE : MISSING_MESSAGE);

  async function fetchFile(file: AddonFile, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
    const cached = cache.get(file.name);
    if (cached) return cached;
    const page = new URL(env.pageUrl());
    if (!/^https?:$/.test(page.protocol)) throw missing();
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      // Raw bytes whatever type the server names; a redirect (to a sign-in or error page) is not followed.
      const res = await env.fetch(new URL(`assets/TAD/${file.name}`, page).href, { credentials: 'same-origin', cache: 'no-cache', redirect: 'error', signal });
      if (!res.ok) throw missing();
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      signal?.throwIfAborted();
      throw e instanceof AddonError ? e : missing();
    }
    let good = false;
    if (bytes.length === file.size) {
      const subtle = env.subtle();
      good = file.sha256 === hex(subtle ? new Uint8Array(await subtle.digest('SHA-256', bytes)) : sha256(bytes));
    }
    if (!good) throw looksLikeWebPage(bytes) ? missing() : new AddonError('mismatch', MISMATCH_MESSAGE);
    cache.set(file.name, bytes);
    return bytes;
  }

  async function load(addon: string, options: LoadOptions = {}): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
    const wanted = filesOf(addon).filter((f) => !options.only || options.only.includes(f.name));
    if (!wanted.length) throw missing();
    let done = 0;
    try {
      const loaded = await Promise.all(
        wanted.map(async (f) => {
          const bytes = await fetchFile(f, options.signal);
          options.onProgress?.(++done / wanted.length);
          return [f.name, bytes] as const;
        }),
      );
      state = 'found';
      return new Map(loaded);
    } catch (e) {
      if (e instanceof AddonError) state = e.kind;
      throw e;
    }
  }

  return {
    load,
    /** Whether the folder is there and current, judged by the add-on's smallest file. */
    async available(addon: string): Promise<boolean> {
      const smallest = filesOf(addon).sort((a, b) => a.size - b.size)[0];
      if (!smallest) return false;
      return load(addon, { only: [smallest.name] }).then(() => true, () => false);
    },
    /** What the last request found; undefined until something has asked. */
    state: () => state,
  };
}

declare const __ADDON_FILES__: string;

const addons = createAddons({
  files: parseAddonList(__ADDON_FILES__),
  pageUrl: () => location.href,
  fetch: (url, init) => fetch(url, init),
  subtle: () => globalThis.crypto?.subtle,
});

export const addonAvailable = addons.available;
export const loadAddon = addons.load;
export const addonState = addons.state;
