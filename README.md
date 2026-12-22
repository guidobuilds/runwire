# Runwire

**Local, read-only visibility into coding-agent sessions.** Runwire reads the session files your
harness already writes to disk, keeps only operational metadata and token usage, and stores it in
SQLite so you can see where a hand-built agent setup burns tokens and time.

> [!WARNING]
> **Runwire is early beta (0.x).** The data contract, SQLite schema, CLI flags and HTTP API may
> change without notice between releases. It is a local analysis tool, not production
> infrastructure. Back up `~/.runwire/runwire.db` before upgrading.
>
> **The web UI is incomplete.** Some panels are placeholders or still being designed. The import
> path and the database are the stable part today.

[![CI](https://github.com/guidobuilds/runwire/actions/workflows/test.yml/badge.svg)](https://github.com/guidobuilds/runwire/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Status: beta](https://img.shields.io/badge/status-beta-orange.svg)](#project-status)

## What it does

- **Reads only.** It never modifies harness logs, harness databases or your configuration.
- **Metadata only.** Prompts, responses, reasoning, code, tool input and tool output are never
  stored. A per-adapter allowlist decides which fields survive; everything else is dropped before
  validation. Harness-generated titles are the single opt-in exception.
- **Local only.** No account, no API key, no cloud service, no telemetry.
- **Harness-agnostic.** One package per harness; the same contract and test kit for all of them.

What ends up in the database: one row per session with token totals (uncached input, cached input,
cache write, output, reasoning), timing, model and mode history, compactions, tool calls by
category, subagent lineage and an ordered timeline. See
[docs/usage/what-runwire-knows.md](docs/usage/what-runwire-knows.md).

## Supported harnesses

| Harness | Status | Data source |
|---|---|---|
| Claude Code | supported | `~/.claude/projects/**` (JSONL) |
| OpenCode | supported | `~/.local/share/opencode/*.db` (SQLite, read-only) |
| Pi | supported | `~/.pi/agent/sessions/**` (JSONL) |
| Gentle Shell | supported | isolated home plus `gentle-agents/sessions` trees |
| Codex | supported | `~/.codex/sessions/**` (JSONL, also zstd) |
| Grok Build | planned | — |

Sessions that [Orca](docs/orca.md) launched, assigned work to or messaged are linked across harnesses.

Unavailable signals stay `NULL`; nothing is inferred. Coverage per signal is in
[docs/usage/what-runwire-knows.md](docs/usage/what-runwire-knows.md#harness-coverage).

## Install

macOS and Linux (glibc), arm64 or x64:

```sh
curl -fsSL https://github.com/guidobuilds/runwire/releases/latest/download/install.sh | sh
```

Windows x64, in PowerShell:

```powershell
irm https://github.com/guidobuilds/runwire/releases/latest/download/install.ps1 | iex
```

The installer verifies the SHA-256 checksum and installs a single executable; Bun is not needed. Run
it again to upgrade. Pinning a version, other directories, verifying provenance and uninstalling:
[docs/usage/install.md](docs/usage/install.md).

## Quick start

You need at least one supported harness, with sessions already on disk.

```sh
runwire import     # read sessions into ~/.runwire/runwire.db
runwire serve      # web UI and API on http://127.0.0.1:8787
```

To inspect sessions without writing anything:

```sh
runwire discover --adapter claude-code --json > inventory.ndjson
```

## Run from source

Requires [Bun](https://bun.sh) **1.4.5 or newer**.

```sh
git clone https://github.com/guidobuilds/runwire.git
cd runwire
bun install

bun run runwire import     # read sessions into ~/.runwire/runwire.db
bun run dev                # API on :8787 + web UI on :5173
```

`bun run dev` starts both halves under one process; `Ctrl-C` stops both. Use
`./scripts/dev.sh --import` to refresh the database before starting, `--db <path>` to pick another
store, and `--web-port <n>` / `--api-port <n>` when the default ports are taken
(`bun run dev --web-port 5180 --api-port 8788`).

From source, `runwire <command>` is `bun run runwire <command>`, and `serve` exposes only the API.

## Commands

```text
runwire import   [--adapter <id>] [--home <dir>] [--db <path>] [--no-titles] [--force]
runwire discover --adapter <id> [--home <dir>] [--json] [--no-titles]
runwire serve    [--db <path>] [--host <host>] [--port <n>] [--no-titles] [--expose]
runwire --version
```

The default database is `~/.runwire/runwire.db`. `--db :memory:` is supported. Adapter ids:
`claude-code`, `opencode`, `pi`, `gentle-shell`, `codex`. Full reference:
[docs/usage/commands.md](docs/usage/commands.md).

`runwire serve` binds to loopback only. `--expose` allows a non-loopback bind and prints a warning:
the API has no authentication and serves session metadata plus `POST /api/scan`.

## Development

```sh
bun run lint        # Biome, import boundaries and repository checks
bun run typecheck   # tsc --noEmit in every package
bun run test        # bun test per package, Vitest in packages/web
```

Never run a bare `bun test` at the repo root: `bunfig.toml` excludes `packages/web`, so it would
silently skip the web suite. Architecture and import boundaries are documented in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); decisions are recorded in
[docs/DECISIONS.md](docs/DECISIONS.md).

## Project status

Runwire is **beta** and maintained as a spare-time project. Expect rough edges. The most useful
contributions right now are bug reports, new harness adapters, and documentation fixes. See
[CONTRIBUTING.md](CONTRIBUTING.md).

Roadmap, without dates:

- Stabilize the data contract.
- Finish the session-profile UI.
- Add a Grok Build adapter.
- Sign and notarize the macOS and Windows binaries.

## Security

Runwire is local-first, but it still reads sensitive session metadata. Do not expose the API
publicly. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), never in a
public issue.

## License

[MIT](LICENSE) © 2026 Guido Caffa.
