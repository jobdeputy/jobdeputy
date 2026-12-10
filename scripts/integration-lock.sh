#!/usr/bin/env bash
# #232 (decision 0026, amended 2026-12-10): at most INTEGRATION_SLOTS PR Integration runs at once.
# PR stacks share one test user pool, and each slot has its own four fixed accounts, so two runs
# in one slot would clash over their sign-ins.
#
#   integration-lock.sh take      # waits until it holds a free slot (up to LOCK_WAIT_MINUTES);
#                                 # prints it and writes slot=<n> to $GITHUB_OUTPUT
#   SLOT=<n> integration-lock.sh check   # fails unless this run holds slot n, fresh (read only)
#   integration-lock.sh release   # gives back the slot this run holds, whichever it is
#
# Slot n is the tag `integration-lock` for n = 1 (the one lock's name before slots) and
# `integration-lock-<n>` above. Creating a ref is atomic, so only one run can hold a slot. The
# tag's message names the run that holds it and when it took it; a slot held longer than
# LOCK_STALE_MINUTES (longer than any run) was abandoned and is taken over.
# The slot count is INTEGRATION_SLOTS in packages/shared/src/auth.ts (the tests pick the slot's
# accounts from the same number); the INTEGRATION_SLOTS variable overrides it in tests.
# Needs GH_TOKEN (contents: write; read for check), REPO (owner/name) and HOLDER (this workflow
# run's ID: the same for every attempt, so "Re-run failed jobs" after a release fails check).
#
# Fails closed: only a slot missing from the list of lock tags is free. Any failed read is retried,
# then stops the job; a slot is deleted only when its age could be read. Waiting costs one API call
# a poll, plus one for each newly held slot (the repository's GITHUB_TOKEN calls are limited per
# hour): a tag's message never changes, so it is read once.
set -euo pipefail

: "${GH_TOKEN:?}" "${REPO:?}" "${HOLDER:?}"
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SLOTS=${INTEGRATION_SLOTS:-$(sed -nE 's/^export const INTEGRATION_SLOTS *= *([0-9]+)([^0-9].*)?$/\1/p' \
  "$ROOT/packages/shared/src/auth.ts")}
if ! [[ "$SLOTS" =~ ^[1-9][0-9]*$ ]]; then
  echo "::error::Could not read INTEGRATION_SLOTS from packages/shared/src/auth.ts ('$SLOTS')." >&2
  exit 1
fi
# Longer than STALE, so a waiter can always take over an abandoned slot.
WAIT=$((${LOCK_WAIT_MINUTES:-80} * 60))
# Longer than the Integration job's timeout (45 minutes) plus CHECK_AGE.
STALE=$((${LOCK_STALE_MINUTES:-75} * 60))
# How old the slot may be when Integration starts (the wait for a runner).
CHECK_AGE=$((${LOCK_CHECK_MINUTES:-20} * 60))
POLL=${LOCK_POLL_SECONDS:-60}
TRIES=${LOCK_READ_TRIES:-5}
# A pause after a change to the lock, and the step between read retries.
SETTLE=${LOCK_SETTLE_SECONDS:-5}

CACHE=$(mktemp -d)
trap 'rm -rf "$CACHE"' EXIT

now() { date -u +%s; }

# The tag of slot n.
tag_of() {
  if [ "$1" = 1 ]; then echo integration-lock; else echo "integration-lock-$1"; fi
}

# Runs `gh api "$@"`, retrying failed calls; prints the answer, or fails the job.
read_api() {
  local attempt err out
  err=$(mktemp)
  for attempt in $(seq 1 "$TRIES"); do
    if out=$(gh api "$@" 2>"$err"); then
      rm -f "$err"
      printf '%s\n' "$out"
      return 0
    fi
    echo "Reading the Integration lock failed (try $attempt of $TRIES): $(cat "$err")" >&2
    if [ "$attempt" -lt "$TRIES" ]; then sleep $((attempt * SETTLE)); fi
  done
  rm -f "$err"
  echo "::error::Could not read the Integration lock." >&2
  exit 1
}

# Prints one line per held slot: "<n> <holder's tag message>" ("holder=<id> at=<epoch> pr=<n>").
# A slot that isn't listed is free.
held() {
  local refs ref sha n tag message
  refs=$(read_api "repos/$REPO/git/matching-refs/tags/integration-lock" \
    --jq '.[] | "\(.ref) \(.object.sha)"') || exit 1
  while read -r ref sha; do
    [ -n "$ref" ] || continue
    for n in $(seq 1 "$SLOTS"); do
      tag=$(tag_of "$n")
      [ "$ref" = "refs/tags/$tag" ] || continue
      if [ ! -f "$CACHE/$sha" ]; then
        read_api "repos/$REPO/git/tags/$sha" --jq .message >"$CACHE/$sha.new" || exit 1
        mv "$CACHE/$sha.new" "$CACHE/$sha"
      fi
      message=$(cat "$CACHE/$sha")
      echo "$n $message"
    done
  done <<<"$refs"
}

# Slot n's message in a list from `held`, or nothing when it is free.
message_in() {
  sed -nE "s/^$2 //p" <<<"$1"
}

# The lock's age in seconds, or nothing if its message has no readable time.
age_of() {
  local at
  at=$(sed -nE 's/.*at=([0-9]+).*/\1/p' <<<"$1")
  [ -n "$at" ] && echo $(($(now) - at))
  return 0
}

# Creates slot n's tag for this run; succeeds only if no one else holds that slot.
create() {
  local main tag err
  # Called as an `if` condition, where set -e is off: every failure exits by hand.
  main=$(gh api "repos/$REPO/commits/main" --jq .sha) || exit 1
  tag=$(gh api "repos/$REPO/git/tags" -f tag="$(tag_of "$1")" -f object="$main" -f type=commit \
    -f message="holder=$HOLDER at=$(now) pr=${PR:-?}" --jq .sha) || exit 1
  err=$(mktemp)
  if gh api "repos/$REPO/git/refs" -f ref="refs/tags/$(tag_of "$1")" -f sha="$tag" \
    >/dev/null 2>"$err"; then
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

# Deletes slot n's tag. Gone already (404, 422) counts as done; any other failure (a read-only
# token) stops the job.
delete_slot() {
  local err
  err=$(mktemp)
  if ! gh api -X DELETE "repos/$REPO/git/refs/tags/$(tag_of "$1")" >/dev/null 2>"$err" &&
    ! grep -qE 'HTTP (404|422)' "$err"; then
    cat "$err" >&2
    rm -f "$err"
    echo "::error::Could not delete the Integration lock's slot $1." >&2
    exit 1
  fi
  rm -f "$err"
}

# Deletes slot n if it still says exactly this, so a run that took it a moment ago keeps it.
delete_if() {
  local list
  list=$(held) || exit 1
  if [ "$(message_in "$list" "$1")" = "$2" ]; then delete_slot "$1"; fi
}

# The slots this run holds, one per line.
own_slots() {
  local n message
  while read -r n message; do
    [ -n "$n" ] || continue
    case "$message" in "holder=$HOLDER "*) echo "$n" ;; esac
  done <<<"$1"
}

take() {
  local start list n message age own
  start=$(now)
  # Left by an earlier attempt of this run: give it back and take a slot afresh, so its age is
  # from now and the run never holds two.
  list=$(held) || exit 1
  own=$(own_slots "$list")
  if [ -n "$own" ]; then
    for n in $own; do
      echo "Giving back slot $n, held by an earlier attempt of this run."
      delete_if "$n" "$(message_in "$list" "$n")"
    done
    sleep "$SETTLE"
  fi
  while true; do
    list=$(held) || exit 1
    for n in $(seq 1 "$SLOTS"); do
      message=$(message_in "$list" "$n")
      if [ -z "$message" ]; then
        if create "$n"; then
          echo "Took Integration slot $n of $SLOTS ($HOLDER)."
          if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "slot=$n" >>"$GITHUB_OUTPUT"; fi
          return 0
        fi
        # Another run took it first: read the slots again (one may have come free meanwhile).
        sleep "$SETTLE"
        continue 2
      fi
      age=$(age_of "$message")
      if [ -n "$age" ] && [ "$age" -gt "$STALE" ]; then
        echo "::warning::Taking over abandoned Integration slot $n ($message, ${age}s old)."
        delete_if "$n" "$message"
        sleep "$SETTLE"
        continue 2
      fi
    done
    if [ $(($(now) - start)) -gt "$WAIT" ]; then
      echo "::error::Waited $((WAIT / 60)) minutes for an Integration slot (all $SLOTS are busy). Re-run all jobs later."
      exit 1
    fi
    echo "Waiting for a free Integration slot: all $SLOTS are busy ($(tr '\n' ';' <<<"$list"))."
    sleep "$POLL"
  done
}

check() {
  local list message age
  if ! [[ "${SLOT:-}" =~ ^[1-9][0-9]*$ ]] || [ "$SLOT" -gt "$SLOTS" ]; then
    echo "::error::No Integration slot was given ('${SLOT:-}'). Re-run all jobs."
    exit 1
  fi
  list=$(held) || exit 1
  message=$(message_in "$list" "$SLOT")
  age=$(age_of "$message")
  case "$message" in
    "holder=$HOLDER "*)
      if [ -n "$age" ] && [ "$age" -le "$CHECK_AGE" ]; then
        echo "This run holds Integration slot $SLOT."
        return 0
      fi
      echo "::error::This run's Integration slot $SLOT is ${age:-of unknown age}s old: another run may take it over mid-test. Re-run all jobs."
      exit 1
      ;;
    *)
      echo "::error::This run doesn't hold Integration slot $SLOT (${message:-it is free}). Re-run all jobs, which takes a slot again."
      exit 1
      ;;
  esac
}

release() {
  local list n message age own
  list=$(held) || exit 1
  own=$(own_slots "$list")
  if [ -z "$own" ]; then
    # A lock job cancelled right after it took a slot: give the list a moment to show it.
    sleep "$SETTLE"
    list=$(held) || exit 1
    own=$(own_slots "$list")
  fi
  if [ -z "$own" ]; then
    echo "This run holds no Integration slot."
    return 0
  fi
  for n in $own; do
    message=$(message_in "$list" "$n")
    age=$(age_of "$message")
    # Near the stale limit another run may be taking it over right now: leave it to that.
    if [ -z "$age" ] || [ "$age" -gt $((STALE - 300)) ]; then
      echo "This run's slot $n is ${age:-of unknown age}s old: left for the stale takeover."
      continue
    fi
    delete_slot "$n"
    echo "Released Integration slot $n."
  done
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
