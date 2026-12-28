/**
 * A picture on the clipboard (copied from PowerPoint, a screen capture tool, a web page), read from the
 * paste event itself: the page may be served over plain http, where navigator.clipboard.read is missing.
 */

/** Best first: PNG is lossless and Office offers it next to other formats. */
const TYPES = [
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/bmp', 'bmp'],
] as const;

/** The most useful picture among the clipboard's files and the name to open it under, or null. */
export function bestPicture<T extends { type: string }>(files: readonly T[]): { file: T; name: string } | null {
  for (const [type, extension] of TYPES) {
    const file = files.find((f) => f.type === type);
    if (file) return { file, name: `Pasted picture.${extension}` };
  }
  return null;
}

/** The pasted picture as a file, to be opened like one chosen from disk. Only valid during the event. */
export function pastedPicture(data: DataTransfer): File | null {
  let files = [...data.items].flatMap((item) => (item.kind === 'file' ? (item.getAsFile() ?? []) : []));
  if (!files.length) files = [...data.files];
  const best = bestPicture(files);
  return best && new File([best.file], best.name, { type: best.file.type });
}
