# 0029: A monitor account that signs in and reads its own data after each deploy

- **Status:** Accepted
- **Date:** 2026-12-04
- **Task:** #250 (layer 2)

## Context

Layer 1 of #250 (`tests/smoke`, PR #280) checks a deployed stage as a visitor sees it, with no sign-in. Layer 2 proves that a real account can sign in and read its own data after each deploy. The full integration suite never runs in prod, so this is the only signed-in check prod gets (#250, agreed 2026-12-02).

Four things needed deciding:

- **Who makes the account.** Prod isn't deployed yet and has no pipeline (#169), so nobody can make the account by hand now. The maintainer approved (2026-12-04) making the monitor account in prod; the deploy has to make it.
- **Where its password lives.** Secrets Manager costs money while idle, which [0005](0005-pre-launch-cost-guardrails.md) rules out. An SSM SecureString is free (standard tier, the AWS managed key). CloudFormation can't write one, and the password must never be in the template.
- **How it signs in without a browser.** The web app, the extension and the MCP clients sign in only through managed login ([0021](0021-one-sign-in-through-managed-login.md)). The dev integration tests sign in through their own client's admin flow (`ADMIN_USER_PASSWORD_AUTH`, `tests/integration/src/fixed-accounts.ts`).
- **How to keep it harmless.** The deploy roles may set any user's password in their account's pools (`AdminSetUserPassword` on `userpool/*`, `infra/lib/cicd-stack.ts`). A client with a direct sign-in flow could then be used to sign in as anyone, so the API must refuse that client's tokens for every other account.

## Options considered

1. **The maintainer makes the account by hand after prod's first deploy.** No code, but prod has no deploy yet, and a by-hand step is easy to forget when a stack is made again.
2. **The stack makes it (chosen).** A deploy-time custom resource makes the login, puts it in a group, and keeps a random password in a SecureString.
3. **No stored password: set a fresh one before each run**, as the fixed test accounts do. That needs `AdminSetUserPassword` for the role that signs in, which is the right we most want to take away from prod's deploy role later, not depend on.

For the sign-in flow:

1. **`ALLOW_USER_PASSWORD_AUTH`** (`InitiateAuth`): unauthenticated. Anyone with the client ID and the password can sign in from anywhere.
2. **`ALLOW_ADMIN_USER_PASSWORD_AUTH`** (`AdminInitiateAuth`, chosen): needs AWS credentials allowed `cognito-idp:AdminInitiateAuth` on the pool. A leaked password alone signs in nowhere. GitHub Actions gets those credentials through OIDC, as the integration tests already do.

## Decision

1. **Where.** The monitor exists on every shared stack: each prod cell, and the shared dev stack `jobdeputy-dev-iad`. Never on PR stacks or personal stacks (`monitor: !props.owner` in `infra/lib/cell-stack.ts`).
   - This extends #250's "exists only in prod": Deploy dev runs it after every merge, so the real path is tested before prod exists.
   - `infra/test/monitor.test.ts` pins it: present in the dev-iad and prod synths, absent from a PR stack and a personal stack.
2. **The account.** `monitor@jobdeputy.com` (`MONITOR_EMAIL`), on our own domain: prod's pre-sign-up trigger refuses reserved test domains.
   - A deploy-time Lambda (`apps/api/src/monitor-account-provider.ts`, through the CDK `Provider` framework) makes the login with `email_verified` and no email sent. It puts the login in the `monitor` group, sets a random 256-bit password, and writes it to the SecureString `/jobdeputy/<stack>/monitor/<pool ID>/password` (standard tier, the AWS managed key: no KMS cost).
   - The template carries only the parameter's name. The function never logs or returns the password.
   - The Lambda may make users, list their groups, add to groups and set passwords on its own pool, and read, write and delete parameters under `/jobdeputy/<stack>/monitor/` only.
   - If a login already holds the address but isn't in the `monitor` group, the deploy stops: it never makes a stranger's account the monitor.
   - Deleting the resource removes the password and leaves the login. A replaced pool gets a new account and password; the parameter's name holds the pool's ID, so the old pool's deletion never removes the new one's.
3. **The marker.** The `monitor` Cognito group (`MONITOR_GROUP`). Only the deploy adds anyone to it.
   - Anything that counts or reports on users leaves its members out. Today nothing counts users; the rule binds whatever comes first. The monitor can't send a report of a problem (`POST /me/reports` is off its list).
   - `DELETE /me` refuses it with 403 `monitor-account`, whatever the token.
4. **Its client.** `monitor`: `ALLOW_ADMIN_USER_PASSWORD_AUTH` only (with refresh, which Cognito always allows), no OAuth, so managed login never shows it, and no secret.
   - Access and ID tokens last 5 minutes and refresh tokens 60, Cognito's shortest.
   - The API's authorizer accepts it.
5. **What its tokens may do.** An admin sign-in's access token always carries `aws.cognito.signin.user.admin`, the web scope, and no custom scope can be added without a token trigger. So the limit is enforced in code, in `callerFromEvent` (`packages/shared/src/auth.ts`), which every API route uses:
   - A token from the monitor's client must be the monitor's (its group).
   - The monitor's tokens must come from that client.
   - Either way, only on `MONITOR_ROUTES`: `GET /me`, `/me/profile`, `/me/jobs`, `/me/crawl-settings`, `/me/ai-settings`, all reads.
   - Anything else is 401. Every function behind the API is given `MONITOR_CLIENT_ID`; an infra test checks none is left out. Where a stack has no monitor client, nobody may hold the `monitor` group.
6. **Who may read the password and sign in:** only the stage's deploy role, through GitHub OIDC (its trust is the stage's GitHub environment, which deploys from `main` only). The account's admins can too, as they can do anything in the account. SSM has no resource policy for standard parameters, so this rests on IAM.
7. **The checks** (`tests/smoke`, `pnpm --filter @jobdeputy/smoke-tests monitor`, input `JD_STACK`):
   - Read the stack's outputs (`MonitorClientId`, `MonitorPasswordParameter`, `UserPoolId`, `ApiUrl`), read the password, and sign in.
   - Check that the token is the monitor's.
   - Each read gives 200 with the expected shape.
   - The API refuses what it must: `DELETE /me` (sent without its confirmation, so even a broken guard deletes nothing) gives 403 `monitor-account`, and a read off the list gives 401.
   - No AI, no crawl (layer 3 is later), **no write**: the reads already go through API Gateway, the authorizer, Lambda, DynamoDB and Cognito. A write would leave audit entries after every deploy, and a failed restore would leave the monitor changed. The integration suite tests the writes on the same templates on dev. Keeping the list to reads also means a stolen monitor token can change nothing.
8. **When.** Deploy dev runs it after the smoke checks and before the integration tests. A failure fails the job, and the failed workflow is the alert, as for the other steps.
   - #169's prod pipeline runs the same command after each prod deploy, with `JD_STACK=jobdeputy-prod-iad` and the prod deploy role, and never with the skip below. A failure there blocks or rolls back the release per #169.
9. **Rotation:** not now. The password never leaves AWS and CI, and only lets that role read the monitor's own data.
   - To rotate or reset it, change `MONITOR_REVISION` (`infra/lib/constructs/auth.ts`) in a PR. The next deploy sets a fresh password, and makes the account again if it was removed.
   - The runbook ([monitor.md](../runbooks/monitor.md)) also has a by-hand reset.

## Maintainer steps

The deploy roles live in `infra/lib/cicd-stack.ts`, deployed by `infra/bootstrap/06-stage-ci.sh` (maintainers only), so this PR doesn't change them.

The dev deploy role (`jobdeputy-github-deploy`) already has what signing in needs:

- `cloudformation:DescribeStacks` on the tested stack.
- `cognito-idp:AdminInitiateAuth` on `userpool/*` (`TEST_USER_ACTIONS`).

It lacks reading the password. Until that is granted, the Deploy dev step skips with a notice (`JD_MONITOR_SKIP_ON_ACCESS_DENIED=1`) instead of failing. **#305 added this statement to `CicdStack`** (prod never skips, so its first deploy needs it); the maintainer's part is now only re-running `06-stage-ci.sh dev`, then removing the skip. The statement:

```ts
// #250 (decision 0029): the monitor checks read the monitor's password, and nothing else in SSM.
role.addToPolicy(
  new PolicyStatement({
    actions: ['ssm:GetParameter'],
    resources: [`arn:aws:ssm:${this.region}:${this.account}:parameter/jobdeputy/${tested}/monitor/*`],
  }),
);
```

As IAM JSON, for the dev account (`jobdeputy-dev-iad`):

```json
{
  "Effect": "Allow",
  "Action": "ssm:GetParameter",
  "Resource": "arn:aws:ssm:us-east-1:<dev account ID>:parameter/jobdeputy/jobdeputy-dev-iad/monitor/*"
}
```

Then:

1. Run `ALERT_EMAILS=... ./infra/bootstrap/06-stage-ci.sh dev` again.
2. Remove `JD_MONITOR_SKIP_ON_ACCESS_DENIED` from `.github/workflows/deploy-dev.yml`.

No `kms:Decrypt` is needed: the AWS managed key `aws/ssm` lets the account's principals decrypt through SSM.

For prod (#169), the same statement reaches prod's role through the same code. That role also needs `cognito-idp:AdminInitiateAuth` on the prod pool, and today has it on `userpool/*` through `TEST_USER_ACTIONS`. When #169 narrows that, keep `AdminInitiateAuth` on the prod pool for the monitor.

## Consequences

- One more Cognito monthly user per shared pool (inside the free 10,000).
- Each shared stack gains one app client, one group, one small Lambda with its provider (they run only on a deploy that changes the resource), and one free SecureString.
- The deploy role can read the password and sign in as the monitor, and with it read the monitor's own data, nothing else.
- Every API function's environment names the monitor's client. A new route function must go through `behindApi` in `cell-stack.ts` (the infra test fails otherwise).
- **An exception to "accounts are deleted only through `DELETE /me`"** in the other direction: the monitor is never deleted that way. It goes with its pool, or by an operator through `scripts/request-account-deletion.sh` (runbook). A deploy after that doesn't make it again until `MONITOR_REVISION` changes.
- Revisit when a token trigger (custom scopes) is worth its cost, or when #169 narrows the deploy roles.
