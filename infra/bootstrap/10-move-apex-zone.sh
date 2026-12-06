#!/usr/bin/env bash
# Decision 0032: moves jobdeputy.com's DNS zone from the management account into prod's account,
# so prod's web stack can put the site at jobdeputy.com itself (app.jobdeputy.com and www redirect
# to it). Mail (SES) stays in the management account; only where its DNS records live changes.
#
#   1. Deploys jobdeputy-prod-web-apex-dns: the new, empty jobdeputy.com zone in prod.
#   2. Copies every record of the old zone into it, except the old zone's own NS and SOA: mail
#      (MX, DKIM, MAIL FROM, DMARC) and the dev.jobdeputy.com and app.jobdeputy.com delegations.
#   3. Checks the new zone holds exactly those records, and that its name servers answer for them.
#   4. Only with MOVE=1: points the domain's registration (Route 53 Domains, management account)
#      at the new zone's name servers. Both zones answer alike meanwhile, so nothing drops while
#      resolvers switch (up to 2 days: the .com delegation's TTL).
#
#   5. Only with BRIDGE=1: the site's records (jobdeputy.com and www, aliases to prod's CloudFront
#      distribution) in the OLD zone too. A resolver that still holds the old name servers (the
#      .com delegation's TTL is 2 days) would otherwise find no site: the first release serving
#      jobdeputy.com failed its checks from GitHub's runners exactly so, on 2026-12-05.
#
# Usage: ./10-move-apex-zone.sh            steps 1 to 3: nothing changes for anyone yet
#        MOVE=1 ./10-move-apex-zone.sh     all four
#        BRIDGE=1 ./10-move-apex-zone.sh   steps 1 to 3, then 5 (after the move, before the release)
#   Profiles: jobdeputy-mgmt (the old zone and the registration), jobdeputy-prod-iad (the new zone).
# Safe to re-run: the copy is an UPSERT, the switch is skipped once done. Delete the old zone by
# hand only after the switch has spread (docs/runbooks/prod-launch.md, step 6b).
set -euo pipefail
cd "$(dirname "$0")/.."

domain=jobdeputy.com
mgmt="${MGMT_PROFILE:-jobdeputy-mgmt}"
prod="${PROD_PROFILE:-jobdeputy-prod-iad}"
stack=jobdeputy-prod-web-apex-dns

zone_id() { # <profile>: the domain's public zone in that account, or empty
  aws route53 list-hosted-zones-by-name --profile "$1" --dns-name "$domain" \
    --query "HostedZones[?Name=='$domain.' && Config.PrivateZone==\`false\`].Id | [0]" \
    --output text | sed -e 's#/hostedzone/##' -e 's#^None$##'
}
records() { # <profile> <zone>: its record sets, without the zone's own NS and SOA, sorted
  aws route53 list-resource-record-sets --profile "$1" --hosted-zone-id "$2" --output json |
    jq --arg apex "$domain." '[.ResourceRecordSets[]
      | select(.Type != "SOA" and (.Name != $apex or .Type != "NS"))
      | .ResourceRecords |= (if . then sort_by(.Value) else . end)] | sort_by(.Name, .Type)'
}

if [ -n "$(aws route53domains get-domain-detail --profile "$mgmt" --region us-east-1 \
  --domain-name "$domain" --query 'DnssecKeys[0].Id' --output text | sed 's/^None$//')" ]; then
  echo "$domain has DNSSEC keys: moving its zone needs a DNSSEC plan first. Stopping." >&2
  exit 1
fi

old=$(zone_id "$mgmt")
[ -n "$old" ] || { echo "No $domain zone in $mgmt." >&2; exit 1; }

account=$(aws sts get-caller-identity --profile "$prod" --query Account --output text)
echo "1. Deploying $stack into $account"
pnpm --filter @jobdeputy/web build >/dev/null
env "AWS_PROFILE=$prod" AWS_REGION=us-east-1 "JD_ACCOUNT_PROD_IAD=$account" \
  pnpm exec cdk deploy "$stack" -c stage=prod --require-approval never >/dev/null
new=$(zone_id "$prod")
[ -n "$new" ] || { echo "The deploy made no $domain zone in $prod." >&2; exit 1; }
[ "$new" != "$old" ] || { echo "The old and new zones are the same zone." >&2; exit 1; }

echo "2. Copying the records of $old (management) into $new (prod)"
want=$(records "$mgmt" "$old")
echo "$want" | jq -r '.[] | "   \(.Name) \(.Type)"'
change=$(jq '{Comment: "Decision 0032: jobdeputy.com moves to prod", Changes:
  [.[] | {Action: "UPSERT", ResourceRecordSet: .}]}' <<< "$want")
aws route53 change-resource-record-sets --profile "$prod" --hosted-zone-id "$new" \
  --change-batch "$change" --query 'ChangeInfo.Id' --output text >/dev/null

echo "3. Checking the new zone"
# The new zone may also hold the web stack's records (the site, www, certificate checks): only
# the copied ones must match.
have=$(records "$prod" "$new")
missing=$(jq -n --argjson want "$want" --argjson have "$have" '$want - $have')
if [ "$missing" != "[]" ]; then
  echo "The new zone differs from the old one:" >&2
  echo "$missing" >&2
  exit 1
fi
ns=$(aws route53 get-hosted-zone --profile "$prod" --id "$new" \
  --query 'DelegationSet.NameServers' --output json)
first=$(jq -r '.[0]' <<< "$ns")
# dig ends names with a dot; Route 53's values may not.
mx_old=$(jq -r --arg n "$domain." '.[] | select(.Name == $n and .Type == "MX") | .ResourceRecords[].Value' <<< "$want" | sed 's/\.$//' | sort)
mx_new=$(dig +short MX "$domain" "@$first" | sed 's/\.$//' | sort)
if [ "$mx_old" != "$mx_new" ]; then
  echo "$first answers MX \"$mx_new\", not \"$mx_old\". Wait a minute and re-run." >&2
  exit 1
fi
echo "   $(jq length <<< "$want") records match; $first answers for them"

current=$(aws route53domains get-domain-detail --profile "$mgmt" --region us-east-1 \
  --domain-name "$domain" --query 'Nameservers[].Name' --output json | jq -c 'map(ascii_downcase) | sort')
target=$(jq -c 'map(ascii_downcase) | sort' <<< "$ns")
bridge() {
  # Prod's one web distribution: the one whose aliases include app.jobdeputy.com.
  local cdn
  cdn=$(aws cloudfront list-distributions --profile "$prod" --output text --query \
    "DistributionList.Items[?Aliases.Items && contains(Aliases.Items, 'app.$domain')].DomainName | [0]")
  if [ -z "$cdn" ] || [ "$cdn" = None ]; then
    echo "No prod distribution serving app.$domain found." >&2
    exit 1
  fi
  # Z2FDTNDATAQYW2 is CloudFront's own zone ID for every alias to a distribution.
  change=$(jq -n --arg d "$domain." --arg t "$cdn" '{
    Comment: "Decision 0032 bridge: the site in the old zone too, until it is deleted",
    Changes: [ ($d, "www." + $d) as $n | ("A", "AAAA") as $type | {Action: "UPSERT",
      ResourceRecordSet: {Name: $n, Type: $type,
        AliasTarget: {HostedZoneId: "Z2FDTNDATAQYW2", DNSName: $t, EvaluateTargetHealth: false}}}]}')
  aws route53 change-resource-record-sets --profile "$mgmt" --hosted-zone-id "$old" \
    --change-batch "$change" --query 'ChangeInfo.Id' --output text >/dev/null
  echo "5. The old zone now sends $domain and www.$domain to $cdn too."
}

if [ "$current" = "$target" ]; then
  echo "4. The registration already points at the new zone."
  if [ "${BRIDGE:-}" = 1 ]; then bridge; fi
  exit 0
fi
if [ "${MOVE:-}" != 1 ]; then
  echo "4. Not switched yet. When ready: MOVE=1 $0"
  exit 0
fi
echo "4. Pointing $domain's registration at $(jq -r 'join(", ")' <<< "$ns")"
args=$(jq -r '.[] | "Name=\(.)"' <<< "$ns")
# shellcheck disable=SC2086 # one argument per name server
op=$(aws route53domains update-domain-nameservers --profile "$mgmt" --region us-east-1 \
  --domain-name "$domain" --nameservers $args --query OperationId --output text)
echo "   Operation $op. Check: dig +short NS $domain @a.gtld-servers.net"
echo "   Keep the old zone ($old) until every resolver has moved (2 days), then delete it."
