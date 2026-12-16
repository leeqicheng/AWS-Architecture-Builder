import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CHANGELOG, APP_VERSION } from '../src/app/changelog.ts';

describe("What's new", () => {
  it('starts with the version in package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(APP_VERSION).toBe(pkg.version);
  });

  it('lists each version once, newest first, with something in it', () => {
    const num = (v: string) => v.split('.').map(Number);
    const cmp = (a: string, b: string) => {
      const [x, y] = [num(a), num(b)];
      for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
      return 0;
    };
    for (const [i, r] of CHANGELOG.entries()) {
      expect(r.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(r.title.trim()).not.toBe('');
      expect((r.added?.length ?? 0) + (r.improved?.length ?? 0) + (r.fixed?.length ?? 0)).toBeGreaterThan(0);
      if (i > 0) {
        expect(cmp(CHANGELOG[i - 1].version, r.version)).toBeGreaterThan(0);
        expect(CHANGELOG[i - 1].date >= r.date).toBe(true);
      }
    }
  });
});
