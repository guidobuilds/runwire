import { expect, test } from 'bun:test';
import { readCacheBreaks } from './call-facts';
import { readProfileMergedEvents } from './profile-events';
import { readProfileLanes } from './profile-lanes';
import { readProfileSignals } from './profile-signals';
import { openStore } from './store';

test('signals, lanes and events report the same cache breaks, per session', () => {
  const { db } = openStore(':memory:');
  db.run("INSERT INTO harnesses VALUES ('h', 'Harness', '1', '[]', NULL)");
  for (const [id, parent] of [
    ['root', null],
    ['child', 'root'],
  ] as const) {
    db.run("INSERT INTO sessions (id, harness_id, parent_id, source_path) VALUES (?, 'h', ?, ?)", [
      id,
      parent,
      id,
    ]);
  }
  const call = (session: string, seq: number, cached: number, uncached: number) =>
    db.run(
      `INSERT INTO steps (session_id, seq, kind, at, cached_input, uncached_input, output)
       VALUES (?, ?, 'call', ?, ?, ?, 1)`,
      [session, seq, new Date(Date.UTC(2026, 0, 1, 0, seq)).toISOString(), cached, uncached],
    );
  call('root', 0, 90_000, 10_000);
  call('child', 1, 0, 95_000);
  call('root', 2, 5_000, 100_000);

  const breaks = [
    {
      sessionId: 'root',
      seq: 2,
      rereadTokens: 95_000,
      pauseMs: 120_000,
      modelChanged: false,
    },
  ];
  expect(readCacheBreaks(db, 'root', 'tree')).toEqual(breaks);
  expect(readProfileSignals(db, 'root')?.cacheBreaks).toEqual(breaks);
  const lanes = readProfileLanes(db, 'root', { scope: 'tree' });
  expect(lanes?.agents.map((agent) => agent.calls.cacheBreak)).toEqual([
    [null, { rereadTokens: 95_000, pauseMs: 120_000, modelChanged: false }],
    [null],
  ]);
  const events = readProfileMergedEvents(db, 'root')?.items ?? [];
  expect(events.map((event) => event.kind === 'call' && event.cacheBreak)).toEqual([
    false,
    false,
    true,
  ]);
  expect(events[2]).toMatchObject({
    inputTokens: 105_000,
    cachedInputTokens: 5_000,
    outputTokens: 1,
  });
  db.close();
});
