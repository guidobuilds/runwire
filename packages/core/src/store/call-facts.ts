import type { Database } from 'bun:sqlite';
import { profileScopeCte, profileScopeParams } from './profile-scope';
import type { CacheBreak, Scope } from './profile-types';

export type CallTokensRow = {
  uncached_input: number | null;
  cached_input: number | null;
  cache_write: number | null;
  output: number | null;
};

export type CallFactRow = CallTokensRow & {
  at: string | null;
  model: string | null;
};

const MIN_PREVIOUS_PROMPT = 20_000;
const MIN_PREVIOUS_CACHED_SHARE = 0.5;
const MIN_PROMPT_RATIO = 0.8;
const MAX_REREAD_SHARE = 0.5;

export function promptTokens(row: CallTokensRow): number | null {
  const total = (row.uncached_input ?? 0) + (row.cached_input ?? 0) + (row.cache_write ?? 0);
  return total > 0 ? total : null;
}

export function isReportedCall(row: CallTokensRow): boolean {
  return promptTokens(row) !== null || (row.output ?? 0) > 0;
}

export function reportedCost(costUsd: number | null, output: number | null): number | null {
  return costUsd === 0 && (output ?? 0) > 0 ? null : costUsd;
}

export type CacheBreakFacts = Omit<CacheBreak, 'sessionId' | 'seq'>;

export function createCacheBreakDetector(): {
  call: (row: CallFactRow) => CacheBreakFacts | null;
  compaction: () => void;
} {
  let previous: { row: CallFactRow; prompt: number } | null = null;
  return {
    compaction() {
      previous = null;
    },
    call(row) {
      const prompt = promptTokens(row);
      if (prompt === null) return null;
      const before = previous;
      previous = { row, prompt };
      if (before === null || before.prompt < MIN_PREVIOUS_PROMPT) return null;
      const cached = row.cached_input ?? 0;
      const hadWorkingCache =
        (before.row.cached_input ?? 0) >= before.prompt * MIN_PREVIOUS_CACHED_SHARE;
      const keptItsSize = prompt >= before.prompt * MIN_PROMPT_RATIO;
      if (!hadWorkingCache || !keptItsSize || cached >= before.prompt * MAX_REREAD_SHARE) {
        return null;
      }
      const pause =
        row.at === null || before.row.at === null
          ? Number.NaN
          : Date.parse(row.at) - Date.parse(before.row.at);
      return {
        rereadTokens: before.prompt - cached,
        pauseMs: Number.isFinite(pause) ? Math.max(0, pause) : null,
        modelChanged:
          row.model !== null && before.row.model !== null && row.model !== before.row.model,
      };
    },
  };
}

type FactRow = CallFactRow & { session_id: string; seq: number; kind: string };

export function readCacheBreaks(db: Database, sessionId: string, scope: Scope): CacheBreak[] {
  const rows = db
    .query(
      `${profileScopeCte(scope)}
       SELECT st.session_id, st.seq, st.kind, st.at, m.name AS model,
              st.uncached_input, st.cached_input, st.cache_write, st.output
       FROM steps st
       JOIN profile_scope ps ON ps.id = st.session_id
       LEFT JOIN models m ON m.id = st.model_id
       WHERE st.kind IN ('call', 'compaction')
       ORDER BY st.session_id COLLATE BINARY, st.seq`,
    )
    .all(...profileScopeParams(sessionId)) as FactRow[];
  const breaks: CacheBreak[] = [];
  let current: string | null = null;
  let detector = createCacheBreakDetector();
  for (const row of rows) {
    if (row.session_id !== current) {
      current = row.session_id;
      detector = createCacheBreakDetector();
    }
    if (row.kind === 'compaction') {
      detector.compaction();
      continue;
    }
    const facts = detector.call(row);
    if (facts) breaks.push({ sessionId: row.session_id, seq: row.seq, ...facts });
  }
  return breaks;
}

export function stepKey(sessionId: string, seq: number): string {
  return `${sessionId}\0${seq}`;
}
