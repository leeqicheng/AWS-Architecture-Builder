/**
 * How a connection looks: colour, thickness and dash. Every field is optional and left out when it is
 * the default, so diagrams saved before there were styles keep the same content (and signature).
 * Pure module (no DOM).
 */
import type { Arrowheads, DiagramEdge } from './model.ts';

export const LINE_COLOR = '#545B64';
/** Thickness of a line that has none set. */
export const LINE_WIDTH = 1.6;
/** Thicknesses offered in the panel. */
export const LINE_WIDTHS: readonly number[] = [0.5, 1, 1.5, 2, 3, 4, 5, 6];
/** Colours offered in the panel: those the boundaries and steps already use. */
export const LINE_SWATCHES: ReadonlyArray<[string, string]> = [
  ['#232F3E', 'Dark'], ['#7D8998', 'Grey'], ['#D13212', 'Red'], ['#ED7100', 'Orange'], ['#7AA116', 'Green'],
  ['#00A4A6', 'Teal'], ['#0972D3', 'Blue'], ['#8C4FFF', 'Purple'], ['#E7157B', 'Pink'], ['#000000', 'Black'],
];

export type Dash = 'solid' | 'dashed' | 'dotted';

/** A colour as `#RRGGBB`, or nothing if it is not one. */
export function lineColor(v: unknown): string | undefined {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toUpperCase() : undefined;
}

/** A thickness in steps of 0.5 from 0.5 to 6, or nothing if it is the default or out of range. */
export function lineWidth(v: unknown): number | undefined {
  if (typeof v !== 'number' || !(v >= 0.5 && v <= 6) || v === LINE_WIDTH) return undefined;
  return Math.round(v * 2) / 2;
}

/** The nearest thickness that can be stored, for widths measured in other files and in pictures. */
export const clampWidth = (v: number): number => Math.round(Math.min(6, Math.max(0.5, v)) * 2) / 2;

export const dashOfLine = (e: DiagramEdge): Dash => (e.dash === 'dotted' ? 'dotted' : e.dashed ? 'dashed' : 'solid');

/** Dotted lines are also marked `dashed`, so versions that know nothing of dots still show them broken. */
export function setDash(e: DiagramEdge, dash: Dash): void {
  delete e.dashed;
  delete e.dash;
  if (dash !== 'solid') e.dashed = true;
  if (dash === 'dotted') e.dash = 'dotted';
}

export function setColor(e: DiagramEdge, color: string | undefined): void {
  const c = lineColor(color);
  if (c) e.color = c;
  else delete e.color;
}

export function setWidth(e: DiagramEdge, width: number | undefined): void {
  const w = lineWidth(width);
  if (w) e.width = w;
  else delete e.width;
}

export function setArrowheads(e: DiagramEdge, a: Arrowheads): void {
  if (a === 'end') delete e.arrowheads;
  else e.arrowheads = a;
}

/** What a line looks like, apart from where it runs. */
export type LineStyle = Pick<DiagramEdge, 'color' | 'width' | 'dashed' | 'dash' | 'arrowheads'>;

/** The style of a line, or nothing if it is all default. */
export function styleOfLine(e: DiagramEdge): LineStyle | undefined {
  const s: LineStyle = {};
  if (e.color) s.color = e.color;
  if (e.width) s.width = e.width;
  if (e.dashed) s.dashed = true;
  if (e.dash) s.dash = e.dash;
  if (e.arrowheads) s.arrowheads = e.arrowheads;
  return Object.keys(s).length ? s : undefined;
}

/** Whether a line needs more than the plain grey line and its shared arrowhead. */
export const isStyled = (e: DiagramEdge): boolean => !!(e.color || e.width || e.dash === 'dotted');

const n = (v: number) => Math.round(v * 10) / 10;

/** The `stroke-dasharray` of a line: it grows with the thickness, so thick dots still look like dots. */
export function dashArray(dash: Dash, width: number): string {
  if (dash === 'solid') return '';
  if (dash === 'dotted') {
    const dot = Math.max(1.5, width);
    return `${n(dot)} ${n(dot * 1.5)}`;
  }
  const k = Math.max(1, width / LINE_WIDTH);
  return `${n(6 * k)} ${n(4 * k)}`;
}

/** Length (and width) of an arrowhead. At the default thickness it matches the shared marker's 12.8. */
export const headSize = (width: number): number => n(8 + 3 * width);
