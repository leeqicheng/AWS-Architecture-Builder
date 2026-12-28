/** Application controller: state, toolbar, icon library panel, properties panel. */
import { IconLibrary, TABS, type CatalogItem, type CustomIcon, type InstalledLibrary, type TabId } from '../icon-library/library.ts';
import { inspectSvg, sanitizeSvg, bytesToBase64, pngSize } from '../icon-library/core/svg.ts';
import { Editor, DRAG_MIME } from './editor.ts';
import { ARROWHEADS, byId, deleteNodes, groupAt, isAnnotation, moveNodes, emptyDiagram, newId, nextStepNumber, randomKey, renumberSteps, reparentAll, STEP_COLOR, STEP_SIZE, usedIconRefs, validateDiagram, type Arrowheads, type Diagram, type DiagramEdge, type DiagramNode, type Side } from './model.ts';
import { diagramBounds, esc, exportHtml, exportJson, exportSvg } from './render.ts';
import { prefs, loadCustomIcons, saveCustomIcons, saveTab, deleteTab, saveWorkspace, loadWorkspace } from './store.ts';
import { openAdmin } from './admin.ts';
import { OPEN_ACCEPT, openFile } from './importer.ts';
import { pastedPicture } from './paste-picture.ts';
import { placeStep } from './steps.ts';
import { APP_VERSION, CHANGELOG } from './changelog.ts';
import { keyFits, protect, sign, unlock, type EditKey } from './protect.ts';
import { insertFragment, selectedFragment } from './clipboard.ts';
import { saveFileName, stripExtension } from './filenames.ts';
import { Artwork, restoreSnapshot, snapshot } from './history.ts';
import { claimAutosave } from './window-lock.ts';
import { align, arrangeable, bringToFront, distribute, sendToBack, type Alignment } from './arrange.ts';
import { showShortcuts } from './shortcuts.ts';
import { inlineEdit, type InlineEdit } from './inline-edit.ts';
import { dropIndex, followOrder, moveItem } from './tab-order.ts';
import { SHAPE_GROUPS, SHAPES, searchShapes, shapeById, type ShapeDef } from './shapes.ts';
import { addFileShape, FILE_PREFIX, fileShapeOf, scalePath, type FileShape, type FileShapes } from './file-shapes.ts';
import { exportVsdx } from './vsdx-export.ts';
import { dashOfLine, LINE_COLOR, LINE_SWATCHES, LINE_WIDTH, LINE_WIDTHS, setArrowheads, setColor, setDash, setWidth, styleOfLine, type Dash, type LineStyle } from './line-style.ts';

/** One open diagram (a tab): its content, history, selection and view. */
interface Doc {
  id: string;
  diagram: Diagram;
  selection: Set<string>;
  undoStack: string[];
  redoStack: string[];
  /** Embedded artwork, kept out of the history strings (see history.ts). */
  artwork: Artwork;
  /** The diagram as last committed (a snapshot, like the history). */
  last: string;
  /** The diagram as this tab and browser storage last agreed on it, to tell which side changed. */
  loaded: string;
  /** The diagram as last saved to (or opened from) a file, to mark unsaved changes. */
  saved: string;
  /** Keys for editing a password-protected diagram, once the password has been given. Never saved.
   *  Earlier ones are kept so that undoing a password change does not lock the diagram. */
  editKeys: EditKey[];
  view?: { x: number; y: number; zoom: number };
  /** The file the diagram was opened from or last saved as: Save writes back to the same name. */
  fileName?: string;
}

let docCounter = 0;
function newDoc(d: Diagram, id = `tab-${Date.now().toString(36)}-${(docCounter++).toString(36)}`, saved?: string): Doc {
  const artwork = new Artwork();
  const json = snapshot(d, artwork);
  return { id, diagram: d, selection: new Set(), undoStack: [], redoStack: [], artwork, last: json, loaded: json, saved: saved ?? json, editKeys: [] };
}

/** A tab as browser storage holds it. */
type Draft = NonNullable<Awaited<ReturnType<typeof loadWorkspace>>>['tabs'][number];

/** Marks a library item as a drawing shape, not an icon (the catalogue has its own `shape/…` ids). */
const SHAPE_ITEM = 'draw:';

/** The library's tabs: the icon catalogue's, and the drawing shapes after the other extras. */
const LIBRARY_TABS = TABS.flatMap((t): Array<{ id: TabId | 'shapes'; label: string }> => (t.id === 'custom' ? [{ id: 'shapes', label: 'Shapes' }, t] : [t]));

const DEFAULT_SIZE: Record<string, number> = { service: 64, resource: 48, general: 48, category: 64, group: 40, shape: 64, enterprise: 56, custom: 64 };

export class App {
  lib: IconLibrary;
  editor!: Editor;
  /** The open diagrams, one per tab, and the one showing. */
  docs: Doc[];
  private doc: Doc;
  /** Tabs whose draft is waiting to be written or deleted. */
  private pendingDrafts = new Set<string>();
  private pendingDeletes = new Set<string>();
  /** Whether this window writes drafts (see window-lock.ts). Not known until the browser answers. */
  private owner?: boolean;
  /** Counts ownership answers, so a takeover that was overtaken by a later one does nothing. */
  private turn = 0;
  /** Tabs closed here, in case another window still has a newer draft of one. */
  private closed = new Map<string, Doc>();
  /** The empty tab made because there was nothing to restore. */
  private placeholder?: Doc;
  private pendingWorkspace = false;
  /** The name field open in a tab. */
  private renameEdit: InlineEdit | null = null;
  /** Whether tabs were moved in this window, so its order wins over another window's. */
  private reordered = false;
  private savingDraft = false;
  private draftFailed = false;
  private lastPaste?: { text: string; count: number };
  /** The style of the line last styled here: new hand-drawn lines start with it. Not saved. */
  newLineStyle?: LineStyle;
  /** A passing message in the status bar. */
  private notice = '';
  private noticeTimer = 0;
  /** What the Shapes tab last listed under "From this file". */
  private paletteShown = '';
  tab: TabId | 'shapes' = 'all';
  query = '';
  category = '';
  showLegacy = false;
  private observer?: IntersectionObserver;
  private el: Record<string, HTMLElement> = {};

  constructor(installed: InstalledLibrary, custom: CustomIcon[], saved?: { tabs: Array<{ id: string; diagram: unknown; unsaved?: boolean; fileName?: string }>; active: string } | null) {
    this.lib = new IconLibrary(installed, custom);
    this.docs = [];
    for (const t of saved?.tabs ?? []) {
      const doc = this.draftDoc(t);
      if (doc) this.docs.push(doc);
    }
    if (!this.docs.length) this.docs.push((this.placeholder = newDoc(emptyDiagram())));
    this.doc = this.docs.find((x) => x.id === saved?.active) ?? this.docs[0];
  }

  /** A tab restored from browser storage, or nothing if the draft is damaged. */
  private draftDoc(t: Draft, id = t.id): Doc | undefined {
    try {
      const d = validateDiagram(t.diagram);
      this.embedCustomIcons(d);
      // A tab that had unsaved changes still has them.
      const doc = newDoc(d, id, t.unsaved ? '' : undefined);
      if (t.fileName) doc.fileName = t.fileName;
      return doc;
    } catch {
      return undefined;
    }
  }

  /* The state of the tab showing. */
  get diagram(): Diagram {
    return this.doc.diagram;
  }
  set diagram(d: Diagram) {
    this.doc.diagram = d;
  }
  get selection(): Set<string> {
    return this.doc.selection;
  }
  set selection(s: Set<string>) {
    this.doc.selection = s;
  }
  private get undoStack(): string[] {
    return this.doc.undoStack;
  }
  private get redoStack(): string[] {
    return this.doc.redoStack;
  }
  private set redoStack(v: string[]) {
    this.doc.redoStack = v;
  }
  private get last(): string {
    return this.doc.last;
  }
  private set last(v: string) {
    this.doc.last = v;
  }
  private get editKeys(): EditKey[] {
    return this.doc.editKeys;
  }
  private set editKeys(v: EditKey[]) {
    this.doc.editKeys = v;
  }

  mount(root: HTMLElement): void {
    root.innerHTML = `
<header class="toolbar">
  <div class="brand" title="AWS Architecture Builder">AWS Architecture Builder</div>
  <input id="diagram-name" class="name" aria-label="Diagram name" maxlength="200">
  <div class="tb-group">
    <button data-act="new" title="New diagram in a new tab">New</button>
    <button data-act="open" title="Open a diagram (.json), a Visio drawing or stencil (.vsdx, .vssx), a draw.io file (.drawio, .xml, or PNG/SVG exported from draw.io) or a picture to trace. A copied picture can be pasted with Ctrl+V">Open / Import</button>
    <button data-act="save" title="Save self-contained diagram (.json) (Ctrl+S)">Save</button>
    <div class="menu"><button data-act="export-menu" aria-haspopup="true">Export ▾</button>
      <div class="menu-list" hidden>
        <button data-act="export-svg">SVG (self-contained)</button>
        <button data-act="export-png">PNG</button>
        <button data-act="export-html">HTML page</button>
        <button data-act="export-vsdx">Visio (.vsdx)</button>
        <button data-act="save">Diagram JSON (with icons)</button>
      </div></div>
  </div>
  <div class="tb-group">
    <button data-act="undo" title="Undo (Ctrl+Z)">↶</button>
    <button data-act="redo" title="Redo (Ctrl+Y)">↷</button>
    <button data-act="zoom-out" title="Zoom out (Ctrl+-)">−</button>
    <span id="zoom" class="zoom">100%</span>
    <button data-act="zoom-in" title="Zoom in (Ctrl++)">+</button>
    <button data-act="fit" title="Fit diagram (Ctrl+0)">Fit</button>
  </div>
  <div class="tb-group">
    <button data-act="add-step" title="Add a numbered step pointing at the selected component (for walkthroughs such as a TRA)">+ Step</button>
    <button data-act="add-legend" title="Add a list of all steps with their descriptions, kept up to date">Steps legend</button>
  </div>
  <div class="tb-group right">
    <button data-act="unlock" class="unlock" title="This diagram has an edit password. Anyone can view it; enter the password to edit." hidden>🔒 Unlock to edit</button>
    <button data-act="password" title="Set, change or remove the edit password, or lock the diagram">Password…</button>
    <button data-act="admin" title="Manage the offline AWS icon library">Icon Library</button>
    <button data-act="shortcuts" title="Keyboard and mouse shortcuts" aria-label="Keyboard and mouse shortcuts">?</button>
  </div>
  <input type="file" id="open-file" accept="${OPEN_ACCEPT}" multiple hidden>
  <input type="file" id="custom-file" accept=".svg,.png,image/svg+xml,image/png" multiple hidden>
</header>
<main class="layout">
  <aside class="library" aria-label="Icon library">
    <div class="tabs" role="tablist">${LIBRARY_TABS.map((t) => `<button role="tab" data-tab="${t.id}">${esc(t.label)}</button>`).join('')}</div>
    <div class="lib-controls">
      <input id="search" type="search" placeholder="Search icons (e.g. Lattice, TGW, VPCE, SG)…" aria-label="Search icons" autocomplete="off">
      <div class="row">
        <select id="category" aria-label="Category"></select>
        <label class="chk"><input type="checkbox" id="legacy"> Legacy</label>
      </div>
      <button id="add-custom" class="small" hidden>+ Add custom icon (SVG/PNG)</button>
    </div>
    <div id="count" class="count"></div>
    <div id="grid" class="grid" role="listbox" aria-label="Icons"></div>
  </aside>
  <section class="canvas-wrap">
    <div id="doc-tabs" class="doc-tabs" role="tablist" aria-label="Open diagrams"></div>
    <div id="canvas-host" class="canvas-host"></div>
  </section>
  <aside id="props" class="props" aria-label="Properties"></aside>
</main>
<footer class="statusbar">
  <div id="status" class="status"></div>
  <button id="whats-new" class="whats-new" title="Version history: new features and fixes">What's new <span class="ver">v${APP_VERSION}</span><span class="dot" hidden></span></button>
</footer>`;
    for (const id of ['doc-tabs', 'diagram-name', 'search', 'category', 'legacy', 'grid', 'count', 'props', 'status', 'zoom', 'open-file', 'custom-file', 'add-custom']) {
      this.el[id] = root.querySelector(`#${id}`)!;
    }
    this.editor = new Editor(this, root.querySelector('#canvas-host')!);
    this.bindToolbar(root);
    this.bindLibrary(root);
    this.bindKeys();
    this.bindClipboard();
    this.bindWhatsNew(root);
    this.bindTabs();
    (this.el['diagram-name'] as HTMLInputElement).value = this.diagram.name;
    this.refreshCategories();
    this.renderLibrary();
    this.renderProps();
    this.renderTabs();
    requestAnimationFrame(() => this.editor.fit());
    window.addEventListener('beforeunload', (e) => {
      this.finishEditing();
      if (!this.hasUnsavedTabs()) return;
      e.preventDefault();
      e.returnValue = '';
    });
    claimAutosave((owner) => this.setOwner(owner));
  }

  /* -------------------------------------------------- windows and drafts */

  /** Until the browser says which window this is, drafts are queued and not written: writing first
   *  could overwrite another window's tabs, while waiting the few milliseconds loses nothing. */
  private setOwner(owner: boolean): void {
    const turn = ++this.turn;
    if (owner && this.owner === false) return void this.takeOver(turn);
    this.owner = owner;
    void this.flush();
  }

  /** The window that owned autosave has gone: keep its tabs as well as ours, then write them all. */
  private async takeOver(turn: number): Promise<void> {
    const stored = await loadWorkspace().catch(() => null);
    if (turn !== this.turn) return;
    this.finishEditing();
    if (stored) {
      this.adopt(stored.tabs);
      // The other window's order is newer unless tabs were moved here.
      if (!this.reordered) this.docs = followOrder(this.docs, stored.tabs.map((t) => t.id));
    }
    this.owner = true;
    for (const d of this.docs) this.pendingDrafts.add(d.id);
    this.pendingWorkspace = true;
    this.renderTabs();
    await this.flush();
  }

  /** Merges the drafts another window left behind into the tabs open here, without dropping either's work. */
  private adopt(drafts: Draft[]): void {
    const showing = this.doc;
    for (const t of drafts) {
      const mine = this.docs.find((d) => d.id === t.id) ?? this.closed.get(t.id);
      const theirs = this.draftDoc(t);
      if (!theirs) continue;
      if (!mine) {
        this.docs.push(theirs);
        continue;
      }
      const content = snapshot(theirs.diagram, mine.artwork);
      const theyChanged = content !== mine.loaded && content !== mine.last;
      if (this.closed.has(t.id)) {
        // Closed here: it stays closed unless the other window changed it since.
        if (theyChanged) this.docs.push(theirs);
        else this.pendingDeletes.add(t.id);
      } else if (theyChanged && mine.last === mine.loaded) {
        theirs.view = mine.view;
        theirs.editKeys = mine.editKeys;
        this.docs[this.docs.indexOf(mine)] = theirs;
        if (mine === this.doc) this.doc = theirs;
      } else if (theyChanged) {
        // Changed in both windows: keep both, each in its own tab.
        const copy = this.draftDoc(t, newDoc(emptyDiagram()).id);
        if (copy) this.docs.splice(this.docs.indexOf(mine) + 1, 0, copy);
      } else if (content === mine.last && !t.unsaved) {
        mine.saved = mine.last;
      }
    }
    const p = this.placeholder;
    if (p && drafts.length && this.docs.length > 1 && this.docs.includes(p) && this.isBlank(p)) {
      this.docs.splice(this.docs.indexOf(p), 1);
      if (this.doc === p) this.doc = this.docs[0];
    }
    if (this.doc !== showing) this.showDoc(!this.doc.view);
  }

  private bindTabs(): void {
    const bar = this.el['doc-tabs'];
    // The tab under each of the last two presses, for double-clicks.
    let presses: [string | null, string | null] = [null, null];
    let dragged = false;
    bar.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (dragged) return;
      const close = t.closest('[data-close]')?.getAttribute('data-close');
      if (close) return this.closeTab(close);
      if (t.closest('[data-act="new-tab"]')) return this.newTab();
      const id = t.closest('[data-doc]')?.getAttribute('data-doc');
      if (id) this.switchTab(id);
    });
    bar.addEventListener('dblclick', () => {
      const [first, second] = presses;
      if (second && first === second) this.renameTab(second);
    });
    bar.addEventListener('pointerdown', (e) => {
      const t = e.target as Element;
      if (e.button !== 0 || t.closest('input')) return;
      dragged = false;
      const button = t.closest('[data-close], [data-act="new-tab"]');
      const id = t.closest('[data-doc]')?.getAttribute('data-doc') ?? null;
      presses = [presses[1], button ? null : id];
      const hit = button ?? t.closest('[data-doc]');
      if (!hit) return;
      let to: number | null = null;
      const move = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId || button || !id) return;
        // A small threshold, so that a shaky click still switches tabs.
        if (!dragged && Math.abs(ev.clientX - e.clientX) < 6) return;
        dragged = true;
        presses = [null, null];
        // A strip too full to show every tab scrolls at its ends.
        const r = bar.getBoundingClientRect();
        if (ev.clientX < r.left + 24) bar.scrollLeft -= 12;
        else if (ev.clientX > r.right - 24) bar.scrollLeft += 12;
        to = this.showDrop(id, ev.clientX);
      };
      const up = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (dragged) {
          this.showDrop(null);
          if (ev.type === 'pointerup' && id && to !== null) this.moveTab(id, to);
          return;
        }
        // The press closed a name field, which redrew the strip: the browser then sends no click.
        if (ev.type !== 'pointerup' || hit.isConnected) return;
        const at = document.elementFromPoint(ev.clientX, ev.clientY);
        const close = hit.getAttribute('data-close');
        if (close) {
          if (at?.closest('[data-close]')?.getAttribute('data-close') === close) this.closeTab(close);
        } else if (button) {
          if (at?.closest('[data-act="new-tab"]')) this.newTab();
        } else if (id && at?.closest('[data-doc]')?.getAttribute('data-doc') === id) this.switchTab(id);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    // Middle-click closes a tab, as in a browser.
    bar.addEventListener('auxclick', (e) => {
      const id = (e.target as Element).closest('[data-doc]')?.getAttribute('data-doc');
      if (id && e.button === 1) this.closeTab(id);
    });
  }

  /** Marks where the dragged tab would land, and returns that position. With no tab, clears the marks. */
  private showDrop(id: string | null, x = 0): number | null {
    const tabs = [...this.el['doc-tabs'].querySelectorAll<HTMLElement>('.doc-tab')];
    for (const t of tabs) t.classList.remove('dragging', 'drop-before', 'drop-after');
    const source = tabs.find((t) => t.dataset.doc === id);
    if (!source) return null;
    source.classList.add('dragging');
    const others = tabs.filter((t) => t !== source);
    const to = dropIndex(others.map((t) => t.getBoundingClientRect().left + t.offsetWidth / 2), x);
    if (others[to]) others[to].classList.add('drop-before');
    else others[others.length - 1]?.classList.add('drop-after');
    return to;
  }

  /** Moves a tab to a position in the strip. Allowed for view-only diagrams: none of them changes. */
  moveTab(id: string, toIndex: number): void {
    this.finishEditing();
    const from = this.docs.findIndex((d) => d.id === id);
    const next = moveItem(this.docs, from, toIndex);
    if (next.every((d, i) => d === this.docs[i])) return;
    this.docs = next;
    this.reordered = true;
    void this.autosave(true, false);
  }

  /** Types a new name for the showing diagram in its tab. */
  private renameTab(id: string): void {
    if (this.renameEdit || this.readOnly || id !== this.doc.id) return;
    const name = [...this.el['doc-tabs'].querySelectorAll<HTMLElement>('.doc-tab')].find((t) => t.dataset.doc === id)?.querySelector('.doc-name');
    if (!name) return;
    const edit = inlineEdit(this.diagram.name, {
      multiline: false,
      maxLength: 200,
      label: 'Diagram name',
      done: (text) => {
        this.renameEdit = null;
        if (text !== null) this.renameDiagram(text);
        this.renderTabs();
      },
    });
    edit.el.className = 'doc-rename';
    this.renameEdit = edit;
    name.replaceWith(edit.el);
    edit.el.focus();
    edit.el.select();
  }

  /** Keeps whatever is being typed in place, before the tab or its diagram changes under it. */
  private finishEditing(): void {
    this.editor?.finishLabel();
    this.renameEdit?.finish(true);
  }

  /* ------------------------------------------------------------------ state */

  /** A password-protected diagram that has not been unlocked: it can be viewed, not changed. */
  get readOnly(): boolean {
    return !!this.diagram.protection && !this.editKey;
  }

  /** The key that unlocks the current diagram's protection, if it has been given. */
  private get editKey(): EditKey | null {
    return this.editKeys.find((k) => keyFits(this.diagram, k)) ?? null;
  }

  commit(): void {
    if (this.readOnly) {
      // Nothing may change a locked diagram: put back anything that slipped through.
      if (snapshot(this.diagram, this.doc.artwork) !== this.last) this.restore(this.last);
      else {
        this.editor.render();
        this.renderProps();
        this.updateStatus();
      }
      return;
    }
    // Keep the content signature of a protected diagram current, so its file shows no outside change.
    if (this.diagram.protection && this.editKey) this.diagram.protection.mac = sign(this.editKey, this.diagram);
    const now = snapshot(this.diagram, this.doc.artwork);
    if (now !== this.last) {
      this.undoStack.push(this.last);
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack = [];
      this.last = now;
      void this.autosave();
    }
    this.editor.render();
    this.renderProps();
    this.updateStatus();
  }

  /** Renames the showing diagram: from the name box in the toolbar, or from its tab. */
  renameDiagram(value: string): void {
    if (this.readOnly) return;
    this.diagram.name = value.trim() || 'Untitled architecture';
    (this.el['diagram-name'] as HTMLInputElement).value = this.diagram.name;
    this.commit();
  }

  /** Sets the label of a shape or line, as one undo step. */
  setLabel(id: string, label: string): void {
    if (this.readOnly) return;
    const item = byId(this.diagram, id) ?? this.diagram.edges.find((e) => e.id === id);
    if (!item || (item.label ?? '') === label) return;
    item.label = label;
    this.commit();
  }

  /** Takes a tracing picture out, locked or not, as one undo step. */
  removePicture(id: string): void {
    if (this.readOnly) return;
    const n = byId(this.diagram, id);
    if (!n || n.type !== 'image') return;
    this.diagram.nodes = this.diagram.nodes.filter((x) => x !== n);
    if (n.iconRef && !this.diagram.nodes.some((x) => x.iconRef === n.iconRef)) delete this.diagram.embeddedIcons?.[n.iconRef];
    this.selection.delete(id);
    this.commit();
  }

  private restore(json: string): void {
    this.diagram = restoreSnapshot(json, this.doc.artwork);
    this.last = json;
    for (const id of [...this.selection]) if (!byId(this.diagram, id) && !this.diagram.edges.some((e) => e.id === id)) this.selection.delete(id);
    void this.autosave();
    (this.el['diagram-name'] as HTMLInputElement).value = this.diagram.name;
    this.editor.render();
    this.renderProps();
    this.updateStatus();
  }

  undo(): void {
    if (this.readOnly) return;
    this.finishEditing();
    const prev = this.undoStack.pop();
    if (prev === undefined) return;
    this.redoStack.push(this.last);
    this.restore(prev);
  }

  redo(): void {
    if (this.readOnly) return;
    this.finishEditing();
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(this.last);
    this.restore(next);
  }

  /** Shows an opened or imported diagram in a new tab (or in the current tab if it is blank and untouched). */
  setDiagram(d: Diagram, fileName?: string): void {
    this.finishEditing();
    this.embedCustomIcons(d);
    const doc = newDoc(d);
    if (fileName) doc.fileName = fileName;
    if (this.isBlank(this.doc)) {
      // Reuse the blank tab, keeping its place.
      const i = this.docs.indexOf(this.doc);
      this.docs[i] = doc;
      this.pendingDeletes.add(this.doc.id);
    } else {
      this.saveView();
      this.docs.splice(this.docs.indexOf(this.doc) + 1, 0, doc);
    }
    this.doc = doc;
    this.showDoc(true);
    void this.autosave(true);
  }

  /** A new, empty diagram in a new tab. */
  newTab(): void {
    this.finishEditing();
    this.saveView();
    const doc = newDoc(emptyDiagram());
    this.docs.splice(this.docs.indexOf(this.doc) + 1, 0, doc);
    this.doc = doc;
    this.showDoc(true);
    void this.autosave(true);
  }

  /** Shows another tab. */
  switchTab(id: string): void {
    const doc = this.docs.find((x) => x.id === id);
    if (!doc || doc === this.doc) return;
    this.finishEditing();
    this.saveView();
    this.doc = doc;
    this.showDoc(!doc.view);
    void this.autosave(true, false);
  }

  /** Closes a tab, asking first if it has unsaved changes. The last tab is replaced by an empty one. */
  closeTab(id: string): void {
    this.finishEditing();
    const doc = this.docs.find((x) => x.id === id);
    if (!doc) return;
    if (this.isDirty(doc) && !confirm(`Close “${doc.diagram.name}”? Changes since it was last saved will be lost.`)) return;
    const i = this.docs.indexOf(doc);
    this.docs.splice(i, 1);
    this.pendingDrafts.delete(doc.id);
    this.pendingDeletes.add(doc.id);
    this.closed.set(doc.id, doc);
    if (!this.docs.length) this.docs.push(newDoc(emptyDiagram()));
    if (doc === this.doc) {
      this.doc = this.docs[Math.min(i, this.docs.length - 1)];
      this.showDoc(!this.doc.view);
    } else this.renderTabs();
    void this.autosave(true, false);
  }

  /** Whether a tab has changes that are not in a saved file. */
  isDirty(doc: Doc): boolean {
    return doc.last !== doc.saved && (doc.diagram.nodes.length > 0 || doc.diagram.edges.length > 0 || doc.undoStack.length > 0);
  }

  /** Whether closing the window now would leave changes that are not in any saved file. */
  hasUnsavedTabs(): boolean {
    return this.docs.some((d) => this.isDirty(d));
  }

  /** A tab nothing was done with. One opened from a file, even an empty one, is not. */
  private isBlank(doc: Doc): boolean {
    // A password makes even an empty diagram one to keep: an opened file or picture must not replace it.
    return !doc.diagram.protection && !doc.fileName && !doc.diagram.nodes.length && !doc.diagram.edges.length && !doc.undoStack.length && !doc.redoStack.length;
  }

  private saveView(): void {
    this.doc.view = { ...this.editor.view };
  }

  /** Redraws everything for the tab now showing. */
  private showDoc(fit: boolean): void {
    (this.el['diagram-name'] as HTMLInputElement).value = this.diagram.name;
    if (fit || !this.doc.view) this.editor.fit();
    else {
      this.editor.view = { ...this.doc.view };
      this.editor.render();
    }
    this.renderTabs();
    this.renderProps();
    this.updateStatus();
  }

  /** The tab strip above the canvas. */
  renderTabs(): void {
    const bar = this.el['doc-tabs'];
    // Not while a name is being typed in a tab: closing the field redraws the strip.
    if (!bar || this.renameEdit) return;
    bar.innerHTML =
      this.docs
        .map((d) => {
          const active = d === this.doc;
          const dirty = this.isDirty(d);
          const lock = d.diagram.protection ? '🔒 ' : '';
          return `<div class="doc-tab${active ? ' active' : ''}" role="tab" aria-selected="${active}" data-doc="${esc(d.id)}" title="${esc(d.diagram.name)}${dirty ? ' (unsaved changes)' : ''}">
            <span class="doc-name">${lock}${esc(d.diagram.name)}</span>${dirty ? '<span class="doc-dirty" aria-label="unsaved changes">●</span>' : ''}
            <button class="doc-close" data-close="${esc(d.id)}" title="Close this diagram" aria-label="Close ${esc(d.diagram.name)}">×</button></div>`;
        })
        .join('') + `<button class="doc-new" data-act="new-tab" title="New diagram in a new tab">+</button>`;
    bar.querySelector('.doc-tab.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  /** The name Save uses: the file this diagram was opened from or last saved as, so saving replaces it. */
  saveName(): string {
    return saveFileName(this.doc.fileName, fileStem(this.diagram.name));
  }

  /** Base name for exports (SVG, PNG, HTML): the same as the saved file's. */
  exportStem(): string {
    return stripExtension(this.saveName());
  }

  /** Every open diagram (for features that look across all tabs). */
  openDiagrams(): Diagram[] {
    return this.docs.map((d) => d.diagram);
  }

  /** Writes the showing tab's draft (and the list of tabs) to browser storage. */
  private async autosave(workspace = false, content = true): Promise<void> {
    if (content) this.pendingDrafts.add(this.doc.id);
    // The list of tabs is tiny: write it with every draft, so a reload always finds it.
    if (workspace || content) this.pendingWorkspace = true;
    this.renderTabs();
    await this.flush();
  }

  /** Writes what is waiting, one write at a time, if this window is the one that writes. */
  private async flush(): Promise<void> {
    if (this.owner === false) {
      this.pendingDrafts.clear();
      this.pendingDeletes.clear();
      this.pendingWorkspace = false;
    }
    if (this.savingDraft) return;
    if (!this.owner) return this.updateStatus();
    this.savingDraft = true;
    this.updateStatus();
    while (this.pendingDrafts.size || this.pendingDeletes.size || this.pendingWorkspace) {
      try {
        for (const id of [...this.pendingDrafts]) {
          this.pendingDrafts.delete(id);
          const doc = this.docs.find((d) => d.id === id);
          // The full diagram, artwork included, as last committed.
          if (!doc) continue;
          const written = doc.last;
          await saveTab(id, restoreSnapshot(written, doc.artwork));
          doc.loaded = written;
        }
        for (const id of [...this.pendingDeletes]) {
          this.pendingDeletes.delete(id);
          await deleteTab(id).catch(() => undefined);
        }
        if (this.pendingWorkspace) {
          this.pendingWorkspace = false;
          await saveWorkspace({ tabs: this.docs.map((d) => d.id), active: this.doc.id,
            unsaved: this.docs.filter((d) => this.isDirty(d)).map((d) => d.id),
            files: Object.fromEntries(this.docs.filter((d) => d.fileName).map((d) => [d.id, d.fileName!])),
          });
        }
        this.draftFailed = false;
      } catch {
        this.draftFailed = true;
        break;
      }
    }
    this.pendingDrafts.clear();
    this.savingDraft = false;
    this.updateStatus();
  }

  private embedCustomIcons(d: Diagram, ids = usedIconRefs(d)): void {
    for (const id of ids) {
      if (d.embeddedIcons?.[id]) continue;
      const item = this.lib.resolve(id);
      if (item?.source !== 'custom') continue;
      const asset = this.lib.asset(item.assets.light);
      if (asset) (d.embeddedIcons ??= {})[id] = { ...asset, name: item.name, provenance: item.provenance };
    }
  }

  /** Replace the icon library (after an offline update) without touching diagrams. */
  setLibrary(installed: InstalledLibrary): void {
    this.lib = new IconLibrary(installed, this.lib.custom);
    this.refreshCategories();
    this.renderLibrary();
    this.editor.render();
    this.renderProps();
    this.updateStatus();
  }

  selectionChanged(): void {
    this.editor.render();
    this.renderProps();
  }

  /* -------------------------------------------------------------- adding */

  /** Adds a catalogue item to the canvas, centred at world (x, y). Returns the node id. */
  addItem(itemId: string, x: number, y: number): string | undefined {
    if (this.readOnly) return undefined;
    if (itemId.startsWith(SHAPE_ITEM)) return this.addShape(itemId.slice(SHAPE_ITEM.length), x, y);
    const item = this.lib.resolve(itemId);
    if (!item) return undefined;
    let node: DiagramNode;
    const boundary = item.boundary ?? (item.source === 'aws' && item.kind === 'group' ? this.lib.byId.get(`boundary/${item.id.split('/').pop()}`)?.boundary : undefined);
    if (boundary) {
      let { w, h } = boundary.defaultSize;
      // Dropped inside an existing boundary: fit within it so it nests (e.g. subnet in VPC).
      const container = groupAt(this.diagram, x, y);
      if (container && (w >= container.w * 0.9 || h >= container.h * 0.9)) {
        w = Math.max(160, Math.round(container.w * 0.7));
        h = Math.max(120, Math.round(container.h * 0.7));
        x = Math.min(Math.max(x, container.x + w / 2 + 10), container.x + container.w - w / 2 - 10);
        y = Math.min(Math.max(y, container.y + h / 2 + 30), container.y + container.h - h / 2 - 10);
      }
      node = {
        id: newId('g'),
        type: 'group',
        x: Math.round(x - w / 2),
        y: Math.round(y - h / 2),
        w,
        h,
        label: boundary.label,
        preset: boundary.id,
        style: { ...boundary.style },
        ...(boundary.iconId ? { iconRef: boundary.iconId } : {}),
        parentId: null,
      };
    } else {
      const base = DEFAULT_SIZE[item.kind] ?? 48;
      const meta = this.lib.installed.manifest.assets[item.assets.light];
      const ratio = meta && meta.width && meta.height ? meta.width / meta.height : 1;
      const w = ratio >= 1 ? base : Math.round(base * ratio);
      const h = ratio >= 1 ? Math.round(base / ratio) : base;
      node = { id: newId('n'), type: 'icon', x: Math.round(x - w / 2), y: Math.round(y - h / 2), w, h, label: item.name, iconRef: item.id, parentId: null };
    }
    this.diagram.nodes.push(node);
    if (node.iconRef) this.embedCustomIcons(this.diagram, [node.iconRef]);
    reparentAll(this.diagram);
    prefs.pushRecent(item.id);
    this.selection = new Set([node.id]);
    this.commit();
    if (this.tab === 'recent') this.renderLibrary();
    return node.id;
  }

  /**
   * Adds the shapes of a stencil file to the showing diagram's own, as one undo step, and shows them.
   * Returns how many are new and how many did not fit.
   */
  addFileShapes(shapes: FileShapes, from: string, notes: string[] = []): { added: number; cut: number } {
    this.finishEditing();
    if (this.readOnly) throw new Error('This diagram is view-only. Unlock it first, or open the stencil in another tab.');
    const own = { ...this.diagram.fileShapes };
    const before = Object.keys(own).length;
    let cut = 0;
    for (const [key, shape] of Object.entries(shapes)) if (!addFileShape(own, shape, key)) cut++;
    const added = Object.keys(own).length - before;
    if (Object.keys(own).length) this.diagram.fileShapes = own;
    this.tab = 'shapes';
    this.query = (this.el.search as HTMLInputElement).value = '';
    this.commit();
    this.renderLibrary();
    this.el.grid.scrollTop = 0;
    const plural = (n: number) => `${n} shape${n === 1 ? '' : 's'}`;
    this.say([`Added ${plural(added)} from ${from}`, ...(cut ? [`${plural(cut)} did not fit (limit reached)`] : []), ...notes].join('; '));
    return { added, cut };
  }

  /** Shows a message in the status bar for a while. */
  say(message: string): void {
    this.notice = message;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => ((this.notice = ''), this.updateStatus()), 10_000);
    this.updateStatus();
  }

  /** The id of the showing tab. */
  get tabId(): string {
    return this.doc.id;
  }

  /** Adds a drawing shape centred at world (x, y). Returns the node id. */
  addShape(shapeId: string, x: number, y: number): string | undefined {
    const file = fileShapeOf(shapeId, this.diagram.fileShapes);
    const shape = file ? undefined : shapeById(shapeId);
    if (this.readOnly || (!shape && !file)) return undefined;
    const { w, h } = file ? { w: Math.max(8, Math.round(file.w)), h: Math.max(8, Math.round(file.h)) } : shape!.defaultSize;
    const text = shapeId === 'text';
    const node: DiagramNode = {
      id: newId('n'),
      type: 'box',
      x: Math.round(x - w / 2),
      y: Math.round(y - h / 2),
      w,
      h,
      label: text ? 'Text' : '',
      parentId: null,
      box: { shape: shapeId, fill: text ? 'none' : '#FFFFFF', stroke: text ? 'none' : '#545B64', dash: '', fontColor: '#232F3E', fontSize: 12, align: 'center', valign: 'middle' },
    };
    this.diagram.nodes.push(node);
    reparentAll(this.diagram);
    this.selection = new Set([node.id]);
    this.commit();
    return node.id;
  }

  /**
   * Adds the next numbered step. With one component selected the step points at
   * it and sits just above-left of it; otherwise it goes in the middle of the view.
   */
  addStep(targetId?: string): string {
    const d = this.diagram;
    const sel = [...this.selection];
    const picked = byId(d, targetId ?? (sel.length === 1 ? sel[0] : undefined));
    // Adding a step while a step is selected points the new one at the same component.
    const target = picked?.type === 'step' ? byId(d, picked.step?.target) : picked && !isAnnotation(picked) ? picked : undefined;
    const S = STEP_SIZE;
    let x: number;
    let y: number;
    if (target) {
      // The spot around the component that covers the least of the drawing.
      ({ x, y } = placeStep(d, target));
    } else {
      const c = this.editor.centre();
      x = c.x - S / 2;
      y = c.y - S / 2;
      // Never cover another step's badge: stack upwards.
      for (let k = 0; k < 50 && d.nodes.some((n) => n.type === 'step' && Math.abs(n.x - x) < S && Math.abs(n.y - y) < S); k++) y -= S + 8;
    }
    const last = [...d.nodes].reverse().find((n) => n.type === 'step');
    const node: DiagramNode = {
      id: newId('s'),
      type: 'step',
      x: Math.round(x),
      y: Math.round(y),
      w: S,
      h: S,
      label: '',
      parentId: null,
      step: { n: nextStepNumber(d), color: last?.step?.color ?? STEP_COLOR, ...(target ? { target: target.id } : {}) },
    };
    d.nodes.push(node);
    this.selection = new Set([node.id]);
    this.commit();
    this.editor.reveal(node);
    this.focusLabel();
    return node.id;
  }

  /** Adds the steps legend to the right of the diagram, or selects the one already there. */
  addLegend(): string {
    const d = this.diagram;
    const existing = d.nodes.find((n) => n.type === 'legend');
    if (existing) {
      this.selection = new Set([existing.id]);
      this.selectionChanged();
      this.editor.reveal(existing);
      return existing.id;
    }
    const others = { ...d, nodes: d.nodes.filter((n) => n.type !== 'legend') };
    const b = others.nodes.length ? diagramBounds(others) : { x: 0, y: 0, w: 0, h: 0 };
    const node: DiagramNode = { id: newId('l'), type: 'legend', x: Math.round(b.x + b.w + 20), y: Math.round(b.y + 30), w: 320, h: 60, label: 'Steps', parentId: null };
    d.nodes.push(node);
    this.selection = new Set([node.id]);
    this.commit();
    this.editor.reveal(node);
    return node.id;
  }

  /* -------------------------------------------------------------- toolbar */

  private bindToolbar(root: HTMLElement): void {
    const menu = root.querySelector('.menu-list') as HTMLElement;
    root.querySelector('.toolbar')!.addEventListener('click', (e) => {
      const act = (e.target as Element).closest('[data-act]')?.getAttribute('data-act');
      if (!act) return;
      if (act !== 'export-menu') menu.hidden = true;
      switch (act) {
        case 'export-menu':
          menu.hidden = !menu.hidden;
          break;
        case 'new':
          this.newTab();
          break;
        case 'open':
          (this.el['open-file'] as HTMLInputElement).click();
          break;
        case 'save':
          this.save();
          break;
        case 'export-svg':
          download(`${this.exportStem()}.svg`, 'image/svg+xml', exportSvg(this.lib, this.diagram));
          break;
        case 'export-html':
          download(`${this.exportStem()}.html`, 'text/html', exportHtml(this.lib, this.diagram));
          break;
        case 'export-png':
          void this.exportPng();
          break;
        case 'export-vsdx':
          void this.exportVisio();
          break;
        case 'undo':
          this.undo();
          break;
        case 'redo':
          this.redo();
          break;
        case 'zoom-in':
          this.zoom('in');
          break;
        case 'zoom-out':
          this.zoom('out');
          break;
        case 'fit':
          this.zoom('fit');
          break;
        case 'shortcuts':
          showShortcuts();
          break;
        case 'admin':
          openAdmin(this);
          break;
        case 'unlock':
          void this.askUnlock();
          break;
        case 'password':
          this.passwordDialog();
          break;
        case 'add-step':
          this.addStep();
          break;
        case 'add-legend':
          this.addLegend();
          break;
      }
    });
    document.addEventListener('click', (e) => {
      if (!(e.target as Element).closest('.menu')) menu.hidden = true;
    });
    const name = this.el['diagram-name'] as HTMLInputElement;
    name.addEventListener('change', () => this.renameDiagram(name.value));
    const file = this.el['open-file'] as HTMLInputElement;
    file.addEventListener('change', async () => {
      const files = [...(file.files ?? [])];
      file.value = '';
      await this.importFiles(files);
    });
  }

  private zoom(to: 'in' | 'out' | 'fit'): void {
    if (to === 'fit') this.editor.fit();
    else this.editor.zoomBy(to === 'in' ? 1.2 : 1 / 1.2);
  }

  /** Aligns, distributes or restacks the selected shapes: one command, one undo step. */
  arrange(how: Arrangement): void {
    if (this.readOnly) return;
    const d = this.diagram;
    const changed =
      how === 'front' ? bringToFront(d, this.selection)
      : how === 'back' ? sendToBack(d, this.selection)
      : how === 'horizontal' || how === 'vertical' ? distribute(d, this.selection, how)
      : align(d, this.selection, how);
    if (changed) this.commit();
  }

  /** Saves the showing tab as a file, under the name it was opened from or last saved as. */
  save(): void {
    // A value still being typed counts, as it does when the Save button takes the focus.
    const typing = document.activeElement as HTMLElement | null;
    if (typing?.matches('input, textarea, select')) typing.blur();
    const name = this.saveName();
    download(name, 'application/json', exportJson(this.lib, this.diagram));
    this.doc.fileName = name;
    this.doc.saved = this.last;
    void this.autosave(true, false);
  }

  /** Opens several files one after another, so that their questions and reports never overlap. */
  async importFiles(files: File[]): Promise<void> {
    for (const f of files) await this.importFile(f);
  }

  /** Opens a diagram, imports a draw.io file, or places a picture to trace. */
  async importFile(f: File): Promise<void> {
    try {
      await openFile(this, f);
    } catch (err) {
      alert(`Could not open ${f.name}: ${(err as Error).message}`);
    }
  }

  async exportVisio(): Promise<void> {
    const name = `${this.exportStem()}.vsdx`;
    try {
      const bytes = await exportVsdx(this.lib, this.diagram);
      downloadBlob(name, new Blob([bytes as BlobPart], { type: 'application/vnd.ms-visio.drawing' }));
    } catch (err) {
      alert(`Could not export to Visio: ${(err as Error).message}`);
    }
  }

  async exportPng(): Promise<void> {
    const svg = exportSvg(this.lib, this.diagram);
    const blob = await svgToPng(svg, 2);
    downloadBlob(`${this.exportStem()}.png`, blob);
  }

  /* -------------------------------------------------------------- library */

  private bindLibrary(root: HTMLElement): void {
    root.querySelector('.tabs')!.addEventListener('click', (e) => {
      const tab = (e.target as Element).closest('[data-tab]')?.getAttribute('data-tab') as TabId | 'shapes' | null;
      if (!tab) return;
      this.tab = tab;
      if (tab === 'vpc-lattice' || (tab === 'server-clients' && this.category !== 'enterprise')) {
        this.category = '';
        (this.el.category as HTMLSelectElement).value = '';
      }
      this.renderLibrary();
    });
    let timer = 0;
    this.el.search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        this.query = (this.el.search as HTMLInputElement).value;
        this.renderLibrary();
      }, 80);
    });
    this.el.category.addEventListener('change', () => {
      this.category = (this.el.category as HTMLSelectElement).value;
      this.renderLibrary();
    });
    this.el.legacy.addEventListener('change', () => {
      this.showLegacy = (this.el.legacy as HTMLInputElement).checked;
      this.renderLibrary();
    });
    const grid = this.el.grid;
    grid.addEventListener('dragstart', (e) => {
      const id = (e.target as Element).closest('[data-item]')?.getAttribute('data-item');
      if (!id || !e.dataTransfer) return;
      e.dataTransfer.setData(DRAG_MIME, id);
      e.dataTransfer.setData('text/plain', id);
      e.dataTransfer.effectAllowed = 'copy';
    });
    grid.addEventListener('click', (e) => {
      const t = e.target as Element;
      const tile = t.closest('[data-item]');
      if (!tile) return;
      const id = tile.getAttribute('data-item')!;
      if (t.closest('.fav')) {
        const favs = prefs.favourites();
        prefs.setFavourites(favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id]);
        this.renderLibrary();
        return;
      }
      if (t.closest('.remove')) {
        void this.removeCustom(id);
        return;
      }
      const c = this.editor.centre();
      this.addItem(id, c.x, c.y);
    });
    grid.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const id = (e.target as Element).closest('[data-item]')?.getAttribute('data-item');
      if (id) {
        const c = this.editor.centre();
        this.addItem(id, c.x, c.y);
      }
    });
    this.el['add-custom'].addEventListener('click', () => (this.el['custom-file'] as HTMLInputElement).click());
    const cf = this.el['custom-file'] as HTMLInputElement;
    cf.addEventListener('change', async () => {
      const files = [...(cf.files ?? [])];
      cf.value = '';
      await this.addCustomFiles(files);
    });
  }

  refreshCategories(): void {
    const sel = this.el.category as HTMLSelectElement;
    const cats = [...this.lib.categories].sort((a, b) => a.name.localeCompare(b.name));
    sel.innerHTML =
      `<option value="">All categories</option>` +
      cats.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('') +
      `<option value="enterprise">Enterprise Infrastructure</option>`;
    if (this.category && !cats.some((c) => c.id === this.category) && this.category !== 'enterprise') this.category = '';
    sel.value = this.category;
  }

  renderLibrary(): void {
    document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === this.tab)));
    (this.el['add-custom'] as HTMLButtonElement).hidden = this.tab !== 'custom';
    // Categories and legacy icons mean nothing for drawing shapes.
    const shapes = this.tab === 'shapes';
    (this.el.category.parentElement as HTMLElement).hidden = shapes;
    const search = this.el.search as HTMLInputElement;
    search.placeholder = shapes ? 'Search shapes (e.g. diamond, decision, arrow)…' : 'Search icons (e.g. Lattice, TGW, VPCE, SG)…';
    search.setAttribute('aria-label', shapes ? 'Search shapes' : 'Search icons');
    this.el.grid.setAttribute('aria-label', shapes ? 'Shapes' : 'Icons');
    if (this.tab === 'shapes') return this.renderShapeLibrary();
    const favs = prefs.favourites();
    const items = this.lib.query({ tab: this.tab, query: this.query, category: this.category, favourites: favs, recent: prefs.recent(), showLegacy: this.showLegacy });
    this.el.count.textContent = `${items.length} item${items.length === 1 ? '' : 's'}${this.tab === 'all' && !this.query && !this.category ? ` · official package ${this.lib.installed.manifest.package.version}` : ''}`;
    const favSet = new Set(favs);
    this.el.grid.innerHTML = items.map((i) => tileHtml(i, favSet.has(i.id))).join('') || `<p class="empty">${this.emptyText()}</p>`;
    this.observer?.disconnect();
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const img = en.target as HTMLImageElement;
          const item = this.lib.byId.get(img.dataset.src!);
          if (item) img.src = this.lib.itemImage(item) ?? '';
          this.observer!.unobserve(img);
        }
      },
      { root: this.el.grid, rootMargin: '400px' },
    );
    this.el.grid.querySelectorAll('img[data-src]').forEach((img) => this.observer!.observe(img));
  }

  private renderShapeLibrary(): void {
    const found = searchShapes(this.query);
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    // Not offered in a locked diagram: nothing can be added to it.
    const own = this.readOnly ? [] : Object.entries(this.diagram.fileShapes ?? {}).filter(([, s]) => words.every((w) => s.name.toLowerCase().includes(w)));
    this.paletteShown = this.paletteKey();
    this.observer?.disconnect();
    const count = found.length + own.length;
    this.el.count.textContent = `${count} shape${count === 1 ? '' : 's'}`;
    this.el.grid.innerHTML =
      (own.length ? `<h4>From this file</h4>${own.map(([key, s]) => fileTileHtml(key, s)).join('')}` : '') +
        SHAPE_GROUPS.map((group) => {
          const list = found.filter((s) => s.group === group);
          return list.length ? `<h4>${group}</h4>${list.map(shapeTileHtml).join('')}` : '';
        }).join('') || '<p class="empty">No shapes match your search.</p>';
  }

  private paletteKey(): string {
    return this.readOnly ? '' : Object.keys(this.diagram.fileShapes ?? {}).join();
  }

  private emptyText(): string {
    if (this.tab === 'favourites') return 'No favourites yet. Click ☆ on any icon.';
    if (this.tab === 'recent') return 'Icons you add to the canvas appear here.';
    if (this.tab === 'custom') return 'No custom icons. Add your own SVG or PNG icons.';
    return 'No icons match your search.';
  }

  private async addCustomFiles(files: File[]): Promise<void> {
    const custom = [...this.lib.custom];
    for (const f of files) {
      if (f.size > 2 * 1024 * 1024) {
        alert(`${f.name}: larger than 2 MB`);
        continue;
      }
      const bytes = new Uint8Array(await f.arrayBuffer());
      let mime: CustomIcon['mime'];
      let payload: string;
      if (/\.svg$/i.test(f.name) || f.type === 'image/svg+xml') {
        const text = new TextDecoder().decode(bytes);
        const clean = inspectSvg(text).ok ? text : sanitizeSvg(text);
        if (!inspectSvg(clean).ok) {
          alert(`${f.name}: SVG could not be made safe and was rejected`);
          continue;
        }
        mime = 'image/svg+xml';
        payload = clean;
      } else if (pngSize(bytes).width > 0) {
        mime = 'image/png';
        payload = bytesToBase64(bytes);
      } else {
        alert(`${f.name}: not a valid SVG or PNG`);
        continue;
      }
      custom.push({ id: `custom/${randomKey()}`, name: f.name.replace(/\.(svg|png)$/i, '').replace(/[_-]+/g, ' '), mime, payload, aliases: [], createdAt: new Date().toISOString() });
    }
    await saveCustomIcons(custom);
    this.lib = new IconLibrary(this.lib.installed, custom);
    this.renderLibrary();
  }

  private async removeCustom(id: string): Promise<void> {
    if (usedIconRefs(this.diagram).includes(id) && !confirm('This icon is used in the current diagram, where it will remain embedded. Remove it from the library?')) return;
    const custom = this.lib.custom.filter((c) => c.id !== id);
    await saveCustomIcons(custom);
    this.lib = new IconLibrary(this.lib.installed, custom);
    this.renderLibrary();
    this.editor.render();
    this.updateStatus();
  }

  /* ----------------------------------------------------------- properties */

  focusLabel(): void {
    (this.el.props.querySelector('#p-label') as HTMLInputElement | null)?.focus();
  }

  renderProps(): void {
    this.renderPropsPanel();
    if (!this.readOnly) return;
    // View only: the panel shows the values but nothing in it can be changed.
    const p = this.el.props;
    p.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement>('input, button, select, textarea').forEach((el) => (el.disabled = true));
    p.insertAdjacentHTML('afterbegin', `<div class="readonly-note">🔒 <b>View only.</b> This diagram has an edit password. <button data-unlock class="primary small">Unlock to edit</button></div>`);
    p.querySelector('[data-unlock]')!.addEventListener('click', () => void this.askUnlock());
  }

  private bindArrange(): void {
    this.el.props.querySelectorAll<HTMLElement>('[data-arrange]').forEach((b) => b.addEventListener('click', () => this.arrange(b.dataset.arrange as Arrangement)));
  }

  private renderPropsPanel(): void {
    const p = this.el.props;
    const sel = [...this.selection];
    const d = this.diagram;
    if (sel.length === 0) {
      const m = this.lib.installed.manifest;
      p.innerHTML = `<h3>Diagram</h3>
        <dl><dt>Nodes</dt><dd>${d.nodes.length}</dd><dt>Connections</dt><dd>${d.edges.length}</dd>
        <dt>AWS icon package</dt><dd>${esc(m.package.version)} (${m.icons.filter((i) => i.status !== 'legacy').length} icons)</dd></dl>
        <p class="hint">Drag icons from the library onto the canvas, or click an icon to add it at the centre.
        Drop resources inside a boundary to nest them; moving a boundary moves its contents.
        Select a node and drag a blue dot from the side you want to connect.
        Shift-drag on empty canvas to select everything inside a rectangle; Shift-click adds or removes one item.</p>
        <p class="hint">For a walkthrough (for example a TRA), select a component and click <b>+ Step</b>: it gets the next number and points at that component.</p>
        ${d.nodes.some((n) => n.type === 'step') ? `<fieldset><legend>Steps</legend>
          <div class="btns"><button id="p-renumber" title="Number the steps 1, 2, 3… in their current order, closing gaps">Renumber 1, 2, 3…</button>${d.nodes.some((n) => n.type === 'legend') ? '' : '<button id="p-addlegend">Add steps legend</button>'}</div>
        </fieldset>` : ''}
        ${this.newLineStyle ? newLineHint(this.newLineStyle) : ''}
        ${d.edges.length ? `<fieldset><legend>All connections</legend>
          <label class="chk" title="Off: right-angled lines go straight through other shapes, and you bend them where you want. On: they find a way around."><input type="checkbox" id="p-avoid" ${d.avoidShapes ? 'checked' : ''}> Route lines around shapes</label>
          <div class="btns"><button id="p-all-orth" title="Right-angled lines (each follows the setting above)">Right angles</button><button id="p-all-straight">Straight</button><button id="p-all-unbend" title="Remove manual bends and pinned sides, and let every line route itself">Reset bends</button></div>
        </fieldset>` : ''}
        <p class="legend"><span class="badge official">AWS</span> official AWS icon
        <span class="badge shape">SHAPE</span> resource shape (not AWS artwork)
        <span class="badge generic">GENERIC</span> non-AWS symbol</p>`;
      p.querySelector('#p-avoid')?.addEventListener('change', (e) => {
        if ((e.target as HTMLInputElement).checked) d.avoidShapes = true;
        else delete d.avoidShapes;
        this.commit();
      });
      p.querySelector('#p-all-orth')?.addEventListener('click', () => (d.edges.forEach((e) => delete e.route), this.commit()));
      p.querySelector('#p-all-straight')?.addEventListener('click', () => (d.edges.forEach((e) => (e.route = 'straight')), this.commit()));
      p.querySelector('#p-all-unbend')?.addEventListener('click', () => (d.edges.forEach((e) => (delete e.points, delete e.fromSide, delete e.toSide)), this.commit()));
      p.querySelector('#p-renumber')?.addEventListener('click', () => (renumberSteps(d), this.commit()));
      p.querySelector('#p-addlegend')?.addEventListener('click', () => this.addLegend());
      p.querySelector('#p-newline-reset')?.addEventListener('click', () => {
        this.newLineStyle = undefined;
        this.renderProps();
      });
      return;
    }
    const edge = sel.length === 1 ? d.edges.find((e) => e.id === sel[0]) : undefined;
    if (edge) {
      p.innerHTML = `<h3>Connection</h3>
        <label>Label${edge.label?.includes('\n') ? `<textarea id="p-elabel" rows="4" maxlength="200">${esc(edge.label)}</textarea>` : `<input id="p-elabel" value="${esc(edge.label ?? '')}" maxlength="200">`}</label>
        <label>Line<select id="p-route">
          <option value="orthogonal">Right angles (${d.avoidShapes ? 'around' : 'through'} shapes, as the diagram)</option>
          <option value="around" ${edge.route === 'around' ? 'selected' : ''}>Right angles, around shapes</option>
          <option value="through" ${edge.route === 'through' ? 'selected' : ''}>Right angles, through shapes</option>
          <option value="straight" ${edge.route === 'straight' ? 'selected' : ''}>Straight</option>
        </select></label>
        <div class="grid4">${sideSelect('p-fromside', 'Leaves from', edge.fromSide)}${sideSelect('p-toside', 'Arrives at', edge.toSide)}</div>
        ${lineStyleHtml([edge])}
        <p class="hint">Drag a blue square on the line to bend it there. Drag a white dot to move a bend; double-click it to remove it.
        Drag a diamond at either end to pin the line to another side, or onto another shape to reconnect it; double-click it to unpin.</p>
        <div class="btns">${edge.points?.length ? '<button id="p-unbend">Remove bends</button>' : ''}<button id="p-reverse">Reverse</button><button id="p-delete" class="danger">Delete</button></div>`;
      p.querySelector('#p-route')!.addEventListener('change', (e) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v === 'straight' || v === 'around' || v === 'through') edge.route = v;
        else delete edge.route;
        this.commit();
      });
      this.bindLineStyle([edge]);
      for (const [id, key] of [['p-fromside', 'fromSide'], ['p-toside', 'toSide']] as const) {
        p.querySelector(`#${id}`)!.addEventListener('change', (e) => {
          const v = (e.target as HTMLSelectElement).value as Side | '';
          if (v) edge[key] = v;
          else delete edge[key];
          this.commit();
        });
      }
      p.querySelector('#p-unbend')?.addEventListener('click', () => {
        delete edge.points;
        this.commit();
      });
      p.querySelector('#p-elabel')!.addEventListener('change', (e) => this.setLabel(edge.id, (e.target as HTMLInputElement).value));
      p.querySelector('#p-reverse')!.addEventListener('click', () => {
        [edge.from, edge.to] = [edge.to, edge.from];
        [edge.fromPoint, edge.toPoint] = [edge.toPoint, edge.fromPoint];
        const [fs, ts] = [edge.fromSide, edge.toSide];
        delete edge.fromSide;
        delete edge.toSide;
        if (ts) edge.fromSide = ts;
        if (fs) edge.toSide = fs;
        edge.points?.reverse();
        this.commit();
      });
      p.querySelector('#p-delete')!.addEventListener('click', () => this.deleteSelection());
      return;
    }
    const nodes = sel.map((id) => byId(d, id)).filter((n): n is DiagramNode => !!n);
    const lines = d.edges.filter((e) => this.selection.has(e.id));
    if (nodes.length !== 1) {
      const shapes = arrangeable(d, this.selection);
      p.innerHTML = `<h3>${nodes.length || lines.length} ${nodes.length ? '' : lines.length === 1 ? 'line ' : 'lines '}selected</h3>
        ${lines.length ? lineStyleHtml(lines) : ''}
        ${nodes.length ? arrangeHtml(shapes.length, shapes.filter((n) => !n.locked).length) + ORDER_HTML : ''}
        <div class="btns"><button id="p-lockall">Lock all</button><button id="p-unlockall">Unlock all</button><button id="p-delete" class="danger">Delete</button></div>`;
      p.querySelector('#p-lockall')!.addEventListener('click', () => (nodes.forEach((n) => (n.locked = true)), this.commit()));
      p.querySelector('#p-unlockall')!.addEventListener('click', () => (nodes.forEach((n) => (n.locked = false)), this.commit()));
      p.querySelector('#p-delete')!.addEventListener('click', () => this.deleteSelection());
      this.bindArrange();
      this.bindLineStyle(lines);
      return;
    }
    const n = nodes[0];
    if (n.type === 'step' || n.type === 'legend') {
      this.renderAnnotationProps(n);
      if (lines.length) {
        p.insertAdjacentHTML('beforeend', lineStyleHtml(lines));
        this.bindLineStyle(lines);
      }
      return;
    }
    const item = n.iconRef ? this.lib.resolve(n.iconRef) : undefined;
    const embedded = n.iconRef && !item ? d.embeddedIcons?.[n.iconRef] : undefined;
    const prov = item ? item.provenance : embedded ? `${embedded.provenance} (embedded in diagram; not in installed library)` : n.iconRef ? 'Missing icon' : 'No icon';
    const parent = byId(d, n.parentId);
    const num = (id: string, v: number, label: string) => `<label>${label}<input id="${id}" type="number" value="${Math.round(v)}" ${n.locked ? 'disabled' : ''}></label>`;
    const title = { group: 'Boundary', icon: 'Resource', box: n.box?.shape === 'text' ? 'Text' : 'Shape', image: 'Picture', step: 'Step', legend: 'Steps legend' }[n.type];
    p.innerHTML = `<h3>${title}</h3>
      ${n.type === 'box' ? `<label>Text<textarea id="p-label" rows="3" maxlength="2000">${esc(n.label)}</textarea></label>` : `<label>Label<input id="p-label" value="${esc(n.label)}" maxlength="500"></label>`}
      ${n.type === 'box' ? '' : `<p class="prov">${esc(prov)}${item?.icon ? `<br><code>${esc(item.icon.sourceName)}</code>` : ''}</p>`}
      <div class="grid4">${num('p-x', n.x, 'X')}${num('p-y', n.y, 'Y')}${num('p-w', n.w, 'W')}${num('p-h', n.h, 'H')}</div>
      <label class="chk"><input type="checkbox" id="p-lock" ${n.locked ? 'checked' : ''}> Locked</label>
      ${item?.assets.dark && n.type === 'icon' ? `<label>Variant<select id="p-theme"><option value="light">Light</option><option value="dark" ${n.theme === 'dark' ? 'selected' : ''}>Dark</option></select></label>` : ''}
      ${n.type === 'group' ? groupStyleHtml(n) : ''}
      ${n.type === 'box' ? boxStyleHtml(n, d.fileShapes) : ''}
      ${lines.length ? lineStyleHtml(lines) : ''}
      ${n.type === 'image' ? '<p class="hint">Pictures are drawn behind everything. Lock it while you trace over it; unlock it to move, resize or delete it.</p>' : ''}
      ${n.type === 'image' && n.opacity ? '<div class="btns"><button id="p-nopicture">Remove background picture</button></div>' : ''}
      <p class="muted">Parent: ${parent ? esc(parent.label) : 'canvas'}</p>
      ${ORDER_HTML}
      <div class="btns">
        <button id="p-dup">Duplicate</button><button id="p-delete" class="danger" ${n.locked ? 'disabled' : ''}>Delete</button>
      </div>`;
    const on = (id: string, ev: string, fn: (el: HTMLInputElement) => void) => p.querySelector(`#${id}`)?.addEventListener(ev, (e) => fn(e.target as HTMLInputElement));
    on('p-label', 'input', (el) => {
      n.label = el.value;
      this.editor.scheduleRender();
    });
    on('p-label', 'change', () => this.commit());
    for (const [id, key] of [['p-x', 'x'], ['p-y', 'y'], ['p-w', 'w'], ['p-h', 'h']] as const) {
      on(id, 'change', (el) => {
        const v = Number(el.value);
        if (!Number.isFinite(v)) return;
        if (key === 'x' || key === 'y') {
          const delta = v - n[key];
          moveNodes(d, [n.id], key === 'x' ? delta : 0, key === 'y' ? delta : 0);
          reparentAll(d);
          this.commit();
        } else {
          n[key] = Math.max(n.type === 'group' ? 80 : 16, v);
          reparentAll(d);
          this.commit();
        }
      });
    }
    on('p-lock', 'change', (el) => {
      n.locked = el.checked;
      this.commit();
    });
    on('p-theme', 'change', (el) => {
      n.theme = el.value === 'dark' ? 'dark' : undefined;
      if (!n.theme) delete n.theme;
      this.commit();
    });
    if (n.type === 'group') {
      const st = n.style!;
      on('p-stroke', 'input', (el) => ((st.stroke = el.value), (st.labelColor = el.value), this.editor.scheduleRender()));
      on('p-stroke', 'change', () => this.commit());
      on('p-fillon', 'change', (el) => ((st.fill = el.checked ? (p.querySelector('#p-fill') as HTMLInputElement).value : 'none'), this.commit()));
      on('p-fill', 'change', (el) => {
        if ((p.querySelector('#p-fillon') as HTMLInputElement).checked) st.fill = el.value;
        this.commit();
      });
      on('p-dash', 'change', (el) => ((st.dash = el.value), this.commit()));
      on('p-noicon', 'click', () => (delete n.iconRef, this.commit()));
    }
    if (n.type === 'box') {
      const b = n.box!;
      on('p-bfill', 'change', (el) => ((b.fill = el.value), this.commit()));
      on('p-bfillon', 'change', (el) => ((b.fill = el.checked ? (p.querySelector('#p-bfill') as HTMLInputElement).value : 'none'), this.commit()));
      on('p-bstroke', 'change', (el) => ((b.stroke = el.value), this.commit()));
      on('p-bstrokeon', 'change', (el) => ((b.stroke = el.checked ? (p.querySelector('#p-bstroke') as HTMLInputElement).value : 'none'), this.commit()));
      on('p-bfont', 'change', (el) => ((b.fontColor = el.value), this.commit()));
      on('p-bshape', 'change', (el) => {
        b.shape = el.value;
        // A text box has no outline of its own: give the new shape one so it can be seen.
        if (b.shape !== 'text' && b.stroke === 'none' && b.fill === 'none') b.stroke = '#545B64';
        this.commit();
      });
      on('p-bdash', 'change', (el) => ((b.dash = el.value), this.commit()));
      on('p-bwidth', 'change', (el) => {
        const v = Number(el.value);
        if (v > 1) b.strokeWidth = v;
        else delete b.strokeWidth;
        this.commit();
      });
      on('p-bbold', 'change', (el) => {
        if (el.checked) b.bold = true;
        else delete b.bold;
        this.commit();
      });
      on('p-balign', 'change', (el) => ((b.align = el.value as 'left' | 'center' | 'right'), this.commit()));
      on('p-bvalign', 'change', (el) => ((b.valign = el.value as 'top' | 'middle' | 'bottom'), this.commit()));
      on('p-bsize', 'change', (el) => {
        const v = Number(el.value);
        if (v >= 4 && v <= 200) b.fontSize = v;
        this.commit();
      });
    }
    this.bindArrange();
    this.bindLineStyle(lines);
    on('p-dup', 'click', () => this.duplicate());
    on('p-delete', 'click', () => this.deleteSelection());
    on('p-nopicture', 'click', () => this.removePicture(n.id));
  }

  /** The "Line style" controls, applied to all of `lines` in one undo step each. */
  private bindLineStyle(lines: DiagramEdge[]): void {
    if (!lines.length) return;
    const p = this.el.props;
    const apply = (change: (e: DiagramEdge) => void) => {
      if (this.readOnly) return;
      lines.forEach(change);
      this.newLineStyle = styleOfLine(lines[lines.length - 1]);
      this.commit();
    };
    p.querySelectorAll<HTMLButtonElement>('[data-linecolor]').forEach((b) => b.addEventListener('click', () => apply((e) => setColor(e, b.dataset.linecolor))));
    const colour = p.querySelector<HTMLInputElement>('#p-lcolor')!;
    // Shown while the picker is open; one undo step when it is done.
    colour.addEventListener('input', () => {
      if (this.readOnly) return;
      lines.forEach((e) => setColor(e, colour.value));
      this.editor.scheduleRender();
    });
    colour.addEventListener('change', () => apply((e) => setColor(e, colour.value)));
    const select = (id: string, fn: (e: DiagramEdge, value: string) => void) => {
      const el = p.querySelector<HTMLSelectElement>(`#${id}`)!;
      el.addEventListener('change', () => apply((e) => fn(e, el.value)));
    };
    select('p-lwidth', (e, v) => setWidth(e, v ? Number(v) : undefined));
    select('p-ldash', (e, v) => setDash(e, v as Dash));
    select('p-arrowheads', (e, v) => setArrowheads(e, v as Arrowheads));
  }

  /** Properties of a step or of the steps legend. */
  private renderAnnotationProps(n: DiagramNode): void {
    const p = this.el.props;
    const d = this.diagram;
    const hasLegend = d.nodes.some((x) => x.type === 'legend');
    if (n.type === 'step') {
      const st = n.step!;
      const hex = /^#[0-9a-f]{6}$/i.test(st.color) ? st.color : STEP_COLOR;
      const nameOf = (x: DiagramNode) => (x.label.trim().split('\n')[0] || { group: 'Boundary', icon: 'Resource', box: 'Shape', image: 'Picture' }[x.type as 'icon']) ?? x.type;
      const targets = d.nodes.filter((x) => !isAnnotation(x)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      p.innerHTML = `<h3>Step ${st.n}</h3>
        <div class="grid4"><label>Number<input id="p-stepn" type="number" min="0" max="9999" value="${st.n}"></label><label>Colour<input id="p-stepcolor" type="color" value="${hex}"></label></div>
        <label>Description<textarea id="p-label" rows="4" maxlength="2000" placeholder="What happens at this step">${esc(n.label)}</textarea></label>
        <label>Points to<select id="p-steptarget"><option value="">Nothing</option>${targets
          .map((x) => `<option value="${esc(x.id)}" ${x.id === st.target ? 'selected' : ''}>${esc(nameOf(x))}</option>`)
          .join('')}</select></label>
        <label class="chk"><input type="checkbox" id="p-steptext" ${st.hideText ? '' : 'checked'}> Show the description beside the number</label>
        <label class="chk"><input type="checkbox" id="p-lock" ${n.locked ? 'checked' : ''}> Locked</label>
        <p class="hint">Drag the step to place it; it moves with the component it points at. To point at another component, drag the dot under the badge onto it.</p>
        ${ORDER_HTML}
        <div class="btns"><button id="p-nextstep">+ Next step</button><button id="p-renumber">Renumber all</button>${hasLegend ? '' : '<button id="p-addlegend">Add steps legend</button>'}<button id="p-delete" class="danger" ${n.locked ? 'disabled' : ''}>Delete</button></div>`;
      const q = (id: string) => p.querySelector(`#${id}`) as HTMLInputElement;
      q('p-stepn').addEventListener('change', (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (Number.isFinite(v)) st.n = Math.max(0, Math.min(9999, Math.round(v)));
        this.commit();
      });
      q('p-stepcolor').addEventListener('input', (e) => ((st.color = (e.target as HTMLInputElement).value), this.editor.scheduleRender()));
      q('p-stepcolor').addEventListener('change', () => this.commit());
      q('p-steptarget').addEventListener('change', (e) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v) st.target = v;
        else delete st.target;
        this.commit();
      });
      q('p-steptext').addEventListener('change', (e) => {
        if ((e.target as HTMLInputElement).checked) delete st.hideText;
        else st.hideText = true;
        this.commit();
      });
      q('p-nextstep').addEventListener('click', () => this.addStep());
    } else {
      p.innerHTML = `<h3>Steps legend</h3>
        <label>Title<input id="p-label" value="${esc(n.label)}" maxlength="200"></label>
        <label>Width<input id="p-legendw" type="number" min="120" value="${Math.round(n.w)}"></label>
        <label class="chk"><input type="checkbox" id="p-lock" ${n.locked ? 'checked' : ''}> Locked</label>
        <p class="hint">Lists every step in number order with its description, and updates itself as you add, edit or renumber steps.</p>
        ${ORDER_HTML}
        <div class="btns"><button id="p-renumber">Renumber steps</button><button id="p-delete" class="danger" ${n.locked ? 'disabled' : ''}>Delete</button></div>`;
      p.querySelector('#p-legendw')!.addEventListener('change', (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (Number.isFinite(v)) n.w = Math.max(120, Math.min(2000, v));
        this.commit();
      });
    }
    const label = p.querySelector('#p-label') as HTMLInputElement;
    label.addEventListener('input', () => ((n.label = label.value), this.editor.scheduleRender()));
    label.addEventListener('change', () => this.commit());
    p.querySelector('#p-lock')!.addEventListener('change', (e) => ((n.locked = (e.target as HTMLInputElement).checked), this.commit()));
    p.querySelector('#p-renumber')?.addEventListener('click', () => (renumberSteps(d), this.commit()));
    p.querySelector('#p-addlegend')?.addEventListener('click', () => this.addLegend());
    p.querySelector('#p-delete')!.addEventListener('click', () => this.deleteSelection());
    this.bindArrange();
  }

  deleteSelection(): void {
    const ids = [...this.selection];
    const edgeIds = new Set(ids.filter((id) => this.diagram.edges.some((e) => e.id === id)));
    this.diagram.edges = this.diagram.edges.filter((e) => !edgeIds.has(e.id));
    deleteNodes(this.diagram, ids.filter((id) => !edgeIds.has(id)));
    this.selection = new Set([...this.selection].filter((id) => byId(this.diagram, id)));
    this.commit();
  }

  duplicate(): void {
    if (this.readOnly) return;
    const fragment = selectedFragment(this.diagram, this.selection, false);
    if (!fragment.nodes.length) return;
    this.selection = insertFragment(this.lib, this.diagram, fragment, 30, 30, this.selection);
    this.commit();
  }

  private bindClipboard(): void {
    const textField = (e: ClipboardEvent) => (e.target as Element | null)?.closest?.('input, textarea, select, dialog, [contenteditable]:not([contenteditable="false"])');
    document.addEventListener('copy', (e) => {
      if (!e.clipboardData || textField(e) || document.getSelection()?.toString() || !this.selection.size) return;
      const fragment = selectedFragment(this.diagram, this.selection);
      if (!fragment.nodes.length && !fragment.edges.length) return;
      e.clipboardData.setData('text/plain', exportJson(this.lib, fragment));
      e.preventDefault();
    });
    document.addEventListener('paste', (e) => {
      if (!e.clipboardData || textField(e)) return;
      const text = e.clipboardData.getData('text/plain');
      const fragment = pastedItems(text);
      if (!fragment) {
        // A picture opens in a tab of its own, like a picture file, so a view-only diagram allows it too.
        // A click beside an open dialog can leave the focus outside it, hence the second check.
        const picture = document.querySelector('dialog[open]') ? null : pastedPicture(e.clipboardData);
        if (!picture) return;
        e.preventDefault();
        void this.importFile(picture);
        return;
      }
      if (this.readOnly) return;
      e.preventDefault();
      const count = this.lastPaste?.text === text ? this.lastPaste.count + 1 : 0;
      this.lastPaste = { text, count };
      const bounds = diagramBounds(fragment);
      const centre = this.editor.centre();
      const nudge = this.diagram.nodes.length || this.diagram.edges.length ? 28 * (count % 5 + 1) : 0;
      const x = Math.round(centre.x - bounds.x - bounds.w / 2 + nudge);
      const y = Math.round(centre.y - bounds.y - bounds.h / 2 + nudge);
      this.selection = insertFragment(this.lib, this.diagram, fragment, x, y);
      this.commit();
    });
  }

  private bindKeys(): void {
    document.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && e.key.toLowerCase() === 's') {
        // Never the browser's "save page". Works while typing and in view-only mode, not over a dialog.
        e.preventDefault();
        if (!e.repeat && !t.closest('dialog') && !document.querySelector('dialog[open]')) this.save();
        return;
      }
      const zoom = mod && !e.altKey ? ({ '+': 'in', '=': 'in', '-': 'out', _: 'out', '0': 'fit' } as const)[e.key] : undefined;
      if (zoom) {
        // The canvas zooms, not the browser page. Works while typing and in view-only mode, not over a dialog.
        if (t.closest('dialog') || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        this.zoom(zoom);
        return;
      }
      if (t.closest('input, textarea, select, dialog')) return;
      if (e.key === '?' && !mod && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        showShortcuts();
        return;
      }
      if (this.readOnly) {
        // View only: select all, clear the selection and copy (handled by the copy event) still work.
        if (mod && e.key.toLowerCase() === 'a') {
          e.preventDefault();
          this.selection = new Set([...this.diagram.nodes, ...this.diagram.edges].map((item) => item.id));
          this.selectionChanged();
        } else if (e.key === 'Escape') {
          this.selection.clear();
          this.selectionChanged();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this.redo();
      } else if (mod && (e.key === ']' || e.key === '[')) {
        // Also stops Cmd+[ from going back a page.
        e.preventDefault();
        this.arrange(e.key === ']' ? 'front' : 'back');
      } else if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        this.duplicate();
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        this.selection = new Set([...this.diagram.nodes, ...this.diagram.edges].map((item) => item.id));
        this.selectionChanged();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (this.selection.size) {
          e.preventDefault();
          this.deleteSelection();
        }
      } else if (e.key === 'Escape') {
        this.selection.clear();
        this.selectionChanged();
      } else if (e.key.startsWith('Arrow') && this.selection.size) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        moveNodes(this.diagram, [...this.selection], dx, dy);
        reparentAll(this.diagram);
        this.commit();
      }
    });
  }

  updateStatus(): void {
    // Another tab, an undo or an import changes what "From this file" holds.
    if (this.tab === 'shapes' && this.paletteShown !== this.paletteKey()) this.renderLibrary();
    this.el.zoom.textContent = `${Math.round(this.editor.view.zoom * 100)}%`;
    const missing = this.diagram.nodes.filter((n) => n.iconRef && !this.lib.resolve(n.iconRef) && !this.diagram.embeddedIcons?.[n.iconRef]).length;
    this.el.status.textContent =
      `${this.diagram.nodes.length} nodes · ${this.diagram.edges.length} connections · AWS icons ${this.lib.installed.manifest.package.version} (offline)` +
      (missing ? ` · ⚠ ${missing} missing icon reference(s)` : '') +
      (this.savingDraft ? ' · Autosaving…' : this.draftFailed ? ' · Autosave failed. Use Save to keep this diagram.' : '') +
      (this.owner === false ? ' · Open in another window too: changes here are not autosaved. Use Save.' : '') +
      (this.notice ? ` · ${this.notice}` : '');
    const waiting = this.savingDraft || (this.owner === undefined && this.pendingWorkspace);
    this.el.status.dataset.autosave = waiting ? 'pending' : this.draftFailed ? 'failed' : 'ready';
    if (this.owner !== undefined) this.el.status.dataset.owner = String(this.owner);
    const ro = this.readOnly;
    if (ro) this.el.status.textContent += ' · 🔒 View only: unlock with the password to edit';
    else if (this.diagram.protection) this.el.status.textContent += ' · Edit password set (unlocked)';
    document.body.classList.toggle('readonly', ro);
    const root = this.el.props.ownerDocument;
    root.querySelector<HTMLElement>('[data-act="unlock"]')!.hidden = !ro;
    root.querySelector<HTMLElement>('[data-act="password"]')!.hidden = ro;
    for (const act of ['undo', 'redo', 'add-step', 'add-legend']) root.querySelector<HTMLButtonElement>(`[data-act="${act}"]`)!.disabled = ro;
    (this.el['diagram-name'] as HTMLInputElement).disabled = ro;
  }

  /* ---------------------------------------------------------- what's new */

  private bindWhatsNew(root: HTMLElement): void {
    const btn = root.querySelector<HTMLButtonElement>('#whats-new')!;
    const dot = btn.querySelector<HTMLElement>('.dot')!;
    dot.hidden = prefs.seenVersion() === APP_VERSION;
    btn.addEventListener('click', () => {
      prefs.setSeenVersion(APP_VERSION);
      dot.hidden = true;
      this.showWhatsNew();
    });
  }

  /** The version history: every release with its new features, improvements and fixes. */
  showWhatsNew(): void {
    let dlg = document.getElementById('whats-new-dialog') as HTMLDialogElement | null;
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'whats-new-dialog';
      dlg.className = 'admin whats-new-dialog';
      document.body.appendChild(dlg);
    }
    dlg.innerHTML = `<div class="admin-head"><h2>What's new</h2><button class="close" data-x aria-label="Close">×</button></div>
      <p class="hint">You are using version ${esc(APP_VERSION)}. Newest first.</p>
      <div class="releases">${CHANGELOG.map((r, i) => releaseHtml(r, i === 0)).join('')}</div>`;
    dlg.onclick = (e) => {
      if ((e.target as Element).closest('[data-x]') || e.target === dlg) dlg!.close();
    };
    dlg.showModal();
  }

  /* ------------------------------------------------------------ password */

  /** Asks for the edit password; on success the diagram becomes editable. */
  async askUnlock(): Promise<boolean> {
    if (!this.readOnly) return true;
    const dlg = passwordDialogElement();
    dlg.innerHTML = `<form method="dialog" class="pw-form">
      <div class="admin-head"><h2>Unlock to edit</h2><button type="button" class="close" data-x>×</button></div>
      <p>Anyone can view this diagram. Enter its edit password to change it.</p>
      <label>Password<input type="password" id="pw-unlock" autocomplete="current-password" required></label>
      <p class="pw-error" role="alert"></p>
      <div class="btns"><button type="button" data-x>Cancel</button><button type="submit" class="primary">Unlock</button></div>
    </form>`;
    return new Promise((resolve) => {
      const form = dlg.querySelector('form')!;
      const input = dlg.querySelector<HTMLInputElement>('#pw-unlock')!;
      const error = dlg.querySelector<HTMLElement>('.pw-error')!;
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        if (dlg.open) dlg.close();
        resolve(ok);
      };
      dlg.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', () => finish(false)));
      dlg.oncancel = () => finish(false);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
        submit.disabled = true;
        error.textContent = 'Checking…';
        const result = await unlock(this.diagram, input.value);
        submit.disabled = false;
        if (!result) {
          error.textContent = 'That password is not right.';
          input.select();
          return;
        }
        this.editKeys.push(result.key);
        this.editor.render();
        this.renderProps();
        this.updateStatus();
        if (!result.intact) {
          error.textContent = '';
          form.innerHTML = `<div class="admin-head"><h2>Unlocked</h2></div>
            <p class="pw-warning">⚠ This diagram was changed outside the app, without the password, after it was last saved with it.
            Check it before you save it again; saving accepts the changes.</p>
            <div class="btns"><button type="button" class="primary" data-ok>OK</button></div>`;
          form.querySelector('[data-ok]')!.addEventListener('click', () => finish(true));
          return;
        }
        finish(true);
      });
      dlg.showModal();
      input.focus();
    });
  }

  /** Set, change or remove the edit password, or lock the diagram again. */
  passwordDialog(): void {
    if (this.readOnly) {
      void this.askUnlock();
      return;
    }
    const has = !!this.diagram.protection;
    const dlg = passwordDialogElement();
    dlg.innerHTML = `<form method="dialog" class="pw-form">
      <div class="admin-head"><h2>${has ? 'Edit password' : 'Set an edit password'}</h2><button type="button" class="close" data-x>×</button></div>
      <p>${has ? 'This diagram has an edit password. You can change it, remove it, or lock the diagram now.' : 'Anyone who opens the saved file can still view the diagram, but editing it will need this password.'}</p>
      <label>${has ? 'New password' : 'Password'}<input type="password" id="pw-new" autocomplete="new-password" minlength="4"></label>
      <label>Repeat it<input type="password" id="pw-again" autocomplete="new-password"></label>
      <p class="hint">The file stores a salted check of the password, never the password itself. If you forget it, the diagram can still be viewed and exported, but not edited.
      The diagram is not encrypted: this stops edits in the app and shows when the file was changed outside it, but someone who rewrites the file by hand can remove the password.</p>
      <p class="pw-error" role="alert"></p>
      <div class="btns">
        ${has ? '<button type="button" data-lock>Lock now</button><button type="button" data-remove class="danger">Remove password</button>' : ''}
        <button type="button" data-x>Cancel</button><button type="submit" class="primary">${has ? 'Change password' : 'Set password'}</button>
      </div>
    </form>`;
    const close = () => dlg.open && dlg.close();
    const error = dlg.querySelector<HTMLElement>('.pw-error')!;
    dlg.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', close));
    dlg.querySelector('[data-lock]')?.addEventListener('click', () => {
      this.editKeys = [];
      this.selection.clear();
      close();
      this.editor.render();
      this.renderProps();
      this.updateStatus();
    });
    dlg.querySelector('[data-remove]')?.addEventListener('click', () => {
      if (!confirm('Remove the edit password? Anyone will be able to edit the saved file.')) return;
      delete this.diagram.protection;
      close();
      this.commit();
    });
    dlg.querySelector('form')!.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = dlg.querySelector<HTMLInputElement>('#pw-new')!.value;
      const again = dlg.querySelector<HTMLInputElement>('#pw-again')!.value;
      if (pw.length < 4) return void (error.textContent = 'Use at least 4 characters.');
      if (pw !== again) return void (error.textContent = 'The two passwords are different.');
      error.textContent = 'Saving…';
      const { protection, key } = await protect(this.diagram, pw);
      this.diagram.protection = protection;
      this.editKeys.push(key);
      close();
      this.commit();
    });
    dlg.showModal();
    dlg.querySelector<HTMLInputElement>('#pw-new')!.focus();
  }
}

function releaseHtml(r: (typeof CHANGELOG)[number], current: boolean): string {
  const list = (cls: string, label: string, items?: string[]) =>
    items?.length ? `<h4 class="${cls}">${label}</h4><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  return `<section class="release${current ? ' current' : ''}">
    <h3><span class="ver">v${esc(r.version)}</span> ${esc(r.title)} <time>${esc(r.date)}</time></h3>
    ${list('added', 'New', r.added)}${list('improved', 'Improved', r.improved)}${list('fixed', 'Fixed', r.fixed)}
  </section>`;
}

type Arrangement = Alignment | 'horizontal' | 'vertical' | 'front' | 'back';

/** Button glyphs: a guide line and two bars (or three spaced bars), drawn here. */
const ALIGN_BUTTONS: Array<[Alignment, string, string]> = [
  ['left', 'Align left edges', 'M2 1v14M4 4h10M4 11h6'],
  ['center', 'Align centres (left to right)', 'M8 1v14M3 4h10M5 11h6'],
  ['right', 'Align right edges', 'M14 1v14M2 4h10M6 11h6'],
  ['top', 'Align top edges', 'M1 2h14M4 4v10M11 4v6'],
  ['middle', 'Align middles (top to bottom)', 'M1 8h14M4 3v10M11 5v6'],
  ['bottom', 'Align bottom edges', 'M1 14h14M4 2v10M11 6v6'],
];
const DISTRIBUTE_BUTTONS: Array<['horizontal' | 'vertical', string, string]> = [
  ['horizontal', 'Distribute horizontally (equal gaps)', 'M2 2v12M8 4v8M14 2v12'],
  ['vertical', 'Distribute vertically (equal gaps)', 'M2 2h12M4 8h8M2 14h12'],
];

function glyphButton([how, title, path]: [string, string, string], enabled: boolean): string {
  return `<button class="glyph" data-arrange="${how}" title="${title}" aria-label="${title}"${enabled ? '' : ' disabled'}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>`;
}

/** The shapes and lines in copied text, if it is this app's diagram JSON. */
function pastedItems(text: string): Diagram | null {
  if (!text || text.length > 64 * 1024 * 1024 || !text.trimStart().startsWith('{')) return null;
  try {
    const d = validateDiagram(JSON.parse(text));
    return d.nodes.length || d.edges.length ? d : null;
  } catch {
    return null;
  }
}

/** Align and distribute buttons for `shapes` shapes, `movable` of them unlocked. */
function arrangeHtml(shapes: number, movable: number): string {
  return `<div class="arrange"><span>Align</span><div class="btns">${ALIGN_BUTTONS.map((b) => glyphButton(b, shapes > 1)).join('')}</div>
    <span>Distribute</span><div class="btns">${DISTRIBUTE_BUTTONS.map((b) => glyphButton(b, movable > 2)).join('')}</div></div>`;
}

const ORDER_HTML = `<div class="btns"><button data-arrange="front" title="Draw above the shapes it overlaps (Ctrl+])">Bring to front</button><button data-arrange="back" title="Draw below the shapes it overlaps (Ctrl+[)">Send to back</button></div>`;

function sideSelect(id: string, label: string, value: Side | undefined): string {
  const opts: Array<[string, string]> = [['', 'Automatic'], ['top', 'Top'], ['right', 'Right'], ['bottom', 'Bottom'], ['left', 'Left']];
  return `<label>${label}<select id="${id}">${opts.map(([v, t]) => `<option value="${v}" ${(value ?? '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
}

const ARROW_NAMES: Record<Arrowheads, string> = { end: 'End only', both: 'Both ends', start: 'Start only', none: 'None' };
const DASH_NAMES: Record<Dash, string> = { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted' };

/** Controls for the look of one or more lines; a value they do not share shows as "Mixed". */
function lineStyleHtml(lines: DiagramEdge[]): string {
  const shared = (of: (e: DiagramEdge) => string) => (lines.every((e) => of(e) === of(lines[0])) ? of(lines[0]) : null);
  const colour = shared((e) => e.color ?? '');
  const select = (id: string, label: string, value: string | null, options: Array<[string, string]>) =>
    `<label>${label}<select id="${id}">${value === null ? '<option value="mixed" selected disabled>Mixed</option>' : ''}${options.map(([v, t]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const widths = [...LINE_WIDTHS];
  // An imported in-between thickness stays selectable as it is.
  for (const e of lines) if (e.width && !widths.includes(e.width)) widths.push(e.width);
  const chip = ([value, name]: [string, string]) =>
    `<button type="button" class="swatch" data-linecolor="${value}" style="background:${value}" title="${name}" aria-label="${name}" aria-pressed="${colour === value}"></button>`;
  return `<fieldset class="linestyle"><legend>Line style</legend>
    <span class="flabel">Colour${colour === null ? ': <b>Mixed</b>' : ''}</span>
    <div class="swatches">${LINE_SWATCHES.map(chip).join('')}</div>
    <div class="colourrow"><input type="color" id="p-lcolor" value="${(colour || LINE_COLOR).toLowerCase()}" title="Any colour" aria-label="Any colour">
      <button type="button" class="small" data-linecolor="" aria-pressed="${colour === ''}">Default</button></div>
    <div class="grid4">${select('p-lwidth', 'Thickness', shared((e) => String(e.width ?? '')), [['', `Default (${LINE_WIDTH})`], ...widths.sort((a, b) => a - b).map((w): [string, string] => [String(w), String(w)])])}
    ${select('p-ldash', 'Dash', shared(dashOfLine), Object.entries(DASH_NAMES))}</div>
    ${select('p-arrowheads', 'Arrowheads', shared((e) => e.arrowheads ?? 'end'), ARROWHEADS.map((v): [string, string] => [v, ARROW_NAMES[v]]))}
  </fieldset>`;
}

/** What the next hand-drawn line will look like, with a way back to the plain one. */
function newLineHint(s: LineStyle): string {
  const parts = [
    s.width ? `${s.width} thick` : '',
    s.dash === 'dotted' ? 'dotted' : s.dashed ? 'dashed' : '',
    s.arrowheads ? `arrowheads: ${ARROW_NAMES[s.arrowheads].toLowerCase()}` : '',
  ].filter(Boolean);
  return `<p class="hint newline">New lines: <span class="chip" style="background:${esc(s.color ?? LINE_COLOR)}" title="${esc(s.color ?? 'Default colour')}"></span> ${esc(parts.join(', '))} <button type="button" id="p-newline-reset" class="link">Reset</button></p>`;
}

const DASHES: Array<[string, string]> = [['', 'Solid'], ['6 4', 'Dashed'], ['3 3', 'Dotted'], ['10 4 2 4', 'Dash-dot']];

function groupStyleHtml(n: DiagramNode): string {
  const st = n.style!;
  const hex = (c: string, dflt: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : dflt);
  return `<fieldset><legend>Boundary style</legend>
    <label>Border<input type="color" id="p-stroke" value="${hex(st.stroke, '#7d8998')}"></label>
    <label class="chk"><input type="checkbox" id="p-fillon" ${st.fill !== 'none' ? 'checked' : ''}> Fill <input type="color" id="p-fill" value="${hex(st.fill, '#f2f3f3')}"></label>
    <label>Line<select id="p-dash">${DASHES.map(([v, l]) => `<option value="${v}" ${st.dash === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${n.iconRef ? '<button id="p-noicon" class="small">Remove header icon</button>' : ''}
  </fieldset>`;
}

function boxStyleHtml(n: DiagramNode, fileShapes: FileShapes = {}): string {
  const b = n.box!;
  const hex = (c: string, dflt: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : dflt);
  const shapeOnly = b.shape !== 'text';
  const options = (list: Array<[string, string]>, value: string) => list.map(([v, t]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const own = Object.entries(fileShapes).map(([k, s]): [string, string] => [FILE_PREFIX + k, s.name]);
  const shapes =
    (own.length ? `<optgroup label="From this file">${options(own, b.shape)}</optgroup>` : '') +
    SHAPE_GROUPS.map((g) => `<optgroup label="${g}">${options(SHAPES.filter((s) => s.group === g).map((s) => [s.id, s.name]), b.shape)}</optgroup>`).join('');
  // An imported dash pattern stays selectable as it is.
  const dashes = DASHES.some(([v]) => v === b.dash) ? DASHES : [...DASHES, [b.dash, 'Custom'] as [string, string]];
  return `<fieldset><legend>Style</legend>
    <label>Shape<select id="p-bshape">${shapes}</select></label>
    ${shapeOnly ? `<label class="chk"><input type="checkbox" id="p-bfillon" ${b.fill !== 'none' ? 'checked' : ''}> Fill <input type="color" id="p-bfill" value="${hex(b.fill, '#ffffff')}"></label>
    <label class="chk"><input type="checkbox" id="p-bstrokeon" ${b.stroke !== 'none' ? 'checked' : ''}> Border <input type="color" id="p-bstroke" value="${hex(b.stroke, '#545b64')}"></label>
    <div class="grid4"><label>Line<select id="p-bdash">${options(dashes, b.dash)}</select></label>
    <label>Thickness<select id="p-bwidth">${options([1, 2, 3, 4, 5, 6].map((v) => [String(v), String(v)]), String(b.strokeWidth ?? 1))}</select></label></div>` : ''}
    <label>Text colour<input type="color" id="p-bfont" value="${hex(b.fontColor, '#232f3e')}"></label>
    <label>Text size<input type="number" id="p-bsize" min="4" max="200" value="${b.fontSize}"></label>
    <label class="chk"><input type="checkbox" id="p-bbold" ${b.bold ? 'checked' : ''}> Bold</label>
    <div class="grid4"><label>Align<select id="p-balign">${options([['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], b.align ?? 'center')}</select></label>
    <label>Position<select id="p-bvalign">${options([['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], b.valign ?? 'middle')}</select></label></div>
  </fieldset>`;
}

/** A tile for a shape of the diagram's own, drawn from its saved outline. */
function fileTileHtml(key: string, s: FileShape): string {
  const k = Math.min(48 / s.w, 36 / s.h);
  const [w, h] = [Math.max(1, s.w * k), Math.max(1, s.h * k)];
  const preview = s.paths
    .map((p) => `<path d="${scalePath(p.d, w, h)}" fill="${p.fill ? '#FFFFFF' : 'none'}" fill-rule="evenodd" stroke="${p.stroke ? '#545B64' : 'none'}" stroke-width="1.4" stroke-linejoin="round"/>`)
    .join('');
  return (
    `<div class="tile" draggable="true" tabindex="0" role="option" data-item="${SHAPE_ITEM}${FILE_PREFIX}${esc(key)}" title="${esc(s.name)} (from this file)">` +
    `<svg width="52" height="40" viewBox="${(w - 52) / 2} ${(h - 40) / 2} 52 40" aria-hidden="true">${preview}</svg>` +
    `<span class="t-name">${esc(s.name)}</span></div>`
  );
}

/** A library tile with a small drawing of the shape, made by the same function as the canvas. */
function shapeTileHtml(s: ShapeDef): string {
  const { w, h } = s.defaultSize;
  const k = Math.min(48 / w, 36 / h);
  const [pw, ph] = [w * k, h * k];
  const title = s.visio?.length ? `${s.name} (Visio: ${s.visio.join(', ')})` : s.name;
  const preview =
    s.id === 'text'
      ? `<text x="${pw / 2}" y="${ph / 2 + 8}" font-size="22" font-family="serif" text-anchor="middle" fill="#232F3E">T</text>`
      : `<path d="${s.path(pw, ph)}" fill="${s.open ? 'none' : '#FFFFFF'}" stroke="#545B64" stroke-width="1.4" stroke-linejoin="round"/>`;
  return (
    `<div class="tile" draggable="true" tabindex="0" role="option" data-item="${SHAPE_ITEM}${s.id}" title="${esc(title)}">` +
    `<svg width="52" height="40" viewBox="${(pw - 52) / 2} ${(ph - 40) / 2} 52 40" aria-hidden="true">${preview}</svg>` +
    `<span class="t-name">${esc(s.name)}</span></div>`
  );
}

function tileHtml(i: CatalogItem, fav: boolean): string {
  const badge = i.source === 'aws' ? (i.legacy ? '<span class="badge legacy">LEGACY</span>' : '') : i.source === 'shape' ? '<span class="badge shape">SHAPE</span>' : i.source === 'enterprise' ? '<span class="badge generic">GENERIC</span>' : i.source === 'custom' ? '<span class="badge custom">CUSTOM</span>' : '<span class="badge group">GROUP</span>';
  return (
    `<div class="tile" draggable="true" tabindex="0" role="option" data-item="${esc(i.id)}" data-source="${i.source}" title="${esc(i.fullName)}\n${esc(i.provenance)}">` +
    `<img alt="" data-src="${esc(i.id)}" width="40" height="40">` +
    `<span class="t-name">${esc(i.name)}</span><span class="t-sub">${esc(i.subtitle)}</span>${badge}` +
    `<button class="fav" title="${fav ? 'Remove from' : 'Add to'} favourites" aria-pressed="${fav}">${fav ? '★' : '☆'}</button>` +
    (i.source === 'custom' ? `<button class="remove" title="Remove custom icon">×</button>` : '') +
    `</div>`
  );
}

export function fileStem(name: string): string {
  return name.replace(/[^a-z0-9 _-]+/gi, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'diagram';
}

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function download(name: string, mime: string, text: string): void {
  downloadBlob(name, new Blob([text], { type: mime }));
}

export async function svgToPng(svg: string, scale: number): Promise<Blob> {
  const img = new Image();
  const url = `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(svg))}`;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('SVG could not be rendered'));
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(img.width * scale);
  canvas.height = Math.ceil(img.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
}

export { loadCustomIcons };

function passwordDialogElement(): HTMLDialogElement {
  let dlg = document.getElementById('password-dialog') as HTMLDialogElement | null;
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'password-dialog';
    dlg.className = 'admin import password';
    document.body.appendChild(dlg);
  }
  return dlg;
}
