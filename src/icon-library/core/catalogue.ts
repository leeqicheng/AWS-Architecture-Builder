/**
 * Catalogue generator core: turns the official AWS Architecture Icons package
 * (a ZIP) into a deduplicated, searchable icon manifest plus asset payloads.
 *
 * The package is the single source of truth. Every file in the archive is
 * accounted for in the returned inventory: it is either the primary asset of
 * an icon, a bundled theme variant, a redundant size/format/resolution variant
 * of an icon, or an explicitly excluded non-icon file with a reason. Unknown
 * folders, categories and services are included automatically.
 */
import { readZip, type ZipEntry } from './zip.ts';
import { bytesToBase64, inspectSvg, pngSize, sanitizeSvg, sha256Hex, svgSize } from './svg.ts';
import { canonicalCategoryId, categoryInfo, generateAliases, humanize, slugify } from './taxonomy.ts';
import type {
  AssetMeta,
  CatalogueBuild,
  CategoryEntry,
  IconEntry,
  IconKind,
  InventoryRecord,
  PackageInfo,
  SourceVariant,
  Theme,
} from './types.ts';

export const GENERATOR_VERSION = 'aws-icon-catalogue/1.0';

interface ParsedFile {
  path: string;
  entry: ZipEntry;
  format: 'svg' | 'png';
  kind: IconKind;
  prefix: string; // 'Arch' | 'Res' | 'Arch-Category' | ''
  nameTokens: string[];
  categorySlug: string | null;
  size: number | null;
  scale: number;
  theme: Theme | null;
  trimmed: boolean;
}

const SECTION_PATTERNS: Array<[RegExp, IconKind]> = [
  [/^Architecture-Service-Icons/i, 'service'],
  [/^Resource-Icons/i, 'resource'],
  [/^Category-Icons/i, 'category'],
  [/^Architecture-Group-Icons/i, 'group'],
];

/** Returns the reason a path is not an icon asset, or null if it is. */
export function exclusionReason(path: string): string | null {
  const segs = path.split('/');
  const base = segs[segs.length - 1];
  if (segs.some((s) => s === '__MACOSX')) return 'macOS resource-fork metadata (__MACOSX), not an image';
  if (base === '.DS_Store') return 'macOS Finder metadata (.DS_Store), not an image';
  if (base.startsWith('._')) return 'macOS AppleDouble metadata, not an image';
  if (base === 'Thumbs.db' || base === 'desktop.ini') return 'Windows folder metadata, not an image';
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';
  if (ext !== 'svg' && ext !== 'png') return `not an icon image asset (.${ext || 'no extension'}); recorded for review`;
  return null;
}

/** Parse an icon file path from the package. Never throws: unknown layouts get best-effort metadata. */
export function parseIconPath(path: string): Omit<ParsedFile, 'entry'> {
  const segs = path.split('/');
  const file = segs[segs.length - 1];
  const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase() as 'svg' | 'png';
  let stem = file.slice(0, file.lastIndexOf('.'));
  let tokens = stem.split('_');
  let trimmed = false;
  tokens = tokens.map((t) => {
    const tt = t.trim();
    if (tt !== t) trimmed = true;
    return tt;
  }).filter((t, i) => t !== '' || i === 0);

  // Trailing size / theme / scale tokens, in any order (e.g. `_48_Light`, `_Dark_64`, `_64@5x`).
  let size: number | null = null;
  let scale = 1;
  let theme: Theme | null = null;
  for (;;) {
    const last = tokens[tokens.length - 1];
    if (tokens.length < 2 || last === undefined) break;
    const m = last.match(/^(\d{2,3})(?:@(\d)x)?$/);
    if (m && size === null) {
      size = parseInt(m[1], 10);
      if (m[2]) scale = parseInt(m[2], 10);
      tokens.pop();
      continue;
    }
    if (/^(light|dark)$/i.test(last) && theme === null) {
      theme = last.toLowerCase() as Theme;
      tokens.pop();
      continue;
    }
    break;
  }

  // Kind from the package section folder, falling back to the filename prefix.
  let kind: IconKind | null = null;
  for (const s of segs.slice(0, -1)) {
    for (const [re, k] of SECTION_PATTERNS) if (re.test(s)) kind = kind ?? k;
  }
  let prefix = '';
  if (/^Arch-Category$/i.test(tokens[0])) prefix = 'Arch-Category';
  else if (/^Arch$/i.test(tokens[0])) prefix = 'Arch';
  else if (/^Res$/i.test(tokens[0])) prefix = 'Res';
  if (prefix) tokens = tokens.slice(1);
  if (!kind) kind = prefix === 'Arch-Category' ? 'category' : prefix === 'Arch' ? 'service' : prefix === 'Res' ? 'resource' : 'group';

  // Category from `Arch_<Category>` / `Res_<Category>` folders (ignoring size/theme folders like `Res_48_Light`).
  let categorySlug: string | null = null;
  for (const s of segs.slice(0, -1)) {
    const m = s.match(/^(?:Arch|Res)_(.+)$/);
    if (m && !/^\d+(_(Light|Dark))?$/i.test(m[1])) categorySlug = m[1];
  }
  if (kind === 'category') categorySlug = tokens.join('_');
  if (kind === 'group') categorySlug = 'architecture-groups';
  if (categorySlug && /^general([-_ ]icons)?$/i.test(categorySlug) && (kind === 'service' || kind === 'resource')) kind = 'general';

  stem = tokens.join('_');
  return { path, format: ext, kind, prefix, nameTokens: tokens, categorySlug, size, scale, theme, trimmed };
}

/** Builds the display names of an icon from its filename tokens. */
function describe(kind: IconKind, tokens: string[], serviceNames: string[]): { name: string; fullName: string; service?: string; resource?: string } {
  const human = tokens.map(humanize);
  if (kind === 'resource' || kind === 'general') {
    if (human.length >= 2) {
      const service = human[0];
      const resource = human.slice(1).join(' ');
      return { name: resource, fullName: `${service} ${resource}`, service, resource };
    }
    // `Res_Amazon-Route-53-Hosted-Zone`: find the longest known service name prefix.
    const whole = human[0];
    const svc = serviceNames
      .filter((s) => whole.toLowerCase().startsWith(s.toLowerCase() + ' '))
      .sort((a, b) => b.length - a.length)[0];
    if (svc) {
      const resource = whole.slice(svc.length).trim();
      return { name: resource, fullName: whole, service: svc, resource };
    }
    return { name: whole, fullName: whole };
  }
  const full = human.join(' ');
  if (kind === 'service') return { name: full, fullName: full, service: full };
  return { name: full, fullName: full };
}

interface Group {
  key: string;
  kind: IconKind;
  prefix: string;
  tokens: string[];
  categorySlug: string | null;
  files: Array<ParsedFile & { sha256: string; bytes: number; data: Uint8Array }>;
}

function pickPrimary(files: Group['files'], theme: Theme): Group['files'][number] | undefined {
  const pool = files.filter((f) => (theme === 'dark' ? f.theme === 'dark' : f.theme !== 'dark'));
  const svgs = pool.filter((f) => f.format === 'svg').sort((a, b) => (b.size ?? 0) - (a.size ?? 0) || a.path.localeCompare(b.path));
  if (svgs.length) return svgs[0];
  const pngs = pool
    .filter((f) => f.format === 'png')
    .sort((a, b) => (b.size ?? 0) * b.scale - (a.size ?? 0) * a.scale || a.path.localeCompare(b.path));
  return pngs[0];
}

export interface BuildOptions {
  packageInfo: Omit<PackageInfo, 'sha256' | 'bytes' | 'version'> & Partial<Pick<PackageInfo, 'version'>>;
  now?: Date;
  onProgress?: (done: number, total: number) => void;
}

export function versionFromFileName(fileName: string): string {
  const m = fileName.match(/(\d{8})/) ?? fileName.match(/(\d{4}[-_.]\d{2}[-_.]\d{2})/) ?? fileName.match(/_(Q\d_\d{4})/i);
  return m ? m[1] : fileName.replace(/\.zip$/i, '');
}

export async function buildCatalogue(zipBytes: Uint8Array, opts: BuildOptions): Promise<CatalogueBuild> {
  const entries = readZip(zipBytes);
  const inventory: InventoryRecord[] = [];
  const anomalies: string[] = [];
  const parsed: Array<ParsedFile & { sha256: string; bytes: number; data: Uint8Array }> = [];

  let done = 0;
  let fileCount = 0;
  for (const entry of entries) {
    if (entry.isDirectory) {
      inventory.push({ path: entry.path, disposition: 'directory', reason: 'folder entry' });
      continue;
    }
    fileCount++;
    const reason = exclusionReason(entry.path);
    if (reason) {
      inventory.push({ path: entry.path, disposition: 'excluded', reason, bytes: entry.size });
      if (reason.includes('recorded for review')) anomalies.push(`Unrecognised file type in package: ${entry.path}`);
      continue;
    }
    const data = await entry.read();
    const sha256 = await sha256Hex(data);
    const p = parseIconPath(entry.path);
    if (p.trimmed) anomalies.push(`Whitespace in official file name normalised: "${entry.path}"`);
    if (p.size === null) anomalies.push(`No size token in file name (treated as size-less): ${entry.path}`);
    parsed.push({ ...p, entry, sha256, bytes: data.byteLength, data });
    opts.onProgress?.(++done, entries.length);
  }

  // Group files that are the same icon (same kind, prefix and name; any size/theme/format/category).
  const groups = new Map<string, Group>();
  for (const f of parsed) {
    const key = `${f.kind}|${f.prefix}|${f.nameTokens.join('_').toLowerCase()}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, kind: f.kind, prefix: f.prefix, tokens: f.nameTokens, categorySlug: f.categorySlug, files: [] };
      groups.set(key, g);
    }
    g.files.push(f);
  }

  // Split groups whose copies in different category folders have different artwork.
  const finalGroups: Array<Group & { categories: string[]; duplicates: Group['files'] }> = [];
  for (const g of groups.values()) {
    const byCat = new Map<string, Group['files']>();
    for (const f of g.files) {
      const c = f.categorySlug ?? '';
      byCat.set(c, [...(byCat.get(c) ?? []), f]);
    }
    if (byCat.size <= 1) {
      finalGroups.push({ ...g, categories: [...byCat.keys()].filter(Boolean), duplicates: [] });
      continue;
    }
    // Compare the primary light SVG hash of each category copy.
    const sigs = new Map<string, string[]>();
    for (const [cat, files] of byCat) {
      const p = pickPrimary(files, 'light');
      const sig = p ? p.sha256 : cat;
      sigs.set(sig, [...(sigs.get(sig) ?? []), cat]);
    }
    if (sigs.size === 1) {
      const cats = [...byCat.keys()].sort();
      const keepCat = cats[0];
      finalGroups.push({
        ...g,
        files: byCat.get(keepCat)!,
        categories: cats.filter(Boolean),
        duplicates: cats.slice(1).flatMap((c) => byCat.get(c)!),
      });
    } else {
      anomalies.push(`"${g.tokens.join('_')}" has different artwork in ${byCat.size} category folders; kept as separate icons`);
      for (const [cat, files] of byCat) {
        finalGroups.push({ ...g, key: `${g.key}|${cat}`, files, categories: cat ? [cat] : [], duplicates: [] });
      }
    }
  }

  const serviceNames = [...new Set(finalGroups.filter((g) => g.kind === 'service').map((g) => g.tokens.map(humanize).join(' ')))];

  const icons: IconEntry[] = [];
  const assets: Record<string, AssetMeta> = {};
  const payloads: Record<string, string> = {};
  const usedIds = new Set<string>();
  const categoryMap = new Map<string, CategoryEntry>();
  const ensureCategory = (raw: string) => {
    const id = canonicalCategoryId(raw);
    let c = categoryMap.get(id);
    if (!c) {
      const info = categoryInfo(id);
      c = { id, name: info.name, aliases: info.aliases, sourceSlugs: [] };
      categoryMap.set(id, c);
    }
    if (!c.sourceSlugs.includes(raw)) c.sourceSlugs.push(raw);
    return c;
  };

  finalGroups.sort((a, b) => a.key.localeCompare(b.key));
  for (const g of finalGroups) {
    const nameSlug = slugify(g.tokens.join('.'));
    let id = `aws/${g.kind}/${nameSlug}`;
    const isSplit = groups.get(g.key) === undefined;
    if (isSplit) {
      // split group (different artwork per category): disambiguate with category
      id = `${id}~${slugify(g.files[0].categorySlug ?? 'x')}`;
    }
    if (usedIds.has(id)) id = `${id}~${slugify(g.prefix || 'x')}`;
    let n = 2;
    while (usedIds.has(id)) id = `${id.replace(/~\d+$/, '')}~${n++}`;
    usedIds.add(id);

    const cats = g.categories.map((c) => ensureCategory(c).id);
    if (g.kind === 'general' && !cats.includes('general')) cats.push(ensureCategory('General-Icons').id);
    const desc = describe(g.kind, g.tokens, serviceNames);
    if (isSplit && cats[0]) {
      // Same name, different official artwork per category: keep both, name them apart.
      const label = ` (${categoryInfo(cats[0]).name})`;
      desc.name += label;
      desc.fullName += label;
    }

    const light = pickPrimary(g.files, 'light') ?? pickPrimary(g.files, 'dark')!;
    const dark = pickPrimary(g.files, 'dark');
    const assetFor = async (f: (typeof parsed)[number], theme: Theme): Promise<string> => {
      const ext = f.format;
      const key = `${f.format}/${g.kind}/${id.split('/').slice(2).join('/').replace(/~/g, '--')}${theme === 'dark' && f !== light ? '.dark' : ''}.${ext}`;
      let payload: string;
      let width = 0;
      let height = 0;
      let sha = f.sha256;
      let bytes = f.bytes;
      if (f.format === 'svg') {
        const text = new TextDecoder().decode(f.data);
        const insp = inspectSvg(text);
        payload = text;
        if (!insp.ok) {
          payload = sanitizeSvg(text);
          sha = await sha256Hex(payload);
          bytes = new TextEncoder().encode(payload).byteLength;
          anomalies.push(`Sanitised ${f.path}: ${insp.issues.join(', ')}`);
        }
        ({ width, height } = svgSize(payload));
      } else {
        payload = bytesToBase64(f.data);
        ({ width, height } = pngSize(f.data));
      }
      assets[key] = { key, mime: f.format === 'svg' ? 'image/svg+xml' : 'image/png', sha256: sha, bytes, width, height, sourcePath: f.path };
      payloads[key] = payload;
      return key;
    };
    const lightKey = await assetFor(light, 'light');
    const darkKey = dark && dark !== light ? await assetFor(dark, 'dark') : undefined;

    const variants: SourceVariant[] = [...g.files, ...g.duplicates].map((f) => ({
      path: f.path,
      format: f.format,
      size: f.size,
      scale: f.scale,
      theme: f.theme,
      sha256: f.sha256,
      bytes: f.bytes,
    }));

    for (const f of g.files) {
      let disposition: InventoryRecord['disposition'];
      let reason: string | undefined;
      if (f === light) disposition = 'primary';
      else if (f === dark) disposition = 'theme-variant';
      else if (f.scale > 1) {
        disposition = 'resolution-variant';
        reason = `@${f.scale}x raster export of the same icon`;
      } else if (f.format === 'png') {
        disposition = 'format-variant';
        reason = `PNG rendering of the bundled vector icon (size ${f.size ?? '?'})`;
      } else {
        disposition = 'size-variant';
        reason = `size ${f.size} variant; bundled size is ${(f.theme === 'dark' ? dark : light)?.size}`;
      }
      inventory.push({ path: f.path, disposition, iconId: id, reason, sha256: f.sha256, bytes: f.bytes });
    }
    for (const f of g.duplicates) {
      inventory.push({
        path: f.path,
        disposition: 'cross-category-duplicate',
        iconId: id,
        reason: `identical artwork also listed under ${g.categories.join(', ')}`,
        sha256: f.sha256,
        bytes: f.bytes,
      });
    }

    const aliases = generateAliases(desc);
    icons.push({
      id,
      kind: g.kind,
      name: desc.name,
      fullName: desc.fullName,
      ...(desc.service ? { service: desc.service } : {}),
      ...(desc.resource ? { resource: desc.resource } : {}),
      categories: cats,
      aliases,
      assets: darkKey ? { light: lightKey, dark: darkKey } : { light: lightKey },
      sourceName: [g.prefix, ...g.tokens].filter(Boolean).join('_'),
      official: true,
      variants,
    });
  }

  // Link official category icons to their categories; add category names as aliases to icons.
  for (const icon of icons) {
    if (icon.kind === 'category') {
      const cat = categoryMap.get(icon.categories[0]);
      if (cat) {
        cat.iconId = icon.id;
        icon.name = cat.name;
        icon.fullName = `${cat.name} (category)`;
        icon.aliases = [...new Set([...icon.aliases, ...cat.aliases])];
      }
    }
  }
  ensureCategory('architecture-groups');

  icons.sort((a, b) => a.kind.localeCompare(b.kind) || a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));
  const categories = [...categoryMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const byKind = { service: 0, resource: 0, category: 0, group: 0, general: 0 } as Record<IconKind, number>;
  for (const i of icons) byKind[i.kind]++;

  const sha256 = await sha256Hex(zipBytes);
  const version = opts.packageInfo.version ?? versionFromFileName(opts.packageInfo.fileName);
  return {
    manifest: {
      schemaVersion: 1,
      generator: GENERATOR_VERSION,
      generatedAt: (opts.now ?? new Date()).toISOString(),
      package: { ...opts.packageInfo, version, sha256, bytes: zipBytes.byteLength },
      categories,
      icons,
      assets,
      stats: {
        sourceEntries: entries.length,
        sourceFiles: fileCount,
        sourceImageFiles: parsed.length,
        uniqueIcons: icons.length,
        byKind,
        bundledAssets: Object.keys(assets).length,
        excluded: inventory.filter((r) => r.disposition === 'excluded').length,
      },
      anomalies,
    },
    payloads,
    inventory: inventory.sort((a, b) => a.path.localeCompare(b.path)),
  };
}
