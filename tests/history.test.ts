import { describe, expect, it } from 'vitest';
import { Artwork, restoreSnapshot, snapshot } from '../src/app/history.ts';
import { emptyDiagram, type Diagram, type EmbeddedIcon } from '../src/app/model.ts';

const art = (payload: string): EmbeddedIcon => ({ name: 'Art', mime: 'image/svg+xml', payload, provenance: 'test' });
const node = (id: string, iconRef: string) => ({ id, type: 'icon' as const, x: 0, y: 0, w: 48, h: 48, label: id, iconRef, parentId: null });

function diagram(): Diagram {
  return {
    ...emptyDiagram(),
    nodes: [node('a', 'custom/a'), node('b', 'custom/b')],
    embeddedIcons: { 'custom/a': art('<svg>light</svg>'), 'custom/a#dark': art('<svg>dark</svg>'), 'custom/b': art('<svg>b</svg>'), 'custom/unused': art('<svg>unused</svg>') },
  };
}

describe('undo snapshots', () => {
  it('leave the artwork out', () => {
    const json = snapshot(diagram(), new Artwork());
    expect(json).not.toContain('<svg>');
  });

  it('re-attach the referenced artwork, dark variants included, and drop the rest', () => {
    const artwork = new Artwork();
    const d = diagram();
    const back = restoreSnapshot(snapshot(d, artwork), artwork);
    expect(Object.keys(back.embeddedIcons!).sort()).toEqual(['custom/a', 'custom/a#dark', 'custom/b']);
    expect(back.embeddedIcons!['custom/a#dark']).toBe(d.embeddedIcons!['custom/a#dark']);
    expect(back.nodes).toEqual(d.nodes);
  });

  it('round-trip edits, undo and redo, and keep the property order', () => {
    const artwork = new Artwork();
    const d = { ...diagram(), avoidShapes: true };
    delete d.embeddedIcons!['custom/unused'];
    const before = snapshot(d, artwork);
    const original = JSON.stringify(d);
    d.nodes = d.nodes.filter((n) => n.id !== 'a');
    const after = snapshot(d, artwork);
    expect(after).not.toBe(before);
    const undone = restoreSnapshot(before, artwork);
    expect(JSON.stringify(undone)).toBe(original);
    expect(snapshot(undone, artwork)).toBe(before);
    const redone = restoreSnapshot(after, artwork);
    expect(Object.keys(redone.embeddedIcons!)).toEqual(['custom/b']);
    expect(snapshot(redone, artwork)).toBe(after);
  });

  it('change when only artwork is added', () => {
    const artwork = new Artwork();
    const d: Diagram = { ...emptyDiagram(), nodes: [node('a', 'custom/a')] };
    const before = snapshot(d, artwork);
    d.embeddedIcons = { 'custom/a': art('<svg/>') };
    expect(snapshot(d, artwork)).not.toBe(before);
  });

  it('keep older artwork when a different picture later uses the same key', () => {
    const artwork = new Artwork();
    const d: Diagram = { ...emptyDiagram(), nodes: [node('a', 'import/x')], embeddedIcons: { 'import/x': art('first') } };
    const first = snapshot(d, artwork);
    d.embeddedIcons = { 'import/x': art('second') };
    const second = snapshot(d, artwork);
    expect(restoreSnapshot(first, artwork).embeddedIcons!['import/x'].payload).toBe('first');
    expect(restoreSnapshot(second, artwork).embeddedIcons!['import/x'].payload).toBe('second');
  });

  it('stay small with a large picture', () => {
    const d: Diagram = { ...emptyDiagram(), nodes: [node('a', 'import/big')], embeddedIcons: { 'import/big': art('x'.repeat(1024 * 1024)) } };
    expect(snapshot(d, new Artwork()).length).toBeLessThan(1000);
  });
});
