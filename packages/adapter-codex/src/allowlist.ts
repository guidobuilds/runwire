import type { Projection } from '@runwire/core';

const tokenUsage: Projection = {
  input_tokens: true,
  cached_input_tokens: true,
  output_tokens: true,
  reasoning_output_tokens: true,
  total_tokens: true,
};

const duration: Projection = { secs: true, nanos: true };

export const codexAllowlist: Projection = {
  timestamp: true,
  ordinal: true,
  type: true,
  payload: {
    type: true,
    id: true,
    cwd: true,
    originator: true,
    cli_version: true,
    model_provider: true,
    source: {
      kind: true,
      subagent: { thread_spawn: { parent_thread_id: true, depth: true, agent_role: true } },
    },
    thread_source: true,
    parent_thread_id: true,
    forked_from_id: true,
    agent_role: true,
    subagent_history_start_ordinal: true,
    git: { branch: true, commit_hash: true, repository_url: true },
    model: true,
    effort: true,
    collaboration_mode: { mode: true },
    turn_id: true,
    thread_id: true,
    duration_ms: true,
    info: { total_token_usage: tokenUsage, last_token_usage: tokenUsage },
    name: true,
    namespace: true,
    call_id: true,
    exit_code: true,
    status: true,
    success: true,
    duration,
    invocation: { server: true, tool: true },
    item: {
      type: true,
      id: true,
      status: true,
      exit_code: true,
      success: true,
      duration,
      server: true,
      tool: true,
    },
  },
};
