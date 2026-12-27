import type { LaneEvent } from '@runwire/core';
import { formatDuration, formatTokens } from '@/components/session-profile/format';
import { LONG_PAUSE_MS } from './layers';
import type { LaneColumn, LaneModelData } from './model';

export type CallNote = { tone: 'break' | 'failure' | 'launch' | 'plain'; text: string };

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

export function breakFacts(call: LaneColumn): string {
  const { pauseMs, modelChanged } = call.cacheBreak ?? { pauseMs: null, modelChanged: false };
  const pause =
    pauseMs === null
      ? 'Pause unknown'
      : pauseMs <= LONG_PAUSE_MS
        ? 'No long pause'
        : call.followsLaunch
          ? `After ${pauseLabel(pauseMs)} while subagents ran`
          : `After a ${pauseLabel(pauseMs)} pause`;
  return `${pause}, ${modelChanged ? 'model changed' : 'same model'}`;
}

export function failureText(call: LaneColumn): string {
  return call.tools === 1
    ? 'The tool call failed'
    : `${call.fails} of ${call.tools} tool calls failed`;
}

export function callNotes(model: LaneModelData, call: LaneColumn): CallNote[] {
  const notes: CallNote[] = [];
  if (call.fails > 0) notes.push({ tone: 'failure', text: failureText(call) });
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
  break: 'font-semibold text-foreground',
  failure: 'text-foreground',
  launch: 'text-(--lane-kind-agent)',
  plain: 'text-foreground',
};
