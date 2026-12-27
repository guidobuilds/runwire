import type { LanesResponse } from '@runwire/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchSessionProfileLanes } from '@/lib/api/session-profile';
import { server } from '@/mocks/node';
import { AgentLanes, type FocusedCall } from './agent-lanes';
import { collectFindings } from './findings';
import nested from './fixtures/nested.json';
import short from './fixtures/short.json';
import { buildModel } from './model';
import { drawFrame } from './renderer/draw';
import { lanesResponse } from './test-lanes';

vi.mock('./renderer/draw', async (original) => ({
  ...(await original<typeof import('./renderer/draw')>()),
  drawFrame: vi.fn(),
}));

function mount(id = 'sess-1', focusedCall: FocusedCall | null = null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AgentLanes sessionId={id} focusedCall={focusedCall} onOpenNode={vi.fn()} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.style.contain === 'inline-size'
      ? new DOMRect(0, 0, 900, 448)
      : originalRect.call(this);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Agent Lanes', () => {
  it('provides theme-independent pan cursors and isolates the canvas from wrapper sizing', async () => {
    mount();
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    expect(canvas).toHaveClass('cursor-grab', 'active:cursor-grabbing', 'absolute');
    expect(canvas.parentElement).toHaveClass('min-w-0', 'w-full');
    expect(canvas.parentElement).toHaveStyle({ contain: 'inline-size' });
  });

  it('explains inline zoom only outside fullscreen and formats the accessible summary', async () => {
    const user = userEvent.setup();
    mount();
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    expect(canvas).toHaveAccessibleName(/1 agent,.*cache breaks/);
    expect(screen.getByText('Ctrl/⌘ + scroll to zoom · drag to pan')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enter fullscreen' }));
    expect(screen.queryByText('Ctrl/⌘ + scroll to zoom · drag to pan')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByText('Ctrl/⌘ + scroll to zoom · drag to pan')).toBeInTheDocument();
  });

  it('observes the isolated wrapper and remeasures fullscreen exit and sidebar transitions', async () => {
    const user = userEvent.setup();
    let width = 900;
    let height = 448;
    let notify = () => {};
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe = observe;
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.style.contain === 'inline-size'
        ? new DOMRect(0, 0, width + 0.5, height)
        : new DOMRect();
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    mount();
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    expect(observe).toHaveBeenCalledWith(canvas.parentElement);
    const drawnSize = () => vi.mocked(drawFrame).mock.calls.at(-1)?.[2];
    await waitFor(() => expect(drawnSize()).toMatchObject({ width: 900, height: 0 }));
    width = 1600;
    height = 900;
    await user.click(screen.getByRole('button', { name: 'Enter fullscreen' }));
    await waitFor(() => expect(drawnSize()).toMatchObject({ width: 1600, height: 900 }));
    width = 900;
    await user.keyboard('{Escape}');
    await waitFor(() => expect(drawnSize()).toMatchObject({ width: 900, height: 0 }));
    width = 700;
    act(() => notify());
    await waitFor(() => expect(drawnSize()).toMatchObject({ width: 700, height: 0 }));
    width = 1000;
    fireEvent.transitionEnd(document.body);
    await waitFor(() => expect(drawnSize()).toMatchObject({ width: 1000, height: 0 }));
  });

  it('starts with every layer on, no active finding and the live legend', async () => {
    mount();
    await screen.findByLabelText(/Agent lanes:.*calls/);
    for (const name of [/^Cache breaks/, /^Failed calls/, /^Context over 85%/, /^High tier/])
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem('agent-lanes:threshold')).toBe('85');
    expect(JSON.parse(localStorage.getItem('agent-lanes:layers') ?? '[]')).toHaveLength(6);
    expect(screen.getByRole('region', { name: 'Agent lanes legend' })).toHaveTextContent(
      '1 column = 1 call',
    );
  });

  it('updates the legend bucket size after zooming', async () => {
    const user = userEvent.setup();
    mount('nested');
    await screen.findByLabelText(/Agent lanes:.*calls/);
    const legend = screen.getByRole('region', { name: 'Agent lanes legend' });
    await waitFor(() => expect(legend).toHaveTextContent('1 column = 4 calls'));
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() => expect(legend).toHaveTextContent('1 column = 2 calls'));
  });

  it('preserves stored preferences and ignores unknown layers', async () => {
    localStorage.setItem('agent-lanes:layers', JSON.stringify(['context', 'mcp']));
    localStorage.setItem('agent-lanes:threshold', '90');
    mount();
    await screen.findByLabelText(/Agent lanes:.*calls/);
    expect(screen.getByRole('button', { name: /^Context over 90%/ })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('agent-lanes:layers') ?? '[]')).toHaveLength(6);
  });

  it('switches a layer off in the drawing and remembers it', async () => {
    const user = userEvent.setup();
    mount();
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    expect(canvas).toHaveAttribute('tabindex', '0');
    await user.click(screen.getByRole('button', { name: 'Layers' }));
    const checkbox = screen.getByRole('checkbox', { name: /Context used/ });
    expect(checkbox).toBeChecked();
    await user.click(checkbox);
    expect(checkbox).not.toBeChecked();
    await waitFor(() =>
      expect(vi.mocked(drawFrame).mock.calls.at(-1)?.[3].layers).not.toContain('context'),
    );
    expect(JSON.parse(localStorage.getItem('agent-lanes:layers') ?? '[]')).not.toContain('context');
  });

  it('jumps to a finding, expands its lane and clears it on Fit', async () => {
    const user = userEvent.setup();
    mount('nested');
    await screen.findByLabelText(/Agent lanes:/);
    const model = buildModel(nested as LanesResponse);
    const label = model.byId.get('sub-3')?.label;
    await user.click(screen.getByRole('button', { name: `Collapse ${label}` }));
    expect(screen.getByRole('button', { name: `Expand ${label}` })).toHaveTextContent('+5 hidden');
    const leaf = model.agents.find((agent) => !model.children.get(agent.id)?.length);
    expect(screen.queryByRole('button', { name: `Collapse ${leaf?.label}` })).toBeNull();
    const { findings } = collectFindings(model, 85)['high-tier'];
    const position = findings.findIndex(({ agentId }) => agentId.startsWith('sub-3.'));
    const target = findings[position];
    if (!target) throw new Error('fixture needs a nested finding');
    await user.click(screen.getByRole('button', { name: /^High tier/ }));
    await user.click(screen.getByRole('button', { name: 'List' }));
    const items = within(screen.getByRole('list', { name: 'Findings' })).getAllByRole('button');
    await user.click(items[position] as HTMLElement);
    await waitFor(() => {
      const [, , state, options] = vi.mocked(drawFrame).mock.calls.at(-1) ?? [];
      expect(options?.focusedFinding).toEqual(target);
      expect(state?.view.span).toBeLessThan(nested.callCount);
      expect(state?.view.start).toBeLessThanOrEqual(target.from);
    });
    expect(screen.getByRole('button', { name: `Collapse ${label}` })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fit' }));
    expect(screen.queryByRole('status', { name: 'Current finding' })).toBeNull();
  });

  it('points at cache breaks outside the visible lanes and scrolls to them', async () => {
    const user = userEvent.setup();
    const call = { minute: 0, promptInput: 40_000 };
    const cacheBreak = { rereadTokens: 30_000, pauseMs: null, modelChanged: false };
    const response = lanesResponse(
      Array.from({ length: 14 }, (_, index) => ({
        id: index ? `child-${index}` : 'root',
        parentId: index ? 'root' : null,
        calls: [index === 13 ? { ...call, cacheBreak } : call],
      })),
    );
    server.use(http.get('/api/sessions/:id/profile/lanes', () => HttpResponse.json(response)));
    mount();
    await user.click(await screen.findByRole('button', { name: '1 cache break below' }));
    await waitFor(() =>
      expect(vi.mocked(drawFrame).mock.calls.at(-1)?.[2].scrollY).toBeGreaterThan(0),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '1 cache break below' })).toBeNull(),
    );
  });

  it('shows a hover that follows the call and ignores the pointer', async () => {
    mount();
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    const move = (x: number, y: number) =>
      fireEvent(canvas, new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
    move(178, 70);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('#1');
    expect(tooltip).toHaveClass('pointer-events-none');
    const anchor = tooltip.getAttribute('style');
    move(179, 71);
    await waitFor(() => expect(drawFrame).toHaveBeenCalled());
    expect(tooltip.getAttribute('style')).toBe(anchor);
    move(176 + (712 * 2.5) / short.callCount, 70);
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('#3'));
    move(20, 70);
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  });

  it('pins a clicked call, but not the end of a drag', async () => {
    const user = userEvent.setup();
    mount();
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    await waitFor(() => expect(drawFrame).toHaveBeenCalled());
    const press = (from: number, to: number) => {
      fireEvent(
        canvas,
        new MouseEvent('pointerdown', { bubbles: true, clientX: from, clientY: 70 }),
      );
      fireEvent.click(canvas, { clientX: to, clientY: 70 });
    };
    press(300, 178);
    expect(screen.queryByRole('complementary')).toBeNull();
    press(178, 178);
    const panel = await screen.findByRole('complementary', { name: 'Call details' });
    expect(panel).toHaveTextContent('#1');
    await waitFor(() =>
      expect(vi.mocked(drawFrame).mock.calls.at(-1)?.[3].pinned).toMatchObject({ index: 0 }),
    );
    await user.click(within(panel).getByRole('button', { name: 'Next call' }));
    expect(panel).toHaveTextContent('#2');
    await user.click(within(panel).getByRole('button', { name: 'Close call details' }));
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('opens a call from the keyboard', async () => {
    mount();
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    fireEvent.keyDown(canvas, { key: 'Enter' });
    expect(await screen.findByRole('complementary', { name: 'Call details' })).toHaveTextContent(
      '#1',
    );
  });

  it('brings a requested call into view, expanded and pinned', async () => {
    const agent = nested.agents.find((item) => item.id === 'sub-3.2.2');
    const seq = agent?.calls.seq.at(-1);
    if (!agent || seq === undefined) throw new Error('fixture needs a nested agent');
    mount('nested', { sessionId: agent.id, seq });
    await screen.findByRole('complementary', { name: 'Call details' });
    await waitFor(() => {
      const [, , state, options] = vi.mocked(drawFrame).mock.calls.at(-1) ?? [];
      const index = options?.pinned?.index ?? -1;
      expect(options?.pinned?.agentId).toBe(agent.id);
      expect(state?.view.span).toBeLessThanOrEqual(24);
      expect(index).toBeGreaterThanOrEqual(state?.view.start ?? Infinity);
      expect(index).toBeLessThan((state?.view.start ?? 0) + (state?.view.span ?? 0));
    });
  });

  it('highlights an agent when its label is clicked', async () => {
    mount();
    const canvas = await screen.findByLabelText(/Agent lanes:.*calls/);
    await waitFor(() => expect(drawFrame).toHaveBeenCalled());
    fireEvent.click(canvas, { clientX: 80, clientY: 70 });
    await waitFor(() =>
      expect(vi.mocked(drawFrame).mock.calls.at(-1)?.[3].selectedAgentId).toBe(short.agents[0]?.id),
    );
  });

  it('enters fullscreen, uses fixed fallback when rejected, and exits on Escape', async () => {
    const user = userEvent.setup();
    const request = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: request,
    });
    mount();
    await screen.findByLabelText(/Agent lanes:/);
    await user.click(screen.getByRole('button', { name: 'Enter fullscreen' }));
    expect(request).toHaveBeenCalledOnce();
    expect(screen.getByRole('region', { name: 'Agent lanes' })).toHaveStyle({
      position: 'fixed',
      inset: '0',
    });
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Enter fullscreen' })).toBeInTheDocument();
  });

  it('shows loading and a retryable error', async () => {
    let finish: ((response: Response) => void) | undefined;
    server.use(
      http.get(
        '/api/sessions/:id/profile/lanes',
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );
    mount();
    expect(screen.getByRole('status', { name: 'Loading agent lanes' })).toBeInTheDocument();
    await waitFor(() => expect(finish).toBeDefined());
    finish?.(HttpResponse.json({ error: 'failed' }, { status: 500 }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Execution could not be loaded');
    server.use(http.get('/api/sessions/:id/profile/lanes', () => HttpResponse.json(short)));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByLabelText(/Agent lanes:/);
  });

  it('strictly validates the columnar response and strips unknown content', async () => {
    const response = structuredClone(short) as LanesResponse;
    server.use(
      http.get('/api/sessions/:id/profile/lanes', () =>
        HttpResponse.json({ ...response, prompt: 'never copy' }),
      ),
    );
    const data = await fetchSessionProfileLanes('test', { scope: 'tree' });
    expect(data.view).toBe('lanes');
    expect(data).not.toHaveProperty('prompt');
    response.agents[0]?.calls.tools.pop();
    await expect(fetchSessionProfileLanes('test')).rejects.toThrow(
      'invalid session profile lanes response',
    );
  });

  it('requires every turn to start at a call of the root session', async () => {
    const response = structuredClone(short) as LanesResponse;
    const serve = (turns: unknown) =>
      server.use(
        http.get('/api/sessions/:id/profile/lanes', () =>
          HttpResponse.json({ ...response, turns }),
        ),
      );
    serve([{ seq: 1, at: '2026-01-01T00:00:00.000Z', prompt: 'never copy' }]);
    expect((await fetchSessionProfileLanes('test')).turns).toEqual([
      { seq: 1, at: '2026-01-01T00:00:00.000Z' },
    ]);
    for (const turns of [
      undefined,
      [{ seq: 9999, at: '2026-01-01T00:00:00.000Z' }],
      [{ seq: 1 }],
    ]) {
      serve(turns);
      await expect(fetchSessionProfileLanes('test')).rejects.toThrow(
        'invalid session profile lanes response',
      );
    }
  });
});
