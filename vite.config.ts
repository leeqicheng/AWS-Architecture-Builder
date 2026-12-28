import { defineConfig } from 'vite';
import { addonList } from './scripts/addon-files.ts';

export default defineConfig({
  base: './',
  // What the add-on folder must hold: names, sizes and hashes (src/app/addons.ts).
  define: { __ADDON_FILES__: JSON.stringify(addonList()) },
  build: {
    target: 'es2022',
    modulePreload: false,
    assetsInlineLimit: 0,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  test: { include: ['tests/**/*.test.ts'] },
} as any);
