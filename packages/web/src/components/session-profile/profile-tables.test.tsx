import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  mockProfileContextTree,
  PROFILE_CHILD_ID,
  PROFILE_GRANDCHILD_ID,
  PROFILE_ROOT_ID,
} from '@/mocks/session-profile';
import { LineageStrip } from './lineage-strip';
import { ModelsTable } from './models-table';
import { SubagentsTable } from './subagents-table';
import { renderInRouter, serveContext } from './test-render';

function rowText(name: RegExp): (string | null)[] {
  return within(screen.getByRole('row', { name }))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);
}

describe('ModelsTable', () => {
  it('says who used each model and keeps unreported input apart from zero', async () => {
    await renderInRouter(<ModelsTable laneModel={null} sessionId={PROFILE_ROOT_ID} />);
    await screen.findByRole('heading', { name: 'Models' });
    expect(rowText(/claude-sonnet-5/)).toEqual([
      'claude-sonnet-5',
      'This session, 1 subagent',
      '4',
      '4k',
      '25.0%',
      '1k',
      '71.4%',
    ]);
    expect(rowText(/claude-opus-4/)).toEqual([
      'claude-opus-4',
      '2 subagents',
      '3',
      'Not reported',
      'Not reported',
      '400',
      '28.6%',
    ]);
  });
});

describe('SubagentsTable', () => {
  it('links every subagent, using lane labels when there are any', async () => {
    await renderInRouter(
      <SubagentsTable
        descendants={mockProfileContextTree.descendants}
        labels={new Map([[PROFILE_CHILD_ID, 'worker #1']])}
      />,
    );
    expect(rowText(/worker #1/)).toEqual([
      'worker #1',
      'claude-sonnet-5',
      '10m',
      '3',
      '20.0%',
      '2.4k',
      '300',
      '2k',
      '$0.12',
    ]);
    expect(rowText(/grand/)).toEqual([
      'grand',
      '—',
      '<1m',
      '2',
      'Not reported',
      'Not reported',
      '200',
      'Not reported',
      'Not reported',
    ]);
    expect(screen.getByRole('link', { name: 'grand' })).toHaveAttribute(
      'href',
      `/sessions/${encodeURIComponent(PROFILE_GRANDCHILD_ID)}`,
    );
  });
});

describe('LineageStrip', () => {
  const ancestors = [{ id: 'root', name: 'Refactor auth', agentType: null }];

  it('links back to the launching call and weighs the subagent in the tree', async () => {
    serveContext({
      lineage: {
        ancestors,
        launchedBy: { sessionId: 'root', seq: 42, at: '2026-09-01T10:05:00.000Z' },
        outputShare: 0.25,
        notFromCacheShare: null,
      },
    });
    await renderInRouter(<LineageStrip sessionId={PROFILE_CHILD_ID} />);
    const strip = await screen.findByRole('region', { name: 'Place in the parent session' });
    expect(strip).toHaveTextContent(/Launched by Refactor auth at \d{2}:05:00/);
    expect(strip).toHaveTextContent('Share of the tree’s output 25.0%');
    expect(strip).toHaveTextContent('Share of tokens not from cache —');
    expect(screen.getByRole('link', { name: 'Show in parent execution' })).toHaveAttribute(
      'href',
      '/sessions/root?call=42',
    );
  });

  it('admits when the launching call is unknown', async () => {
    serveContext({
      lineage: { ancestors, launchedBy: null, outputShare: 0.1, notFromCacheShare: 0.1 },
    });
    await renderInRouter(<LineageStrip sessionId={PROFILE_CHILD_ID} />);
    expect(await screen.findByText('The launching call was not recorded')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
