import type { LaneCallKind, LanesResponse } from '@runwire/core';
import { buildModel, type LaneModelData } from './model';

type Calls = LanesResponse['agents'][number]['calls'];

export type TestCall = {
  minute: number;
  seq?: number;
  model?: number;
  promptInput?: number | null;
  cachedInput?: number | null;
  cacheWrite?: number | null;
  output?: number | null;
  reasoningOutput?: number | null;
  kind?: LaneCallKind;
  tools?: number;
  mechanical?: boolean;
  skill?: number;
  failed?: number;
  spawns?: string[];
  events?: Calls['events'][number];
  cacheBreak?: Calls['cacheBreak'][number];
};

export type TestAgent = {
  id: string;
  parentId?: string | null;
  agentType?: string | null;
  calls: TestCall[];
};

const START = Date.parse('2026-09-01T10:00:00.000Z');

export function lanesResponse(
  agents: readonly TestAgent[],
  turnSeqs: readonly number[] = [],
): LanesResponse {
  const root = agents[0]?.calls ?? [];
  return {
    sessionId: agents[0]?.id ?? 'root',
    scope: 'tree',
    turns: turnSeqs.map((seq) => {
      const minute = root.find((call, index) => (call.seq ?? index + 1) === seq)?.minute ?? 0;
      return { seq, at: new Date(START + minute * 60_000).toISOString() };
    }),
    callCount: agents.reduce((sum, agent) => sum + agent.calls.length, 0),
    excludedNullAtCount: 0,
    models: [
      { name: 'claude-opus-5', tier: 'high', contextWindow: 200_000 },
      { name: 'claude-haiku-5', tier: 'low', contextWindow: 200_000 },
      { name: 'local-model', tier: null, contextWindow: null },
    ],
    agents: agents.map(({ id, parentId = null, agentType = null, calls }) => {
      const column = <T>(read: (call: TestCall, index: number) => T): T[] => calls.map(read);
      return {
        id,
        parentId,
        depth: parentId === null ? 0 : 1,
        agentType,
        spawnCallId: null,
        calls: {
          seq: column((call, index) => call.seq ?? index + 1),
          at: column((call) => new Date(START + call.minute * 60_000).toISOString()),
          model: column((call) => call.model ?? 0),
          promptInput: column((call) => (call.promptInput === undefined ? 1000 : call.promptInput)),
          uncachedInput: column((call) =>
            call.promptInput === null
              ? null
              : (call.promptInput ?? 1000) - (call.cachedInput ?? 0) - (call.cacheWrite ?? 0),
          ),
          cachedInput: column((call) => call.cachedInput ?? null),
          cacheWrite: column((call) => call.cacheWrite ?? null),
          output: column((call) => (call.output === undefined ? 100 : call.output)),
          reasoningOutput: column((call) => call.reasoningOutput ?? null),
          kind: column((call) => call.kind ?? 'exec'),
          tools: column((call) => call.tools ?? 1),
          mechanical: column((call) => call.mechanical ?? false),
          failed: column((call) => call.failed ?? 0),
          mcp: column(() => 0),
          skill: column((call) => call.skill ?? 0),
          spawns: column((call) => call.spawns ?? []),
          events: column((call) => call.events ?? []),
          cacheBreak: column((call) => call.cacheBreak ?? null),
        },
      };
    }),
  };
}

export function lanesModel(
  agents: readonly TestAgent[],
  turnSeqs: readonly number[] = [],
): LaneModelData {
  return buildModel(lanesResponse(agents, turnSeqs));
}
