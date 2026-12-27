import { expect, it } from 'vitest';
import { layers, longPauses } from './layers';
import { lanesModel } from './test-lanes';

it('summarises every layer and counts only pauses over five minutes', () => {
  const model = lanesModel([
    {
      id: 'root',
      calls: [
        { minute: 0, promptInput: 50_000, spawns: ['child'], skill: 1 },
        { minute: 5, events: [{ kind: 'model-change', from: 'a', to: 'b' }] },
        {
          minute: 11,
          events: [{ kind: 'compaction', trigger: null, preTokens: null, postTokens: null }],
        },
      ],
    },
    { id: 'child', parentId: 'root', calls: [{ minute: 1 }] },
  ]);
  expect(longPauses(model.cols)).toEqual([{ index: 3, duration: 360_000 }]);
  expect(layers.map((layer) => [layer.id, layer.value(model)])).toEqual([
    ['context', 'peak 25%'],
    ['launches', '1'],
    ['compactions', '1'],
    ['model-changes', '1'],
    ['pauses', '1'],
    ['skills', '1'],
  ]);
  const unknown = lanesModel([{ id: 'root', calls: [{ minute: 0, model: 2 }] }]);
  expect(layers[0]?.value(unknown)).toBe('unknown');
});
