# JobDeputy — agent guide

Read this first in every session. Keep it short; details live in `docs/`.

## What we are building

JobDeputy discovers jobs from any URL a user gives, keeps the relevant ones, and (later) prepares tailored application materials. Users bring their own AI/API credentials (BYOT). Full statement: [docs/problem-statement.md](docs/problem-statement.md).

**Current slice (apply flow):** a link → top jobs per company → one tailored résumé per company with an ATS match score → apply by hand or with the browser extension (the user always clicks Submit) → application history. Built so far: profile, the **asynchronous** crawl, and relevant jobs stored in the database. Scope and non-goals: [docs/scope-current-slice.md](docs/scope-current-slice.md).

## Where things are

| Need | Location |
|---|---|
| Which file does what (read first, instead of searching) | [docs/code-map.md](docs/code-map.md) |
| Tasks: goal, research, decision, done criteria, and status | [GitHub issues](https://github.com/jobdeputy/jobdeputy/issues), one per task |
| How a feature flows end to end (sequence diagrams, where data is stored) | [docs/flows/](docs/flows/crawl.md): crawl (T06, T07), relevance (T08), tailoring (#51), applications (#52), extension sign-in (#54), web sign-in (#111), MCP server (#122), reports (#164), release to prod (#169), the shared job catalog (#367, designed), the daily top 3 (#551, off), interview practice (#1213) |
| Tables, attributes, and S3 paths | [docs/data-model.md](docs/data-model.md) |
| What to test where, and rules against flaky tests | [docs/testing.md](docs/testing.md) |
| UI colours, fonts, and motion tokens | `apps/web/src/styles/tokens.css` |
| Rules for UI and UX work (`ui/ux` label) | [UI-UX-CONTRIBUTING.md](UI-UX-CONTRIBUTING.md) |
| Earlier task write-ups (T01–T14), design rounds, and the HTML prototypes | the read-only [archive repository](https://github.com/jobdeputy/jobdeputy-archive) |
| What to do when an alarm fires; deleting an account; changing crawl limits; switching the catalog | [docs/runbooks/](docs/runbooks/alarms.md) |
| How the app is protected (threat model, controls, accepted risks, what is open) | [docs/security.md](docs/security.md) |
| Agreed decisions (do not re-litigate) | [docs/decisions/](docs/decisions/README.md) |
| Contribution and branch rules | [CONTRIBUTING.md](CONTRIBUTING.md) |

## How every task runs

1. **Research** — investigate options, write findings into the task's GitHub issue (a *Research* comment). Use `/research-task`.
2. **Align** — present a recommendation to the human and **wait for agreement**. Record the outcome in the issue (a *Decision* comment) (and a `docs/decisions/` record if it affects the architecture).
3. **Implement** — on a branch, then open a PR using the template. Use `/implement-task` and `/prepare-pr`.

Do not design ahead of the task that needs it. For example, the crawler's architecture is decided in its own task, not earlier.

## Rules

- Never commit to `main`. Branch `<issue number>-short-slug` (or `fix/…`, `chore/…`) → PR → squash merge.
- **An agent has at most 3 open PRs at a time** (the maintainer's call, 2026-12-21; 2 before #622 made CI faster; [why 3](docs/testing.md#browser-tests-what-runs-where-622)). Before opening a fourth, merge or close one of its own (`gh pr list --author @me`); a combined change goes into one PR, not a new one.
- **Lint runs at the start of every PR** (the maintainer's call, 2026-12-11): `pnpm check` (Biome) right after branching from `main`, before the first change, so a failure already on `main` is known and never mistaken for the PR's own; and again before every push. In CI it is the existing lint that runs first (CI's *Lint and format* step, before typecheck and tests, and Web's *Lint and format first* job, before the browser tests): no new lint job.
- **Self-review with an AI code review before opening a PR** (the maintainer's call, 2026-12-28): run your tool's code review on the branch (Claude Code: `/code-review`; Codex: `/review`; others: their review command) before the PR is opened, and again after big changes. Fix what it finds, or say in the PR why a finding doesn't apply, and name the review in *How it was tested*. UI work also checks against [UI-UX-CONTRIBUTING.md](UI-UX-CONTRIBUTING.md).
- **Every fix comes with a test that would have caught it** (the maintainer's call, 2026-12-11): whoever asks for a fix (a bug, a failed check, a review comment), the same PR adds or changes a test that fails without the fix and passes with it, so the problem can't come back. Name the test in the PR's *How it was tested*. A flaky test is fixed at its cause: CI tries a failed browser or integration test once more and names every test that needed it on the run (#622), and each of those is a bug to fix, not a pass.
- **Agents merge their own PRs only once every check is green** (the maintainer's call, 2026-11-27): open the PR, watch its checks, fix failures, finish the review rounds, then squash merge (bottom of a stack first, then sync the stack) and report the link. Integration's **Delete the PR stack** job runs after the required check has reported and need not be waited for (#622). Without that, open or update the PR, get CI green, report the link, and stop.
- Long-running work (crawling, parsing, AI calls) is **asynchronous**: accept the request, return a job ID, and process it in a worker. The two exceptions stream and are bounded: the in-app chat's reply ([0036](docs/decisions/0036-in-app-chat-on-the-persons-own-key.md)) and interview practice ([0038](docs/decisions/0038-interview-practice-in-the-app.md)).
- Never commit secrets, real résumés, or personal data. Use `.env` (git-ignored) and `.env.example`. The repo is intended to be public.
- **One prod Region, `us-east-1`, serves every country** (US, UK, India) for now; each user has a `country`, not a Region ([0017](docs/decisions/0017-one-prod-region-for-all-countries.md)). The cell code stays: user data never crosses between cells, and no global tables, replication, or cross-Region references are allowed.
- **Strict cost control until launch** ([0005](docs/decisions/0005-pre-launch-cost-guardrails.md)): pay-per-use services only, nothing that costs money while idle. Set throttles, concurrency caps, and log retention. Spend is blocked automatically at $20.
- User credentials (BYOT) are the user's: never log them, never share them across users.
- **LLM and agent loops are capped at 3 iterations.** When the cap is hit, stop and return the best result so far, marked as partial. Every call has a maximum output token limit and a timeout, and job retries must not multiply LLM calls. See [0002](docs/decisions/0002-llm-loop-and-token-budget.md).
- Every PR fills in the template: what changed, how it was tested and the proof, error cases, LLM and agent call safety, and security review.
- Link the task's issue from the PR (`Closes #NN`), and update [docs/code-map.md](docs/code-map.md) when a source file is added, moved, or split. Split a large file by feature when a task already changes it.
- **Read code sparingly:** start from the code map, search (`grep -n`), then read only the lines needed; keep only the result lines of test and deploy output.
- **Accounts are deleted only through `DELETE /me` or `scripts/request-account-deletion.sh`**, never in the Cognito console, so no data is orphaned ([runbook](docs/runbooks/account-deletion.md)). The one exception: the pre-sign-up trigger removes an unconfirmed sign-up (no data) when Google proves the same address ([0025](docs/decisions/0025-google-sign-in-secret-in-ssm.md)). Every new table keyed by `userId` must be added to the deletion list in `infra/lib/cell-stack.ts` (an infra test enforces it).
- **Flow changes are documented in the same PR:** update the feature's diagram in `docs/flows/` when a PR changes how the parts connect or where data is stored.
- **Schema changes are documented in the same PR:** update [docs/data-model.md](docs/data-model.md) and its change log whenever an attribute, item kind, or S3 path changes. New tables or key changes need a decision record ([0006](docs/decisions/0006-data-model.md)).
- **UI is styled with Tailwind classes and shadcn/ui components**, not hand-written CSS (the exceptions, such as keyframes and the story stage's container-query layout, live in `apps/web/src/styles/`), and its words live in `apps/web/src/copy/en.ts` ([0012](docs/decisions/0012-web-ui-styling-and-testing.md)); the extension's live in `apps/extension/src/copy.ts` ([0020](docs/decisions/0020-browser-extension-sign-in-and-permissions.md)). Every UI change gets a senior UI review against the prototype, and its inconsistencies are fixed before handover. **UI changes need screenshot proof:** every PR that changes a screen gets phone, tablet, and desktop screenshots in the PR. CI posts them automatically (the **Web** workflow's *Post screenshots* job comments with each screen that differs from `main`'s, on the devices a PR is tested on: desktop, tablet and two phones); add each new screen to `apps/web/e2e/screenshots.spec.ts` (an extension screen to `apps/extension/e2e/`: the popup has one fixed size, so one screenshot, which the **Extension** workflow uploads; link it in the PR).
- **Before any UI work, read [UI-UX-CONTRIBUTING.md](UI-UX-CONTRIBUTING.md) again from the latest `main`** (critical: its rules change often; never work from memory of an older version), and run its automatic review before hand-over.
- **UI uses the tokens in `apps/web/src/styles/tokens.css`**, not page-specific colours or fonts.
  The approved look is the round 7 prototype in the [archive repository](https://github.com/jobdeputy/jobdeputy-archive) (`brand/`); match it,
  and do not change the identity, the panda, or the tokens without explicit user approval in the
  current task.

## Stack

Everything runs on AWS serverless services. See [0003](docs/decisions/0003-serverless-aws-stack.md).

- TypeScript everywhere on Node 22, in a pnpm monorepo: `apps/api`, `apps/worker`, `apps/web`, `packages/shared`, `packages/db`, `packages/llm` (the only Strands caller, [0009](docs/decisions/0009-llm-architecture-and-own-keys.md)), `packages/catalog` (reading job sources: the source adapters, [0034](docs/decisions/0034-shared-catalog-tables-sources-and-fields.md)), `infra/` (AWS CDK).
- API: API Gateway HTTP API → Lambda, with Zod validation from `packages/shared`.
- Async: the API writes to DynamoDB (`status=queued`) → Stream → EventBridge Pipes → SQS → worker Lambda. Never send to SQS directly from the API. Workers must be idempotent.
- Data: DynamoDB, accessed only through `packages/db`. Files go to S3 through presigned URLs.
- UI: React, Vite, and TanStack Query on S3 and CloudFront. Auth is Cognito.
- CI/CD: GitHub Actions with OIDC. No AWS keys anywhere.

## Commands

Node 22 and pnpm (through corepack). Run from the repo root unless noted.

| Command | What it does |
|---|---|
| `pnpm install` | Install dependencies |
| `pnpm verify` | Biome lint and format check, typecheck, and all tests. **Run before every PR.** |
| `pnpm format` | Auto-fix formatting and safe lint issues |
| `pnpm synth` | Build the web app, then synthesize all dev and prod stacks (no AWS access needed). Any `cdk` command for a shared stage needs the web app built first |
| `pnpm --filter @jobdeputy/web dev` | Run the web app locally (Vite) |
| `pnpm --filter @jobdeputy/web test:e2e:pr` | Browser tests (Playwright) on the devices CI runs for a PR (desktop Chrome, iPhone, the 320px phone; the iPad for screenshots). **Run before pushing a change to the web app** |
| `pnpm --filter @jobdeputy/web test:e2e` | Browser tests on all seven devices, as `main` runs them (#622) |
| `cd infra && pnpm cdk deploy -c stage=dev -c owner=<you> --profile jobdeputy-dev-iad` | Deploy your personal dev stack |
| `cd infra && pnpm cdk destroy -c stage=dev -c owner=<you> --profile jobdeputy-dev-iad` | Remove your personal dev stack |
| `JD_OWNER=<you> JD_FULL=1 AWS_PROFILE=jobdeputy-dev-iad pnpm test:integration` | Integration tests against your personal stack (`JD_FULL=1` adds the queue-level tests) |

- The shared `dev-iad` stack deploys automatically from `main`. Never deploy it by hand. The same build then goes to prod after a soak and dev's alarm gate, with no approval unless held (an open `release-hold` issue, the pipeline page's Block releases, or `JD_PROD_HOLD`) or the last release failed in prod (**Release prod**, #405); roll back with the **Rollback** workflow ([0030](docs/decisions/0030-release-path-dev-soak-prod.md)).
- Every PR runs the full integration suite on its own temporary stack (`jobdeputy-dev-pr<N>-iad`, required check **Integration**), except the account-deletion test, which runs nightly (#232). A PR cannot merge unless it passes. See [docs/testing.md](docs/testing.md).
- Guard tests in `infra/test/` enforce decisions 0004 and 0005 (Region isolation and cost). Never weaken them to make a build pass.
- One-time AWS organization setup lives in `infra/bootstrap/` (maintainers only).
