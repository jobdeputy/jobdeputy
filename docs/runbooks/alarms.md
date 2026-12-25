# Runbook: alarms and what to do

Alarm emails go to the addresses in the `JD_ALERT_EMAIL` secret (GitHub `dev` environment). Alarms exist on the shared stacks (`jobdeputy-dev-iad`, and the prod cells at launch). Personal and PR stacks have none (nobody is subscribed there).

AWS profile for all commands below: `--profile jobdeputy-dev-iad` (dev) or the prod account's profile.

## Queue health emails

Since T08d1 one check watches every worker queue, instead of a CloudWatch alarm per queue (a metric-math alarm is billed per metric, so merging alarms saved nothing). The `QueueHealth` checker runs every 5 minutes in shared stacks and emails the alarm topic **only when a queue's health changes**:

- Subject `[<stack>] Queue health: N queue(s) need attention`: one line per new problem: dead letters (below), or a backlog (further below).
- Subject `[<stack>] Queue health: all queues back to normal`: the problems are gone (for example after a redrive).

A problem that stays is not emailed again. It reads only free SQS counts, so a "backlog" means messages have been **waiting to be received without a break** for longer than the queue's limit (the age of the oldest message is a paid metric to read). Its memory is the SSM parameter `/jobdeputy/<stack>/queue-health` (do not edit; deleting it only means the current problems are emailed again).

**`…QueueHealthCheckerErrorAlarm…`** (a CloudWatch alarm): the checker itself failed, so queues are not being watched. Read the `QueueHealthChecker` function's logs (an AWS error, a queue it may not read, or a bad state value). Fix it; until then, check the dead-letter queues in the SQS console.

## Dead-letter queue not empty

Queue health line: `<queue>: N message(s) in the dead-letter queue (work failed after all retries).`

**Meaning:** a job failed 3 times and was parked in the dead-letter queue (DLQ). Nothing is lost; the message waits there for 14 days.

1. **Read the parked message** (it holds only IDs, never user data):

   ```sh
   aws sqs receive-message --queue-url <queue-url>-dlq --max-number-of-messages 1 --visibility-timeout 30
   ```

2. **Find the error** in the worker's logs (CloudWatch Logs, log group of `PingWorker`, `DocumentsWorker`, `DeletionWorker`, or `CrawlWorker`), around the time of the alarm. Search for `"level":"ERROR"` or the ID from the message.
3. **Fix the cause** (a bug: fix it in a PR; a temporary AWS problem: nothing to fix).
4. **Retry:** in the SQS console, open the DLQ and choose **Start DLQ redrive** (back to the source queue). Workers are safe to repeat.

**Priority by queue:**

| Queue | What is at stake | Priority |
|---|---|---|
| `account-deletions` | A user's data may not be fully erased: a legal obligation (right to erasure) | **Same day.** Fix, redrive, then verify with [account-deletion.md](account-deletion.md#checking-that-an-account-is-gone). |
| `document-scans` | A résumé is stuck or failed; the user sees "failed, upload again" | Within a day |
| `crawls` | Our own failure (a bug, S3 or DynamoDB errors) 3 times in a row. Sites that block us, time out, or are down never reach the DLQ: those crawls end as `failed` with a reason. The crawl already shows `failed` (`internal`), so the user can submit again. | Within a day. After a fix, submit again rather than redrive: a redriven message finds the crawl finished and does nothing. |
| `relevance` | AI scoring failed 3 times in a row for a reason the worker did not expect (not a provider outage or a bad key: those end the run as `failed` with a reason). The crawl's jobs keep the keyword filter's verdict, so nothing is lost; its `relevance.status` stays `running`. | Within a day. After a fix, submitting the page again scores its jobs; a redriven message resumes the run where it stopped. |
| `catalog-visits` | A catalog visit failed 3 times in the visit worker (#372): it threw each time (the log lines `A catalog visit failed and will be delivered again` and `A catalog visit failed on its last delivery` have the error). The board usually stays `running` (`queued` if the visit was never taken) and the planner takes the visit back after 48 hours, so nothing is lost. A message whose third delivery could not be held (the warning `Could not hold a visit message on its last delivery`, then SQS's error) arrives here too, with its visit already given back to the next wave and its board `idle` ([catalog.md](catalog.md)) | Within a day. Fix the cause; a redrive is optional, the planner queues the board again anyway |
| `catalog-visits-pipe` | The Pipe could not send a queued board to the visit queue (for example a `lane` SQS refuses as a message group). The parked message holds only a position in the table's stream, which expires after 24 hours: it cannot be redriven | Within a day. Find the board in the planner's logs ([catalog.md](catalog.md#the-planner)), fix its row, and delete the parked message; the planner takes the visit back after 48 hours |
| `catalog-publish` | The publisher gave up a batch of the `catalog-jobs` stream after 40 tries (#382): the published files miss what those records changed (a new job not yet shown, a closed one still shown). The parked message holds only the batch's place in the stream, which expires after 24 hours: it cannot be redriven. The function's log has one `Catalog publish` line per try, with `failed` (the countries and fields, `archive` or `descriptions`) and `error` | Within a day. Read the error in the log group of `CatalogPublisherFn`. `Not a snapshot file`: a published file is damaged, and every batch that touches it will fail; do not edit or delete it by hand (the manifest and its files must agree): run the weekly repair now ([below](#the-catalogs-weekly-repair)), which removes the file and builds it again. `Not a snapshot manifest`: the repair does not mend a manifest; open an issue and leave the files as they are. Anything else (S3 or DynamoDB errors, a timeout): nothing to redo by hand, the weekly repair makes the files whole (run it now if a week is too long to wait); purge the queue once the cause is gone |
| `catalog-repair` | A run of the weekly repair of the published job files failed (#382): it threw, ran out of memory, did not finish its pass over the table in time, could not repair a country and field, or could not archive the closed jobs about to expire. The log group of `CatalogRepairFn` has the error; a run that got as far as its report logged one `Catalog repair` line, with `failed` naming what it could not repair and why | Within a few days: the files are as good as the publisher left them, and the next run is a week away. Follow [the weekly repair](#the-catalogs-weekly-repair). Don't redrive this queue: a leg that started holds a claim for a day, and its event redriven then runs nothing (a WARN line `Catalog repair leg already claimed`, whose `goOn` is the event to start instead). Start the run again by hand with the event its email or that line gives (`from`, `family`, and `shards` or `massRemovals` when there); a leg that failed before it logged anything (Lambda could not start it within 15 minutes, or a first leg that threw early) has none: start it with `{}`, or from where the leg before it stopped (its line's `stoppedAt` and `stoppedFamily`, and `shards` when it stopped in that step; or the `from` and `family` in the failure message's `requestPayload`). An ERROR line `Catalog repair leg could not take its claim` (counted in the next daily report, which asks about it, and is sent for it alone) carries its own `goOn`: start that only if the leg has no `Catalog repair` line within 20 minutes (another copy may have run it). A WARN `already claimed` needs nothing once the leg's own line is in the log, which can take up to 15 minutes; start its `goOn` only if none comes within 20 minutes. The message leaves the queue by itself after 6 days |
| `catalog-report-failures` | The catalog's daily report failed (#383): a Logs Insights query failed or took over 90 seconds, a trip mark could not be read, or the email could not be sent. The parked message is Lambda's record of the failed run, with the error. Nothing is lost but that day's email | Within a few days. Read the `CatalogMonitoringReport` function's logs, fix the cause (no redrive: the next day's run reports the next day; the dashboard shows the missed one). The message is kept 20 hours, so a report that fails again the next day is emailed again |
| `daily-picks` | A person's daily top 3, or the day's planning, failed 3 times (#551): nothing was saved. See [daily-picks.md](daily-picks.md#messages-in-the-dead-letter-queue) | Within a day |
| `ping-jobs` | Test scaffolding only | Whenever convenient; usually from a forced-failure test |

## Queue backed up

Queue health line: `<queue>: messages have been waiting for over N minutes (worker stuck, throttled, or not running).`

**Meaning:** messages have waited, without a break, longer than that queue's slowest normal path (crawls 15 minutes, documents 30, AI scoring 30, account deletions 60; key checks and ping jobs are checked for dead letters only). The worker is stuck, throttled, or failing slowly; users see crawls stuck in `queued`, résumés stuck in `pending`, or, for deletions, data not yet erased.

1. **Is the worker running?** Check its Lambda metrics: `Throttles` (the account's concurrency limit, #35), `Errors`, and `Duration` near the timeout.
2. **Throttled:** raise the account's concurrency limit, or find what else is using it (a burst of API calls, another stack's tests).
3. **Errors:** read the worker's logs, as for a dead-letter alarm above. Messages that keep failing will reach the DLQ.
4. **Account deletions: same day.** When the queue drains, check each affected account with [account-deletion.md](account-deletion.md#checking-that-an-account-is-gone).

The queue health check exists in shared stacks only: personal and PR stacks have no subscribers.

**Not alarmed on purpose:** the sign-up check (`PreSignUp`) refuses reserved test domains by throwing an error (Cognito requires this), so its error count includes every refusal, including the Nightly test's. It is 10 lines of pure logic, unit-tested and exercised nightly; alarming only on unexpected errors would need a paid custom metric.

## API server errors (5xx)

`…ApiServerErrorAlarm…`

**Meaning:** at least one API request failed with a server error in the last 5 minutes. Users may be affected.

1. Find the failing Lambda: search the API functions' logs (`MeApi`, `ProfileApi`, `DocumentsApi`, `CrawlsApi`, `AuditApi`, `PingApi`) for `Unhandled error`. Each entry has the request ID and the error.
   - **No `Unhandled error` anywhere?** The 5xx came from API Gateway itself: check the Lambda `Throttles` metric (the account's concurrency limit) and API Gateway's own limits.
   - **From `McpApi`, a 503?** Agents couldn't be checked: `Grant check failed` (the agent-grants table) or `Agent call count failed` (the usage counters), or `MCP token check failed` (Cognito's signing keys couldn't be fetched; a token from another issuer has answered 401 since #1100, and before that it answered 503, as on 2026-12-24 08:46 UTC). The saved query `<stack>/agents-by-outcome` shows how many calls got `grant_check_unavailable`.
   - **From `FirstJobsApi`, or `McpApi`'s `search_jobs`: a 503 `catalog-unavailable`?** Look for `Could not read the catalog switches`: SSM gave no answer in 3 seconds, not even to a second read started after 1 (#947). Every switch reads as off for 30 seconds, then it is read again.
   - **A function that ran for its whole time limit (`Duration` 10000 ms) right after a cold start?** A setting's read from SSM was stuck. The settings in `packages/db` start a second read after 1 second (`second-read.ts`, #947); check that the function reads its setting through one of them.
   - **Agents' reads missing from people's audit logs?** Search the `McpApi` logs for `Agent read audit failed` (#274). No alarm watches it: the read still answered, and the daily `agent.read` summary is retried on the next read. A lasting failure (a lost `PutItem` on `usage` or `audit`, a wrong table name) means no summaries: fix the role or the environment, then nothing else is needed. The deployed `grants.test.ts` checks the summary on every PR.
   - The dev test site's deliberate errors (its "site that is down" page answers 503) never trigger this alarm: the test site is a separate API that no alarm watches (fixed on 2026-09-29, after it caused false alarms on every merge).
2. **Right after a deploy?** Revert the last PR (a new PR with `git revert`), which deploys the previous version, then investigate.
3. **Not after a deploy?** Check the AWS Health Dashboard for the Region and the throttling limits (API Gateway, DynamoDB, Cognito).
4. Add a test that reproduces the error, with the fix, in the same PR.

## A report of a problem wasn't emailed

`ReportAlertNotSentAlarm` (shared stacks): a person sent a report (#164), and it was stored, but its email didn't go. The reports API logged `Report saved, but its alert was not sent` with the report's ID.

1. Find the report: the log line has its `userId` and `reportId`, the `reports` table's two keys.
2. Read it there, and act on it as on an emailed one.
3. Why the send failed is the line's `error` (for example the topic's policy, or SNS throttling). Fix that.

This alarm notifies through the same topic, so if the topic itself is broken (its policy, or the topic deleted), this alarm can't email anyone either. The reports are still stored, and the `ReportAlertNotSent` metric shows them in CloudWatch.

## Catalog planner failed

`…CatalogVisitsPlannerErrorAlarm…`

**Meaning:** two runs in a row of the catalog planner (twice an hour, shared stacks) failed: it could not read its settings, or could not write some visits. One failed run does not alarm, as the next run is its retry. What the logs say and what to do: [catalog.md](catalog.md#the-planner).

## A catalog visit has waited a day

`…CatalogVisitsOldestVisitAlarm…`

**Meaning:** the oldest message of the visit queue is a day old (shared stacks). The visit worker is failing, throttled or stuck, or one host's lane holds more than a day of visits. What to look at: [catalog.md](catalog.md#the-visit-worker).

## A catalog adapter switched itself off

`…CatalogVisitsAdapterTrippedAlarm…`

**Meaning:** one platform's feed stopped reading on many boards within an hour, so its adapter is off until a person clears it. Nothing of that platform is read meanwhile; its jobs stay as they are. What to do: [catalog.md](catalog.md#an-adapter-that-switched-itself-off).

## The catalog's weekly repair

Not an alarm: an email through the alarm topic about a run of `<stack>-CatalogRepairFn…` (Sundays 14:20 UTC on the shared stacks, #382; a run started by hand emails too), subject `[<stack>] Catalog repair: …`. While the catalog is switched off (`enabled: false` in its switches) a shared stack's run does nothing and logs `skipped: switched_off`. The repair compares the published job files (`catalog/snapshots/`) with the `catalog-jobs` table and puts right what differs. It emails only when a person should know; a run that found the files right, or only changes less than an hour old, sends nothing.

**What to do, by subject:**

- **`N jobs were not in step with the table`:** the publisher missed changes, and they are put right now; nothing to mend. Find out why they were missed. The first run on a stack reports every job written more than a day before the publisher's first deploy: expected, once. Otherwise look for a `catalog-publish` email in the days before (a batch the publisher gave up: these are its jobs), and at the publisher's log for errors. With neither, open an issue with the email's text: the publisher lost changes without failing.
- **`N files were built again`:** a file could not be read. It was removed and built again from the table, so every job in it is "new" to readers once more (the email says how many jobs were put back; they are not counted as differences). Open an issue with the file's key: something wrote a file that is not one (S3 does not damage objects by itself).
- **`the run stopped early`, from a leg the switches stopped:** a run's leg was to start while the catalog was switched off (the legs before it ran out of time). Its log line says `skipped: switched_off` with the run, the leg and where it stopped, and the next daily report reads it as the run's last line (`stopped early (switched_off)`). Start it by hand with the event the email gives once the catalog is on again, or leave it to next week's run.
- **`the run stopped early`:** it had read 100,000 jobs one by one (a first run on a large stack, or a publisher that has been failing for long), or it ran out of time four times over, or a leg stopped where it began (its email says which): a run whose 15 minutes are nearly up starts its own next leg from where it stopped, with no email for that, and only the fourth leg asks a person (each leg's log line has the `run` it belongs to and its `leg`). What it did is done. The email names the country and field where it stopped, and the family in it; start it again by hand from there with the event it gives (`{"from":"us/it","family":"software"}`; without `family` it starts at the country and field's first family; with `"shards":true`, as an email gives it when the run stopped in the step that changes shard counts, it compares nothing there again and goes on with that step) (such a run goes on to the last country and does not start over), until an email no longer says so: `aws lambda invoke --function-name <CatalogRepairFn's name> --invocation-type Event --cli-binary-format raw-in-base64-out --payload '{"from":"us/it"}' /dev/null` (the function's name is on the stack's Lambda page; an `Event` call returns at once and the run takes up to 15 minutes; without a payload it starts from the first country).
- **`N could not be repaired`:** the email names each country and field with its reason (`the next leg could not be started`: the run was out of time and could not start itself again; go on by hand as for a run that stopped early, and look at the reason, which is Lambda's), and the `catalog-repair` queue email follows. `Not a snapshot manifest`: the manifest is damaged; the repair does not mend it, because the numbers readers hold are in it. Do not delete it or its files; open an issue. `The snapshots of … kept changing under the write`: the publisher was writing the same files throughout; run the repair again. `N of the M lines of <family> would be taken out: more than a run removes unasked`: the table says that over half of a family's published jobs (at least 50) are closed or gone, though the publisher never said so. Before anything else, check that the function reads the right table (`CATALOG_JOBS_TABLE_NAME` on its page) and that the table was not restored or emptied; the files are untouched. If the table is right and the jobs really are closed, start the run by hand with `--payload '{"from":"<country>/<field>","massRemovals":true}'`. Anything else (S3 or DynamoDB errors): run it again once the cause is gone. If the email also lists files that "were removed, and the new file could not be written", run it again now: until a run writes them, their list names a file that is not there and readers get none of its jobs. `archive: …`: the run could not write the summaries of the closed jobs about to expire (`catalog/archive/<yyyy-mm>/<dd>/expiring-<day of the run>.jsonl.gz`) or read or write its marker; the files were repaired all the same. Run it again once the cause is gone, and soon: the email says how many days are left and the first of them, and until a run does them, closed jobs that expire on those days are archived only if the publisher sees their delete. Every run covers today and the next eleven days anew, so a run within four days of the failed Sunday leaves no day uncovered (a job whose closing was written days after the time it carries has that much less margin: the sooner the better).
- **`the archive of closed jobs came N day(s) late`** (or that sentence in another email): N days began before any run had covered them, because a Sunday's run failed or did nothing (the catalog was switched off) and none was started by hand within four days. Nothing to do now: the run did what was still in the table, and the jobs that were already deleted are in the archive if the publisher saw their delete (check the `catalog-publish` failure queue for those days).
- **`N description file(s) are missing`** (or that sentence in another email; checked once a run, by its first leg): those jobs serve their description (`fetched`, `kept` or `stale`) but its file under `catalog/descriptions/` is not there, so readers get no text. The repair does not fix it (it writes no table). Look at the named jobs' last visit lines for a failed description write; a visit fetches the text again once the job is wanted. Many at once: look for something that removed files.
- **Daily report: `ran out of time before it had checked the description files`:** the first leg's pass and archive used its time, so the check did not run (or did not finish listing). Once is nothing; every week means the table has outgrown a leg: open an issue to give the check its own leg.
- **`descriptions: N of the M description files would be removed`** (under `could not be repaired`): more than a tenth of the description files, or more than 5,000 (and at least 50), have no job in the table, so none was removed. Check that the table is whole (a pass cut short, or a table restored). If the files really are orphans, start a run by hand with `{"massDescriptionRemovals": true}` (its own flag: `massRemovals` does not lift this hold).
- **`the archive of closed jobs has days left to do`** (or that sentence in another email): the run's time was nearly up before it had done all its days. Start a run by hand, as for a run that stopped early.

Running it by hand is always safe, also while another run or the publisher is at work: it changes only what differs from the table, by the publisher's own rules, removes a file only while it is still the damaged object it read, and a second run right after a first changes nothing.

A run also changes a family's shard count when its size asks for it, and removes old shard files the manifest no longer names (those of the count before, at the first weekly run that comes two days or more after the change, so normally a week or two later). Neither is emailed: the run's `Catalog repair` log line has them as `resharded` (for example `us/it/software: 1 to 2`) and `orphans` (how many files were removed), and as `reshardLeft` the families whose count should have changed and did not, each with why. `contended` (the publisher kept writing), `busy` (another run held the family's lock) and `time` (the run's time was nearly up) mean nothing is wrong with the files, and the next run tries again. After `time`, the leg usually stops at that family and the run's next leg tries it first; a run started by hand from that leg's email does the same. `unreadable` means the manifest, the family's entry or one of its shard files was missing or damaged when the change read it: look at the same run's `rebuilt` and `unbuilt`, which say what the repair did about the file. `invalid` means the count rule gave no whole number, which is a bug: open an issue. `markedLeft` lists one-shard families whose own file still says `old` in its header after the run (the write that takes the mark off kept losing to the publisher, or another run held the lock): the family is published as usual, the next run takes the mark off, and only if the manifest were lost in between would the family start anew from the batch. If a family's count changes week after week, or stays in `reshardLeft` or `markedLeft` week after week, open an issue. Never remove a manifest: nothing brings it back (the bucket keeps no earlier versions). If one is removed, the publisher's next batch writes a new one within minutes. A family whose `1-0` file is there and does not say `old` in its header (one that has one shard, as a rule) is taken up again as it was. Any other family (one with more shards, or one whose run died while changing its count) starts anew as one shard with the batch's jobs: the weekly run puts the other jobs back and emails them as differences, readers may not be told of jobs published in between as new (the family's numbers start below the markers they hold), and the files of the earlier count are written over or removed by a later run like any file no manifest names. A run changes no count and removes no file only while the manifest is missing when it reads it. A `reshard.lock` object next to a family's files means a run is changing its count; one left behind by a run that died is taken over after twenty minutes, so it needs no clean-up.

## The catalog daily report

Not an alarm: an email from `<stack>-CatalogMonitoringReport…`, once a day at 07:15 UTC (shared stacks, #383), subject `[<stack>] Catalog daily report: …`. It covers the 24 hours before it: visit runs per adapter and outcome (a long board's runs and a failed delivery count one each), jobs new, changed and closed, the new jobs left `unclassified`, the mass-close guard's hits, and an estimated cost. A day without any visit and without an adapter switched off sends nothing, so while the catalog is off there is no email, unless the publisher needs a look that day (a failed try, a late snapshot, records left out as unreadable, jobs written with no batch, or its log not read: it still works when no board is visited, because expired jobs leave the snapshot). The same totals, per day, are on the CloudWatch dashboard `<stack>-catalog`. With the publisher ([#382](https://github.com/jobdeputy/jobdeputy/issues/382)) it also says the snapshot's day (publisher batches, and how far the slowest was behind the table) and the weekly repair's last run.

**What to do:**

- **Subject `… N adapter(s) switched off`** (the "Needs a look" lines): the adapter's alarm fired when it tripped; this repeats it each day until it is cleared. Follow [catalog.md](catalog.md#an-adapter-that-switched-itself-off).
- **Many `failed` or `blocked` visits on one adapter**, though it has not tripped: open the dashboard's "Visits per day" chart for the day it began, then the worker's `Catalog visit` lines of that adapter (`why` is the board's `lastError`). A few `blocked` boards are normal (a site that refuses us is tried weekly); a sudden rise on one platform is a changed format or a block from AWS addresses: switch the adapter off ([catalog.md](catalog.md#switch-the-catalog-or-one-adapter-no-deploy)) and open an issue.
- **Mass-close guard hits:** a board listed far fewer jobs than it had, and the guard is waiting for a second read before closing them. Nothing to do unless the same board is held day after day (its list may now be cut off: look at its `Catalog visit` lines).
- **Unclassified share and titles:** of the jobs new that day, the share the classifier left `unclassified` (most jobs of other fields are, by design: only IT has a pack), and the 20 most common such titles listed by at least 3 boards ([#380](https://github.com/jobdeputy/jobdeputy/issues/380)). A rising share, or an IT title high on the list, means a field pack is missing titles: add a rule or an alias in a PR that raises `CLASSIFIER_VERSION`, then queue a reclassify run ([catalog.md](catalog.md#classifying-the-stored-jobs-again-380)). Nothing to do today.
- **Subject `… the classifier needs a look`, and the "Readers" line** (#380): the classifier threw on most of the list of some boards, so their visits were skipped (`classifier_failed`), or read on with those jobs unread by a board that stalled after 3 skips in a row (`stalled`, counted with the skips, every visit until fixed); or some boards had listed jobs it threw on, which are not written (any one board is enough: a small board all unread never skips). Follow [catalog.md](catalog.md#classifying-the-stored-jobs-again-380) ("Jobs the classifier cannot read") to find the boards, then fix the reader in a PR that raises `CLASSIFIER_VERSION`.
- **Subject `… N board(s) skipped for a busy lane`, and the "Skipped for a busy lane" line** (#452): visits stopped mid-way because their host's lane refused them a slot: other runners on the host (the import's checks, the Workday sites step) kept taking its slots (`lane_busy`), or another runner's 429 made the lane wait (`lane_waiting`). Such a skip counts nothing against the board, which stays due at the next wave, so this line is where a board that is never read shows. A few on a day an import ran are expected. The same boards day after day, with no import running: look at their `Catalog visit` lines (`skippedBusy`) and at what else reads that host; stop the import, or lower `--hosts`.
- **Subject `… the snapshot needs a look`, and the "Snapshot" and "Weekly repair" lines** (#382):
  - *N tries of a batch failed:* the line counts tries, not batches (a try that threw near the function's five minutes may show twice, as one thrown and one timed out) (one batch that fails is tried up to 40 times, ten minutes or so, before the stream gives it up; then the queue health check emails `catalog-publish`, above). Failures that stop by themselves (S3 was slow) need nothing. A try that threw has a `Catalog publish` error line (`failed` names the country and field, `error` the cause); one that timed out or died has only Lambda's own line (`Task timed out`, `Runtime exited`): a family's files may have grown too large for the function's time or memory, so look at the line's request for which batch it was.
  - *The snapshot was more than half an hour behind the table:* the line's age is the longest a batch's oldest record had waited since the table wrote it (`lagMs`). Five minutes is normal (the publisher waits that long for a batch to fill). More means a batch was failing, or the publisher was held up or throttled: look at the dashboard's "Snapshot age" chart for when, and at the error lines of that time.
  - *Jobs were written and the publisher finished no batch* (jobs of visits logged in the day's first or last quarter of an hour are not counted: their batch may be in the day before, or not logged yet): the publisher is not being started, or every try fails (the line above says so then). Check that its event source on the `catalog-jobs` stream is enabled (Lambda console, the `CatalogPublisher` function, Triggers), and its errors. The weekly repair puts the files right once the publisher runs again; run it by hand ([above](#the-catalogs-weekly-repair)) if readers should not wait.
  - *The publisher left N stream records out as unreadable:* a job in the table that the publisher's rules cannot read (an item written by hand, or by an older or newer writer). Its `Catalog publish` line has the count, and an error line before it names each record's keys. The weekly repair puts in what it can read; an item that stays unreadable is counted in its line (`unreadable`) and needs its writer fixed.
  - *The publisher's and the weekly repair's logs could not be read:* a Logs Insights query of the snapshot's failed or took too long; the rest of the report is as usual. Start the report again by hand ([catalog.md](catalog.md)); if it repeats, look at the report's own log.
  - *The weekly repair left N file(s) unwritten:* its last run could not write those files (S3, or a file changed under it); they stay wrong until a run writes them, so this is asked every day. Start the repair by hand (`{}`), and see its email's failures. Files it rebuilt are said on the day it ran.
  - *No weekly repair logged a run in the last 8 days, though the publisher was at work:* the Sunday schedule did not run it, or it died before logging (its failure queue says so), or the catalog was switched off on Sunday. Look at the repair function's log and its failure queue; the subject is then "the catalog's repair needs a look".
  - *The weekly repair started another leg that never logged a line:* a leg ran out of time and started the next, which did not log within 35 minutes: it died, or Lambda's queue held it past 15 minutes (a timeout or out of memory: its failure queue has the event). Start it by hand with that event's `from` and `family`, and look at the leg's own log. On a personal or PR stack there is no failure queue: the function's log alone says why.
  - *The weekly repair found differences, failed in part or stopped early:* asked for only in the report the day after the run (its own email came that day); the line stays all week. The line is the last run that logged its counts: a run that died before that, a timeout for one, is told by its failure queue's email, not here. Follow [The catalog's weekly repair](#the-catalogs-weekly-repair). The line repeats each day until the next run.
  - *`no run compared the files in the last 8 days`:* expected while the catalog is switched off or in the first week after it was switched on; otherwise the Sunday run failed (the `catalog-repair` queue email, above).
- **Estimated cost:** Lambda, and one write unit per job written or closed and per visit (the least each takes), at on-demand prices; lanes, S3, queues and logs are not counted. When it rises past what the stage's estimate allows, read the bill (Cost Explorer) and consider the cost mode ([crawl-limits.md](crawl-limits.md#cost-modes-275)) or switching the catalog off.
- **No email on a day the catalog is on:** the report failed (the queue health check emails `catalog-report-failures`, above), or there was no visit at all (the planner's alarm, or the switches).

## Test-data reaper failed or found leftovers (dev only)

`…TestDataReaperAlarm…`

**Meaning:** either the daily reaper broke, or it **found leftover data and already requested its deletion**. Leftovers mean something leaked.

1. Read the reaper's log for the run (log group of `TestDataReaper`):
   - `LeftoversFoundError: Requested deletion of X stale test login(s) and Y orphaned account(s)`: **cleaned up already**. Find out why:
     - **Stale test logins:** a test run died before its clean-up. Check GitHub Actions for cancelled or timed-out Integration, Deploy dev, or Nightly runs around the users' creation time.
     - **Orphaned accounts:** a login was deleted without its data, most likely by hand in the Cognito console. That is against the rule in [account-deletion.md](account-deletion.md).
   - Any other error: the reaper itself is broken. Fix it in a PR. Nothing is lost; the next day's run catches up.
2. The alarm returns to OK after a clean run (the next day, or invoke the reaper by hand to confirm).

## Too many logins in a dev user pool

An email from the daily reaper, not an alarm (#303): **"JobDeputy dev: too many logins in a user pool"**, with the pool, its count (Cognito's estimate) and its limit. Something is making logins, and each is a Cognito monthly user: free until the month's 10,000 are gone, then billed. It comes once a day until the pool is back under its limit (up to three times on a day the reaper also fails, since its retries check again).

1. In the Cognito console, sort the pool's users by creation time. What made the newest: match their times to workflow runs (a new test, a script, a PR that adds test accounts), or a sign-up bot on the dev site.
2. Stop the cause first. If the sign-ups can't be stopped quickly, turn on [low-cost mode](#budget-alerts-5-10-15-and-the-20-block).
3. **Remove the extra logins**, never in the console:
   - The shared dev pool: `scripts/request-account-deletion.sh jobdeputy-dev-iad <sub>`.
   - The test pool (`jobdeputy-dev-iad-test-users`) has no tables or deletion worker of its own. Use a live PR stack's, which works on that pool: `scripts/request-account-deletion.sh jobdeputy-dev-pr<N>-iad <sub>`, while the stack is up. With `jobdeputy-dev-iad` the script says it is requested, but the login stays.
4. If the team or the Integration slots simply grew, raise the limit in a PR (`DEV_POOL_MAX_LOGINS`, `packages/shared/src/auth.ts`). The test pool's follows the slots and lanes by itself.

## Nightly integration failed

Nightly emails its result every night, scheduled for 02:23 UTC (off the hour; GitHub may still start it late). The email says **"JobDeputy nightly PASSED (dev-iad)"** when everything passed. Otherwise the subject names the parts that did not pass, for example **"JobDeputy nightly FAILED: audit, secret scan (dev-iad)"**, and the message says PASSED, FAILED or DID NOT RUN for each part (the subject is short on purpose: the email service refuses one of 100 characters or more, `infra/test/nightly-email.test.ts`). The email has a link to the run.

- **DID NOT RUN:** the tests were cancelled or never started, usually because two deploys queued while Nightly waited (it never overlaps a deploy of the same stack). Re-run it (step 4). If it happens often, look at what deploys at that hour.

1. Open the run link. Read which test failed and why.
2. **Something changed without a code change** (AWS behaviour, an expired setting, a quota): fix it and add a test that would have caught it.
   - **Every test that waits on background work times out** (crawls, documents, tailoring) while the plain API tests pass, after the $20 block was on: the async pipelines are still off. See step 5 of [the $20 block](#budget-alerts-5-10-15-and-the-20-block).
3. **The test itself is flaky:** that is a bug ([testing.md](../testing.md#rules-against-flaky-tests)). Fix it or remove it in the next PR; never just re-run until it passes.
4. Re-run the workflow (Actions → Nightly → Run workflow) to confirm.

## Nightly model check failed

The email shows the eval table: calls, valid output, labels, injections resisted, and tokens, with the saved baseline. The check makes one real call per case to the platform model ([0010](../decisions/0010-platform-ai-model.md)) through `packages/llm`.

- **An injection succeeded, or accuracy fell below the baseline:** the model or its behaviour changed with no code change. Run the eval locally 2 or 3 times (`AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/llm eval --runs 3`). If it repeats, open an issue and check the model on its provider page ([#49 in the archive](https://github.com/jobdeputy/jobdeputy-archive/issues/49) looks for replacements). Never update the baseline to make it pass.
- **Did not finish, or `AccessDenied`:** the IAM grant or the cost guardrail no longer allows the pinned model, or Bedrock is down in the Region. Check `bedrock:InvokeModel` for `jobdeputy-github-deploy` (`infra/lib/cicd-stack.ts`) and the `jd-cost-guardrails` SCP.
- **Throttled:** Bedrock quotas in dev. Re-run; if it repeats, check the Bedrock service quotas.

## Nightly dependency audit failed

The audit checks the lockfile against advisories published since the last push. CI audits only when code changes, so a new advisory for a package we already use shows up here first. The email's **Audit** line names each package with a high or critical advisory and the versions that are affected, for example `undici < 7.30.1`. Moderate and low advisories are counted but do not fail it.

1. Open a `chore/` branch and move each named package to the first fixed version that is at least two weeks old (newer only if no older version has the fix). Pin it exactly, as the rest of the repo does.
2. **A direct dependency** (in an app's or package's `package.json`): bump it there.
3. **Reached only through another package** (`pnpm why <name>` shows the chain): first try a version of that parent that already depends on the fix. If there is none, add an exact `overrides` entry in `pnpm-workspace.yaml` with a comment saying when to remove it.
4. **No fixed version yet:** read the advisory. If our code can't reach the vulnerable path, record why in an issue and check again weekly. Otherwise, replace or remove the package.
5. `pnpm verify` and `pnpm audit --audit-level high` both pass, then open the PR. Re-run Nightly after the merge to confirm.

**DID NOT RUN or "did not finish":** the npm registry was unreachable or `pnpm audit` broke. Re-run; if it repeats, run `pnpm audit` locally.

## Nightly secret scan failed

Gitleaks found something that looks like a secret in the repository's history (#622: CI scans each push's new commits; Nightly scans all of them, so this is usually a new gitleaks rule matching an old commit). Open the run: the job's log names the file, the commit and the rule, with the value hidden.

1. **A real secret:** treat it as leaked, whatever its age. Revoke or rotate it first, then remove it from the code. History is public and stays as it is.
2. **Not a secret** (a test value, a hash): change the value so it no longer matches (the tests build theirs from repeated letters), or add the finding's fingerprint to `.gitleaksignore` with a line saying why.

## Nightly real-board check failed

One public board per catalog adapter could not be read (#373). See [catalog.md](catalog.md#the-nightly-real-board-check).

**GitHub's 60-day rule:** GitHub disables scheduled workflows (Nightly, and the daily Integration cleanup) after 60 days with no commits. It emails the repository admins first. To re-enable: Actions → the workflow → **Enable workflow**. The AWS alarms and the dev reaper run in AWS and are not affected.

## LLM tasks: rejected outputs or timeouts

Alarms `…-LlmMonitoringRejectedOutputsAlarm` (10 or more model replies rejected as invalid output in an hour) and `…-LlmMonitoringTimeoutsAlarm` (5 or more task calls timed out in an hour), across all LLM tasks (T08b3). The dashboard `<stack>-llm` shows them per task (and in prod per model and prompt version). The integration tests' own model (`stub`) is in the logs only: it makes bad calls on purpose (#1133).

1. Open the dashboard: which task, and (prod) which model and prompt version?
2. **Many rejected outputs:** the model's replies no longer fit the schema. Check a recent prompt, schema, or model change (its PR eval), and run the eval (`AWS_PROFILE=… pnpm --filter @jobdeputy/llm eval --runs 3`). Revert the change if the eval fails. Injected text in pages can also cause it: look for one site in the worker's logs.
3. **Timeouts:** the provider is slow (Bedrock in the Region, or a user's provider for own keys). Check the AWS Health dashboard; own-key timeouts affect only those users.
4. Nothing to fix in data: task calls that failed return `partial`, and nothing invalid is stored.

## Cognito monthly users budget (1,000 and 2,000)

**Meaning:** the organization's Cognito monthly active users passed half, or all, of the `jobdeputy-cognito-mau` usage budget (2,000 a month; #234). Every new login is one, and the free 10,000 a month are shared by dev and prod. Above that each costs $0.015, and in November 2026 test logins reached 11,794 and tripped the $20 block (#232).

1. Cost Explorer → usage type `USE1-CognitoEssentialsMAU`, grouped by account: which account, and since when.
2. Dev: something is making logins. The integration tests use four fixed accounts and a guard test forbids new ones ([testing.md](../testing.md#test-accounts-232)); look for a load test, a personal stack's runs, or a script making users.
3. Prod: real sign-ups. No action, unless they look automated: there are no per-address limits yet ([security.md](../security.md), #209), so raise it with the maintainer.

## Budget alerts ($5, $10, $15) and the $20 block

**Meaning:** organization-wide spending reached the amount ([0005](../decisions/0005-pre-launch-cost-guardrails.md)). Since 2026-12-23 the limit is $30 (0005's amendment), so the alerts come at $7.50, $15 and $22.50 and the block at $30; the steps below say $20 for the block, read $30. At the limit, a deny-all policy (`budget-stop`) is attached to the Workloads OU automatically: deploys and running services stop.

1. Find what costs money: Billing → Cost Explorer, grouped by service and account.
2. **At $15 (and when the cause is the app's own use):** turn on low-cost mode on the shared stacks (#275), so searches and AI work drop to the low-cost limits before the block. `paused` also stops new searches and AI work for everyone:

   ```sh
   scripts/cost-mode.sh jobdeputy-dev-iad low-cost --profile jobdeputy-dev-iad
   ```

   The alerts lag spend by hours, so this helps but doesn't guarantee staying under $20. While the block is on, the app is stopped either way (agents get `service_paused`); the maintainer's admin role can still set the mode, so it's in place before the block is lifted ([crawl-limits.md](crawl-limits.md)).
3. Stop the cause (delete the resource or stack) and fix it in a PR.
4. **To lift the $20 block** (management account, after the cause is fixed):

   ```sh
   aws organizations detach-policy --policy-id <budget-stop-policy-id> --target-id <workloads-ou-id> --profile jobdeputy-mgmt
   ```

   The IDs are in `infra/bootstrap/` outputs and the maintainer's notes (not in this public repository).
5. **Then restart async work on every dev stack that existed while the block was on** (#253). The deny makes AWS stop each EventBridge Pipe (DynamoDB stream → SQS) and disable each Lambda event source mapping (SQS → worker), and lifting it does not turn them back on; a deploy doesn't either, since the template already says running. Without this, crawls, documents, relevance, tailoring and account deletions stay queued, and Nightly times out:

   ```sh
   scripts/resume-async.sh jobdeputy-dev-iad --profile jobdeputy-dev-iad
   scripts/resume-async.sh jobdeputy-dev-<owner>-iad --profile jobdeputy-dev-iad   # each personal stack
   ```

   It prints each pipe's and mapping's state and changes only the stopped and disabled ones (safe to repeat). PR stacks made after the block are unaffected; older ones are deleted within a day. Work queued more than 24 hours before (the stream's retention) is not replayed. Then re-run Nightly to confirm.
6. **Back to normal** once the month's spend allows it: `scripts/cost-mode.sh <stack> normal --profile jobdeputy-dev-iad`.
