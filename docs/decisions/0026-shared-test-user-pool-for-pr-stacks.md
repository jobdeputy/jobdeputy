# 0026: One shared test user pool for PR stacks, and one PR Integration run per slot

- **Status:** Accepted; amended 2026-12-10 (three Integration slots, [below](#amended-2026-12-10-three-integration-slots-456); reviewed before launch, #456) and 2026-12-21 (three test files at a time, [below](#amended-2026-12-21-three-test-files-at-a-time-622))
- **Date:** 2026-12-03
- **Task:** #232

## Context

Cognito Essentials is free up to 10,000 monthly active users, and every new login counts as one. In November the integration tests made about 35 users a run over about 280 runs, crossed the free tier on 11-29, and the $20 budget stop shut the account (#232).

The first PR for #232 has the tests sign in as four fixed accounts (`fixed-main@`, `-other@`, `-spare@`, `-premium@example.com`), made once per user pool and wiped through the dev-only `POST /test/reset` before each test file. That stops long-lived stacks (dev-iad, personal stacks) from making users. But each PR stack still makes its own user pool and deletes it after its run, so its four accounts are new monthly users on every run.

## Options considered

1. **Keep a pool per PR stack.** Simple and fully isolated, and every PR tests the pool's own settings. Four new monthly users per PR run, about 700 a month at November's pace: inside the free tier today, but they grow with the number of PRs and agents.
2. **One long-lived pool that PR stacks import.** The accounts are made once. A PR stack adds only its own app clients, which go with the stack. A PR that changes the pool's own settings is no longer tested on its PR stack.
3. **PR stacks sign in to dev-iad's pool.** No new stack, but a PR stack's clients would sit in the shared dev stack's pool, and a broken PR could disturb dev-iad's sign-in.

## Decision

Option 2.

- **B1:** `jobdeputy-dev-iad-test-users` (`infra/lib/test-users-stack.ts`), deployed from `main` with the dev cells. It holds what a pool has only one of: the pool itself, its groups (`premium`, `integration-tests`), the pre-sign-up trigger (reserved domains refused except admin-made test users; no Google), the managed login domain and session tracking. It publishes the pool's ID and managed login address in SSM (never a CloudFormation export, so no stack is locked to it). The pool is retained, with deletion protection on.
- **B2:** PR stacks import that pool (`UserPool.fromUserPoolId`) and add their own web, extension, MCP and tests clients and the MCP resource server. These are deleted with the stack. There is no reaper on PR stacks, and the fixed accounts can't be deleted (`DELETE /me` refuses them; the deletion worker skips them).
- **One PR Integration run at a time** (since 2026-12-10, one per slot: [below](#amended-2026-12-10-three-integration-slots-456); the maintainer's call: a wait of about 15 minutes is fine). PR stacks then share the four accounts, so two runs at once would clash over their passwords and sign-ins. The lock is a GitHub ref, created atomically: a tag with the time it was taken. Taking and releasing it are separate jobs with `contents: write`; the deploy-and-test job stays read-only. A lock older than the job's timeout counts as abandoned.

## Why

- It brings PR runs to zero new monthly users, so the count no longer grows with the number of PRs or agents.
- Clients are cheap, per-stack, and deleted with the stack. The pool is the only thing that must last, and it is the only thing shared.
- A stack of its own keeps PRs away from dev-iad's sign-in (option 3's risk).
- SSM, as the KMS key already does ([0009](0009-llm-architecture-and-own-keys.md)): PR stacks already read that key's ARN at deploy time, so no new permission is needed.

## Consequences

- A PR that changes the pool's own settings (password rules, groups, the pre-sign-up trigger, managed login's domain or sessions) is tested on dev-iad after merge, not on its PR stack. The shared stack deploys from `main` like the dev cells.
- PR Integration runs queue behind each other, including PRs that deploy nothing (Markdown only): the lock is taken before the run decides whether to deploy. A waiting lock job uses runner minutes while it polls.
- The pool must exist before PR stacks import it: B1 merges and deploys first, then B2.
- Revisit if PRs often wait long for the lock, or if pool settings start changing often.
- Never delete `jobdeputy-dev-iad-test-users` by hand: the pool is kept but its pre-sign-up Lambda isn't, so the kept pool would point at a missing trigger. Remove the trigger first if the stack ever has to go.
- To undo it, one PR points PR stacks back at their own pools. The shared pool is kept, empty apart from four test accounts, at no cost.

## Amended 2026-12-10: three Integration slots (#456)

**Change.** Up to `INTEGRATION_SLOTS` PR Integration runs at once instead of one. The number is one line in `packages/shared/src/auth.ts`, 3 for now (the maintainer's call, to clear a queue of PRs before launch). **The slot count is reviewed before launch, #456.**

- **One tag per slot.** Slot 1 is the tag `integration-lock` (the one lock's name before, so nothing has to be migrated), slots 2 and 3 are `integration-lock-2` and `-3`. The lock job takes the first free slot; creating a ref is atomic, so two runs never hold one slot. A run waits while all are busy. `check` looks only at the run's own slot; `release` frees the slot that names the run, also after a crashed or cancelled lock job, and the 75-minute stale takeover stays.
- **The lock and unlock jobs run `main`'s lock script and slot count** (#456), never the PR's: they hold a token that can write tags. `check`, read-only, runs the PR's. This stops a PR's change to the script from running with that token; it is not a boundary against a hostile PR, which could change the workflow file itself (GitHub runs a PR's own copy). That boundary stays who may push branches here (forks get no lock or AWS). `release` reads each slot tag that exists, also above `main`'s count, so a slot taken before `main` lowered the count is still freed. A PR whose own count is lower (the undo below) is given only one of its own slots: the lock job reads the PR's count through the API, without running its code, and takes the smaller.
- **The list of tags can lag** (#456). GitHub's list may show a slot as it was some seconds ago. So it only decides what to wait for: before a slot is deleted (a takeover, a release), its own ref is read directly and the slot is deleted only if it still points at the tag object the decision was made on; `release` that finds no slot of its run in the list reads each slot's ref directly.
- **One account set per slot.** Slot 1 keeps `fixed-main@`, `-other@`, `-spare@`, `-premium@example.com`; slot n adds `-s<n>` (`fixed-main-s2@example.com`, … `fixed-premium-s3@example.com`). The Integration job passes the slot to the tests as `JD_SLOT`; without it a run is slot 1, so Nightly, the deploy checks, the load test and personal stacks are unchanged. `DELETE /me` refuses every slot's accounts, and only they may use `POST /test/reset`.
- **The new accounts are made the same way:** by `ensureFixedAccount` on a slot's first run, in the dev test pool only. That is 8 more logins once, and none per run (the #234 guard is unchanged). Nothing in prod.

**Why.** A run takes about 15 minutes, and the queue behind the one lock had grown longer than that wait. There are no users yet, so the extra accounts and stacks risk nothing live.

**Cost and limits.** Still nothing that costs money while idle: each PR stack is deleted at the end of its run (and by the daily cleanup after 24 hours), so at most 3 exist at once instead of 1, each pay-per-use. Twelve fixed accounts are far below Cognito's free 10,000 monthly users. No dev limit is near: dev's Lambda concurrency is 1,000 with no reserved concurrency (decision 0005's guards forbid it), CloudFormation allows 2,000 stacks, and the shared pool allows 1,000 app clients and 25 resource servers (each PR stack adds a handful of clients and one resource server, deleted with it). Waiting runs poll once a minute with one API call, plus one for each newly taken slot.

**To undo.** Set `INTEGRATION_SLOTS` to 1 (one line); the tags `integration-lock-2` and `-3` are then never taken, and a leftover one can be deleted. The 8 extra accounts are then ordinary test logins (no longer refused by `DELETE /me`): remove them through `scripts/request-account-deletion.sh`, as #456 asks. A PR run takes and frees its slot with `main`'s lock script (and the smaller of `main`'s and its own count), but its tests pick their accounts from its merge commit (the PR merged into main as it was when the run started). So remove the accounts only once the runs already under way have ended, and no open PR changes that line itself; otherwise one of them would make them again. **Re-run all jobs** on an older run counts too: it uses that run's original merge commit, where the count is still 3, so it can make the slot 2 and 3 accounts again after they were deleted. So re-run an older PR by pushing to it, which makes a new merge commit, or delete the accounts again afterwards. (The shared pool, if ever undone as above, then holds twelve accounts, not four.)

**What else the slots share.** Up to 3 PR stacks now change the one pool's app clients and resource servers at once. If Cognito refuses a deploy because another stack is changing the pool, Integration deploys once more. `delete-pr-stack.sh` already retries deletes, and the tests retry throttled Cognito calls with backoff.

## Amended 2026-12-21: three test files at a time (#622)

**Change.** One integration run now runs `INTEGRATION_LANES` test files at once instead of one. The number is one line in `packages/shared/src/auth.ts`, 3 for now (the maintainer's call on #622, 2026-12-20). The files of a run still share one stack; a file's own tests still run one after another.

- **One account set per lane.** Every file wipes its four fixed accounts before it starts, so two files running together need accounts of their own. Lane 1 keeps the slot's addresses as they were; lane n adds `-l<n>` after the slot (`fixed-main-l2@example.com`, `fixed-main-s2-l3@example.com`). `DELETE /me` refuses every lane's accounts, and only they may use `POST /test/reset`.
- **A file's lane** is the number Vitest gives the workers that run at the same time (`VITEST_POOL_ID`, 1 to 3: no two files running together share one). `tests/integration/src/lane-setup.ts` hands it to the file as `JD_LANE` before its accounts are signed in. A number past the lanes fails the file.
- **The new accounts are made the same way:** by the run's global set-up, on the first run that needs them. That is 24 more logins once in the shared PR test pool (36 in all: 3 slots, 3 lanes, 4 roles), 8 more in dev-iad's own pool (Deploy dev's checks and Nightly use lanes too), and 8 in a personal stack's pool when its owner runs the suite. None per run (the #234 guard is unchanged). Nothing in prod.

**Why.** The test files took 11 of the required check's 15 minutes, one after another, and nearly all of that time is waiting for the stack to answer. Measured 2026-12-21: 26 files, 692 seconds, the longest 133. Three at a time is about 5 minutes (the three files that take turns on `/mcp` set the length).

**What the files still share, and what is done about it.**

- **Data: nothing.** Every file works on its own accounts' data (`me/…` routes), or on records it makes under its own keys and removes (the catalog route's test boards, the ping queue's own jobs). No file changes a setting of the whole stack.
- **The API's request limits** (a dev stack: 5 requests a second with a burst of 10 for the signed-in routes; 2 a second with a burst of 4 for `POST /mcp`; 5 a second for the test site). The three files share them. A call the gateway refuses is sent again, now for about 11 seconds instead of 4 (`THROTTLE_TRIES`), since it may wait behind another file's burst.
- **`POST /mcp` is used by one file at a time.** `grants.test.ts` fills that route's limit on purpose for about a minute (it checks the per-minute refusal), which would starve another file's calls and be slowed by them. So the files that call `/mcp` take turns (`oneAtATime('mcp-route')`, `tests/integration/src/one-at-a-time.ts`; a unit test keeps every such file on the list). Today those are `grants`, `mcp` and `tailoring`, about 290 seconds one after another, which is also the suite's length now.
- **The workers' queues** read 2 messages at a time (`maxConcurrency: 2`); there is no reserved concurrency (decision 0005's guards forbid it). Three files' crawls at once are three users at once, which the app is built for; a third crawl waits its turn inside the tests' waits (180 to 300 seconds).

**Cost and limits.** Nothing that costs money while idle. 44 fixed accounts in dev are far below Cognito's free 10,000 monthly users and the 2,000 budget alert (#234). Before each file a lane signs four accounts in; with three slots that is up to nine lanes at once on the shared pool, and the tests already retry a throttled Cognito call with backoff.

**To undo.** Set `INTEGRATION_LANES` to 1 and `maxWorkers` in `tests/integration/vitest.config.ts` to 1 (a unit test keeps the two the same). The lane accounts are then ordinary test logins: remove them through `scripts/request-account-deletion.sh`, with the slots' accounts when #456 reviews those.
