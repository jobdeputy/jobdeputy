#!/usr/bin/env bash
# Connects a stage to GitHub Actions: deploys the stage's CI/CD stack (the GitHub OIDC
# deploy role, and for dev the PR integration role) and fills the stage's GitHub
# environment with the secrets the workflows read. Run it for a new stage, and again
# whenever the repository is re-created (new repo ID in infra/config/github.ts) or a
# role or account changes. Idempotent.
#
# Usage: ALERT_EMAILS=a@x.com,b@y.com ./06-stage-ci.sh <stage>     (dev or prod)
#   Uses the AWS profile jobdeputy-<stage>-<cell> for each of the stage's cells, and the
#   GitHub CLI (gh) logged in as a repository admin.
#
# The CI/CD stack lives in the stage's US (iad) account. Only the cells with an account
# (STAGES[stage].accounts; prod's is iad alone, decision 0017) are set up.
set -euo pipefail
cd "$(dirname "$0")/.."

stage="${1:?usage: ALERT_EMAILS=... $0 <stage>}"
repo="${GITHUB_REPO:-jobdeputy/jobdeputy}"
: "${ALERT_EMAILS:?set ALERT_EMAILS to the alarm recipients, comma-separated}"
info=$(pnpm exec tsx bootstrap/stage-info.ts "$stage")

# "<accountVar> <account>" per cell, from its profile (fails early if a login is missing).
# Plain lines, not an associative array: macOS ships bash 3.2.
accounts=""
while read -r cell profile var; do
  id=$(aws sts get-caller-identity --profile "$profile" --query Account --output text)
  accounts="$accounts$var $id"$'\n'
  echo "Cell $cell: account $id (profile $profile)"
done < <(jq -r '.cells[] | "\(.cell) \(.profile) \(.accountVar)"' <<< "$info")
account_of() { awk -v v="$1" '$1 == v { print $2 }' <<< "$accounts"; }

iad_profile=$(jq -r '.cells[] | select(.cell == "iad") | .profile' <<< "$info")
iad_var=$(jq -r '.cells[] | select(.cell == "iad") | .accountVar' <<< "$info")
iad_account=$(account_of "$iad_var")
cicd_stack="jobdeputy-cicd-$stage-iad"

echo "Building the web app (every shared-stage synth needs it)"
pnpm --filter @jobdeputy/web build >/dev/null

echo "Deploying $cicd_stack"
env "AWS_PROFILE=$iad_profile" AWS_REGION=us-east-1 "$iad_var=$iad_account" \
  pnpm exec cdk deploy "$cicd_stack" -c "stage=$stage" -c cicd=true --require-approval never

output() {
  aws cloudformation describe-stacks --profile "$iad_profile" --region us-east-1 \
    --stack-name "$cicd_stack" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" \
    --output text
}

set_secret() { # environment name value
  printf '%s' "$3" | gh secret set "$2" -R "$repo" --env "$1"
  echo "  $1: $2"
}

echo "GitHub environment '$stage' (deploys only from main)"
gh api -X PUT "repos/$repo/environments/$stage" --silent --input - <<'JSON'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
JSON
gh api "repos/$repo/environments/$stage/deployment-branch-policies" --jq '.branch_policies[].name' |
  grep -qx main ||
  gh api -X POST "repos/$repo/environments/$stage/deployment-branch-policies" \
    -f name=main -f type=branch --silent
set_secret "$stage" AWS_DEPLOY_ROLE_ARN "$(output DeployRoleArn)"
set_secret "$stage" JD_ALERT_EMAIL "$ALERT_EMAILS"
while read -r var id; do
  if [ -n "$var" ]; then set_secret "$stage" "$var" "$id"; fi
done <<< "$accounts"

if [ "$stage" = prod ]; then
  # #169 (decision 0030), #405: a prod release deploys on its own once Release prod's soak and
  # dev's alarm gate pass: no required reviewer (an empty list also removes an earlier one).
  # The build job synthesizes prod once beside dev, outside the prod environment, so prod's
  # account and alert list are also repository-level (an account ID is not a secret; the alert
  # list is kept as one).
  gh api -X PUT "repos/$repo/environments/prod" --silent --input - <<'JSON'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true},
 "reviewers": []}
JSON
  echo "  prod: releases deploy after the soak and dev's alarm gate, with no approval"
  # #405: a held release (a release-hold issue open or JD_PROD_HOLD set, or the last release
  # failed in prod) waits for the maintainer (whoever runs this) in prod-hold, an environment
  # with no secrets.
  reviewer=$(gh api user --jq .id)
  gh api -X PUT "repos/$repo/environments/prod-hold" --silent --input - <<JSON
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true},
 "reviewers": [{"type": "User", "id": $reviewer}], "prevent_self_review": false}
JSON
  gh api "repos/$repo/environments/prod-hold/deployment-branch-policies" \
    --jq '.branch_policies[].name' | grep -qx main ||
    gh api -X POST "repos/$repo/environments/prod-hold/deployment-branch-policies" \
      -f name=main -f type=branch --silent
  echo "  prod-hold: a held release waits for GitHub user $reviewer"
  # The pipeline page's Block releases button opens an issue with this label (#405).
  gh label create release-hold -R "$repo" --force --color B60205 \
    --description "Open: prod releases wait for a person (close to unblock)" >/dev/null
  echo "  label: release-hold"
  gh variable set JD_ACCOUNT_PROD_IAD -R "$repo" --body "$iad_account"
  echo "  repository variable: JD_ACCOUNT_PROD_IAD"
  printf '%s' "$ALERT_EMAILS" | gh secret set JD_ALERT_EMAIL_PROD -R "$repo"
  echo "  repository secret: JD_ALERT_EMAIL_PROD"
fi

pr_role=$(output PrRoleArn)
if [ "$pr_role" != "None" ]; then
  echo "GitHub environment 'pr' (PR integration stacks, dev only)"
  gh api -X PUT "repos/$repo/environments/pr" --silent
  set_secret pr AWS_PR_ROLE_ARN "$pr_role"
  set_secret pr "$iad_var" "$iad_account"
fi

echo "Done. The deploy role trusts: $(aws iam get-role --profile "$iad_profile" \
  --role-name "$(output DeployRoleArn | awk -F/ '{print $NF}')" \
  --query 'Role.AssumeRolePolicyDocument.Statement[0].Condition.StringEquals."token.actions.githubusercontent.com:sub"' \
  --output text)"
