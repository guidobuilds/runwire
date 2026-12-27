import { expect, it } from 'vitest';
import type { LaneColumn, LaneModelData } from '../model';
import { axisTicks, contextScale, pauseNotes, placeAxisNotes, prepareOverview } from './axis';

it('derives adaptive one-based ticks', () => {
  expect(axisTicks({ start: 0, span: 100 }, 500).map(({ index, label }) => [index, label])).toEqual(
    [
      [0, '1'],
      [20, '21'],
      [40, '41'],
      [60, '61'],
      [80, '81'],
    ],
  );
});

it('labels only pauses strictly over five minutes', () => {
  const cols = [0, 300_000, 600_001, 6_000_001].map((at, index) => ({ at, index })) as LaneColumn[];
  expect(pauseNotes(cols)).toEqual([
    { index: 2, label: '// 5m pause' },
    { index: 3, label: '// 1h 30m pause' },
  ]);
});

it('keeps axis notes apart and inside the plot', () => {
  const place = (indexes: number[], offset = 0) =>
    placeAxisNotes(
      indexes.map((index) => ({ index, label: '1h' })),
      (index) => index + offset,
      () => 50,
      140,
    ).map(({ index, x }) => [index, x]);
  expect(place([0, 30, 58])).toEqual([
    [0, 0],
    [58, 58],
  ]);
  expect(place([0, 130])).toEqual([
    [0, 0],
    [130, 90],
  ]);
  expect(place([0, 90], -200)).toEqual([]);
});

it('fits the context scale to the peak, except when the threshold is on', () => {
  expect([null, 5, 17, 23, 45, 63, 90].map((peak) => contextScale(peak, false))).toEqual([
    100, 20, 40, 40, 60, 80, 100,
  ]);
  expect(contextScale(5, true)).toBe(100);
});

it('precomputes peak context per CSS pixel, including unknown and empty context', () => {
  const model = {
    callCount: 100,
    cols: [0, 1, 49, 99].map((index, i) => ({ index, contextPercent: [12, 92, null, 30][i] })),
  } as LaneModelData;
  expect(prepareOverview(model, 2)).toEqual([92, 30]);
  expect(prepareOverview(model, 0)).toEqual([]);
  expect(prepareOverview({ ...model, callCount: 0, cols: [] }, 2)).toEqual([0, 0]);
});
