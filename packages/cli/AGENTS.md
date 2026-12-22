- Composition root (D76): the only package that knows which adapters exist. Imports
  `@runwire/core`, `@runwire/adapter-*`, `@runwire/orchestrator-*` and `@runwire/server`.
- `src/adapters.ts` is the adapter registry — register a new harness there.
- `src/index.ts` is only ever executed, never imported. Do not guard it with `import.meta.main`: Bun 1.4.5
  reports `false` in Windows executables, and the binary would exit without running.
- `src/web-root.ts` locates the web UI embedded in the release binary; from source it is `undefined`.
- `runwire --version` reads the root `package.json`, the only place the version lives (D103).
- `src/link-sources.ts` is the registry of orchestrators that link sessions (Orca).

# Checks

```sh
cd packages/cli
bun test
bun run typecheck
```

# Tests

- Inject fakes at the seams (e.g. `createServer` in `serve.test.ts`) instead of
  starting a real server or touching `~/.runwire`.
- Trigger shutdown with `process.emit('SIGINT')` and assert the fake was stopped;
  `runServe` removes its handlers so tests don't accumulate them.
