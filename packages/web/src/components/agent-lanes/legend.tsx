import type { ReactNode } from 'react';
import { FailureMark } from './marks';
import { kindSwatches } from './renderer/theme';

export type LegendProps = { bucketSize: number };

function Entry({ children, label }: { children: ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      {children}
      {label}
    </span>
  );
}

function CacheSwatch({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden="true" height="14" viewBox="0 0 20 14" width="20">
      {children}
    </svg>
  );
}

export function Legend({ bucketSize }: LegendProps) {
  return (
    <section
      aria-label="Agent lanes legend"
      className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t px-3 py-2 text-muted-foreground text-xs"
    >
      {kindSwatches.map(({ label, token }) => (
        <Entry key={token} label={label}>
          <span
            aria-hidden="true"
            className="inline-block size-2 rounded-xs"
            style={{ backgroundColor: `var(${token})` }}
          />
        </Entry>
      ))}
      <span aria-hidden="true" className="h-3.5 w-px bg-border" />
      <Entry label="Cache kept">
        <CacheSwatch>
          <path d="M0 6h20v2h-20z" fill="var(--lane-cache-kept)" />
        </CacheSwatch>
      </Entry>
      <Entry label="Not from cache">
        <CacheSwatch>
          <path d="M0 3h20v2h-20z" fill="var(--lane-cache-kept)" />
          <path d="M6 5h8v7h-8z" fill="var(--lane-fresh)" />
        </CacheSwatch>
      </Entry>
      <Entry label="Cache break">
        <CacheSwatch>
          <path d="M0 6h7v2h-7z" fill="var(--lane-cache-kept)" />
          <path d="M4 0h10l-5 5zM8 0h2v14h-2zM8 6h12v6h-12z" fill="var(--lane-cache-break)" />
        </CacheSwatch>
      </Entry>
      <Entry label="Failed call">
        <FailureMark />
      </Entry>
      <span className="ml-auto">
        1 column = {bucketSize} {bucketSize === 1 ? 'call' : 'calls'}
      </span>
    </section>
  );
}
