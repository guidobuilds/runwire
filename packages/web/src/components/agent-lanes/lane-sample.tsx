import type { LaneCallKind } from '@runwire/core';
import { freshBarHeight, laneGeometry } from './renderer/lane-geometry';

export type SampleCall = {
  kind: LaneCallKind;
  fresh: number;
  cache: 'kept' | 'break' | 'cold' | 'compacted';
};

const CALL_WIDTH = 34;
const LANE_HEIGHT = 56;
const BLOCK_WIDTH = CALL_WIDTH - 2;

export function LaneSample({ calls }: { calls: readonly SampleCall[] }) {
  const { blockTop, blockBottom, trackTop, trackHeight } = laneGeometry(LANE_HEIGHT);
  return (
    <svg
      aria-hidden="true"
      className="w-36 shrink-0"
      fill="none"
      viewBox={`-4 0 ${CALL_WIDTH * 4 + 4} ${LANE_HEIGHT}`}
    >
      {calls.map(({ kind, fresh, cache }, index) => {
        const x = index * CALL_WIDTH;
        const bar = freshBarHeight(fresh, trackHeight - 2);
        const broken = cache === 'break';
        const color = broken ? 'var(--lane-cache-break)' : 'var(--lane-fresh)';
        return (
          <g key={x}>
            <rect
              fill={`var(--lane-kind-${kind})`}
              height={blockBottom - blockTop}
              width={BLOCK_WIDTH}
              x={x}
              y={blockTop}
            />
            {cache === 'kept' ? (
              <rect
                fill="var(--lane-cache-kept)"
                height="2"
                width={CALL_WIDTH}
                x={x}
                y={trackTop}
              />
            ) : null}
            <rect fill={color} height={bar} width={BLOCK_WIDTH} x={x} y={trackTop + 2} />
            {broken ? (
              <>
                <rect fill={color} height="2" width={BLOCK_WIDTH} x={x} y={trackTop} />
                <rect fill={color} height={LANE_HEIGHT - 3} width="2" x={x - 2} y="1" />
                <path d={`M${x - 2} 0.5h11l-5.5 9z`} fill={color} />
              </>
            ) : null}
            {cache === 'cold' ? (
              <circle
                cx={x + 3}
                cy={trackTop + 1}
                fill="var(--popover)"
                r="2.5"
                stroke="var(--lane-foreground)"
                strokeWidth="1.5"
              />
            ) : null}
            {cache === 'compacted' ? (
              <path
                d={`M${x + 0.5} 2l3 3l-3 3M${x + 9.5} 2l-3 3l3 3`}
                stroke="var(--lane-foreground)"
                strokeWidth="1.6"
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
