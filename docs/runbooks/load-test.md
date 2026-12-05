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
