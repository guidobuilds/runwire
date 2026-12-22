import { useMemo, useState } from 'react';
import type { LaneModelData } from '@/components/agent-lanes/model';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSessionProfileContext } from '@/queries/session-profile';
import { EventsTable } from './events-table';
import { SubagentsTable } from './subagents-table';
import { TokenChart } from './token-chart';
import { agentLabels } from './use-lane-model';

export type DetailTabsProps = {
  sessionId: string;
  laneModel: LaneModelData | null;
  refresh?: number;
};

type DetailTab = 'subagents' | 'tokens' | 'events';

const TRIGGER_CLASS = 'flex-none px-2.5';

export function DetailTabs({ sessionId, laneModel, refresh = 0 }: DetailTabsProps) {
  const [selected, setSelected] = useState<DetailTab | null>(null);
  const { data: context, isPending } = useSessionProfileContext(sessionId, { refresh });
  const labels = useMemo(() => agentLabels(laneModel), [laneModel]);
  if (isPending)
    return <Skeleton aria-label="Loading details" className="h-72 w-full" role="status" />;
  const descendants = context?.descendants ?? [];
  const hasSubagents = descendants.length > 0;
  const fallback = hasSubagents ? 'subagents' : 'tokens';
  const tab = selected === 'subagents' && !hasSubagents ? fallback : (selected ?? fallback);
  return (
    <Tabs
      className="gap-0 rounded-xl border bg-card"
      onValueChange={(value) => setSelected(value as DetailTab)}
      value={tab}
    >
      <div className="border-b px-4">
        <TabsList className="group-data-horizontal/tabs:h-11" variant="line">
          {hasSubagents ? (
            <TabsTrigger className={TRIGGER_CLASS} value="subagents">
              Subagents
            </TabsTrigger>
          ) : null}
          <TabsTrigger className={TRIGGER_CLASS} value="tokens">
            Tokens over time
          </TabsTrigger>
          <TabsTrigger className={TRIGGER_CLASS} value="events">
            Events
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent className="p-6" value="subagents">
        <SubagentsTable descendants={descendants} labels={labels} />
      </TabsContent>
      <TabsContent className="p-6" value="tokens">
        <TokenChart metrics={context?.tree.metrics} refresh={refresh} sessionId={sessionId} />
      </TabsContent>
      <TabsContent className="p-6" value="events">
        <EventsTable labels={labels} refresh={refresh} sessionId={sessionId} />
      </TabsContent>
    </Tabs>
  );
}
