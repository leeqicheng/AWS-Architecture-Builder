# Revision log and handoff

This file lets the next developer or AI agent continue the work without re-reading the whole history.
Read it first. Add a new entry at the top of the revision log whenever you change something.

## Revision 37 — paste a picture (version 1.35.0)

Asked for by the owner's users, whose pictures come from PowerPoint.

- `src/app/paste-picture.ts`: the `paste` handler, after the unchanged diagram-JSON path, takes a picture from `clipboardData` (PNG preferred, then JPEG, WebP, GIF, BMP), names it `Pasted picture.<ext>` and sends it through `importFile`, so the dialog and results are those of an opened picture file. Only the paste event is used: `navigator.clipboard.read` does not exist on plain http. Nothing happens while a text field or a dialog has the focus.
- BMP, GIF and WebP are converted to PNG in `importer.ts` (also for Open / Import); the 64 MB limit applies before and after.
- `isBlank` no longer counts a password-protected diagram as blank, so `setDiagram` cannot reuse and replace an empty locked tab.
- Not tested with real PowerPoint: tests dispatch a synthetic paste carrying a PNG beside text/html and text/plain. If a program offers only EMF or another vector format, paste does nothing.

## Revision 36 — release ships only assets/TAD (version 1.34.1)

Since the rename to `assets/TAD`, `make-release.ts` copied all of `dist/assets`, which is also Vite's output folder, so `index-*.js` and `index-*.css` landed in `app/SharePoint/assets/`. It now copies `dist/assets/TAD` only, and `tests/release.test.ts` checks that nothing else is there.

## Revision 35 — layered Visio pictures (version 1.34.0)

The owner supplied a real Visio-exported picture as the benchmark for the kind they will convert (kept out of the repository at their request; never add it, its words, or screenshots of it). Their first conversion was "maybe 60%".

- New "flat drawing" mode (`src/app/image-flat.ts`, `image-flat-text.ts`), used only when no AWS icon is found and the picture has at least 5 thin-outline rectangles of which 3 are pale-filled; other pictures take the previous path. Rectangles by local contrast with their fills; dotted connectors traced as level and upright pieces with corners, crossings, branches and arrowheads (a branch becomes one edge per arrowhead sharing the route).
- Text: each line of lettering is located from the pixels, cleaned, enlarged four times and read in one recognition call, then assigned to a box (multi-line), a container title, a line caption or free text.
- Model and renderer: centred container titles, multi-line titles and line labels, `labelAt` for a label's place along a line; carried into Visio export, the label editor and routing.
- Without text reading the background picture stays at opacity 1.
- Benchmark, counted by eye: boxes 23/32 -> 32/32, labels 12/32 -> 32/32, connectors with both ends right 4/21 -> 20/21, junk items about 14 -> 0, 2.8 s. Left: a connector hidden under its caption, one caption lost, a short dashed line read as dotted, a few one-character misreads.
- Tried on that one real picture and on synthetic drawings only; thresholds assume about 1:1 export scale.

## Revision 34 — add-on folder renamed to assets/TAD (version 1.33.1)

The owner's SharePoint folder is `assets/TAD`, not `asset/TAD`; with the wrong name the page found no add-on and read no text from pictures. Every path, message, test and document now says `assets/TAD`; the release writes `app/SharePoint/assets/TAD/`. Older entries below were updated to the new name too.

The owner later confirmed that `.bin` files work on their SharePoint, and cancelled the planned repackaging as `.js` files. Do not build it unless asked again.

## Revision 33 — line colour, thickness and dots (version 1.33.0)

Package 10 of `docs/IMPROVEMENT-PLAN.md`, asked for by the owner ("like PowerPoint").

- `src/app/line-style.ts`: swatches, widths, sanitising, dash patterns, head size. `DiagramEdge.color` (`#RRGGBB`), `width` (0.5-6, default 1.6 never stored), and `dash: 'dotted'` beside the old `dashed: true` (so older versions show dotted as dashed and existing password signatures still match; fixtures `tests/fixtures/legacy-lines*.json` were made with the previous code).
- A styled line draws each arrowhead as its own path in the line's colour, sized `8 + 3 x thickness`, with the line pulled back to the head's base. Unstyled lines keep the old shared marker and render byte for byte as before.
- Panel: "Line style" group, also for several lines at once ("Mixed"). `App.newLineStyle` gives hand-drawn lines the last style used; imports are not affected.
- Visio: `LineColor`, `LineWeight`, `LinePattern` both ways; default-looking Visio lines stay the app default. draw.io: `strokeColor`, `strokeWidth`, dotted patterns. Pictures: colour and thickness sampled when clearly not the default.
- The e2e step `steps: numbered callouts` failed intermittently (a null bounding box). It now waits for the icon and the aim handle to be visible; it passed twice in a row afterwards. The cause was not pinned down further.

## Revision 32 — acceptance test on real samples (version 1.32.0)

Package 9 of `docs/IMPROVEMENT-PLAN.md`. Read `docs/ACCEPTANCE-TEST.md` for the per-sample results and sources; no sample is in the repository.

- Verdicts: `.vsdx` good (19 files, none failed, all round-trip their shape and line counts); stencils usable (outlines without colours); draw.io-saved PNGs very good; other pictures, including Visio exports, poor to usable with touch-up.
- Fixed in `vsdx-import.ts` / `vsdx-export.ts`: `BoxStyle.behind` so lines are not hidden behind filled Visio shapes; connector corners from the file are kept; glue goes to the shape, not its caption; 3 pt text; captions pushed by blank lines.
- Fixed in `image-*.ts`: icon holes filled white; giant or junk text; older-palette AWS icon tiles (colour-independent matching).
- Left open: Visio theme colours (real files mostly store colour values; the theme mapping could not be verified), layers, gradients, shadows, shape data, stencil colours.
- **No genuine desktop-Visio "export as picture" PNG with AWS stencils was found**, and nothing was opened in real Visio. Ask a colleague for both.

## Revision 31 — pictures become diagrams (version 1.31.0)

Package 7 of `docs/IMPROVEMENT-PLAN.md`: Visio drawings usually arrive as an exported picture.

- The original picture stays as a locked `image` node with the new `opacity` field (0.35); `App.removePicture`.
- `image-shapes.ts`: rectangles from long thin strokes meeting at four corners (dashes joined); ellipses, diamonds and filled areas from one-colour patches. Grids, page frames, icon squares dropped. `image-build.ts` turns a rectangle holding items into a boundary.
- `image-lines.ts`: traces from each item's border over crossings and dash gaps, turning at corners; arrowheads from the widening at an end; corners become bend points.
- `image-text.ts`: OCR (add-on) with icons and outlines painted out; each block goes to an icon, line, box, boundary or a free text box. Without the add-on the report says the words stay in the background.
- Icon matching re-compares close candidates at 48x48; scan limit 2000 px; 4000x3000 takes about 4 s the first time.
- `randomKey()` in `model.ts` replaces `crypto.randomUUID`, which does not exist on plain-http pages.
- Not recognised: shapes other than rectangle, rounded rectangle, ellipse, diamond; dashed ellipses and diamonds; curved or branching lines. Captions can show twice until the background is removed. Not tried on a PNG exported by real Visio.

## Revision 30 — TAD.aspx and the add-on folder (version 1.30.0)

Package 8 of `docs/IMPROVEMENT-PLAN.md`. The owner hosts the app on SharePoint 2010 as `TAD.aspx` and allows a folder `assets/TAD/` beside it for libraries too big for the single file; later improvements may put more there.

- Release layout: `app/SharePoint/TAD.aspx` (same bytes as the portable HTML) and `app/SharePoint/assets/TAD/*.bin` (about 9 MB). `AWS-Architecture-Builder.aspx` is gone. `.gitattributes` marks the folder binary so line-ending conversion cannot break the hashes.
- `scripts/addon-files.ts` lists the add-on files; the build bakes name, size and SHA-256 into the page. `src/app/addons.ts` fetches bytes relative to the page (`credentials: 'same-origin'`, `redirect: 'error'`), verifies them (Web Crypto, or the script SHA-256 on plain http) and never runs at start-up. Files are `.bin` and are read as raw bytes because SharePoint may serve any content type; a missing folder, a sign-in redirect or a wrong hash all read as "not available" with a plain message.
- CSP changed in three places: `connect-src 'self'`, `worker-src blob:`, `script-src ... 'wasm-unsafe-eval'`. The limit to `assets/TAD/` is in code; a policy cannot name a path on an unknown host.
- First add-on: `tesseract.js-core` 7.0.0 (plain and SIMD LSTM builds) and the English model from `@tesseract.js-data/eng` 1.0.0, driven directly from `src/app/ocr-worker.js` in a blob worker; `recogniseText` in `src/app/ocr.ts`, also `window.__awsab.ocr`. No UI yet: package 7 uses it.
- `THIRD-PARTY-NOTICES.md` (copied into the folder). The libjpeg entry is a summary with the required acknowledgement, not the full IJG text.
- From `file://` the folder cannot be read (checked in Chromium).
- **Not checked on real SharePoint 2010:** that `.bin` uploads are accepted and served byte for byte, that the folders can be created there, and that downloads are not redirected.
- One e2e step (`steps: numbered callouts`) failed once for the coding agent and passed on every later run; not investigated.

## Revision 29 — Visio export and import (version 1.29.0)

Packages 5 and 6 of `docs/IMPROVEMENT-PLAN.md`, built together because the import tests read back what the export writes.

- `src/icon-library/core/zip.ts` gained `writeZip` and `crc32`; the reader stops inflating past an entry's declared size.
- **File shapes** (`src/app/file-shapes.ts`): `Diagram.fileShapes[key] = { name, w, h, paths: [{ d, fill, stroke }] }`, `d` in a 0-1 box using `M L C Q Z` only, key = hash of the geometry, `box.shape = 'file:<key>'`. Strictly sanitised in `validateDiagram` (the path ends up in SVG). Caps: 500 shapes, 4 million characters. Handled by render, outline clipping, history (kept once), clipboard and the password signature (old signatures still match).
- **Import** (`vsdx-import.ts`, `vsdx-geometry.ts`): shape -> master -> style-sheet chain for cells; `Themed` means unset (solid line, default colours); NURBS evaluated; rotation baked into the outline; groups flattened with their text drawn after their children; connectors become edges routed by this app; a white box crossed by a later line is left unfilled so the line shows. Caps: 5000 shapes, 50 pages, depth 20, 32 MB per part, 8 MB per picture. `.vsd`/`.vss` get a save-as message.
- **Export** (`vsdx-export.ts`): one page, no masters, `Rel*` geometry so shapes resize, icons rasterised to PNG, `AWSAB` user cells so boundaries, steps and the legend reopen here as themselves. Pinned sides and the around/through choice are not exported.
- Shapes tab: **From this file**; `App.addFileShapes` (stencils, one undo step, refused when view-only).
- **Checked against** four real Visio-made files from public test collections (not committed) and LibreOffice renders of them; that found and fixed dashed outlines, dropped group text and hidden lines. **Never opened in real Microsoft Visio**, in either direction. Written from memory of the format, not from Microsoft's reference.
- Known gap that will show on most real drawings: theme colours are not read, so themed fills come in white.

## Revision 28 — general drawing shapes (version 1.28.0)

Package 4 of `docs/IMPROVEMENT-PLAN.md`, asked for by the owner for colleagues who use Visio. The plan now also holds packages 5-8 (Visio export, Visio import with shapes read from the user's own file, picture reading, `TAD.aspx` with an `assets/TAD/` library folder); read it before starting any of them.

- **No Microsoft artwork.** The owner asked whether Microsoft's free stencils could be bundled with credit. Their download pages carry no licence and Microsoft's site terms forbid redistribution, so every shape here is this project's own geometry. Do not add Microsoft stencil files to the repository.
- `src/app/shapes.ts`: catalogue of 55 shapes (`SHAPES`, groups Basic / Arrows / Flowchart), each with `path(w, h)`, optional `textInset` and optional `visio` names (used by search and by the coming Visio packages; they are from memory, not checked against Visio).
- Saved format: `box.shape` is the catalogue id (unknown becomes `rect`), plus optional `box.strokeWidth`. Old boxes render byte for byte as before (`tests/fixtures/legacy-boxes.json`).
- `src/app/outline.ts`: after routing, the end segment of a line is run on to the shape's flattened outline. Routing itself is unchanged; rectangles and open shapes are not clipped. `tests/routing-stress-lib.ts` takes such an end back to the box before auditing.
- Library tab **Shapes** (`draw:<id>` items, `App.addShape`); properties panel gained dashed, thickness, bold and alignment.
- `drawio.ts` maps common draw.io and `mxgraph.flowchart.*` shapes to the catalogue.

## Revision 27 — rename in place, tab rename and reorder (version 1.27.0)

Third package of `docs/IMPROVEMENT-PLAN.md`. Packages 4-6 (general shapes, Visio export, Visio import) were added to the plan at the owner's request and are next.

- **Why double-click never worked on shapes:** each `pointerdown` re-renders the SVG, removing the element under the pointer, so Chrome sends no `dblclick`; the pointer is also captured on the `<svg>`. The canvas now times double-clicks itself (same item, 500 ms, 6 px) in `editor.ts` (`pressed`, `editLabel`, `finishLabel`).
- `src/app/inline-edit.ts`: the shared field and label rectangles. Textarea (Shift+Enter) for box, step and icon labels; single-line for boundaries, legend and lines. Limits match the side panel. `App.setLabel` is shared with the side panel.
- The add-bend square adds a bend only after a 3 px drag.
- `App.renameTab`, `App.renameDiagram`, `App.moveTab`; `src/app/tab-order.ts` holds the pure order helpers. On a two-window takeover the stored order wins unless tabs were moved here.
- `validateDiagram` gives a boundary without a style the default one.
- Not done: keyboard reordering of tabs (tabs are not focusable); tab dragging on touch screens is untested.

## Revision 26 — arrange faster (version 1.26.0)

Second package of `docs/IMPROVEMENT-PLAN.md`.

- `src/app/arrange.ts`: `align`, `distribute`, `bringToFront`, `sendToBack` (pure, unit-tested). A selected container carries its contents; locked shapes are not moved; `reparentAll` runs afterwards as after a drag. Front/back reorders `d.nodes` within the existing `drawOrder` layers, so a shape nested in a boundary still draws above a top-level shape.
- `App.arrange(how)` commits once and does nothing when view-only. Buttons carry `data-arrange`; they replace the old `#p-front` / `#p-back`.
- Ctrl/Cmd `+` `-` `0` zoom; Ctrl/Cmd `]` `[` order. `src/app/shortcuts.ts` holds the list shown by the `?` button and key: keep it in step with `bindKeys` and `editor.ts`.
- Known: double-clicking a shape does not focus its label field (existing; package 3 replaces that gesture). Bracket shortcuts need a layout with direct bracket keys.

## Revision 25 — don't lose work (version 1.25.0)

First package of `docs/IMPROVEMENT-PLAN.md` (a review of the whole app; read it for what is planned next).

- `beforeunload` asks before leaving while any tab is unsaved (`App.hasUnsavedTabs`). Ctrl/Cmd+S calls the new `App.save()`. The file picker is `multiple` and `App.importFiles` opens files one after another (also for drops); `showReport` resolves when the report is closed.
- **One window writes drafts** (`src/app/window-lock.ts`, `claimAutosave`): Web Locks where available, otherwise a localStorage heartbeat (`awsab.autosaveOwner`, 2 s beat, 6 s stale, a ping before taking over) for plain-http pages such as SharePoint 2010. Ownership is unknown for a few milliseconds at start and nothing is written until it is known. A secondary window shows a notice (`#status[data-owner="false"]`) and writes and deletes nothing. On takeover `App.takeOver`/`adopt` re-read storage and merge: tabs only the other window had are added, tabs changed in both are kept twice.
- **Undo snapshots without artwork** (`src/app/history.ts`): `Doc.last`, `saved`, `loaded` and the undo/redo stacks hold `snapshot(d, artwork)`, where each embedded payload is replaced by a version number into the tab's `Artwork` store. Drafts and saved files are rebuilt in full with `restoreSnapshot`. `saveTab` takes the diagram object.
- A tab opened from a file is not "blank" even when empty, so it is not reused for the next file.
- Not verified on a real SharePoint server or under real background-tab timer throttling (unit tests use fake timers).

## Revision 24 — lines go through shapes by default (version 1.24.0)

- Right-angled lines no longer avoid other shapes unless asked. Only the line's own two ends are walls, so it never runs back through them. The person bends lines where they want.
- `Diagram.avoidShapes` (off by default; the diagram panel's *Route lines around shapes* checkbox) switches every line back to routing around shapes. `DiagramEdge.route` gains `'around'` and `'through'` to override it for one line; unset follows the diagram. Both are kept in saved files.
- `routeLeg` takes the choice (`avoidsShapes(e, ctx)`): through-shape lines try only the end walls (normal, then tight clearance, then unpinned). The layout key and the quick-routing snapshot include the flag.
- Existing diagrams open with lines through shapes unless the flag is set. The routing, stress and quick-routing tests set `avoidShapes: true` and test the go-around router as before. New tests cover the default, and the e2e routing steps tick the checkbox.

## Revision 23 — SharePoint compatibility (version 1.23.0)

- `npm run release` also writes `app/SharePoint/AWS-Architecture-Builder.aspx`, a byte-identical copy of the standalone file named for SharePoint, which downloads `.html` files but shows `.aspx` pages. Git stores the identical blob once.
- `scripts/make-standalone.ts` now:
  - writes the file as pure ASCII (`\uXXXX` in scripts, CSS escapes in styles, character references in HTML), before the script hashes are taken;
  - fails the build if the output has a non-ASCII character or anything ASP.NET would parse as server code (`<%`, `<!-- #include`, `runat=`).
- Why: ASP.NET reads a page without a byte-order mark in the server's code page, and SharePoint can declare that charset. The previous build then failed its CSP hashes and stayed blank, which was confirmed by serving it with `charset=windows-1252`.
- `index.html` asks IE for its newest mode (`X-UA-Compatible: IE=edge`). It also shows a static "open in Edge or Chrome" message that the app replaces when it starts, so unsupported browsers aren't left blank.
- New end-to-end check: the page is served over plain http as `…/Shared Documents/AWS-Architecture-Builder.aspx` with a Windows-1252 header, under a non-localhost name, so there is no secure context and no Web Crypto. It checks that the app starts, its text is intact, and the edit password works through the script fallback.

## Revision 22 — Save keeps the file name (version 1.22.0)

- Each tab remembers the file it was opened from (`Doc.fileName`, passed by `importer.ts` to `App.setDiagram`) and, after a Save, the name it was saved as. It is kept across reloads in the `workspace` record (`files`).
- Save writes that same name; a draw.io file or picture is saved as `<same name>.awsarch.json`. Exports use the same base name. With no file, the name comes from the diagram title as before. Rules in `src/app/filenames.ts`, tests in `tests/filenames.test.ts` and an end-to-end check.
- Browsers save downloads to the downloads folder and cannot replace the original file in place; the name is the same, so it can be copied back over the original.

## Revision 21 — tabs (version 1.21.0)

- Several diagrams can be open at once, each in a tab above the canvas (`#doc-tabs`). **New** and **+** open an empty diagram in a new tab. **Open / Import** (`App.setDiagram`) opens in a new tab, or reuses the current tab when it is blank and untouched. Closing a tab with unsaved changes asks first; closing the last tab leaves an empty one.
- Each tab is a `Doc` in `App.docs` with its own diagram, selection, undo/redo, password keys and view. `App.diagram`, `selection` and the history fields are getters onto the showing tab, so the rest of the code is unchanged.
- Drafts are stored per tab in IndexedDB (`diagram:<id>`), with a `workspace` record listing the tabs, the active one and those with unsaved changes. A single draft from earlier versions is restored as the first tab. A tab counts as unsaved until it is saved to a file (*Save* marks it saved).

## Revision 20 — What's new (version 1.20.0)

- A **What's new** button at the bottom right of the app (in a full-width status bar) opens the version history: every release, newest first, with *New*, *Improved* and *Fixed* lists. A red dot marks it until the current version has been opened (`awsab.seenVersion` in localStorage).
- The history lives in `src/app/changelog.ts`. Revisions map to versions `1.<revision>.0`; `package.json` now carries the app version, and `tests/changelog.test.ts` checks that they match and that entries are newest first.
- **For every user-visible change, add an entry at the top of `src/app/changelog.ts` and bump `package.json`.** CLAUDE.md and the new AGENTS.md (for other coding agents) say so.

## Revision 19 — edit password

- **Password…** in the toolbar sets, changes or removes an edit password, or locks the diagram again. The saved file stays viewable by anyone; when it is opened, the diagram is view-only (pan, zoom, select, copy, export) until **Unlock to edit** is given the password.
- The file stores a `protection` record: a random salt, PBKDF2-SHA256 (60,000 iterations) and a check value derived from the password, never the password. It also stores an HMAC of the diagram content under a key only the password yields. Each edit made while unlocked re-signs it, so a change made outside the app without the password is reported on the next unlock.
- Limits (stated in the dialog): the diagram is not encrypted, so someone who rewrites the file by hand can remove the protection. It stops edits in the app and makes outside edits visible.
- SHA-256, HMAC and PBKDF2 also have plain-script versions in `src/app/protect.ts`, because Web Crypto is missing from pages served over plain http (for example an intranet site); tests check them against Node's crypto. View-only mode is enforced in the editor, the keyboard and paste handlers, the library, and the properties panel, and `App.commit()` reverts any change to a locked diagram.

## Revision 18 — two-way arrows and four-side connection handles

- A selected box or icon shows a connector handle on each side. Dropping near a target edge pins the arrival side; dropping in the centre keeps automatic routing.
- Connections can have arrowheads at either end, at both ends, or neither. Native saves and SVG exports preserve them. draw.io import reads its start and end arrow settings.

## Revision 17 — VPC Lattice and other networking symbols

- Checked the AWS Architecture Icons ZIP and both official PowerPoint decks for July 2026. They contain an official VPC Lattice service logo. The service network and other Lattice resources appear in AWS documentation diagrams, with no standalone artwork for those components in the checked packages.
- Added a VPC Lattice library tab with the official logo, the service network boundary and 17 pictorial resource shapes. Added the resource association, group and child resource configurations, access log subscription and target group health check. All resource shapes carry a visible `SHAPE` label.
- Applied the same pictorial treatment to the existing stand-ins for other networking families. Existing shape IDs still resolve.
- Restored the previously merged copy/paste work on top of the current routing and rectangle selection changes.

## Revision 16 — copy and paste

- Selected canvas items can be copied and pasted with the system clipboard in the same diagram or another builder tab. Copies include nested contents, applicable connections and embedded artwork. Paste adds to the current diagram and can be undone.
- Duplicate and paste share the logic for assigning new IDs and translating waypoints.

## Revision 15 — quick re-routing while dragging

- On diagrams with 30 or more lines, a drag (move, resize, bend) re-routes only the lines it affects: those attached to what moved and those passing near where it was or is. Every other line keeps its route. On a 200-icon, 300-line diagram a drag frame takes about 40 ms instead of about 1 s.
- The drop always routes everything exactly, so the result matches a fresh load. Exports always route exactly. See `setQuickRouting` in `src/app/routing.ts`; tests in `tests/quick-routing.test.ts`.

## Revision 14 — rectangle selection

- Shift- or Ctrl-drag on empty canvas draws a selection rectangle; everything wholly inside it is added to the selection, live as the rectangle grows. A plain drag on empty canvas still pans.

## Revision 13 — pinned connection sides

- A selected connection shows a diamond at each end. Drag it to another side of its shape to pin the line to that side, onto another shape to reconnect, or onto empty canvas to leave the end free. Double-click a pinned diamond to let the router choose again. The properties panel has *Leaves from* and *Arrives at* menus too.
- Pinned sides are kept in saved files (`fromSide`/`toSide`) and read from draw.io `exitX/exitY` and `entryX/entryY`. *Reverse* swaps them.
- When a pinned side is blocked (for example a shape touching it), the router falls back to the best free side rather than drawing through other shapes.
- The routing stress tests now pin random sides on a fifth of the lines and check that each line ends on its pinned side.

## Revision 12 — servers, devices and public connections

- Added a **Servers & Clients** library tab with 22 generic SVG symbols, including web, application, file and DNS servers, virtual machines, public clients, browser and tablet clients, public endpoints and edge gateways.
- Generic symbols are also findable in the default search. Saved diagram files embed any SVGs they use.

## Revision 11 — editable import from flat images

- PNG and JPEG imports can look for AWS icons and straight arrows when there is no embedded diagram. Recognized objects become native diagram nodes and edges. The user reviews a summary before opening the diagram and can optionally keep the source image as a locked reference.
- Conversion runs offline. It is intended for sharp images with coloured AWS icons and does not reconstruct original text or boundaries.

## Revision 10 — draw.io PNG import

- Accept older draw.io CLI PNGs with raw DEFLATE and PNGs with double-encoded metadata. Large text chunks can be read without passing every byte as a function argument.
- When a PNG contains no editable draw.io data, explain how to export an editable copy and ask before placing the image as a locked background.

## Revision 9 — desktop editing and import fixes

- Drafts now use IndexedDB and fall back to reading the previous localStorage draft. The editor reports autosave failures so users can save manually.
- Diagrams retain custom icon artwork when it is removed from the library. New and Open clear redo history, and duplicated connections copy and offset manual bends.
- draw.io import preserves self-loops and lines with saved free endpoints. Both survive native save and reload.

## Current state (revision 37)

- **Portable app:** `app/AWS Architecture Builder.html` is committed. Copy the folder anywhere and
  double-click the file to open it. **Rebuild it with `npm run release` after any code or icon change**,
  and commit it.
- **Application:** an offline, single-file AWS architecture diagram editor. It is TypeScript with Vite,
  has no runtime dependencies and no backend, and makes no network requests.
- **Icon source:** the official AWS package `vendor/aws-icon-package/Icon-package_07312026.zip`, which is
  committed.
  - SHA-256: `d2d166c453526471749d520e0db022c459abef759d2946cf2dd1d1c992dc6526`
  - Size: 13,988,918 bytes
  - Downloaded on 2026-12-14 from <https://aws.amazon.com/architecture/icons/>. Details are in
    `vendor/aws-icon-package/package-info.json`.
- **Catalogue:** 809 unique icons: 303 service, 419 resource, 48 general, 26 category and 13 group icons.
  There are 28 categories and 859 bundled asset files, with 50 dark variants.
- **Status:** all checks passed at the last run.
  - `npm test`: 400 unit tests, including the routing stress tests
  - `npm run audit:icons`: 28 of 28 checks; 100% coverage
  - `npm run test:e2e`: 71 end-to-end checks
- **draw.io import:** `.drawio` and `.xml` files, and draw.io PNG and SVG exports, become editable
  diagrams. Other pictures become a locked background to trace over. See the draw.io import section below.

## Verify before you change anything

```bash
npm install
npm run verify        # unit tests -> build -> completeness audit -> end-to-end tests
```

The audit and the end-to-end tests drive headless Chromium through Playwright. They use the global
Playwright installation if it isn't a project dependency; see `scripts/lib/playwright.ts`.

## Where things are

| Path | Purpose |
|---|---|
| `src/icon-library/core/` | Package parsing shared by the Node build and the in-browser importer: `zip.ts` (ZIP reader), `catalogue.ts` (generator), `taxonomy.ts` (display names and aliases), `svg.ts` (sanitiser), `update.ts` (diff and merge for library updates) |
| `src/icon-library/library.ts` | Runtime catalogue: tabs, search, resolving icon references and following renames |
| `src/icon-library/resource-shapes.ts` | Labelled stand-in shapes for components with no official icon. These are not AWS artwork. |
| `src/icon-library/groups.ts` | Boundary presets. Official group icons become presets automatically; 21 more are configurable. |
| `src/icon-library/required-components.ts` | The mandatory components and example searches that tests and the audit check |
| `src/app/` | Editor UI: `app.ts` (controller), `editor.ts` (canvas), `render.ts` (SVG rendering and exports), `model.ts`, `admin.ts` (offline library update screen), `store.ts` (IndexedDB and localStorage) |
| `src/app/drawio.ts`, `drawio-match.ts`, `importer.ts` | draw.io import. `drawio.ts` is pure (no DOM): it decodes the file and converts cells to nodes. `drawio-match.ts` maps draw.io AWS shape names to catalogue icons. `importer.ts` is the UI: Open / Import, page choice and the report dialog. |
| `examples/`, `docs/images/` | Public example (a draw.io file, plus its JSON and SVG exports) and the README screenshots. Regenerate both with `npm run build && npm run docs:screenshots`. |
| `src/app/drawio-aws-titles.ts` | draw.io's readable titles for its AWS shape names (Apache-2.0 data), used for matching |
| `tests/fixtures/` | `aws-sample.drawio`: a two-page draw.io file using real draw.io AWS styles. `drawio-aws4-shapes.json`: the 902 AWS shape names from draw.io's sidebar (Apache-2.0), used to measure match coverage. |
| `app/` | Committed portable build: the double-click HTML file plus `README.txt`. Generated by `npm run release`. |
| `scripts/` | `make-release.ts`, `fetch-aws-icons.ts`, `build-icon-catalogue.ts`, `bundle-icon-library.ts`, `make-standalone.ts`, `audit-icons.ts`, `e2e.ts` |
| `icon-library/` | Generated output, committed: `aws-icons-manifest.json`, `source-inventory.json` and `assets/**` |
| `AWS-ICON-AUDIT.md`, `aws-icon-audit.json` | Audit evidence, regenerated by `npm run audit:icons` |

## How to update to a newer AWS icon release

1. `npm run icons:fetch` downloads the latest package and replaces the ZIP and `package-info.json`. To work
   offline, run `npm run icons:fetch -- --file <zip>` instead.
2. `npm run icons:build` regenerates `icon-library/`.
3. `npm run verify` regenerates the audit and must pass.
4. Read the audit's package notes and the categories table.
   - If a mandatory component in `required-components.ts` now has a dedicated official icon, switch it
     from `shape` to `official`.
   - If AWS renamed a referenced icon, the audit fails and names the icon id.
5. Run `npm run release` to refresh `app/`.
6. Commit the new ZIP, `icon-library/`, `app/`, the audit files and an entry in this log.

## draw.io import

- **Node types:** the model has four. `icon` and `group` are as before. `box` is a rect, rounded rect,
  ellipse or text with a `BoxStyle`. `image` is a picture whose data sits in `diagram.embeddedIcons`
  under `import/<uuid>`.
- **Layers:** images and groups are drawn below connections; icons and boxes above. See `layerOf()` in
  `model.ts`.
- **Shape titles:** draw.io files store only internal shape names such as `instance2`.
  `drawio-aws-titles.ts` holds draw.io's readable title for each AWS shape (Apache-2.0 data from
  draw.io's sidebar). Matching tries both the name and the title. Re-extract the table from draw.io's
  `Sidebar-AWS4*.js` when draw.io adds shapes.
- **Ambiguous names are not guessed.** When the same name belongs to icons of several services and the
  draw.io name can't tell them apart (for example "Topic" for SNS and IoT), the shape becomes a grey box.
  The user's own label is tried last, and a match on it is reported as a closest match.
- **Matching order** (`AwsIconMatcher`): an exact normalised name first, then an alias with one best
  candidate, then the last part of the icon id, then all words matching with at most one extra word,
  then EC2 instance types mapped to EC2 Instance.
  - Anything except an exact name is reported as a closest match. No match means a grey labelled box.
  - A `resourceIcon` shape always resolves to the service icon.
- **Group mapping:** draw.io `grIcon` values map to boundary presets in `boundaryForGroup()`. Subnets
  are told apart by stroke colour, as in draw.io's sidebar.
- **Bend points:** draw.io bend points (`<Array as="points">`) are imported as connection `points`.
  A straight draw.io edge with bend points stays straight; every other edge is routed.
- **Not supported:** draw.io layers (all are imported) and rotation. Pictures linked by URL are reported and skipped, because the
  app makes no network requests.
- **Autosave:** large tracing pictures are stored in IndexedDB. If browser storage rejects a draft, the editor prompts users to save it to a file.

## Connection routing

`src/app/routing.ts` is pure, with no DOM.
- **Router:** `routeAll(d)` routes every connection in document order; the canvas, every export and the
  bend handles all use it. Each connection is routed by A* over a sparse grid built from the edges of
  nearby obstacles.
  - **Cost:** length, plus 30 per bend, plus 1.5 × the length that runs on top of a line routed earlier.
  - **Obstacles:** icons including their labels, shapes and text, and boundary title bands. Boundary
    borders are crossed freely.
    - Icon labels are measured as drawn: `src/app/labels.ts` wraps them the same way for the canvas and
      the router, at about 6.8 px per character.
    - Lines attach to the icon's own sides (`Rect.sx`), not to the edges of a wider label.
  - **Ports:** each side's midpoint, plus a point level with the other end when the two face each other.
  - **Search:** A* with a turn-aware estimate, weighted by `GREED` (1.5). Routes may be a little longer
    than the exact shortest, and the search is about 10× faster. Each search expands at most
    `MAX_EXPANSIONS` states.
  - **Fallbacks, in order:**
    1. A corridor of 160 px around the two ends.
    2. The same corridor, widened 3×.
    3. The wide corridor with a tight 3 px clearance, for shapes packed closer than the usual 14 px.
    4. Right angles that ignore other shapes, for an end that is walled in.
    5. A straight line, which only happens when the two ends overlap.
  - **Grid size:** lanes beside lines already drawn are added for the nearest `MAX_LANES` (40) lines only,
    so busy diagrams don't blow up the grid. Obstacles are marked rectangle by rectangle with binary
    search.
  - **Cache:** `routeAll` keeps the last result, keyed on layout only (node geometry, boundary titles,
    edge ends, route and bends), so the canvas, the handles and exports share one computation.
- **Edge fields:**
  - `route: 'straight'` opts out of routing.
  - `points` are manual bends. Each leg between bends is routed separately, and a leg can't leave a bend
    back the way it came.
    - On legs between bends, the two end shapes are walls, so a line never runs back through them.
    - A bend on, inside or right next to an end shape is joined to that shape's nearest side by
      `attach()`.
    - Bends stay corners of the path even on a straight run, so the editor can find their handles.
  - `moveNodes` moves the bends when both ends of the connection move.
- **Speed:** routing runs on every frame while you drag.
  - Realistic diagrams take 4–26 ms per re-route, for 10 to 200 connections.
  - The worst case tested, 300 random cross-diagram connections among 200 icons, takes about 2 s. If that
    ever matters, the next step is incremental re-routing of only the affected edges while dragging.
- **Stress tests:** `tests/routing-stress.test.ts`, with generators and a rule checker in
  `tests/routing-stress-lib.ts`.
  - Diagrams: 2,600 seeded random diagrams of scattered icons, grids, nested boundaries, and mixed icons,
    shapes and text, which is about 40,000 routes.
  - Every route is checked: finite coordinates; ends on the shapes' borders; no repeated points; right
    angles; never through another shape or back through its own ends; bends kept, in order; and zero
    fallbacks.
  - Also covered: edge cases (self-loops, overlapping and touching shapes, tight gaps, walled-in
    targets, huge and negative coordinates, awkward bends), determinism, the cache, and performance.
  - To replay a failure, build the same seed with the generators in the lib file.
- **Editor:** a selected connection shows `.bend-add` squares (drag to add a bend) and `.bend` circles
  (drag to move one, double-click to remove it). Double-clicks are timed in `onDown`, because the canvas
  captures the pointer.

## Numbered steps (TRA walkthroughs)

- **Model:** node type `step`, with `step: { n, target?, color, hideText? }`; its `label` holds the
  description. Node type `legend` lists the steps.
  - `isAnnotation()` marks both types. Annotations are never nested in boundaries, never connected (the
    editor refuses, and `validateDiagram` drops such edges), and are drawn on top of everything.
  - `moveNodes` moves a step with its target. `deleteNodes` keeps a step but drops a deleted target.
  - `nextStepNumber` and `renumberSteps` handle numbering.
- **Rendering (`render.ts`):**
  - `stepPointer` runs from the badge's edge to the nearest point of the component, with an
    arrowhead.
  - The description sits beside the badge, at most 30 characters a line.
  - `legendLayout` and `syncLegends` set a legend's height from its steps. The editor and `exportSvg`
    call it before drawing. Connections route around legends; steps don't block lines.
- **Placement (`steps.ts`):** `placeStep` scores six spots around the component by how much of the
  drawing the badge and its text would cover (icons with labels, shapes, boundary titles, lines, other
  steps) and takes the best.
- **UI:**
  - Toolbar buttons **+ Step** and **Steps legend**.
  - A step's properties: number, colour, description, "Points to", show or hide the text,
    **+ Next step**, **Renumber all**, and **Add steps legend**.
  - On a step, the connector dot becomes a red aim dot under the badge; dropping it on a component
    re-targets the step.
  - `editor.reveal()` scrolls to a newly added step or legend.

## Rules to keep

- The official package is the only source of the icon list. Never hand-maintain a list of icons.
  `taxonomy.ts` only adds display names and search aliases.
- Bundled official assets must stay byte-identical to the package files. The audit checks this.
- Never draw AWS-looking artwork. Stand-in shapes must stay visibly marked with the `SHAPE` tag.
- Keep the app offline: no online update checks, and no request to any address but the page's own site, and there only for the hash-checked add-on folder `assets/TAD/` (CSP `connect-src 'self'`, since revision 30).
- Diagram icon ids, such as `aws/resource/amazon-vpc.nat-gateway`, are stable references. Don't change the
  scheme for creating them without adding rename redirects.

## Known gaps and possible next steps

- Robotics isn't a category in package 07312026; the audit reports it as absent.
- VPC Lattice has only a service icon. Its sub-components use stand-in shapes.
- `dist/` is not committed. The `app/` folder is the committed, ready-to-use copy of the standalone build.

## Revision log

### Revision 8 — 2026-12-14
- Numbered steps for walkthroughs such as a TRA:
  - Badges with a description and an arrow to their component. They follow the component, can be
    re-aimed with the mouse, and are placed automatically where they cover the least.
  - A self-updating steps legend, renumbering, per-step colour, and hiding the text beside a badge.
  - Steps are included in every export.
- Tests: `tests/steps.test.ts` (13 tests) and an end-to-end step that adds steps with the toolbar,
  describes them, moves a component, re-aims a step by dragging, and checks the legend and SVG export.
- Docs: a README section with `docs/images/steps.png`, and a section in `app/README.txt`.
- On hold, at the user's request: incremental re-routing while dragging, for very large diagrams.

### Revision 7 — 2026-12-14
- Stress-tested connection routing, and fixed what the tests found:
  - **Speed.** 300 connections among 200 icons took 211 s and now take about 2 s; realistic diagrams take
    4–26 ms. The fixes were range-based obstacle marking, a turn-aware weighted search, capped lanes, an
    expansion budget, and a layout-keyed cache.
  - **Bend points vanished from the path** when a straight run went through them. The editor then
    couldn't place their handles. Bends are now kept as corners.
  - **Lines ran back through their own end shapes** on legs between bends. The ends are now walls there.
  - **Lines gave up and were drawn straight through everything**, about 1.6% of random routes. This
    happened when shapes were packed closer than the clearance, or a bend sat near a shape. Now there is
    a tight-clearance retry, a right-angle fallback for walled-in ends, `attach()` for bends on a shape,
    and bends inside another shape's clearance no longer block themselves. There are 0 fallbacks in about
    40,000 routes.
  - **A repeated point** appeared on straight lines whose bend lies on the border.
  - **Lines ran through icon labels wider than their icon**, such as "Web/app server A" in the example.
    Labels are now measured as drawn.
  - **A bend near a shape switched that shape off as an obstacle.** Now only a bend actually on a shape
    does that, and a bend merely near one uses the tight-clearance try.
- New tests:
  - `tests/routing-stress.test.ts`, with 24 tests.
  - An end-to-end step that, with the real mouse, makes 40 drags and 5 bends and checks every line on
    screen after each. It then undoes and redoes all 45 steps, and times redraws: 22 ms with 60 icons and
    109 connections.

### Revision 6 — 2026-12-14
- Connections now route around icons, their labels, shapes and boundary titles, with right angles.
  They keep off each other where they can, and re-route live while you drag.
- Manual bend points: select a connection, drag a square to add a bend, drag a dot to move it, and
  double-click to remove it. Each line, or all lines at once, can be switched between right-angled and
  straight.
- draw.io bend points are imported.
- Added tests: `tests/routing.test.ts` (11 tests) and an end-to-end step. That step checks that no routed
  line on the imported canvas crosses an icon, then bends a line with the mouse and removes the bend.

### Revision 5 — 2026-12-14
- Rewrote the README for public readers, with screenshots (`docs/images/`) and a worked example
  (`examples/three-tier-web-app.*`).
- Added `npm run docs:screenshots` (`scripts/screenshots.ts`).
- Fixed draw.io matching for real files, which store only internal shape names (`instance2`,
  `documents3`).
  - Added the `drawio-aws-titles.ts` vocabulary and stripping of trailing version digits.
  - Names shared by several services are no longer guessed.
  - The coverage test now imports each shape by name alone: 873 of 902 (97%).

### Revision 4 — 2026-12-14
- Added draw.io / diagrams.net import, opened from *Open / Import* or by dropping a file on the canvas.
  - Reads `.drawio` and `.xml` files, compressed or not, and multi-page files.
  - Reads PNG exports that carry an embedded diagram (tEXt, zTXt or iTXt chunks) and SVG exports
    that carry one (`content` attribute).
  - Maps AWS shapes to official icons (98% of draw.io's AWS 2025 shapes) and AWS groups to boundaries.
  - Keeps text, shapes, pictures and connections.
  - Shows an import report.
- Plain pictures are placed as a locked background to trace over.
- Added the `box` and `image` node types, with a properties panel for text and shape styles.
- Added tests: `tests/drawio.test.ts` (19 unit tests) and 4 new end-to-end steps.

### Revision 3 — 2026-12-14
- Added the portable `app/` folder: double-click `AWS Architecture Builder.html` to run the app offline.
- Added `npm run release` (`scripts/make-release.ts`) to rebuild that folder.
- Note: the repository's default branch on GitHub was still `claude/optimistic-bell-3l46mx` and needed
  switching to `main` in Settings.

### Revision 2 — 2026-12-14
- Committed the official package ZIP (`vendor/aws-icon-package/Icon-package_07312026.zip`), so the
  catalogue can be rebuilt and audited without network access.
- Added this handoff file.

### Revision 1 — 2026-12-14
- Initial application.
- Catalogue generator built from the official AWS package.
- Offline icon library management screen.
- Completeness audit (100%, 809 of 809), unit tests and end-to-end tests.
