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
TEST_STACK=jobdeputy-dev-pr1-iad
# Written while --remove runs: the IDs of the key and the user pool, "None" for one never made.
REMOVING=/jobdeputy/fork-removing
# Never the default profile: that one is often a work account.
profile="${JD_FORK_PROFILE:-jobdeputy-fork}"
unset AWS_PROFILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
export AWS_PAGER=""
use_region() { region="$1"; export AWS_REGION="$1" AWS_DEFAULT_REGION="$1"; }
use_region us-east-1
# AWS locks an account from its newer sign-up to one Region, chosen by country. JobDeputy's own is
# first, so an account that may use it always does (and JobDeputy's own accounts are recognised).
REGIONS="us-east-1 us-east-2 us-west-2 us-west-1 ca-central-1 sa-east-1 eu-west-1 eu-west-2 eu-west-3
  eu-central-1 eu-north-1 ap-south-1 ap-southeast-1 ap-southeast-2 ap-northeast-1 ap-northeast-2 ap-northeast-3"

step() { printf '\n\033[1m%s\033[0m\n' "$1"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
stop() { printf '\n\033[31m%s\033[0m\n' "$1" >&2; exit 1; }
ask() { # question; yes by default
  local reply
  read -r -p "  $1 [Y/n] " reply || return 1 # end of input (Ctrl-D) is not a yes
  case "$reply" in '' | y | Y | yes) return 0 ;; *) return 1 ;; esac
}
confirm() { # question; no by default
  local reply
  read -r -p "  $1 [y/N] " reply || return 1
  case "$reply" in y | Y | yes) return 0 ;; *) return 1 ;; esac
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
  printf '[profile jobdeputy-fork-cdk]\nregion = %s\ncredential_process = env AWS_CONFIG_FILE="%s" aws configure export-credentials --profile "%s" --format process\n' \
    "$region" "${AWS_CONFIG_FILE:-$HOME/.aws/config}" "$profile" >"$config"
  export AWS_CONFIG_FILE="$config" AWS_PROFILE=jobdeputy-fork-cdk
  cd infra
  pnpm exec cdk "$@"
)
# Runs an AWS read. Not there: returns 1. Any other failure stops the script: a read that failed
# must never pass for "nothing there", which would let JobDeputy's own account through, or leave
# a paid key behind. Its answer is in $answer.
read_aws() { # what "not there" looks like, then the command
  local missing="$1" error
  shift
  error=$(mktemp)
  if answer=$(aws_ "$@" 2>"$error"); then rm -f "$error"; return 0; fi
  if grep -qE "$missing" "$error"; then rm -f "$error"; return 1; fi
  cat "$error" >&2
  stop "AWS could not be read, so nothing more was changed. Run this again."
}
stack_exists() { read_aws 'does not exist' cloudformation describe-stacks --stack-name "$1"; }
# The ID of a stack's one resource of a type, in $answer; empty when there is none.
resource() {
  answer=""
  stack_exists "$1" || { answer=""; return 0; }
  read_aws 'does not exist' cloudformation describe-stack-resources --stack-name "$1" \
    --query "StackResources[?ResourceType=='$2'].PhysicalResourceId | [0]" --output text || answer=""
  [ "$answer" != None ] || answer=""
}

# Whether this account may use a Region. Only a refusal is a no.
allowed_region() {
  use_region "$1"
  read_aws 'AccessDenied|explicit deny' cloudformation list-stacks --max-items 1 --query 'length(StackSummaries)' --output text
}
# Whether an earlier run set something up in $region, or a --remove there still has work to do.
set_up_here() {
  local stack
  for stack in "$CI_STACK" "$KEYS_STACK" "$USERS_STACK" "$TEST_STACK"; do
    if stack_exists "$stack"; then return 0; fi
  done
  read_aws ParameterNotFound ssm get-parameter --name "$REMOVING" --query Parameter.Value --output text
}
# Sets $region: JobDeputy's own where the account may use it, else the account's home Region (the
# AWS CLI saves it at the sign-in), else the first one allowed.
find_region() {
  local candidate first=""
  home_region=$(aws configure get region --profile "$profile" 2>/dev/null || true)
  for candidate in us-east-1 $home_region $REGIONS; do
    if allowed_region "$candidate"; then first="$candidate"; break; fi
  done
  [ -n "$first" ] || stop "This sign-in may not use CloudFormation in any AWS Region tried. Sign in as the account's owner. If you did, set its Region (the AWS console shows it at the top) and run this again: aws configure set region <region> --profile $profile"
}
# An account that was locked to one Region and is open to all now: what an earlier run made is
# still in the first one, and must be found there, or its key would go on costing money.
find_earlier_region() {
  local candidate chosen="$region"
  if set_up_here; then return 0; fi
  if [ "${1:-}" = new ] && ! read_aws NoSuchEntity iam get-role --role-name jobdeputy-github-pr-integration; then return 0; fi
  for candidate in $home_region $REGIONS; do
    [ "$candidate" != "$chosen" ] || continue
    if allowed_region "$candidate" && set_up_here; then return 0; fi
  done
  use_region "$chosen"
}

# Signs in to AWS and sets $account and $region, refusing JobDeputy's own accounts.
sign_in_to_aws() {
  if ! aws_ sts get-caller-identity >/dev/null 2>&1; then
    # 2.41 added `aws signup`, and saves the account's home Region. Not `aws login help`: it fails
    # where groff is not installed.
    aws --version | awk -F'[/. ]' '{ exit !($2 > 2 || ($2 == 2 && $3 >= 41)) }' || stop "Update the AWS CLI to 2.41 or newer (https://aws.amazon.com/cli/), then run this again."
    if [ "${1:-}" = new ] && ! ask "Do you have an AWS account of your own that holds nothing else?"; then
      echo "  Your browser opens AWS's sign-up. Take the FREE plan if AWS lets you choose: AWS doesn't"
      echo "  charge you on it, and test runs use the credits it gives you. Don't upgrade it later, and"
      echo "  don't activate its advanced features."
      aws signup --profile "$profile"
    else
      echo "  Your browser opens: pick your account and allow the sign-in. If you are asked for a"
      echo "  Region after it, press Enter."
      aws login --profile "$profile" --region us-east-1
    fi
  fi
  account=$(aws_ sts get-caller-identity --query Account --output text)
  find_region
  local stack
  for stack in jobdeputy-dev-iad jobdeputy-prod-iad; do
    if stack_exists "$stack"; then
      stop "AWS account $account runs JobDeputy itself ($stack). Use an account of your own: JD_FORK_PROFILE=<another profile> pnpm contribute"
    fi
  done
  find_earlier_region "${1:-}"
  ok "AWS account $account, Region $region"
}

remove() {
  step "Remove JobDeputy from your AWS account"
  need aws awscli https://aws.amazon.com/cli/
  sign_in_to_aws
  local stack found=""
  for stack in "$CI_STACK" "$KEYS_STACK" "$USERS_STACK" jobdeputy-dev-pr1-iad; do
    if stack_exists "$stack"; then found=1; fi
  done
  # What an earlier --remove that stopped part way had still to delete: "key:<id> pool:<id> …".
  local ids="" id
  if read_aws ParameterNotFound ssm get-parameter --name "$REMOVING" --query Parameter.Value --output text; then
    ids="$answer"
  fi
  [ -n "$found$ids" ] || stop "Nothing set up by this command in account $account."
  echo "  This deletes the test stack, the test users, and the role your fork signs in with,"
  echo "  and schedules the encryption key's deletion (free from today, gone in 7 days)."
  confirm "Delete them?" || exit 1
  if stack_exists jobdeputy-dev-pr1-iad; then
    AWS_PROFILE="$profile" scripts/delete-pr-stack.sh jobdeputy-dev-pr1-iad
  fi
  # The key and the pool stay when their stacks go. Their IDs are written down first, added to any
  # still noted (a set-up in between makes new ones), so a remove that stops can be run again.
  resource "$KEYS_STACK" AWS::KMS::Key
  if [ -n "$answer" ]; then ids="$ids key:$answer"; fi
  resource "$USERS_STACK" AWS::Cognito::UserPool
  if [ -n "$answer" ]; then ids="$ids pool:$answer"; fi
  if [ -n "$ids" ]; then
    aws_ ssm put-parameter --name "$REMOVING" --type String --overwrite --value "$ids" >/dev/null
  fi
  for stack in "$USERS_STACK" "$KEYS_STACK" "$CI_STACK"; do
    stack_exists "$stack" || continue
    aws_ cloudformation delete-stack --stack-name "$stack"
    aws_ cloudformation wait stack-delete-complete --stack-name "$stack"
    ok "Deleted $stack"
  done
  for id in $ids; do
    case "$id" in
      pool:*)
        id=${id#pool:}
        read_aws ResourceNotFoundException cognito-idp describe-user-pool --user-pool-id "$id" \
          --query UserPool.Domain --output text || continue
        if [ "$answer" != None ]; then
          aws_ cognito-idp delete-user-pool-domain --user-pool-id "$id" --domain "$answer"
        fi
        aws_ cognito-idp update-user-pool --user-pool-id "$id" --deletion-protection INACTIVE
        aws_ cognito-idp delete-user-pool --user-pool-id "$id"
        ok "Deleted the test users"
        ;;
      key:*)
        id=${id#key:}
        read_aws NotFoundException kms describe-key --key-id "$id" --query KeyMetadata.KeyState --output text || continue
        if [ "$answer" != PendingDeletion ]; then
          aws_ kms schedule-key-deletion --key-id "$id" --pending-window-in-days 7 >/dev/null
        fi
        ok "The encryption key goes in 7 days"
        ;;
    esac
  done
  if [ -n "$ids" ]; then aws_ ssm delete-parameter --name "$REMOVING"; fi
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
# The remote whose address is exactly the fork's, whatever form it is written in.
remote=$(git remote -v | awk -v f="$fork" '{
  url = tolower($2); sub(/^.*github\.com[:\/]+/, "", url); sub(/\/$/, "", url); sub(/\.git$/, "", url)
  if (url == tolower(f)) { print $1; exit }
}')
if [ -z "$remote" ]; then
  remote=fork
  while git remote get-url "$remote" >/dev/null 2>&1; do remote="my-$remote"; done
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
    ours=""
    if stack_exists "$CI_STACK"; then
      ours=$(aws_ cloudformation describe-stack-resources --stack-name "$CI_STACK" \
        --query 'StackResources[].ResourceType' --output text)
    fi
    case "$ours" in *AWS::IAM::OIDCProvider*) ;; *) provider=existing ;; esac
    if [ "$provider" = existing ]; then
      arn="arn:aws:iam::$account:oidc-provider/token.actions.githubusercontent.com"
      audiences=$(aws_ iam get-open-id-connect-provider --open-id-connect-provider-arn "$arn" --query ClientIDList --output text)
      case " ${audiences//$'\t'/ } " in
        *" sts.amazonaws.com "*) ;;
        *)
          ask "Your account's GitHub sign-in doesn't allow AWS's own audience (sts.amazonaws.com). Add it?" || exit 1
          aws_ iam add-client-id-to-open-id-connect-provider --open-id-connect-provider-arn "$arn" --client-id sts.amazonaws.com
          ;;
      esac
    fi
    ;;
esac
log=$(mktemp)
quiet() { "$@" >"$log" 2>&1 || { tail -40 "$log" >&2; stop "That step failed (full log: $log). Fix it and run this again."; }; }
quiet pnpm install --frozen-lockfile
export JD_ACCOUNT_DEV_IAD="$account"
quiet cdk_ bootstrap "aws://$account/$region" -c stage=dev -c "forkRegion=$region"
ok "AWS is ready for deploys"
quiet cdk_ deploy --exclusively --require-approval never -c stage=dev \
  -c "forkSubject=$subject" -c "forkOidcProvider=$provider" -c "forkRegion=$region" \
  "$KEYS_STACK" "$USERS_STACK" "$CI_STACK"
ok "The role, the test users and the encryption key"
role=$(aws_ cloudformation describe-stacks --stack-name "$CI_STACK" \
  --query "Stacks[0].Outputs[?OutputKey=='PrRoleArn'].OutputValue | [0]" --output text)
gh api -X PUT "repos/$fork/environments/$ENVIRONMENT" --silent
printf '%s' "$role" | gh secret set JD_FORK_ROLE_ARN -R "$fork" --env "$ENVIRONMENT"
gh variable set JD_FORK_REGION -R "$fork" --body "$region"
ok "Your fork knows the role and the Region (JD_FORK_ROLE_ARN, JD_FORK_REGION)"
# A new account may run only 10 functions at once, too few for three test files at a time: ask AWS
# for the usual 1,000 (free), and run one file at a time until it is there.
lanes=3
limit=$(aws_ lambda get-account-settings --query AccountLimit.ConcurrentExecutions --output text)
if [ "$limit" -lt 100 ]; then
  lanes=1
  aws_ service-quotas request-service-quota-increase --service-code lambda --quota-code L-B99A9384 \
    --desired-value 1000 >/dev/null 2>&1 || true # already asked, or not offered on this plan
  echo "  Your account runs $limit functions at once, so tests run one file at a time (slower)."
  echo "  A higher limit was requested; once AWS grants it, run 'pnpm contribute' again."
fi
gh variable set JD_TEST_LANES -R "$fork" --body "$lanes"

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
