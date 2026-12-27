import { longPauses } from '../layers';
import type { LaneColumn, LaneModelData } from '../model';
import { tickStep, type Viewport } from '../viewport';

export type AxisNote = { index: number; label: string };

export function axisTicks(view: Viewport, width: number): { index: number; label: string }[] {
  const step = Math.max(1, tickStep((view.span * 70) / Math.max(1, width)));
  const ticks = [];
  for (
    let index = Math.ceil(view.start / step) * step;
    index < view.start + view.span;
    index += step
  ) {
    ticks.push({ index, label: String(index + 1) });
  }
  return ticks;
}

export function gapLabel(duration: number): string {
  const minutes = Math.floor(duration / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

export function pauseNotes(cols: readonly LaneColumn[]): AxisNote[] {
  return longPauses(cols).map(({ index, duration }) => ({
    index,
    label: `// ${gapLabel(duration)} pause`,
  }));
}

export function placeAxisNotes(
  notes: readonly AxisNote[],
  x: (index: number) => number,
  measure: (label: string) => number,
  width: number,
): (AxisNote & { x: number })[] {
  const placed: (AxisNote & { x: number })[] = [];
  let occupied = -Infinity;
  for (const note of notes) {
    const size = measure(note.label);
    const anchor = x(note.index);
    if (anchor < 0 || anchor > width) continue;
    const left = Math.max(0, Math.min(width - size, anchor));
    if (left < occupied + 8) continue;
    placed.push({ ...note, x: left });
    occupied = left + size;
  }
  return placed;
}

export function contextScale(peakPercent: number | null, thresholdVisible: boolean): number {
  if (thresholdVisible) return 100;
  const target = (peakPercent ?? 100) * 1.2;
  return [20, 40, 60, 80].find((limit) => limit >= target) ?? 100;
}

export function prepareOverview(model: LaneModelData, width: number): number[] {
  const bins = Array.from({ length: Math.max(0, Math.floor(width)) }, () => 0);
  for (const col of model.cols) {
    const index = Math.min(
      bins.length - 1,
      Math.floor((col.index / Math.max(1, model.callCount)) * bins.length),
    );
    if (index >= 0) bins[index] = Math.max(bins[index] ?? 0, col.contextPercent ?? 0);
  }
  return bins;
}
