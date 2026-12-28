# Improvement plan (December 2026)

Result of a review of the whole app after version 1.24.0. Items are grouped into work packages that
ship separately. Each package is one pull request with its own *What's new* entry.

How the work is done: the plan and acceptance tests are set here; a coding agent implements one
package at a time; the result is reviewed and must pass `npm run verify` before it is merged.

## Package 1 — don't lose work (version 1.25.0)

| # | Problem found | Change | How it is checked |
|---|---|---|---|
| 1.1 | Closing or reloading the browser window with unsaved tabs gives no warning. | `beforeunload` prompt while any tab has unsaved changes. | e2e: the handler asks only when a tab is unsaved. |
| 1.2 | No keyboard save. | Ctrl+S / Cmd+S saves the showing tab (same as the Save button). | e2e: Ctrl+S downloads the file and clears the tab's dot. |
| 1.3 | *Open / Import* and drag-and-drop take only the first of several files. | Accept several files; each opens in its own tab. | e2e: two files chosen at once give two tabs. |
| 1.4 | Two browser windows of the app on the same site overwrite each other's autosaved tabs without notice. | The first window owns autosave (Web Locks). A later window says so in the status bar, does not write drafts, and takes over when the first closes. | e2e: second page shows the notice and leaves the first page's drafts alone. |
| 1.5 | Every undo step stores a full copy of the diagram including embedded pictures: a 6 MB tracing picture costs over 1 GB across 200 steps, and makes each edit slower. | Undo snapshots leave out embedded artwork, which is kept once per tab and re-attached on undo/redo. | Unit test of the snapshot helpers; e2e: undo/redo with a large picture keeps the picture, and snapshots stay small. |

## Package 2 — arrange faster (version 1.26.0)

| # | Problem found | Change | How it is checked |
|---|---|---|---|
| 2.1 | Lining up shapes is manual. | Align (left, centre, right, top, middle, bottom) and distribute (horizontally, vertically) for two or more selected shapes, in the properties panel. | Unit tests of the geometry; e2e: three icons aligned and distributed. |
| 2.2 | Overlapping shapes cannot be reordered. | Bring to front / send to back. | Unit test; e2e: order changes on canvas and survives save. |
| 2.3 | Zoom needs the mouse or toolbar. | Ctrl/Cmd `+`, `-`, `0` (fit). | e2e. |
| 2.4 | Shortcuts are undiscoverable. | A **?** button opening a list of mouse and keyboard shortcuts. | e2e: the dialog lists them. |

## Package 3 — rename and tabs in place (version 1.27.0)

| # | Problem found | Change | How it is checked |
|---|---|---|---|
| 3.1 | Renaming a shape or line needs the side panel. | Double-click a shape or a line to type its label on the canvas (Enter keeps, Esc cancels). | e2e. |
| 3.2 | Renaming a diagram needs the toolbar box. | Double-click a tab to rename it. | e2e. |
| 3.3 | Tabs cannot be reordered. | Drag a tab to move it; the order is kept after a reload. | e2e. |

## Package 4 — general drawing shapes (version 1.28.0)

Requested for colleagues who are used to Visio. All shapes are drawn by this project as plain geometry;
nothing is copied from Microsoft's stencils.

| # | Change | How it is checked |
|---|---|---|
| 4.1 | A **Shapes** tab in the library with basic shapes (rectangle, rounded rectangle, ellipse, diamond, triangle, right triangle, parallelogram, trapezoid, pentagon, hexagon, octagon, star, cross, cylinder, cube, cloud, callout, note, block arrows in four directions and two-way, chevron, brackets) and flowchart shapes (process, decision, terminator, data, document, multi-document, predefined process, manual input, manual operation, preparation, stored data, database, display, delay, connector, off-page connector, merge, summing junction, or). | Unit test: every shape has geometry that validates and renders; e2e: add several from the tab, resize, label, connect, save and reopen. |
| 4.2 | Fill, outline, dashed outline and text colour for these shapes in the properties panel (as boxes have today). | e2e. |
| 4.3 | Shapes export in PNG / SVG and survive save, undo and copy/paste. Lines attach to the shape's outline, not only its bounding box, for diamonds and ellipses. | Unit + e2e. |

## Package 5 — export to Visio (version 1.29.0)

| # | Change | How it is checked |
|---|---|---|
| 5.1 | **Export > Visio (.vsdx)**: shapes, boundaries, text, lines with arrowheads and labels, steps, and AWS icons as embedded pictures. Written in the browser with the project's own zip code; no upload. | Unit test: the package has the required parts and valid XML, and reading it back with package 6 gives the same shapes and lines. Manual check in Visio is still needed (none is available in the build environment). |

## Package 6 — open Visio files (version 1.30.0)

The owner confirmed this design: shapes come from the user's own file, so nothing of Microsoft's is
bundled with the app.

| # | Change | How it is checked |
|---|---|---|
| 6.1 | **Open / Import** accepts `.vsdx`: every shape is drawn from the geometry stored in the file (its own or its master's), with size, position, rotation, text, fill and outline; connectors keep their ends, arrowheads and labels; groups and embedded pictures come across; one tab per page. A shape whose geometry cannot be read becomes a labelled rectangle and is listed in the import report. | Unit tests on hand-built `.vsdx` fixtures (lines, arcs, elliptical arcs, ellipses, relative geometry, masters, groups); round trip with package 5. |
| 6.2 | The shapes found in the file appear in the Shapes tab under **From this file**, so more of the same shape can be added. Their outlines are saved inside the diagram. | e2e: import, add another from the section, save, reopen. |
| 6.3 | **Open / Import** also accepts a stencil file (`.vssx`) from the user's machine: its shapes are added to **From this file** for the showing diagram. | Unit + e2e with a hand-built fixture. |
| 6.4 | Old binary `.vsd` / `.vss` files are refused with a message to save as `.vsdx` / `.vssx` in Visio. | e2e. |

Expected limits, to be stated in the README: gradients, shadows, themes and data-driven behaviour are not
reproduced; only shapes used in a drawing are in its file.

## Package 7 — read pictures better (version 1.31.0)

Requested because Visio drawings usually arrive as an exported picture. Today **Try converting image**
(`src/app/image-convert.ts`) finds AWS icons and only straight, aligned arrows between them; everything
else in the picture is dropped. A picture carries no structure, so this stays a best guess: a `.vsdx`
(package 6) is always the better source, and the import report says so.

| # | Problem found | Change | How it is checked |
|---|---|---|---|
| 7.1 | Whatever is not recognised disappears. | The picture is kept as a locked, faded background under the converted items, so nothing is lost and the rest can be traced. One click removes it. | e2e. |
| 7.2 | Boxes and boundaries are ignored. | Outlined and filled rectangles (solid or dashed, square or rounded corners), ellipses and diamonds become editable shapes or boundaries with their colours; items inside a boundary are nested in it. | Unit tests on drawn test pictures; e2e. |
| 7.3 | Only straight arrows between aligned icons are read. | Lines are followed through corners, between any two recognised items (icons, shapes, boundaries), with arrowheads at either or both ends and dashed lines. | Unit tests on drawn test pictures. |
| 7.4 | Text is lost: reading it needs an OCR engine, which the single file cannot carry. | With the add-on folder of package 8 present, text is read and becomes editable labels on the item it belongs to. Without the folder, the words stay visible in the background picture of 7.1 and the report says why they were not read. | Unit + e2e, both with and without the folder. |
| 7.5 | Pictures from Visio are often large or scaled, and icon matching fails on them. | Matching works across sizes (the scan is repeated at several scales) and on JPEG artefacts; transparent and dark backgrounds are handled. | Unit tests at 50%, 100%, 200% and JPEG quality 70. |
| 7.6 | No way to judge the result. | The import report lists what was recognised (counts of icons, shapes, lines, text blocks) and what was left in the background. | e2e. |

## Package 8 — SharePoint page name and add-on folder (version 1.32.0, built before 7.4)

The owner hosts the app on SharePoint as `TAD.aspx` and allows a folder `assets/TAD/` beside it for
libraries that are too big for the single file.

| # | Change | How it is checked |
|---|---|---|
| 8.1 | The release writes `app/SharePoint/TAD.aspx` (replacing `AWS-Architecture-Builder.aspx`) and `app/SharePoint/assets/TAD/`. Upload both, keeping the folder beside the page. | Release test: both exist; the page is still pure ASCII without ASP.NET syntax. |
| 8.2 | The page looks for add-ons only in `assets/TAD/` on its own site, and only when a feature needs one. Its security policy allows scripts, WebAssembly and data from that folder and from nowhere else; no other address is ever contacted. | e2e over the http stand-in: requests go only to the page's own origin under `assets/TAD/`. |
| 8.3 | Everything works without the folder, as today: the portable `app/` file opened from disk, or the page uploaded alone. Features that need an add-on say that the folder is missing. | e2e with and without the folder. |
| 8.4 | First add-on: text recognition (Tesseract, Apache-2.0 licence, with English language data), used by 7.4. Licences of bundled libraries are listed in `THIRD-PARTY-NOTICES.md` and in the folder. | Unit + e2e: a test picture with known words is read. |

The owner confirmed the folder is in the same place as the page (`.../TAD.aspx` and `.../assets/TAD/`),
and that any later improvement may put the libraries it needs there.

## Package 9 — acceptance test with real samples (after packages 5-8)

Asked for by the owner: once everything is built, test importing on real material and fix what fails.

| Sample | Source | What is checked |
|---|---|---|
| Visio drawings (`.vsdx`) and a stencil (`.vssx`) | Public test collections with open licences, and any file the owner's colleagues can share | Shapes, text, lines, groups, pages; compared with an independent render of the same file |
| AWS architecture pictures (PNG) | Published AWS reference architecture diagrams | Icons recognised, boundaries, lines, text read with the `assets/TAD/` add-on |
| Pictures exported from Visio (PNG) | Renders of the sample drawings, and real Visio exports from the owner if available | Shapes, lines and text recovered; what stays in the background |

Samples are used for testing only and are not committed unless their licence allows it. The result is a
short report in `docs/` listing, per sample, what came across and what did not, and every fault found
gets a fix and a test built from a hand-made fixture.

## Package 10 — line colour and thickness (after package 9)

Asked for by the owner: style arrows as in PowerPoint.

| # | Change | How it is checked |
|---|---|---|
| 10.1 | A line has a colour (swatches plus any colour) and a thickness (0.5 to 6), set in the line's properties; the arrowhead takes the same colour and grows with the thickness; the label keeps its own readable colour. | Unit: model sanitising; e2e: change both, save, reopen. |
| 10.2 | Dash style: solid, dashed, dotted (today only solid or dashed). | e2e. |
| 10.3 | Several selected lines can be styled at once, and a new line starts with the style of the last one styled (as PowerPoint's "set as default line"). | e2e. |
| 10.4 | The style is kept in PNG / SVG / HTML export, in Visio export and import, in draw.io import (stroke colour and width), and when a picture is converted (the colour and thickness sampled from the picture). | Unit + e2e. |

## Later (not scheduled)

- Split `src/app/app.ts` (about 1,460 lines) into modules: tabs/documents, properties panels, password
  dialogs. Split `scripts/e2e.ts` (about 1,330 lines) into one file per area. No user-visible change, so
  it waits until the packages above have landed and the files stop moving.
- Smart guides while dragging (snap to the edges and centres of nearby shapes).
- Export every open tab at once; print / PDF with a title block for TRA documents.
- Copy the steps legend as a table for pasting into Word.

## Rules for every package

- The single file stays complete by itself, offline, with no runtime dependencies. From package 8 on, a
  feature that needs a large library may load it from `assets/TAD/` beside the page (same site only, with a
  licence that allows bundling, listed in `THIRD-PARTY-NOTICES.md`), and must say so plainly when the
  folder is missing.
- The standalone file stays pure ASCII and free of ASP.NET syntax (the build checks this), so the
  SharePoint `.aspx` copy keeps working.
- View-only (password-locked) diagrams must not be changed by any new command.
- New behaviour gets unit tests where it is pure logic and an end-to-end check where it is interaction.
