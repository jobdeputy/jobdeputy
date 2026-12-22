# Flow: from a submitted link to stored jobs (T06, T07)

What happens when a user submits a careers-page URL: which part runs, where each piece of information is stored, and how the parts connect. Everything runs inside one Region's cell ([0004](../decisions/0004-regional-cells-and-data-residency.md)).

- **Tasks:** [T06](../tasks/t06-async-crawl-pipeline.md) (crawl pipeline: [T06a](../tasks/t06a-safe-fetcher.md) fetcher, [T06b](../tasks/t06b-crawl-pipeline.md) pipeline, [T06c](../tasks/t06c-crawl-limits.md) limits), [T07](../tasks/t07-job-extraction-storage.md) (extraction: [T07a](../tasks/t07a-job-readers.md) readers, [T07b](../tasks/t07b-jobs-storage.md) storage, [T07c](../tasks/t07c-paging-and-closed-jobs.md) paging and closed jobs). What happens next: [relevance flow](relevance.md).
- **Visual version** (maintainer only, private link): <https://claude.ai/artifact/M8sKArJVsE8GBSZVbS6b5s>
- **Keep it true:** a PR that changes this flow updates this file, like [data-model.md](../data-model.md).

## The big picture

The API never does the slow work. It records the request and answers at once. The `crawls` table's stream, an EventBridge Pipe, and an SQS queue hand the crawl to the crawl worker. The user polls the API for the result.

```mermaid
flowchart LR
  U([User]) -->|POST /me/crawls| API[Crawls API Lambda]
  API -->|one transaction| T1[(sources)]
  API --> T2[(crawls<br/>status: queued)]
  API --> T3[(usage<br/>DAY#, ACTIVE)]
  API --> T4[(audit)]
  T2 -->|stream: new queued crawl| P[EventBridge Pipe]
  P --> Q[[crawls queue<br/>SQS + dead-letter queue]]
  Q --> W[Crawl worker Lambda]
  W -->|safe fetcher| WEB((Careers site<br/>or job board))
  W -->|fetched page| S3[(S3 bucket<br/>derived/.../page)]
  W -->|each job| J[(jobs)]
  W -->|finish| T2
  W --> T1
  W --> T3
  W --> T4
  T2 -.->|T08: succeeded AI crawl| R[Relevance Pipe, AI scoring]
  U -->|GET /me/crawls/id<br/>GET /me/jobs| API2[Crawls and Jobs API]
  API2 --> T2
  API2 --> J
```

## 1. The user submits a link

`POST /me/crawls` (`apps/api/src/crawls.ts`) checks everything it can without touching the web, then writes everything in one DynamoDB transaction: all of it is saved, or none.

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant API as Crawls API
  participant SSM as Crawl limits (SSM)
  participant DB as DynamoDB
  User->>API: POST /me/crawls { url, aiSource? }
  API->>API: Validate URL (http/https, no credentials,<br/>no private addresses, no LinkedIn)
  API->>DB: Is the account being deleted? (users DELETION)
  alt a site on the never-read list (#374)
    API-->>User: 422 never_read (no request made)
  end
  API->>SSM: Admin limits (daily, max active), cached 5 min
  opt a board on a supported platform (#374, flows/catalog.md)
    API->>SSM: Catalog switches (cached 5 min)
    API->>DB: catalog-boards: the board; catalog-jobs: the posting (key only); ADAPTER# trip
    alt opted out, paused, adapter off, or (answers on) a posting not seen on a failing or blocked board
      API-->>User: 409 not_read / not_seen (the page's running crawl, if any, instead)
    else the catalog cannot be read
      API-->>User: 503 catalog-unavailable (the page's running crawl, if any, instead)
    end
  end
  API->>DB: Read the source (sourceId = hash of the normalized URL)
  alt the source already has an active crawl
    API->>DB: Stale (finished or stuck)? End it and free its slot
  end
  API->>DB: TransactWriteItems
  Note over DB: sources: set activeCrawlId (only if none)<br/>crawls: new item, status = queued<br/>usage DAY#date: crawls + 1 (below the daily limit)<br/>usage ACTIVE: add crawlId (below max active)<br/>usage AIWEEK# and MONTH# (free platform AI run only)<br/>audit: crawl.requested
  alt a condition fails
    API-->>User: 429 (a limit) or 409 (crawl already running, or try again)
  else all written
    opt the paste asks for the board's visit (#374: new, stale ok, or removed)
      API->>DB: catalog-boards: visit queued, reason user (conditional; a failure only logged)
    end
    API-->>User: 202 Accepted { crawlId, status: queued }
  end
```

The source's ID is a hash of the normalized URL, so one user cannot save the same page twice; the `activeCrawlId` condition stops two crawls of one page at once, even when two requests arrive together.

## 2. From the table to the worker

Nothing calls the worker directly. If the API failed right after its write, the crawl still runs: the record is in the table.

```mermaid
sequenceDiagram
  participant C as crawls table
  participant S as DynamoDB stream
  participant P as EventBridge Pipe
  participant Q as crawls queue (SQS)
  participant W as Crawl worker
  C->>S: INSERT (NEW_IMAGE)
  S->>P: record
  P->>P: filter: INSERT with status = queued
  P->>Q: { userId, crawlId }
  Q->>W: message (3 receives, then the dead-letter queue)
```

## 3. The crawl worker

`apps/worker/src/crawl-worker.ts`. One message is one crawl; every stage has a deadline inside the Lambda's time limit.

```mermaid
sequenceDiagram
  autonumber
  participant Q as crawls queue
  participant W as Crawl worker
  participant F as Safe fetcher
  participant Site as Site or job board
  participant S3 as S3 bucket
  participant DB as DynamoDB
  Q->>W: { userId, crawlId }
  W->>DB: Account being deleted? Crawl still queued or running?
  W->>DB: Claim the attempt (status = running, attempts + 1)
  alt the API answered the link from the catalog (crawl.catalog, #374)
    W->>DB: catalog-jobs: the board's open jobs, or the one job (no request to the site)
  else
    W->>F: readJobs(url)
    F->>Site: robots.txt, then the page or the board's feed
    opt before any board is requested: the link's, an embed's, and each redirect hop's before its robots.txt (#374, once per board)
      W->>DB: Catalog switches, the cost mode; catalog-boards: the board
      Note over W: opted out, paused or adapter off: failed, not_read<br/>failing or blocked, with answers on: the catalog's jobs instead, as above
    end
    Site-->>F: HTML or JSON (at most 5 MB, 20 s)
    F-->>W: page, extracted jobs, board, complete or partial
    W->>S3: Store the fetched page (expires after 30 days)
  end
  opt a catalog answer (#374)
    W->>DB: jobs: BatchGet (consistent) when each was read and closed
    Note over W: leave out jobs closed or read after the catalog's read
  end
  W->>DB: Load roles, search settings, profile, limits
  W->>W: T08c keyword filter, rank each company's candidates
  opt the board's list has no descriptions (T08d3)
    W->>F: Read the top candidates' postings (at most 50, 1 s apart)
  end
  W->>DB: Save each job (UpdateItem, idempotent; a catalog answer's only if not read or closed after its read)
  W->>DB: Mark jobs pushed over the company limit
  alt the crawl read the whole list
    opt a catalog answer (#374)
      W->>DB: jobs: BatchGet (consistent): spare those read after the catalog's read
    end
    W->>DB: Close jobs this page no longer lists (a catalog answer's dated by its read)
  end
  W->>DB: Finish: crawl succeeded with stats, source updated,<br/>ACTIVE slot freed, audit crawl.succeeded
  opt a board the catalog lacks, read, with jobs, and the catalog on (#374)
    W->>DB: catalog-boards: add it as new, with the board count (one transaction; a failure only logged)
  end
```

A crawl the catalog answered (#374, only with the `answers` switch on) makes no request to the board: its jobs are the catalog's, newest first and at most 500 as a crawl's, saved with `origin: catalog` and `catalogRef`, under the same `jobId` and `contentHash` a crawl of the board makes, and filtered and ranked as any crawl's. It reads no descriptions (the catalog's stay in S3) and has no `result` unless a page led to the board. The whole open list of an `ok` board, every job of it kept, is complete (the catalog's own read, mass-close guard included); anything else (one posting, a cut list, a job left out, a held board's old read) closes nothing and adds to what the page listed. Each job is weighed against the person's own reads (`lastReadAt`): a complete answer closes only the jobs last read at or before the catalog's read (one read strictly after it stays listed), and dates the close by that read, so a later answer of the same read that lists the job again opens it; an answer creates a job, and changes or reopens one only if it was neither read nor closed after the catalog's read; a job the person closed after it (or holds closed, with no read to weigh), or read after it, is left out before ranking, so the shown lists and the candidates stay those of the person's newer reads (one read after it stays listed by this page, though its item does not name this page until a read of it saves the job). A closed job whose item has expired (its `ttl`) has nothing to weigh: an answer creates it again, open (accepted: the catalog lists it open). A link to a job the catalog holds closed is read from the site, as one it lacks (a held board asks for its text, `not_seen`), also when it closed after the API answered. A job read once by a crawl and once from the catalog can hash differently when its feed only reordered its places (the catalog keeps the order it first read), so it counts as updated and is scored again once. A `failing` or `blocked` board's jobs are what the catalog last read; the search page says so, with the date. A catalog that cannot be read is our own failure: retried, then the crawl fails `internal` and the message is dead-lettered (the alarm); a board is never read on a guess.

### How a link is read (T07a)

`readJobs` (`apps/worker/src/jobs/crawl-jobs.ts`) tries the cheapest, most reliable source first ([0008](../decisions/0008-job-extraction.md)).

```mermaid
flowchart TD
  A[Submitted URL] --> B{A job-board link?<br/>Greenhouse, Lever, Ashby, Workday, Workable}
  B -->|yes| F[Read the board's JSON feed through its source adapter<br/>following pages: Lever, Workday]
  B -->|no| C[Fetch the page]
  C --> D{What is on the page?}
  D -->|redirected to a board| F
  D -->|schema.org JobPosting data| G[Read jobs from schema.org]
  D -->|embeds exactly one board| F
  D -->|nothing readable| H{Built by JavaScript?}
  F -.->|a Workday board while its adapter is off| R[Fail: never_read<br/>no request to Workday]
  H -->|yes| X[Fail: needs_browser]
  H -->|no| N[Succeeded with 0 jobs: no_readable_jobs<br/>later: LLM extraction, T07d]
  F --> J[Normalize each job]
  G --> J
```

The board readers live in `@jobdeputy/catalog` (#368), one source adapter per platform, shared with the job catalog ([catalog.md](catalog.md)). The crawl passes each adapter its own paced, safe fetcher and today's `boardKey()`, so the requests, limits and job IDs are what they were.

### The safe fetcher (T06a)

- **Public addresses only:** checked when the connection opens, after DNS, so a hostname cannot point the crawler at internal addresses (SSRF).
- **Polite:** obeys robots.txt, waits 1 s between requests to one host, identifies itself as `JobDeputyBot`.
- **Bounded:** 5 s to connect, 20 s and 5 MB per page, 5 redirects, at most 10 extra requests within 150 s.
- **Clear failures:** login pages, JavaScript-only pages, 403 or 429 (blocked), and 404 or 410 (gone) each become a reason on the crawl.
- **Held platforms** (#498, the maintainer's decision of 2026-12-12): while the Workday catalog adapter is off (until the permission request [#503](https://github.com/jobdeputy/jobdeputy/issues/503)), no request goes to a Workday host (`*.myworkdayjobs.com`, `*.myworkdaysite.com`) on any path. The crawl worker's `heldHostCheck` runs first in the fetcher's per-hop check (`beforeHop`, before the catalog's gate, robots.txt and the request), so a redirect to Workday, a robots.txt that redirects there, a list's Workday company and a description are refused before anything is sent (`RefusedHostError`). `readJobs`' `hold` refuses a board a page embeds or redirects to before it is followed. The crawl ends `failed`, `never_read`, with the never-read words ("Your deputy doesn’t read this site, so it can’t bring in jobs from this link."). The gate is #577's: the Workday adapter's switch (`adaptersOnOrNone`); switches that can't be read, or a stack without them, hold. Switching the adapter on lifts it with no deploy. A pasted Workday link is refused by the API before this ([catalog.md](catalog.md), "Bridge links").

### How a job is stored (T07b)

Every job becomes the same shape in `jobs`. Its `jobId` is a hash of the best posting key available, so a job is stored once per user and a re-crawl updates it:

1. `ats:<companyKey>:<externalId>`: the board's own posting ID (survives title or link changes);
2. otherwise `url:<jobUrl>`, the normalized link;
3. otherwise `text:<companyKey>|<title>|<first place>`, when one link lists several jobs.

A re-crawl sets what it read and never removes a field it did not read: a board's list often carries less than the posting itself.

### When jobs close (T07c)

The source remembers which jobs it listed (`listedJobIds`). After a **complete** crawl, a job the page no longer lists loses that source; with no source left it gets `closedAt`. A **partial** crawl (limits, or a later page that failed) never closes anything. A job listed again is reopened.

## 3b. A list of roles (#50)

A link to a GitHub list of open roles (for example SimplifyJobs New-Grad-Positions) is a **list run**: the list only finds companies, and each company's own board is crawled like a link the user gave. The list's rows are never saved as jobs. Decision: the 2026-11-22 comment on [#50](https://github.com/jobdeputy/jobdeputy/issues/50).

- **Submit:** the same `POST /me/crawls`. A `github.com/<owner>/<repo>` link (any path inside it) becomes a crawl with `kind: list`; its source is the repository, in lowercase. It counts as 1 crawl and 1 of the day's **2 lists** (`usage` `DAY#` `lists`), holds the user's one active slot, and uses one AI run (counted at submit, as for a crawl).
- **Read:** the crawl worker reads the repository's files from its default branch on `raw.githubusercontent.com`: Simplify's `.github/scripts/listings.json` where there is one, else the README's tables (HTML or Markdown, read by their Company, Role, and Location headers). At most 25 MB and 60 s. Neither has roles: `failed`, `not_a_list`.
- **Choose:** every open role goes through the keyword filter (T08c) and must be in the US (or not say where). Companies are ranked by matching roles, then the best role's priority, the newest role, and the name. The first **20** whose board we can read (Greenhouse, Lever, Ashby, Workday, Workable; Workday only while its catalog adapter is on, #498) are chosen; companies above the cut on other sites are **skipped and counted** (more readers: #64, Workable done; SmartRecruiters, Amazon, Google, Apple, TikTok to come).
- **Crawl:** each chosen company becomes a **company crawl**: a `crawls` item (`trigger: list`, `parentCrawlId`, `aiSource: none`) written `queued`, so the same stream, Pipe, and queue hand it to the crawl worker. At most **3** are queued or running at once (the queue's own concurrency, 2, still applies). A board with a crawl in progress is passed over (`list.busy`); a board whose crawl has ended is taken over. Company crawls are not counted against the day, and `GET /me/crawls` leaves them out.
- **See it** (Jobs page, #50 PR B): the deputy reads the list, then its companies with a bar ("5 of 20 companies read"); the companies show as each one is read; then the jobs read at how many companies, and the companies skipped, failed, or already being read. `GET /me/crawls/{id}` gives `updatedAt`, so the page's stall check matches the API's 60 minutes.
- **End:** each company crawl's `finish` tells its list run in the same transaction; the worker then moves the list on. The last one ends the list: its stats are the company crawls' added up, and its candidates are the **50** best across them (each company's first, then each one's second, …). Ending `succeeded` with an AI source starts the [relevance](relevance.md) run on the list, once.

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant API as Crawls API
  participant DB as DynamoDB (crawls, sources, usage)
  participant W as Crawl worker
  participant GH as raw.githubusercontent.com
  participant B as Company boards
  User->>API: POST /me/crawls { url: github.com/owner/repo }
  API->>DB: request: list crawl queued, DAY# crawls + 1 and lists + 1, ACTIVE slot
  DB-->>W: stream → Pipe → queue: the list crawl
  W->>GH: listings.json, else README.md
  W->>W: keyword filter, US places, rank companies, top 20 readable<br/>(Workday only while its adapter is on)
  W->>DB: list: companies chosen, skipped (once)
  loop while fewer than 3 in progress and companies wait
    W->>DB: transaction: list moves on, company crawl queued, board claimed
  end
  DB-->>W: stream → Pipe → queue: each company crawl
  W->>B: read the board (as any crawl)
  W->>DB: finish the company crawl + tell its list (one transaction)
  W->>DB: move the list on: queue the next company
  Note over W,DB: the last company crawl to end ends the list:<br/>totals, 50 best candidates, ACTIVE slot freed
  DB-->>W: stream MODIFY succeeded → relevance Pipe: one AI run for the list
```

| What happened | The list run |
|---|---|
| The repository has no list we can read | `failed`, `not_a_list` (no retry) |
| GitHub unreachable or 5xx | retried like a crawl, then `failed` |
| A company crawl fails | counted (`stats.companies.failed`); the list goes on |
| No company can be crawled | `succeeded` at once, 0 jobs, with `skipped` |
| A worker stops after a company crawl ended | the next delivery of that crawl's message moves the list on |
| The list stops moving for 60 minutes once a company crawl is queued (`updatedAt`: a company queued, an attempt started, or one ended; before that, 15 minutes like a crawl) | the next submit ends it `failed` (`internal`) and frees the slot; its company crawls still finish |
| The admin set `listsPerDay` to 0 | `409 lists-turned-off` at submit (a list already in progress is still returned); nothing counted |
| The list cannot be moved on after a company crawl ended (a DynamoDB error) | the crawl stays `succeeded`; its message comes back (30 s, 120 s) and moves the list on; the 3rd failure is dead-lettered at once (alarm) |
| A company's board link is one we would refuse to crawl | not readable when choosing: skipped and counted (the worker checks again before queueing, as a guard) |
| A company's board is on Workday while the Workday adapter is off (#498, until #503), or the switches can't be read | not picked: the company's other board link if a row has one, else skipped and counted ("companies skipped: their sites can’t be read yet"); no request to Workday. A company crawl that still reaches Workday (a list chosen before) is refused by the fetcher and ends `never_read`. #580: the first 5 are kept in `list.held`, which Search and the assistants link to the companies' own search ([catalog.md](catalog.md#bridge-links-498)) |

## 4. The user sees the result

```mermaid
sequenceDiagram
  actor User
  participant API as Crawls and Jobs API
  participant DB as DynamoDB
  User->>API: GET /me/crawls/{crawlId}
  API->>DB: GetItem crawls (consistent)
  API-->>User: queued, running, succeeded, or failed,<br/>stats (found, new, updated, closed, relevant), reason
  User->>API: GET /me/jobs (shown) or ?view=all
  API->>DB: Query jobs by userId (paged)
  API-->>User: jobs with title, company, places, fit, and why
  User->>API: GET /me/companies (#49)
  API->>DB: Query usage COMPANY# items, then BatchGet the page's jobs
  API-->>User: companies by their best job, each with its shown jobs ranked
```

## When things go wrong

| What happened | What the worker does | The crawl ends as |
|---|---|---|
| Blocked, page gone, login wall, robots.txt says no | No retry: these are answers from the web | `failed` with that reason |
| Site unreachable or 5xx | Retries after 30 s, then 120 s (or the site's Retry-After, at most 120 s) | `succeeded`, or `failed` after 3 attempts |
| Our own error (a bug, an AWS outage, the time limit) | Retries; the 3rd attempt ends the crawl, then dead-letters the message | `failed` (`internal`); the queue health check emails |
| A board's feed changed format | Logged as an error; no retry | `failed` |
| A crawl limit (500 jobs, 10 extra requests, 150 s) | Saves what it read; closes nothing | `succeeded`, partial |
| The same message delivered twice | The claim checks the status; saving a job is idempotent | unchanged |

## Where everything is stored

Every table is keyed by `userId` first. Details: [data-model.md](../data-model.md).

| Store | Key | What it holds | Written by |
|---|---|---|---|
| `sources` | `userId`, `sourceId` | Each saved page: URL, normalized URL, kind, board, `activeCrawlId`, jobs it listed last time | API (submit), worker (finish) |
| `crawls` | `userId`, `crawlId` | Each run: status, attempts, AI source, result, stats, reason, candidates for AI; #50 a list run's companies and progress, and each company crawl's list. Kept 180 days. | API (`queued`), worker (company crawls `queued`) |
| `jobs` | `userId`, `jobId` | The posting, where and when it was found, `closedAt`, the filter verdict and score, the user's own fields | Crawl worker; relevance worker (T08) |
| `usage` | `userId`, `sk` | `DAY#` crawls and lists today, `ACTIVE` running crawls, `MONTH#` totals, `COMPANY#` shown jobs per company | API (counts), worker (frees the slot) |
| `audit` | `userId`, `auditId` | `crawl.requested`, `crawl.succeeded`, `crawl.failed`. Kept 1 year. | API and worker, in the same transaction as the change |
| S3 | `derived/users/<userId>/crawls/<crawlId>/page` | The fetched page. Deleted after 30 days. | Crawl worker |
| SSM | `/jobdeputy/<stack>/crawl-limits` | Admin limits: crawls per day, active crawls, jobs per company, expiry | Admin; read by API and worker |

## Limits

| Scope | Limit |
|---|---|
| Per user (T06c) | 20 crawls a day by default (admin max 50); 1 crawl at a time; 1 crawl per page at a time; #50: 2 list runs a day (each also 1 crawl), 20 companies a list, 3 company crawls at once |
| Per crawl (T07c) | 500 jobs saved; 10 extra requests; 150 s budget; 1 s gap per host |
| Per request (T06a) | 5 s to connect; 20 s and 5 MB per page; 5 redirects |
| Retries | 3 attempts; waits of 30 s and 120 s; then the dead-letter queue |
