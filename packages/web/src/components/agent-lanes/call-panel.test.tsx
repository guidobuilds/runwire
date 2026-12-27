import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CallPanel } from './call-panel';
import type { LaneColumn } from './model';
import { lanesModel } from './test-lanes';

const model = lanesModel([
  {
    id: 'root',
    calls: [
      { minute: 0, promptInput: 40_000, output: 500 },
      {
        minute: 3,
        promptInput: 50_000,
        cachedInput: 5_000,
        output: 2_000,
        reasoningOutput: 300,
        cacheBreak: { rereadTokens: 35_000, pauseMs: 180_000, modelChanged: false },
      },
      { minute: 4, promptInput: null, output: null, model: 2 },
    ],
  },
  { id: 'child', parentId: 'root', agentType: 'worker', calls: [{ minute: 5, cacheWrite: 10 }] },
]);

function call(index: number): LaneColumn {
  const found = model.cols[index];
  if (!found) throw new Error('missing call');
  return found;
}

function show(index: number) {
  const handlers = { onSelect: vi.fn(), onOpenNode: vi.fn(), onClose: vi.fn() };
  render(<CallPanel model={model} call={call(index)} {...handlers} />);
  return { ...handlers, panel: screen.getByRole('complementary', { name: 'Call details' }) };
}

it('explains a cache break and lists every token field', () => {
  const { panel } = show(1);
  expect(panel).toHaveTextContent('Cache break: re-read 35k');
  expect(panel).toHaveTextContent('No long pause, same model.');
  expect(panel).toHaveTextContent('Re-read35k');
  expect(panel).toHaveTextContent('New10k');
  expect(panel).toHaveTextContent('TierHigh');
  expect(panel).toHaveTextContent('Prompt50k');
  expect(panel).toHaveTextContent('From cache5k 10.0%');
  expect(panel).toHaveTextContent('Uncached45k');
  expect(panel).toHaveTextContent('Output2k');
  expect(panel).toHaveTextContent('of which reasoning300');
  expect(panel).toHaveTextContent('Cache writeNot reported');
});

it('moves between the calls of the same agent and closes', async () => {
  const user = userEvent.setup();
  const { onSelect, onClose } = show(1);
  await user.click(screen.getByRole('button', { name: 'Previous call' }));
  await user.click(screen.getByRole('button', { name: 'Next call' }));
  await user.click(screen.getByRole('button', { name: 'Close call details' }));
  expect(onSelect.mock.calls.map(([selected]) => selected.index)).toEqual([0, 2]);
  expect(onClose).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Open subagent profile' })).toBeNull();
});

it('states missing data as not reported and disables the end of the lane', () => {
  const { panel } = show(2);
  expect(panel).toHaveTextContent('PromptNot reported');
  expect(panel).toHaveTextContent('OutputNot reported');
  expect(panel).toHaveTextContent('Context usedWindow unknown');
  expect(screen.getByRole('button', { name: 'Next call' })).toBeDisabled();
});

it('opens the profile of a subagent call', async () => {
  const { onOpenNode } = show(3);
  await userEvent.click(screen.getByRole('button', { name: 'Open subagent profile' }));
  expect(onOpenNode).toHaveBeenCalledWith('child');
});
