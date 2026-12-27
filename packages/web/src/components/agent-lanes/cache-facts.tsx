import type { ReactNode } from 'react';
import { formatTokens } from '@/components/session-profile/format';
import { breakFacts } from './call-notes';
import { CacheBreakMark } from './marks';
import type { LaneColumn } from './model';

const NOTABLE_NEW_TOKENS = 20_000;

export function CacheBreakBox({ call }: { call: LaneColumn }) {
  if (!call.cacheBreak) return null;
  const before = call.previousPrompt?.cachedInput ?? null;
  return (
    <div className="flex flex-col gap-0.5 rounded-md border border-(--lane-cache-break) px-2.5 py-2">
      <p className="flex items-center gap-1.5 font-semibold">
        <CacheBreakMark />
        Cache break: re-read {formatTokens(call.cacheBreak.rereadTokens)}
      </p>
      {before !== null ? (
        <p className="text-muted-foreground">
          Cached input fell from {formatTokens(before)} to {formatTokens(call.cachedInput ?? 0)}.
        </p>
      ) : null}
      <p className="text-muted-foreground">{breakFacts(call)}.</p>
    </div>
  );
}

export function KeptCacheNote({ call }: { call: LaneColumn }): ReactNode {
  if (!call.cacheKept || (call.fresh ?? 0) < NOTABLE_NEW_TOKENS) return null;
  return <p className="text-muted-foreground">The cache was kept, so this input is new.</p>;
}

export type FreshRow = { label: string; tokens: number };

export function freshRows(calls: readonly LaneColumn[]): FreshRow[] {
  const total = calls.reduce((sum, call) => sum + (call.fresh ?? 0), 0);
  const reread = calls.reduce((sum, call) => sum + (call.cacheBreak?.rereadTokens ?? 0), 0);
  if (reread === 0) return [{ label: 'Not from cache', tokens: total }];
  return [
    { label: 'Re-read', tokens: reread },
    ...(total > reread ? [{ label: 'New', tokens: total - reread }] : []),
  ];
}
