#!/usr/bin/env bash
# #169 (decision 0030): has dev moved on from the build Release prod is about to ship? Prints why
# (and the release stops: its soak no longer proved this build) or nothing (still current).
# Dev has moved on if, after Deploy dev run <run ID> was created, either
#   - a newer Deploy dev run on main started deploying dev (whether it then passed or not), or
#   - a Rollback run was started (it may have put an older build on dev).
#
# Usage: scripts/release-superseded.sh <Deploy dev run ID>
#   Needs the GitHub CLI (gh) and GH_TOKEN (in Actions: github.token, with actions: read).
set -euo pipefail

run="${1:-}"
[[ "$run" =~ ^[0-9]+$ ]] || { echo "usage: $0 <Deploy dev run ID>" >&2; exit 2; }
repo="${GITHUB_REPOSITORY:-jobdeputy/jobdeputy}"
created=$(gh api "repos/$repo/actions/runs/$run" --jq .created_at)

# Runs created after ours (newest first; a page of 20 is plenty for a soak's window).
newer=$(gh api "repos/$repo/actions/workflows/deploy-dev.yml/runs?branch=main&per_page=20" \
  --jq ".workflow_runs[] | select(.created_at > \"$created\") | .id")
for id in $newer; do
  deployed=$(gh api "repos/$repo/actions/runs/$id/jobs" --jq '[.jobs[]
      | select(.name == "Deploy dev-iad")
      | select(.status == "in_progress" or (.status == "completed" and .conclusion != "skipped"))
    ] | length')
  if [ "$deployed" != "0" ]; then
    echo "Deploy dev run $id has deployed a newer build to dev"
    exit 0
  fi
done

rollbacks=$(gh api "repos/$repo/actions/workflows/rollback.yml/runs?per_page=20" \
  --jq "[.workflow_runs[] | select(.created_at > \"$created\")] | .[0].id // empty")
if [ -n "$rollbacks" ]; then
  echo "Rollback run $rollbacks ran after this build reached dev"
fi
