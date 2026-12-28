/**
 * Text recognition with Tesseract (tesseract.js-core, Apache-2.0) from the add-on folder.
 *
 * The library is driven directly from a small worker of this project (ocr-worker.js) rather than
 * through tesseract.js, whose loader fetches its parts by address. Here the verified bytes are the
 * only code and data the worker gets.
 */
import { loadAddon } from './addons.ts';
import workerSource from './ocr-worker.js?raw';

export interface OcrWord {
  text: string;
  /** Box in picture pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0 to 100. */
  confidence: number;
}

export interface OcrLine extends OcrWord {
  /** Lines with the same number belong to one block of text. */
  block: number;
  words: OcrWord[];
}

export interface OcrProgress {
  status: 'loading' | 'starting' | 'reading';
  /** 0 to 1 within the status. */
  progress: number;
}

export interface OcrOptions {
  onProgress?: (p: OcrProgress) => void;
  /** Aborting stops the worker and rejects with an AbortError. */
  signal?: AbortSignal;
  /** Tesseract's page segmentation mode; 11 (scattered words) unless set. */
  pageMode?: number;
}

/** Turns Tesseract's tab-separated result into lines of words. */
export function parseTsv(tsv: string): OcrLine[] {
  const lines = new Map<string, OcrLine>();
  for (const row of tsv.split('\n')) {
    const f = row.split('\t');
    // Level 5 rows are words; the columns before the box say which block, paragraph and line.
    if (f[0] !== '5') continue;
    const text = f.slice(11).join('\t').trim();
    if (!text) continue;
    const [x, y, w, h, confidence] = f.slice(6, 11).map(Number);
    const word: OcrWord = { text, x, y, w, h, confidence };
    const key = f.slice(1, 5).join('.');
    const line = lines.get(key);
    if (!line) {
      lines.set(key, { ...word, block: Number(f[2]), words: [word] });
      continue;
    }
    line.words.push(word);
    const right = Math.max(line.x + line.w, x + w);
    const bottom = Math.max(line.y + line.h, y + h);
    line.x = Math.min(line.x, x);
    line.y = Math.min(line.y, y);
    line.w = right - line.x;
    line.h = bottom - line.y;
    line.text += ` ${text}`;
    line.confidence = line.words.reduce((sum, word) => sum + word.confidence, 0) / line.words.length;
  }
  return [...lines.values()];
}

/** A few bytes of WebAssembly that use vector instructions: valid only where SIMD is supported. */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

async function pixels(image: ImageData | Blob): Promise<ImageData> {
  if (!(image instanceof Blob)) return image;
  try {
    const bitmap = await createImageBitmap(image);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    throw new Error('The picture could not be read.');
  }
}

export async function recogniseText(image: ImageData | Blob, options: OcrOptions = {}): Promise<OcrLine[]> {
  const { signal, onProgress } = options;
  signal?.throwIfAborted();
  const build = WebAssembly.validate(SIMD_PROBE) ? 'tesseract-simd' : 'tesseract';
  const files = await loadAddon('ocr', {
    only: [`${build}.bin`, `${build}-wasm.bin`, 'eng-data.bin'],
    signal,
    onProgress: (progress) => onProgress?.({ status: 'loading', progress }),
  });
  const { width, height, data } = await pixels(image);
  signal?.throwIfAborted();
  // One worker per picture: cancelling is ending it, and its memory is given back afterwards.
  const url = URL.createObjectURL(new Blob([files.get(`${build}.bin`)!, '\n;', workerSource], { type: 'text/javascript' }));
  const worker = new Worker(url);
  let abort = () => {};
  try {
    return await new Promise<OcrLine[]>((resolve, reject) => {
      abort = () => reject(signal!.reason);
      signal?.addEventListener('abort', abort);
      const fail = (why: string) => reject(new Error(`Text recognition failed: ${why}`));
      worker.onerror = (e) => fail(e.message || 'the worker did not start');
      worker.onmessage = ({ data: m }) => {
        if (m.type === 'progress') onProgress?.({ status: m.status, progress: m.progress });
        else if (m.type === 'done') resolve(parseTsv(m.tsv));
        else fail(m.message);
      };
      worker.postMessage({ wasm: files.get(`${build}-wasm.bin`), language: files.get('eng-data.bin'), width, height, rgba: data, pageMode: options.pageMode });
    });
  } finally {
    signal?.removeEventListener('abort', abort);
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}
