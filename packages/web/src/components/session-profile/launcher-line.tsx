import type { ApiSessionDetail } from '@runwire/core';
import { Link } from '@tanstack/react-router';
import { HarnessIcon } from '@/components/harness-identity';
import { useSessionProfileLinks } from '@/queries/session-profile';
import { formatDateTime } from './format';

export const LINKS_PAGE_LIMIT = 50;

export function LauncherLine({
  session,
  refresh = 0,
}: {
  session: ApiSessionDetail;
  refresh?: number;
}) {
  const links = useSessionProfileLinks(session.id, { limit: LINKS_PAGE_LIMIT, refresh });
  const detail = links.data?.launchedBy ?? null;
  const launcher = detail ?? session.launchedBy;
  if (!launcher) return null;
  return (
    <section
      aria-label="Session that launched this one"
      className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-xl border px-4 py-3 text-sm"
    >
      <p className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground">Launched by</span>
        <HarnessIcon id={launcher.harness.id} />
        <Link
          className="max-w-md truncate font-medium underline underline-offset-4"
          params={{ id: launcher.id }}
          search={{}}
          title={launcher.name}
          to="/sessions/$id"
        >
          {launcher.name}
        </Link>
        <span className="text-muted-foreground">({launcher.harness.displayName})</span>
        {detail ? <span>at {formatDateTime(detail.at)}</span> : null}
      </p>
      {detail && detail.stepSeq !== null ? (
        <Link
          className="ml-auto underline underline-offset-4"
          params={{ id: detail.id }}
          search={{ call: detail.stepSeq }}
          to="/sessions/$id"
        >
          Show in its execution
        </Link>
      ) : null}
    </section>
  );
}
