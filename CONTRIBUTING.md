# Contributing

Thanks for taking a look at Runwire. It is an early-beta project, so small, focused changes are
much easier to review than large rewrites.

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Security issues must be
reported privately as described in [SECURITY.md](SECURITY.md).

## Setup

```sh
git clone https://github.com/guidobuilds/runwire.git
cd runwire
bun install
```

Bun 1.4.5 or newer is required; CI uses the version in `packageManager`. From a clone, use
`bun run runwire <command>`. Maintainers publish versions as described in
[docs/releasing.md](docs/releasing.md).

Run `bun run hooks` once per clone to run lint and typecheck before every push. Skip it once with
`git push --no-verify`; CI runs the same checks.

## Issues

Open an issue with one of the forms. Each one moves through two labels:

- `status: idea`: described, not yet agreed.
- `status: specified`: a maintainer completed the Specification section. Work starts here.

Before building a new feature or adapter, open a feature request and wait for it to be specified.
Bug fixes, chores and tests need an existing issue. Documentation, refactors and agreed features do
not need another one.

## Branches

Branch from `main`, keep the branch short-lived and never commit directly to `main`.

| Prefix | Use it for |
|---|---|
| `feature/` | New functionality |
| `bugfix/` | Bug fixes |
| `hotfix/` | Urgent fixes to a published release |
| `design/` | User interface updates |
| `refactor/` | Structure changes without behavior changes |
| `test/` | Tests |
| `doc/` | Documentation |

For example, `feature/grok-adapter` or `doc/install-guide`.

## Commit messages and pull request titles

Use [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <summary>`.

- **Types:** `feat`, `fix`, `docs`, `chore`, `refactor`, `test`.
- **Scopes in use:** `core`, `server`, `cli`, `web`, `opencode`, `pi`, `codex`, `claude-code`, `orca`,
  `ci`, `deps`. The scope is optional.
- **Summary:** imperative mood, no trailing period.
- **Body:** why the change is needed and what you rejected. Do not narrate the diff.

Pull request titles follow the same format, because release notes are generated from them.

## Before opening a pull request

Run the same checks CI runs, in this order:

```sh
bun run audit      # no unlisted high or critical advisory
bun run lint       # Biome, import boundaries and repository checks
bun run typecheck  # tsc --noEmit in every package and scripts/
bun run test       # bun test per package, Vitest in packages/web
bun run --filter '@runwire/web' build
```

Do not run a bare `bun test` at the repository root: `bunfig.toml` excludes `packages/web`, so it
silently skips the web suite. To run one package, `cd packages/<name> && bun test`; for the web
package use `bun run test`.

`bun run lint` includes these repository checks:

| Command | Fails when |
|---|---|
| `bun run check:hygiene` | A tracked file matches `.gitignore`. |
| `bun run check:comments` | A TypeScript file has a comment that is not a tool directive. |
| `bun run check:docs` | A Markdown link, heading anchor or `bun run` command does not exist. |

If you touch `scripts/`, `runwire serve` or the web build, also run `bun run build` and
`bun run smoke` ([docs/releasing.md](docs/releasing.md)).

CI skips draft pull requests, and a nightly run repeats the checks on `main`.

### When the audit fails

Run `bun audit fix`. If there is no patched release, add an entry to `scripts/audit-allowlist.json`
with `package`, `advisory` (the GHSA id), `reason` and `reviewBy` (`YYYY-MM-DD`). A past `reviewBy`
only warns. Remove the entry when a patch exists.

## Architecture and boundaries

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before changing a package. The import boundaries
are enforced in CI:

- `core` imports nothing else from the repository.
- `adapter-*` imports `@runwire/core` only, never another adapter.
- `server` imports `@runwire/core` only.
- `cli` is the composition root: it may import core, adapters and server.
- `web` has no runtime repository imports; it talks to the server over HTTP.

## Privacy rules

Runwire must never persist or log prompts, responses, code, tool input/output or reasoning.
Harness-generated titles are the single exception, and only when titles are enabled.

- Every field an adapter reads must be on its allowlist.
- A malformed record yields a diagnostic, never an exception and never the record itself.
- Every adapter ships a canary fixture and must pass `@runwire/core/test-kit`.
- Do not add logging that prints raw harness records.

If a change needs a new field, add it to the contract, the allowlist, the test kit and the docs
together.

## Adding a harness adapter

[docs/adapters/README.md](docs/adapters/README.md) describes the adapter contract, the required
fixtures and the registration step. Start with a structure-only survey in
[docs/harness-survey.md](docs/harness-survey.md); never commit real prompts or tool output.

## Style

- Biome: single quotes, semicolons, trailing commas, 100 columns.
- TypeScript is `strict` with `noUncheckedIndexedAccess`.
- Code should be self-explanatory. Runwire does not use explanatory comments: if a change needs
  one, improve the names or the documentation instead.
- `docs/` is the source of truth. Update it when behavior changes.

## Pull requests

- One small, focused change. Check first whether the functionality already exists.
- Explain the problem, why the change fixes it and how you verified it.
- Write it briefly, in your own words. Long generated descriptions may be ignored.
- For UI changes, include before-and-after screenshots or video made with fixtures, never with your
  own sessions.
- Reference the issue in the pull request, not in source files, comments or docs.
- Update `docs/` in the same pull request when a statement stops being true.
- Do not include generated files (`dist/`), local databases, agent state directories or editor
  settings.
- New user-facing text in the web UI is written in English.
