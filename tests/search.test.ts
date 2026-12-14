import { describe, expect, it } from 'vitest';
import { IconLibrary, TABS } from '../src/icon-library/library.ts';
import { REQUIRED_COMPONENTS, REQUIRED_SEARCHES } from '../src/icon-library/required-components.ts';
import { REQUIRED_BOUNDARIES } from '../src/icon-library/groups.ts';
import { loadInstalled } from './helpers.ts';
import { search } from '../src/icon-library/search.ts';

const lib = new IconLibrary(loadInstalled());

describe('catalogue search', () => {
  for (const { query, expect: id } of REQUIRED_SEARCHES) {
    it(`"${query}" finds ${id} in the top 10`, () => {
      const results = search(lib.items, query, 10).map((i) => i.id);
      expect(results, `results for ${query}: ${results.join(', ')}`).toContain(id);
    });
  }
  it('is case-insensitive and partial', () => {
    const a = lib.query({ tab: 'all', query: 'lattice' }).map((i) => i.id);
    const b = lib.query({ tab: 'all', query: 'LATTI' }).map((i) => i.id);
    expect(a[0]).toBe('aws/service/amazon-vpc-lattice');
    expect(b[0]).toBe('aws/service/amazon-vpc-lattice');
  });
  it('every category is searchable by name', () => {
    for (const c of lib.categories) {
      const res = lib.query({ tab: 'all', query: c.name });
      const inCat = res.filter((i) => i.categories.includes(c.id));
      if (c.id === 'architecture-groups') continue;
      expect(inCat.length, c.name).toBeGreaterThan(0);
    }
  });
});

describe('mandatory components', () => {
  for (const c of REQUIRED_COMPONENTS) {
    it(`${c.family} / ${c.name} -> ${c.representation}`, () => {
      const item = lib.resolve(c.itemId);
      expect(item, c.itemId).toBeDefined();
      if (c.representation === 'shape') expect(item!.official).toBe(false);
      else expect(item!.source).toBe('aws');
    });
  }
  it('every required boundary preset exists', () => {
    const presets = lib.items.filter((i) => i.source === 'boundary');
    for (const name of REQUIRED_BOUNDARIES) {
      const n = name.toLowerCase();
      expect(presets.some((p) => p.name.toLowerCase() === n || p.aliases.some((a) => a.toLowerCase() === n)), name).toBe(true);
    }
  });
});

describe('tabs', () => {
  it('includes a Servers & Clients tab', () => expect(TABS).toContainEqual({ id: 'server-clients', label: 'Servers & Clients' }));
  it('puts the Lattice service icon, the Service Network boundary and resource SVGs in the VPC Lattice tab', () => {
    const items = lib.query({ tab: 'vpc-lattice' });
    expect(items.filter((i) => i.official).map((i) => i.id)).toEqual(['aws/service/amazon-vpc-lattice']);
    expect(items.find((i) => i.id === 'boundary/vpc-lattice-service-network')?.boundary).toBeDefined();
    const resources = REQUIRED_COMPONENTS.filter((item) => item.family === 'Amazon VPC Lattice' && item.representation === 'shape');
    expect(items.filter((i) => i.source === 'shape').map((i) => i.id)).toEqual(expect.arrayContaining(resources.map((i) => i.itemId)));
    const search = lib.query({ tab: 'vpc-lattice', query: 'VPC Lattice Service Network' });
    for (const id of ['shape/amazon-vpc-lattice-service-network', 'boundary/vpc-lattice-service-network']) {
      expect(search.some((i) => i.id === id)).toBe(true);
    }
    const endpoints = lib.query({ tab: 'vpc-lattice', query: 'Resource VPC Endpoint' });
    expect(endpoints[0]?.id).toBe('shape/amazon-vpc-lattice-resource-endpoint');
  });
  it('All AWS Icons lists every official icon', () => {
    const all = new Set(lib.query({ tab: 'all' }).map((i) => i.id));
    for (const icon of lib.installed.manifest.icons) expect(all.has(icon.id), icon.id).toBe(true);
  });
});

