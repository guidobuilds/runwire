import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { lanesModel } from '@/components/agent-lanes/test-lanes';
import { server } from '@/mocks/node';
import { mockProfileContextTree, PROFILE_ROOT_ID } from '@/mocks/session-profile';
import { Summary, summaryNotes } from './summary';
import {
  renderInRouter,
  serveContext,
  serveSignals,
  treeMetrics,
  UNREPORTED_PROMPT,
} from './test-render';

function show(laneModel: Parameters<typeof Summary>[0]['laneModel'] = null) {
  return renderInRouter(<Summary laneModel={laneModel} sessionId={PROFILE_ROOT_ID} />);
}

function cells(row: HTMLElement): string[] {
  return within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent ?? '');
}

describe('Summary', () => {
  it('leads with the tree hit rate and splits it into own and subagent rows', async () => {
    await show();
    await screen.findByRole('heading', { name: 'Cache hit rate' });
    expect(cells(screen.getByRole('row', { name: /^Total/ }))).toEqual([
      '30.0%',
      '6.3k',
      '900',
      '225',
      '9',
      '≥ $0.42',
    ]);
    expect(cells(screen.getByRole('row', { name: /^This session/ }))).toEqual([
      '25.0%',
      '3k',
      '400',
      '100',
      '4',
      '$0.30',
    ]);
    expect(cells(screen.getByRole('row', { name: /^2 subagents/ }))).toEqual([
      '34.0%',
      '3.3k',
      '500',
      '125',
      '5',
      '≥ $0.12',
    ]);
    expect(screen.getByText(/Cost is a minimum: 2 of 3 sessions report it/)).toBeInTheDocument();
  });

  it('shows one row and no cost note for a session without subagents', async () => {
    serveContext({
      descendants: [],
      tree: {
        metrics: treeMetrics(),
        cost: { costUsd: null, reportedSessions: 0, totalSessions: 1 },
      },
    });
    await show();
    const total = await screen.findByRole('row', { name: /^Total/ });
    expect(cells(total).at(-1)).toBe('—');
    expect(screen.queryByRole('row', { name: /^This session/ })).toBeNull();
    expect(screen.queryByText(/Cost is a minimum/)).toBeNull();
  });

  it('never turns unreported prompt tokens into zeros', async () => {
    serveContext({
      tree: { ...mockProfileContextTree.tree, metrics: treeMetrics(UNREPORTED_PROMPT) },
    });
    await show();
    expect(await screen.findByText('Prompt tokens not reported')).toBeInTheDocument();
    expect(screen.getAllByText('Not reported')).toHaveLength(3);
    expect(screen.getByText('No call reported its prompt tokens.')).toBeInTheDocument();
    expect(cells(screen.getByRole('row', { name: /^Total/ })).slice(0, 2)).toEqual(['—', '—']);
  });

  it('places the largest prompt in its context window when it is known', async () => {
    const calls = [
      { minute: 0, promptInput: 500 },
      { minute: 1, promptInput: 2000 },
    ];
    const known = await show(lanesModel([{ id: 'root', calls }]));
    expect(await screen.findByText('2k (1% of 200k window)')).toBeInTheDocument();
    known.unmount();
    await show(lanesModel([{ id: 'root', calls: calls.map((call) => ({ ...call, model: 2 })) }]));
    expect(await screen.findByText('2k (window unknown)')).toBeInTheDocument();
  });

  it('isolates a failure and retries', async () => {
    let calls = 0;
    server.use(
      http.get('/api/sessions/:id/profile/context', () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ error: 'boom' }, { status: 500 })
          : HttpResponse.json(mockProfileContextTree);
      }),
    );
    await show();
    expect(await screen.findByRole('alert')).toHaveTextContent('The summary could not be loaded');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Cache hit rate' });
  });

  it('states the weight of cache breaks next to the hit rate', async () => {
    serveSignals({
      cacheBreaks: [
        { sessionId: 'a', seq: 1, rereadTokens: 1500, pauseMs: null, modelChanged: false },
        { sessionId: 'a', seq: 5, rereadTokens: 500, pauseMs: null, modelChanged: false },
      ],
    });
    await show();
    await waitFor(() =>
      expect(
        screen.getByText(
          '2 cache breaks re-read 2k tokens, against 6.3k that did not come from cache.',
        ),
      ).toBeInTheDocument(),
    );
  });
});

describe('summaryNotes', () => {
  it('says nothing when there is nothing to explain', () => {
    expect(summaryNotes(treeMetrics(), [])).toEqual([]);
  });

  it('discloses partial reporting, missing cache and cold starts', () => {
    expect(
      summaryNotes(treeMetrics({ calls: 5, observedCalls: 2, cachedInput: null }), []),
    ).toEqual([
      'Based on 2 of 5 calls; the rest did not report prompt tokens.',
      'No cached input recorded.',
      'The first call always starts cold, so short sessions read lower than long ones.',
    ]);
  });

  it('drops the comparison when re-reads exceed what the prompts add up to', () => {
    expect(summaryNotes(treeMetrics({ promptInput: 10_000, cachedInput: 9_900 }), [5_000])).toEqual(
      ['One cache break re-read 5k tokens.'],
    );
  });
});
