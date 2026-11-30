#!/usr/bin/env bash
# #31 (decision 0025): stores a stack's Google sign-in settings in SSM, where its deploy reads them.
#
#   scripts/google-sign-in.sh <stack id> <Google OAuth client ID> [--profile <AWS profile>]
#   e.g. scripts/google-sign-in.sh jobdeputy-dev-iad 1234-abc.apps.googleusercontent.com --profile jobdeputy-dev-iad
#
# Asks for the client secret without showing it, and hands it to the AWS CLI in a file only you can
# read (removed at once), so it is never in the shell history, the process list, or the repo.
# Writes:
#   /jobdeputy/<stack>/google-sign-in/client-id      (String)
#   /jobdeputy/<stack>/google-sign-in/client-secret  (SecureString, the AWS managed key: free)
#   /jobdeputy/<stack>/google-sign-in/revision       (String: the secret's version, so the next
#                                                      deploy sends that secret to Cognito)
# Then turn Google on for the stack (`googleSignIn: true` in infra/config/web.ts for a shared one,
# `-c googleSignIn=on` for a personal one) and deploy. The Google client's redirect URI is
# https://<the stack's sign-in domain>/oauth2/idpresponse.
set -euo pipefail

if [[ $# -lt 2 ]]; then
  sed -n '2,/^set -euo/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'
  exit 64
fi
stack="$1"
client_id="$2"
shift 2
profile=()
if [[ $# -gt 0 ]]; then
  # Exactly `--profile <name>` or nothing: anything else could write to another account.
  [[ $# -eq 2 && "$1" == "--profile" && -n "$2" ]] ||
    { echo "Unknown arguments: $* (use --profile <name>)" >&2; exit 64; }
  profile=(--profile "$2")
fi

[[ "$stack" =~ ^jobdeputy-(dev|prod)(-[a-z][a-z0-9-]{1,15})?-[a-z]+$ ]] ||
  { echo "Not a JobDeputy stack id: $stack" >&2; exit 65; }
[[ "$client_id" =~ ^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$ ]] ||
  { echo "Not a Google OAuth client ID (…apps.googleusercontent.com): $client_id" >&2; exit 65; }

account="$(aws sts get-caller-identity ${profile[@]+"${profile[@]}"} --query Account --output text)"
echo "Writing to AWS account $account, us-east-1, for $stack."
read -r -s -p "Google client secret for $stack: " secret
echo
# Google's secrets are letters, digits, - and _: nothing to escape in the JSON below.
[[ "$secret" =~ ^[A-Za-z0-9_-]{10,200}$ ]] || { echo "That doesn't look like a client secret." >&2; exit 65; }

prefix="/jobdeputy/$stack/google-sign-in"
# The CLI can't read its input from a pipe here, so a file only you can read, removed at once.
input="$(mktemp)"
trap 'rm -f "$input"' EXIT
chmod 600 "$input"
printf '{"Name":"%s","Type":"SecureString","Overwrite":true,"Value":"%s"}' "$prefix/client-secret" "$secret" >"$input"
unset secret
version="$(aws ssm put-parameter ${profile[@]+"${profile[@]}"} --region us-east-1 \
  --cli-input-json "file://$input" --query Version --output text)"
rm -f "$input"
# The client ID after the secret, and the revision last: a run that fails part way never leaves a
# new client ID beside an old secret for the next deploy.
aws ssm put-parameter ${profile[@]+"${profile[@]}"} --region us-east-1 --overwrite \
  --name "$prefix/client-id" --type String --value "$client_id" >/dev/null
aws ssm put-parameter ${profile[@]+"${profile[@]}"} --region us-east-1 --overwrite \
  --name "$prefix/revision" --type String --value "$version" >/dev/null
echo "Stored Google sign-in for $stack. Turn it on for the stack and deploy (see the top of this script)."
