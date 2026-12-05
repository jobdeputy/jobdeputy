#!/usr/bin/env bash
# #169 (decision 0030): prints the ID of the workflow run that holds the newest good build of a
# stage: its `released-<stage>` artifact, kept only once a deploy passed every check (Deploy dev
# for dev, Release prod for prod; a rollback keeps none). Prints nothing if there is none, or
# none other than the excluded run. Expired artifacts (90 days) don't count.
#
# Usage: scripts/last-good-release.sh <dev|prod> [run ID to leave out]
#   Needs the GitHub CLI (gh) and GH_TOKEN (in Actions: github.token, with actions: read).
set -euo pipefail

stage="${1:-}"
exclude="${2:-}"
case "$stage" in dev | prod) ;; *) echo "usage: $0 <dev|prod> [run ID to leave out]" >&2; exit 2 ;; esac
[[ -z "$exclude" || "$exclude" =~ ^[0-9]+$ ]] || { echo "run ID must be a number" >&2; exit 2; }
repo="${GITHUB_REPOSITORY:-jobdeputy/jobdeputy}"

# Newest first. Only artifacts from main: a branch can't make a "good build" by its name.
gh api "repos/$repo/actions/artifacts?name=released-$stage&per_page=100" \
  --jq "[.artifacts[]
         | select(.expired | not)
         | select(.workflow_run.head_branch == \"main\")
         | select((.workflow_run.id | tostring) != \"$exclude\")
        ] | sort_by(.created_at) | reverse | .[0].workflow_run.id // empty"
