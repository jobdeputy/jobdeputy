#!/usr/bin/env bash
# #275 (decision 0005): sets a stack's cost mode, a field of its crawl-limits setting in SSM.
#
#   cost-mode.sh <stack> normal|low-cost|paused [aws options, e.g. --profile jobdeputy-dev-iad]
#
# normal: the usual limits. low-cost: the costly limits drop to the setting's `lowCost` values
# for everyone. paused: low-cost, and no new search or AI work starts (429 `cost-paused`).
# Reads and stage changes always work. Every other field of the setting is kept as it is.
# Takes effect within 5 minutes (the limits' cache), with no deploy. Prints the mode before and
# after. Safe to repeat. Maintainers only (docs/runbooks/crawl-limits.md). Needs jq.
set -euo pipefail

stack="${1:?stack name, for example jobdeputy-dev-iad}"
mode="${2:?mode: normal, low-cost or paused}"
shift 2
case "$stack" in jobdeputy-*) ;; *) echo "Refusing $stack"; exit 1 ;; esac
case "$mode" in normal | low-cost | paused) ;; *) echo "Unknown mode $mode"; exit 1 ;; esac
command -v jq >/dev/null || { echo "jq is needed" >&2; exit 1; }
aws_opts=("$@")
# bash 3.2 treats an empty array as unset under `set -u`, so expand it only when it has items.
run_aws() { aws ${aws_opts[@]+"${aws_opts[@]}"} "$@"; }

name="/jobdeputy/$stack/crawl-limits"
current=$(run_aws ssm get-parameter --name "$name" --query Parameter.Value --output text)
echo "$current" | jq -e 'type == "object"' >/dev/null || {
  echo "$name is not a JSON object; fix it first (docs/runbooks/crawl-limits.md)" >&2
  exit 1
}
echo "Before: $(echo "$current" | jq -r '.costMode // "normal"')"
next=$(echo "$current" | jq -c --arg mode "$mode" '.costMode = $mode')
run_aws ssm put-parameter --name "$name" --value "$next" --overwrite >/dev/null
after=$(run_aws ssm get-parameter --name "$name" --query Parameter.Value --output text)
echo "After: $(echo "$after" | jq -r '.costMode')  (in effect within 5 minutes)"
