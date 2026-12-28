/**
 * Copies the standalone build into app/, a folder you can transfer anywhere:
 * double-click "AWS Architecture Builder.html" and it opens in the browser,
 * fully offline. app/SharePoint/ is what goes on SharePoint: TAD.aspx and the add-on folder
 * assets/TAD/ beside it. Run after `npm run build` (or use `npm run release`).
 */
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'app');
mkdirSync(OUT, { recursive: true });
copyFileSync(join(ROOT, 'dist', 'AWS-Architecture-Builder.html'), join(OUT, 'AWS Architecture Builder.html'));
// The same file, named for SharePoint: upload it to a document library and open it in the browser.
rmSync(join(OUT, 'SharePoint'), { recursive: true, force: true });
mkdirSync(join(OUT, 'SharePoint'), { recursive: true });
copyFileSync(join(ROOT, 'dist', 'AWS-Architecture-Builder.html'), join(OUT, 'SharePoint', 'TAD.aspx'));
// Libraries too big for the page, which it loads from beside itself when a feature asks.
// Only TAD/: dist/assets is also where the bundler leaves its own files, which the page does not use.
cpSync(join(ROOT, 'dist', 'assets', 'TAD'), join(OUT, 'SharePoint', 'assets', 'TAD'), { recursive: true });
copyFileSync(join(ROOT, 'LICENSE'), join(OUT, 'LICENSE.txt'));
const m = JSON.parse(readFileSync(join(ROOT, 'icon-library', 'aws-icons-manifest.json'), 'utf8'));
writeFileSync(
  join(OUT, 'README.txt'),
  `AWS Architecture Builder - portable app
=======================================

HOW TO USE
  Double-click "AWS Architecture Builder.html".
  It opens in your web browser. No installation, no server, no internet needed.

  You can copy this whole folder (or just the .html file) to any computer,
  USB stick or network share.

WHAT IS INSIDE
  A single self-contained file with the complete official AWS Architecture
  Icons library, package ${m.package.version} (${m.icons.length} icons).

YOUR WORK
  - Diagrams auto-save in the browser you open the file with.
  - Use Save to keep a .awsarch.json file (it embeds every icon it uses),
    and Open to load it again on any computer. Save uses the name of the
    file you opened, so it can replace the original.
  - Export gives SVG, PNG or HTML for documents and slides.
  - Several diagrams can be open at once, each in its own tab above the
    canvas. "New" or "+" starts a new one; a dot marks unsaved changes.

EDIT PASSWORD
  Click "Password..." before saving to give the diagram an edit password.
  Anyone can open the saved file and view or export it; to change it they
  must click "Unlock to edit" and type the password. The file keeps a
  salted check of the password, never the password itself, and the app
  warns you if the file was changed outside it without the password.
  The diagram is not encrypted, so this is a guard against unwanted edits,
  not a way to keep the diagram secret.

BRINGING IN DIAGRAMS FROM DRAW.IO
  Click "Open / Import" (or drag the file onto the canvas) and choose:
  - a .drawio or .xml file saved from draw.io / diagrams.net, or
  - a PNG or SVG exported from draw.io with "Include a copy of my diagram"
    ticked (draw.io's default).
  It becomes an editable diagram: AWS shapes turn into the official icons,
  AWS groups into boundaries, and text, boxes and connections are kept.
  A summary lists anything that could not be matched exactly.
  Any other picture (PNG, JPG, SVG) is placed as a locked background
  that you can trace over with real icons.

NUMBERED STEPS (FOR WALKTHROUGHS SUCH AS A TRA)
  Select a component and click "+ Step": a numbered badge (1, 2, 3...)
  appears next to it with an arrow pointing at it. Type the words for the
  step in the panel on the right. The step moves with its component; to
  point it elsewhere, drag the red dot under the badge onto another
  component. "Steps legend" adds a box listing every step in order, kept
  up to date. "Renumber" closes gaps after deleting a step.

PUTTING IT ON SHAREPOINT (2010 OR LATER)
  Upload SharePoint\\TAD.aspx AND the folder SharePoint\\assets to the same
  place (a document library or Site Assets), keeping the folders as they
  are:

      <your library>/TAD.aspx
      <your library>/assets/TAD/...

  Click TAD.aspx to open it in the browser. It is the same app as the .html
  file, renamed, because SharePoint downloads .html files instead of showing
  them. It contains no server code, so SharePoint runs nothing; diagrams stay
  in each person's browser and in files they save. Open it in Microsoft Edge
  or Google Chrome, not Internet Explorer.

THE ADD-ON FOLDER (assets/TAD)
  It holds libraries too big for the single file: at present text
  recognition (Tesseract) with English language data. Licences are listed in
  assets/TAD/THIRD-PARTY-NOTICES.txt.
  - The page works without it. Only features that need it say it is missing.
  - The page reads it only when such a feature is used, only from its own
    site, and only if every file matches this version. When you update
    TAD.aspx, upload the assets folder that came with it too.
  - The .html file opened by double-clicking cannot use it: browsers such as
    Chrome and Edge do not let a page opened from disk read the files next to
    it. To use it, open TAD.aspx from a web site (SharePoint or any other web
    server) that has the folder beside it.

BROWSERS
  Tested with Chromium-based browsers (Google Chrome, Microsoft Edge).
  Use a current version of Chrome, Edge, Firefox or Safari.

UPDATING THE AWS ICONS
  Click "Icon Library" in the app and import a newer official
  Icon-package ZIP from https://aws.amazon.com/architecture/icons/
  (downloaded on any connected machine). Existing diagrams keep working.
`.replace(/\n/g, '\r\n'),
);
console.log(`Portable app written to app/ (package ${m.package.version}, ${m.icons.length} icons)`);
