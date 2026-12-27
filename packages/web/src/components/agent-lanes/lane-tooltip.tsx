import type { CSSProperties, ReactNode } from 'react';
import { formatRate, formatTime, formatTokens } from '@/components/session-profile/format';
import { cn } from '@/lib/utils';
import { CacheBreakBox, freshRows, KeptCacheNote } from './cache-facts';
import { type CallNote, callNotes, NOTE_CLASS } from './call-notes';
import {
  callKindLabel,
  callsBetween,
  hitRate,
  kindLabel,
  laneGapAt,
  sumCalls,
  tierName,
} from './call-summary';
import { CacheBreakMark, FailureMark, TierMark } from './marks';
import type { LaneColumn, LaneModelData } from './model';

export type LaneTooltipProps = {
  model: LaneModelData;
  agentId: string;
  column: number;
  endColumn?: number;
  style?: CSSProperties;
};

function Row({ label, value, detail }: { label: string; value: ReactNode; detail?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-mono tabular-nums">
        {value}
        {detail ? <span className="text-muted-foreground"> {detail}</span> : null}
      </dd>
    </div>
  );
}

const NOTE_MARKS: Partial<Record<CallNote['tone'], ReactNode>> = {
  break: <CacheBreakMark />,
  failure: <FailureMark />,
};

function groupNotes(calls: readonly LaneColumn[]): CallNote[] {
  const count = (read: (call: LaneColumn) => number) => calls.reduce((n, c) => n + read(c), 0);
  const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'} in this column`;
  const breaks = count((call) => (call.cacheBreak ? 1 : 0));
  const failures = count((call) => call.fails);
  const launches = count((call) => call.spawns.length);
  const compactions = count(
    (call) => call.events.filter((event) => event.kind === 'compaction').length,
  );
  return [
    ...(breaks ? [{ tone: 'break', text: plural(breaks, 'cache break') } as const] : []),
    ...(failures ? [{ tone: 'failure', text: plural(failures, 'failed tool call') } as const] : []),
    ...(launches ? [{ tone: 'launch', text: plural(launches, 'subagent launch') } as const] : []),
    ...(compactions ? [{ tone: 'plain', text: plural(compactions, 'compaction') } as const] : []),
  ];
}

function actionSummary(calls: readonly LaneColumn[]): string {
  const counts = new Map<string, number>();
  for (const call of calls) {
    const label = kindLabel(call.kind);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => `${label} ${count}`).join(', ');
}

function modelSummary(calls: readonly LaneColumn[]): string {
  const names = [...new Set(calls.map((call) => call.model ?? 'Unknown model'))];
  return names.length > 1 ? `${names.length} models` : (names[0] ?? 'Unknown model');
}

function CallsContent({
  model,
  calls,
}: {
  model: LaneModelData;
  calls: readonly [LaneColumn, ...LaneColumn[]];
}) {
  const [first] = calls;
  const single = calls.length === 1;
  const totals = sumCalls(calls);
  const notes = single ? callNotes(model, first) : groupNotes(calls);
  const reported = totals.promptInput !== null && totals.promptInput > 0;
  const contexts = calls.flatMap((call) =>
    call.contextPercent === null ? [] : [call.contextPercent],
  );
  const footer = [
    ...(single
      ? [formatTime(new Date(first.at).toISOString())]
      : [modelSummary(calls), 'Zoom in to separate the calls']),
    ...(contexts.length === 0 && reported ? ['context window unknown'] : []),
  ];
  return (
    <>
      {single ? <CacheBreakBox call={first} /> : null}
      {notes.map((note) => (
        <p key={note.text} className={cn('flex items-center gap-1.5', NOTE_CLASS[note.tone])}>
          {NOTE_MARKS[note.tone]}
          {note.text}
        </p>
      ))}
      {single ? <KeptCacheNote call={first} /> : null}
      <dl className="flex flex-col gap-1.5">
        {single ? null : <Row label="Actions" value={actionSummary(calls)} />}
        {reported ? (
          <>
            {freshRows(calls).map(({ label, tokens }) => (
              <Row key={label} label={label} value={formatTokens(tokens)} />
            ))}
            <Row
              label="From cache"
              value={formatTokens(totals.cachedInput ?? 0)}
              detail={formatRate(hitRate(totals))}
            />
          </>
        ) : (
          <Row label="Prompt" value="Not reported" />
        )}
        <Row
          label="Output"
          value={totals.output === null ? 'Not reported' : formatTokens(totals.output)}
        />
        {contexts.length > 0 ? (
          <Row
            label={single ? 'Context used' : 'Peak context'}
            value={formatRate(Math.max(...contexts) / 100)}
            detail={single ? `of ${formatTokens(first.contextWindow)}` : undefined}
          />
        ) : reported ? (
          <Row label="Prompt" value={formatTokens(totals.promptInput)} />
        ) : null}
      </dl>
      <p className="border-t pt-2 text-muted-foreground">{footer.join(' · ')}</p>
    </>
  );
}

export function LaneTooltip({
  model,
  agentId,
  column,
  endColumn = column,
  style,
}: LaneTooltipProps) {
  const agent = model.byId.get(agentId);
  if (!agent) return null;
  const [first, ...rest] = callsBetween(agent, column, endColumn);
  const gap = first ? null : laneGapAt(model, agent, column);
  if (!first && !gap) return null;
  const range = first
    ? { from: first.index, to: rest.at(-1)?.index ?? first.index }
    : { from: gap?.from ?? column, to: gap?.to ?? column };
  const title = first
    ? rest.length > 0
      ? `${rest.length + 1} calls`
      : callKindLabel(first)
    : gap && gap.running.length > 0
      ? 'Waiting'
      : 'Idle';
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-30 flex w-72 flex-col gap-2.5 rounded-lg border bg-popover p-3 text-popover-foreground text-xs shadow-lg"
      style={style}
    >
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-semibold text-sm">{title}</p>
          <span className="font-mono text-muted-foreground tabular-nums">
            #{range.from + 1}
            {range.to > range.from ? `–${range.to + 1}` : ''}
          </span>
        </div>
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <span className="min-w-0 truncate">
            {agent.label}
            {first && rest.length === 0 ? ` · ${first.model ?? 'Unknown model'}` : ''}
          </span>
          {first && rest.length === 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1">
              <TierMark tier={first.tier} />
              {tierName(first.tier)}
            </span>
          ) : null}
        </p>
      </div>
      {first ? (
        <CallsContent model={model} calls={[first, ...rest]} />
      ) : gap ? (
        <dl className="flex flex-col gap-1.5">
          {gap.running.length > 0 ? (
            <Row
              label="Running"
              value={`${gap.running.length} subagent${gap.running.length === 1 ? '' : 's'}`}
            />
          ) : null}
          <Row label="Calls meanwhile" value={gap.to - gap.from + 1} />
        </dl>
      ) : null}
    </div>
  );
}
