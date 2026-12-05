#!/usr/bin/env bash
# #169 (decision 0030): did a Rollback run after the build Release prod is about to ship reached
# dev? Prints why (and the release stops: someone judged dev's build bad) or nothing.
# A newer Deploy dev no longer stops a release (the release train, 2026-12-05): it contains this
# build, so dev staying quiet with it running still speaks for this one, and its own release
# waits in line behind this one instead of cancelling it.
#
# Usage: scripts/release-rolled-back.sh <Deploy dev run ID>
#   Needs the GitHub CLI (gh) and GH_TOKEN (in Actions: github.token, with actions: read).
set -euo pipefail

run="${1:-}"
[[ "$run" =~ ^[0-9]+$ ]] || { echo "usage: $0 <Deploy dev run ID>" >&2; exit 2; }
repo="${GITHUB_REPOSITORY:-jobdeputy/jobdeputy}"
created=$(gh api "repos/$repo/actions/runs/$run" --jq .created_at)

rollbacks=$(gh api "repos/$repo/actions/workflows/rollback.yml/runs?per_page=20" \
  --jq "[.workflow_runs[] | select(.created_at > \"$created\")] | .[0].id // empty")
if [ -n "$rollbacks" ]; then
  echo "Rollback run $rollbacks ran after this build reached dev"
fi
