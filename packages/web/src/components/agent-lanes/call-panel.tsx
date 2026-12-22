import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatRate, formatTime, formatTokens } from '@/components/session-profile/format';
import { Button } from '@/components/ui/button';
import { callNotes, NOTE_CLASS, pauseLabel } from './call-notes';
import { callKindLabel, hitRate } from './call-summary';
import type { LaneColumn, LaneModelData } from './model';
import { PromptBar } from './prompt-bar';

export type CallPanelProps = {
  model: LaneModelData;
  call: LaneColumn;
  onSelect: (call: LaneColumn) => void;
  onOpenNode: (id: string) => void;
  onClose: () => void;
};

const NOT_REPORTED = 'Not reported';

function reported(value: number | null): string {
  return value === null ? NOT_REPORTED : formatTokens(value);
}

function Row({ label, children, detail }: { label: string; children: ReactNode; detail?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right font-mono tabular-nums">
        {children}
        {detail ? <span className="text-muted-foreground"> {detail}</span> : null}
      </dd>
    </div>
  );
}

function CacheBreakNotice({ facts }: { facts: NonNullable<LaneColumn['cacheBreak']> }) {
  const pause =
    facts.pauseMs === null
      ? 'The pause before it is unknown'
      : `There was a ${pauseLabel(facts.pauseMs)} pause before it`;
  return (
    <div className="rounded-md border border-(--lane-cache-break) p-3">
      <p className="font-medium text-(--lane-cache-break)">Cache break</p>
      <p>
        {`Re-read ${formatTokens(facts.rereadTokens)} tokens the previous call already had. ${pause}; the model ${facts.modelChanged ? 'changed' : 'did not change'}.`}
      </p>
    </div>
  );
}

export function CallPanel({ model, call, onSelect, onOpenNode, onClose }: CallPanelProps) {
  const agent = model.byId.get(call.agentId);
  if (!agent) return null;
  const previous = agent.cols[call.local - 1];
  const next = agent.cols[call.local + 1];
  const reportsCacheWrite = agent.cols.some((item) => (item.cacheWrite ?? 0) > 0);
  const notes = callNotes(model, call).filter((note) => note.tone !== 'break');
  return (
    <aside
      aria-label="Call details"
      className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto border-t p-4 text-xs lg:w-80 lg:border-t-0 lg:border-l"
    >
      <div className="flex items-center gap-1">
        <h3 className="mr-auto min-w-0 truncate font-semibold text-sm">
          {callKindLabel(call)}{' '}
          <span className="font-mono font-normal text-muted-foreground text-xs">
            #{call.index + 1}
          </span>
        </h3>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Previous call"
          disabled={!previous}
          onClick={() => previous && onSelect(previous)}
        >
          <ChevronLeft />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Next call"
          disabled={!next}
          onClick={() => next && onSelect(next)}
        >
          <ChevronRight />
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label="Close call details" onClick={onClose}>
          <X />
        </Button>
      </div>
      {call.cacheBreak ? <CacheBreakNotice facts={call.cacheBreak} /> : null}
      {notes.map((note) => (
        <p key={note.text} className={NOTE_CLASS[note.tone]}>
          {note.text}
        </p>
      ))}
      <PromptBar totals={call} />
      <dl>
        <Row label="Prompt">{reported(call.promptInput)}</Row>
        <Row label="From cache" detail={call.promptInput ? formatRate(hitRate(call)) : undefined}>
          {reported(call.cachedInput)}
        </Row>
        <Row label="Cache write">
          {reportsCacheWrite ? reported(call.cacheWrite) : NOT_REPORTED}
        </Row>
        <Row label="Uncached">{reported(call.uncachedInput)}</Row>
        <Row label="Output">{reported(call.output)}</Row>
        <Row label="of which reasoning">{reported(call.reasoningOutput)}</Row>
        <Row
          label="Context used"
          detail={
            call.contextWindow === null ? undefined : `of ${formatTokens(call.contextWindow)}`
          }
        >
          {call.contextPercent === null ? 'Window unknown' : formatRate(call.contextPercent / 100)}
        </Row>
        <Row label="Agent">{agent.label}</Row>
        <Row label="Model">{call.model ?? 'Unknown model'}</Row>
        <Row label="Time">{formatTime(new Date(call.at).toISOString())}</Row>
      </dl>
      {agent.parentId !== null ? (
        <Button size="sm" variant="outline" onClick={() => onOpenNode(agent.id)}>
          Open subagent profile
        </Button>
      ) : null}
    </aside>
  );
}
