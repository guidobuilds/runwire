import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { AdapterContext, SessionBundle } from '@runwire/core';
import { createBunFs } from '@runwire/core';
import { adapterContract } from '@runwire/core/test-kit';
import { createCodexAdapter } from './index';

const FIXTURES_ROOT = join(import.meta.dir, '..', '..', '..', 'fixtures', 'codex');

function contextFor(name: string, titles = true, env: AdapterContext['env'] = {}): AdapterContext {
  return {
    home: join(FIXTURES_ROOT, name, 'home'),
    platform: 'darwin',
    env,
    fs: createBunFs(),
    privacy: { titles },
    log: { info() {}, warn() {}, error() {} },
  };
}

const adapter = createCodexAdapter({ extraHomes: (ctx) => [join(ctx.home, 'extra-home')] });

async function collect(name: string, titles = true): Promise<SessionBundle[]> {
  const out: SessionBundle[] = [];
  for await (const b of adapter.discover(contextFor(name, titles), new Map())) out.push(b);
  return out;
}

const id = (n: number) => `codex:c0de0000-0000-7000-8000-${String(n).padStart(12, '0')}`;

async function one(name: string, n: number): Promise<SessionBundle> {
  const bundle = (await collect(name)).find((b) => b.session.id === id(n));
  if (!bundle) throw new Error(`bundle not found: ${id(n)}`);
  return bundle;
}

const tools = (b: SessionBundle) => b.steps.filter((s) => s.kind === 'tool');
const codes = (b: SessionBundle) => b.diagnostics.map((d) => d.code);

adapterContract({
  adapter,
  ctx: contextFor('all'),
  malformedSessionId: id(13),
  canarySentinel: 'RUNWIRE_CANARY_',
});

describe('codex adapter: usage', () => {
  test('repeated token_count events count once and cached input is split out', async () => {
    const b = await one('small', 1);
    expect(b.session).toMatchObject({
      apiCalls: 3,
      uncachedInput: 600 + 500 + 200,
      cachedInput: 400 + 1000 + 100,
      output: 50 + 40 + 30,
      reasoningOutput: 10 + 10 + 5,
    });
    expect(b.session.costUsd).toBeUndefined();
    expect(b.session.cacheWrite).toBeUndefined();
  });
});

describe('codex adapter: steps and metadata', () => {
  test('categorizes tools and only marks errors from structured markers', async () => {
    const b = await one('small', 1);
    const by = new Map(tools(b).map((s) => [s.callId ?? s.toolName, s]));
    expect(by.get('call_1')).toMatchObject({ toolCategory: 'exec', error: false });
    expect(by.get('call_2')).toMatchObject({ toolCategory: 'exec', error: true });
    expect(by.get('call_3')).toMatchObject({ toolCategory: 'write', error: false });
    expect(by.get('call_4')).toMatchObject({
      mcpServer: 'docs',
      mcpTool: 'query_docs',
      error: true,
      durationMs: 1500,
    });
    expect(by.get('web_search')?.toolCategory).toBe('web');
    expect(by.get('call_5')).toMatchObject({ toolCategory: 'search' });
    expect(by.get('call_6')?.error).toBeUndefined();
    expect(b.session).toMatchObject({
      turns: 2,
      compactions: 1,
      modelChanges: 1,
      modeChanges: 1,
      effort: 'high',
      gitBranch: 'main',
      gitCommit: 'abc1234',
      initiatorKind: 'human',
      initiatorSurface: 'cli',
    });
    expect(b.project).toMatchObject({ key: 'example.com/org/proj', identity: 'remote' });
  });

  test('a nested code-mode MCP call is one step, however many events report it', async () => {
    const b = await one('subagents', 2);
    const nested = tools(b).filter((s) => s.callId === 'exec-1');
    expect(nested).toHaveLength(1);
    expect(nested[0]).toMatchObject({ toolCategory: 'mcp', error: false });
  });
});

describe('codex adapter: parents', () => {
  test('direct, nested-only and guardian children link with depth and agent type', async () => {
    expect((await one('subagents', 3)).session).toMatchObject({
      parentId: id(2),
      relation: 'subagent',
      depth: 1,
      agentType: 'scanner',
      initiatorKind: 'machine',
    });
    expect((await one('subagents', 4)).session).toMatchObject({
      parentId: id(3),
      depth: 2,
      agentType: 'leaf',
    });
    expect((await one('subagents', 5)).session.agentType).toBe('guardian_review');
  });
});

describe('codex adapter: replayed parent history', () => {
  test('a legacy fork counts only its own usage, turns, tools and receipts', async () => {
    const b = await one('fork', 7);
    expect(b.session).toMatchObject({ apiCalls: 1, output: 9, turns: 1, forkedFrom: id(6) });
    expect(b.session.toolCalls).toBeUndefined();
    expect(b.dispatchReceipts).toBeUndefined();
    expect(codes(b)).toContain('replayed-history-skipped');
  });

  test('the start ordinal is honored, including over the parent session_meta', async () => {
    const b = await one('fork', 8);
    expect(b.session).toMatchObject({ apiCalls: 1, output: 4, turns: 1, cwd: '/home/u/proj' });
    expect(b.session.modelChanges).toBe(0);
  });

  test('a converted fork whose start ordinal covers the whole file keeps its own history', async () => {
    const b = await one('fork', 9);
    expect(b.session).toMatchObject({ apiCalls: 1, output: 9, turns: 1 });
    expect(b.dispatchReceipts).toBeUndefined();
  });

  test('a resumed converted rollout keeps the history before the stale start ordinal', async () => {
    expect((await one('fork', 17)).session).toMatchObject({ apiCalls: 2, output: 16, turns: 2 });
    expect((await one('fork', 18)).session).toMatchObject({ apiCalls: 2, output: 22, turns: 2 });
  });

  test('the parent keeps its receipt, and a fork without a parent thread is a fork', async () => {
    expect((await one('fork', 6)).dispatchReceipts?.map((r) => r.dispatchId)).toEqual([
      'ctx_aaa111',
    ]);
    expect((await one('fork', 10)).session).toMatchObject({
      relation: 'fork',
      parentId: id(6),
      depth: 0,
    });
  });
});

describe('codex adapter: dispatch receipts', () => {
  test('reads every output shape and pairs polled results with the launching call', async () => {
    const b = await one('orca', 14);
    const receipts = new Map(b.dispatchReceipts?.map((r) => [r.dispatchId, r]));
    expect([...receipts.keys()].sort()).toEqual([
      'ctx_111aaa',
      'ctx_222bbb',
      'ctx_333ccc',
      'ctx_444ddd',
      'ctx_555eee',
      'ctx_666fff',
      'ctx_888ccc',
    ]);
    expect(receipts.get('ctx_444ddd')?.callId).toBe('call_poll');
    expect(receipts.get('ctx_555eee')?.callId).toBe('call_cell');
    expect(receipts.get('ctx_666fff')?.callId).toBe('call_dynamic');
    const polled = receipts.get('ctx_444ddd');
    expect(Date.parse(polled?.returnedAt ?? '')).toBeGreaterThan(
      Date.parse(polled?.calledAt ?? ''),
    );
    for (const r of receipts.values()) {
      expect(tools(b).some((s) => s.callId === r.callId)).toBe(true);
    }
  });
});

describe('codex adapter: homes', () => {
  test('one bundle per id, the plain file wins, and zst-only sessions are read', async () => {
    const bundles = await collect('orca');
    expect(bundles.map((b) => b.session.id)).toEqual([id(14), id(15)]);
    expect(bundles[0]?.session.sourcePath.endsWith('.jsonl')).toBe(true);
    expect(bundles[1]?.session.sourcePath.endsWith('.jsonl.zst')).toBe(true);
    expect(bundles[1]?.session.apiCalls).toBe(1);
  });

  test('CODEX_HOME replaces the default home and missing homes are not roots', async () => {
    const plain = createCodexAdapter({ extraHomes: () => ['/does/not/exist'] });
    const home = join(FIXTURES_ROOT, 'small', 'home', '.codex');
    const probed = await plain.probe(contextFor('orca', true, { CODEX_HOME: home }));
    expect(probed.roots).toHaveLength(1);
    expect(probed.roots[0]?.endsWith(join('small', 'home', '.codex', 'sessions'))).toBe(true);
    const none = await plain.probe(contextFor('missing'));
    expect(none).toMatchObject({ installed: false, roots: [] });
  });

  test('a corrupt zst source yields a diagnostic instead of throwing', async () => {
    const fs = createBunFs();
    const ctx: AdapterContext = {
      ...contextFor('orca'),
      fs: {
        ...fs,
        openStream: (path) =>
          path.endsWith('.zst')
            ? (new Response('not zstd').body as ReadableStream)
            : fs.openStream(path),
      },
    };
    const out: SessionBundle[] = [];
    for await (const b of adapter.discover(ctx, new Map())) out.push(b);
    expect(out.find((b) => b.session.id === id(15))?.diagnostics[0]?.code).toBe(
      'source-read-failed',
    );
  });
});

describe('codex adapter: privacy and degradation', () => {
  test('thread names are never read: Codex does not say whether the user wrote them (D78)', async () => {
    for (const name of ['canary', 'small']) {
      for (const b of await collect(name)) expect(b.session.title).toBeUndefined();
    }
  });

  test('canary receipts carry ids and times only', async () => {
    const b = await one('canary', 11);
    expect(b.dispatchReceipts?.map((r) => r.dispatchId).sort()).toEqual([
      'ctx_bbb222',
      'ctx_ccc333',
    ]);
    expect(JSON.stringify(b)).not.toContain('RUNWIRE_CANARY_');
  });

  test('malformed lines become diagnostics', async () => {
    const b = await one('malformed', 13);
    expect(codes(b)).toEqual(
      expect.arrayContaining([
        'malformed-json-line',
        'invalid-record',
        'unknown-record-type',
        'source-truncated',
        'unpaired-tool-result',
      ]),
    );
    expect(b.session.apiCalls).toBe(1);
  });

  test('the old shape without task events takes turns from user messages', async () => {
    const b = await one('old-version', 16);
    expect(b.session).toMatchObject({
      turns: 2,
      apiCalls: 3,
      uncachedInput: 80 + 40 + 30,
      initiatorKind: 'machine',
      initiatorSurface: 'sdk-ts',
      harnessVersionFirst: '0.98.0',
    });
  });
});
