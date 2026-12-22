import type { ModelUsageEntry } from '@runwire/core';
import type { LaneModelData } from '@/components/agent-lanes/model';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useSessionProfileModels } from '@/queries/session-profile';
import { formatNumber, formatRate, formatTokens, plural, readableModel } from './format';
import { Panel, PanelError } from './panel';

export type ModelsTableProps = {
  sessionId: string;
  laneModel: LaneModelData | null;
  refresh?: number;
};

function usedBy({ usedBySession, subagentCount }: ModelUsageEntry): string {
  return [
    usedBySession ? 'This session' : null,
    subagentCount > 0 ? plural(subagentCount, 'subagent') : null,
  ]
    .filter((part) => part !== null)
    .join(', ');
}

const NUMERIC_COLUMNS = ['Calls', 'Prompt input', 'Hit rate', 'Output', 'Share of output'] as const;

export function ModelsTable({ sessionId, laneModel, refresh = 0 }: ModelsTableProps) {
  const query = useSessionProfileModels(sessionId, { refresh });
  if (query.isPending)
    return <Skeleton aria-label="Loading models" className="h-40 w-full" role="status" />;
  if (query.isError)
    return <PanelError onRetry={() => void query.refetch()} title="Models could not be loaded" />;
  const tiers = new Map(laneModel?.cols.map((call) => [call.model, call.tier]));
  const tierColor = (model: string) => {
    const tier = tiers.get(model);
    return tier ? `var(--lane-tier-${tier})` : undefined;
  };
  const reported = (value: number | null, format: (value: number) => string) =>
    value === null ? <span className="text-muted-foreground">Not reported</span> : format(value);
  return (
    <Panel>
      <h2 className="mb-3 font-medium text-sm">Models</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Model</TableHead>
            <TableHead>Used by</TableHead>
            {NUMERIC_COLUMNS.map((column) => (
              <TableHead className="text-right" key={column}>
                {column}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {query.data.models.map((entry) => (
            <TableRow key={entry.model}>
              <TableCell className="font-medium">
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-xs"
                    style={{ backgroundColor: tierColor(entry.model) }}
                  />
                  {readableModel(entry.model)}
                </span>
              </TableCell>
              <TableCell className="text-muted-foreground">{usedBy(entry)}</TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {formatNumber(entry.calls)}
              </TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {reported(entry.inputTokens, formatTokens)}
              </TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {reported(entry.cacheReadShare, formatRate)}
              </TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {formatTokens(entry.outputTokens)}
              </TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {formatRate(entry.share)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}
