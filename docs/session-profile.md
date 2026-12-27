# Session Profile (metadata-only)

The session profile is the `/sessions/{id}` page. It answers, in this order: how well did the cache
work, what did the work consume, what went wrong, and where in the execution did it happen, for a
session and its complete tree. It reads distinct session-scoped profile resources (every runwire API
route is served under `/api/*`) and composes: header → summary → signals → execution lanes → models →
tabs (Subagents, Tokens over time, Events). The reasoning behind the design, with its edge cases, is in
[session-profile-redesign.md](session-profile-redesign.md) (D91–D97).

This document records the contracts the panels rely on, the
**limits / null semantics** they honour, and the documented **non-goals**. It
is the contract source for any later change to the
profile.

---

## Resources: `GET /api/sessions/{id}/profile/{projection}`

- Every runwire API route is served **exclusively under `/api`**; the legacy
  un-prefixed `/session-profiles*` / `/sessions*` and `/` are not exposed.
- `{id}` is the opaque whole path remainder before `/profile/{projection}`, decoded
  **exactly once** (a literal `/` or `%2F` stays part of the id).
- Each projection has its own endpoint:
  - `/profile/spawns` → agent relationship evidence (causal status, orphan count)
  - `/profile/signals` → tree-wide cache breaks, compactions, model changes, tool-call and skill
    aggregates
  - `/profile/timeline` → tree-wide chronological token series
  - `/profile/events` → events merged by true chronology across the whole scope
  - `/profile/models` → usage per model across the tree, with who used it
  - `/profile/lanes` → metadata-only call lanes for the complete tree
  - `/profile/links` → sessions that launched, assigned work to or messaged this one
  - `/profile/context` → token, cost and time summary (own, subagents, tree), the
    path to the root, and one own-only row per descendant
- `scope` (`tree` default | `own`) is validated strictly. `tree` covers the
  root and every descendant; `own` covers only the root.
- Every parameter is validated by the transport before any core reader runs:
  any unknown, duplicate, empty, non-integer,
  unsafe or out-of-range value, is rejected (400) with the parameter named.
  `limit`/`offset` (spawns, merged) reject out-of-range integers at the HTTP
  boundary; the merged events endpoint additionally validates its `sort`,
  `dir`, `kind`, `action`, and `status` enums and its non-empty `model`/`q`.
- A missing root returns `404 {error:'session not found'}`; a malformed id
  returns `400`.
- The response is **metadata-only**: no `title`, `cwd`, `git_*`, prompt/response,
  args, command, or tool-output column is reachable by any reader.

---

## Scope semantics

- `scope=tree` aggregates/iterates the complete subtree of the requested id.
- `scope=own` isolates the requested session only.
- The scope closure is a parameterized recursive CTE using `UNION` so each id is
  admitted once and malformed parent cycles terminate without relying on textual
  id encoding.

---

## Shared definitions

Core computes these once, in `store/call-facts.ts` and `store/active-time.ts`, so every projection
agrees.

- **Prompt input** = uncached input + cached input + cache write.
- **Cache hit rate** = Σ cached input ÷ Σ prompt input over the calls that report a prompt. Weighted
  by tokens, never an average of rates. **Not from cache** = prompt input − cached input.
- **Reported call**: a `kind='call'` step with prompt input or output above zero. Steps with every
  token column at zero or NULL are harness echoes and leave every count, average and total.
- **Cache break**: a call compared with the previous call of the same session that reports a prompt,
  when the previous prompt had at least 20,000 tokens, at least 50 % of it came from cache, the
  current prompt is at least 80 % of it, and the current cached input is under 50 % of it.
  `rereadTokens` = previous prompt − current cached input. `pauseMs` and `modelChanged` are
  observations next to it, not causes (D52). A compaction resets the comparison, so a call is never
  both.
- **Reported cost**: a stored `0` with output tokens counts as not reported.
- **Active time**: the union, across the sessions in scope, of the gaps of five minutes or less
  between consecutive steps and the time covered by running tools (at most 60 minutes each). Tools
  that wait for the user (category `plan`, or a name with `question` or `ask_user`) cover nothing.

---

## Agents (`/profile/spawns`)

- **Evidence, not certainty.** Each `item` is `parent → child` with a
  `causalStatus`. Statuses are `linked`, `missing-call-id`, `call-not-found`,
  `ambiguous`, `inconsistent`, `unresolved`. The reader uses the child's declared
  `parent_id`/`spawn_call_id` as candidate identity, **never** `steps.child_id`
  (cached link evidence that may be stale, dangling or collision-pruned).
- **No invented identity.** `harness` / `capabilities` are rendered only when the
  contract returns them; `relation` and `agentType` come from the contract. No
  profile, harness, or model identity is fabricated.
- **Orphanhood.** `orphanSessionCount` reports in-scope sessions whose `parent_id`
  points at a missing parent.
- **`callAt`.** The spawn-call's own `at` (from a matched, unambiguous action
  row); `null` when there is no matching action, the action's `at` is null, or
  the match is ambiguous. Drives both the agent graph's branch instants and the
  token chart's spawn markers.
- **Ambiguous/unresolved edges.** The agent graph renders these unlabelled,
  hanging from root — never a fabricated `causalStatus`.

---

## Signals (`/profile/signals`)

- Tree-wide aggregates: compactions split by trigger (`auto`/`manual`/`unknown`
  — unknown covers a null trigger or any other literal), model-change count,
  tool calls (`total`, `mcp`, `failed`), distinct MCP server names, skill call count and
  distinct skill names.
- `cacheBreaks` lists each break as `{sessionId, seq, rereadTokens, pauseMs, modelChanged}`.
- **MCP identity is authoritative when stored.** A distinct server comes from
  the persisted paired `steps.mcp_server`/`steps.mcp_tool`; only a legacy row
  whose pair is NULL falls back to the strict `mcp__<server>__<tool>` parse of
  the raw tool name, and only for an `mcp`-category tool. A partial stored pair
  is never combined with a parsed identity, a non-MCP category is never
  classified from its name, and ambiguity stays unknown (it is not counted).
- Every value renders even at `0`.

---

## Timeline (`/profile/timeline`)

- **Tree-wide chronological series.** Orders every in-scope call by `at` ASC
  (never by seq) across the whole scope, bucketed to at most 400 exact
  (not sampled) buckets.
- **Reserved buckets.** `series` exposes top-seven named models plus `unknown`
  (null-model calls) and `other` (literal `unknown`/`other` + non-top-7
  models). A model absent from a bucket is `0`; a model that *appeared but was
  never observed* is `null`.
- **Field.** One of the five token fields, or `promptInput` for their prompt-side sum.
- **Nulls are distinct from zero.** Calls with `at IS NULL` are excluded from
  `points` and counted in `excludedNullAtCount`, never dropped silently.
- **Timing honesty.** `timeDomain` is `{start:null,end:null}` unless every
  included call has a usable, non-decreasing `at`.
- **Spawn markers.** `spawns` carries `{at, parentId, childId}` from the same
  `callAt` join as the agent graph (`linked` matches only, `at !== null`).
- **Chart lines start at the first positive value.** The endpoint is a raw
  cumulative timeline: a model's buckets before its first positive value for the
  selected field are `0` (never consumed yet) or `null` (appeared but never
  observed), and they stay part of the response. The chart is presentational:
  it hides those leading `0`/`null` values — tooltip included — and draws the
  line from the first positive cumulative value, then plots the original values
  unchanged so plateaus survive. A model with no positive value for the
  selected field is omitted from the chart legend; surviving models keep their
  original `series` index and color. Switching the token field recomputes this
  visibility. The activation threshold always comes from the full timeline,
  while the isolated-point marker is judged over the displayed zoom range: a
  multi-point model zoomed down to one positive point still gets that marker,
  and a range with no positive point for a model gets none. The `Total` line,
  axes, bucket resolution, zoom and spawn markers are otherwise unaffected, and
  the API contract above never changes.

---

## Merged events (`/profile/events`)

- **A server-driven datatable.** Filtering, sorting, and pagination are all
  resolved in SQL; the table holds only the controls' state.
- **True chronology across the whole scope** is the default order: `at` ASC,
  then `sessionId`, then `seq`. Sorting can instead be requested with
  `sort` (`time` default | `agent` | `kind` | `action` | `subject` | `model` |
  `status`) and `dir` (`asc` default | `desc`); every order ends with a stable
  `at`/`sessionId`/`seq` tie-break so pages never reorder. `agent` orders by the
  session identity (the scope node id), not the display label.
- **Filters** (all optional, strict enums, ANDed): `kind` and `action` are
  comma-separated allow-lists (duplicate query params are rejected, so CSV is
  the multi-value form); `status` is `ok` or `error` (`error` = `error = 1`,
  `ok` = `error IS NULL OR error = 0`); `model` is an exact model-name match;
  `q` is a metadata-only substring search over action, subject, model, and the
  stored MCP identity (`mcp_server`/`mcp_tool`). The `q` filter runs in SQL
  before `LIMIT`/`OFFSET`, so a page is always a real slice of the matches.
- **`action`/`subject` are server-owned presentation fields.** `action` is the
  recorded tool category for a `tool` step (falling back to `tool`), otherwise
  the step kind. `subject` is the metadata-only subject (model, tool name,
  compaction trigger, or `from → to`); a turn has no subject.
- **Nulls are excluded and counted.** Events without a usable `at` are never
  interleaved into `items`; they are counted in `excludedNullAtCount`.
- **Pagination.** `limit` (default 50, clamped [1, 200]) / `offset` (default 0,
  clamped >= 0).
- **Metadata only.** Rows carry kind, action, subject, timestamp, and
  kind-specific metadata (`model`, `category`, `toolName`, `durationMs`,
  `trigger`, `from`/`to`). A `call` row also carries `inputTokens` (its prompt input),
  `cachedInputTokens`, `outputTokens` and `cacheBreak`. A `tool` row also carries the nullable resolved
  `mcpServer`/`mcpTool` (the authoritative stored pair, or the strict legacy
  fallback for a NULL pair); the raw `toolName` and the `subject` it feeds are
  always preserved verbatim. Rows never render args, paths, or tool output.
- **MCP identity renders as a server · tool hierarchy.** An `action=MCP` tool
  row whose stored `mcpServer`/`mcpTool` pair is complete shows the server as the
  primary line and the tool as the secondary line of the Subject cell. Both are
  truncated to the column width with their full value available on hover, and
  the raw `subject` stays on the cell as the fallback tooltip. A missing,
  partial, or malformed pair is never completed or invented client-side: the row
  degrades to the raw subject (legacy responses predating the pair included),
  and a non-MCP row is unchanged.
- **Timestamps stay absolute.** The events table keeps its fixed 24h
  `HH:MM:SS` formatter; it is intentionally excluded from the relative-date
  display used by the dashboard and the profile header (ARCHITECTURE §5).

---

## Models (`/profile/models`)

- **No query parameters.** This projection accepts **none** — every parameter
  (`scope` included) is rejected `400` naming it.
- **One list for the tree.** `outputTokens` is the tree total and `models` has one entry per model,
  by output tokens, then name: `calls`, `inputTokens` (prompt input), `cacheReadShare`,
  `outputTokens`, `share` of the tree's output, `usedBySession` (the requested session itself) and
  `subagentCount`.
- **Unknown stays visible.** Calls without a model are grouped as `unknown`. A model whose calls never
  report a prompt has `inputTokens: null` and `cacheReadShare: null`.
- **No cost per model.** Cost is stored per session, not per call.
- **Empty is not an error.** A session with no reported calls returns `200` with `models: []`.
- **Metadata only.** Model names and token counts only — no prompts, paths, args, or tool output.

---

## Summary (`/profile/context`)

- **No query parameters.** This projection accepts **none** — every parameter
  (`scope` included) is rejected `400` naming it.
- **Three scopes + descendant rows.** `own` is the requested session, `subagents` every descendant,
  `tree` both. Each is `{metrics, cost}`. `descendants` carries one **own-only** row per descendant
  session, never pooled.
- **Metrics.** `calls` is the number of reported calls and `observedCalls` those that report a prompt.
  Token totals: `promptInput`, `uncachedInput`, `cachedInput`, `cacheWrite`, `output`,
  `reasoningOutput` (⊂ `output`). Prompt sizes: `avgPromptInput`, `p95PromptInput` (nearest rank: the
  value at 1-based rank `ceil(0.95 * observedCalls)`) and `peakPromptInput`. `cacheReadShare` is the
  cache hit rate.
- **Nulls are distinct from zero.** Every prompt-side field is `null` when `observedCalls` is `0`. A
  `cacheWrite` that adds up to zero is `null`: several harnesses store `0` for a value their provider
  never reports.
- **Cost.** `costUsd` adds what the sessions in scope reported, or `null` when none did.
  `reportedSessions < totalSessions` means the sum is a minimum. Nothing is estimated. Sessions
  without reported calls count in neither.
- **Time.** `activeMs` and `elapsedMs` cover the tree; both are `null` without timestamps.
- **Lineage.** `null` for a root, or when the parent is not in the store. Otherwise `ancestors` from
  the root down (`id`, display `name`, `agentType`), `launchedBy` (the parent call that launched the
  session, `null` unless exactly one matches), and this subtree's share of the root tree's output and
  of its tokens not served from cache.
- **Ordering.** `descendants` preserves depth-first, parent-before-child order,
  with siblings by `startedAt` ASC (NULL first) then id; `relativeDepth` is `1`
  for a direct child, `2` for a grandchild, and so on.
- **Unpaginated by design.** The whole subtree returns in one response, the same
  tradeoff as `/profile/models`.
- **Empty is not an error.** A session with no reported calls still returns `200`; a leaf session
  returns `descendants: []`.
- **Metadata only.** Counts, ratios, time, cost and the display names the session list already
  exposes — no prompts, source paths, args, or tool output.

---

## Lanes (`/profile/lanes`)

- **Query parameters.** `scope` only (`own` | `tree`, default `tree`); strict
  parsing rejects every other parameter.
- **One unpaginated response.** Every in-scope call of the session tree in a
  compact, columnar form (`LaneCalls`: one array per field, same length) sized
  around 60 bytes per call. `agents` is depth-first, parent before children,
  siblings by `startedAt`.
- **Construction rules.** A call is a `kind='call'` step; calls that are
  not reported are dropped (harness echoes), unless a tool step attaches to them. Tool steps attach
  to the agent's previous call by `seq`. `compaction` and `model-change` steps
  attach to the next call, or to the last call with an `after` marker when there
  is none. `harness` and `mode-change` steps never travel; `turn` steps travel only as `turns`. The call
  type (`kind`) is decided server-side by tool priority: subagent > MCP > write
  > exec > read/search > other tool > text only — the client never receives the
  tool list.
- **Catalog-backed model fields.** Each entry in `models` carries its context
  window and tier from the core model catalog (`src/models/catalog.ts`),
  resolved per `(provider, name)` at request time in a cascade: exact
  `provider/model` → exact name → prefix → `null`/`null` (the UI then draws no
  context % and excludes the model from tier-based findings). The same model
  name through two providers can resolve to different windows and gets two
  `LaneModel` rows. Users override exact entries via `~/.runwire/models.json`
  (a list of `{provider?, model, contextWindow}` objects) — re-read on every
  request, so edits apply without a restart; overrides beat built-ins at exact
  match only. The catalog is configuration, not truth.
- **Turns.** `turns` lists `{seq, at}` for the root session only: `seq` is the first placed call after
  a `turn` step and `at` is when that turn started. A turn without calls is left out, so the list can
  be shorter than the session's `turns` count. Subagent turns never travel.
- **Token columns.** Each call carries `promptInput`, `uncachedInput`, `cachedInput`, `cacheWrite`,
  `output`, `reasoningOutput` and `cacheBreak` (`null` or the shared facts without the session and
  sequence).
- **Counters.** `callCount` echoes the calls kept; `excludedNullAtCount` counts
  call steps with `at IS NULL`, which are never placed on a lane.
- **Metadata only.** Model names, token counts, tool-category counts, error
  flags, and MCP/skill call counts — never prompts, responses, args, paths,
  tool output, tool/skill/MCP names, or session titles.

---

## Links (`/profile/links`)

Sessions related through an orchestrator such as Orca ([orca.md](orca.md)). Accepts only `limit` (1–500,
default 50), applied to each group. Returns `launchedBy` (peer, time and, when known, the `stepSeq` of the
launching call, or `null`) and four groups, each `{ total, items }`: `launched`, `assigned`, `assignedBy`
and `messages` (with `sent` and `received`). Each item is one peer session, newest activity first. Only
links with both sessions imported appear. Their usage is in no other figure of the profile (D100).

The profile shows a "Launched by" line under the header and a "Related sessions" panel at the end, with
ten rows per group until expanded. The sessions table marks launched sessions and launchers under the name.

## Route integration (`/sessions/{id}`)

- **Header.** Name, harness, project, start and time (active first, elapsed second). `title` is shown
  only when present and distinct from `name`. A subagent without a title is named by its agent type
  and shows the path from the root session. `Started` renders relative to now: hover reveals the
  exact local date and time, a click pins it, Enter/Space toggles it.
- **Lineage strip** (subagents only). Who launched it and when, its share of the tree, and a link to
  the launching call in the parent's lanes. When the call is unknown it says so.
- **Summary.** The tree's cache hit rate, its split into cached, cache write and uncached input, and a
  table with Total, This session and Subagents: hit rate, tokens not from cache, output, reasoning,
  calls and cost. A partial cost reads `≥`, with the count of sessions that report. Notes state what
  the rate is based on: calls that did not report, no cached input, a cold start, the weight of cache
  breaks.
- **Signals.** Cache breaks, compactions, failed calls and model changes. Zeros stay visible and every
  figure has a reading. A reading that points to a call opens it in the lanes. "No call lost its
  cache" is never claimed for a tree without cached input or with calls that did not report.
  While the summary is unavailable, zero breaks read "None detected".
- **Execution.** The AgentLanes canvas. One block is one model call; the horizontal axis is the order
  in which calls started, not time.
  - Each lane has three zones: events on top, the action block in the middle and the cache track below.
    Lane height follows zoom from 38 to 96 px. When a call is wide enough, the block adds action, new
    input and cached share as text.
  - The cache track draws a line when at least 80 % of the previous prompt came from cache, and a bar,
    on a logarithmic scale, for the input that did not. A ring is a cold start. Dots mean that the
    harness did not report the data; dashes, that the agent made no calls there.
  - A cache break cuts the lane from top to bottom at every zoom level, colors its bar and is counted on
    the lane label, in the turn and in the whole-session strip. A collapsed parent adds the breaks it
    hides. When a break is above or below the visible lanes, a button points to it.
  - The lane label carries the model tier as a glyph and a word. Inside a lane the tier appears only
    where the model changes.
  - The turn row numbers the root session's turns, with start time, calls and cache breaks as space
    allows. A turn runs to the next one and its count includes the subagent calls in between. The row
    is hidden with fewer than two turns. Turns are numbered over those that made calls.
  - **Findings** are the things to review: cache breaks (largest first), failed calls, context over the
    threshold, and high tier on simple work. Each shows its count, or a dash when the session did not
    record what it needs. Activating one dims the rest and steps through its calls; "List" shows all.
  - **Layers** are facts without judgement that can be hidden: context used, subagent launches,
    compactions, model changes, pauses over five minutes and skills.
  - "How to read" explains every mark, and what counts as a cache break.
  - Inline, the lanes grow to 320 px and then scroll. In fullscreen they share the free height and the
    context chart takes what is left. Zoom keeps the lane under the pointer in place and reaches six
    calls; "Fit" shows at least twelve slots.
  - Hover reads the call, group or gap under the pointer and has no controls. A click, or Enter,
    opens the call in a side panel with previous and next call of the same agent and, for a subagent,
    a link to its profile.
  - Layers and the context threshold persist locally. The context axis fits the peak and is fixed at
    100 % while the context finding is active.
- **Models.** One row per model with its tier and who used it.
- **Tabs.** Subagents (only with descendants; indented by depth, each row links to its profile),
  Tokens over time, and Events. A tab requests its data when it opens. The events table renders 10
  rows per page by default; the API's own `limit` default stays 50.
- **URL state.** `?call=<seq>` opens that call of the session. No other search param controls a panel.
- **Refresh** re-fetches every mounted panel.
- **States.** A failed panel offers a retry and leaves the rest alone. A session without reported
  calls replaces the panels with one message. A missing session (`404`) offers a scan and a link back
  to sessions.

---

## Non-goals

- **No causal certainty.** Spawn `causalStatus` is evidence; `ambiguous` /
  `inconsistent` / `unresolved` are real states, not things to resolve.
- **No per-model fabrication.** Models are shown only from the global `series`;
  an absent model stays `0`, an appeared-but-unobserved model stays `null`.
- **No raw content.** The profile is metadata-only: no code, prompts, responses,
  args, file paths, or tool output.
- **No cost inference.** Lane findings use the configurable model tier catalog,
  not measured prices or inferred monetary savings.
- **No side-by-side compare view.**
