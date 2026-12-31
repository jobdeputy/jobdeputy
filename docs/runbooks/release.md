# Runbook: releases and rollback (#169)

How a build reaches prod is in [flows/release.md](../flows/release.md) (decision [0030](../decisions/0030-release-path-dev-soak-prod.md)). This page is what to do when a step stops.

## Releases need no approval, unless held (#405)

Since 2026-12-06 a release deploys prod on its own once the soak passed and dev's alarms are quiet. The job deploys, checks, and watches prod for 60 minutes, and rolls back by itself on a failure.

A release is **held** (waits at the *Hold for review* job for you) when:

- **You block releases:** on the [Release pipeline page](https://jobdeputy.github.io/jobdeputy/), **Block releases** opens a new issue labeled `release-hold`: say why and submit. Within a minute the page shows "Prod releases are blocked" at the top, and the Approval card of any change not yet past it reads **Blocked**, with the issue and an **Unblock** button. **Unblock** opens that issue: close it. (Only collaborators can add the label. The same works from the CLI, or with the repository variable `JD_PROD_HOLD`.) A release already past its soak isn't held: cancel its run.
- **The last release failed in prod** (a failed deploy, or a failed check or alarm and the automatic rollback). The next release waits for you; once one passes in prod, releases are automatic again.

To decide: Actions → **Release prod** → the run waiting at *Hold for review* → **Review deployments** → **prod-hold**. **Approve and deploy** ships it; **Reject** blocks it (the next merge's release is held again while the reason stands). Only the newest held release waits; a newer one cancels it.

- **Stop one release now:** cancel its Release prod run.

Only the newest release waits for its turn; an older one is cancelled when a newer one queues. That is expected.

## Browser tests failed on main (#622)

A pull request's browser tests run on three devices; `main` runs all seven ([testing.md](../testing.md#browser-tests-what-runs-where-622)). Unless they pass on `main`, the **Web** workflow's last job opens an issue titled **Browser tests failed on main (…)**, labeled `release-hold`. The issue says what happened: the tests failed, or did not pass for another reason (`cancelled`: a part ran out of its 30 minutes, or the run was stopped by hand; `skipped`: lint failed first, so no test ran). While it is open, every release waits at *Hold for review*, as for any block. Dev already has the build; prod does not.

1. Open the run the issue links. The failed part's log names the test and its device, most likely desktop Firefox, desktop Safari, the iPad or the Pixel. Its report and trace are in the run's `playwright-report-<part>` artifact.
2. **A real break:** fix it in a new PR; run that device locally first (`pnpm --filter @jobdeputy/web test:e2e --project=desktop-firefox`). When the PR merges and `main`'s browser tests pass, the issue closes by itself and the next release goes out.
3. **A broken runner or a stopped run** (browsers not installed, a cancelled part): **Re-run failed jobs** on that run. When it passes, the issue closes by itself. A part that ran out of time twice is a test that hangs on that device: treat it as a real break.
4. **A release held with "main's browser tests on this build have not ended after 30 minutes":** the release read the holds while that run was still going (runners busy, or a short soak). Wait for the run the message links, then approve the release if it passed, or reject it if it opened a hold. The wait is the repository variable `JD_WEB_WAIT_MINUTES` (default 30).
5. **To release anyway:** close the issue by hand. The next run on `main` that does not pass opens a new one.
6. **A release that reached *Hold for review* while the issue was open keeps waiting after it closes** (seen 2026-12-21: the issue closed 79 seconds after a release read it). Approve that release, or leave it: the next release carries the same changes, and an older run does not put its build back over a newer one.

A part that runs out of time is most often not the tests: until 2026-12-21 a slow Ubuntu mirror could keep a part 20 minutes in *Install the browsers' system libraries*. A mirror that stalls is now left at its first stall (#1097), and the packages are kept in the Actions cache (`scripts/playwright-deps.sh`), so that step downloads only what changed. The same step failed outright on 2026-12-21 when a package source GitHub preinstalls on its runners (`packages.microsoft.com`, which the browsers do not use) answered 403: since #648 the step leaves every source that is not Ubuntu's out before it starts.

The job touches only its own issue. A block you made yourself (the page's **Block releases**) stays until you close it. The **Looks as approved** job is not part of this: it fails on `main` when baselines are out of date, and holds nothing.

## Release prod failed

| Where | Meaning | Do |
|---|---|---|
| *Soak*: "JD_SOAK_MINUTES must be 0 to 240" | The repository variable is wrong | Fix the variable, then **Re-run all jobs** |
| *No rollback on dev since this build*: "Release stopped" (a notice, not a failure) | A Rollback ran on dev during the soak | Nothing: the next merge's release follows |
| *Dev's alarms (release gate)* | A dev alarm is in ALARM after the soak | Follow [alarms.md](alarms.md) for that alarm, fix forward on `main`; that merge's release starts again |
| *Deploy prod* (the CloudFormation deploy) | CloudFormation has already rolled the stack back | Read the stack's events; fix on `main` |
| *Checks after the deploy* or *Prod's alarms* + "rolled back to run N's build" | Prod failed a check or an alarm and is back on run N's build | Read the first `FAIL`; fix on `main`. Prod stays on N's build until the next release |
| A `WARN` "already in ALARM before this deploy started" | An alarm was firing before this release; the release didn't fail for it | Follow [alarms.md](alarms.md) for that alarm |
| "redeploying run N's build failed too" | Prod is on neither build cleanly | Read the rollback step's CloudFormation events; run **Rollback** by hand once the cause is clear |
| "no earlier good build to roll back to" | The first prod release failed its checks, or every good build is older than 90 days | Prod still runs the new build: fix forward, or run **Rollback** with a run ID you trust |
| *Checks after the rollback* | Even the last good build fails now | Likely outside the build (AWS, a quota, the budget stop, data): [alarms.md](alarms.md) |

## Rolling back by hand

Actions → **Rollback** → *Run workflow*:

- **stage:** `prod` (or `dev`). It starts at once: no approval.
- **run:** the run whose build to go back to. List the candidates, newest first, with `GH_TOKEN=$(gh auth token) scripts/last-good-release.sh prod --list` (run ID, when, commit). The first line is usually the build running now; pick the one before the change you're undoing.

It refuses a run that holds no good build of this repository. Then it deploys that build with no new synth, runs the smoke and monitor checks and one look at the alarms, and keeps it as the newest good build.

**Only safe across backward-compatible releases:** if the newer release stopped writing an attribute the older code still reads, rolling back breaks it. Check `docs/data-model.md`'s change log between the two builds first. A rollback past #392 or #451 can also switch the shared catalog off: see [catalog.md, After a rollback](catalog.md#after-a-rollback-392).

## Withdrawing a published script

A release keeps the earlier releases' files under the site's `assets/`, for the tabs still open on them. When one must no longer be public (a value built in by mistake, say), releasing the fix isn't enough: the old file still answers. **Change (rotate) anything secret first:** it has been public, and browsers may keep their copy for a year.

1. Release the fix, and check the live page no longer asks for the old file.
2. Delete that one file from the site's bucket (the `Site` bucket of the `jobdeputy-<stage>-web` stack), then clear CloudFront's copy (`DistributionId` is in the stack's outputs):

   ```sh
   aws s3 rm "s3://<site bucket>/assets/<file>" --profile <profile>
   aws cloudfront create-invalidation --distribution-id <DistributionId> --paths "/assets/<file>" --profile <profile>
   ```

3. `curl -sI https://<site>/assets/<file>` now answers 404.

Rolling back to a build that has the file publishes it again.

## Features off in prod

`STAGES` in `infra/config/stages.ts` says which stage has which feature. To turn one on or off, change its value in a pull request; it takes effect with the next release (hold or roll back as above).

| Switch | Dev | Prod | On in prod when |
|---|---|---|---|
| `chat`: the in-app chat ([flow](../flows/chat.md#the-switch), #857) and interview practice with it ([flow](../flows/practice.md), #1213) | on | off | their privacy and Help wording is merged, each has been tried on dev with a real key, and the maintainer says yes |
| `interviewPacket`: `get_interview_packet`, the practice interview's tool ([flow](../flows/mcp.md#a-practice-interview-157), #157) | on | off | the maintainer has approved the tool's description, its line in the instructions and its rules |
| `applicationNotes`: a private note on each application ([flow](../flows/applications.md#applications), #1021) | on | off | the maintainer has approved the privacy policy's sentence, and it is on the policy page |
| `putAside`: putting a job aside, *Not for me* ([flow](../flows/applications.md#putting-a-job-aside-1037), #1037) | on | off | the maintainer has approved the privacy policy's two lines (what is collected, how long it is kept), and they are on the policy page |

## Maintainer steps (once)

1. **Dev's alarm and monitor reads:** `ALERT_EMAILS=… infra/bootstrap/06-stage-ci.sh dev` redeploys dev's CI/CD stack (`cloudwatch:DescribeAlarms` on the account's alarms, read only; #305: `ssm:GetParameter` on its monitor's password). Then remove `skip-on-access-denied: '1'` from Deploy dev and Rollback, and the dev skip from Release prod's gate.
2. **Prod (#305):** the whole order is in [prod-launch.md](prod-launch.md). Its `06-stage-ci.sh prod` sets:
   - the prod environment: deploys from `main` only, no required reviewer (#405);
   - the prod-hold environment: you approve a held release (#405);
   - `JD_ACCOUNT_PROD_IAD`, which switches prod's synth and release on;
   - `JD_ALERT_EMAIL_PROD`.

   For the first deploy, set the repository variable `JD_PROD_SIGN_IN_DOMAIN=off`, then delete it after (0021).
