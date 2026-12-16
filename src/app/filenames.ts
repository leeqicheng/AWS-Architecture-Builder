/** File names for saving and exporting. */

/** A file name without its folder and without characters Windows does not allow. */
export function safeFileName(name: string): string {
  return (name.split(/[\\/]/).pop() ?? '').replace(/[<>:"|?*\u0000-\u001f]/g, '').trim().slice(0, 200);
}

/** A file name without its extension (".awsarch.json" counts as one). */
export function stripExtension(name: string): string {
  const stem = /\.awsarch\.json$/i.test(name) ? name.replace(/\.awsarch\.json$/i, '') : name.replace(/\.[^.]*$/, '');
  return stem || 'diagram';
}

/**
 * The name to save a diagram under: the file it was opened from (or last saved as), so saving gives the
 * same name. A draw.io file or picture keeps its name but is saved as a diagram file.
 */
export function saveFileName(opened: string | undefined, fallbackStem: string): string {
  const f = opened ? safeFileName(opened) : '';
  if (/\.json$/i.test(f)) return f;
  if (f) return `${stripExtension(f)}.awsarch.json`;
  return `${fallbackStem}.awsarch.json`;
}
