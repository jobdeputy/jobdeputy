# Runbook: the shared job catalog

How to switch the catalog and its adapters on and off, and the maintainer's other catalog jobs. Built so far: the switches, the robots.txt cache and the never-read list (#370), the planner (twice an hour) with the visit queue (#371), and the visit worker that reads the queue (#372). What the catalog is and how it works: [flows/catalog.md](../flows/catalog.md) and [0034](../decisions/0034-shared-catalog-tables-sources-and-fields.md).

## The switches

One SSM parameter per stack, `/jobdeputy/<stack>/catalog-switches` (for example `/jobdeputy/jobdeputy-dev-iad/catalog-switches`), changed without a deploy. It takes effect within 5 minutes (the readers' cache). No function writes it.

```json
{
  "enabled": true,
  "adapters": {
    "greenhouse": { "enabled": true },
    "lever": { "enabled": true, "minGapMs": 2000 }
  },
  "maxBoards": 500,
  "launched": { "fields": ["it"], "countries": ["US", "GB", "IN"] }
}
```

| Field | What it does | When left out |
|---|---|---|
| `enabled` | The whole catalog. Off: the planner queues nothing and a waiting visit ends without a request. A pasted link is then crawled as before the catalog, except an `opted_out` or `paused` board, which is refused whatever the switches say (#374) | off |
| `adapters.<id>.enabled` | One adapter (`greenhouse`, `lever`, `ashby`, `workable`, `workday`). Off: its boards are not planned, and a waiting visit ends without a request. With the catalog on, it also blocks pasted links to the boards the catalog holds on that platform (409 `not_read`, #374); a board it does not hold yet is still crawled for the person who pasted it | off |
| `adapters.<id>.minGapMs` | The gap between two requests to one host, in milliseconds (0 to 60,000). It can only make the adapter slower: the gap used is the larger of this and the adapter's reviewed gap | the reviewed gap |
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

`<stack>-CatalogVisitsWorker…` reads `<stack>-catalog-visits.fifo`, one message per invocation and at most five lanes at once (the rules: [flows/catalog.md](../flows/catalog.md#visits), "What a visit does"). Each message logs one line, `Catalog visit`, with the board, the visit's ID and `seq`, the `outcome`, and how many requests it sent and jobs it wrote, closed and held back:

| `outcome` | What happened |
|---|---|
| `read` | The list was read to its end, or answered "unchanged" |
| `continued` | A long board: the place is saved and the visit queued again |
| `failed`, `blocked` | The site or its feed failed, or refuses us; `why` is the board's `lastError`. `blocked` with `never_read`: the board's own host is now on the never-read list, or the board or its robots.txt redirects to one. `failed` with `invalid_board` or `invalid_url`: the board's row does not fit its adapter (logged as an error); fix or remove the row |
| `not_now` | A 429, a 503, a page that timed out, or a robots.txt that could not be read: nothing counts against the board, and the lane waits (after a timeout only when the visit before in the lane timed out too: then 15 minutes). Any other fault of the site (a 500, a host that cannot be reached) is `failed` |
| `skipped` | No request was made; `why` says which: the catalog or the adapter is off, the cost mode is `paused`, the board is `paused` or `removed`, the lane was told to wait (`lane_waiting`), the board is the dev test route's (`test_board`), the settings could not be read on the message's last delivery (`settings_unreadable`), or the message could not be held on its last delivery (`not_held`) |
| `closed_out` | An opted-out board's open jobs were closed |
| `ended` | A `details` or `reclassify` visit, which does nothing until #381 and #380 |
| `dropped` | The message took nothing: a copy, or out of date |
| `lost` | The planner took the visit back while it ran |

A run that throws (DynamoDB or S3 not answering, a setting in SSM that could not be read, a fault in the code) logs `A catalog visit failed and will be delivered again` (the third time, `A catalog visit failed on its last delivery`) and is delivered again twice, a minute later and then five minutes later (so a fault of a few minutes is outlasted; after the third failure it goes to the dead-letter queue at once; a run whose message could not be hidden again makes no visit, and on the third delivery, which no other follows, it gives the visit back without a request to the site: the warning `Could not hold a visit message on its last delivery; its visit moves on`, a `Catalog visit` line with `skipped` / `not_held`, and the board is visited at its next wave): it finds its own visit `running` and goes on. Its lane waits with it. A run that Lambda stops at its 10 minutes comes back after the queue's 15. A message that arrives in a lane other than its board's (`arrived in the lane …`) is refused the same way: the Pipe's message group no longer follows the board's `lane`, which is a fault to fix before any visit is made. After the retries the message is in `<stack>-catalog-visits-dlq.fifo`, the queue health check emails ([alarms.md](alarms.md#dead-letter-queue-not-empty)), and the board stays `running` until the planner takes its visit back 48 hours after it was taken. Read the worker's error first; the board needs nothing done to it. One case leaves no `running` board: after the warning `Could not hold a visit message on its last delivery`, the visit was given back (`skipped` / `not_held`), the board is `idle`, and the run then failed with SQS's own error, so the message is in the dead-letter queue. Find why SQS refused or did not answer (a permission taken from the worker's role, throttling) or why the run started so late (Lambda throttled).

**A visit has waited a day** (`…CatalogVisitsOldestVisitAlarm…`): visits are not being made. Either the worker fails or is throttled (its errors, and the dead-letter queue), or one lane holds more than a day of visits (the `Catalog visit` lines of one host, one after another, with no errors). For a lane that is too long, lengthen nothing: lower how many of its boards are due at once (their tiers), or raise the lane's share only after reading the source's terms again.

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

## Maintainer scripts

Each runs with the maintainer's own role and writes only `catalog-boards`. They come with the issue that needs them, and this page gets each one's steps then:

| Job | Script | Added in |
|---|---|---|
| Switch the catalog or an adapter on or off | `scripts/catalog-switch.sh` | #370 |
| An employer asks us to stop: set its board to `opted_out` (one closing visit then closes its jobs without a request) | `scripts/catalog-opt-out.sh` ([below](#an-employer-asks-us-to-stop-384)) | [#384](https://github.com/jobdeputy/jobdeputy/issues/384) |
| A stage's first boards | the seed script | [#389](https://github.com/jobdeputy/jobdeputy/issues/389) |
| Classify a board's stored jobs again | the reclassify script | [#380](https://github.com/jobdeputy/jobdeputy/issues/380) |

## An employer asks us to stop (#384)

The crawler's user agent, `JobDeputyBot/0.1 (+https://jobdeputy.com/bot)` (`packages/shared/src/crawler.ts`), links to its public page, `/bot`. The page tells a site owner to use robots.txt, and an employer whose jobs are on a hiring platform to write to the support address with their board's address. Such a request comes here.

1. **Find the board's key** from the address they sent: the platform and the company's name in it, lowercase. `boards.greenhouse.io/acme` is `greenhouse:acme`; `jobs.lever.co/acme` is `lever:acme` (`jobs.eu.lever.co/acme`: `lever:eu:acme`); `jobs.ashbyhq.com/acme` is `ashby:acme`; `apply.workable.com/acme` is `workable:acme`; `acme.wd5.myworkdayjobs.com/External` is `workday:acme.wd5.myworkdayjobs.com/external` (on `wdN.myworkdaysite.com`: `workday:<host>/<tenant>/<site>`). The rule in code is `boardKey(boardFromUrl(url))` in `packages/catalog/src/boards.ts`.
2. **Run the script** in prod (and in dev only if it matters there):

   ```sh
   scripts/catalog-opt-out.sh jobdeputy-prod-iad greenhouse:acme --profile <prod profile>
   ```

   It prints the board's status, open jobs and visit before and after, and sets only `status` to `opted_out`, whatever the visit state. A board the table does not hold yet gets a minimal `opted_out` row, written only where no row is ([data-model.md](../data-model.md), section 19): nothing plans or visits it, and no crawl can add the board later. So check the key first: a wrong one records an opt-out for a board nobody asked about (delete that row by hand). A key that is not a board's, or whose platform has no adapter, is refused. A visit already running finishes first (its last write leaves `opted_out` alone).
3. **Wait for the closing visit.** The planner queues it within 30 minutes (`reason: close`, at most once a day while jobs are open), even with the catalog, the adapter or the cost mode switched off. It closes every open job of the board (`closedReason: board_opted_out`) with no request to the site, normally within the hour, a few hours on the longest lane. Run the script again to check: it changes nothing the second time, and prints `Done: no open job left` when the board has none. After that the board is never queued again.
4. **Reply** to the employer once it is done.

What an opt-out covers: our catalog never visits the board again (the visit worker's closing visit closes its listings in the catalog; copies people already saved are not touched), a link a person pastes to that board is refused (409 `not_read`, whatever the switches say), and a board the catalog did not hold is recorded so that no crawl adds it. Not yet:

- **A board reached another way** (a list run's company, or an employer's page that redirects to or embeds the board) is still read by a person's crawl until the worker answers from the catalog ([#374](https://github.com/jobdeputy/jobdeputy/issues/374) PR B, #447). The page promises a stop on every read of an opted-out board, so #447 is merged before the page goes live.
- **robots.txt is the only stop for a site the employer runs** that is not a board on a platform we read: the script takes board keys only.
