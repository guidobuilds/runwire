import type { ApiMessagePeer, ApiPeerActivity } from '@runwire/core';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { HarnessIcon } from '@/components/harness-identity';
import { RelativeDate } from '@/components/relative-date';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { SessionProfileLinks } from '@/lib/api/session-profile';
import { useSessionProfileLinks } from '@/queries/session-profile';
import { formatNumber } from './format';
import { LINKS_PAGE_LIMIT } from './launcher-line';
import { Panel, PanelError } from './panel';

const COLLAPSED_PEERS = 10;
const MAX_PEERS = 500;

const GROUPS = [
  { key: 'launched', title: 'Launched' },
  { key: 'assigned', title: 'Assigned work to' },
  { key: 'assignedBy', title: 'Received work from' },
  { key: 'messages', title: 'Messages' },
] as const;

type GroupKey = (typeof GROUPS)[number]['key'];

function isMessagePeer(item: ApiPeerActivity | ApiMessagePeer): item is ApiMessagePeer {
  return 'sent' in item;
}

function PeerTable({
  labelledBy,
  items,
  messages,
}: {
  labelledBy: string;
  items: readonly (ApiPeerActivity | ApiMessagePeer)[];
  messages: boolean;
}) {
  return (
    <Table aria-labelledby={labelledBy}>
      <TableHeader>
        <TableRow>
          <TableHead className="w-full">Session</TableHead>
          <TableHead>Harness</TableHead>
          {messages ? (
            <>
              <TableHead className="text-right">Sent</TableHead>
              <TableHead className="text-right">Received</TableHead>
            </>
          ) : (
            <TableHead className="text-right">Count</TableHead>
          )}
          <TableHead className="text-right">Last activity</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.peer.id}>
            <TableCell className="max-w-0">
              <Link
                className="block truncate underline-offset-4 hover:underline"
                params={{ id: item.peer.id }}
                search={{}}
                title={item.peer.name}
                to="/sessions/$id"
              >
                {item.peer.name}
              </Link>
            </TableCell>
            <TableCell>
              <span className="flex items-center gap-1.5">
                <HarnessIcon id={item.peer.harness.id} />
                {item.peer.harness.displayName}
              </span>
            </TableCell>
            {isMessagePeer(item) ? (
              <>
                <TableCell className="text-right font-mono tabular-nums">
                  {formatNumber(item.sent)}
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">
                  {formatNumber(item.received)}
                </TableCell>
              </>
            ) : (
              <TableCell className="text-right font-mono tabular-nums">
                {formatNumber(item.count)}
              </TableCell>
            )}
            <TableCell className="text-right">
              <RelativeDate value={item.lastAt} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PeerGroup({
  title,
  total,
  items,
  messages,
  expanded,
  loading,
  onShowAll,
}: {
  title: string;
  total: number;
  items: readonly (ApiPeerActivity | ApiMessagePeer)[];
  messages: boolean;
  expanded: boolean;
  loading: boolean;
  onShowAll: () => void;
}) {
  const headingId = useId();
  const visible = expanded ? items : items.slice(0, COLLAPSED_PEERS);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="font-medium text-sm" id={headingId}>
        {title} <span className="text-muted-foreground tabular-nums">{formatNumber(total)}</span>
      </h3>
      <PeerTable items={visible} labelledBy={headingId} messages={messages} />
      {!expanded && total > COLLAPSED_PEERS ? (
        <Button
          className="self-start"
          onClick={onShowAll}
          size="sm"
          type="button"
          variant="outline"
        >
          Show all {formatNumber(total)}
        </Button>
      ) : null}
      {expanded && items.length < total ? (
        <p className="text-muted-foreground text-sm">
          Showing {formatNumber(items.length)} of {formatNumber(total)}.
          {loading ? ' Loading the rest…' : ''}
        </p>
      ) : null}
    </div>
  );
}

function hasLinks(links: SessionProfileLinks): boolean {
  return GROUPS.some(({ key }) => links[key].total > 0);
}

export function RelatedSessions({
  sessionId,
  refresh = 0,
}: {
  sessionId: string;
  refresh?: number;
}) {
  const [expanded, setExpanded] = useState<readonly GroupKey[]>([]);
  const base = useSessionProfileLinks(sessionId, { limit: LINKS_PAGE_LIMIT, refresh });
  const needed = Math.max(
    0,
    ...expanded.map((key) => {
      const group = base.data?.[key];
      return group && group.total > group.items.length ? group.total : 0;
    }),
  );
  const full = useSessionProfileLinks(sessionId, {
    limit: Math.min(Math.max(needed, 1), MAX_PEERS),
    refresh,
    enabled: needed > 0,
  });

  if (base.isError)
    return (
      <PanelError
        onRetry={() => void base.refetch()}
        title="Related sessions could not be loaded"
      />
    );
  if (!base.data) return null;
  const links = needed > 0 ? (full.data ?? base.data) : base.data;
  if (!hasLinks(links)) return null;

  return (
    <Panel className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="font-medium text-sm">Related sessions</h2>
        <p className="text-muted-foreground text-sm">
          Usage of these sessions is not included in this session’s figures.
        </p>
      </div>
      {GROUPS.map(({ key, title }) =>
        links[key].total > 0 ? (
          <PeerGroup
            expanded={expanded.includes(key)}
            items={links[key].items}
            key={key}
            loading={full.isFetching}
            messages={key === 'messages'}
            onShowAll={() => setExpanded((keys) => [...keys, key])}
            title={title}
            total={links[key].total}
          />
        ) : null,
      )}
      {needed > 0 && full.isError ? (
        <div className="flex flex-wrap items-center gap-3 text-sm" role="alert">
          <p className="text-destructive">The full list could not be loaded.</p>
          <Button onClick={() => void full.refetch()} size="sm" type="button" variant="outline">
            Try again
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
