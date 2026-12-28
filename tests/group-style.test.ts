import { describe, expect, it } from 'vitest';
import { emptyDiagram, validateDiagram } from '../src/app/model.ts';

describe('boundaries from foreign files', () => {
  it('get a style when the file gives none, so the properties panel can edit it', () => {
    const raw = { ...emptyDiagram(), nodes: [{ id: 'g', type: 'group', x: 0, y: 0, w: 200, h: 120, label: 'VPC' }] };
    const d = validateDiagram(JSON.parse(JSON.stringify(raw)));
    expect(d.nodes[0].style?.stroke).toBe('#7D8998');
  });
});
