import type {
  LaneAgent,
  LaneCacheBreak,
  LaneCallKind,
  LaneEvent,
  LaneModel,
  LanesResponse,
} from '@runwire/core';

export type LaneColumn = {
  index: number;
  local: number;
  agentIndex: number;
  agentId: string;
  seq: number;
  at: number;
  model: string | null;
  tier: LaneModel['tier'];
  contextWindow: number | null;
  contextPercent: number | null;
  promptInput: number | null;
  uncachedInput: number | null;
  cachedInput: number | null;
  cacheWrite: number | null;
  output: number | null;
  reasoningOutput: number | null;
  cacheBreak: LaneCacheBreak | null;
  fresh: number | null;
  previousPrompt: Pick<LaneColumn, 'promptInput' | 'cachedInput'> | null;
  cacheKept: boolean;
  coldStart: boolean;
  followsLaunch: boolean;
  kind: LaneCallKind;
  tools: number;
  mechanical: boolean;
  fails: number;
  marks: { subagents: number; skills: number; mcp: number; failures: number };
  spawns: readonly string[];
  events: readonly LaneEvent[];
};
export type ModelAgent = Omit<LaneAgent, 'calls'> & {
  label: string;
  detail: string;
  primaryModel: string | null;
  largestPrompt: number | null;
  breaks: number;
  reportsCache: boolean;
  models: LaneAgentModel[];
  cols: LaneColumn[];
};
export type LaneAgentModel = { name: string | null; tier: LaneModel['tier'] };
export type LaneTurnSpan = {
  number: number;
  at: number;
  from: number;
  to: number;
  calls: number;
  breaks: number;
};
export type LaneModelData = {
  sessionId: string;
  agents: ModelAgent[];
  cols: LaneColumn[];
  byId: Map<string, ModelAgent>;
  children: Map<string, string[]>;
  turns: LaneTurnSpan[];
  callCount: number;
  excludedNullAtCount: number;
  peakContextPercent: number | null;
};

function mostUsedModel(cols: readonly LaneColumn[]): string | null {
  const counts = new Map<string, number>();
  for (const { model } of cols) if (model) counts.set(model, (counts.get(model) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

const KEPT_SHARE = 0.8;
const COLD_SHARE = 0.1;

function markCache(cols: readonly LaneColumn[]) {
  let previous: LaneColumn | null = null;
  cols.forEach((col, local) => {
    const compacted = col.events.some((event) => event.kind === 'compaction' && !event.after);
    if (compacted) previous = null;
    col.followsLaunch = (cols[local - 1]?.spawns.length ?? 0) > 0;
    if (col.promptInput === null) return;
    const cached = col.cachedInput ?? 0;
    col.previousPrompt = previous;
    col.fresh = col.promptInput - cached;
    col.cacheKept =
      !col.cacheBreak && previous !== null && cached >= (previous.promptInput ?? 0) * KEPT_SHARE;
    col.coldStart =
      !col.cacheBreak && !compacted && !col.cacheKept && cached < col.promptInput * COLD_SHARE;
    previous = col;
  });
}

function agentModels(cols: readonly LaneColumn[]): LaneAgentModel[] {
  const models = new Map<string | null, LaneAgentModel>();
  for (const { model, tier } of cols)
    if (!models.has(model)) models.set(model, { name: model, tier });
  return [...models.values()];
}

function turnSpans(
  turns: LanesResponse['turns'],
  root: ModelAgent | undefined,
  cols: readonly LaneColumn[],
): LaneTurnSpan[] {
  const indexBySeq = new Map(root?.cols.map((col) => [col.seq, col.index]));
  const starts = turns
    .flatMap(({ seq, at }) => {
      const from = indexBySeq.get(seq);
      return from === undefined ? [] : [{ from, at: Date.parse(at) }];
    })
    .sort((a, b) => a.from - b.from);
  if (starts.length < 2) return [];
  return starts.map(({ from, at }, index) => {
    const to = starts[index + 1]?.from ?? cols.length;
    const breaks = cols.slice(from, to).filter((col) => col.cacheBreak).length;
    return { number: index + 1, at, from, to, calls: to - from, breaks };
  });
}

export function buildModel(response: LanesResponse): LaneModelData {
  const cols: LaneColumn[] = [];
  const shortTypes = response.agents.map((agent) => {
    const type = agent.agentType?.split(/[:/]/).at(-1) || 'Agent';
    return type.length > 24 ? `${type.slice(0, 23)}…` : type;
  });
  const totals = new Map<string, number>();
  response.agents.forEach((agent, index) => {
    if (agent.parentId) {
      const type = shortTypes[index] ?? 'Agent';
      totals.set(type, (totals.get(type) ?? 0) + 1);
    }
  });
  const ordinals = new Map<string, number>();
  const agents = response.agents.map(({ calls, ...agent }, agentIndex) => {
    const agentCols = calls.seq.map((seq, local): LaneColumn => {
      const model = response.models[calls.model[local] ?? -1];
      const promptInput = calls.promptInput[local] ?? null;
      const contextWindow = model?.contextWindow ?? null;
      const fails = calls.failed[local] ?? 0;
      const spawns = [...(calls.spawns[local] ?? [])];
      return {
        index: 0,
        local,
        agentIndex,
        agentId: agent.id,
        seq,
        at: Date.parse(calls.at[local] ?? ''),
        model: model?.name ?? null,
        tier: model?.tier ?? null,
        contextWindow,
        promptInput,
        contextPercent:
          contextWindow && promptInput !== null ? (promptInput / contextWindow) * 100 : null,
        uncachedInput: calls.uncachedInput[local] ?? null,
        cachedInput: calls.cachedInput[local] ?? null,
        cacheWrite: calls.cacheWrite[local] ?? null,
        output: calls.output[local] ?? null,
        reasoningOutput: calls.reasoningOutput[local] ?? null,
        cacheBreak: calls.cacheBreak[local] ?? null,
        fresh: null,
        previousPrompt: null,
        cacheKept: false,
        coldStart: false,
        followsLaunch: false,
        kind: calls.kind[local] ?? 'reply',
        tools: calls.tools[local] ?? 0,
        mechanical: calls.mechanical[local] ?? false,
        fails,
        spawns,
        marks: {
          subagents: Math.max(spawns.length, calls.kind[local] === 'agent' ? 1 : 0),
          skills: calls.skill[local] ?? 0,
          mcp: calls.mcp[local] ?? 0,
          failures: fails,
        },
        events: (calls.events[local] ?? []).map((event) => ({ ...event })),
      };
    });
    cols.push(...agentCols);
    const type = shortTypes[agentIndex] ?? 'Agent';
    const ordinal = (ordinals.get(type) ?? 0) + 1;
    if (agent.parentId) ordinals.set(type, ordinal);
    const label = !agent.parentId
      ? 'main'
      : `${type}${(totals.get(type) ?? 0) > 1 ? ` #${ordinal}` : ''}`;
    return {
      ...agent,
      label,
      detail: `${agent.agentType ?? 'Agent'} · ${agentCols.length} calls`,
      primaryModel: mostUsedModel(agentCols),
      largestPrompt: agentCols.reduce<number | null>(
        (largest, { promptInput }) =>
          promptInput === null ? largest : Math.max(largest ?? 0, promptInput),
        null,
      ),
      breaks: agentCols.filter((col) => col.cacheBreak).length,
      reportsCache: agentCols.some((col) => (col.cachedInput ?? 0) > 0),
      models: agentModels(agentCols),
      cols: agentCols,
    };
  });
  cols.sort((a, b) => a.at - b.at || a.agentIndex - b.agentIndex || a.seq - b.seq);
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const children = new Map(agents.map((agent) => [agent.id, [] as string[]]));
  for (const agent of agents) {
    if (agent.parentId) children.get(agent.parentId)?.push(agent.id);
  }
  cols.forEach((col, index) => {
    col.index = index;
  });
  for (const agent of agents) {
    agent.cols.sort((a, b) => a.index - b.index);
    agent.cols.forEach((col, local) => {
      col.local = local;
    });
    markCache(agent.cols);
  }
  return {
    sessionId: response.sessionId,
    agents,
    cols,
    byId,
    children,
    turns: turnSpans(response.turns, agents[0], cols),
    callCount: cols.length,
    excludedNullAtCount: response.excludedNullAtCount,
    peakContextPercent: cols.reduce<number | null>(
      (peak, { contextPercent }) =>
        contextPercent === null ? peak : Math.max(peak ?? 0, contextPercent),
      null,
    ),
  };
}
