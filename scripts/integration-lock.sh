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
# accounts from the same number); the INTEGRATION_SLOTS variable overrides it in tests. The lock
# job runs main's copy (#456); with PR_REF (the PR's merge commit) set, `take` also reads that
# commit's count through the API (never running its code) and uses the smaller of the two, so a
# PR that lowers the count is never given a slot its own tests refuse.
# Needs GH_TOKEN (contents: write; read for check), REPO (owner/name) and HOLDER (this workflow
# run's ID: the same for every attempt, so "Re-run failed jobs" after a release fails check).
#
# Fails closed: only a slot missing from the list of lock tags is free. Any failed read is retried,
# then stops the job; a slot is deleted only when its age could be read. Waiting costs one API call
# a poll, plus one for each newly held slot (the repository's GITHUB_TOKEN calls are limited per
# hour): a tag's message never changes, so it is read once.
#
# GitHub's list of tags can lag behind a change by some seconds (#456). So the list only decides
# what to wait for; before a slot is deleted, or found missing by release, the slot's own ref is
# read directly. A slot is deleted only if that ref still points at the very tag object the
# decision was made on: one another run re-took a moment ago has a new tag object, so it stays.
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

# A tag object's message ("holder=<id> at=<epoch> pr=<n>"), read once.
message_of() {
  if [ ! -f "$CACHE/$1" ]; then
    read_api "repos/$REPO/git/tags/$1" --jq .message >"$CACHE/$1.new" || exit 1
    mv "$CACHE/$1.new" "$CACHE/$1"
  fi
  cat "$CACHE/$1"
}

# Prints one line per held slot: "<n> <tag object's SHA> <holder's tag message>", from the list
# of lock tags (one API call). A slot that isn't listed is free, or was taken just now.
held() {
  local refs ref sha n message
  refs=$(read_api "repos/$REPO/git/matching-refs/tags/integration-lock" \
    --jq '.[] | "\(.ref) \(.object.sha)"') || exit 1
  while read -r ref sha; do
    [ -n "$ref" ] || continue
    for n in $(seq 1 "$SLOTS"); do
      [ "$ref" = "refs/tags/$(tag_of "$n")" ] || continue
      message=$(message_of "$sha") || exit 1
      echo "$n $sha $message"
    done
  done <<<"$refs"
}

# The tag object slot n's own ref points at now, or nothing when the slot is free. Read directly,
# not from the list, which may lag; a failed read (other than 404) is retried, then stops the job.
ref_sha() {
  local attempt err out
  err=$(mktemp)
  for attempt in $(seq 1 "$TRIES"); do
    if out=$(gh api "repos/$REPO/git/ref/tags/$(tag_of "$1")" --jq .object.sha 2>"$err"); then
      rm -f "$err"
      printf '%s\n' "$out"
      return 0
    fi
    if grep -q 'HTTP 404' "$err"; then
      rm -f "$err"
      return 0
    fi
    echo "Reading the Integration lock's slot $1 failed (try $attempt of $TRIES): $(cat "$err")" >&2
    if [ "$attempt" -lt "$TRIES" ]; then sleep $((attempt * SETTLE)); fi
  done
  rm -f "$err"
  echo "::error::Could not read the Integration lock." >&2
  exit 1
}

# Like `held`, but each slot's own ref read directly (slots 1 to $1, SLOTS when not given): one
# call a slot instead of one in all.
held_directly() {
  local n sha message
  for n in $(seq 1 "${1:-$SLOTS}"); do
    sha=$(ref_sha "$n") || exit 1
    [ -n "$sha" ] || continue
    message=$(message_of "$sha") || exit 1
    echo "$n $sha $message"
  done
}

# Slot n's message in a list from `held`, or nothing when it is free.
message_in() {
  sed -nE "s/^$2 [^ ]+ //p" <<<"$1"
}

# Slot n's tag object in a list from `held`, or nothing when it is free.
sha_in() {
  sed -nE "s/^$2 ([^ ]+) .*/\1/p" <<<"$1"
}

# The lock's age in seconds, or nothing if its message has no readable time.
age_of() {
  local at
  at=$(sed -nE 's/.*at=([0-9]+).*/\1/p' <<<"$1")
  [ -n "$at" ] && echo $(($(now) - at))
  return 0
}

# Creates slot n's tag for this run; succeeds only if no one else holds that slot. Leaves the
# new tag object's SHA in CREATED.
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
    CREATED=$tag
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

# Deletes slot n only if its ref still points at tag object $2, so a run that took it a moment
# ago keeps it (#456: the list may still show the old holder). Succeeds once the slot is free
# (also if it already was); fails if it left the slot alone.
delete_if() {
  local current
  current=$(ref_sha "$1") || exit 1
  [ -n "$current" ] || return 0
  if [ "$current" != "$2" ]; then
    echo "Slot $1 changed hands since it was read: left alone."
    return 1
  fi
  delete_slot "$1"
}

# The slots this run holds, one per line.
own_slots() {
  local n sha message
  while read -r n sha message; do
    [ -n "$n" ] || continue
    case "$message" in "holder=$HOLDER "*) echo "$n" ;; esac
  done <<<"$1"
}

# The slot count in the PR's merge commit PR_REF, read through the API.
pr_slots() {
  local count
  count=$(read_api "repos/$REPO/contents/packages/shared/src/auth.ts?ref=$PR_REF" \
    -H 'Accept: application/vnd.github.raw' |
    sed -nE 's/^export const INTEGRATION_SLOTS *= *([0-9]+)([^0-9].*)?$/\1/p') || exit 1
  if ! [[ "$count" =~ ^[1-9][0-9]*$ ]]; then
    echo "::error::Could not read INTEGRATION_SLOTS from the PR's packages/shared/src/auth.ts ('$count')." >&2
    exit 1
  fi
  echo "$count"
}

took() {
  echo "Took Integration slot $1 of $SLOTS ($HOLDER)."
  if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "slot=$1" >>"$GITHUB_OUTPUT"; fi
}

take() {
  local start list n message age own pr current
  start=$(now)
  if [ -n "${PR_REF:-}" ]; then
    pr=$(pr_slots) || exit 1
  fi
  # Left by an earlier attempt of this run: give it back and take a slot afresh, so its age is
  # from now and the run never holds two. Read slot by slot, as the list may lag (#456).
  list=$(held_directly) || exit 1
  own=$(own_slots "$list")
  if [ -n "$own" ]; then
    for n in $own; do
      echo "Giving back slot $n, held by an earlier attempt of this run."
      delete_if "$n" "$(sha_in "$list" "$n")" || true
    done
    sleep "$SETTLE"
  fi
  if [ -n "${pr:-}" ] && [ "$pr" -lt "$SLOTS" ]; then
    echo "This PR sets INTEGRATION_SLOTS to $pr (main: $SLOTS): taking one of the first $pr."
    SLOTS=$pr
  fi
  while true; do
    list=$(held) || exit 1
    for n in $(seq 1 "$SLOTS"); do
      message=$(message_in "$list" "$n")
      if [ -z "$message" ]; then
        if create "$n"; then
          took "$n"
          return 0
        fi
        # Another run took it first: read the slots again (one may have come free meanwhile).
        sleep "$SETTLE"
        continue 2
      fi
      age=$(age_of "$message")
      if [ -n "$age" ] && [ "$age" -gt "$STALE" ]; then
        echo "::warning::Taking over abandoned Integration slot $n ($message, ${age}s old)."
        # Take it at once: the list may still show it held for a while (#456). Another waiter
        # that read the same abandoned tag may be deleting it right now, and its delete would
        # land on this run's new tag (GitHub can't delete a ref only if it still points at a given
        # object): so wait a moment, then keep the slot only if its ref is still this run's.
        if delete_if "$n" "$(sha_in "$list" "$n")" && create "$n"; then
          sleep "$SETTLE"
          current=$(ref_sha "$n") || exit 1
          if [ "$current" = "$CREATED" ]; then
            took "$n"
            return 0
          fi
          echo "Slot $n was taken over by another run as well: left to it."
        fi
        # Another run took it over first: busy for this pass, so a lagging list costs no more
        # calls than a poll.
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
  local sha message age
  if ! [[ "${SLOT:-}" =~ ^[1-9][0-9]*$ ]] || [ "$SLOT" -gt "$SLOTS" ]; then
    echo "::error::No Integration slot was given ('${SLOT:-}'). Re-run all jobs."
    exit 1
  fi
  # The slot's own ref, not the list, which may still show it as it was (#456).
  sha=$(ref_sha "$SLOT") || exit 1
  message=
  if [ -n "$sha" ]; then message=$(message_of "$sha") || exit 1; fi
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
  local list n message age own top scan
  # Every slot that has a tag, also above main's count (a run that took slot 3 just before main
  # lowered the count), and the lock job's slot when it reported one.
  top=$(read_api "repos/$REPO/git/matching-refs/tags/integration-lock" \
    --jq '.[] | "\(.ref) \(.object.sha)"' |
    sed -nE 's#^refs/tags/integration-lock(-([1-9][0-9]*))? .*#\2#p' | sed 's/^$/1/' |
    sort -n | tail -n 1) || exit 1
  for n in "$SLOTS" "${top:-0}" "${SLOT:-0}"; do
    if [[ "$n" =~ ^[0-9]+$ ]] && [ "$n" -gt "${scan:-0}" ]; then scan=$n; fi
  done
  # Slot by slot, not from the list: the list may not show a slot taken seconds ago by a lock job
  # cancelled just after, or may still show one this run gave back (#456).
  list=$(held_directly "$scan") || exit 1
  own=$(own_slots "$list")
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
    if delete_if "$n" "$(sha_in "$list" "$n")"; then echo "Released Integration slot $n."; fi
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
