import type { LanesResponse } from '@runwire/core';
import { expect, it } from 'vitest';
import expected from '../fixtures/expected-detections.json';
import long from '../fixtures/long.json';
import nested from '../fixtures/nested.json';
import short from '../fixtures/short.json';
import tree3 from '../fixtures/tree3.json';
import tree17 from '../fixtures/tree17.json';
import { buildModel } from '../model';
import { lanesModel } from '../test-lanes';
import { contextThreshold } from './context-threshold';
import { highTierMechanical } from './high-tier-mechanical';
import { collectFindings, type Finding } from './index';

function sample(n: number) {
  const data = structuredClone(short) as LanesResponse;
  const agent = data.agents[0];
  if (!agent) throw new Error('missing agent');
  for (const key of Object.keys(agent.calls) as (keyof typeof agent.calls)[]) {
    agent.calls[key].splice(n);
  }
  agent.calls.mechanical.fill(true);
  agent.calls.failed.fill(0);
  agent.calls.promptInput.fill(850000);
  return buildModel(data);
}

it('detects five mechanical high-tier calls, not four; flushes and excludes unknown tier', () => {
  expect(highTierMechanical(sample(4))).toEqual([]);
  expect(highTierMechanical(sample(5))).toEqual([
    {
      agentId: 'main',
      from: 0,
      to: 4,
      text: '5 calls in a row on claude-opus-5-5, only reads and commands',
    },
  ]);
  const model = sample(12);
  const col = model.cols[5];
  if (!col) throw new Error('missing col');
  col.tier = null;
  expect(highTierMechanical(model).map((f) => [f.from, f.to])).toEqual([
    [0, 4],
    [6, 11],
  ]);
  col.tier = 'high';
  col.mechanical = false;
  expect(highTierMechanical(model).map((f) => [f.from, f.to])).toEqual([
    [0, 4],
    [6, 11],
  ]);
});
it('includes the exact context threshold and splits runs at unknown context', () => {
  expect(contextThreshold(sample(1))[0]?.text).toBe('1 call above 85%, peak 85% (850k tokens)');
  expect(contextThreshold(sample(3))).toEqual([
    { agentId: 'main', from: 0, to: 2, text: '3 calls above 85%, peak 85% (850k tokens)' },
  ]);
  expect(contextThreshold(sample(3), 86)).toEqual([]);
  const model = sample(7);
  const col = model.cols[3];
  if (!col) throw new Error('missing col');
  col.contextPercent = null;
  expect(contextThreshold(model).map((f) => [f.from, f.to])).toEqual([
    [0, 2],
    [4, 6],
  ]);
});

it('orders breaks by size, failures by position, and states their facts', () => {
  const kept = { promptInput: 90_000, cachedInput: 89_000 };
  const facts = { rereadTokens: 30_000, pauseMs: 60_000, modelChanged: false };
  const model = lanesModel([
    {
      id: 'root',
      calls: [
        { minute: 0, ...kept, failed: 2, tools: 3 },
        { minute: 1, ...kept, cacheBreak: facts, spawns: ['child'] },
        {
          minute: 20,
          ...kept,
          cacheBreak: { rereadTokens: 80_000, pauseMs: 1_140_000, modelChanged: true },
          failed: 1,
        },
      ],
    },
  ]);
  const found = collectFindings(model, 85);
  expect(found['cache-breaks']).toMatchObject({ count: 2, title: '2 cache breaks' });
  expect(found['cache-breaks'].findings.map(({ from, text }) => [from, text])).toEqual([
    [2, 'Re-read 80k · After 19m while subagents ran, model changed'],
    [1, 'Re-read 30k · No long pause, same model'],
  ]);
  expect(found.failures).toMatchObject({
    count: 3,
    title: '3 failed tool calls in 2 model calls',
  });
  expect(found.failures.findings.map(({ from, text }) => [from, text])).toEqual([
    [0, '2 of 3 tool calls failed'],
    [2, 'The tool call failed'],
  ]);
});

it('reports a single call over the threshold, so the count never contradicts the peak', () => {
  const model = lanesModel([
    {
      id: 'root',
      calls: [0, 1, 2].map((minute) => ({ minute, promptInput: minute === 1 ? 190_000 : 10_000 })),
    },
  ]);
  const { context } = collectFindings(model, 85);
  expect(model.peakContextPercent).toBeGreaterThanOrEqual(85);
  expect(context).toMatchObject({ count: 1, title: '1 run over 85% of the context window' });
  expect(context.findings[0]).toMatchObject({ from: 1, to: 1 });
  expect(context.findings[0]?.text).toMatch(/^1 call above 85%/);
});

it('separates nothing found from not recorded', () => {
  const counts = (model: number, cachedInput: number | null) => {
    const found = collectFindings(
      lanesModel([{ id: 'root', calls: [{ minute: 0, model, cachedInput }] }]),
      85,
    );
    return Object.values(found).map(({ count }) => count);
  };
  expect(counts(0, 500)).toEqual([0, 0, 0, 0]);
  expect(counts(2, null)).toEqual([null, 0, null, null]);
});

const samples = { short, long, tree3, tree17, nested };
it.each(Object.keys(samples) as (keyof typeof samples)[])(
  'S19: matches the prototype runs for %s',
  (id) => {
    const found = collectFindings(buildModel(samples[id] as LanesResponse), 85);
    const key = ({ agentId, from, to, text }: Finding) =>
      [agentId, from, to, text.replace(/, only .+$/, ', only reads and commands')].join('|');
    const oracle = expected[id].filter(({ text }) => !text.includes('failed tool steps'));
    const longRuns = found.context.findings.filter(({ text }) => !/^[12] calls? above/.test(text));
    expect([...found['high-tier'].findings, ...longRuns].map(key).sort()).toEqual(
      oracle.map(key).sort(),
    );
  },
);
