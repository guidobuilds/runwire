# Architecture

> **Status: beta.** The contract and SQLite schema may change between 0.x releases.

The contract between `core` and the harness adapters. Decisions are `D<n>` in [DECISIONS.md](DECISIONS.md). Related: [PRODUCT.md](PRODUCT.md), [adapters/README.md](adapters/README.md), [adapters/claude-code.md](adapters/claude-code.md), [harness-survey.md](harness-survey.md).

## 1. Overview

Runwire reads harness session files from disk, read-only. Each adapter discovers its harness's sessions and returns one fully computed record per session. Core validates, persists to SQLite, links parents to children, and computes rollups and aggregates. Core never reads or interprets harness data.

```text
harness files on disk ──▶ adapter ──────────────▶ SessionBundle stream ──▶ core
~/.claude/projects/**     discover(ctx, known)     { project, session,        persist (SQLite)
                          computes everything       steps[], diagnostics[] }  link parent/child
                                                    one session at a time     rollups, aggregates
```

- The adapter owns all harness knowledge (D68). If core needs something the adapter does not deliver, the adapter changes.
- No shared metric math in core. The contract defines meaning; the test kit (§8) enforces it.
- Nothing leaves an adapter that is not on its allowlist (§7).

## 2. Packages and boundaries

```text
packages/core/                 types, SQLite store, import orchestrator, contract test kit, RunwireFs
packages/adapter-claude-code/  Claude Code adapter
packages/adapter-opencode/     OpenCode adapter
packages/adapter-pi/           Pi and Gentle Shell adapters
packages/adapter-codex/        Codex adapter
packages/orchestrator-orca/    Orca session links ([orca.md](orca.md))
packages/cli/                  composition root (D76): adapter registry + the `runwire` command
packages/server/               local HTTP API over SQLite; also serves the web UI in release binaries (D108)
packages/web/                  web explorer; talks to the server over HTTP only
scripts/                       dev server, release build, smoke test and installers ([releasing.md](releasing.md))
fixtures/<harness>/            redacted sessions: versions, subagents, canary, malformed
```

| Package | May import |
|---|---|
| `core` | nothing from the repo |
| `adapter-*` | `@runwire/core` only (never another adapter) |
| `orchestrator-*` | `@runwire/core` only |
| `server` | `@runwire/core` only |
| `cli` | `@runwire/core`, `@runwire/adapter-*`, `@runwire/orchestrator-*` and `@runwire/server` — the only package that knows which adapters and link sources exist |
| `web` | no runtime repo imports; it talks to the server over HTTP |

Enforced by `.dependency-cruiser.cjs` inside `bun run lint`.

## 3. Contract

TS names are camelCase; the SQL columns in §5 are the same names in snake_case.

```ts
interface HarnessAdapter {
  id: string;                          // adapter id, e.g. 'claude-code'
  displayName: string;
  adapterVersion: string;              // bump when a mapping changes
  capabilities: readonly Capability[];
  allowlist: Projection;               // §7
  probe(ctx: AdapterContext): Promise<{ installed: boolean; roots: string[]; notes: string[] }>;
  discover(ctx: AdapterContext, known: Known): AsyncIterable<SessionBundle>;
  // Optional explicit existence check. When undefined, CORE falls back to
  // fs.stat(sourceLocator ?? sourceId) — the filesystem heuristic the Claude
  // adapter relies on. A DB-backed adapter returns true (retain) on any
  // DB open/read/stat error and only false (delete) on a CONFIRMED absent
  // source, so a transient error never mass-deletes.
  sourceExists?(ctx: AdapterContext, source: SourceRef): Promise<boolean>;
}

type SourceRef = { sourceId: string; sourceLocator?: string };
// The effective source id (sourceId ?? sourcePath) → what core already stored.
type Known = Map<string, { size: number; mtime: number }>;

type AdapterContext = {
  home: string; platform: NodeJS.Platform; env: Record<string, string | undefined>;
  fs: RunwireFs;                         // read-only: stat, readdir, readFile, openStream, openSqliteReadonly; core exports readLines(stream) over openStream
  privacy: { titles: boolean };
  log: Logger;
};

// RunwireFs absence semantics: `stat`/`readFile` return `undefined` and `readdir`
// returns `[]` ONLY for ENOENT/ENOTDIR ("no such source"). Every other failure
// (EACCES, EIO, ...) is rethrown, so a permission/I-O error can never masquerade
// as a vanished source and let discovery report an incomplete tree as complete.

type Capability =
  | 'usage.perCall' | 'usage.cumulative' | 'usage.cacheWrite' | 'usage.reasoning'
  | 'timing' | 'model' | 'mode' | 'effort' | 'version' | 'turns' | 'toolCalls' | 'compactions'
  | 'subagents' | 'cost' | 'title' | 'git' | 'initiator'
  | 'steps.errors' | 'steps.harness' | 'steps.toolDurations';

type SessionBundle = {
  project: Project; session: Session; steps: Step[]; diagnostics: Diagnostic[];
  dispatchReceipts?: DispatchReceipt[];  // work this session dispatched through an orchestrator (orca.md)
};

type Project = {
  key: string;                         // normalized remote → repo root → cwd (D8, D9)
  name: string;                        // repo name or last path segment
  repoRoot?: string; worktree?: string;
  identity: 'remote' | 'repo-root' | 'cwd';
};

type Session = {
  id: string;                          // `${harness}:${sourceId}`, stable across imports
  harnessId: string; projectKey: string;
  parentId?: string; relation?: 'subagent' | 'teammate' | 'fork'; depth: number; agentType?: string;
  spawnCallId?: string;                // the parent's tool call_id that spawned this child; core fills steps.child_id from it
  title?: string;                      // only when ctx.privacy.titles (D7)
  cwd?: string; gitBranch?: string; gitCommit?: string;
  startedAt?: string; endedAt?: string; durationMs?: number;                  // ISO-8601 UTC
  modelPrimary?: string; modelChanges?: number;
  modePrimary?: string; modeChanges?: number; effort?: string;
  uncachedInput?: number; cachedInput?: number; cacheWrite?: number; output?: number; reasoningOutput?: number;
  turns?: number; apiCalls?: number; toolCalls?: number; compactions?: number;
  costUsd?: number;                    // harness-reported only, never computed
  initiatorKind?: 'human' | 'machine' | 'unknown'; initiatorSurface?: string; initiatorAutomation?: string;
  resumed?: boolean; forkedFrom?: string;
  harnessVersionFirst?: string; harnessVersionLast?: string;
  sourceId?: string;                   // opaque namespaced identity (defaults in CORE to sourcePath)
  sourceLocator?: string;              // optional physical locator (defaults in CORE to sourcePath)
  sourcePath: string; sourceSize: number; sourceMtime: number;
};

// effectiveSourceId(session)     = session.sourceId ?? session.sourcePath
// effectiveSourceLocator(session) = session.sourceLocator ?? session.sourcePath
// For a filesystem source (Claude) both reduce to sourcePath → today's behavior
// preserved exactly. For a DB-backed source (OpenCode) sourceId is explicit and
// sourceLocator is the DB file path.

type StepKind = 'call' | 'tool' | 'turn' | 'harness' | 'compaction' | 'model-change' | 'mode-change';
type ToolCategory = 'read' | 'write' | 'exec' | 'search' | 'plan' | 'agent' | 'web' | 'mcp' | 'skill' | 'other';

type Step = {
  sessionId: string; seq: number; at?: string; kind: StepKind;
  model?: string;                                                              // call
  toolCategory?: ToolCategory; toolName?: string; callId?: string;             // tool; harness uses toolName = event name
  mcpServer?: string; mcpTool?: string;                                         // tool (mcp) — normalized identity from a proven mcp__server__tool name; both-or-neither, toolName kept raw
  skillName?: string;                                                          // tool (skill) — metadata only, never the rest of input (D7)
  childId?: string;                                                            // tool (agent) — filled by core, §6
  durationMs?: number; error?: boolean;                                        // tool, turn
  uncachedInput?: number; cachedInput?: number; cacheWrite?: number; output?: number; reasoningOutput?: number;  // call
  compactionTrigger?: string; preTokens?: number; postTokens?: number;         // compaction
  fromValue?: string; toValue?: string;                                        // model-change, mode-change
};

type Diagnostic = { level: 'info' | 'warn' | 'error'; code: string; message: string; line?: number; count?: number };
```

## 4. What an adapter computes

| Field | Definition |
|---|---|
| dedup | One usage per API request (e.g. Claude Code `requestId`). Duplicates count once everywhere. |
| `uncached_input` … `reasoning_output` | Σ over deduped API requests, canonical names per D5. |
| `api_calls` | Number of deduped API requests. |
| `model_primary`, `model_changes` | Model with the most `output` tokens; transitions in source order. |
| `mode_primary`, `mode_changes` | Most frequent mode; transitions in source order. |
| `turns` | Human prompts. |
| `tool_calls`, `compactions` | Number of `tool` / `compaction` steps. |
| `started_at`, `ended_at`, `duration_ms` | First and last timestamp in the source; `duration_ms = ended − started`. |
| `harness_version_first/last` | First and last version seen. |
| `initiator_*` | Per D47/D48. |
| `title` | Only if `ctx.privacy.titles`. |
| `steps` | Source order, `seq` from 0. `call` carries its own usage; `tool` carries `call_id`, `error`, `duration_ms` from the paired result. |
| `skill_name` | Tool steps of category `skill` carry the skill name (`message.content[].input.skill`); metadata only, never the rest of the tool_use `input` (D7). |
| `mcp_server`, `mcp_tool` | Tool steps of category `mcp` carry the normalized identity parsed from a proven `mcp__server__tool` name (exactly three nonempty `__` segments; `plugin_engram_engram` is a valid server). Both fields are present together or both absent; the raw `tool_name` is always preserved, and an ambiguous/malformed name has no fabricated identity. Metadata only: never args/output. |
| `session_tool_counts` | `tool` steps tallied per `tool_category`. |
| `parent_id`, `relation`, `agent_type`, `depth` | From the harness's own linkage (e.g. subagent directory, `.meta`). |
| project | Per D8/D9: normalized remote → repo root → cwd, via `ctx.fs` only. |
| `cost_usd` | Harness-reported only. |
| diagnostics | Fixed code + message, never content. A malformed record yields a diagnostic, not an exception. |

Invariant: per token field, Σ over `call` steps = the session's value.

## 5. SQLite schema

```sql
harnesses(id PK, display_name, adapter_version, capabilities, imported_version)
projects(key PK, name, repo_root, worktree, identity)
models(id PK, provider TEXT NULL, name NOT NULL)  -- identity (provider, name); name = exact raw harness string
sessions(id PK, harness_id → harnesses, project_key → projects, parent_id → sessions, relation, depth, agent_type, spawn_call_id,
         title, cwd, git_branch, git_commit, started_at, ended_at, duration_ms,
         model_primary_id → models, model_changes, mode_primary, mode_changes, effort,
         uncached_input, cached_input, cache_write, output, reasoning_output,
         turns, api_calls, tool_calls, compactions, cost_usd,
         initiator_kind, initiator_surface, initiator_automation, resumed, forked_from,
         harness_version_first, harness_version_last,
         source_id UNIQUE, source_locator,          -- effective source identity + physical locator (see §3); backfilled from source_path
         source_path UNIQUE, source_size, source_mtime)
steps(session_id → sessions, seq, at, kind, model_id → models, tool_category, tool_name, mcp_server, mcp_tool, skill_name, call_id, child_id, duration_ms, error,
      uncached_input, cached_input, cache_write, output, reasoning_output,
      compaction_trigger, pre_tokens, post_tokens, from_value, to_value, PK (session_id, seq))
session_tool_counts(session_id → sessions, category, count, PK (session_id, category))
diagnostics(session_id → sessions, level, code, message, line, count)
rollups(session_id PK → sessions, uncached_input, cached_input, cache_write, output, reasoning_output,
        api_calls, tool_calls, compactions, descendants)          -- inclusive totals, recomputed by core after each import
dispatch_receipts(session_id → sessions, source, dispatch_id, call_id, called_at, returned_at, PK (session_id, source, dispatch_id))
session_links(id PK, source, at, dispatch_id, message_type,
        recorded_kind, from_* / to_* native ids and missing reasons,            -- evidence, kept across imports
        kind, status, reason, from_session_id, to_session_id, from_step_seq)    -- recomputed each import; no FK, a session may be missing
```

| `steps.kind` | Columns used |
|---|---|
| `call` | `model_id`, `uncached_input` … `reasoning_output` |
| `tool` | `model_id`, `tool_category`, `tool_name`, `mcp_server`, `mcp_tool`, `skill_name`, `call_id`, `child_id`, `duration_ms`, `error` |
| `turn` | `duration_ms`; `at` is when the turn started |
| `harness` | `tool_name` (event name, e.g. `hook:PreToolUse`) |
| `compaction` | `compaction_trigger`, `pre_tokens`, `post_tokens` |
| `model-change`, `mode-change` | `from_value`, `to_value` |

- Typed nullable columns, no JSON blobs: waste-pattern queries (D51) are plain SQL.
- `sessions` holds exclusive values only. Derivable data (`model.all`, `children[]`, `cwd.all`) is not stored.
- Model identity is normalized: `models.name` is the exact raw harness model string (the canonical key; reserved names such as `unknown`/`other` are stored as-is), and `steps.model_id` / `sessions.model_primary_id` are hard FKs to `models(id)`. The legacy text columns (`steps.model`, `sessions.model_primary`) no longer exist; a NULL model stays a NULL id. Identity is `(provider, name)`: `provider` is the serving provider the harness reported (e.g. `nan`, `openai`, `openai-codex`), NULL when it does not report one (Claude Code). The same name from two providers coexists; the unique constraint lives in two partial unique indexes (`(provider, name)` where provider is not null, `(name)` where it is null) because SQLite UNIQUE treats NULLs as distinct.
- `harnesses.adapter_version` is the installed adapter metadata, rewritten on every run. `harnesses.imported_version` is a separate nullable completion marker: the adapter mapping version whose full historical import last finished cleanly (D82). The marker is read before the metadata upsert and only advances after a fully clean import, so the two must not be conflated.
- NULL is the empty state (D72).
- `openStore` sets WAL, `synchronous = NORMAL` and a 5 s `busy_timeout`. A transaction that reads before it writes starts with `BEGIN IMMEDIATE`: SQLite does not wait when a read lock is upgraded. Lookups by effective source use an index on `COALESCE(source_id, source_path)` (D113).

### Session summary counts

The session-summary DTO (`ApiSessionSummary`, read layer) exposes four
read-time tree counts. None is stored; all are computed per request and
batched over the requested page/slice — never one query per row.

| DTO field | Meaning |
|---|---|
| `childCount` | Every immediate child regardless of `relation`. |
| `subagentChildCount` | Immediate children with `relation = 'subagent'`. |
| `descendantCount` | Every descendant (`rollups.descendants`, all relations). |
| `subagentDescendantCount` | Descendants with `relation = 'subagent'`, self excluded. Traversal follows every `parent_id` edge regardless of `relation`, so a teammate/fork branch neither counts itself nor prunes the walk to its own subagent children. Cycle-guarded. |

Two more fields come from `session_links` and are independent of the tree: `launchedBy` (the session that
launched this one through an orchestrator, or `null`) and `launchedCount` (how many sessions it launched).
They change no other field (D100).

`childCount`/`descendantCount` are unchanged; the two subagent counters are
additive. The web sessions table surfaces them as the display-only (not
sortable) `Direct` and `Full tree` columns.

### Session activity and list ordering

`ApiSessionSummary`/`ApiSessionDetail` carry `lastActivity: string | null`:
`MAX(ended_at)` across the session **and every descendant** — the same
tree-inclusive walk as the subagent counts, independent of own/inclusive
metric scope. The session's own `startedAt` seeds the value **only** when the
whole subtree has no `ended_at` at all (an empty or still-open tree);
`source_mtime` is never consulted. `null` means nothing in the tree ever
reported a timestamp.

`GET /api/sessions` defaults to newest activity first (`lastActivity DESC,
id ASC`) when no `sort` is sent. `sort=lastActivity` and `sort=-lastActivity`
are supported; every order ends with `id` as a deterministic tie-break.

The web sessions table mirrors that contract: the `Last Activity` column is
sortable, `Started At` is retained, and while the client sort is unset the
`null` state means "the server default" — the `Last Activity` header renders
the descending indicator instead of unsorted, and the 3-state header cycle
(`asc -> desc -> default`) is unchanged. In the dashboard, both date columns
render relative to now and toggle independently: clicking any date — Enter or
Space on a focused date works the same way — switches every date in that one
column to the exact local date+time, and activating again switches it back.
Hover never changes the format, and the column's mode stays put while the
table is mounted (refetches included) but is intentionally not persisted
across reloads. The profile header's `Started` keeps the older per-cell
interaction: hovering one temporarily reveals the exact local date+time, and
clicking pins that single field until it is clicked again. One shared page
clock keeps every relative date current, and null/invalid values render an em
dash with no control. The Events table, Context columns and chart axes are
unchanged.

## 6. Import flow

```text
importAll({ adapters, linkSources, db, ctx }) — adapters come from the composition root (D76), never from core
for each adapter:
  marker = SELECT imported_version FROM harnesses WHERE id = adapter.id   -- READ BEFORE the metadata upsert
  upsert harnesses SET adapter_version = adapter.adapterVersion           -- installed metadata, marker untouched
  refresh = marker IS NULL OR marker <> adapter.adapterVersion            -- D82
  known  = SELECT COALESCE(source_id, source_path), COALESCE(source_locator, source_path),
                  source_size, source_mtime FROM sessions WHERE harness_id = adapter.id
           -- keyed by the EFFECTIVE source id (sourceId ?? sourcePath); root-scoped by the PHYSICAL locator
  for await bundle of adapter.discover(ctx, refresh OR --force OR --no-titles ? empty : known):
    validate → upsert project, models, session, steps, session_tool_counts, diagnostics   (one transaction per bundle)
    emitted.add(effectiveSourceId(bundle.session))
  remove    known-but-unemitted sources that no longer exist, with their steps/counts/diagnostics.
            Only on a COMPLETE scan: a failed bundle or `error`-level diagnostic leaves stored history
            intact rather than pruning sources this incomplete run simply did not enumerate. The
            existence test is adapter-answered: adapter.sourceExists(ctx, {sourceId, sourceLocator})
            when present, else fs.stat(sourceLocator ?? sourceId) (the Claude filesystem heuristic).
            Removal is only computed after the discover stream completes without throwing — a mid-stream
            discover() throw keeps what was persisted and skips removal. A DB-backed sourceExists returns
            true (retain) on any DB open/read/stat error and false (delete) only on a CONFIRMED absent source,
            so a transient error or an unreadable store never mass-deletes.
            A filesystem adapter keeps this safe from the other side: it revalidates its probed root
            before the walk ends and rejects a parent-enumerated directory that vanished, or any
            EACCES/EIO stat/readdir; that throw also skips removal. Truly optional absent paths
            (a missing subagents/ dir or .meta.json) stay tolerated.
  mark      only when the stream enumerated, every bundle validated/persisted with no failed bundle and no
            `error`-level diagnostic, and removal finished: UPDATE harnesses SET imported_version = adapter.adapterVersion
            otherwise (failed bundle, error diagnostic, throw, cleanup failure): UPDATE ... SET imported_version = NULL
            so the next scan re-discovers instead of trusting a marker an earlier success left at this version
  link      parent_id from bundles; for a flattened depth-2+ child, recover its immediate parent when exactly one
            agent step at depth N-1 in the same tree owns its spawn_call_id; steps.child_id = the child whose spawn_call_id equals that step's call_id
            depth as declared by the adapter; unresolved parent → diagnostic `orphan-child`, child kept as a root
  links     for each link source: probe, read, upsert session_links; then resolve every link from the database
            (orca.md). A failing source is reported and stops nothing. Links never touch parent_id or rollups (D100)
  rollups   exclusive = the row; inclusive = row + all descendants (turns copied from the root, not summed)
  aggregates per project and per harness, from root sessions
```

A mapping-version change (an adapter bump) or a legacy store whose marker is NULL
performs ONE bounded full historical reimport for that adapter: every existing source
is re-read and re-persisted even when its size/mtime are unchanged, because the
`imported_version` marker is read before `upsertHarness` rewrites `adapter_version` and
the refresh bypasses the size/mtime cache (the next server scan runs the same
`importAll`, so it inherits the refresh automatically). Once a fully clean run completes,
the marker catches up and ordinary incremental behavior resumes. An incomplete run does NOT
leave an apparent success behind: a mid-stream `discover()` throw deletes nothing and CLEARS
the marker, and a failed bundle or `error`-level diagnostic also clears it and prunes nothing, so the next run
bypasses the size/mtime cache and retries rather than skipping a source whose re-read failed
while an earlier success had already set the marker to the running version. `warn`/`info`
diagnostics (e.g. a tolerated malformed-line fixture) do not block completion, so a
known-tolerated warning never causes a retry loop.

Rollups are a table (`rollups`, §5) recomputed by core after each import: inclusive = own row + all descendants for the token fields, `api_calls`, `tool_calls`, `compactions`; `descendants` is a count; `turns` is not rolled up (read it from the root row). Aggregates are SQL views (`project_aggregates`, `harness_aggregates`) over root sessions joined with `rollups`. `importAll` returns an `ImportReport { perAdapter: { discovered, imported, skipped, removed, failed }, durationMs }`.

Foreign-key policy: `sessions.model_primary_id` and `steps.model_id` are hard FKs to `models(id)`, so every distinct (provider, name) pair is upserted into `models` inside the same persist transaction, before the session/step rows, and can never be missing at insert. `sessions.parent_id` and `steps.child_id` stay plain indexed columns with no foreign key: bundles stream in arbitrary order, so a child may be persisted before its parent and a self-referencing FK would reject a valid import. Migrating an existing store to this shape is a guarded one-transaction rebuild: it rebuilds `steps`/`sessions` only when they still carry the text columns (or lack the id columns), runs with `PRAGMA foreign_keys = OFF` (a no-op inside a transaction, so it is toggled outside and restored after), copies every row verbatim (text model resolved to `models.id`, NULL preserved), recreates the dropped indexes, and finally throws if `PRAGMA foreign_key_check` reports any violation rather than silently corrupting the store. The same guarded rebuild applies to a pre-provider `models` table: its inline `UNIQUE(name)` is replaced by the `(provider, name)` body with ids preserved and `provider` NULL, before any insert runs.

## 7. Privacy

| Mechanism | Rule |
|---|---|
| Allowlist as data | `allowlist: Projection` names the only keys kept from a raw record; applied before Zod validation. |
| Reads before projection | Two narrow extractors read the raw record first and discard it. Dispatch receipts (Claude Code, Codex) let out only dispatch ids, the call id and two timestamps ([orca.md](orca.md)). Codex error detection lets out one boolean per tool result. |
| Link sources | Every column is named in SQL and JSON columns are read field by field. Only ids, enums and timestamps are kept (D101). |
| Canary fixture | `fixtures/<harness>/canary/`: every content field = `RUNWIRE_CANARY_<n>`. The sentinel must appear in no bundle field. |
| Diagnostics | Fixed code + message (≤ 200 chars, no newlines); never record content. |
| Titles | Written only when `ctx.privacy.titles` at import; otherwise never on disk (D7, D71). |
| Skill name | Metadata only; only `message.content[].input.skill` is read — the rest of a tool_use `input` is never read. |
| MCP identity | Metadata only; the normalized `mcp_server`/`mcp_tool` pair is parsed from the tool name (a tool identity string), never from tool args or output. |
| Paths | `source_path` and `cwd` are metadata. |

## 8. Contract test kit

`@runwire/core/test-kit`. Every adapter must pass, on its fixtures:

| Check | Fails when |
|---|---|
| schema | a bundle does not validate against core's schema |
| canary | the sentinel appears in any bundle field |
| malformed | the malformed fixture throws instead of yielding diagnostics |
| stable ids | two runs give different `session.id`s, or `known` with matching size/mtime does not skip the source |
| totals | Σ `call` step tokens ≠ session tokens for any field |
| steps | `seq` is not contiguous from 0 in source order |
| capabilities | a capability is declared but never observed, or a field is emitted without its capability |

## 9. Commands

| Command | Does |
|---|---|
| `bun install` | install |
| `bun run test` | `bun test` in every package — never bare `bun test` at the root |
| `bun run typecheck` | `tsc --noEmit` per package |
| `bun run lint` | Biome + dependency-cruiser boundaries |
| `bun run runwire import [--adapter <id>] [--home <dir>] [--db <path>] [--no-titles] [--force]` | Imports every registered adapter (or just `--adapter`) into `~/.runwire/runwire.db` (`--db` overrides, `--db :memory:` allowed); `--force` bypasses the size/mtime cache and recomputes every source; prints the `ImportReport` to stderr; exits 1 if any adapter errored or a bundle failed validation, else 0. |
| `bun run runwire discover --adapter <id> [--home <dir>] [--json]` | Streams the named adapter's bundles read-only, without touching the store; `--json` writes one `SessionBundle` per line (NDJSON) to stdout and nothing else, so the output can be piped straight into a file or `jq`. |
| `bun run runwire serve [--db <path>] [--host <host>] [--port <n>] [--no-titles] [--expose]` | Starts the local HTTP API. It reads SQLite live per request and never watches the database. `POST /api/scan` runs the same import as `runwire import`. |

## 10. Open items

- Codex and Grok Build adapters, and the contract changes they force.
- A stable published package surface; everything is currently run from a clone.
- The web explorer is beta and some panels are still being designed.
