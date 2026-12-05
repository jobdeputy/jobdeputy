# Load test (#168)

How to measure the app at prod's limits without prod, and the latest results. The test itself is described in [testing.md](../testing.md#load-tests).

## Why a personal stack

The shared dev stage allows 5 requests a second, so a load test there only measures the throttle. A personal stack deployed with `-c throttle=prod` gets prod's API limits: 50 requests a second (burst 100) for the signed-in routes and 10 (burst 20) for `POST /mcp`. Everything else about it is a dev stack. The flag is refused for shared and PR stacks, and an infra test holds that. The dev account's Lambda concurrency is 1,000 (raised 2026-11-30), so the functions aren't the cap.

## Run it

1. Deploy a load stack of your own:
   `cd infra && pnpm cdk deploy -c stage=dev -c owner=load -c throttle=prod --profile jobdeputy-dev-iad jobdeputy-dev-load-iad`
2. Run the test with k6 1.8.3 on your `PATH`:
   `JD_STACK=jobdeputy-dev-load-iad JD_LOAD_USERS=20 JD_LOAD_RATE=45 JD_LOAD_MCP_RATE=5 JD_LOAD_DURATION=10m AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/integration-tests test:load`
   - It makes and seeds the users first (a few minutes: each runs a list crawl of the test site, with no AI), then runs k6, then deletes the users.
   - It prints p50, p95 and p99 per route and per tool, and fails if a threshold is crossed.
3. Destroy the stack when done, since it holds a user pool and tables:
   `cd infra && pnpm cdk destroy -c stage=dev -c owner=load -c throttle=prod --profile jobdeputy-dev-iad jobdeputy-dev-load-iad`

**Cost:** under $1 a run (no AI calls; API Gateway, Lambda and DynamoDB on demand). Each run makes up to 20 Cognito users in the stack's own pool, which count as monthly users of the dev account (the budget alert is at 2,000).

## Results

See the latest entry below. Each run's numbers are also on #168.
