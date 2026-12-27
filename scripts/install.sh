#!/bin/sh

set -eu

REPOSITORY_URL="https://github.com/guidobuilds/runwire"

usage() {
  cat <<'USAGE'
Installs the runwire binary.

  RUNWIRE_VERSION       release to install, for example 0.1.0 (default: latest)
  RUNWIRE_INSTALL_DIR   destination directory (default: ~/.local/bin)
  RUNWIRE_DOWNLOAD_URL  base URL that serves the release files (default: GitHub Releases)
USAGE
}

fail() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

detect_target() {
  os="$(uname -s)"
  arch="$(uname -m)"

  case "$os" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "unsupported system $os; on Windows use install.ps1" ;;
  esac

  case "$arch" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) fail "unsupported architecture $arch" ;;
  esac

  if [ "$os" = darwin ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
    arch=arm64
  fi

  if [ "$os" = linux ] && ldd --version 2>&1 | grep -qi musl; then
    fail "musl systems such as Alpine have no release binary; run Runwire from source: $REPOSITORY_URL"
  fi

  printf '%s-%s\n' "$os" "$arch"
}

download() {
  if command -v curl >/dev/null 2>&1; then
    curl --fail --silent --show-error --location --proto-redir '=https' --retry 3 \
      --output "$2" "$1" || fail "could not download $1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$1" || fail "could not download $1"
  else
    fail "curl or wget is required"
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1"
  else
    fail "sha256sum or shasum is required to verify the download"
  fi
}

release_url() {
  if [ -n "${RUNWIRE_DOWNLOAD_URL:-}" ]; then
    printf '%s\n' "${RUNWIRE_DOWNLOAD_URL%/}"
  elif [ -n "${RUNWIRE_VERSION:-}" ]; then
    printf '%s/releases/download/v%s\n' "$REPOSITORY_URL" "${RUNWIRE_VERSION#v}"
  else
    printf '%s/releases/latest/download\n' "$REPOSITORY_URL"
  fi
}

main() {
  case "${1:-}" in
  '') ;;
  -h | --help)
    usage
    exit 0
    ;;
  *)
    usage >&2
    fail "unknown option $1"
    ;;
  esac

  target="$(detect_target)"
  archive="runwire-$target.tar.gz"
  url="$(release_url)"
  install_dir="${RUNWIRE_INSTALL_DIR:-$HOME/.local/bin}"

  work="$(mktemp -d)"
  staged=''
  trap 'rm -rf "$work"; [ -z "$staged" ] || rm -f "$staged"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  printf 'Downloading %s/%s\n' "$url" "$archive"
  download "$url/$archive" "$work/$archive"
  download "$url/$archive.sha256" "$work/$archive.sha256"

  expected="$(cut -c1-64 "$work/$archive.sha256")"
  actual="$(sha256 "$work/$archive" | cut -c1-64)"
  [ "$expected" = "$actual" ] || fail "checksum mismatch for $archive; nothing was installed"

  tar -xzf "$work/$archive" -C "$work" runwire
  mkdir -p "$install_dir"
  staged="$install_dir/.runwire.$$"
  cp "$work/runwire" "$staged"
  chmod 755 "$staged"
  version="$("$staged" --version)" || fail "the downloaded binary does not run on this system"
  mv -f "$staged" "$install_dir/runwire"
  staged=''

  printf 'Installed runwire %s in %s\n' "$version" "$install_dir/runwire"

  found="$(command -v runwire || true)"
  if [ -z "$found" ]; then
    printf '\n%s is not on your PATH. Add this line to your shell profile:\n\n' "$install_dir"
    printf "  export PATH=\"%s:\$PATH\"\n" "$install_dir"
  elif [ "$found" != "$install_dir/runwire" ]; then
    printf '\nwarning: "runwire" currently resolves to %s\n' "$found" >&2
  fi
  printf '\nNext: runwire import && runwire serve\n'
}

main "$@"
