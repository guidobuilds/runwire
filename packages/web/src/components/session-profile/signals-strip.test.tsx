import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { expect, it, vi } from 'vitest';
import { lanesModel } from '@/components/agent-lanes/test-lanes';
import { server } from '@/mocks/node';
import { PROFILE_ROOT_ID } from '@/mocks/session-profile';
import { SignalsStrip } from './signals-strip';
import {
  renderInRouter,
  serveContext,
  serveSignals,
  treeMetrics,
  UNREPORTED_PROMPT,
} from './test-render';

const QUIET = {
  cacheBreaks: [],
  compactions: { auto: 0, manual: 0, unknown: 0 },
  modelChanges: 0,
  toolCalls: { total: 4, mcp: 0, failed: 0 },
};

async function show(laneModel: Parameters<typeof SignalsStrip>[0]['laneModel'] = null) {
  const onShowCall = vi.fn();
  await renderInRouter(
    <SignalsStrip laneModel={laneModel} onShowCall={onShowCall} sessionId={PROFILE_ROOT_ID} />,
  );
  const items = within(await screen.findByRole('list', { name: 'Signals' })).getAllByRole(
    'listitem',
  );
  return { onShowCall, items, texts: () => items.map((item) => item.textContent) };
}

it('keeps zeros visible, each with its reading', async () => {
  serveSignals(QUIET);
  const { texts } = await show(lanesModel([{ id: 'root', calls: [{ minute: 0 }] }]));
  await waitFor(() =>
    expect(texts()).toEqual([
      '0Cache breaksNo call lost its cache',
      '0CompactionsContext was never compacted',
      '0Failed callsEvery tool call succeeded',
      '0Model changesOne model throughout',
    ]),
  );
  expect(screen.queryByRole('button')).toBeNull();
});

it('explains each signal and jumps to the call behind it', async () => {
  serveSignals({
    cacheBreaks: [
      { sessionId: 'root', seq: 2, rereadTokens: 30_000, pauseMs: 9_000, modelChanged: false },
      { sessionId: 'root', seq: 30, rereadTokens: 90_000, pauseMs: 1_320_000, modelChanged: true },
    ],
    compactions: { auto: 1, manual: 0, unknown: 0 },
    modelChanges: 1,
    toolCalls: { total: 9, mcp: 0, failed: 4 },
  });
  const laneModel = lanesModel([
    {
      id: 'root',
      calls: [
        { minute: 0, seq: 1 },
        { minute: 1, seq: 2, failed: 3 },
        {
          minute: 30,
          seq: 30,
          events: [
            { kind: 'compaction', trigger: 'auto', preTokens: 180_000, postTokens: 20_000 },
            { kind: 'model-change', from: 'claude-haiku-5', to: 'claude-opus-5' },
          ],
        },
      ],
    },
    { id: 'child', parentId: 'root', agentType: 'worker', calls: [{ minute: 2, failed: 1 }] },
  ]);
  const { onShowCall, texts } = await show(laneModel);
  expect(texts()).toEqual([
    '2Cache breaksLargest re-read 90k, call 4, after a 22m pause, with a model change',
    '1CompactionCompacted automatically: 180k → 20k',
    '4Failed calls3 in main, 1 in worker',
    '1Model changeclaude-haiku-5 → claude-opus-5',
  ]);
  for (const button of screen.getAllByRole('button')) await userEvent.click(button);
  expect(onShowCall.mock.calls).toEqual([
    ['root', 30],
    ['root', 30],
    ['root', 2],
    ['root', 30],
  ]);
});

it('does not claim a clean cache when the harness did not report enough', async () => {
  serveSignals(QUIET);
  serveContext({
    tree: {
      metrics: treeMetrics({ cachedInput: null }),
      cost: { costUsd: null, reportedSessions: 0, totalSessions: 1 },
    },
  });
  const { items } = await show();
  await waitFor(() => expect(items[0]).toHaveTextContent('No cached input recorded'));
});

it('claims nothing about the cache when the summary is unavailable', async () => {
  serveSignals(QUIET);
  server.use(
    http.get('/api/sessions/:id/profile/context', () =>
      HttpResponse.json({ error: 'boom' }, { status: 500 }),
    ),
  );
  const { items } = await show();
  await waitFor(() => expect(items[0]).toHaveTextContent('None detected'));
  expect(screen.queryByText('No call lost its cache')).toBeNull();
});

it('discloses how many calls the cache check covers', async () => {
  serveSignals(QUIET);
  serveContext({
    tree: {
      metrics: treeMetrics({ ...UNREPORTED_PROMPT, calls: 5 }),
      cost: { costUsd: null, reportedSessions: 0, totalSessions: 1 },
    },
  });
  const { items } = await show();
  await waitFor(() => expect(items[0]).toHaveTextContent('Checked on 0 of 5 calls'));
});

it('offers a retry when signals fail', async () => {
  server.use(
    http.get('/api/sessions/:id/profile/signals', () =>
      HttpResponse.json({ error: 'boom' }, { status: 500 }),
    ),
  );
  await renderInRouter(
    <SignalsStrip laneModel={null} onShowCall={vi.fn()} sessionId={PROFILE_ROOT_ID} />,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Signals could not be loaded');
});
