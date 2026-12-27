import type { ReactNode } from 'react';
import type { LaneColumn } from './model';
import { tierLevels } from './renderer/glyphs';

function Mark({ children, size = 12 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      className="shrink-0"
      fill="none"
      height={size}
      viewBox="0 0 12 12"
      width={size}
    >
      {children}
    </svg>
  );
}

export function CacheBreakMark({ size }: { size?: number }) {
  return (
    <Mark size={size}>
      <path d="M0.5 1h11l-5.5 6z" fill="var(--lane-cache-break)" />
      <path d="M6 5v7" stroke="var(--lane-cache-break)" strokeWidth="2" />
    </Mark>
  );
}

export function FailureMark() {
  return (
    <Mark>
      <path d="M0 0h12v12h-12z" fill="var(--lane-failure)" />
      <path d="M3.2 3.2l5.6 5.6m0 -5.6l-5.6 5.6" stroke="var(--lane-ink)" strokeWidth="1.8" />
    </Mark>
  );
}

export function ContextMark() {
  return (
    <Mark>
      <path d="M0 4h12" stroke="var(--lane-muted)" strokeDasharray="2 2" />
      <path d="M0 11L5 8L11 1" stroke="var(--lane-context)" strokeWidth="1.8" />
    </Mark>
  );
}

export function CompactionMark() {
  return (
    <Mark>
      <path
        d="M1 2.5l3.5 3.5l-3.5 3.5M11 2.5l-3.5 3.5l3.5 3.5"
        stroke="var(--lane-foreground)"
        strokeWidth="1.7"
      />
    </Mark>
  );
}

export function SkillMark() {
  return (
    <Mark>
      <path d="M6 1.5l4.5 4.5l-4.5 4.5l-4.5 -4.5z" fill="var(--lane-muted)" />
    </Mark>
  );
}

export function LaunchMark() {
  return (
    <Mark>
      <path d="M3 0v6q0 3 3 3h6" stroke="var(--lane-kind-agent)" strokeWidth="1.5" />
    </Mark>
  );
}

export function PauseMark() {
  return (
    <Mark>
      <path d="M4 1l-2 10M9 1l-2 10" stroke="var(--lane-muted)" strokeWidth="1.5" />
    </Mark>
  );
}

export function DashesMark() {
  return (
    <Mark>
      <path d="M0 6h12" stroke="var(--lane-muted)" strokeDasharray="3 2" />
    </Mark>
  );
}

export function DotsMark() {
  return (
    <Mark>
      <path d="M0 6h12" stroke="var(--lane-muted)" strokeDasharray="1.5 2.5" strokeWidth="2" />
    </Mark>
  );
}

export function TierMark({ tier }: { tier: LaneColumn['tier'] }) {
  return (
    <Mark>
      {tierLevels(tier).map(({ x, height, filled }) => (
        <rect
          key={x}
          fill={filled ? 'var(--lane-foreground)' : tier ? 'var(--lane-off)' : 'none'}
          height={height}
          stroke={tier ? undefined : 'var(--lane-muted)'}
          strokeWidth={tier ? undefined : 0.8}
          width="3"
          x={x + 0.5}
          y={11 - height}
        />
      ))}
    </Mark>
  );
}
