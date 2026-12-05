# Runbook: releases and rollback (#169)

How a build reaches prod is in [flows/release.md](../flows/release.md) (decision [0030](../decisions/0030-release-path-dev-soak-prod.md)). This page is what to do when a step stops.

## Approving a release

1. Actions → **Release prod** → the run waiting at *Deploy prod-iad* → **Review deployments**.
2. Before approving, check the soak job passed (dev's alarms were quiet) and nothing urgent is open on dev.
3. Approve. The job deploys, checks, and watches prod for 60 minutes. Keep an eye on it the first time.

Only the newest release waits; an older one is cancelled when a newer one queues. That is expected.

## Release prod failed

| Where | Meaning | Do |
|---|---|---|
| *Soak*: "JD_SOAK_MINUTES must be 0 to 240" | The repository variable is wrong | Fix the variable, then **Re-run all jobs** |
| *Dev's alarms (release gate)* | A dev alarm is in ALARM after the soak | Follow [alarms.md](alarms.md) for that alarm, fix forward on `main`; that merge's release starts again |
| *Deploy prod* (the CloudFormation deploy) | CloudFormation has already rolled the stack back | Read the stack's events; fix on `main` |
| *Checks after the deploy* + "rolled back to run N's build" | Prod failed a check or an alarm and is back on run N's build | Read the first `FAIL`; fix on `main`. Prod stays on N's build until the next approved release |
| "no earlier good build to roll back to" | The first prod release failed its checks, or every good build is older than 90 days | Prod still runs the new build: fix forward, or run **Rollback** with a run ID you trust |
| *Checks after the rollback* | Even the last good build fails now | Likely outside the build (AWS, a quota, the budget stop, data): [alarms.md](alarms.md) |

## Rolling back by hand

Actions → **Rollback** → *Run workflow*:

- **stage:** `prod` (or `dev`). A prod rollback waits for the prod approval too.
- **run:** leave empty for the newest good build, or give a run ID (from a Deploy dev or Release prod run that kept a `released-<stage>` artifact).

It deploys that build with no new synth, then runs the smoke and monitor checks and one look at the alarms.

**Only safe across backward-compatible releases:** if the newer release stopped writing an attribute the older code still reads, rolling back breaks it. Check `docs/data-model.md`'s change log between the two builds first.

## Maintainer steps (once)

1. **Dev's alarm read:** `ALERT_EMAILS=… infra/bootstrap/06-stage-ci.sh dev` redeploys dev's CI/CD stack (`cloudwatch:DescribeAlarms` on its own alarms). Then remove `skip-on-access-denied: '1'` from Deploy dev and Rollback, and the dev skip from Release prod's gate.
2. **Prod (#305):** after prod's account exists, `06-stage-ci.sh prod` sets:
   - the prod environment's approval (you);
   - `JD_ACCOUNT_PROD_IAD`, which switches prod's synth and release on;
   - `JD_ALERT_EMAIL_PROD`.

   For the first deploy, set the repository variable `JD_PROD_SIGN_IN_DOMAIN=off`, then delete it after (0021).
