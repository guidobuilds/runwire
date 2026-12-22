- Orca link source (`LinkSource`, not a `HarnessAdapter`): maps Orca's SQLite stores, read-only,
  to `SessionLinkRecord`s. Core persists them and resolves native ids to sessions. Imports
  `@runwire/core` only.
- Privacy: name every column, extract single JSON fields in SQL, never select a whole blob
  (`record_json`, `resume_session`, `rows.value`) or message subject, body or payload. Emit only
  ids, enums and timestamps.
- Orca's schema is internal: detect tables and columns, skip malformed rows, never throw from
  `read()`.

# Mapping

- `launch`: first dispatch of a worker, start reason `user_default` or `chat_lineage`, not a
  follow-up. Every other dispatch is an `assignment`.
- A terminal session is only attributed to a dispatch it can be tied to (resume snapshot by
  dispatch id and process incarnation, or pane status bounded by process start time).
- A `run:` mailbox is the coordinator at message time, taken from the dispatch, never the run.

# Checks

```sh
cd packages/orchestrator-orca
bun test
bun run typecheck
```

# Tests

Synthetic SQLite databases in temp dirs; always pass `env` explicitly so a real Orca directory is
never read. The canary must never reach a result, and content blobs must never reach JS.
