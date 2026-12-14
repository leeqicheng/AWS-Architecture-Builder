/**
 * Case-insensitive catalogue search supporting partial matches, abbreviations
 * and alternative names (aliases are generated into the manifest).
 */
import { normalizeForSearch } from './core/taxonomy.ts';

export interface Searchable {
  id: string;
  name: string;
  fullName: string;
  aliases: string[];
  /** Extra text: service, category names, kind, source label. */
  keywords: string[];
  kindRank: number; // lower ranks first on ties
}

interface Indexed {
  item: Searchable;
  name: string;
  full: string;
  aliases: string[];
  hay: string;
  tokens: string[];
}

const cache = new WeakMap<Searchable, Indexed>();

function index(item: Searchable): Indexed {
  let ix = cache.get(item);
  if (!ix) {
    const name = normalizeForSearch(item.name);
    const full = normalizeForSearch(item.fullName);
    const aliases = item.aliases.map(normalizeForSearch).filter(Boolean);
    const hay = [name, full, ...aliases, ...item.keywords.map(normalizeForSearch)].join(' | ');
    ix = { item, name, full, aliases, hay, tokens: [...new Set(hay.split(/[\s|]+/).filter(Boolean))] };
    cache.set(item, ix);
  }
  return ix;
}

/** Relevance score; 0 means no match. */
export function score(item: Searchable, rawQuery: string): number {
  const q = normalizeForSearch(rawQuery);
  if (!q) return 1;
  const ix = index(item);
  const qCompact = q.replace(/ /g, '');
  const strip = (s: string) => s.replace(/^(amazon|aws) /, '');
  let s = 0;
  if (ix.name === q || strip(ix.name) === q || ix.full === q) s = 1000;
  else if (ix.aliases.includes(q)) s = 900;
  else if (ix.name.startsWith(q) || strip(ix.name).startsWith(q)) s = 700;
  else if (ix.aliases.some((a) => a.startsWith(q))) s = 600;
  else if (ix.full.includes(q) || ix.name.includes(q)) s = 500;
  else if (ix.aliases.some((a) => a.includes(q))) s = 400;
  else if (ix.aliases.some((a) => a.replace(/ /g, '') === qCompact) || ix.name.replace(/ /g, '') === qCompact) s = 380;
  else {
    const qt = q.split(' ');
    if (qt.every((t) => ix.tokens.some((tok) => tok.startsWith(t)))) s = 250;
    else if (ix.hay.includes(q)) s = 150;
    else if (qCompact.length >= 3 && ix.hay.replace(/[ |]/g, '').includes(qCompact)) s = 80;
  }
  if (s === 0) return 0;
  // Prefer shorter, more specific names, then the item kind order.
  return s - Math.min(ix.name.length, 60) / 100 - item.kindRank / 2;
}

export function search<T extends Searchable>(items: T[], query: string, limit = Infinity): T[] {
  if (!normalizeForSearch(query)) return items.slice(0, limit);
  const scored: Array<[T, number]> = [];
  for (const it of items) {
    const s = score(it, query);
    if (s > 0) scored.push([it, s]);
  }
  scored.sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name));
  return scored.slice(0, limit).map(([it]) => it);
}
