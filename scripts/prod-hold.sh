#!/usr/bin/env bash
# #405 (decision 0030): prod releases deploy on their own after the soak and dev's alarm gate,
# except when a person must look first. Two questions about Release prod runs:
#
# scripts/prod-hold.sh <this run ID>
#   Must this release wait for a person? Prints why, or nothing. It waits when:
#   - an issue labeled release-hold is open (the pipeline page's Block releases button; only
#     collaborators can label one; closing it unblocks), or the repository variable JD_PROD_HOLD
#     is set;
#   - another release is still deploying or watching prod after JD_PROD_WAIT_MINUTES (default
#     110: a prod job takes about 100), since its outcome is unknown;
#   - the last release that started deploying prod didn't pass there: a failed check or alarm and
#     the automatic rollback, a failed deploy, or one cancelled or timed out part way. The next
#     release that passes in prod ends it;
#   - no release in the newest 100 reached prod (nothing to go by: a person looks).
#   A release that stopped before its "Deploy prod" step (out of date, setup, skipped) never
#   changed prod and doesn't count.
#
# scripts/prod-hold.sh <this run ID> --out-of-date
#   Is this run older than a release that already reached prod? Prints why, or nothing. A re-run
#   of an old release must not put its old build back (use Rollback for that on purpose). A
#   Rollback run doesn't count: releases in flight still carry newer code.
#
# Needs the GitHub CLI (gh) and GH_TOKEN (in Actions: github.token, with actions: read). A failed
# read fails the script, and the release with it.
set -euo pipefail

this="${1:-}"
mode="${2:-hold}"
[[ "$this" =~ ^[0-9]+$ ]] || { echo "usage: $0 <this Release prod run ID> [--out-of-date]" >&2; exit 2; }
repo="${GITHUB_REPOSITORY:-jobdeputy/jobdeputy}"
runs_url="repos/$repo/actions/workflows/release-prod.yml/runs?branch=main&per_page=100"

# One run's prod job: "<status> <conclusion> <deploy started: yes|no>" (or "none").
prod_job() {
  gh api "repos/$repo/actions/runs/$1/jobs" --jq '
    [.jobs[] | select(.name == "Deploy prod-iad")][0] // null |
    if . == null then "none" else
      "\(.status) \(.conclusion // "-") \(
        if ([.steps[]? | select(.name == "Deploy prod" and .status != "queued" and
             .status != "pending" and (.conclusion // "") != "skipped")] | length) > 0
        then "yes" else "no" end)"
    end'
}

if [ "$mode" = --out-of-date ]; then
  for run in $(gh api "$runs_url" --jq ".workflow_runs[] | select(.id > $this) | .id"); do
    read -r _ _ started _ <<< "$(prod_job "$run") - -"
    if [ "$started" = yes ]; then
      echo "the newer release run $run already reached prod"
      exit 0
    fi
  done
  exit 0
fi
[ "$mode" = hold ] || { echo "unknown mode: $mode" >&2; exit 2; }

if [ -n "${JD_PROD_HOLD:-}" ]; then
  echo "releases are held (repository variable JD_PROD_HOLD: ${JD_PROD_HOLD})"
  exit 0
fi

# A release deploying or watching prod now: wait for its outcome.
wait_minutes="${JD_PROD_WAIT_MINUTES:-110}"
[[ "$wait_minutes" =~ ^[0-9]{1,3}$ ]] || { echo "JD_PROD_WAIT_MINUTES must be a number" >&2; exit 2; }
deadline=$(( $(date +%s) + wait_minutes * 60 ))
while :; do
  busy=""
  for run in $(gh api "$runs_url&status=in_progress" --jq ".workflow_runs[] | select(.id != $this) | .id"); do
    read -r status _ _ _ <<< "$(prod_job "$run") - -"
    if [ "$status" = in_progress ]; then busy=$run; break; fi
  done
  [ -z "$busy" ] && break
  if (( $(date +%s) >= deadline )); then
    echo "release run $busy is still deploying or watching prod after $wait_minutes minutes"
    exit 0
  fi
  echo "waiting for release run $busy to finish in prod" >&2
  sleep 60
done

# Read after the wait, so a block made meanwhile counts.
blocked=$(gh api "repos/$repo/issues?labels=release-hold&state=open&per_page=100" \
  --jq '[.[] | select(.pull_request == null)][0] // empty | "#\(.number) \(.title)"')
if [ -n "$blocked" ]; then
  echo "releases are blocked by issue $blocked"
  exit 0
fi

# The newest release that started deploying prod decides.
for run in $(gh api "$runs_url&status=completed" --jq ".workflow_runs[] | select(.id != $this) | .id"); do
  read -r _ conclusion started _ <<< "$(prod_job "$run") - -"
  [ "$started" = yes ] || continue
  if [ "$conclusion" != success ]; then
    echo "the last release to reach prod (run $run) didn't pass there ($conclusion)"
  fi
  exit 0
done
echo "no release in the newest 100 reached prod"
