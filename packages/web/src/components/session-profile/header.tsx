import type { ApiSessionDetail } from '@runwire/core';
import { Link } from '@tanstack/react-router';
import { ChevronRightIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { HarnessIcon } from '@/components/harness-identity';
import { RelativeDate } from '@/components/relative-date';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useSessionProfileContext } from '@/queries/session-profile';
import { formatMinutes, readableAgent } from './format';

export type HeaderProps = {
  session: ApiSessionDetail;
  refresh?: number;
};

const LINK_CLASS = 'underline underline-offset-4 hover:text-foreground';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-1.5 font-medium">{children}</dd>
    </div>
  );
}

function SessionTime({
  activeMs,
  elapsedMs,
}: {
  activeMs: number | null;
  elapsedMs: number | null;
}) {
  if (activeMs === null) return <>—</>;
  return (
    <span>
      {formatMinutes(activeMs)} active
      <span className="font-normal text-muted-foreground">
        {' '}
        · {formatMinutes(elapsedMs)} elapsed
      </span>
    </span>
  );
}

export function Header({ session, refresh = 0 }: HeaderProps) {
  const context = useSessionProfileContext(session.id, { refresh });
  const ancestors = context.data?.lineage?.ancestors ?? [];
  const heading =
    session.title === null && session.agentType !== null
      ? readableAgent(session.agentType)
      : session.name;
  const showTitle = session.title !== null && session.title !== session.name;
  return (
    <header className="flex flex-col gap-2">
      {ancestors.length > 0 ? (
        <nav aria-label="Parent sessions">
          <ol className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm">
            {ancestors.map((ancestor) => (
              <li className="flex items-center gap-2" key={ancestor.id}>
                <Link
                  className={LINK_CLASS}
                  params={{ id: ancestor.id }}
                  search={{}}
                  to="/sessions/$id"
                >
                  {ancestor.name}
                </Link>
                <ChevronRightIcon aria-hidden="true" className="size-3.5" />
              </li>
            ))}
            <li aria-current="page">{heading}</li>
          </ol>
        </nav>
      ) : null}
      <h1 className="text-balance font-semibold text-2xl tracking-tight">{heading}</h1>
      {showTitle ? <p className="text-muted-foreground text-sm">{session.title}</p> : null}
      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <Fact label="Harness">
          <HarnessIcon id={session.harness.id} />
          {session.harness.displayName}
        </Fact>
        <Fact label="Project">
          {session.project ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <span className="cursor-help underline decoration-dotted underline-offset-4" />
                }
              >
                {session.project.name}
              </TooltipTrigger>
              <TooltipContent>{session.project.key}</TooltipContent>
            </Tooltip>
          ) : (
            'no project'
          )}
        </Fact>
        <Fact label="Started">
          <RelativeDate value={session.startedAt} />
        </Fact>
        <Fact label="Time">
          {context.isPending ? (
            <Skeleton className="h-4 w-32" />
          ) : (
            <SessionTime
              activeMs={context.data?.activeMs ?? null}
              elapsedMs={context.data?.elapsedMs ?? null}
            />
          )}
        </Fact>
      </dl>
    </header>
  );
}

export function HeaderSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-8 w-80 max-w-full" />
      <Skeleton className="h-4 w-96 max-w-full" />
    </div>
  );
}
