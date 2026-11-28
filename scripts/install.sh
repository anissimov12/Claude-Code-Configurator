#!/bin/sh
# Copyright (C) 2026 myryafka - github.com/anissimov12 (please preserve the attribution)
#
# ccfg installer (Linux, macOS): downloads the compiled binary + plugins from the latest GitHub release.
#
#   curl -fsSL https://raw.githubusercontent.com/anissimov12/Claude-Code-Configurator/master/scripts/install.sh | sh
#
# Environment:
#   CCFG_VERSION=0.5.0      install this release instead of the latest
#   CCFG_HOME=~/.ccfg       where it goes (bin/ccfg, plugins/); the binary finds ../plugins by itself
#   CCFG_BASELINE=1         force the build for CPUs without AVX2 (picked by itself on Linux)
#   CCFG_NO_MODIFY_PATH=1   do not touch the shell profile
#   CCFG_BASE_URL=...       download from here instead of the GitHub release (mirror, tests)

set -eu

REPO="anissimov12/Claude-Code-Configurator"
HOME_DIR="${CCFG_HOME:-$HOME/.ccfg}"
VERSION="${CCFG_VERSION:-latest}"

say() { printf '%s\n' "$*"; }
die() { printf 'ccfg install: %s\n' "$*" >&2; exit 1; }

if command -v curl >/dev/null 2>&1; then
  fetch() { curl -fsSL --retry 3 -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then
  fetch() { wget -q -O "$2" "$1"; }
else
  die "curl or wget is required"
fi
command -v tar >/dev/null 2>&1 || die "tar is required"

# ---- platform ---------------------------------------------------------------------------------
case "$(uname -s)" in
  Linux)  os=linux ;;
  Darwin) os=darwin ;;
  *) die "unsupported OS: $(uname -s) (Windows: use install.ps1)" ;;
esac
case "$(uname -m)" in
  x86_64|amd64)  arch=x64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) die "unsupported CPU: $(uname -m)" ;;
esac
# a shell started under Rosetta reports x86_64 on an Apple Silicon Mac: take the native build
if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proxy_translated 2>/dev/null || echo 0)" = 1 ]; then
  arch=arm64
fi

suffix=""
if [ "$os" = linux ]; then
  if ls /lib/ld-musl-* /usr/lib/ld-musl-* >/dev/null 2>&1 || (ldd --version 2>&1 | grep -qi musl); then
    suffix="-musl"
  fi
fi
baseline=""
if [ "$arch" = x64 ]; then
  if [ "${CCFG_BASELINE:-}" = 1 ]; then
    baseline="-baseline"
  elif [ "$os" = linux ] && [ -r /proc/cpuinfo ] && ! grep -qw avx2 /proc/cpuinfo; then
    baseline="-baseline"
  fi
fi
# the release has no musl+baseline build: musl hosts take the plain musl one
[ -n "$suffix" ] && baseline=""
asset="ccfg-$os-$arch$baseline$suffix"

case "$VERSION" in
  *) [ -n "${CCFG_BASE_URL:-}" ] && base="${CCFG_BASE_URL%/}" ;;
esac
[ -n "${base:-}" ] || case "$VERSION" in
  latest) base="https://github.com/$REPO/releases/latest/download" ;;
  *)      base="https://github.com/$REPO/releases/download/v${VERSION#v}" ;;
esac

# ---- download + verify ------------------------------------------------------------------------
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

say "ccfg: $asset ($VERSION) -> $HOME_DIR"
fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || die "cannot download SHA256SUMS ($base) - does the release exist?"
fetch "$base/$asset" "$tmp/$asset" || die "cannot download $asset"
fetch "$base/plugins.tar.gz" "$tmp/plugins.tar.gz" || die "cannot download plugins.tar.gz"

if command -v sha256sum >/dev/null 2>&1; then
  sum() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  sum() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
  die "sha256sum or shasum is required to verify the download"
fi

verify() { # <file name>
  want="$(awk -v f="$1" '{ n = $2; sub(/^\*/, "", n); sub(/\r$/, "", n); if (n == f) { print $1; exit } }' "$tmp/SHA256SUMS")"
  [ -n "$want" ] || die "no checksum for $1 in SHA256SUMS"
  [ "$(sum "$tmp/$1")" = "$want" ] || die "checksum mismatch for $1 - download is corrupt, nothing installed"
}
verify "$asset"
verify plugins.tar.gz

# ---- install ----------------------------------------------------------------------------------
mkdir -p "$HOME_DIR/bin"
chmod +x "$tmp/$asset"
mv -f "$tmp/$asset" "$HOME_DIR/bin/ccfg"   # a rename: a running router keeps its old image

mkdir "$tmp/x" && tar -xzf "$tmp/plugins.tar.gz" -C "$tmp/x"
rm -rf "$HOME_DIR/plugins"
mv "$tmp/x/plugins" "$HOME_DIR/plugins"

# ---- PATH -------------------------------------------------------------------------------------
bindir="$HOME_DIR/bin"
case ":$PATH:" in
  *":$bindir:"*) onpath=1 ;;
  *) onpath=0 ;;
esac
if [ "$onpath" = 0 ] && [ -z "${CCFG_NO_MODIFY_PATH:-}" ]; then
  line="export PATH=\"$bindir:\$PATH\""
  case "$(basename "${SHELL:-sh}")" in
    zsh)  profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
    bash) if [ "$os" = darwin ]; then profile="$HOME/.bash_profile"; else profile="$HOME/.bashrc"; fi ;;
    fish) profile="$HOME/.config/fish/config.fish"; line="fish_add_path \"$bindir\"" ;;
    *)    profile="$HOME/.profile" ;;
  esac
  mkdir -p "$(dirname "$profile")"
  if ! grep -qsF "$bindir" "$profile"; then
    printf '\n# ccfg\n%s\n' "$line" >> "$profile"
    say "ccfg: added $bindir to PATH in $profile - open a new terminal (or: . \"$profile\")"
  fi
fi

say "ccfg: installed. Run: ccfg"
[ "$onpath" = 1 ] || say "      (this terminal: $bindir/ccfg)"
