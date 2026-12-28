/**
 * Edit password for saved diagrams.
 *
 * Anyone can open and view a protected diagram; editing needs the password. The file stores a salted
 * PBKDF2-SHA256 check value, never the password, plus an HMAC of the diagram's content made with a key
 * only the password gives. So:
 * - without the password the app opens the diagram view-only;
 * - a change made outside the app (in a text editor) without the password is detected when the
 *   diagram is next unlocked.
 * The diagram itself is not encrypted (it has to stay viewable), so this guards against casual and
 * accidental edits, not against someone who rewrites the file by hand and removes the protection.
 *
 * SHA-256, HMAC and PBKDF2 are implemented here as well as taken from Web Crypto, because Web Crypto is
 * missing from pages served over plain http (for example some intranet sites). Both give the same result.
 */
import { validateDiagram, type Diagram } from './model.ts';

export interface Protection {
  v: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  /** Base64 salt. */
  salt: string;
  /** Base64 SHA-256 of the first half of the derived key: proves a password is right. */
  check: string;
  /** Base64 HMAC-SHA256 of the diagram content, keyed with the second half of the derived key. */
  mac: string;
}

/** What unlocking yields: kept in memory only, never saved. */
export interface EditKey {
  check: string;
  macKey: Uint8Array;
}

export const ITERATIONS = 60_000;
const MIN_ITERATIONS = 1_000;
const MAX_ITERATIONS = 1_000_000;

/* ------------------------------------------------------------- SHA-256 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const W = new Uint32Array(64);

/** Runs the compression function over 64-byte blocks of `m` (whose length is a multiple of 64). */
function compress(h: Uint32Array, m: Uint8Array): void {
  for (let off = 0; off < m.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = (m[off + 4 * i] << 24) | (m[off + 4 * i + 1] << 16) | (m[off + 4 * i + 2] << 8) | m[off + 4 * i + 3];
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
}

const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

function pad(data: Uint8Array, prefixLen: number): Uint8Array {
  const total = Math.ceil((data.length + 9) / 64) * 64;
  const m = new Uint8Array(total);
  m.set(data);
  m[data.length] = 0x80;
  const bits = (data.length + prefixLen) * 8;
  const view = new DataView(m.buffer);
  view.setUint32(total - 8, Math.floor(bits / 2 ** 32));
  view.setUint32(total - 4, bits >>> 0);
  return m;
}

function digest(h: Uint32Array): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) new DataView(out.buffer).setUint32(4 * i, h[i]);
  return out;
}

export function sha256(data: Uint8Array): Uint8Array {
  const h = new Uint32Array(IV);
  compress(h, pad(data, 0));
  return digest(h);
}

/** HMAC-SHA256 with its key schedule worked out once, for the many calls PBKDF2 makes. */
function hmacState(key: Uint8Array): (msg: Uint8Array) => Uint8Array {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha256(key) : key);
  const inner = new Uint32Array(IV);
  const outer = new Uint32Array(IV);
  compress(inner, k.map((b) => b ^ 0x36));
  compress(outer, k.map((b) => b ^ 0x5c));
  return (msg) => {
    const hi = new Uint32Array(inner);
    compress(hi, pad(msg, 64));
    const ho = new Uint32Array(outer);
    compress(ho, pad(digest(hi), 64));
    return digest(ho);
  };
}

export function hmacSha256(key: Uint8Array, msg: Uint8Array): Uint8Array {
  return hmacState(key)(msg);
}

/** PBKDF2-HMAC-SHA256 in plain script (used when Web Crypto is unavailable). */
export function pbkdf2Js(password: Uint8Array, salt: Uint8Array, iterations: number, length: number): Uint8Array {
  const prf = hmacState(password);
  const out = new Uint8Array(length);
  for (let block = 1, pos = 0; pos < length; block++) {
    const s = new Uint8Array(salt.length + 4);
    s.set(salt);
    new DataView(s.buffer).setUint32(salt.length, block);
    let u = prf(s);
    const t = u.slice();
    for (let i = 1; i < iterations; i++) {
      u = prf(u);
      for (let j = 0; j < 32; j++) t[j] ^= u[j];
    }
    out.set(t.subarray(0, Math.min(32, length - pos)), pos);
    pos += 32;
  }
  return out;
}

async function pbkdf2(password: Uint8Array, salt: Uint8Array, iterations: number, length: number): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    try {
      const key = await subtle.importKey('raw', password as BufferSource, 'PBKDF2', false, ['deriveBits']);
      return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, length * 8));
    } catch {
      // Fall through to the script version.
    }
  }
  return pbkdf2Js(password, salt, iterations, length);
}

/* ------------------------------------------------------------- helpers */

const enc = (s: string) => new TextEncoder().encode(s);

export function toB64(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

/** JSON with object keys sorted, so the same content always gives the same bytes. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** What the content signature covers: the drawing itself (icon artwork snapshots are left out). */
function content(d: Diagram): Uint8Array {
  // Signed in the form a saved file is read back in, so reopening the file gives the same bytes.
  const n = validateDiagram(JSON.parse(JSON.stringify({ ...d, embeddedIcons: undefined, protection: undefined })));
  // Absent shapes leave no key, so signatures made before there were any still match.
  return enc(stable({ name: n.name, nodes: n.nodes, edges: n.edges, fileShapes: n.fileShapes }));
}

function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

/* ------------------------------------------------------------- API */

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<EditKey> {
  const bits = await pbkdf2(enc(password.normalize('NFC')), salt, iterations, 64);
  return { check: toB64(sha256(bits.subarray(0, 32))), macKey: bits.slice(32) };
}

export function sign(key: EditKey, d: Diagram): string {
  return toB64(hmacSha256(key.macKey, content(d)));
}

/** Protects a diagram with a new password; returns the protection to store and the key to edit with. */
export async function protect(d: Diagram, password: string, iterations = ITERATIONS): Promise<{ protection: Protection; key: EditKey }> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const key = await derive(password, salt, iterations);
  return { protection: { v: 1, kdf: 'PBKDF2-SHA256', iterations, salt: toB64(salt), check: key.check, mac: sign(key, d) }, key };
}

/** The edit key if the password is right, otherwise null. `intact` says whether the content still matches its signature. */
export async function unlock(d: Diagram, password: string): Promise<{ key: EditKey; intact: boolean } | null> {
  const p = d.protection;
  if (!p) return null;
  const key = await derive(password, fromB64(p.salt), p.iterations);
  if (!equal(key.check, p.check)) return null;
  return { key, intact: equal(sign(key, d), p.mac) };
}

/** Whether `key` belongs to the diagram's current protection. */
export function keyFits(d: Diagram, key: EditKey | null): boolean {
  return !!key && !!d.protection && equal(key.check, d.protection.check);
}

/** A well-formed protection record, or undefined. */
export function sanitizeProtection(p: unknown): Protection | undefined {
  const x = p as Protection;
  const b64 = (s: unknown, len?: number) => {
    if (typeof s !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(s)) return false;
    try {
      return len === undefined || fromB64(s).length === len;
    } catch {
      return false;
    }
  };
  if (!x || typeof x !== 'object' || x.v !== 1 || x.kdf !== 'PBKDF2-SHA256') return undefined;
  if (!Number.isInteger(x.iterations) || x.iterations < MIN_ITERATIONS || x.iterations > MAX_ITERATIONS) return undefined;
  if (!b64(x.salt) || !b64(x.check, 32) || !b64(x.mac, 32)) return undefined;
  return { v: 1, kdf: 'PBKDF2-SHA256', iterations: x.iterations, salt: x.salt, check: x.check, mac: x.mac };
}
