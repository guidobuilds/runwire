# Adapter: Codex

Status: beta, `adapterVersion: '1.0.0'`. Package `packages/adapter-codex`, read-only.

## Location

`$CODEX_HOME` or `~/.codex`, plus the homes the composition root passes in `extraHomes` (Orca keeps a
private Codex home). Files: `sessions/YYYY/MM/DD/rollout-<timestamp>-<uuid>.jsonl`, also compressed as
`.jsonl.zst`. Session id: `codex:<uuid>`. When one id exists in several files, plain JSONL wins over
compressed, then the larger file, then path order.

## Mapping

| Field | Source |
|---|---|
| parent, relation, depth | `parent_thread_id` or `source.subagent.thread_spawn` → `subagent`; only `forked_from_id` → `fork` |
| agent type | `agent_role`, else `guardian_review` |
| cwd, project, git, version | the session's own `session_meta`; the remote URL is only a grouping key |
| call steps | `token_count.last_token_usage` when the cumulative total changes; otherwise the delta |
| tokens | `uncached_input = input − cached`; reasoning is inside output; the session is the sum of its steps |
| model, mode, effort | `turn_context` |
| turns | `task_started`, else `user_message`, else `turn_id` |
| compactions | `compacted` records |
| tool steps | function, custom, shell, search and web calls, plus MCP and web events |
| error, duration | structured markers only (exit code, status, output header); otherwise unset |
| initiator | originator and source; subagents are machine-started |
| dispatch receipts | [orca.md](../orca.md) |

Categories: shell tools → `exec`; `apply_patch` → `write`; `view_image` → `read`; `tool_search` →
`search`; web → `web`; plan, goal and user input → `plan`; collaboration tools → `agent`; `mcp__*` → `mcp`.

Forks begin with a copy of the parent's history. Those records produce no steps, tokens or receipts, and
the session carries a `replayed-history-skipped` diagnostic.

## Not reported

- **Title:** Codex does not say whether a thread name was generated or typed by the user, so it is not read (D78).
- **Cost and cache write:** no usable value is stored.
- **`spawnCallId`:** it exists only in the parent's file.
- Commands and file changes inside code-mode `exec` are not separate steps.
- A user fork without a parent thread has no real sample; if it lacks a history marker, the parent's
  history could be counted twice.

## Fixtures

`fixtures/codex/<case>/home`: `small`, `subagents`, `fork`, `old-version`, `orca`, `canary`, `malformed`, `all`. All synthetic.
