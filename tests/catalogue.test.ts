import { describe, expect, it } from 'vitest';
import { buildCatalogue, parseIconPath, exclusionReason } from '../src/icon-library/core/catalogue.ts';
import { readZip } from '../src/icon-library/core/zip.ts';
import { inspectSvg, sanitizeSvg } from '../src/icon-library/core/svg.ts';
import { diffManifests, mergeForInstall } from '../src/icon-library/core/update.ts';
import { IconLibrary } from '../src/icon-library/library.ts';
import { makeZip, svg } from './helpers.ts';

const P = 'Icon-package_01012030';
function pkg(extra: Record<string, string> = {}, drop: string[] = []) {
  const files: Record<string, string> = {
    [`${P}/Architecture-Service-Icons_01012030/Arch_Networking-Content-Delivery/64/Arch_Amazon-VPC-Lattice_64.svg`]: svg('#8C4FFF'),
    [`${P}/Architecture-Service-Icons_01012030/Arch_Networking-Content-Delivery/32/Arch_Amazon-VPC-Lattice_32.svg`]: svg('#8C4FFF'),
    [`${P}/Architecture-Service-Icons_01012030/Arch_Networking-Content-Delivery/64/Arch_Amazon-VPC-Lattice_64.png`]: 'png-bytes',
    [`${P}/Architecture-Service-Icons_01012030/Arch_Networking-Content-Delivery/64/Arch_Amazon-VPC-Lattice_64@5x.png`]: 'png-bytes-5x',
    [`${P}/Architecture-Service-Icons_01012030/Arch_Compute/64/Arch_Amazon-EC2_64.svg`]: svg('#ED7100'),
    [`${P}/Resource-Icons_01012030/Res_Networking-Content-Delivery/Res_Amazon-VPC_NAT-Gateway_48.svg`]: svg('#8C4FFF'),
    [`${P}/Resource-Icons_01012030/Res_General-Icons/Res_48_Light/Res_Users_48_Light.svg`]: svg('#232F3E'),
    [`${P}/Resource-Icons_01012030/Res_General-Icons/Res_48_Dark/Res_Users_48_Dark.svg`]: svg('#FFFFFF'),
    [`${P}/Category-Icons_01012030/Arch-Category_64/Arch-Category_Networking-Content-Delivery_64.svg`]: svg('#8C4FFF'),
    [`${P}/Architecture-Group-Icons_01012030/Region_32.svg`]: svg('#00A4A6'),
    [`${P}/Architecture-Group-Icons_01012030/AWS-Cloud_32_Dark.svg`]: svg('#000'),
    [`${P}/Architecture-Group-Icons_01012030/AWS-Cloud_32.svg`]: svg('#232F3E'),
    [`__MACOSX/${P}/._Region_32.svg`]: 'x',
    [`${P}/.DS_Store`]: 'x',
    ...extra,
  };
  for (const d of drop) delete files[d];
  return makeZip(files);
}

describe('zip reader', () => {
  it('reads stored entries', async () => {
    const z = readZip(makeZip({ 'a/b.txt': 'hello' }));
    expect(z).toHaveLength(1);
    expect(new TextDecoder().decode(await z[0].read())).toBe('hello');
  });
});

describe('path parsing', () => {
  it('handles size/theme in any order and trims whitespace', () => {
    expect(parseIconPath('X/Arch_General-Icons/64/Arch_AWS-Marketplace_Dark_64.svg')).toMatchObject({ theme: 'dark', size: 64, kind: 'general' });
    expect(parseIconPath('Resource-Icons/Res_General-Icons/Res_48_Light/Res_User_48_Light.svg')).toMatchObject({ theme: 'light', size: 48, kind: 'general' });
    expect(parseIconPath('Resource-Icons/Res_X/Res_Amazon-Location-Service_Map _48.svg')).toMatchObject({ trimmed: true, nameTokens: ['Amazon-Location-Service', 'Map'] });
    expect(parseIconPath('Architecture-Service-Icons/Arch_Compute/64/Arch_Amazon-EC2_64@5x.png')).toMatchObject({ scale: 5, format: 'png' });
  });
  it('explains every exclusion', () => {
    expect(exclusionReason('__MACOSX/a/._b.svg')).toMatch(/macOS/);
    expect(exclusionReason('a/.DS_Store')).toMatch(/Finder/);
    expect(exclusionReason('a/readme.pdf')).toMatch(/not an icon/);
    expect(exclusionReason('a/b_64.svg')).toBeNull();
  });
});

describe('catalogue generation', () => {
  it('discovers every icon, dedupes variants and accounts for every file', async () => {
    const zip = pkg();
    const b = await buildCatalogue(zip, { packageInfo: { fileName: 'Icon-package_01012030.zip' } });
    expect(b.manifest.package.version).toBe('01012030');
    const ids = b.manifest.icons.map((i) => i.id).sort();
    expect(ids).toEqual([
      'aws/category/networking-content-delivery',
      'aws/general/users',
      'aws/group/aws-cloud',
      'aws/group/region',
      'aws/resource/amazon-vpc.nat-gateway',
      'aws/service/amazon-ec2',
      'aws/service/amazon-vpc-lattice',
    ]);
    const lattice = b.manifest.icons.find((i) => i.id === 'aws/service/amazon-vpc-lattice')!;
    expect(lattice.assets.light).toBe('svg/service/amazon-vpc-lattice.svg');
    expect(b.manifest.assets[lattice.assets.light].sourcePath).toMatch(/_64\.svg$/);
    expect(lattice.variants).toHaveLength(4);
    expect(b.manifest.icons.find((i) => i.id === 'aws/general/users')!.assets.dark).toBeDefined();
    expect(b.manifest.icons.find((i) => i.id === 'aws/group/aws-cloud')!.assets.dark).toBeDefined();
    expect(b.inventory).toHaveLength(readZip(zip).length);
    expect(b.inventory.filter((r) => r.disposition === 'excluded')).toHaveLength(2);
    expect(b.manifest.categories.find((c) => c.id === 'networking-content-delivery')!.iconId).toBe('aws/category/networking-content-delivery');
    // Byte-for-byte payloads.
    expect(b.payloads[lattice.assets.light]).toBe(svg('#8C4FFF'));
  });

  it('automatically includes unknown future categories and services', async () => {
    const zip = pkg({ [`${P}/Architecture-Service-Icons_01012030/Arch_Space-Robotics/64/Arch_AWS-Hyperdrive_64.svg`]: svg('#123456') });
    const b = await buildCatalogue(zip, { packageInfo: { fileName: 'Icon-package_01012030.zip' } });
    const icon = b.manifest.icons.find((i) => i.id === 'aws/service/aws-hyperdrive')!;
    expect(icon.categories).toEqual(['space-robotics']);
    expect(b.manifest.categories.find((c) => c.id === 'space-robotics')!.name).toBe('Space Robotics');
    const lib = new IconLibrary({ manifest: b.manifest, payloads: b.payloads, renames: {}, origin: 'imported' });
    expect(lib.query({ tab: 'all', query: 'hyperdrive' })[0].id).toBe(icon.id);
    expect(lib.query({ tab: 'all', query: 'space robotics' }).some((i) => i.id === icon.id)).toBe(true);
  });

  it('sanitises unsafe SVG in an imported package and reports it', async () => {
    const evil = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><image href="https://evil.example/x.png"/><rect width="5" height="5"/></svg>`;
    const zip = pkg({ [`${P}/Architecture-Service-Icons_01012030/Arch_Compute/64/Arch_Evil_64.svg`]: evil });
    const b = await buildCatalogue(zip, { packageInfo: { fileName: 'x.zip' } });
    const icon = b.manifest.icons.find((i) => i.id === 'aws/service/evil')!;
    const out = b.payloads[icon.assets.light];
    expect(inspectSvg(out).ok).toBe(true);
    expect(out).not.toMatch(/script|onload|evil\.example/);
    expect(b.manifest.anomalies.some((a) => a.includes('Sanitised'))).toBe(true);
  });
});

describe('svg sanitiser', () => {
  it('leaves clean SVG untouched', () => expect(sanitizeSvg(svg('#fff'))).toBe(svg('#fff')));
  it('flags foreignObject and javascript urls', () => {
    expect(inspectSvg('<svg><foreignObject/></svg>').ok).toBe(false);
    expect(inspectSvg('<svg><a href="javascript:x()"/></svg>').ok).toBe(false);
  });
});

describe('offline library update', () => {
  const NAT = `${P}/Resource-Icons_01012030/Res_Networking-Content-Delivery/Res_Amazon-VPC_NAT-Gateway_48.svg`;
  const EC2 = `${P}/Architecture-Service-Icons_01012030/Arch_Compute/64/Arch_Amazon-EC2_64.svg`;
  const REGION = `${P}/Architecture-Group-Icons_01012030/Region_32.svg`;
  it('detects added, updated, renamed and removed icons and keeps legacy icons resolvable', async () => {
    const oldB = await buildCatalogue(pkg(), { packageInfo: { fileName: 'Icon-package_01012030.zip' } });
    const newZip = pkg(
      {
        // renamed: same artwork under a new name
        [`${P}/Resource-Icons_01012030/Res_Networking-Content-Delivery/Res_Amazon-VPC_NAT-Gateway-v2_48.svg`]: svg('#8C4FFF'),
        // updated artwork
        [EC2]: svg('#FF0000'),
        // brand new service
        [`${P}/Architecture-Service-Icons_01012030/Arch_Networking-Content-Delivery/64/Arch_AWS-New-Thing_64.svg`]: svg('#00FF00'),
      },
      [NAT, REGION],
    );
    const newB = await buildCatalogue(newZip, { packageInfo: { fileName: 'Icon-package_02022031.zip' } });
    const diff = diffManifests(oldB.manifest, newB.manifest);
    expect(diff.added.map((i) => i.id)).toEqual(['aws/service/aws-new-thing']);
    expect(diff.updated.map((u) => u.after.id)).toEqual(['aws/service/amazon-ec2']);
    expect(diff.renamed.map((r) => [r.before.id, r.after.id])).toEqual([['aws/resource/amazon-vpc.nat-gateway', 'aws/resource/amazon-vpc.nat-gateway-v2']]);
    expect(diff.removed.map((i) => i.id)).toEqual(['aws/group/region']);

    const merged = mergeForInstall(oldB.manifest, oldB.payloads, {}, newB.manifest, newB.payloads, diff);
    const lib = new IconLibrary({ ...merged, origin: 'imported' });
    // Existing diagram references keep working.
    expect(lib.resolve('aws/resource/amazon-vpc.nat-gateway')!.id).toBe('aws/resource/amazon-vpc.nat-gateway-v2');
    const region = lib.resolve('aws/group/region')!;
    expect(region.legacy).toBe(true);
    expect(lib.itemImage(region)).toMatch(/^data:image\/svg\+xml;base64,/);
    // Legacy icons are hidden from browsing but available with the legacy filter.
    expect(lib.query({ tab: 'all' }).some((i) => i.id === 'aws/group/region')).toBe(false);
    expect(lib.query({ tab: 'all', showLegacy: true }).some((i) => i.id === 'aws/group/region')).toBe(true);
    // And survive a second update.
    const third = await buildCatalogue(newZip, { packageInfo: { fileName: 'Icon-package_03032032.zip' } });
    const d2 = diffManifests(merged.manifest, third.manifest);
    const merged2 = mergeForInstall(merged.manifest, merged.payloads, merged.renames, third.manifest, third.payloads, d2);
    const lib2 = new IconLibrary({ ...merged2, origin: 'imported' });
    expect(lib2.resolve('aws/group/region')?.legacy).toBe(true);
    expect(lib2.resolve('aws/resource/amazon-vpc.nat-gateway')?.id).toBe('aws/resource/amazon-vpc.nat-gateway-v2');
  });
});
