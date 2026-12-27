import { formatTokens, plural } from '@/components/session-profile/format';
import { breakFacts, failureText } from '../call-notes';
import type { LaneColumn, LaneModelData } from '../model';
import { contextThreshold } from './context-threshold';
import { highTierMechanical } from './high-tier-mechanical';

export const findingKinds = ['cache-breaks', 'failures', 'context', 'high-tier'] as const;
export type FindingKind = (typeof findingKinds)[number];
export type Finding = { agentId: string; from: number; to: number; text: string };
export type FindingGroup = {
  label: string;
  count: number | null;
  title: string;
  order: string;
  findings: readonly Finding[];
};

function single(call: LaneColumn, text: string): Finding {
  return { agentId: call.agentId, from: call.index, to: call.index, text };
}

const inSessionOrder = (findings: Finding[]) => findings.sort((a, b) => a.from - b.from);

export function findCacheBreaks(model: LaneModelData): Finding[] {
  return model.cols
    .flatMap((call) => (call.cacheBreak ? [{ call, facts: call.cacheBreak }] : []))
    .sort((a, b) => b.facts.rereadTokens - a.facts.rereadTokens)
    .map(({ call, facts }) =>
      single(call, `Re-read ${formatTokens(facts.rereadTokens)} · ${breakFacts(call)}`),
    );
}

export function findFailures(model: LaneModelData): Finding[] {
  return model.cols.filter((call) => call.fails > 0).map((call) => single(call, failureText(call)));
}

export function collectFindings(
  model: LaneModelData,
  threshold: number,
): Record<FindingKind, FindingGroup> {
  const breaks = findCacheBreaks(model);
  const failures = findFailures(model);
  const failedTools = model.cols.reduce((sum, call) => sum + call.fails, 0);
  const context = inSessionOrder(contextThreshold(model, threshold));
  const highTier = inSessionOrder(highTierMechanical(model));
  return {
    'cache-breaks': {
      label: 'Cache breaks',
      count: model.agents.some((agent) => agent.reportsCache) ? breaks.length : null,
      title: plural(breaks.length, 'cache break'),
      order: 'Largest first',
      findings: breaks,
    },
    failures: {
      label: 'Failed calls',
      count: failedTools,
      title: `${plural(failedTools, 'failed tool call')} in ${plural(failures.length, 'model call')}`,
      order: 'In session order',
      findings: failures,
    },
    context: {
      label: `Context over ${threshold}%`,
      count: model.peakContextPercent === null ? null : context.length,
      title: `${plural(context.length, 'run')} over ${threshold}% of the context window`,
      order: 'In session order',
      findings: context,
    },
    'high-tier': {
      label: 'High tier, simple work',
      count: model.cols.some((call) => call.tier !== null) ? highTier.length : null,
      title: `${plural(highTier.length, 'run')} of simple work on a high tier model`,
      order: 'In session order',
      findings: highTier,
    },
  };
}
