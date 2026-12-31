# Flow: the daily top 3 (#551)

Once a day, each premium account with a saved active role, unless they said they are not looking or have been away more than 30 days (#700), gets up to 3 open jobs from the shared catalog, from 3 different employers, saved to their Matches and marked with the day. No AI is used. Decision: [0035](../decisions/0035-daily-top-3-for-each-person.md), amended 2026-12-22 (#551): premium accounts only. **Built, and off in every environment** ([runbook](../runbooks/daily-picks.md)).

- **Keep it true:** a PR that changes this flow updates this file, like [data-model.md](../data-model.md).

```mermaid
flowchart LR
  S[Schedule<br/>08:35 UTC] -->|plan: true| Q[[daily-picks queue<br/>and dead-letter queue]]
  P[(preferences)] -->|stream, Pipe:<br/>new role, first settings| Q
  Q --> W[Daily picks worker]
  W -->|one message a person| Q
  F[(S3: catalog/snapshots)] -->|#699: the files the roles need,<br/>kept per container| W
  C[(catalog-jobs,<br/>catalog-boards)] -->|each pick read again| W
  W -->|one transaction| U[(usage<br/>PICKS#day, COMPANY#)]
  V[API: GET /me/profile,<br/>MCP tool calls] -->|#700: at most<br/>once a day| SN[(usage<br/>SEEN)]
  SN -->|last visit| W
  W --> J[(jobs<br/>pickedOn)]
  W --> A[(audit<br/>picks.saved)]
  W -.->|#546: chose it, picks saved,<br/>email switch on| E[SES as admin@jobdeputy.com]
  E -.-> I[Person's inbox]
  I -.->|unsubscribe link<br/>signed token| X[API: /email/unsubscribe]
  X --> PR[(users PROFILE<br/>picksEmail: false)]
```

## Who

- **Premium accounts** (the Cognito group `premium`): the switch's `audience`, `premium` by default (#551; decision [0035](../decisions/0035-daily-top-3-for-each-person.md#amended-2026-12-22-premium-accounts-only-693)). The worker has no token, so it lists the group (`premiumMembers`, kept 5 minutes). `everyone` is the setting's other choice.
- **The daily email** goes only with a day's picks, so it is premium too. The Profile page shows Daily email only to the premium tier, read from the person's own token (`useTier`); for display only. The API saves `picksEmail` for anyone: the worker never makes picks, so never sends, for an account the `audience` leaves out, and the API cannot know the `audience` (it is the worker's setting).

## Away for 30 days (#700)

- **A visit** is a signed-in read of the profile (`GET /me/profile`, which the web app makes on every visit) or an MCP tool call the person's grant allows. It is kept as the UTC day in `usage` `SEEN` (`seenOn`, [data-model.md](../data-model.md)).
- **One write a day at most:** the update's condition refuses a second write the same UTC day, and each API container remembers whom it marked today, so it does not even try again (`seenMarker`). A write that fails is logged as a warning (`Visit not recorded`) and never fails the request; the next visit tries again.
- **The run** reads `seenOn` once, after eligibility and before anything else of the person: more than 30 days before today (`PICKS_INACTIVE_AFTER_DAYS`) ends it as `inactive`, with nothing saved and no email. Their next visit records today, so the next run (the same day's, if one comes, or the next day's) picks for them again.
- **No visit recorded** (an account from before #700 that has not visited since) counts as one on 2026-12-22 (`PICKS_SEEN_KEPT_SINCE`): nobody's picks paused the day it shipped, and an account nobody uses pauses 30 days later.
- **The Profile** tells premium accounts, under Search status: "Daily picks pause after 30 days away, and start again when you come back."
- **The extension** calls other routes, so using it alone does not count; a person using it also opens the web app to see what it saved.

## When

- **Every day:** a message at 08:35 UTC. The queue holds each message for 10 minutes, then the worker finds everyone with an active role who may get picks and queues one message a person.
- **The first time:** 10 minutes after a person saves a new role, or their search settings for the first time. The set-up saves its later answers (places, pay, visa) in that time.
- **A picks day** is a UTC day that starts at 08:00 (`picksDay`): 3 or 4 AM in New York, 08:00 or 09:00 in London, 1:30 PM in India. A person whose first picks come in the evening gets others the next morning.

A day is made once. Changing a role or a setting changes the next day's picks.

## Which jobs

1. **The jobs:** every open job published for the countries of the person's places (a role's own places, else the settings'; with no place saved, the country the person lives in, from the Profile, whole, as the first jobs take it; a role with an empty list of places is open to any), in the launched countries and fields, from adapters that are on. **Only the files the roles need (#699):** each role's title and other titles are classified by the catalog's own classifier (`roleFamilies`, made once a container), so a role reads the family its jobs were placed in, in its own countries: a US software engineer reads `catalog/snapshots/v1/us/it/software/*`, never the UK's or another family's. A title whose family cannot be known (the classifier gives none, or a field not launched) reads all of the launched fields' files in the role's countries, never none. A job the filter would take but the catalog placed in another family (a "Software Engineer in Test", in `qa`, for a "Software Engineer" role) is not read unless one of the role's titles names that family.
2. **The filter:** `jobFilter`, as for Matches and `search_jobs`, and one rule more: a job whose text refuses sponsorship is left out where the person needs it (a published line has no description, which is where the filter looks for this).
3. **Left out:**
   - a job first seen more than 30 days ago;
   - a job the person has, at any stage, hidden or put aside (#1037), the posting a brought job was matched to, or a repost of one they have;
   - a job picked before;
   - a company at the application limit, on every board it is known by;
   - a company with all its places in Matches taken: a pick there would be hidden, or would hide another job.
4. **The order.** Each line only decides between jobs that are equal on the ones above it. None of them leaves a job out:
   1. the matched role's priority;
   2. a title that names the role (#755): its words together ("Senior Data Engineer II"), or split as employers do ("Software Engineer, Backend" for a backend engineer). Then one that only has the words, about something else ("Data Center Engineer" or "Manager, Data Engineering" for a data engineer);
   3. the level the person asked for: the saved one, else the one in the role's title. A job of that level first, then one whose title says none, then one of another level the filter let through. "Staff" can mean senior, so the filter keeps it for a person who asked for senior, but here it goes last. A role that asks for no level is answered by any;
   4. an employer not picked for the person in the last 7 picks days;
   5. a stated pay that meets the minimum;
   6. how sure a sponsor it is: its text offers it, or the employer is on the UK register or has a US record of 5 approved petitions or more; then a US record of fewer, or with no count; then neither. "Only known sponsors" keeps all of the first two;
   7. the newest (posted, else first seen).

   The job's ID settles a tie.
5. **One an employer:** jobs share an employer when they share a board, the employer's name (no case, accents or legal suffix) or a government sponsor record. The day's record keeps these names for each pick, which is how the next 7 days know the employer again.
6. **Each pick is read again** from the catalog's tables as it is taken: still open, its board still giving out, and still passing the filter as the job Matches will hold.

Fewer than 3 fit: those are saved, and the day's record says how many. None is made up.

## When it cannot

| What happens | What the run does |
|---|---|
| A manifest or a file the person's roles need is damaged, missing or refused; a setting or a table cannot be read | Throws. Nothing is saved; the message is tried again, 3 times in all, then waits in the dead-letter queue |
| Nothing is published yet for the person's countries, no place saved and no country on the Profile, no active role, not looking (#549: the profile's `searchStatus` is `not_looking`, chosen on the Profile page), away more than 30 days (#700: `inactive`), not eligible, switched off | Ends. No day is saved, so a later run that day can still make it |
| Another run saved the day first | Ends: one transaction makes the day, on the condition that there is none |
| A crawl saved one of the jobs, or changed a company's places, meanwhile | Chooses again from what is there now, 3 times at most |
| The last visit cannot be read (#700) | Throws, as any table that cannot be read |
| The account is being deleted | Ends, writing nothing. The picks and their records are in `usage`, `jobs` and `audit`, which deletion erases; its final sweep, 15 minutes later, takes what a run already under way wrote |

## Where they show

- **Matches** lists a pick as any other job, with "Daily pick" and its day under when it was posted (`pickedOn`).
- **An assistant** asks `list_matches` with `picks: "latest"` ([mcp.md](mcp.md#the-daily-top-3-551)).
- **By email (#546)**, to a person who chose it. **Built, and off in every environment** behind its own switch ([runbook](../runbooks/daily-picks.md#the-daily-email-546)).

## The daily email (#546)

- **Who:** a person who gets picks (premium, #551) and whose profile says `picksEmail: true` (Profile → Your search → Daily email, after Search status, shown to premium accounts only; off unless chosen). The set-up does not ask.
- **When:** right after the run that saves a person's day saves it with at least one pick, in the same worker. Only that run emails, so a person gets at most one email a day, and none on a day with no picks. A run that ends any other way (`day_done`, `off`, `being_deleted`, and so on) sends nothing.
- **What:** the day's picks, up to 3: each job's title, employer and place, linking to it in Matches (`<site>/matches/<jobId>`), then a link to Matches. Below them, the applications whose follow-up day it is (#555), up to 3 and a count of the rest, each linking to its follow-up (`<site>/applications/<jobId>#follow-up`); never the person's contact there. Plain text and a minimal HTML twin; no images, no tracking. The words are in `apps/worker/src/daily-picks-email-copy.ts`.
- **From** `JobDeputy <admin@jobdeputy.com>`, replies to `support@jobdeputy.com`: the invites' sender (#324), through the management account's jobdeputy.com identity, which lets the app accounts send as admin@ alone (`infra/bootstrap/09-invite-sender.sh`). Decision 0031 set up that identity and the support@ inbox.
- **Follow-ups (#555):** an application is in the email of one day only, the picks' day that is its `followUpDate` (counted in UTC, as no time zone is saved), and only when that day has picks: the app's Dashboard keeps showing it until the person acts. The worker reads the newest 200 applications, through the `applied` index; when it cannot, the picks go out without them (`Follow-ups left out of the daily picks email`).
- **Unsubscribe:** every email ends with a link, and carries `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058), all to `<api>/email/unsubscribe?token=…`. The token is the person's ID and an expiry (180 days), signed with HMAC-SHA256 under the stack's key. Opening the link shows a page that asks; its button, or a mail app's one-click POST, sets `picksEmail: false` (audited as `profile.picksEmailStopped`). No sign-in is needed, and the link can do nothing else.
- **Deleting the account** stops them: a run for an account being deleted ends before saving, and once the profile is gone nobody has `picksEmail`. Nothing new is stored, so the deletion list is unchanged.
- **When it cannot:** the switch off, no site or API address (personal and PR stacks), no signing key, or no sending identity: no email. SES refusing (the sandbox, a bounce): the error's name is logged, the picks stay saved, and it is not tried again. The run's log line says which (`email`).

## What a pick does not have

**No description** (#517). The job says so (`hasDescription: false`), and tailoring and drafting for it work from the title alone. Once #517 allows it, the text goes in at `checkedPick` (`apps/worker/src/daily-picks.ts`), from `catalog/descriptions/<boardKey>/<jobId>.txt.gz`, as the job's `description`, `descriptionTruncated` and `descriptionHash`; the worker then needs `s3:GetObject` on that prefix, and `jobItem` (`packages/db/src/daily-picks-repository.ts`), which drops all three today, must keep them.

## Cost

For 1,000 people a day (only premium accounts who visited in the last 30 days count, #551, #700), an estimate from list prices, not a measurement:

| Part | A person | 1,000 people |
|---|---|---|
| Lambda (1 GB, ARM): about 0.3 s, ranking included | 0.3 GB-s | about $0.004 (within the free tier) |
| DynamoDB reads: roles, settings, earlier picks, limits (about 10), 50 jobs asked about, 3 picks read again | about 75 units | about $0.009 |
| DynamoDB writes: the day, 3 jobs, 3 companies, the audit entry, in a transaction | about 22 units | about $0.014 |
| SQS, S3 (each container reads a manifest a country and the files of its people's families, #699), the scan of `preferences` | | under $0.002 |
| **Total** | | **about $0.03 a day, $0.90 a month** |
| #546's email, to those who chose it: SES at $0.10 per 1,000, one profile read and two SSM reads (cached) | | about $0.10 a day if all 1,000 chose it |
| #700: a person away 30 days: eligibility, the deletion check and the `SEEN` read (3 read units), no writes | | about $0.0004 a day for 1,000 |
| #700: the visits: one `SEEN` write a person a day they visit (1 unit), and a refused try for each other API container that sees them that day | | under $0.002 a day for 1,000 visitors |

It grows with the number of people who get picks, most of it database writes: about $3 a day, $90 a month, for 100,000. That cost at scale is one reason the picks are for premium accounts only (#551), and why a person away more than 30 days gets none (#700): they cost a few reads, not 22 writes and an email. If half of 100,000 premium accounts were away, about $45 a month, plus about $0.03 a day of visit writes if all 50,000 others came back that day.

Two containers at once take about 3 minutes for 1,000 people.

### Memory and time at scale (#699)

A container keeps the files it read for 15 minutes, each by its key, and up to 150,000 jobs between people (the files being read are always kept). Measured on a laptop with made-up jobs (`pnpm --filter @jobdeputy/worker measure:picks`, about 15 seconds; no AWS, no real data): half the jobs in the US, a quarter each in the UK and India, the IT pack's nine families (software 35%), one person with one US "Backend Engineer" role. "First person" is a cold container: the files read, then ranked; "next" is each later person with the same role, from the cache.

| Catalog | What is read | Jobs read | Memory held | First person | Next person |
|---|---|---|---|---|---|
| 100,000 jobs | Before #699: the US field, all families | 50,000 | 41 MB | 222 ms | 42 ms |
| 100,000 jobs | #699: the US software files | 17,500 | 15 MB | 83 ms | 15 ms |
| 1,000,000 jobs | Before #699: the US field, all families | 500,000 | 402 MB | 2,426 ms | 785 ms |
| 1,000,000 jobs | #699: the US software files | 175,000 | 142 MB | 938 ms | 211 ms |

The classifier adds about 20 MB and 0.4 s once a container. At 1,000,000 jobs, a container that serves people of several large families goes past the 150,000 jobs it keeps, so it reads a family's files again for the next person of that family: still within the 1 GB container, at about 1 s a person. Earlier, with 8,662 jobs, a container held about 15 MB and ranked in 31 ms a person. Switched off, the whole of it is one short run a day.
