import { describe, expect, it } from 'vitest';
import { edgeLabelBox, nodeLabelBox, toScreen } from '../src/app/inline-edit.ts';
import type { DiagramNode } from '../src/app/model.ts';

const node = (over: Partial<DiagramNode>): DiagramNode => ({ id: 'n', type: 'icon', x: 100, y: 200, w: 64, h: 64, label: 'Lambda', parentId: null, ...over });

describe('label field placement', () => {
  it('sits under an icon, centred on it', () => {
    const b = nodeLabelBox(node({}))!;
    expect(b.x + b.w / 2).toBe(132);
    expect(b.y).toBe(266);
    expect(b.align).toBe('center');
  });

  it('starts after a boundary’s header icon', () => {
    expect(nodeLabelBox(node({ type: 'group', w: 300, h: 200, iconRef: 'x' }))!.x).toBe(136);
    expect(nodeLabelBox(node({ type: 'group', w: 300, h: 200 }))!.x).toBe(110);
  });

  it('is centred on a line’s middle, and pictures have none', () => {
    const b = edgeLabelBox('', [50, 60]);
    expect([b.x + b.w / 2, b.y + b.h / 2]).toEqual([50, 60]);
    expect(nodeLabelBox(node({ type: 'image' }))).toBeNull();
  });

  it('follows pan and zoom', () => {
    const b = nodeLabelBox(node({}))!;
    const s = toScreen(b, { x: 10, y: -20, zoom: 2 });
    expect([s.left, s.top, s.width, s.fontSize]).toEqual([10 + b.x * 2, -20 + b.y * 2, b.w * 2, 24]);
  });
});
