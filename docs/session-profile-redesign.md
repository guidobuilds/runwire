# Session profile redesign

> **Status: implemented (2026-12-22).** Runwire is beta. The contract in force is
> [session-profile.md](session-profile.md); decisions D91–D97 are in [DECISIONS.md](DECISIONS.md).
> This file keeps the reasoning and the edge cases.

The profile should answer, in this order: how well did the cache work, what did the work consume,
what went wrong, and where in the execution did it happen.

## 1. Decisions

| # | Topic | Decision | Why |
|---|---|---|---|
| 1 | Headline | Cache hit rate, always next to the tokens that did not come from cache and the cache breaks. | The rate alone barely separates sessions: across the four harnesses it averages 93–98 % on sessions over 50 calls. |
| 2 | Scope | The large figure covers the session plus its subagents. Rows below split it into this session and subagents. No global toggle. | When a session delegates, subagents can produce most of the output. |
| 3 | Cost | Sum of what the harness reported over the same scope as the tokens. If a session does not report, show it as a minimum (`≥ $0.31`) with the count of sessions that do. Never estimate. | Today the header shows own cost beside inclusive tokens. |
| 4 | Time | Active time first, elapsed second. | A session resumed the next day reads as 24 h of work. |
| 5 | Models | A table replaces the donuts: calls, prompt input, hit rate, output and share, by model and by who used it. | The donuts only show output share. |
| 6 | Signals | Cache breaks, compactions, failed calls and model changes sit under the summary, each with its cause. Zeros stay visible. | They are at the bottom of the page in a collapsed accordion. |
| 7 | Order | Summary → signals → execution → models → tabs (Subagents, Tokens over time, Events). | Execution is the central view; the tables support it. |
| 8 | Lane height | Coupled to zoom, from 30 px to 96 px. | Zoom widened calls without making them more readable. |
| 9 | Lane detail | Progressive: color, then cached against new input, then text. | A taller block of flat color adds nothing. |
| 10 | Hover | What the call did and what it cost. Conditions appear only when they happened. No buttons. | The current one repeats the agent, prints `#90–#90` and offers an Open that leads to the same page. |
| 11 | Click | Pins the call in a side panel with previous and next. | Keeps the hover light and the detail reachable by keyboard. |
| 12 | Many agents | Every lane, in order of appearance, with internal scroll. No top-N grouping. | Predictable. Grouping was considered and rejected. |
| 13 | Subagent profile | Same layout, plus the path to the parent, the call that launched it and its share of the tree. | One design to maintain. |
| 14 | ADE | Out of scope (§6). | An orchestrated session spans several harnesses and models and needs its own design. |

## 2. Definitions

**Prompt input** = uncached input + cached input + cache write. The three do not overlap.

**Cache hit rate** = Σ cached input ÷ Σ prompt input, over calls that report prompt tokens. Weighted
by tokens, never an average of per-call rates. Cache write is in the denominator because that input
was not served from cache. This is today's `cacheReadShare`, renamed in the UI.

**Not from cache** = cache write + uncached input.

**Cache break**: a call, compared with the previous call of the same session that reports prompt
tokens, where all hold:

1. the previous prompt was at least 20,000 tokens;
2. at least 50 % of the previous prompt was itself served from cache, so there was a working cache
   to lose;
3. the current prompt is at least 80 % of the previous one, which excludes compactions;
4. cached input is less than 50 % of the previous prompt.

*Re-read tokens* = previous prompt − current cached input. The UI states what is observable next to
it: the pause before the call and whether the model changed. It does not claim a cause (D52).

**Active time**: sum of the gaps between consecutive steps in scope, counting only gaps of five
minutes or less, plus longer gaps covered by a running tool (`durationMs`, at most 60 minutes per
call). Tools that wait for the user cover nothing. Steps of parallel agents are merged first, so
concurrent work is not counted twice.

**Reasoning** is part of output (D5). The UI always nests it as "of which reasoning", including in
the token picker, so nobody adds the two.

## 3. Execution lanes

| | Rule |
|---|---|
| Height | `clamp(30, 30 + (pxPerCall − 16) × 0.75, 96)` px, equal for every lane |
| Inline panel | Lanes grow downward with zoom until the area reaches 320 px, then it scrolls |
| Fullscreen | Minimum height is the free height divided by lanes, within the same 30–96 px. Leftover space goes to the context chart |
| Under 44 px | Call kind as color, plus the tier line |
| From 44 px | Adds the bar of cached against new input |
| From 80 px, if a call is at least 72 px wide | Adds kind, prompt size and hit rate as text |
| Bucketed calls | Never show the bar or text |
| Prompt tokens not reported | Color only, no bar |
| Zoom range | From the whole session down to six calls; "Fit" shows at least twelve slots |

When lanes change height, keep the lane under the pointer in place.

## 4. Edge cases

| Case | Behavior |
|---|---|
| Provider never reports cache writes (Pi, Gentle Shell and nearly all OpenCode calls store 0) | "Not reported", not `0`. Needs a way to tell a measured zero from an absent value |
| No cached input in the whole session | "No cached input recorded", and cache breaks are not evaluated: a stored zero cannot tell "never hit" from "not reported" |
| Some calls lack prompt tokens | Rate over the calls that report, with the count: "Based on 28 of 30 calls" |
| No call reports prompt tokens | Rate is an em dash and no bar is drawn |
| One or two calls | The rate is shown with a note that the first call starts cold |
| First call of a session | Never a cache break |
| Compaction | Reported as a compaction, never also as a cache break |
| Model change with cache loss | One cache break that mentions the model change |
| Unknown context window | Tokens only. No percentage and no context line |
| Unknown cost | Em dash if nobody reports; a minimum if some do |
| Stored cost of `0` with output tokens | Counts as not reported. Most Pi, Gentle Shell and OpenCode sessions are in this case |
| Parent waits on subagents | Hover reads "Waiting" with how many are running |
| No model calls | One message replaces every panel |
| One panel fails | That panel offers a retry; the rest stays |
| Parent session missing | The path is omitted and the session reads as a root |

## 5. Data

Cost per model is not shown: cost is stored per session, not per call.

Two data problems were fixed first:

1. **OpenCode output was understated.** Its store keeps `reasoning` separate from `output`, while the
   adapter copied both as if reasoning were included. Reasoning exceeds output on more than 6,000
   imported calls, which a subset cannot do, and on the DeepSeek calls sampled the harness's own cost
   matches only when both are billed. The
   adapter now stores `output + reasoning` as `output`, with a mapping-version bump (D82). It also
   changes the primary model and output shares.
2. **Calls with all token counts at zero** (about 1,600, in Pi and Gentle Shell) counted as observed in
   the context metrics and lowered the average prompt. They no longer count anywhere. Lanes keeps the
   ones a tool call attaches to, so the tool is not lost.

## 6. Left for the ADE initiative

- Whether orchestrated work adds to any total, and how it is labelled.
- How a tree that mixes harnesses and models is presented.
- How workers appear in the sessions list.
- The data model. Reusing `parent_id` for orchestration would change inclusive rollups and hide
  workers from the root list, so a separate edge should be evaluated first.

To keep that open, this design shows harness and model as properties of a session or a row, never of
the whole tree, and labels the launcher as a subagent relationship only when the harness recorded it.
