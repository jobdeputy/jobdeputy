#!/usr/bin/env bash
# #253: restarts a stack's async pipelines after an account-wide deny (the budget-stop SCP) is
# lifted. While the deny is on, AWS stops the EventBridge Pipes (DynamoDB stream → SQS) and
# disables the Lambda event source mappings (SQS → workers), and lifting it does not turn them
# back on. A deploy doesn't either: the template already says RUNNING and enabled.
#
#   resume-async.sh <stack> [aws options, e.g. --profile jobdeputy-dev-iad]
#
# Prints what it finds; changes only pipes that AWS stopped while they were meant to run
# (DesiredState RUNNING) and mappings that are Disabled. Safe to repeat. Any failed AWS call
# stops it with an error, never a quiet "nothing to do". Maintainers only
# (docs/runbooks/alarms.md). Works with macOS's bash 3.2.
set -euo pipefail

stack="${1:?stack name, for example jobdeputy-dev-iad}"
shift
case "$stack" in jobdeputy-*) ;; *) echo "Refusing $stack"; exit 1 ;; esac
aws_opts=("$@")

# bash 3.2 treats an empty array as unset under `set -u`, so expand it only when it has items.
run_aws() { aws ${aws_opts[@]+"${aws_opts[@]}"} "$@"; }

# Plain assignments (not `for x in $(…)`) so that a failed call stops the script.
resources() {
  local ids
  ids=$(run_aws cloudformation list-stack-resources --stack-name "$stack" \
    --query "StackResourceSummaries[?ResourceType=='$1'].PhysicalResourceId" --output text) ||
    return 1
  printf '%s\n' "$ids" | tr '\t' '\n' | sed '/^$/d'
}

pipe_states() {
  run_aws pipes describe-pipe --name "$1" --query '[CurrentState,DesiredState]' --output text
}

pipes=$(resources 'AWS::Pipes::Pipe') || exit 1
functions=$(resources 'AWS::Lambda::Function') || exit 1
if [ -z "$pipes" ] || [ -z "$functions" ]; then
  echo "Found no pipes or no functions in $stack: is this the right stack and account?" >&2
  exit 1
fi

started=0
for pipe in $pipes; do
  states=$(pipe_states "$pipe")
  current=$(printf '%s' "$states" | cut -f1)
  desired=$(printf '%s' "$states" | cut -f2)
  echo "Pipe $pipe: $current (desired $desired)"
  case "$current" in STOPPED | START_FAILED) ;; *) continue ;; esac
  if [ "$desired" != "RUNNING" ]; then
    echo "  left stopped: someone stopped it on purpose (desired $desired)"
    continue
  fi
  # A pipe the service stopped still says DesiredState=RUNNING, and StartPipe may refuse that
  # until it is stopped explicitly. Show why the first try failed before falling back.
  if ! error=$(run_aws pipes start-pipe --name "$pipe" 2>&1 >/dev/null); then
    echo "  start refused ($error); stopping it first"
    run_aws pipes stop-pipe --name "$pipe" >/dev/null
    for _ in $(seq 1 30); do
      now=$(pipe_states "$pipe" | cut -f1)
      [ "$now" = "STOPPED" ] && break
      sleep 2
    done
    run_aws pipes start-pipe --name "$pipe" >/dev/null
  fi
  for _ in $(seq 1 60); do
    current=$(pipe_states "$pipe" | cut -f1)
    case "$current" in RUNNING | START_FAILED) break ;; esac
    sleep 2
  done
  if [ "$current" != "RUNNING" ]; then
    echo "  did not start: now $current. Is the deny still attached?" >&2
    exit 1
  fi
  echo "  running"
  started=$((started + 1))
done

enabled=0
for fn in $functions; do
  mappings=$(run_aws lambda list-event-source-mappings --function-name "$fn" \
    --query 'EventSourceMappings[].[UUID,State]' --output text)
  while read -r uuid state; do
    [ -n "$uuid" ] || continue
    echo "Mapping $uuid → $fn: $state"
    if [ "$state" = "Disabled" ]; then
      run_aws lambda update-event-source-mapping --uuid "$uuid" --enabled >/dev/null
      echo "  enabled"
      enabled=$((enabled + 1))
    fi
  done <<<"$mappings"
done

echo "Started $started pipes and enabled $enabled mappings on $stack."
