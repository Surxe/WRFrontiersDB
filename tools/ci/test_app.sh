#!/usr/bin/env bash
# test_app.sh: one Python app's or package's tests, as CI runs them (.github/workflows/ci.yaml).
#
#   tools/ci/test_app.sh <app>     # a folder in apps/ or packages/, e.g. parser
#
# An app in the uv workspace gets exactly what uv.lock says, in the root .venv (so do not
# run two apps at once in one checkout). The News-Scraper needs no packages.
set -euo pipefail

app="${1:?usage: test_app.sh <app>}"
cd "$(dirname "$0")/../.."
if [ -d "packages/$app" ]; then cd "packages/$app"; else cd "apps/$app"; fi

run=(python3)
if [ -f pyproject.toml ]; then
  uv sync --locked --package "wrfdb-$app" --all-extras
  run=(uv run --no-sync python)
fi

case "$app" in
  bot) "${run[@]}" -m pytest -q ;;
  *)   "${run[@]}" -m unittest discover -s tests -p "test_*.py" -v ;;
esac
