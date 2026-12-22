export const MIN_LANE_HEIGHT = 30;
export const MAX_LANE_HEIGHT = 96;
export const BAR_LANE_HEIGHT = 44;
export const TEXT_LANE_HEIGHT = 80;
export const TEXT_CALL_WIDTH = 72;
const UNBUCKETED_CALL_WIDTH = 3;
const GROWTH_START = 16;
const GROWTH_RATE = 0.75;

export type LaneDetail = 'color' | 'bar' | 'text';

export type LaneGeometry = {
  blockTop: number;
  blockHeight: number;
  headerHeight: number;
  promptY: number;
  hitRateY: number;
  barTop: number;
  barHeight: number;
  tierTop: number;
  tierHeight: number;
  middle: number;
  bottomLine: number;
};

export function laneHeightAt(pixelsPerCall: number, minimum = MIN_LANE_HEIGHT): number {
  const zoomed = MIN_LANE_HEIGHT + (pixelsPerCall - GROWTH_START) * GROWTH_RATE;
  return Math.floor(
    Math.max(MIN_LANE_HEIGHT, Math.min(MAX_LANE_HEIGHT, Math.max(minimum, zoomed))),
  );
}

export function laneDetail(laneHeight: number, pixelsPerCall: number): LaneDetail {
  if (pixelsPerCall < UNBUCKETED_CALL_WIDTH || laneHeight < BAR_LANE_HEIGHT) return 'color';
  return laneHeight >= TEXT_LANE_HEIGHT && pixelsPerCall >= TEXT_CALL_WIDTH ? 'text' : 'bar';
}

export function laneGeometry(laneHeight: number): LaneGeometry {
  const blockTop = 8;
  const tierHeight = 3;
  const tierTop = laneHeight - 5;
  const barHeight = 7;
  const headerHeight = 20;
  return {
    blockTop,
    blockHeight: tierTop - blockTop,
    headerHeight,
    promptY: blockTop + headerHeight + 11,
    hitRateY: blockTop + headerHeight + 26,
    barTop: tierTop - barHeight,
    barHeight,
    tierTop,
    tierHeight,
    middle: (blockTop + tierTop) / 2,
    bottomLine: laneHeight - 1,
  };
}
