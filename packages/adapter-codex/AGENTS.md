- Codex adapter: turns Codex rollouts (`sessions/**/rollout-*.jsonl[.zst]`) into `SessionBundle`s.
  Imports `@runwire/core` only, never another adapter. Owns all harness knowledge (D68).
  Extra Codex homes arrive through `extraHomes`; the adapter knows nothing about who owns them.

# Checks

```sh
cd packages/adapter-codex
bun test
bun run typecheck
```

# Tests

- `src/index.test.ts` runs `adapterContract` from `@runwire/core/test-kit` over
  `fixtures/codex/all`.
- Per-case snapshots in `fixtures/codex/<case>/expected.json`; regenerate
  deliberately with `UPDATE_EXPECTED=1 bun test`.
- Fixtures are synthetic and each case has `home/` (`orca/` and `all/` also `extra-home/`).
  `canary/` puts `RUNWIRE_CANARY_<n>` in content fields and it must never appear in a bundle;
  `malformed/` must yield diagnostics, not throw.
- Use `createBunFs()`; never touch the real `~/.codex`.

# Changing a mapping

Bump `adapterVersion`, update `capabilities` to match what is emitted, and regenerate
the expected snapshots.
