import type { ContextMetrics, CostSummary, ProfileScopeUsage } from '@runwire/core';
import type { LaneModelData } from '@/components/agent-lanes/model';
import { PromptBar } from '@/components/agent-lanes/prompt-bar';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { useSessionProfileContext, useSessionProfileSignals } from '@/queries/session-profile';
import { formatCost, formatNumber, formatRate, formatTokens, plural } from './format';
import { Panel, PanelError } from './panel';

export type SummaryProps = {
  sessionId: string;
  laneModel: LaneModelData | null;
  refresh?: number;
};

export function notFromCache(metrics: ContextMetrics): number | null {
  return metrics.promptInput === null ? null : metrics.promptInput - (metrics.cachedInput ?? 0);
}

export function reportsCachedInput(metrics: ContextMetrics): boolean {
  return (metrics.cachedInput ?? 0) > 0;
}

const COLD_START_CALLS = 2;

export function summaryNotes(metrics: ContextMetrics, rereadTokens: readonly number[]): string[] {
  if (metrics.promptInput === null) return ['No call reported its prompt tokens.'];
  const notes: string[] = [];
  if (metrics.observedCalls < metrics.calls)
    notes.push(
      `Based on ${formatNumber(metrics.observedCalls)} of ${formatNumber(metrics.calls)} calls; the rest did not report prompt tokens.`,
    );
  if (!reportsCachedInput(metrics)) notes.push('No cached input recorded.');
  if (metrics.observedCalls <= COLD_START_CALLS)
    notes.push('The first call always starts cold, so short sessions read lower than long ones.');
  if (rereadTokens.length > 0) {
    const total = rereadTokens.reduce((sum, tokens) => sum + tokens, 0);
    const share = total / (notFromCache(metrics) ?? 0);
    const subject =
      rereadTokens.length === 1 ? 'One cache break' : `${rereadTokens.length} cache breaks`;
    notes.push(
      share <= 1
        ? `${subject} re-read ${formatTokens(total)} tokens, against ${formatTokens(notFromCache(metrics))} that did not come from cache.`
        : `${subject} re-read ${formatTokens(total)} tokens.`,
    );
  }
  return notes;
}

const PARTS = [
  { label: 'Cached input', field: 'cachedInput', className: 'bg-(--lane-cached)' },
  { label: 'Cache write', field: 'cacheWrite', className: 'bg-(--lane-cache-write)' },
  { label: 'Uncached input', field: 'uncachedInput', className: 'bg-(--lane-uncached)' },
] as const;

function HitRate({ metrics, notes }: { metrics: ContextMetrics; notes: readonly string[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-medium text-sm">Cache hit rate</h2>
        <p className="text-muted-foreground text-xs">
          {metrics.promptInput === null
            ? 'Prompt tokens not reported'
            : `${formatTokens(metrics.promptInput)} prompt tokens`}
        </p>
      </div>
      <p className="font-semibold text-6xl tabular-nums leading-none tracking-tighter">
        {formatRate(metrics.cacheReadShare)}
      </p>
      <PromptBar className="h-2.5" totals={metrics} />
      <dl className="flex flex-col gap-1.5 text-sm">
        {PARTS.map(({ label, field, className }) => (
          <div className="flex items-center gap-2" key={field}>
            <span aria-hidden="true" className={cn('size-2.5 rounded-xs', className)} />
            <dt className="mr-auto text-muted-foreground">{label}</dt>
            <dd className="font-mono tabular-nums">
              {metrics[field] === null ? (
                <span className="text-muted-foreground">Not reported</span>
              ) : (
                formatTokens(metrics[field])
              )}
            </dd>
          </div>
        ))}
      </dl>
      {notes.length > 0 ? (
        <p className="text-pretty text-muted-foreground text-sm">{notes.join(' ')}</p>
      ) : null}
    </div>
  );
}

function ScopeRow({
  label,
  usage,
  total = false,
}: {
  label: string;
  usage: ProfileScopeUsage;
  total?: boolean;
}) {
  const { metrics, cost } = usage;
  const cell = cn('text-right font-mono tabular-nums', total && 'py-3 font-semibold text-lg');
  return (
    <TableRow>
      <TableHead className="text-foreground" scope="row">
        {label}
      </TableHead>
      <TableCell className={cell}>{formatRate(metrics.cacheReadShare)}</TableCell>
      <TableCell className={cell}>{formatTokens(notFromCache(metrics))}</TableCell>
      <TableCell className={cell}>{formatTokens(metrics.output)}</TableCell>
      <TableCell className="text-right font-mono text-muted-foreground tabular-nums">
        {formatTokens(metrics.reasoningOutput)}
      </TableCell>
      <TableCell className={cell}>{formatNumber(metrics.calls)}</TableCell>
      <TableCell className={cell}>{formatCost(cost)}</TableCell>
    </TableRow>
  );
}

const COLUMNS = [
  'Hit rate',
  'Not from cache',
  'Output',
  'of which reasoning',
  'Calls',
  'Cost',
] as const;

function largestPromptDetail(model: LaneModelData | null): string {
  if (!model) return '';
  let largest = model.cols[0];
  for (const call of model.cols) {
    if ((call.promptInput ?? 0) > (largest?.promptInput ?? 0)) largest = call;
  }
  if (!largest || largest.promptInput === null) return '';
  return largest.contextWindow === null || largest.contextPercent === null
    ? ' (window unknown)'
    : ` (${Math.round(largest.contextPercent)}% of ${formatTokens(largest.contextWindow)} window)`;
}

function PromptFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono tabular-nums">{value}</dd>
    </div>
  );
}

function costNote(cost: CostSummary): string | null {
  if (cost.costUsd === null || cost.reportedSessions >= cost.totalSessions) return null;
  return `Cost is a minimum: ${cost.reportedSessions} of ${cost.totalSessions} sessions report it. Runwire never estimates the rest.`;
}

export function Summary({ sessionId, laneModel, refresh = 0 }: SummaryProps) {
  const context = useSessionProfileContext(sessionId, { refresh });
  const signals = useSessionProfileSignals(sessionId, { scope: 'tree', refresh });
  if (context.isPending)
    return <Skeleton aria-label="Loading summary" className="h-72 w-full" role="status" />;
  if (context.isError)
    return (
      <PanelError onRetry={() => void context.refetch()} title="The summary could not be loaded" />
    );
  const { tree, own, subagents, descendants } = context.data;
  const rereads = (signals.data?.cacheBreaks ?? []).map((item) => item.rereadTokens);
  const note = costNote(tree.cost);
  return (
    <div className="flex flex-col gap-3">
      <Panel className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <HitRate metrics={tree.metrics} notes={summaryNotes(tree.metrics, rereads)} />
        <div className="flex min-w-0 flex-col justify-between gap-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scope</TableHead>
                {COLUMNS.map((column) => (
                  <TableHead className="text-right" key={column}>
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              <ScopeRow label="Total" total usage={tree} />
              {descendants.length > 0 ? (
                <>
                  <ScopeRow label="This session" usage={own} />
                  <ScopeRow label={plural(descendants.length, 'subagent')} usage={subagents} />
                </>
              ) : null}
            </TableBody>
          </Table>
          <dl className="flex flex-wrap gap-x-7 gap-y-1 text-sm">
            <PromptFact label="Average prompt" value={formatTokens(tree.metrics.avgPromptInput)} />
            <PromptFact label="P95 prompt" value={formatTokens(tree.metrics.p95PromptInput)} />
            <PromptFact
              label="Largest prompt"
              value={`${formatTokens(tree.metrics.peakPromptInput)}${largestPromptDetail(laneModel)}`}
            />
          </dl>
        </div>
      </Panel>
      {note ? <p className="text-muted-foreground text-sm">{note}</p> : null}
    </div>
  );
}
