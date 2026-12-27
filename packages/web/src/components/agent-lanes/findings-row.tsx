import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { formatNumber } from '@/components/session-profile/format';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { FINDING_MARKS } from './finding-marks';
import { type Finding, type FindingGroup, type FindingKind, findingKinds } from './findings';
import type { LaneModelData } from './model';

export type ActiveFinding = { kind: FindingKind; index: number };
export type FindingsRowProps = {
  model: LaneModelData;
  groups: Record<FindingKind, FindingGroup>;
  active: ActiveFinding | null;
  threshold: number;
  onActivate: (active: ActiveFinding | null) => void;
  onThreshold: (value: number) => void;
};

function FindingsList({
  model,
  group,
  active,
  threshold,
  onSelect,
  onThreshold,
}: {
  model: LaneModelData;
  group: FindingGroup;
  active: ActiveFinding;
  threshold: number;
  onSelect: (index: number) => void;
  onThreshold: (value: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="sm" variant="ghost" />}>List</PopoverTrigger>
      <PopoverContent className="max-h-[60vh] w-107 max-w-[90vw] overflow-y-auto" align="end">
        <div className="flex items-baseline justify-between gap-3">
          <PopoverTitle>{group.title}</PopoverTitle>
          <span className="shrink-0 text-muted-foreground text-xs">{group.order}</span>
        </div>
        {active.kind === 'context' ? (
          <label className="flex items-center gap-2 text-xs">
            Threshold
            <input
              type="number"
              min="1"
              max="100"
              defaultValue={threshold}
              className="w-16 rounded border bg-background px-2 py-1"
              onChange={(event) => {
                const value = event.currentTarget.valueAsNumber;
                if (Number.isFinite(value) && value >= 1 && value <= 100) onThreshold(value);
              }}
            />
            % of the context window
          </label>
        ) : null}
        <ul aria-label="Findings" className="flex flex-col">
          {group.findings.map((finding, index) => (
            <li key={`${finding.agentId}:${finding.from}`}>
              <Button
                variant="ghost"
                size="sm"
                aria-current={index === active.index ? 'true' : undefined}
                className={cn(
                  'h-auto w-full justify-start gap-3 whitespace-normal py-1.5 text-left font-normal',
                  index === active.index && 'bg-muted',
                )}
                onClick={() => {
                  onSelect(index);
                  setOpen(false);
                }}
              >
                <span className="flex-1">
                  {agentLabel(model, finding)}{' '}
                  <span className="text-muted-foreground">{finding.text}</span>
                </span>
                <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                  {callRange(finding)}
                </span>
              </Button>
            </li>
          ))}
        </ul>
        {group.findings.length === 0 ? (
          <p className="text-muted-foreground text-xs">Nothing to review in this session</p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function agentLabel(model: LaneModelData, finding: Finding): string {
  return model.byId.get(finding.agentId)?.label ?? 'Agent';
}

function callRange({ from, to }: Finding): string {
  return to > from ? `#${from + 1}–${to + 1}` : `#${from + 1}`;
}

export function FindingsRow({
  model,
  groups,
  active,
  threshold,
  onActivate,
  onThreshold,
}: FindingsRowProps) {
  const group = active ? groups[active.kind] : null;
  const total = group?.findings.length ?? 0;
  const finding = active ? group?.findings[active.index] : undefined;
  const step = (delta: number) => {
    if (active && total > 0)
      onActivate({ kind: active.kind, index: (active.index + delta + total) % total });
  };
  const description = finding ? `${agentLabel(model, finding)} · ${finding.text}` : '';
  return (
    <section
      aria-label="Session findings"
      className="flex min-h-11 flex-wrap items-center gap-2 border-t px-3 py-1.5 text-xs"
    >
      <h3 className="mr-1 text-muted-foreground">Findings</h3>
      {findingKinds.map((kind) => {
        const { label, count } = groups[kind];
        const pressed = active?.kind === kind;
        return (
          <Button
            key={kind}
            size="sm"
            variant="outline"
            aria-pressed={pressed}
            title={count === null ? 'Not recorded in this session' : undefined}
            className={cn(
              'gap-1.5 text-xs',
              !count && 'text-muted-foreground',
              pressed && 'border-foreground bg-muted dark:border-foreground',
            )}
            onClick={() => onActivate(pressed ? null : { kind, index: 0 })}
          >
            {FINDING_MARKS[kind]}
            {label}{' '}
            <span className="font-mono font-semibold tabular-nums">
              {count === null ? '—' : formatNumber(count)}
            </span>
          </Button>
        );
      })}
      {active && group ? (
        <div className="ml-auto flex min-w-0 max-w-full items-center gap-1">
          <p
            role="status"
            aria-label="Current finding"
            className="min-w-0 truncate"
            title={description}
          >
            {finding ? (
              <>
                <span className="font-mono tabular-nums">
                  {active.index + 1} of {formatNumber(total)}
                </span>{' '}
                <span className="text-muted-foreground">{description}</span>
              </>
            ) : (
              <span className="text-muted-foreground">
                {group.count === null
                  ? 'Not recorded in this session'
                  : 'Nothing to review in this session'}
              </span>
            )}
          </p>
          <FindingsList
            key={active.kind}
            model={model}
            group={group}
            active={active}
            threshold={threshold}
            onSelect={(index) => onActivate({ kind: active.kind, index })}
            onThreshold={onThreshold}
          />
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Previous finding"
            disabled={total === 0}
            onClick={() => step(-1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Next finding"
            disabled={total === 0}
            onClick={() => step(1)}
          >
            <ChevronRight />
          </Button>
        </div>
      ) : null}
    </section>
  );
}
