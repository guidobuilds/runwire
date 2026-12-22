import type { CacheBreak, ContextMetrics } from '@runwire/core';
import type { ReactNode } from 'react';
import { compactionLabel, pauseLabel } from '@/components/agent-lanes/call-notes';
import { callAt, kindLabel } from '@/components/agent-lanes/call-summary';
import type { LaneColumn, LaneModelData } from '@/components/agent-lanes/model';
import { Skeleton } from '@/components/ui/skeleton';
import type { SessionProfileSignals } from '@/lib/api/session-profile';
import { cn } from '@/lib/utils';
import { useSessionProfileContext, useSessionProfileSignals } from '@/queries/session-profile';
import { formatNumber, formatTokens, plural } from './format';
import { PanelError } from './panel';
import { reportsCachedInput } from './summary';

export type SignalsStripProps = {
  sessionId: string;
  laneModel: LaneModelData | null;
  onShowCall: (sessionId: string, seq: number) => void;
  refresh?: number;
};

type Cause = { text: string; call?: { sessionId: string; seq: number } };
type Tone = 'break' | 'failure' | 'plain';

const TONE_CLASS: Record<Tone, string> = {
  break: 'text-(--lane-cache-break)',
  failure: 'text-(--lane-failure)',
  plain: '',
};
const NOTABLE_PAUSE_MS = 5 * 60_000;

function callTarget(call: LaneColumn): Cause['call'] {
  return { sessionId: call.agentId, seq: call.seq };
}

function breakCause(
  breaks: readonly CacheBreak[],
  metrics: ContextMetrics | undefined,
  model: LaneModelData | null,
): Cause {
  const largest = breaks.reduce<CacheBreak | null>(
    (max, item) => (max === null || item.rereadTokens > max.rereadTokens ? item : max),
    null,
  );
  if (!largest) {
    if (!metrics) return { text: 'None detected' };
    if (metrics.promptInput !== null && !reportsCachedInput(metrics))
      return { text: 'No cached input recorded' };
    if (metrics.observedCalls < metrics.calls)
      return {
        text: `Checked on ${formatNumber(metrics.observedCalls)} of ${formatNumber(metrics.calls)} calls`,
      };
    return { text: 'No call lost its cache' };
  }
  const call = model ? callAt(model, largest.sessionId, largest.seq) : null;
  const conditions = [
    call && call.seq === largest.seq ? `call ${call.index + 1}` : null,
    largest.pauseMs !== null && largest.pauseMs > NOTABLE_PAUSE_MS
      ? `after a ${pauseLabel(largest.pauseMs)} pause`
      : null,
    largest.modelChanged ? 'with a model change' : null,
  ].filter((part) => part !== null);
  const lead = `${breaks.length > 1 ? 'Largest re-read' : 'Re-read'} ${formatTokens(largest.rereadTokens)}`;
  return {
    text: [lead, ...conditions].join(', '),
    call: { sessionId: largest.sessionId, seq: largest.seq },
  };
}

function compactionCause(
  counts: SessionProfileSignals['compactions'],
  model: LaneModelData | null,
): Cause {
  const total = counts.auto + counts.manual + counts.unknown;
  if (total === 0) return { text: 'Context was never compacted' };
  if (total === 1) {
    for (const call of model?.cols ?? []) {
      const event = call.events.find((item) => item.kind === 'compaction');
      if (event?.kind === 'compaction')
        return { text: compactionLabel(event), call: callTarget(call) };
    }
  }
  return {
    text: [
      counts.auto > 0 ? `${counts.auto} automatic` : null,
      counts.manual > 0 ? `${counts.manual} manual` : null,
      counts.unknown > 0 ? `${counts.unknown} with unknown trigger` : null,
    ]
      .filter((part) => part !== null)
      .join(', '),
  };
}

function failureCause(
  toolCalls: SessionProfileSignals['toolCalls'],
  model: LaneModelData | null,
): Cause {
  if (toolCalls.total === 0) return { text: 'No tool calls' };
  if (toolCalls.failed === 0) return { text: 'Every tool call succeeded' };
  const failing = (model?.agents ?? [])
    .map((agent) => ({
      label: agent.label,
      count: agent.cols.reduce((sum, call) => sum + call.fails, 0),
      call: agent.cols.find((call) => call.fails > 0),
    }))
    .filter((agent) => agent.count > 0)
    .sort((a, b) => b.count - a.count);
  const [first, second, ...others] = failing;
  if (!first?.call) return { text: `Of ${plural(toolCalls.total, 'tool call')}` };
  if (first.count === 1 && !second)
    return {
      text: `Call ${first.call.index + 1}, ${kindLabel(first.call.kind)}`,
      call: callTarget(first.call),
    };
  return {
    text: [
      `${first.count} in ${first.label}`,
      second ? `${second.count} in ${second.label}` : null,
      others.length > 0 ? `${others.reduce((sum, agent) => sum + agent.count, 0)} in others` : null,
    ]
      .filter((part) => part !== null)
      .join(', '),
    call: callTarget(first.call),
  };
}

function modelCause(changes: number, model: LaneModelData | null): Cause {
  if (changes === 0) {
    const mixed = model?.agents.some(
      (agent) => new Set(agent.cols.flatMap((call) => call.model ?? [])).size > 1,
    );
    if (!model || mixed) return { text: 'No change recorded' };
    return { text: model.agents.length > 1 ? 'One model per agent' : 'One model throughout' };
  }
  for (const call of model?.cols ?? []) {
    const event = call.events.find((item) => item.kind === 'model-change');
    if (event?.kind === 'model-change')
      return {
        text: `${changes > 1 ? 'First: ' : ''}${event.from ?? 'unknown'} → ${event.to ?? 'unknown'}`,
        call: callTarget(call),
      };
  }
  return { text: 'Recorded by the harness' };
}

function Signal({
  count,
  noun,
  tone,
  cause,
  onShowCall,
}: {
  count: number;
  noun: string;
  tone: Tone;
  cause: Cause;
  onShowCall: SignalsStripProps['onShowCall'];
}) {
  const target = cause.call;
  let detail: ReactNode = cause.text;
  if (target)
    detail = (
      <button
        className="text-left underline decoration-muted-foreground/50 underline-offset-4 hover:text-foreground"
        onClick={() => onShowCall(target.sessionId, target.seq)}
        type="button"
      >
        {cause.text}
      </button>
    );
  return (
    <li className="flex min-w-0 flex-col gap-1 bg-card px-4 py-3.5">
      <p className="flex items-baseline gap-2 font-medium text-sm">
        <span
          className={cn(
            'font-mono text-lg leading-none',
            count === 0 ? 'text-muted-foreground' : TONE_CLASS[tone],
          )}
        >
          {formatNumber(count)}
        </span>
        {count === 1 ? noun : `${noun}s`}
      </p>
      <div className="text-muted-foreground text-xs">{detail}</div>
    </li>
  );
}

export function SignalsStrip({ sessionId, laneModel, onShowCall, refresh = 0 }: SignalsStripProps) {
  const signals = useSessionProfileSignals(sessionId, { scope: 'tree', refresh });
  const metrics = useSessionProfileContext(sessionId, { refresh }).data?.tree.metrics;
  if (signals.isPending)
    return <Skeleton aria-label="Loading signals" className="h-19 w-full" role="status" />;
  if (signals.isError)
    return (
      <PanelError onRetry={() => void signals.refetch()} title="Signals could not be loaded" />
    );
  const { cacheBreaks, compactions, toolCalls, modelChanges } = signals.data;
  return (
    <ul
      aria-label="Signals"
      className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 xl:grid-cols-4"
    >
      <Signal
        cause={breakCause(cacheBreaks, metrics, laneModel)}
        count={cacheBreaks.length}
        noun="Cache break"
        onShowCall={onShowCall}
        tone="break"
      />
      <Signal
        cause={compactionCause(compactions, laneModel)}
        count={compactions.auto + compactions.manual + compactions.unknown}
        noun="Compaction"
        onShowCall={onShowCall}
        tone="plain"
      />
      <Signal
        cause={failureCause(toolCalls, laneModel)}
        count={toolCalls.failed}
        noun="Failed call"
        onShowCall={onShowCall}
        tone="failure"
      />
      <Signal
        cause={modelCause(modelChanges, laneModel)}
        count={modelChanges}
        noun="Model change"
        onShowCall={onShowCall}
        tone="plain"
      />
    </ul>
  );
}
