import type { Database, SQLQueryBindings } from 'bun:sqlite';
import { z } from 'zod';
import type { SessionLinkEndpoint, SessionLinkKind, SessionLinkRecord } from '../contract/links';
import type {
  ApiLauncher,
  ApiLinkGroup,
  ApiLinkPeer,
  ApiMessagePeer,
  ApiPeerActivity,
  ApiSessionLinks,
  LinkCoverageRow,
  SessionLinkStatus,
} from './link-types';
import type { ApiSessionLauncher } from './read';

const ONE_SECOND_SLACK_MS = 999;
const RECEIPT_RETURN_SLACK_MS = 2000;
const DEFAULT_PEER_LIMIT = 50;
const MAX_PEER_LIMIT = 500;

const opaqueId = z
  .string()
  .max(200)
  .regex(/^[^\s\p{Cc}]+$/u);
const slug = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/);

const endpointSchema = z.object({
  nativeId: opaqueId.optional(),
  identityMayHaveChanged: z.boolean().optional(),
  sameAs: z.object({ linkId: opaqueId, side: z.enum(['from', 'to']) }).optional(),
  missingReason: slug.optional(),
}) satisfies z.ZodType<SessionLinkEndpoint>;

const recordSchema = z.object({
  id: opaqueId,
  kind: z.enum(['launch', 'assignment', 'message']),
  at: z.iso.datetime({ offset: true }),
  from: endpointSchema,
  to: endpointSchema,
  dispatchId: slug.optional(),
  messageType: slug.optional(),
}) satisfies z.ZodType<SessionLinkRecord>;

function upsertSideSql(side: 'from' | 'to'): string {
  const id = `${side}_native_id`;
  const changed = `${side}_may_have_changed`;
  const keepsStored = `(excluded.${id} IS NULL OR (excluded.${id} <> ${id} AND excluded.${changed} = 1))`;
  return `
    ${id} = CASE WHEN ${id} IS NOT NULL AND ${keepsStored} THEN ${id} ELSE excluded.${id} END,
    ${changed} = CASE
      WHEN ${id} IS NOT NULL AND ${keepsStored} THEN ${changed}
      WHEN ${id} = excluded.${id} THEN MIN(${changed}, excluded.${changed})
      ELSE excluded.${changed} END,
    ${side}_missing_reason = CASE
      WHEN COALESCE(excluded.${id}, ${id}) IS NOT NULL THEN NULL
      ELSE excluded.${side}_missing_reason END,
    ${side}_same_as_link = COALESCE(excluded.${side}_same_as_link, ${side}_same_as_link),
    ${side}_same_as_side = COALESCE(excluded.${side}_same_as_side, ${side}_same_as_side)`;
}

const UPSERT_LINK_SQL = `
  INSERT INTO session_links (
    id, source, recorded_kind, at, dispatch_id, message_type,
    from_native_id, from_may_have_changed, from_same_as_link, from_same_as_side, from_missing_reason,
    to_native_id, to_may_have_changed, to_same_as_link, to_same_as_side, to_missing_reason,
    kind, status
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unresolved')
  ON CONFLICT(id) DO UPDATE SET
    source = excluded.source,
    recorded_kind = excluded.recorded_kind,
    at = excluded.at,
    dispatch_id = COALESCE(excluded.dispatch_id, dispatch_id),
    message_type = COALESCE(excluded.message_type, message_type),
    ${upsertSideSql('from')},
    ${upsertSideSql('to')}`;

function endpointParams(e: SessionLinkEndpoint): SQLQueryBindings[] {
  return [
    e.nativeId ?? null,
    e.identityMayHaveChanged === true ? 1 : 0,
    e.sameAs?.linkId ?? null,
    e.sameAs?.side ?? null,
    e.nativeId === undefined ? (e.missingReason ?? null) : null,
  ];
}

export function recordSessionLinks(
  db: Database,
  sourceId: string,
  links: SessionLinkRecord[],
): { recorded: number; skipped: number } {
  let recorded = 0;
  let skipped = 0;
  const run = db.transaction(() => {
    const upsert = db.query(UPSERT_LINK_SQL);
    for (const link of links) {
      const parsed = recordSchema.safeParse(link);
      if (!parsed.success) {
        skipped++;
        continue;
      }
      const r = parsed.data;
      upsert.run(
        r.id,
        sourceId,
        r.kind,
        new Date(r.at).toISOString(),
        r.dispatchId ?? null,
        r.messageType ?? null,
        ...endpointParams(r.from),
        ...endpointParams(r.to),
        r.kind,
      );
      recorded++;
    }
  });
  run();
  return { recorded, skipped };
}

type LinkRow = {
  id: string;
  source: string;
  recorded_kind: SessionLinkKind;
  at: string;
  dispatch_id: string | null;
  from_native_id: string | null;
  from_may_have_changed: number;
  from_same_as_link: string | null;
  from_same_as_side: string | null;
  from_missing_reason: string | null;
  to_native_id: string | null;
  to_may_have_changed: number;
  to_same_as_link: string | null;
  to_same_as_side: string | null;
  to_missing_reason: string | null;
  kind: string;
  status: string;
  reason: string | null;
  from_session_id: string | null;
  to_session_id: string | null;
  from_step_seq: number | null;
};

type Who = 'sender' | 'receiver';

type Failure =
  | 'not-imported'
  | 'identity-unverified'
  | 'started-later'
  | 'start-unknown'
  | 'ambiguous'
  | 'missing';

type Side =
  | { sessionId: string; stepSeq: number | null }
  | { sessionId: null; failure: Failure; missingReason: string | null };

type Endpoint = {
  nativeId: string | null;
  mayHaveChanged: boolean;
  sameAsLink: string | null;
  sameAsSide: string | null;
  missingReason: string | null;
};

type Receipt = {
  sessionId: string;
  calledMs: number;
  returnedMs: number;
  stepSeq: number | null;
};

type SessionIndex = {
  byNativeId: Map<string, string[]>;
  startedMs: Map<string, number>;
};

type Resolution = { from: Side; to: Side };

function nativeIdOf(sessionId: string): string {
  return sessionId.slice(sessionId.lastIndexOf(':') + 1);
}

function toMs(value: string | null): number {
  return value === null ? Number.NaN : Date.parse(value);
}

function failed(failure: Failure, missingReason: string | null = null): Side {
  return { sessionId: null, failure, missingReason };
}

function endpointOf(row: LinkRow, side: 'from' | 'to'): Endpoint {
  return {
    nativeId: row[`${side}_native_id`],
    mayHaveChanged: row[`${side}_may_have_changed`] === 1,
    sameAsLink: row[`${side}_same_as_link`],
    sameAsSide: row[`${side}_same_as_side`],
    missingReason: row[`${side}_missing_reason`],
  };
}

function loadSessionIndex(db: Database): SessionIndex {
  const rows = db.query('SELECT id, started_at FROM sessions').all() as {
    id: string;
    started_at: string | null;
  }[];
  const byNativeId = new Map<string, string[]>();
  const startedMs = new Map<string, number>();
  for (const row of rows) {
    startedMs.set(row.id, toMs(row.started_at));
    if (row.id.includes('/')) continue;
    const nativeId = nativeIdOf(row.id);
    const hits = byNativeId.get(nativeId);
    if (hits) hits.push(row.id);
    else byNativeId.set(nativeId, [row.id]);
  }
  return { byNativeId, startedMs };
}

function receiptKey(source: string, dispatchId: string): string {
  return JSON.stringify([source, dispatchId]);
}

function stepKey(sessionId: string, callId: string | null): string {
  return JSON.stringify([sessionId, callId]);
}

function loadReceiptStepSeqs(db: Database): Map<string, number> {
  const rows = db
    .query(
      `SELECT session_id, call_id, MIN(seq) AS seq FROM steps
       WHERE kind = 'tool' AND call_id IS NOT NULL
         AND session_id IN (SELECT session_id FROM dispatch_receipts)
       GROUP BY session_id, call_id`,
    )
    .all() as { session_id: string; call_id: string; seq: number }[];
  return new Map(rows.map((r) => [stepKey(r.session_id, r.call_id), r.seq]));
}

function loadReceipts(db: Database): Map<string, Receipt[]> {
  const rows = db
    .query(
      `SELECT session_id, source, dispatch_id, call_id, called_at, returned_at
       FROM dispatch_receipts ORDER BY session_id`,
    )
    .all() as {
    session_id: string;
    source: string;
    dispatch_id: string;
    call_id: string | null;
    called_at: string | null;
    returned_at: string | null;
  }[];
  const stepSeqs = loadReceiptStepSeqs(db);
  const map = new Map<string, Receipt[]>();
  for (const row of rows) {
    const key = receiptKey(row.source, row.dispatch_id);
    const receipt = {
      sessionId: row.session_id,
      calledMs: toMs(row.called_at),
      returnedMs: toMs(row.returned_at),
      stepSeq: stepSeqs.get(stepKey(row.session_id, row.call_id)) ?? null,
    };
    const list = map.get(key);
    if (list) list.push(receipt);
    else map.set(key, [receipt]);
  }
  return map;
}

function resolveNative(index: SessionIndex, e: Endpoint, atMs: number, who: Who): Side {
  if (e.nativeId === null) return failed('missing', e.missingReason);
  const hits = index.byNativeId.get(e.nativeId) ?? [];
  const sessionId = hits[0];
  if (sessionId === undefined) {
    return failed(e.mayHaveChanged ? 'identity-unverified' : 'not-imported');
  }
  if (hits.length > 1) return failed('ambiguous');
  if (who === 'sender' || e.mayHaveChanged) {
    const started = index.startedMs.get(sessionId) ?? Number.NaN;
    if (Number.isNaN(started)) {
      if (e.mayHaveChanged) return failed('start-unknown');
    } else if (started > atMs + ONE_SECOND_SLACK_MS) {
      return failed('started-later');
    }
  }
  return { sessionId, stepSeq: null };
}

function resolveDispatchSender(
  index: SessionIndex,
  receipts: Receipt[],
  row: LinkRow,
  receiver: Side,
): Side {
  const atMs = toMs(row.at);
  const native = resolveNative(index, endpointOf(row, 'from'), atMs, 'sender');
  const valid = receipts.filter(
    (r) =>
      r.calledMs <= atMs + ONE_SECOND_SLACK_MS &&
      atMs <= r.returnedMs + RECEIPT_RETURN_SLACK_MS &&
      r.sessionId !== receiver.sessionId &&
      (receiver.sessionId !== null || nativeIdOf(r.sessionId) !== row.to_native_id),
  );
  if (valid.length === 0) return native;
  const chosen =
    valid.length === 1 ? valid[0] : valid.find((r) => r.sessionId === native.sessionId);
  if (chosen === undefined) return failed('ambiguous');
  return { sessionId: chosen.sessionId, stepSeq: chosen.stepSeq };
}

function resolveMessageSide(
  index: SessionIndex,
  dispatches: Map<string, Resolution>,
  row: LinkRow,
  side: 'from' | 'to',
): Side {
  const endpoint = endpointOf(row, side);
  const referenced =
    endpoint.sameAsLink === null
      ? undefined
      : dispatches.get(endpoint.sameAsLink)?.[endpoint.sameAsSide === 'to' ? 'to' : 'from'];
  if (referenced && referenced.sessionId !== null) {
    return { sessionId: referenced.sessionId, stepSeq: null };
  }
  const who = side === 'from' ? 'sender' : 'receiver';
  const own = resolveNative(index, endpoint, toMs(row.at), who);
  if (endpoint.nativeId !== null || referenced === undefined) return own;
  return referenced.failure === 'missing'
    ? failed('missing', endpoint.missingReason ?? referenced.missingReason)
    : referenced;
}

function reasonFor(side: Side, who: Who): string | null {
  if (side.sessionId !== null) return null;
  if (side.failure === 'ambiguous') return `ambiguous-${who}`;
  if (side.failure === 'missing') return side.missingReason ?? `${who}-unknown`;
  return `${who}-${side.failure}`;
}

function statusOf(r: Resolution): { status: SessionLinkStatus; reason: string | null } {
  if (r.from.sessionId !== null && r.to.sessionId !== null) {
    return r.from.sessionId === r.to.sessionId
      ? { status: 'unresolved', reason: 'self-link' }
      : { status: 'linked', reason: null };
  }
  const pending = [r.from, r.to].every(
    (side) => side.sessionId !== null || side.failure === 'not-imported',
  );
  return {
    status: pending ? 'pending' : 'unresolved',
    reason: reasonFor(r.from, 'sender') ?? reasonFor(r.to, 'receiver'),
  };
}

type Outcome = {
  row: LinkRow;
  kind: SessionLinkKind;
  status: SessionLinkStatus;
  reason: string | null;
  resolution: Resolution;
};

function demoteRepeatedLaunches(outcomes: Outcome[]): void {
  const launches = outcomes
    .filter((o) => o.kind === 'launch' && o.status === 'linked')
    .sort((a, b) => toMs(a.row.at) - toMs(b.row.at) || (a.row.id < b.row.id ? -1 : 1));
  const launched = new Set<string>();
  for (const outcome of launches) {
    const receiver = outcome.resolution.to.sessionId as string;
    if (launched.has(receiver)) outcome.kind = 'assignment';
    else launched.add(receiver);
  }
}

export function resolveSessionLinks(db: Database): void {
  const run = db.transaction(() => {
    const rows = db.query('SELECT * FROM session_links ORDER BY id').all() as LinkRow[];
    if (rows.length === 0) return;
    const index = loadSessionIndex(db);
    const receipts = loadReceipts(db);
    const dispatches = new Map<string, Resolution>();
    const outcomes: Outcome[] = [];
    const add = (row: LinkRow, resolution: Resolution) => {
      outcomes.push({ row, kind: row.recorded_kind, resolution, ...statusOf(resolution) });
    };

    for (const row of rows) {
      if (row.recorded_kind === 'message') continue;
      const to = resolveNative(index, endpointOf(row, 'to'), toMs(row.at), 'receiver');
      const claims =
        row.dispatch_id === null
          ? []
          : (receipts.get(receiptKey(row.source, row.dispatch_id)) ?? []);
      const resolution = { from: resolveDispatchSender(index, claims, row, to), to };
      dispatches.set(row.id, resolution);
      add(row, resolution);
    }
    for (const row of rows) {
      if (row.recorded_kind !== 'message') continue;
      add(row, {
        from: resolveMessageSide(index, dispatches, row, 'from'),
        to: resolveMessageSide(index, dispatches, row, 'to'),
      });
    }

    demoteRepeatedLaunches(outcomes);

    const update = db.query(
      `UPDATE session_links SET kind = ?, status = ?, reason = ?, from_session_id = ?,
         to_session_id = ?, from_step_seq = ? WHERE id = ?`,
    );
    for (const { row, kind, status, reason, resolution } of outcomes) {
      const fromId = resolution.from.sessionId;
      const toId = resolution.to.sessionId;
      const stepSeq = resolution.from.sessionId === null ? null : resolution.from.stepSeq;
      if (
        row.kind === kind &&
        row.status === status &&
        row.reason === reason &&
        row.from_session_id === fromId &&
        row.to_session_id === toId &&
        row.from_step_seq === stepSeq
      ) {
        continue;
      }
      update.run(kind, status, reason, fromId, toId, stepSeq, row.id);
    }
  });
  run.immediate();
}

export function readLinkCoverage(db: Database): LinkCoverageRow[] {
  return db
    .query(
      `SELECT source, kind, status, reason, COUNT(*) AS count FROM session_links
       GROUP BY source, kind, status, reason ORDER BY source, kind, status, reason`,
    )
    .all() as LinkCoverageRow[];
}

type PeerRow = {
  id: string;
  title: string | null;
  project_name: string | null;
  harness_id: string;
  harness_display_name: string;
  started_at: string | null;
};

const PEER_COLUMNS = `peer.id AS id, peer.title AS title, p.name AS project_name,
  h.id AS harness_id, h.display_name AS harness_display_name, peer.started_at AS started_at`;

function peerJoins(on: string): string {
  return `JOIN sessions peer ON peer.id = ${on}
    JOIN harnesses h ON h.id = peer.harness_id
    LEFT JOIN projects p ON p.key = peer.project_key`;
}

function peerName(row: PeerRow): string {
  return row.title ?? row.project_name ?? row.id;
}

function toPeer(row: PeerRow): ApiLinkPeer {
  return {
    id: row.id,
    name: peerName(row),
    harness: { id: row.harness_id, displayName: row.harness_display_name },
    startedAt: row.started_at,
  };
}

type ActivityRow = PeerRow & {
  count: number;
  first_at: string;
  last_at: string;
  total: number;
};

function readActivity(
  db: Database,
  sessionId: string,
  direction: 'from' | 'to',
  kind: SessionLinkKind,
  limit: number,
): ApiLinkGroup<ApiPeerActivity> {
  const self = `l.${direction}_session_id`;
  const other = `l.${direction === 'from' ? 'to' : 'from'}_session_id`;
  const rows = db
    .query(
      `SELECT ${PEER_COLUMNS}, COUNT(*) AS count, MIN(l.at) AS first_at, MAX(l.at) AS last_at,
         COUNT(*) OVER () AS total
       FROM session_links l ${peerJoins(other)}
       WHERE ${self} = ? AND l.kind = ? AND l.status = 'linked'
       GROUP BY peer.id ORDER BY last_at DESC, peer.id LIMIT ?`,
    )
    .all(sessionId, kind, limit) as ActivityRow[];
  return {
    total: rows[0]?.total ?? 0,
    items: rows.map((r) => ({
      peer: toPeer(r),
      count: r.count,
      firstAt: r.first_at,
      lastAt: r.last_at,
    })),
  };
}

function readMessages(
  db: Database,
  sessionId: string,
  limit: number,
): ApiLinkGroup<ApiMessagePeer> {
  const rows = db
    .query(
      `SELECT ${PEER_COLUMNS}, SUM(l.from_session_id = ?1) AS sent,
         SUM(l.to_session_id = ?1) AS received, MIN(l.at) AS first_at, MAX(l.at) AS last_at,
         COUNT(*) OVER () AS total
       FROM session_links l
       ${peerJoins('CASE WHEN l.from_session_id = ?1 THEN l.to_session_id ELSE l.from_session_id END')}
       WHERE (l.from_session_id = ?1 OR l.to_session_id = ?1)
         AND l.kind = 'message' AND l.status = 'linked'
       GROUP BY peer.id ORDER BY last_at DESC, peer.id LIMIT ?2`,
    )
    .all(sessionId, limit) as (ActivityRow & { sent: number; received: number })[];
  return {
    total: rows[0]?.total ?? 0,
    items: rows.map((r) => ({
      peer: toPeer(r),
      sent: r.sent,
      received: r.received,
      firstAt: r.first_at,
      lastAt: r.last_at,
    })),
  };
}

function readLauncher(db: Database, sessionId: string): ApiLauncher | null {
  const row = db
    .query(
      `SELECT ${PEER_COLUMNS}, l.source AS source, l.at AS at, l.from_step_seq AS step_seq
       FROM session_links l ${peerJoins('l.from_session_id')}
       WHERE l.to_session_id = ? AND l.kind = 'launch' AND l.status = 'linked'`,
    )
    .get(sessionId) as (PeerRow & { source: string; at: string; step_seq: number | null }) | null;
  return row === null
    ? null
    : { ...toPeer(row), source: row.source, at: row.at, stepSeq: row.step_seq };
}

export function readSessionLinks(
  db: Database,
  sessionId: string,
  opts: { limit?: number } = {},
): ApiSessionLinks | null {
  if (db.query('SELECT 1 FROM sessions WHERE id = ?').get(sessionId) === null) return null;
  const limit = Number.isInteger(opts.limit)
    ? Math.min(Math.max(opts.limit as number, 1), MAX_PEER_LIMIT)
    : DEFAULT_PEER_LIMIT;
  return {
    launchedBy: readLauncher(db, sessionId),
    launched: readActivity(db, sessionId, 'from', 'launch', limit),
    assignedBy: readActivity(db, sessionId, 'to', 'assignment', limit),
    assigned: readActivity(db, sessionId, 'from', 'assignment', limit),
    messages: readMessages(db, sessionId, limit),
  };
}

export function collectLaunchers(
  db: Database,
  sessionIds: string[],
): Map<string, ApiSessionLauncher> {
  const placeholders = sessionIds.map(() => '?').join(',');
  const rows = db
    .query(
      `SELECT ${PEER_COLUMNS}, l.to_session_id AS launched_id, l.source AS source
       FROM session_links l ${peerJoins('l.from_session_id')}
       WHERE l.to_session_id IN (${placeholders}) AND l.kind = 'launch' AND l.status = 'linked'`,
    )
    .all(...sessionIds) as (PeerRow & { launched_id: string; source: string })[];
  return new Map(
    rows.map((r) => {
      const { id, name, harness } = toPeer(r);
      return [r.launched_id, { id, name, harness, source: r.source }];
    }),
  );
}

export function collectLaunchedCounts(db: Database, sessionIds: string[]): Map<string, number> {
  const placeholders = sessionIds.map(() => '?').join(',');
  const rows = db
    .query(
      `SELECT l.from_session_id AS id, COUNT(DISTINCT l.to_session_id) AS count
       FROM session_links l JOIN sessions peer ON peer.id = l.to_session_id
       WHERE l.from_session_id IN (${placeholders}) AND l.kind = 'launch' AND l.status = 'linked'
       GROUP BY l.from_session_id`,
    )
    .all(...sessionIds) as { id: string; count: number }[];
  return new Map(rows.map((r) => [r.id, r.count]));
}
