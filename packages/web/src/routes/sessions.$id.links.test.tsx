import type { ApiLauncher, ApiPeerActivity } from '@runwire/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { treeMetrics } from '@/components/session-profile/test-render';
import { mockSessionDetail } from '@/mocks/handlers';
import { server } from '@/mocks/node';
import { mockProfileContextTree, mockProfileLinksEmpty } from '@/mocks/session-profile';
import { routeTree } from '@/routeTree.gen';

const AT = '2026-09-01T10:00:00.000Z';
const HARNESS = { id: 'pi', displayName: 'Pi' };

const launcher: ApiLauncher = {
  id: 'lead',
  name: 'Lead session',
  harness: HARNESS,
  startedAt: AT,
  source: 'orca',
  at: AT,
  stepSeq: 0,
};

function peers(count: number): ApiPeerActivity[] {
  return Array.from({ length: count }, (_, index) => ({
    peer: { id: `peer-${index}`, name: `Peer ${index}`, harness: HARNESS, startedAt: AT },
    count: 1,
    firstAt: AT,
    lastAt: AT,
  }));
}

function serveLinks(body: (limit: number) => Partial<typeof mockProfileLinksEmpty>) {
  server.use(
    http.get('/api/sessions/:id/profile/links', ({ request }) => {
      const limit = Number(new URL(request.url).searchParams.get('limit') ?? '50');
      return HttpResponse.json({ ...mockProfileLinksEmpty, ...body(limit) });
    }),
  );
}

function serveSession(launchedBy: ApiLauncher | null) {
  server.use(
    http.get('/api/sessions/:id', () =>
      HttpResponse.json({
        session: { ...mockSessionDetail, launchedBy },
      }),
    ),
  );
}

function renderProfile() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const history = createMemoryHistory({ initialEntries: [`/sessions/${mockSessionDetail.id}`] });
  const router = createRouter({ routeTree, history });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const launchRegion = () => screen.findByRole('region', { name: 'Session that launched this one' });

describe('session profile links', () => {
  it('shows the native parent and the launcher together', async () => {
    serveSession(launcher);
    serveLinks(() => ({ launchedBy: launcher }));
    server.use(
      http.get('/api/sessions/:id/profile/context', () =>
        HttpResponse.json({
          ...mockProfileContextTree,
          lineage: {
            ancestors: [{ id: 'parent', name: 'Native parent', agentType: null }],
            launchedBy: { sessionId: 'parent', seq: 4, at: AT },
            outputShare: 0.5,
            notFromCacheShare: 0.5,
          },
        }),
      ),
    );
    renderProfile();

    const region = await launchRegion();
    expect(
      await within(region).findByRole('link', { name: 'Show in its execution' }),
    ).toHaveAttribute('href', '/sessions/lead?call=0');
    expect(within(region).getByRole('link', { name: 'Lead session' })).toHaveAttribute(
      'href',
      '/sessions/lead',
    );
    expect(region).toHaveTextContent('(Pi)');
    expect(
      await screen.findByRole('link', { name: 'Show in parent execution' }),
    ).toBeInTheDocument();
  });

  it('omits the execution link when the launching step is unknown', async () => {
    serveSession(launcher);
    serveLinks(() => ({ launchedBy: { ...launcher, stepSeq: null } }));
    renderProfile();

    const region = await launchRegion();
    await within(region).findByText(/^at /);
    expect(within(region).queryByRole('link', { name: 'Show in its execution' })).toBeNull();
  });

  it('lists ten peers, then asks for a bigger limit to show all', async () => {
    const user = userEvent.setup();
    const limits: number[] = [];
    serveLinks((limit) => {
      limits.push(limit);
      return { launched: { total: 120, items: peers(Math.min(limit, 120)) } };
    });
    renderProfile();

    const table = await screen.findByRole('table', { name: 'Launched 120' });
    expect(within(table).getAllByRole('row')).toHaveLength(11);
    expect(screen.getByText(/not included in this session’s figures/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show all 120' }));

    expect(await within(table).findByRole('link', { name: 'Peer 119' })).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(121);
    expect(limits).toContain(120);
  });

  it('says how many are shown when the maximum is not enough', async () => {
    const user = userEvent.setup();
    serveLinks((limit) => ({ launched: { total: 600, items: peers(limit) } }));
    renderProfile();

    await user.click(await screen.findByRole('button', { name: 'Show all 600' }));

    expect(await screen.findByText('Showing 500 of 600.')).toBeInTheDocument();
  });

  it('separates the groups and counts sent and received messages', async () => {
    const [first] = peers(1);
    serveLinks(() => ({
      assigned: { total: 1, items: peers(1) },
      assignedBy: { total: 1, items: peers(1) },
      messages: {
        total: 1,
        items: first ? [{ peer: first.peer, sent: 2, received: 3, firstAt: AT, lastAt: AT }] : [],
      },
    }));
    renderProfile();

    expect(await screen.findByRole('table', { name: 'Assigned work to 1' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Received work from 1' })).toBeInTheDocument();
    const messages = screen.getByRole('table', { name: 'Messages 1' });
    expect(within(messages).getByRole('columnheader', { name: 'Sent' })).toBeInTheDocument();
    expect(within(messages).getByRole('cell', { name: '3' })).toBeInTheDocument();
  });

  it('shows nothing when there are no links', async () => {
    renderProfile();

    await screen.findByRole('heading', { name: 'Cache hit rate' });
    expect(screen.queryByRole('heading', { name: 'Related sessions' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Session that launched this one' }),
    ).not.toBeInTheDocument();
  });

  it('renders links for a session with no model calls', async () => {
    serveSession(launcher);
    serveLinks(() => ({ launchedBy: launcher, launched: { total: 1, items: peers(1) } }));
    server.use(
      http.get('/api/sessions/:id/profile/context', () =>
        HttpResponse.json({
          ...mockProfileContextTree,
          tree: { ...mockProfileContextTree.tree, metrics: treeMetrics({ calls: 0 }) },
        }),
      ),
    );
    renderProfile();

    expect(await screen.findByText('No model calls in this session')).toBeInTheDocument();
    expect(await launchRegion()).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Related sessions' })).toBeInTheDocument();
  });

  it('offers a retry when the links cannot be loaded', async () => {
    const user = userEvent.setup();
    serveSession(launcher);
    let failing = true;
    server.use(
      http.get('/api/sessions/:id/profile/links', () =>
        failing
          ? HttpResponse.json({ error: 'internal error' }, { status: 500 })
          : HttpResponse.json({
              ...mockProfileLinksEmpty,
              launched: { total: 1, items: peers(1) },
            }),
      ),
    );
    renderProfile();

    expect(await screen.findByText('Related sessions could not be loaded')).toBeInTheDocument();
    expect(await launchRegion()).toHaveTextContent('Lead session');
    failing = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Related sessions' })).toBeInTheDocument();
  });
});
