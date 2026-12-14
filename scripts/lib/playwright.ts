/** Locates Playwright: a local devDependency if installed, otherwise the global installation. */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function loadPlaywright(): any {
  const req = createRequire(import.meta.url);
  try {
    return req('playwright');
  } catch {
    const root = execSync('npm root -g', { encoding: 'utf8' }).trim();
    return req(join(root, 'playwright'));
  }
}
