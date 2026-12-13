#!/usr/bin/env bash
# import_repos.sh: merge the old WRF repositories, with history, into apps/ here.
#
#   tools/migration/import_repos.sh [--branch main|mvp] --work <dir>
#
# For each old repository: clone it fresh from GitHub into <dir>, rewrite its history
# into apps/<app>/ with git filter-repo, and merge the result into the CURRENT branch.
#   --branch main  (default) the six repositories' default branches.
#   --branch mvp   the mvp branches of the three repositories that have one. Run it on a
#                  local branch that already contains the main import.
#
# Safe to re-run: the rewrite gives the same commits every time, so a later run merges
# only what the old repositories gained since. It changes nothing on GitHub and never
# pushes. See docs/runbooks/repo-merge-switch.md.
#
# Rewrites (ADR-0002): "(#12)" and "Merge pull request #12" in commit TITLES become
# Surxe/<old-repo>#12; the Exporter's Windows DLLs are dropped from history.
# The commit each repository was imported at goes in tools/migration/sources-<branch>.tsv
# (ADR-0025, G-0025-5).
set -euo pipefail

BRANCH=main; WORK=""
while [ $# -gt 0 ]; do
  case "$1" in
    --branch) BRANCH="${2:?}"; shift 2 ;;
    --work)   WORK="${2:?}"; shift 2 ;;
    *) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
  esac
done
stop() { echo "STOP: $*" >&2; exit 1; }
[ -n "$WORK" ] || stop "--work <dir> is required"
case "$BRANCH" in main|mvp) ;; *) stop "--branch must be main or mvp" ;; esac

# old repository : app folder : its default branch : has an mvp branch
REPOS="
WRFrontiers-Exporter:exporter:main:yes
WRFrontiersDB-Parser:parser:main:yes
WRFrontiersDB-Orchestrator:orchestrator:main:no
WRFrontiersDB-Site:site:main:yes
WRFrontiersDB-Discord-Bot:bot:main:no
WRFrontiers-News-Scraper:news-scraper:master:no
"
filter_repo() { uvx git-filter-repo@2.47.0 --quiet --force "$@" 2>&1 | { grep -vE "^NOTICE|^ +(in the manual|\(was )|^New history|^Completely" || true; }; }

ROOT="$(git rev-parse --show-toplevel)"; cd "$ROOT"
[ -z "$(git status --porcelain)" ] || stop "$ROOT has uncommitted changes"
[ "$(git branch --show-current)" != main ] || stop "run this on a branch, not main"
mkdir -p "$WORK"; WORK="$(cd "$WORK" && pwd)"
SOURCES="tools/migration/sources-$BRANCH.tsv"
rows=""

for entry in $REPOS; do
  IFS=: read -r repo app default has_mvp <<< "$entry"
  src="$default"
  if [ "$BRANCH" = mvp ]; then [ "$has_mvp" = yes ] || continue; src=mvp; fi
  clone="$WORK/$BRANCH-$app"
  rm -rf "$clone"
  git clone -q --no-tags --single-branch --branch "$src" "https://github.com/Surxe/$repo.git" "$clone"
  sha="$(git -C "$clone" rev-parse HEAD)"

  drop=()
  [ "$app" != exporter ] || drop=(--invert-paths --path-glob '*.dll')
  if [ ${#drop[@]} -gt 0 ]; then (cd "$clone" && filter_repo "${drop[@]}"); fi
  (cd "$clone" && filter_repo --to-subdirectory-filter "apps/$app" \
    --message-callback "
title, sep, body = message.partition(b'\n')
title = re.sub(rb'\(#(\d+)\)', rb'(Surxe/$repo#\1)', title)
title = re.sub(rb'^Merge pull request #(\d+)', rb'Merge pull request Surxe/$repo#\1', title)
return title + sep + body")

  git fetch -q --no-tags "$clone" "$src"
  if git merge-base --is-ancestor FETCH_HEAD HEAD; then
    echo "RESULT: $repo@${sha:0:7} already merged"
  else
    n="$(git rev-list --count HEAD..FETCH_HEAD)"
    git merge -q --no-ff --allow-unrelated-histories FETCH_HEAD \
      -m "Import $repo ($src at ${sha:0:12}) into apps/$app" \
      || stop "merge conflict importing $repo: resolve and commit, then re-run"
    echo "RESULT: $repo@${sha:0:7} -> apps/$app ($n commits)"
  fi
  rows+="$repo	$src	apps/$app	$sha"$'\n'
done

# Git reads .gitmodules only at the root, so the Site's copy stops working once moved.
[ ! -f apps/site/.gitmodules ] || git rm -q apps/site/.gitmodules
if [ ! -f .gitmodules ]; then
  git config -f .gitmodules submodule.apps/site/vendor/wrf-design.path apps/site/vendor/wrf-design
  git config -f .gitmodules submodule.apps/site/vendor/wrf-design.url https://github.com/Surxe/WRFrontiersDB-Design
fi
mkdir -p tools/migration
printf 'repository\tbranch\tfolder\tcommit\n%s' "$rows" > "$SOURCES"
git add .gitmodules "$SOURCES"
git diff --cached --quiet || git commit -q -m "Record the commits the old repositories were imported at ($BRANCH)"
echo "RESULT: done; imported commits are in $SOURCES"
