/** The list of mouse and keyboard shortcuts. Keep it in step with App.bindKeys and editor.ts. */
import { esc } from './render.ts';

const SECTIONS: Array<[string, Array<[string, string]>]> = [
  ['Keyboard', [
    ['Ctrl+S', 'Save the diagram'],
    ['Ctrl+Z', 'Undo'],
    ['Ctrl+Y or Ctrl+Shift+Z', 'Redo'],
    ['Ctrl+C / Ctrl+V', 'Copy and paste, also between tabs'],
    ['Ctrl+D', 'Duplicate the selected shapes'],
    ['Ctrl+A', 'Select everything'],
    ['Delete or Backspace', 'Delete the selection'],
    ['Esc', 'Clear the selection'],
    ['Arrow keys', 'Move the selected shapes by 1'],
    ['Shift+arrow keys', 'Move the selected shapes by 10'],
    ['Ctrl+]', 'Bring to front'],
    ['Ctrl+[', 'Send to back'],
    ['Ctrl++ or Ctrl+=', 'Zoom in'],
    ['Ctrl+-', 'Zoom out'],
    ['Ctrl+0', 'Fit the diagram in the window'],
    ['?', 'Show this list'],
  ]],
  ['Canvas', [
    ['Click', 'Select a shape or line'],
    ['Double-click a shape or line', 'Type its label (Enter keeps, Shift+Enter starts a new line in shapes that can have several, Esc cancels)'],
    ['Shift+click or Ctrl+click', 'Add a shape to the selection, or remove it'],
    ['Drag a shape', 'Move it (snaps to the grid; hold Alt to move freely)'],
    ['Drag empty canvas', 'Pan'],
    ['Shift+drag or Ctrl+drag empty canvas', 'Select the shapes inside a rectangle'],
    ['Click empty canvas', 'Clear the selection'],
    ['Mouse wheel', 'Zoom at the pointer'],
    ['Shift+mouse wheel', 'Pan sideways'],
    ['Drag a corner square', 'Resize (icons keep their proportions; hold Shift to stretch)'],
    ['Drag a blue dot', 'Connect to another shape'],
    ['Drag the red dot under a step', 'Point the step at a component'],
  ]],
  ['Selected line', [
    ['Drag a blue square', 'Add a bend (hold Alt to place it freely)'],
    ['Drag a white dot', 'Move a bend'],
    ['Double-click a white dot', 'Remove the bend'],
    ['Drag an end diamond', 'Pin to another side, reconnect, or leave the end free'],
    ['Double-click a pinned end', 'Let the line choose its side again'],
  ]],
  ['Library, files and tabs', [
    ['Click or drag an icon', 'Add it to the canvas'],
    ['Enter on an icon', 'Add the focused icon'],
    ['Drop files on the canvas', 'Open or import them'],
    ['Double-click a tab', 'Rename the diagram (Enter keeps, Esc cancels)'],
    ['Drag a tab sideways', 'Move it among the others'],
    ['Middle-click a tab', 'Close it'],
  ]],
];

/** Opens the list; Esc (built into the dialog) or Close dismisses it. */
export function showShortcuts(): void {
  let dlg = document.getElementById('shortcuts-dialog') as HTMLDialogElement | null;
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'shortcuts-dialog';
    dlg.className = 'admin shortcuts-dialog';
    dlg.innerHTML = `<div class="admin-head"><h2>Keyboard and mouse shortcuts</h2><button class="close" data-x aria-label="Close">×</button></div>
      <p class="hint">On a Mac, use Cmd where this list says Ctrl. A view-only diagram can be looked at, selected, copied, saved and zoomed, but not changed.</p>
      <div class="shortcuts">${SECTIONS.map(([title, rows]) =>
        `<h3>${esc(title)}</h3><table>${rows.map(([keys, what]) => `<tr><th scope="row">${esc(keys)}</th><td>${esc(what)}</td></tr>`).join('')}</table>`).join('')}</div>
      <div class="btns"><button class="primary" data-x>Close</button></div>`;
    dlg.addEventListener('click', (e) => {
      if ((e.target as Element).closest('[data-x]') || e.target === dlg) dlg!.close();
    });
    document.body.appendChild(dlg);
  }
  if (!dlg.open) dlg.showModal();
}
