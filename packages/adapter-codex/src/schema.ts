import { z } from 'zod';

const text = () => z.string().optional().catch(undefined);
const num = () => z.number().optional().catch(undefined);
const flag = () => z.boolean().optional().catch(undefined);

const tokenUsage = z
  .object({
    input_tokens: num(),
    cached_input_tokens: num(),
    output_tokens: num(),
    reasoning_output_tokens: num(),
    total_tokens: num(),
  })
  .optional()
  .catch(undefined);

const duration = z.object({ secs: num(), nanos: num() }).optional().catch(undefined);

const source = z
  .object({
    kind: text(),
    subagent: z
      .object({
        thread_spawn: z
          .object({ parent_thread_id: text(), depth: num(), agent_role: text() })
          .optional()
          .catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .optional()
  .catch(undefined);

const item = z
  .object({
    type: text(),
    id: text(),
    status: text(),
    exit_code: num(),
    success: flag(),
    duration,
    server: text(),
    tool: text(),
  })
  .optional()
  .catch(undefined);

const payload = z.object({
  type: text(),
  id: text(),
  cwd: text(),
  originator: text(),
  cli_version: text(),
  model_provider: text(),
  source,
  thread_source: text(),
  parent_thread_id: text(),
  forked_from_id: text(),
  agent_role: text(),
  subagent_history_start_ordinal: num(),
  git: z
    .object({ branch: text(), commit_hash: text(), repository_url: text() })
    .optional()
    .catch(undefined),
  model: text(),
  effort: text(),
  collaboration_mode: z.object({ mode: text() }).optional().catch(undefined),
  turn_id: text(),
  thread_id: text(),
  duration_ms: num(),
  info: z
    .object({ total_token_usage: tokenUsage, last_token_usage: tokenUsage })
    .nullable()
    .optional()
    .catch(undefined),
  name: text(),
  namespace: text(),
  call_id: text(),
  exit_code: num(),
  status: text(),
  success: flag(),
  duration,
  invocation: z.object({ server: text(), tool: text() }).optional().catch(undefined),
  item,
});

export const codexRecordSchema = z.object({
  timestamp: text(),
  ordinal: num(),
  type: z.string(),
  payload: payload.optional(),
});

export type CodexRecord = z.infer<typeof codexRecordSchema>;
export type CodexPayload = z.infer<typeof payload>;
export type CodexTokenUsage = NonNullable<z.infer<typeof tokenUsage>>;
