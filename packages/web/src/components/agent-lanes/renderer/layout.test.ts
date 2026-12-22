import { describe, expect, it } from 'vitest';
import type { LaneModelData } from '../model';
import { fitView } from '../viewport';
import { layout } from './layout';

function sampleModel(count = 18): LaneModelData {
  const agents = Array.from({ length: count }, (_, i) => ({
    id: `a${i}`,
    parentId: i ? 'a0' : null,
    depth: i ? 1 : 0,
    agentType: 'agent',
    label: i ? `agent #${i}` : 'main',
    detail: 'agent · 0 calls',
    spawnCallId: null,
    primaryModel: null,
    largestPrompt: null,
    cols: [],
  }));
  return {
    sessionId: 'test',
    agents,
    cols: [],
    byId: new Map(agents.map((a) => [a.id, a])),
    children: new Map(),
    callCount: 100,
    excludedNullAtCount: 0,
    peakContextPercent: null,
  };
}

describe('layout', () => {
  it('keeps fixed zones, caps inline lanes, and synchronizes labels with lane scroll', () => {
    const result = layout(800, 0, fitView(100), 45, sampleModel());
    expect(result.laneHeight).toBe(30);
    expect(result.labels).toEqual({ x: 0, y: 26, width: 168, height: 320 });
    expect(result.axis).toEqual({ x: 168, y: 0, width: 620, height: 26 });
    expect(result.context).toEqual({ x: 168, y: 346, width: 620, height: 92 });
    expect(result.navigator).toEqual({ x: 168, y: 438, width: 620, height: 30 });
    expect(result.scrollbar).toEqual({ x: 788, y: 26, width: 12, height: 320 });
    expect(result.lanes[0]?.y).toBe(-19);
    expect(result.lanes[1]?.y).toBe(11);
    expect(result.scrollY).toBe(45);
    expect(result.maxScrollY).toBe(220);
    expect(result.height).toBe(468);
  });

  it('keeps the plot width whether or not the lanes scroll', () => {
    const few = layout(800, 0, fitView(100), 0, sampleModel(2));
    const many = layout(800, 0, fitView(100), 0, sampleModel(18));
    expect(few.scrollbar).toBeNull();
    expect(many.scrollbar).not.toBeNull();
    expect(few.axis.width).toBe(many.axis.width);
  });

  it('grows lanes with zoom until the inline area is full, then scrolls', () => {
    const close = { start: 0, span: 6 };
    const single = layout(800, 0, close, 0, sampleModel(1));
    expect(single.laneHeight).toBe(95);
    expect(single.lanesArea.height).toBe(95);
    expect(single.scrollbar).toBeNull();
    const several = layout(800, 0, close, 0, sampleModel(5));
    expect(several.lanesArea.height).toBe(320);
    expect(several.maxScrollY).toBe(5 * 95 - 320);
    expect(several.context.y).toBe(346);
  });

  it('shares fullscreen height between lanes and gives the leftover to the context chart', () => {
    const many = layout(800, 800, fitView(100), 999, sampleModel(), { fullscreen: true });
    expect(many.laneHeight).toBe(36);
    expect(many.lanesArea.height).toBe(648);
    expect(many.context.height).toBe(96);
    expect(many.height).toBe(800);
    expect(many.scrollbar).toBeNull();
    expect(many.scrollY).toBe(0);
    const few = layout(800, 800, fitView(100), 0, sampleModel(2), { fullscreen: true });
    expect(few.laneHeight).toBe(96);
    expect(few.context.height).toBe(92 + 652 - 192);
    expect(few.contextLabels.height).toBe(few.context.height);
    expect(few.navigator.y + few.navigator.height).toBe(800);
    const crowded = layout(800, 800, fitView(100), 999, sampleModel(40), { fullscreen: true });
    expect(crowded.laneHeight).toBe(30);
    expect(crowded.scrollY).toBe(40 * 30 - 652);
  });

  it('hides descendants of collapsed lanes and handles tiny sizes', () => {
    const collapsed = layout(800, 0, fitView(100), 50, sampleModel(), {
      collapsed: new Set(['a0']),
    });
    expect(collapsed.lanes).toHaveLength(1);
    expect(collapsed.lanes[0]?.hidden).toBe(17);
    expect(collapsed.scrollY).toBe(0);
    const small = layout(100, 100, fitView(0), -10, sampleModel(), { fullscreen: true });
    expect(small.lanesArea.width).toBe(0);
    expect(small.lanesArea.height).toBe(0);
    expect(small.scrollY).toBe(0);
  });
});
