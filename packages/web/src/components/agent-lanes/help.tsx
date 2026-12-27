import { CircleHelp } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { tierName } from './call-summary';
import { LaneSample } from './lane-sample';
import {
  CacheBreakMark,
  ContextMark,
  DashesMark,
  DotsMark,
  FailureMark,
  SkillMark,
  TierMark,
} from './marks';

const EXPLANATIONS: readonly { sample: ReactNode; title: string; text: string }[] = [
  {
    sample: (
      <LaneSample
        calls={[
          { kind: 'look', fresh: 1200, cache: 'kept' },
          { kind: 'write', fresh: 900, cache: 'kept' },
          { kind: 'exec', fresh: 2100, cache: 'kept' },
          { kind: 'agent', fresh: 1400, cache: 'kept' },
        ]}
      />
    ),
    title: 'Each block is one model call',
    text: 'Left to right in the order they started. Width is not duration. The color is what the call did.',
  },
  {
    sample: (
      <LaneSample
        calls={[
          { kind: 'look', fresh: 900, cache: 'kept' },
          { kind: 'look', fresh: 900, cache: 'kept' },
          { kind: 'write', fresh: 900, cache: 'kept' },
          { kind: 'exec', fresh: 900, cache: 'kept' },
        ]}
      />
    ),
    title: 'The line below is the cache',
    text: 'It is drawn when at least 80% of the previous prompt came from cache.',
  },
  {
    sample: (
      <LaneSample
        calls={[
          { kind: 'look', fresh: 1200, cache: 'kept' },
          { kind: 'look', fresh: 900, cache: 'kept' },
          { kind: 'exec', fresh: 44000, cache: 'break' },
          { kind: 'look', fresh: 1200, cache: 'kept' },
        ]}
      />
    ),
    title: 'A pink cut is a cache break',
    text: 'The call read again what was already cached. The bar shows how much.',
  },
  {
    sample: (
      <LaneSample
        calls={[
          { kind: 'look', fresh: 1200, cache: 'kept' },
          { kind: 'look', fresh: 46800, cache: 'kept' },
          { kind: 'write', fresh: 1000, cache: 'kept' },
          { kind: 'look', fresh: 1500, cache: 'kept' },
        ]}
      />
    ),
    title: 'Bars are input that did not come from cache',
    text: 'Taller means more tokens, on a logarithmic scale up to 1M. On an unbroken line it is new content, not a break.',
  },
  {
    sample: (
      <LaneSample
        calls={[
          { kind: 'look', fresh: 18000, cache: 'cold' },
          { kind: 'look', fresh: 1500, cache: 'kept' },
          { kind: 'look', fresh: 8200, cache: 'compacted' },
          { kind: 'write', fresh: 1200, cache: 'kept' },
        ]}
      />
    ),
    title: 'A ring starts a cache, arrows mark a compaction',
    text: 'No line and no pink: little came from cache, but it is not a break.',
  },
  {
    sample: (
      <div className="flex w-36 shrink-0 flex-col gap-0.5">
        {(['high', 'mid', 'low'] as const).map((tier) => (
          <span key={tier} className="flex items-center gap-2">
            <TierMark tier={tier} /> {tierName(tier)} tier
          </span>
        ))}
      </div>
    ),
    title: 'Model tier is on the lane name',
    text: 'It appears inside a lane only where the model changes.',
  },
  {
    sample: (
      <div className="flex w-36 shrink-0 gap-2 border-foreground/60 border-l py-1 pl-2">
        <strong className="font-semibold">2</strong>
        <span className="text-muted-foreground">37 calls</span>
      </div>
    ),
    title: 'A vertical line starts a turn',
    text: 'A turn runs from one message in the main session to the next. Its count includes the subagent calls in between.',
  },
];

const KEY: readonly { mark: ReactNode; text: string }[] = [
  { mark: <FailureMark />, text: 'A tool call failed' },
  { mark: <DashesMark />, text: 'Dashes: no call from this agent' },
  { mark: <SkillMark />, text: 'A skill was used' },
  { mark: <DotsMark />, text: 'Dots: cache or prompt not recorded' },
  { mark: <ContextMark />, text: 'Context used by each agent' },
  { mark: <CacheBreakMark />, text: 'Whole session: breaks at any zoom' },
];

export function Help() {
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        <CircleHelp aria-hidden="true" /> How to read
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-[88vh] w-140 max-w-[92vw] gap-3 overflow-y-auto p-4 text-[13px] leading-snug"
      >
        <PopoverTitle className="font-semibold text-base">How to read this chart</PopoverTitle>
        {EXPLANATIONS.map(({ sample, title, text }) => (
          <div key={title} className="flex items-center gap-4">
            {sample}
            <div>
              <h4 className="font-semibold">{title}</h4>
              <p className="text-muted-foreground">{text}</p>
            </div>
          </div>
        ))}
        <ul className="grid grid-cols-1 gap-x-5 gap-y-1 border-t pt-3 sm:grid-cols-2">
          {KEY.map(({ mark, text }) => (
            <li key={text} className="flex items-center gap-2">
              {mark}
              {text}
            </li>
          ))}
        </ul>
        <div className="border-t pt-3">
          <h4 className="font-semibold">What counts as a cache break</h4>
          <p className="text-muted-foreground">
            The previous prompt had at least 20k tokens and was at least half cached. The new one is
            at least 80% as long, yet less than half of the previous prompt came from cache. Runwire
            shows the pause and any model change before it. It does not know the cause.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
