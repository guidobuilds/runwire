import type { LanesResponse } from '@runwire/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import short from './fixtures/short.json';
import { buildModel } from './model';
import { Toolbar, type ToolbarProps } from './toolbar';

function toolbarProps(): ToolbarProps {
  return {
    model: buildModel(short as LanesResponse),
    visibleLayers: ['context'],
    fullscreen: false,
    onLayer: vi.fn(),
    onZoom: vi.fn(),
    onFit: vi.fn(),
    onFullscreen: vi.fn(),
  };
}

it.each([1, 2, 1198])('formats every summary count noun for %i', (count) => {
  const props = toolbarProps();
  const agent = props.model.agents[0];
  const col = props.model.cols[0];
  if (!agent || !col) throw new Error('missing fixture data');
  props.model = {
    ...props.model,
    turns: [],
    callCount: count,
    agents: Array.from({ length: count }, () => agent),
    cols: Array.from({ length: count }, (_, index) => ({ ...col, model: `model-${index}` })),
  };
  render(<Toolbar {...props} />);
  const n = count.toLocaleString('en-US');
  const suffix = count === 1 ? '' : 's';
  expect(
    screen.getByText(`${n} call${suffix} · ${n} agent${suffix} · ${n} model${suffix}`),
  ).toBeInTheDocument();
});

it('counts turns, toggles layers and zooms', async () => {
  const user = userEvent.setup();
  const props = toolbarProps();
  render(<Toolbar {...props} />);
  expect(screen.getByText('3 turns · 110 calls · 1 agent · 1 model')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Zoom out' }));
  await user.click(screen.getByRole('button', { name: 'Zoom in' }));
  await user.click(screen.getByRole('button', { name: 'Fit' }));
  expect(props.onZoom).toHaveBeenNthCalledWith(1, 0.8);
  expect(props.onZoom).toHaveBeenNthCalledWith(2, 1.25);
  expect(props.onFit).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Layers' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(6);
  expect(screen.getByRole('checkbox', { name: /Context used peak \d+%/ })).toBeChecked();
  await user.click(screen.getByRole('checkbox', { name: /Pauses over 5 minutes/ }));
  expect(props.onLayer).toHaveBeenCalledWith('pauses');
});

it('explains how to read the chart without claiming a cause for cache breaks', async () => {
  const user = userEvent.setup();
  render(<Toolbar {...toolbarProps()} />);
  await user.click(screen.getByRole('button', { name: 'How to read' }));
  const help = await screen.findByRole('dialog', { name: 'How to read this chart' });
  for (const title of [
    'Each block is one model call',
    'A pink cut is a cache break',
    'A vertical line starts a turn',
    'What counts as a cache break',
  ])
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
  expect(help).toHaveTextContent('It does not know the cause.');
});
