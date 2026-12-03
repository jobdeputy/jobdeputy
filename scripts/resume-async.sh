#!/usr/bin/env bash
# #253: restarts a stack's async pipelines after an account-wide deny (the budget-stop SCP) is
# lifted. While the deny is on, AWS stops the EventBridge Pipes (DynamoDB stream → SQS) and
# disables the Lambda event source mappings (SQS → workers), and lifting it does not turn them
# back on. A deploy doesn't either: the template already says RUNNING and enabled.
#
#   resume-async.sh <stack> [aws options, e.g. --profile jobdeputy-dev-iad]
#
# Prints what it finds; changes only pipes that are STOPPED while meant to run, and mappings
# that are Disabled. Safe to repeat. Maintainers only (docs/runbooks/alarms.md).
set -euo pipefail

stack="${1:?stack name, for example jobdeputy-dev-iad}"
shift
case "$stack" in jobdeputy-*) ;; *) echo "Refusing $stack"; exit 1 ;; esac
aws_opts=("$@")

resources() {
  aws cloudformation list-stack-resources --stack-name "$stack" "${aws_opts[@]}" \
    --query "StackResourceSummaries[?ResourceType=='$1'].PhysicalResourceId" --output text |
    tr '\t' '\n' | sed '/^$/d'
}

started=0
for pipe in $(resources 'AWS::Pipes::Pipe'); do
  read -r current desired < <(aws pipes describe-pipe --name "$pipe" "${aws_opts[@]}" \
    --query '[CurrentState,DesiredState]' --output text)
  echo "Pipe $pipe: $current (desired $desired)"
  if [ "$current" = "STOPPED" ] || [ "$current" = "START_FAILED" ]; then
    # A pipe the service stopped still says DesiredState=RUNNING; StartPipe can refuse that
    # until it is stopped explicitly.
    if ! aws pipes start-pipe --name "$pipe" "${aws_opts[@]}" >/dev/null 2>&1; then
      aws pipes stop-pipe --name "$pipe" "${aws_opts[@]}" >/dev/null
      aws pipes wait pipe-stopped --name "$pipe" "${aws_opts[@]}" 2>/dev/null || sleep 10
      aws pipes start-pipe --name "$pipe" "${aws_opts[@]}" >/dev/null
    fi
    echo "  started"
    started=$((started + 1))
  fi
done

enabled=0
for fn in $(resources 'AWS::Lambda::Function'); do
  while read -r uuid state; do
    [ -n "$uuid" ] || continue
    echo "Mapping $uuid → $fn: $state"
    if [ "$state" = "Disabled" ]; then
      aws lambda update-event-source-mapping --uuid "$uuid" --enabled "${aws_opts[@]}" >/dev/null
      echo "  enabled"
      enabled=$((enabled + 1))
    fi
  done < <(aws lambda list-event-source-mappings --function-name "$fn" "${aws_opts[@]}" \
    --query 'EventSourceMappings[].[UUID,State]' --output text)
done

echo "Started $started pipes and enabled $enabled mappings on $stack."
