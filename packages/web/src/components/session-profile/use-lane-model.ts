import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { buildModel, type LaneModelData } from '@/components/agent-lanes/model';
import { sessionProfileLanesOptions } from '@/queries/session-profile';

export function useLaneModel(sessionId: string): LaneModelData | null {
  const { data } = useQuery(sessionProfileLanesOptions(sessionId, { scope: 'tree' }));
  return useMemo(() => (data ? buildModel(data) : null), [data]);
}

export function agentLabels(model: LaneModelData | null): ReadonlyMap<string, string> {
  return new Map(model?.agents.map((agent) => [agent.id, agent.label]));
}
