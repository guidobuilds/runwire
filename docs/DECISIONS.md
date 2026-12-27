# Decisions

Numbered `D<n>`; numbers are stable. Only decisions still in force are listed; the rest are summarized in one line at the end.

## In force (design review 2026-08-29/30 unless dated)

| # | Topic | Decision |
|---|---|---|
| 1 | Audience | Dogfood first (maintainer's machine, all harnesses installed), designed for distribution. |
| 4 | Identity under resume/fork | One source file (or DB row) = one session. `resumed` / `forked_from` when the harness exposes them. |
| 5 | Token model | Canonical fields: `uncached_input`, `cached_input`, `cache_write`, `output`, `reasoning_output` (⊂ `output`). Each adapter documents its mapping; OpenAI-style (`cached ⊂ input`) adapters derive `uncached_input = input − cached`. |
| 7 | Titles | Harness-generated titles are the single content-derived exception to metadata-only. A privacy setting disables them. |
| 8 | Git metadata | Branch and commit hash are allowed. Remote URL is a grouping key only; the repo name is what gets displayed. |
| 9 | Project identity | Read-only fs checks outside harness dirs (find `.git`, read the remote URL) to group by repo/worktree. A setting disables it (fallback: cwd = project). |
| 11 | Antigravity | Out of scope. No local trajectory store found. |
| 12 | Windows | In scope. |
| 16 | Repo layout | Bun workspaces: `packages/core`, `packages/adapter-*` (updated 2026-09-04). |
| 17 | Fixtures | Redacted real sessions committed under `fixtures/<harness>/`. |
| 19 | Refresh | Manual rescan only. No file watching. |
| 21 | Schema strictness | Loose Zod schemas (optional fields, passthrough). Version-gated field maps inside one adapter. Unknown record types are counted, not errors. |
| 25 | Harness order | Claude Code → Codex → Grok Build → OpenCode → Pi → Gentle Shell. (OpenCode shipped 2026-09-05; Pi shipped 2026-09-10 with D78–D81; Gentle Shell 2026-10-22 with D84–D88 and its 4.7.0/Pi 1.5.0 delta 2026-11-10 with D89–D90; Codex/Grok remain planned.) |
| 26 | Docs | Under `docs/`. |
| 27 | Name / license | Runwire, MIT. |
| 31 | Tool categories | Each adapter maps tool names to `read`, `write`, `exec`, `search`, `plan`, `agent`, `web`, `mcp`, `skill`, `other`. Tool inputs/outputs never leave the adapter. |
| 47 | Initiator signal (2026-09-01) | Classify `human` \| `machine` \| `unknown` per session from Claude Code's record-level `entrypoint` and the presence of an `agent-setting` record (payload never read). `promptSource` is not classified on (`sdk` is ambiguous). |
| 48 | Initiator rule | `unknown` and absent both count as not machine-initiated; a filter may hide only sessions positively known to be machine-started. |
| 51 | Waste-pattern catalog (2026-09-03) | Target signals: (1) repeated automatic compaction; (2) mid-session model switching; (3) expensive model on cheap-category work (needs a relative model-cost notion — open); (4) heavy MCP usage; (5) no skill usage (neutral fact); (6) root never delegates and exhausts its own context. |
| 52 | Judgment principle | A flag reports scale and who/what controlled the outcome (e.g. compaction trigger) next to the number — never a bare threshold. Evidence, not verdict. |

## Tooling

| Topic | Decision | Why |
|---|---|---|
| Lint/format | Biome | One tool, fast, Bun-friendly. |
| Zod | v4 | Current major. |
| TypeScript | Pinned 6.0.3 | TS 7 removed `baseUrl` and `dependency-cruiser@18` lacks TS7 support (the boundary check silently cruised 0 modules). |
| Path aliases | `tsconfig.base.json` `paths` for `@runwire/core` (no `baseUrl`) | Bun creates no `node_modules/@runwire/*` symlinks; `tsc` and `dependency-cruiser` need the alias. |
| Nested subagent parent | Every Claude Code subagent attaches to the root; `depth` is recorded. Exact parent for depth > 1 is a later refinement. | Needs tool-result linkage; not needed for totals. |

## Reset (2026-09-04)

| # | Topic | Decision |
|---|---|---|
| 66 | Scope reset | Repo = `packages/core` + `packages/adapter-claude-code`. `web` (front) and `api` (backend) are future layers. Everything else deleted 2026-09-03 (`7e66735`). |
| 67 | Purpose | Runwire makes the token/time waste of a developer's hand-built agent harness visible. D51/D52 stand. Analysis is global across all sessions (supersedes D53) because SQLite holds everything. |
| 68 | Responsibility inversion | The adapter discovers and returns fully computed per-session records conforming to core's contract; core never interprets raw harness data, and if it needs more, the adapter changes. Each adapter computes its own dedup, primary model, totals and project identity — no shared math library in core; the contract defines meaning, the test kit enforces it (supersedes D20). |
| 69 | Adapter interface | `id`, `displayName`, `adapterVersion`, `capabilities`, `allowlist`, `probe(ctx)`, `discover(ctx, known): AsyncIterable<SessionBundle>` with `known: Map<sourcePath, { size, mtime }>` = what core already stored, so the adapter skips unchanged sources (its call — a subagent is reprocessed with its parent). `SessionBundle = { project, session, steps[], diagnostics[] }`, streamed one at a time; project identity resolved by the adapter per D8/D9. |
| 70 | Core scope | Core = types, SQLite schema/store, import orchestrator (discover → persist → link → rollups → aggregates), contract test kit, read-only fs (`RunwireFs`, line streaming). Dropped: `RunwireEvent`, `reduce()`, `trace()`, in-memory store, scan pipeline — that logic moves into the Claude Code adapter. |
| 71 | SQLite now | `bun:sqlite`, no new deps. Eager full import; incremental via `known`. Titles (D7) are written only if privacy allows at import time — what is not on disk cannot leak. DB location: `~/.runwire/runwire.db`. |
| 72 | No confidence | Plain nullable columns; `Metric<T>`, `confidence`, `source`, `note` removed; NULL is the empty state. Diagnostics stay as data (code + message per session) and feed nothing. Supersedes D22, D36. |
| 73 | Naming | `SessionSummary` → `Session`; `SessionTrace`/`TraceStep` → `Step`; `SourceRef` folded into `Session` (`source_path`, `source_size`, `source_mtime`); `RunwireEvent` gone. D5 token names stay. `sessions` holds exclusive values only; rollups are core's. |
| 74 | Schema | Tables `harnesses`, `projects`, `sessions`, `steps`, `session_tool_counts`, `diagnostics` — typed nullable columns per step `kind`, no JSON blob, so waste-pattern queries are plain SQL ([ARCHITECTURE.md §5](ARCHITECTURE.md#5-sqlite-schema)). Step kinds: `call`, `tool`, `turn`, `harness`, `compaction`, `model-change`, `mode-change`. Derivable data (`model.all`, `children[]`, `cwd.all`) is not stored. |
| 75 | Docs reset | Obsolete docs deleted; remaining docs rewritten concisely around the new contract. |
| 76 | Composition root | A minimal `packages/cli` (`@runwire/cli`) is the only package that imports adapters: it holds the adapter registry (`adapters: HarnessAdapter[]`) and the `runwire` command(s), and core's import orchestrator takes `adapters` as a parameter. Boundaries: `cli` may import `core` and `adapter-*`; `core` still imports nothing from the repo; adapters still import only `core`. |
| 77 | `/api/sessions` query + pagination | `GET /api/sessions` supports `harness`/`startedAfter`/`model` filters (AND) and offset pagination (`limit` default 50, max 200; `offset` default 0). Unknown, duplicate, or invalid query params ⇒ `400` `{ error: 'invalid query parameter', parameter }`. Returns `{ items, total, limit, offset }` where `total` is the pre-pagination COUNT of the filtered root set; `model` matches the root OR any descendant; `startedAfter` is exclusive (`started_at > value`) and a `NULL` `started_at` never matches; `limit`/`offset` echo the effective values. `GET /api/sessions/{id}` unchanged. All API routes are served exclusively under `/api`; legacy un-prefixed `/sessions*`, `/session-profiles*` and `/` are not exposed. |
| 78 | Titles/Pi | `session_info.name` is **user-authored** (`/name`, `--name`, `pi.setSessionName()`); D7's exception covers **harness-generated** titles only, so Pi does not declare `title` and never reads the name — consistent with Claude Code excluding the user-authored `agentName`. |
| 79 | Skills/Pi | `skill` is **not declarable**: a skill is not a tool (the model loads `SKILL.md` via `read`/`bash`, or `/skill:<name>` expands into a user message). Attribution is unreachable without reading tool arguments (D7/D31). The §6.3(b) path (match `read`-argument paths against skill dirs; precedent: Claude's `input.skill`) remains a future option requiring its own explicit D7-extending decision. |
| 80 | modelPrimary/Pi | Bare `responseModel ?? model` (Pi's own precedence), no provider prefix, for cross-harness comparability with the Claude/OpenCode rows. Revisit only if a `provider` column is ever added. |
| 81 | Extension state/Pi | Scan **only** `<agentDir>/sessions` (`PI_CODING_AGENT_DIR` / `PI_CODING_AGENT_SESSION_DIR` honored); `gentle-agents/` and every other extension dir stay out of scope. `subagent_run`/`subagent_list_agents` are counted as `agent`-category tool steps (delegation counted, not linked; `subagents` undeclared). Documented seam: a future `PiLinkSource` interface (`taskId` → `{ parentId, sourcePath, agentType }`) that would not touch `compute.ts`. |
| 82 | Adapter mapping-version refresh | `harnesses.adapter_version` stays the installed metadata; a separate nullable `harnesses.imported_version` marks the adapter mapping version whose full historical import last COMPLETED. `importAll` reads the marker BEFORE `upsertHarness` rewrites the installed version, and a NULL marker (a store predating this feature) or one differing from `adapter.adapterVersion` bypasses the size/mtime cache once for that adapter — re-reading and re-persisting every existing source (`importAll`, so the next server scan inherits it, no separate path). The marker only advances after a run that enumerated the whole stream, validated/persisted every bundle with no failed bundle and no `error`-level diagnostic, and finished vanished-source cleanup; any incomplete run (failed bundle, error diagnostic, thrown discover/persist/cleanup, probe/upsert error) instead CLEARS the marker to NULL, so a marker an earlier success left equal to the running version can never make the next same-version scan skip a cached source whose re-read just failed. `warn`/`info` diagnostics (e.g. tolerated malformed-line fixtures) do not block completion, so a known-tolerated warning cannot cause a retry loop. The refresh is a bounded, one-time reimport per adapter: once a fully clean run completes, ordinary incremental behavior (`known`, `--force`, `privacy.titles`) resumes unchanged. |
| 83 | Fail-closed filesystem discovery | Discovery must not confuse "unreadable" with "gone", because a version refresh bypasses the `known` cache and would otherwise prune every source it merely failed to read and record success. Two guards: (1) `RunwireFs` reports absence only for ENOENT/ENOTDIR — `stat`/`readFile` return `undefined` and `readdir` returns `[]` for those, while EACCES/EIO and any other error are rethrown; `createBunFs` takes an optional injected I/O seam so tests can raise EACCES/EIO deterministically without relying on filesystem permissions a privileged user bypasses. (2) A filesystem adapter revalidates its probed root before the walk ends and rejects a directory the parent enumeration returned that vanished before its own listing; the throw reaches `importAll`'s catch, which skips vanished-source removal and clears the marker. Truly optional absent paths stay tolerated (Claude's `subagents/` dir and `.meta.json`; Pi's absent project dirs). Deliberately NOT covered: an atomic snapshot — a root removed between the final stat and cleanup is still a race, documented rather than papered over. |

## Gentle Shell (2026-10-22)

| # | Topic | Decision |
|---|---|---|
| 84 | Pi-family package | Gentle Shell is its own harness (`gentle-shell`, display name “Gentle Shell”), registered after Pi (D25). Layout: `packages/adapter-pi` exports `createPiAdapter()` and `createGentleShellAdapter()`, with `src/pi/` and `src/gentle-shell/` modules. No import-boundary change: adapters still import only core; CLI is the composition root. |
| 85 | Gentle Shell children | Import children from every configured `gentle-agents/sessions` tree, including both the isolated Gentle home and the user's Pi home. The task ledger supplies link metadata only; its `tokens`, `cost`, `turns` and `toolCalls` aggregates are never used. A pruned/missing ledger entry leaves a counted, unlinked root with a diagnostic, not a dropped child. |
| 86 | Gentle Shell initiator | Declare `initiator`: children are `machine` / `subagent-dispatch`; parents stay NULL (unknown). The full `adapterContract` on `fixtures/gentle-shell/all` accepts this mix, including all-NULL parents; no Pi-parity fallback is needed. |
| 87 | Gentle Shell unavailable signals | Do not declare `mode`, `version`, `title` or `git`. Header version 3 is a format version, not a CLI version. No per-session permission mode, harness-generated title or git branch/commit is persisted; user-authored names remain excluded (D7/D78). |
| 88 | Home-scoped attribution | Option A (home-scoped): `~/.pi/agent/sessions` belongs to `pi`; the Gentle home's `sessions` and every configured `gentle-agents/sessions` tree belong to `gentle-shell`. Shared-home parents remain `pi` even when launched by Gentle Shell: this is a documented attribution gap, not a fingerprint split. If exact historical re-attribution becomes necessary, evaluate B′ (fingerprint + negative cache) before C (harness-family contract). `spawnCallId` is derived only from gentle-shell-owned parents; for `pi:` parents it stays NULL. No cross-read of another adapter's session files. See [adapters/gentle-shell.md §5–§6](adapters/gentle-shell.md#5-subagents--the-reason-this-is-a-separate-harness). |

## Gentle Shell 4.7.0 / Pi 1.5.0 delta (2026-11-10)

| # | Topic | Decision |
|---|---|---|
| 89 | Fork links only to imported sessions | A Pi 1.5.0 header `parentSession` (fork/clone) becomes `relation: 'fork'` + `forkedFrom` **only when** its basename uuid is one of the sessions this adapter is importing (its own parents plus every child candidate, both enumerated before the first bundle so the uuid set is complete). Otherwise the session imports as a root with an info `unresolved-parent-session` (count only; the referenced path never enters a bundle) and no relation. Rationale: in shapes B/C the referenced uuid can belong to a `pi:` session this adapter deliberately does not own (D88), so linking it would claim another harness's row; a link to a row that is never imported is worse than an honest diagnostic. Contrast Pi, which keeps linking unconditionally because there the parent file is always Pi's own ([adapters/pi.md §5.3](adapters/pi.md)). |
| 90 | 4.x metadata: secondary receipt linkage and bounded published-state marker | (a) `gentle-pi.review-reminder-receipt/v1` entries with `data.source === 'subagent'` are a **secondary** spawn-identity source, used only where the parent's `gentleAgents` `toolResult` supplied no `spawnCallId` for that task id; the primary identity always wins. A receipt-derived link emits `receipt-spawn-link` (info, count only), so a weaker link is visible without being named. No cross-read is added: a `pi:` parent is never opened (D88). (b) `gentle-agents.published-state` is projected as a **bounded presence marker** — `schema`, `recordedAt`, `authority` values plus `aliases` presence-only (an empty projection rule collapses every alias id); `state` prose, `ownerReply`, `sessionId` and `cwd` are never read. The projection mechanism is per key, not per `customType`, so only keys that are metadata under every observed customType are projected at all; a per-customType projection would be a separate change. |

## Session profile redesign (2026-12-22)

Definitions and edge cases: [session-profile-redesign.md](session-profile-redesign.md).

| # | Topic | Decision |
|---|---|---|
| 91 | Profile headline | Cache hit rate, weighted by tokens and with cache write in the denominator, always next to the tokens that did not come from cache and the cache breaks. The large figure covers the session plus its subagents, with one row for each part. |
| 92 | Cache break | One rule in core shared by signals, lanes and events: previous prompt ≥ 20,000 tokens and ≥ 50 % cached, current prompt ≥ 80 % of it, current cached input < 50 % of it. Compactions reset it. The UI states the pause and the model change next to it and claims no cause (D52). |
| 93 | Cost | Sum of what the sessions in the tree reported. A stored `0` with output tokens is not reported. A partial sum is shown as a minimum with the count. Never estimated. |
| 94 | Active time | Gaps of up to five minutes between steps, merged across parallel agents, plus time covered by running tools (at most 60 minutes per call, none for tools that wait for the user). Elapsed time is secondary. |
| 95 | Zero-token calls | A call with no prompt input and no output is a harness echo and counts nowhere. Lanes keep the ones a tool step attaches to. |
| 96 | Lanes | Lane height follows zoom (38–96 px, see D103) and adds text when a call is wide enough. Hover only reads; a click opens the call in a side panel. |
| 97 | OpenCode reasoning | OpenCode stores reasoning apart from output. The adapter stores `output + reasoning` as `output` so D5 holds; mapping 1.3.0 re-imports existing sessions (D82). |
| 98 | Orca session links (2026-12-22) | A session can be launched by at most one other session and can receive assignments and messages from many. Links live in `session_links`, apart from `parent_id`, across harnesses. Runwire says "no launcher detected", never "started by a person": Orca does not record that. |
| 99 | Launched sessions in the list | They keep their own row, marked with the session that launched them, and also appear in that session's profile. |
| 100 | Links and totals | Links add no tokens, cost or sessions to any total. To be revisited once detection is proven. |
| 101 | Transcripts and Orca data | They may be read locally to identify sessions. Only identifiers, enums and timestamps are stored; the rest is dropped before it leaves the reader. |
| 102 | OpenWork | `openwork-v1.db` is an optional third origin of the OpenCode adapter. Its absence is normal and silent; a broken file does not stop the other origins. |

## Store tuning (2026-12-27)

| # | Topic | Decision |
|---|---|---|
| 113 | SQLite settings | `synchronous = NORMAL` under WAL: a power cut can lose the last commits but not corrupt the file, and the next scan imports them again. Writers wait up to 5 s for each other instead of failing with `SQLITE_BUSY`. An index on `COALESCE(source_id, source_path)` stops scans from growing with the square of the session count. |

## Execution chart (2026-12-27)

| # | Topic | Decision |
|---|---|---|
| 103 | Execution block | A block stays one model call. Action, cache and events have separate zones, so a cache break is a full-height cut in a color nothing else uses, and tier is a glyph with a word instead of a color. |
| 104 | Findings and layers | Findings are what to review (cache breaks, failed calls, context over the threshold, high tier on simple work). Layers are facts that can be hidden. Cache breaks are always drawn. Repeated-failure groups and the MCP indicator are removed: failures are listed one by one and MCP is already a block color. |
| 105 | Turn marks | The lanes response adds the root session's turns and the chart marks where each one starts. Grouping the chart by turn is not included. |
| 106 | Turn start | A `turn` step's `at` is when the turn started. Claude Code records the end of a turn, so its adapter pairs each turn with the prompt that opened it (mapping 2.3.0, re-imported by D82). Interrupted turns now count. |

## Binary releases (2026-12-22)

Procedure: [releasing.md](releasing.md).

| # | Topic | Decision |
|---|---|---|
| 107 | One version | The repo has one SemVer version, in the root `package.json`. Workspace packages stay private at `0.0.0`. A release is a `v<version>` tag on `main`; the workflow rejects a tag that does not match. |
| 108 | One executable | Releases are `bun build --compile` executables with the web UI embedded; `runwire serve` serves it on the same origin as the API. From source the server stays API-only and Vite serves the UI. The executable never loads `.env` or `bunfig.toml` from the working directory: a `bunfig.toml` preload would run a project's code. |
| 109 | Bun version | Pinned exactly in `packageManager`, read by CI and releases, because the runtime ships inside the executable. 1.4.5 over 1.5.0 at the time: the 1.5.0 executable was 46 % larger (166 MB against 114 MB) and the release was four days old. `bun compile` (ahead-of-time) is experimental and not used. |
| 110 | Installers | `install.sh` and `install.ps1` are release assets. They verify SHA-256 and run the binary before replacing the installed one. The shell installer never edits shell profiles. There is no self-update command and no update check: Runwire makes no network calls. |
| 111 | Release targets | macOS and Linux (glibc) on arm64 and x64, Windows on x64. Each is built and smoke-tested on its own platform, not cross-compiled. |
| 112 | Host header | A server bound to loopback only answers requests whose `Host` is `127.0.0.1`, `localhost` or `[::1]`, on any port, and returns `403` otherwise. Without it, a website could point its own name at loopback (DNS rebinding) and read the API as same-origin. Any port is accepted so SSH tunnels work. A non-loopback bind (`--expose`) skips the check: its valid names are unknown and the API is already open to the network. |

## Proposed (not implemented)

- **Widen `Step.error` to `call` steps** so a failed API call can carry `error` directly instead of a
  harness-step workaround. Until that contract change lands, Pi v1 emits `harness` steps
  `call-error`/`call-aborted` for assistant `stopReason` `error`/`aborted`
  ([adapters/pi.md](adapters/pi.md) §3.3/§6.5).

## Removed or superseded

D2–D3, D6, D10, D13–D15, D18, D20, D22–D24, D28–D46, D49–D50, D53–D65: removed with the web/server/CLI on 2026-09-03 or superseded by D66–D75; see git history before 7e66735.
