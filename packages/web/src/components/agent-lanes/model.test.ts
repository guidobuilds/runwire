import type { LanesResponse } from '@runwire/core';
import { describe, expect, it } from 'vitest';
import short from './fixtures/short.json';
import { buildModel } from './model';
import { lanesModel } from './test-lanes';

describe('lane model', () => {
  it('uses main and shortened type labels with stable ordinals and length-bounded truncation', () => {
    const data = structuredClone(short) as LanesResponse;
    const root = data.agents[0];
    if (!root) throw new Error('missing root');
    root.id = 'private-session-id';
    const type = `design-for-ai:design-build-${'x'.repeat(80)}`;
    data.agents = [
      root,
      ...['a', 'b', 'c'].map((id) => ({
        ...structuredClone(root),
        id,
        parentId: root.id,
        depth: 1,
        agentType: type,
      })),
      {
        ...structuredClone(root),
        id: 'd',
        parentId: root.id,
        depth: 1,
        agentType: 'namespace/path/research',
      },
    ];
    const model = buildModel(data);
    expect(model.agents.map((agent) => agent.label)).toEqual([
      'main',
      'design-build-xxxxxxxxxx… #1',
      'design-build-xxxxxxxxxx… #2',
      'design-build-xxxxxxxxxx… #3',
      'research',
    ]);
    expect(model.agents[1]?.detail).toBe(`${type} · 110 calls`);
  });
  it('orders by time, agent index, then seq without mutating the response', () => {
    const data = structuredClone(short) as LanesResponse;
    const first = data.agents[0];
    if (!first) throw new Error('missing fixture agent');
    first.calls.at.fill('2026-01-01T00:00:00.000Z');
    first.calls.seq[0] = 2;
    first.calls.seq[1] = 1;
    const child = structuredClone(first);
    child.id = 'child';
    child.parentId = first.id;
    child.depth = 1;
    data.agents = [first, child];
    const before = JSON.stringify(data);
    const model = buildModel(data);
    expect(model.cols.slice(0, 3).map((c) => [c.agentId, c.seq, c.index])).toEqual([
      ['main', 1, 0],
      ['main', 2, 1],
      ['main', 3, 2],
    ]);
    expect(model.cols[110]?.agentId).toBe('child');
    expect(model.children.get('main')).toEqual(['child']);
    expect(model.byId.get('child')?.depth).toBe(1);
    expect(model.agents[0]?.cols[0]).toBe(model.cols[0]);
    expect(JSON.stringify(data)).toBe(before);
    expect(buildModel(data)).not.toBe(model);
  });

  it('derives context, marks, model and failure metadata, preserving unknowns', () => {
    const data = structuredClone(short) as LanesResponse;
    const calls = data.agents[0]?.calls;
    if (!calls) throw new Error('missing calls');
    calls.model[0] = -1;
    calls.promptInput[0] = null;
    calls.failed[0] = 3;
    calls.mcp[0] = 2;
    calls.skill[0] = 1;
    calls.spawns[0] = ['child'];
    const model = buildModel(data);
    expect(model.cols[0]).toMatchObject({
      index: 0,
      local: 0,
      agentId: 'main',
      seq: 1,
      model: null,
      contextWindow: null,
      tier: null,
      contextPercent: null,
      promptInput: null,
      output: 381,
      kind: 'exec',
      fails: 3,
      marks: { failures: 3, mcp: 2, skills: 1, subagents: 1 },
      spawns: ['child'],
    });
    expect(model.cols[1]).toMatchObject({
      model: 'claude-opus-5-5',
      tier: 'high',
      contextWindow: 1000000,
      promptInput: 58410,
    });
    expect(model.cols[1]?.contextPercent).toBeCloseTo(5.841);
    expect(buildModel({ ...data, agents: [], callCount: 0 }).cols).toEqual([]);
  });

  it('compares each prompt with the last reported one, and a compaction resets it', () => {
    const compaction = {
      kind: 'compaction' as const,
      trigger: null,
      preTokens: null,
      postTokens: null,
    };
    const { agents } = lanesModel([
      {
        id: 'root',
        calls: [
          { minute: 0, promptInput: 30_000 },
          { minute: 1, promptInput: null },
          { minute: 2, promptInput: 32_000, cachedInput: 30_000, spawns: ['child'] },
          { minute: 3, promptInput: 40_000, cachedInput: 9_000, model: 1 },
          { minute: 4, promptInput: 12_000, cachedInput: 500, events: [compaction] },
          { minute: 5, promptInput: 50_000, cachedInput: 100 },
        ],
      },
    ]);
    const [root] = agents;
    expect(
      root?.cols.map((col) => [
        col.fresh,
        col.cacheKept,
        col.coldStart,
        col.previousPrompt?.promptInput ?? null,
        col.followsLaunch,
      ]),
    ).toEqual([
      [30_000, false, true, null, false],
      [null, false, false, null, false],
      [2_000, true, false, 30_000, false],
      [31_000, false, false, 32_000, true],
      [11_500, false, false, null, false],
      [49_900, false, true, 12_000, false],
    ]);
    expect(root).toMatchObject({
      reportsCache: true,
      breaks: 0,
      models: [
        { name: 'claude-opus-5', tier: 'high' },
        { name: 'claude-haiku-5', tier: 'low' },
      ],
    });
  });

  it('spans each turn over every agent until the next one, and needs at least two', () => {
    const agents = [
      { id: 'root', calls: [{ minute: 0 }, { minute: 5 }, { minute: 9 }] },
      {
        id: 'child',
        parentId: 'root',
        calls: [
          { minute: 1, cacheBreak: { rereadTokens: 1, pauseMs: null, modelChanged: false } },
          { minute: 6 },
        ],
      },
    ];
    expect(lanesModel(agents, [1, 2]).turns.map(({ at: _, ...turn }) => turn)).toEqual([
      { number: 1, from: 0, to: 2, calls: 2, breaks: 1 },
      { number: 2, from: 2, to: 5, calls: 3, breaks: 0 },
    ]);
    expect(lanesModel(agents, [1]).turns).toEqual([]);
  });
});
