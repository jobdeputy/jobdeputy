# 0030: Release path: one build, dev, a soak, approval, prod, and rollback to the last good build

- **Status:** Accepted (amended 2026-12-06, #405: prod releases need no approval unless held, or after a failure in prod)
- **Date:** 2026-12-05
- **Task:** #169

## Context

Prod (`jobdeputy-prod-iad`, the web app at jobdeputy.com since [0032](0032-jobdeputy-com-is-prods-zone.md); app.jobdeputy.com at first) is approved to be created and deployed once this release path works end to end in dev (maintainer, 2026-12-05). Today Deploy dev synthesizes and deploys dev from `main`; nothing deploys prod.

The research on #169 (2026-11-29) set out the choices. Prod's own checks are already decided: the smoke checks (#250, layer 1) and the monitor account (0029). Prod has no account yet (#305 creates it), so everything has to be testable in dev first.

## Options considered

- **What prod runs**
  - **Build once and deploy that build (chosen).** One synth makes both stages' cloud assemblies, and each stage deploys its own with `cdk deploy --app`, so prod gets exactly the bundles and web files dev tested.
  - Synthesize again in the prod job. Simpler, but bundles are rebuilt from the same commit and could differ (a dependency's install script, a tool's version).
- **Soak**
  - **A job that waits in dev, then a gate on dev's alarms (chosen).** It runs in the dev environment, sleeps for the soak and then reads dev's alarms with dev's deploy role. Actions minutes are free for this public repository.
  - The prod environment's wait timer. It costs no runner time, but it runs before the prod job, where only prod's role is available, so nothing could check dev's alarms after the wait.
- **Canaries**
  - CloudWatch Synthetics. About $5 a month per canary at a 10-minute rate, money while idle, against 0005.
  - **Our own checks (chosen):** the smoke and monitor checks after every deploy, now; a scheduled check between deploys (an EventBridge Scheduler rule and a small Lambda) is a follow-up, before public launch.
- **Rollback**
  - **Redeploy the last good build (chosen):** the `released-<stage>` artifact kept by the last deploy that passed every check, deployed with the same action. It covers infra and code alike and takes as long as a deploy.
  - Lambda aliases with CodeDeploy traffic shifting. Faster for code alone, but every function and integration moves to an alias. Revisit if redeploying proves too slow.

## Decision

1. **One build.** Deploy dev's build job runs the unit tests, builds the web app and synthesizes dev's assembly and, once prod is set up, prod's, from one checkout. Both are run artifacts (30 days). No stage synthesizes again.
   - Prod's synth inputs are repository-level: the variable `JD_ACCOUNT_PROD_IAD` and the secret `JD_ALERT_EMAIL_PROD` (06-stage-ci.sh prod sets both). The build job can't read the prod environment's secrets without passing its approval. An account ID is not a secret.
   - Until `JD_ACCOUNT_PROD_IAD` is set, nothing about prod runs.
   - `JD_PROD_SIGN_IN_DOMAIN=off` synthesizes prod for its first deploy (0021, #305).
2. **Dev** deploys its assembly, then runs the checks after a deploy and the integration tests. Only then does it keep the build as `released-dev` (90 days).
3. **Release prod** (`release-prod.yml`) is its own workflow, started when Deploy dev passes on `main`, so a release soaking or waiting for prod never holds dev's concurrency group.
   - **Soak:** dev runs the build for `JD_SOAK_MINUTES` (default **60**; 0 to 240). It was 120 until 2026-12-05: dev has almost no traffic, so the second hour proved little.
   - **A release train (2026-12-05):** one soak at a time (the soak job's concurrency group `release-soak`). A newer build's release waits instead of cancelling the soak in progress, and GitHub keeps only the newest waiting one, which contains the others. Until then a newer deploy stopped the release in progress ("superseded"), so every merge restarted the clock and a busy day could ship nothing. The release in progress still ships when dev moved on to a newer build: that build contains it, so dev staying quiet speaks for both.
   - **Rolled back:** if a Rollback ran on dev during the soak, the release stops without failing (`scripts/release-rolled-back.sh`).
   - **Gate:** otherwise none of dev's alarms may be in ALARM, however old.
   - **Approval:** automatic since 2026-12-06 (#405, the maintainer's call): the prod environment has no required reviewer, so a release that passes the soak and dev's alarm gate deploys at once. Until then the maintainer approved each release.
   - **Hold (#405):** a release waits for a person at the **Hold for review** job (the `prod-hold` environment: the maintainer as required reviewer, no secrets) when releases are blocked: an open issue labeled `release-hold` (the pipeline page's Block releases / Unblock buttons; only collaborators can label it) or the repository variable `JD_PROD_HOLD`, or when the last release that reached prod failed there (a failed deploy, or a failed check and the automatic rollback). Approve deploys it; Reject blocks it. The next release that passes in prod ends the hold after a failure. `scripts/prod-hold.sh` decides, after the soak. Only the newest held release waits.
   - **Out of date (#405):** the prod job refuses to deploy when a newer good prod build exists, so a re-run of an old release can't put an old build back. Prod's group keeps one waiting run, so the newest build waits and older ones are cancelled.
   - **Prod:** deploys only prod's US cell and web stacks from the same Deploy dev run's assembly (`jobdeputy-prod-iad*`, `jobdeputy-prod-web*`; the assembly also holds `bom` and `lhr`, which 0017 leaves undeployed).
   - **After the deploy:** the smoke checks, the monitor checks (never skipped in prod), and **60 minutes** of watching prod's alarms. Only then is it kept as `released-prod`.
   - **Sessions:** the deploy role's sessions last an hour, so the job assumes it again before the checks, before the second half of the watch, and before a rollback.
4. **Checks after a deploy** (`.github/actions/post-deploy-checks`, the same for both stages and for a rollback): smoke (#250), monitor (0029), then the stack's alarms (`pnpm --filter @jobdeputy/smoke-tests alarms`).
   - No alarm of the stack's own (`<stack>-…`) may go into ALARM after the deploy started.
   - One already in ALARM before then is reported as a warning, not failed. Rolling back can't fix it, and failing on it would roll back the fix for it.
   - During a watch, up to two failed reads in a row (throttling, a blip) are looked at again.
5. **Rollback:**
   - **Automatic** in prod: if a check or an alarm fails after a successful deploy, the job redeploys the newest `released-prod` from an earlier run, checks it, and fails, saying so.
   - A failed deploy is rolled back by CloudFormation itself, so no rollback runs then.
   - **By hand:** the **Rollback** workflow, for dev or prod, deploys a named run's good build. There is no default: the newest good build is usually the one running. `scripts/last-good-release.sh <stage> --list` lists the candidates. After its checks pass, a rollback keeps its build as the newest `released-<stage>`, so the next automatic rollback returns to it, not to the build it took off.
   - **Only our builds:** a build counts as good only if its run is this repository's, on `main`, from Deploy dev, Release prod or Rollback. A fork's pull request can upload an artifact named `released-prod`.
   - It works only if every change stays backward compatible for one release: no attribute renamed or removed in the release that stops writing it (`docs/data-model.md`'s change log).
6. **Rights:** the deploy roles may read their own stack's alarms (`cloudwatch:DescribeAlarms`), nothing else new. The grant is on `alarm:*` in the stage's own account: IAM checks a list by name prefix against `alarm:*`, so `alarm:<stack>-*` was always denied (corrected 2026-12-05, after the first release gate failed).
   - Dev skips the alarm check with a notice until the maintainer redeploys dev's CI/CD stack (`06-stage-ci.sh dev`), as 0029's monitor check does.
   - Prod never skips.

## Why

- Building once makes the soak meaningful: what soaked in dev is what ships.
- A soak job in dev is the only way to look at dev's alarms after the wait. It costs no money (a public repository's runners are free), and a wait timer would have saved only runner time.
- The checks we already run after a deploy are the canary, at no cost. Synthetics would be the one thing in the stack that costs money while idle.
- Redeploying an artifact reuses the deploy path that runs every day, so the rollback is never the first time that code runs.

## Consequences

- Dev now exercises every piece of prod's path except the approval: build once, deploy from an artifact, the checks, the alarm gate (through Release prod with no soak), the kept build and the Rollback workflow (`stage: dev`).
- A release soaks for an hour, then, if dev's alarms are quiet, deploys prod (no approval since #405) unless releases are held or the last one failed in prod. Merges during a soak ship together in the next release, which soaks right after.
- **Maintainer steps:**
  - `06-stage-ci.sh dev` redeploys dev's CI/CD stack with the alarm read; then remove the dev skip from Deploy dev and Rollback.
  - When prod's account exists (#305), `06-stage-ci.sh prod` creates prod's CI/CD stack, the prod environment and the repository variable and secret that switch prod on.
- **Later:**
  - A scheduled check between deploys (before public launch).
  - Raise the soak to 24 hours once real traffic makes it prove something.
  - Revisit traffic shifting if a redeploy rollback is too slow.
