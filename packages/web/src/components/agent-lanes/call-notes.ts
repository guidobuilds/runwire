import type { LaneEvent } from '@runwire/core';
import { formatDuration, formatTokens } from '@/components/session-profile/format';
import type { LaneColumn, LaneModelData } from './model';

export type CallNote = { tone: 'break' | 'failure' | 'launch' | 'plain'; text: string };

const NOTABLE_PAUSE_MS = 5 * 60_000;

export function pauseLabel(pauseMs: number): string {
  return pauseMs >= 60_000 && pauseMs < 3_600_000
    ? `${Math.floor(pauseMs / 60_000)}m`
    : formatDuration(pauseMs);
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

export function compactionLabel(event: Extract<LaneEvent, { kind: 'compaction' }>): string {
  const trigger =
    event.trigger === 'manual'
      ? 'Compacted manually'
      : event.trigger === 'auto'
        ? 'Compacted automatically'
        : 'Compacted';
  return event.preTokens === null || event.postTokens === null
    ? trigger
    : `${trigger}: ${formatTokens(event.preTokens)} → ${formatTokens(event.postTokens)}`;
}

export function cacheBreakLabel(facts: NonNullable<LaneColumn['cacheBreak']>): string {
  const conditions = [
    ...(facts.pauseMs !== null && facts.pauseMs > NOTABLE_PAUSE_MS
      ? [`after a ${pauseLabel(facts.pauseMs)} pause`]
      : []),
    ...(facts.modelChanged ? ['with a model change'] : []),
  ];
  return [`Re-read ${formatTokens(facts.rereadTokens)}`, ...conditions].join(' ');
}

export function callNotes(model: LaneModelData, call: LaneColumn): CallNote[] {
  const notes: CallNote[] = [];
  if (call.cacheBreak) notes.push({ tone: 'break', text: cacheBreakLabel(call.cacheBreak) });
  if (call.fails > 0)
    notes.push({
      tone: 'failure',
      text:
        call.tools === 1
          ? 'The tool call failed'
          : `${call.fails} of ${call.tools} tool calls failed`,
    });
  if (call.spawns.length > 0)
    notes.push({
      tone: 'launch',
      text: `Launched ${joinNames(call.spawns.map((id) => model.byId.get(id)?.label ?? 'a subagent'))}`,
    });
  for (const event of call.events) {
    const suffix = event.after ? ' (after this call)' : '';
    if (event.kind === 'compaction')
      notes.push({ tone: 'plain', text: `${compactionLabel(event)}${suffix}` });
    else
      notes.push({
        tone: 'plain',
        text: `Model changed: ${event.from ?? 'unknown'} → ${event.to ?? 'unknown'}${suffix}`,
      });
  }
  return notes;
}

export const NOTE_CLASS: Record<CallNote['tone'], string> = {
  break: 'text-(--lane-cache-break)',
  failure: 'text-(--lane-failure)',
  launch: 'text-(--lane-kind-agent)',
  plain: 'text-foreground',
};
