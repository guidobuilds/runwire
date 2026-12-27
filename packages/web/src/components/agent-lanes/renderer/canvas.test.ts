import { expect, it } from 'vitest';
import type { LaneColumn } from '../model';
import { truncateLabel, visibleColumns } from './canvas';

it('bounds truncation by characters even when an ellipsis never fits', () => {
  let calls = 0;
  const never = () => {
    calls++;
    return 100;
  };
  expect(truncateLabel('agent name', 1, never)).toBe('');
  expect(calls).toBeLessThanOrEqual(11);
  expect(truncateLabel('abc', 3, (text) => text.length)).toBe('abc');
  expect(truncateLabel('abcdef', 4, (text) => text.length)).toBe('abc…');
});

it('searches ordered columns with inclusive lower and exclusive upper bounds', () => {
  const cols = [1, 5, 9, 20].map((index) => ({ index })) as LaneColumn[];
  expect(visibleColumns(cols, 5, 20).map((c) => c.index)).toEqual([5, 9]);
  expect(visibleColumns(cols, 21, 25)).toEqual([]);
  expect(visibleColumns([], 0, 1)).toEqual([]);
});
