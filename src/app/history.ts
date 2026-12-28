/**
 * Undo snapshots without embedded artwork. Pictures and icon payloads can be
 * megabytes, so a tab keeps each one once and its history strings only say
 * which of them a state used.
 */
import { usedIconRefs, type Diagram, type EmbeddedIcon } from './model.ts';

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
  // Spreading keeps the property order; JSON leaves out an undefined value.
  return JSON.stringify(d.embeddedIcons ? { ...d, embeddedIcons: any ? used : undefined } : d);
}

/** The diagram a snapshot was taken of, with the artwork it references. */
export function restoreSnapshot(json: string, artwork: Artwork): Diagram {
  const d = JSON.parse(json) as Diagram;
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
