import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AdapterContext, SessionBundle } from '@runwire/core';
import { createBunFs, importAll, openStore, validateBundle } from '@runwire/core';
import { inventorySessions, retrieveSession } from './connector/retrieve';
import { discover, probe } from './discover';
import { createOpencodeAdapter } from './index';

const FIXTURES_ROOT = join(import.meta.dir, '..', '..', '..', 'fixtures', 'opencode');
const SKIPPED = 'opencode: optional origin openwork skipped (source-read-failed)';

const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

function fixtureDb(name: string): string {
  return join(FIXTURES_ROOT, name, 'home', '.local', 'share', 'opencode', 'opencode.db');
}

function setup(files: { current?: string; openwork?: string }) {
  const home = mkdtempSync(join(tmpdir(), 'runwire-adapter-'));
  homes.push(home);
  const dir = join(home, '.local', 'share', 'opencode');
  mkdirSync(dir, { recursive: true });
  const currentPath = join(dir, 'opencode.db');
  const openworkPath = join(dir, 'openwork-v1.db');
  if (files.current) copyFileSync(fixtureDb(files.current), currentPath);
  if (files.openwork) copyFileSync(fixtureDb(files.openwork), openworkPath);
  const logs: string[] = [];
  const log = (message: string) => logs.push(message);
  const ctx: AdapterContext = {
    home,
    platform: 'darwin',
    env: {},
    fs: createBunFs(),
    privacy: { titles: true },
    log: { info: log, warn: log, error: log },
  };
  return { ctx, logs, openworkPath };
}

async function collect(ctx: AdapterContext): Promise<SessionBundle[]> {
  const bundles: SessionBundle[] = [];
  for await (const bundle of discover(ctx, new Map())) bundles.push(bundle);
  return bundles;
}

function idsOf(bundles: SessionBundle[], origin: string): string[] {
  return bundles.map((b) => b.session.id).filter((id) => id.startsWith(`opencode:${origin}:`));
}

function exec(path: string, sql: string): void {
  const db = new Database(path);
  db.run(sql);
  db.close();
}

describe('openwork origin', () => {
  test('absent: no note, no log, no bundle', async () => {
    const { ctx, logs } = setup({ current: 'small' });
    const result = await probe(ctx);
    const bundles = await collect(ctx);
    expect(result.installed).toBe(true);
    expect(result.notes.join('\n')).not.toContain('openwork');
    expect(idsOf(bundles, 'openwork')).toEqual([]);
    expect(idsOf(bundles, 'current').length).toBeGreaterThan(0);
    expect(logs).toEqual([]);
  });

  test('alongside opencode.db: the same session id stays separate per origin', async () => {
    const { ctx } = setup({ current: 'small', openwork: 'small' });
    const bundles = await collect(ctx);
    expect(bundles.map((b) => b.session.id)).toEqual([
      'opencode:current:ses_small',
      'opencode:openwork:ses_small',
    ]);
    expect(bundles[1]?.session.sourceLocator).toEndWith('openwork-v1.db');
    expect(bundles.every((b) => validateBundle(b).ok)).toBe(true);
  });

  test('only openwork: installed, and parent/child ids stay within the origin', async () => {
    const { ctx } = setup({ openwork: 'subagents' });
    expect((await probe(ctx)).installed).toBe(true);
    const bundles = await collect(ctx);
    expect(idsOf(bundles, 'openwork')).toHaveLength(bundles.length);
    const children = bundles.filter((b) => b.session.parentId !== undefined);
    expect(children.length).toBeGreaterThan(0);
    for (const child of children) {
      expect(child.session.parentId).toStartWith('opencode:openwork:');
    }
  });

  test('connector inventories and retrieves openwork sessions', async () => {
    const { ctx } = setup({ openwork: 'small' });
    const ids: string[] = [];
    for await (const s of inventorySessions(ctx, { includeLegacy: false })) ids.push(s.sourceId);
    expect(ids).toEqual(['opencode:openwork:ses_small']);
    const details = await retrieveSession(ctx, 'opencode:openwork:ses_small');
    expect(details.dbOrigin).toBe('openwork');
  });

  const broken = {
    corrupt: (path: string) => writeFileSync(path, 'not a database'.repeat(100)),
    'unknown schema': (path: string) => exec(path, 'ALTER TABLE session_v2 RENAME TO session'),
    'missing message table': (path: string) => exec(path, 'DROP TABLE session_message'),
  };

  for (const [name, breakDb] of Object.entries(broken)) {
    test(`${name}: other origins import and one generic line is logged`, async () => {
      const { ctx, logs, openworkPath } = setup({ current: 'small', openwork: 'small' });
      breakDb(openworkPath);
      const bundles = await collect(ctx);
      expect(bundles.map((b) => b.session.id)).toEqual(['opencode:current:ses_small']);
      expect(logs).toEqual([SKIPPED]);
    });
  }

  test('a stat failure on openwork does not break probe or discover', async () => {
    const { ctx, logs, openworkPath } = setup({ current: 'small', openwork: 'small' });
    const failing: AdapterContext = {
      ...ctx,
      fs: {
        ...ctx.fs,
        stat: async (path: string) => {
          if (path === openworkPath) throw new Error('EACCES');
          return ctx.fs.stat(path);
        },
      },
    };
    expect((await probe(failing)).installed).toBe(true);
    const bundles = await collect(failing);
    expect(bundles.map((b) => b.session.id)).toEqual(['opencode:current:ses_small']);
    expect(logs).toEqual([SKIPPED]);
  });
});

describe('openwork origin: imported sessions are retained', () => {
  const damage = {
    corrupt: (path: string) => writeFileSync(path, 'not a database'.repeat(100)),
    deleted: (path: string) => rmSync(path),
    'unknown schema keeping an empty session table': (path: string) => {
      exec(path, 'CREATE TABLE session (id TEXT)');
      exec(path, 'DROP TABLE session_v2');
    },
  };

  for (const [name, breakDb] of Object.entries(damage)) {
    test(name, async () => {
      const { ctx, openworkPath } = setup({ current: 'small', openwork: 'small' });
      const store = openStore(':memory:');
      const { db } = store;
      const run = () => importAll({ adapters: [createOpencodeAdapter()], db, ctx, force: true });
      const stored = () =>
        (db.query('SELECT id FROM sessions ORDER BY id').all() as { id: string }[]).map(
          (r) => r.id,
        );
      const expected = ['opencode:current:ses_small', 'opencode:openwork:ses_small'];

      await run();
      expect(stored()).toEqual(expected);

      breakDb(openworkPath);
      const report = (await run()).perAdapter.opencode;
      expect(report?.error).toBeUndefined();
      expect(report?.removed).toBe(0);
      expect(stored()).toEqual(expected);
      store.close();
    });
  }
});

describe('openwork origin: next normal import', () => {
  test('picks up a newly present openwork db without an adapter version change', async () => {
    const { ctx, openworkPath } = setup({ current: 'small' });
    const store = openStore(':memory:');
    const run = async () =>
      (await importAll({ adapters: [createOpencodeAdapter()], db: store.db, ctx })).perAdapter
        .opencode;

    expect((await run())?.imported).toBe(1);
    copyFileSync(fixtureDb('small'), openworkPath);
    const second = await run();
    expect(second?.imported).toBe(1);
    expect(second?.skipped).toBe(1);
    store.close();
  });
});
