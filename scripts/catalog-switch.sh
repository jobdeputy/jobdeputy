#!/usr/bin/env bash
# #370 (decision 0034): turns the shared catalog, or one of its adapters, on or off. A field of
# the stack's catalog-switches setting in SSM (docs/runbooks/catalog.md).
#
#   catalog-switch.sh <stack> catalog on|off            [aws options, e.g. --profile jobdeputy-dev-iad]
#   catalog-switch.sh <stack> adapter <adapter id> on|off [aws options]
#   catalog-switch.sh <stack> answers on|off            [aws options]  (#374: not on before #381)
#
# Every other field of the setting is kept as it is. Takes effect within 5 minutes (the
# switches' cache), with no deploy. Prints the switch before and after. Safe to repeat.
# Maintainers only. Needs jq.
set -euo pipefail

stack="${1:?stack name, for example jobdeputy-dev-iad}"
what="${2:?catalog, answers or adapter}"
shift 2
case "$stack" in jobdeputy-*) ;; *) echo "Refusing $stack"; exit 1 ;; esac
case "$what" in
  catalog) path='.enabled' ;;
  answers) path='.answers' ;;
  adapter)
    id="${1:?adapter id, for example greenhouse}"
    shift
    # The adapters in packages/catalog/src/registry.ts (a test keeps this list the same).
    adapters="greenhouse lever ashby workable workday sitemap"
    known=false
    for a in $adapters; do [[ "$id" == "$a" ]] && known=true; done
    [[ "$known" == true ]] || { echo "Unknown adapter $id (one of: $adapters)"; exit 1; }
    # #391: not written by this script until its switch-on blockers are closed (the runbook).
    if [[ "$id" == sitemap ]]; then
      echo "Refusing sitemap: not before every stack runs #391 (a build from before it reads a setting that names sitemap, even off, as all off; a rollback past it does too), and not before its switch-on blockers close (docs/runbooks/catalog.md, 'The sitemap adapter')."
      exit 1
    fi
    path=".adapters[\"$id\"].enabled"
    ;;
  *) echo "Unknown switch $what: catalog, answers or adapter"; exit 1 ;;
esac
state="${1:?on or off}"
shift
case "$state" in on) value=true ;; off) value=false ;; *) echo "Not on or off: $state"; exit 1 ;; esac
command -v jq >/dev/null || { echo "jq is needed" >&2; exit 1; }
aws_opts=("$@")
# bash 3.2 treats an empty array as unset under `set -u`, so expand it only when it has items.
run_aws() { aws ${aws_opts[@]+"${aws_opts[@]}"} "$@"; }

name="/jobdeputy/$stack/catalog-switches"
current=$(run_aws ssm get-parameter --name "$name" --query Parameter.Value --output text)
echo "$current" | jq -e 'type == "object"' >/dev/null || {
  echo "$name is not a JSON object; fix it first (docs/runbooks/catalog.md)" >&2
  exit 1
}
echo "Before: $(echo "$current" | jq -c "$path // false")"
next=$(echo "$current" | jq -c "$path = $value")
# A setting the readers would refuse switches the whole catalog off: say so before writing.
# The fields of catalogSwitches (packages/shared; a test keeps this list the same).
echo "$next" | jq -e '
  ((keys - ["enabled", "adapters", "answers", "maxBoards", "launched"]) == [])
  and ([(.adapters // {})[] | (keys - ["enabled", "minGapMs"]) == []] | all)
  and (((.launched // {}) | keys) - ["fields", "countries"] == [])' >/dev/null ||
  echo "Warning: the setting has an unknown field, so the catalog reads as off (docs/runbooks/catalog.md)" >&2
echo "Field names checked only: check the values with get-parameter (a wrong one switches the catalog off)."
run_aws ssm put-parameter --name "$name" --value "$next" --overwrite >/dev/null
after=$(run_aws ssm get-parameter --name "$name" --query Parameter.Value --output text)
echo "After: $(echo "$after" | jq -c "$path")  (in effect within 5 minutes)"
