/** The committed app/SharePoint folder: the page and its add-on folder must belong together. */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADDON_SOURCES } from '../scripts/addon-files.ts';
import { parseAddonList } from '../src/app/addons.ts';
import { ROOT } from './helpers.ts';

const SHAREPOINT = join(ROOT, 'app', 'SharePoint');
const FOLDER = join(SHAREPOINT, 'assets', 'TAD');
const page = readFileSync(join(SHAREPOINT, 'TAD.aspx'), 'latin1');
const listed = parseAddonList(/AWSAB-ADDONS\|[^"'`]*?\|END/.exec(page)![0]);

describe('SharePoint release', () => {
  it('is TAD.aspx, the same bytes as the portable page, under the new name only', () => {
    expect(readFileSync(join(ROOT, 'app', 'AWS Architecture Builder.html'), 'latin1') === page).toBe(true);
    expect(existsSync(join(SHAREPOINT, 'AWS-Architecture-Builder.aspx'))).toBe(false);
    expect(/[^\x00-\x7f]/.test(page)).toBe(false);
  });

  it('holds every add-on file the page lists, with the same size and hash', () => {
    expect(listed.map((f) => f.name)).toEqual(ADDON_SOURCES.map((s) => s.name));
    for (const f of listed) {
      const bytes = readFileSync(join(FOLDER, f.name));
      expect(bytes.length, f.name).toBe(f.size);
      expect(createHash('sha256').update(bytes).digest('hex'), f.name).toBe(f.sha256);
    }
  });

  it('uses short ASCII names with extensions SharePoint accepts, in a flat folder', () => {
    const names = readdirSync(FOLDER);
    expect(names.sort()).toEqual([...listed.map((f) => f.name), 'THIRD-PARTY-NOTICES.txt'].sort());
    for (const name of names) expect(name).toMatch(/^[A-Za-z0-9-]{1,40}\.(bin|txt)$/);
  });

  it('names every bundled package and its licence', () => {
    const notices = readFileSync(join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    for (const source of ADDON_SOURCES) {
      const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(source.from)![1];
      const { version, license } = JSON.parse(readFileSync(join(ROOT, 'node_modules', name, 'package.json'), 'utf8'));
      const row = notices.split('\n').find((l) => l.startsWith(`| ${name} `));
      expect(row, name).toContain(version);
      expect(row, name).toContain(license);
      expect(row, name).toContain(source.name);
    }
    expect(readFileSync(join(FOLDER, 'THIRD-PARTY-NOTICES.txt'), 'utf8').replace(/\r/g, '')).toBe(notices.replace(/\r/g, ''));
  });

  it('ships nothing in assets but the TAD folder', () => {
    expect(readdirSync(join(SHAREPOINT, 'assets'))).toEqual(['TAD']);
  });
});
