import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionLinkRecord } from '@runwire/core';
import { createOrcaFixture, type OrcaFixture, uuid } from './fixture';
import { createOrcaLinkSource, orcaCodexHomes, orcaDataDir } from './index';

const open: OrcaFixture[] = [];
const fixture = (...args: Parameters<typeof createOrcaFixture>) => {
  const created = createOrcaFixture(...args);
  open.push(created);
  return created;
};
afterEach(() => {
  for (const f of open.splice(0)) f.dispose();
});

const source = createOrcaLinkSource();
const at = (minute: number) => `2026-01-05 10:${String(minute).padStart(2, '0')}:00`;

async function links(f: OrcaFixture): Promise<Map<string, SessionLinkRecord>> {
  const result = await source.read(f.ctx);
  return new Map(result.links.map((link) => [link.id, link]));
}

const dispatchId = (id: string) => `orca:dispatch:${id}`;
const messageId = (id: string) => `orca:message:${id}`;

function chats(f: OrcaFixture, count: number) {
  for (let n = 1; n <= count; n += 1) f.session(`chat${n}`, [uuid(n)]);
}

describe('dispatches', () => {
  test('chat and terminal launches, follow-up, pre-opened terminal, retry', async () => {
    const f = fixture();
    chats(f, 4);
    const creator = { creator_orca_session_id: 'chat1' };
    f.dispatch('d1', { ...creator, assignee_orca_session_id: 'chat2', created_at: at(1) });
    f.dispatch(
      'd2',
      { ...creator, assignee_pane_key: 'pane-w', process_incarnation: 'p1', created_at: at(2) },
      'chat_lineage',
    );
    f.dispatch('d3', {
      ...creator,
      assignee_orca_session_id: 'chat2',
      follow_up_of_dispatch_id: 'd1',
      created_at: at(3),
    });
    f.dispatch(
      'd4',
      { ...creator, assignee_pane_key: 'pane-old', created_at: at(4) },
      'reused_terminal',
    );
    f.dispatch('d5', { ...creator, assignee_pane_key: 'pane-old', created_at: at(5) });
    f.dispatch('d6', {
      ...creator,
      assignee_orca_session_id: 'chat3',
      retry_of_dispatch_id: 'd1',
      created_at: at(6),
    });
    f.insert('orchestration.db', 'worker_terminal_resources', {
      origin_dispatch_id: 'd2',
      owner_dispatch_id: 'd2',
      prior_owner_dispatch_ids: '["d2"]',
      process_incarnation: 'p1',
      resume_session: JSON.stringify({ providerSession: { id: uuid(9) } }),
    });
    const result = await links(f);
    expect(result.get(dispatchId('d1'))).toEqual({
      id: dispatchId('d1'),
      kind: 'launch',
      at: '2026-01-05T10:01:00.000Z',
      from: { nativeId: uuid(1) },
      to: { nativeId: uuid(2) },
      dispatchId: 'd1',
    });
    expect(result.get(dispatchId('d2'))).toMatchObject({
      kind: 'launch',
      to: { nativeId: uuid(9) },
    });
    for (const id of ['d3', 'd4', 'd5']) {
      expect(result.get(dispatchId(id))?.kind).toBe('assignment');
    }
    expect(result.get(dispatchId('d4'))?.to).toEqual({ missingReason: 'terminal-only' });
    expect(result.get(dispatchId('d6'))).toMatchObject({
      kind: 'launch',
      to: { nativeId: uuid(3) },
    });
  });

  test('a reused terminal only gives its session to dispatches it can be tied to', async () => {
    const f = fixture();
    const base = { assignee_pane_key: 'pane-w', creator_pane_key: 'pane-c' };
    f.dispatch('d1', { ...base, process_incarnation: 'p1', created_at: at(1) });
    f.dispatch('d2', { ...base, process_incarnation: 'p2', created_at: at(2) });
    f.dispatch('d3', { ...base, created_at: at(3) });
    f.dispatch('d4', { ...base, process_incarnation: 'p2', created_at: at(4) });
    f.insert('orchestration.db', 'worker_terminal_resources', {
      origin_dispatch_id: 'd1',
      owner_dispatch_id: 'd4',
      prior_owner_dispatch_ids: '["d1","d2","d3"]',
      process_incarnation: 'p2',
      resume_session: JSON.stringify({ providerSession: { id: uuid(7) } }),
    });
    const result = await links(f);
    expect(result.get(dispatchId('d1'))?.to).toEqual({ missingReason: 'terminal-only' });
    expect(result.get(dispatchId('d2'))?.to).toEqual({ nativeId: uuid(7) });
    expect(result.get(dispatchId('d3'))?.to).toEqual({
      nativeId: uuid(7),
      identityMayHaveChanged: true,
    });
    expect(result.get(dispatchId('d4'))?.to).toEqual({ nativeId: uuid(7) });
  });

  test('provider switch, Pi paths, missing records and two assigners', async () => {
    const f = fixture();
    f.session('switched', [uuid(1), `ses_abc123`], { providerSwitchDivider: {} });
    f.session('same', [uuid(2), uuid(2)]);
    f.session('pi', [`/synthetic/dir/2026_${uuid(3)}.jsonl`]);
    f.session('empty', []);
    f.session('other', ['not an id']);
    const dispatch = (id: string, from: string, to: string, minute: number) =>
      f.dispatch(id, {
        creator_orca_session_id: from,
        assignee_orca_session_id: to,
        created_at: at(minute),
      });
    dispatch('d1', 'switched', 'pi', 1);
    dispatch('d2', 'same', 'pi', 2);
    dispatch('d3', 'empty', 'gone', 3);
    dispatch('d4', 'other', 'pi', 4);
    const result = await links(f);
    expect(result.get(dispatchId('d1'))).toMatchObject({
      kind: 'launch',
      from: { nativeId: 'ses_abc123', identityMayHaveChanged: true },
      to: { nativeId: uuid(3) },
    });
    expect(result.get(dispatchId('d2'))).toMatchObject({ kind: 'assignment' });
    expect(result.get(dispatchId('d2'))?.from).toEqual({ nativeId: uuid(2) });
    expect(result.get(dispatchId('d3'))).toMatchObject({
      from: { missingReason: 'no-native-session' },
      to: { missingReason: 'orca-record-missing' },
    });
    expect(result.get(dispatchId('d4'))?.from).toEqual({ missingReason: 'no-native-session' });
  });

  test('pane-only creators are bounded by process start time', async () => {
    const f = fixture();
    const status = (id: number, startTime?: string) => ({
      providerSession: { id: uuid(id) },
      agentPresence: { session: uuid(id), process: startTime ? { startTime } : undefined },
    });
    f.pane('bounded', status(1, 'Mon Jan  5 10:00:00 2026'));
    f.pane('later', status(2, 'Mon Jan  5 11:00:00 2026'));
    f.pane('unbounded', status(3));
    for (const [n, pane] of ['bounded', 'later', 'unbounded', 'gone'].entries()) {
      f.dispatch(`d${n}`, {
        creator_pane_key: pane,
        assignee_pane_key: `w${n}`,
        created_at: at(30),
      });
    }
    f.pane('w3', status(4, 'Mon Jan  5 10:00:00 2026'));
    const result = await links(f);
    expect(result.get(dispatchId('d0'))?.from).toEqual({ nativeId: uuid(1) });
    expect(result.get(dispatchId('d1'))?.from).toEqual({ missingReason: 'terminal-only' });
    expect(result.get(dispatchId('d2'))?.from).toEqual({
      nativeId: uuid(3),
      identityMayHaveChanged: true,
    });
    expect(result.get(dispatchId('d3'))?.from).toEqual({ missingReason: 'terminal-only' });
    expect(result.get(dispatchId('d3'))?.to).toEqual({ nativeId: uuid(4) });
  });

  test('reads timestamps as UTC regardless of the local zone', async () => {
    const zone = process.env.TZ;
    process.env.TZ = 'America/Argentina/Buenos_Aires';
    try {
      expect(new Date(2026, 0, 5).getTimezoneOffset()).not.toBe(0);
      const f = fixture();
      f.pane('pane', {
        providerSession: { id: uuid(1) },
        agentPresence: {
          session: uuid(1),
          process: { startTime: 'Mon Jan  5 10:00:00 2026' },
        },
      });
      f.dispatch('d1', { creator_pane_key: 'pane', created_at: at(0) });
      f.dispatch('d2', { creator_pane_key: 'pane', created_at: '2026-01-05T11:00:00+01:00' });
      const result = await links(f);
      expect(result.get(dispatchId('d1'))?.at).toBe('2026-01-05T10:00:00.000Z');
      expect(result.get(dispatchId('d1'))?.from).toEqual({ nativeId: uuid(1) });
      expect(result.get(dispatchId('d2'))?.at).toBe('2026-01-05T10:00:00.000Z');
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});

describe('messages', () => {
  function orchestration() {
    const f = fixture();
    chats(f, 4);
    f.dispatch('d1', {
      creator_orca_session_id: 'chat1',
      creator_handle: 'term_boss',
      assignee_orca_session_id: 'chat2',
      assignee_handle: 'structworker_two',
      created_at: at(1),
    });
    f.dispatch('d2', {
      creator_orca_session_id: 'chat3',
      assignee_orca_session_id: 'chat4',
      created_at: at(10),
    });
    return f;
  }
  const side = (link: string, s: 'from' | 'to') => ({ linkId: dispatchId(link), side: s });

  test('resolves every handle form', async () => {
    const f = orchestration();
    f.message('m1', {
      from_handle: 'structworker_two',
      to_handle: 'term_boss',
      created_at: at(2),
    });
    f.message('m2', {
      from_handle: 'orca_session_id:chat3',
      to_handle: 'dispatch:d1',
      created_at: at(11),
    });
    f.message('m3', {
      from_handle: 'orca_session:chat1',
      to_handle: 'term_nobody',
      created_at: at(3),
    });
    const result = await links(f);
    expect(result.get(messageId('m1'))).toEqual({
      id: messageId('m1'),
      kind: 'message',
      at: '2026-01-05T10:02:00.000Z',
      from: { nativeId: uuid(2), sameAs: side('d1', 'to') },
      to: { nativeId: uuid(1), sameAs: side('d1', 'from') },
      messageType: 'status',
    });
    expect(result.get(messageId('m2'))).toMatchObject({
      from: { nativeId: uuid(3), sameAs: side('d2', 'from') },
      to: { nativeId: uuid(2), sameAs: side('d1', 'to') },
    });
    expect(result.get(messageId('m3'))?.to).toEqual({ missingReason: 'unknown-handle' });
  });

  test('run and dispatch senders, and a terminal known only by its pane', async () => {
    const f = orchestration();
    f.pane('pane-x', { providerSession: { id: uuid(8) } });
    f.message(
      'm1',
      { from_handle: 'run:run_a', to_handle: 'dispatch:d1', created_at: at(20) },
      'd1',
    );
    f.message('m2', { from_handle: 'dispatch:d2', to_handle: 'run:run_a', created_at: at(20) });
    f.message('m3', { from_handle: 'dispatch:d1', to_handle: 'term_boss', created_at: at(20) });
    f.message('m4', {
      from_handle: 'term_unbound',
      sender_pane_key: 'pane-x',
      to_handle: 'dispatch:d1',
      created_at: at(20),
    });
    const result = await links(f);
    expect(result.get(messageId('m1'))).toMatchObject({
      from: { sameAs: side('d1', 'from') },
      to: { sameAs: side('d1', 'to') },
    });
    expect(result.get(messageId('m2'))).toMatchObject({
      from: { sameAs: side('d2', 'to') },
      to: { sameAs: side('d2', 'from') },
    });
    expect(result.get(messageId('m3'))?.from).toMatchObject({ sameAs: side('d1', 'to') });
    expect(result.get(messageId('m4'))?.from).toEqual({
      nativeId: uuid(8),
      identityMayHaveChanged: true,
    });
  });

  test('a run mailbox is the coordinator at the time of the message', async () => {
    const f = orchestration();
    const toRun = (id: string, from: string, minute: number, provenance?: string) =>
      f.message(
        id,
        { from_handle: from, to_handle: 'run:run_a', created_at: at(minute) },
        provenance,
      );
    toRun('m1', 'structworker_two', 20, 'd1');
    toRun('m2', 'orca_session_id:chat2', 20);
    toRun('m3', 'orca_session_id:chat2', 0);
    const result = await links(f);
    expect(result.get(messageId('m1'))?.to).toMatchObject({ sameAs: side('d1', 'from') });
    expect(result.get(messageId('m2'))?.to).toMatchObject({ sameAs: side('d2', 'from') });
    expect(result.get(messageId('m3'))?.to).toEqual({ missingReason: 'ambiguous-coordinator' });
  });

  test('groups are unresolved and self messages are dropped', async () => {
    const f = orchestration();
    f.message('m1', { from_handle: 'term_boss', to_handle: '@all', created_at: at(2) });
    f.message('m2', {
      from_handle: 'orca_session_id:chat1',
      to_handle: 'term_boss',
      created_at: at(2),
    });
    f.message('m3', { from_handle: 'term_a', to_handle: 'term_b', created_at: at(2) });
    const result = await links(f);
    expect(result.get(messageId('m1'))?.to).toEqual({ missingReason: 'group-recipient' });
    expect(result.has(messageId('m2'))).toBe(false);
    expect(result.has(messageId('m3'))).toBe(true);
  });
});

describe('robustness', () => {
  test('no Orca is silent', async () => {
    const f = fixture([]);
    expect(await source.probe(f.ctx)).toEqual({ installed: false, notes: [] });
    expect(await source.read(f.ctx)).toEqual({ links: [], diagnostics: [] });
  });

  test('missing identity databases only degrade identity', async () => {
    const f = fixture(['orchestration.db']);
    f.dispatch('d1', {
      creator_orca_session_id: 'chat1',
      assignee_pane_key: 'w',
      created_at: at(1),
    });
    const result = await source.read(f.ctx);
    expect(result.diagnostics).toEqual([]);
    expect(result.links[0]).toMatchObject({
      from: { missingReason: 'orca-record-missing' },
      to: { missingReason: 'terminal-only' },
    });
  });

  test('missing optional columns and tables degrade to assignments', async () => {
    const f = fixture([]);
    f.sql('orchestration.db', 'CREATE TABLE dispatch_contexts (id, created_at)');
    f.insert('orchestration.db', 'dispatch_contexts', { id: 'd1', created_at: at(1) });
    const result = await source.read(f.ctx);
    expect(result.links).toMatchObject([
      { kind: 'assignment', from: { missingReason: 'unknown-handle' } },
    ]);
    expect(result.diagnostics.map((d) => d.code)).toEqual(['orca-schema-unsupported']);
  });

  test('missing required columns and unreadable databases give diagnostics', async () => {
    const f = fixture([]);
    f.sql('orchestration.db', 'CREATE TABLE dispatch_contexts (other)');
    writeFileSync(join(f.dataDir, 'agent-session-domain.db'), 'not a database at all');
    const result = await source.read(f.ctx);
    expect(result.links).toEqual([]);
    expect(result.diagnostics.map((d) => d.code).sort()).toEqual([
      'orca-read-failed',
      'orca-schema-unsupported',
    ]);
  });

  test('malformed rows are skipped and counted', async () => {
    const f = fixture();
    f.dispatch('d1', { created_at: 'yesterday' });
    f.dispatch('d2', { creator_orca_session_id: 'bad', created_at: at(1) });
    f.insert('agent-session-domain.db', 'agent_session_records', {
      session_id: 'bad',
      record_json: '{broken',
    });
    f.insert('agent-hooks/last-status.db', 'rows', { key: 'k', value: '{broken' });
    f.insert('orchestration.db', 'dispatch_contexts', { id: 'd3', created_at: at(2) });
    f.insert('orchestration.db', 'worker_dispatches', {
      dispatch_id: 'd3',
      start_options: '{broken',
    });
    const result = await source.read(f.ctx);
    expect(result.links.map((l) => [l.id, l.kind])).toEqual([
      [dispatchId('d2'), 'launch'],
      [dispatchId('d3'), 'assignment'],
    ]);
    expect(result.diagnostics).toMatchObject([{ code: 'orca-malformed-row', count: 4 }]);
  });

  test('finds the data directory and the Codex homes', async () => {
    const f = fixture();
    const withEnv = (platform: NodeJS.Platform, env: Record<string, string>) =>
      orcaDataDir({ ...f.ctx, platform, env });
    expect(withEnv('darwin', {})).toBe(join(f.home, 'Library', 'Application Support', 'orca'));
    expect(withEnv('linux', {})).toBe(join(f.home, '.config', 'orca'));
    expect(withEnv('linux', { XDG_CONFIG_HOME: '/x' })).toBe(join('/x', 'orca'));
    expect(withEnv('win32', { APPDATA: '/a' })).toBe(join('/a', 'orca'));
    expect(await orcaCodexHomes(f.ctx)).toEqual([]);
    const root = join(f.dataDir, 'codex-runtime-home');
    mkdirSync(join(root, 'home', 'sessions'), { recursive: true });
    mkdirSync(join(root, 'empty'), { recursive: true });
    expect(await orcaCodexHomes(f.ctx)).toEqual([join(root, 'home')]);
  });
});
