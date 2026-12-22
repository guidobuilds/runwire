import type { Database } from 'bun:sqlite';
import { type CallTokensRow, isReportedCall, promptTokens } from './call-facts';
import { profileScopeCte, profileScopeParams } from './profile-scope';
import type { ModelsResponse, ModelUsageEntry } from './profile-types';

type ModelCallRow = CallTokensRow & { session_id: string; model: string | null };

const CALLS_SQL = `
  SELECT st.session_id, m.name AS model,
    st.uncached_input, st.cached_input, st.cache_write, st.output
  FROM steps st
  JOIN profile_scope ps ON ps.id = st.session_id
  LEFT JOIN models m ON m.id = st.model_id
  WHERE st.kind = 'call'
`;

type Usage = {
  calls: number;
  inputTokens: number;
  cachedInput: number;
  outputTokens: number;
  sessions: Set<string>;
};

export function readProfileModels(db: Database, sessionId: string): ModelsResponse | null {
  const exists = db.query('SELECT 1 FROM sessions WHERE id = ?').get(sessionId);
  if (!exists) return null;
  const rows = db
    .query(`${profileScopeCte('tree')}${CALLS_SQL}`)
    .all(...profileScopeParams(sessionId)) as ModelCallRow[];

  const byModel = new Map<string, Usage>();
  let outputTokens = 0;
  for (const row of rows) {
    if (!isReportedCall(row)) continue;
    const name = row.model ?? 'unknown';
    let usage = byModel.get(name);
    if (!usage) {
      usage = { calls: 0, inputTokens: 0, cachedInput: 0, outputTokens: 0, sessions: new Set() };
      byModel.set(name, usage);
    }
    usage.calls += 1;
    usage.inputTokens += promptTokens(row) ?? 0;
    usage.cachedInput += row.cached_input ?? 0;
    usage.outputTokens += row.output ?? 0;
    usage.sessions.add(row.session_id);
    outputTokens += row.output ?? 0;
  }

  const models = [...byModel].map(([model, usage]): ModelUsageEntry => {
    const usedBySession = usage.sessions.has(sessionId);
    const reportsPrompt = usage.inputTokens > 0;
    return {
      model,
      calls: usage.calls,
      inputTokens: reportsPrompt ? usage.inputTokens : null,
      cacheReadShare: reportsPrompt ? usage.cachedInput / usage.inputTokens : null,
      outputTokens: usage.outputTokens,
      share: outputTokens === 0 ? 0 : usage.outputTokens / outputTokens,
      usedBySession,
      subagentCount: usage.sessions.size - (usedBySession ? 1 : 0),
    };
  });
  models.sort((a, b) => b.outputTokens - a.outputTokens || a.model.localeCompare(b.model));
  return { sessionId, outputTokens, models };
}
