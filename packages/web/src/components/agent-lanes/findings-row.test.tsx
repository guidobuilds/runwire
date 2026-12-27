import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { collectFindings } from './findings';
import { type ActiveFinding, FindingsRow } from './findings-row';
import type { LaneModelData } from './model';
import { lanesModel, type TestCall } from './test-lanes';

const kept = { promptInput: 90_000, cachedInput: 89_000 };
const broken = (minute: number, rereadTokens: number): TestCall => ({
  minute,
  ...kept,
  cacheBreak: { rereadTokens, pauseMs: 1_000, modelChanged: false },
});

type HostProps = { model: LaneModelData; onThreshold: (value: number) => void };

function Host({ model, onThreshold }: HostProps) {
  const [active, setActive] = useState<ActiveFinding | null>(null);
  return (
    <FindingsRow
      model={model}
      groups={collectFindings(model, 85)}
      active={active}
      threshold={85}
      onActivate={setActive}
      onThreshold={onThreshold}
    />
  );
}

function mount(calls: TestCall[]) {
  const onThreshold = vi.fn();
  render(<Host model={lanesModel([{ id: 'root', calls }])} onThreshold={onThreshold} />);
  return { user: userEvent.setup(), onThreshold };
}

const current = () => screen.getByRole('status', { name: 'Current finding' });

it('steps through cache breaks from the largest and wraps around', async () => {
  const { user } = mount([{ minute: 0, ...kept }, broken(1, 30_000), broken(2, 80_000)]);
  await user.click(screen.getByRole('button', { name: 'Cache breaks 2' }));
  expect(current()).toHaveTextContent('1 of 2 main · Re-read 80k · No long pause, same model');
  await user.click(screen.getByRole('button', { name: 'Next finding' }));
  expect(current()).toHaveTextContent('2 of 2 main · Re-read 30k');
  await user.click(screen.getByRole('button', { name: 'Next finding' }));
  expect(current()).toHaveTextContent('1 of 2');
  await user.click(screen.getByRole('button', { name: 'List' }));
  const items = within(screen.getByRole('list', { name: 'Findings' })).getAllByRole('button');
  expect(items.map((item) => item.textContent)).toEqual([
    expect.stringContaining('Re-read 80k'),
    expect.stringContaining('Re-read 30k'),
  ]);
  await user.click(items[1] as HTMLElement);
  expect(current()).toHaveTextContent('2 of 2');
  await user.click(screen.getByRole('button', { name: 'Cache breaks 2' }));
  expect(screen.queryByRole('status')).toBeNull();
});

it('keeps empty groups visible and lets the context threshold change', async () => {
  const { user, onThreshold } = mount([{ minute: 0, ...kept }]);
  await user.click(screen.getByRole('button', { name: 'Context over 85% 0' }));
  expect(current()).toHaveTextContent('Nothing to review in this session');
  expect(screen.getByRole('button', { name: 'Next finding' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'List' }));
  const threshold = screen.getByRole('spinbutton', { name: /Threshold/ });
  await user.clear(threshold);
  await user.type(threshold, '40');
  expect(onThreshold).toHaveBeenLastCalledWith(40);
});

it('says when a session did not record what a finding needs', async () => {
  const { user } = mount([{ minute: 0, model: 2 }]);
  await user.click(screen.getByRole('button', { name: 'Cache breaks —' }));
  expect(current()).toHaveTextContent('Not recorded in this session');
});
