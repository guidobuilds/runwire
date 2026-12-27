# Install Runwire

> **Beta:** back up `~/.runwire/runwire.db` before upgrading; the schema may change between 0.x releases.

Each release is one executable with the web UI inside. Bun is not required.

| System | Architectures |
|---|---|
| macOS | arm64, x64 |
| Linux with glibc | arm64, x64 |
| Windows | x64 |

Alpine and other musl systems have no binary: [run from source](../../README.md#run-from-source).

## Install or upgrade

macOS and Linux:

```sh
curl -fsSL https://github.com/guidobuilds/runwire/releases/latest/download/install.sh | sh
```

Windows, in PowerShell:

```powershell
irm https://github.com/guidobuilds/runwire/releases/latest/download/install.ps1 | iex
```

Run the same command to upgrade. Runwire never checks for updates by itself. On Windows, stop
`runwire serve` first.

## Options

Set these environment variables for the installer:

| Variable | Default | Meaning |
|---|---|---|
| `RUNWIRE_VERSION` | latest stable release | Version to install, for example `0.1.0`. |
| `RUNWIRE_INSTALL_DIR` | `~/.local/bin`; on Windows `%LOCALAPPDATA%\Programs\Runwire` | Destination directory. |
| `RUNWIRE_DOWNLOAD_URL` | GitHub Releases | Base URL of a mirror that serves the release files. |
| `RUNWIRE_NO_MODIFY_PATH` | unset | Windows only: do not add the directory to your user `PATH`. |

```sh
curl -fsSL https://github.com/guidobuilds/runwire/releases/latest/download/install.sh | RUNWIRE_VERSION=0.1.0 sh
```

On macOS and Linux the installer does not edit your shell profile; it prints the line to add when
the directory is not on your `PATH`.

## Verify a download

The installers check the SHA-256 checksum. To check that GitHub Actions built a file from this
repository, download it from the releases page and run:

```sh
gh attestation verify runwire-darwin-arm64.tar.gz --repo guidobuilds/runwire
```

## Unsigned binaries

The binaries are not signed with an Apple or Microsoft certificate yet. The installer commands above
are not affected on macOS. If you download the archive with a browser, macOS blocks the executable
until you run `xattr -d com.apple.quarantine runwire`. Windows SmartScreen may show a warning.

## Uninstall

```sh
rm ~/.local/bin/runwire
rm -r ~/.runwire   # optional: also deletes the database
```

On Windows, delete `%LOCALAPPDATA%\Programs\Runwire`, remove it from your user `PATH`, and optionally
delete `%USERPROFILE%\.runwire`.
