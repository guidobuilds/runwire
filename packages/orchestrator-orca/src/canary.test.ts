import { expect, test } from 'bun:test';
import { createOrcaFixture, uuid } from './fixture';
import { createOrcaLinkSource } from './index';

test('no content reaches the result, and content blobs never reach JS', async () => {
  const f = createOrcaFixture();
  let n = 0;
  const canary = () => `RUNWIRE_CANARY_${++n}`;
  const inField = () => `RUNWIRE_CANARY_${++n}_FIELD`;
  try {
    f.session('chat1', [uuid(1)], {
      conversationName: canary(),
      resume: { agentEnv: canary() },
    });
    f.session('pi', [`/${inField()}/${uuid(2)}.jsonl`]);
    f.session('odd', [inField()]);
    f.insert('orchestration.db', 'dispatch_contexts', {
      id: 'd1',
      run_id: 'run_a',
      created_at: '2026-01-05 10:00:00',
      creator_orca_session_id: 'chat1',
      assignee_orca_session_id: 'pi',
      last_failure: canary(),
      brief_context: canary(),
    });
    f.insert('orchestration.db', 'worker_dispatches', {
      dispatch_id: 'd1',
      start_options: JSON.stringify({
        spec: canary(),
        mode: { reason: canary(), detail: canary() },
      }),
      effects: canary(),
      last_error: canary(),
    });
    f.dispatch('d2', {
      created_at: '2026-01-05 10:01:00',
      creator_pane_key: 'pane',
      assignee_pane_key: 'w',
    });
    f.dispatch('d3', { created_at: '2026-01-05 10:02:00', creator_orca_session_id: 'odd' });
    f.pane('pane', {
      providerSession: { id: uuid(3), cwd: canary(), transcriptPath: canary() },
      payload: { prompt: canary(), lastAssistantMessage: canary(), toolInput: canary() },
      agentPresence: { process: { startTime: inField() } },
    });
    f.insert('orchestration.db', 'worker_terminal_resources', {
      origin_dispatch_id: 'd2',
      owner_dispatch_id: 'd2',
      resume_session: JSON.stringify({
        providerSession: { id: uuid(4), transcriptPath: canary() },
        launchConfig: { agentEnv: canary() },
      }),
    });
    f.message('m1', {
      created_at: '2026-01-05 10:03:00',
      from_handle: 'orca_session_id:chat1',
      to_handle: 'dispatch:d1',
      type: inField(),
      subject: canary(),
      body: canary(),
      payload: canary(),
    });

    const source = createOrcaLinkSource();
    const result = await source.read(f.ctx);
    expect(result.links).toHaveLength(4);
    const output = JSON.stringify([result, await source.probe(f.ctx), f.logged]);
    expect(output).not.toContain('RUNWIRE_CANARY');
    expect(output).not.toContain('.jsonl');

    const seen = f.returned.flatMap((row) => Object.values(row as Record<string, unknown>));
    const content = seen.filter((value) => /RUNWIRE_CANARY_\d+(?!\d|_FIELD)/.test(String(value)));
    expect(content).toEqual([]);
    expect(seen.some((value) => String(value).includes('_FIELD'))).toBe(true);
  } finally {
    f.dispose();
  }
});
