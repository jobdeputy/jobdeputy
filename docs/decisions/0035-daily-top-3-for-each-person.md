# 0035: The daily top 3: picked in code, saved once a day, for premium accounts

- **Status:** Accepted (the maintainer chose who gets them on 2026-12-20, and changed it on 2026-12-22: [Amended](#amended-2026-12-22-premium-accounts-only-551))
- **Date:** 2026-12-20
- **Task:** #551

## Context

Matches fills only when a person starts a search. The shared catalog ([0034](0034-shared-catalog-tables-sources-and-fields.md)) holds thousands of open jobs its visits keep fresh, and nothing brings them to a person. [0018](0018-shared-job-catalog-and-matching.md) plans automatic matching with AI scoring, for premium accounts. This is a smaller step: each person with a saved active role gets up to 3 of those jobs a day, chosen without AI.

## Options considered

1. **One message a person on a queue (chosen).** A daily message has a worker queue everyone who may get picks; the worker takes one person at a time and keeps the published files it read for the next. A failure costs one person one retry.
2. **One function that goes through everyone.** Nothing to queue, but one person's failure stops or repeats the rest, and the run ends at 15 minutes.
3. **Match on read, when the person opens Matches.** No schedule, but the picks would not be saved, would change during the day, and an assistant that asks first thing would wait for the files.
4. **A key in the catalog's switches.** One setting less, but those are read strictly: a function rolled back to a build without the key would read the whole catalog as off.

## Decision

- **A picks day starts at 08:00 UTC**, and the daily message is sent at 08:35. The proposal was about 07:05 UTC: in winter that is when the US night visits start (2 AM Eastern), not when they end, and with a day that starts at midnight a person in the US who saves their filters in the evening would use up the next morning's picks.
- **A day is saved once, in one transaction:** its record (`usage` `PICKS#<day>`), the jobs, their places in Matches (`COMPANY#`) and the audit entry. The record's condition makes retries, repeated messages and runs at the same moment change nothing.
- **The first picks** come from the `preferences` stream through a Pipe, 10 minutes after a new role or the first search settings, so the set-up's later answers count. The API never sends to a queue ([0003](0003-serverless-aws-stack.md)).
- **The order** of the jobs that fit: the role's priority, a title that names the role (added 2026-12-22, #755), the exact level asked for, an employer not picked in the last 7 picks days, stated pay that meets the minimum, how sure a sponsor, the newest, then the job's ID. A trial on the dev catalog showed why the level, the employer and the sponsor's strength are in it: a "Senior Software Engineer" got Staff jobs first, the same company came two days running, and an employer with one approved petition counted as a sure sponsor. These only order: the filter still decides what fits, and `sponsorsOnly` still takes any record.
- **Picks never displace anything:** a company with all its places in Matches taken gets no pick.
- **Any catalog file that cannot be read stops the run** for that person, and it is tried again: a day made from part of the jobs could not be corrected later.
- **Premium accounts get them** (the maintainer's decision, 2026-12-22; it replaced "everyone, free" of 2026-12-20: [Amended](#amended-2026-12-22-premium-accounts-only-551)). It is one setting (`audience`): `premium`, the default, or `everyone`, read by one function (`mayGetPicks`). The daily email (#546) goes only with a day's picks, so it is premium too. [0018](0018-shared-job-catalog-and-matching.md), section 7, keeps automatic matching with AI scoring premium.
- **Off by default** in every environment (`enabled`), in a setting of its own.
- **No description is stored** (#517): a pick holds the posting's facts and its link.

## Why

- Reading the files once per container, not per person, is what keeps the run cheap: ranking 8,662 jobs takes tens of milliseconds, reading them takes seconds.
- One queue for both triggers gives both the same retries, dead letters and alarm, and needs one function.
- Nothing runs when nobody is due, and the only idle cost is one short run a day ([0005](0005-pre-launch-cost-guardrails.md)).

## Consequences

- The `preferences` table gets a stream.
- This adds 13 resources to each cell stack: the shared dev stack has 436, prod 376, under the budget of 450 that #626 made room for ([Room in the cell stack](../testing.md#room-in-the-cell-stack)).
- The worker may list the premium group: a worker has no token to read a tier from.
- A pick whose posting closes stays in Matches until it leaves the 30-day window: no page the person saved lists it, so no crawl closes it. A follow-up.
- An employer with two boards under different names, and no government record in common, can still take two places (#528).

## Amended 2026-12-22: premium accounts only (#551)

- **Before:** everyone got the daily top 3, free (2026-12-20), with `audience` defaulting to `everyone`.
- **Now:** the daily top 3 and its email (#546) are for premium accounts only. `audience` defaults to `premium`; `everyone` stays a choice in the setting, so the maintainer can change it back without a deploy.
- **The maintainer's reason:** cost at scale, and a reason to upgrade. The picks use no AI, but their cost grows with every person: about $0.03 a day for 1,000 people, $3 a day ($90 a month) for 100,000, most of it database writes ([the flow's cost](../flows/daily-picks.md#cost)). Counting only premium accounts keeps it to those who pay.
- **What changed with it:** the Profile page shows Daily email, and says Not looking right now pauses the picks, only to premium accounts. The worker already asked the premium group when `audience` is `premium`: nothing else in the run changed.
