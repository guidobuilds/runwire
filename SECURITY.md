# Security policy

Runwire is a local, read-only analysis tool. It still reads sensitive session metadata, so security
reports are welcome and taken seriously.

## Supported versions

Runwire is in **beta**. Only the `main` branch and the latest 0.x release receive fixes. Older 0.x
versions are not supported.

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

Report it privately through GitHub Security Advisories:

<https://github.com/guidobuilds/runwire/security/advisories/new>

If that form is unavailable, contact [@guidobuilds](https://github.com/guidobuilds) on GitHub and ask
for a private channel before sharing details.

Please include:

- Affected version (`runwire --version`) or commit.
- The impact, and who could exploit it.
- Reproduction steps or a proof of concept, without real session content.
- Whether it requires a non-default configuration, for example `--expose`.
- A suggested fix, if you have one.

Scanner output without an impact analysis is closed with a pointer to this policy.

## Our process

- We acknowledge the report, triage it and work on a fix as soon as the maintainer is able to. This is
  a spare-time project, so there are no guaranteed response or fix times.
- We agree on the disclosure date with you.
- We credit you in the advisory unless you prefer to stay anonymous.

There is no paid bug bounty.

## Security model

Runwire is designed for a single trusted machine:

- **Loopback only by default.** `runwire serve` binds to `127.0.0.1` and refuses a non-loopback
  host unless `--expose` is passed. On loopback it rejects requests addressed to any other host name,
  which blocks DNS rebinding. The API has no authentication.
- **No network calls.** Import and discovery never contact a remote service.
- **Read-only harness access.** Harness logs and databases are opened read-only and never modified.
- **Metadata only.** Allowlists drop prompts, responses, code, tool input/output and reasoning
  before validation or storage.
- **Local SQLite.** The database is created with owner-only permissions where the platform supports
  it.

Treat the database as sensitive: it contains project paths, branch names, model names and usage
statistics. Do not commit it, publish it, or expose the API to an untrusted network.

## In scope

- Session content (prompts, responses, code, tool input/output, reasoning) reaching the database, logs
  or API.
- Reaching the loopback API or `POST /api/scan` from another site or machine without `--expose`.
- Writing to harness files, or reading files outside the documented locations.
- Path traversal, XSS or content-type confusion in `runwire serve` and the web UI.
- The installers, release files and release workflow.
- Dependency vulnerabilities reachable from Runwire code.

## Out of scope

- Vulnerabilities that require an already-compromised local account.
- Attacks that rely on running an untrusted harness or on tampering with the session files Runwire
  reads.
- The documented risk of `--expose`, which is an explicit opt-in.
- Missing authentication on the loopback API, which is a documented design choice.
- Missing headers or best practices with no demonstrated impact.
- Denial of service without a concrete, low-cost reproduction.

## Safe harbor

We will not pursue legal action against researchers who:

- Test only against their own machine and data.
- Do not access, modify or copy data that is not theirs.
- Stop once they confirm a vulnerability and report it privately.
- Give us reasonable time to fix it before public disclosure.

## Dependencies

Dependencies are pinned and updated through Dependabot pull requests. CI fails on
unlisted high or critical advisories and runs lint, typecheck and
the full test suite on Linux, macOS and Windows.

Release files carry SHA-256 checksums, which the installers verify, and GitHub build provenance
([docs/usage/install.md](docs/usage/install.md#verify-a-download)). The binaries are not yet signed with an
Apple or Microsoft certificate.
