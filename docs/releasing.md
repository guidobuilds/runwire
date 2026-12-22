# Releasing

Decisions: D103–D107 in [DECISIONS.md](DECISIONS.md). Runwire is beta: versions are 0.x.

## Choose the version

[SemVer](https://semver.org) for 0.x:

- **Minor** (`0.1.0` → `0.2.0`): a change in the CLI, HTTP API, contract or database schema that can
  break existing use, or a new feature.
- **Patch** (`0.1.0` → `0.1.1`): fixes only.
- **Pre-release** (`0.2.0-rc.1`): published as a GitHub pre-release. The installers ignore it unless
  `RUNWIRE_VERSION` names it.

## Publish

1. In a pull request, set `version` in the root `package.json`. Merge it once CI is green.
2. Tag the merge commit on `main` and push the tag:

   ```sh
   git switch main && git pull
   git tag "v$(bun -p 'require("./package.json").version')"
   git push origin "v$(bun -p 'require("./package.json").version')"
   ```

3. The `release` workflow does the rest. Edit the generated notes afterwards if a change needs an
   explanation, such as a schema change.

Never move or reuse a published tag. To fix a bad release, publish a new patch version.

## What the workflow does

`.github/workflows/release.yml`:

1. **verify**: the tag equals `v` + `version` and its commit is on `main`.
2. **test**: the whole `test` workflow.
3. **build**: on one runner per target, `bun run build` and `bun run smoke`.
4. **publish**: re-checks the checksums, attests build provenance and creates the release with
   generated notes. Only this job can write to the repository.

Pull requests that touch the packaging run **build** only. Nothing is published from them.

## Build locally

```sh
bun run build   # dist/runwire-<os>-<arch>.tar.gz (.zip on Windows) and its .sha256
bun run smoke   # installs that archive in a temporary directory and exercises it
```

`smoke` checks that the installer rejects a wrong checksum, installs and reinstalls, and that the
installed binary reports its version, imports fixtures, serves the UI and API, and ignores the
`bunfig.toml` of the directory it runs in. On Windows in CI it also checks the user `PATH`.

## Upgrade Bun

Change `packageManager` and `engines.bun` in `package.json` and `bun-types` in the same pull request.
Compare the archive size and wait for the first patch of a new minor when nothing in it is urgent.

## Repository settings

Set once, in GitHub:

- A tag ruleset for `v*` that restricts who can create tags and blocks updates and deletions.
- **Immutable releases**, so published files cannot be replaced.

## Not done yet

- Apple Developer ID signing and notarization, and Windows Authenticode. Both need a paid certificate.
- Homebrew, Scoop or npm packages.
