import type { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { readProfileModels } from './profile-models';
import { openStore } from './store';

function seed(db: Database): void {
  db.run(
    'INSERT INTO harnesses (id, display_name, adapter_version, capabilities) VALUES (?, ?, ?, ?)',
    ['h', 'Harness', '1', '[]'],
  );
}

function modelId(db: Database, name: string): number {
  db.run('INSERT INTO models (name) VALUES (?) ON CONFLICT DO NOTHING', [name]);
  return (db.query('SELECT id FROM models WHERE name = ?').get(name) as { id: number }).id;
}

function session(db: Database, id: string, parent: string | null = null): void {
  db.run('INSERT INTO sessions (id, harness_id, parent_id, source_path) VALUES (?, ?, ?, ?)', [
    id,
    'h',
    parent,
    `source:${id}`,
  ]);
}

function call(
  db: Database,
  sessionId: string,
  seq: number,
  model: string | null,
  output: number | null,
  [uncached, cached]: readonly [number | null, number | null] = [null, null],
): void {
  db.run(
    'INSERT INTO steps (session_id, seq, kind, model_id, output, uncached_input, cached_input) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sessionId, seq, 'call', model === null ? null : modelId(db, model), output, uncached, cached],
  );
}

describe('readProfileModels', () => {
  test('lists every model of the tree with who used it', () => {
    const { db } = openStore(':memory:');
    seed(db);
    session(db, 'root');
    session(db, 'child', 'root');
    session(db, 'grand', 'child');
    call(db, 'root', 0, 'shared', 500, [20, 80]);
    call(db, 'child', 0, 'shared', 100, [100, 0]);
    call(db, 'child', 1, 'small', 300);
    call(db, 'grand', 0, 'small', 50);
    call(db, 'grand', 1, null, 50);

    const res = readProfileModels(db, 'root')!;
    expect(res.outputTokens).toBe(1000);
    expect(res.models).toEqual([
      {
        model: 'shared',
        calls: 2,
        inputTokens: 200,
        cacheReadShare: 0.4,
        outputTokens: 600,
        share: 0.6,
        usedBySession: true,
        subagentCount: 1,
      },
      {
        model: 'small',
        calls: 2,
        inputTokens: null,
        cacheReadShare: null,
        outputTokens: 350,
        share: 0.35,
        usedBySession: false,
        subagentCount: 2,
      },
      {
        model: 'unknown',
        calls: 1,
        inputTokens: null,
        cacheReadShare: null,
        outputTokens: 50,
        share: 0.05,
        usedBySession: false,
        subagentCount: 1,
      },
    ]);
    db.close();
  });

  test('ignores calls that report no tokens', () => {
    const { db } = openStore(':memory:');
    seed(db);
    session(db, 'root');
    call(db, 'root', 0, 'model-a', 0, [0, 0]);
    call(db, 'root', 1, 'model-b', null);
    expect(readProfileModels(db, 'root')).toEqual({
      sessionId: 'root',
      outputTokens: 0,
      models: [],
    });
    db.close();
  });

  test('returns null for a missing session', () => {
    const { db } = openStore(':memory:');
    seed(db);
    session(db, 'root');
    expect(readProfileModels(db, 'missing')).toBeNull();
    db.close();
  });
});
