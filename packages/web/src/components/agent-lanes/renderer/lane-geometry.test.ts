import { describe, expect, it } from 'vitest';
import { freshBarHeight, laneGeometry, laneHeightAt, showsCallText } from './lane-geometry';

describe('laneHeightAt', () => {
  it.each([
    [2, 38],
    [16, 38],
    [40, 56],
    [72, 80],
    [94, 96],
    [500, 96],
  ])('at %s pixels per call is %s pixels', (pixels, height) => {
    expect(laneHeightAt(pixels)).toBe(height);
  });

  it('honours a taller minimum without exceeding the maximum', () => {
    expect(laneHeightAt(2, 52)).toBe(52);
    expect(laneHeightAt(2, 300)).toBe(96);
    expect(laneHeightAt(2, 10)).toBe(38);
  });
});

it.each([
  [83, 100, false],
  [84, 71, false],
  [84, 72, true],
])('at height %s and %s pixels per call shows text: %s', (height, pixels, shown) => {
  expect(showsCallText(height, pixels)).toBe(shown);
});

it.each([38, 60, 96])('stacks events, block and cache track without overlaps at %s', (height) => {
  const geometry = laneGeometry(height);
  expect(geometry.blockTop).toBeGreaterThanOrEqual(10);
  expect(geometry.blockBottom).toBeGreaterThan(geometry.blockTop);
  expect(geometry.trackTop).toBeGreaterThan(geometry.blockBottom);
  expect(geometry.trackTop + geometry.trackHeight).toBeLessThan(geometry.bottomLine);
});

it('grows fresh bars logarithmically between one pixel and the whole track', () => {
  expect(freshBarHeight(0, 10)).toBe(1);
  expect(freshBarHeight(5_000, 10)).toBeCloseTo(3.03, 1);
  expect(freshBarHeight(50_000, 10)).toBeCloseTo(6.06, 1);
  expect(freshBarHeight(10_000_000, 10)).toBe(10);
});
