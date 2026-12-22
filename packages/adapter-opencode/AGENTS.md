- OpenCode adapter: reads the `opencode.db` / `opencode-tui-v2.db` stores read-only via
  `openSqliteReadonly`, and computes one `SessionBundle` per session. Imports
  `@runwire/core` only, never another adapter. Owns all harness knowledge (D68).
- `openwork-v1.db` is a third, optional origin (`opencode:openwork:<id>`), written by OpenWork,
  a separate app running on OpenCode. Most users lack it: when absent, emit no note, log or
  diagnostic. When present but unreadable or without `session_v2`, log one generic line and keep
  importing the other origins. Origins and their file names live in one table in `src/paths.ts`.

# Checks

```sh
cd packages/adapter-opencode
bun test
bun run typecheck
```

# Tests

- `src/index.test.ts` runs `adapterContract` from `@runwire/core/test-kit` over
  `fixtures/opencode/all` (current + legacy union).
- Per-case snapshots in `fixtures/opencode/<case>/expected.json`; regenerate with
  `UPDATE_EXPECTED=1 bun test`.
- `canary/` must never leak `RUNWIRE_CANARY_<n>` into a bundle; `malformed/` must yield
  diagnostics, not throw.
- Use `createBunFs()` (its virtual SQLite reader); never touch the real
  `~/.local/share/opencode`.

# Changing a mapping

Bump `adapterVersion`, keep `capabilities` in sync with what is emitted, and regenerate
the expected snapshots. The connector (`src/connector/`) is metadata-only: no content
parts, no `rawBase64`.
