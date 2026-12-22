import type { LanesResponse } from '@runwire/core';
import { expect, it, vi } from 'vitest';
import long from '../fixtures/long.json';
import { buildModel, type LaneColumn, type LaneModelData } from '../model';
import { lanesModel } from '../test-lanes';
import {
  axisNotes,
  axisTicks,
  compactionPositions,
  contextScale,
  drawFrame,
  idleCuts,
  placeAxisNotes,
  prepareOverview,
  truncateLabel,
  visibleColumns,
} from './draw';
import { type LaneTheme, laneTokens } from './theme';

it('bounds truncation by characters even when an ellipsis never fits', () => {
  let calls = 0;
  expect(
    truncateLabel('agent name', 1, () => {
      calls++;
      return 100;
    }),
  ).toBe('');
  expect(calls).toBeLessThanOrEqual(11);
  expect(truncateLabel('abc', 3, (text) => text.length)).toBe('abc');
  expect(truncateLabel('abcdef', 4, (text) => text.length)).toBe('abc…');
});

it('derives adaptive one-based ticks and strict thirty-minute idle cuts without width', () => {
  expect(axisTicks({ start: 0, span: 100 }, 500)).toEqual([
    { index: 0, label: '1' },
    { index: 20, label: '21' },
    { index: 40, label: '41' },
    { index: 60, label: '61' },
    { index: 80, label: '81' },
  ]);
  const cols = [0, 1800000, 7200000].map((at, index) => ({ at, index })) as LaneColumn[];
  expect(idleCuts(cols)).toEqual([{ index: 2, duration: 5400000, label: '1h 30m' }]);
});

it('binary searches ordered lane columns with inclusive lower and exclusive upper bounds', () => {
  const cols = [1, 5, 9, 20].map((index) => ({ index })) as LaneColumn[];
  expect(visibleColumns(cols, 5, 20).map((c) => c.index)).toEqual([5, 9]);
  expect(visibleColumns(cols, 21, 25)).toEqual([]);
  expect(visibleColumns([], 0, 1)).toEqual([]);
});

it('precomputes peak context per CSS pixel, not density, including unknown and empty context', () => {
  const model = {
    callCount: 100,
    cols: [0, 1, 49, 99].map((index, i) => ({
      index,
      contextPercent: [12, 92, null, 30][i],
    })),
  } as LaneModelData;
  expect(prepareOverview(model, 2)).toEqual([92, 30]);
  expect(prepareOverview(model, 0)).toEqual([]);
  expect(prepareOverview({ ...model, callCount: 0, cols: [] }, 2)).toEqual([0, 0]);
});

it('places all eight Pi compactions at the context drop call centers independently of buckets', () => {
  const model = buildModel(long as LanesResponse);
  const view = { start: 0, span: model.callCount };
  const positions = compactionPositions(model, view, model.callCount * 2);
  expect(positions).toHaveLength(8);
  for (const { index, x } of positions) {
    const current = model.cols[index];
    const previous = model.cols[index - 1];
    expect(current?.events.some((event) => event.kind === 'compaction')).toBe(true);
    expect(current?.contextPercent ?? Infinity).toBeLessThan(previous?.contextPercent ?? 0);
    expect(x).toBe(index * 2 + 1);
  }
  const first = model.cols[0];
  if (!first) throw new Error('fixture requires calls');
  const after = {
    ...model,
    cols: [
      {
        ...first,
        events: [
          {
            kind: 'compaction' as const,
            preTokens: 100,
            postTokens: 10,
            trigger: null,
            after: true as const,
          },
        ],
      },
    ],
  };
  expect(compactionPositions(after, { start: 0, span: 12 }, 120)).toEqual([{ index: 1, x: 10 }]);
});

it('keeps axis notes apart, inside the plot, and lets cache breaks win the space', () => {
  const note = (index: number, cacheBreak = false) => ({ index, label: '1h', cacheBreak });
  const place = (notes: ReturnType<typeof note>[], offset = 0) =>
    placeAxisNotes(
      notes,
      (index) => index + offset,
      () => 50,
      140,
    ).map(({ index, x }) => [index, x]);
  expect(place([note(0), note(30), note(58)])).toEqual([
    [0, 0],
    [58, 58],
  ]);
  expect(place([note(0), note(130)])).toEqual([
    [0, 0],
    [130, 90],
  ]);
  expect(place([note(0), note(30, true)])).toEqual([[30, 30]]);
  expect(place([note(0), note(90)], -200)).toEqual([]);
});

it('labels the pause before a cache break instead of the idle cut', () => {
  const model = lanesModel([
    {
      id: 'root',
      calls: [
        { minute: 0 },
        { minute: 60 },
        {
          minute: 120,
          cacheBreak: { rereadTokens: 50_000, pauseMs: 3_600_000, modelChanged: false },
        },
        { minute: 121, cacheBreak: { rereadTokens: 50_000, pauseMs: 9_000, modelChanged: false } },
      ],
    },
  ]);
  expect(axisNotes(model.cols, true)).toEqual([
    { index: 1, label: '// 1h 0m', cacheBreak: false },
    { index: 2, label: '1h 0m pause', cacheBreak: true },
  ]);
  expect(axisNotes(model.cols, false).map((note) => note.index)).toEqual([2]);
});

it('fits the context scale to the peak, except when the threshold is on', () => {
  expect([null, 5, 17, 23, 45, 63, 90].map((peak) => contextScale(peak, false))).toEqual([
    100, 20, 40, 40, 60, 80, 100,
  ]);
  expect(contextScale(5, true)).toBe(100);
});

function recordingContext() {
  const ctx = {
    canvas: { width: 0, height: 0, style: {} },
    measureText: (text: string) => ({ width: text.length * 6 }),
  } as unknown as CanvasRenderingContext2D;
  const strokes: unknown[] = [];
  const fills: { style: unknown; rect: number[] }[] = [];
  for (const method of [
    'save',
    'restore',
    'beginPath',
    'rect',
    'clip',
    'setTransform',
    'setLineDash',
    'fillText',
    'moveTo',
    'lineTo',
    'arcTo',
    'stroke',
    'closePath',
    'fill',
  ] as const)
    ctx[method] = vi.fn();
  ctx.strokeRect = vi.fn(() => strokes.push(ctx.strokeStyle));
  ctx.fillRect = vi.fn((...rect: number[]) => fills.push({ style: ctx.fillStyle, rect }));
  const texts = () => vi.mocked(ctx.fillText).mock.calls;
  return { ctx, strokes, fills, texts };
}
const theme = Object.fromEntries(laneTokens.map((token) => [token, token])) as LaneTheme;

function drawCalls(calls: Parameters<typeof lanesModel>[0][number]['calls'], span: number) {
  const recording = recordingContext();
  const model = lanesModel([{ id: 'root', calls }]);
  drawFrame(
    recording.ctx,
    model,
    { width: 900, height: 0, view: { start: 0, span }, scrollY: 0 },
    {},
    theme,
  );
  return {
    ...recording,
    labels: recording.texts().map(([text]) => text),
    lane: recording.fills.filter(
      ({ rect }) => (rect[0] ?? 0) >= 168 && (rect[1] ?? 0) > 26 && (rect[1] ?? 0) < 26 + 96,
    ),
  };
}

it('writes the action, prompt and hit rate inside a wide call', () => {
  const { labels, lane } = drawCalls(
    [{ minute: 0, kind: 'look', promptInput: 40_000, cachedInput: 36_000 }],
    6,
  );
  expect(labels).toEqual(expect.arrayContaining(['Read / search', '40k', '90% hit']));
  const cached = lane.find(({ style }) => style === '--lane-cached');
  const fresh = lane.find(({ style }) => style === '--lane-uncached');
  expect((cached?.rect[2] ?? 0) / (fresh?.rect[2] ?? 1)).toBeCloseTo(9, 0);
});

it('draws only the bar at medium zoom and only colour from afar', () => {
  const calls = [{ minute: 0, promptInput: 40_000, cachedInput: 36_000 }];
  const medium = drawCalls(calls, 16);
  expect(medium.labels).not.toContain('90% hit');
  expect(medium.lane.some(({ style }) => style === '--lane-cached')).toBe(true);
  const far = drawCalls(calls, 60);
  expect(far.lane.some(({ style }) => style === '--lane-cached')).toBe(false);
});

it('never invents a bar or a hit rate for an unreported prompt', () => {
  const { labels, lane } = drawCalls([{ minute: 0, promptInput: null }], 6);
  expect(labels.some((label) => label.includes('hit'))).toBe(false);
  expect(lane.some(({ style }) => style === '--lane-cached' || style === '--lane-uncached')).toBe(
    false,
  );
});

it.each([6, 60, 1200])('outlines a cache break when %s calls are visible', (span) => {
  const calls = Array.from({ length: Math.max(6, span) }, (_, minute) => ({ minute }));
  const broken = calls.map((call, index) =>
    index === 2
      ? { ...call, cacheBreak: { rereadTokens: 1, pauseMs: null, modelChanged: false } }
      : call,
  );
  expect(drawCalls(calls, span).strokes).not.toContain('--lane-cache-break');
  expect(drawCalls(broken, span).strokes).toContain('--lane-cache-break');
});

it('counts a single call in the singular', () => {
  const { labels } = drawCalls([{ minute: 0, kind: 'look', promptInput: 40_000 }], 12);
  expect(labels.filter((label) => label === '1 call')).toHaveLength(2);
  expect(labels).not.toContain('1 calls');
});

it('draws pane labels, axis corner, separated notes row, total, and cross-pane compactions', () => {
  const model = buildModel(long as LanesResponse);
  const { ctx, texts } = recordingContext();
  const zones = drawFrame(
    ctx,
    model,
    { width: 900, height: 600, view: { start: 0, span: model.callCount }, scrollY: 0 },
    { selectedAgentId: 'main', overview: prepareOverview(model, 720) },
    theme,
  );
  const labels = texts().map(([text]) => text);
  expect(ctx.fillText).toHaveBeenCalledWith('Model call', 8, 7);
  expect(ctx.fillText).toHaveBeenCalledWith('Context used', 8, zones.context.y + 12);
  expect(labels).toContain(`peak ${Math.round(model.peakContextPercent ?? 0)}%`);
  expect(labels).toContain('main highlighted');
  expect(labels).toContain('1,192 calls');
  const positions = compactionPositions(model, zones.view, zones.axis.width);
  for (const position of positions) {
    expect(ctx.lineTo).toHaveBeenCalledWith(zones.axis.x + position.x, zones.navigator.y);
  }
  expect(ctx.fill).toHaveBeenCalledTimes(8);
  expect(
    texts()
      .filter(([text]) => text.startsWith('// '))
      .every(([, , y]) => y === 20),
  ).toBe(true);
  expect(
    texts()
      .filter(([text]) => /^\d+$/.test(text))
      .some(([, , y]) => y === 7),
  ).toBe(true);
});

function drawSpawn(span: number, { start = 0, height = 0, scrollY = 0 } = {}) {
  const { ctx } = recordingContext();
  const model = lanesModel([
    { id: 'root', calls: [{ minute: 0, spawns: ['near', 'far'] }] },
    { id: 'near', parentId: 'root', calls: [{ minute: 1 }] },
    { id: 'far', parentId: 'root', calls: [{ minute: 2 }] },
  ]);
  const zones = drawFrame(
    ctx,
    model,
    { width: 900, height, view: { start, span }, scrollY },
    { fullscreen: height > 0 },
    theme,
  );
  return { ctx, zones, elbows: vi.mocked(ctx.arcTo).mock.calls };
}

it('branches every subagent off one shared trunk into its first call', () => {
  const { ctx, zones, elbows } = drawSpawn(6);
  const pixels = zones.axis.width / 6;
  expect(elbows).toHaveLength(2);
  expect(new Set(elbows.map(([trunkX]) => trunkX)).size).toBe(1);
  elbows.forEach(([trunkX, branchY, endX, endY, radius], i) => {
    const child = zones.lanes[i + 1];
    expect(trunkX).toBeCloseTo(zones.axis.x + pixels / 2, -1);
    expect(endX).toBeCloseTo(zones.axis.x + pixels * (i + 1));
    expect(branchY).toBe(endY);
    expect(branchY).toBeGreaterThan(child?.y ?? Infinity);
    expect(branchY).toBeLessThan((child?.y ?? 0) + zones.laneHeight);
    expect(radius).toBe(10);
    expect(ctx.lineTo).toHaveBeenCalledWith(endX, endY);
  });
});

it('shrinks the elbow to fit when calls are packed together', () => {
  for (const [trunkX, , endX, , radius] of drawSpawn(1200).elbows) {
    expect(radius).toBeGreaterThanOrEqual(0);
    expect(radius).toBeLessThanOrEqual(Math.abs(endX - trunkX));
  }
});

it('keeps the branches when the spawning call is scrolled off to the left', () => {
  const { zones, elbows } = drawSpawn(2, { start: 1 });
  expect(elbows).toHaveLength(2);
  for (const [trunkX] of elbows) expect(trunkX).toBeLessThan(zones.axis.x);
});

it('keeps the branches when the parent lane is scrolled off the top', () => {
  const { zones, elbows } = drawSpawn(3, { height: 240, scrollY: 96 });
  const parent = zones.lanes[0];
  expect((parent?.y ?? 0) + zones.laneHeight).toBeLessThanOrEqual(zones.lanesArea.y);
  expect(elbows).toHaveLength(2);
});
