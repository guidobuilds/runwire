import type { Database } from 'bun:sqlite';
import { type ActivityRow, measureActivity } from './active-time';
import { type CallTokensRow, isReportedCall, promptTokens, reportedCost } from './call-facts';
import { profileScopeCte, profileScopeParams } from './profile-scope';
import type {
  ContextMetrics,
  CostSummary,
  ProfileAncestor,
  ProfileContextDescendant,
  ProfileContextResponse,
  ProfileLineage,
  ProfileScopeUsage,
} from './profile-types';

type CallRow = CallTokensRow & { session_id: string; reasoning_output: number | null };

type SessionActivityRow = ActivityRow & { session_id: string };

type NodeRow = {
  id: string;
  parent_id: string | null;
  agent_type: string | null;
  started_at: string | null;
  model_primary: string | null;
  cost_usd: number | null;
  output: number | null;
};

type AncestorRow = {
  id: string;
  parent_id: string | null;
  name: string;
  agent_type: string | null;
  spawn_call_id: string | null;
};

const CALLS_SQL = `
  SELECT st.session_id AS session_id, st.uncached_input, st.cached_input, st.cache_write,
    st.output, st.reasoning_output
  FROM steps st
  WHERE st.kind = 'call' AND st.session_id IN (SELECT id FROM profile_scope)
`;

const ACTIVITY_SQL = `
  SELECT st.session_id, st.at, st.kind, st.tool_category, st.tool_name, st.duration_ms
  FROM steps st
  WHERE st.at IS NOT NULL AND st.session_id IN (SELECT id FROM profile_scope)
`;

const NODES_SQL = `
  SELECT
    s.id, s.parent_id, s.agent_type, s.started_at,
    mp.name AS model_primary, s.cost_usd, s.output
  FROM sessions s
  LEFT JOIN models mp ON mp.id = s.model_primary_id
  WHERE s.id IN (SELECT id FROM profile_scope)
`;

const ANCESTOR_SQL = `
  SELECT s.id, s.parent_id, COALESCE(s.title, p.name, s.id) AS name, s.agent_type, s.spawn_call_id
  FROM sessions s
  LEFT JOIN projects p ON p.key = s.project_key
  WHERE s.id = ?
`;

const LAUNCH_SQL = `
  SELECT call.seq, tool.at
  FROM steps tool
  JOIN steps call ON call.session_id = tool.session_id AND call.kind = 'call'
    AND call.seq = (
      SELECT MAX(seq) FROM steps
      WHERE session_id = tool.session_id AND kind = 'call' AND seq < tool.seq
    )
  WHERE tool.session_id = ? AND tool.kind = 'tool' AND tool.call_id = ?
`;

function sumOrNull(values: readonly (number | null)[]): number | null {
  let total: number | null = null;
  for (const value of values) if (value !== null) total = (total ?? 0) + value;
  return total;
}

function summarize(rows: readonly CallRow[]): ContextMetrics {
  const calls = rows.filter(isReportedCall);
  const observed = calls.filter((row) => promptTokens(row) !== null);
  const prompts = observed.map((row) => promptTokens(row) ?? 0).sort((a, b) => a - b);
  const output = sumOrNull(calls.map((row) => row.output));
  const reasoningOutput = sumOrNull(calls.map((row) => row.reasoning_output));
  const observedCalls = observed.length;
  if (observedCalls === 0) {
    return {
      calls: calls.length,
      observedCalls: 0,
      uncachedInput: null,
      cachedInput: null,
      cacheWrite: null,
      output,
      reasoningOutput,
      promptInput: null,
      avgPromptInput: null,
      p95PromptInput: null,
      peakPromptInput: null,
      cacheReadShare: null,
    };
  }
  const promptInput = prompts.reduce((sum, value) => sum + value, 0);
  const cachedInput = sumOrNull(observed.map((row) => row.cached_input));
  const cacheWrite = sumOrNull(observed.map((row) => row.cache_write));
  return {
    calls: calls.length,
    observedCalls,
    uncachedInput: sumOrNull(observed.map((row) => row.uncached_input)),
    cachedInput,
    cacheWrite: cacheWrite === 0 ? null : cacheWrite,
    output,
    reasoningOutput,
    promptInput,
    avgPromptInput: promptInput / observedCalls,
    p95PromptInput: prompts[Math.ceil(0.95 * observedCalls) - 1] ?? null,
    peakPromptInput: prompts[observedCalls - 1] ?? null,
    cacheReadShare: (cachedInput ?? 0) / promptInput,
  };
}

function groupBySession<T extends { session_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.session_id);
    if (group) group.push(row);
    else groups.set(row.session_id, [row]);
  }
  return groups;
}

function summarizeCost(
  nodes: readonly NodeRow[],
  callsBySession: ReadonlyMap<string, readonly CallRow[]>,
): CostSummary {
  const working = nodes.filter((node) => callsBySession.get(node.id)?.some(isReportedCall));
  const costs = working.flatMap((node) => reportedCost(node.cost_usd, node.output) ?? []);
  return {
    costUsd: sumOrNull(costs),
    reportedSessions: costs.length,
    totalSessions: working.length,
  };
}

function notFromCache(metrics: ContextMetrics): number | null {
  return metrics.promptInput === null ? null : metrics.promptInput - (metrics.cachedInput ?? 0);
}

function share(part: number | null, total: number | null): number | null {
  return part === null || total === null || total === 0 ? null : part / total;
}

function readLineage(db: Database, sessionId: string, tree: ContextMetrics): ProfileLineage | null {
  const ancestors: ProfileAncestor[] = [];
  const visited = new Set([sessionId]);
  const self = db.query(ANCESTOR_SQL).get(sessionId) as AncestorRow | null;
  let parentId = self?.parent_id ?? null;
  while (parentId !== null && !visited.has(parentId)) {
    visited.add(parentId);
    const row = db.query(ANCESTOR_SQL).get(parentId) as AncestorRow | null;
    if (!row) break;
    ancestors.unshift({ id: row.id, name: row.name, agentType: row.agent_type });
    parentId = row.parent_id;
  }
  const root = ancestors[0];
  const parent = ancestors.at(-1);
  if (!self || !root || !parent) return null;
  const launches =
    self.spawn_call_id === null
      ? []
      : (db.query(LAUNCH_SQL).all(parent.id, self.spawn_call_id) as {
          seq: number;
          at: string | null;
        }[]);
  const launch = launches.length === 1 ? launches[0] : undefined;
  const rootMetrics = summarize(
    db
      .query(`${profileScopeCte('tree')}${CALLS_SQL}`)
      .all(...profileScopeParams(root.id)) as CallRow[],
  );
  return {
    ancestors,
    launchedBy: launch ? { sessionId: parent.id, seq: launch.seq, at: launch.at } : null,
    outputShare: share(tree.output, rootMetrics.output),
    notFromCacheShare: share(notFromCache(tree), notFromCache(rootMetrics)),
  };
}

function compareSiblings(a: NodeRow, b: NodeRow): number {
  if (a.started_at !== b.started_at) {
    if (a.started_at === null) return -1;
    if (b.started_at === null) return 1;
    return a.started_at < b.started_at ? -1 : 1;
  }
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

export function readProfileSessionContext(
  db: Database,
  sessionId: string,
): ProfileContextResponse | null {
  const calls = db
    .query(`${profileScopeCte('tree')}${CALLS_SQL}`)
    .all(...profileScopeParams(sessionId)) as CallRow[];
  const nodes = db
    .query(`${profileScopeCte('tree')}${NODES_SQL}`)
    .all(...profileScopeParams(sessionId)) as NodeRow[];

  if (nodes.length === 0) return null;

  const activity = db
    .query(`${profileScopeCte('tree')}${ACTIVITY_SQL}`)
    .all(...profileScopeParams(sessionId)) as SessionActivityRow[];
  const callsBySession = groupBySession(calls);
  const activityBySession = groupBySession(activity);

  const nodeById = new Map<string, NodeRow>();
  for (const node of nodes) nodeById.set(node.id, node);

  const children = new Map<string, NodeRow[]>();
  for (const node of nodes) {
    if (node.parent_id === null || !nodeById.has(node.parent_id)) continue;
    let list = children.get(node.parent_id);
    if (!list) {
      list = [];
      children.set(node.parent_id, list);
    }
    list.push(node);
  }
  for (const list of children.values()) list.sort(compareSiblings);

  const descendants: ProfileContextDescendant[] = [];
  const visited = new Set<string>([sessionId]);
  const walk = (parentId: string, relativeDepth: number): void => {
    const kids = children.get(parentId);
    if (!kids) return;
    for (const kid of kids) {
      if (visited.has(kid.id)) continue;
      visited.add(kid.id);
      descendants.push({
        id: kid.id,
        parentId: kid.parent_id,
        relativeDepth,
        agentType: kid.agent_type,
        startedAt: kid.started_at,
        activeMs: measureActivity(activityBySession.get(kid.id) ?? []).activeMs,
        modelPrimary: kid.model_primary,
        costUsd: reportedCost(kid.cost_usd, kid.output),
        metrics: summarize(callsBySession.get(kid.id) ?? []),
      });
      walk(kid.id, relativeDepth + 1);
    }
  };
  walk(sessionId, 1);

  const usage = (included: readonly NodeRow[]): ProfileScopeUsage => ({
    metrics: summarize(included.flatMap((node) => callsBySession.get(node.id) ?? [])),
    cost: summarizeCost(included, callsBySession),
  });
  const tree = usage(nodes);

  return {
    sessionId,
    own: usage(nodes.filter((node) => node.id === sessionId)),
    subagents: usage(nodes.filter((node) => node.id !== sessionId)),
    tree,
    ...measureActivity(activity),
    lineage: readLineage(db, sessionId, tree.metrics),
    descendants,
  };
}
