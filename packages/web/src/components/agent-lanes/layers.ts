import type { LaneColumn, LaneModelData } from './model';

export const LONG_PAUSE_MS = 5 * 60_000;

export const layerIds = [
  'context',
  'launches',
  'compactions',
  'model-changes',
  'pauses',
  'skills',
] as const;
export type LayerId = (typeof layerIds)[number];
export type Pause = { index: number; duration: number };

export function longPauses(cols: readonly LaneColumn[]): Pause[] {
  return cols.flatMap((col, position) => {
    const previous = cols[position - 1];
    const duration = previous ? col.at - previous.at : 0;
    return duration > LONG_PAUSE_MS ? [{ index: col.index, duration }] : [];
  });
}

function total(model: LaneModelData, count: (col: LaneColumn) => number): number {
  return model.cols.reduce((sum, col) => sum + count(col), 0);
}

function events(model: LaneModelData, kind: LaneColumn['events'][number]['kind']): number {
  return total(model, (col) => col.events.filter((event) => event.kind === kind).length);
}

export const layers: readonly {
  id: LayerId;
  name: string;
  value: (model: LaneModelData) => string;
}[] = [
  {
    id: 'context',
    name: 'Context used',
    value: ({ peakContextPercent: peak }) =>
      peak === null ? 'unknown' : `peak ${Math.round(peak)}%`,
  },
  {
    id: 'launches',
    name: 'Subagent launches',
    value: (model) => String(total(model, (col) => col.marks.subagents)),
  },
  {
    id: 'compactions',
    name: 'Compactions',
    value: (model) => String(events(model, 'compaction')),
  },
  {
    id: 'model-changes',
    name: 'Model changes',
    value: (model) => String(events(model, 'model-change')),
  },
  {
    id: 'pauses',
    name: 'Pauses over 5 minutes',
    value: (model) => String(longPauses(model.cols).length),
  },
  {
    id: 'skills',
    name: 'Skills',
    value: (model) => String(total(model, (col) => col.marks.skills)),
  },
];
