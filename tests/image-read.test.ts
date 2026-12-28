import { describe, expect, test } from 'vitest';
import { buildDiagram, readStructure, type FoundIcon } from '../src/app/image-build.ts';
import { assignText, textBlocksFromOcr } from '../src/app/image-text.ts';
import { backgroundColour, flatten, glyphError, isDark, tileGlyph, type Raster, type Rect } from '../src/app/image-raster.ts';
import { assignFlatText, findParagraphs, textFromSheet } from '../src/app/image-flat-text.ts';
import { Picture } from './image-draw.ts';
import type { OcrLine } from '../src/app/ocr.ts';
import { renderNodes } from '../src/app/render.ts';
import type { IconLibrary } from '../src/icon-library/library.ts';
import { validateDiagram, type Diagram, type DiagramNode } from '../src/app/model.ts';

/** An icon as the matcher would report it, drawn as a filled square with some artwork. */
function icon(p: Picture, x: number, y: number, name = 'svc', size = 64): FoundIcon {
  p.fill({ x, y, w: size, h: size }, '#ed7100');
  p.rect({ x: x + 16, y: y + 16, w: size - 32, h: size - 32 }, { stroke: '#ffffff' });
  return { rect: { x, y, w: size, h: size }, id: `aws/${name}`, name };
}

function read(p: Raster, icons: FoundIcon[] = [], scale = 1) {
  const raster = flatten(p);
  const structure = readStructure(raster, backgroundColour(raster), icons);
  return { structure, ...buildDiagram(structure, scale, 'picture') };
}

const shapes = (d: Diagram) => d.nodes.filter((n) => n.type === 'box' || n.type === 'group');
const near = (n: Rect, want: Rect, tol = 4) => {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(n[k] - want[k]), `${k} of ${JSON.stringify([n.x, n.y, n.w, n.h])}`).toBeLessThanOrEqual(tol);
};
const nameOf = (d: Diagram, id: string) => {
  const n = d.nodes.find((m) => m.id === id);
  return n?.iconRef?.replace('aws/', '') ?? n?.box?.shape ?? n?.type ?? '';
};
const links = (d: Diagram) => d.edges.map((e) => `${nameOf(d, e.from)}>${nameOf(d, e.to)}:${e.arrowheads ?? 'end'}${e.dashed ? ':dashed' : ''}`).sort();

describe('shapes', () => {
  test('outlined, filled, dashed and rounded rectangles with their colours', () => {
    const p = new Picture(700, 420)
      .rect({ x: 40, y: 40, w: 180, h: 110 }, { stroke: '#d13212', width: 4 })
      .rect({ x: 280, y: 40, w: 160, h: 100 }, { fill: '#41719c', stroke: 'none' })
      .rect({ x: 480, y: 40, w: 170, h: 100 }, { dash: [12, 8], stroke: '#1d8102' })
      .rect({ x: 40, y: 220, w: 200, h: 120 }, { radius: 16, stroke: '#232f3e' });
    const got = shapes(read(p).diagram);
    expect(got).toHaveLength(4);
    const at = (x: number, y: number) => got.find((n) => Math.abs(n.x - x) < 6 && Math.abs(n.y - y) < 6)!;
    const plain = at(40, 40), filled = at(280, 40), dashed = at(480, 40), rounded = at(40, 220);
    near(plain, { x: 40, y: 40, w: 180, h: 110 });
    expect(plain.box).toMatchObject({ shape: 'rect', stroke: '#d13212', fill: 'none', dash: '', strokeWidth: 4 });
    near(filled, { x: 280, y: 40, w: 160, h: 100 });
    expect(filled.box).toMatchObject({ shape: 'rect', fill: '#41719c', stroke: 'none', fontColor: '#ffffff' });
    near(dashed, { x: 480, y: 40, w: 170, h: 100 });
    expect(dashed.box).toMatchObject({ stroke: '#1d8102', dash: '6 4' });
    near(rounded, { x: 40, y: 220, w: 200, h: 120 });
    expect(rounded.box!.shape).toBe('rounded');
  });

  test('ellipses, circles and diamonds', () => {
    const p = new Picture(700, 300).ellipse({ x: 40, y: 60, w: 180, h: 100 }).ellipse({ x: 280, y: 60, w: 110, h: 110 }, { fill: '#f2d6a2' }).diamond({ x: 450, y: 50, w: 160, h: 130 });
    const got = shapes(read(p).diagram).sort((a, b) => a.x - b.x);
    expect(got.map((n) => n.box!.shape)).toEqual(['ellipse', 'ellipse', 'diamond']);
    near(got[0], { x: 40, y: 60, w: 180, h: 100 }, 5);
    near(got[1], { x: 280, y: 60, w: 110, h: 110 }, 5);
    near(got[2], { x: 450, y: 50, w: 160, h: 130 }, 6);
    expect(got[1].box!.fill).toBe('#f2d6a2');
  });

  test('a rectangle holding other things is a boundary, and they are nested in it', () => {
    const p = new Picture(700, 420).rect({ x: 40, y: 30, w: 500, h: 340 }, { stroke: '#8c4fff', dash: [12, 8] });
    const icons = [icon(p, 90, 90, 'a'), icon(p, 360, 90, 'b')];
    p.rect({ x: 100, y: 240, w: 160, h: 80 });
    const { diagram } = read(p, icons);
    const group = diagram.nodes.find((n) => n.type === 'group')!;
    near(group, { x: 40, y: 30, w: 500, h: 340 });
    expect(group.style).toMatchObject({ stroke: '#8c4fff', fill: 'none', dash: '6 4' });
    const inner = diagram.nodes.filter((n) => n.id !== group.id);
    expect(inner.map((n) => n.type).sort()).toEqual(['box', 'icon', 'icon']);
    expect(inner.every((n) => n.parentId === group.id)).toBe(true);
  });

  test('a corner badge is not taken as a resource', () => {
    const p = new Picture(600, 400).rect({ x: 40, y: 30, w: 400, h: 300 }, { stroke: '#8c4fff' });
    const badge = icon(p, 40, 30, 'badge', 30);
    const { diagram } = read(p, [badge, icon(p, 150, 130, 'a')]);
    expect(diagram.nodes.filter((n) => n.type === 'icon').map((n) => n.iconRef)).toEqual(['aws/a']);
    expect(diagram.nodes.some((n) => n.type === 'group')).toBe(true);
  });

  test('icons, their artwork, arrowheads, lettering and a page frame are not shapes', () => {
    const p = new Picture(600, 400).rect({ x: 3, y: 3, w: 594, h: 394 });
    const icons = [icon(p, 80, 80, 'a', 80)];
    p.words(100, 260, 20).words(100, 290, 14, '#232f3e', 30).head([300, 100], [340, 100]);
    expect(shapes(read(p, icons).diagram)).toEqual([]);
  });

  test('a table grid is left to the background', () => {
    const p = new Picture(600, 400);
    for (let y = 60; y <= 300; y += 60) p.line([60, y], [480, y]);
    for (let x = 60; x <= 480; x += 140) p.line([x, 60], [x, 300]);
    expect(shapes(read(p).diagram)).toEqual([]);
  });

  test('the two edges of one thick outline are one rectangle', () => {
    const p = new Picture(500, 320).rect({ x: 60, y: 50, w: 300, h: 180 }, { width: 8 });
    expect(shapes(read(p).diagram)).toHaveLength(1);
    const doubled = new Picture(500, 320).rect({ x: 60, y: 50, w: 300, h: 180 }).rect({ x: 65, y: 55, w: 290, h: 170 });
    expect(shapes(read(doubled).diagram)).toHaveLength(1);
  });

  test('a light-grey page and a transparent one', () => {
    for (const background of ['#eeeeee', '#ffffff']) {
      const p = new Picture(500, 320, background).rect({ x: 60, y: 50, w: 200, h: 120 });
      if (background === '#ffffff') for (let i = 0; i < p.data.length; i += 4) if (p.data[i] === 255) p.data.fill(0, i, i + 4);
      expect(shapes(read(p).diagram)).toHaveLength(1);
    }
    expect(isDark(backgroundColour(new Picture(100, 100, '#16191f')))).toBe(true);
  });
});

describe('lines', () => {
  /** Two icons side by side, 300 apart. */
  const pair = () => {
    const p = new Picture(700, 420);
    return { p, icons: [icon(p, 60, 60, 'a'), icon(p, 440, 60, 'b')] };
  };

  test('a straight arrow, a plain line and a two-way arrow', () => {
    for (const heads of ['end', 'none', 'both', 'start'] as const) {
      const { p, icons } = pair();
      p.line([124, 92], [440, 92]);
      if (heads === 'end' || heads === 'both') p.head([124, 92], [440, 92]);
      if (heads === 'start' || heads === 'both') p.head([440, 92], [124, 92]);
      const { diagram } = read(p, icons);
      expect(links(diagram)).toEqual([heads === 'start' ? 'b>a:end' : `a>b:${heads}`]);
      expect(diagram.edges[0].route).toBe('straight');
    }
  });

  test('dashed lines', () => {
    const { p, icons } = pair();
    p.line([124, 92], [440, 92], '#545b64', 2, [12, 8]).head([124, 92], [440, 92]);
    expect(links(read(p, icons).diagram)).toEqual(['a>b:end:dashed']);
  });

  test('an elbow line keeps its corners', () => {
    const p = new Picture(700, 420);
    const icons = [icon(p, 60, 60, 'a'), icon(p, 440, 300, 'b')];
    p.line([124, 92], [250, 92]).line([250, 91], [250, 332]).line([249, 332], [440, 332]).head([250, 332], [440, 332]);
    const [edge] = read(p, icons).diagram.edges;
    expect(edge).toMatchObject({ fromSide: 'right', toSide: 'left' });
    expect(edge.points).toHaveLength(2);
    edge.points!.forEach((q, i) => {
      expect(Math.abs(q.x - 250)).toBeLessThanOrEqual(3);
      expect(Math.abs(q.y - [92, 332][i])).toBeLessThanOrEqual(3);
    });
  });

  test('an L-shaped line leaving downwards', () => {
    const p = new Picture(700, 420);
    const icons = [icon(p, 60, 60, 'a'), icon(p, 440, 300, 'b')];
    p.path([[92, 124], [92, 332], [440, 332]]).head([92, 332], [440, 332]);
    const [edge] = read(p, icons).diagram.edges;
    expect(edge).toMatchObject({ fromSide: 'bottom', toSide: 'left' });
    expect(edge.points).toHaveLength(1);
  });

  test('a diagonal line is straight', () => {
    const p = new Picture(700, 420);
    const icons = [icon(p, 60, 60, 'a'), icon(p, 440, 300, 'b')];
    p.line([124, 118], [440, 308]).head([124, 118], [440, 308]);
    const { diagram } = read(p, icons);
    expect(links(diagram)).toEqual(['a>b:end']);
    expect(diagram.edges[0].route).toBe('straight');
    expect(diagram.edges[0].points).toBeUndefined();
  });

  test('crossing lines go straight on', () => {
    const p = new Picture(700, 500);
    const icons = [icon(p, 60, 200, 'a'), icon(p, 500, 200, 'b'), icon(p, 280, 40, 'c'), icon(p, 280, 380, 'd')];
    p.line([124, 232], [500, 232]).head([124, 232], [500, 232]).line([312, 104], [312, 380]).head([312, 104], [312, 380]);
    expect(links(read(p, icons).diagram)).toEqual(['a>b:end', 'c>d:end']);
  });

  test('between shapes, a diamond and a boundary edge', () => {
    const p = new Picture(800, 420);
    p.rect({ x: 40, y: 80, w: 140, h: 80 }).diamond({ x: 320, y: 70, w: 120, h: 100 });
    p.line([180, 120], [320, 120]).head([180, 120], [320, 120]);
    p.rect({ x: 560, y: 60, w: 200, h: 260 }, { stroke: '#1d8102' });
    const icons = [icon(p, 620, 200, 'inside')];
    p.line([440, 120], [560, 120]).head([440, 120], [560, 120]);
    expect(links(read(p, icons).diagram)).toEqual(['diamond>group:end', 'rect>diamond:end']);
  });

  test('a line crossing a boundary reaches the icon inside it', () => {
    const p = new Picture(700, 420).rect({ x: 300, y: 40, w: 320, h: 300 }, { stroke: '#1d8102', dash: [12, 8] });
    const icons = [icon(p, 60, 150, 'a'), icon(p, 440, 150, 'b'), icon(p, 440, 260, 'c')];
    p.line([124, 182], [440, 182]).head([124, 182], [440, 182]);
    expect(links(read(p, icons).diagram)).toEqual(['a>b:end']);
  });

  test('a long arrow into empty space keeps a free end; a short stub does not', () => {
    const p = new Picture(700, 420);
    const icons = [icon(p, 60, 60, 'a')];
    p.line([124, 92], [400, 92]).head([124, 92], [400, 92]).line([92, 124], [92, 170]);
    const { diagram } = read(p, icons);
    expect(diagram.edges).toHaveLength(1);
    expect(diagram.edges[0].to).toBe('');
    expect(Math.abs(diagram.edges[0].toPoint!.x - 400)).toBeLessThanOrEqual(4);
  });

  test('a caption across the line is stepped over', () => {
    const { p, icons } = pair();
    p.line([124, 92], [440, 92]).head([124, 92], [440, 92]).fill({ x: 244, y: 80, w: 80, h: 24 }, '#ffffff').words(250, 86);
    expect(links(read(p, icons).diagram)).toEqual(['a>b:end']);
  });

  test('a line ends on the icon caption', () => {
    const p = new Picture(700, 420);
    const icons = [icon(p, 60, 60, 'a'), icon(p, 60, 300, 'b')];
    p.words(56, 132).line([92, 150], [92, 300]).head([92, 150], [92, 300]);
    expect(links(read(p, icons).diagram)).toEqual(['a>b:end']);
  });

  test('diagram coordinates follow the picture, not the scan', () => {
    const { p, icons } = pair();
    const { diagram } = read(p, icons, 0.5);
    near(diagram.nodes[0], { x: 120, y: 120, w: 128, h: 128 });
    expect(validateDiagram(diagram).nodes).toHaveLength(2);
  });
});

test('only a picture keeps an opacity, within bounds, and it is drawn and saved with it', () => {
  const node = (type: string, id: string, opacity: unknown) => ({ id, type, x: 0, y: 0, w: 10, h: 10, label: '', opacity });
  const d = validateDiagram({ format: 'aws-architecture-builder', version: 1, name: 'n', edges: [], nodes: [node('image', 'a', 0.35), node('image', 'b', 0.001), node('image', 'c', '0.5" onload="x'), node('box', 'd', 0.5)] });
  expect(d.nodes.map((n) => n.opacity)).toEqual([0.35, 0.05, undefined, undefined]);
  d.embeddedIcons = { p: { name: 'p', mime: 'image/png', payload: 'AAAA', provenance: '' } };
  d.nodes[0].iconRef = 'p';
  const lib = { resolve: () => undefined } as unknown as IconLibrary;
  expect(renderNodes(lib, d, 'group')).toContain('opacity="0.35"');
});

describe('difficult pictures finish without harm', () => {
  const cases: Array<[string, () => Raster]> = [
    ['one pixel', () => new Picture(1, 1)],
    ['a large blank', () => new Picture(2000, 1500)],
    ['all black', () => new Picture(1200, 900, '#000000')],
    ['random noise', () => {
      const p = new Picture(1200, 900);
      let seed = 1;
      for (let i = 0; i < p.data.length; i += 4) {
        seed = (seed * 48271) % 2147483647;
        p.data.fill(seed % 256, i, i + 3);
      }
      return p;
    }],
    ['dense stripes', () => {
      const p = new Picture(1200, 900);
      for (let x = 0; x < 1200; x += 6) p.line([x, 0], [x, 900]);
      for (let y = 0; y < 900; y += 6) p.line([0, y], [1200, y]);
      return p;
    }],
  ];
  test.each(cases)('%s', (_, make) => {
    const picture = make();
    const start = performance.now();
    const { diagram } = read(picture, []);
    expect(performance.now() - start).toBeLessThan(8000);
    expect(diagram.nodes.length).toBeLessThanOrEqual(250);
    expect(diagram.edges.length).toBeLessThanOrEqual(250);
  });

  test('noise on a real drawing', () => {
    const p = new Picture(700, 420);
    const icons = [icon(p, 60, 60, 'a'), icon(p, 440, 60, 'b')];
    p.line([124, 92], [440, 92]).head([124, 92], [440, 92]).rect({ x: 60, y: 200, w: 200, h: 120 });
    let seed = 7;
    for (let i = 0; i < p.data.length; i += 4) {
      seed = (seed * 48271) % 2147483647;
      const n = (seed % 25) - 12;
      for (let c = 0; c < 3; c++) p.data[i + c] += n;
    }
    const { diagram } = read(p, icons);
    expect(links(diagram)).toEqual(['a>b:end']);
    expect(shapes(diagram)).toHaveLength(1);
  });
});

describe('text', () => {
  const line = (text: string, x: number, y: number, h = 14, confidence = 90): OcrLine => {
    let at = x;
    const words = text.split(' ').map((t) => {
      const w = { text: t, x: at, y, w: t.length * 7, h, confidence };
      at += w.w + 5;
      return w;
    });
    return { text, x, y, w: at - x - 5, h, confidence, block: 1, words };
  };

  test('each block goes to what it is under, on or in; the rest becomes a text box', () => {
    const p = new Picture(900, 600).rect({ x: 30, y: 30, w: 620, h: 300 }, { stroke: '#1d8102' }).rect({ x: 60, y: 420, w: 200, h: 100 });
    const icons = [icon(p, 80, 120, 'a'), icon(p, 440, 120, 'b')];
    p.line([144, 152], [440, 152]).head([144, 152], [440, 152]);
    const { diagram, paths } = read(p, icons);
    const count = assignText(diagram, paths, textBlocksFromOcr([
      line('Web server', 76, 190),
      line('(primary)', 80, 208),
      line('HTTPS', 270, 134),
      line('Production VPC', 40, 40),
      line('Approve order', 100, 462),
      line('Notes for readers', 640, 540),
      line('smudge', 700, 200, 14, 20),
      line('| ~', 700, 240),
    ], 1), () => '#ffffff');
    const node = (test: (n: DiagramNode) => boolean) => diagram.nodes.find(test)!;
    expect(node((n) => n.iconRef === 'aws/a').label).toBe('Web server\n(primary)');
    expect(node((n) => n.iconRef === 'aws/b').label).toBe('b');
    expect(diagram.edges[0].label).toBe('HTTPS');
    expect(node((n) => n.type === 'group').label).toBe('Production VPC');
    expect(node((n) => n.box?.shape === 'rect' && n.box.stroke !== 'none').label).toBe('Approve order');
    const free = node((n) => n.box?.stroke === 'none');
    expect(free.label).toBe('Notes for readers');
    expect(free.box!.fill).toBe('#ffffff');
    expect(diagram.nodes.some((n) => /smudge|~/.test(n.label))).toBe(false);
    expect(count).toBe(5);
  });

  test('words far apart on one recognised line are separate blocks, scaled back to the picture', () => {
    const merged: OcrLine = { ...line('Lambda', 100, 40), words: [...line('Lambda', 100, 40).words, ...line('Bucket', 400, 40).words] };
    const blocks = textBlocksFromOcr([merged], 2);
    expect(blocks.map((b) => [b.text, b.x, b.y])).toEqual([['Lambda', 50, 20], ['Bucket', 200, 20]]);
  });
});

describe('faults found with real pictures', () => {
  const word = (text: string, x: number, y: number, h = 14): OcrLine => {
    const at = { text, x, y, w: text.length * 8, h, confidence: 90 };
    return { ...at, block: 1, words: [at] };
  };

  test('artwork read as huge lettering is dropped, and no label towers over the rest', () => {
    const blocks = textBlocksFromOcr([word('Lambda', 0, 0), word('Bucket', 0, 40), word('Queue', 0, 80), word('Topic', 0, 120), word('dh', 300, 0, 80), word('Balancer', 300, 100, 60)], 1);
    expect(blocks.map((b) => b.text)).not.toContain('dh');
    expect(blocks.find((b) => b.text === 'Balancer')!.line).toBe(21);
  });

  /** A tile of one colour with a white ring, or a white bar, on it. */
  const tile = (colour: [number, number, number], mark: 'ring' | 'bar') => {
    const data = new Uint8ClampedArray(48 * 48 * 4);
    for (let y = 0; y < 48; y++) {
      for (let x = 0; x < 48; x++) {
        const r = Math.hypot(x - 24, y - 24);
        const white = mark === 'ring' ? r > 9 && r < 15 : y > 20 && y < 28 && x > 8 && x < 40;
        data.set([...(white ? [255, 255, 255] : colour), 255], (y * 48 + x) * 4);
      }
    }
    return data;
  };

  test('a tile is told by its white drawing, whichever AWS colour it has', () => {
    const current = tileGlyph(tile([237, 113, 0], 'ring'))!;
    expect(glyphError(current, tileGlyph(tile([216, 102, 19], 'ring'))!)).toBeLessThan(0.01);
    expect(glyphError(current, tileGlyph(tile([216, 102, 19], 'bar'))!)).toBeGreaterThan(0.15);
    expect(tileGlyph(tile([255, 255, 255], 'ring'))).toBeNull();
    expect(tileGlyph(new Uint8ClampedArray(48 * 48 * 4).fill(120))).toBeNull();
  });
});

describe('flat layered drawings (thin outlines, pale fills, dotted connectors)', () => {
  const GREEN = '#edf9e9', YELLOW = '#fefee4', BLUE = '#e2f3fd', LEAF = '#fbfdfd', TEAL = '#2b5d75';
  const RECTS = {
    top: { x: 60, y: 20, w: 820, h: 110 },
    middle: { x: 60, y: 180, w: 820, h: 200 },
    bottom: { x: 60, y: 430, w: 820, h: 120 },
    inner: { x: 80, y: 210, w: 380, h: 150 },
    one: { x: 90, y: 60, w: 200, h: 50 },
    two: { x: 360, y: 60, w: 200, h: 50 },
    three: { x: 100, y: 260, w: 160, h: 60 },
    four: { x: 280, y: 260, w: 160, h: 60 },
    same: { x: 620, y: 240, w: 200, h: 50 },
    five: { x: 100, y: 470, w: 180, h: 50 },
    six: { x: 620, y: 470, w: 180, h: 50 },
  };
  const FILLS: Record<keyof typeof RECTS, string> = {
    top: GREEN, middle: YELLOW, bottom: BLUE, inner: YELLOW, one: LEAF, two: LEAF, three: LEAF, four: LEAF, same: YELLOW, five: LEAF, six: LEAF,
  };
  type Name = keyof typeof RECTS;

  function drawing(): Picture {
    const p = new Picture(940, 580);
    for (const name of Object.keys(RECTS) as Name[]) p.panel(RECTS[name], FILLS[name]);
    // Lettering: a boundary title, a two-line box label, a caption beside a line and one on its own.
    p.words(426, 32, 10).words(155, 70, 8).words(155, 88, 8).words(200, 138, 6).words(200, 156, 6).words(500, 340, 7);
    // Box one down to the inner boundary's edge.
    p.dots([[190, 111], [190, 198]], TEAL).head([190, 198], [190, 210], TEAL, 12);
    // Two heads, two corners.
    p.dots([[720, 302], [720, 410], [190, 410], [190, 458]], TEAL).head([720, 302], [720, 290], TEAL, 12).head([190, 458], [190, 470], TEAL, 12);
    // Crosses the one above.
    p.dots([[670, 470], [670, 302]], TEAL).head([670, 302], [670, 290], TEAL, 12);
    // Three ends down the left margin.
    p.dots([[48, 75], [20, 75], [20, 505], [48, 505]], TEAL).dots([[20, 300], [48, 300]], TEAL);
    p.head([48, 75], [60, 75], TEAL, 12).head([48, 505], [60, 505], TEAL, 12).head([48, 300], [60, 300], TEAL, 12);
    return p;
  }

  const found = () => {
    const result = read(drawing());
    const node = (name: Name) => {
      const want = RECTS[name];
      const n = result.diagram.nodes.find((m) => Math.abs(m.x - want.x) <= 3 && Math.abs(m.y - want.y) <= 3 && Math.abs(m.w - want.w) <= 4 && Math.abs(m.h - want.h) <= 4);
      expect(n, name).toBeDefined();
      return n!;
    };
    const named = (id: string) => (Object.keys(RECTS) as Name[]).find((name) => node(name).id === id) ?? id;
    return { ...result, node, named };
  };

  test('boxes, nesting and fills, with nothing extra', () => {
    const { diagram, node } = found();
    expect(diagram.nodes).toHaveLength(Object.keys(RECTS).length);
    const containers: Name[] = ['top', 'middle', 'bottom', 'inner'];
    for (const name of Object.keys(RECTS) as Name[]) {
      const n = node(name);
      expect(n.type, name).toBe(containers.includes(name) ? 'group' : 'box');
      const fill = (n.type === 'group' ? n.style!.fill : n.box!.fill)!.toLowerCase();
      expect([1, 3, 5].every((i) => Math.abs(parseInt(fill.slice(i, i + 2), 16) - parseInt(FILLS[name].slice(i, i + 2), 16)) <= 8), `${name} ${fill}`).toBe(true);
    }
    const parents: Partial<Record<Name, Name>> = { one: 'top', two: 'top', inner: 'middle', three: 'inner', four: 'inner', same: 'middle', five: 'bottom', six: 'bottom' };
    for (const [child, parent] of Object.entries(parents)) expect(node(child as Name).parentId, child).toBe(node(parent!).id);
  });

  test('dotted connectors with their ends, arrowheads and colour', () => {
    const { diagram, named } = found();
    const got = diagram.edges.map((e) => (e.arrowheads === 'both' ? [named(e.from), named(e.to)].sort().join('=') : `${named(e.from)}>${named(e.to)}`));
    // The three-ended line is two connectors, each with a head at both of its ends.
    for (const want of ['one>inner', 'five=same', 'six>same', 'bottom=top']) expect(got).toContain(want);
    const branch = got.filter((g) => g.includes('middle'));
    expect(branch).toHaveLength(1);
    expect(['middle=top', 'bottom=middle']).toContain(branch[0]);
    expect(got).toHaveLength(5);
    for (const e of diagram.edges) {
      expect(e.dash, JSON.stringify(e)).toBe('dotted');
      expect(e.width).toBeUndefined();
      const colour = e.color!;
      expect([1, 3, 5].every((i) => Math.abs(parseInt(colour.slice(i, i + 2), 16) - parseInt(TEAL.slice(i, i + 2), 16)) <= 40), colour).toBe(true);
    }
  });

  test('lettering goes to the box, the boundary title and the line it belongs to', () => {
    const picture = drawing();
    const raster = flatten(picture);
    const { structure, diagram, paths, nodes, node, named } = found();
    const paras = findParagraphs(raster, structure.flat!.lettering, structure.flat!.rects);
    const rows = paras.flatMap((p) => p.rows);
    const text = (x: number, y: number) =>
      y < 50 ? 'Alpha layer' : y > 330 && x > 400 ? 'Loose note' : y > 130 && y < 150 ? 'sends the' : y > 150 && y < 175 ? 'daily batch' : y < 80 ? 'Box one' : 'first line';
    const slots = rows.map((_, i) => ({ y: i * 20, h: 20 }));
    const lines = rows.map((row, i): OcrLine => {
      const at = { text: text(row.x, row.y), x: 0, y: i * 20 + 4, w: 80, h: 12, confidence: 90 };
      return { ...at, block: 1, words: [at] };
    });
    assignFlatText(diagram, nodes!, paths, textFromSheet(paras, slots, lines), 1, '#ffffff');
    expect(node('one').label).toBe('Box one\nfirst line');
    expect(node('top').label).toBe('Alpha layer');
    expect(node('top').style!.labelAlign).toBe('center');
    const captioned = diagram.edges.filter((e) => e.label);
    expect(captioned.map((e) => [named(e.from), named(e.to), e.label])).toEqual([['one', 'inner', 'sends the\ndaily batch']]);
    const loose = diagram.nodes.filter((n) => n.label === 'Loose note');
    expect(loose).toHaveLength(1);
    expect(loose[0].box!.stroke).toBe('none');
    expect(loose[0].parentId).toBe(node('middle').id);
    expect(validateDiagram(JSON.parse(JSON.stringify(diagram))).nodes).toHaveLength(diagram.nodes.length);
  });
});
