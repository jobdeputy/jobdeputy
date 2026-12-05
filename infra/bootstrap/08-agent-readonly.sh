#!/usr/bin/env bash
# Gives agents (Claude sessions) read-only access to a stage's account: the role
# jobdeputy-<stage>-agent-readonly, with AWS ReadOnlyAccess and a deny on reading user data and
# secrets (policies/agent-readonly-deny.json), never admin or PowerUser (the maintainer's call,
# #305). Only the dev account's agent user may assume it. Idempotent: re-run to update.
#
# Usage: ./08-agent-readonly.sh prod
#   Uses the profiles jobdeputy-dev-iad (to find the agent user) and jobdeputy-<stage>-iad
#   (to create the role), both logged in as an administrator.
#   AGENT_USER (default claude-cloud-dev): the dev IAM user agents sign in as.
set -euo pipefail
cd "$(dirname "$0")"

stage="${1:?usage: $0 <stage>}"
[[ "$stage" == "prod" ]] || { echo "Read-only agent access is for prod; dev's agent user is set up by hand" >&2; exit 1; }
agent_user="${AGENT_USER:-claude-cloud-dev}"
profile="jobdeputy-$stage-iad"
role="jobdeputy-$stage-agent-readonly"

agent_arn=$(aws iam get-user --user-name "$agent_user" --profile jobdeputy-dev-iad --query User.Arn --output text)
echo "Agent: $agent_arn"
trust=$(jq -n --arg p "$agent_arn" '{Version: "2012-10-17", Statement: [{
  Effect: "Allow", Principal: {AWS: $p}, Action: "sts:AssumeRole"}]}')

if aws iam get-role --role-name "$role" --profile "$profile" >/dev/null 2>&1; then
  aws iam update-assume-role-policy --role-name "$role" --policy-document "$trust" --profile "$profile"
  aws iam update-role --role-name "$role" --max-session-duration 14400 --profile "$profile"
else
  aws iam create-role --role-name "$role" --assume-role-policy-document "$trust" \
    --max-session-duration 14400 --profile "$profile" \
    --description "Agents: read-only, no user data or secrets (#305)" >/dev/null
fi
aws iam attach-role-policy --role-name "$role" --profile "$profile" \
  --policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess
aws iam put-role-policy --role-name "$role" --policy-name no-user-data \
  --policy-document file://policies/agent-readonly-deny.json --profile "$profile"

# Anything else on the role (an admin or PowerUser policy added by hand) is removed. The lists are
# read into variables first: a failed call inside `< <(...)` would go unnoticed under set -e.
attached=$(aws iam list-attached-role-policies --role-name "$role" --profile "$profile" \
  --query 'AttachedPolicies[].PolicyArn' --output text)
for arn in $attached; do
  [[ "$arn" == "arn:aws:iam::aws:policy/ReadOnlyAccess" ]] && continue
  aws iam detach-role-policy --role-name "$role" --policy-arn "$arn" --profile "$profile"
  echo "Removed $arn"
done
inline=$(aws iam list-role-policies --role-name "$role" --profile "$profile" \
  --query 'PolicyNames[]' --output text)
for name in $inline; do
  [[ "$name" == "no-user-data" ]] && continue
  aws iam delete-role-policy --role-name "$role" --policy-name "$name" --profile "$profile"
  echo "Removed inline $name"
done
if [[ -n "$(aws iam get-role --role-name "$role" --profile "$profile" \
  --query 'Role.PermissionsBoundary.PermissionsBoundaryArn' --output text | grep -v '^None$')" ]]; then
  echo "Note: $role has a permissions boundary (it can only narrow access); left as it is"
fi

role_arn=$(aws iam get-role --role-name "$role" --profile "$profile" --query Role.Arn --output text)
echo "Role: $role_arn"
echo "Agent profile (Mac): [profile $role] role_arn = $role_arn, source_profile = the agent's base profile, region = us-east-1"
