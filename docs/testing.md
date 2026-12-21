# Testing

Five layers, each with one job. A case is tested at the **lowest layer that can prove it**.

| Layer | Where | Runs | Covers | Aim |
|---|---|---|---|---|
| **Unit** | `*/test/*.test.ts` | Every PR (`pnpm verify`), no AWS | Every branch of the logic: valid and invalid input, each error path, retries, timeouts, duplicates, limits. Dependencies are faked. | **As thorough as possible.** Fast (seconds) and deterministic. |
| **Infrastructure** | `infra/test/` | Every PR, no AWS | The synthesized CloudFormation: Region and cost guards, auth on every route, queue and retry settings, filters, alarms. | Every setting a decision record depends on. |
| **Browser** | `apps/web/e2e/` | Every PR that changes the web app, on three of the seven devices; every merge to `main` that changes it, on all seven ([below](#browser-tests-what-runs-where-622)). Workflow **Web**, jobs **Browser tests (1/8)** to **(8/8)** on a PR and **(1/16)** to **(16/16)** on `main`: the suite in parts side by side, started only once its **Lint and format first** job passes; on a PR whose previous run failed, the job **Last run's failures first** reruns just those tests before them and, if they still fail, skips the parts, so a fix that did not work shows in minutes (when they pass, the whole suite still runs); the required check **Web checks passed** waits for them, for the job **Looks as approved** (when the PR brings screenshots) and for the posted screenshots, and passes by itself when a PR leaves the web app alone. No AWS | The built web app in real Chromium, Firefox, and WebKit on seven devices (desktop, tablet, phones down to 320px): what users see and can do, layout fits the screen, accessibility (axe, WCAG 2.2 AA), keyboard use. | Every screen on every device. Logic stays in unit tests. |
| **Integration** | `tests/integration/` | Against a deployed stack (see below) | Only what needs real AWS: wiring between services, IAM permissions, event flow, retries and dead-lettering end to end, and the deployed contract. | **Balanced: few, meaningful, and never flaky.** |
| **Smoke** | `tests/smoke/` | After every deploy (Deploy dev, Release prod, Rollback), and by hand against any site | A deployed stage as a visitor sees it: page and security headers, config, API, MCP metadata, managed login ([below](#smoke-checks-250)). GETs only, no credentials. | Fast (seconds); a broken deploy fails before the integration tests. |
| **Monitor** | `tests/smoke/` (`monitor`) | After every deploy (Deploy dev, Release prod, Rollback) | The monitor account signs in and reads its own data ([below](#monitor-checks-250-layer-2)). Reads only, the deploy role's credentials. | Seconds; the only signed-in check prod gets. |

## What belongs in integration tests

Per feature, usually:

- **One happy path** through the deployed flow.
- **One failure path** that proves failures end in a clear state (and dead-letter where relevant).
- **Security wiring** that only AWS enforces (for example, an unsigned or unauthenticated request is rejected).
- **Cross-service behaviour** a unit test fakes (for example, duplicate delivery through the real queue).

**Not** in integration tests: input-validation permutations, error-message wording, or business-rule edge cases. Those are unit tests. If a new integration test only repeats a unit test through HTTP, remove it.

Crawl tests fetch only the stack's own **dev-only test site** (`GET /test-site/{page}` on a separate small API, output `TestSiteUrl`; no token, never deployed to prod, watched by no alarm, so its deliberate 503 page never pages anyone), never someone else's site, so they do not depend on or burden anyone else. They poll one list call for all their crawls, to stay well within the dev API's throttle.

**Concurrency** (`concurrency.test.ts`): only real DynamoDB shows transaction conflicts, so requests sent at the same moment (parallel crawl submits, the same page twice, a double-clicked save, two first uploads, two default switches, creates at the role and résumé caps) are tested on the deployed stack. None may return a 5xx, and every cap and "exactly one" rule must hold.

## Browser tests: what runs where (#622)

The browser tests were 75% of all CI time, and one run held 16 of the organisation's 20 job places. Most of what they catch shows on any device, so a pull request runs fewer devices and `main` runs them all ([0012](decisions/0012-web-ui-styling-and-testing.md), amended). The devices are in `apps/web/e2e/devices.ts`.

| Where | Devices | Parts |
|---|---|---|
| A pull request (`E2E_DEVICES=pr`, `pnpm --filter @jobdeputy/web test:e2e:pr`) | Every test on **desktop Chrome**, the **iPhone** and the **320px phone**: a desktop on Chromium, a phone on WebKit (the only engine an iPhone has), and the narrowest screen. On the **iPad**, only the screenshot proof and the look comparisons, so the PR's comment still shows phone, tablet and desktop. | 8 |
| `main`, after each merge that changes the web app (`pnpm --filter @jobdeputy/web test:e2e`) | Every test on all seven: those four, and desktop Firefox, desktop Safari and the Pixel. | 16 |

- **Unless `main`'s browser tests pass, the release to prod is held.** The Web workflow's last job (`scripts/web-release-hold.mjs`) opens an issue labeled `release-hold`, which makes Release prod wait for a person, and closes it when a later run on `main` passes. A failure holds, and so does a part that ran out of time, a run stopped by hand, and tests that never ran because lint failed. Release prod waits for a run still going on a commit in its build (up to 30 minutes, `JD_WEB_WAIT_MINUTES`) before it reads the holds. What to do: [the release runbook](runbooks/release.md#browser-tests-failed-on-main-622). Dev still gets the build.
- **The look comparisons are a job of their own** (**Looks as approved**: `e2e/visual.spec.ts`, three screens on a desktop, a tablet and a phone). On a PR they run only when it brings screenshots, and then they gate it. On `main` they fail whenever a look changed and its baselines were not made again: a reminder to run **Update screenshot baselines**, which holds no release.
- **The parts are dealt the tests one by one** (`scripts/browser-test-part.mjs`: every 8th test of Playwright's own list, not `--shard`). The screenshot proof is 85% of the suite's time and its tests come in a row, so parts of tests in a row took from 85 to 613 seconds; dealt out, each part gets its share of the slow ones.
- **The test build's server work passes on the page's clock, not the wall's** (`serverWork` in `apps/web/e2e/checks.ts`). The test build's server (`apps/web/src/lib/api/fake.ts`) takes seconds over a résumé's check, a link's reading and a tailoring, as the real one does, and the screens ask about it every 2 s. Almost every screen's walk starts with those waits (a set-up alone waited 6 s of its 10 for the résumé), and the screens that walk were 92% of the suite's time. Where a test installs the page's clock (`showScreen` does) and says so with `hasOwnClock`, `serverWork` moves that clock on in 250 ms steps until what it waits for is on screen, so every timer still fires in its order and the screen passes through the same states. Each step gives the page 25 ms of real time first, so the page's clock runs at most ten times the wall's and work that takes real time (a file read, a part of the app loaded late) is not left behind, past the app's own limits. The result: the same screenshots, in about a third of the time (the PR's set on one machine: 15.8 minutes before, 5.8 after). In a walk, wait for the server's work with `serverWork(page, locator)`, not `locator.waitFor({ timeout })`. It is for a state that stays (the work's end, or one the test build holds): a stage on the way (a résumé still being checked) keeps the plain wait, and a unit test counts those (`apps/web/test/e2e-devices.test.ts`).
- **Before pushing a change to the web app,** run `test:e2e:pr`: it is what CI will run. Run one more device with `test:e2e --project=desktop-firefox` when the change is about that browser.

## Smoke checks (#250)

`tests/smoke/` checks a deployed stage the way any visitor could: GET requests only, no sign-in, no credentials, no AI, no writes. Its only input is the site's address; everything else comes from the site's `/config.json`, so the same command checks any stage. Each check prints one line; any failure exits 1, and a missing or non-https `JD_SITE_URL` exits 2 before any request:

1. **The site's page:** `GET /` gives 200 `text/html` with the security headers CloudFront's response-headers policy sets (`infra/lib/web-stack.ts`): HSTS of at least a year with `includeSubDomains`, CSP, `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, COOP and CORP, and not S3's `Server: AmazonS3` (CloudFront then sends its own `Server: CloudFront`, which a response-headers policy can't remove, so that one is allowed).
2. **`http://` redirects** to `https://` on the same host.
3. **The config:** `/config.json` is JSON with `apiUrl`, `userPoolId` and `userPoolClientId`.
4. **A script asset:** the first `<script src>` the page names gives 200 with a JavaScript content-type (the site answers a missing file with `index.html` and a 200, so the type is what proves it).
5. **The API is up:** `GET {apiUrl}/me` with no token gives 401 (the API answers and its authorizer refuses).
6. **MCP metadata** (when the config has `mcp`): the protected-resource metadata (`/.well-known/oauth-protected-resource/mcp` on the API) gives 200 JSON whose `resource` is the MCP server's URL.
7. **Managed login** (when the config has `authDomain`): the web client's authorize request (code flow, back to `<site>/auth/callback`) gives 200, or a redirect to the login page on the same host that then gives 200; never a 400 or Cognito's error page. Loading it signs no one in, so it counts no monthly user.
8. **Client documents** (#582, when the config lists `mcp.clientDocuments`): followed as Claude follows it. The MCP metadata's first authorization server is the pool, and the pool's OpenID discovery must list `client_id_metadata_document_supported: true`. Then managed login is asked for each document the config lists, as a client ID. A failure rolls prod back, so it fails only for what a release of ours can break and a rollback mends:
   - **Fails** when the pool takes no client document at all though the config lists some (a pool says it does about a second after its first policy is made), or when the metadata, the discovery or the login host doesn't answer. Each is asked 3 times, 3 seconds apart, before it is believed: one slow answer fails no release.
   - **Passes, with `NOT CHECKED` in its line**, for what is someone else's to keep or can't be told from outside:
     - A document managed login refuses after 3 tries. Cognito says `invalid_request` both when no policy admits it and when it can't read an admitted one at its publisher (Anthropic, Microsoft), so the two can't be told apart; and the deploy made the policies or would have failed itself.
     - `none` or `S256` missing from discovery, which are Cognito's own to say.
   - A document refused with `redirect_mismatch` counts as leading to sign-in: Cognito says that only after it read the document through a policy, so only the return address the check asked with was not the document's.
   - It asks for the stage's own list, not the code's: after a rollback, newer checks run against an older build.

Run it: `JD_SITE_URL=https://dev.jobdeputy.com pnpm --filter @jobdeputy/smoke-tests smoke`. **Deploy dev** runs it after every deploy, before the integration tests. Release prod runs it after each prod deploy, and Rollback after each rollback (#169, [flows/release.md](flows/release.md)). Each check is unit-tested against a fake `fetch` (`tests/smoke/test/`, part of `pnpm verify`).

**Client documents, on dev** (`tests/integration/src/client-documents.test.ts`, #582), in two parts by who can break it. What is ours runs on every stack that admits documents, so in Deploy dev too: the pool takes client documents, the stack admits the documents the code names (#586: and, where the API has a domain of our own, Codex's document for that stack's server, which the test works out from the server's address by itself, as Codex does), and managed login starts no sign-in for any other (a document no policy admits is refused without being read; how Cognito words the refusal is pinned in Nightly). What the documents' publishers and Cognito keep runs in Nightly only (`JD_NIGHTLY=1`): each document leads to sign-in at the address it returns to, a loopback return passes on any port, any other return address is refused, and discovery lists `none` and `S256`. A change or an outage at Anthropic, Microsoft or OpenAI is then in Nightly's email within a day, and stops no release. Zed's document is asked for on every run and must be refused (0023: held out).

## Monitor checks (#250, layer 2)

The monitor account signs in and reads its own data on a deployed stack ([0029](decisions/0029-monitor-account-after-each-deploy.md)). Each shared stack (every prod cell, and `jobdeputy-dev-iad`; never a PR or personal stack) makes the account at deploy time:

- Its address is `monitor@jobdeputy.com`, and it is in the `monitor` group.
- Its random password is in an SSM SecureString.
- It has its own app client, which signs in only through the admin flow. That flow needs AWS credentials (the stage's deploy role), so the password alone signs in nowhere.
- The API takes its tokens only for the monitor, and only on its five read routes.

`pnpm --filter @jobdeputy/smoke-tests monitor` with `JD_STACK` (and AWS credentials) runs, one line each; any failure exits 1, and a missing `JD_STACK` exits 2:

1. **Stack outputs:** `ApiUrl`, `UserPoolId`, `MonitorClientId`, `MonitorPasswordParameter` (a stack without them has no monitor).
2. **The password,** read from the SecureString (decrypted, never printed).
3. **Sign-in** through the monitor's client (`ADMIN_USER_PASSWORD_AUTH`); the token must be the monitor's (its client and group).
4. **The reads:** `GET /me` (its own `userId`, `monitor@jobdeputy.com`, a home cell), `/me/profile`, `/me/jobs`, `/me/crawl-settings` and `/me/ai-settings`, each 200 with the fields the app reads.
5. **The refusals:** `DELETE /me` gives 403 `monitor-account`, sent without its confirmation, so even a broken guard deletes nothing. `GET /me/documents`, off its list, gives 401.

No AI, no crawl (layer 3, after launch), no write. **Deploy dev** runs it after the smoke checks, before the integration tests; a failure fails the job. Until the maintainer lets the deploy role read the password (0029, "Maintainer steps"), the step sets `JD_MONITOR_SKIP_ON_ACCESS_DENIED=1`: an access-denied read or sign-in then skips the run with a notice on the workflow's summary instead of failing. Any other error still fails.

**Prod:** #169's pipeline runs the same command after each prod deploy, with `JD_STACK=jobdeputy-prod-iad` and the prod deploy role, never with the skip; a failure blocks or rolls back the release. Each check is unit-tested against a fake AWS and a fake API (`tests/smoke/test/monitor.test.ts`). If it fails, see the [monitor runbook](runbooks/monitor.md).

## Rules against flaky tests

1. **Never sleep for a fixed time.** Poll for an observable fact (a status, a counter) with `waitFor`.
2. **Generous timeouts.** A new stack's Pipe can take minutes to start. Timeouts are minutes, not seconds; a passing test finishes as soon as the fact is true, so the buffer costs nothing.
3. **Each test file starts from brand-new accounts** and never depends on another file or on leftover data. Three files run at the same time against the one stack (#622), so a file works only on its own accounts' data, or on records it makes under keys of its own and removes; it never changes a setting of the whole stack, and never asserts on what the whole stack holds (a queue's length, a table's count). A file that calls `POST /mcp` starts with `oneAtATime('mcp-route')` (`src/one-at-a-time.ts`): that route has one small request limit for the whole stack, which `grants.test.ts` fills on purpose, so those files take turns (a unit test fails a file that calls it without). The tests sign in as fixed accounts whose data is wiped before every file (below); a file that runs several scenarios on one account wipes it again between them. Within a file, each test creates its own data (new IDs).
4. **Clean up what you read from shared queues** (for example, delete the dead-letter message you found).
5. **A flaky test is a bug.** Fix it or delete it in the next PR; never retry a whole suite to make it pass. CI does try a failed browser or integration test once more (#622): one flaky test cost everyone who met it a 20-minute run. An integration test whose wait ran out ("Timed out after …") gets no second try: it already took minutes, and a broken PR fails many of them (`RETRY` in `tests/integration/src/flaky-reporter.ts`). That second try is not a pass for the test. Each test that needed it is warned about on the run and listed in its summary under **Flaky tests** (`apps/web/e2e/flaky-reporter.ts`, `tests/integration/src/flaky-reporter.ts`), and a browser run keeps the failed try's report and trace. Whoever sees one opens its fix. Unit tests and local runs get no second try. **A CI run stops early only on a broken change** (#622): a browser part after 10 failed tests (`MAX_FAILURES`), the integration suite after about 5 (`BAIL`). Never at the first: every push runs everything again, so one run should show every test a change breaks. Measured over 9 days, stopping at the first failure would have saved 2 to 3% of the browser tests' time, and hidden other failures in 3 of 10 failed runs.
6. **Size a unit test's limit to its work under load.** `pnpm verify` runs every package's tests at once, so a test doing real work (real renders, a PDF read back) can run tens of times slower than alone. Give it its own limit with the reason (#144); never raise it to hide a test that waits for something that doesn't come.
7. **A test that code is not slow on hostile text measures growth, not milliseconds** (#517): the CPU time of one long input against the same length read in short ones (`growth` in `packages/catalog/test/scaling.ts`). A loaded machine breaks a limit in milliseconds, and a fast one hides a quadratic pattern.
8. **Integration calls wait out API Gateway's throttle** (dev stacks: 5 requests a second, burst 10): `callApi` sends again after a gateway 429, never after the app's own limits (#118).

## Regressions

Every feature PR adds integration tests for its own feature, and the **whole** suite runs each time, so earlier features are re-checked by every change. The one exception is the account-deletion test: it makes a new login, so it runs only in Nightly (#232). A PR that changes the deletion path (the deletion worker, `DELETE /me`, the account repository or `user-files.ts`) runs it on its own stack too: Integration sets `JD_NIGHTLY=1` for it. Existing tests are only changed when behaviour is meant to change, and the PR says why.

**Every fix adds its regression test** (2026-12-11). A fix for a bug, a failed check or a review comment comes with a test, at the lowest level that can show it (unit, then browser, then integration), that fails without the fix and passes with it. The PR names it under *How it was tested*. When the failure was in a test itself (a flaky or wrong test), the fix is to that test's cause, and a shared helper fixes every test that uses it.

## LLM tasks

- Unit and integration tests use the stub model (`@jobdeputy/llm/testing`) and never call a paid model. Every task has prompt-injection cases ([0010](decisions/0010-platform-ai-model.md)).
- **Eval against the real model:** `AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/llm eval`. It compares the result with the saved baseline for the prompt version (`packages/llm/eval/baselines/<task>@v<N>.json`) and fails on a regression; any successful injection always fails. Tailoring and cover letters are judged by their runs: more runs with no honest draft or letter than the baseline fail when chance is unlikely to explain it (Fisher's exact test, one-sided, p < 0.05, #128) or when the share rises past 30% (from at or under it), because Ministral varies between runs even at temperature 0. `--misses out.txt` writes every miss (the summaries show 10), and a run with no honest draft or letter lists, per try, its issue kinds or why it gave no output.
  - Integration runs it on a PR that changes `packages/llm` or the model ID, and posts the result on the PR.
  - Nightly runs it once and emails the result.
- **Prompt versions:** a change to a task's system prompt, prompt, schema, or limits needs a new `version`. `test/versions.test.ts` compares each task's fingerprint with `packages/llm/eval/versions.json` and fails with the line to add. Keep old entries.
- **A new prompt version** starts without a baseline, and the same test fails until it has one. Save one with `--update-baseline` in the same PR, and say in the PR how it compares with the previous version. Never update a baseline to hide a regression.

## Test accounts (#232)

Every new Cognito login counts as a monthly active user, and the free tier is 10,000 a month. Making a login per test (about 35 a run) passed it in November 2026 and tripped the budget stop. So the tests **never make logins**:

- **Four fixed accounts per user pool:** `main`, `other` (for the "can't see another person's data" checks), `spare` (a third empty account), and `premium` (always in the `premium` group; the other three never are). The addresses are `FIXED_TEST_ACCOUNTS` in `packages/shared/src/auth.ts`. They are not `it-<uuid>@example.com`, so the daily reaper leaves them alone. The shared PR test pool has one set per **Integration slot** (decision 0026, amended): slot 1's are those four, slot n's add `-s<n>` (`fixed-main-s2@example.com`, … `fixed-premium-s3@example.com`). A run uses the set of `JD_SLOT`, slot 1 when unset (every run outside PR Integration). **Three files run at a time** (#622, decision 0026, amended), each in a **lane** with four accounts of its own: lane 1's are the slot's, lane n's add `-l<n>` (`fixed-main-l2@example.com`, `fixed-main-s2-l3@example.com`). A file gets its lane from Vitest's number for the workers running together (`src/lane-setup.ts`, `JD_LANE`).
- **Made once, then kept:** the run's global setup (`tests/integration/src/global-setup.ts`) creates any that are missing, puts each in its groups, and checks its plan from its own token.
- **No stored passwords:** every sign-in sets a new random password first, then signs in with it (`signInFixed`, retried if another run changed it in between).
- **Wiped before every file:** `src/fixed-setup.ts` signs the four in and calls `POST /test/reset` for each, which erases that account's own items and files in the stack under test. The route exists on dev stacks only (never prod, which an infra test checks) and accepts only these accounts. Get one with `account('main')`; call `resetAll()` (or an account's `reset()`) between scenarios that need a fresh account.
- **PR stacks share one pool** ([0026](decisions/0026-shared-test-user-pool-for-pr-stacks.md)): `jobdeputy-dev-iad-test-users` holds it, deployed from `main`; each PR stack imports it (ID from SSM) and adds only its own app clients, so the PR accounts (four per lane of each Integration slot, 36 in all) are made once, not on every PR run. Each PR stack still has its own tables, so its data is its own. A PR that changes the pool's own settings (password rules, groups, the pre-sign-up trigger, managed login's domain) is tested on dev-iad after merge. dev-iad and personal stacks keep their own pools.
- **One run per stack at a time.** Every run against a stack uses the same four accounts, so two runs at once (say, two people testing one personal stack) wipe each other's data mid-run. CI never overlaps runs on one account set: deploy checks and Nightly share the `deploy-dev` concurrency group, and PR runs each take one of `INTEGRATION_SLOTS` slots (3 until #456 reviews it before launch) through the **Integration lock** (`scripts/integration-lock.sh`, one tag per slot that only the lock and unlock jobs may write). A run signs in as its slot's own accounts (`JD_SLOT`), so up to 3 PRs run at once; a fourth waits for a free slot, up to 80 minutes, and a slot older than 75 minutes is taken over; a failed read of the lock stops the run, never frees a slot. The unlock job frees the run's slot however the run ended. After a failed run, use **Re-run all jobs**: "Re-run failed jobs" doesn't take a slot again, so Integration refuses to start.
- **A guard keeps it that way** (#234): `src/no-new-logins.unit.test.ts` fails if a test or test helper makes a login (`createTestUser`, `AdminCreateUserCommand` or `SignUpCommand`). Only the nightly deletion test and the reserved-domain sign-up refusal (no login made) are allowed; the load test uses the fixed accounts (#168). An AWS usage budget on Cognito monthly active users (2,000, set by `infra/bootstrap/03-budget.sh`) emails the alert list well before they cost money.
- **Fixed accounts are never deleted:** `DELETE /me` refuses them (403 `fixed-test-account`). The account-deletion test is the one test that makes a login: it runs only in the nightly run (`JD_NIGHTLY=1`), one a night. The load test signs in the fixed accounts too (at most 3) and wipes them before and after.

## Test data clean-up

- The fixed accounts' data is wiped before every file, and the account-deletion test deletes its own login through `DELETE /me`, which erases all of its data. If that fails, the login is still removed and the run fails (`tests/integration/src/cleanup.ts`).
- PR stacks are deleted whole. The shared dev and personal stacks also run a daily reaper that requests deletion of stale test logins and orphaned data ([runbook](runbooks/account-deletion.md)).

## Load tests

`tests/integration/load/` (#168) runs k6 against a dev stack. `load.test.ts` signs in up to 3 of the stack's fixed accounts (`main`, `other`, `spare`: it makes no new logins, #232), wipes them, and seeds each with a realistic account through the app's own routes (`seed.ts`): a profile and role, one list run of the test site's `list-load` (20 companies, 5 roles each, crawled with `aiSource: none`, so no model call), 10 jobs applied to, and the `test` assistant allowed every scope. Then `mix.k6.js` sends the web app's and the extension's reads at one fixed rate and an assistant's MCP read tools at another (at most users × 15 calls a minute, under each grant's 20). The accounts are wiped again afterwards, so the fixed accounts' next user starts clean. It passes only if k6's thresholds hold per kind: under 1% failed requests (a gateway 429 counts), p95 under 1 s, p99 under 2 s, no 5xx at all, every planned request sent. It reports p50, p95 and p99 per route and per tool. Run it with the **Load test** workflow (by hand: stack, rate, MCP calls a minute, duration, users), or locally with k6 installed: `JD_STACK=<dev stack> JD_LOAD_RATE=3 JD_LOAD_MCP_PER_MINUTE=0 AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/integration-tests test:load`. Dev stages allow 5 requests a second, so on the shared stack it is a smoke test. The numbers that matter come from a personal stack deployed with prod's limits (`-c throttle=prod`, personal stacks only), as [the load-test runbook](runbooks/load-test.md) says, which also holds the latest results. Against the shared stack the workflow stops if a deploy or Nightly is under way; on a personal stack, announce it as for a deploy (it uses the stack's request budget).

## Room in the cell stack

CloudFormation allows 500 resources in a stack, so `infra/test/resource-budget.test.ts` fails when any stack passes 450 (#626). A large feature adds about 13, so there is still room to finish one while someone makes more. Don't raise the budget to pass. Look here first:

- **Lambdas behind an API** go through `lambdaIntegration` (`infra/lib/constructs/api-integration.ts`): one permission for each API and Lambda, not one for every route.
- **Queue policies:** each queue has its own policy that only refuses plain HTTP. One policy can cover them all (17 fewer in prod, 19 in dev). When changing it, check that deleting an old policy doesn't clear the new one: a queue holds only one.
- **Role policies:** most functions have a role and a separate policy. Written into the role, that is about 29 fewer in prod and 33 in dev, but it changes every role.
- **A stack of its own** for a feature that holds no data of its own. Moving a table to another stack is a migration, not a clean-up.

## Running

| Command | What |
|---|---|
| `pnpm verify` | Lint, typecheck, unit and infrastructure tests |
| `pnpm --filter @jobdeputy/web test` | The web app's component tests (Vitest with happy-dom); `pnpm verify` runs them too |
| `pnpm --filter @jobdeputy/web test:e2e:pr` | Browser tests on the devices CI runs for a pull request ([above](#browser-tests-what-runs-where-622)): run it before pushing a change to the web app |
| `pnpm --filter @jobdeputy/web test:e2e` | Browser tests on all seven devices (builds the app first), as `main` runs them. Once per machine: `pnpm --filter @jobdeputy/web exec playwright install chromium firefox webkit`. One device: add `--project=iphone`. Screenshots land in `apps/web/screenshots/` (git-ignored); CI posts on the PR only the screens that differ from `main`'s (compared by `e2e/compare-screenshots.ts`, within a small tolerance for anti-aliasing; every screen when there is nothing to compare with). The visual baselines (`e2e/visual.spec.ts`) are checked on Linux only, on `main` and on a PR that brings screenshots of its own (`apps/web/e2e/__screenshots__/`); other PRs skip them: after an approved look change, add the `update-screenshots` label to the PR (the run comments a link that opens the baselines' PR into it, and takes the label off), or run the **Update screenshot baselines** workflow (Actions tab) on the PR's own branch; it pushes the new PNGs to a `chore/screenshot-baselines-…` branch and links, in the run's summary, a pull request into that PR's branch. Merge that first, then the PR. (The very first baselines are made the same way on `main`.) |
| `JD_OWNER=<you> JD_FULL=1 AWS_PROFILE=jobdeputy-dev-iad pnpm test:integration` | Integration tests against your personal stack; `JD_FULL=1` adds the queue-level tests |
| `JD_SITE_URL=https://dev.jobdeputy.com pnpm --filter @jobdeputy/smoke-tests smoke` | Smoke checks against a deployed site (#250) |
| `JD_STACK=jobdeputy-dev-iad AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/smoke-tests monitor` | Monitor checks against a shared stack (#250, layer 2); needs a role that may read the password and sign in |

Infrastructure tests give each test file a temp folder of its own (`infra/test/setup-temp.ts`), where CDK synthesizes every `App` without an `outdir` (a new `cdk.out*` folder each). It is removed when the file finishes; one a stopped run left behind is removed by a later run after 6 hours (#194). The `cdk.out*` folders that runs before #194 left directly in the temp folder are not touched: remove them once by hand.

The full suite (`JD_FULL=1`) runs automatically:

- **Every night** against the shared dev stack, even with no code changes (T13), and with the account-deletion test (`JD_NIGHTLY=1`). A failure emails the alert list ([alarms runbook](runbooks/alarms.md)).

- **On every PR, before merge** (required check **Integration**, T11). Dependabot is off; if it is turned back on, its PRs run only after a maintainer adds the `safe-to-test` label ([CONTRIBUTING.md](../CONTRIBUTING.md#integration-tests-on-prs)): the PR's code is deployed to its own stack `jobdeputy-dev-pr<N>-iad`, tested, and deleted. The stack is deleted by the job **Delete the PR stack**, after the required check has reported (#622): merging need not wait for it. PRs that change nothing a stack deploys or the integration tests read (Markdown, the web app, the extension, unit tests, other workflows: `NOT_DEPLOYED` in `scripts/ci-plan.mjs`; a moved file counts under its old path too) pass without deploying, and a push that changes only those **reuses** the previous commit's passing result instead of running again (the deployed code is identical). PRs from forks get no AWS access; a maintainer pushes the branch to this repo after review.
- **After every merge to `main`**, against the shared `jobdeputy-dev-iad`.

The CI roles that run these tests can do only what the tests need (`infra/lib/cicd-stack.ts`): read stack outputs, manage the test logins (the fixed accounts, and the nightly and load tests' throwaway users), send to and clear the stack's queues, and (dev only, T07c) `PutItem`/`UpdateItem` on the tested stacks' `-jobs` and `-sources` tables, to seed data no test page can produce, such as a job a page listed before. They never read or delete table data, and the prod role gets none of this.

Leftover PR stacks are deleted when the PR closes, and a daily job deletes any older than 24 hours. Deleting a stack retries up to 3 times when AWS fails a resource's delete with an internal error (`scripts/delete-pr-stack.sh`, #61); this retries the cleanup, never a test.
