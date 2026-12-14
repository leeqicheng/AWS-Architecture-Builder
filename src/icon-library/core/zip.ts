/**
 * Minimal, dependency-free ZIP reader.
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

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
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
          const out = await inflateRaw(raw);
          if (out.byteLength !== size) throw new Error(`Size mismatch for ${path}`);
          return out;
        }
        throw new Error(`Unsupported ZIP compression method ${method} for ${path}`);
      },
    });
  }
  return entries;
}
