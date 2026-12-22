# Orca session links

> **Status: beta.** Orca's databases are internal and undocumented; an Orca update can reduce what
> Runwire detects.

Orca can make one agent session start others, in any harness, and carry work and messages between
them. The harnesses do not record that relation, so without Orca's data every one of those sessions
looks unrelated. Runwire reads Orca's local databases and links the sessions it already imported
(D98–D101).

## Three kinds of link

| Kind | Per session | Meaning |
|---|---|---|
| `launch` | at most one received | A started B |
| `assignment` | any number | A gave work to B, which was already open |
| `message` | any number, both ways | A wrote to B |

Links never change `parent_id`, rollups, lists or totals (D100). Launched sessions keep their row and
are marked with their launcher (D99). Orca does not record that a person started a session, so the
absence of a launch only means that none was detected.

## Where the data comes from

`packages/orchestrator-orca` is a `LinkSource`: it returns relations, not sessions. Only `cli` knows it.
The data directory is `$ORCA_USER_DATA_PATH`, or the default for each platform. Without Orca it does
nothing and says nothing.

| Database | Read | Never read into Runwire |
|---|---|---|
| `orchestration.db` | dispatch, creator, assignee, message endpoints, message type, times | subject, body, payload, task titles, specs |
| `agent-session-domain.db` | the native session id behind an Orca session | conversation names, journals |
| `agent-hooks/last-status.db` | the session currently open in a terminal pane | prompts, replies, tool input |

Orca does not store which session dispatched work from a terminal. That comes from the launcher's own
transcript: the Claude Code and Codex adapters look for shell calls that run
`orchestration worker-start` or `orchestration dispatch` and keep the dispatch id printed in the result,
the call id and both times. This is a **dispatch receipt**. Mentions of an id anywhere else are ignored.

## How a link is resolved

`resolveSessionLinks` runs on every import, from the database alone.

1. The first dispatch of a worker is a launch if Orca started a new agent for it. Later dispatches, and
   work sent to a terminal that was already open, are assignments.
2. A receipt wins over the id Orca stored for the sender. It must cover the dispatch's creation time.
3. A sender that started after the dispatch cannot have sent it. This happens when a chat changes
   harness: Orca keeps only the new session. The link stays unresolved instead of pointing to the wrong one.
4. A message reuses the sender and receiver of the dispatch it belongs to.
5. If two launches reach the same session, the earliest one is the launch.
6. A native id found in more than one session is ambiguous and is not linked.

Orca deletes its history and terminal state is short-lived, so an identity that was once known is never
replaced by an unknown one, and links absent from a later read are kept.

## Coverage

`runwire import` prints the links by kind, status and reason.

| Status | Meaning |
|---|---|
| `linked` | Both sessions are in Runwire |
| `pending` | The session is identified but not imported; it is linked when it appears |
| `unresolved` | A side could not be identified |

Common reasons: `terminal-only` (Orca knows the terminal, not the session), `sender-started-later` and
`receiver-started-later` (the chat changed harness), `sender-not-imported`, `unknown-handle`.

## Limits

- Receipts are found only in Claude Code and Codex transcripts, and only for commands visible in the
  call. A script file that runs Orca, or output saved to another file, is not followed.
- `worktree create --agent`, `agent launch` and handoffs leave no identifiable creator.
- Grok sessions have no adapter, so their links stay pending.
- Remote workers and bots have not been tested with real data.
- Native parents and Orca launchers are shown side by side; neither replaces the other.
