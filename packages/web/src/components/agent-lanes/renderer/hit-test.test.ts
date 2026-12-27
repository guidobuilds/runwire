import { expect, it } from 'vitest';
import type { LaneModelData } from '../model';
import { hitTest } from './hit-test';
import { layout } from './layout';

it('maps fixed zones and scrolled lanes to global columns using half-open bounds', () => {
  const model = {
    turns: [],
    agents: Array.from({ length: 18 }, (_, i) => ({ id: `a${i}`, depth: 0, cols: [] })),
  } as unknown as LaneModelData;
  const zones = layout(800, 0, { start: 20, span: 100 }, 38, model);
  expect(hitTest(20, 30, zones)).toEqual({ zone: 'label', lane: 'a1', column: null });
  expect(hitTest(238, 30, zones)).toEqual({ zone: 'lane', lane: 'a1', column: 30 });
  expect(hitTest(176, 0, zones)).toEqual({ zone: 'axis', lane: null, column: 20 });
  expect(hitTest(176, 346, zones)).toEqual({ zone: 'context', lane: null, column: 20 });
  expect(hitTest(478, 438, zones)).toEqual({ zone: 'navigator', lane: null, column: null });
  expect(hitTest(790, 30, zones)).toEqual({ zone: 'scrollbar', lane: null, column: null });
  expect(hitTest(800, 30, zones)).toEqual({ zone: 'outside', lane: null, column: null });
  expect(hitTest(-1, 30, zones).zone).toBe('outside');
  expect(hitTest(8, 360, zones)).toEqual({ zone: 'context', lane: null, column: null });
});

it('separates the turn row from the axis below it', () => {
  const model = {
    turns: [{}, {}],
    agents: [{ id: 'a0', depth: 0, cols: [] }],
  } as unknown as LaneModelData;
  const zones = layout(800, 0, { start: 0, span: 100 }, 0, model);
  expect(hitTest(200, 10, zones).zone).toBe('turns');
  expect(hitTest(200, 30, zones).zone).toBe('axis');
  expect(hitTest(200, 60, zones)).toMatchObject({ zone: 'lane', lane: 'a0' });
});

it('resolves lanes at the height the zoom level gives them', () => {
  const model = {
    turns: [],
    agents: Array.from({ length: 3 }, (_, i) => ({ id: `a${i}`, depth: 0, cols: [] })),
  } as unknown as LaneModelData;
  const zones = layout(800, 0, { start: 0, span: 6 }, 0, model);
  expect(zones.laneHeight).toBe(96);
  expect(hitTest(200, 26 + 95, zones).lane).toBe('a0');
  expect(hitTest(200, 26 + 96, zones).lane).toBe('a1');
});
