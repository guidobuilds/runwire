import type { LaneCallKind } from '@runwire/core';
import type { LaneColumn, LaneModelData, ModelAgent } from './model';

const KIND_LABELS: Record<LaneCallKind, string> = {
  agent: 'Subagent',
  mcp: 'MCP',
  write: 'Write',
  exec: 'Exec',
  look: 'Read / search',
  other: 'Other',
  reply: 'Reply',
};

export const TIER_NAMES = { high: 'High', mid: 'Mid', low: 'Low' } as const;
export const UNKNOWN_TIER = 'Tier unknown';

export function tierName(tier: LaneColumn['tier']): string {
  return tier ? TIER_NAMES[tier] : UNKNOWN_TIER;
}

type PromptParts = Pick<LaneColumn, 'promptInput' | 'cachedInput'>;

export function kindLabel(kind: LaneCallKind): string {
  return KIND_LABELS[kind];
}

export function callKindLabel(call: Pick<LaneColumn, 'kind' | 'tools'>): string {
  const label = KIND_LABELS[call.kind];
  return call.tools > 1 ? `${label} ×${call.tools}` : label;
}

const FULL_LABEL_WIDTH = 118;

export function callBlockLabel(call: Pick<LaneColumn, 'kind' | 'tools'>, width: number): string {
  const label = callKindLabel(call);
  return width < FULL_LABEL_WIDTH ? label.replace(KIND_LABELS.look, 'Read') : label;
}

export function hitRate({ promptInput, cachedInput }: PromptParts): number | null {
  return promptInput === null || promptInput <= 0 ? null : (cachedInput ?? 0) / promptInput;
}

export function formatHitRate(rate: number | null, digits = 0): string {
  return rate === null ? '—' : `${(rate * 100).toFixed(digits)}%`;
}

export type CallTotals = {
  promptInput: number | null;
  cachedInput: number | null;
  cacheWrite: number | null;
  uncachedInput: number | null;
  output: number | null;
  reasoningOutput: number | null;
};

const TOTAL_FIELDS = [
  'promptInput',
  'cachedInput',
  'cacheWrite',
  'uncachedInput',
  'output',
  'reasoningOutput',
] as const satisfies readonly (keyof CallTotals)[];

export function sumCalls(calls: readonly LaneColumn[]): CallTotals {
  const totals: CallTotals = {
    promptInput: null,
    cachedInput: null,
    cacheWrite: null,
    uncachedInput: null,
    output: null,
    reasoningOutput: null,
  };
  for (const call of calls) {
    for (const field of TOTAL_FIELDS) {
      const value = call[field];
      if (value !== null) totals[field] = (totals[field] ?? 0) + value;
    }
  }
  return totals;
}

export function callsBetween(agent: ModelAgent, from: number, to: number): LaneColumn[] {
  return agent.cols.filter((call) => call.index >= from && call.index <= to);
}

export type LaneGap = { from: number; to: number; running: ModelAgent[] };

export function laneGapAt(model: LaneModelData, agent: ModelAgent, column: number): LaneGap | null {
  const next = agent.cols.find((call) => call.index > column);
  const previous = agent.cols.findLast((call) => call.index < column);
  if (!next || !previous) return null;
  const from = previous.index + 1;
  const to = next.index - 1;
  const running = (model.children.get(agent.id) ?? []).flatMap((id) => {
    const child = model.byId.get(id);
    const first = child?.cols[0];
    const last = child?.cols.at(-1);
    return child && first && last && first.index <= to && last.index >= from ? [child] : [];
  });
  return { from, to, running };
}

export function callAt(model: LaneModelData, sessionId: string, seq: number): LaneColumn | null {
  const cols = model.byId.get(sessionId)?.cols ?? [];
  return cols.findLast((call) => call.seq <= seq) ?? cols[0] ?? null;
}
