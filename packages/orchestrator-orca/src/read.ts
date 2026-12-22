import type { AdapterContext, SqliteReader } from '@runwire/core';
import { isoTime, nativeIdFrom, processStartTime, recordId, text } from './values';

export type Tally = { malformed: number; unsupported: boolean; failed: boolean };

export type Dispatch = {
  id: string;
  at: string;
  order: number;
  runId?: string;
  creatorSid?: string;
  creatorPane?: string;
  creatorHandle?: string;
  assigneeSid?: string;
  assigneePane?: string;
  assigneeHandle?: string;
  incarnation?: string;
  followUp: boolean;
  launchReason: boolean;
};

export type Message = {
  id: string;
  at: string;
  order: number;
  from: string;
  to: string;
  type: unknown;
  senderPane?: string;
  dispatchId?: string;
};

export type Resource = {
  nativeId: string;
  owner?: string;
  incarnation?: string;
  dispatchIds: Set<string>;
};

export type SessionRecord = { nativeId?: string; changed: boolean };

export type PaneStatus = { nativeId: string; startedAt?: string; sessionMatches: boolean };

export type OrcaData = {
  dispatches: Dispatch[];
  messages: Message[];
  resources: Resource[];
  sessions: Map<string, SessionRecord>;
  panes: Map<string, PaneStatus[]>;
};

type Row = Record<string, unknown>;

function columnsOf(db: SqliteReader, table: string): Set<string> {
  return new Set(
    db.all<{ name: string }>('SELECT name FROM pragma_table_info(?)', [table]).map((c) => c.name),
  );
}

function has(columns: Set<string>, ...names: string[]): boolean {
  return names.every((name) => columns.has(name));
}

function pick(columns: Set<string>, alias: string, name: string): string {
  return columns.has(name) ? `${alias}.${name} AS ${name}` : `NULL AS ${name}`;
}

export function withDb(
  ctx: AdapterContext,
  path: string,
  tally: Tally,
  use: (db: SqliteReader) => void,
): void {
  let db: SqliteReader | undefined;
  try {
    db = ctx.fs.openSqliteReadonly(path);
    use(db);
  } catch {
    tally.failed = true;
  } finally {
    try {
      db?.close();
    } catch {
      tally.failed = true;
    }
  }
}

function guarded(tally: Tally, use: () => void): void {
  try {
    use();
  } catch {
    tally.failed = true;
  }
}

function readDispatches(db: SqliteReader, data: OrcaData, tally: Tally): void {
  const columns = columnsOf(db, 'dispatch_contexts');
  if (!has(columns, 'id', 'created_at')) {
    tally.unsupported = true;
    return;
  }
  const workers = columnsOf(db, 'worker_dispatches');
  const canClassify =
    has(workers, 'dispatch_id', 'start_options') && columns.has('follow_up_of_dispatch_id');
  const identity = [
    'creator_orca_session_id',
    'creator_pane_key',
    'assignee_orca_session_id',
    'assignee_pane_key',
  ];
  if (!canClassify || !has(columns, ...identity)) tally.unsupported = true;
  const optional = [
    'run_id',
    ...identity,
    'creator_handle',
    'assignee_handle',
    'process_incarnation',
  ].map((name) => pick(columns, 'd', name));
  const followUp = columns.has('follow_up_of_dispatch_id')
    ? 'd.follow_up_of_dispatch_id IS NOT NULL'
    : '1';
  const reason = canClassify
    ? `EXISTS (SELECT 1 FROM worker_dispatches w WHERE w.dispatch_id = d.id
         AND CASE WHEN json_valid(w.start_options)
           THEN json_extract(w.start_options, '$.mode.reason') IN ('user_default', 'chat_lineage')
         END)`
    : '0';
  const badOptions = canClassify
    ? `EXISTS (SELECT 1 FROM worker_dispatches w WHERE w.dispatch_id = d.id
         AND w.start_options IS NOT NULL AND NOT json_valid(w.start_options))`
    : '0';
  const rows = db.all<Row>(
    `SELECT d.id AS id, d.created_at AS created_at, d.rowid AS position, ${optional.join(', ')},
       ${followUp} AS follow_up, ${reason} AS launch_reason,
       ${badOptions} AS bad_options
     FROM dispatch_contexts d`,
  );
  for (const row of rows) {
    const id = recordId(row.id);
    const at = isoTime(row.created_at);
    if (id === undefined || at === undefined) {
      tally.malformed += 1;
      continue;
    }
    if (row.bad_options) tally.malformed += 1;
    data.dispatches.push({
      id,
      at,
      order: Number(row.position),
      runId: text(row.run_id),
      creatorSid: text(row.creator_orca_session_id),
      creatorPane: text(row.creator_pane_key),
      creatorHandle: text(row.creator_handle),
      assigneeSid: text(row.assignee_orca_session_id),
      assigneePane: text(row.assignee_pane_key),
      assigneeHandle: text(row.assignee_handle),
      incarnation: text(row.process_incarnation),
      followUp: Boolean(row.follow_up),
      launchReason: Boolean(row.launch_reason),
    });
  }
}

function readMessages(db: SqliteReader, data: OrcaData, tally: Tally): void {
  const columns = columnsOf(db, 'messages');
  if (!has(columns, 'id', 'created_at', 'from_handle', 'to_handle')) {
    tally.unsupported = true;
    return;
  }
  const provenance = has(columnsOf(db, 'message_dispatch_provenance'), 'message_id', 'dispatch_id')
    ? '(SELECT p.dispatch_id FROM message_dispatch_provenance p WHERE p.message_id = m.id LIMIT 1)'
    : 'NULL';
  const rows = db.all<Row>(
    `SELECT m.id AS id, m.created_at AS created_at, m.rowid AS position,
       m.from_handle AS from_handle, m.to_handle AS to_handle,
       ${pick(columns, 'm', 'type')}, ${pick(columns, 'm', 'sender_pane_key')},
       ${provenance} AS dispatch_id
     FROM messages m`,
  );
  for (const row of rows) {
    const id = recordId(row.id);
    const at = isoTime(row.created_at);
    const from = text(row.from_handle);
    const to = text(row.to_handle);
    if (id === undefined || at === undefined || from === undefined || to === undefined) {
      tally.malformed += 1;
      continue;
    }
    data.messages.push({
      id,
      at,
      order: Number(row.position),
      from,
      to,
      type: row.type,
      senderPane: text(row.sender_pane_key),
      dispatchId: text(row.dispatch_id),
    });
  }
}

function readResources(db: SqliteReader, data: OrcaData, tally: Tally): void {
  const columns = columnsOf(db, 'worker_terminal_resources');
  if (columns.size === 0) return;
  if (!has(columns, 'resume_session') || !has(columns, 'origin_dispatch_id')) {
    tally.unsupported = true;
    return;
  }
  const priors = columns.has('prior_owner_dispatch_ids')
    ? `(SELECT group_concat(j.value) FROM json_each(
         CASE WHEN json_valid(r.prior_owner_dispatch_ids) THEN r.prior_owner_dispatch_ids
         ELSE '[]' END) j WHERE j.type = 'text')`
    : 'NULL';
  const rows = db.all<Row>(
    `SELECT r.origin_dispatch_id AS origin, ${pick(columns, 'r', 'owner_dispatch_id')},
       ${pick(columns, 'r', 'process_incarnation')}, ${priors} AS priors,
       json_valid(r.resume_session) AS valid,
       CASE WHEN json_valid(r.resume_session)
         THEN json_extract(r.resume_session, '$.providerSession.id') END AS provider_id
     FROM worker_terminal_resources r
     WHERE r.resume_session IS NOT NULL`,
  );
  for (const row of rows) {
    if (!row.valid) tally.malformed += 1;
    const nativeId = nativeIdFrom(row.provider_id);
    if (nativeId === undefined) continue;
    const owner = text(row.owner_dispatch_id);
    const ids = [text(row.origin), owner, ...(text(row.priors)?.split(',') ?? [])];
    data.resources.push({
      nativeId,
      owner,
      incarnation: text(row.process_incarnation),
      dispatchIds: new Set(ids.filter((id): id is string => id !== undefined)),
    });
  }
}

export function readOrchestration(db: SqliteReader, data: OrcaData, tally: Tally): void {
  guarded(tally, () => readDispatches(db, data, tally));
  guarded(tally, () => readMessages(db, data, tally));
  guarded(tally, () => readResources(db, data, tally));
}

export function readSessions(db: SqliteReader, data: OrcaData, tally: Tally): void {
  if (!has(columnsOf(db, 'agent_session_records'), 'session_id', 'record_json')) {
    tally.unsupported = true;
    return;
  }
  const records = db.all<Row>(
    `SELECT session_id, json_valid(record_json) AS valid,
       CASE WHEN json_valid(record_json)
         THEN json_type(record_json, '$.providerSwitchDivider') IS NOT NULL END AS switched
     FROM agent_session_records`,
  );
  const links = db.all<Row>(
    `SELECT r.session_id AS session_id,
       CASE WHEN l.type = 'object' THEN json_extract(l.value, '$.handle.nativeId') END AS native_id,
       CASE WHEN l.type = 'object' THEN json_extract(l.value, '$.handle.sessionId') END
         AS handle_session_id
     FROM agent_session_records r,
       json_each(CASE WHEN json_valid(r.record_json) THEN r.record_json ELSE '{}' END,
         '$.providerHandleChain') l
     ORDER BY r.session_id, CAST(l.key AS INTEGER)`,
  );
  const last = new Map<string, string | undefined>();
  const distinct = new Map<string, Set<string>>();
  for (const link of links) {
    const sid = text(link.session_id);
    if (sid === undefined) continue;
    const nativeId = nativeIdFrom(link.native_id) ?? nativeIdFrom(link.handle_session_id);
    last.set(sid, nativeId);
    if (nativeId === undefined) continue;
    const ids = distinct.get(sid) ?? new Set();
    distinct.set(sid, ids.add(nativeId));
  }
  for (const record of records) {
    const sid = text(record.session_id);
    if (!record.valid) tally.malformed += 1;
    if (sid === undefined) continue;
    data.sessions.set(sid, {
      nativeId: last.get(sid),
      changed: Boolean(record.switched) || (distinct.get(sid)?.size ?? 0) > 1,
    });
  }
}

export function readPanes(db: SqliteReader, data: OrcaData, tally: Tally): void {
  if (!has(columnsOf(db, 'rows'), 'value')) {
    tally.unsupported = true;
    return;
  }
  const field = (path: string) =>
    `CASE WHEN json_valid(value) THEN json_extract(value, '${path}') END`;
  const rows = db.all<Row>(
    `SELECT json_valid(value) AS valid, ${field('$.paneKey')} AS pane,
       ${field('$.providerSession.id')} AS provider_id,
       ${field('$.agentPresence.process.startTime')} AS start_time,
       ${field('$.agentPresence.session')} = ${field('$.providerSession.id')} AS session_matches
     FROM rows`,
  );
  for (const row of rows) {
    if (!row.valid) tally.malformed += 1;
    const pane = text(row.pane);
    const nativeId = nativeIdFrom(row.provider_id);
    if (pane === undefined || nativeId === undefined) continue;
    const statuses = data.panes.get(pane) ?? [];
    statuses.push({
      nativeId,
      startedAt: processStartTime(row.start_time),
      sessionMatches: Boolean(row.session_matches),
    });
    data.panes.set(pane, statuses);
  }
}
