import type { ContextMetrics } from '@runwire/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import type { ReactElement } from 'react';
import type { SessionProfileContext, SessionProfileSignals } from '@/lib/api/session-profile';
import { server } from '@/mocks/node';
import { mockProfileContextTree, mockProfileSignalsTree } from '@/mocks/session-profile';

export async function renderInRouter(element: ReactElement) {
  const root = createRootRoute({ component: Outlet });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ['/'] }),
    routeTree: root.addChildren([
      createRoute({ component: () => element, getParentRoute: () => root, path: '/' }),
      createRoute({ getParentRoute: () => root, path: '/sessions/$id' }),
    ]),
  });
  await router.load();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

export function treeMetrics(overrides: Partial<ContextMetrics> = {}): ContextMetrics {
  return { ...mockProfileContextTree.tree.metrics, ...overrides };
}

export const UNREPORTED_PROMPT = {
  observedCalls: 0,
  promptInput: null,
  avgPromptInput: null,
  p95PromptInput: null,
  peakPromptInput: null,
  cacheReadShare: null,
  uncachedInput: null,
  cachedInput: null,
  cacheWrite: null,
} satisfies Partial<ContextMetrics>;

export function serveContext(overrides: Partial<SessionProfileContext>) {
  server.use(
    http.get('/api/sessions/:id/profile/context', () =>
      HttpResponse.json({ ...mockProfileContextTree, ...overrides }),
    ),
  );
}

export function serveSignals(overrides: Partial<SessionProfileSignals>) {
  server.use(
    http.get('/api/sessions/:id/profile/signals', () =>
      HttpResponse.json({ ...mockProfileSignalsTree, ...overrides }),
    ),
  );
}
