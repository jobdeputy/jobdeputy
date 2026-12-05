#!/usr/bin/env bash
# Creates the OUs and the workload accounts, enables centralized root access,
# and gives the human admin access to each account. Safe to re-run: an account
# that exists is kept (its email is then not needed).
#   jobdeputy-dev-iad   in Workloads/Dev   (DEV_IAD_EMAIL)
#   jobdeputy-prod-iad  in Workloads/Prod  (PROD_IAD_EMAIL; #305, decision 0017: prod's only cell)
# Usage: [DEV_IAD_EMAIL=...] [PROD_IAD_EMAIL=...] ADMIN_USERNAME=... ./01-organization.sh
#   Prod is created only when PROD_IAD_EMAIL is set (or it already exists).
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE:-jobdeputy-mgmt}"
: "${ADMIN_USERNAME:?set ADMIN_USERNAME}"

root_id=$(aws organizations list-roots --query 'Roots[0].Id' --output text)

ensure_ou() { # parent name
  local id
  id=$(aws organizations list-organizational-units-for-parent --parent-id "$1" \
    --query "OrganizationalUnits[?Name=='$2'].Id | [0]" --output text)
  if [[ "$id" == "None" ]]; then
    id=$(aws organizations create-organizational-unit --parent-id "$1" --name "$2" \
      --query 'OrganizationalUnit.Id' --output text)
  fi
  echo "$id"
}

workloads_ou=$(ensure_ou "$root_id" Workloads)
dev_ou=$(ensure_ou "$workloads_ou" Dev)
prod_ou=$(ensure_ou "$workloads_ou" Prod)
echo "OUs: Workloads=$workloads_ou Dev=$dev_ou Prod=$prod_ou"

# Centralized root access: member accounts get no root credentials.
aws organizations enable-aws-service-access --service-principal iam.amazonaws.com
aws iam enable-organizations-root-credentials-management >/dev/null
aws iam enable-organizations-root-sessions >/dev/null
echo "Centralized root access: enabled"

# Called directly, never inside $(...): bash turns `set -e` off in command substitutions, so a
# failed call there (a move, a creation) would be ignored and the script would carry on.
account_id() { # name -> sets $found (an ID, or None)
  found=$(aws organizations list-accounts --query "Accounts[?Name=='$1'].Id | [0]" --output text)
}

create_account() { # name email ou -> sets $id (creates the account only if missing)
  account_id "$1"
  id=$found
  if [[ "$id" == "None" ]]; then
    [[ -n "$2" ]] || { echo "$1 doesn't exist yet: set its email to create it" >&2; exit 1; }
    # A creation still under way (an earlier run stopped while it waited): wait for that one.
    local pending
    pending=$(aws organizations list-create-account-status --states IN_PROGRESS \
      --query "length(CreateAccountStatuses[?AccountName=='$1'])" --output text)
    if [[ "$pending" != "0" ]]; then
      echo "$1 is still being created by an earlier run: wait a few minutes, then run this again" >&2
      exit 1
    fi
    local req state reason
    req=$(aws organizations create-account --account-name "$1" --email "$2" \
      --iam-user-access-to-billing DENY --query 'CreateAccountStatus.Id' --output text)
    [[ -n "$req" ]] || { echo "Couldn't start creating $1" >&2; exit 1; }
    while :; do
      read -r state id reason < <(aws organizations describe-create-account-status \
        --create-account-request-id "$req" \
        --query 'CreateAccountStatus.[State,AccountId,FailureReason]' --output text)
      [[ "$state" == "SUCCEEDED" ]] && break
      [[ "$state" == "FAILED" ]] && { echo "Account creation failed for $1: $reason" >&2; exit 1; }
      [[ "$state" == "IN_PROGRESS" ]] || { echo "Couldn't read $1's creation status" >&2; exit 1; }
      sleep 10
    done
  fi
  # In its OU, also when a run stopped after the account was made (the guardrails and the budget
  # stop attach to Workloads, so an account left in Root would have neither).
  local parent
  parent=$(aws organizations list-parents --child-id "$id" --query 'Parents[0].Id' --output text)
  if [[ "$parent" != "$3" ]]; then
    aws organizations move-account --account-id "$id" \
      --source-parent-id "$parent" --destination-parent-id "$3"
  fi
}

accounts=()
create_account jobdeputy-dev-iad "${DEV_IAD_EMAIL:-}" "$dev_ou"
echo "Account jobdeputy-dev-iad: $id"
accounts+=("jobdeputy-dev-iad:$id")
account_id jobdeputy-prod-iad
if [[ -n "${PROD_IAD_EMAIL:-}" || "$found" != "None" ]]; then
  create_account jobdeputy-prod-iad "${PROD_IAD_EMAIL:-}" "$prod_ou"
  echo "Account jobdeputy-prod-iad: $id"
  accounts+=("jobdeputy-prod-iad:$id")
fi

# Give the human admin AdministratorAccess on each account (an existing assignment is kept).
instance_arn=$(aws sso-admin list-instances --query 'Instances[0].InstanceArn' --output text)
store_id=$(aws sso-admin list-instances --query 'Instances[0].IdentityStoreId' --output text)
user_id=$(aws identitystore list-users --identity-store-id "$store_id" \
  --filters AttributePath=UserName,AttributeValue="$ADMIN_USERNAME" --query 'Users[0].UserId' --output text)
ps_arn=""
for arn in $(aws sso-admin list-permission-sets --instance-arn "$instance_arn" --query 'PermissionSets[]' --output text); do
  name=$(aws sso-admin describe-permission-set --instance-arn "$instance_arn" --permission-set-arn "$arn" \
    --query 'PermissionSet.Name' --output text)
  [[ "$name" == "AdministratorAccess" ]] && ps_arn="$arn"
done
for pair in "${accounts[@]}"; do
  name=${pair%%:*}; id=${pair#*:}
  aws sso-admin create-account-assignment --instance-arn "$instance_arn" \
    --target-id "$id" --target-type AWS_ACCOUNT \
    --permission-set-arn "$ps_arn" --principal-type USER --principal-id "$user_id" >/dev/null
  echo "Assigned $ADMIN_USERNAME AdministratorAccess on $name"
done
