import type { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { openStore } from '@runwire/core';
import { createServer } from './createServer';

const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, '0')}.000Z`;

function seedSession(db: Database, id: string) {
  db.run(
    `INSERT INTO sessions (id, harness_id, depth, title, started_at, source_path, source_size,
       source_mtime) VALUES (?, 'fake', 0, ?, ?, ?, 1, 1)`,
    [id, `Name ${id}`, at(0), `/synthetic/${id}`],
  );
}

function seedLink(
  db: Database,
  id: string,
  kind: 'launch' | 'assignment' | 'message',
  second: number,
  from: string,
  to: string,
) {
  db.run(
    `INSERT INTO session_links (id, source, recorded_kind, at, kind, status, from_session_id,
       to_session_id, from_step_seq) VALUES (?, 'orca', ?, ?, ?, 'linked', ?, ?, ?)`,
    [id, kind, at(second), kind, from, to, kind === 'launch' ? 0 : null],
  );
}

function seed(db: Database) {
  db.run(
    `INSERT INTO harnesses (id, display_name, adapter_version, capabilities)
     VALUES ('fake', 'Fake', '1.0.0', '[]')`,
  );
  for (const id of ['fake:lead', 'fake:a', 'fake:b', 'fake:x/y']) seedSession(db, id);
  seedLink(db, 'l1', 'launch', 1, 'fake:lead', 'fake:a');
  seedLink(db, 'l2', 'launch', 2, 'fake:lead', 'fake:b');
  seedLink(db, 's1', 'assignment', 3, 'fake:lead', 'fake:a');
  seedLink(db, 'm1', 'message', 4, 'fake:a', 'fake:lead');
  seedLink(db, 'm2', 'message', 5, 'fake:lead', 'fake:a');
}

async function withServer(run: (base: string) => Promise<void>) {
  const store = openStore(':memory:');
  seed(store.db);
  const server = createServer({ db: store.db, host: '127.0.0.1', port: 0 });
  try {
    await run(`http://127.0.0.1:${server.port}/api/sessions`);
  } finally {
    server.stop(true);
    store.db.close();
  }
}

describe('GET /api/sessions/{id}/profile/links', () => {
  test('returns the launcher and every group', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/fake%3Aa/profile/links`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({
        view: 'links',
        launchedBy: { id: 'fake:lead', source: 'orca', at: at(1), stepSeq: 0 },
        launched: { total: 0, items: [] },
        assignedBy: { total: 1, items: [{ count: 1, peer: { id: 'fake:lead' } }] },
        assigned: { total: 0, items: [] },
        messages: { total: 1, items: [{ sent: 1, received: 1, peer: { id: 'fake:lead' } }] },
      });
    });
  });

  test('limit bounds the items and keeps the total', async () => {
    await withServer(async (base) => {
      const body = await (await fetch(`${base}/fake%3Alead/profile/links?limit=1`)).json();
      expect(body).toMatchObject({ launched: { total: 2, items: [{ peer: { id: 'fake:b' } }] } });
      expect((body as { launched: { items: unknown[] } }).launched.items).toHaveLength(1);
      expect((await fetch(`${base}/fake%3Alead/profile/links?limit=500`)).status).toBe(200);
    });
  });

  test('accepts an id containing a slash', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/fake%3Ax%2Fy/profile/links`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ launchedBy: null });
    });
  });

  test('rejects invalid, duplicate and unknown parameters', async () => {
    await withServer(async (base) => {
      const cases = [
        ['limit=0', 'limit'],
        ['limit=501', 'limit'],
        ['limit=', 'limit'],
        ['limit=1.5', 'limit'],
        ['limit=1&limit=2', 'limit'],
        ['scope=tree', 'scope'],
        ['view=links', 'view'],
      ];
      for (const [query, parameter] of cases) {
        const res = await fetch(`${base}/fake%3Alead/profile/links?${query}`);
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: 'invalid query parameter', parameter });
      }
    });
  });

  test('404 for a missing session and 405 for non-GET', async () => {
    await withServer(async (base) => {
      expect((await fetch(`${base}/fake%3Anone/profile/links`)).status).toBe(404);
      const res = await fetch(`${base}/fake%3Alead/profile/links`, { method: 'POST' });
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('GET');
    });
  });
});
