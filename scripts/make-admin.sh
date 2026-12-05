#!/usr/bin/env bash
# #324: makes an existing account an admin (the Cognito group `admin`), or takes it back. An admin
# sees the app's Admin page and manages the private beta's invites (#321). The app never makes
# anyone an admin: only this script, run by the maintainer.
#
#   scripts/make-admin.sh <stack id> <email> [--remove] [--profile <AWS profile>]
#   e.g. scripts/make-admin.sh jobdeputy-prod-iad you@gmail.com --profile jobdeputy-prod-iad
#
# The account must exist (sign up first). The change shows once the person's token is next
# refreshed (an hour at most): sign out and in again to see it at once.
set -euo pipefail

if [[ $# -lt 2 ]]; then
  sed -n '2,/^set -euo/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'
  exit 64
fi
stack="$1"
email="$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]')"
shift 2
action=add
profile=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --remove) action=remove; shift ;;
    # Exactly `--profile <name>`: anything else could act on another account.
    --profile) [[ $# -ge 2 && -n "$2" ]] || { echo "--profile needs a name" >&2; exit 64; }
      profile=(--profile "$2"); shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 64 ;;
  esac
done

[[ "$stack" =~ ^jobdeputy-(dev|prod)(-[a-z][a-z0-9-]{1,15})?-[a-z]+$ ]] ||
  { echo "Not a JobDeputy stack id: $stack" >&2; exit 65; }
# No quotes or backslashes: the address goes into a ListUsers filter.
[[ "$email" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$ ]] ||
  { echo "Not an email address: $email" >&2; exit 65; }
case "${stack##*-}" in
  iad) region=us-east-1 ;;
  bom) region=ap-south-1 ;;
  lhr) region=eu-west-2 ;;
  *) echo "Unknown cell in $stack" >&2; exit 65 ;;
esac
aws_() { aws ${profile[@]+"${profile[@]}"} --region "$region" "$@"; }

pool="$(aws_ cloudformation describe-stacks --stack-name "$stack" \
  --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue | [0]" --output text)"
[[ -n "$pool" && "$pool" != "None" ]] || { echo "No user pool found for $stack." >&2; exit 1; }

# The pool's own (password) account with this address; a Google sign-in is linked to it, or is the
# only one (EXTERNAL_PROVIDER) when the person signed up with Google.
users="$(aws_ cognito-idp list-users --user-pool-id "$pool" --filter "email = \"$email\"" \
  --query 'Users[].Username' --output text | tr '\t' '\n' | sed '/^$/d; /^None$/d')"
names=()
while IFS= read -r name; do names+=("$name"); done <<<"$users"
[[ -n "$users" ]] || names=()
if [[ ${#names[@]} -eq 0 ]]; then
  echo "No account with $email in $stack: sign up first." >&2
  exit 1
fi
if [[ ${#names[@]} -gt 1 ]]; then
  echo "More than one account has $email in $stack; not changed." >&2
  exit 1
fi

if [[ "$action" == add ]]; then
  aws_ cognito-idp admin-add-user-to-group --user-pool-id "$pool" --username "${names[0]}" --group-name admin
  echo "$email is now an admin in $stack. Sign out and in again to see the Admin page."
else
  aws_ cognito-idp admin-remove-user-from-group --user-pool-id "$pool" --username "${names[0]}" --group-name admin
  echo "$email is no longer an admin in $stack (from their next token, an hour at most)."
fi
