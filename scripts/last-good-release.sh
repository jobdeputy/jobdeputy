#!/usr/bin/env bash
# #169 (decision 0030): which run holds a stage's good builds. A good build is a run's
# `released-<stage>` artifact, kept only once a deploy (or a rollback) passed every check. It
# counts only if it is ours: made in this repository, on main, by Deploy dev (dev), Release prod
# (prod) or Rollback. A fork's pull request can upload an artifact with any name, so the name
# alone proves nothing. Expired artifacts (90 days) don't count.
#
# Usage:
#   scripts/last-good-release.sh <dev|prod> [run ID to leave out]  newest good build's run ID (or nothing)
#   scripts/last-good-release.sh <dev|prod> --check <run ID>       exit 0 only if that run holds one
#   scripts/last-good-release.sh <dev|prod> --list                 up to 10, newest first: run, time, commit
# Needs the GitHub CLI (gh) and GH_TOKEN (in Actions: github.token, with actions: read).
set -euo pipefail

usage() {
  echo "usage: $0 <dev|prod> [run ID to leave out | --check <run ID> | --list]" >&2
  exit 2
}
stage="${1:-}"
case "$stage" in dev | prod) ;; *) usage ;; esac
mode=newest
exclude=""
case "${2:-}" in
  --check) mode=check; exclude="${3:-}"; [ -n "$exclude" ] || usage ;;
  --list) mode=list ;;
  *) exclude="${2:-}" ;;
esac
[[ -z "$exclude" || "$exclude" =~ ^[0-9]+$ ]] || { echo "run ID must be a number" >&2; exit 2; }
repo="${GITHUB_REPOSITORY:-jobdeputy/jobdeputy}"

# The workflows that may make a stage's good build, and the events they run on.
if [ "$stage" = dev ]; then
  made_by='.github/workflows/deploy-dev.yml'
else
  made_by='.github/workflows/release-prod.yml'
fi

# Is run $1 one of ours? Its workflow file, event, branch and repository, from the run itself.
ours() {
  gh api "repos/$repo/actions/runs/$1" --jq "
    (.repository.full_name == \"$repo\") and
    (.head_repository.full_name == \"$repo\") and
    (.head_branch == \"main\") and
    ((.path == \"$made_by\" and (.event == \"push\" or .event == \"workflow_dispatch\" or .event == \"workflow_run\")) or
     (.path == \".github/workflows/rollback.yml\" and .event == \"workflow_dispatch\"))" 2>/dev/null
}

if [ "$mode" = check ]; then
  kept=$(gh api "repos/$repo/actions/runs/$exclude/artifacts?name=released-$stage" \
    --jq '[.artifacts[] | select(.expired | not)] | length')
  [ "$kept" != "0" ] || { echo "run $exclude kept no $stage build (or it expired)" >&2; exit 1; }
  [ "$(ours "$exclude")" = true ] ||
    { echo "run $exclude isn't a release run of this repository on main" >&2; exit 1; }
  exit 0
fi

# Newest first, from main in this repository; each candidate's run is then checked itself.
candidates=$(gh api "repos/$repo/actions/artifacts?name=released-$stage&per_page=100" \
  --jq "[.artifacts[]
         | select(.expired | not)
         | select(.workflow_run.head_branch == \"main\")
         | select(.workflow_run.head_repository_id == .workflow_run.repository_id)
         | select((.workflow_run.id | tostring) != \"$exclude\")
        ] | sort_by(.created_at) | reverse | .[] | \"\(.workflow_run.id) \(.created_at) \(.workflow_run.head_sha[0:7])\"")

found=0
while read -r run created sha; do
  [ -n "$run" ] || continue
  [ "$(ours "$run")" = true ] || continue
  if [ "$mode" = newest ]; then
    echo "$run"
    exit 0
  fi
  echo "$run $created $sha"
  found=$((found + 1))
  [ "$found" -lt 10 ] || break
done <<< "$candidates"
