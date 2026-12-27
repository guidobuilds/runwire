import { formatTime, formatTokens, plural } from '@/components/session-profile/format';
import type { Finding } from '../findings';
import type { LayerId } from '../layers';
import type { LaneModelData, LaneTurnSpan } from '../model';
import { MIN_FIT_SPAN, ppc, type Viewport, xOf } from '../viewport';
import { axisTicks, contextScale, pauseNotes, placeAxisNotes } from './axis';
import {
  CANVAS_FONT,
  CANVAS_FONT_SMALL,
  CANVAS_FONT_STRONG,
  clip,
  lowerBound,
  truncateLabel,
} from './canvas';
import { drawLanes } from './draw-lanes';
import { createPen, type Pen } from './glyphs';
import { type Layout, type LayoutOptions, layout } from './layout';
import type { LaneTheme } from './theme';

export type FrameState = {
  width: number;
  height: number;
  view: Viewport;
  scrollY: number;
  dpr?: number;
};
export type DrawOptions = LayoutOptions & {
  layers?: readonly LayerId[];
  threshold?: number | null;
  selectedAgentId?: string | null;
  focusedFinding?: Finding | null;
  findings?: readonly Finding[];
  pinned?: { agentId: string; index: number } | null;
  overview?: readonly number[];
};
type Frame = {
  ctx: CanvasRenderingContext2D;
  theme: LaneTheme;
  pen: Pen;
  model: LaneModelData;
  zones: Layout;
  options: DrawOptions;
  shows: (layer: LayerId) => boolean;
  measure: (text: string) => number;
  x: (index: number) => number;
};

const TURN_LINE_GAP = 20;
const TURN_LINE_OPACITY = 0.6;
const TURN_DETAIL_WIDTH = 110;
const TURN_TIME_WIDTH = 190;

function drawTurn(
  { ctx, theme, pen, zones, measure, x }: Frame,
  turn: LaneTurnSpan,
  marked: boolean,
) {
  const band = zones.turns;
  if (!band) return;
  const from = x(turn.from);
  const left = Math.max(band.x, from);
  const width = Math.min(band.x + band.width, x(turn.to)) - left;
  if (width <= 0) return;
  if (from >= band.x && turn.from > 0) {
    const line = Math.floor(from) - 1;
    pen.rect('--lane-muted', line, band.y, 1, band.height - 1);
    if (marked) {
      ctx.globalAlpha = TURN_LINE_OPACITY;
      pen.rect('--lane-muted', line, zones.lanesArea.y, 1, zones.lanesArea.height);
      ctx.globalAlpha = 1;
    }
  }
  const middle = band.y + band.height / 2;
  let cursor = left + 6;
  const end = left + width - 4;
  const write = (text: string, token: '--lane-foreground' | '--lane-muted') => {
    if (cursor + measure(text) > end) return;
    ctx.fillStyle = theme[token];
    ctx.fillText(text, cursor, middle);
    cursor += measure(text) + 8;
  };
  ctx.font = CANVAS_FONT_STRONG;
  write(String(turn.number), '--lane-foreground');
  ctx.font = CANVAS_FONT;
  if (width < TURN_DETAIL_WIDTH) return;
  if (width >= TURN_TIME_WIDTH)
    write(formatTime(new Date(turn.at).toISOString()).slice(0, 5), '--lane-muted');
  write(plural(turn.calls, 'call'), '--lane-muted');
  if (turn.breaks === 0 || cursor + 14 + measure(String(turn.breaks)) > end) return;
  pen.breakMark(cursor, middle - 5);
  cursor += 14;
  write(String(turn.breaks), '--lane-foreground');
}

function drawTurns(frame: Frame) {
  const { ctx, theme, pen, model, zones } = frame;
  if (!zones.turns) return;
  const { turns, axis } = zones;
  ctx.font = CANVAS_FONT;
  ctx.fillStyle = theme['--lane-muted'];
  ctx.fillText('Turn', 8, turns.y + turns.height / 2);
  pen.rect('--lane-grid', 0, turns.y + turns.height - 1, zones.width, 1);
  clip(ctx, { ...turns, height: axis.y + axis.height + zones.lanesArea.height }, () => {
    let lastLine = -Infinity;
    for (const turn of model.turns) {
      const position = frame.x(turn.from);
      const marked = position - lastLine >= TURN_LINE_GAP;
      if (marked) lastLine = position;
      drawTurn(frame, turn, marked);
    }
  });
}

function drawAxis({ ctx, theme, pen, model, zones, shows, measure, x }: Frame) {
  const { axis, view } = zones;
  ctx.font = CANVAS_FONT_SMALL;
  ctx.fillStyle = theme['--lane-muted'];
  ctx.fillText('Model call', 8, axis.y + 8);
  clip(ctx, axis, () => {
    ctx.fillStyle = theme['--lane-muted'];
    for (const tick of axisTicks(view, axis.width)) {
      const left = x(tick.index) + 2;
      if (left + measure(tick.label) <= axis.x + axis.width)
        ctx.fillText(tick.label, left, axis.y + 8);
    }
    if (!shows('pauses')) return;
    const start = Math.max(0, lowerBound(model.cols, view.start) - 1);
    const end = lowerBound(model.cols, view.start + view.span);
    const notes = pauseNotes(model.cols.slice(start, end));
    const placed = placeAxisNotes(notes, (index) => x(index) - axis.x + 4, measure, axis.width);
    for (const { index } of notes) {
      const tick = x(index) - axis.x;
      if (!placed.some((note) => tick >= note.x && tick <= note.x + measure(note.label)))
        pen.rect('--lane-foreground', axis.x + tick, axis.y + 15, 1, 11);
    }
    ctx.fillStyle = theme['--lane-foreground'];
    for (const note of placed) ctx.fillText(note.label, axis.x + note.x, axis.y + 20);
  });
}

function drawContext(frame: Frame, scale: number) {
  const { ctx, theme, pen, model, zones, options, shows, measure, x } = frame;
  const { context, contextLabels, view } = zones;
  const bottom = context.y + context.height - 6;
  const range = context.height - 17;
  const height = (percent: number) =>
    bottom - (Math.min(scale, Math.max(0, percent)) / scale) * range;
  const peak = model.peakContextPercent;
  ctx.font = CANVAS_FONT;
  clip(ctx, contextLabels, () => {
    pen.rect('--lane-surface', 0, context.y, contextLabels.width, contextLabels.height);
    ctx.fillStyle = theme['--lane-foreground'];
    ctx.fillText('Context used', 8, context.y + 13);
    ctx.fillStyle = theme['--lane-muted'];
    ctx.fillText(peak === null ? 'window unknown' : `peak ${Math.round(peak)}%`, 8, context.y + 29);
    const selected = options.selectedAgentId ? model.byId.get(options.selectedAgentId) : null;
    if (selected)
      ctx.fillText(
        truncateLabel(`${selected.label} highlighted`, contextLabels.width - 38, measure),
        8,
        context.y + 45,
      );
    if (peak === null) return;
    for (const percent of [scale, scale / 2, 0])
      ctx.fillText(
        `${percent}%`,
        contextLabels.width - 6 - measure(`${percent}%`),
        height(percent),
      );
  });
  clip(ctx, context, () => {
    pen.rect('--lane-surface', context.x, context.y, context.width, context.height);
    if (peak === null) {
      const largest = Math.max(0, ...model.agents.map((agent) => agent.largestPrompt ?? 0));
      ctx.fillStyle = theme['--lane-muted'];
      ctx.fillText(
        `No known context window, so no percentage is drawn.${largest > 0 ? ` Largest prompt: ${formatTokens(largest)} tokens.` : ''}`,
        context.x + 8,
        context.y + context.height / 2,
      );
      return;
    }
    if (!shows('context')) return;
    if (options.threshold !== null && options.threshold !== undefined) {
      const y = height(options.threshold);
      pen.line(
        '--lane-foreground',
        [
          [context.x, y],
          [context.x + context.width, y],
        ],
        {
          dash: [3, 3],
        },
      );
    }
    const pixels = ppc(view, context.width);
    const agents = [...model.agents].sort(
      (a, b) => Number(a.id === options.selectedAgentId) - Number(b.id === options.selectedAgentId),
    );
    const margin = Math.ceil(view.span / Math.max(1, context.width)) + 1;
    for (const agent of agents) {
      ctx.globalAlpha = !options.selectedAgentId || agent.id === options.selectedAgentId ? 1 : 0.18;
      ctx.strokeStyle = theme['--lane-context'];
      ctx.beginPath();
      let connected = false;
      const point = (px: number, percent: number) => {
        if (connected) ctx.lineTo(px, height(percent));
        else ctx.moveTo(px, height(percent));
        connected = true;
      };
      const start = Math.max(0, lowerBound(agent.cols, view.start - margin) - 1);
      const end = lowerBound(agent.cols, view.start + view.span + margin) + 1;
      for (const col of agent.cols.slice(start, end)) {
        if (col.contextPercent === null) {
          connected = false;
          continue;
        }
        const px = x(col.index) + pixels / 2;
        for (const event of col.events) {
          if (event.kind !== 'compaction' || event.after) continue;
          if (!col.contextWindow || event.preTokens === null) continue;
          point(px, (event.preTokens / col.contextWindow) * 100);
        }
        point(px, col.contextPercent);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });
}

function drawNavigator({ ctx, theme, pen, model, zones, options }: Frame, scale: number) {
  const { navigator: nav, view } = zones;
  const total = Math.max(MIN_FIT_SPAN, model.callCount);
  const x = (index: number) => nav.x + (index / total) * nav.width;
  ctx.font = CANVAS_FONT;
  ctx.fillStyle = theme['--lane-muted'];
  ctx.fillText('Whole session', 8, nav.y + nav.height / 2);
  clip(ctx, nav, () => {
    ctx.fillStyle = theme['--lane-off'];
    options.overview?.forEach((percent, position) => {
      const height = (Math.min(scale, Math.max(0, percent)) / scale) * 20;
      ctx.fillRect(nav.x + position, nav.y + 26 - height, 1, height);
    });
    for (const finding of options.findings ?? [])
      pen.rect(
        '--lane-foreground',
        x(finding.from),
        nav.y + 27,
        Math.max(2, x(finding.to + 1) - x(finding.from)),
        2,
      );
    for (const col of model.cols) {
      if (!col.cacheBreak) continue;
      pen.rect('--lane-cache-break', x(col.index), nav.y + 4, 2, 22);
      pen.breakCap(x(col.index) + 1, nav.y + 2, 8);
    }
    ctx.strokeStyle = theme['--lane-foreground'];
    ctx.strokeRect(
      x(view.start) + 0.5,
      nav.y + 0.5,
      (view.span / total) * nav.width - 1,
      nav.height - 1,
    );
  });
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
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  const pen = createPen(ctx, theme);
  pen.rect('--lane-background', 0, 0, zones.width, zones.height);
  const shows = (layer: LayerId) => !options.layers || options.layers.includes(layer);
  const frame: Frame = {
    ctx,
    theme,
    pen,
    model,
    zones,
    options,
    shows,
    measure: (text) => ctx.measureText(text).width,
    x: (index) => zones.axis.x + xOf(zones.view, zones.axis.width, index),
  };
  drawAxis(frame);
  drawLanes({
    ctx,
    theme,
    pen,
    zones,
    shows,
    focus: options.focusedFinding ?? null,
    pinned: options.pinned ?? null,
    selectedAgentId: options.selectedAgentId ?? null,
  });
  drawTurns(frame);
  const scale = contextScale(model.peakContextPercent, typeof options.threshold === 'number');
  drawContext(frame, scale);
  drawNavigator(frame, scale);
  if (zones.scrollbar && zones.thumb) {
    const { scrollbar, thumb } = zones;
    pen.rect('--lane-surface', scrollbar.x, scrollbar.y, scrollbar.width, scrollbar.height);
    pen.rect('--lane-muted', thumb.x + 2, thumb.y, thumb.width - 4, thumb.height);
  }
  return zones;
}
