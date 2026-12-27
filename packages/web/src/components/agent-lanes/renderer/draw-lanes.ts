import { formatTokens, plural } from '@/components/session-profile/format';
import { callBlockLabel, formatHitRate, hitRate, TIER_NAMES, tierName } from '../call-summary';
import type { Finding } from '../findings';
import type { LayerId } from '../layers';
import type { LaneColumn, ModelAgent } from '../model';
import { bucket, bucketSize, type LaneBucket, ppc, xOf } from '../viewport';
import {
  CANVAS_FONT,
  CANVAS_FONT_STRONG,
  clip,
  lowerBound,
  truncateLabel,
  visibleColumns,
} from './canvas';
import { type Pen, TIER_GLYPH_WIDTH } from './glyphs';
import {
  BLOCK_HEADER_HEIGHT,
  freshBarHeight,
  laneGeometry,
  MODEL_LANE_HEIGHT,
  showsCallText,
} from './lane-geometry';
import type { LanePlacement, Layout } from './layout';
import type { LaneTheme, LaneToken } from './theme';

export type LaneDrawing = {
  ctx: CanvasRenderingContext2D;
  theme: LaneTheme;
  pen: Pen;
  zones: Layout;
  shows: (layer: LayerId) => boolean;
  focus: Finding | null;
  pinned: { agentId: string; index: number } | null;
  selectedAgentId: string | null;
};

const CONNECTOR_RADIUS = 10;
const ARROW_LENGTH = 6;
const ARROW_HALF_WIDTH = 3.5;
const WIDE_COLUMN = 10;
const CALL_PADDING = 7;
const CAP_CLEARANCE = 9;
const FAILURE_BOX = 11;
const FAILURE_BOX_COLUMN = 14;
const MODEL_NAME_CALL_WIDTH = 26;
const MODEL_NAME_WIDTH = 150;
const MARK_DRIFT = 24;
const DIMMED = 0.62;

const crisp = (value: number) => Math.floor(value) + 0.5;

function frameOf({ zones }: LaneDrawing) {
  const pixels = ppc(zones.view, zones.axis.width);
  const size = pixels > 0 ? bucketSize(pixels) : 1;
  const span = pixels * size;
  return {
    pixels,
    size,
    from: Math.floor(zones.view.start / size) * size,
    to: Math.ceil((zones.view.start + zones.view.span) / size) * size,
    width: Math.max(1, span - (span > WIDE_COLUMN ? 2 : 1)),
    geometry: laneGeometry(zones.laneHeight),
    text: showsCallText(zones.laneHeight, pixels),
    x: (index: number) => zones.axis.x + xOf(zones.view, zones.axis.width, index),
  };
}
type LaneFrame = ReturnType<typeof frameOf>;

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

function drawLaunches({ ctx, theme, zones }: LaneDrawing, frame: LaneFrame) {
  const placements = new Map(zones.lanes.map((lane) => [lane.agent.id, lane]));
  ctx.strokeStyle = theme['--lane-kind-agent'];
  for (const { agent, y } of zones.lanes) {
    for (const col of agent.cols) {
      for (const childId of col.spawns) {
        const child = placements.get(childId);
        const first = child?.agent.cols[0];
        if (!child || !first) continue;
        if (
          Math.max(col.index, first.index) < frame.from ||
          Math.min(col.index, first.index) >= frame.to
        )
          continue;
        drawConnector(
          ctx,
          {
            x: frame.x(Math.floor(col.index / frame.size) * frame.size) + frame.width / 2,
            y: y + zones.laneHeight - 2,
          },
          {
            x: frame.x(Math.floor(first.index / frame.size) * frame.size),
            y: child.y + frame.geometry.middle,
          },
        );
      }
    }
  }
}

function drawWaits({ pen }: LaneDrawing, frame: LaneFrame, agent: ModelAgent, y: number) {
  const first = Math.max(1, lowerBound(agent.cols, frame.from));
  for (let position = first; position < agent.cols.length; position++) {
    const previous = agent.cols[position - 1];
    const next = agent.cols[position];
    if (!previous || !next || previous.index >= frame.to) return;
    if (next.index - previous.index < 2) continue;
    const middle = y + frame.geometry.trackTop + 1;
    pen.line(
      '--lane-off',
      [
        [frame.x(previous.index + 1), middle],
        [frame.x(next.index), middle],
      ],
      { dash: [3, 3] },
    );
  }
}

function largestFresh(calls: readonly LaneColumn[]): number {
  return calls.reduce((largest, call) => Math.max(largest, call.fresh ?? 0), 0);
}

function drawTrack(
  { pen, zones }: LaneDrawing,
  frame: LaneFrame,
  agent: ModelAgent,
  group: LaneBucket,
  y: number,
) {
  const { geometry, width } = frame;
  const x = frame.x(group.from);
  const top = y + geometry.trackTop;
  const reported = group.calls.filter((call) => call.promptInput !== null);
  const broken = reported.filter((call) => call.cacheBreak);
  const unknown = () =>
    pen.line(
      '--lane-muted',
      [
        [x, top + 1],
        [x + width, top + 1],
      ],
      { width: 2, dash: [1.5, 2.5] },
    );
  if (reported.length === 0) return unknown();
  const available = geometry.trackHeight - 2;
  if (broken.length > 0) {
    pen.rect(
      '--lane-cache-break',
      x,
      top,
      width,
      2 + freshBarHeight(largestFresh(broken), available),
    );
    pen.rect(
      '--lane-cache-break',
      x - (width > WIDE_COLUMN ? 2 : 1),
      y + 1,
      2,
      zones.laneHeight - 3,
    );
    return;
  }
  if (!agent.reportsCache) unknown();
  else if (reported.some((call) => call.cacheKept)) {
    const joined = frame.size === 1 ? Math.min(frame.pixels, width + 2) : width + 1;
    pen.rect('--lane-cache-kept', x, top, joined, 2);
  }
  pen.rect('--lane-fresh', x, top + 2, width, freshBarHeight(largestFresh(reported), available));
  if (agent.reportsCache && width >= 8 && reported.some((call) => call.coldStart))
    pen.coldStart(x, top + 1);
}

function drawBlock({ pen }: LaneDrawing, frame: LaneFrame, group: LaneBucket, y: number) {
  const { geometry, width } = frame;
  const x = frame.x(group.from);
  const top = y + geometry.blockTop;
  const height = geometry.blockBottom - geometry.blockTop;
  const token: LaneToken = `--lane-kind-${group.kind}`;
  if (frame.text) {
    pen.rect(token, x, top, width, BLOCK_HEADER_HEIGHT);
    pen.rect('--lane-surface', x, top + BLOCK_HEADER_HEIGHT, width, height - BLOCK_HEADER_HEIGHT);
  } else pen.rect(token, x, top, width, height);
  if (!group.calls.some((call) => call.fails > 0)) return;
  if (width >= FAILURE_BOX_COLUMN) {
    pen.failureBox(x + width - FAILURE_BOX - 1, top + 1, FAILURE_BOX);
    return;
  }
  pen.rect('--lane-ink', x, top, width, 5);
  pen.rect('--lane-failure', x, top, width, 4);
}

function drawCallText(
  { ctx, theme }: LaneDrawing,
  frame: LaneFrame,
  agent: ModelAgent,
  call: LaneColumn,
  y: number,
) {
  const x = frame.x(call.index) + CALL_PADDING;
  const top = y + frame.geometry.blockTop;
  const room = frame.width - CALL_PADDING * 2;
  const write = (text: string, token: LaneToken, offset: number, space = room) => {
    ctx.fillStyle = theme[token];
    const measure = (value: string) => ctx.measureText(value).width;
    ctx.fillText(truncateLabel(text, space, measure), x, top + offset);
  };
  ctx.font = CANVAS_FONT_STRONG;
  write(
    callBlockLabel(call, frame.width),
    '--lane-ink',
    BLOCK_HEADER_HEIGHT / 2,
    call.fails > 0 ? room - FAILURE_BOX + 4 : room,
  );
  if (call.cacheBreak)
    write(`${formatTokens(call.cacheBreak.rereadTokens)} re-read`, '--lane-cache-break', 29);
  ctx.font = CANVAS_FONT;
  if (call.fresh === null) return write('Not reported', '--lane-muted', 29);
  if (!call.cacheBreak)
    write(
      `${formatTokens(call.fresh)} ${call.cacheKept ? 'new' : 'uncached'}`,
      '--lane-foreground',
      29,
    );
  write(
    agent.reportsCache ? `${formatHitRate(hitRate(call))} cached` : 'no cache',
    '--lane-muted',
    43,
  );
}

function drawBreakCaps(
  { ctx, theme, pen }: LaneDrawing,
  frame: LaneFrame,
  groups: readonly LaneBucket[],
  y: number,
): number[] {
  const wide = frame.width > WIDE_COLUMN;
  const size = wide ? 11 : 8;
  const caps: number[] = [];
  for (const group of groups) {
    const breaks = group.calls.filter((call) => call.cacheBreak).length;
    const x = frame.x(group.from);
    if (breaks === 0 || x - (caps.at(-1) ?? -Infinity) < CAP_CLEARANCE) continue;
    pen.breakCap(x + (wide ? 3.5 : 1), y + 0.5, size);
    caps.push(x);
    if (breaks === 1) continue;
    ctx.font = CANVAS_FONT_STRONG;
    ctx.fillStyle = theme['--lane-cache-break'];
    ctx.fillText(String(breaks), x + (wide ? size : 6), y + 5.5);
    ctx.font = CANVAS_FONT;
  }
  return caps;
}

function drawModelChange(
  { ctx, theme, pen, zones }: LaneDrawing,
  frame: LaneFrame,
  call: LaneColumn,
  y: number,
  space: { start: number; end: number },
) {
  if (!call.cacheBreak) {
    const line = frame.x(call.index) - 1;
    pen.line(
      '--lane-foreground',
      [
        [line, y + 1],
        [line, y + zones.laneHeight - 3],
      ],
      {
        dash: [2, 2],
      },
    );
  }
  if (space.end - space.start < TIER_GLYPH_WIDTH) return false;
  pen.tier(call.tier, space.start, y + 10);
  if (frame.pixels < MODEL_NAME_CALL_WIDTH || !call.model) return true;
  const nameX = space.start + TIER_GLYPH_WIDTH + 4;
  ctx.fillStyle = theme['--lane-foreground'];
  ctx.fillText(
    truncateLabel(
      call.model,
      Math.min(MODEL_NAME_WIDTH, space.end - nameX - 4),
      (value) => ctx.measureText(value).width,
    ),
    nameX,
    y + 6,
  );
  return true;
}

function drawEvents(
  drawing: LaneDrawing,
  frame: LaneFrame,
  groups: readonly LaneBucket[],
  y: number,
) {
  const { pen, shows } = drawing;
  const { width } = frame;
  const wide = width > WIDE_COLUMN;
  const caps = drawBreakCaps(drawing, frame, groups, y);
  const eventful = groups.filter((group) =>
    group.calls.some((call) => call.events.length > 0 || call.marks.skills > 0),
  );
  let occupied = -Infinity;
  const nextMark = (x: number, position: number) => {
    const following = eventful[position + 1];
    const cap = caps.find((candidate) => candidate > x);
    return Math.min(cap ?? Infinity, following ? frame.x(following.from) : Infinity) - 2;
  };
  eventful.forEach((group, position) => {
    const x = frame.x(group.from);
    const nearestCap = caps.findLast((cap) => cap <= x) ?? -Infinity;
    const free = Math.max(x + 1, occupied + 2, nearestCap + (wide ? 12 : 16));
    if (shows('skills') && width >= 8 && group.calls.some((call) => call.marks.skills > 0))
      pen.skill(x + width - 5, y + 1);
    const compaction = group.calls
      .flatMap((call) => call.events)
      .find((event) => event.kind === 'compaction');
    if (compaction && shows('compactions')) {
      const center = compaction.after ? x + width - 5 : x + (wide ? 5 : 1.5);
      if (center - 5 >= Math.max(occupied, nearestCap + 6)) {
        pen.compaction(center, y + 1);
        occupied = center + 5;
      }
    }
    const changed = group.calls.find((call) =>
      call.events.some((event) => event.kind === 'model-change' && !event.after),
    );
    if (!changed || !shows('model-changes')) return;
    const start = Math.max(free, occupied + 2);
    if (start - x > MARK_DRIFT) return;
    if (drawModelChange(drawing, frame, changed, y, { start, end: nextMark(x, position) }))
      occupied = start + TIER_GLYPH_WIDTH;
  });
}

function drawFocus(
  { ctx, theme, pen, zones }: LaneDrawing,
  frame: LaneFrame,
  lane: LanePlacement | undefined,
  finding: Finding,
) {
  const { lanesArea } = zones;
  const right = lanesArea.x + lanesArea.width;
  const from = Math.min(right, Math.max(lanesArea.x, frame.x(finding.from) - 6));
  const to = Math.max(from, Math.min(right, Math.max(frame.x(finding.to + 1), from + 16)));
  const top = lane ? lane.y - 1 : lanesArea.y;
  const bottom = lane ? lane.y + zones.laneHeight : lanesArea.y;
  ctx.globalAlpha = DIMMED;
  ctx.fillStyle = theme['--lane-background'];
  ctx.fillRect(lanesArea.x, lanesArea.y, lanesArea.width, Math.max(0, top - lanesArea.y));
  ctx.fillRect(lanesArea.x, top, from - lanesArea.x, bottom - top);
  ctx.fillRect(to, top, right - to, bottom - top);
  ctx.fillRect(
    lanesArea.x,
    bottom,
    lanesArea.width,
    Math.max(0, lanesArea.y + lanesArea.height - bottom),
  );
  ctx.globalAlpha = 1;
  if (!lane) return;
  for (const x of [from, to])
    pen.line(
      '--lane-foreground',
      [
        [x, top],
        [x, bottom],
      ],
      { width: 1.5 },
    );
}

export function drawLanes(drawing: LaneDrawing) {
  const { ctx, theme, pen, zones } = drawing;
  const frame = frameOf(drawing);
  const visible = zones.lanes.filter(
    (lane) =>
      lane.y + zones.laneHeight > zones.lanesArea.y &&
      lane.y < zones.lanesArea.y + zones.lanesArea.height,
  );
  clip(ctx, zones.lanesArea, () => {
    ctx.font = CANVAS_FONT;
    for (const { agent, y } of visible) {
      const bottom = y + frame.geometry.bottomLine;
      pen.rect('--lane-grid', zones.axis.x, bottom, zones.axis.width, 1);
      drawWaits(drawing, frame, agent, y);
    }
    if (drawing.shows('launches')) drawLaunches(drawing, frame);
    for (const { agent, y } of visible) {
      const groups = bucket(visibleColumns(agent.cols, frame.from, frame.to), frame.size);
      for (const group of groups) {
        drawBlock(drawing, frame, group, y);
        drawTrack(drawing, frame, agent, group, y);
      }
      if (frame.text)
        for (const { calls } of groups)
          for (const call of calls) drawCallText(drawing, frame, agent, call, y);
      drawEvents(drawing, frame, groups, y);
      const { pinned } = drawing;
      if (pinned?.agentId === agent.id && pinned.index >= frame.from && pinned.index < frame.to) {
        ctx.strokeStyle = theme['--lane-foreground'];
        ctx.lineWidth = 2;
        ctx.strokeRect(
          frame.x(Math.floor(pinned.index / frame.size) * frame.size) - 4,
          y + frame.geometry.blockTop - 3,
          frame.width + 7,
          zones.laneHeight - frame.geometry.blockTop + 1,
        );
        ctx.lineWidth = 1;
      }
    }
    if (drawing.focus) {
      const { focus } = drawing;
      drawFocus(
        drawing,
        frame,
        zones.lanes.find((lane) => lane.agent.id === focus.agentId),
        focus,
      );
    }
  });
  clip(ctx, zones.labels, () => {
    for (const lane of visible) drawLabel(drawing, lane);
  });
}

function tierSummary({ models }: ModelAgent, space: number, measure: (text: string) => number) {
  const tiers = [...new Set(models.map(({ tier }) => tier))];
  if (tiers.length < 2) return truncateLabel(tierName(tiers[0] ?? null), space, measure);
  const path = tiers.map((tier) => (tier ? TIER_NAMES[tier] : '?')).join(' → ');
  return measure(path) <= space ? path : truncateLabel(`${tiers.length} tiers`, space, measure);
}

function drawLabel(drawing: LaneDrawing, { agent, y, hidden, breaks }: LanePlacement) {
  const { ctx, theme, pen, zones } = drawing;
  const measure = (text: string) => ctx.measureText(text).width;
  const indent = Math.min(60, agent.depth * 10) + 22;
  const right = zones.labels.width - 10;
  if (agent.id === drawing.selectedAgentId)
    pen.rect('--lane-surface', 0, y, zones.labels.width, zones.laneHeight);
  let nameEnd = right;
  if (breaks > 0) {
    ctx.font = CANVAS_FONT_STRONG;
    const count = String(breaks);
    const countX = right - measure(count);
    ctx.fillStyle = theme['--lane-foreground'];
    ctx.fillText(count, countX, y + 11);
    pen.breakMark(countX - 14, y + 6);
    nameEnd = countX - 20;
  }
  ctx.font = CANVAS_FONT;
  ctx.fillStyle = theme['--lane-foreground'];
  ctx.fillText(truncateLabel(agent.label, nameEnd - indent, measure), indent, y + 11);
  const calls = hidden > 0 ? `+${hidden} hidden` : plural(agent.cols.length, 'call');
  const callsX = right - measure(calls);
  ctx.fillStyle = theme['--lane-muted'];
  ctx.fillText(calls, callsX, y + 27);
  if (agent.cols.length > 0) {
    const tierX = indent + TIER_GLYPH_WIDTH + 5;
    const primary = agent.models.find(({ name }) => name === agent.primaryModel);
    pen.tier(primary?.tier ?? null, indent, y + 32);
    ctx.fillStyle = theme['--lane-muted'];
    ctx.fillText(tierSummary(agent, callsX - tierX - 6, measure), tierX, y + 27);
  }
  if (zones.laneHeight < MODEL_LANE_HEIGHT || !agent.primaryModel) return;
  const model = agent.models.length > 1 ? `${agent.models.length} models` : agent.primaryModel;
  ctx.fillText(truncateLabel(model, right - indent, measure), indent, y + 44);
}
