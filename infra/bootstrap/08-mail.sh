#!/usr/bin/env bash
# #318 (decision 0031): alert@ and support@jobdeputy.com. SES in the management account
# (us-east-1) receives them, keeps each message 7 days in S3, and a small Lambda forwards it
# to the inboxes in the SSM parameter /jobdeputy/mail/forward-to. Replies go out as
# support@ through SES SMTP (Gmail's "Send mail as"). The management account is outside the
# Workloads OU, so the $20 budget stop never blocks alert mail. Safe to re-run.
#
# Usage (profile jobdeputy-mgmt):
#   FORWARD_TO=me@example.com,you@example.com ./08-mail.sh   first run, or to change the inboxes
#   ./08-mail.sh                                              re-run; the inboxes stay as they are
#   CREATE_SMTP_KEY=1 ./08-mail.sh                            also make SMTP credentials (printed once)
#   REPLACE_MX=1                                              only if jobdeputy.com already has another MX
# The inboxes are personal data: pass them here, never commit them (the repository is public).
set -euo pipefail
cd "$(dirname "$0")"

export AWS_PROFILE="${AWS_PROFILE:-jobdeputy-mgmt}"
export AWS_REGION=us-east-1
domain=jobdeputy.com
# Decision 0032: jobdeputy.com's zone is in prod's account; SES stays in this one.
zone_profile="${ZONE_PROFILE:-jobdeputy-prod-iad}"
stack=jobdeputy-mail
rule_set=jobdeputy-mail
param=/jobdeputy/mail/forward-to
inbound="10 inbound-smtp.$AWS_REGION.amazonaws.com"
email_re='^[^@[:space:],]+@[^@[:space:],]+\.[^@[:space:],]+$'

account=$(aws sts get-caller-identity --query Account --output text)
org_mgmt=$(aws organizations describe-organization --query Organization.MasterAccountId --output text)
if [ "$account" != "$org_mgmt" ]; then
  echo "Run this in the management account (profile jobdeputy-mgmt), not $account." >&2
  exit 1
fi

# The inboxes: from FORWARD_TO, or the ones already stored.
if [ -n "${FORWARD_TO:-}" ]; then
  inboxes=$(tr -d '[:space:]' <<< "$FORWARD_TO")
  IFS=, read -r -a list <<< "$inboxes"
  for address in "${list[@]}"; do
    if ! [[ $address =~ $email_re ]]; then
      echo "Not an email address: $address" >&2
      exit 1
    fi
    if [[ $(tr '[:upper:]' '[:lower:]' <<< "$address") == *@"$domain" ]]; then
      echo "$address is one of ours: forwarding it to itself would loop." >&2
      exit 1
    fi
  done
else
  inboxes=$(aws ssm get-parameter --name "$param" --query Parameter.Value --output text 2>/dev/null || true)
  if [ -z "$inboxes" ]; then
    echo "First run: set FORWARD_TO to the inboxes, comma-separated." >&2
    exit 1
  fi
  IFS=, read -r -a list <<< "$inboxes"
  echo "Inboxes unchanged (${#list[@]}, in $param)"
fi

zone=$(aws --profile "$zone_profile" route53 list-hosted-zones-by-name --dns-name "$domain" \
  --query "HostedZones[?Name=='$domain.'].Id | [0]" --output text)
if [ "$zone" = "None" ] || [ -z "$zone" ]; then
  echo "No $domain hosted zone in $zone_profile's account." >&2
  exit 1
fi
record() { # <name> <type>: its values, one per line
  aws --profile "$zone_profile" route53 list-resource-record-sets --hosted-zone-id "$zone" \
    --query "ResourceRecordSets[?Name=='$1.' && Type=='$2'].ResourceRecords[].Value" --output text |
    tr '\t' '\n'
}

# Mail for the whole domain moves to SES: never over someone else's MX without asking.
mx=$(record "$domain" MX)
if [ -n "$mx" ] && [ "$mx" != "$inbound" ] && [ "${REPLACE_MX:-}" != 1 ]; then
  echo "$domain already has an MX ($mx). Mail to any address there would move to SES." >&2
  echo "Re-run with REPLACE_MX=1 if that is what you want." >&2
  exit 1
fi

# SES has one active receipt rule set per Region: ours, or none yet.
active=$(aws ses describe-active-receipt-rule-set --query Metadata.Name --output text 2>/dev/null || true)
if [ -n "$active" ] && [ "$active" != "None" ] && [ "$active" != "$rule_set" ]; then
  echo "Receipt rule set $active is already active here. Move its rules first." >&2
  exit 1
fi

# Every check passed: from here on, things change.
if [ -n "${FORWARD_TO:-}" ]; then
  aws ssm put-parameter --name "$param" --type String --value "$inboxes" --overwrite >/dev/null
  echo "Inboxes saved in $param (${#list[@]})"
fi

# The template with the forwarder inlined (CloudFormation's ZipFile, at most 4,096 characters).
code_size=$(wc -c < mail/forwarder.cjs | tr -d ' ')
if [ "$code_size" -gt 4096 ]; then
  echo "mail/forwarder.cjs is $code_size characters: over ZipFile's 4,096." >&2
  exit 1
fi
template=$(mktemp)
trap 'rm -f "$template"' EXIT
jq --rawfile code mail/forwarder.cjs '.Resources.Forwarder.Properties.Code.ZipFile = $code' \
  mail/mail.template.json > "$template"

echo "Deploying $stack into $account ($AWS_REGION)"
aws cloudformation deploy --stack-name "$stack" --template-file "$template" \
  --parameter-overrides "ForwardToParameter=$param" \
  --capabilities CAPABILITY_NAMED_IAM --no-fail-on-empty-changeset
output() {
  aws cloudformation describe-stacks --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

# DNS: receiving (MX), DKIM (3 CNAMEs), the MAIL FROM domain (MX and SPF), and DMARC.
changes=()
upsert() { # <name> <type> <value>...
  local name=$1 type=$2 values=()
  shift 2
  for v in "$@"; do values+=("{\"Value\": $(jq -Rn --arg v "$v" '$v')}"); done
  changes+=("{\"Action\": \"UPSERT\", \"ResourceRecordSet\": {\"Name\": \"$name\", \"Type\": \"$type\", \"TTL\": 300, \"ResourceRecords\": [$(IFS=,; echo "${values[*]}")]}}")
}
upsert "$domain" MX "$inbound"
for i in 1 2 3; do
  upsert "$(output "Dkim${i}Name")" CNAME "$(output "Dkim${i}Value")"
done
upsert "bounce.$domain" MX "10 feedback-smtp.$AWS_REGION.amazonses.com"
upsert "bounce.$domain" TXT '"v=spf1 include:amazonses.com -all"'
# DMARC only when missing, so a policy tightened by hand is kept.
if [ -z "$(record "_dmarc.$domain" TXT)" ]; then
  upsert "_dmarc.$domain" TXT '"v=DMARC1; p=none; adkim=r; aspf=r"'
fi
batch=$(IFS=,; echo "{\"Comment\": \"#318 mail\", \"Changes\": [${changes[*]}]}")
aws --profile "$zone_profile" route53 change-resource-record-sets --hosted-zone-id "$zone" --change-batch "$batch" >/dev/null
echo "DNS: MX, DKIM, bounce.$domain and DMARC set"

aws ses set-active-receipt-rule-set --rule-set-name "$rule_set"
echo "Receipt rule set $rule_set active"

# In the SES sandbox, mail goes only to verified addresses: each inbox gets a link to click.
production=$(aws sesv2 get-account --query ProductionAccessEnabled --output text)
if [ "$production" != "True" ]; then
  for address in "${list[@]}"; do
    status=$(aws sesv2 get-email-identity --email-identity "$address" \
      --query VerifiedForSendingStatus --output text 2>/dev/null || true)
    if [ -z "$status" ]; then
      aws sesv2 create-email-identity --email-identity "$address" >/dev/null
      echo "Sandbox: AWS sent a verification link to $address. Click it."
    elif [ "$status" != "True" ]; then
      echo "Sandbox: $address hasn't clicked its verification link yet."
    fi
  done
  echo "SES is in the sandbox: replies as support@ reach only verified addresses."
  echo "Ask for production access (docs/runbooks/email.md) before writing to customers."
fi

if [ "${CREATE_SMTP_KEY:-}" = 1 ]; then
  user=$(output SmtpUserName)
  keys=$(aws iam list-access-keys --user-name "$user" --query 'length(AccessKeyMetadata)' --output text)
  if [ "$keys" -ge 2 ]; then
    echo "$user already has 2 keys: delete the old one first (docs/runbooks/email.md)." >&2
    exit 1
  fi
  read -r key_id secret < <(aws iam create-access-key --user-name "$user" \
    --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text)
  if [ -z "${secret:-}" ]; then
    echo "Could not create an access key for $user." >&2
    exit 1
  fi
  password=$(printf '%s' "$secret" | node mail/smtp-password.mjs "$AWS_REGION")
  unset secret
  echo
  echo "SMTP credentials for Gmail's \"Send mail as\" (shown once; not saved anywhere):"
  echo "  Server:   email-smtp.$AWS_REGION.amazonaws.com  port 587, TLS"
  echo "  Username: $key_id"
  echo "  Password: $password"
  unset password
fi

dkim=$(aws sesv2 get-email-identity --email-identity "$domain" --query DkimAttributes.Status --output text)
echo
echo "Done. DKIM for $domain: $dkim (SUCCESS within about an hour of the DNS change)."
echo "Test: send a message to alert@$domain and to support@$domain."
