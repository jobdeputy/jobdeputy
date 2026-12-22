#!/usr/bin/env bash
# #546: writes a stack's signing key for the daily picks email's unsubscribe links to SSM, where
# the daily picks worker (signing) and the profile API (checking) read it. Until it is there, no
# picks email is sent and no unsubscribe link is honoured.
#
#   scripts/picks-email-key.sh <stack id> [--profile <AWS profile>] [--rotate]
#   e.g. scripts/picks-email-key.sh jobdeputy-prod-iad --profile jobdeputy-prod-iad
#
# Makes a random 256-bit key (openssl) and hands it to the AWS CLI in a file only you can read
# (removed at once), so it is never shown, in the shell history, the process list, or the repo.
# Refuses to replace a key already there unless --rotate is given: a new key makes every link in
# emails already sent stop working (people can still turn the email off on their Profile page).
# Writes:
#   /jobdeputy/<stack>/daily-picks-email-key  (SecureString, the AWS managed key: free), in the
#   cell's own Region (iad us-east-1, bom ap-south-1, lhr eu-west-2)
# The functions take it within 5 minutes, with no deploy.
set -euo pipefail

if [[ $# -lt 1 ]]; then
  sed -n '2,/^set -euo/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'
  exit 64
fi
stack="$1"
shift
profile=()
rotate=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)
      [[ $# -ge 2 && -n "$2" ]] || { echo "--profile needs a name" >&2; exit 64; }
      profile=(--profile "$2")
      shift 2
      ;;
    --rotate) rotate=true; shift ;;
    *) echo "Unknown argument: $1 (use --profile <name> or --rotate)" >&2; exit 64 ;;
  esac
done

[[ "$stack" =~ ^jobdeputy-(dev|prod)(-[a-z][a-z0-9-]{1,15})?-[a-z]+$ ]] ||
  { echo "Not a JobDeputy stack id: $stack" >&2; exit 65; }

case "${stack##*-}" in
  iad) region=us-east-1 ;;
  bom) region=ap-south-1 ;;
  lhr) region=eu-west-2 ;;
  *) echo "Unknown cell in $stack" >&2; exit 65 ;;
esac

name="/jobdeputy/$stack/daily-picks-email-key"
account="$(aws sts get-caller-identity ${profile[@]+"${profile[@]}"} --query Account --output text)"
echo "Writing to AWS account $account, $region, for $stack."
# Is a key there already? Only "not found" means no: any other error (no access, a throttle, no
# network) stops here, so a rerun can never replace a live key by mistake.
if ! found="$(aws ssm get-parameter ${profile[@]+"${profile[@]}"} --region "$region" --name "$name" \
  --query Parameter.Version --output text 2>&1)"; then
  if [[ "$found" != *ParameterNotFound* ]]; then
    echo "Could not check for $name: $found" >&2
    exit 1
  fi
elif [[ "$rotate" != true ]]; then
  echo "$name is there already. Use --rotate to replace it (old links stop working)." >&2
  exit 1
fi

input="$(mktemp)"
trap 'rm -f "$input"' EXIT
chmod 600 "$input"
# Overwrite only when asked to rotate: without it SSM itself refuses to replace a key.
printf '{"Name":"%s","Type":"SecureString","Overwrite":%s,"Value":"%s"}' \
  "$name" "$rotate" "$(openssl rand -hex 32)" >"$input"
aws ssm put-parameter ${profile[@]+"${profile[@]}"} --region "$region" \
  --cli-input-json "file://$input" >/dev/null
rm -f "$input"
echo "Stored the picks email's signing key for $stack."
