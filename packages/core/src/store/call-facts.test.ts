import { describe, expect, test } from 'bun:test';
import { type CallFactRow, createCacheBreakDetector, reportedCost } from './call-facts';

function call(cached: number, fresh: number, overrides: Partial<CallFactRow> = {}): CallFactRow {
  return {
    uncached_input: fresh,
    cached_input: cached,
    cache_write: 0,
    output: 10,
    at: '2026-01-01T00:00:00Z',
    model: 'model-a',
    ...overrides,
  };
}

function detect(...rows: (CallFactRow | 'compaction')[]) {
  const detector = createCacheBreakDetector();
  return rows.map((row) => (row === 'compaction' ? detector.compaction() : detector.call(row)));
}

describe('cache breaks', () => {
  test('reports reread tokens, the pause and whether the model changed', () => {
    const result = detect(
      call(90_000, 10_000),
      call(10_000, 95_000, { at: '2026-01-01T00:22:00Z', model: 'model-b' }),
    );
    expect(result).toEqual([
      null,
      { rereadTokens: 90_000, pauseMs: 22 * 60_000, modelChanged: true },
    ]);
  });

  test('an unknown timestamp leaves the pause unknown', () => {
    expect(detect(call(90_000, 10_000), call(0, 100_000, { at: null }))[1]).toMatchObject({
      pauseMs: null,
    });
  });

  test.each([
    ['small previous prompt', call(18_000, 1_999), call(0, 20_000)],
    ['no working cache to lose', call(49_999, 50_001), call(0, 100_000)],
    ['a much smaller prompt', call(90_000, 10_000), call(0, 79_999)],
    ['half of the previous prompt came from cache', call(90_000, 10_000), call(50_000, 50_000)],
  ])('is not a break: %s', (_, previous, current) => {
    expect(detect(previous, current)[1]).toBeNull();
  });

  test('thresholds are inclusive on the side of a break', () => {
    expect(detect(call(10_000, 10_000), call(0, 16_000))[1]).not.toBeNull();
  });

  test('a compaction is never also a break', () => {
    expect(detect(call(90_000, 10_000), 'compaction', call(0, 95_000))[2]).toBeNull();
  });

  test('calls that report no prompt are skipped, not compared', () => {
    expect(detect(call(90_000, 10_000), call(0, 0), call(0, 95_000))[2]).not.toBeNull();
  });
});

test('a stored zero cost with output is not reported', () => {
  expect(reportedCost(0, 10)).toBeNull();
  expect(reportedCost(0, 0)).toBe(0);
  expect(reportedCost(null, 10)).toBeNull();
  expect(reportedCost(0.2, 10)).toBe(0.2);
});
