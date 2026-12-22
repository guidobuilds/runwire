import type {
  Event,
  EventAction,
  EventKind,
  EventSortField,
  EventStatus,
  SortDirection,
} from '@runwire/core';
import { ChevronDownIcon, CircleDotIcon, ListFilterIcon, SearchIcon, XIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { useSessionProfileMergedEvents } from '@/queries/session-profile';
import {
  formatNumber,
  formatRate,
  formatTime,
  formatTokens,
  readableAgent,
  readableModel,
} from './format';

const EM_DASH = '—';
const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 200] as const;

export type EventsTableProps = {
  sessionId: string;
  initialSort?: EventSortField;
  initialDir?: SortDirection;
  initialKind?: EventKind;
  initialStatus?: EventStatus;
  initialPage?: number;
  pageSize?: number;
  labels?: ReadonlyMap<string, string>;
  refresh?: number;
};

const EVENT_KINDS: readonly EventKind[] = [
  'call',
  'tool',
  'turn',
  'harness',
  'compaction',
  'model-change',
  'mode-change',
];

const KIND_LABELS: Record<EventKind, string> = {
  call: 'Call',
  tool: 'Tool',
  turn: 'Turn',
  harness: 'Harness',
  compaction: 'Compaction',
  'model-change': 'Model change',
  'mode-change': 'Mode change',
};

const STATUS_LABELS: Record<EventStatus, string> = {
  ok: 'OK',
  error: 'Error',
};

const KIND_BADGE_VARIANT: Record<EventKind, 'default' | 'secondary' | 'outline' | 'ghost'> = {
  call: 'secondary',
  tool: 'outline',
  turn: 'ghost',
  harness: 'outline',
  compaction: 'default',
  'model-change': 'default',
  'mode-change': 'default',
};

const ACTION_LABELS: Record<EventAction, string> = {
  call: 'Model call',
  tool: 'Tool',
  turn: 'Turn',
  harness: 'Harness',
  compaction: 'Compaction',
  'model-change': 'Model change',
  'mode-change': 'Mode change',
  read: 'Read',
  write: 'Write',
  exec: 'Execute',
  search: 'Search',
  plan: 'Plan',
  agent: 'Agent',
  web: 'Web',
  mcp: 'MCP',
  skill: 'Skill',
  other: 'Other',
};

function agentLabel(sessionId: string): string {
  const cut = Math.max(sessionId.lastIndexOf('/'), sessionId.lastIndexOf(':'));
  return cut === -1 ? sessionId : sessionId.slice(cut + 1);
}

function agentCell(sessionId: string, agentTypeById: Map<string, string | null>): string {
  const agentType = agentTypeById.get(sessionId);
  return agentType == null || agentType === '' ? agentLabel(sessionId) : readableAgent(agentType);
}

function callTokens(event: Event) {
  if (event.kind !== 'call') return { prompt: '', hitRate: '', notFromCache: '', output: '' };
  const { inputTokens, cachedInputTokens, outputTokens } = event;
  return {
    prompt: formatTokens(inputTokens),
    hitRate: formatRate(inputTokens ? (cachedInputTokens ?? 0) / inputTokens : null),
    notFromCache: formatTokens(
      inputTokens === null ? null : inputTokens - (cachedInputTokens ?? 0),
    ),
    output: formatTokens(outputTokens),
  };
}

const TOKEN_COLUMNS = [
  { label: 'Prompt', key: 'prompt' },
  { label: 'Hit rate', key: 'hitRate' },
  { label: 'Not from cache', key: 'notFromCache' },
  { label: 'Output', key: 'output' },
] as const;

function StatusCell({ event }: { event: Event }) {
  if (event.error) return <Badge variant="destructive">Error</Badge>;
  if (event.kind === 'call' && event.cacheBreak)
    return <span className="text-(--lane-cache-break) text-xs">Cache break</span>;
  return <span className="text-muted-foreground text-xs">OK</span>;
}

function modelCell(event: Event): string {
  if (event.kind !== 'call' && event.kind !== 'tool') return EM_DASH;
  return event.model ? readableModel(event.model) : EM_DASH;
}

function subjectCell(event: Event): string {
  if (event.subject !== null) return event.subject;
  if (event.kind === 'turn' && event.durationMs !== null)
    return `${formatNumber(event.durationMs)} ms`;
  return EM_DASH;
}

function subjectTitle(event: Event): string | undefined {
  const subject = subjectCell(event);
  return subject === EM_DASH ? undefined : subject;
}

function mcpIdentity(event: Event): { server: string; tool: string } | null {
  if (event.kind !== 'tool' || event.action !== 'mcp') return null;
  const { mcpServer, mcpTool } = event;
  if (typeof mcpServer !== 'string' || mcpServer === '') return null;
  if (typeof mcpTool !== 'string' || mcpTool === '') return null;
  return { server: mcpServer, tool: mcpTool };
}

function SubjectCell({ event }: { event: Event }) {
  const identity = mcpIdentity(event);
  if (identity) {
    return (
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-foreground" title={identity.server}>
          {identity.server}
        </span>
        <span className="truncate" title={identity.tool}>
          {identity.tool}
        </span>
      </span>
    );
  }
  return <span className="block truncate">{subjectCell(event)}</span>;
}

const SKELETON_ROW_KEYS = ['row-0', 'row-1', 'row-2', 'row-3', 'row-4'] as const;

function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

function SortHead({
  field,
  label,
  sort,
  dir,
  onSort,
}: {
  field: EventSortField;
  label: string;
  sort: EventSortField;
  dir: SortDirection;
  onSort: (field: EventSortField) => void;
}) {
  const active = sort === field;
  return (
    <TableHead aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        className="inline-flex items-center gap-1 font-medium"
        onClick={() => onSort(field)}
        type="button"
      >
        {label}
        {active ? <span aria-hidden="true">{dir === 'asc' ? '↑' : '↓'}</span> : null}
      </button>
    </TableHead>
  );
}

export function EventsTable({
  sessionId,
  initialSort = 'time',
  initialDir = 'asc',
  initialKind,
  initialStatus,
  initialPage = 1,
  pageSize: initialPageSize = 10,
  labels,
  refresh = 0,
}: EventsTableProps) {
  const [sort, setSort] = useState<EventSortField>(initialSort);
  const [dir, setDir] = useState<SortDirection>(initialDir);
  const [kind, setKind] = useState<EventKind | 'all'>(initialKind ?? 'all');
  const [status, setStatus] = useState<EventStatus | 'all'>(initialStatus ?? 'all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(initialPage);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const offset = (page - 1) * pageSize;
  const query = useSessionProfileMergedEvents(sessionId, {
    scope: 'tree',
    sort,
    dir,
    kind: kind === 'all' ? undefined : [kind],
    status: status === 'all' ? undefined : status,
    q: q.trim() === '' ? undefined : q.trim(),
    limit: pageSize,
    offset,
    refresh,
  });

  const agentTypeById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const node of query.data?.nodes ?? []) map.set(node.id, node.agentType);
    return map;
  }, [query.data?.nodes]);

  const pages = query.data ? pageCount(query.data.total, pageSize) : 1;

  function toggleSort(field: EventSortField) {
    if (sort === field) {
      setDir(dir === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(field);
      setDir('asc');
    }
    setPage(1);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs min-w-0">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search events"
            className="pr-8 pl-8"
            placeholder="Search events…"
            value={q}
            onChange={(event) => {
              setQ(event.target.value);
              setPage(1);
            }}
          />
          {q ? (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-0.5 text-muted-foreground hover:text-foreground"
              onClick={() => {
                setQ('');
                setPage(1);
              }}
            >
              <XIcon className="size-4" />
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button aria-label="Event kind" size="sm" variant="outline" />}
            >
              <ListFilterIcon data-icon="inline-start" />
              Kind
              {kind === 'all' ? (
                <ChevronDownIcon data-icon="inline-end" />
              ) : (
                <Badge variant="secondary">{KIND_LABELS[kind]}</Badge>
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuRadioGroup
                onValueChange={(value) => {
                  setKind(value as EventKind | 'all');
                  setPage(1);
                }}
                value={kind}
              >
                <DropdownMenuRadioItem closeOnClick value="all">
                  All kinds
                </DropdownMenuRadioItem>
                {EVENT_KINDS.map((item) => (
                  <DropdownMenuRadioItem closeOnClick key={item} value={item}>
                    {KIND_LABELS[item]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button aria-label="Event status" size="sm" variant="outline" />}
            >
              <CircleDotIcon data-icon="inline-start" />
              Status
              {status === 'all' ? (
                <ChevronDownIcon data-icon="inline-end" />
              ) : (
                <Badge variant="secondary">{STATUS_LABELS[status]}</Badge>
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuRadioGroup
                onValueChange={(value) => {
                  setStatus(value as EventStatus | 'all');
                  setPage(1);
                }}
                value={status}
              >
                <DropdownMenuRadioItem closeOnClick value="all">
                  All statuses
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem closeOnClick value="ok">
                  OK
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem closeOnClick value="error">
                  Error
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {query.isLoading ? (
        <div className="flex flex-col gap-2">
          {SKELETON_ROW_KEYS.map((key) => (
            <Skeleton className="h-8 w-full" key={key} />
          ))}
        </div>
      ) : null}

      {query.isError ? (
        <div
          className="flex items-center gap-3 rounded-md border border-destructive/40 p-3 text-sm"
          role="alert"
        >
          <span>Events could not be loaded.</span>
          <Button onClick={() => void query.refetch()} size="sm" type="button" variant="outline">
            Retry
          </Button>
        </div>
      ) : null}

      {query.data ? (
        <div className={query.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table>
            <TableHeader>
              <TableRow>
                <SortHead dir={dir} field="time" label="Time" onSort={toggleSort} sort={sort} />
                <SortHead dir={dir} field="agent" label="Agent" onSort={toggleSort} sort={sort} />
                <SortHead dir={dir} field="kind" label="Kind" onSort={toggleSort} sort={sort} />
                <SortHead dir={dir} field="action" label="Action" onSort={toggleSort} sort={sort} />
                <SortHead
                  dir={dir}
                  field="subject"
                  label="Subject"
                  onSort={toggleSort}
                  sort={sort}
                />
                <SortHead dir={dir} field="model" label="Model" onSort={toggleSort} sort={sort} />
                {TOKEN_COLUMNS.map((column) => (
                  <TableHead className="text-right" key={column.key}>
                    {column.label}
                  </TableHead>
                ))}
                <SortHead dir={dir} field="status" label="Status" onSort={toggleSort} sort={sort} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.items.length === 0 ? (
                <TableRow>
                  <TableCell className="text-muted-foreground" colSpan={7 + TOKEN_COLUMNS.length}>
                    No events for this filter
                  </TableCell>
                </TableRow>
              ) : (
                query.data.items.map((event) => (
                  <TableRow key={`${event.sessionId}\0${event.seq}`}>
                    <TableCell className="font-mono text-xs">{formatTime(event.at)}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {labels?.get(event.sessionId) ?? agentCell(event.sessionId, agentTypeById)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={KIND_BADGE_VARIANT[event.kind]}>
                        {KIND_LABELS[event.kind]}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{ACTION_LABELS[event.action]}</TableCell>
                    <TableCell
                      className="max-w-xs text-muted-foreground text-xs"
                      title={subjectTitle(event)}
                    >
                      <SubjectCell event={event} />
                    </TableCell>
                    <TableCell className="font-mono text-xs">{modelCell(event)}</TableCell>
                    {TOKEN_COLUMNS.map((column) => (
                      <TableCell
                        className={cn(
                          'text-right font-mono text-xs tabular-nums',
                          column.key === 'hitRate' &&
                            event.kind === 'call' &&
                            event.cacheBreak &&
                            'text-(--lane-cache-break)',
                        )}
                        key={column.key}
                      >
                        {callTokens(event)[column.key]}
                      </TableCell>
                    ))}
                    <TableCell>
                      <StatusCell event={event} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      ) : null}

      {query.data ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-muted-foreground text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span>{formatNumber(query.data.total)} events total</span>
            {query.data.excludedNullAtCount > 0 ? (
              <span>
                {formatNumber(query.data.excludedNullAtCount)} events without timestamp not shown
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <span className="font-medium">Rows per page</span>
            <Select
              onValueChange={(value) => {
                setPageSize(Number(value));
                setPage(1);
              }}
              value={String(pageSize)}
            >
              <SelectTrigger aria-label="Rows per page" className="w-20">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_SIZE_OPTIONS.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}

      {query.data && pages > 1 ? (
        <Pagination>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                aria-disabled={page <= 1}
                href="#"
                onClick={(event) => {
                  event.preventDefault();
                  if (page > 1) setPage(page - 1);
                }}
              />
            </PaginationItem>
            <PaginationItem>
              <span className="px-2 text-sm">
                Page {page} of {pages}
              </span>
            </PaginationItem>
            <PaginationItem>
              <PaginationNext
                aria-disabled={page >= pages}
                href="#"
                onClick={(event) => {
                  event.preventDefault();
                  if (page < pages) setPage(page + 1);
                }}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      ) : null}
    </div>
  );
}
