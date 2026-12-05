# AWS bootstrap runbook

One-time organization setup for [T03](https://github.com/jobdeputy/jobdeputy-archive/blob/main/docs/tasks/t03-infrastructure-foundation.md), following decisions [0004](../../docs/decisions/0004-regional-cells-and-data-residency.md) and [0005](../../docs/decisions/0005-pre-launch-cost-guardrails.md). Run the scripts from the management account with an IAM Identity Center admin profile. Account IDs and emails are passed as environment variables and never committed.

## Manual prerequisites (maintainer, console)

1. Root user MFA enabled, and no root access keys.
2. AWS Organizations created with all features.
3. IAM user and role access to Billing information activated.
4. Cost Explorer opened once.
5. IAM Identity Center enabled as a single-Region instance in `us-east-1` with an AWS owned key. An admin user with MFA, the `AdministratorAccess` permission set assigned to the management account, and `aws configure sso` run with profile `jobdeputy-mgmt`.

## Scripts (safe to re-run)

| Script | What it does |
|---|---|
| `01-organization.sh` | Creates the `Workloads/Dev` and `Workloads/Prod` OUs, enables centralized root access (member accounts get no root credentials), creates `jobdeputy-dev-iad` and (#305, with `PROD_IAD_EMAIL`) `jobdeputy-prod-iad`, and assigns the admin user to each. An account that exists is kept, and needs no email. |
| `02-guardrails.sh` | Creates the service control policies. Attaches a Region lock to each workload account and the cost guardrails to `Workloads`. Creates the `jd-budget-stop` policy without attaching it. |
| `03-budget.sh` | Creates the $20 gross-cost budget with alerts at $5, $10, and $15 actual and $20 forecast. Creates the budget action that attaches `jd-budget-stop` to `Workloads` at $20 actual, and a daily anomaly email for impact of $1 or more. #234: a usage budget of 2,000 Cognito MAU a month (`jobdeputy-cognito-mau`), alerting at 1,000 and 2,000 actual and 2,000 forecast. Safe to run again: it adds only what is missing. |
| `04-access-analyzer.sh` | Creates an organization-wide IAM Access Analyzer (free) that flags any resource shared publicly or outside the organization. `us-east-1`, where dev and prod run (decision 0017). |
| `08-mail.sh` | #318, decision 0031: `alert@` and `support@jobdeputy.com`. Deploys the `jobdeputy-mail` stack (SES receiving, a forwarder to the inboxes in SSM, the SMTP user for replies as support@), sets the MX, DKIM, MAIL FROM and DMARC records, and makes its rule set active. Needs `FORWARD_TO` the first time; `CREATE_SMTP_KEY=1` prints SMTP credentials once. Steps: [docs/runbooks/email.md](../../docs/runbooks/email.md). |
| `09-invite-sender.sh` | #324: lets the app accounts email private beta invites from `admin@jobdeputy.com`: a sending policy on the management account's `jobdeputy.com` SES identity (only that sender, only the named accounts), and the identity's ARN in each app account's SSM. Needs `APP_PROFILES`. Each app account's SES also needs production access to reach unverified addresses. |
| `05-delegate-web-zone.sh` | Decision 0011: adds the NS record in `jobdeputy.com` that delegates a stage's web zone (default `dev.jobdeputy.com`) to the zone in its workload account. Run once after the first deploy of `jobdeputy-dev-web-dns`. Uses `WORKLOAD_PROFILE` (default `jobdeputy-dev-iad`) and `ZONE_PROFILE`, the account holding jobdeputy.com's zone (default `jobdeputy-prod-iad` since decision 0032). |

```sh
export AWS_PROFILE=jobdeputy-mgmt
DEV_IAD_EMAIL=... ADMIN_USERNAME=... ./01-organization.sh
./02-guardrails.sh
ALERT_EMAIL=... ./03-budget.sh
./04-access-analyzer.sh
./05-delegate-web-zone.sh   # after the first deploy of jobdeputy-dev-web-dns
```

Prod has one account, `jobdeputy-prod-iad` ([0017](../../docs/decisions/0017-one-prod-region-for-all-countries.md)): `01-organization.sh` creates it with `PROD_IAD_EMAIL`, and `02-guardrails.sh` locks it to `us-east-1`. The whole order, through the first deploy, is in [docs/runbooks/prod-launch.md](../../docs/runbooks/prod-launch.md).

## Setting up a stage (dev now, prod at launch)

The same scripts serve every stage and Region. They read the stage's cells, Regions, account variables, and web address from the CDK config (`config/stages.ts`, `config/cells.ts`, `config/web.ts`) through `stage-info.ts`, so a new stage or Region needs **config changes, not new scripts**.

**AWS CLI profiles:** one per workload account, named `jobdeputy-<stage>-<cell>` (for example `jobdeputy-dev-iad`, `jobdeputy-prod-iad`), plus `jobdeputy-mgmt`. Sign in to each first with `aws sso login`.

| Script | What it does |
|---|---|
| `05-delegate-web-zone.sh [domain]` | Decision 0011: adds the NS record in `jobdeputy.com` (prod's account since decision 0032) that delegates a stage's web zone to the zone in its workload account. `07` runs it for you. |
| `06-stage-ci.sh <stage>` | Connects the stage to GitHub Actions. Deploys `jobdeputy-cicd-<stage>-iad` (the OIDC deploy role, plus the PR role for dev), then creates the GitHub environment `<stage>` (deploys from `main` only) with `AWS_DEPLOY_ROLE_ARN`, `JD_ALERT_EMAIL`, and `JD_ACCOUNT_<STAGE>_<CELL>` for every cell. For dev it also fills `pr`. Needs `ALERT_EMAILS=a@x.com,b@y.com`. |
| `07-stage-web.sh <stage>` | Gives the stage its web address: deploys `jobdeputy-<stage>-web-dns` and delegates it (`05`). Not for prod, whose site is jobdeputy.com itself: see `10`. |
| `10-move-apex-zone.sh` | Decision 0032: moves the jobdeputy.com zone into prod's account. Deploys `jobdeputy-prod-web-apex-dns`, copies the old zone's records (mail, the dev and app delegations) and checks them; with `MOVE=1`, points the domain's registration at the new zone. Profiles `jobdeputy-mgmt` and `jobdeputy-prod-iad`. |
| `08-agent-readonly.sh prod` | Agents' only access to prod (#305): the role `jobdeputy-prod-agent-readonly`, with AWS `ReadOnlyAccess` plus a deny on users' data and secrets (`policies/agent-readonly-deny.json`). Only the dev agent user can assume it, and a re-run removes any other policy. Never admin or PowerUser. |
| `stage-info.ts <stage>` | Prints the stage's cells, Regions, account variables, profiles, and web domain as JSON for the scripts above. |

All of them are safe to re-run.

```sh
cd infra
ALERT_EMAILS=you@example.com,teammate@example.com ./bootstrap/06-stage-ci.sh dev
./bootstrap/07-stage-web.sh dev        # once, before the first deploy that includes the web stack
```

**When to re-run:**

- `06` after the repository is re-created (a new repo ID in `config/github.ts`), or when a role, account, or alert list changes.
- `07` only if the stage's zone is re-created. The zone is kept on delete, so this shouldn't happen.

**Prod:** follow [docs/runbooks/prod-launch.md](../../docs/runbooks/prod-launch.md) (#305). Prod's address, `jobdeputy.com` (app.jobdeputy.com and www redirect to it; decision 0032), is in `WEB_SITES`. The stage scripts set up only the cells with an account (`STAGES[stage].accounts`: prod's is `iad` alone, decision 0017), so they never ask for a `bom` or `lhr` profile.

## Lifting the budget stop

After reviewing the spend, detach `jd-budget-stop` from `Workloads` (Organizations → Policies) and reset the budget action. Human admins signed in through IAM Identity Center are not blocked by it, so they can clean up resources.
