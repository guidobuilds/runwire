import type { CostSummary, TimelineField } from '@runwire/core';

export { formatDateTime } from '@/components/relative-date';

export const PROMPT_FIELDS = [
  'promptInput',
  'cachedInput',
  'cacheWrite',
  'uncachedInput',
] as const satisfies readonly TimelineField[];

export const GENERATED_FIELDS = [
  'output',
  'reasoningOutput',
] as const satisfies readonly TimelineField[];

export const FIELD_LABELS: Record<TimelineField, string> = {
  promptInput: 'All prompt input',
  uncachedInput: 'Uncached input',
  cachedInput: 'Cached input',
  cacheWrite: 'Cache write',
  output: 'Output',
  reasoningOutput: 'of which reasoning',
};

export function formatCompact(value: number): string {
  return new Intl.NumberFormat(undefined, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

const TOKEN_UNITS = [
  { size: 1e9, suffix: 'B' },
  { size: 1e6, suffix: 'M' },
  { size: 1e3, suffix: 'k' },
] as const;

export function formatTokens(value: number | null): string {
  if (value === null) return '—';
  for (const [index, { size, suffix }] of TOKEN_UNITS.entries()) {
    if (value < size * 0.9995) continue;
    const scaled = Number((value / size).toPrecision(3));
    const larger = TOKEN_UNITS[index - 1];
    return scaled >= 1000 && larger ? `1${larger.suffix}` : `${scaled}${suffix}`;
  }
  return String(Math.round(value));
}

export function formatRate(share: number | null): string {
  return share === null ? '—' : `${(share * 100).toFixed(1)}%`;
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

export function formatTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatDuration(ms: number | null): string {
  if (ms == null) return '—';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function formatMinutes(ms: number | null): string {
  if (ms === null) return '—';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '<1m';
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function plural(count: number, noun: string): string {
  return `${formatNumber(count)} ${noun}${count === 1 ? '' : 's'}`;
}

export function formatCost({ costUsd, reportedSessions, totalSessions }: CostSummary): string {
  if (costUsd === null) return '—';
  return `${reportedSessions < totalSessions ? '≥ ' : ''}${formatCurrency(costUsd)}`;
}

export function formatCurrency(value: number | null): string {
  if (value == null) return '—';
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: 'USD',
  }).format(value);
}

export function readableModel(model: string): string {
  if (model === 'unknown') return 'Unknown model';
  if (model === 'other') return 'Other models';
  return model;
}

export function readableAgent(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
