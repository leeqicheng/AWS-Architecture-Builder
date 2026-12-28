/**
 * Runtime icon library: the installed official catalogue plus resource shapes,
 * boundary presets, generic enterprise symbols and user custom icons, exposed
 * as one searchable list of draggable catalogue items.
 */
import type { CategoryEntry, IconEntry, IconManifest } from './core/types.ts';
import { categoryInfo } from './core/taxonomy.ts';
import { bytesToBase64 } from './core/svg.ts';
import { RESOURCE_SHAPES, resourceShapeSvg } from './resource-shapes.ts';
import { boundaryPresets, type BoundaryPreset } from './groups.ts';
import { ENTERPRISE_ICONS, ENTERPRISE_GENERAL_HINTS, SERVER_CLIENT_IDS } from './enterprise.ts';
import { search, type Searchable } from './search.ts';

export type ItemSource = 'aws' | 'shape' | 'boundary' | 'enterprise' | 'custom';

export interface CatalogItem extends Searchable {
  source: ItemSource;
  /** aws kind (service/resource/...) or the source name for non-AWS items. */
  kind: string;
  subtitle: string;
  categories: string[];
  official: boolean;
  legacy: boolean;
  assets: { light: string; dark?: string };
  boundary?: BoundaryPreset;
  icon?: IconEntry;
  /** Short provenance label shown in the UI and exports. */
  provenance: string;
}

export interface CustomIcon {
  id: string; // custom/<uuid>
  name: string;
  mime: 'image/svg+xml' | 'image/png';
  payload: string; // svg text or base64
  aliases: string[];
  createdAt: string;
}

export interface InstalledLibrary {
  manifest: IconManifest;
  payloads: Record<string, string>;
  /** Old icon id -> new icon id (detected renames across package updates). */
  renames: Record<string, string>;
  origin: 'bundled' | 'imported';
  installedAt?: string;
}

export const TABS = [
  { id: 'all', label: 'All AWS Icons' },
  { id: 'services', label: 'AWS Services' },
  { id: 'resources', label: 'AWS Resources' },
  { id: 'groups', label: 'AWS Architecture Groups' },
  { id: 'networking', label: 'AWS Networking' },
  { id: 'vpc-lattice', label: 'VPC Lattice' },
  { id: 'security', label: 'AWS Security' },
  { id: 'server-clients', label: 'Servers & Clients' },
  { id: 'enterprise', label: 'Enterprise Infrastructure' },
  { id: 'custom', label: 'Custom Icons' },
  { id: 'favourites', label: 'Favourites' },
  { id: 'recent', label: 'Recently Used' },
] as const;
export type TabId = (typeof TABS)[number]['id'];

const KIND_RANK: Record<string, number> = { service: 0, boundary: 1, resource: 2, shape: 3, general: 4, group: 5, category: 6, enterprise: 7, custom: 8 };
const NETWORK_FAMILIES = /vpc|lattice|privatelink|transit gateway|cloud wan|route 53|load balanc|direct connect|network firewall|vpn/i;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function toDataUrl(mime: string, payload: string): string {
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/gif' || mime === 'image/bmp') return `data:${mime};base64,${payload}`;
  return `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(payload))}`;
}

export class IconLibrary {
  readonly items: CatalogItem[] = [];
  readonly byId = new Map<string, CatalogItem>();
  readonly icons = new Map<string, IconEntry>();
  readonly categories: CategoryEntry[];
  private readonly assets = new Map<string, { mime: string; payload: string }>();
  private readonly urlCache = new Map<string, string>();

  readonly installed: InstalledLibrary;
  readonly custom: CustomIcon[];

  constructor(installed: InstalledLibrary, custom: CustomIcon[] = []) {
    this.installed = installed;
    this.custom = custom;
    const { manifest, payloads } = installed;
    this.categories = [...manifest.categories];
    const catName = new Map(manifest.categories.map((c) => [c.id, c]));
    for (const [key, meta] of Object.entries(manifest.assets)) {
      if (payloads[key] !== undefined) this.assets.set(key, { mime: meta.mime, payload: payloads[key] });
    }
    for (const icon of manifest.icons) this.icons.set(icon.id, icon);

    // Official AWS icons.
    for (const icon of manifest.icons) {
      const legacy = icon.status === 'legacy';
      const cats = icon.categories;
      this.add({
        id: icon.id,
        source: 'aws',
        kind: icon.kind,
        name: icon.name,
        fullName: icon.fullName,
        subtitle: icon.kind === 'resource' || icon.kind === 'general' ? icon.service ?? kindLabel(icon.kind) : kindLabel(icon.kind),
        aliases: icon.aliases,
        keywords: [
          icon.service ?? '',
          icon.kind,
          kindLabel(icon.kind),
          ...cats.flatMap((c) => [catName.get(c)?.name ?? c, ...(catName.get(c)?.aliases ?? [])]),
          icon.sourceName,
          legacy ? 'legacy' : '',
        ],
        kindRank: KIND_RANK[icon.kind] ?? 9,
        categories: cats,
        official: true,
        legacy,
        assets: icon.assets,
        icon,
        provenance: legacy
          ? `Official AWS icon (legacy, from package ${icon.lastSeenIn ?? '?'})`
          : `Official AWS icon · package ${manifest.package.version}`,
      });
    }

    // Labelled resource shapes for components without an official icon.
    for (const s of RESOURCE_SHAPES) {
      const key = `shape:${s.id}`;
      this.assets.set(key, { mime: 'image/svg+xml', payload: resourceShapeSvg(s) });
      this.add({
        id: s.id,
        source: 'shape',
        kind: 'shape',
        name: s.name,
        fullName: `${s.family} ${s.name}`,
        subtitle: `${s.family} · resource shape`,
        aliases: [...s.aliases, s.abbr],
        keywords: [s.family, 'shape', 'resource shape', ...s.categories.map((c) => catName.get(c)?.name ?? c)],
        kindRank: KIND_RANK.shape,
        categories: s.categories,
        official: false,
        legacy: false,
        assets: { light: key },
        provenance: 'Resource shape (not an official AWS icon)',
      });
    }

    // Architecture group / boundary presets.
    for (const b of boundaryPresets(this.icons)) {
      const key = `boundary:${b.id}`;
      this.assets.set(key, { mime: 'image/svg+xml', payload: this.boundaryThumb(b) });
      this.add({
        id: b.id,
        source: 'boundary',
        kind: 'boundary',
        name: b.name,
        fullName: b.name,
        subtitle:
          b.iconSource === 'official-group-icon' ? 'Official AWS group' : b.iconSource === 'official-service-icon' ? 'Boundary · official service icon' : 'Custom boundary',
        aliases: b.aliases,
        keywords: ['group', 'boundary', 'container', ...b.categories.map((c) => catName.get(c)?.name ?? c)],
        kindRank: KIND_RANK.boundary,
        categories: b.categories,
        official: b.iconSource === 'official-group-icon',
        legacy: false,
        assets: { light: key },
        boundary: b,
        provenance:
          b.iconSource === 'official-group-icon'
            ? 'Official AWS architecture group'
            : b.iconSource === 'official-service-icon'
              ? 'Configurable boundary with an official AWS service icon'
              : 'Configurable boundary (no AWS artwork)',
      });
    }

    // Generic enterprise symbols.
    for (const e of ENTERPRISE_ICONS) {
      const key = `enterprise:${e.id}`;
      this.assets.set(key, { mime: 'image/svg+xml', payload: e.svg });
      this.add({
        id: e.id,
        source: 'enterprise',
        kind: 'enterprise',
        name: e.name,
        fullName: e.name,
        subtitle: 'Generic (not AWS)',
        aliases: e.aliases,
        keywords: ['enterprise', 'generic', 'on-premises', 'infrastructure'],
        kindRank: KIND_RANK.enterprise,
        categories: ['enterprise'],
        official: false,
        legacy: false,
        assets: { light: key },
        provenance: 'Generic enterprise symbol (not an AWS icon)',
      });
    }

    for (const c of custom) this.addCustom(c);
  }

  private add(item: CatalogItem) {
    // Never let a later item silently shadow an earlier one.
    if (this.byId.has(item.id)) throw new Error(`Duplicate catalogue id ${item.id}`);
    this.items.push(item);
    this.byId.set(item.id, item);
  }

  private addCustom(c: CustomIcon) {
    const key = `custom:${c.id}`;
    this.assets.set(key, { mime: c.mime, payload: c.payload });
    this.add({
      id: c.id,
      source: 'custom',
      kind: 'custom',
      name: c.name,
      fullName: c.name,
      subtitle: 'Custom icon',
      aliases: c.aliases,
      keywords: ['custom'],
      kindRank: KIND_RANK.custom,
      categories: ['custom'],
      official: false,
      legacy: false,
      assets: { light: key },
      provenance: 'Custom icon (user supplied)',
    });
  }

  /** Resolves a diagram reference, following renames recorded by library updates. */
  resolve(ref: string): CatalogItem | undefined {
    let id = ref;
    for (let i = 0; i < 10 && !this.byId.has(id) && this.installed.renames[id]; i++) id = this.installed.renames[id];
    return this.byId.get(id);
  }

  asset(key: string): { mime: string; payload: string } | undefined {
    return this.assets.get(key);
  }

  dataUrl(key: string): string | undefined {
    let u = this.urlCache.get(key);
    if (!u) {
      const a = this.assets.get(key);
      if (!a) return undefined;
      u = toDataUrl(a.mime, a.payload);
      this.urlCache.set(key, u);
    }
    return u;
  }

  itemImage(item: CatalogItem, theme: 'light' | 'dark' = 'light'): string | undefined {
    return this.dataUrl(theme === 'dark' && item.assets.dark ? item.assets.dark : item.assets.light);
  }

  categoryName(id: string): string {
    if (id === 'enterprise') return 'Enterprise Infrastructure';
    if (id === 'custom') return 'Custom Icons';
    return this.categories.find((c) => c.id === id)?.name ?? categoryInfo(id).name;
  }

  inTab(item: CatalogItem, tab: TabId): boolean {
    if (item.legacy && tab !== 'all') return false;
    switch (tab) {
      case 'all':
        return item.source === 'aws';
      case 'services':
        return item.source === 'aws' && item.kind === 'service';
      case 'resources':
        return (item.source === 'aws' && (item.kind === 'resource' || item.kind === 'general')) || item.source === 'shape';
      case 'groups':
        // Every official group icon is offered here as its boundary preset (same artwork and style).
        return item.source === 'boundary';
      case 'networking':
        return (
          item.categories.includes('networking-content-delivery') ||
          (item.source === 'shape' && NETWORK_FAMILIES.test(item.fullName))
        );
      case 'vpc-lattice':
        return item.id === 'aws/service/amazon-vpc-lattice' || item.id === 'boundary/vpc-lattice-service-network' ||
          item.id.startsWith('shape/amazon-vpc-lattice-');
      case 'security':
        return item.categories.includes('security-identity');
      case 'server-clients':
        return SERVER_CLIENT_IDS.has(item.id);
      case 'enterprise':
        return item.source === 'enterprise' || (item.source === 'aws' && item.kind === 'general' && ENTERPRISE_GENERAL_HINTS.test(item.id)) || (item.source === 'boundary' && item.categories.includes('enterprise')) || item.id === 'boundary/corporate-data-center';
      case 'custom':
        return item.source === 'custom';
      default:
        return false;
    }
  }

  query(opts: { tab: TabId; query?: string; category?: string; favourites?: string[]; recent?: string[]; showLegacy?: boolean }): CatalogItem[] {
    let list: CatalogItem[];
    if (opts.tab === 'favourites') list = (opts.favourites ?? []).map((id) => this.resolve(id)).filter((x): x is CatalogItem => !!x);
    else if (opts.tab === 'recent') list = (opts.recent ?? []).map((id) => this.resolve(id)).filter((x): x is CatalogItem => !!x);
    else if (opts.tab === 'all' && opts.query?.trim()) {
      // Include the diagram symbols used alongside AWS assets when searching the default tab.
      list = this.items.filter((i) => (i.source === 'aws' || i.source === 'shape' || i.source === 'boundary' || i.source === 'enterprise') && (opts.showLegacy || !i.legacy));
    } else list = this.items.filter((i) => this.inTab(i, opts.tab) && (opts.showLegacy || !i.legacy));
    if (opts.category) list = list.filter((i) => i.categories.includes(opts.category!));
    if (opts.query && opts.query.trim()) return search(list, opts.query);
    if (opts.tab === 'favourites' || opts.tab === 'recent') return list;
    return [...list].sort((a, b) => a.kindRank - b.kindRank || a.fullName.localeCompare(b.fullName));
  }

  private boundaryThumb(b: BoundaryPreset): string {
    const st = b.style;
    const iconUrl = b.iconId ? this.dataUrl(this.icons.get(b.iconId)!.assets.light) : undefined;
    const fill = st.fill === 'none' ? '#ffffff' : st.fill;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="64" height="64" viewBox="0 0 64 64"><title>${esc(b.name)}</title>` +
      `<rect x="3" y="3" width="58" height="58" fill="${fill}" stroke="${st.stroke}" stroke-width="2.5" ${st.dash ? `stroke-dasharray="${st.dash}"` : ''}/>` +
      (iconUrl ? `<image x="3" y="3" width="18" height="18" href="${iconUrl}"/>` : '') +
      `<rect x="14" y="30" width="14" height="14" rx="2" fill="${st.stroke}" opacity="0.25"/><rect x="36" y="30" width="14" height="14" rx="2" fill="${st.stroke}" opacity="0.25"/>` +
      `</svg>`
    );
  }
}

export function kindLabel(kind: string): string {
  return (
    { service: 'AWS service', resource: 'AWS resource', general: 'AWS general icon', group: 'AWS group icon', category: 'AWS category', shape: 'Resource shape', boundary: 'Boundary', enterprise: 'Generic', custom: 'Custom' } as Record<string, string>
  )[kind] ?? kind;
}

/** Bundled library shipped with the application (public/aws-icon-library.js). */
export function bundledLibrary(): InstalledLibrary {
  const lib = (globalThis as any).__AWS_ICON_LIBRARY__ as
    | { manifest: IconManifest; payloads: Record<string, string>; renames?: Record<string, string> }
    | undefined;
  if (!lib) throw new Error('Bundled AWS icon library (aws-icon-library.js) is not loaded');
  return { manifest: lib.manifest, payloads: lib.payloads, renames: lib.renames ?? {}, origin: 'bundled' };
}
