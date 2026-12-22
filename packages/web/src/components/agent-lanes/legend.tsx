import type { LaneDetail } from './renderer/lane-geometry';
import { laneRoleSwatches } from './renderer/theme';

export type LegendProps = { bucketSize: number; detail?: LaneDetail };

export function Legend({ bucketSize, detail = 'color' }: LegendProps) {
  const { kinds, tiers } = laneRoleSwatches();
  return (
    <section
      aria-label="Agent lanes legend"
      className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t px-3 py-2 text-muted-foreground text-xs"
    >
      {[...kinds, ...tiers].map(({ label, token }) => (
        <span key={token} className="inline-flex items-center gap-1">
          <span
            aria-hidden="true"
            className="inline-block size-2 rounded-sm"
            style={{ backgroundColor: `var(${token})` }}
          />
          {label}
        </span>
      ))}
      {detail !== 'color' ? (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className="inline-flex h-2 w-5 overflow-hidden rounded-xs">
            <span className="flex-1 bg-(--lane-cached)" />
            <span className="w-1.5 bg-(--lane-uncached)" />
          </span>
          From cache / new
        </span>
      ) : null}
      <span className="inline-flex items-center gap-1">
        <span
          aria-hidden="true"
          className="inline-block size-2.5 rounded-xs border-2 border-(--lane-cache-break)"
        />
        Cache break
      </span>
      <span className="inline-flex items-center gap-1">
        <span aria-hidden="true" className="inline-block size-2 bg-(--lane-failure)" />
        Failure
      </span>
      <span className="ml-auto">
        1 column = {bucketSize} {bucketSize === 1 ? 'call' : 'calls'}
      </span>
    </section>
  );
}
