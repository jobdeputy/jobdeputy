#!/usr/bin/env bash
# #232 (decision 0026): one PR Integration run at a time. PR stacks share one test user pool and
# its four fixed accounts, so two runs at once would clash over their sign-ins.
#
#   integration-lock.sh take      # waits until it holds the lock (up to LOCK_WAIT_MINUTES)
#   integration-lock.sh check     # fails unless this run holds it (read only: the test job's)
#   integration-lock.sh release   # gives it back, only if this run holds it
#
# The lock is the tag `integration-lock`: creating a ref is atomic, so only one run can. The tag's
# message names the run that holds it and when it took it; a lock held longer than
# LOCK_STALE_MINUTES (longer than any run) was abandoned and is taken over.
# Needs GH_TOKEN (contents: write; read for check), REPO (owner/name) and HOLDER (this workflow
# run's ID: the same for every attempt, so "Re-run failed jobs" after a release fails check).
set -euo pipefail

: "${GH_TOKEN:?}" "${REPO:?}" "${HOLDER:?}"
REF=tags/integration-lock
WAIT=$((${LOCK_WAIT_MINUTES:-70} * 60))
STALE=$((${LOCK_STALE_MINUTES:-60} * 60))
POLL=${LOCK_POLL_SECONDS:-30}

# The holder's tag message ("holder=<id> at=<epoch> pr=<n>"), or nothing when the lock is free.
holder_message() {
  local sha
  sha=$(gh api "repos/$REPO/git/ref/$REF" --jq .object.sha 2>/dev/null) || return 0
  gh api "repos/$REPO/git/tags/$sha" --jq .message
}

take() {
  local start main tag err message at age
  start=$(date -u +%s)
  main=$(gh api "repos/$REPO/commits/main" --jq .sha)
  err=$(mktemp)
  while true; do
    tag=$(gh api "repos/$REPO/git/tags" -f tag=integration-lock -f object="$main" -f type=commit \
      -f message="holder=$HOLDER at=$(date -u +%s) pr=${PR:-?}" --jq .sha)
    if gh api "repos/$REPO/git/refs" -f ref="refs/$REF" -f sha="$tag" >/dev/null 2>"$err"; then
      echo "Took the Integration lock ($HOLDER)."
      return 0
    fi
    if ! grep -q 'already exists' "$err"; then
      cat "$err" >&2
      exit 1
    fi
    message=$(holder_message)
    at=$(sed -nE 's/.*at=([0-9]+).*/\1/p' <<<"$message")
    age=$(($(date -u +%s) - ${at:-0}))
    if [ "$age" -gt "$STALE" ]; then
      # Delete only the lock just read, so a run that took it a moment ago keeps it.
      if [ "$(holder_message)" = "$message" ]; then
        echo "::warning::Taking over an abandoned Integration lock ($message, ${age}s old)."
        gh api -X DELETE "repos/$REPO/git/refs/$REF" >/dev/null 2>&1 || true
      fi
      continue
    fi
    if [ $(($(date -u +%s) - start)) -gt "$WAIT" ]; then
      echo "::error::Waited $((WAIT / 60)) minutes for the Integration lock ($message). Re-run this check later."
      exit 1
    fi
    echo "Waiting for another PR's Integration run ($message)."
    sleep "$POLL"
  done
}

check() {
  local message
  message=$(holder_message)
  case "$message" in
    "holder=$HOLDER "*) echo "This run holds the Integration lock." ;;
    *)
      echo "::error::This run doesn't hold the Integration lock (${message:-it is free}). Use \"Re-run all jobs\", which takes it again."
      exit 1
      ;;
  esac
}

release() {
  local message
  message=$(holder_message)
  case "$message" in
    "holder=$HOLDER "*)
      gh api -X DELETE "repos/$REPO/git/refs/$REF" >/dev/null
      echo "Released the Integration lock."
      ;;
    '') echo "The Integration lock is free already." ;;
    *) echo "Another run holds the Integration lock ($message): left as it is." ;;
  esac
}

case "${1:-}" in
  take) take ;;
  check) check ;;
  release) release ;;
  *)
    echo "usage: integration-lock.sh take|check|release" >&2
    exit 2
    ;;
esac
