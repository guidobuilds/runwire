import { plural } from '@/components/session-profile/format';
import type { LaneModelData } from '../model';
import { runs } from './runs';

export function contextThreshold(model: LaneModelData, threshold = 85) {
  return runs(
    model,
    (col) => col.contextPercent !== null && col.contextPercent >= threshold,
    1,
    (cols) => {
      const peak = Math.max(...cols.map((col) => col.contextPercent ?? 0));
      const tokens = Math.max(...cols.map((col) => col.promptInput ?? 0));
      const formatted = tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
      return `${plural(cols.length, 'call')} above ${threshold}%, peak ${Math.round(peak)}% (${formatted} tokens)`;
    },
  );
}
