import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Legend } from './legend';
import { kindSwatches } from './renderer/theme';

it('explains every action color, the cache track and the live column size', () => {
  const { rerender } = render(<Legend bucketSize={8} />);
  expect(kindSwatches).toHaveLength(7);
  for (const { label, token } of kindSwatches)
    expect(screen.getByText(label).querySelector('[aria-hidden]')).toHaveStyle({
      backgroundColor: `var(${token})`,
    });
  for (const label of ['Cache kept', 'Not from cache', 'Cache break', 'Failed call'])
    expect(screen.getByText(label)).toBeInTheDocument();
  expect(screen.getByText('1 column = 8 calls', { exact: true })).toBeInTheDocument();
  rerender(<Legend bucketSize={1} />);
  expect(screen.getByText('1 column = 1 call', { exact: true })).toBeInTheDocument();
});
