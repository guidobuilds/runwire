import { useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronLeftIcon, RefreshCwIcon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { AgentLanes, type FocusedCall } from '@/components/agent-lanes/agent-lanes';
import { DetailTabs } from '@/components/session-profile/detail-tabs';
import { Header, HeaderSkeleton } from '@/components/session-profile/header';
import { LauncherLine } from '@/components/session-profile/launcher-line';
import { LineageStrip } from '@/components/session-profile/lineage-strip';
import { ModelsTable } from '@/components/session-profile/models-table';
import { Panel } from '@/components/session-profile/panel';
import { RelatedSessions } from '@/components/session-profile/related-sessions';
import { SignalsStrip } from '@/components/session-profile/signals-strip';
import { Summary } from '@/components/session-profile/summary';
import { useLaneModel } from '@/components/session-profile/use-lane-model';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api/client';
import { useScanMutation } from '@/queries/scan';
import { useSessionProfileContext } from '@/queries/session-profile';
import { useSession } from '@/queries/sessions';

export const Route = createFileRoute('/sessions/$id')({
  component: SessionProfileRoute,
  validateSearch: (search: Record<string, unknown>): { call?: number } => {
    const call = Number(search.call);
    return search.call !== undefined && Number.isInteger(call) && call >= 0 ? { call } : {};
  },
});

const PAGE_CLASS = 'flex flex-col gap-5 p-4 lg:p-6';

function PageSkeleton() {
  return (
    <div className={PAGE_CLASS}>
      <TopBar />
      <HeaderSkeleton />
      <Skeleton className="h-72 w-full" />
      <Skeleton className="h-19 w-full" />
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

function TopBar({ onRefresh }: { onRefresh?: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Link
        className="flex items-center gap-1 text-muted-foreground text-sm underline-offset-4 hover:underline"
        to="/sessions"
      >
        <ChevronLeftIcon aria-hidden="true" className="size-4" />
        Sessions
      </Link>
      {onRefresh ? (
        <Button onClick={onRefresh} size="sm" type="button" variant="outline">
          <RefreshCwIcon data-icon="inline-start" />
          Refresh
        </Button>
      ) : null}
    </div>
  );
}

function SessionMissing({ onScanned }: { onScanned: () => void }) {
  const scan = useScanMutation();
  return (
    <Panel className="flex flex-col items-start gap-3">
      <h1 className="font-semibold text-lg">Session not found</h1>
      <p className="max-w-prose text-muted-foreground text-sm">
        Its source file may have been deleted, or it has not been imported yet. Run a scan to look
        again.
      </p>
      <Button
        disabled={scan.isPending}
        onClick={() => scan.mutate(undefined, { onSuccess: onScanned })}
        size="sm"
        type="button"
        variant="outline"
      >
        {scan.isPending ? 'Scanning…' : 'Scan for sessions'}
      </Button>
      {scan.isError ? (
        <p className="text-destructive text-sm" role="alert">
          The scan failed. Try again.
        </p>
      ) : null}
    </Panel>
  );
}

function ProfilePanels({ id, refresh }: { id: string; refresh: number }) {
  const { call } = Route.useSearch();
  const navigate = Route.useNavigate();
  const execution = useRef<HTMLDivElement | null>(null);
  const linkedCall = useMemo<FocusedCall | null>(
    () => (call === undefined ? null : { sessionId: id, seq: call }),
    [call, id],
  );
  const [shownCall, setShownCall] = useState<FocusedCall | null>(null);
  const context = useSessionProfileContext(id, { refresh });
  const laneModel = useLaneModel(id);
  const usage = context.data?.tree.metrics;

  if (usage && usage.calls === 0) {
    return (
      <Panel>
        <h2 className="font-medium text-sm">No model calls in this session</h2>
        <p className="max-w-prose text-muted-foreground text-sm">
          No call reported tokens, so there are no models or execution to show.
        </p>
      </Panel>
    );
  }

  return (
    <>
      <LineageStrip refresh={refresh} sessionId={id} />
      <Summary laneModel={laneModel} refresh={refresh} sessionId={id} />
      <SignalsStrip
        laneModel={laneModel}
        onShowCall={(sessionId, seq) => {
          setShownCall({ sessionId, seq });
          execution.current?.scrollIntoView?.({ block: 'nearest' });
        }}
        refresh={refresh}
        sessionId={id}
      />
      <div ref={execution}>
        <AgentLanes
          focusedCall={shownCall ?? linkedCall}
          onOpenNode={(nodeId) =>
            void navigate({ params: { id: nodeId }, search: {}, to: '/sessions/$id' })
          }
          sessionId={id}
        />
      </div>
      <ModelsTable laneModel={laneModel} refresh={refresh} sessionId={id} />
      <DetailTabs laneModel={laneModel} refresh={refresh} sessionId={id} />
    </>
  );
}

function SessionProfileRoute() {
  const { id } = Route.useParams();
  const session = useSession(id);
  const queryClient = useQueryClient();
  const [refresh, setRefresh] = useState(0);

  if (session.isPending) return <PageSkeleton />;

  if (session.isError) {
    const notFound = session.error instanceof ApiError && session.error.status === 404;
    return (
      <div className={PAGE_CLASS}>
        <TopBar />
        {notFound ? (
          <SessionMissing onScanned={() => void session.refetch()} />
        ) : (
          <div className="flex items-center gap-3 text-sm">
            <p className="text-destructive">
              Failed to load session:{' '}
              {session.error instanceof Error ? session.error.message : 'unknown error'}
            </p>
            <Button onClick={() => void session.refetch()} size="sm" type="button">
              Retry
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={PAGE_CLASS}>
      <TopBar
        onRefresh={() => {
          setRefresh((value) => value + 1);
          void queryClient.invalidateQueries({ queryKey: ['session-profile', id, 'lanes'] });
        }}
      />
      <Header refresh={refresh} session={session.data} />
      <LauncherLine key={`launcher:${id}`} refresh={refresh} session={session.data} />
      <ProfilePanels id={id} key={id} refresh={refresh} />
      <RelatedSessions key={`related:${id}`} refresh={refresh} sessionId={id} />
    </div>
  );
}
