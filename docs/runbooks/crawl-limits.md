# Runbook: changing the crawl limits

Each user may start a limited number of crawls per day (UTC), and have a limited number **in progress at once** (`maxActive`, admin level only). Two levels decide the daily number ([0007](../decisions/0007-crawler.md), [T06c](../tasks/t06c-crawl-limits.md)):

- **Admin, per cell:**
  - a default (for users who never chose a limit) and a maximum;
  - kept in SSM Parameter Store as `/jobdeputy/<stack>/crawl-limits`, for example `/jobdeputy/jobdeputy-dev-iad/crawl-limits`.
- **User:**
  - their own limit, up to the maximum (`PUT /me/crawl-settings`).
  - The limit applied is `min(own limit or default, maximum)`, so lowering the maximum always wins.

Users see all of it in `GET /me/crawl-settings`: the limit that applies, the default, the maximum, today's use, and the reset time.

## Change the limits (no deploy)

```sh
aws ssm put-parameter --overwrite \
  --name /jobdeputy/jobdeputy-dev-iad/crawl-limits \
  --value '{"dailyDefault":20,"dailyMax":50,"maxActive":1,"platformRunsPerWeek":1,"platformRunsPerMonth":4,"companyJobsDefault":3,"companyJobsMax":10,"jobExpiryDays":7,"relevanceMaxJobs":50,"relevanceMinScore":30,"listsPerDay":2,"listCompanies":20}' \
  --profile jobdeputy-dev-iad
```

This writes the whole setting: any field left out (`premium`, `costMode`, `lowCost`) goes back to its default, so a paused or low-cost stack would quietly return to normal. Read the current value first (`aws ssm get-parameter --name … --query Parameter.Value --output text`) and change only what you mean to; set the cost mode with `scripts/cost-mode.sh` (see Cost modes below).

- **Rules:** the daily values are whole numbers from 1 to 1000, and the default can't be above the maximum. `maxActive` is 1 to 20 (default 1 if left out; raise it when users need to submit several pages at once). Past it, a submit gets 429 `too-many-active-crawls` with `Retry-After: 30`.
  - An invalid value is ignored: the API uses the built-in defaults (20 and 50) and logs an error (`Invalid crawl limits setting`).
- **When it takes effect:** within 5 minutes (the API's cache). Nothing needs restarting.
- **Check it:** sign in and call `GET /me/crawl-settings`. `defaultLimit` and `maxAllowed` show the new values.

- **Free platform AI runs** (T08b3, [0009](../decisions/0009-llm-architecture-and-own-keys.md)): `platformRunsPerWeek` (0 to 100, default 1) and `platformRunsPerMonth` (0 to 400, default 4) per user. A run is one crawl's AI work with the platform model, counted when it is submitted (ISO weeks from Monday 00:00 UTC; calendar months). Past either, a platform crawl gets 429 `platform-ai-limit-reached`; the user can use their own key or `aiSource: none`. If left out, the defaults apply. Set 0 to stop free AI runs (for example if the platform model costs too much).

- **Jobs shown per company** (T08c, [T08 direction](../tasks/t08-relevance-filter.md)): `companyJobsDefault` and `companyJobsMax` (1 to 100; 3 and 10 if left out, #49; the default can't be above the maximum). A user may choose up to the maximum (`companyJobsLimit` in `PUT /me/crawl-settings`); the rest are hidden as `over_limit`. A lower value applies to `GET /me/companies` at once (within 5 minutes), and to which jobs are hidden from each company's next crawl.
- **Days before a hidden job is deleted** (T08c): `jobExpiryDays` (1 to 90, default 7). Applies to jobs hidden or closed from then on; a job already hidden keeps its date. The crawl worker reads the setting too (same 5-minute cache).
- **Jobs the AI scores per crawl** (T08d): `relevanceMaxJobs` (1 to 50, default 50). The best candidates first (shown ones, then the rest); the others keep the keyword filter's verdict. At most 50, because it fixes the worst case of model calls per crawl (6 task calls, 18 model calls).
- **Lowest score shown** (T08d): `relevanceMinScore` (0 to 100, default 30). A job the AI scores lower is hidden (`llm_low_score`) and expires like other hidden jobs. Applies from each crawl's next scoring.
- **List runs** (#50): `listsPerDay` (0 to 10, default 2; 0 turns list runs off: submits get `409 lists-turned-off`) and `listCompanies` (1 to 50, default 20). A list run also counts as 1 crawl toward the daily limit and holds the user's one active slot while its companies are crawled, at most 3 at once. A change applies to the next list run.
- **Company cooldown** (#52 PR E, [0013](../decisions/0013-apply-flow-rules.md)): `applyCompanyLimit` (1 to 100, default 3) applications to one company in `applyCooldownDays` (1 to 365, default 30) rolling days; past it, marking another of its jobs applied gets `409 cooling-down`, and Matches shows `Cooling down until <date and time>`. Applies at once (within 5 minutes) to every company, counting the applications already made (each is kept 365 days, so a longer window counts them too).
- **Platform tailored résumés** (#51, [0015](../decisions/0015-ats-match-score-and-tailored-resumes.md)): `platformTailoringsPerMonth` (0 to 1000, default 10) per user and calendar month (UTC). Runs with the user's own key are not counted. Past it, a tailoring request gets 429.
- **AI agents' calls** (#241, [0027](../decisions/0027-agent-grants-in-a-table-of-their-own.md)): `agentCallsPerMinute` (1 to 120, default 20) and `agentCallsPerDay` (1 to 20000, default 1000; premium 3000) tool calls per grant, in a UTC minute and a UTC day. The same two numbers limit a person's typed searches in the web app (#875, `GET /me/open-jobs`), counted apart. Past them an agent gets the tool errors `rate_limited` (with `retryAfter`) or `limit_reached` (`limit: calls_per_day`, `resetAt`). An agent's searches count toward the person's own daily crawl limit, not a separate one. Other MCP apps, which share the `generic` platform (#246), get half of each (rounded down, at least 1). Raise the minute limit only after a load test (the prod MCP route is throttled at 10 a second, burst 20). How often agents hit them: the saved CloudWatch Logs Insights query `<stack>/agents-by-outcome` (calls per hour by `outcome`; #242).
- **Chat messages** (#857, [0036](../decisions/0036-in-app-chat-on-the-persons-own-key.md)): `chatMessagesPerDay` (1 to 1000, default 50) messages to the in-app chat per person and UTC day, the same for premium. Past it, 429 `chat-daily-limit`, which says when more can be sent. The 5 a minute are fixed in code. To stop the chat, use the `paused` mode below; 0 is not accepted. Only where the chat is on (not in prod yet).
- **Interview practice** (#1213, [0038](../decisions/0038-interview-practice-in-the-app.md)): 40 steps per person and UTC day (five whole practices), 8 in low-cost mode, 5 a minute: all fixed in code (`packages/shared/src/practice.ts`). `paused` stops it. Only where the chat is on (not in prod yet).
- **Auto-apply's minimum gap** (#248, [0028](../decisions/0028-auto-apply-for-one-trusted-agent.md)): `autoApplyMinGapSeconds` (0 to 86400, default 300): how long after an application packet an assistant's record of the application must come to count toward auto-apply's clean streak. A record sooner than this resets the streak (an assistant that records at once can't have waited for the person to check). Raise it to make the streak stricter; it never makes anything automatic.

## Cost modes (#275)

The setting's `costMode` says how much the platform may spend, for everyone (premium too), within the 5-minute cache and with no deploy ([0005](../decisions/0005-pre-launch-cost-guardrails.md)):

| Mode | What changes |
|---|---|
| `normal` (default, also when the field is missing) | Nothing. |
| `low-cost` | A search that only defaulted to the platform model runs with keyword matching (no free AI runs are left). Each costly limit becomes the lower of its value and the `lowCost` block's (built in: `dailyDefault` 3, `dailyMax` 5, `platformRunsPerWeek` 0, `platformRunsPerMonth` 0, `listsPerDay` 0, `platformTailoringsPerMonth` 1, `relevanceMaxJobs` 20, `agentCallsPerDay` 300, `chatMessagesPerDay` 10). Never raises a limit. Past a limit, the usual 429s; agents get `limited` or `limit_reached`. |
| `paused` | As low-cost, and no new search, tailored résumé, cover letter or answer drafts starts, and the in-app chat takes no message: 429 `cost-paused` (`Retry-After` 3600); agents get `limited` (reason `cost-paused`). Reads, saves and stage changes still work; work already queued finishes. |

Set it with the script (keeps every other field, prints the mode before and after):

```sh
scripts/cost-mode.sh jobdeputy-dev-iad low-cost --profile jobdeputy-dev-iad
scripts/cost-mode.sh jobdeputy-dev-iad normal --profile jobdeputy-dev-iad
```

A mistake elsewhere in the setting falls back to the defaults but keeps a valid `costMode`, so a typo never lifts a pause. A failed read of the setting (throttling) uses the last setting read, its mode included; only before any read has worked does it use the built-in defaults (mode `normal`), for that one request. The `lowCost` values can be changed in the setting like any other (each within the same bounds as its normal field). When to switch: the budget alerts in [alarms.md](alarms.md).

## Premium tier (#74)

Members of the Cognito group `premium` get their own values for a few limits; every other limit is the same for everyone. Set them in the same parameter, under `premium` (each one left out takes the built-in premium value):

```json
"premium": {"dailyDefault":50,"dailyMax":50,"platformRunsPerWeek":30,"platformRunsPerMonth":100,"listsPerDay":10,"platformTailoringsPerMonth":100,"agentCallsPerDay":3000}
```

- Same ranges as the free values above. A mistake inside `premium` (an unknown key, a value out of range) only drops the premium block: premium users get the built-in premium values, free users keep theirs, and the API logs `Invalid premium limits`. Check the logs after an edit.
- A premium user always gets **the higher** of each premium and free value, so raising a free limit never leaves premium users below free ones. So a free 0 with a premium value makes a feature **premium-only**; to turn a feature off for **everyone** (list runs, platform AI runs, platform tailorings), set it to 0 in both the free values and `premium`.
- A premium `dailyDefault` above the premium `dailyMax` is lowered to it (not refused).
- **Dev:** keep at least one premium value (daily default or AI runs) above the free one; the integration test `premium.test.ts` checks that a member gets more somewhere and never less. A new stack starts with the free 20 and the built-in premium values, so this holds unless someone edits the parameter.

### Add or remove a premium user

In the user's home cell (its pool ID is the stack output `UserPoolId`). Never put a user's email in code or config.

```sh
aws cognito-idp admin-add-user-to-group \
  --user-pool-id <UserPoolId> --username <email> --group-name premium \
  --profile jobdeputy-dev-iad
# Remove: admin-remove-user-from-group with the same arguments.
```

- **When it takes effect:** the tier is read from the user's access token, so a change applies when they next get a token: within 1 hour, or at once if they sign out and in. Their existing usage counts carry over.
- **Removing someone at once is not possible:** a token they already hold keeps the premium limits until it expires (at most 1 hour). `admin-user-global-sign-out` stops new tokens but does not end that one.
- **Check it:** `aws cognito-idp admin-list-groups-for-user --user-pool-id <UserPoolId> --username <email>`, and the user's `GET /me/ai-usage` shows the premium `perWeek` and `perMonth`.

## Notes

- The value in `infra/lib/cell-stack.ts` is only the initial one. CloudFormation leaves the parameter alone on later deploys, unless that value in the code changes; then the deploy resets it. To change the limits permanently for every new cell, change the code as well.
- Crawls already started today still count. A lower limit takes effect from the next submit, so a user who has already passed it simply can't start more today.
- Limits for one specific user, set by an admin, are not supported yet (they need an admin screen); the premium group is the only per-user switch.
- **Dev:** the integration tests start about 10 crawls with one test user, so keep the dev daily default at 10 or more. Otherwise the Nightly run fails with 429. The tests read `maxActive` and submit in batches, so any value works for it.
