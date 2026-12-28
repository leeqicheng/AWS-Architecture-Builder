/**
 * Minimal, dependency-free ZIP reader and writer.
 *
 * Runs unchanged in Node (>= 22) and in modern browsers: it only relies on
 * `DecompressionStream('deflate-raw')`, `TextDecoder` and typed arrays. It is
 * used both by the build-time catalogue generator and by the in-app offline
 * icon library importer, so the official AWS package is parsed by exactly the
 * same code in both places.
 */

export interface ZipEntry {
  /** Path inside the archive, always using forward slashes. */
  path: string;
  isDirectory: boolean;
  compressedSize: number;
  size: number;
  method: number;
  /** Decompress and return the entry bytes. */
  read(): Promise<Uint8Array>;
}

const SIG_EOCD = 0x06054b50;
const SIG_CDH = 0x02014b50;
const SIG_LFH = 0x04034b50;

function findEocd(view: DataView): number {
  // EOCD is at least 22 bytes and may be followed by a comment of <= 65535 bytes.
  const min = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= min; i--) {
    if (view.getUint32(i, true) === SIG_EOCD) return i;
  }
  throw new Error('Not a ZIP archive (end of central directory not found)');
}

/** Inflates, giving up as soon as the output passes `limit`: a ZIP bomb declares less than it holds. */
async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new Error('ZIP entry is larger than it says');
    }
    chunks.push(value);
  }
  return concat(chunks, length);
}

function concat(chunks: Uint8Array[], length = chunks.reduce((n, c) => n + c.byteLength, 0)): Uint8Array {
  const out = new Uint8Array(length);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.byteLength;
  }
  return out;
}

export function readZip(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  const count = view.getUint16(eocd + 10, true);
  let cdOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) {
    throw new Error('ZIP64 archives are not supported');
  }
  const utf8 = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== SIG_CDH) throw new Error(`Corrupt ZIP central directory at ${p}`);
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const path = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    const isDirectory = path.endsWith('/');
    entries.push({
      path,
      isDirectory,
      compressedSize,
      size,
      method,
      async read() {
        if (view.getUint32(localOffset, true) !== SIG_LFH) throw new Error(`Corrupt local header for ${path}`);
        const lNameLen = view.getUint16(localOffset + 26, true);
        const lExtraLen = view.getUint16(localOffset + 28, true);
        const start = localOffset + 30 + lNameLen + lExtraLen;
        const raw = bytes.subarray(start, start + compressedSize);
        if (method === 0) return raw.slice();
        if (method === 8) {
          const out = await inflateRaw(raw, size);
          if (out.byteLength !== size) throw new Error(`Size mismatch for ${path}`);
          return out;
        }
        throw new Error(`Unsupported ZIP compression method ${method} for ${path}`);
      },
    });
  }
  return entries;
}

/* ------------------------------------------------------------- writing */

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Writes a ZIP archive: each file deflated, or stored when that is not smaller. No ZIP64. */
export async function writeZip(files: Array<{ path: string; data: Uint8Array }>): Promise<Uint8Array> {
  if (files.length >= 0xffff) throw new Error('Too many files for a ZIP archive');
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  // Fixed date (1 January 1980, the earliest a ZIP can hold): the same content gives the same bytes.
  const DATE = 0x21;
  for (const { path, data } of files) {
    const name = enc.encode(path);
    const packed = await deflateRaw(data);
    const store = packed.length >= data.length;
    const body = store ? data : packed;
    const crc = crc32(data);
    /** The fields the local and central headers share, from "version needed" on. */
    const common = (view: DataView, at: number) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, 0x0800, true); // names are UTF-8
      view.setUint16(at + 4, store ? 0 : 8, true);
      view.setUint16(at + 8, DATE, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, body.length, true);
      view.setUint32(at + 18, data.length, true);
      view.setUint16(at + 22, name.length, true);
    };
    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, SIG_LFH, true);
    common(lv, 4);
    const central = new Uint8Array(46);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, SIG_CDH, true);
    cv.setUint16(4, 20, true);
    common(cv, 6);
    cv.setUint32(42, offset, true);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
    if (offset >= 0xffffffff) throw new Error('Too large for a ZIP archive');
  }
  const directory = concat(centrals);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, SIG_EOCD, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, directory.length, true);
  ev.setUint32(16, offset, true);
  return concat([...locals, directory, end]);
}
