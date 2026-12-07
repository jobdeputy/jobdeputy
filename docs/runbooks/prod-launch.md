# Runbook: prod's account and first deploy (#305)

How `jobdeputy-prod-iad` is created and first deployed, serving the web app at **jobdeputy.com** (app.jobdeputy.com, its first address, and www redirect to it: [0032](../decisions/0032-jobdeputy-com-is-prods-zone.md)). Prod has one account, in `us-east-1`, for every country ([0017](../decisions/0017-one-prod-region-for-all-countries.md)). It ships through the release path ([0030](../decisions/0030-release-path-dev-soak-prod.md), [flows/release.md](../flows/release.md)).

**Only the maintainer runs these steps.** They need the management account, the new account's admin and a repository admin's `gh`. Agents never run them. Run them in this order, from the repository root, on an up-to-date `main`. Steps 1 and 2 use the `jobdeputy-mgmt` profile by default.

Before you start:

- [ ] The PR for #305 is merged, and the last **Deploy dev** on `main` passed.
- [ ] Logged in: `aws sso login --profile jobdeputy-mgmt`, and `gh auth status` as a repository admin.
- [ ] Dev's deploy role has its #169 and #305 reads: `ALERT_EMAILS=… infra/bootstrap/06-stage-ci.sh dev` re-run after this PR merged ([release.md](release.md), one-time step 1). Without it, once prod is switched on, Release prod stops at the dev alarm gate (AccessDenied) after the soak, and nothing reaches prod.
- [ ] A new email address for the prod account's root user. It must be one no AWS account uses yet; a plus address works (`you+jobdeputy-prod@…`). No one signs in with it: root access is centrally managed.

## 1. Create the account (management account)

```sh
PROD_IAD_EMAIL=you+jobdeputy-prod@example.com ADMIN_USERNAME=<your Identity Center user> \
  infra/bootstrap/01-organization.sh
```

This creates `jobdeputy-prod-iad` in `Workloads/Prod` and gives you `AdministratorAccess` on it. It keeps `jobdeputy-dev-iad` as it is. Note the account ID it prints.

If it stops part-way (Ctrl-C, a network error), run it again. It keeps the account and moves it into `Workloads/Prod` if it isn't there yet. If the creation is still under way, it says so; wait a few minutes and run it again.

## 2. Guardrails (management account)

```sh
infra/bootstrap/02-guardrails.sh
```

This attaches the `us-east-1` Region lock to the new account. The cost guardrails and the budget stop are on `Workloads`, so prod is under them already.

`03-budget.sh` needs no new run. The $20 budget is the organization's, and its automatic stop attaches to `Workloads`, prod included.

> **Before real users:** the stop that protects dev also stops prod at $20 a month ([0005](../decisions/0005-pre-launch-cost-guardrails.md) is pre-launch). Decide prod's budget before you announce it (follow-up, not part of #305).

## 3. A profile for the new account

```sh
aws configure sso --profile jobdeputy-prod-iad
#   SSO start URL and Region: as for jobdeputy-dev-iad
#   account: the ID from step 1, role: AdministratorAccess, Region: us-east-1, output: json
aws sso login --profile jobdeputy-prod-iad
```

The stage scripts find the account by this name (`jobdeputy-<stage>-<cell>`).

## 4. CDK bootstrap (prod account)

```sh
(cd infra && pnpm exec cdk bootstrap "aws://<prod account ID>/us-east-1" --profile jobdeputy-prod-iad)
```

This happens once per account and Region. The deploy role uses the bootstrap's roles and its assets bucket.

Two account limits to check now, in the prod account's console (Service Quotas, `us-east-1`):

- **Lambda concurrent executions.** A new account can start at 10. Prod's MCP routes take requests without a token (the MCP server checks its own tokens), so a flood could use all 10 and every function would return 503 ([security.md](../security.md), #168). Request 1,000; it's free. At 1,000, the MCP routes' own limits hold the MCP function to at most 323 runs at once (#209), so it needs no reserved concurrency. If it is still 10 at the first release, the checks after the deploy can fail.
- **CloudFront.** A brand-new account is sometimes refused CloudFront until AWS verifies it ("Your account must be verified before you can add new CloudFront resources"). If the first deploy fails on `jobdeputy-prod-web` with that message, open an AWS Support case (Account and billing, free), then release again.

### Agents' access: read-only (prod account)

```sh
infra/bootstrap/08-agent-readonly.sh prod
```

This creates the role `jobdeputy-prod-agent-readonly`. Agents (Claude sessions) get **only** this role in prod, never admin or PowerUser:

- AWS `ReadOnlyAccess`, with a deny on reading users' data and secrets: objects, table items, queue messages, SSM parameters, secrets, KMS decrypt, Cognito user lists, and the identity provider's Google secret.
- Only the dev account's agent user (`claude-cloud-dev`) can assume it.
- Re-running the script removes anything else attached to the role.

On the Mac, the script prints the profile to add. It uses the same base key as `jobdeputy-dev` and needs no new key. A cloud session holds the same key (through its SigV4 secret), so it may reach this role too. That's still read-only, but it is untested whether the proxy passes the role's credentials through.

## 5. Sign-in domain off for the first deploy (repository variable)

```sh
gh variable set JD_PROD_SIGN_IN_DOMAIN -R jobdeputy/jobdeputy --body off
```

Cognito refuses managed login's own address (`auth.jobdeputy.com`) until `jobdeputy.com` resolves, which needs the release that serves it (step 6b) ([0021](../decisions/0021-one-sign-in-through-managed-login.md)). Deploy dev passes the variable to prod's synth. Set it **before step 7**, which switches prod on.

## 6. The web address (prod account and management account)

```sh
infra/bootstrap/07-stage-web.sh prod
```

This deploys the `app.jobdeputy.com` zone (`jobdeputy-prod-web-dns`) into the prod account and delegates it from `jobdeputy.com` (`05-delegate-web-zone.sh`). It must come before the first deploy: the site's certificate validates only once the delegation exists. (Done 2026-12-05. Since decision 0032 the site is jobdeputy.com and app.jobdeputy.com redirects to it; `07` now refuses `prod`, whose site zone moves instead: step 6b.)

## 6b. Move the jobdeputy.com zone into prod (management account and prod account)

Decision [0032](../decisions/0032-jobdeputy-com-is-prods-zone.md): the site is jobdeputy.com, so its zone moves into the prod account.

```sh
infra/bootstrap/10-move-apex-zone.sh            # the new zone, the records copied and checked
MOVE=1 infra/bootstrap/10-move-apex-zone.sh     # then point the domain's registration at it
BRIDGE=1 infra/bootstrap/10-move-apex-zone.sh   # and the site's records in the old zone too
dig +short NS jobdeputy.com @a.gtld-servers.net # the new name servers: the switch is out
dig +short NS jobdeputy.com @8.8.8.8            # and resolvers follow (minutes to 2 days)
```

Mail keeps working throughout: both zones hold the same records. **Run the bridge before the release that serves jobdeputy.com.** A resolver that still holds the old name servers (up to 2 days) asks the old zone, which otherwise has no record for the site. The first such release, on 2026-12-05, failed its checks from GitHub's runners for exactly that reason and rolled back to app.jobdeputy.com. Check it once: send to support@ and see it arrive. **Merge the change that serves jobdeputy.com only after both `dig`s show the new name servers** (releases deploy without approval since #405). Its certificate checks names in the new zone. Two days later, delete the old zone in the management account (Route 53 → `jobdeputy.com`: delete its records except NS and SOA, then the zone).

## 7. Connect prod to GitHub Actions (prod account and GitHub)

```sh
ALERT_EMAILS=you@example.com infra/bootstrap/06-stage-ci.sh prod
```

This step:

- Deploys `jobdeputy-cicd-prod-iad`, prod's deploy role. It may deploy prod's stacks, read its outputs and alarms, read the monitor's password and sign in as the monitor ([0029](../decisions/0029-monitor-account-after-each-deploy.md)). Unlike dev's, it can't create, reset or delete users, or send to the queues: prod runs no integration tests.
- Creates the GitHub environment **prod**: deploys from `main` only, with no required reviewer (#405: a release deploys once the soak and dev's alarm gate pass), and **prod-hold**, where you approve a held release ([release.md](release.md)).
- Sets the repository variable `JD_ACCOUNT_PROD_IAD` and the secret `JD_ALERT_EMAIL_PROD`. **This switches prod on:** from the next Deploy dev, the build makes prod's assembly too, and Release prod runs after the soak.

Optional, for the first release only: `gh variable set JD_SOAK_MINUTES --body 0` skips the 1-hour soak. Delete it afterwards.

## 8. The first deploy (GitHub)

1. Actions → **Deploy dev** → **Run workflow** on `main`, or merge anything. It builds dev's and prod's assemblies once, then deploys and checks dev.
2. When it passes, **Release prod** starts: the soak, then the dev alarm gate, then **Deploy prod-iad**.
3. It deploys (no approval since #405; before that: the run → **Review deployments** → **prod** → **Approve and deploy**). It deploys `jobdeputy-prod-iad`, its keys stack and the web stacks (never `bom` or `lhr`). Then it runs:
   - the smoke checks (#250);
   - the monitor sign-in (0029);
   - 60 minutes of watching prod's alarms.
4. If a check fails, there is no earlier good build to roll back to. The run says so, and prod keeps this build. Nobody uses prod yet: fix forward on `main` and release again ([runbooks/release.md](release.md)).

**Done when:**

- `https://jobdeputy.com` serves the app, and `https://app.jobdeputy.com` redirects to it (after step 6b's release);
- the smoke checks pass;
- the monitor step says it signed in;
- the run kept a `released-prod` artifact.

## 9. Turn managed login's address on (second release)

```sh
gh variable delete JD_PROD_SIGN_IN_DOMAIN -R jobdeputy/jobdeputy
gh variable delete JD_SOAK_MINUTES -R jobdeputy/jobdeputy   # if you set it in step 7
```

Then run **Deploy dev** again; its release follows on its own. Prod's sign-in page moves to `auth.jobdeputy.com`, shared by the web app and the extension.

Check it yourself: put your address on the invite list first (step 10: prod refuses every sign-up until then), then open jobdeputy.com, sign up with that address, and sign in. That is one Cognito monthly user, inside the free tier.

## 10. Invite list: prod is a closed private beta (#321)

Prod's sign-up is invite-only until the maintainer opens it. With no list, **no one** can create an account. Invite yourself first, then make yourself an admin, then invite others from the app:

```sh
scripts/sign-up-invites.sh jobdeputy-prod-iad --profile jobdeputy-prod-iad   # your address
# sign up at jobdeputy.com, then:
scripts/make-admin.sh jobdeputy-prod-iad you@example.com --profile jobdeputy-prod-iad
APP_PROFILES="jobdeputy-prod-iad" infra/bootstrap/09-invite-sender.sh        # invites by email (#324)
```

Sign out and in again: the **Admin** page lists the invites and sends new ones from `admin@jobdeputy.com`. The prod account's SES needs production access before an invite reaches an address it hasn't verified (its SES console → Request production access). `sign-up-invites.sh` replaces the whole list. An invite covers the admin's own cell only (each cell keeps its own list; only `iad` exists), and only `iad` can email invites (the SES identity is in us-east-1). The list holds about 150 addresses (a standard parameter's 4 KB); past that the page says it's full. It applies at once, with no deploy. Each cell has its own list, in its own Region (only `iad` exists today). Taking an address off stops new accounts, and that person's first Google sign-in to an account they already have (their password still works). To open sign-up to everyone, a reviewed PR sets `inviteOnly` to false in `infra/lib/cell-stack.ts`; until then, no directory listing (#244, #307) and no announcement.

## Who runs what

| Step | Who | Where |
|---|---|---|
| 1 to 4 (with `08`), 6, 6b | maintainer | management account, then the new prod account (AWS profiles) |
| 5, 7 to 10 | maintainer | GitHub (repository admin) and the prod account |
| Code: the prod address, the account script, the deploy roles' rights (#305), the release path (#169) | agents | pull requests |

## Later (not #305)

- **Google sign-in in prod:** the Google OAuth client for `auth.jobdeputy.com`, then `scripts/google-sign-in.sh` for `jobdeputy-prod-iad`, then `googleSignIn: true` in `WEB_SITES.prod` ([0025](../decisions/0025-google-sign-in-secret-in-ssm.md)).
- **Assistants on prod:** every platform connects to prod (#306), then the directory listings (#244, #307).
- **Prod's budget**, before real users (step 2).
