#!/usr/bin/env bash
# setup.sh: take a fresh clone (or worktree) of this repository to working.
#
#   tools/setup.sh [app ...]
#
# Apps: exporter mapper parser orchestrator bot site (default: all). Every step is
# idempotent, so it is also how to refresh a checkout after a pull. Run it as the
# user who owns the checkout; it never needs root.
#
#   - Python apps: uv makes each its own .venv in apps/<app>, with exactly the packages
#     uv.lock names (others are removed) and the app installed editable, extras included.
#     A venv is never shared with, or copied from, another checkout: an old clone's
#     venv holds an editable install of the old clone's code.
#   - The News-Scraper is standard library only and runs under the Orchestrator's
#     Python, so it has no venv of its own.
#   - site: the Design submodule, npm ci at the root (when the lockfile changed), the two
#     Data symlinks and the slug map.
#
# It also turns on the repository's git hooks (.githooks/: gitleaks before a commit) and
# lets git blame skip the commits in .git-blame-ignore-revs. Worktrees share both settings.
#
# REPOS_DIR (env, default /srv/dev/repos) locates the WRFrontiersDB-Data clone,
# which stays its own repository. Used by both machines, /merged and cloud sessions.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPOS_DIR="${REPOS_DIR:-/srv/dev/repos}"
DATA_DIR="$REPOS_DIR/WRFrontiersDB-Data"
ALL="exporter mapper parser orchestrator bot site"

stop() { echo "STOP: $*" >&2; exit 1; }
apps="${*:-$ALL}"
for app in $apps; do
  case " $ALL " in *" $app "*) ;; *) stop "unknown app '$app' (apps: $ALL)" ;; esac
done

python_app() {
  local app="$1" dir="$ROOT/apps/$1"
  command -v uv >/dev/null || stop "uv not found: https://docs.astral.sh/uv/ (on the server, home-server's host/install-uv.sh)"
  UV_PROJECT_ENVIRONMENT="$dir/.venv" \
    uv sync -q --project "$ROOT" --locked --package "wrfdb-$app" --all-extras
  echo "RESULT: $app venv ready ($("$dir/.venv/bin/python" --version))"
}

site() {
  local dir="$ROOT/apps/site"
  git -C "$ROOT" submodule update --init --recursive
  if ! command -v npm >/dev/null && [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
    # shellcheck disable=SC1091
    . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null
  fi
  command -v npm >/dev/null || stop "npm not found (install Node, or nvm in ~/.nvm)"
  if [ ! -d "$ROOT/node_modules" ] || [ "$ROOT/package-lock.json" -nt "$ROOT/node_modules" ]; then
    (cd "$ROOT" && npm ci --no-audit --no-fund)
    touch "$ROOT/node_modules"
  fi
  echo "RESULT: site node_modules ready (node $(node --version))"

  [ -d "$DATA_DIR/.git" ] || stop "no Data clone at $DATA_DIR: clone Surxe/WRFrontiersDB-Data there, or set REPOS_DIR"
  ln -sfnT "$DATA_DIR" "$dir/WRFrontiersDB-Data"
  ln -sfnT "$DATA_DIR" "$dir/public/WRFrontiersDB-Data"
  (cd "$dir" && npm run -s sync:slugs)
  echo "RESULT: site linked to $DATA_DIR"
}

git -C "$ROOT" config core.hooksPath .githooks
git -C "$ROOT" config blame.ignoreRevsFile .git-blame-ignore-revs

for app in $apps; do
  if [ "$app" = site ]; then site; else python_app "$app"; fi
done
echo "RESULT: done ($apps)"
