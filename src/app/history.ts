/**
 * Undo snapshots without embedded artwork. Pictures and icon payloads can be
 * megabytes, so a tab keeps each one once and its history strings only say
 * which of them a state used.
 */
import { usedIconRefs, type Diagram, type EmbeddedIcon } from './model.ts';
import type { FileShape } from './file-shapes.ts';

/** The artwork of one open tab. It only grows, so undo can always bring a picture back. */
export class Artwork {
  private versions = new Map<string, EmbeddedIcon[]>();

  /** Keeps an icon and returns its number under this key. Different artwork under the same key
   *  (possible after an undo and a paste) gets its own number, so older states still find theirs. */
  keep(key: string, icon: EmbeddedIcon): number {
    let list = this.versions.get(key);
    if (!list) this.versions.set(key, (list = []));
    let i = list.indexOf(icon);
    if (i < 0) i = list.findIndex((o) => o.payload === icon.payload && o.mime === icon.mime && o.name === icon.name && o.provenance === icon.provenance);
    if (i < 0) i = list.push(icon) - 1;
    return i;
  }

  get(key: string, version: number): EmbeddedIcon | undefined {
    return this.versions.get(key)?.[version];
  }

  private shapes = new Map<string, FileShape[]>();

  /** The same for the outlines of file shapes, which can be megabytes too. */
  keepShape(key: string, shape: FileShape): number {
    let list = this.shapes.get(key);
    if (!list) this.shapes.set(key, (list = []));
    let i = list.indexOf(shape);
    if (i < 0) {
      const text = JSON.stringify(shape);
      i = list.findIndex((o) => JSON.stringify(o) === text);
    }
    if (i < 0) i = list.push(shape) - 1;
    return i;
  }

  shape(key: string, version: number): FileShape | undefined {
    return this.shapes.get(key)?.[version];
  }
}

/** The diagram as a small string: in place of its artwork, the numbers of the referenced entries. */
export function snapshot(d: Diagram, artwork: Artwork): string {
  const used: Record<string, number> = Object.create(null);
  let any = false;
  for (const ref of usedIconRefs(d)) {
    for (const key of [ref, `${ref}#dark`]) {
      if (!d.embeddedIcons || !Object.hasOwn(d.embeddedIcons, key)) continue;
      used[key] = artwork.keep(key, d.embeddedIcons[key]);
      any = true;
    }
  }
  const shapes = d.fileShapes && Object.fromEntries(Object.entries(d.fileShapes).map(([k, s]) => [k, artwork.keepShape(k, s)]));
  // Spreading keeps the property order; JSON leaves out an undefined value.
  return JSON.stringify(d.embeddedIcons || shapes ? { ...d, ...(d.embeddedIcons ? { embeddedIcons: any ? used : undefined } : {}), ...(shapes ? { fileShapes: shapes } : {}) } : d);
}

/** The diagram a snapshot was taken of, with the artwork it references. */
export function restoreSnapshot(json: string, artwork: Artwork): Diagram {
  const d = JSON.parse(json) as Diagram;
  if (d.fileShapes) {
    const kept = Object.entries(d.fileShapes as unknown as Record<string, number>).flatMap(([k, v]) => {
      const shape = artwork.shape(k, v);
      return shape ? [[k, shape] as const] : [];
    });
    d.fileShapes = Object.fromEntries(kept);
  }
  const used = d.embeddedIcons as unknown as Record<string, number> | undefined;
  if (!used) return d;
  const icons: Record<string, EmbeddedIcon> = Object.create(null);
  for (const [key, version] of Object.entries(used)) {
    const icon = artwork.get(key, version);
    if (icon) icons[key] = icon;
  }
  d.embeddedIcons = icons;
  return d;
}
