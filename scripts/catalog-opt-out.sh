#!/usr/bin/env bash
# #384 (decision 0034): an employer asked us to stop. Sets one board of the shared catalog to
# `opted_out`, whatever its visit state (docs/runbooks/catalog.md, "An employer asks us to stop").
#
#   catalog-opt-out.sh <stack> <board key> [aws options, e.g. --profile jobdeputy-dev-iad]
#
# The planner then queues the board's one closing visit (at most once a day while jobs are open),
# which closes its open jobs without a request to the site; after that the board is never visited
# again. Run it again to see how far that has got: it changes nothing the second time, and says
# when the board has no open job left. Writes only the board's `status` in `catalog-boards`.
# Maintainers only. Needs jq.
set -euo pipefail

stack="${1:?stack name, for example jobdeputy-dev-iad}"
board="${2:?board key, for example greenhouse:acme}"
shift 2
case "$stack" in jobdeputy-*) ;; *) echo "Refusing $stack"; exit 1 ;; esac
# A board's key (docs/data-model.md, section 19): `<adapter>:<ref>`, lowercase, never a `#` (the
# table's other item kinds), a space, a quote or a backslash, at most 500 bytes.
key_pattern='^[a-z0-9-]+:[^#[:space:][:cntrl:][:upper:]"\]+$'
if [[ ! "$board" =~ $key_pattern ]] || (($(printf %s "$board" | LC_ALL=C wc -c) > 500)); then
  echo "Not a board key: $board (for example greenhouse:acme, lever:eu:acme, workday:<host>/<site>)" >&2
  exit 1
fi
command -v jq >/dev/null || { echo "jq is needed" >&2; exit 1; }
aws_opts=("$@")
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
  jq -r '.Item | "status \(.status.S // "?"), open jobs \(.counts.M.open.N // "0"), visit \(.visit.M.state.S // "?"), closing visit last queued \(.closeQueuedAt.S // .closeQueuedAt.N // "never")"'
}

before=$(read_board)
if [[ "$(echo "$before" | jq -r '.Item.boardKey.S // empty')" != "$board" ]]; then
  echo "$board is not in $table: nothing to opt out. Check the key (the catalog runbook says how to find it)." >&2
  exit 1
fi
echo "Before: $(echo "$before" | describe)"

if [[ "$(echo "$before" | jq -r '.Item.status.S')" != opted_out ]]; then
  # Only the status: the visit worker's own writes never replace `opted_out`, so a visit already
  # running ends and the closing visit follows.
  run_aws dynamodb update-item --table-name "$table" --key "$key" \
    --update-expression 'SET #s = :o' \
    --condition-expression 'attribute_exists(boardKey)' \
    --expression-attribute-names '{"#s": "status"}' \
    --expression-attribute-values '{":o": {"S": "opted_out"}}' >/dev/null
fi

after=$(read_board)
echo "After: $(echo "$after" | describe)"
open=$(echo "$after" | jq -r '.Item.counts.M.open.N // "0"')
if [[ "$open" == 0 ]]; then
  echo "Done: no open job left. The board is never visited again."
else
  echo "Waiting: the planner queues the closing visit within 30 minutes; it closes the $open open jobs without a request to the site. Run this again to check."
fi
