#!/usr/bin/env bash
# Trace every consumer over the current data and rebuild the inventory beside this script.
#   run.sh <scratch dir>
# Expects WRFrontiersDB-Data and WRFrontiers-Discount-Visualizer beside this repository, and
# this repository and the Visualizer set up (node_modules, .venv). Writes to neither.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
data=$(realpath "$repo/../WRFrontiersDB-Data")
dv=$(realpath "$repo/../WRFrontiers-Discount-Visualizer")
work=$(realpath "$1")
export TRACE_SRC=$here TRACE_OUT=$work/out PYTHONDONTWRITEBYTECODE=1
rm -rf "$TRACE_OUT" && mkdir -p "$TRACE_OUT"

if [ ! -d "$work/wrf" ]; then
  git -C "$repo" worktree add --detach "$work/wrf" HEAD
  ln -s "$repo/node_modules" "$work/wrf/node_modules"
  ln -s "$repo/apps/site/node_modules" "$work/wrf/apps/site/node_modules"
  ln -s "$data" "$work/wrf/apps/site/WRFrontiersDB-Data"
  rmdir "$work/wrf/apps/site/vendor/wrf-design"
  ln -s "$repo/apps/site/vendor/wrf-design" "$work/wrf/apps/site/vendor/wrf-design"
  git -C "$work/wrf" apply "$here/site.patch"
fi

cd "$work/wrf/apps/site"
npx tsx scripts/sync-slugs.ts
hook="--enable-source-maps --import=$here/node.mjs"
TRACE_NAME=build NODE_OPTIONS=$hook npx astro build --outDir "$work/dist" >"$work/build.log" 2>&1
TRACE_NAME=vitest NODE_OPTIONS=$hook npx vitest run --testTimeout 120000 >"$work/vitest.log" 2>&1 || tail -30 "$work/vitest.log"
for scenario in models-compare models-mobile maps drive-legs; do
  # Exits non-zero on console errors: here the fonts and styles behind the linked submodule.
  TRACE_NAME=devserver NODE_OPTIONS=$hook npx tsx scripts/screenshots/run.ts "$scenario" \
    --out "$work/shots/$scenario" >"$work/$scenario.log" 2>&1 || true
done
node "$here/static.mjs" "$PWD" >"$work/static.tsv"

TRACE_NAME=bot PYTHONPATH=$repo/apps/bot/src "$repo/apps/bot/.venv/bin/python" "$here/run_bot.py" "$here" "$data"
if [ ! -d "$work/dv" ]; then
  mkdir "$work/dv"
  git -C "$dv" archive origin/main archive src/backend src/frontend/public/data | tar -x -C "$work/dv"
  ln -s "$data" "$work/dv/WRFrontiersDB-Data"
fi
TRACE_NAME=dv "$dv/.venv/bin/python" "$here/run_dv.py" "$here" "$work/dv/src/backend" >"$work/dv.log"
TRACE_NAME=data python3 "$here/run_data.py" "$here" "$data" >"$work/data.log"

python3 "$here/inventory.py" "$TRACE_OUT" "$data/current/Objects" "$here"
