/** Interactive SVG canvas: pan/zoom, drag & drop, move, resize, nesting, connections. */
import type { App } from './app.ts';
import { ARROW_DEFS, esc, renderEdges, renderNodes, syncLegends } from './render.ts';
import { byId, descendants, isAnnotation, moveNodes, nearestSide, reparentAll, resizeNode, newId, SIDES, type Side, type DiagramNode } from './model.ts';
import { endpointRect, midpoint, routeAll, setQuickRouting, sideMid } from './routing.ts';
import { edgeLabelBox, inlineEdit, LABEL_PAD, nodeLabelBox, toScreen, type InlineEdit } from './inline-edit.ts';

type Drag =
  | { mode: 'move'; ids: string[]; lastX: number; lastY: number; moved: boolean }
  | { mode: 'resize'; id: string; corner: string; start: { x: number; y: number; w: number; h: number }; sx: number; sy: number }
  | { mode: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { mode: 'marquee'; x0: number; y0: number; base: Set<string>; moved: boolean }
  | { mode: 'connect'; from: string; side?: Side }
  /** `add`: where the press was, until a drag from a blue square really adds the bend. */
  | { mode: 'bend'; edge: string; index: number; moved: boolean; add?: { x: number; y: number } }
  | { mode: 'end'; edge: string; end: 'from' | 'to'; moved: boolean };

export const DRAG_MIME = 'application/x-awsab-item';
const GRID = 10;
const SIDE_OFFSET: Record<Side, [number, number]> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
const snapTo = (v: number) => Math.round(v / GRID) * GRID;
// Leave room for an icon's label, as the orthogonal router does.
const connectionPoint = (node: DiagramNode, side: Side) =>
  sideMid(side === 'bottom' ? endpointRect(node) : node, side);


export class Editor {
  readonly svg: SVGSVGElement;
  private viewport!: SVGGElement;
  private layerGroups!: SVGGElement;
  private layerEdges!: SVGGElement;
  private layerIcons!: SVGGElement;
  private layerOverlay!: SVGGElement;
  view = { x: 40, y: 40, zoom: 1 };
  private drag: Drag | null = null;
  private lastBend: { key: string; at: number } | null = null;
  private raf = 0;
  readonly app: App;
  private readonly host: HTMLElement;
  /** The last press on a shape or line, and the one a second press there asks to rename. */
  private lastPress: { id: string; x: number; y: number; at: number } | null = null;
  private renaming: string | null = null;
  private labelEdit: InlineEdit | null = null;

  constructor(app: App, host: HTMLElement) {
    this.app = app;
    this.host = host;
    host.innerHTML =
      `<svg id="canvas" class="canvas" tabindex="0" aria-label="Architecture canvas" xmlns="http://www.w3.org/2000/svg">` +
      `${ARROW_DEFS}<defs><pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#E9EBED" stroke-width="1"/></pattern></defs>` +
      `<rect class="bg" width="100%" height="100%" fill="url(#grid)"/>` +
      `<g id="viewport"><g id="layer-groups"></g><g id="layer-edges"></g><g id="layer-icons"></g><g id="layer-overlay"></g></g></svg>`;
    this.svg = host.querySelector('svg')!;
    this.viewport = this.svg.querySelector('#viewport')!;
    this.layerGroups = this.svg.querySelector('#layer-groups')!;
    this.layerEdges = this.svg.querySelector('#layer-edges')!;
    this.layerIcons = this.svg.querySelector('#layer-icons')!;
    this.layerOverlay = this.svg.querySelector('#layer-overlay')!;
    this.bind();
  }

  /** Screen (client) -> world coordinates. */
  toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.svg.getBoundingClientRect();
    return { x: (clientX - r.left - this.view.x) / this.view.zoom, y: (clientY - r.top - this.view.y) / this.view.zoom };
  }

  render(): void {
    const { lib, diagram } = this.app;
    syncLegends(diagram);
    this.viewport.setAttribute('transform', `translate(${this.view.x} ${this.view.y}) scale(${this.view.zoom})`);
    this.layerGroups.innerHTML = renderNodes(lib, diagram, 'group');
    this.layerEdges.innerHTML = renderEdges(diagram, this.app.selection);
    this.layerIcons.innerHTML = renderNodes(lib, diagram, 'icon');
    this.renderOverlay();
  }

  scheduleRender(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private renderOverlay(extra = ''): void {
    const { diagram, selection } = this.app;
    let s = '';
    const nodes = [...selection].map((id) => byId(diagram, id)).filter((n): n is DiagramNode => !!n);
    for (const n of nodes) {
      s += `<rect class="sel" x="${n.x - 3}" y="${n.y - 3}" width="${n.w + 6}" height="${n.h + 6}"/>`;
    }
    const edge = selection.size === 1 ? diagram.edges.find((e) => selection.has(e.id)) : undefined;
    // View-only (password-protected) diagrams get no editing handles.
    const editable = !this.app.readOnly;
    if (edge && editable) s += this.bendHandles(edge.id);
    if (nodes.length === 1 && !nodes[0].locked && editable) {
      const n = nodes[0];
      const hs = 8 / this.view.zoom;
      const corners: Array<[string, number, number]> = [
        ['nw', n.x, n.y],
        ['ne', n.x + n.w, n.y],
        ['sw', n.x, n.y + n.h],
        ['se', n.x + n.w, n.y + n.h],
      ];
      for (const [c, x, y] of corners) s += `<rect class="handle h-${c}" data-handle="${c}" x="${x - hs / 2}" y="${y - hs / 2}" width="${hs}" height="${hs}"/>`;
      const r = 7 / this.view.zoom;
      if (n.type === 'step') {
        // Below the badge (its description is on the right): drag onto a component to point at it.
        s += `<circle class="connector aim" data-handle="connect" cx="${n.x + n.w / 2}" cy="${n.y + n.h + 14 / this.view.zoom}" r="${r}"><title>Drag onto a component to point this step at it</title></circle>`;
      } else if (n.type !== 'legend') {
        const gap = 14 / this.view.zoom;
        for (const side of SIDES) {
          const [x, y] = connectionPoint(n, side);
          const [dx, dy] = SIDE_OFFSET[side];
          s += `<circle class="connector" data-handle="connect" data-side="${side}" cx="${x + dx * gap}" cy="${y + dy * gap}" r="${r}"><title>Connect from the ${side} side</title></circle>`;
        }
      }
    }
    this.layerOverlay.innerHTML = s + extra;
  }

  /**
   * Handles of a selected connection: a circle on every bend point (drag to
   * move, double-click to remove) and a square in the middle of every segment
   * (drag to add a bend there).
   */
  private bendHandles(edgeId: string): string {
    const d = this.app.diagram;
    const e = d.edges.find((x) => x.id === edgeId);
    const path = e && routeAll(d).get(e.id);
    if (!e || !path) return '';
    const pts = e.points ?? [];
    const r = 6 / this.view.zoom;
    const hs = 8 / this.view.zoom;
    // Index along the path of each bend point, to know where a new one is inserted.
    const at = pts.map((p) => path.findIndex(([x, y]) => Math.abs(x - p.x) < 0.5 && Math.abs(y - p.y) < 0.5));
    let s = '';
    for (let k = 0; k < path.length - 1; k++) {
      const [x1, y1] = path[k];
      const [x2, y2] = path[k + 1];
      if (Math.hypot(x2 - x1, y2 - y1) < 24 / this.view.zoom) continue;
      const insert = at.filter((i) => i >= 0 && i <= k).length;
      s += `<rect class="bend-add" data-addbend="${insert}" x="${(x1 + x2) / 2 - hs / 2}" y="${(y1 + y2) / 2 - hs / 2}" width="${hs}" height="${hs}"><title>Drag to bend the line here</title></rect>`;
    }
    pts.forEach((p, i) => {
      s += `<circle class="bend" data-bend="${i}" cx="${p.x}" cy="${p.y}" r="${r}"><title>Drag to move the bend; double-click to remove it</title></circle>`;
    });
    // The two ends: drag to pin the line to another side, or onto another shape to reconnect it.
    const ends: Array<['from' | 'to', number[], boolean]> = [
      ['from', path[0], !!e.fromSide],
      ['to', path[path.length - 1], !!e.toSide],
    ];
    for (const [end, [x, y], pinned] of ends) {
      s += `<rect class="end-handle${pinned ? ' pinned' : ''}" data-end="${end}" x="${x - hs / 2}" y="${y - hs / 2}" width="${hs}" height="${hs}" transform="rotate(45 ${x} ${y})"><title>Drag to another side, or onto another shape to reconnect${pinned ? '; double-click to let the line choose its side again' : ''}</title></rect>`;
    }
    return s;
  }

  /**
   * Opens a text field over the label of a shape or line. The canvas is left alone until the text is
   * kept, so cancelling leaves no trace and keeping it is one undo step.
   */
  editLabel(id: string): void {
    this.finishLabel();
    const app = this.app;
    if (app.readOnly) return;
    const d = app.diagram;
    const node = byId(d, id);
    const edge = node ? undefined : d.edges.find((x) => x.id === id);
    const path = edge && routeAll(d).get(edge.id);
    const value = node ? node.label : (edge?.label ?? '');
    const place = node ? nodeLabelBox(node) : path ? edgeLabelBox(value, midpoint(path, this.app.diagram.edges.find((e) => e.id === id)?.labelAt)) : null;
    if (!place) return;
    app.selection = new Set([id]);
    app.selectionChanged();
    // Line breaks and length limits as in the properties panel; icon labels are drawn with line breaks too.
    const long = node?.type === 'box' || node?.type === 'step';
    const edit = inlineEdit(value, {
      multiline: long || node?.type === 'icon' || value.includes('\n'),
      maxLength: long ? 2000 : node && node.type !== 'legend' ? 500 : 200,
      label: 'Label',
      done: (text, byKey) => {
        this.labelEdit = null;
        edit.el.remove();
        if (text !== null) app.setLabel(id, text);
        if (byKey) this.svg.focus({ preventScroll: true });
      },
    });
    const at = toScreen(place, this.view);
    edit.el.className = 'label-edit';
    Object.assign(edit.el.style, {
      left: `${at.left}px`,
      top: `${at.top}px`,
      width: `${at.width}px`,
      height: `${at.height}px`,
      padding: `${LABEL_PAD * this.view.zoom}px 0`,
      fontSize: `${at.fontSize}px`,
      lineHeight: `${at.lineHeight}px`,
      textAlign: place.align,
      fontWeight: place.bold ? '600' : '400',
    });
    // The field may wrap differently from the drawing, or gain lines: grow to show them all.
    const grow = () => {
      if (edit.el.tagName === 'TEXTAREA' && edit.el.scrollHeight > edit.el.clientHeight) edit.el.style.height = `${edit.el.scrollHeight}px`;
    };
    edit.el.addEventListener('input', grow);
    // Over the field the wheel must still not zoom the whole browser page.
    edit.el.addEventListener('wheel', (event) => {
      const e = event as WheelEvent;
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      this.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY);
    }, { passive: false });
    this.labelEdit = edit;
    this.host.appendChild(edit.el);
    grow();
    edit.el.focus({ preventScroll: true });
    edit.el.select();
  }

  /** Closes the label field, if open, keeping what was typed. */
  finishLabel(): void {
    this.labelEdit?.finish(true);
  }

  fit(): void {
    this.finishLabel();
    const { diagram } = this.app;
    const r = this.svg.getBoundingClientRect();
    if ((!diagram.nodes.length && !diagram.edges.length) || !r.width) {
      this.view = { x: 40, y: 40, zoom: 1 };
    } else {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const n of diagram.nodes) {
        x1 = Math.min(x1, n.x);
        y1 = Math.min(y1, n.y);
        x2 = Math.max(x2, n.x + n.w);
        y2 = Math.max(y2, n.y + n.h + 40);
      }
      for (const points of routeAll(diagram).values()) {
        for (const [x, y] of points) {
          x1 = Math.min(x1, x - 10);
          y1 = Math.min(y1, y - 10);
          x2 = Math.max(x2, x + 10);
          y2 = Math.max(y2, y + 10);
        }
      }
      const zoom = Math.max(0.1, Math.min(2, Math.min((r.width - 80) / (x2 - x1), (r.height - 80) / (y2 - y1))));
      this.view = { zoom, x: (r.width - (x2 - x1) * zoom) / 2 - x1 * zoom, y: (r.height - (y2 - y1) * zoom) / 2 - y1 * zoom };
    }
    this.render();
    this.app.updateStatus();
  }

  /** Scrolls the canvas to a node when it is not fully in view (zoom is kept). */
  reveal(n: DiagramNode): void {
    const r = this.svg.getBoundingClientRect();
    if (!r.width) return;
    const z = this.view.zoom;
    const sx = n.x * z + this.view.x;
    const sy = n.y * z + this.view.y;
    if (sx >= 20 && sy >= 20 && sx + n.w * z <= r.width - 20 && sy + n.h * z <= r.height - 20) return;
    this.finishLabel();
    this.view.x = Math.round(r.width / 2 - (n.x + n.w / 2) * z);
    this.view.y = Math.round(r.height / 2 - (n.y + n.h / 2) * z);
    this.render();
    this.app.updateStatus();
  }

  zoomBy(factor: number, cx?: number, cy?: number): void {
    // The field belongs to the old view.
    this.finishLabel();
    const r = this.svg.getBoundingClientRect();
    const px = cx ?? r.left + r.width / 2;
    const py = cy ?? r.top + r.height / 2;
    const w = this.toWorld(px, py);
    const zoom = Math.max(0.1, Math.min(4, this.view.zoom * factor));
    this.view.zoom = zoom;
    this.view.x = px - r.left - w.x * zoom;
    this.view.y = py - r.top - w.y * zoom;
    this.render();
    this.app.updateStatus();
  }

  private bind(): void {
    const svg = this.svg;
    svg.addEventListener('pointerdown', (e) => this.onDown(e));
    svg.addEventListener('pointermove', (e) => this.onMove(e));
    svg.addEventListener('pointerup', (e) => this.onUp(e));
    svg.addEventListener('pointercancel', (e) => this.onUp(e));
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || !e.shiftKey) this.zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY);
      else {
        this.finishLabel();
        this.view.x -= e.deltaX || e.deltaY;
        this.render();
      }
    }, { passive: false });
    svg.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes(DRAG_MIME) || e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    svg.addEventListener('drop', (e) => {
      const id = e.dataTransfer?.getData(DRAG_MIME);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!id && files.length) {
        // Files dropped from the desktop: open / import each.
        e.preventDefault();
        void this.app.importFiles(files);
        return;
      }
      if (!id || this.app.readOnly) return;
      e.preventDefault();
      const p = this.toWorld(e.clientX, e.clientY);
      this.app.addItem(id, p.x, p.y);
      svg.focus();
    });
  }

  private onDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const t = e.target as Element;
    const app = this.app;
    // Keep typed text before the press does anything else.
    this.finishLabel();
    // No dblclick events here: a press redraws the shapes, so the browser sends no click for it,
    // and the captured pointer would only name the canvas. Double-clicks are timed instead.
    const id = this.pressed(e);
    const last = this.lastPress;
    const now = performance.now();
    this.renaming = id && last?.id === id && now - last.at < 500 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 6 ? id : null;
    this.lastPress = id && !this.renaming ? { id, x: e.clientX, y: e.clientY, at: now } : null;
    const handle = t.closest('[data-handle]')?.getAttribute('data-handle');
    const p = this.toWorld(e.clientX, e.clientY);
    this.svg.setPointerCapture(e.pointerId);
    const bendEl = t.closest('[data-bend], [data-addbend]');
    const sel = [...app.selection];
    const selEdge = sel.length === 1 ? app.diagram.edges.find((x) => x.id === sel[0]) : undefined;
    const endEl = t.closest('[data-end]');
    if (app.readOnly) {
      // View only: select, pan and rectangle-select, nothing that changes the diagram.
      const nodeId = t.closest('[data-id]')?.getAttribute('data-id');
      const edgeId = t.closest('[data-edge]')?.getAttribute('data-edge');
      const id = nodeId ?? edgeId;
      if (id) {
        if (e.shiftKey || e.metaKey || e.ctrlKey) {
          if (app.selection.has(id)) app.selection.delete(id);
          else app.selection.add(id);
        } else app.selection = new Set([id]);
        app.selectionChanged();
        this.drag = null;
      } else if (e.shiftKey || e.metaKey || e.ctrlKey) {
        this.drag = { mode: 'marquee', x0: p.x, y0: p.y, base: new Set(app.selection), moved: false };
      } else {
        this.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, moved: false };
      }
      return;
    }
    if (endEl && selEdge) {
      const end = endEl.getAttribute('data-end') as 'from' | 'to';
      const now = performance.now();
      const again = this.lastBend?.key === `${selEdge.id}:end:${end}` && now - this.lastBend.at < 450;
      this.lastBend = again ? null : { key: `${selEdge.id}:end:${end}`, at: now };
      if (again) {
        // Double-click: the line chooses its side again.
        delete selEdge[end === 'from' ? 'fromSide' : 'toSide'];
        this.drag = null;
        app.commit();
        return;
      }
      this.drag = { mode: 'end', edge: selEdge.id, end, moved: false };
      return;
    }
    if (bendEl && selEdge) {
      const move = bendEl.getAttribute('data-bend');
      // PointerEvent.detail carries no click count, so double-clicks are timed here.
      const now = performance.now();
      const again = move !== null && this.lastBend?.key === `${selEdge.id}:${move}` && now - this.lastBend.at < 450;
      this.lastBend = move !== null ? { key: `${selEdge.id}:${move}`, at: now } : null;
      if (again) {
        // Double-click on a bend removes it (handled here: the canvas captures the pointer).
        selEdge.points?.splice(Number(move), 1);
        if (!selEdge.points?.length) delete selEdge.points;
        this.drag = null;
        app.commit();
        return;
      }
      // A blue square adds its bend only once dragged: a click or double-click there is on the line.
      this.drag = move !== null
        ? { mode: 'bend', edge: selEdge.id, index: Number(move), moved: false }
        : { mode: 'bend', edge: selEdge.id, index: Number(bendEl.getAttribute('data-addbend')), moved: false, add: { x: e.clientX, y: e.clientY } };
      return;
    }
    if (handle && app.selection.size === 1) {
      const id = [...app.selection][0];
      const n = byId(app.diagram, id)!;
      if (handle === 'connect') {
        const side = t.closest('[data-side]')?.getAttribute('data-side') as Side | undefined;
        this.drag = { mode: 'connect', from: id, side };
      }
      else this.drag = { mode: 'resize', id, corner: handle, start: { x: n.x, y: n.y, w: n.w, h: n.h }, sx: p.x, sy: p.y };
      return;
    }
    const nodeId = t.closest('[data-id]')?.getAttribute('data-id');
    const edgeId = t.closest('[data-edge]')?.getAttribute('data-edge');
    if (nodeId) {
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        if (app.selection.has(nodeId)) app.selection.delete(nodeId);
        else app.selection.add(nodeId);
      } else if (!app.selection.has(nodeId)) {
        app.selection = new Set([nodeId]);
      }
      app.selectionChanged();
      const ids = [...app.selection].filter((id) => byId(app.diagram, id));
      // Do not move a node twice when its ancestor is also selected.
      const top = ids.filter((id) => !ids.some((o) => o !== id && descendants(app.diagram, o).some((d) => d.id === id)));
      this.drag = { mode: 'move', ids: top, lastX: p.x, lastY: p.y, moved: false };
    } else if (edgeId) {
      app.selection = new Set([edgeId]);
      app.selectionChanged();
      this.drag = null;
    } else if (e.shiftKey || e.metaKey || e.ctrlKey) {
      // Shift- or Ctrl-drag on the empty canvas draws a selection rectangle.
      this.drag = { mode: 'marquee', x0: p.x, y0: p.y, base: new Set(app.selection), moved: false };
    } else {
      this.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, moved: false };
    }
  }

  /** The shape or line a plain press is on. Handles with their own double-click or drag count as neither. */
  private pressed(e: PointerEvent): string | null {
    const t = e.target as Element;
    if (e.shiftKey || e.metaKey || e.ctrlKey || t.closest('[data-handle], [data-bend], [data-end]')) return null;
    // The blue square sits on the middle of a segment, often right where the label is.
    if (t.closest('[data-addbend]')) return [...this.app.selection][0] ?? null;
    return t.closest('[data-id]')?.getAttribute('data-id') ?? t.closest('[data-edge]')?.getAttribute('data-edge') ?? null;
  }

  /** Items lying wholly inside a rectangle. */
  private inside(r: { x: number; y: number; w: number; h: number }): string[] {
    return this.app.diagram.nodes
      .filter((n) => n.x >= r.x && n.y >= r.y && n.x + n.w <= r.x + r.w && n.y + n.h <= r.y + r.h)
      .map((n) => n.id);
  }

  private connectionTarget(e: PointerEvent, exclude?: string): DiagramNode | undefined {
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const id = el.closest('[data-id]')?.getAttribute('data-id');
      if (!id || id === exclude) continue;
      const node = byId(this.app.diagram, id);
      if (node && !isAnnotation(node)) return node;
    }
  }

  /** Near an edge the pointer picks that side; at the centre the router chooses. */
  private sideAtDrop(node: DiagramNode, x: number, y: number): Side | undefined {
    if (x < node.x || y < node.y || x > node.x + node.w || y > node.y + node.h) return;
    const distance = Math.min(x - node.x, node.x + node.w - x, y - node.y, node.y + node.h - y);
    if (distance <= Math.min(12 / this.view.zoom, node.w / 4, node.h / 4)) return nearestSide(node, x, y);
  }

  private onMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    const app = this.app;
    const p = this.toWorld(e.clientX, e.clientY);
    // Big diagrams re-route only the lines a drag affects until it ends.
    if (d.mode === 'move' || d.mode === 'resize' || d.mode === 'bend') setQuickRouting(true);
    if (d.mode === 'pan') {
      this.view.x = d.vx + (e.clientX - d.sx);
      this.view.y = d.vy + (e.clientY - d.sy);
      d.moved = d.moved || Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3;
      this.viewport.setAttribute('transform', `translate(${this.view.x} ${this.view.y}) scale(${this.view.zoom})`);
    } else if (d.mode === 'marquee') {
      const r = { x: Math.min(d.x0, p.x), y: Math.min(d.y0, p.y), w: Math.abs(p.x - d.x0), h: Math.abs(p.y - d.y0) };
      d.moved = d.moved || r.w + r.h > 4 / this.view.zoom;
      if (!d.moved) return;
      const next = new Set([...d.base, ...this.inside(r)]);
      if (next.size !== app.selection.size || [...next].some((id) => !app.selection.has(id))) {
        app.selection = next;
        app.selectionChanged();
      }
      this.renderOverlay(`<rect class="marquee" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}"/>`);
    } else if (d.mode === 'move') {
      const snap = (v: number) => (e.altKey ? v : Math.round(v / GRID) * GRID);
      const dx = snap(p.x - d.lastX);
      const dy = snap(p.y - d.lastY);
      if (!dx && !dy) return;
      moveNodes(app.diagram, d.ids, dx, dy);
      d.lastX += dx;
      d.lastY += dy;
      d.moved = true;
      this.scheduleRender();
    } else if (d.mode === 'resize') {
      const dx = Math.round((p.x - d.sx) / GRID) * GRID;
      const dy = Math.round((p.y - d.sy) / GRID) * GRID;
      const s = d.start;
      let { x, y, w, h } = s;
      if (d.corner.includes('e')) w = s.w + dx;
      if (d.corner.includes('s')) h = s.h + dy;
      if (d.corner.includes('w')) {
        w = s.w - dx;
        x = s.x + dx;
      }
      if (d.corner.includes('n')) {
        h = s.h - dy;
        y = s.y + dy;
      }
      const n = byId(app.diagram, d.id)!;
      resizeNode(app.diagram, d.id, { x, y, w, h }, (n.type === 'icon' && !e.shiftKey) || n.type === 'step');
      this.scheduleRender();
    } else if (d.mode === 'bend') {
      const edge = app.diagram.edges.find((x) => x.id === d.edge);
      if (d.add && edge) {
        if (Math.hypot(e.clientX - d.add.x, e.clientY - d.add.y) < 3) return;
        const start = this.toWorld(d.add.x, d.add.y);
        (edge.points ??= []).splice(d.index, 0, { x: snapTo(start.x), y: snapTo(start.y) });
        delete d.add;
        d.moved = true;
        this.scheduleRender();
      }
      const pt = edge?.points?.[d.index];
      if (!pt) return;
      const x = e.altKey ? p.x : snapTo(p.x);
      const y = e.altKey ? p.y : snapTo(p.y);
      if (x === pt.x && y === pt.y) return;
      pt.x = x;
      pt.y = y;
      d.moved = true;
      this.scheduleRender();
    } else if (d.mode === 'end') {
      d.moved = true;
      const edge = app.diagram.edges.find((x) => x.id === d.edge);
      const other = edge && byId(app.diagram, d.end === 'from' ? edge.to : edge.from);
      const o = other ? { x: other.x + other.w / 2, y: other.y + other.h / 2 } : edge && (d.end === 'from' ? edge.toPoint : edge.fromPoint);
      if (o) this.renderOverlay(`<line class="rubber" x1="${o.x}" y1="${o.y}" x2="${p.x}" y2="${p.y}"/>`);
    } else if (d.mode === 'connect') {
      const from = byId(app.diagram, d.from);
      if (!from) return;
      const target = d.side ? this.connectionTarget(e, d.from) : undefined;
      const side = target && this.sideAtDrop(target, p.x, p.y);
      const [x1, y1] = d.side ? connectionPoint(from, d.side) : [from.x + from.w / 2, from.y + from.h / 2];
      const [x2, y2] = target && side ? connectionPoint(target, side) : [p.x, p.y];
      const port = side ? `<circle class="connector-target" cx="${x2}" cy="${y2}" r="${6 / this.view.zoom}"/>` : '';
      this.renderOverlay(`<line class="rubber${from.type === 'step' ? ' aim' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>${port}`);
    }
  }

  private onUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    // The drop is routed exactly.
    setQuickRouting(false);
    // A press that dragged something is not the first half of a double-click.
    const rename = this.renaming;
    this.renaming = null;
    if (d && 'moved' in d && d.moved) {
      this.lastBend = null;
      this.lastPress = null;
    } else if (rename && e.type === 'pointerup') {
      // Opened on release: the press has already given the canvas the focus.
      if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
      return this.editLabel(rename);
    }
    if (this.svg.hasPointerCapture(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    if (!d) return;
    const app = this.app;
    if (d.mode === 'pan') {
      if (!d.moved && app.selection.size) {
        app.selection.clear();
        app.selectionChanged();
      }
      this.render();
    } else if (d.mode === 'marquee') {
      this.renderOverlay();
    } else if (d.mode === 'move') {
      if (d.moved) {
        reparentAll(app.diagram);
        app.commit();
      }
    } else if (d.mode === 'resize') {
      reparentAll(app.diagram);
      app.commit();
    } else if (d.mode === 'bend') {
      if (d.moved) app.commit();
    } else if (d.mode === 'end') {
      const edge = app.diagram.edges.find((x) => x.id === d.edge);
      const p = this.toWorld(e.clientX, e.clientY);
      const fixed = edge && (d.end === 'from' ? edge.to : edge.from);
      const node = this.connectionTarget(e, fixed);
      const current = edge && (d.end === 'from' ? edge.from : edge.to);
      const [idKey, sideKey, pointKey] = d.end === 'from' ? (['from', 'fromSide', 'fromPoint'] as const) : (['to', 'toSide', 'toPoint'] as const);
      if (edge && d.moved && node) {
        // Dropped on a component: attach to the side facing the pointer.
        edge[idKey] = node.id;
        edge[sideKey] = nearestSide(node, p.x, p.y);
        delete edge[pointKey];
        app.commit();
      } else if (edge && d.moved && current && !node && (d.end === 'from' ? edge.to : edge.from)) {
        // Dropped on the empty canvas: the end stays where it was let go.
        const cur = byId(app.diagram, current);
        const inside = cur && p.x >= cur.x && p.x <= cur.x + cur.w && p.y >= cur.y && p.y <= cur.y + cur.h;
        if (inside && cur) edge[sideKey] = nearestSide(cur, p.x, p.y);
        else {
          edge[idKey] = '';
          delete edge[sideKey];
          edge[pointKey] = { x: Math.round(p.x), y: Math.round(p.y) };
        }
        app.commit();
      } else if (edge && d.moved && !current) {
        // A free end moved to a new spot.
        edge[pointKey] = { x: Math.round(p.x), y: Math.round(p.y) };
        app.commit();
      } else this.render();
    } else if (d.mode === 'connect') {
      const from = byId(app.diagram, d.from);
      const target = e.type === 'pointercancel' ? undefined : this.connectionTarget(e, d.from);
      if (from?.type === 'step' && from.step) {
        if (target) {
          from.step.target = target.id;
          app.commit();
        } else this.render();
      } else if (from && target) {
        const p = this.toWorld(e.clientX, e.clientY);
        const toSide = this.sideAtDrop(target, p.x, p.y);
        app.diagram.edges.push({ id: newId('e'), from: from.id, to: target.id, ...app.newLineStyle,
          ...(d.side ? { fromSide: d.side } : {}), ...(toSide ? { toSide } : {}) });
        app.commit();
      } else this.render();
    }
  }

  /** Visible world centre, used for click-to-add. */
  centre(): { x: number; y: number } {
    const r = this.svg.getBoundingClientRect();
    return this.toWorld(r.left + r.width / 2, r.top + r.height / 2);
  }

  static escape = esc;
}
