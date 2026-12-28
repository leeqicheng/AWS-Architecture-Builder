/** Typing a name in place: a label on the canvas, or a diagram's name in its tab. */
import { iconLabelBox } from './labels.ts';
import type { DiagramNode } from './model.ts';
import { boxTextLayout, labelArea, stepTextLines } from './render.ts';

/** Where a label is drawn, in diagram coordinates, and how its text looks. */
export interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  bold: boolean;
}

/** Room for the text above and below it inside the box. */
export const LABEL_PAD = 2;

function box(x: number, y: number, w: number, lines: number, fontSize: number, lineHeight: number, align: LabelBox['align'], bold = false): LabelBox {
  return { x, y, w, h: Math.max(1, lines) * lineHeight + 2 * LABEL_PAD, fontSize, lineHeight, align, bold };
}

/** The place of a shape's label, matching render.ts. Pictures draw no label, so they have none. */
export function nodeLabelBox(n: DiagramNode): LabelBox | null {
  const cx = n.x + n.w / 2;
  switch (n.type) {
    case 'icon': {
      const drawn = iconLabelBox(n);
      const w = Math.max(120, drawn?.w ?? 0);
      return box(cx - w / 2, n.y + n.h + 2, w, drawn ? Math.round((drawn.h - 17) / 14) + 1 : 1, 12, 14, 'center');
    }
    case 'group': {
      const left = n.x + (n.iconRef ? 36 : 10);
      return box(left, n.y + 4, Math.max(120, n.x + n.w - left - 4), 1, 13, 18, 'left', true);
    }
    case 'box': {
      const { lines, lineHeight, top, fontSize } = boxTextLayout(n);
      const align = n.box?.align ?? 'center';
      const area = labelArea(n);
      const w = Math.max(60, area.w - 8);
      const x = align === 'left' ? area.x + 4 : align === 'right' ? area.x + area.w - 4 - w : area.x + area.w / 2 - w / 2;
      return box(x, top - LABEL_PAD, w, lines.length, fontSize, lineHeight, align, !!n.box?.bold);
    }
    case 'step': {
      const lines = Math.max(1, stepTextLines(n).length);
      return box(n.x + n.w + 7, n.y + n.h / 2 - lines * 7 - LABEL_PAD, 200, lines, 12, 14, 'left');
    }
    case 'legend':
      return box(n.x + 12, n.y + 7, Math.max(80, n.w - 24), 1, 13, 16, 'left', true);
    default:
      return null;
  }
}

/** The place of a line's label: centred on the line's middle point. */
export function edgeLabelBox(label: string, [mx, my]: [number, number]): LabelBox {
  const w = Math.max(120, label.length * 6.4 + 20);
  return box(mx - w / 2, my - 9, w, 1, 11, 14, 'center');
}

/** The box in canvas pixels for the current pan and zoom. */
export function toScreen(b: LabelBox, view: { x: number; y: number; zoom: number }) {
  return {
    left: view.x + b.x * view.zoom,
    top: view.y + b.y * view.zoom,
    width: b.w * view.zoom,
    height: b.h * view.zoom,
    fontSize: b.fontSize * view.zoom,
    lineHeight: b.lineHeight * view.zoom,
  };
}

export interface InlineEdit {
  el: HTMLInputElement | HTMLTextAreaElement;
  /** Closes the field, keeping the typed text or not. Safe to call more than once. */
  finish(keep: boolean): void;
}

/**
 * A text field that replaces something for as long as it is typed in: Enter or leaving it keeps the
 * text, Esc drops it. `done` removes the field and gets the new text, or null when nothing is to change.
 */
export function inlineEdit(value: string, opts: { multiline: boolean; maxLength: number; label: string; done: (value: string | null, byKey: boolean) => void }): InlineEdit {
  const el = document.createElement(opts.multiline ? 'textarea' : 'input');
  el.value = value;
  el.maxLength = opts.maxLength;
  el.spellcheck = false;
  el.setAttribute('aria-label', opts.label);
  // As the field took it (an input drops line breaks): opening and closing changes nothing.
  const initial = el.value;
  let open = true;
  const close = (keep: boolean, byKey: boolean) => {
    if (!open) return;
    open = false;
    opts.done(keep && el.value !== initial ? el.value : null, byKey);
  };
  el.addEventListener('blur', () => {
    // Still the focused element: only the window lost focus (to copy a name, say), so stay open.
    if (document.activeElement !== el) close(true, false);
  });
  el.addEventListener('keydown', (event) => {
    const e = event as KeyboardEvent;
    if (e.isComposing || (e.key !== 'Escape' && (e.key !== 'Enter' || (opts.multiline && e.shiftKey)))) return;
    e.preventDefault();
    e.stopPropagation();
    close(e.key === 'Enter', true);
  });
  return { el, finish: (keep) => close(keep, false) };
}
