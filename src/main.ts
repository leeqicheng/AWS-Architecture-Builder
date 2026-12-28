import './styles.css';
import { App } from './app/app.ts';
import { bundledLibrary } from './icon-library/library.ts';
import { loadCustomIcons, loadInstalledOverride, loadWorkspace } from './app/store.ts';
import { exportHtml, exportJson, exportSvg, resolveImage } from './app/render.ts';
import { validateDiagram } from './app/model.ts';
import { recogniseText } from './app/ocr.ts';

async function start() {
  const root = document.getElementById('app')!;
  let installed;
  try {
    installed = (await loadInstalledOverride()) ?? bundledLibrary();
  } catch {
    installed = bundledLibrary();
  }
  const custom = await loadCustomIcons().catch(() => []);
  const app = new App(installed, custom, await loadWorkspace().catch(() => null));
  app.mount(root);
  // Test hook used by the automated audit / e2e checks (read-only helpers; ocr reads only the add-on folder).
  (window as any).__awsab = Object.assign(app, { ocr: recogniseText, __exports: { exportSvg, exportJson, exportHtml, resolveImage, validateDiagram } });
}

start().catch((e) => {
  document.getElementById('app')!.textContent = `Failed to start: ${(e as Error).message}`;
  console.error(e);
});
