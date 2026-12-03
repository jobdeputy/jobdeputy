# 0026: One shared test user pool for PR stacks, and one PR Integration run at a time

- **Status:** Accepted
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
