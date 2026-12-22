# Runbook: the daily top 3

What it does: [flows/daily-picks.md](../flows/daily-picks.md). It ships switched off everywhere.

## The setting

One SSM parameter per stack, `/jobdeputy/<stack>/daily-picks`, changed without a deploy. It takes effect within 5 minutes.

```json
{ "enabled": false, "audience": "premium" }
```

| Field | What it does | When left out |
|---|---|---|
| `enabled` | The daily picks. Off: the daily message and a new role's message end at once | `false` |
| `audience` | Who gets them, and so the daily email: `premium`, only accounts in the `premium` group (decision [0035](../decisions/0035-daily-top-3-for-each-person.md), amended 2026-12-22, #551), or `everyone` | `premium` |

**It fails closed:** a missing setting, one that is not JSON, or one with an unknown field or value is off, and the worker logs `Invalid daily picks switch; off` or `The daily picks switch is missing or not JSON; off`. While SSM cannot be read, runs fail and are tried again.

A deploy leaves the value alone unless the parameter's resource changes (an infra test pins it).

## Before switching it on

1. The maintainer has said to switch it on in this stage. Who gets it is decided: premium accounts only ([0035](../decisions/0035-daily-top-3-for-each-person.md#amended-2026-12-22-premium-accounts-only-693)). A stage switched on earlier with `"audience":"everyone"` keeps it until the value is written again: check it with `aws ssm get-parameter --name /jobdeputy/<stack>/daily-picks --query Parameter.Value`.
2. The shared catalog is on in the stack, with at least one adapter, and `launched` names the field and the countries ([catalog.md](catalog.md#the-switches)). Without that, runs end as `off`, `no_country` or `not_published`.
3. The published files are there: `catalog/snapshots/v1/<country>/it/manifest.json` in the documents bucket.
4. The cost mode is not `paused` ([crawl-limits.md](crawl-limits.md#cost-modes-275)).
5. The code that shows the picks is deployed too, so an assistant can say which jobs are the day's.

## Switch it on or off

```sh
aws ssm put-parameter --overwrite --name /jobdeputy/jobdeputy-dev-iad/daily-picks \
  --value '{"enabled":true,"audience":"premium"}' --profile jobdeputy-dev-iad
```

The next daily message (08:35 UTC) picks for every premium account with an active role; a person who saves a new role gets theirs 10 minutes later. Off again: the same with `"enabled":false`. Picks already saved stay.

## The daily email (#546)

What it does: [flows/daily-picks.md](../flows/daily-picks.md#the-daily-email-546). It ships switched off everywhere, with its own setting, apart from the picks':

```json
{ "enabled": false }
```

at `/jobdeputy/<stack>/daily-picks-email`, changed without a deploy, taking effect within 5 minutes, and failing closed as the picks' does (`Invalid picks email switch; off`, `The picks email switch is missing or not JSON; off`). A deploy leaves its value alone (an infra test pins the resource).

### Before switching it on

1. The maintainer has said to switch it on in this stage. The daily picks are on there too (an email only follows saved picks).
2. **SES may email anyone from this account.** A new account's SES is in the sandbox: it sends only to addresses verified in that account. Prod's (and dev's, to email real people) must have production access first: SES console in the app account → Account dashboard → Request production access (as for the invites, [09-invite-sender.sh](../../infra/bootstrap/09-invite-sender.sh)). Check: `aws sesv2 get-account --query ProductionAccessEnabled --profile <stage profile>`.
3. **The sending identity is shared with the account**: `/jobdeputy/mail/invite-sender-identity-arn` exists in it (`infra/bootstrap/09-invite-sender.sh`, management account). The identity's policy already allows admin@ alone, which is what the email uses.
4. **The links' signing key is there:** `scripts/picks-email-key.sh <stack> --profile <profile>` (once per stack; `--rotate` makes every link already sent stop working). Without it no email goes out and no link is honoured.
5. The stack has a site (`SITE_URL`) and an API address: shared stacks do; personal and PR stacks never email.
6. Optionally, before the others: the maintainer (a premium account; the Profile page shows Daily email only to those) chooses the email on their own Profile page, switches it on, and checks the next morning's email, its links, and that one-click unsubscribe (Gmail's Unsubscribe) turns the choice off.

### Switch it on or off

```sh
aws ssm put-parameter --overwrite --name /jobdeputy/jobdeputy-dev-iad/daily-picks-email \
  --value '{"enabled":true}' --profile jobdeputy-dev-iad
```

Off again: the same with `"enabled":false`; picks go on being made. Turning the daily picks off stops the email too.

### Checking it

The `Daily picks run` line carries `email` on a saved day: `sent`, `off`, `not_chosen`, `no_address`, `not_set_up` (no key or no sending identity) or `failed` (with a `Daily picks email not sent` warning naming the error, for example `MessageRejected` in the sandbox). Never the address or the jobs.

```text
filter message = "Daily picks run" and outcome = "saved"
| stats count() as people by day, email
```

Unsubscribes: the profile function's `Unsubscribed from the daily picks email` and `Unsubscribe link refused` lines, and the person's audit (`profile.picksEmailStopped`).

## Checking a run

The worker (`DailyPicksWorker`) logs one line a message, with no personal data:

- `Daily picks planned`: `withRole`, `queued`.
- `Daily picks run`: `outcome` (`saved`, `day_done`, `off`, `not_eligible`, `being_deleted`, `inactive` (#700: no visit in more than 30 days), `no_role`, `not_looking` (#549), `no_country`, `not_published`), `day`, `picked` (0 to 3), `fitting` (jobs that passed the person's filter), `stoppedEarly`, `email` (#546, above), `ms`.
- `Daily picks run failed`: with the error; the message is tried again.

In CloudWatch Logs Insights, a day's outcomes:

```text
filter message = "Daily picks run"
| stats count() as people, avg(picked) as picks, max(ms) as slowest by day, outcome
```

## Messages in the dead-letter queue

A person's picks (or the day's planning) failed 3 times. Nothing wrong was saved. Read the error in the log: a damaged or missing catalog file is mended by the catalog's weekly repair, or by starting it ([catalog.md](catalog.md)). Then redrive the queue ([alarms.md](alarms.md)): the run makes the picks of the day it runs on, and one that has its picks already is left as it is.
