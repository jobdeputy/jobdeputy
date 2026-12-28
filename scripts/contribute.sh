#!/usr/bin/env bash
# #1228 (decision 0037): everything a contributor needs, in one command.
#
#   pnpm contribute            your fork, your AWS account, and a first test run
#   pnpm contribute --remove   takes it all out of your AWS account again
#
# It signs you in through the browser, so there is no key to make, copy or paste. Safe to run
# again: it picks up where it stopped. Guide: docs/runbooks/contribute-from-a-fork.md
set -euo pipefail
cd "$(dirname "$0")/.."

UPSTREAM=jobdeputy/jobdeputy
ENVIRONMENT='fork-integration'
CI_STACK=jobdeputy-fork-ci
KEYS_STACK=jobdeputy-dev-iad-keys
USERS_STACK=jobdeputy-dev-iad-test-users
# Written while --remove runs: the IDs of the key and the user pool, "None" for one never made.
REMOVING=/jobdeputy/fork-removing
SIGN_UP=https://aws.amazon.com/resources/create-account/
# Never the default profile: that one is often a work account.
profile="${JD_FORK_PROFILE:-jobdeputy-fork}"
unset AWS_PROFILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
export AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1 AWS_PAGER=""

step() { printf '\n\033[1m%s\033[0m\n' "$1"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
stop() { printf '\n\033[31m%s\033[0m\n' "$1" >&2; exit 1; }
ask() { # question; yes by default
  local answer
  read -r -p "  $1 [Y/n] " answer
  case "$answer" in '' | y | Y | yes) return 0 ;; *) return 1 ;; esac
}
open_page() {
  echo "  $1"
  if command -v open >/dev/null; then open "$1" || true
  elif command -v xdg-open >/dev/null; then xdg-open "$1" >/dev/null 2>&1 || true; fi
}
need() { # tool, macOS package, install page
  command -v "$1" >/dev/null && return
  if command -v brew >/dev/null && ask "$1 is missing. Install it with Homebrew?"; then
    brew install "$2"
  else
    stop "Install $1 ($3), then run this again."
  fi
}
aws_() { aws --profile "$profile" "$@"; }
# CDK's SDK may not read a browser sign-in itself, so it asks the AWS CLI, and asks again when the
# short-lived credentials run out part way through a deploy.
cdk_() (
  config=$(mktemp)
  trap 'rm -f "$config"' EXIT
  printf '[profile jobdeputy-fork-cdk]\nregion = us-east-1\ncredential_process = env AWS_CONFIG_FILE="%s" aws configure export-credentials --profile "%s" --format process\n' \
    "${AWS_CONFIG_FILE:-$HOME/.aws/config}" "$profile" >"$config"
  export AWS_CONFIG_FILE="$config" AWS_PROFILE=jobdeputy-fork-cdk
  cd infra
  pnpm exec cdk "$@"
)
stack_exists() { aws_ cloudformation describe-stacks --stack-name "$1" >/dev/null 2>&1; }
# The ID of a stack's one resource of a type, or None.
resource() {
  local id
  id=$(aws_ cloudformation describe-stack-resources --stack-name "$1" \
    --query "StackResources[?ResourceType=='$2'].PhysicalResourceId | [0]" --output text 2>/dev/null) || id=None
  echo "${id:-None}"
}

# Signs in to AWS and sets $account, refusing JobDeputy's own accounts.
sign_in_to_aws() {
  if ! aws_ sts get-caller-identity >/dev/null 2>&1; then
    aws login help >/dev/null 2>&1 || stop "Update the AWS CLI to 2.32 or newer (https://aws.amazon.com/cli/), then run this again."
    if [ "${1:-}" = new ] && ! ask "Do you have an AWS account of your own that holds nothing else?"; then
      echo "  Create one: choose the advanced sign-up, then the FREE plan. On the free plan AWS doesn't"
      echo "  charge you: test runs use the credits it gives you, and it asks before any upgrade."
      open_page "$SIGN_UP"
      read -r -p "  Press Enter once you can sign in to the AWS console. " _
    fi
    echo "  Your browser opens: pick your account and allow the sign-in."
    aws login --profile "$profile" --region us-east-1
  fi
  account=$(aws_ sts get-caller-identity --query Account --output text)
  local stack
  for stack in jobdeputy-dev-iad jobdeputy-prod-iad; do
    if stack_exists "$stack"; then
      stop "AWS account $account runs JobDeputy itself ($stack). Use an account of your own: JD_FORK_PROFILE=<another profile> pnpm contribute"
    fi
  done
  ok "AWS account $account"
}

remove() {
  step "Remove JobDeputy from your AWS account"
  need aws awscli https://aws.amazon.com/cli/
  sign_in_to_aws
  local stack found=""
  for stack in "$CI_STACK" "$KEYS_STACK" "$USERS_STACK" jobdeputy-dev-pr1-iad; do
    if stack_exists "$stack"; then found=1; fi
  done
  # What an earlier --remove that stopped part way had still to delete.
  local noted key pool
  noted=$(aws_ ssm get-parameter --name "$REMOVING" --query Parameter.Value --output text 2>/dev/null || true)
  [ -n "$found$noted" ] || stop "Nothing set up by this command in account $account."
  echo "  This deletes the test stack, the test users, and the role your fork signs in with,"
  echo "  and schedules the encryption key's deletion (free from today, gone in 7 days)."
  ask "Continue?" || exit 1
  if stack_exists jobdeputy-dev-pr1-iad; then
    AWS_PROFILE="$profile" scripts/delete-pr-stack.sh jobdeputy-dev-pr1-iad
  fi
  # The key and the pool stay when their stacks go. Their IDs are written down first, so a remove
  # that stops part way can be run again and still finds them.
  if [ -n "$noted" ]; then
    key=${noted%% *}
    pool=${noted##* }
  else
    key=$(resource "$KEYS_STACK" AWS::KMS::Key)
    pool=$(resource "$USERS_STACK" AWS::Cognito::UserPool)
    aws_ ssm put-parameter --name "$REMOVING" --type String --value "$key $pool" >/dev/null
  fi
  for stack in "$USERS_STACK" "$KEYS_STACK" "$CI_STACK"; do
    stack_exists "$stack" || continue
    aws_ cloudformation delete-stack --stack-name "$stack"
    aws_ cloudformation wait stack-delete-complete --stack-name "$stack"
    ok "Deleted $stack"
  done
  if [ "$pool" != None ] && aws_ cognito-idp describe-user-pool --user-pool-id "$pool" >/dev/null 2>&1; then
    local domain
    domain=$(aws_ cognito-idp describe-user-pool --user-pool-id "$pool" --query UserPool.Domain --output text)
    if [ "$domain" != None ]; then
      aws_ cognito-idp delete-user-pool-domain --user-pool-id "$pool" --domain "$domain"
    fi
    aws_ cognito-idp update-user-pool --user-pool-id "$pool" --deletion-protection INACTIVE
    aws_ cognito-idp delete-user-pool --user-pool-id "$pool"
    ok "Deleted the test users"
  fi
  if [ "$key" != None ]; then
    if [ "$(aws_ kms describe-key --key-id "$key" --query KeyMetadata.KeyState --output text)" != PendingDeletion ]; then
      aws_ kms schedule-key-deletion --key-id "$key" --pending-window-in-days 7 >/dev/null
    fi
    ok "The encryption key goes in 7 days"
  fi
  aws_ ssm delete-parameter --name "$REMOVING"
  echo
  echo "Done. Only CDK's own bootstrap stack (CDKToolkit) is left; it costs next to nothing."
}

case "${1:-}" in
  --remove) remove; exit 0 ;;
  '') ;;
  *) echo "usage: pnpm contribute [--remove]" >&2; exit 2 ;;
esac

step "1 of 4  Your fork"
need gh gh https://cli.github.com
need aws awscli https://aws.amazon.com/cli/
gh auth status --hostname github.com >/dev/null 2>&1 || gh auth login --hostname github.com --web --git-protocol https
user=$(gh api user --jq .login)
fork="$user/jobdeputy"
if [ "$(gh api "repos/$fork" --jq '.parent.full_name // ""' 2>/dev/null || true)" != "$UPSTREAM" ]; then
  gh repo fork "$UPSTREAM" --clone=false
  for _ in 1 2 3 4 5 6 7 8 9 10; do # GitHub makes a fork in the background
    fork=$(gh api "repos/$UPSTREAM/forks?sort=newest&per_page=100" --jq ".[] | select(.owner.login == \"$user\") | .full_name" | sed -n 1p)
    [ -z "$fork" ] || break
    sleep 3
  done
  [ -n "$fork" ] || stop "GitHub is still making your fork. Run this again in a minute."
fi
gh repo sync "$fork" --branch main >/dev/null || echo "  Your fork's main has changes of its own, so it was left as it is."
remote=$(git remote -v | awk -v f="$fork" 'index(tolower($2), tolower(f)) { print $1; exit }')
if [ -z "$remote" ]; then
  remote=fork
  git remote add "$remote" "https://github.com/$fork.git"
fi
ok "https://github.com/$fork (git remote: $remote)"

step "2 of 4  Your AWS account"
sign_in_to_aws new
plan=$(aws_ freetier get-account-plan-state --query accountPlanType --output text 2>/dev/null || true)
case "$plan" in
  FREE) ok "Free plan: AWS doesn't charge you, it uses your credits" ;;
  *)
    echo "  This account is not on AWS's free plan, so AWS can charge it: about \$1 a month for an"
    echo "  encryption key, plus a little for each test run. Credits you have are used first."
    ;;
esac
if ! stack_exists "$CI_STACK"; then
  echo "  This adds a role only your fork can use, test users, and one encryption key. Each test run"
  echo "  makes a stack and deletes it. 'pnpm contribute --remove' takes everything out again."
  echo "  Code you push to your fork can do anything in this account: use one that holds nothing else."
  ask "Set up account $account?" || exit 1
fi

step "3 of 4  Connect them (about 5 minutes the first time)"
# Who GitHub says your fork is, by its permanent IDs: a repository re-created with the same name
# never matches.
subject=$(gh api "repos/$fork/actions/oidc/customization/sub" --jq '.sub_claim_prefix // ""')
[ -n "$subject" ] || stop "GitHub gave no sign-in identity for $fork."
# An account holds one GitHub sign-in provider at most: use one that is there, unless it is ours.
provider=new
providers=$(aws_ iam list-open-id-connect-providers --output text)
case "$providers" in
  *oidc-provider/token.actions.githubusercontent.com*)
    ours=$(aws_ cloudformation describe-stack-resources --stack-name "$CI_STACK" \
      --query 'StackResources[].ResourceType' --output text 2>/dev/null || true)
    case "$ours" in *AWS::IAM::OIDCProvider*) ;; *) provider=existing ;; esac
    ;;
esac
log=$(mktemp)
quiet() { "$@" >"$log" 2>&1 || { tail -40 "$log" >&2; stop "That step failed (full log: $log). Fix it and run this again."; }; }
quiet pnpm install --frozen-lockfile
quiet pnpm --filter @jobdeputy/web build # every shared-stage synth needs it
export JD_ACCOUNT_DEV_IAD="$account"
quiet cdk_ bootstrap "aws://$account/us-east-1" -c stage=dev
ok "AWS is ready for deploys"
quiet cdk_ deploy --exclusively --require-approval never -c stage=dev \
  -c "forkSubject=$subject" -c "forkOidcProvider=$provider" \
  "$KEYS_STACK" "$USERS_STACK" "$CI_STACK"
ok "The role, the test users and the encryption key"
role=$(aws_ cloudformation describe-stacks --stack-name "$CI_STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='PrRoleArn'].OutputValue | [0]" --output text)
gh api -X PUT "repos/$fork/environments/$ENVIRONMENT" --silent
printf '%s' "$role" | gh secret set JD_FORK_ROLE_ARN -R "$fork" --env "$ENVIRONMENT"
ok "Your fork knows the role (the secret JD_FORK_ROLE_ARN)"

step "4 of 4  A first test run"
if [ "$(gh api "repos/$fork/actions/permissions" --jq .enabled)" != true ]; then
  gh api -X PUT "repos/$fork/actions/permissions" -F enabled=true -f allowed_actions=all --silent || true
fi
if ! gh workflow run fork-integration.yml -R "$fork" --ref main 2>/dev/null; then
  echo "  GitHub keeps workflows off in a new fork until you allow them. On this page, click"
  echo "  'I understand my workflows, go ahead and enable them':"
  open_page "https://github.com/$fork/actions"
  read -r -p "  Press Enter when done. " _
  gh workflow run fork-integration.yml -R "$fork" --ref main ||
    echo "  It didn't start. Your first push will run the tests instead."
fi
ok "https://github.com/$fork/actions/workflows/fork-integration.yml (about 20 minutes)"

cat <<TXT

You're ready. For each change:

  git switch -c <issue number>-short-name
  git push -u $remote HEAD        # your tests run in your account
  gh pr create -R $UPSTREAM       # "Fork proof" on the PR shows the result
TXT
