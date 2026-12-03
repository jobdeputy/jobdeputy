#!/usr/bin/env bash
# #232 (decision 0026): one PR Integration run at a time. PR stacks share one test user pool and
# its four fixed accounts, so two runs at once would clash over their sign-ins.
#
#   integration-lock.sh take      # waits until it holds the lock (up to LOCK_WAIT_MINUTES)
#   integration-lock.sh check     # fails unless this run holds a fresh lock (read only)
#   integration-lock.sh release   # gives it back, only if this run holds it
#
# The lock is the tag `integration-lock`: creating a ref is atomic, so only one run can. The tag's
# message names the run that holds it and when it took it; a lock held longer than
# LOCK_STALE_MINUTES (longer than any run) was abandoned and is taken over.
# Needs GH_TOKEN (contents: write; read for check), REPO (owner/name) and HOLDER (this workflow
# run's ID: the same for every attempt, so "Re-run failed jobs" after a release fails check).
#
# Fails closed: only a 404 means the lock is free. Any other failed read is retried, then stops
# the job; a lock is deleted only when its age could be read. Waiting costs one API call a poll
# (the repository's GITHUB_TOKEN calls are limited per hour).
set -euo pipefail

: "${GH_TOKEN:?}" "${REPO:?}" "${HOLDER:?}"
REF=tags/integration-lock
# Longer than STALE, so a waiter can always take over an abandoned lock.
WAIT=$((${LOCK_WAIT_MINUTES:-80} * 60))
# Longer than the Integration job's timeout (45 minutes) plus CHECK_AGE.
STALE=$((${LOCK_STALE_MINUTES:-75} * 60))
# How old the lock may be when Integration starts (the wait for a runner).
CHECK_AGE=$((${LOCK_CHECK_MINUTES:-20} * 60))
POLL=${LOCK_POLL_SECONDS:-60}
TRIES=${LOCK_READ_TRIES:-5}

now() { date -u +%s; }

# Prints the holder's tag message ("holder=<id> at=<epoch> pr=<n>"), or nothing when the lock is
# free (404). Any other error is retried, then fails the job.
holder_message() {
  local attempt err sha
  err=$(mktemp)
  for attempt in $(seq 1 "$TRIES"); do
    if sha=$(gh api "repos/$REPO/git/ref/$REF" --jq .object.sha 2>"$err"); then
      if gh api "repos/$REPO/git/tags/$sha" --jq .message 2>"$err"; then
        rm -f "$err"
        return 0
      fi
    elif grep -q 'HTTP 404' "$err"; then
      rm -f "$err"
      return 0
    fi
    echo "Reading the Integration lock failed (try $attempt of $TRIES): $(cat "$err")" >&2
    sleep $((attempt * 5))
  done
  rm -f "$err"
  echo "::error::Could not read the Integration lock." >&2
  exit 1
}

# The lock's age in seconds, or nothing if its message has no readable time.
age_of() {
  local at
  at=$(sed -nE 's/.*at=([0-9]+).*/\1/p' <<<"$1")
  [ -n "$at" ] && echo $(($(now) - at))
  return 0
}

# Creates the lock for this run; succeeds only if no one else holds it.
create() {
  local main tag err
  main=$(gh api "repos/$REPO/commits/main" --jq .sha)
  tag=$(gh api "repos/$REPO/git/tags" -f tag=integration-lock -f object="$main" -f type=commit \
    -f message="holder=$HOLDER at=$(now) pr=${PR:-?}" --jq .sha)
  err=$(mktemp)
  if gh api "repos/$REPO/git/refs" -f ref="refs/$REF" -f sha="$tag" >/dev/null 2>"$err"; then
    rm -f "$err"
    return 0
  fi
  if grep -q 'already exists' "$err"; then
    rm -f "$err"
    return 1
  fi
  cat "$err" >&2
  rm -f "$err"
  exit 1
}

# Deletes the lock if it still says exactly this, so a run that took it a moment ago keeps it.
# Gone already (404, 422) counts as done; any other failure (a read-only token) stops the job.
delete_if() {
  local err
  if [ "$(holder_message)" = "$1" ]; then
    err=$(mktemp)
    if ! gh api -X DELETE "repos/$REPO/git/refs/$REF" >/dev/null 2>"$err" &&
      ! grep -qE 'HTTP (404|422)' "$err"; then
      cat "$err" >&2
      rm -f "$err"
      echo "::error::Could not delete the Integration lock." >&2
      exit 1
    fi
    rm -f "$err"
  fi
}

take() {
  local start message age
  start=$(now)
  while true; do
    message=$(holder_message)
    if [ -z "$message" ]; then
      if create; then
        echo "Took the Integration lock ($HOLDER)."
        return 0
      fi
      sleep 2 # another run took it first: read who
      continue
    fi
    age=$(age_of "$message")
    case "$message" in
      "holder=$HOLDER "*)
        # Left by an earlier attempt of this run: take it afresh, so its age is from now.
        echo "Taking back this run's own lock from an earlier attempt."
        delete_if "$message"
        sleep 5
        continue
        ;;
    esac
    if [ -n "$age" ] && [ "$age" -gt "$STALE" ]; then
      echo "::warning::Taking over an abandoned Integration lock ($message, ${age}s old)."
      delete_if "$message"
      sleep 5
      continue
    fi
    if [ $(($(now) - start)) -gt "$WAIT" ]; then
      echo "::error::Waited $((WAIT / 60)) minutes for the Integration lock ($message). Re-run all jobs later."
      exit 1
    fi
    echo "Waiting for another PR's Integration run ($message)."
    sleep "$POLL"
  done
}

check() {
  local message age
  message=$(holder_message)
  age=$(age_of "$message")
  case "$message" in
    "holder=$HOLDER "*)
      if [ -n "$age" ] && [ "$age" -le "$CHECK_AGE" ]; then
        echo "This run holds the Integration lock."
        return 0
      fi
      echo "::error::This run's Integration lock is ${age:-of unknown age}s old: another run may take it over mid-test. Re-run all jobs."
      exit 1
      ;;
    *)
      echo "::error::This run doesn't hold the Integration lock (${message:-it is free}). Re-run all jobs, which takes it again."
      exit 1
      ;;
  esac
}

release() {
  local message age
  message=$(holder_message)
  age=$(age_of "$message")
  case "$message" in
    "holder=$HOLDER "*)
      # Near the stale limit another run may be taking it over right now: leave it to that.
      if [ -z "$age" ] || [ "$age" -gt $((STALE - 300)) ]; then
        echo "This run's lock is ${age:-of unknown age}s old: left for the stale takeover."
        return 0
      fi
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
