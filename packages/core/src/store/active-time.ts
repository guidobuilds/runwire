const MAX_ACTIVE_GAP_MS = 5 * 60_000;
const MAX_TOOL_COVERAGE_MS = 60 * 60_000;
const WAITS_FOR_USER = /ask_?user|question/i;

export type ActivityRow = {
  at: string | null;
  kind: string;
  tool_category: string | null;
  tool_name: string | null;
  duration_ms: number | null;
};

export type ActivityTime = { activeMs: number | null; elapsedMs: number | null };

function toolCoverage(row: ActivityRow): number {
  if (row.kind !== 'tool' || row.duration_ms === null || row.duration_ms <= 0) return 0;
  if (row.tool_category === 'plan' || WAITS_FOR_USER.test(row.tool_name ?? '')) return 0;
  return Math.min(row.duration_ms, MAX_TOOL_COVERAGE_MS);
}

export function measureActivity(rows: readonly ActivityRow[]): ActivityTime {
  const spans = rows
    .flatMap((row) => {
      const start = row.at === null ? Number.NaN : Date.parse(row.at);
      return Number.isFinite(start) ? [{ start, end: start + toolCoverage(row) }] : [];
    })
    .sort((a, b) => a.start - b.start);
  const first = spans[0];
  if (!first) return { activeMs: null, elapsedMs: null };
  let activeMs = 0;
  let coveredUntil = first.start;
  let end = first.end;
  for (const span of spans) {
    const gap = span.start - coveredUntil;
    if (gap > 0 && gap <= MAX_ACTIVE_GAP_MS) activeMs += gap;
    coveredUntil = Math.max(coveredUntil, span.start);
    if (span.end > coveredUntil) {
      activeMs += span.end - coveredUntil;
      coveredUntil = span.end;
    }
    end = Math.max(end, span.end);
  }
  return { activeMs, elapsedMs: end - first.start };
}
