import type { LaneColumn } from '../model';
import type { Rect } from './layout';

export const CANVAS_FONT = '12px "Geist Variable", sans-serif';
export const CANVAS_FONT_STRONG = '600 12px "Geist Variable", sans-serif';
export const CANVAS_FONT_SMALL = '11px "Geist Variable", sans-serif';

export function truncateLabel(
  text: string,
  width: number,
  measure: (text: string) => number,
): string {
  if (measure(text) <= width) return text;
  for (let length = text.length - 1; length > 0; length--) {
    const candidate = `${text.slice(0, length)}…`;
    if (measure(candidate) <= width) return candidate;
  }
  return '';
}

export function lowerBound(cols: readonly LaneColumn[], index: number): number {
  let low = 0;
  let high = cols.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((cols[mid]?.index ?? Infinity) < index) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function visibleColumns(
  cols: readonly LaneColumn[],
  from: number,
  to: number,
): LaneColumn[] {
  return cols.slice(lowerBound(cols, from), lowerBound(cols, to));
}

export function clip(ctx: CanvasRenderingContext2D, rect: Rect, draw: () => void) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  draw();
  ctx.restore();
}
