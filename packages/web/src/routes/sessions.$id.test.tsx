import type { ApiSessionDetail, LanesResponse } from '@runwire/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import tree3 from '@/components/agent-lanes/fixtures/tree3.json';
import { buildModel } from '@/components/agent-lanes/model';
import { lanesResponse } from '@/components/agent-lanes/test-lanes';
import { mockChildSummary, mockSessionDetail } from '@/mocks/handlers';
import { server } from '@/mocks/node';
import { mockProfileContextTree } from '@/mocks/session-profile';
import { routeTree } from '@/routeTree.gen';

function renderAt(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({ routeTree, history });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, router, history };
}

function captureProfileRequests(): URL[] {
  const requests: URL[] = [];
  for (const endpoint of ['lanes', 'signals', 'context', 'models', 'timeline', 'events'] as const) {
    server.use(
      http.get(`/api/sessions/:id/profile/${endpoint}`, ({ request }) => {
        requests.push(new URL(request.url));
        return undefined;
      }),
    );
  }
  return requests;
}

const SLASH_ID = 'claude-code:sess-1/child-x';
const slashSessionDetail: ApiSessionDetail = {
  ...mockSessionDetail,
  children: [],
  id: SLASH_ID,
  name: 'Slash Agent',
};

async function pageReady() {
  await screen.findByRole('heading', { name: 'Cache hit rate' });
  await screen.findByRole('list', { name: 'Signals' });
  await screen.findByRole('heading', { name: 'Models' });
  await screen.findByRole('button', { name: 'Layers' });
}

async function openTab(name: string) {
  await userEvent.click(await screen.findByRole('tab', { name }));
}

afterEach(() => vi.restoreAllMocks());

describe('/sessions/$id route (session profile)', () => {
  it('orders the page from summary to detail', async () => {
    renderAt(`/sessions/${mockSessionDetail.id}`);
    await pageReady();
    const text = document.body.textContent ?? '';
    const positions = [
      mockSessionDetail.name,
      'Cache hit rate',
      'Cache break',
      'Execution',
      'Used by',
      'Tokens over time',
    ].map((marker) => text.indexOf(marker));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((x, y) => x - y));
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Subagents',
      'Tokens over time',
      'Events',
    ]);
  });

  it('requests tab data only when its tab opens, with the default field and pagination', async () => {
    const requests = captureProfileRequests();
    renderAt(`/sessions/${mockSessionDetail.id}`);

    await pageReady();
    expect(requests.some((url) => /timeline|events/.test(url.pathname))).toBe(false);
    await openTab('Tokens over time');
    await openTab('Events');
    await screen.findByRole('button', { name: 'Event kind' });

    const timelineReq = requests.find((url) => url.pathname.endsWith('/profile/timeline'));
    expect(timelineReq?.searchParams.get('field')).toBe('output');

    const mergedReqs = requests.filter((url) => url.pathname.endsWith('/profile/events'));
    const tableReq = mergedReqs.find((url) => url.searchParams.get('limit') === '10');
    expect(tableReq?.searchParams.get('sort')).toBe('time');
    expect(tableReq?.searchParams.get('dir')).toBe('asc');
    expect(tableReq?.searchParams.get('filter')).toBeNull();
    expect(tableReq?.searchParams.get('offset')).toBe('0');
  });

  it('changing the token field leaves the URL stable and re-fetches only timeline', async () => {
    const user = userEvent.setup();
    const requests = captureProfileRequests();
    const { router } = renderAt(`/sessions/${mockSessionDetail.id}`);
    await pageReady();
    await openTab('Tokens over time');
    await screen.findByRole('combobox', { name: 'Token field' });
    const before = router.state.location.href;
    const countBefore = requests.length;

    await user.click(screen.getByRole('combobox', { name: 'Token field' }));
    await user.click(await screen.findByRole('option', { name: 'Cached input' }));

    await waitFor(() => {
      expect(
        requests
          .slice(countBefore)
          .some(
            (url) =>
              url.pathname.endsWith('/profile/timeline') &&
              url.searchParams.get('field') === 'cachedInput',
          ),
      ).toBe(true);
    });
    expect(router.state.location.href).toBe(before);
    expect(
      requests.slice(countBefore).filter((url) => !url.pathname.endsWith('/profile/timeline')),
    ).toEqual([]);
  });

  it('paginates the events table to offset=10', async () => {
    server.use(
      http.get('/api/sessions/:id/profile/events', ({ request }) => {
        const url = new URL(request.url);
        const limit = Number(url.searchParams.get('limit') ?? '50');
        const offset = Number(url.searchParams.get('offset') ?? '0');
        return HttpResponse.json({
          excludedNullAtCount: 0,
          sort: url.searchParams.get('sort') ?? 'time',
          dir: url.searchParams.get('dir') === 'desc' ? 'desc' : 'asc',
          items: [],
          limit,
          offset,
          scope: 'tree',
          sessionId: mockSessionDetail.id,
          total: 120,
          view: 'merged',
        });
      }),
    );
    const requests = captureProfileRequests();
    renderAt(`/sessions/${mockSessionDetail.id}`);

    await openTab('Events');
    await screen.findByRole('button', { name: 'Go to next page' });
    fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }));

    await waitFor(() => {
      const mergedReqs = requests.filter((url) => url.pathname.endsWith('/profile/events'));
      expect(mergedReqs.some((url) => url.searchParams.get('offset') === '10')).toBe(true);
    });
  });

  it('changing the events kind filter leaves the URL stable and re-fetches only events', async () => {
    const user = userEvent.setup();
    const requests = captureProfileRequests();
    const { router, history } = renderAt(`/sessions/${mockSessionDetail.id}?page=3`);
    await pageReady();
    await openTab('Events');
    await screen.findByRole('button', { name: 'Event kind' });
    const hrefBefore = router.state.location.href;
    const lengthBefore = history.length;
    const countBefore = requests.length;

    await user.click(screen.getByRole('button', { name: 'Event kind' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Tool' }));

    await waitFor(() => {
      expect(
        requests
          .slice(countBefore)
          .some(
            (url) =>
              url.pathname.endsWith('/profile/events') &&
              url.searchParams.get('kind') === 'tool' &&
              url.searchParams.get('offset') === '0',
          ),
      ).toBe(true);
    });
    expect(router.state.location.href).toBe(hrefBefore);
    expect(history.length).toBe(lengthBefore);
    expect(
      requests.slice(countBefore).filter((url) => !url.pathname.endsWith('/profile/events')),
    ).toEqual([]);
  });

  it('Refresh re-fetches every visible view', async () => {
    const requests = captureProfileRequests();
    renderAt(`/sessions/${mockSessionDetail.id}`);
    await pageReady();
    await openTab('Tokens over time');
    await screen.findByRole('combobox', { name: 'Token field' });

    const countBefore = requests.length;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      const newViews = new Set(
        requests.slice(countBefore).map((url) => url.pathname.split('/').at(-1)),
      );
      expect(newViews).toEqual(new Set(['lanes', 'signals', 'context', 'models', 'timeline']));
    });
  });

  it('collapses from the label column and opens a pinned subagent with search reset', async () => {
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const originalWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    )?.get;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.style.contain === 'inline-size'
        ? new DOMRect(0, 0, 900, 448)
        : originalRect.call(this);
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.style.contain === 'inline-size' ? 900 : (originalWidth?.call(this) ?? 0);
    });
    const user = userEvent.setup();
    const child = tree3.agents[1];
    if (!child) throw new Error('fixture needs a child');
    const ids = new Map([
      ['main', mockSessionDetail.id],
      [child.id, mockChildSummary.id],
    ]);
    server.use(
      http.get('/api/sessions/:id/profile/lanes', () =>
        HttpResponse.json({
          ...tree3,
          sessionId: mockSessionDetail.id,
          agents: tree3.agents.map((agent) => ({
            ...agent,
            id: ids.get(agent.id) ?? agent.id,
            parentId: agent.parentId === null ? null : (ids.get(agent.parentId) ?? agent.parentId),
          })),
        }),
      ),
    );
    const { router } = renderAt(`/sessions/${mockSessionDetail.id}?field=cachedInput&page=2`);
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    await user.click(screen.getByRole('button', { name: 'Collapse main' }));
    expect(screen.getByRole('button', { name: 'Expand main' })).toHaveTextContent(
      `+${tree3.agents.length - 1} hidden`,
    );
    await user.click(screen.getByRole('button', { name: 'Expand main' }));
    const model = buildModel(tree3 as LanesResponse);
    const first = model.byId.get(child.id)?.cols[0];
    if (!first) throw new Error('fixture needs a child call');
    const point = {
      clientX: 176 + ((first.index + 0.5) / model.callCount) * 712,
      clientY: (model.turns.length ? 26 : 0) + 26 + 38 + 19,
    };
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    fireEvent.click(canvas, point);
    await user.click(await screen.findByRole('button', { name: 'Open subagent profile' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/sessions/${mockChildSummary.id}`);
    });
    expect(router.state.location.search).toEqual({});
  });

  it('explains a missing session and looks again after a scan', async () => {
    let imported = false;
    server.use(
      http.get('/api/sessions/:id', () =>
        imported
          ? HttpResponse.json({ session: mockSessionDetail })
          : HttpResponse.json({ error: 'session not found' }, { status: 404 }),
      ),
    );
    renderAt('/sessions/does-not-exist');
    expect(await screen.findByRole('heading', { name: 'Session not found' })).toBeInTheDocument();
    expect(screen.queryByText('Cache hit rate')).not.toBeInTheDocument();
    imported = true;
    await userEvent.click(screen.getByRole('button', { name: 'Scan for sessions' }));
    expect(
      await screen.findByRole('heading', { name: mockSessionDetail.name }),
    ).toBeInTheDocument();
  });

  it('replaces the panels with an explanation when no model was called', async () => {
    const { tree } = mockProfileContextTree;
    server.use(
      http.get('/api/sessions/:id/profile/context', () =>
        HttpResponse.json({
          ...mockProfileContextTree,
          tree: { ...tree, metrics: { ...tree.metrics, calls: 0, observedCalls: 0 } },
          descendants: [],
        }),
      ),
    );
    renderAt(`/sessions/${mockSessionDetail.id}`);
    expect(
      await screen.findByRole('heading', { name: 'No model calls in this session' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Cache hit rate')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('pins the call named in the URL', async () => {
    server.use(
      http.get('/api/sessions/:id/profile/lanes', () =>
        HttpResponse.json(
          lanesResponse([
            {
              id: mockSessionDetail.id,
              calls: [
                { minute: 0, seq: 3 },
                { minute: 1, seq: 8 },
              ],
            },
          ]),
        ),
      ),
    );
    renderAt(`/sessions/${mockSessionDetail.id}?call=8`);
    expect(await screen.findByRole('complementary', { name: 'Call details' })).toHaveTextContent(
      '#2',
    );
  });

  it('round-trips a session id containing a literal slash', async () => {
    server.use(
      http.get('/api/sessions/:id', ({ params }) => {
        if (params.id !== SLASH_ID) {
          return HttpResponse.json({ error: 'session not found' }, { status: 404 });
        }
        return HttpResponse.json({ session: slashSessionDetail });
      }),
    );

    const { router } = renderAt(`/sessions/${encodeURIComponent(SLASH_ID)}`);

    expect(await screen.findByRole('heading', { name: 'Slash Agent' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/sessions/${encodeURIComponent(SLASH_ID)}`);
  });

  it('drops the Subagents tab when the tree has a single session', async () => {
    server.use(
      http.get('/api/sessions/:id/profile/context', () =>
        HttpResponse.json({ ...mockProfileContextTree, descendants: [] }),
      ),
    );
    renderAt(`/sessions/${mockSessionDetail.id}`);
    await pageReady();
    expect(screen.queryByRole('tab', { name: 'Subagents' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tokens over time' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });
});
