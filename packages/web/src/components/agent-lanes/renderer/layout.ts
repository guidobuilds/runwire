import type { LaneModelData, ModelAgent } from '../model';
import { ppc, type Viewport } from '../viewport';
import { laneHeightAt, MIN_LANE_HEIGHT } from './lane-geometry';

export const LABEL_WIDTH = 168;
export const AXIS_HEIGHT = 26;
export const CONTEXT_HEIGHT = 92;
export const NAVIGATOR_HEIGHT = 30;
export const SCROLLBAR_WIDTH = 12;
export const INLINE_LANES_HEIGHT = 320;
export type Rect = { x: number; y: number; width: number; height: number };
export type LayoutOptions = { fullscreen?: boolean; collapsed?: ReadonlySet<string> };
export type LanePlacement = { agent: ModelAgent; y: number; hidden: number };
export type Layout = {
  width: number;
  height: number;
  view: Viewport;
  labels: Rect;
  axis: Rect;
  lanesArea: Rect;
  context: Rect;
  contextLabels: Rect;
  navigator: Rect;
  scrollbar: Rect | null;
  thumb: Rect | null;
  lanes: LanePlacement[];
  laneHeight: number;
  scrollY: number;
  maxScrollY: number;
};

export function plotWidth(width: number): number {
  return Math.max(0, width - LABEL_WIDTH - SCROLLBAR_WIDTH);
}

export function layout(
  width: number,
  height: number,
  view: Viewport,
  scrollY: number,
  model: LaneModelData,
  options: LayoutOptions = {},
): Layout {
  width = Math.max(0, width);
  const lanes: LanePlacement[] = [];
  const hiddenBy = new Map<string, LanePlacement>();
  for (const agent of model.agents) {
    const ancestor = agent.parentId ? hiddenBy.get(agent.parentId) : undefined;
    if (ancestor) {
      ancestor.hidden++;
      hiddenBy.set(agent.id, ancestor);
      continue;
    }
    const placement = { agent, y: 0, hidden: 0 };
    lanes.push(placement);
    if (options.collapsed?.has(agent.id)) hiddenBy.set(agent.id, placement);
  }
  const chart = plotWidth(width);
  const available = options.fullscreen
    ? Math.max(0, height - AXIS_HEIGHT - CONTEXT_HEIGHT - NAVIGATOR_HEIGHT)
    : INLINE_LANES_HEIGHT;
  const laneHeight = laneHeightAt(
    ppc(view, chart),
    options.fullscreen ? available / Math.max(1, lanes.length) : MIN_LANE_HEIGHT,
  );
  const contentHeight = lanes.length * laneHeight;
  const areaHeight = Math.min(available, contentHeight);
  const contextHeight = CONTEXT_HEIGHT + (options.fullscreen ? available - areaHeight : 0);
  const maxScrollY = Math.max(0, contentHeight - areaHeight);
  scrollY = Math.max(0, Math.min(maxScrollY, scrollY));
  const labelWidth = Math.min(width, LABEL_WIDTH);
  const axis = { x: labelWidth, y: 0, width: chart, height: AXIS_HEIGHT };
  const lanesArea = { ...axis, y: AXIS_HEIGHT, height: areaHeight };
  const labels = { x: 0, y: AXIS_HEIGHT, width: labelWidth, height: areaHeight };
  const context = { ...axis, y: AXIS_HEIGHT + areaHeight, height: contextHeight };
  const navigator = { ...axis, y: context.y + contextHeight, height: NAVIGATOR_HEIGHT };
  const scrollbar =
    maxScrollY > 0
      ? {
          x: width - SCROLLBAR_WIDTH,
          y: AXIS_HEIGHT,
          width: SCROLLBAR_WIDTH,
          height: areaHeight,
        }
      : null;
  const thumbHeight = Math.min(
    areaHeight,
    Math.max(20, areaHeight ** 2 / Math.max(1, contentHeight)),
  );
  const thumb = scrollbar
    ? {
        ...scrollbar,
        y: scrollbar.y + (scrollY / maxScrollY) * (areaHeight - thumbHeight),
        height: thumbHeight,
      }
    : null;
  lanes.forEach((lane, index) => {
    lane.y = AXIS_HEIGHT + index * laneHeight - scrollY;
  });
  return {
    width,
    height: navigator.y + NAVIGATOR_HEIGHT,
    view,
    labels,
    axis,
    lanesArea,
    context,
    contextLabels: { x: 0, y: context.y, width: labelWidth, height: contextHeight },
    navigator,
    scrollbar,
    thumb,
    lanes,
    laneHeight,
    scrollY,
    maxScrollY,
  };
}
