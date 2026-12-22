import type { ApiSessionDetail, ApiSessionSummary, ApiTokenTotals } from '@runwire/core';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { formatDateTime } from './format';
import { Header } from './header';
import { renderInRouter, serveContext } from './test-render';

const DAY_MS = 24 * 60 * 60 * 1000;

function pastIso(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY_MS - 60_000).toISOString();
}

function renderHeader(session: ApiSessionDetail) {
  return renderInRouter(<Header session={session} />);
}

function tokens(output: number): ApiTokenTotals {
  return { uncachedInput: 100, cachedInput: 20, cacheWrite: 5, output, reasoningOutput: 10 };
}

const baseSummary: ApiSessionSummary = {
  id: 'root-1',
  name: 'Refactor auth module',
  title: 'Refactor auth module',
  parentId: null,
  harness: { id: 'claude-code', displayName: 'Claude Code', adapterVersion: '1.0.0' },
  project: { key: 'runwire', name: 'Runwire' },
  depth: 0,
  relation: null,
  agentType: null,
  startedAt: '2026-09-01T10:00:00.000Z',
  endedAt: '2026-09-01T10:30:00.000Z',
  lastActivity: '2026-09-01T10:30:00.000Z',
  durationMs: 1_800_000,
  modelPrimary: 'claude-sonnet-5',
  modelsOwn: ['claude-sonnet-5'],
  modelsDescendants: [],
  tokensOwn: tokens(500),
  tokensInclusive: tokens(500),
  turnsOwn: 12,
  apiCallsOwn: 12,
  apiCallsInclusive: 12,
  toolCallsOwn: 5,
  toolCallsInclusive: 5,
  compactionsOwn: 0,
  compactionsInclusive: 0,
  costUsd: 0.42,
  childCount: 0,
  descendantCount: 0,
  subagentChildCount: 0,
  subagentDescendantCount: 0,
  launchedBy: null,
  launchedCount: 0,
};

function detail(overrides: Partial<ApiSessionDetail> = {}): ApiSessionDetail {
  return { ...baseSummary, parent: null, children: [], ...overrides };
}

describe('Header — privacy rule', () => {
  it('shows the title only when present and distinct from the name', async () => {
    await renderHeader(detail({ title: 'Distinct title' }));
    expect(screen.getByText('Distinct title')).toBeInTheDocument();
  });

  it('hides the title when it equals the name', async () => {
    await renderHeader(detail({ title: baseSummary.name }));
    expect(
      screen.queryByText(baseSummary.name, { selector: 'p, [data-slot=card-description]' }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText(baseSummary.name)).toHaveLength(1);
  });

  it('hides the title when it is null', async () => {
    await renderHeader(detail({ title: null }));
    expect(screen.getAllByText(baseSummary.name)).toHaveLength(1);
  });
});

describe('Header — project field', () => {
  it('shows the project name on the line and keeps the key as a hover hint', async () => {
    await renderHeader(detail({ project: { key: 'github.com/acme/widgets', name: 'widgets' } }));
    expect(screen.getByText('widgets')).toBeInTheDocument();
    expect(screen.queryByText(/github\.com\/acme\/widgets/)).not.toBeInTheDocument();
    expect(screen.getByText('widgets').closest('[data-slot="tooltip-trigger"]')).not.toBeNull();
  });

  it('reveals the key in a tooltip on hover', async () => {
    await renderHeader(detail({ project: { key: 'github.com/acme/widgets', name: 'widgets' } }));
    await userEvent.hover(screen.getByText('widgets'));
    await waitFor(() => {
      expect(screen.getByText('github.com/acme/widgets')).toBeInTheDocument();
    });
  });

  it('renders "no project" plainly when there is none', async () => {
    await renderHeader(detail({ project: null }));
    expect(screen.getByText('no project')).toBeInTheDocument();
    expect(screen.getByText('no project').closest('[data-slot="tooltip-trigger"]')).toBeNull();
  });
});

describe('Header — harness identity', () => {
  it('names the harness next to its icon', async () => {
    const { container } = await renderHeader(detail());
    expect(container.querySelector('img[data-harness-icon="claude-code"]')).not.toBeNull();
    expect(screen.getByText('Claude Code')).toBeInTheDocument();
  });
});

describe('Header — time', () => {
  it('puts active time before elapsed time', async () => {
    await renderHeader(detail());
    expect(await screen.findByText(/20m active/)).toHaveTextContent('20m active · 30m elapsed');
  });

  it('shows a dash when no call carried a timestamp', async () => {
    serveContext({ activeMs: null, elapsedMs: null });
    await renderHeader(detail());
    await waitFor(() => expect(screen.getByText('Time').parentElement).toHaveTextContent('Time—'));
  });
});

describe('Header — session navigation', () => {
  it('shows the path from the root for a subagent and names it by its type', async () => {
    serveContext({
      lineage: {
        ancestors: [
          { id: 'root-0', name: 'Root session', agentType: null },
          { id: 'root-0/mid', name: 'Middle session', agentType: 'worker' },
        ],
        launchedBy: null,
        outputShare: null,
        notFromCacheShare: null,
      },
    });
    await renderHeader(detail({ title: null, name: 'runwire', agentType: 'forge-worker' }));
    const path = await screen.findByRole('navigation', { name: 'Parent sessions' });
    expect(
      within(path)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/sessions/root-0', `/sessions/${encodeURIComponent('root-0/mid')}`]);
    expect(screen.getByRole('heading', { name: 'Forge Worker' })).toBeInTheDocument();
  });

  it('shows no path for a root session', async () => {
    await renderHeader(detail());
    await screen.findByText(/20m active/);
    expect(screen.queryByRole('navigation', { name: 'Parent sessions' })).toBeNull();
  });
});

describe('Header — relative start date', () => {
  it('renders Started relative to now by default', async () => {
    await renderHeader(detail({ startedAt: pastIso(3) }));
    expect(screen.getByRole('button', { name: '3d ago' })).toBeInTheDocument();
  });

  it('reveals the absolute date on hover and restores relative on unhover', async () => {
    const startedAt = pastIso(3);
    await renderHeader(detail({ startedAt }));
    const button = screen.getByRole('button', { name: '3d ago' });

    await userEvent.hover(button);
    await waitFor(() => expect(button).toHaveTextContent(formatDateTime(startedAt)));

    await userEvent.unhover(button);
    await waitFor(() => expect(button).toHaveTextContent('3d ago'));
  });
});
