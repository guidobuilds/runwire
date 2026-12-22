import type { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import type { SessionLinkEndpoint, SessionLinkRecord } from '../contract/links';
import type { DispatchReceipt, SessionBundle } from '../contract/types';
import { persistBundle, persistInvalidBundle } from './persist';
import { getSession, getSessionsStats, listSessions } from './read';
import { recomputeRollups } from './rollups';
import { migrate } from './schema';
import {
  readLinkCoverage,
  readSessionLinks,
  recordSessionLinks,
  resolveSessionLinks,
} from './session-links';
import { openStore } from './store';

const T0 = '2026-01-01T10:00:00.000Z';

function at(seconds: number): string {
  return new Date(Date.parse(T0) + seconds * 1000).toISOString();
}

function store(): Database {
  const { db } = openStore(':memory:');
  for (const id of ['alpha', 'beta']) {
    db.run(
      'INSERT INTO harnesses (id, display_name, adapter_version, capabilities) VALUES (?, ?, ?, ?)',
      [id, id.toUpperCase(), '1', '[]'],
    );
  }
  return db;
}

function bundle(
  id: string,
  startedAt: string | undefined,
  receipts?: DispatchReceipt[],
): SessionBundle {
  return {
    project: { key: 'p', name: 'Proj', identity: 'cwd' },
    session: {
      id,
      harnessId: id.slice(0, id.indexOf(':')),
      projectKey: 'p',
      depth: 0,
      startedAt,
      costUsd: 1,
      sourcePath: `/fake/${id}`,
      sourceSize: 1,
      sourceMtime: 1,
    },
    steps: [
      { sessionId: id, seq: 0, kind: 'turn' },
      { sessionId: id, seq: 1, kind: 'tool', callId: 'call-1' },
    ],
    diagnostics: [],
    ...(receipts ? { dispatchReceipts: receipts } : {}),
  };
}

function add(db: Database, id: string, startSeconds = -60, receipts?: DispatchReceipt[]): void {
  persistBundle(db, bundle(id, at(startSeconds), receipts), true);
}

function receipt(dispatchId: string, calledSeconds = -1, returnedSeconds = 5): DispatchReceipt {
  return {
    source: 'orca',
    dispatchId,
    callId: 'call-1',
    calledAt: at(calledSeconds),
    returnedAt: at(returnedSeconds),
  };
}

function end(nativeId?: string, extra: SessionLinkEndpoint = {}): SessionLinkEndpoint {
  return { ...(nativeId === undefined ? {} : { nativeId }), ...extra };
}

function link(
  id: string,
  from: SessionLinkEndpoint,
  to: SessionLinkEndpoint,
  extra: Partial<SessionLinkRecord> = {},
): SessionLinkRecord {
  return { id, kind: 'launch', at: T0, dispatchId: id, from, to, ...extra };
}

function record(db: Database, ...links: SessionLinkRecord[]) {
  const result = recordSessionLinks(db, 'orca', links);
  resolveSessionLinks(db);
  return result;
}

type Row = {
  kind: string;
  status: string;
  reason: string | null;
  from_session_id: string | null;
  to_session_id: string | null;
  from_native_id: string | null;
  from_may_have_changed: number;
  from_step_seq: number | null;
};

function row(db: Database, id: string): Row {
  return db.query('SELECT * FROM session_links WHERE id = ?').get(id) as Row;
}

describe('recordSessionLinks', () => {
  test('keeps known native ids across later reads and keeps absent links', () => {
    const db = store();
    record(db, link('d1', end('a'), end('b')), link('d2', end('a'), end('c')));
    record(db, link('d1', end(undefined, { missingReason: 'gone' }), end()));
    expect(row(db, 'd1').from_native_id).toBe('a');
    expect(row(db, 'd2').from_native_id).toBe('a');
    expect(db.query("SELECT to_native_id FROM session_links WHERE id = 'd1'").get()).toEqual({
      to_native_id: 'b',
    });

    record(db, link('d1', end('z', { identityMayHaveChanged: true }), end('b')));
    expect(row(db, 'd1')).toMatchObject({ from_native_id: 'a', from_may_have_changed: 0 });
    record(db, link('d1', end('a', { identityMayHaveChanged: true }), end('b')));
    expect(row(db, 'd1').from_may_have_changed).toBe(0);
    record(db, link('d1', end('z'), end('b')));
    expect(row(db, 'd1').from_native_id).toBe('z');
  });

  test('a kept native id keeps its may-have-changed flag', () => {
    const db = store();
    record(db, link('d1', end('a', { identityMayHaveChanged: true }), end('b')));
    record(db, link('d1', end(), end('b')));
    expect(row(db, 'd1')).toMatchObject({ from_native_id: 'a', from_may_have_changed: 1 });
  });

  test('skips invalid records', () => {
    const db = store();
    const result = record(
      db,
      link('d1', end('a'), end('b')),
      link('has space', end('a'), end('b')),
      link('d2', end('a'), end('b'), { at: 'yesterday' }),
      link('d3', end('x'.repeat(201)), end('b')),
      link('d4', end(undefined, { missingReason: 'free text here' }), end('b')),
      link('d5', end('a'), end('b'), { kind: 'other' as 'launch' }),
    );
    expect(result).toEqual({ recorded: 1, skipped: 5 });
  });
});

describe('resolveSessionLinks', () => {
  test('links, is idempotent, and does not require the receiver to start first', () => {
    const db = store();
    add(db, 'alpha:a');
    add(db, 'beta:b', 5);
    record(db, link('d1', end('a'), end('b')));
    const first = db.query('SELECT * FROM session_links').all();
    expect(row(db, 'd1')).toMatchObject({
      status: 'linked',
      from_session_id: 'alpha:a',
      to_session_id: 'beta:b',
    });
    resolveSessionLinks(db);
    expect(db.query('SELECT * FROM session_links').all()).toEqual(first);
  });

  test('a child imported before its parent is pending, then linked', () => {
    const db = store();
    add(db, 'beta:b', 5);
    record(db, link('d1', end('a'), end('b')));
    expect(row(db, 'd1')).toMatchObject({
      status: 'pending',
      reason: 'sender-not-imported',
      from_session_id: null,
      to_session_id: 'beta:b',
    });
    add(db, 'alpha:a');
    resolveSessionLinks(db);
    expect(row(db, 'd1').status).toBe('linked');
  });

  test('a deleted session goes back to pending and relinks', () => {
    const db = store();
    add(db, 'alpha:a');
    add(db, 'beta:b', 5);
    record(db, link('d1', end('a'), end('b')));
    db.run('DELETE FROM sessions WHERE id = ?', ['beta:b']);
    expect(readSessionLinks(db, 'alpha:a')?.launched.total).toBe(0);
    resolveSessionLinks(db);
    expect(row(db, 'd1')).toMatchObject({
      status: 'pending',
      reason: 'receiver-not-imported',
      to_session_id: null,
    });
    add(db, 'beta:b', 5);
    resolveSessionLinks(db);
    expect(row(db, 'd1').status).toBe('linked');
  });

  test('allows one second of precision for the sender', () => {
    const db = store();
    add(db, 'alpha:near', 0.999);
    add(db, 'alpha:late', 1);
    add(db, 'beta:b', 5);
    record(db, link('d1', end('near'), end('b')), link('d2', end('late'), end('b')));
    expect(row(db, 'd1').status).toBe('linked');
    expect(row(db, 'd2')).toMatchObject({
      status: 'unresolved',
      reason: 'sender-started-later',
      from_session_id: null,
    });
  });

  test('checks the receiver start and unknown starts only for changed identities', () => {
    const db = store();
    add(db, 'alpha:a');
    add(db, 'beta:late', 5);
    persistBundle(db, bundle('alpha:nostart', undefined), true);
    const changed = { identityMayHaveChanged: true };
    record(
      db,
      link('d1', end('a'), end('late', changed)),
      link('d2', end('nostart', changed), end('late')),
      link('d3', end('nostart'), end('late')),
      link('d4', end('missing', changed), end('late')),
    );
    expect(row(db, 'd1').reason).toBe('receiver-started-later');
    expect(row(db, 'd2').reason).toBe('sender-start-unknown');
    expect(row(db, 'd3').status).toBe('linked');
    expect(row(db, 'd4')).toMatchObject({
      status: 'unresolved',
      reason: 'sender-identity-unverified',
    });
  });

  test('a chat that switched harness links only through a receipt', () => {
    const db = store();
    add(db, 'beta:new', 100);
    add(db, 'beta:child', 5);
    record(db, link('d1', end('new'), end('child')));
    expect(row(db, 'd1').reason).toBe('sender-started-later');

    add(db, 'alpha:old', -60, [receipt('d1')]);
    resolveSessionLinks(db);
    expect(row(db, 'd1')).toMatchObject({
      status: 'linked',
      from_session_id: 'alpha:old',
      from_step_seq: 1,
    });
  });

  test('rejects receipts that are late, expired, incomplete or owned by the receiver', () => {
    const db = store();
    add(db, 'beta:child', 5, [receipt('d1')]);
    add(db, 'alpha:late', -60, [receipt('d1', 2)]);
    add(db, 'alpha:expired', -60, [receipt('d1', -30, -3)]);
    add(db, 'alpha:open', -60, [{ source: 'orca', dispatchId: 'd1', calledAt: at(-1) }]);
    record(db, link('d1', end(undefined, { missingReason: 'pane-only' }), end('child')));
    expect(row(db, 'd1')).toMatchObject({
      status: 'unresolved',
      reason: 'pane-only',
      from_session_id: null,
      to_session_id: 'beta:child',
    });
  });

  test('several claiming sessions are ambiguous unless the native sender is one of them', () => {
    const db = store();
    add(db, 'alpha:one', -60, [receipt('d1'), receipt('d2'), receipt('d2')]);
    add(db, 'alpha:two', -60, [receipt('d1'), receipt('d2')]);
    add(db, 'beta:child', 5);
    record(db, link('d1', end(), end('child')), link('d2', end('two'), end('child')));
    expect(row(db, 'd1').reason).toBe('ambiguous-sender');
    expect(row(db, 'd2')).toMatchObject({ status: 'linked', from_session_id: 'alpha:two' });
  });

  test('a subagent session can own a receipt but is not found by native id', () => {
    const db = store();
    add(db, 'alpha:root/agent', -60, [receipt('d1')]);
    add(db, 'beta:child', 5);
    record(db, link('d1', end(), end('child')), link('d2', end('agent'), end('child')));
    expect(row(db, 'd1').from_session_id).toBe('alpha:root/agent');
    expect(row(db, 'd2')).toMatchObject({ status: 'pending', from_session_id: null });
  });

  test('the same native id in two origins is ambiguous', () => {
    const db = store();
    add(db, 'alpha:originone:s1');
    add(db, 'alpha:origintwo:s1');
    add(db, 'beta:b', 5);
    record(db, link('d1', end('s1'), end('b')), link('d2', end('b'), end('s1')));
    expect(row(db, 'd1')).toMatchObject({ status: 'unresolved', reason: 'ambiguous-sender' });
    expect(row(db, 'd2').reason).toBe('sender-started-later');
  });

  test('an ambiguous receiver is reported once the sender resolves', () => {
    const db = store();
    add(db, 'alpha:a');
    add(db, 'alpha:originone:s1');
    add(db, 'alpha:origintwo:s1');
    record(db, link('d1', end('a'), end('s1')));
    expect(row(db, 'd1')).toMatchObject({
      status: 'unresolved',
      reason: 'ambiguous-receiver',
      from_session_id: 'alpha:a',
      to_session_id: null,
    });
  });

  test('keeps only the earliest launch per receiver', () => {
    const db = store();
    add(db, 'alpha:a');
    add(db, 'alpha:c');
    add(db, 'beta:b', 5);
    record(
      db,
      link('d1', end('a'), end('b'), { at: at(10) }),
      link('d2', end('c'), end('b'), { at: '2026-01-01T10:00:00Z' }),
      link('d3', end('a'), end('b'), { at: '2026-01-01T10:00:00.500Z' }),
    );
    expect(['d1', 'd2', 'd3'].map((id) => row(db, id).kind)).toEqual([
      'assignment',
      'launch',
      'assignment',
    ]);
    db.run('DELETE FROM sessions WHERE id = ?', ['alpha:c']);
    resolveSessionLinks(db);
    expect(row(db, 'd3').kind).toBe('launch');
    expect(row(db, 'd2').kind).toBe('launch');
    expect(row(db, 'd2').status).toBe('pending');
  });

  test('a session linking to itself is unresolved', () => {
    const db = store();
    add(db, 'alpha:a');
    record(db, link('d1', end('a'), end('a')));
    expect(row(db, 'd1')).toMatchObject({ status: 'unresolved', reason: 'self-link' });
  });

  test('messages take sessions through sameAs, falling back to their own native id', () => {
    const db = store();
    add(db, 'alpha:old', -60, [receipt('d1')]);
    add(db, 'beta:child', 5);
    add(db, 'beta:other');
    const same = (linkId: string, side: 'from' | 'to', nativeId?: string) =>
      end(nativeId, { sameAs: { linkId, side } });
    const message = { kind: 'message' as const, at: at(20), dispatchId: undefined };
    record(
      db,
      link('d1', end(), end('child')),
      link('d2', end(), end('absent')),
      link('m1', same('d1', 'to'), same('d1', 'from'), message),
      link('m2', same('d2', 'from', 'other'), same('d1', 'to'), message),
      link('m3', same('d1', 'from'), same('d2', 'to'), message),
      link('m4', same('nope', 'from', 'other'), same('d1', 'to'), message),
      link('m5', same('d2', 'from'), same('d1', 'to'), message),
    );
    expect(row(db, 'm1')).toMatchObject({
      status: 'linked',
      from_session_id: 'beta:child',
      to_session_id: 'alpha:old',
    });
    expect(row(db, 'm2').from_session_id).toBe('beta:other');
    expect(row(db, 'm3')).toMatchObject({ status: 'pending', reason: 'receiver-not-imported' });
    expect(row(db, 'm4').status).toBe('linked');
    expect(row(db, 'm5')).toMatchObject({ status: 'unresolved', reason: 'sender-unknown' });
  });

  test('resolves many receipts of one long session quickly', () => {
    const db = store();
    const base = bundle(
      'alpha:boss',
      at(-60),
      Array.from({ length: 200 }, (_, i) => ({ ...receipt(`d${i}`), callId: `c${i}` })),
    );
    persistBundle(
      db,
      {
        ...base,
        steps: Array.from({ length: 5000 }, (_, seq) => ({
          sessionId: 'alpha:boss',
          seq,
          kind: 'tool' as const,
          callId: `c${seq}`,
        })),
      },
      true,
    );
    add(db, 'beta:child', 5);
    const links = Array.from({ length: 200 }, (_, i) => link(`d${i}`, end(), end('child')));
    const start = Date.now();
    record(db, ...links);
    expect(Date.now() - start).toBeLessThan(1000);
    expect(row(db, 'd199')).toMatchObject({ status: 'linked', from_step_seq: 199 });
  });

  test('handles thousands of links quickly', () => {
    const db = store();
    db.transaction(() => {
      for (let i = 0; i < 5000; i++) add(db, `alpha:s${i}`, -60);
    })();
    const links = Array.from({ length: 5000 }, (_, i) =>
      link(`d${i}`, end(`s${i}`), end(`s${(i + 1) % 5000}`)),
    );
    const start = Date.now();
    record(db, ...links);
    resolveSessionLinks(db);
    expect(Date.now() - start).toBeLessThan(3000);
    expect(readLinkCoverage(db)).toEqual([
      { source: 'orca', kind: 'launch', status: 'linked', reason: null, count: 5000 },
    ]);
  }, 20000);
});

describe('persisted receipts and migration', () => {
  test('receipts are replaced per session and dropped for invalid bundles', () => {
    const db = store();
    const count = () =>
      (db.query('SELECT COUNT(*) AS c FROM dispatch_receipts').get() as { c: number }).c;
    add(db, 'alpha:a', -60, [receipt('d1'), receipt('d2')]);
    expect(count()).toBe(2);
    add(db, 'alpha:a', -60, [receipt('d3')]);
    expect(count()).toBe(1);
    persistInvalidBundle(db, 'alpha', bundle('alpha:a', T0), ['bad']);
    expect(count()).toBe(0);
  });

  test('migrate adds the tables to an older database', () => {
    const db = store();
    add(db, 'alpha:a');
    db.exec('DROP TABLE session_links; DROP TABLE dispatch_receipts;');
    migrate(db);
    add(db, 'beta:b', 5, [receipt('d9')]);
    record(db, link('d1', end('a'), end('b')));
    expect(row(db, 'd1').status).toBe('linked');
  });
});

describe('reads', () => {
  function seed(): Database {
    const db = store();
    add(db, 'alpha:a', -60, [receipt('d1')]);
    add(db, 'alpha:c');
    add(db, 'beta:b', 5);
    add(db, 'beta:d', 5);
    return db;
  }
  const message = { kind: 'message' as const, dispatchId: undefined };
  const links = [
    link('d1', end('a'), end('b')),
    link('d2', end('a'), end('b'), { kind: 'assignment', at: at(10) }),
    link('d3', end('c'), end('b'), { kind: 'assignment', at: at(20) }),
    link('d4', end('a'), end('d'), { at: at(30) }),
    link('d5', end('b'), end('a'), { at: at(40) }),
    link('m1', end('a'), end('b'), { ...message, at: at(11) }),
    link('m2', end('b'), end('a'), { ...message, at: at(12) }),
    link('m3', end('b'), end('a'), { ...message, at: at(13) }),
    link('m4', end('c'), end('a'), { ...message, at: at(14) }),
  ];

  test('groups links by peer, including cycles, two assigners and mutual messages', () => {
    const db = seed();
    record(db, ...links);
    const a = readSessionLinks(db, 'alpha:a');
    expect(a?.launchedBy).toMatchObject({ id: 'beta:b', source: 'orca', at: at(40) });
    expect(a?.launched.items.map((i) => i.peer.id)).toEqual(['beta:d', 'beta:b']);
    expect(a?.assigned.items.map((i) => [i.peer.id, i.count])).toEqual([['beta:b', 1]]);
    expect(a?.messages.items.map((i) => [i.peer.id, i.sent, i.received])).toEqual([
      ['alpha:c', 0, 1],
      ['beta:b', 1, 2],
    ]);
    const b = readSessionLinks(db, 'beta:b');
    expect(b?.launchedBy).toMatchObject({ id: 'alpha:a', name: 'Proj', stepSeq: 1 });
    expect(b?.assignedBy.items.map((i) => i.peer.id)).toEqual(['alpha:c', 'alpha:a']);
    const limited = readSessionLinks(db, 'alpha:a', { limit: 1 });
    expect(limited?.launched.total).toBe(2);
    expect(limited?.launched.items).toHaveLength(1);
    expect(readSessionLinks(db, 'alpha:none')).toBeNull();
  });

  test('summaries carry the launcher and the number of launched sessions', () => {
    const db = seed();
    record(db, ...links);
    const byId = new Map(listSessions(db).items.map((s) => [s.id, s]));
    expect(byId.get('alpha:a')?.launchedCount).toBe(2);
    expect(byId.get('beta:d')?.launchedBy).toEqual({
      id: 'alpha:a',
      name: 'Proj',
      harness: { id: 'alpha', displayName: 'ALPHA' },
      source: 'orca',
    });
    expect(getSession(db, 'alpha:a')).toMatchObject({
      launchedCount: 2,
      launchedBy: { id: 'beta:b' },
    });
    db.run("UPDATE sessions SET parent_id = 'alpha:a' WHERE id = 'beta:d'");
    expect(getSession(db, 'alpha:a')?.children[0]?.launchedBy?.id).toBe('alpha:a');
    expect(getSession(db, 'beta:d')?.parent?.launchedCount).toBe(2);
  });

  test('links change neither list totals nor stats', () => {
    const db = seed();
    recomputeRollups(db);
    const before = { list: listSessions(db), stats: getSessionsStats(db) };
    record(db, ...links);
    recomputeRollups(db);
    const list = listSessions(db);
    expect(getSessionsStats(db)).toEqual(before.stats);
    expect(list.total).toBe(before.list.total);
    const strip = (items: typeof list.items) =>
      items.map(({ launchedBy, launchedCount, ...rest }) => rest);
    expect(strip(list.items)).toEqual(strip(before.list.items));
  });
});
