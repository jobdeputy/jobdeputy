#!/usr/bin/env bash
# #405 (decision 0030): must this prod release wait for a person? Releases deploy prod on their
# own after the soak and dev's alarm gate, except when:
#   - the repository variable JD_PROD_HOLD is set (the maintainer's switch to block releases), or
#   - the last release that reached prod failed there (a failed deploy, or a failed check or
#     alarm and the automatic rollback): someone looks before prod changes again. The next
#     release that passes in prod clears it.
# Prints why (the release then waits at "Hold for review", the prod-hold environment's reviewer)
# or nothing.
#
# Usage: JD_PROD_HOLD=… scripts/prod-hold.sh <this Release prod run ID>
#   Needs the GitHub CLI (gh) and GH_TOKEN (in Actions: github.token, with actions: read).
set -euo pipefail

this="${1:-}"
[[ "$this" =~ ^[0-9]+$ ]] || { echo "usage: $0 <this Release prod run ID>" >&2; exit 2; }
repo="${GITHUB_REPOSITORY:-jobdeputy/jobdeputy}"

if [ -n "${JD_PROD_HOLD:-}" ]; then
  echo "releases are held (repository variable JD_PROD_HOLD: ${JD_PROD_HOLD})"
  exit 0
fi

# The newest finished releases on main, newest first; the first whose prod job ran decides.
runs=$(gh api "repos/$repo/actions/workflows/release-prod.yml/runs?branch=main&status=completed&per_page=30" \
  --jq ".workflow_runs[] | select(.id != $this) | .id")
for run in $runs; do
  conclusion=$(gh api "repos/$repo/actions/runs/$run/jobs" \
    --jq '[.jobs[] | select(.name == "Deploy prod-iad")][0].conclusion // empty')
  case "$conclusion" in
    success) exit 0 ;;
    failure) echo "the last release to reach prod (run $run) failed there"; exit 0 ;;
    *) ;; # skipped, cancelled or absent: it never reached prod
  esac
done
