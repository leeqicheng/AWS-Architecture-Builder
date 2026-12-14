/**
 * Offline library updates: compares an installed catalogue with a newly
 * imported official package and merges them so existing diagrams keep working.
 */
import type { IconEntry, IconManifest } from './types.ts';

export interface LibraryDiff {
  added: IconEntry[];
  removed: IconEntry[];
  updated: Array<{ before: IconEntry; after: IconEntry; changes: string[] }>;
  renamed: Array<{ before: IconEntry; after: IconEntry }>;
  unchanged: number;
}

function hashOf(m: IconManifest, icon: IconEntry, theme: 'light' | 'dark'): string | undefined {
  const key = theme === 'dark' ? icon.assets.dark : icon.assets.light;
  return key ? m.assets[key]?.sha256 : undefined;
}

export function diffManifests(oldM: IconManifest, newM: IconManifest): LibraryDiff {
  const oldActive = oldM.icons.filter((i) => i.status !== 'legacy');
  const oldById = new Map(oldActive.map((i) => [i.id, i]));
  const newById = new Map(newM.icons.map((i) => [i.id, i]));
  let added = newM.icons.filter((i) => !oldById.has(i.id));
  let removed = oldActive.filter((i) => !newById.has(i.id));
  const updated: LibraryDiff['updated'] = [];
  let unchanged = 0;
  for (const after of newM.icons) {
    const before = oldById.get(after.id);
    if (!before) continue;
    const changes: string[] = [];
    if (hashOf(oldM, before, 'light') !== hashOf(newM, after, 'light')) changes.push('artwork');
    if (hashOf(oldM, before, 'dark') !== hashOf(newM, after, 'dark')) changes.push(after.assets.dark ? (before.assets.dark ? 'dark artwork' : 'dark variant added') : 'dark variant removed');
    if (before.fullName !== after.fullName) changes.push('name');
    if (before.categories.join() !== after.categories.join()) changes.push('categories');
    if (changes.length) updated.push({ before, after, changes });
    else unchanged++;
  }
  // Renames: a removed icon whose artwork (or source name, case-insensitively) reappears under a new id.
  const renamed: LibraryDiff['renamed'] = [];
  const addedByHash = new Map<string, IconEntry>();
  for (const a of added) {
    const h = hashOf(newM, a, 'light');
    if (h && !addedByHash.has(h)) addedByHash.set(h, a);
  }
  for (const r of removed) {
    const h = hashOf(oldM, r, 'light');
    const match =
      (h && addedByHash.get(h)) ||
      added.find((a) => a.kind === r.kind && a.sourceName.toLowerCase().replace(/[^a-z0-9]/g, '') === r.sourceName.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (match && !renamed.some((x) => x.after === match)) renamed.push({ before: r, after: match });
  }
  const renamedOld = new Set(renamed.map((r) => r.before.id));
  const renamedNew = new Set(renamed.map((r) => r.after.id));
  removed = removed.filter((r) => !renamedOld.has(r.id));
  added = added.filter((a) => !renamedNew.has(a.id));
  return { added, removed, updated, renamed, unchanged };
}

/**
 * Produces the library to install: the new package's icons, plus every icon
 * that is no longer in the package retained as `legacy` (hidden from normal
 * browsing but still resolvable, so existing diagrams render unchanged), plus
 * rename redirects.
 */
export function mergeForInstall(
  oldM: IconManifest,
  oldPayloads: Record<string, string>,
  oldRenames: Record<string, string>,
  newM: IconManifest,
  newPayloads: Record<string, string>,
  diff: LibraryDiff,
): { manifest: IconManifest; payloads: Record<string, string>; renames: Record<string, string> } {
  const renames: Record<string, string> = { ...oldRenames };
  for (const r of diff.renamed) renames[r.before.id] = r.after.id;
  // Chains: anything that pointed at a now-renamed id follows to the new id.
  for (const k of Object.keys(renames)) {
    let v = renames[k];
    for (let i = 0; i < 10 && renames[v]; i++) v = renames[v];
    renames[k] = v;
  }
  const newIds = new Set(newM.icons.map((i) => i.id));
  const icons: IconEntry[] = newM.icons.map((i) => ({ ...i, status: 'active' as const }));
  const assets = { ...newM.assets };
  const payloads = { ...newPayloads };
  const legacy = oldM.icons.filter((i) => !newIds.has(i.id) && !renames[i.id]);
  // Previously legacy icons stay legacy; newly removed icons become legacy.
  for (const icon of legacy) {
    const keys = [icon.assets.light, icon.assets.dark].filter((k): k is string => !!k);
    const remap: Record<string, string> = {};
    for (const k of keys) {
      const legacyKey = k.startsWith('legacy/') ? k : `legacy/${oldM.package.version}/${k}`;
      remap[k] = legacyKey;
      assets[legacyKey] = { ...oldM.assets[k], key: legacyKey };
      payloads[legacyKey] = oldPayloads[k];
    }
    icons.push({
      ...icon,
      status: 'legacy',
      lastSeenIn: icon.lastSeenIn ?? oldM.package.version,
      assets: { light: remap[icon.assets.light], ...(icon.assets.dark ? { dark: remap[icon.assets.dark] } : {}) },
    });
  }
  const manifest: IconManifest = {
    ...newM,
    icons,
    assets,
    anomalies: [...newM.anomalies],
    stats: { ...newM.stats, bundledAssets: Object.keys(assets).length },
  };
  return { manifest, payloads, renames };
}
