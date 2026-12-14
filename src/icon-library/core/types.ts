/** Shared types for the generated AWS icon catalogue (build-time and runtime). */

export type IconKind = 'service' | 'resource' | 'category' | 'group' | 'general';
export type Theme = 'light' | 'dark';

/** Every file the official package contains, at any size, theme or format. */
export interface SourceVariant {
  path: string;
  format: 'svg' | 'png';
  size: number | null;
  /** 1 for normal assets, N for "@Nx" high-resolution raster exports. */
  scale: number;
  theme: Theme | null;
  sha256: string;
  bytes: number;
}

export interface AssetMeta {
  /** Relative file name inside the icon library (e.g. `svg/service/amazon-vpc-lattice.svg`). */
  key: string;
  mime: 'image/svg+xml' | 'image/png';
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  /** The package path this asset was copied from (byte-for-byte). */
  sourcePath: string;
}

export interface IconEntry {
  /** Stable identifier used by diagrams, e.g. `aws/resource/amazon-vpc.nat-gateway`. */
  id: string;
  kind: IconKind;
  /** Short display name (resource name for resource icons). */
  name: string;
  /** Fully qualified display name, e.g. `Amazon VPC NAT Gateway`. */
  fullName: string;
  service?: string;
  resource?: string;
  /** Canonical category ids, e.g. `networking-content-delivery`. */
  categories: string[];
  aliases: string[];
  assets: { light: string; dark?: string };
  /** File stem in the official package, e.g. `Res_Amazon-VPC_NAT-Gateway`. */
  sourceName: string;
  official: true;
  /** Optional: all source files that resolve to this icon (full manifest only). */
  variants?: SourceVariant[];
  /** Set by the offline importer for icons kept for existing diagrams. */
  status?: 'active' | 'legacy';
  /** Package version an icon was last seen in (legacy icons). */
  lastSeenIn?: string;
}

export interface CategoryEntry {
  id: string;
  name: string;
  aliases: string[];
  /** Raw folder / file slugs that map to this category. */
  sourceSlugs: string[];
  /** Id of the official category icon, if the package provides one. */
  iconId?: string;
}

export type Disposition =
  | 'primary'
  | 'theme-variant'
  | 'size-variant'
  | 'format-variant'
  | 'resolution-variant'
  | 'cross-category-duplicate'
  | 'directory'
  | 'excluded';

export interface InventoryRecord {
  path: string;
  disposition: Disposition;
  iconId?: string;
  reason?: string;
  sha256?: string;
  bytes?: number;
}

export interface PackageInfo {
  /** Release identifier taken from the package file name, e.g. `07312026`. */
  version: string;
  fileName: string;
  sourceUrl?: string;
  sourcePage?: string;
  downloadedAt?: string;
  sha256: string;
  bytes: number;
}

export interface IconManifest {
  schemaVersion: 1;
  generator: string;
  generatedAt: string;
  package: PackageInfo;
  categories: CategoryEntry[];
  icons: IconEntry[];
  assets: Record<string, AssetMeta>;
  stats: {
    sourceEntries: number;
    sourceFiles: number;
    sourceImageFiles: number;
    uniqueIcons: number;
    byKind: Record<IconKind, number>;
    bundledAssets: number;
    excluded: number;
  };
  anomalies: string[];
}

export interface CatalogueBuild {
  manifest: IconManifest;
  /** Asset payloads keyed by AssetMeta.key: SVG text, or base64 for PNG. */
  payloads: Record<string, string>;
  inventory: InventoryRecord[];
}
