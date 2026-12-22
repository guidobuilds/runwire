import type { ProfileContextDescendant } from '@runwire/core';
import { Link } from '@tanstack/react-router';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  formatCurrency,
  formatMinutes,
  formatNumber,
  formatRate,
  formatTokens,
  readableAgent,
  readableModel,
} from './format';
import { notFromCache } from './summary';

export type SubagentsTableProps = {
  descendants: readonly ProfileContextDescendant[];
  labels: ReadonlyMap<string, string>;
};

const NUMERIC_COLUMNS = [
  'Active',
  'Calls',
  'Hit rate',
  'Not from cache',
  'Output',
  'Largest prompt',
  'Cost',
] as const;
const INDENT_PX = 16;
const MAX_INDENT = 6;

function fallbackLabel(node: ProfileContextDescendant): string {
  return node.agentType === null
    ? (node.id.split('/').at(-1) ?? node.id)
    : readableAgent(node.agentType);
}

function reported<T>(value: T | null, format: (value: T) => string) {
  return value === null ? (
    <span className="text-muted-foreground">Not reported</span>
  ) : (
    format(value)
  );
}

export function SubagentsTable({ descendants, labels }: SubagentsTableProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Agent</TableHead>
          <TableHead>Model</TableHead>
          {NUMERIC_COLUMNS.map((column) => (
            <TableHead className="text-right" key={column}>
              {column}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {descendants.map((node) => {
          const { metrics } = node;
          const values = [
            formatMinutes(node.activeMs),
            formatNumber(metrics.calls),
            reported(metrics.cacheReadShare, formatRate),
            reported(notFromCache(metrics), formatTokens),
            reported(metrics.output, formatTokens),
            reported(metrics.peakPromptInput, formatTokens),
            reported(node.costUsd, formatCurrency),
          ];
          return (
            <TableRow key={node.id}>
              <TableCell>
                <Link
                  className="font-medium underline underline-offset-4"
                  params={{ id: node.id }}
                  search={{}}
                  style={{
                    marginLeft: Math.min(MAX_INDENT, node.relativeDepth - 1) * INDENT_PX,
                  }}
                  to="/sessions/$id"
                >
                  {labels.get(node.id) ?? fallbackLabel(node)}
                </Link>
              </TableCell>
              <TableCell className="text-muted-foreground">
                {node.modelPrimary === null ? '—' : readableModel(node.modelPrimary)}
              </TableCell>
              {NUMERIC_COLUMNS.map((column, index) => (
                <TableCell className="text-right font-mono tabular-nums" key={column}>
                  {values[index]}
                </TableCell>
              ))}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
