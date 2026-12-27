import type { LaneColumn } from '../model';
import type { LaneTheme, LaneToken } from './theme';

const TIER_LEVEL = { high: 3, mid: 2, low: 1 } as const;
const TIER_BAR_HEIGHTS = [4, 7, 10] as const;
export const TIER_GLYPH_WIDTH = 11;

export function tierLevels(tier: LaneColumn['tier']) {
  const level = tier ? TIER_LEVEL[tier] : 0;
  return TIER_BAR_HEIGHTS.map((height, index) => ({ x: index * 4, height, filled: index < level }));
}

export type Pen = ReturnType<typeof createPen>;

export function createPen(ctx: CanvasRenderingContext2D, theme: LaneTheme) {
  const rect = (token: LaneToken, x: number, y: number, width: number, height: number) => {
    ctx.fillStyle = theme[token];
    ctx.fillRect(x, y, width, height);
  };
  const path = (points: readonly (readonly [number, number])[]) => {
    ctx.beginPath();
    points.forEach(([x, y], index) => {
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  };
  const shape = (token: LaneToken, points: readonly (readonly [number, number])[]) => {
    path(points);
    ctx.closePath();
    ctx.fillStyle = theme[token];
    ctx.fill();
  };
  const line = (
    token: LaneToken,
    points: readonly (readonly [number, number])[],
    { width = 1, dash = [] }: { width?: number; dash?: number[] } = {},
  ) => {
    path(points);
    ctx.strokeStyle = theme[token];
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  };
  return {
    rect,
    shape,
    line,
    breakCap(x: number, y: number, size: number) {
      shape('--lane-cache-break', [
        [x - size / 2, y],
        [x + size / 2, y],
        [x, y + size * 0.82],
      ]);
    },
    breakMark(x: number, y: number) {
      this.breakCap(x + 5, y, 10);
      rect('--lane-cache-break', x + 4, y + 5, 2, 5);
    },
    failureBox(x: number, y: number, size: number) {
      rect('--lane-failure', x, y, size, size);
      line(
        '--lane-ink',
        [
          [x + 3, y + 3],
          [x + size - 3, y + size - 3],
        ],
        { width: 1.8 },
      );
      line(
        '--lane-ink',
        [
          [x + 3, y + size - 3],
          [x + size - 3, y + 3],
        ],
        { width: 1.8 },
      );
    },
    compaction(x: number, y: number) {
      const token = '--lane-foreground';
      line(
        token,
        [
          [x - 4.5, y],
          [x - 1.5, y + 3],
          [x - 4.5, y + 6],
        ],
        { width: 1.6 },
      );
      line(
        token,
        [
          [x + 4.5, y],
          [x + 1.5, y + 3],
          [x + 4.5, y + 6],
        ],
        { width: 1.6 },
      );
    },
    skill(x: number, y: number) {
      shape('--lane-muted', [
        [x, y],
        [x + 3.5, y + 3.5],
        [x, y + 7],
        [x - 3.5, y + 3.5],
      ]);
    },
    coldStart(x: number, y: number) {
      rect('--lane-background', x - 1, y - 3, 7, 6);
      ctx.beginPath();
      ctx.arc(x + 3, y, 2.5, 0, Math.PI * 2);
      ctx.strokeStyle = theme['--lane-foreground'];
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.lineWidth = 1;
    },
    tier(tier: LaneColumn['tier'], x: number, baseline: number) {
      for (const bar of tierLevels(tier)) {
        if (tier)
          rect(
            bar.filled ? '--lane-foreground' : '--lane-off',
            x + bar.x,
            baseline - bar.height,
            3,
            bar.height,
          );
        else {
          ctx.strokeStyle = theme['--lane-muted'];
          ctx.strokeRect(x + bar.x + 0.5, baseline - bar.height + 0.5, 2, bar.height - 1);
        }
      }
    },
  };
}
