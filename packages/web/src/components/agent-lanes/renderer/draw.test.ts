import type { LanesResponse } from '@runwire/core';
import { expect, it, vi } from 'vitest';
import type { Finding } from '../findings';
import long from '../fixtures/long.json';
import { buildModel } from '../model';
import { lanesModel, type TestCall } from '../test-lanes';
import { prepareOverview } from './axis';
import { type DrawOptions, drawFrame } from './draw';
import { LABEL_WIDTH } from './layout';
import { type LaneTheme, laneTokens } from './theme';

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
    'arc',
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

function draw(
  calls: TestCall[],
  span: number,
  { turns = [], ...options }: DrawOptions & { turns?: number[] } = {},
) {
  const recording = recordingContext();
  const model = lanesModel([{ id: 'root', calls }], turns);
  const zones = drawFrame(
    recording.ctx,
    model,
    { width: 900, height: 0, view: { start: 0, span }, scrollY: 0 },
    options,
    theme,
  );
  const area = zones.lanesArea;
  return {
    ...recording,
    zones,
    labels: recording.texts().map(([text]) => text),
    lane: recording.fills.filter(({ rect: [x = 0, y = 0] }) => {
      return x >= area.x - 2 && y >= area.y && y < area.y + area.height;
    }),
  };
}
const BREAK = { rereadTokens: 68_000, pauseMs: null, modelChanged: false };
const kept = (minute: number, promptInput = 40_000): TestCall => ({
  minute,
  promptInput,
  cachedInput: promptInput - 1_000,
});

it('writes the action, new input and cached share inside a wide call', () => {
  const { labels } = draw(
    [
      { ...kept(0), kind: 'look', tools: 2 },
      { ...kept(1, 41_000), kind: 'exec' },
    ],
    6,
  );
  expect(labels).toEqual(
    expect.arrayContaining(['Read ×2', 'Exec', '1k uncached', '1k new', '98% cached']),
  );
});

it('names re-read input and missing data instead of new input', () => {
  const { labels } = draw(
    [
      kept(0),
      { minute: 1, promptInput: 69_000, cacheBreak: BREAK },
      { minute: 2, promptInput: null },
    ],
    6,
  );
  expect(labels).toEqual(expect.arrayContaining(['68k re-read', '0% cached', 'Not reported']));
});

it.each([6, 60, 1200])('cuts the lane at a cache break when %s calls are visible', (span) => {
  const calls = Array.from({ length: Math.max(6, span) }, (_, minute) => kept(minute));
  const broken = calls.map((call, index) => (index === 2 ? { ...call, cacheBreak: BREAK } : call));
  const cuts = (list: TestCall[]) => {
    const { lane, zones } = draw(list, span);
    return lane.filter(
      ({ style, rect }) => style === '--lane-cache-break' && rect[3] === zones.laneHeight - 3,
    );
  };
  expect(cuts(calls)).toHaveLength(0);
  expect(cuts(broken)).toHaveLength(1);
});

it('draws the cache line only where the cache was kept and a ring where it starts', () => {
  const { ctx, lane } = draw([{ minute: 0, promptInput: 30_000 }, kept(1), kept(2)], 20);
  expect(lane.filter(({ style }) => style === '--lane-cache-kept')).toHaveLength(2);
  expect(lane.filter(({ style }) => style === '--lane-fresh')).toHaveLength(3);
  expect(ctx.arc).toHaveBeenCalledTimes(1);
});

it('never invents a cache track for an unreported prompt', () => {
  const { ctx, lane } = draw([{ minute: 0, promptInput: null }], 20);
  expect(lane.some(({ style }) => style === '--lane-cache-kept' || style === '--lane-fresh')).toBe(
    false,
  );
  expect(ctx.setLineDash).toHaveBeenCalledWith([1.5, 2.5]);
});

it('labels each lane with its breaks, tier, calls and model', () => {
  const calls = Array.from({ length: 6 }, (_, minute) => kept(minute));
  const { labels } = draw(
    calls.map((call, index) => (index === 3 ? { ...call, model: 1, cacheBreak: BREAK } : call)),
    12,
  );
  expect(labels).toEqual(expect.arrayContaining(['main', '1', 'High → Low', '6 calls']));
  expect(draw([{ minute: 0, model: 2 }], 12).labels).toEqual(
    expect.arrayContaining(['Tier unknown', '1 call']),
  );
});

it('sums the hidden breaks on a collapsed parent', () => {
  const { ctx, texts } = recordingContext();
  const model = lanesModel([
    { id: 'root', calls: [kept(0)] },
    { id: 'child', parentId: 'root', calls: [kept(1), { ...kept(2), cacheBreak: BREAK }] },
  ]);
  drawFrame(
    ctx,
    model,
    { width: 900, height: 0, view: { start: 0, span: 12 }, scrollY: 0 },
    { collapsed: new Set(['root']) },
    theme,
  );
  const labels = texts().filter(([, x]) => x < LABEL_WIDTH);
  expect(labels.map(([text]) => text)).toEqual(expect.arrayContaining(['main', '1', '+1 hidden']));
});

it('marks turns across the lanes and leaves them out of a one-turn session', () => {
  const calls = [kept(0), kept(5), { ...kept(9), cacheBreak: BREAK }, kept(10)];
  const { labels, lane, zones } = draw(calls, 6, { turns: [1, 3] });
  expect(labels).toEqual(expect.arrayContaining(['Turn', '1', '2', '2 calls']));
  expect(
    lane.filter(
      ({ style, rect }) => style === '--lane-muted' && rect[3] === zones.lanesArea.height,
    ),
  ).toHaveLength(1);
  const single = draw(calls, 6, { turns: [1] });
  expect(single.labels).not.toContain('Turn');
  expect(single.zones.turns).toBeNull();
});

it('dims everything around the focused finding', () => {
  const finding: Finding = { agentId: 'root', from: 1, to: 1, text: '' };
  const calls = [kept(0), kept(1), kept(2)];
  const washes = (focusedFinding: Finding | null) =>
    draw(calls, 12, { focusedFinding }).lane.filter(({ style }) => style === '--lane-background')
      .length;
  expect(washes(finding)).toBeGreaterThan(washes(null));
});

it('hides layers that are switched off', () => {
  const calls = [
    kept(0),
    {
      ...kept(30),
      events: [{ kind: 'compaction' as const, trigger: null, preTokens: null, postTokens: null }],
    },
  ];
  expect(draw(calls, 12).labels).toContain('// 30m pause');
  expect(draw(calls, 12, { layers: [] }).labels).not.toContain('// 30m pause');
  const strokes = (options: DrawOptions) =>
    vi.mocked(draw(calls, 12, options).ctx.stroke).mock.calls.length;
  expect(strokes({ layers: ['compactions'] })).toBe(strokes({ layers: [] }) + 2);
});

it('draws pane labels, the whole-session strip and the context threshold', () => {
  const model = buildModel(long as LanesResponse);
  const { ctx, texts } = recordingContext();
  const render = (threshold: number | null) =>
    drawFrame(
      ctx,
      model,
      { width: 900, height: 600, view: { start: 0, span: model.callCount }, scrollY: 0 },
      { selectedAgentId: 'main', overview: prepareOverview(model, 700), threshold },
      theme,
    );
  render(null);
  const labels = texts().map(([text]) => text);
  expect(labels).toEqual(
    expect.arrayContaining([
      'Model call',
      'Context used',
      'Whole session',
      `peak ${Math.round(model.peakContextPercent ?? 0)}%`,
      'main highlighted',
      '1,192 calls',
    ]),
  );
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
