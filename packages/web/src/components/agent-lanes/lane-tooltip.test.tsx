import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LaneTooltip } from './lane-tooltip';
import { lanesModel } from './test-lanes';

const model = lanesModel([
  {
    id: 'private-session-id',
    calls: [
      { minute: 0, promptInput: 40_000, cachedInput: 38_000, output: 500 },
      {
        minute: 30,
        promptInput: 50_000,
        cachedInput: 5_000,
        cacheWrite: 45_000,
        output: 2_000,
        kind: 'agent',
        spawns: ['child'],
        failed: 1,
        tools: 2,
        cacheBreak: { rereadTokens: 35_000, pauseMs: 1_800_000, modelChanged: true },
        events: [
          { kind: 'model-change', from: 'claude-haiku-5', to: 'claude-opus-5' },
          {
            kind: 'compaction',
            trigger: 'auto',
            preTokens: 180_000,
            postTokens: 50_000,
            after: true,
          },
        ],
      },
      { minute: 60, promptInput: null, output: null, model: 2 },
    ],
  },
  {
    id: 'child',
    parentId: 'private-session-id',
    agentType: 'namespace:worker',
    calls: [{ minute: 31 }, { minute: 32 }],
  },
]);

function show(column: number, options: { agentId?: string; endColumn?: number } = {}) {
  const view = render(
    <LaneTooltip model={model} agentId="private-session-id" column={column} {...options} />,
  );
  return { ...view, tooltip: screen.queryByRole('tooltip') };
}

describe('LaneTooltip', () => {
  it('states what happened first, then where the prompt came from', () => {
    const { tooltip } = show(1);
    expect(tooltip).toHaveTextContent('Subagent ×2');
    expect(tooltip).toHaveTextContent('#2');
    expect(tooltip).toHaveTextContent('Cache break: re-read 35k');
    expect(tooltip).toHaveTextContent('Cached input fell from 38k to 5k.');
    expect(tooltip).toHaveTextContent('After a 30m pause, model changed.');
    expect(tooltip).toHaveTextContent('1 of 2 tool calls failed');
    expect(tooltip).toHaveTextContent('Launched worker');
    expect(tooltip).toHaveTextContent('Model changed: claude-haiku-5 → claude-opus-5');
    expect(tooltip).toHaveTextContent('Compacted automatically: 180k → 50k');
    expect(tooltip).toHaveTextContent('From cache5k 10.0%');
    expect(tooltip).toHaveTextContent('Re-read35k');
    expect(tooltip).toHaveTextContent('New10k');
    expect(tooltip).toHaveTextContent('Output2k');
    expect(tooltip).toHaveTextContent('Context used25.0% of 200k');
    expect(tooltip).not.toHaveTextContent('private-session-id');
  });

  it('is read-only and never captures the pointer', () => {
    const { tooltip } = show(1);
    expect(tooltip).toHaveClass('pointer-events-none');
    expect(within(tooltip as HTMLElement).queryByRole('button')).toBeNull();
  });

  it('says what a call did not report instead of showing zeros', () => {
    const { tooltip } = show(4);
    expect(tooltip).toHaveTextContent('PromptNot reported');
    expect(tooltip).toHaveTextContent('OutputNot reported');
    expect(tooltip).not.toHaveTextContent('From cache');
  });

  it('says that a large input on a kept cache is new', () => {
    const grown = lanesModel([
      {
        id: 'root',
        calls: [
          { minute: 0, promptInput: 40_000 },
          { minute: 1, promptInput: 90_000, cachedInput: 40_000 },
        ],
      },
    ]);
    render(<LaneTooltip model={grown} agentId="root" column={1} />);
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'The cache was kept, so this input is new.',
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent('Not from cache50k');
  });

  it('sums a group of calls and counts what is notable in it', () => {
    const { tooltip } = show(0, { endColumn: 4 });
    expect(tooltip).toHaveTextContent('3 calls');
    expect(tooltip).toHaveTextContent('#1–5');
    expect(tooltip).toHaveTextContent('1 cache break in this column');
    expect(tooltip).toHaveTextContent('1 failed tool call in this column');
    expect(tooltip).toHaveTextContent('1 subagent launch in this column');
    expect(tooltip).toHaveTextContent('Exec 2, Subagent 1');
    expect(tooltip).toHaveTextContent('Peak context25.0%');
    expect(tooltip).toHaveTextContent('2 models · Zoom in to separate the calls');
  });

  it('explains why a lane has no call at that point', () => {
    expect(show(2).tooltip).toHaveTextContent('Waiting');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Running1 subagent');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Calls meanwhile2');
  });

  it('renders nothing before the first call or for an unknown agent', () => {
    expect(show(0, { agentId: 'child' }).tooltip).toBeNull();
    expect(show(0, { agentId: 'missing' }).tooltip).toBeNull();
  });
});
