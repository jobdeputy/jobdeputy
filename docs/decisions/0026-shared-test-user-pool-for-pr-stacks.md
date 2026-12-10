# 0026: One shared test user pool for PR stacks, and one PR Integration run at a time

- **Status:** Accepted; amended 2026-12-10 (three Integration slots, [below](#amended-2026-12-10-three-integration-slots-456); reviewed before launch, #456)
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
- **One PR Integration run at a time** (the maintainer's call: a wait of about 15 minutes is fine). PR stacks then share the four accounts, so two runs at once would clash over their passwords and sign-ins. The lock is a GitHub ref, created atomically: a tag with the time it was taken. Taking and releasing it are separate jobs with `contents: write`; the deploy-and-test job stays read-only. A lock older than the job's timeout counts as abandoned.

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
- **One account set per slot.** Slot 1 keeps `fixed-main@`, `-other@`, `-spare@`, `-premium@example.com`; slot n adds `-s<n>` (`fixed-main-s2@example.com`, … `fixed-premium-s3@example.com`). The Integration job passes the slot to the tests as `JD_SLOT`; without it a run is slot 1, so Nightly, the deploy checks, the load test and personal stacks are unchanged. `DELETE /me` refuses every slot's accounts, and only they may use `POST /test/reset`.
- **The new accounts are made the same way:** by `ensureFixedAccount` on a slot's first run, in the dev test pool only. That is 8 more logins once, and none per run (the #234 guard is unchanged). Nothing in prod.

**Why.** A run takes about 15 minutes, and the queue behind the one lock had grown longer than that wait. There are no users yet, so the extra accounts and stacks risk nothing live.

**Cost and limits.** Still nothing that costs money while idle: each PR stack is deleted at the end of its run (and by the daily cleanup after 24 hours), so at most 3 exist at once instead of 1, each pay-per-use. Twelve fixed accounts are far below Cognito's free 10,000 monthly users. No dev limit is near: dev's Lambda concurrency is 1,000 with no reserved concurrency (decision 0005's guards forbid it), CloudFormation allows 2,000 stacks, and the shared pool allows 1,000 app clients and 25 resource servers (each PR stack adds a handful of clients and one resource server, deleted with it). Waiting runs poll once a minute with one API call, plus one for each newly taken slot.

**To undo.** Set `INTEGRATION_SLOTS` to 1 (one line); the tags `integration-lock-2` and `-3` are then never taken, and a leftover one can be deleted. The 8 extra accounts are then ordinary test logins (no longer refused by `DELETE /me`): remove them through `scripts/request-account-deletion.sh`, as #456 asks. A PR run uses the lock script and the slot count of its merge commit (the PR merged into the current main), so remove them only once the runs already under way have ended, and no open PR changes that line itself; otherwise one of them would make them again. (The shared pool, if ever undone as above, then holds twelve accounts, not four.)

**What else the slots share.** Up to 3 PR stacks now change the one pool's app clients and resource servers at once. If Cognito refuses a deploy because another stack is changing the pool, Integration deploys once more. `delete-pr-stack.sh` already retries deletes, and the tests retry throttled Cognito calls with backoff.
