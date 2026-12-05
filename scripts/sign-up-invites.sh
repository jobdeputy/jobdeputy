#!/usr/bin/env bash
# #321: writes a stack's sign-up invite list (prod's closed private beta) to SSM, where the
# pre-sign-up trigger reads it on every sign-up. Only these addresses can create an account.
#
#   scripts/sign-up-invites.sh <stack id> [--profile <AWS profile>]
#   e.g. scripts/sign-up-invites.sh jobdeputy-prod-iad --profile jobdeputy-prod-iad
#
# Asks for the addresses (separated by commas) and replaces the whole list with them. Hands them to
# the AWS CLI in a file only you can read (removed at once), so they are never in the shell history,
# the process list, or the repo (it is public, and addresses are personal data).
# Writes:
#   /jobdeputy/<stack>/sign-up-invites  (SecureString, the AWS managed key: free), in the cell's
#   own Region (iad us-east-1, bom ap-south-1, lhr eu-west-2)
# It applies at once, with no deploy. Taking an address off stops new accounts and a first Google
# sign-in to an existing one; that account's password keeps working (delete an account through
# docs/runbooks/account-deletion.md).
set -euo pipefail

if [[ $# -lt 1 ]]; then
  sed -n '2,/^set -euo/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'
  exit 64
fi
stack="$1"
shift
profile=()
if [[ $# -gt 0 ]]; then
  # Exactly `--profile <name>` or nothing: anything else could write to another account.
  [[ $# -eq 2 && "$1" == "--profile" && -n "$2" ]] ||
    { echo "Unknown arguments: $* (use --profile <name>)" >&2; exit 64; }
  profile=(--profile "$2")
fi

[[ "$stack" =~ ^jobdeputy-(dev|prod)(-[a-z][a-z0-9-]{1,15})?-[a-z]+$ ]] ||
  { echo "Not a JobDeputy stack id: $stack" >&2; exit 65; }

# Each cell reads its own list, in its own Region.
case "${stack##*-}" in
  iad) region=us-east-1 ;;
  bom) region=ap-south-1 ;;
  lhr) region=eu-west-2 ;;
  *) echo "Unknown cell in $stack" >&2; exit 65 ;;
esac

account="$(aws sts get-caller-identity ${profile[@]+"${profile[@]}"} --query Account --output text)"
echo "Writing to AWS account $account, $region, for $stack."
read -r -p "Invited addresses, separated by commas (this replaces the list): " list
# Lower case, no spaces, no empty entries, and each one a plain address (no quotes or backslashes,
# so the JSON below needs no escaping).
list="$(printf '%s' "$list" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]' | sed 's/,,*/,/g; s/^,//; s/,$//')"
[[ -n "$list" ]] || { echo "No addresses given; the list is unchanged." >&2; exit 65; }
IFS=',' read -r -a addresses <<<"$list"
for address in "${addresses[@]}"; do
  [[ "$address" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$ ]] ||
    { echo "Not an email address: $address" >&2; exit 65; }
done

input="$(mktemp)"
trap 'rm -f "$input"' EXIT
chmod 600 "$input"
printf '{"Name":"%s","Type":"SecureString","Overwrite":true,"Value":"%s"}' \
  "/jobdeputy/$stack/sign-up-invites" "$list" >"$input"
aws ssm put-parameter ${profile[@]+"${profile[@]}"} --region "$region" \
  --cli-input-json "file://$input" >/dev/null
rm -f "$input"
echo "Stored ${#addresses[@]} invited address(es) for $stack. Sign-up takes them at once."
