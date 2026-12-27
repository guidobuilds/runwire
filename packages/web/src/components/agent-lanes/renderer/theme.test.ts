import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { kindSwatches, laneTokens, readLaneTheme } from './theme';

const css = readFileSync('src/index.css', 'utf8');

it.each([':root {', '.dark {'])('defines distinct chart colors in %s', (selector) => {
  const block = String(css.split(selector)[1]?.split('}')[0]);
  const values = new Map(
    [...block.matchAll(/(--lane-[\w-]+): ([^;]+);/g)].map((match) => [match[1], match[2]]),
  );
  for (const token of laneTokens) expect(values.get(token), token).toBeDefined();
  const signals = [
    ...kindSwatches.map(({ token }) => token),
    '--lane-cache-break',
    '--lane-failure',
    '--lane-context',
  ] as const;
  expect(new Set(signals.map((token) => values.get(token))).size).toBe(signals.length);
});

it('reads one computed style snapshot per explicit theme refresh', () => {
  const element = document.createElement('div');
  const property = vi.fn((token: string) => ` light:${token} `);
  const computed = vi.spyOn(globalThis, 'getComputedStyle').mockReturnValue({
    getPropertyValue: property,
  } as unknown as CSSStyleDeclaration);
  try {
    const light = readLaneTheme(element);
    expect(computed).toHaveBeenCalledTimes(1);
    expect(property).toHaveBeenCalledTimes(laneTokens.length);
    expect(light['--lane-cache-break']).toBe('light:--lane-cache-break');
    property.mockImplementation((token) => `dark:${token}`);
    expect(readLaneTheme(element)['--lane-kind-agent']).toBe('dark:--lane-kind-agent');
    expect(computed).toHaveBeenCalledTimes(2);
    expect(light['--lane-kind-agent']).toBe('light:--lane-kind-agent');
  } finally {
    computed.mockRestore();
  }
});
