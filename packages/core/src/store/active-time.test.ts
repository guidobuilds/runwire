import { describe, expect, test } from 'bun:test';
import { type ActivityRow, measureActivity } from './active-time';

const MINUTE = 60_000;

function step(minute: number, tool?: Partial<ActivityRow>): ActivityRow {
  return {
    at: new Date(Date.UTC(2026, 0, 1) + minute * MINUTE).toISOString(),
    kind: tool ? 'tool' : 'call',
    tool_category: null,
    tool_name: null,
    duration_ms: null,
    ...tool,
  };
}

describe('measureActivity', () => {
  test('counts gaps of five minutes or less', () => {
    expect(measureActivity([step(0), step(5), step(30), step(31)])).toEqual({
      activeMs: 6 * MINUTE,
      elapsedMs: 31 * MINUTE,
    });
  });

  test('a running tool covers its gap, up to an hour', () => {
    const build = { tool_name: 'bash', tool_category: 'exec' };
    expect(
      measureActivity([step(0, { ...build, duration_ms: 20 * MINUTE }), step(22)]).activeMs,
    ).toBe(22 * MINUTE);
    expect(
      measureActivity([step(0, { ...build, duration_ms: 300 * MINUTE }), step(300)]).activeMs,
    ).toBe(60 * MINUTE);
  });

  test('tools that wait for the user are a pause', () => {
    for (const tool of [
      { tool_name: 'ask_user_choice', tool_category: 'other' },
      { tool_name: 'AskUserQuestion', tool_category: 'plan' },
    ]) {
      expect(
        measureActivity([step(0, { ...tool, duration_ms: 20 * MINUTE }), step(20)]).activeMs,
      ).toBe(0);
    }
  });

  test('overlapping agents are not counted twice', () => {
    const agent = { tool_name: 'Agent', tool_category: 'agent', duration_ms: 10 * MINUTE };
    expect(measureActivity([step(0, agent), step(1, agent), step(3), step(11)]).activeMs).toBe(
      11 * MINUTE,
    );
  });

  test('nothing timed is unknown', () => {
    expect(measureActivity([{ ...step(0), at: null }])).toEqual({
      activeMs: null,
      elapsedMs: null,
    });
  });
});
