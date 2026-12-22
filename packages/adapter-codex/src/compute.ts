import type {
  Diagnostic,
  Project,
  Session,
  SessionBundle,
  SessionRelation,
  Step,
} from '@runwire/core';
import { makeDiagnostic, parseMcpIdentity } from '@runwire/core';
import { classifyInitiator } from './initiator';
import { toIso } from './raw';
import type { ParsedRecord, RolloutContent } from './records';
import type { CodexPayload, CodexTokenUsage } from './schema';
import { codexToolCategory, codexToolName } from './tool-category';

export const HARNESS_ID = 'codex';

const CALL_TYPES = new Set([
  'function_call',
  'custom_tool_call',
  'tool_search_call',
  'local_shell_call',
  'web_search_call',
]);
const OUTPUT_TYPES = new Set([
  'function_call_output',
  'custom_tool_call_output',
  'tool_search_output',
]);
const END_EVENTS = new Set([
  'exec_command_end',
  'patch_apply_end',
  'mcp_tool_call_end',
  'web_search_end',
  'item_completed',
]);

export type ComputeInput = {
  sessionUuid: string;
  source: { path: string; sizeBytes: number; mtimeMs: number };
  content: RolloutContent;
  resolveProject: (cwd: string, remote?: string) => Promise<Project>;
};

type Outcome = {
  failed?: boolean;
  durationMs?: number;
  nested?: { toolName: string; at?: string; line: number };
};

export function replayedLines(records: readonly ParsedRecord[]): Set<number> {
  const replayed = new Set<number>();
  const meta = records.find((r) => r.record.type === 'session_meta');
  if (!meta) return replayed;
  const own = meta.record.payload;
  if (!own?.forked_from_id) return replayed;

  const rest = records.filter((r) => r !== meta);
  const start = own.subagent_history_start_ordinal;
  const maxOrdinal = rest.reduce((max, r) => Math.max(max, r.record.ordinal ?? -1), -1);

  if (start !== undefined && start <= maxOrdinal) {
    const before = rest.filter((r) => r.record.ordinal !== undefined && r.record.ordinal < start);
    if (!before.some((r) => r.record.payload?.type === 'token_count')) {
      for (const r of before) replayed.add(r.line);
      return replayed;
    }
  }

  const firstContext = rest.findIndex((r) => r.record.type === 'turn_context');
  let boundary = rest.length;
  if (firstContext >= 0) {
    boundary = 0;
    for (let i = firstContext - 1; i >= 0; i--) {
      if (rest[i]?.record.payload?.type === 'task_started') {
        boundary = i;
        break;
      }
    }
  }
  for (const r of rest.slice(0, boundary)) replayed.add(r.line);
  return replayed;
}

const USAGE_KEYS = [
  'input_tokens',
  'cached_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
] as const;

function sameUsage(a: CodexTokenUsage, b: CodexTokenUsage): boolean {
  return [...USAGE_KEYS, 'total_tokens' as const].every((k) => a[k] === b[k]);
}

function deltaUsage(total: CodexTokenUsage, previous?: CodexTokenUsage): CodexTokenUsage {
  if (!previous) return total;
  const delta: CodexTokenUsage = {};
  for (const key of USAGE_KEYS) {
    const value = (total[key] ?? 0) - (previous[key] ?? 0);
    if (value < 0) return total;
    delta[key] = value;
  }
  return delta;
}

function eventDurationMs(value: { secs?: number; nanos?: number } | undefined) {
  if (value?.secs === undefined) return undefined;
  return Math.max(0, Math.round(value.secs * 1000 + (value.nanos ?? 0) / 1e6));
}

function mcpName(server: string | undefined, tool: string | undefined): string | undefined {
  return server && tool ? `mcp__${server}__${tool}` : undefined;
}

function readOutcome(
  payload: CodexPayload,
  failed: boolean | undefined,
): { id?: string; failed?: boolean; durationMs?: number; toolName?: string } {
  const item = payload.type === 'item_completed' ? payload.item : undefined;
  if (item) {
    const status = item.status;
    const isError =
      failed === true ||
      status === 'failed' ||
      item.success === false ||
      (item.exit_code !== undefined && item.exit_code !== 0);
    const succeeded =
      status === 'completed' || item.success === true || item.exit_code === 0 || failed === false;
    const toolName =
      item.type === 'McpToolCall'
        ? mcpName(item.server, item.tool)
        : item.type === 'WebSearch'
          ? 'web_search'
          : undefined;
    return {
      id: item.id,
      failed: isError ? true : succeeded ? false : undefined,
      durationMs: eventDurationMs(item.duration),
      toolName,
    };
  }
  const isError =
    failed === true ||
    payload.status === 'failed' ||
    payload.success === false ||
    (payload.exit_code !== undefined && payload.exit_code !== 0);
  const succeeded = failed === false || payload.success === true || payload.exit_code === 0;
  const toolName =
    payload.type === 'mcp_tool_call_end'
      ? mcpName(payload.invocation?.server, payload.invocation?.tool)
      : payload.type === 'web_search_end'
        ? 'web_search'
        : undefined;
  return {
    id: payload.call_id,
    failed: isError ? true : succeeded ? false : undefined,
    durationMs: eventDurationMs(payload.duration),
    toolName,
  };
}

function startedAt(endedAt: string | undefined, durationMs: number | undefined) {
  if (!endedAt || durationMs === undefined) return endedAt;
  return new Date(Date.parse(endedAt) - durationMs).toISOString();
}

function collectOutcomes(records: readonly ParsedRecord[]): Map<string, Outcome> {
  const callIds = new Set<string>();
  for (const { record } of records) {
    const p = record.payload;
    if (record.type === 'response_item' && p?.call_id && CALL_TYPES.has(p.type ?? '')) {
      callIds.add(p.call_id);
    }
  }
  const outcomes = new Map<string, Outcome>();
  for (const { record, line, failed } of records) {
    const payload = record.payload;
    if (record.type !== 'event_msg' || !payload || !END_EVENTS.has(payload.type ?? '')) continue;
    const found = readOutcome(payload, failed);
    if (!found.id) continue;
    const outcome = outcomes.get(found.id) ?? {};
    if (found.failed !== undefined) outcome.failed = outcome.failed === true || found.failed;
    outcome.durationMs ??= found.durationMs;
    if (found.toolName && !callIds.has(found.id) && !found.id.startsWith('ws_')) {
      outcome.nested ??= {
        toolName: found.toolName,
        at: startedAt(toIso(record.timestamp), found.durationMs),
        line,
      };
    }
    outcomes.set(found.id, outcome);
  }
  return outcomes;
}

function toolStep(sessionId: string, seq: number, toolName: string, fields: Partial<Step>): Step {
  const toolCategory = codexToolCategory(toolName);
  const mcp = toolCategory === 'mcp' ? parseMcpIdentity(toolName) : null;
  return {
    sessionId,
    seq,
    kind: 'tool',
    toolCategory,
    toolName,
    mcpServer: mcp?.server,
    mcpTool: mcp?.tool,
    ...fields,
  };
}

function mostFrequent(values: readonly string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export async function computeBundle(input: ComputeInput): Promise<SessionBundle> {
  const { sessionUuid, source, content, resolveProject } = input;
  const sessionId = `${HARNESS_ID}:${sessionUuid}`;
  const diagnostics: Diagnostic[] = [...content.diagnostics];

  const replayed = replayedLines(content.records);
  const own = content.records.filter((r) => !replayed.has(r.line));
  const metaRecord = content.records.find((r) => r.record.type === 'session_meta')?.record;
  const meta = metaRecord?.payload;
  if (!meta) {
    diagnostics.push(
      makeDiagnostic('warn', 'missing-session-meta', 'The rollout has no session_meta record'),
    );
  }
  if (replayed.size > 0) {
    diagnostics.push(
      makeDiagnostic(
        'info',
        'replayed-history-skipped',
        `Skipped ${replayed.size} record(s) copied from the parent session`,
        { count: replayed.size },
      ),
    );
  }

  const spawn = meta?.source?.subagent?.thread_spawn;
  const parentUuid = meta?.parent_thread_id ?? spawn?.parent_thread_id;
  const forkedFrom = meta?.forked_from_id;
  const relation: SessionRelation | undefined = parentUuid
    ? 'subagent'
    : forkedFrom
      ? 'fork'
      : undefined;
  const linkedUuid = parentUuid ?? forkedFrom;

  const steps: Step[] = [];
  const outcomes = collectOutcomes(own);
  const pending = new Map<string, Step>();
  const turnsById = new Map<string, Step>();
  const eventTypes = new Set(own.map((r) => r.record.payload?.type));
  const turnSource = eventTypes.has('task_started')
    ? 'task_started'
    : eventTypes.has('user_message')
      ? 'user_message'
      : 'turn_context';
  const nestedByLine = new Map<number, [string, Outcome][]>();
  for (const [id, outcome] of outcomes) {
    if (!outcome.nested) continue;
    const onLine = nestedByLine.get(outcome.nested.line) ?? [];
    nestedByLine.set(outcome.nested.line, [...onLine, [id, outcome]]);
  }

  let previousTotal: CodexTokenUsage | undefined;
  for (const { record, line } of content.records) {
    const total = record.payload?.info?.total_token_usage;
    if (replayed.has(line) && record.payload?.type === 'token_count' && total) {
      previousTotal = total;
    }
  }

  let model: string | undefined;
  let mode: string | undefined;
  let effort: string | undefined;
  const models: string[] = [];
  const modes: string[] = [];
  const modelOutput = new Map<string, number>();
  const sums = { uncachedInput: 0, cachedInput: 0, output: 0, reasoningOutput: 0 };
  let modelChanges = 0;
  let modeChanges = 0;
  let unpairedOutputs = 0;
  let firstAt = toIso(metaRecord?.timestamp);
  let lastAt = firstAt;
  let versionLast = meta?.cli_version;

  const count = (kind: Step['kind']) => steps.filter((s) => s.kind === kind).length;

  for (const parsed of own) {
    const { record, line, failed } = parsed;
    const payload = record.payload;
    const at = toIso(record.timestamp);
    if (at) {
      if (!firstAt || at < firstAt) firstAt = at;
      if (!lastAt || at > lastAt) lastAt = at;
    }
    if (!payload) continue;

    for (const [id, outcome] of nestedByLine.get(line) ?? []) {
      steps.push(
        toolStep(sessionId, steps.length, outcome.nested?.toolName as string, {
          at: outcome.nested?.at,
          callId: id,
          model,
          error: outcome.failed,
          durationMs: outcome.durationMs,
        }),
      );
    }

    if (record.type === 'session_meta') {
      if (payload.id === sessionUuid) versionLast = payload.cli_version ?? versionLast;
    } else if (record.type === 'turn_context') {
      if (payload.model) {
        models.push(payload.model);
        if (model !== undefined && model !== payload.model) {
          steps.push({
            sessionId,
            seq: steps.length,
            at,
            kind: 'model-change',
            fromValue: model,
            toValue: payload.model,
          });
          modelChanges++;
        }
        model = payload.model;
      }
      const nextMode = payload.collaboration_mode?.mode;
      if (nextMode) {
        modes.push(nextMode);
        if (mode !== undefined && mode !== nextMode) {
          steps.push({
            sessionId,
            seq: steps.length,
            at,
            kind: 'mode-change',
            fromValue: mode,
            toValue: nextMode,
          });
          modeChanges++;
        }
        mode = nextMode;
      }
      effort = payload.effort ?? effort;
      if (turnSource === 'turn_context' && payload.turn_id && !turnsById.has(payload.turn_id)) {
        const step: Step = { sessionId, seq: steps.length, at, kind: 'turn' };
        turnsById.set(payload.turn_id, step);
        steps.push(step);
      }
    } else if (record.type === 'compacted') {
      steps.push({ sessionId, seq: steps.length, at, kind: 'compaction' });
    } else if (record.type === 'event_msg') {
      if (payload.type === turnSource) {
        const step: Step = { sessionId, seq: steps.length, at, kind: 'turn' };
        if (payload.turn_id) turnsById.set(payload.turn_id, step);
        steps.push(step);
      } else if (payload.type === 'task_complete' || payload.type === 'turn_aborted') {
        const turn = payload.turn_id ? turnsById.get(payload.turn_id) : undefined;
        if (turn && payload.duration_ms !== undefined && payload.duration_ms >= 0) {
          turn.durationMs = Math.round(payload.duration_ms);
        }
      } else if (payload.type === 'token_count') {
        const total = payload.info?.total_token_usage;
        if (!total || (previousTotal && sameUsage(previousTotal, total))) continue;
        const usage = payload.info?.last_token_usage ?? deltaUsage(total, previousTotal);
        previousTotal = total;
        if (USAGE_KEYS.every((k) => !usage[k])) continue;
        const cachedInput = usage.cached_input_tokens ?? 0;
        const step: Step = {
          sessionId,
          seq: steps.length,
          at,
          kind: 'call',
          model,
          modelProvider: meta?.model_provider,
          uncachedInput: Math.max(0, (usage.input_tokens ?? 0) - cachedInput),
          cachedInput,
          output: usage.output_tokens ?? 0,
          reasoningOutput: usage.reasoning_output_tokens ?? 0,
        };
        steps.push(step);
        sums.uncachedInput += step.uncachedInput ?? 0;
        sums.cachedInput += cachedInput;
        sums.output += step.output ?? 0;
        sums.reasoningOutput += step.reasoningOutput ?? 0;
        if (model) modelOutput.set(model, (modelOutput.get(model) ?? 0) + (step.output ?? 0));
      }
    } else if (record.type === 'response_item') {
      const type = payload.type ?? '';
      if (CALL_TYPES.has(type)) {
        const name =
          type === 'web_search_call'
            ? 'web_search'
            : type === 'tool_search_call'
              ? 'tool_search'
              : type === 'local_shell_call'
                ? 'local_shell'
                : payload.name;
        if (!name) continue;
        const outcome = payload.call_id ? outcomes.get(payload.call_id) : undefined;
        const step = toolStep(sessionId, steps.length, codexToolName(name, payload.namespace), {
          at,
          callId: payload.call_id,
          model,
          error: outcome?.failed,
          durationMs: outcome?.durationMs,
        });
        steps.push(step);
        if (payload.call_id) pending.set(payload.call_id, step);
      } else if (OUTPUT_TYPES.has(type)) {
        const step = payload.call_id ? pending.get(payload.call_id) : undefined;
        if (!step) {
          unpairedOutputs++;
          continue;
        }
        pending.delete(payload.call_id as string);
        if (failed !== undefined) step.error = step.error === true || failed;
        if (step.durationMs === undefined && step.at && at) {
          step.durationMs = Math.max(0, Date.parse(at) - Date.parse(step.at));
        }
      }
    }
  }

  if (unpairedOutputs > 0) {
    diagnostics.push(
      makeDiagnostic(
        'info',
        'unpaired-tool-result',
        `${unpairedOutputs} tool output(s) had no matching pending tool call`,
        { count: unpairedOutputs },
      ),
    );
  }

  const cwd = meta?.cwd;
  const project: Project = cwd
    ? await resolveProject(cwd, meta?.git?.repository_url)
    : { key: sessionId, name: sessionId, identity: 'cwd' };

  const initiator = classifyInitiator({
    originator: meta?.originator,
    sourceKind: meta?.source?.kind,
    subagent:
      parentUuid !== undefined ||
      meta?.source?.subagent !== undefined ||
      meta?.thread_source === 'subagent',
  });

  const apiCalls = count('call');
  const primaryByOutput = [...modelOutput].sort((a, b) => b[1] - a[1])[0];
  const toolCalls = count('tool');
  const turns = count('turn');
  const compactions = count('compaction');
  const hasUsage = apiCalls > 0;
  const modelPrimary =
    primaryByOutput && primaryByOutput[1] > 0 ? primaryByOutput[0] : mostFrequent(models);

  const session: Session = {
    id: sessionId,
    harnessId: HARNESS_ID,
    projectKey: project.key,
    parentId: linkedUuid ? `${HARNESS_ID}:${linkedUuid}` : undefined,
    relation,
    depth: parentUuid ? Math.max(1, Math.trunc(spawn?.depth ?? 1)) : 0,
    agentType: parentUuid
      ? (meta?.agent_role ??
        spawn?.agent_role ??
        (meta?.thread_source === 'guardian_review' ? 'guardian_review' : undefined))
      : undefined,
    forkedFrom: forkedFrom ? `${HARNESS_ID}:${forkedFrom}` : undefined,
    cwd,
    gitBranch: meta?.git?.branch,
    gitCommit: meta?.git?.commit_hash,
    startedAt: firstAt,
    endedAt: lastAt,
    durationMs: firstAt && lastAt ? Date.parse(lastAt) - Date.parse(firstAt) : undefined,
    modelPrimary,
    modelPrimaryProvider: modelPrimary ? meta?.model_provider : undefined,
    modelChanges: models.length > 0 ? modelChanges : undefined,
    modePrimary: mostFrequent(modes),
    modeChanges: modes.length > 0 ? modeChanges : undefined,
    effort,
    uncachedInput: hasUsage ? sums.uncachedInput : undefined,
    cachedInput: hasUsage ? sums.cachedInput : undefined,
    output: hasUsage ? sums.output : undefined,
    reasoningOutput: hasUsage ? sums.reasoningOutput : undefined,
    turns: turns > 0 ? turns : undefined,
    apiCalls: hasUsage ? apiCalls : undefined,
    toolCalls: toolCalls > 0 ? toolCalls : undefined,
    compactions: compactions > 0 ? compactions : undefined,
    initiatorKind: initiator?.kind,
    initiatorSurface: initiator?.surface,
    initiatorAutomation: initiator?.automation,
    harnessVersionFirst: meta?.cli_version,
    harnessVersionLast: versionLast,
    sourcePath: source.path,
    sourceSize: source.sizeBytes,
    sourceMtime: source.mtimeMs,
  };

  const dispatchReceipts = content.receipts
    .filter((r) => !replayed.has(r.line))
    .map(({ line: _line, ...receipt }) => receipt);

  return {
    project,
    session,
    steps,
    diagnostics,
    ...(dispatchReceipts.length > 0 ? { dispatchReceipts } : {}),
  };
}
