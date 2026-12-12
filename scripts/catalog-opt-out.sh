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
adapters="greenhouse lever ashby workable workday gem teamtailor pinpoint zohorecruit sitemap"
adapter="${board%%:*}"
known=false
for a in $adapters; do [[ "$adapter" == "$a" ]] && known=true; done
[[ "$known" == true ]] || { echo "Unknown adapter $adapter (one of: $adapters)" >&2; exit 1; }
# #462: a sitemap board's key is `sitemap:<host>`, the host alone, as the crawl API and worker look
# it up for every page of that host (`sitemapHostKey` in packages/catalog/src/resolve.ts): a
# lowercase DNS name of at most 128 characters, never an address, a path or a trailing dot. The
# pattern is `DNS_NAME` in packages/catalog/src/sitemap-adapter.ts (a test keeps them the same).
host_pattern='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
# The hosts a registered adapter names, by its links or its API, and the key to use there: the
# crawl reads no `sitemap:` row for their board pages (a test ties this list to the adapters).
platform_hosts=(
  'greenhouse @ ^(boards|job-boards|boards-api)\.greenhouse\.io$ @ greenhouse:<company>, the name in the board address'
  'lever @ ^(jobs|api)(\.eu)?\.lever\.co$ @ lever:<company> (on jobs.eu.lever.co: lever:eu:<company>)'
  'ashby @ ^(jobs|api)\.ashbyhq\.com$ @ ashby:<company>'
  'workable @ ^apply\.workable\.com$ @ workable:<company>'
  'workday @ ^[a-z0-9-]{1,63}\.wd[0-9]{1,3}\.myworkdayjobs\.com$ @ workday:<host>/<site>, one for each site of the tenant. Its root page names no board, and is still requested before the redirect to a board is asked (docs/runbooks/catalog.md, "What it does not cover")'
  'workday @ ^wd[0-9]{1,3}\.myworkdaysite\.com$ @ workday:<host>/<tenant>/<site>'
  'gem @ ^(jobs|api)\.gem\.com$ @ gem:<company>'
  'teamtailor @ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.teamtailor\.com$ @ teamtailor:<company>, the subdomain'
  'pinpoint @ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.pinpointhq\.com$ @ pinpoint:<company>, the subdomain'
  'zohorecruit @ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.zohorecruit\.(com|eu|in|com\.au)$ @ zohorecruit:<host>, the whole host'
  'zohorecruit @ ^careers\.zohocorp\.com$ @ zohorecruit:<host>, the whole host'
)
# The platform's own subdomains, which its adapter's host pattern refuses (bash has no lookahead):
# no company's board, so a sitemap row there is still read. The adapters' `*_RESERVED` lists (a
# test keeps them the same).
reserved_labels() {
  case "$1" in
    teamtailor) echo 'www app api support partner partners docs status help cdn assets' ;;
    pinpoint) echo 'www app api developers support help status docs blog' ;;
    zohorecruit) echo 'www recruit accounts api help support static download' ;;
  esac
}
if [[ "$adapter" == sitemap ]]; then
  site="${board#sitemap:}"
  if [[ ! "$site" =~ $host_pattern ]] || ((${#site} < 4 || ${#site} > 128)); then
    echo "Not a sitemap board key: $board (sitemap:<host>, for example sitemap:careers-acme.icims.com)" >&2
    exit 1
  fi
  for entry in "${platform_hosts[@]}"; do
    owner="${entry%% @ *}"
    rest="${entry#* @ }"
    pattern="${rest%% @ *}"
    use="${rest#* @ }"
    if [[ "$site" =~ $pattern ]]; then
      reserved=false
      for label in $(reserved_labels "$owner"); do [[ "${site%%.*}" == "$label" ]] && reserved=true; done
      [[ "$reserved" == true ]] && continue
      use="${use//<host>/$site}"
      echo "Refusing $board: $site is $owner's: its boards are stopped by their own keys, and a person's crawl reads no sitemap row for its board pages. Use $use." >&2
      exit 1
    fi
  done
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
if [[ "$adapter" == sitemap ]]; then
  echo "A sitemap board: a person's crawl now requests no page of $site, whatever its path; other hosts of the employer (www. or not) need their own opt-out."
fi
open=$(echo "$after" | jq -r '.Item.counts.M.open.N // "0"')
if [[ "$open" == 0 ]]; then
  echo "Done: no open job left. The board is never visited again."
else
  echo "Waiting: the planner queues the closing visit within 30 minutes; it closes the $open open jobs without a request to the site. Run this again to check."
fi
