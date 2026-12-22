import { formatTokens, plural } from '@/components/session-profile/format';
import { callKindLabel, formatHitRate, hitRate } from '../call-summary';
import type { Finding, RuleId } from '../detections';
import { IDLE_MS } from '../indicators/idle';
import type { LaneColumn, LaneModelData } from '../model';
import { bucket, bucketSize, MIN_FIT_SPAN, ppc, tickStep, type Viewport, xOf } from '../viewport';
import { laneDetail, laneGeometry } from './lane-geometry';
import { type Layout, type LayoutOptions, layout, type Rect } from './layout';
import type { LaneTheme, LaneToken } from './theme';

export type FrameState = {
  width: number;
  height: number;
  view: Viewport;
  scrollY: number;
  dpr?: number;
};
export type DrawOptions = LayoutOptions & {
  enabledIndicators?: readonly string[];
  enabledDetections?: readonly RuleId[];
  findings?: readonly Finding[];
  threshold?: number;
  selectedAgentId?: string | null;
  focusedFinding?: Finding | null;
  pinned?: { agentId: string; index: number } | null;
  overview?: readonly number[];
};

export function truncateLabel(
  text: string,
  width: number,
  measure: (text: string) => number,
): string {
  if (measure(text) <= width) return text;
  for (let length = text.length - 1; length > 0; length--) {
    const candidate = `${text.slice(0, length)}…`;
    if (measure(candidate) <= width) return candidate;
  }
  return '';
}

export function axisTicks(view: Viewport, width: number): { index: number; label: string }[] {
  const step = Math.max(1, tickStep((view.span * 70) / Math.max(1, width)));
  const ticks = [];
  for (
    let index = Math.ceil(view.start / step) * step;
    index < view.start + view.span;
    index += step
  ) {
    ticks.push({ index, label: String(index + 1) });
  }
  return ticks;
}

function gapLabel(duration: number): string {
  const minutes = Math.floor(duration / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
}

const LABELLED_PAUSE_MS = 5 * 60_000;

export type AxisNote = { index: number; label: string; cacheBreak: boolean };

export function axisNotes(cols: readonly LaneColumn[], showIdle: boolean): AxisNote[] {
  const idle = new Map(
    showIdle ? idleCuts(cols).map((cut) => [cut.index, `// ${cut.label}`] as const) : [],
  );
  return cols.flatMap((col): AxisNote[] => {
    const pause = col.cacheBreak?.pauseMs ?? 0;
    if (pause > LABELLED_PAUSE_MS)
      return [{ index: col.index, label: `${gapLabel(pause)} pause`, cacheBreak: true }];
    const label = idle.get(col.index);
    return label ? [{ index: col.index, label, cacheBreak: false }] : [];
  });
}

export function contextScale(peakPercent: number | null, thresholdVisible: boolean): number {
  if (thresholdVisible) return 100;
  const target = (peakPercent ?? 100) * 1.2;
  return [20, 40, 60, 80].find((limit) => limit >= target) ?? 100;
}

export function idleCuts(cols: readonly LaneColumn[]) {
  return cols.flatMap((col, i) => {
    const previous = cols[i - 1];
    const duration = previous ? col.at - previous.at : 0;
    return duration > IDLE_MS ? [{ index: col.index, duration, label: gapLabel(duration) }] : [];
  });
}

export function placeAxisNotes(
  notes: readonly AxisNote[],
  x: (index: number) => number,
  measure: (label: string) => number,
  width: number,
): (AxisNote & { x: number })[] {
  const placed: (AxisNote & { x: number; end: number })[] = [];
  const ordered = [...notes].sort((a, b) => Number(b.cacheBreak) - Number(a.cacheBreak));
  for (const note of ordered) {
    const size = measure(note.label);
    const anchor = x(note.index);
    if (anchor < 0 || anchor > width) continue;
    const left = Math.max(0, Math.min(width - size, anchor));
    const end = left + size;
    if (placed.some((other) => left < other.end + 8 && other.x < end + 8)) continue;
    placed.push({ ...note, x: left, end });
  }
  return placed.sort((a, b) => a.x - b.x).map(({ end: _, ...note }) => note);
}

export function compactionPositions(model: LaneModelData, view: Viewport, width: number) {
  const pixels = ppc(view, width);
  return model.cols.flatMap((col) =>
    col.events.flatMap((event) => {
      if (event.kind !== 'compaction') return [];
      const index = col.index + (event.after ? 1 : 0);
      return [{ index, x: xOf(view, width, index) + (event.after ? 0 : pixels / 2) }];
    }),
  );
}

function lowerBound(cols: readonly LaneColumn[], index: number): number {
  let low = 0;
  let high = cols.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if ((cols[mid]?.index ?? Infinity) < index) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function visibleColumns(
  cols: readonly LaneColumn[],
  from: number,
  to: number,
): LaneColumn[] {
  return cols.slice(lowerBound(cols, from), lowerBound(cols, to));
}

export function prepareOverview(model: LaneModelData, width: number): number[] {
  const bins = Array.from({ length: Math.max(0, Math.floor(width)) }, () => 0);
  for (const col of model.cols) {
    const index = Math.min(
      bins.length - 1,
      Math.floor((col.index / Math.max(1, model.callCount)) * bins.length),
    );
    if (index >= 0) bins[index] = Math.max(bins[index] ?? 0, col.contextPercent ?? 0);
  }
  return bins;
}

function clip(ctx: CanvasRenderingContext2D, rect: Rect, draw: () => void) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  draw();
  ctx.restore();
}

const CONNECTOR_RADIUS = 10;
const ARROW_LENGTH = 6;
const ARROW_HALF_WIDTH = 3.5;

const crisp = (value: number) => Math.floor(value) + 0.5;

function drawConnector(
  ctx: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const trunkX = crisp(from.x);
  const branchY = crisp(to.y);
  const run = Math.abs(to.x - trunkX);
  const radius = Math.min(CONNECTOR_RADIUS, run / 2, Math.abs(branchY - from.y));
  ctx.beginPath();
  ctx.moveTo(trunkX, from.y);
  ctx.arcTo(trunkX, branchY, to.x, branchY, radius);
  ctx.lineTo(to.x, branchY);
  if (run >= ARROW_LENGTH * 2) {
    const tail = to.x - Math.sign(to.x - trunkX) * ARROW_LENGTH;
    ctx.moveTo(tail, branchY - ARROW_HALF_WIDTH);
    ctx.lineTo(to.x, branchY);
    ctx.lineTo(tail, branchY + ARROW_HALF_WIDTH);
  }
  ctx.stroke();
}

const FAILURE_CORNER = 7;
const MODEL_LABEL_HEIGHT = 48;
const CALL_PADDING = 7;

function drawCallDetail(
  ctx: CanvasRenderingContext2D,
  theme: LaneTheme,
  col: LaneColumn,
  left: number,
  y: number,
  width: number,
  zones: Layout,
) {
  if (col.promptInput === null || col.promptInput <= 0) return;
  const geometry = laneGeometry(zones.laneHeight);
  const rate = hitRate(col);
  const cachedWidth = width * (rate ?? 0);
  if (laneDetail(zones.laneHeight, ppc(zones.view, zones.axis.width)) === 'text') {
    const measure = (text: string) => ctx.measureText(text).width;
    const room = width - CALL_PADDING * 2;
    ctx.fillStyle = theme['--lane-surface'];
    ctx.fillRect(
      left,
      y + geometry.blockTop + geometry.headerHeight,
      width,
      geometry.blockHeight - geometry.headerHeight,
    );
    ctx.fillStyle = theme['--lane-background'];
    ctx.fillText(
      truncateLabel(callKindLabel(col), room - FAILURE_CORNER, measure),
      left + CALL_PADDING,
      y + geometry.blockTop + geometry.headerHeight / 2,
    );
    ctx.fillStyle = theme['--lane-foreground'];
    ctx.fillText(
      truncateLabel(formatTokens(col.promptInput), room, measure),
      left + CALL_PADDING,
      y + geometry.promptY,
    );
    ctx.fillStyle = theme[col.cacheBreak ? '--lane-cache-break' : '--lane-muted'];
    ctx.fillText(
      truncateLabel(`${formatHitRate(rate)} hit`, room, measure),
      left + CALL_PADDING,
      y + geometry.hitRateY,
    );
  }
  ctx.fillStyle = theme['--lane-cached'];
  ctx.fillRect(left, y + geometry.barTop, cachedWidth, geometry.barHeight);
  ctx.fillStyle = theme['--lane-uncached'];
  ctx.fillRect(left + cachedWidth, y + geometry.barTop, width - cachedWidth, geometry.barHeight);
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  model: LaneModelData,
  state: FrameState,
  options: DrawOptions,
  theme: LaneTheme,
): Layout {
  const zones = layout(state.width, state.height, state.view, state.scrollY, model, options);
  const dpr = state.dpr ?? globalThis.devicePixelRatio ?? 1;
  const canvas = ctx.canvas;
  const pixelWidth = Math.round(state.width * dpr);
  const pixelHeight = Math.round(zones.height * dpr);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  canvas.style.width = `${state.width}px`;
  canvas.style.height = `${zones.height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.fillStyle = theme['--lane-background'];
  ctx.fillRect(0, 0, zones.width, zones.height);
  ctx.font = '11px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  const enabled = (id: string) =>
    !options.enabledIndicators || options.enabledIndicators.includes(id);
  const x = (index: number) => zones.axis.x + xOf(state.view, zones.axis.width, index);
  const pixels = ppc(state.view, zones.axis.width);
  const size = pixels > 0 ? bucketSize(pixels) : 1;
  const from = Math.floor(state.view.start / size) * size;
  const to = Math.ceil((state.view.start + state.view.span) / size) * size;
  const line = (x1: number, y1: number, x2: number, y2: number, token: LaneToken) => {
    ctx.strokeStyle = theme[token];
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const findings = options.enabledDetections?.length === 0 ? [] : (options.findings ?? []);
  const visibleLanes = zones.lanes.filter(
    (lane) =>
      lane.y + zones.laneHeight > zones.lanesArea.y &&
      lane.y < zones.lanesArea.y + zones.lanesArea.height,
  );
  const laneHeight = zones.laneHeight;
  const geometry = laneGeometry(laneHeight);
  const detail = laneDetail(laneHeight, pixels);
  const thresholdVisible = options.enabledDetections?.includes('context-threshold') ?? false;
  const scale = contextScale(model.peakContextPercent, thresholdVisible);
  const placements = new Map(zones.lanes.map((lane) => [lane.agent.id, lane]));
  const connected = new Set<string>();
  clip(ctx, zones.lanesArea, () => {
    if (enabled('subagents')) {
      ctx.setLineDash([3, 3]);
      for (const { agent } of zones.lanes) {
        const parent = agent.parentId ? placements.get(agent.parentId) : undefined;
        const first = agent.cols[0];
        const last = agent.cols.at(-1);
        if (!parent || !first || !last || last.index < from || first.index >= to) continue;
        line(
          x(first.index),
          parent.y + geometry.middle,
          x(last.index + 1),
          parent.y + geometry.middle,
          '--lane-muted',
        );
      }
      ctx.setLineDash([]);
    }
    for (const { y } of visibleLanes) {
      line(
        zones.axis.x,
        y + geometry.bottomLine,
        zones.axis.x + zones.axis.width,
        y + geometry.bottomLine,
        '--lane-grid',
      );
    }
    if (enabled('subagents')) {
      ctx.strokeStyle = theme['--lane-kind-agent'];
      for (const { agent, y } of zones.lanes) {
        for (const col of agent.cols) {
          for (const childId of col.spawns) {
            const child = placements.get(childId);
            const first = child?.agent.cols[0];
            if (!child || !first) continue;
            connected.add(childId);
            if (Math.max(col.index, first.index) < from || Math.min(col.index, first.index) >= to)
              continue;
            drawConnector(
              ctx,
              { x: x(col.index) + pixels / 2, y: y + geometry.tierTop + geometry.tierHeight },
              { x: x(first.index), y: child.y + geometry.middle },
            );
          }
        }
      }
    }
    for (const lane of visibleLanes) {
      const { agent, y } = lane;
      const cols = visibleColumns(agent.cols, from, to);
      const width = Math.max(1, pixels * size - 1);
      for (const group of bucket(cols, size)) {
        const left = x(group.from);
        ctx.fillStyle = theme[`--lane-kind-${group.kind}`];
        ctx.fillRect(left, y + geometry.blockTop, width, geometry.blockHeight);
        if (group.tier) {
          ctx.fillStyle = theme[`--lane-tier-${group.tier}`];
          ctx.fillRect(left, y + geometry.tierTop, width, geometry.tierHeight);
        }
      }
      if (detail !== 'color') {
        for (const col of cols) drawCallDetail(ctx, theme, col, x(col.index), y, width, zones);
      }
      for (const group of bucket(cols, size)) {
        if (!group.cacheBreak) continue;
        ctx.strokeStyle = theme['--lane-cache-break'];
        ctx.lineWidth = 2;
        ctx.strokeRect(
          x(group.from) - 1,
          y + geometry.blockTop - 1,
          Math.max(4, width + 2),
          geometry.blockHeight + geometry.tierHeight + 2,
        );
        ctx.lineWidth = 1;
      }
      const pinned = options.pinned;
      if (pinned?.agentId === agent.id && pinned.index >= from && pinned.index < to) {
        ctx.strokeStyle = theme['--lane-foreground'];
        ctx.lineWidth = 2;
        ctx.strokeRect(
          x(Math.floor(pinned.index / size) * size) - 2,
          y + geometry.blockTop - 3,
          Math.max(5, width + 4),
          geometry.blockHeight + geometry.tierHeight + 6,
        );
        ctx.lineWidth = 1;
      }
      for (const col of cols) {
        const cx = x(col.index) + pixels / 2;
        const marks = [
          ['skills', col.marks.skills, '--lane-skill'],
          ['mcp', col.marks.mcp, '--lane-kind-mcp'],
          ['failures', col.marks.failures, '--lane-failure'],
          ['subagents', col.marks.subagents, '--lane-kind-agent'],
        ] as const;
        marks.forEach(([id, count, token], i) => {
          if (enabled(id) && count) {
            ctx.fillStyle = theme[token];
            if (id === 'failures' && pixels >= FAILURE_CORNER * 2)
              ctx.fillRect(
                x(col.index) + width - FAILURE_CORNER,
                y + geometry.blockTop,
                FAILURE_CORNER,
                FAILURE_CORNER,
              );
            else ctx.fillRect(cx - 4 + i * 2, y + 2, 2, 4);
          }
        });
        for (const event of col.events) {
          if (event.kind === 'compaction' || !enabled('model-changes')) continue;
          ctx.setLineDash([2, 2]);
          const eventX = x(col.index + (event.after ? 1 : 0));
          line(eventX, y, eventX, y + geometry.bottomLine, '--lane-tier-high');
          ctx.setLineDash([]);
        }
      }
      for (const finding of findings) {
        if (finding.agentId !== agent.id || finding.to < from || finding.from >= to) continue;
        ctx.strokeStyle = theme['--lane-detection'];
        ctx.lineWidth = options.focusedFinding === finding ? 3 : 1;
        ctx.strokeRect(
          x(finding.from),
          y + 1,
          (finding.to - finding.from + 1) * pixels,
          laneHeight - 2,
        );
        ctx.fillStyle = theme['--lane-detection'];
        ctx.fillText(String(findings.indexOf(finding) + 1), x(finding.from) + 2, y + 7);
        ctx.lineWidth = 1;
      }
    }
    if (enabled('subagents')) {
      for (const lane of zones.lanes) {
        if (connected.has(lane.agent.id)) continue;
        const parent = lane.agent.parentId ? placements.get(lane.agent.parentId) : undefined;
        const first = lane.agent.cols[0];
        const last = lane.agent.cols.at(-1);
        if (!parent || !first || !last || last.index < from || first.index >= to) continue;
        if (first.index >= from && first.index < to) {
          const previous = parent.agent.cols[lowerBound(parent.agent.cols, first.index) - 1];
          if (!previous || previous.index < from) {
            line(
              x(first.index),
              parent.y + geometry.middle,
              x(first.index),
              lane.y + geometry.middle,
              '--lane-kind-agent',
            );
          }
        }
      }
    }
  });
  clip(ctx, zones.labels, () => {
    for (const { agent, y, hidden } of visibleLanes) {
      ctx.fillStyle =
        theme[agent.id === options.selectedAgentId ? '--lane-surface' : '--lane-background'];
      ctx.fillRect(0, y, zones.labels.width, laneHeight);
      ctx.fillStyle = theme['--lane-foreground'];
      const label = agent.label;
      const indent = Math.min(60, agent.depth * 10) + 22;
      const fitLabel = (text: string) =>
        truncateLabel(
          text,
          zones.labels.width - indent - 6,
          (value) => ctx.measureText(value).width,
        );
      ctx.fillText(fitLabel(label), indent, y + 10);
      ctx.fillStyle = theme['--lane-muted'];
      ctx.fillText(
        hidden ? `+${hidden} hidden` : plural(agent.cols.length, 'call'),
        indent,
        y + 23,
      );
      if (laneHeight >= MODEL_LABEL_HEIGHT && agent.primaryModel)
        ctx.fillText(fitLabel(agent.primaryModel), indent, y + 38);
    }
  });
  ctx.fillStyle = theme['--lane-muted'];
  ctx.fillText('Model call', 8, 7);
  clip(ctx, zones.axis, () => {
    ctx.fillStyle = theme['--lane-muted'];
    for (const tick of axisTicks(state.view, zones.axis.width))
      ctx.fillText(tick.label, x(tick.index) + 2, 7);
    const start = Math.max(0, lowerBound(model.cols, state.view.start) - 1);
    const end = lowerBound(model.cols, state.view.start + state.view.span);
    const notes = axisNotes(model.cols.slice(start, end), enabled('idle'));
    for (const note of notes) {
      line(
        x(note.index),
        15,
        x(note.index) + 2,
        25,
        note.cacheBreak ? '--lane-cache-break' : '--lane-idle',
      );
    }
    for (const note of placeAxisNotes(
      notes,
      (index) => x(index) - zones.axis.x + 4,
      (label) => ctx.measureText(label).width,
      zones.axis.width,
    )) {
      ctx.fillStyle = theme[note.cacheBreak ? '--lane-cache-break' : '--lane-idle'];
      ctx.fillText(note.label, zones.axis.x + note.x, 20);
    }
  });
  const bottom = zones.context.y + zones.context.height - 6;
  const contextRange = zones.context.height - 17;
  const cy = (percent: number) =>
    bottom - (Math.min(scale, Math.max(0, percent)) / scale) * contextRange;
  clip(ctx, zones.contextLabels, () => {
    ctx.fillStyle = theme['--lane-surface'];
    ctx.fillRect(0, zones.context.y, zones.contextLabels.width, zones.contextLabels.height);
    ctx.fillStyle = theme['--lane-foreground'];
    ctx.fillText('Context used', 8, zones.context.y + 12);
    ctx.fillStyle = theme['--lane-muted'];
    ctx.fillText(
      model.peakContextPercent === null
        ? 'window unknown'
        : `peak ${Math.round(model.peakContextPercent)}%`,
      8,
      zones.context.y + 27,
    );
    const selected = options.selectedAgentId ? model.byId.get(options.selectedAgentId) : null;
    if (selected) {
      const name = selected.label;
      ctx.fillText(
        truncateLabel(
          `${name} highlighted`,
          zones.contextLabels.width - 30,
          (text) => ctx.measureText(text).width,
        ),
        8,
        zones.context.y + 42,
      );
    }
    for (const percent of model.peakContextPercent === null ? [] : [scale, scale / 2, 0]) {
      ctx.fillText(String(percent), Math.max(0, zones.contextLabels.width - 25), cy(percent));
    }
  });
  clip(ctx, zones.context, () => {
    ctx.fillStyle = theme['--lane-surface'];
    ctx.fillRect(zones.context.x, zones.context.y, zones.context.width, zones.context.height);
    if (model.peakContextPercent === null) {
      const largest = Math.max(0, ...model.agents.map((agent) => agent.largestPrompt ?? 0));
      ctx.fillStyle = theme['--lane-muted'];
      ctx.fillText(
        `No known context window, so no percentage is drawn.${largest > 0 ? ` Largest prompt: ${formatTokens(largest)} tokens.` : ''}`,
        zones.context.x + 8,
        zones.context.y + zones.context.height / 2,
      );
      return;
    }
    if (!enabled('context')) return;
    if (thresholdVisible) {
      const threshold = cy(options.threshold ?? 85);
      ctx.setLineDash([3, 3]);
      line(
        zones.context.x,
        threshold,
        zones.context.x + zones.context.width,
        threshold,
        '--lane-detection',
      );
      ctx.setLineDash([]);
    }
    const agents = [...model.agents].sort(
      (a, b) => Number(a.id === options.selectedAgentId) - Number(b.id === options.selectedAgentId),
    );
    for (const agent of agents) {
      ctx.globalAlpha = !options.selectedAgentId || agent.id === options.selectedAgentId ? 1 : 0.18;
      ctx.strokeStyle = theme['--lane-context'];
      ctx.beginPath();
      let connected = false;
      for (const col of visibleColumns(agent.cols, from - size, to + size)) {
        if (col.contextPercent === null) {
          connected = false;
          continue;
        }
        const px = x(col.index) + pixels / 2;
        for (const event of col.events) {
          if (
            event.kind !== 'compaction' ||
            event.after ||
            !col.contextWindow ||
            event.preTokens === null
          )
            continue;
          const before = cy((event.preTokens / col.contextWindow) * 100);
          if (connected) ctx.lineTo(px, before);
          else ctx.moveTo(px, before);
          connected = true;
        }
        if (connected) ctx.lineTo(px, cy(col.contextPercent));
        else ctx.moveTo(px, cy(col.contextPercent));
        connected = true;
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
  clip(ctx, zones.navigator, () => {
    const nav = zones.navigator;
    const nx = (index: number) =>
      nav.x + (index / Math.max(MIN_FIT_SPAN, model.callCount)) * nav.width;
    ctx.fillStyle = theme['--lane-muted'];
    const overview = options.overview ?? [];
    overview.forEach((percent, i) => {
      const height = (Math.min(scale, Math.max(0, percent)) / scale) * 20;
      ctx.fillRect(nav.x + i, nav.y + 25 - height, 1, height);
    });
    ctx.fillStyle = theme['--lane-cache-break'];
    for (const col of model.cols) {
      if (col.cacheBreak) ctx.fillRect(nx(col.index), nav.y + 5, 2, 20);
    }
    for (const finding of findings) {
      line(nx(finding.from), nav.y + 3, nx(finding.to + 1), nav.y + 3, '--lane-detection');
    }
    ctx.strokeStyle = theme['--lane-foreground'];
    ctx.strokeRect(
      nx(state.view.start),
      nav.y + 1,
      (state.view.span / Math.max(MIN_FIT_SPAN, model.callCount)) * nav.width,
      28,
    );
  });
  ctx.fillStyle = theme['--lane-muted'];
  ctx.fillText(plural(model.callCount, 'call'), 8, zones.navigator.y + 15);
  if (enabled('compactions')) {
    clip(
      ctx,
      {
        ...zones.lanesArea,
        height: zones.navigator.y - zones.lanesArea.y,
      },
      () => {
        for (const position of compactionPositions(model, state.view, zones.axis.width)) {
          if (position.x < 0 || position.x > zones.axis.width) continue;
          const cx = zones.axis.x + position.x;
          const top = zones.lanesArea.y;
          line(cx, top, cx, zones.navigator.y, '--lane-compaction');
          ctx.fillStyle = theme['--lane-compaction'];
          ctx.beginPath();
          ctx.moveTo(cx - 4, top);
          ctx.lineTo(cx + 4, top);
          ctx.lineTo(cx, top + 6);
          ctx.closePath();
          ctx.fill();
        }
      },
    );
  }
  if (zones.scrollbar && zones.thumb) {
    ctx.fillStyle = theme['--lane-surface'];
    ctx.fillRect(
      zones.scrollbar.x,
      zones.scrollbar.y,
      zones.scrollbar.width,
      zones.scrollbar.height,
    );
    ctx.fillStyle = theme['--lane-muted'];
    ctx.fillRect(zones.thumb.x + 2, zones.thumb.y, zones.thumb.width - 4, zones.thumb.height);
  }
  return zones;
}
