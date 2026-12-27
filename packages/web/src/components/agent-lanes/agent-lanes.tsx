import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PanelError } from '@/components/session-profile/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { sessionProfileLanesOptions } from '@/queries/session-profile';
import { CallPanel } from './call-panel';
import { callAt, callsBetween, laneGapAt } from './call-summary';
import { collectFindings, type Finding } from './findings';
import { type ActiveFinding, FindingsRow } from './findings-row';
import { LaneTooltip } from './lane-tooltip';
import { type LayerId, layerIds } from './layers';
import { Legend } from './legend';
import { CacheBreakMark } from './marks';
import { buildModel, type LaneColumn, type LaneModelData, type ModelAgent } from './model';
import { prepareOverview } from './renderer/axis';
import { drawFrame } from './renderer/draw';
import { hitTest } from './renderer/hit-test';
import { type Layout, layout } from './renderer/layout';
import { readLaneTheme } from './renderer/theme';
import { resolveCanvasSize } from './sizing';
import { formatCount, Toolbar } from './toolbar';
import { type CanvasViewState, useCanvasGestures } from './use-canvas-gestures';
import { useFullscreen } from './use-fullscreen';
import { bucketSize, clamp, fitView, ppc, type Viewport, xOf } from './viewport';

export type FocusedCall = { sessionId: string; seq: number };

export type AgentLanesProps = {
  sessionId: string;
  focusedCall?: FocusedCall | null;
  onOpenNode: (id: string) => void;
};

function readPreference<T>(key: string, fallback: T, valid: (value: unknown) => value is T): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(`agent-lanes:${key}`) ?? 'null');
    return valid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function usePreference<T>(key: string, fallback: T, valid: (value: unknown) => value is T) {
  const [value, setValue] = useState(() => readPreference(key, fallback, valid));
  useEffect(() => {
    try {
      localStorage.setItem(`agent-lanes:${key}`, JSON.stringify(value));
    } catch {}
  }, [key, value]);
  return [value, setValue] as const;
}

export function AgentLanes(props: AgentLanesProps) {
  const query = useQuery(sessionProfileLanesOptions(props.sessionId, { scope: 'tree' }));
  const model = useMemo(() => (query.data ? buildModel(query.data) : null), [query.data]);
  if (query.isPending)
    return (
      <div role="status" aria-label="Loading agent lanes">
        <Skeleton className="h-72 w-full" />
      </div>
    );
  if (query.isError || !model)
    return (
      <PanelError onRetry={() => void query.refetch()} title="Execution could not be loaded" />
    );
  return <LanesPanel key={props.sessionId} {...props} model={model} />;
}

type Hover = {
  agentId: string;
  column: number;
  endColumn: number;
  left: number;
  top: number;
  above: boolean;
};

const TOOLTIP_WIDTH = 288;
const TOOLTIP_CLEARANCE = 340;
const TOOLTIP_GAP = 6;
const CLICK_TOLERANCE = 4;
const FOCUS_SPAN = 24;
const FOCUS_MARGIN = 1.6;
const COLLAPSE_BUTTON_HEIGHT = 20;
const EDGE_TOLERANCE = 4;
const EDGE_CUE_GAP = 6;
const NO_FINDINGS: readonly Finding[] = [];
const NO_HIDDEN_BREAKS = { above: 0, below: 0 };

function hiddenBreaks({ lanes, lanesArea, laneHeight }: Layout) {
  const bottom = lanesArea.y + lanesArea.height + EDGE_TOLERANCE;
  const sum = (matches: (y: number) => boolean) =>
    lanes.reduce((total, { y, breaks }) => total + (matches(y) ? breaks : 0), 0);
  return {
    above: sum((y) => y < lanesArea.y - EDGE_TOLERANCE),
    below: sum((y) => y + laneHeight > bottom),
  };
}

function LanesPanel({
  model,
  onOpenNode,
  sessionId,
  focusedCall = null,
}: AgentLanesProps & { model: LaneModelData }) {
  const frame = useRef<HTMLElement | null>(null);
  const container = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const columnLine = useRef<HTMLDivElement | null>(null);
  const zonesRef = useRef<Layout | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const collapseButtons = useRef(new Map<string, HTMLButtonElement>());
  const [liveBucket, setLiveBucket] = useState(1);
  const [offscreen, setOffscreen] = useState(NO_HIDDEN_BREAKS);
  const [pinnedCall, setPinnedCall] = useState<FocusedCall | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [active, setActive] = useState<ActiveFinding | null>(null);
  const [visibleLayers, setVisibleLayers] = usePreference<LayerId[]>(
    'layers',
    [...layerIds],
    (value): value is LayerId[] =>
      Array.isArray(value) &&
      value.every((id) => layerIds.some((layer) => layer === id)) &&
      new Set(value).size === value.length,
  );
  const [contextThreshold, setContextThreshold] = usePreference(
    'threshold',
    85,
    (value): value is number =>
      typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 100,
  );
  const { fullscreen, toggle } = useFullscreen(frame);
  const [size, setSize] = useState({ width: 900, height: 0 });
  const [theme, setTheme] = useState(() => readLaneTheme(document.documentElement));
  const findings = useMemo(
    () => collectFindings(model, contextThreshold),
    [model, contextThreshold],
  );
  const activeFindings = active ? findings[active.kind].findings : NO_FINDINGS;
  const focusedFinding = active ? (activeFindings[active.index] ?? null) : null;
  const pinned = pinnedCall
    ? (model.byId.get(pinnedCall.sessionId)?.cols.find((call) => call.seq === pinnedCall.seq) ??
      null)
    : null;
  const layoutAt = useCallback(
    (view: Viewport, scrollY: number) =>
      layout(size.width, size.height, view, scrollY, model, { collapsed, fullscreen }),
    [size, model, collapsed, fullscreen],
  );
  const zones = useMemo(() => layoutAt(fitView(model.callCount), 0), [layoutAt, model]);
  const [contentHeight, setContentHeight] = useState(zones.height);
  const [lanesBottom, setLanesBottom] = useState(zones.context.y);
  const overview = useMemo(
    () => prepareOverview(model, zones.axis.width),
    [model, zones.axis.width],
  );
  const updateHover = (current: Layout) => {
    const point = pointer.current;
    const hit = point ? hitTest(point.x, point.y, current) : null;
    const line = columnLine.current;
    if (line) {
      const visible =
        hit?.column !== null && hit?.column !== undefined && hit.column < model.callCount;
      line.style.display = visible ? 'block' : 'none';
      if (visible)
        line.style.left = `${current.axis.x + xOf(current.view, current.axis.width, hit.column ?? 0)}px`;
      line.style.height = `${current.height}px`;
    }
    if (
      !point ||
      hit?.zone !== 'lane' ||
      !hit.lane ||
      hit.column === null ||
      hit.column >= model.callCount
    ) {
      setHover((previous) => (previous === null ? previous : null));
      return;
    }
    const bucket = bucketSize(ppc(current.view, current.axis.width));
    const column = Math.floor(hit.column / bucket) * bucket;
    const endColumn = Math.min(model.callCount - 1, column + bucket - 1);
    const agent = model.byId.get(hit.lane);
    if (
      !agent ||
      (callsBetween(agent, column, endColumn).length === 0 && !laneGapAt(model, agent, column))
    ) {
      setHover(null);
      return;
    }
    const laneTop = current.lanes.find((lane) => lane.agent.id === hit.lane)?.y ?? 0;
    const area = current.lanesArea;
    const blockTop = Math.max(area.y, laneTop);
    const blockBottom = Math.min(area.y + area.height, laneTop + current.laneHeight);
    const rect = container.current?.getBoundingClientRect();
    const offsetTop = container.current?.offsetTop ?? 0;
    const spaceBelow = window.innerHeight - ((rect?.top ?? 0) + blockBottom);
    const spaceAbove = (rect?.top ?? 0) + blockTop;
    const above = spaceBelow < TOOLTIP_CLEARANCE && spaceAbove > spaceBelow;
    const next: Hover = {
      agentId: hit.lane,
      column,
      endColumn,
      left: Math.max(
        0,
        Math.min(
          size.width - TOOLTIP_WIDTH,
          current.axis.x + xOf(current.view, current.axis.width, column),
        ),
      ),
      top: offsetTop + (above ? blockTop - TOOLTIP_GAP : blockBottom + TOOLTIP_GAP),
      above,
    };
    setHover((previous) =>
      previous &&
      Object.keys(next).every((key) => previous[key as keyof Hover] === next[key as keyof Hover])
        ? previous
        : next,
    );
  };
  const gestures = useCanvasGestures({
    canvasRef: canvas,
    width: size.width,
    height: contentHeight,
    callCount: model.callCount,
    measure: (view) => {
      const { laneHeight, lanesArea, maxScrollY } = layoutAt(view, 0);
      return { laneHeight, areaTop: lanesArea.y, areaHeight: lanesArea.height, maxScrollY };
    },
    fullscreen,
    resetKey: sessionId,
    onDraw: (state: CanvasViewState) => {
      const current = layoutAt(state.view, state.scrollY);
      const pixels = ppc(state.view, current.axis.width);
      zonesRef.current = current;
      setLiveBucket(bucketSize(pixels));
      const hiddenNow = hiddenBreaks(current);
      setOffscreen((previous) =>
        previous.above === hiddenNow.above && previous.below === hiddenNow.below
          ? previous
          : hiddenNow,
      );
      setContentHeight(current.height);
      setLanesBottom(current.context.y);
      for (const lane of current.lanes) {
        const button = collapseButtons.current.get(lane.agent.id);
        if (button) {
          button.style.top = `${lane.y}px`;
          button.style.display =
            lane.y + COLLAPSE_BUTTON_HEIGHT > current.labels.y &&
            lane.y + COLLAPSE_BUTTON_HEIGHT <= current.context.y
              ? ''
              : 'none';
        }
      }
      const context = canvas.current?.getContext('2d');
      if (context)
        drawFrame(
          context,
          model,
          { ...state, ...size },
          {
            collapsed,
            fullscreen,
            layers: visibleLayers,
            findings: active?.kind === 'cache-breaks' ? NO_FINDINGS : activeFindings,
            threshold: active?.kind === 'context' ? contextThreshold : null,
            selectedAgentId,
            focusedFinding,
            overview,
            pinned,
          },
          theme,
        );
      updateHover(current);
    },
  });
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const resize = () => {
      const rect = element.getBoundingClientRect();
      const measured = { width: rect.width, height: rect.height, clientWidth: element.clientWidth };
      setSize((previous) => resolveCanvasSize(measured, previous, fullscreen));
    };
    resize();
    const settled = requestAnimationFrame(resize);
    window.addEventListener('resize', resize);
    document.addEventListener('transitionend', resize);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(element);
    return () => {
      cancelAnimationFrame(settled);
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('transitionend', resize);
    };
  }, [fullscreen]);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readLaneTheme(document.documentElement)));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!focusedFinding) return;
    const position = zones.lanes.findIndex((lane) => lane.agent.id === focusedFinding.agentId);
    if (position < 0) return;
    const length = focusedFinding.to - focusedFinding.from + 1;
    const span = Math.max(FOCUS_SPAN, length * FOCUS_MARGIN);
    const view = clamp(
      { start: focusedFinding.from + length / 2 - span / 2, span },
      model.callCount,
    );
    const { laneHeight, lanesArea } = layoutAt(view, 0);
    gestures.setView(view, (position + 0.5) * laneHeight - lanesArea.height / 2);
  }, [focusedFinding, zones.lanes, gestures, layoutAt, model.callCount]);
  const collapse = (id: string) => {
    setActive(null);
    setSelectedAgentId(id);
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const reveal = useCallback(
    (agentId: string) =>
      setCollapsed((previous) => {
        const next = new Set(previous);
        let agent = model.byId.get(agentId);
        while (agent) {
          next.delete(agent.id);
          agent = agent.parentId ? model.byId.get(agent.parentId) : undefined;
        }
        return next.size === previous.size ? previous : next;
      }),
    [model],
  );
  const activate = (next: ActiveFinding | null) => {
    setActive(next);
    setHover(null);
    const finding = next ? findings[next.kind].findings[next.index] : undefined;
    if (!finding) return;
    setSelectedAgentId(finding.agentId);
    reveal(finding.agentId);
  };
  const jumpToBreaks = (direction: 'above' | 'below') => {
    const { view, scrollY } = gestures.stateRef.current;
    const current = layoutAt(view, scrollY);
    const { lanesArea, laneHeight } = current;
    const broken = current.lanes.filter((lane) => lane.breaks > 0);
    const target =
      direction === 'above'
        ? broken.findLast((lane) => lane.y < lanesArea.y - EDGE_TOLERANCE)
        : broken.find(
            (lane) => lane.y + laneHeight > lanesArea.y + lanesArea.height + EDGE_TOLERANCE,
          );
    if (!target) return;
    const offset =
      direction === 'above'
        ? target.y - lanesArea.y
        : target.y + laneHeight - lanesArea.y - lanesArea.height;
    gestures.setView(view, scrollY + offset);
  };
  const showCall = useCallback(
    (call: LaneColumn, center: boolean) => {
      const current = gestures.stateRef.current;
      const visible =
        call.index >= current.view.start &&
        call.index + 1 <= current.view.start + current.view.span;
      const span = center ? Math.min(FOCUS_SPAN, current.view.span) : current.view.span;
      const view =
        center || !visible
          ? clamp({ start: call.index + 0.5 - span / 2, span }, model.callCount)
          : current.view;
      const target = layoutAt(view, 0);
      const lane = target.lanes.findIndex((item) => item.agent.id === call.agentId);
      const laneTop = Math.max(0, lane) * target.laneHeight;
      const lowest = laneTop + target.laneHeight - target.lanesArea.height;
      gestures.setView(view, Math.max(lowest, Math.min(laneTop, current.scrollY)));
    },
    [gestures, layoutAt, model.callCount],
  );
  const pin = (call: LaneColumn) => {
    setPinnedCall({ sessionId: call.agentId, seq: call.seq });
    setSelectedAgentId(call.agentId);
    setHover(null);
  };
  const handledFocus = useRef<FocusedCall | null>(null);
  useLayoutEffect(() => {
    if (!focusedCall || handledFocus.current === focusedCall) return;
    const call = callAt(model, focusedCall.sessionId, focusedCall.seq);
    if (!call) return;
    reveal(call.agentId);
    setPinnedCall({ sessionId: call.agentId, seq: call.seq });
    setSelectedAgentId(call.agentId);
    if (!zones.lanes.some((lane) => lane.agent.id === call.agentId)) return;
    handledFocus.current = focusedCall;
    showCall(call, true);
  }, [focusedCall, model, reveal, showCall, zones.lanes]);
  const summary =
    `Agent lanes: ${formatCount(model.callCount, 'call')}, ` +
    `${formatCount(model.agents.length, 'agent')}, ${formatCount(findings['cache-breaks'].findings.length, 'cache break')}. ` +
    'Arrow keys pan; plus and minus zoom; 0 fits all calls; Enter opens a call.';
  return (
    <section
      ref={frame}
      aria-label="Agent lanes"
      className="flex min-h-0 min-w-0 max-w-full flex-col rounded-xl border bg-(--lane-background) lg:flex-row"
      style={fullscreen ? { position: 'fixed', inset: 0, zIndex: 50 } : undefined}
      onPointerLeave={() => {
        pointer.current = null;
        gestures.redraw();
      }}
    >
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <Toolbar
          model={model}
          visibleLayers={visibleLayers}
          fullscreen={fullscreen}
          onLayer={(id) =>
            setVisibleLayers((previous) =>
              previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id],
            )
          }
          onZoom={(factor) => gestures.zoom(factor)}
          onFit={() => {
            setActive(null);
            gestures.fit();
          }}
          onFullscreen={toggle}
        />
        <FindingsRow
          model={model}
          groups={findings}
          active={active}
          threshold={contextThreshold}
          onActivate={activate}
          onThreshold={(value) => {
            setActive({ kind: 'context', index: 0 });
            setContextThreshold(value);
          }}
        />
        {model.callCount > 20_000 ? (
          <p role="status" className="px-3 text-xs">
            This large session may make the panel slow.
          </p>
        ) : null}
        {model.excludedNullAtCount > 0 ? (
          <p className="px-3 text-xs">
            {formatCount(model.excludedNullAtCount, 'call')} without timestamps excluded.
          </p>
        ) : null}
        <div
          ref={container}
          className="relative min-h-0 min-w-0 w-full overflow-hidden border-t"
          style={{
            contain: 'inline-size',
            ...(fullscreen ? { flex: 1 } : { height: contentHeight }),
          }}
        >
          <canvas
            ref={canvas}
            tabIndex={0}
            aria-label={summary}
            className="absolute left-0 top-0 block cursor-grab active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-ring"
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              pointer.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
              gestures.redraw();
            }}
            onPointerDown={(event) => {
              pressed.current = { x: event.clientX, y: event.clientY };
            }}
            onClick={(event) => {
              const origin = pressed.current;
              pressed.current = null;
              if (
                origin &&
                Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > CLICK_TOLERANCE
              )
                return;
              const current = zonesRef.current;
              if (!current) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const hit = hitTest(event.clientX - rect.left, event.clientY - rect.top, current);
              if (!hit.lane) return;
              setSelectedAgentId(hit.lane);
              const agent = model.byId.get(hit.lane);
              if (!agent || hit.column === null) return;
              const bucket = bucketSize(ppc(current.view, current.axis.width));
              const column = Math.floor(hit.column / bucket) * bucket;
              const call = callsBetween(agent, column, column + bucket - 1)[0];
              if (call) pin(call);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              const view = gestures.stateRef.current.view;
              const lane = selectedAgentId ? model.byId.get(selectedAgentId) : undefined;
              const visible = callsBetween(
                lane ?? { ...(model.agents[0] as ModelAgent), cols: model.cols },
                Math.ceil(view.start),
                view.start + view.span,
              );
              const call = visible[0] ?? lane?.cols[0];
              if (call) pin(call);
            }}
          />
          <div
            ref={columnLine}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 hidden w-px bg-foreground/30"
          />
          {zones.lanes
            .filter(({ agent }) => model.children.get(agent.id)?.length)
            .map(({ agent, y, hidden }) => (
              <button
                key={agent.id}
                ref={(element) => {
                  if (element) collapseButtons.current.set(agent.id, element);
                  else collapseButtons.current.delete(agent.id);
                }}
                type="button"
                aria-label={`${collapsed.has(agent.id) ? 'Expand' : 'Collapse'} ${agent.label}`}
                aria-expanded={!collapsed.has(agent.id)}
                className="absolute z-10 h-5 w-5 text-xs"
                style={{
                  left: Math.min(60, agent.depth * 10),
                  top: y,
                  display: y + COLLAPSE_BUTTON_HEIGHT <= zones.context.y ? undefined : 'none',
                }}
                onClick={() => collapse(agent.id)}
              >
                <span aria-hidden="true">{collapsed.has(agent.id) ? '▸' : '▾'}</span>
                {hidden ? <span className="sr-only">+{hidden} hidden</span> : null}
              </button>
            ))}
          {(['above', 'below'] as const).map((direction) =>
            offscreen[direction] > 0 ? (
              <button
                key={direction}
                type="button"
                className="absolute right-4 z-10 inline-flex h-7 items-center gap-1.5 rounded-full border bg-popover px-3 font-medium text-popover-foreground text-xs shadow-md"
                style={
                  direction === 'above'
                    ? { top: zones.lanesArea.y + EDGE_CUE_GAP }
                    : { bottom: contentHeight - lanesBottom + EDGE_CUE_GAP }
                }
                onClick={() => jumpToBreaks(direction)}
              >
                <CacheBreakMark size={10} />
                {formatCount(offscreen[direction], 'cache break')} {direction}
                {direction === 'above' ? (
                  <ChevronUp aria-hidden="true" className="size-3" />
                ) : (
                  <ChevronDown aria-hidden="true" className="size-3" />
                )}
              </button>
            ) : null,
          )}
        </div>
        <Legend bucketSize={liveBucket} />
        {hover ? (
          <LaneTooltip
            model={model}
            agentId={hover.agentId}
            column={hover.column}
            endColumn={hover.endColumn}
            style={{
              left: hover.left,
              top: hover.top,
              transform: hover.above ? 'translateY(-100%)' : undefined,
            }}
          />
        ) : null}
        <ul aria-label="Agent names" className="sr-only">
          {zones.lanes.map(({ agent }) => (
            <li key={agent.id}>
              <button type="button" onClick={() => setSelectedAgentId(agent.id)}>
                {agent.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {pinned ? (
        <CallPanel
          model={model}
          call={pinned}
          onSelect={(call) => {
            pin(call);
            showCall(call, false);
          }}
          onOpenNode={onOpenNode}
          onClose={() => setPinnedCall(null)}
        />
      ) : null}
    </section>
  );
}
