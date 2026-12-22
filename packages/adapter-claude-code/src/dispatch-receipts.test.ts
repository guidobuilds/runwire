import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { AdapterContext, SessionBundle } from '@runwire/core';
import { createBunFs, validateBundle } from '@runwire/core';
import { createDispatchReceiptCollector } from './dispatch-receipts';
import { createClaudeCodeAdapter } from './index';

const HOME = join(import.meta.dir, '..', '..', '..', 'fixtures', 'claude-code', 'orca', 'home');
const ROOT_ID = 'claude-code:11111111-2222-4333-8444-555555555555';

async function collect(): Promise<SessionBundle[]> {
  const ctx: AdapterContext = {
    home: HOME,
    platform: 'darwin',
    env: {},
    fs: createBunFs(),
    privacy: { titles: false },
    log: { info() {}, warn() {}, error() {} },
  };
  const out: SessionBundle[] = [];
  for await (const bundle of createClaudeCodeAdapter().discover(ctx, new Map())) out.push(bundle);
  return out;
}

function id(n: number): string {
  return `ctx_${n.toString(16).padStart(12, '0')}`;
}

function run(command: string, content: unknown, name = 'Bash') {
  const collector = createDispatchReceiptCollector();
  const records = [
    {
      timestamp: '2026-01-01T00:00:00Z',
      message: { content: [{ type: 'tool_use', id: 'c1', name, input: { command } }] },
    },
    {
      timestamp: '2026-01-01T00:00:05Z',
      message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content }] },
    },
  ];
  for (const record of records) collector.observe(JSON.stringify(record), record);
  return collector.receipts();
}

const RECEIPT = JSON.stringify({ dispatchId: id(1), taskId: 'task_1', runId: 'run_1' });
const START = 'orca orchestration worker-start --json';

describe('dispatch receipts: orca fixture', () => {
  test('root and subagent each own the receipts of their own calls', async () => {
    const bundles = await collect();
    const ids = Object.fromEntries(
      bundles.map((b) => [b.session.id, b.dispatchReceipts?.map((r) => r.dispatchId)]),
    );
    expect(ids).toEqual({
      [ROOT_ID]: [1, 2, 4, 3, 5].map(id),
      [`${ROOT_ID}/a1`]: [id(6)],
    });
  });

  test('bundles validate and no canary leaks', async () => {
    for (const bundle of await collect()) {
      expect(validateBundle(bundle).ok).toBe(true);
      expect(JSON.stringify(bundle)).not.toContain('RUNWIRE_CANARY_');
    }
  });
});

describe('dispatch receipts: matching', () => {
  test('emits call id and normalized timestamps only', () => {
    expect(run(START, RECEIPT)).toEqual([
      {
        source: 'orca',
        dispatchId: id(1),
        callId: 'c1',
        calledAt: '2026-01-01T00:00:00.000Z',
        returnedAt: '2026-01-01T00:00:05.000Z',
      },
    ]);
  });

  test.each([
    'orca-ide orchestration dispatch --task t',
    '"$ORCA" orchestration \\\n  worker-start',
    "bash <<'EOF'\n$ORCA orchestration worker-start\nEOF",
  ])('accepts invocation %#', (command) => {
    expect(run(command, RECEIPT)).toHaveLength(1);
  });

  test.each(['orca orchestration dispatch-show', 'echo worker-start', 'orca orchestration check'])(
    'ignores %s',
    (command) => {
      expect(run(command, RECEIPT)).toEqual([]);
    },
  );

  test('ignores non-shell tools', () => {
    expect(run(START, RECEIPT, 'Agent')).toEqual([]);
  });

  test('does not borrow taskId or runId from a neighbouring object', () => {
    const content = `{"dispatchId":"${id(2)}","taskId":"task_2"}\n{"runId":"run_2"}`;
    expect(run(START, content)).toEqual([]);
  });

  test.each([undefined, null, 7, { a: 1 }, [null, 'x'], `loose ${id(3)}`])(
    'tolerates content %#',
    (content) => {
      expect(run(START, content)).toEqual([]);
    },
  );
});
