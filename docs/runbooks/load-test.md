# Load test (#168)

How to measure the app at prod's limits without prod, and the latest results. The test itself is described in [testing.md](../testing.md#load-tests).

## Why a personal stack

The shared dev stage allows 5 requests a second, so a load test there only measures the throttle. A personal stack deployed with `-c throttle=prod` gets prod's API limits: 50 requests a second (burst 100) for the signed-in routes and 10 (burst 20) for `POST /mcp`. Everything else about it is a dev stack. The flag is refused for shared and PR stacks, and an infra test holds that. The dev account's Lambda concurrency is 1,000 (raised 2026-11-30), so the functions aren't the cap.

## Run it

1. Deploy a load stack of your own:
   `cd infra && pnpm cdk deploy -c stage=dev -c owner=load -c throttle=prod --profile jobdeputy-dev-iad jobdeputy-dev-load-iad`
2. Run the test with k6 1.8.3 on your `PATH`:
   `JD_STACK=jobdeputy-dev-load-iad JD_LOAD_USERS=3 JD_LOAD_RATE=45 JD_LOAD_MCP_PER_MINUTE=45 JD_LOAD_DURATION=10m AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/integration-tests test:load`
   - It signs in the stack's 3 fixed accounts (made once in its pool, never new logins), wipes and seeds them (a few minutes: each runs a list crawl of the test site, with no AI), runs k6, then wipes them again.
   - It prints p50, p95 and p99 per route and per tool, and fails if a threshold is crossed.
3. Destroy the stack when done, since it holds a user pool and tables:
   `cd infra && pnpm cdk destroy -c stage=dev -c owner=load -c throttle=prod --profile jobdeputy-dev-iad jobdeputy-dev-load-iad`

**Cost:** under $1 a run (no AI calls; API Gateway, Lambda and DynamoDB on demand). Cognito: the stack's 3 fixed accounts are its only users, so at most 3 monthly users however many runs.

**Limits of the method:** 3 accounts carry all the traffic, so per-account hot spots (one DynamoDB partition per user) are harsher than real traffic, which spreads over many people. The MCP scenario stays under each grant's 20 calls a minute, so 3 accounts give at most 45 calls a minute: it measures the MCP path's latency, not the MCP route's 10 a second limit (which #209 load-tested).

## Results

See the latest entry below. Each run's numbers are also on #168.

### 2026-12-05: first run at prod's limits

**Setup:**

- **Stack:** `jobdeputy-dev-load-iad`, deployed with `-c throttle=prod` from this branch, then destroyed.
- **Accounts:** 3 fixed accounts, each seeded in 27 s. Each held a 100-job list run (all on one company, since the test site has one host), 10 matches, 3 applications and the `test` grant.

**Steady (passed):** web reads at 45 a second and MCP tools at 45 a minute, for 10 minutes. That made 27,493 requests, with **0 failed, 0 throttled, 0 5xx** and none dropped.

| Kind | p50 | p95 | p99 | max |
|---|---|---|---|---|
| web (all routes) | 92 ms | 196 ms | 399 ms | 1.69 s |
| MCP (all tools) | 184 ms | 400 ms | 765 ms | 816 ms |

| Route or tool | p50 | p95 | p99 |
|---|---|---|---|
| `GET /me/matches` | 110 | 246 | 477 |
| `GET /me/applications` | 102 | 206 | 412 |
| `GET /me/jobs` (50 a page) | 94 | 186 | 394 |
| `GET /me/jobs/:jobId` | 90 | 185 | 393 |
| `GET /me/profile` | 91 | 184 | 368 |
| `GET /me/crawls` | 90 | 188 | 380 |
| `GET /me/grants` | 90 | 185 | 370 |
| `GET /me/documents` (extension) | 90 | 184 | 387 |
| `GET /me/applicant` (extension) | 91 | 187 | 379 |
| `GET /me/questions` (extension) | 92 | 192 | 380 |
| `list_matches` | 185 | 719 | 793 |
| `list_applications` | 166 | 290 | 505 |
| `get_profile` | 144 | 361 | 681 |
| `get_overview` | 236 | 406 | 515 |

The maxes above 1 s (up to 1.69 s) are single cold starts during the run. An MCP call takes about twice a web read, because the MCP function runs the same route handler in process after its own token check, grant check and counters.

**Above the limit (fails, as meant):** web reads at 70 a second for 2 minutes made 8,431 requests. **26.9% were refused with 429**, the expected share above the stage's 50 a second (20 of 70 is 28.6%, less the burst). There were **0 5xx**, and the latency of the requests served didn't move (p50 91 ms, p95 207 ms, p99 412 ms). Past prod's limit, people get a fast "try again" and the app stays healthy.

**What this says for launch:**

- **The ceiling is the gateway, not the app.** Prod serves 50 signed-in requests a second with p99 under 0.5 s, and the functions and tables showed no strain at that rate (no 5xx, no throttling below the limit). That covers the launch guess about 10 times over (#168: about 10 a second at peak with 200 daily users), as the maintainer asked.
- **Raising the limit later is a deploy** (`STAGE_THROTTLE` in `infra/lib/cell-stack.ts`), once the alarms show steady growth toward it. Re-run this test at the new limit first.
- **Not measured here:**
  - many accounts at once, where the 3 accounts here are harsher per account;
  - crawl, tailoring and AI bursts (each person's own caps hold them, and the queues are alarmed);
  - the MCP route's own limit, which #209 tested.

**Cost of the session:** about 40k API requests, 400 crawl runs to seed (no AI), and the stack for about an hour. Under $1 in total. Cognito: the stack's 3 fixed accounts only.
