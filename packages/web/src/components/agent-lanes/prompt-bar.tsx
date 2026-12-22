import type { CallTotals } from './call-summary';

export function PromptBar({
  totals,
  className = 'h-2',
}: {
  totals: Pick<CallTotals, 'promptInput' | 'cachedInput' | 'cacheWrite' | 'uncachedInput'>;
  className?: string;
}) {
  if (totals.promptInput === null || totals.promptInput <= 0) return null;
  const parts = [
    { token: '--lane-cached', value: totals.cachedInput ?? 0 },
    { token: '--lane-cache-write', value: totals.cacheWrite ?? 0 },
    { token: '--lane-uncached', value: totals.uncachedInput ?? 0 },
  ];
  return (
    <div
      aria-hidden="true"
      className={`flex w-full gap-px overflow-hidden rounded-xs ${className}`}
    >
      {parts
        .filter((part) => part.value > 0)
        .map((part) => (
          <span
            key={part.token}
            className="min-w-px"
            style={{ flexGrow: part.value, flexBasis: 0, backgroundColor: `var(${part.token})` }}
          />
        ))}
    </div>
  );
}
