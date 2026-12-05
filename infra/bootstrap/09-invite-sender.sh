#!/usr/bin/env bash
# #324: lets the app accounts email private beta invites from admin@jobdeputy.com. The domain's
# SES identity lives in the management account (#318, 08-mail.sh); this adds a sending policy to
# it naming each app account (and only admin@ as the sender), then stores the identity's ARN in
# each app account's SSM (/jobdeputy/mail/invite-sender-identity-arn), where the invite function
# reads it. Until this runs, invites are saved but not emailed. Safe to re-run.
#
# Usage (management account profile, plus one profile per app account to write the ARN there):
#   APP_PROFILES="jobdeputy-dev-iad jobdeputy-prod-iad" infra/bootstrap/09-invite-sender.sh
#
# Only the us-east-1 identity exists, and SES sends as an identity only in its own Region: give only
# us-east-1 (iad) app accounts. Each app account's own SES must also leave the sandbox to email an address that isn't verified
# there (SES console in that account → Account dashboard → Request production access).
set -euo pipefail

export AWS_REGION=us-east-1
mgmt_profile="${MGMT_PROFILE:-jobdeputy-mgmt}"
domain=jobdeputy.com
policy_name=jobdeputy-invites
parameter=/jobdeputy/mail/invite-sender-identity-arn
[[ -n "${APP_PROFILES:-}" ]] || { echo "Set APP_PROFILES to the app accounts' profiles." >&2; exit 64; }

mgmt=$(aws sts get-caller-identity --profile "$mgmt_profile" --query Account --output text)
org_mgmt=$(aws organizations describe-organization --profile "$mgmt_profile" \
  --query Organization.MasterAccountId --output text)
[[ "$mgmt" == "$org_mgmt" ]] || { echo "$mgmt_profile is not the management account." >&2; exit 1; }
status=$(aws sesv2 get-email-identity --profile "$mgmt_profile" --email-identity "$domain" \
  --query VerifiedForSendingStatus --output text)
[[ "$status" == "True" ]] || { echo "$domain isn't verified for sending yet: run 08-mail.sh first." >&2; exit 1; }
identity_arn="arn:aws:ses:$AWS_REGION:$mgmt:identity/$domain"

# The app accounts, each checked to be in this organization.
accounts=()
for profile in $APP_PROFILES; do
  account=$(aws sts get-caller-identity --profile "$profile" --query Account --output text)
  aws organizations describe-account --profile "$mgmt_profile" --account-id "$account" >/dev/null ||
    { echo "$profile ($account) is not in this organization." >&2; exit 1; }
  accounts+=("$account")
done

principals=$(printf '"arn:aws:iam::%s:root",' "${accounts[@]}")
policy=$(cat <<JSON
{"Version":"2012-10-17","Statement":[{"Sid":"AppAccountsSendInvites","Effect":"Allow",
"Principal":{"AWS":[${principals%,}]},"Action":["ses:SendEmail","ses:SendRawEmail"],
"Resource":"$identity_arn","Condition":{"StringEquals":{"ses:FromAddress":"admin@$domain"}}}]}
JSON
)
# The identity's policies: a real error (credentials, throttling) stops here, never guessed past.
existing=$(aws sesv2 get-email-identity-policies --profile "$mgmt_profile" --email-identity "$domain" \
  --query "Policies.\"$policy_name\"" --output text)
if [[ "$existing" == *Statement* ]]; then
  aws sesv2 update-email-identity-policy --profile "$mgmt_profile" --email-identity "$domain" \
    --policy-name "$policy_name" --policy "$policy"
else
  aws sesv2 create-email-identity-policy --profile "$mgmt_profile" --email-identity "$domain" \
    --policy-name "$policy_name" --policy "$policy"
fi
echo "$domain lets ${#accounts[@]} app account(s) send as admin@$domain."

for profile in $APP_PROFILES; do
  aws ssm put-parameter --profile "$profile" --overwrite --type String \
    --name "$parameter" --value "$identity_arn" >/dev/null
  production=$(aws sesv2 get-account --profile "$profile" --query ProductionAccessEnabled --output text)
  echo "$profile: stored the identity's ARN. SES production access: $production"
done
