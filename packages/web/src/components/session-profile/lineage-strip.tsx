import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useSessionProfileContext } from '@/queries/session-profile';
import { formatRate, formatTime } from './format';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p>
      <span className="text-muted-foreground">{label}</span>{' '}
      <span className="font-medium">{children}</span>
    </p>
  );
}

export function LineageStrip({ sessionId, refresh = 0 }: { sessionId: string; refresh?: number }) {
  const lineage = useSessionProfileContext(sessionId, { refresh }).data?.lineage;
  if (!lineage) return null;
  const launch = lineage.launchedBy;
  const launcher = launch
    ? lineage.ancestors.find((ancestor) => ancestor.id === launch.sessionId)
    : null;
  return (
    <section
      aria-label="Place in the parent session"
      className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-xl border px-4 py-3 text-sm"
    >
      {launch && launcher ? (
        <Fact label="Launched by">
          {launcher.agentType ?? launcher.name}
          {launch.at ? ` at ${formatTime(launch.at)}` : ''}
        </Fact>
      ) : (
        <p className="text-muted-foreground">The launching call was not recorded</p>
      )}
      <Fact label="Share of the tree’s output">{formatRate(lineage.outputShare)}</Fact>
      <Fact label="Share of tokens not from cache">{formatRate(lineage.notFromCacheShare)}</Fact>
      {launch ? (
        <Link
          className="ml-auto underline underline-offset-4"
          params={{ id: launch.sessionId }}
          search={{ call: launch.seq }}
          to="/sessions/$id"
        >
          Show in parent execution
        </Link>
      ) : null}
    </section>
  );
}
