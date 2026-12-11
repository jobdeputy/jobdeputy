# Runbook: the shared job catalog

How to switch the catalog and its adapters on and off, and the maintainer's other catalog jobs. Built so far: the switches, the robots.txt cache and the never-read list (#370), the planner (twice an hour) with the visit queue (#371), the visit worker that reads the queue (#372), the board import with its checking tool (#387), the dashboard and daily report (#383), and the sitemap adapter, off (#391). What the catalog is and how it works: [flows/catalog.md](../flows/catalog.md) and [0034](../decisions/0034-shared-catalog-tables-sources-and-fields.md).

## The switches

One SSM parameter per stack, `/jobdeputy/<stack>/catalog-switches` (for example `/jobdeputy/jobdeputy-dev-iad/catalog-switches`), changed without a deploy. It takes effect within 5 minutes (the readers' cache). No function writes it.

```json
{
  "enabled": true,
  "adapters": {
    "greenhouse": { "enabled": true },
    "lever": { "enabled": true, "minGapMs": 2000 }
  },
  "answers": false,
  "maxBoards": 500,
  "launched": { "fields": ["it"], "countries": ["US", "GB", "IN"] }
}
```

| Field | What it does | When left out |
|---|---|---|
| `enabled` | The whole catalog. Off: the planner queues nothing and a waiting visit ends without a request. A pasted link is then crawled as before the catalog, except an `opted_out` or `paused` board, which is refused, and not read by any path, whatever the switches say (#374). On: a link to a board or job the catalog holds is answered from it, with no request to the site; a `failing` or `blocked` board's jobs are what it last read; a person's crawl that reads a board the catalog lacks, and finds jobs there, adds it (up to `maxBoards`). While the switches or a board cannot be read, a person's crawl of a board is retried and then fails; it never reads the board on a guess. The answers in this row need `answers` on too. The weekly repair of the published files (#382) does nothing while this is off. | off |
| `adapters.<id>.enabled` | One adapter (`greenhouse`, `lever`, `ashby`, `workable`, `workday`, since #392 `gem`, which only the catalog reads, since #395 `teamtailor` and `pinpoint`, the same, and since #391 `sitemap`, which reads no platform yet and which `scripts/catalog-switch.sh` refuses to write for now (see [below](#the-sitemap-adapter-391)); Rippling (`rippling.ts`) is **built, not registered: its terms have not been reviewed; registering it is a separate PR after the maintainer's review**. Nothing runs it; nor Personio (`personio.ts`, #395), nor Zoho Recruit and Keka (`zohorecruit.ts`, `keka.ts`, #397), for the same reason, nor Oracle Recruiting Cloud (`oracle.ts`, #396: Oracle's reference marks its list resource for Oracle's internal use, and its terms could not be read), nor Recruitee (`recruitee.ts`, #392: its careers API needs each company's own token from 10 February 2027). Breezy HR has no adapter (#392: its terms note in the flow doc). SAP SuccessFactors (#396) is no adapter of its own: it is the `sitemap` adapter's platform `successfactors`, below). **`gem` not before #392 is deployed everywhere** (and `teamtailor` and `pinpoint` not before #395, in the same way): the setting is strict, so a build from before #392 reads a setting that names `gem`, even `{"enabled": false}`, as all off; add it only once #392 is deployed on every stack, and a rollback past #392 (a prod auto-rollback too) switches the catalog off until it is removed (see [After a rollback](#after-a-rollback-392)). `scripts/catalog-switch.sh` prints this and writes `gem`, `teamtailor` or `pinpoint` only with `--every-stack-has-it`. Off: its boards are not planned, and a waiting visit ends without a request. For the first five, with the catalog on, it also blocks pasted links to the boards the catalog holds on that platform (409 `not_read`, #374), and a person's crawl reads none of them by any path (a redirect, an embed, a list run); a board it does not hold yet is still crawled for the person who pasted it. **Gem's switch never touches a person's crawl** (nor Teamtailor's or Pinpoint's, #395)**:** a Gem link is read as a page exactly as before #392, whatever the switches say, and is refused only for an opt-out or a pause (below) | off |
| `adapters.<id>.minGapMs` | The gap between two requests to one host, in milliseconds (0 to 60,000). It can only make the adapter slower: the gap used is the larger of this and the adapter's reviewed gap | the reviewed gap |
| `answers` | The catalog answers people's links from what it holds (#374). Off: the catalog only visits; a pasted link to a board it holds, `ok`, `failing` or `blocked`, is crawled as before the catalog (a stale `ok` board still gets a visit queued), and a person's crawl never answers from the catalog. An `opted_out` or `paused` board, or one whose adapter is off, is still refused. Has no effect unless `enabled` and the board's adapter are on. While it is off, a stale `ok` board can be read twice, by the person's crawl and then by the visit the paste queued, at most once in 12 hours a board. **Not before #381:** answers must carry the job's description for scoring and tailoring, so turn this on only after #381 stores descriptions (decision on #374, 2026-12-09). **Not before this field is deployed everywhere (#451):** the setting is strict, so a build from before #451 reads a setting with `answers` in it as all off. Add the key only once #451 is deployed on every stack; a rollback past #451 (a prod auto-rollback too) switches the catalog off until the key is removed | off |
| `maxBoards` | The largest number of boards the catalog may hold (`META#boards`); a new board past it is not added | 0 (no board is added) |
| `launched.fields`, `launched.countries` | Where descriptions are fetched and jobs published: a job in a launched field with a launched country. Fields: `it` | none |

**It fails closed.** A missing setting (a deleted parameter too, within the same 5 minutes), one that is not JSON, or one with any mistake (an unknown field, a misspelt name, a value out of range) switches the whole catalog off, and the readers log `Invalid catalog switches; the catalog is off` (or, for a deleted parameter, `The catalog switches are missing; the catalog is off`; for a value that is not JSON, `Catalog switches are not JSON; the catalog is off`). A failed read (throttling) keeps the last setting read for up to 10 minutes (the crawl API instead answers a pasted link on a supported platform 503 until a read works again, #374; the visit worker does not take a cost mode it could not read, nor "off" from a container that has never read the switches: it throws, and the visit's message comes back a minute later; on the message's last delivery the visit ends for its next wave, logged as `A catalog visit ended without its settings`. A cost mode that was read and is missing or broken is `paused` for the worker too), and then the catalog is off until a read works again, so switching it off holds even while SSM cannot be read; an off switch written just as reads start failing can take up to those 10 minutes. Before any read has worked, the catalog is off.

The stack creates the parameter once, with `{"enabled": false}`. A deploy leaves it alone unless the parameter's resource changes, and that includes the stack-wide tags (`infra/lib/build-app.ts`): then CloudFormation rewrites the value and switches the catalog off. An infra test pins the resource, tags included; if a change to it is ever needed, set the switches again after that deploy.

The **cost mode** is not here. It is in the crawl limits ([crawl-limits.md](crawl-limits.md#cost-modes-275)): `paused` stops every visit too, as the catalog switch does. The one exception, in both cases, is an opted-out board's closing visit, which makes no request.

### Switch the catalog or one adapter (no deploy)

```sh
scripts/catalog-switch.sh jobdeputy-dev-iad catalog off --profile jobdeputy-dev-iad
scripts/catalog-switch.sh jobdeputy-dev-iad adapter workday off --profile jobdeputy-dev-iad
scripts/catalog-switch.sh jobdeputy-dev-iad adapter workday on --profile jobdeputy-dev-iad
# #374: only after #381 stores descriptions, and only once #451 is deployed on every stack
scripts/catalog-switch.sh jobdeputy-dev-iad answers on --profile jobdeputy-dev-iad
```

The script keeps every other field, and prints the switch before and after. Run one switch at a time: SSM has no conditional write, so two run together can undo each other (check the value after). To stop everything at once, switch the catalog off: the adapters keep their own switches, so switching the catalog on again brings back the same adapters.

### Change the other fields

Read the setting, change only what you mean to, and write it back whole:

```sh
aws ssm get-parameter --name /jobdeputy/jobdeputy-dev-iad/catalog-switches \
  --query Parameter.Value --output text --profile jobdeputy-dev-iad
aws ssm put-parameter --overwrite --name /jobdeputy/jobdeputy-dev-iad/catalog-switches \
  --value '{"enabled":true,"adapters":{"greenhouse":{"enabled":true}},"maxBoards":500,"launched":{"fields":["it"],"countries":["US"]}}' \
  --profile jobdeputy-dev-iad
```

Check the new value with `get-parameter` before you leave: a mistake switches the catalog off.

## The planner

At five and thirty-five past every hour on the shared stacks (India's waves fall on the half hour), `<stack>-CatalogVisitsPlanner…` scans `catalog-boards` and queues the boards that are due (the rules: [flows/catalog.md](../flows/catalog.md#visits), "Requesting a visit" and "Planner"). Each run logs `Planned catalog visits` with the number of boards and of visits queued by reason; `Took back a lost visit` names a board whose visit waited over 48 hours. A board row it cannot read (`Could not read a board`: no `visit`, a `status` no board may have, a `lane` that is not a lowercase host of at most 128 characters, an `adapter` that does not exist, or a `discoveredBy` other than `seed`, `list` or `user`, which the visit Pipe would not pass) is logged as an error on every run and counted as `unreadable`, and never fails the run: fix the row. A visit it cannot queue or release (`Could not queue a visit`, `Could not release a lost visit`) is logged, the others are written, and the run fails; the next run (within 30 minutes) tries again, and two failed runs in a row fire the planner's alarm. It reads the cost mode on every run and takes it as `paused` when the crawl limits cannot be read or make no sense, so a failed read never queues visits while paused; a run whose switches could not be read, or whose crawl limits could not be read or are missing or broken, queues only closing visits and then fails, so the alarm fires if the next run fails too (switches that are missing or invalid are a choice: all off, logged, no alarm). A visit lost for 48 hours that cannot be queued again now (the board may no longer be visited, is switched off or blocked, or is not due) is set back to `idle` (`Released a lost visit`). A message waits in its lane at most 47 hours and then expires without reaching a dead-letter queue: a lane holding more work than that would starve its last boards, so an alarm fires when a visit has waited a day (see [The visit worker](#the-visit-worker)). Boards whose key starts `greenhouse:jd-test-` belong to the dev test route and are never planned. A queued visit goes to `<stack>-catalog-visits.fifo`, in its board's lane; the queue health check emails when its dead-letter queue, or the Pipe's (`<stack>-catalog-visits-pipe-dlq`), holds a message ([alarms.md](alarms.md#dead-letter-queue-not-empty)).

## The visit worker

`<stack>-CatalogVisitsWorker…` reads `<stack>-catalog-visits.fifo`, one message per invocation and at most five lanes at once (the rules: [flows/catalog.md](../flows/catalog.md#visits), "What a visit does"). Each delivery of a message logs one line, `Catalog visit`, with the board, the visit's ID and `seq`, the `outcome`, and how many requests it sent and jobs it wrote (of them `added`, new to the board, and of those `unclassified`, #383), closed and held back, and (#381) `texts`: descriptions stored, postings gone or without a text (404, 410, none given) and descriptions that failed (a posting that could not be read, or a text that could not be stored); #380: `reclassified`, the jobs rewritten for a new classifier only (by a `reclassify` visit, or by a list visit for jobs whose list carries their text), never counted as written or changed; the report adds them to its write estimate. After it, one line per title the run left `unclassified` among the jobs new to the board, `Catalog unclassified title`, with the board, the `title` (one line, at most 100 characters) and `jobs`, at most 50 titles a run:

| `outcome` | What happened |
|---|---|
| `read` | The list was read to its end, or answered "unchanged" |
| `continued` | A long board: the place is saved and the visit queued again |
| `failed`, `blocked` | The site or its feed failed, or refuses us; `why` is the board's `lastError`. `blocked` with `never_read`: the board's own host is now on the never-read list, or the board or its robots.txt redirects to one. `failed` with `invalid_board` or `invalid_url`: the board's row does not fit its adapter (logged as an error); fix or remove the row. |
| `not_now` | A 429, a 503, a page that timed out, or a robots.txt that could not be read: nothing counts against the board, and the lane waits (after a timeout only when the visit before in the lane timed out too: then 15 minutes). Any other fault of the site (a 500, a host that cannot be reached) is `failed` |
| `skipped` | No request was made; `why` says which: the catalog or the adapter is off, the cost mode is `paused`, the board is `paused` or `removed`, the lane was told to wait (`lane_waiting`), the board is the dev test route's and the stack has no fake board (`test_board`; on personal and PR stacks the worker reads test boards through the fake board on the stack's own test site, #373), the settings could not be read on the message's last delivery (`settings_unreadable`), or the message could not be held on its last delivery (`not_held`). One kind made requests: `classifier_failed` (#380), the classifier threw on at least 5 of the visit's jobs and on more than half of them, weighed at the end of the complete read (the error line "The classifier threw on most of a catalog visit's jobs", counted as `ReadersFailed`); the jobs it threw on were not written and nothing closed, and neither the board's failures nor the adapter's trip count it. After 3 in a row (`classifierSkips` on the board) the next visit reads on with those jobs unread, so jobs truly gone still close (the error line "A catalog board's readers failed visit after visit", counted as `ReadersStalled`; the visit's line says `stalled`), and keeps reading on at every visit until a read stays under that share. Fix the reader in a PR that raises `CLASSIFIER_VERSION`. Fewer are written nowhere and never closed (the visit's `unread` count, and an error line a run): such a board is read whole at every visit, and waits for that fix too (see "Jobs the classifier cannot read") |
| `closed_out` | An opted-out board's open jobs were closed |
| `ended` | A `reclassify` visit (#380): `why` is `reclassify` when it read every open job (`reclassified` says how many it rewrote), `unreadable` when the readers threw on some (left as they were, the rest read), `catalog_off`, `cost_paused`, `cost_low`, `adapter_off`, `not_reviewed`, `never_read`, `no_adapter`, `blocked` or `test_board` when it wrote nothing, `settings_unreadable` or `failed_last_try` on a last delivery |
| `described` | A `details` visit on a board whose list has no descriptions: it read only the waiting postings (#381). It writes no board result; the board's `counts.detailsWanted` says how many still wait |
| `dropped` | The message took nothing: a copy, or out of date |
| `lost` | The planner took the visit back while it ran |
| `error` | #383: the run threw and the message comes back (the error is on the next line, `A catalog visit failed …`); the counts are what it wrote before, which the next delivery does not count again |

A run that throws (DynamoDB or S3 not answering, a setting in SSM that could not be read, a fault in the code) logs `A catalog visit failed and will be delivered again` (the third time, `A catalog visit failed on its last delivery`) and is delivered again twice, a minute later and then five minutes later (so a fault of a few minutes is outlasted; after the third failure it goes to the dead-letter queue at once; a run whose message could not be hidden again makes no visit, and on the third delivery, which no other follows, it gives the visit back without a request to the site: the warning `Could not hold a visit message on its last delivery; its visit moves on`, a `Catalog visit` line with `skipped` / `not_held`, and the board is visited at its next wave): it finds its own visit `running` and goes on. Its lane waits with it. A run that Lambda stops at its 10 minutes comes back after the queue's 15. A message that arrives in a lane other than its board's (`arrived in the lane …`) is refused the same way: the Pipe's message group no longer follows the board's `lane`, which is a fault to fix before any visit is made. After the retries the message is in `<stack>-catalog-visits-dlq.fifo`, the queue health check emails ([alarms.md](alarms.md#dead-letter-queue-not-empty)), and the board stays `running` until the planner takes its visit back 48 hours after it was taken. Read the worker's error first; the board needs nothing done to it. One case leaves no `running` board: after the warning `Could not hold a visit message on its last delivery`, the visit was given back (`skipped` / `not_held`), the board is `idle`, and the run then failed with SQS's own error, so the message is in the dead-letter queue. Find why SQS refused or did not answer (a permission taken from the worker's role, throttling) or why the run started so late (Lambda throttled).

**Descriptions (#381).** A description that could not be read (`texts.failed`, the warning `A catalog job’s description could not be read` with its code) is that job's failure: it stays wanted and is tried at the board's next visit; nothing counts against the board or its adapter. Many of them on one host for days: read the codes (a changed posting format is a fault in the adapter's `readJob`). A posting that answers 404 or 410, or gives no text, while its board lists it is not asked for again until its listing changes; one robots.txt or the host refuses (a 403), or that redirects to a host we never read, is given up after 3 visits. A text that could not be stored in S3 is tried again at the next visit, however long the bucket fails (the step stops at the first such failure); a timeout or the host failing never counts toward giving a posting up either. A visit reads at most 50 postings (`DETAILS_PER_VISIT`); the rest are read at the board's next visit, and only a person's request left over (by the cap or the run's time) queues a `details` visit at once, in the same lane, and only when that run stored or settled at least one text (a request whose fetch failed is settled; its job stays wanted for the board's own visits). Each stored text has recruiters' emails, phone numbers, profile links and named contact lines removed before it is written (`catalog/descriptions/<boardKey>/<jobId>.txt.gz`, gzipped). If a stored text still holds personal data, delete that file at once (the job then has no text until its posting changes), and fix the rule in `packages/catalog/src/scrub.ts` with a test. A text already stored is written again only when its posting changes: there is no run that scrubs stored texts again yet.

**A visit has waited a day** (`…CatalogVisitsOldestVisitAlarm…`): visits are not being made. Either the worker fails or is throttled (its errors, and the dead-letter queue), or one lane holds more than a day of visits (the `Catalog visit` lines of one host, one after another, with no errors). For a lane that is too long, lengthen nothing: lower how many of its boards are due at once (their tiers), or raise the lane's share only after reading the source's terms again.

## The dashboard and the daily report

On the shared stacks (#383): the CloudWatch dashboard `<stack>-catalog` (for example `jobdeputy-dev-iad-catalog`), and a daily email at 07:15 UTC from `<stack>-CatalogMonitoringReport…`. Both read the visit worker's `Catalog visit` lines with Logs Insights, so they show nothing while the catalog is off, and the report then sends nothing. What each line of the email means and what to do: [alarms.md](alarms.md#the-catalog-daily-report).

| Watched (flows/catalog.md) | Where |
|---|---|
| Boards visited, failed and blocked per adapter | One count per delivery: a run that threw counts as `error`, and its next delivery once more. Dashboard: "Visits per adapter and outcome" (over the time range chosen) and "Visits per day"; the report's visit lines. The adapter is the board key's prefix |
| Jobs new, changed and closed per day | Dashboard: "Jobs new, changed, closed …"; the report. `changed` is every write that is not a new job: a change, a reopening, a repost linked |
| The age of the oldest waiting visit | Dashboard: "Oldest waiting visit", with its alarm at a day |
| The share of `unclassified` | Of the jobs new that day: dashboard and report. #380: the report also lists the 20 most common `unclassified` titles of the day listed by at least 3 boards, with their new jobs (from the `Catalog unclassified title` lines; no metric, no alarm). A title high on the list is a candidate for a pack's rule or alias, in a PR that raises `CLASSIFIER_VERSION`, then [a reclassify run](#classifying-the-stored-jobs-again-380) |
| Mass-close guard hits | Dashboard: "Mass-close guard"; the report. A hold counts once, on the visit that makes it |
| Catalog cost per day | The report's estimate (Lambda GB-seconds and runs of the worker and planner, and one write unit per job written or closed and per visit); the dashboard shows the GB-seconds. The bill is the truth |
| Adapters switched off, dead letters | Their own alarm and the queue health check; also charted, and the report lists a switched-off adapter every day until it is cleared |
| Jobs the classifier cannot read (#380) | The visit line's `unread`, summed by the dashboard's jobs chart and the report's "Readers" line; visits where the classifier threw on most of the list, skipped as `classifier_failed` or read on by a stalled board (`stalled`): the dashboard's "Visits where the classifier threw…", and the report's "Needs a look", which also names how many boards had any unread job (a small board all unread never skips). The report's unread count is summed over visit runs: a long board counts once a run. The `ReadersFailed` and `ReadersStalled` metrics (from their error lines) are charted with the adapters switched off, with no alarm of their own (a paid one each; the report asks for a look). What to do: [Jobs the classifier cannot read](#classifying-the-stored-jobs-again-380) |
| Rebuild differences | The weekly repair's email, only when it found some ([alarms.md](alarms.md#the-catalogs-weekly-repair)); every run's counts are in its one log line, `Catalog repair` |
| Snapshot age, the snapshot targets | Not yet: they come with the rest of the publisher ([#382](https://github.com/jobdeputy/jobdeputy/issues/382)) |

Logs Insights bills each query by the data it scans (half a cent per gigabyte; a day of the worker's logs is far less); the logs are kept 14 days, so the dashboard's widest useful range is two weeks. To run the report now, invoke the function with an empty event (`{}`): it emails only if there was a visit in the last 24 hours or an adapter is switched off.

## An adapter that switched itself off

`…CatalogVisitsAdapterTrippedAlarm…`: the worker logged `Catalog adapter tripped` with the adapter and its hour's counts.

When over 20% of an adapter's visits fail on a changed format in an hour (at least 20 visits on at least 5 boards), the visit worker marks its `ADAPTER#<id>` item in `catalog-boards` as tripped, and the alarm fires. The adapter then works as if switched off. SSM is not changed. Fix the adapter, and then delete the item, which clears `tripped` and the hour's counts together:

```sh
aws dynamodb get-item --table-name jobdeputy-dev-iad-catalog-boards \
  --key '{"boardKey": {"S": "ADAPTER#workday"}}' --profile jobdeputy-dev-iad
aws dynamodb delete-item --table-name jobdeputy-dev-iad-catalog-boards \
  --key '{"boardKey": {"S": "ADAPTER#workday"}}' --profile jobdeputy-dev-iad
```

Clearing only `tripped` would not do: with the hour's counts still there, the next failed visit trips the adapter again.

## robots.txt and the sites we never read

- Before its first request, a visit checks the host's robots.txt for `JobDeputyBot`. The rules that apply to us are kept for 24 hours in a `ROBOTS#<host>` item of `catalog-boards`, and a site's change shows within that time. To make a visit read a changed robots.txt at once, delete the item.
- A robots.txt that answers 429 or 5xx, or cannot be reached, means "not now". It is not kept, and the visit is not counted as failed. Any other answer that is not a file (a 4xx, redirects that cannot be followed to the end) means no rules, as for the per-person crawl. A robots.txt over 500 KiB (the most RFC 9309 asks a crawler to read) means nothing on that site is read by the catalog, since what applies to us past the limit is unknown. Such files are rare; the per-person crawl reads their first 500 KiB as before.
- The hosts we never read are a list in code, `packages/catalog/src/never-read.ts`: LinkedIn, Indeed, Glassdoor, Dice, ZipRecruiter, Monster, Naukri, foundit, Internshala, Wellfound, SmartRecruiters' API, UKG, NEOGOV and Civil Service Jobs. A request to one is refused before it is made, whatever an adapter or a board says, and so is a redirect to one. Removing a host needs a pull request with the platform's written permission (#394) and a review of its terms.

## Checking real boards from AWS

`<stack>-CatalogProbe…` (dev stacks only, not PR stacks, never prod; #375) answers, from AWS's own addresses, what the nightly real-board check answers from GitHub's: does Workday serve `JobDeputyBot`, and does a one-call feed answer "unchanged" when read twice. It reads the first page of four Workday boards (on its wd1, wd5 and wd12 hosts), Greenhouse's and Ashby's lists twice through their adapters, and Greenhouse's list with descriptions twice, one request at a time with a second between the starts of two to one host (as a visit's lane counts it), through the real fetcher (our user agent, robots.txt first). About a dozen requests; nothing is stored. Nothing runs it on a schedule. Run it by hand, one run at a time (two at once would call a host twice at once), at most a few times a day:

```sh
fn=$(aws lambda list-functions --profile jobdeputy-dev-iad --output text \
  --query "Functions[?starts_with(FunctionName, 'jobdeputy-dev-iad-CatalogProbe')].FunctionName")
aws lambda invoke --function-name "$fn" --cli-read-timeout 360 --profile jobdeputy-dev-iad /dev/stdout
```

Each Workday board's `outcome` is `read` (with its job count), `not_now` (a 429 or 503, a timeout, or a robots.txt that answered 5xx or could not be reached; `atRobots` when robots.txt answered it, so the list was never asked for), `refused` (a 403, a challenge, robots.txt says no, or `never_read`: a host on the never-read list) or `failed`. A read whose host already answered `not_now` or was `refused` earlier in the run is not asked at all: `not_now` with the code `backed_off` (`not_now (backed off)`). For Greenhouse and Ashby, `asBuilt.second: "unchanged"` is what the catalog counts on; `withDescriptions.same` says whether Greenhouse's list with descriptions came back the same twice, and if not, which fields changed. The hashes let two runs, hours apart, be compared. Two differences from a visit: `atRobots` is not set when robots.txt redirects elsewhere and fails there, and robots.txt is read by the fetcher's own rule (a file over 500 KiB is obeyed for its first 500 KiB, where a visit reads nothing on that site). Never change the user agent or anything else to get past a refusal: record it on the platform's issue.

## The sitemap adapter (#391)

`sitemap` reads sites whose job pages are in their sitemap and carry schema.org `JobPosting` data: iCIMS, JazzHR and Phenom career sites, and an employer's own site (`packages/catalog/src/sitemap-adapter.ts`). It is built and **off everywhere**: its switch is off, and on top of that it reads no board whose review is not recorded. **The platform table `SITEMAP_PLATFORMS` is the gate** (the adapter has no terms or review date of its own): iCIMS and JazzHR are reviewed as a platform (their entry gets `termsUrl` and `reviewedOn`; both are empty), and Phenom and an employer's own site board by board (`byBoard`: the board's row carries its own `reviewedOn` and `termsUrl`). SAP SuccessFactors (`successfactors`, #396: Career Site Builder sites, on employers' own domains) needs both: the board's row, and the platform's own `reviewedOn` in the table (`platformToo`), which is empty because SAP's terms could not be read. Its job pages carry their `JobPosting` as microdata, which `successfactors.ts` reads. A visit of a board that is not reviewed makes no request: one that holds no open job is **skipped** (`not_reviewed`) and not asked about again for a week; one that holds open jobs (its review was withdrawn) is **blocked** (`not_reviewed`), as a host later put on the never-read list is: tried weekly, its jobs closed after 30 days. No link makes a board of it, and the import does not add one: its boards are added by hand once a platform is switched on (not built yet).

**Not before these close** (each blocks switching any sitemap platform on):

- [#462](https://github.com/jobdeputy/jobdeputy/issues/462): an opt-out of a sitemap board does not stop a person's crawl of its host yet. Until then `scripts/catalog-opt-out.sh` refuses `sitemap:` keys (below).
- [#463](https://github.com/jobdeputy/jobdeputy/issues/463): per-page `lastmod` and read times, pages that named no job on a site without usable dates, and the sitemap read once per visit.
- **Not before every stack runs #391.** The switches setting is strict: a build from before #391 reads a setting that names `sitemap`, even `{"enabled": false}`, as all off, and so does any stack rolled back past it (a prod auto-rollback too). `scripts/catalog-switch.sh` refuses to write `sitemap` until then (it says so). `sitemap` is also in #392's `new_adapters` list, so once the refusal is lifted it is written only with `--every-stack-has-it` (see [After a rollback](#after-a-rollback-392)).

Then, for a platform:

1. Read the platform's terms and a few of its sites' robots.txt for `JobDeputyBot` and `*`. Record the terms page and the date in `SITEMAP_PLATFORMS` (a pull request); for Phenom or an employer's own site, on the board's row instead.
2. Add one real board of the platform to the nightly check (`apps/worker/test-live/catalog-boards.live.ts`; its test leaves `sitemap` out until then).
3. Switch the adapter on in dev and watch a wave on the dashboard before prod.

A board's row: `boardKey` `sitemap:<host>`, `lane` the host, and `ref` `{ "ats": "sitemap", "host": "<host>", "platform": "icims" | "jazzhr" | "phenom" | "site" | "successfactors" }`, with `sitemap` (the sitemap's path; needed when robots.txt lists none, or lists one on another host or a compressed one), for `site` `jobPath` (the folder every job page is under; required), and for `phenom`, `site` and `successfactors` `reviewedOn` (YYYY-MM-DD) and `termsUrl` (https). A SuccessFactors site's robots.txt usually names no sitemap: set `sitemap` to `/sitemap.xml`. iCIMS hosts are `*.icims.com`, JazzHR's `*.applytojob.com`; Phenom has no host of its own, so it is reviewed board by board.

**An employer asks us to stop, for a sitemap board:** not by the script yet ([#462](https://github.com/jobdeputy/jobdeputy/issues/462)). With the adapter off, no visit reads it. If it were ever on, switch the adapter off first, then follow #462.

What one visit asks of the site, at most (`SITEMAP_ADAPTER_LIMITS`), with a 2-second gap before every request (the switch's `minGapMs` can only lengthen it):

| Limit | Value | Past it |
|---|---|---|
| robots.txt | 1 request each run (the visit's own 24-hour cache aside) | |
| Sitemap files | 10 a run (the board's own or robots.txt's, and one level of an index's) | the visit fails (`unreadable_feed`), nothing closes |
| One sitemap file | 10 MiB of text, 50,000 entries | the visit fails, nothing closes |
| Job pages kept | 5,000 a board: the ones the catalog holds first, then by address | a known limit, logged (*A catalog board lists more pages than its adapter keeps*): held jobs past it are named as they stand, the rest are not in the catalog; the read stays sure |
| Job pages read | 200 a visit, 10 a call | the rest are read at the next visit; a held job stays open meanwhile, and the read is unsure |
| One job page | 5 MiB of text | that page is skipped |
| Pages failing in a row (a 5xx) | 3 | the visit stops (`http_error`); fewer: the page is read at the next visit, its job stays open, the read is unsure |

**Nothing closes on part of a list.** The visit fails (`unreadable_feed`, nothing closes) on: a sitemap robots.txt names on another host, or compressed (`.gz`); an index naming such a sitemap, or one robots.txt disallows; an index inside an index; a sitemap that moved to another host; one with entries but no job page; one whose entries are mostly unreadable. A few unreadable entries make the read unsure. A board whose visits fail this way usually needs its `sitemap` path set. A sitemap whose every page is on another host (a `www.` row for a bare host, an iCIMS or Phenom vanity domain, a site that moved) is `failed` with `invalid_url` (#396), logged as an error ("A catalog board asked for a host its adapter may not call", with the board and the other host in `detail`), and not counted against the adapter: fix the board's `host`. robots.txt disallowing every sitemap of the board, or every job page, is `blocked` (`blocked_by_robots`), as for a feed; a job page that redirects to a disallowed path is that page skipped. An address written `http:` on the board's own host is read over HTTPS.

**What is read.** New and changed pages first (a page is changed when its `lastmod` is at or past the last read's mark; the newest page or pages are read again at a visit whose list changed: a `lastmod` may be a date only); then the held pages whose turn it is: every page the catalog holds open is read again within 14 days whatever its `lastmod` says (a share of them each visit, by job ID: the time since the round last moved on over 14 days, so a quiet board answering "unchanged" still reaches each one), so a posting past its `validThrough` and a site that never moves `lastmod` still close. Other held pages are named without a request. A page read before the mark that named no job is not asked for again until its `lastmod` moves (when the mark is a saved validator's; with only the last complete read's time, every page the catalog does not hold is read). A sitemap that gives every page the same minute, or most of them a time within 10 minutes of the read (written when it is asked for), has its dates ignored. A list that changed between two runs of a visit is gone through again from its start.

## Maintainer scripts

Each runs with the maintainer's own role and writes only `catalog-boards`. They come with the issue that needs them, and this page gets each one's steps then:

| Job | Script | Added in |
|---|---|---|
| Switch the catalog or an adapter on or off | `scripts/catalog-switch.sh` | #370 |
| An employer asks us to stop: set its board to `opted_out` (one closing visit then closes its jobs without a request) | `scripts/catalog-opt-out.sh` ([below](#an-employer-asks-us-to-stop-384)) | [#384](https://github.com/jobdeputy/jobdeputy/issues/384) |
| A stage's first boards (dev; prod's are [#389](https://github.com/jobdeputy/jobdeputy/issues/389)) | `apps/worker/scripts/catalog-seed.ts` | #373 |
| A stage's boards: check a list's boards and add those that pass (below) | `pnpm --filter @jobdeputy/worker catalog-import` | [#387](https://github.com/jobdeputy/jobdeputy/issues/387) (used by #389, #390) |
| Classify the boards' stored jobs again after a classifier change | `pnpm --filter @jobdeputy/worker catalog-reclassify` ([below](#classifying-the-stored-jobs-again-380)) | [#380](https://github.com/jobdeputy/jobdeputy/issues/380) |

## Classifying the stored jobs again (#380)

A job's own `classifierVersion` is only the version that last changed its values; nothing on a board says which version read its jobs. A PR that changes what a title, a place or a pay gets (the classifier core, a field pack, a country pack, the title table, or `packages/catalog/src/classify/job.ts`) raises `CLASSIFIER_VERSION` (`packages/catalog/src/classify/classify.ts`) and the fingerprint in `packages/catalog/test/classify-job.test.ts`; that test fails when the answers, the packs or the table change and the version does not. **A fix to a reader that threw also raises it**, so the jobs it could not read are read again. A better reading is never a change of a job or of its board (no tier move). Once the PR is deployed on the stack, it is written by the reclassify run and by list visits (a classifier-only rewrite of a job listed unchanged, at most 100 a visit, counted as `reclassified`). A board whose list carries the jobs' descriptions (but a sitemap board) is read whole once after the deploy: its saved validator names the readers' version that saved it, and another version's is not sent ([flows/catalog.md](../flows/catalog.md#classifying-a-job-in-code), "Improving it later"). A rollback and a roll-forward correct themselves the same way, and a reclassify visit that rewrote a job on such a board forgets its validator (it may have run with the rolled-back readers): nothing to do.

1. Check out the commit the stack was deployed from. Look first, writing nothing: `AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker catalog-reclassify --stack jobdeputy-dev-iad --version <n>`, where `<n>` is the deployed `CLASSIFIER_VERSION`: nothing on the stack reports it, so the script refuses a version that is not its checkout's, and warns that the checkout must be the deployed commit. One scan of `catalog-boards` (never of `catalog-jobs`). It prints how many readable boards (`new`, `ok` or `failing`) with open jobs are **not yet queued** for the deployed version, how many were queued for it already, and how many are busy with a visit (skipped: the next run takes them), how many of each group its limit leaves for the next run, then the boards it would queue.
2. A canary first, one board per adapter: `--write --limit 1 --adapter <id>` for each registered adapter that has boards (`ADAPTERS` in `packages/catalog/src/registry.ts`: today `greenhouse`, `lever`, `ashby`, `workable`, `workday`, `gem`, `teamtailor`, `pinpoint` and `sitemap`). Wait for each one's `Catalog visit` line with `outcome` `ended` and `why` `reclassify` (and its `reclassified` count), and check a few of its jobs. A `why` of `unreadable` means the readers threw on some jobs (the error line says how many): stop and fix the classifier (and raise the version).
3. Then the rest, 200 boards a run (the default `--limit`; a prod stack also needs `--write-prod`). Each board gets a `reclassify` visit through the usual path (stream, Pipe, its lane), and the board records `reclassifyQueuedFor` (the version) and `reclassifyQueuedAt`: that it was queued, never that it ran. The visit makes no request to the site, reads the board's open jobs again in ID order and writes only those whose result changed (`rev` up, so the snapshots follow); about 100 seconds a run, then it continues. It never changes the board's tier, dates or close state; it forgets the validator of a list that carries descriptions once it read a job, however it ends. Reclassify visits take their turn in each host's lane with its list visits: a few seconds each, so 200 boards of one host hold its lane for some minutes.
4. Repeat step 3 until step 1 says **0 not yet queued**: every board has been queued once for this version. Each run takes boards it has not queued before, so it always moves on, whatever their visits did.
5. **When it is finished:** the rewrites have drained when the visits' `reclassified` counts fall to zero. The daily report's "Classified again" line stops appearing; or, in Logs Insights on `/aws/lambda/<stack>-CatalogVisitsWorker…`:

   ```text
   filter message = "Catalog visit" and boardKey not like "greenhouse:jd-test-"
   | stats sum(reclassified) as rewritten, count(*) as visits by bin(1h), outcome
   ```

   Rewrites by list visits (on lists that carry text) go on for a day or two as each board is visited; a count at zero for a day is the end.

**Jobs the classifier cannot read.** A listed job the readers throw on is not written (new or changed) and never closed: the visit's line counts it (`unread`), the dashboard and the daily report sum it (once a visit run), and the report's "Needs a look" names how many boards had any. A visit where at least 5 of the list's jobs, and more than half of them, are unread is skipped (`classifier_failed`); after 3 such skips in a row the board reads on with them unread (`stalled` on the visit's line) until a read stays under that share. A read with any job unread does not move the board's `lastCompleteAt`, so until the reader is fixed the catalog's answers for it close only the copies a person read before that date on an `ok` board, and nothing on a board promoted with no date (one posting that can never be read freezes that date; the report counts it daily). A `new` board stays `new` when more than half of its listed jobs were unread (a paste queues its visit at most once in 12 hours); otherwise it is promoted. To find the boards, in Logs Insights on `/aws/lambda/<stack>-CatalogVisitsWorker…`: `filter message = "Catalog visit" and unread > 0 | stats count(*) as visits, max(unread) as unread by boardKey`. A board there day after day has jobs the readers cannot read: find the titles or places in its feed, fix the reader in a PR that raises `CLASSIFIER_VERSION`, and its next visit writes them (no reclassify run is needed for them; they were never written).

A reclassify visit writes nothing (`ended`, `why` saying which) while the catalog is switched off or the cost mode is `low-cost` or `paused`, and for a board whose adapter is off or not reviewed for it, or whose host is never read. `blocked`, `paused`, `removed` and `opted_out` boards are not queued. A run that fails on its message's last delivery ends its visit (`failed_last_try`), so the board's list visits go on. Such a board is still counted as queued for the version: after the cause is fixed (or after a rollback and a roll-forward to a version already queued), queue those boards again with `--again` (with `--adapter` for one adapter's): those queued longest ago come first, so runs with a `--limit` below their number move on. Each run prints the oldest queue time left in that group (`Oldest queue time left in the again group`): note when the first `--again` run began, and stop once that time has passed it (or it says `none (all queued)`).

The script reads and writes only `catalog-boards` and changes nothing in SSM. A job whose places, workplace or pay came partly from its list's own description (`asListed.text`) keeps those as stored: the run has no text, so only its title is read again; the board's list visits, which have the text, read the rest.

## Seeding dev's first boards

`apps/worker/scripts/catalog-seed-dev.txt` lists the shared dev stack's first boards, one public board address a line (large employers' boards, about 25 at most, a few per adapter). The script adds each as `new`, discovered by `seed`, through the same add the app uses (the cap and its count included). It refuses a prod stack.

1. Look first, with no AWS call: `pnpm --filter @jobdeputy/worker seed:catalog jobdeputy-dev-iad scripts/catalog-seed-dev.txt --dry-run`. Each line names the board and its lane; a board on the never-read list, or one no adapter reads, stops the script before anything is written.
2. Raise the stack's cap (`maxBoards` in the switches; 0 until then) to at least the number of boards, in the same setting `scripts/catalog-switch.sh` edits.
3. Add them: `AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker seed:catalog jobdeputy-dev-iad scripts/catalog-seed-dev.txt`. It prints `added`, `exists` or `full` for each board; run it again at any time. `full` (exit 2): the cap was reached.
4. **Nothing is visited yet.** The planner queues a board only while the catalog and its adapter are switched on. Switching dev's catalog on for real employers' boards is the maintainer's decision, made apart from seeding (`scripts/catalog-switch.sh`).

## The nightly real-board check

Every night ([nightly.yml](../../.github/workflows/nightly.yml), job *Nightly real-board check*, no AWS) one public board per adapter is read once with the real adapter and fetcher: `JobDeputyBot`'s honest user agent, robots.txt first, one request for the list's first page. The boards are in `apps/worker/test-live/catalog-boards.live.ts`; run it locally with `pnpm --filter @jobdeputy/worker test:live`. The result is in the nightly email. When it fails:

1. **No jobs read, or all listings skipped:** the platform's format changed. Fix the adapter's parser (and its recorded answers in `packages/catalog/test/`) before the catalog's visits trip the adapter.
2. **A 404 or a board with no jobs:** that employer closed or moved its board. Replace it in the test file with another board on the same platform.
3. **A 403 (even on robots.txt):** the host refuses our bot. The catalog's visits to that platform would be `blocked` the same way. Note it on the adapter's issue; do not change the user agent to get past it.

A 429 or 503 (even on robots.txt) does not fail the check: as for a visit, it is "not now". That board is skipped: the nightly email's *Real boards* line names it ("Not checked tonight"), and the run's summary page shows a warning. A warning every night for one platform is the question of [#375](https://github.com/jobdeputy/jobdeputy/issues/375) (Workday rate-limits `JobDeputyBot`; seen 2026-12-09).

## A stage's boards (#387)

The import reads an open list of board addresses, checks each board against its live list, and adds the boards that pass, largest and most active first, up to the stage's number (500, 5,000, 22,500; [0034](../decisions/0034-shared-catalog-tables-sources-and-fields.md)).

**The list.** The CSVs in `ats-companies/` of [kalil0321/ats-scrapers](https://github.com/kalil0321/ats-scrapers) (by Stapply), one per platform: `greenhouse.csv`, `lever.csv`, `ashby.csv`, `workable.csv`, `workday.csv`, and since #392 `gem.csv` (not `rippling.csv`: Rippling is not registered); since #395 a list's Teamtailor and Pinpoint addresses are read too (`<company>.teamtailor.com`, `<company>.pinpointhq.com`; whether that project has files for them was not checked), not Personio's. Only the addresses are read: not the list's names (a board's name is shown on every job, so it is the one the board's own feed gives, else none) and never that project's job data. Rows with the dev test route's keys (`greenhouse:jd-test-`) are left out. Nothing from the list is committed here. Download them to a folder of your own.

**Credit.** The catalog's board addresses come from [ats-scrapers](https://github.com/kalil0321/ats-scrapers) by [Stapply](https://stapply.ai), [MIT licence](https://github.com/kalil0321/ats-scrapers/blob/main/LICENSE). As its [`ats-companies/SOURCES.md`](https://github.com/kalil0321/ats-scrapers/blob/main/ats-companies/SOURCES.md) says, some of its rows were found in [latmay/ats-career-page-urls](https://huggingface.co/datasets/latmay/ats-career-page-urls) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and in the [Common Crawl](https://commoncrawl.org/) URL index ([terms of use](https://commoncrawl.org/terms-of-use)). We take addresses only, and keep only the boards whose own feed we read ourselves (the maintainer's decision on #387, 2026-12-09).

**What a check does.** For each board, one read of the first page of its list, through the visits' own fetcher (the `JobDeputyBot` user agent, the never-read list on every hop), after the host's robots.txt (from the stack's `ROBOTS#` cache, else read and cached), with the adapter's gap kept from the last request the stack made to that host (`LANE#<host>`), at most 3 hosts at once (`--hosts`). A timeout is marked on the lane as a visit marks it (a second in a row makes the lane wait). It writes no job. A board the catalog already holds, whatever its status (`opted_out`, `paused`, `removed` and `blocked` too), is never checked: it is counted as `held`, and towards `--limit`. The verdicts:

| Verdict | Meaning | The board |
|---|---|---|
| `pass` | It lists real postings | Can join |
| `empty` | Its whole list was read and holds no job | Left out |
| `demo` | Every posting it lists is a test posting ("Test job", "Demo", "Do not apply") | Left out |
| `failed` | A definite answer: not found (404), an invalid address, or a list we cannot read | Left out |
| `blocked` | The site, or its robots.txt, refuses us | Left out |
| `not_now` | The host asked us to wait or did not answer (429, a 5xx, a timeout, no connection or TLS, robots.txt not reachable): the lane's other boards wait too (`LANE#` records a 429's or 503's back-off for the stack's visits). An outage of a platform judges none of its boards | Checked again by the next run |

A board that passes joins as `new` (`discoveredBy: list`), with its feed's own company name (none when the feed gives none: its jobs then show their own, else the board's key), `homeCountry` (the country of at least half its jobs whose country is known, else none, which means US Eastern visit times; a place is read as the US only from the feed's code, the country's name, or "City, ST" with a state code no country has), and its newest posting's date as `seededChangeAt`. The board table sets the first tier from that date (within 7 days `hot`, 30 `daily`, older `quiet`; no dates `daily`). Visits that stop before the end of its list leave that tier alone; its first complete read sets `lastChangeAt` to the later of the seed and the newest posting that read saw, and removes the seed. It joins as `new`, not `ok`, because a pasted link on an `ok` board is answered from the catalog, which holds none of its jobs until that visit.

**The order and the limit.** Boards with a posting in the last 30 days (or no dates) first, then the larger (the feed's total, else the jobs on its first page), then by key. `--limit N` is how many of the list's boards the catalog should hold after the run: boards already there count, an opted-out or paused board too (it is reported as held, and never read). The `maxBoards` switch is the hard cap: set it first (see "Change the other fields"), or nothing is added.

**Before you run it.** The order is: the adapter on, the catalog off, the import, then the catalog on.

- The cost mode must not be `paused`: the import stops, also when it is set while the import runs (read at most once a minute; the checks so far are kept).
- An adapter switched off, or one that switched itself off, is not checked: nothing reads its boards by any path.
- The import refuses to run while the catalog is on. Its checks and the visits would read the same hosts, and each reads a host's lane, then paces itself: the gap between an import's request and a visit's to one host is not kept (#452). `--while-visits-run` runs it anyway, knowingly, and says so.
- One run at a time: a lock file next to the results (`checks-dev.jsonl.lock`). A run that was killed leaves it: delete it if no run is going.
- Each run first prints the AWS account, the stack and the table it writes. A prod stack (`prod` is one of its name's dash-separated parts: `jobdeputy-prod-iad`, `jobdeputy-prod`) takes `--write` only with `--write-prod` as well.

**What a dry run writes.** No board, and not the board count. Its checks write the `LANE#` items (the last request, a back-off, a timeout mark) and the `ROBOTS#` items (the robots.txt cache) of the hosts they read, as visits do: that is what keeps the gap and the robots.txt rules from one run to the next.

```sh
# A dry run (the default): checks a sample of 5 boards a platform, adds no board, and says what it would add.
AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker catalog-import --stack jobdeputy-dev-iad \
  --list ~/lists/greenhouse.csv --list ~/lists/lever.csv --list ~/lists/ashby.csv \
  --list ~/lists/workable.csv --list ~/lists/workday.csv \
  --results ~/lists/checks-dev.jsonl --sample 5

# A stage: every board checked, then the 500 largest and most active that passed are added.
AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker catalog-import --stack jobdeputy-dev-iad \
  --list ... --results ~/lists/checks-dev.jsonl --limit 500 --write
```

- The command runs in `apps/worker`: give the files' full paths.
- `--results` keeps every check, one JSON line each, written as it comes: a run that stops (Ctrl-C, a lost connection) goes on from there next time, and a later stage reuses the checks. A result older than 14 days (`--recheck-days`) or `not_now` is checked again. A check is about the site, so one file serves every stack.
- `--platform greenhouse` (repeatable) checks only that platform's boards; `--sample N` only N a platform, spread over its list.
- The run prints one line a board (`pass  greenhouse:acme  120 jobs  US  hot`) and a summary: boards read and left out of the list (and why), verdicts in all and per platform, requests, boards the catalog held already (`held`, never checked), and boards added (`added`), added meanwhile by another path (`exists`) and refused at `maxBoards` (`full`). A dry run prints what it would add.
- At one request a second per host, every board of the list takes about two hours (Greenhouse's 7,300 boards share one host); Workday's companies each have their own.
- The checks are made from where you run it. Workday may answer AWS differently from a home address (#375): a board that passed but refuses the visits from AWS becomes `blocked` by the usual rules.

## A Workday company's other sites (#388)

A Workday company often has several public career sites on its own host (`acme.wd5.myworkdayjobs.com/External`, `…/Students`, `…/Subsidiary`), and an open list names one of them. The company lists every public site itself: its robots.txt has one `Sitemap:` line per site (`Sitemap: https://acme.wd5.myworkdayjobs.com/Students/siteMap.xml`). `--workday-sites` reads those lines and checks each site as the import checks any board.

```sh
# A small dry run: 5 hosts' other sites, checked, none added. Keep it small: its requests are
# real, and the --write run repeats them (a dry run remembers no host, so it never holds one back).
AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker catalog-import --stack jobdeputy-dev-iad \
  --workday-sites [--list ~/lists/workday.csv] --results ~/lists/checks-dev.jsonl --sites-hosts 5

# Add them (and print "Workday sites: N boards added.").
AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker catalog-import --stack jobdeputy-dev-iad \
  --workday-sites --results ~/lists/checks-dev.jsonl --write
```

- **Which companies.** The tenant hosts (`<tenant>.wdN.myworkdayjobs.com`) of the list's Workday boards and of the catalog's `new` and `ok` Workday boards. A tenant for which the catalog holds any board in another status (`opted_out`, `paused`, `removed`, `blocked`, `failing`) is not read at all, on any data centre, and that includes a board on Workday's shared host (`workday:wd5.myworkdaysite.com/acme/…` closes `acme.wdN.myworkdayjobs.com`), so an employer who asked us to stop one board is not asked about its others. The shared host itself is never read: its host names no company. A row of the board table that looks like a Workday key but is not one (a key typed by hand in mixed case) stops the run before any request, with the rows printed: an opt-out it holds would otherwise not be seen. Fix or delete each row; if it records an opt-out, write it again with the opt-out step above (the key in lowercase), and run again. Closing by tenant name closes that name on every data centre: two different companies that share a tenant name on two data centres are both left unread when either has a closed board.
- **What is read.** One request a host: `https://<host>/robots.txt`, through the visits' fetcher (the `JobDeputyBot` user agent, the never-read list on every hop), one host at a time. Between any two requests of the step there are at least 2 seconds (the Workday adapter's gap if longer), whatever the host, and the stack's own gap to that host (`LANE#<host>`) is kept too. Its rules are cached as a visit caches them (`ROBOTS#<host>`, 24 hours; a robots.txt that is not there, a 4xx, is cached as no rules, which allows everything, as visits read it), so the checks that follow ask the cache. A 429 or a 5xx makes the lane wait, as for a visit. Three refusals in a row from one data centre (`wdN`: a 429, a 5xx, a timeout, no connection or a TLS failure; only a real answer that is none of these starts the count again) stop the step on that data centre: its other hosts are reported `notNow`, for a later run, and the other data centres go on (they take turns, so one centre's hosts never all come first). A host whose lane is waiting is not asked. The sitemaps themselves are never read: only the site's name is taken from each line.
- **Which hosts a run reads.** A `--write` run remembers when it read each host's robots.txt itself (`SITES#<host>` in `catalog-boards`, `checkedAt`, kept 30 days, written only when robots.txt answered: a 2xx, or a 4xx that names no site), and, apart, when a host last refused it (`refusedAt`: a 429, a 5xx, a timeout, no connection; the host still counts as never read). A dry run remembers nothing. A run asks the hosts never tried first, then those that refused longest ago (so a few hosts that keep refusing do not stop their data centre before its other hosts every run), then the longest unread, and skips a host it read within the last 7 days (`recent`), so runs a day apart move through every host. The robots.txt cache (`ROBOTS#`) does not decide this: it holds rules only, not the `Sitemap:` lines, so a host a visit read an hour ago is still asked once (its own request, paced as every other).
- **What becomes a site.** A line `https://<this very host>/[<locale>/]<site>/siteMap.xml` (a `# comment` after it is ignored, as the robots.txt parser ignores it on every line), whose site and list robots.txt lets us read. A line on another host (another tenant's too), over `http:`, with a port, or of any other shape is left out and counted.
- **Then the import.** The sites found are the run's candidates, instead of the list's boards: a site the catalog holds (the board the company was known by, an opted-out one) is counted as `held` and never checked, and every other one gets the import's one check and joins as `new`, `discoveredBy: list`, exactly as in [A stage's boards](#a-stages-boards-387). `--limit`, `--sample`, `--write`, the lock and the results file work as there.
- **Prod.** On a prod stack every `--workday-sites` run needs `--write-prod`, a dry run too: a dry run still asks the sites and writes the stack's `LANE#` and `ROBOTS#` items (`SITES#` only with `--write`). A stack is prod when `prod` is one of its name's dash-separated parts (`jobdeputy-prod-iad`, `jobdeputy-prod`).
- **Limits.** The caps count new sites only: a site the catalog holds is outside them. At most 50 `Sitemap:` lines read a host, 10 new sites a host, 500 new sites a run, and 100 hosts a run (`--sites-hosts`, at most 200; at one request every 2 s or more, 200 hosts take at least 7 minutes, more when a host does not answer; the run prints this before it starts). A run that reaches a cap says how many hosts are left; run it again the next day for the hosts it has not read yet. A host's sites past its cap come the next time the step reads that host, a week later at the soonest (the sites added are held then, so the others come next, and nothing is added twice).
- **Switched off, nothing happens.** It reads nothing with the Workday adapter switched off or switched itself off (asked again before each host), and stops with the cost mode `paused`. Switched off is how the switches are in dev and prod until the maintainer turns Workday on for an import.
- **Nothing is guessed.** It never tries site names that a company did not list, other data centres (`wd1` … `wd103`) for a company, or tenant names. Workday's 429s to our user agent (#455) are read as "not now", never worked around.

## After a rollback (#392)

**An older build reads a setting that names an unknown adapter as all off**, including `"gem": {"enabled": false}`: the switches are strict. After any rollback past #392, by hand or a prod auto-rollback ([release.md](release.md)), check each stack's `catalog-switches` setting: if it names `gem`, the whole catalog is off on that stack until the key is removed (`aws ssm get-parameter` / `put-parameter`, without `adapters.gem`). The same for `teamtailor` and `pinpoint` after a rollback past #395. The same holds for `answers` and #451.

## An employer asks us to stop (#384)

(A sitemap board, `sitemap:<host>`: not by this script yet; see [The sitemap adapter](#the-sitemap-adapter-391).)

The crawler's user agent, `JobDeputyBot/0.1 (+https://jobdeputy.com/bot)` (`packages/shared/src/crawler.ts`), links to its public page, `/bot`. The page tells a site owner to use robots.txt, and an employer whose jobs are on a hiring platform to write to the support address with their board's address. Such a request comes here.

1. **Find the board's key** from the address they sent: the platform and the company's name in it, lowercase. `boards.greenhouse.io/acme` is `greenhouse:acme`; `jobs.lever.co/acme` is `lever:acme` (`jobs.eu.lever.co/acme`: `lever:eu:acme`); `jobs.ashbyhq.com/acme` is `ashby:acme`; `apply.workable.com/acme` is `workable:acme`; `acme.wd5.myworkdayjobs.com/External` is `workday:acme.wd5.myworkdayjobs.com/external` (on `wdN.myworkdaysite.com`: `workday:<host>/<tenant>/<site>`); `jobs.gem.com/acme` is `gem:acme`; `acme.teamtailor.com` (any page of it) is `teamtailor:acme`; `acme.pinpointhq.com` is `pinpoint:acme`. The rule in code is `adapter.boardKey(ref)` for `adapterForUrl(url)` in `packages/catalog/src/registry.ts` (for the first five, the same as `boardKey(boardFromUrl(url))` in `boards.ts`, except Workday's shared host, which adds the tenant).
2. **Run the script** in prod (and in dev only if it matters there):

   ```sh
   scripts/catalog-opt-out.sh jobdeputy-prod-iad greenhouse:acme --profile <prod profile>
   # A board the catalog does not hold yet: only once the key is checked.
   scripts/catalog-opt-out.sh jobdeputy-prod-iad greenhouse:acme --new-board --profile <prod profile>
   ```

   It prints the board's status, open jobs and visit before and after, and sets only `status` to `opted_out`, whatever the visit state. A key the table does not hold stops the script (`not in the catalog: check the key, or pass --new-board …`), and nothing is written: most often a mistyped key. For a board the catalog does not hold yet, check the key and run it again with `--new-board`: it prints `Not in the catalog: recording a new opted_out row for <key>` and writes a minimal `opted_out` row, only where no row is ([data-model.md](../data-model.md), section 19). Nothing plans or visits that row, and no crawl or import can add the board later. A row written with a wrong key records an opt-out nobody asked for: delete it by hand. A key that is not a board's, or whose platform has no adapter, is refused. A visit already running finishes first (its last write leaves `opted_out` alone).
3. **Wait for the closing visit.** The planner queues it within 30 minutes (`reason: close`, at most once a day while jobs are open), even with the catalog, the adapter or the cost mode switched off. It closes every open job of the board (`closedReason: board_opted_out`) with no request to the site, normally within the hour, a few hours on the longest lane. Run the script again to check: it changes nothing the second time, and prints `Done: no open job left` when the board has none. After that the board is never queued again.
4. **Reply** to the employer once it is done.

**A Gem board (#392).** An opt-out or a pause of a `gem:` key holds on these paths, whatever the switches say: a pasted link (409 `not_read`, the API reads only the board's row), and every request a person's crawl makes to `jobs.gem.com` or `api.gem.com`, whether the pasted link, a redirect hop, a link the crawl follows, or a list run's company page (the crawl worker asks the board's row before each such request, once per board). The per-person crawl does not read Gem's embedded boards (`boardFromHtml` does not know them), so an embed is never requested as a board. With the catalog's Gem adapter off, nothing else reads it.

**A Teamtailor or Pinpoint board (#395).** The same as Gem, with one difference: every address on the company's host (`acme.teamtailor.com`, `acme.pinpointhq.com`) names the board, so the crawl asks the board's row before it requests any page of that host, its root included (the gap of a Workday tenant's root, below, does not arise). A career site on the employer's own domain is not a board of ours: robots.txt is its only stop.

What an opt-out covers: our catalog never visits the board again (the visit worker's closing visit closes its listings in the catalog; copies people already saved are not touched), a link a person pastes to that board is refused (409 `not_read`, whatever the switches say), a person's crawl never reads it, whichever way it reaches the board (the link, a list run's company, a page that redirects to or embeds it, #374 PR B), and a board the catalog did not hold is recorded (`--new-board`) so that no crawl adds it. What it does not cover:

- **An address on a board's host that names no board** (a Workday tenant's root, `boards.greenhouse.io/`) is requested, with its host's robots.txt, before the hop to the board it redirects to is asked ([flows/catalog.md](../flows/catalog.md), the crawl worker's known gap). The board itself is then not read.
- **robots.txt is the only stop for a site the employer runs** that is not a board on a platform we read: the script takes board keys only.

## Place names (#378)

**Credit.** The country packs' city names (`packages/catalog/src/classify/packs/us.ts`, `gb.ts`, `in.ts`) were chosen from [GeoNames](https://www.geonames.org/) ([`cities15000`](https://download.geonames.org/export/dump/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and changed by hand; the states, aliases and areas are written by hand. Wherever places the packs resolved are shown or given out, show the credit in [`packages/catalog/data/places/README.md`](../../packages/catalog/data/places/README.md), beside the title lists' credits. To add places or a country, follow that file.
