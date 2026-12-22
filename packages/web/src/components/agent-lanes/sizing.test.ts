import { expect, it } from 'vitest';
import { resolveCanvasSize } from './sizing';

it('shrinks after fullscreen and sidebar transitions without retaining the canvas width', () => {
  const expanded = resolveCanvasSize(
    { width: 1600, height: 900, clientWidth: 1600 },
    { width: 900, height: 0 },
    true,
  );
  expect(expanded).toEqual({ width: 1600, height: 900 });
  const inline = resolveCanvasSize({ width: 920, height: 900, clientWidth: 920 }, expanded, false);
  expect(inline).toEqual({ width: 920, height: 0 });
  expect(resolveCanvasSize({ width: 700, height: 448, clientWidth: 700 }, inline, false)).toEqual({
    width: 700,
    height: 0,
  });
});

it('clamps to current client width and never feeds observed height into inline layout', () => {
  const previous = { width: 1888, height: 1000 };
  expect(
    resolveCanvasSize({ width: 1888, height: 2000, clientWidth: 800 }, previous, false),
  ).toEqual({ width: 800, height: 0 });
  expect(resolveCanvasSize({ width: 0, height: 0, clientWidth: 0 }, previous, false)).toEqual({
    width: 0,
    height: 0,
  });
  expect(
    resolveCanvasSize({ width: 800.5, height: 600, clientWidth: 800 }, previous, true),
  ).toEqual({ width: 800, height: 600 });
});

it('keeps the previous object when nothing changed', () => {
  const previous = { width: 800, height: 0 };
  expect(resolveCanvasSize({ width: 800, height: 420, clientWidth: 800 }, previous, false)).toBe(
    previous,
  );
});
