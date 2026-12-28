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

## Later (not scheduled)

- Split `src/app/app.ts` (about 1,460 lines) into modules: tabs/documents, properties panels, password
  dialogs. Split `scripts/e2e.ts` (about 1,330 lines) into one file per area. No user-visible change, so
  it waits until the packages above have landed and the files stop moving.
- Smart guides while dragging (snap to the edges and centres of nearby shapes).
- Export every open tab at once; print / PDF with a title block for TRA documents.
- Copy the steps legend as a table for pasting into Word.

## Rules for every package

- The app stays offline (`connect-src 'none'`), a single file, with no runtime dependencies.
- The standalone file stays pure ASCII and free of ASP.NET syntax (the build checks this), so the
  SharePoint `.aspx` copy keeps working.
- View-only (password-locked) diagrams must not be changed by any new command.
- New behaviour gets unit tests where it is pure logic and an end-to-end check where it is interaction.
