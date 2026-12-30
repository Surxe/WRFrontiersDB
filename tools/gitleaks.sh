#!/usr/bin/env bash
# gitleaks.sh: look for secrets with a pinned gitleaks (ADR-0004, decision 8).
#
#   tools/gitleaks.sh staged     # what is about to be committed (.githooks/pre-commit)
#   tools/gitleaks.sh history    # every commit of this branch (CI)
#
# The binary is downloaded once, checked against its checksum, and kept in
# ~/.cache/wrfdb. Findings are printed without the secret itself.
set -euo pipefail

VERSION=8.30.1
SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb   # linux_x64

cd "$(git rev-parse --show-toplevel)"
bin="${XDG_CACHE_HOME:-$HOME/.cache}/wrfdb/gitleaks-$VERSION"
if [ ! -x "$bin" ]; then
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL --retry 3 -o "$tmp/gitleaks.tar.gz" \
    "https://github.com/gitleaks/gitleaks/releases/download/v$VERSION/gitleaks_${VERSION}_linux_x64.tar.gz"
  echo "$SHA256  $tmp/gitleaks.tar.gz" | sha256sum --check --quiet
  tar -xzf "$tmp/gitleaks.tar.gz" -C "$tmp" gitleaks
  mkdir -p "$(dirname "$bin")"
  mv "$tmp/gitleaks" "$bin"
fi

case "${1:-}" in
  staged)  "$bin" git --staged --redact --no-banner --log-level warn --verbose ;;
  history) "$bin" git --redact --no-banner --verbose --log-opts=HEAD ;;
  *) echo "usage: tools/gitleaks.sh staged|history" >&2; exit 2 ;;
esac
