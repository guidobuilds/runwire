import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AdapterContext, createBunFs } from '@runwire/core';

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const SCHEMA = {
  'orchestration.db': {
    dispatch_contexts: [
      'id',
      'run_id',
      'created_at',
      'creator_orca_session_id',
      'creator_pane_key',
      'creator_handle',
      'assignee_orca_session_id',
      'assignee_pane_key',
      'assignee_handle',
      'process_incarnation',
      'follow_up_of_dispatch_id',
      'retry_of_dispatch_id',
      'last_failure',
      'brief_context',
    ],
    worker_dispatches: ['dispatch_id', 'start_options', 'effects', 'last_error'],
    messages: [
      'id',
      'created_at',
      'from_handle',
      'to_handle',
      'type',
      'sender_pane_key',
      'subject',
      'body',
      'payload',
    ],
    message_dispatch_provenance: ['message_id', 'dispatch_id', 'sender_snapshot'],
    worker_terminal_resources: [
      'origin_dispatch_id',
      'owner_dispatch_id',
      'prior_owner_dispatch_ids',
      'process_incarnation',
      'resume_session',
    ],
  },
  'agent-session-domain.db': { agent_session_records: ['session_id', 'record_json'] },
  'agent-hooks/last-status.db': { rows: ['key', 'value'] },
} as const;

type File = keyof typeof SCHEMA;
type Value = string | number | null;

export type OrcaFixture = {
  home: string;
  dataDir: string;
  ctx: AdapterContext;
  returned: unknown[];
  logged: string[];
  insert(file: File, table: string, row: Record<string, Value>): void;
  sql(file: File, statement: string): void;
  dispatch(id: string, row: Record<string, Value>, reason?: string): void;
  message(id: string, row: Record<string, Value>, dispatchId?: string): void;
  session(sid: string, nativeIds: string[], extra?: Record<string, unknown>): void;
  pane(key: string, value: Record<string, unknown>): void;
  dispose(): void;
};

export function createOrcaFixture(files: File[] = Object.keys(SCHEMA) as File[]): OrcaFixture {
  const home = mkdtempSync(join(tmpdir(), 'runwire-orca-'));
  const dataDir = join(home, 'orca-data');
  mkdirSync(join(dataDir, 'agent-hooks'), { recursive: true });

  const sql = (file: File, statement: string, params: Value[] = []) => {
    const db = new Database(join(dataDir, file));
    db.run(statement, params);
    db.close();
  };
  for (const file of files) {
    for (const [table, columns] of Object.entries(SCHEMA[file])) {
      sql(file, `CREATE TABLE ${table} (${(columns as string[]).join(', ')})`);
    }
  }
  const insert = (file: File, table: string, row: Record<string, Value>) => {
    const names = Object.keys(row);
    sql(
      file,
      `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
      Object.values(row),
    );
  };

  const returned: unknown[] = [];
  const logged: string[] = [];
  const log = (message: string) => logged.push(message);
  const fs = createBunFs();
  const ctx: AdapterContext = {
    home,
    platform: 'darwin',
    env: { ORCA_USER_DATA_PATH: dataDir },
    privacy: { titles: true },
    log: { info: log, warn: log, error: log },
    fs: {
      ...fs,
      openSqliteReadonly(path) {
        const reader = fs.openSqliteReadonly(path);
        return {
          all<T = Record<string, unknown>>(statement: string, params?: unknown[]): T[] {
            const rows = reader.all<T>(statement, params);
            returned.push(...rows);
            return rows;
          },
          close: () => reader.close(),
        };
      },
    },
  };

  return {
    home,
    dataDir,
    ctx,
    returned,
    logged,
    insert,
    sql,
    dispatch(id, row, reason = 'user_default') {
      insert('orchestration.db', 'dispatch_contexts', { id, run_id: 'run_a', ...row });
      insert('orchestration.db', 'worker_dispatches', {
        dispatch_id: id,
        start_options: JSON.stringify({ mode: { reason, detail: 'Started' } }),
      });
    },
    message(id, row, dispatchId) {
      insert('orchestration.db', 'messages', { id, type: 'status', ...row });
      if (dispatchId) {
        insert('orchestration.db', 'message_dispatch_provenance', {
          message_id: id,
          dispatch_id: dispatchId,
        });
      }
    },
    session(sid, nativeIds, extra = {}) {
      insert('agent-session-domain.db', 'agent_session_records', {
        session_id: sid,
        record_json: JSON.stringify({
          providerHandleChain: nativeIds.map((nativeId) => ({ handle: { nativeId } })),
          ...extra,
        }),
      });
    },
    pane(key, value) {
      insert('agent-hooks/last-status.db', 'rows', {
        key: `row-${key}`,
        value: JSON.stringify({ paneKey: key, ...value }),
      });
    },
    dispose: () => rmSync(home, { recursive: true, force: true }),
  };
}
