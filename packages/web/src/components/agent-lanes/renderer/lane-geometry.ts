export const MIN_LANE_HEIGHT = 38;
export const MAX_LANE_HEIGHT = 96;
export const MODEL_LANE_HEIGHT = 56;
export const TEXT_LANE_HEIGHT = 84;
export const TEXT_CALL_WIDTH = 72;
export const BLOCK_HEADER_HEIGHT = 20;
const COMPACT_LANE_HEIGHT = 44;
const GROWTH_START = 16;
const GROWTH_RATE = 0.75;
const BAR_FLOOR_TOKENS = 500;
const BAR_DECADES = 3.3;

export type LaneGeometry = {
  blockTop: number;
  blockBottom: number;
  trackTop: number;
  trackHeight: number;
  middle: number;
  bottomLine: number;
};

export function laneHeightAt(pixelsPerCall: number, minimum = MIN_LANE_HEIGHT): number {
  const zoomed = MIN_LANE_HEIGHT + (pixelsPerCall - GROWTH_START) * GROWTH_RATE;
  return Math.floor(
    Math.max(MIN_LANE_HEIGHT, Math.min(MAX_LANE_HEIGHT, Math.max(minimum, zoomed))),
  );
}

export function showsCallText(laneHeight: number, pixelsPerCall: number): boolean {
  return laneHeight >= TEXT_LANE_HEIGHT && pixelsPerCall >= TEXT_CALL_WIDTH;
}

export function laneGeometry(laneHeight: number): LaneGeometry {
  const compact = laneHeight < COMPACT_LANE_HEIGHT;
  const trackHeight = compact ? 11 : laneHeight < TEXT_LANE_HEIGHT ? 15 : 17;
  const trackTop = laneHeight - trackHeight - 2;
  const blockTop = compact ? 10 : 14;
  const blockBottom = trackTop - 3;
  return {
    blockTop,
    blockBottom,
    trackTop,
    trackHeight,
    middle: (blockTop + blockBottom) / 2,
    bottomLine: laneHeight - 1,
  };
}

export function freshBarHeight(tokens: number, available: number): number {
  const decades = Math.log10(Math.max(tokens, BAR_FLOOR_TOKENS) / BAR_FLOOR_TOKENS);
  return Math.max(1, Math.min(1, decades / BAR_DECADES) * available);
}
