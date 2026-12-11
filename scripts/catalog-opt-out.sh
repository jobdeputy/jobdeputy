#!/usr/bin/env bash
# #384 (decision 0034): an employer asked us to stop. Sets one board of the shared catalog to
# `opted_out`, whatever its visit state (docs/runbooks/catalog.md, "An employer asks us to stop").
#
#   catalog-opt-out.sh <stack> <board key> [--new-board] [aws options, e.g. --profile jobdeputy-dev-iad]
#
# A board the catalog holds: only its `status` is written. The planner then queues its one closing
# visit (at most once a day while jobs are open), which closes its open jobs without a request to
# the site; after that the board is never visited again.
# A board the catalog does not hold yet: only with --new-board (so a mistyped key records
# nothing), a minimal `opted_out` row is written, only if no row is there, so no crawl adds the
# board later and a pasted link to it is refused. No reader plans or visits such a row
# (docs/data-model.md, section 19).
# Run it again to see how far that has got: it changes nothing the second time, and says when the
# board has no open job left. Writes only `catalog-boards`. Maintainers only. Needs jq.
set -euo pipefail

stack="${1:?stack name, for example jobdeputy-dev-iad}"
board="${2:?board key, for example greenhouse:acme}"
shift 2
case "$stack" in jobdeputy-*) ;; *) echo "Refusing $stack"; exit 1 ;; esac
# A board's key (`isBoardKey` in packages/db/src/catalog-board-repository.ts): `<adapter>:<ref>`,
# lowercase, never a `#` (the table's other item kinds), a space, a control character, a quote or a
# backslash, at most 500 bytes. Never the dev test route's boards.
key_pattern='^[a-z0-9]+:[^#[:space:][:cntrl:][:upper:]"\]+$'
if [[ ! "$board" =~ $key_pattern ]] || (($(printf %s "$board" | LC_ALL=C wc -c) > 500)) ||
  [[ "$board" == greenhouse:jd-test-* ]]; then
  echo "Not a board key: $board (for example greenhouse:acme, lever:eu:acme, workday:<host>/<site>)" >&2
  exit 1
fi
# The adapters in packages/catalog/src/registry.ts (a test keeps this list the same).
adapters="greenhouse lever ashby workable workday gem teamtailor pinpoint sitemap"
adapter="${board%%:*}"
known=false
for a in $adapters; do [[ "$adapter" == "$a" ]] && known=true; done
[[ "$known" == true ]] || { echo "Unknown adapter $adapter (one of: $adapters)" >&2; exit 1; }
# #391: a sitemap board's row would stop the catalog only. A person's crawl finds such a site by
# its host, not by this key, and would go on reading it: not a whole opt-out yet (#462).
if [[ "$adapter" == sitemap ]]; then
  echo "Refusing $board: an opt-out of a sitemap board does not stop a person's crawl of its host yet (#462). See docs/runbooks/catalog.md, 'The sitemap adapter'." >&2
  exit 1
fi
command -v jq >/dev/null || { echo "jq is needed" >&2; exit 1; }
new_board=false
aws_opts=()
for arg in "$@"; do
  if [[ "$arg" == --new-board ]]; then new_board=true; else aws_opts+=("$arg"); fi
done
# bash 3.2 treats an empty array as unset under `set -u`, so expand it only when it has items.
run_aws() { aws ${aws_opts[@]+"${aws_opts[@]}"} "$@"; }

table="$stack-catalog-boards"
key=$(jq -cn --arg k "$board" '{boardKey: {S: $k}}')
read_board() {
  run_aws dynamodb get-item --table-name "$table" --key "$key" --consistent-read \
    --projection-expression 'boardKey, #s, #v, counts, closeQueuedAt' \
    --expression-attribute-names '{"#s": "status", "#v": "visit"}' --output json
}
describe() {
  jq -r 'if .Item then .Item | "status \(.status.S // "?"), open jobs \(.counts.M.open.N // "0"), visit \(.visit.M.state.S // "?"), closing visit last queued \(.closeQueuedAt.S // .closeQueuedAt.N // "never")" else "not in the catalog" end'
}

before=$(read_board) || { echo "Could not read $board from $table" >&2; exit 1; }
echo "Before: $(echo "$before" | describe)"

if [[ "$(echo "$before" | jq -r '.Item.boardKey.S // empty')" != "$board" ]]; then
  if [[ "$new_board" != true ]]; then
    echo "$board is not in the catalog: check the key, or pass --new-board to record an opt-out for a board the catalog does not hold yet." >&2
    exit 1
  fi
  echo "Not in the catalog: recording a new opted_out row for $board"
  # The fewest fields that keep every reader safe: an idle visit (the planner reports a row
  # without one) and no open job, so the planner never queues it and the Pipe never passes it;
  # the resolver and a person's crawl refuse `opted_out` before reading anything else. Not
  # counted in `META#boards`: it is never visited.
  row=$(jq -cn --arg k "$board" --arg a "$adapter" '{
    boardKey: {S: $k}, adapter: {S: $a}, status: {S: "opted_out"},
    visit: {M: {state: {S: "idle"}, seq: {N: "0"}}},
    counts: {M: {open: {N: "0"}, detailsWanted: {N: "0"}}},
    schemaVersion: {N: "1"}}')
  run_aws dynamodb put-item --table-name "$table" --item "$row" \
    --condition-expression 'attribute_not_exists(boardKey)' >/dev/null || {
    echo "Could not record $board (a row may have been written meanwhile): run this again." >&2
    exit 1
  }
elif [[ "$(echo "$before" | jq -r '.Item.status.S')" != opted_out ]]; then
  # Only the status: the visit worker's own writes never replace `opted_out`, so a visit already
  # running ends and the closing visit follows.
  run_aws dynamodb update-item --table-name "$table" --key "$key" \
    --update-expression 'SET #s = :o' \
    --condition-expression 'attribute_exists(boardKey)' \
    --expression-attribute-names '{"#s": "status"}' \
    --expression-attribute-values '{":o": {"S": "opted_out"}}' >/dev/null || {
    echo "Could not set $board to opted_out: run this again." >&2
    exit 1
  }
fi

after=$(read_board) || { echo "Could not read $board from $table" >&2; exit 1; }
echo "After: $(echo "$after" | describe)"
open=$(echo "$after" | jq -r '.Item.counts.M.open.N // "0"')
if [[ "$open" == 0 ]]; then
  echo "Done: no open job left. The board is never visited again."
else
  echo "Waiting: the planner queues the closing visit within 30 minutes; it closes the $open open jobs without a request to the site. Run this again to check."
fi
