import { describe, expect, it } from 'vitest';
import { laneDetail, laneGeometry, laneHeightAt } from './lane-geometry';

describe('laneHeightAt', () => {
  it.each([
    [2, 30],
    [16, 30],
    [40, 48],
    [72, 72],
    [104, 96],
    [500, 96],
  ])('at %s pixels per call is %s pixels', (pixels, height) => {
    expect(laneHeightAt(pixels)).toBe(height);
  });

  it('honours a taller minimum without exceeding the maximum', () => {
    expect(laneHeightAt(2, 52)).toBe(52);
    expect(laneHeightAt(2, 300)).toBe(96);
    expect(laneHeightAt(2, 10)).toBe(30);
  });
});

describe('laneDetail', () => {
  it.each([
    [30, 10, 'color'],
    [43, 40, 'color'],
    [44, 40, 'bar'],
    [80, 71, 'bar'],
    [80, 72, 'text'],
    [96, 2.9, 'color'],
  ])('at height %s and %s pixels per call shows %s', (height, pixels, detail) => {
    expect(laneDetail(height, pixels)).toBe(detail);
  });
});

it('stacks header, texts, bar and tier inside the lane without overlaps', () => {
  const geometry = laneGeometry(80);
  expect(geometry.blockTop + geometry.headerHeight).toBeLessThan(geometry.promptY);
  expect(geometry.promptY).toBeLessThan(geometry.hitRateY);
  expect(geometry.hitRateY).toBeLessThan(geometry.barTop);
  expect(geometry.barTop + geometry.barHeight).toBe(geometry.tierTop);
  expect(geometry.tierTop + geometry.tierHeight).toBeLessThan(geometry.bottomLine);
});
