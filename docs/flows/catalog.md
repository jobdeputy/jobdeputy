# Flow: the shared job catalog (designed, Rounds 7 to 12)

One catalog of open jobs, read once for everyone from each employer's own careers board, on a schedule, with no AI. This page is the design that Rounds 7 to 12 build ([#367](https://github.com/jobdeputy/jobdeputy/issues/367) to [#399](https://github.com/jobdeputy/jobdeputy/issues/399)).

- **Status:** designed, not built. Each issue updates this page when it builds or changes a part, and the last section says what is built.
- **Decisions:** [0034](../decisions/0034-shared-catalog-tables-sources-and-fields.md) (tables, sources, fields, stages), which amends [0018](../decisions/0018-shared-job-catalog-and-matching.md) (why a shared catalog; visit times; duplicates; job age). The crawler's rules are [0007](../decisions/0007-crawler.md) and [0008](../decisions/0008-job-extraction.md).
- **Tables and S3 paths:** [data-model.md](../data-model.md) sections 19 and 20.
- **Not here:** matching jobs to a person and "new since your last fetch" (build step 3), and moving people's existing `jobs` onto the catalog. The per-person crawl ([crawl.md](crawl.md)) keeps working until then.

## The big picture

```mermaid
flowchart TB
  subgraph SRC["Where jobs come from"]
    E1["Employers' boards<br/>Greenhouse, Lever, Ashby,<br/>Workday, Workable, Gem,<br/>more later"]
    E2["Official APIs (later)"]
    U["A person or their assistant<br/>pastes a link or a job's text"]
  end
  subgraph CAT["Shared catalog: no user data"]
    PL["Planner<br/>twice an hour"] --> B[("catalog-boards<br/>what to visit")]
    IM["Board import<br/>the maintainer's, each board checked once"] -->|"boards that pass, as new"| B
    B -->|"stream, Pipe"| Q[["Visit queue (FIFO)<br/>one lane per host"]]
    Q --> V["Visit worker<br/>one adapter per platform"]
    V --> CL["Classify<br/>field pack + country pack"]
    CL --> J[("catalog-jobs<br/>one item per job")]
    V -->|"descriptions, same lane"| SC["Scrub personal data,<br/>read the field's facts"]
    SC -->|"text"| S3D[("S3: descriptions")]
    SC -->|"facets, hash"| J
    J -->|"stream, read directly"| P["Publisher"]
    P --> SN[("S3: snapshots<br/>country / field / family")]
    V -.->|"one log line per visit"| MON["Dashboard and daily report<br/>Logs Insights, shared stacks"]
  end
  subgraph PER["Per person: exists today"]
    R["Resolver<br/>do we already have it?"]
    PJ[("jobs, per person")]
  end
  E1 --> V
  E2 --> V
  U --> R
  R -->|"already in the catalog: no crawl"| J
  R -->|"new board: the person's crawl reads it first"| PJ
  PJ -.->|"crawl worker: the board answered"| B
  R -->|"anything else: private to that person"| PJ
  SN --> API["API and MCP server<br/>build step 3"]
  PJ --> API
```

- **Top:** jobs come from employers' boards, later from official APIs, and from people themselves.
- **Middle:** a stage's boards come from an open list of addresses: the maintainer's import checks each board's live list once, and adds those that pass. A planner decides which boards are due. One queue keeps us polite: one request at a time to a host, whether for a list or for a description. The visit worker reads a board through that platform's adapter, classifies each job, and writes only what changed. A publisher keeps small files in S3 that readers use. A dashboard and a daily email to the maintainer read the visit worker's log lines (#383).
- **Bottom left:** what a person brings is checked against the catalog first. A board that is new to us is read by that person's own crawl first, and joins the catalog once it has answered. Only what the catalog cannot hold stays in that person's own data.

## Three ways to extend

None of them changes a table.

| To add | Write | Leave alone |
|---|---|---|
| A platform (say iCIMS) | One adapter file, recorded fixtures, its politeness policy | Tables, visit worker, classifier, publisher |
| A field (say healthcare) | One field pack: job families, title rules, level words, the facts to read | Tables, adapters, publisher |
| A country (say Germany) | One country pack: place names, pay words, visit times, legal note | Tables, adapters, field packs |
| A board | A row in `catalog-boards` | Any code |

They live in a new package, `packages/catalog`, which has no AWS code.

## How each platform is read

Platforms differ, so each one gets an **adapter**: one file that knows how to read that platform and nothing else.

| Strategy | How a visit works | Platforms |
|---|---|---|
| Feed, one call | One request returns every open job (Greenhouse without descriptions). Many answer "unchanged", so a quiet board costs one small request | Greenhouse, Ashby, Workable, Gem (with descriptions); Rippling (without) is built, not registered. Later: Teamtailor, Pinpoint, Personio; Recruitee and Breezy wait for the maintainer (#392) |
| Feed, paged | Pages of 20 to 50 jobs, read one after another; no "unchanged" shortcut, so a quiet board still costs every page. A board with more than about 2,000 jobs is read in slices. Workday needs one more request per description; Lever's pages carry them | Workday, Lever. Later: Oracle Recruiting Cloud |
| Sitemap, then job pages | Read the site's list of job pages, then each new page's schema.org `JobPosting` data. One shared reader; a platform adds only its address pattern | Later: iCIMS, JazzHR, Phenom, SAP SuccessFactors, an employer's own site |
| Official API with a key | Ask for one stable slice (one agency), and follow the API's paging and limits | Later: USAJOBS, NHS Jobs |

The interface every adapter implements (`packages/catalog/src/adapter.ts`, built in [#368](https://github.com/jobdeputy/jobdeputy/issues/368)):

```ts
interface SourceAdapter {
  id: string;                          // 'greenhouse', 'icims', 'usajobs'
  family: 'feed' | 'sitemap' | 'api';  // a paged feed is still 'feed': listJobs returns a cursor
  hosts: RegExp[];                     // the only hosts it may call
  policy: { minGapMs: number; termsUrl: string; reviewedOn: string };
  supports: { descriptionInList: boolean; etag: boolean; postedAt: 'exact' | 'date' | 'none' };
  boardFromUrl(url: URL): BoardRef | undefined;
  boardKey(ref: BoardRef): string;     // the catalog's key. The per-person crawl keeps `boardKey()` in boards.ts for
                                       // its `companyKey`; the two differ only on Workday's shared host (0034)
  host(ref: BoardRef): string;         // the lane: the host this board's requests go to
  // `validator` is the list hash (or, later, the ETag) saved from the last complete read.
  listJobs(ref: BoardRef, from: { cursor?: string; validator?: string }, ctx: AdapterContext): Promise<
    | { unchanged: true }
    | { jobs: ExtractedJob[]; skipped: number; next?: string; complete: boolean; validator?: string; total?: number }
  >;
  // When the list has no description. It takes the job as listed, not only its ID:
  // Workday reads a posting by its path, and a sitemap platform by its page address.
  readJob?(ref: BoardRef, job: { jobUrl: string; externalId?: string }, ctx: AdapterContext): Promise<ExtractedJob | undefined>;
}

// The caller's safe fetcher, and the key job IDs are built from (the adapter's boardKey() by default).
interface AdapterContext { fetch: AdapterFetch; now: Date; companyKey?: string }
```

- **An adapter never fetches by itself.** It uses the context's `fetch`, which is the worker's safe fetcher, and refuses any host it does not declare before a request is made.
- **Jobs come back finished:** checked, bounded and keyed (`ExtractedJob`), built with `ctx.companyKey`. The per-person crawl passes today's `boardKey()`, so no person's `jobId` changes.
- **The validator is a hash of the feed's whole answer**, only for a feed read in one call whose answer changes whenever a posting does: Ashby and Gem (their lists have the descriptions) and Greenhouse (each posting's `updated_at`). Workable's and Rippling's lists have neither, so they get no validator. The fetcher sends no conditional requests, so `etag` is `false` everywhere. From AWS the list hash held within minutes on one Greenhouse and one Ashby board ([#375](https://github.com/jobdeputy/jobdeputy/issues/375), below); ETag and 304 answers were not examined. A paged feed (Lever, Workday) gives none either.
- **A ref that names one posting** (`job`) makes `listJobs` read only that posting, as a link to one posting does today. Such a read is never `complete`, so nothing is closed after it.

- **Per platform:** the hosts, the gap between requests, whether it answers "unchanged", whether descriptions come with the list, how it knows a read was complete, and its terms page with the date we reviewed it.
- **The same for every platform:** the schedule, the queue, the comparison with what we hold, closing jobs, classifying, storing and publishing.
- Every adapter runs one contract test suite on recorded fixtures, and has its own on/off switch.
- Every request goes through the safe fetcher of [crawl.md](crawl.md). An adapter may call only hosts that match its own patterns, so a bad row in `catalog-boards` cannot point the crawler somewhere else.

## Sources

**We read** employers' own boards, and official APIs whose terms allow storing jobs.

| Order | Platform | Good for |
|---|---|---|
| Built | Greenhouse, Lever, Ashby, Workable | US tech and startups |
| Built | Workday | Large companies, hospitals, Indian IT services |
| Built, off (#392) | Gem: the catalog only, not the per-person crawl. Rippling: built, not registered: its terms have not been reviewed; registering it is a separate PR after the maintainer's review | US startups |
| Round 11 | The sitemap reader (iCIMS, JazzHR, Phenom); amazon.jobs; Recruitee and Breezy once the maintainer decides (#392) | Large US employers; US startups |
| Round 12 | Teamtailor, Pinpoint, Personio; SAP SuccessFactors, Oracle Recruiting Cloud; Zoho Recruit, Keka | UK and EU employers; enterprise; India |
| Later | USAJOBS and NHS Jobs (official APIs), with the healthcare pack | US federal jobs; NHS jobs |

Each platform's terms and robots.txt are reviewed before its adapter is switched on.

**We never read** a site whose terms or robots.txt forbid it. A "never read" list of hosts is refused before any request is made:

| Source | Why not | What we do instead |
|---|---|---|
| LinkedIn, Indeed, Glassdoor, Dice, ZipRecruiter, Monster, Naukri, foundit, Internshala, Wellfound | Their terms or robots.txt forbid it | Many of their jobs are also on the employer's own board. For the rest, the person brings the job |
| SmartRecruiters' API | Its robots.txt allows one named bot only ([0008](../decisions/0008-job-extraction.md)) | Ask for permission ([#394](https://github.com/jobdeputy/jobdeputy/issues/394)) |
| UKG, NEOGOV, Civil Service Jobs (UK) | robots.txt, terms, or a CAPTCHA | Ask for permission (#394) |
| Recruitee's careers API, Breezy's board feed (not built, not on the list) | Recruitee's docs say its `/api/offers` needs each company's own token from 10 February 2027; Breezy's terms forbid reaching the service "by any means other than our publicly supported interfaces (for example, scraping)", and its board feed is not documented | The maintainer decides (#392) |
| Sites that show a bot challenge | We do not solve challenges or disguise the crawler | The board is marked `blocked` |

## Visits

**Requesting a visit.** A visit is requested by writing `visit.state = queued` on the board's item. The table's stream and a Pipe hand it to the queue, as every async request in this repo does. The planner and a person's pasted link use the same path. Three writes may set `queued`, each with its own condition:

- **The planner or the API starts a visit** (a new `visitId`): the board must be `idle`, so a board still waiting in a long lane is not queued a second time. The planner queues a board whose `status` is `new`, `ok`, `failing` or `blocked`, and an `opted_out` board that still has open jobs (its one closing visit). The API queues only a `new` or `ok` board, so a pasted link never makes us try a failing or blocked site more often than its schedule; a visit asked for this way counts against that person's daily crawl limit.
- **The worker continues its own long visit** (the same `visitId`): the board must be `running` with that `visitId`.
- **The planner takes back a lost visit** (a new `visitId`): the visit has been `queued` for over 48 hours, or `running` for over 48 hours since the worker took it.

Each of these raises the visit's `seq`. The worker takes a visit with a conditional write from `queued` to `running` for that `visitId` and `seq`. So a message that is out of date, or a second copy of one (the Pipe sends an item again when something else on it is written while it waits), finds nothing to take and is dropped. One case is not a copy: a message that finds its own `visitId` and `seq` already `running`. The lane hands out one message at a time, so that can only be the same message delivered again after the worker failed. It takes the visit over and resumes from the saved place; after the queue's retries it goes to the dead-letter queue, which alarms.

**Planner.** It runs twice an hour (:05 and :35 UTC, so India's half-hour waves are not late), scans `catalog-boards`, and queues the idle boards whose `nextVisitAt` has passed. It skips a board whose adapter is switched off. It queues nothing when the catalog is switched off or the cost mode is `paused`. The one exception to both is an opted-out board's closing visit, which makes no request and is always queued. A waiting board is left alone however long its lane is; only a visit `queued` for over 48 hours (since `queuedAt`), or `running` for over 48 hours since the worker took it (`startedAt`), counts as lost and may be queued again; a lost visit that cannot be queued again now (the board may no longer be visited, is switched off or blocked, or is not due) is set back to `idle` instead (a failed message normally goes to the dead-letter queue, which alarms).

**When.** The times of 0018 (about 3 PM and 2 AM on weekdays, 2 AM at weekends; 3 AM on the one night a year a clock change skips 2 AM), in the one time zone its country pack names for the board's home country (US Eastern for the US, as 0018 reasoned; London for the UK; India's single zone), and US Eastern when the country is not known. How often a board is visited follows how often it changes (0034):

| Tier | Board | Visited |
|---|---|---|
| `hot` | Changed in the last 7 days | Every wave |
| `daily` | Changed in the last 30 days | Once a day, at the 2 AM wave (the one every day has) |
| `quiet` | No change for 30 days, or no open jobs for 60 | Weekly |
| `failing` | 7 failed visits in a row, or the site refuses us (`blocked`) | Weekly. After 30 days as `failing` or `blocked` (counted from the visit that made it so, `failingSince`) and at least 4 failed visits in that time, the last two no more than two weeks apart, its jobs close; a failing board is then `removed`, and a blocked one is tried once a month from then on (through `nextVisitAt`; it keeps this tier) |

**Lanes.** There is one queue. It is FIFO, with one message group per lane, and a lane is a host. SQS delivers nothing more from a group until the message in flight is done. Every request the catalog makes to a board is made inside a visit, for its list or for a description, so catalog visits never make two requests at a time to a host. The worker takes one message at a time and keeps the adapter's gap (1 second by default) before every request, the first of a visit included. All Greenhouse boards share one host; most Workday companies have their own. The per-person crawl keeps its own queue until build step 3, so it can call the same host at the same time as a visit, as two people's crawls can today. Within one person's crawl the fetcher keeps a second before every request to a host, its robots.txt and each redirect hop included (`FETCH_LIMITS.hostGapMs`, #384); a catalog visit's `beforeRequest` keeps the lane's gap instead.

**What a visit does:**

1. Checks the catalog's switch, the cost mode, the adapter's switch, the board's `status`, and the host's robots.txt. The robots.txt rules are the fetcher's (one parser, in `packages/catalog`), with one stricter case: a robots.txt over 500 KiB means nothing on the site is read. A clear answer is cached 24 hours (the rules, or "no rules" for a 4xx other than 429 or a robots.txt whose redirects cannot be followed to the end). A robots.txt that answers 429 or 5xx, or cannot be reached, means "not now": it is not cached, the lane waits as after any 429 when it was the lane's own host that answered so or did not answer (a host its robots.txt redirects to never makes the lane wait), and the board's visit does not count as failed. A visit that finds the catalog or its adapter off, the cost mode `paused`, or a `paused` or `removed` board, ends without a request: the board goes back to `idle`, and its next visit moves to the next wave. The status is checked first: a visit that finds the board `opted_out` makes no request and closes the board's open jobs, whatever the switches and the cost mode say (see Who may do what).
2. Asks the board for its list, sending the saved validator. "Unchanged" skips to step 6; with no description waiting, the visit is then one request and one write.
3. Normalizes and classifies each job, then compares with the board's jobs in `catalog-jobs`: the open ones, and the closed ones still kept (a closed job listed again is reopened, and a repost is matched against them).
4. Writes only the differences: a new job, a changed job, a reopened job. A job listed again and unchanged is not written.
5. After a **complete** read, closes what the board no longer lists: `closedAt`, and a time to live 14 days later. A partial read closes nothing. Then links reposts: an open job that matches a closed one, and appeared as it went, points at it and takes its first-seen date.
6. Fetches the descriptions that are waiting (see Descriptions), in the same lane.
7. Writes the board's result, tier and next visit. This write never replaces a status of `opted_out`, `paused` or `removed` that was set while the visit ran.

**Guards:**

- **Mass close.** If a complete read would close more than 30% of a board's open jobs (and at least 5), or every open job it has, nothing closes yet. The board records the pending close, keeps the IDs of the jobs held back in S3 until the close is settled, forgets its saved validator, and is visited again at the next wave. That visit reads the full list and cannot end on "unchanged". A held-back job that is still missing closes. Anything else that read misses goes through the normal close rule, this guard included, so no gone job is left open behind a saved validator. If the held-back list is gone, the guard starts again from the current read. A broken feed that returns an empty list once cannot empty a board.
- **A read that is not sure.** A list read over more than one request is not one picture of the board: a posting removed while it is read moves every later one up a place, and the read never sees the job that moved onto a page already read. And a listing that could not be read (no title, no usable link) names no job, though it may be one we hold. So what such a read misses is not closed at once. It is held back as a pending close (the same record and file as the mass close) and closes when the next full read misses it too.
- **Long boards.** A visit works for about 100 seconds, saves its place (`visit.cursor`, and the IDs seen so far in S3), and queues itself again (the same `visitId` and `reason`, the next `seq`; the saved place marks it as a continuation). Only the run that reaches the end of the list may close jobs.
- **Changed format.** A feed that no longer parses fails the visit without writing half-read jobs. Failures are counted per adapter and hour in an `ADAPTER#<id>` item. If over 20% of an adapter's visits fail that way in an hour, and they are at least 20 visits on at least 5 boards, the item is marked tripped, which switches the adapter off for the planner and the worker, and an alarm fires. A person clears it. One odd board cannot switch a platform off.
- **The gap holds across visits.** The `LANE#<host>` item records when the host was last called. A visit waits out the gap from that time before its first request, so many short visits in one lane still make one request a second, not one after another as fast as the queue delivers.
- **Backing off.** A 429 or 503 is recorded on the same item, with the time before which nothing is sent to that host. Every visit in the lane reads it first, so the messages already waiting do not each try the host again. A page that times out is tried again and never counted as failed, but one slow board says nothing of its host: the first timeout only marks the lane (`timedOutAt`). When the next visit in the lane times out too, the host is taken as busy and the lane waits 15 minutes; a visit that reads the host removes the mark.

**Switches,** in SSM, changed by the maintainer without a deploy: the whole catalog on or off, each adapter on or off with its gap, the largest number of boards, and the launched fields and countries. No function writes to SSM: an adapter that trips itself is recorded in the table, as above. The number of hosts visited at once is the queue's concurrency, set at deploy.

## Classifying a job, in code

It runs inside the visit worker, in a few milliseconds a job, with no network call and no AI.

| Fact | How |
|---|---|
| Field and family | 1. Clean the title (drop places, IDs, level and contract words). 2. The field pack's own title rules. 3. An exact match in the title tables: O\*NET job titles, the UK coding index (each entry with an ISCO-08 code), ESCO labels, and the pack's aliases. 4. The closest match by the title's words, above a threshold. 5. Hints from the source (a Greenhouse department, a Workday job family). 6. Otherwise `unclassified` |
| Occupation code | Comes with the matched title. How it matched and how sure it is are stored, so weak matches can be found and fixed |
| Level | Words in the title, on the scale the code already uses (`intern`, `junior`, `mid`, `senior`, `lead`, `principal`, `manager`, `director`, `executive`). The sector's own grade ("SDE-2", "Band 6") is kept beside it |
| Job type, workplace | The feed's fields first, then title words |
| Places | The feed's parts when given; otherwise the text looked up in GeoNames with the country pack's aliases |
| Pay | The feed's fields first, then the description. Stored as written, never converted |
| Facts of the field | From the description, by the field pack's word lists |

- **The IT pack's families:** software engineering, data and machine learning, cloud and DevOps, security, QA, IT support and administration, product, design, technical program management.
- **The gate before launch:** a hand-labelled set of at least 1,000 real titles across the three countries. The targets: at least 95% of the jobs the pack calls IT are IT, and it finds at least 85% of the IT jobs.
- **Improving it later:** every job stores the classifier's version. A reclassify run rewrites only the jobs whose result changed, and the snapshots follow by themselves. A daily report lists the most common `unclassified` titles.

## Descriptions

- Only for launched fields, and only for new or changed jobs, with one exception: a job that a person's search keeps always gets its text. If the catalog has no description for it (another field, or a title the classifier missed), the API adds the job's ID to the board's `detailsRequested` set, whatever the board's visit state. The planner queues an idle `new` or `ok` board with requests waiting at its next run, at most once a day for a board, and the visit worker fetches them in the board's lane. It removes the IDs it fetched, and any whose job is closed or gone or whose page answers 404 or 410; the rest wait for the next day's try. A `failing` or `blocked` board's requests wait for its own schedule. A board holds at most 100 requests; past that the API adds nothing, shows the job's text as not ready yet, and asks again the next time the job is opened. The API never writes to `catalog-jobs`.
- Lever (in its pages), Ashby and Gem give the description with the list. Greenhouse, Workday, Workable, Rippling (not registered) and sitemap platforms need one request per job. (Greenhouse can send descriptions with its list, but a large board's list could then pass a list's 25 MB limit (GitLab's was 3.6 MB for 233 jobs), so we list without them, as the crawl does today.) Those are fetched by the visit itself, after the list is compared, so they share the board's lane and gap. A visit reads at most 50 postings (#381, `DETAILS_PER_VISIT`; one Rippling board lists about 430 jobs, each its own request): the rest stay wanted for the board's next visit.
- A description that could not be fetched stays wanted, and the board counts how many are waiting. A later visit fetches them even when the list is unchanged.
- **A known limit:** on a board whose list carries no descriptions, an edit to the text alone (the same title, places, pay and links) is not seen, so the stored text stays the old one until something else about the job changes. Greenhouse's list gives each posting's `updated_at` (`revisedAt`, #381): when it moves, the text is fetched again; the job is written for that, but it is no change of the listing (its `changedAt` and the board's last change stay), since the feed may move it for edits nobody sees. Workday and Workable give no revision, so the limit stays there.
- Launching a new field queues its boards with `reason: details`. That visit reads no list: the worker marks the board's stored open jobs of that field as wanting a description, and fetches them. (On a board whose list carries the descriptions, Lever and Ashby, a `details` visit reads the list in full, never "unchanged": that is how they are given, and that read counts as the board's list visit, with its result, closes and next visit. Ashby has no request for one posting.)
- Stored in S3 as plain text, at most 32,000 characters, never HTML.
- **Recruiters' personal data is removed before storing:** email addresses, phone numbers, and "contact" lines that name a person. Nobody needs them from us: the apply link goes to the employer.
- The field's facts are read from the text here and written to the job's `facets`: for IT, the IT pack's `readItFacts` (#377: skills, stated visa sponsorship, security clearances), by word lists, no AI (#381).
- **Built in #381:** the step below, after a complete read (or "unchanged"), and as the whole of a `details` visit. A posting that could not be read is that job's failure: it stays wanted (`triedAt`, so the next visit tries the others first), and after failing in 3 visits (`TEXT_TRIES`) it is waited for no more (`goneAt`), and counts nothing against the board or its adapter; two in a row the host could not serve (unreachable, a 5xx) stop the step. One that answers 404 or 410, gives no text, or whose path robots.txt refuses, waits no more (`goneAt`) until its listing changes, as does every wanted job of a board whose adapter cannot read one posting; so does a job a list that carries the texts gives none, or no longer names when read whole (held open by the mass-close guard). A text that could not be stored in S3 stays wanted; one left empty once personal data is removed counts as no text. A request is settled by the run that stored its text or found none (a long board's run that continues takes it out of `detailsRequested` then), and a request for a job fetched before asks for its text again (its file may be missing). A "not now" (429, 503, a timeout, robots.txt unreachable) or a refusal stops the step, and the lane waits as after any such answer. A visit reads at most 50 postings (`DETAILS_PER_VISIT`), a person's requests first; the jobs it does not reach, within the cap or its run's time, stay wanted for the board's next visit. Only a person's request left over, in a run that stored or settled at least one text, on a `new` or `ok` board, ends the visit straight on to a queued `details` visit (which sets `detailsQueuedAt`, as the planner does), and it continues in the lane after the one in hand; requests whose postings keep failing wait for the planner's daily try.

```mermaid
sequenceDiagram
  participant W as Visit worker
  participant T as catalog-jobs
  participant H as The board's host
  participant S as S3 catalog/descriptions
  participant B as catalog-boards
  W->>T: the board's jobs (open ones wanted, or a person asked)
  loop each waiting job, a person's requests first, the gap before each, at most 50
    W->>H: the posting (readJob), robots.txt kept
    alt text
      W->>W: hash the text as given, remove personal data, read the facts
      W->>S: PUT <boardKey>/<jobId>.txt.gz
      W->>T: detail fetched, descriptionHash, facets (rev + 1)
    else 404, 410 or no text
      W->>T: detail not_needed, goneAt
    else 429, 503, timeout, refusal
      W-->>W: stop (the lane backs off)
    end
  end
  W->>T: link reposts the new texts reveal
  W->>B: end: counts.detailsWanted, settled IDs out of detailsRequested, or a queued details visit when a person's request is left
```

## Publishing: what readers use

No reader queries `catalog-jobs` by country or field.

- **Snapshots.** One compressed file per country, field and job family, holding each open job's summary. A family that grows past about 50,000 jobs is split into shards, listed in a manifest.
- **Kept current from the stream.** The publisher reads the table's stream in batches. For each file a batch touches, it reads the file, applies the changes, and writes it back on condition that the file has not changed (S3 `If-Match`). Each job's `rev` makes a replay harmless.
- **Why the stream directly:** order matters (a job opens, then closes), and a stream keeps each job's changes in order. This is the one exception to stream → Pipe → queue, recorded in 0034.
- A job open to several countries is in each country's file. A job with no known country is not published, and is counted.
- Duplicates inside a file collapse only when two jobs are on different boards of one employer and have the same cleaned title, city and description. Two jobs on one board are never collapsed: a large employer posts many different roles under one title in one city. The employer's name comes from the board, since most feeds do not carry it.
- **Repair.** Once a week every file is rebuilt from a full read of the table and compared with the stream-built file, job by job. A job counts as different only when the file's `rev` is behind the table's for a change more than an hour old, so a wave that is running does not raise the alarm. A real difference is an alarm, and the rebuilt file replaces the old one.
- **Expiry.** When a closed job's time to live deletes it, the publisher sees the delete on the stream and writes its summary to the archive. It removes the description from S3 only after reading the table and finding no item for that job, because a posting that is listed again reuses the same path. The weekly repair also checks that every job marked as having a description still has its file, and asks for it again through the board's `detailsRequested` if not. It removes a description file that no job in the table owns, and archives a job that expired without its summary reaching the archive, so nothing depends on the stream alone. A batch the publisher cannot process goes to a failure queue after its retries, which alarms.

**The contract for build step 3:** read the manifest, load the files for the person's country and job families, and filter in memory. Each country, field and family has one sequence number, kept in the manifest. Each job's line records the sequence at which the job entered that family, and keeps it when the job moves to another shard or when the weekly repair rebuilds a file. A person's marker is the manifest's sequence when they last read it, and "new since your last fetch" is every line with a higher one. It is not a comparison of clock times: a job reaches a file some time after it was first seen, and a time marker would miss it. The rule the publisher must keep: a line never becomes readable with a number that a reader could already hold as a marker. The plan is to write the shard files first and then raise the manifest's number with a conditional write, which is the family's commit point; a publisher that loses that write stamps its lines again with the next number. [#382](https://github.com/jobdeputy/jobdeputy/issues/382) settles this and tests two publishers on one family. One job is one `GetItem`; its text is one S3 read.

## Jobs people bring themselves

Our crawler reads only sources that allow it. A person may still bring any job they found anywhere. That job is theirs: it is stored in their own data and never copied into the catalog.

The rows below are with the `answers` switch on. While it is off (#374, until #381 stores descriptions), the catalog answers none of them: a link to an `ok`, `failing` or `blocked` board it holds is crawled for the person as before the catalog (a posting it has not seen too), and a paste still queues a stale `ok` board's visit. The never-read list, robots.txt, and `opted_out`, `paused` and adapter-off boards still stop the read.

| The person gives us | What we do |
|---|---|
| A link to a job or board the catalog has read | Answer from the catalog. Nothing is crawled. (An `ok` board not visited in the last 12 hours gets a visit queued, as in 0018.) |
| A link to a job the catalog does not have yet, on a board it has read | Today's per-person crawl reads that one posting, within the person's crawl limits. The board's next visit brings the job into the catalog |
| A link to a board the catalog holds but has not read yet (`new`) | Today's per-person crawl reads it, within the person's crawl limits, and the board's first visit is queued. The crawl worker adds a board row only when none exists, so nothing is reset or counted twice |
| A link to a board that is `failing` or `blocked` | With `answers` on: nothing reads the site on demand, by a visit or by a person's crawl. We show what the catalog last read, with its date, and ask for the job's text if the job is not there. With `answers` off: the person's crawl reads it, exactly as with the catalog off and as before the catalog (decision on #374, 2026-12-09; the maintainer may reverse it) |
| A link to a board the catalog holds but does not visit | `removed` (it failed for 30 days): the link sets it back to `new`, at most once in 30 days for a board, and it is read again. `opted_out`, `paused`, or its adapter switched off: nothing reads it by any path; we say so and ask for the job's text. A Gem board (#392) is never answered from the catalog and never refused for its switch: its link is crawled as a page, as before #392; `opted_out` or `paused` refuses it on a pasted link and on every request the crawl makes to Gem's hosts (a redirect, a followed link, a list run) |
| A link to a board on a supported platform that is new to us | Today's per-person crawl reads it, within that person's daily crawl limits (Gem, #392: the per-person crawl does not read its feed, so it reads such a link as any other page, and its boards join only through the import). If the read succeeds and finds jobs, the crawl worker adds the board to `catalog-boards` as `new`, in one transaction with the catalog's board count, which refuses the write once the catalog holds its largest number of boards. So only a board that really answered joins, and nobody can fill the catalog with made-up addresses. Who pasted it is never stored there |
| A link to an employer's own page on another platform | Today's per-person crawl. The job stays private to that person |
| A link to a site on the never-read list | No request is made. We say so and ask for the job's text |
| The job's text, pasted, or handed over by their assistant | Stored privately. We look for the same job in the catalog by employer, title and place. If it is there, the person's item points at it. If not, the pasted text is what rating and tailoring work from |

- When a brought job matches nothing, we count the site it came from, never the person, and only when the site is on a list we keep in code: the hosts our adapters read, the never-read list, and the hiring platforms we know but have no adapter for yet (iCIMS, Teamtailor and the like). Any other host is counted as "other", so a person's own or private domain is never written to a shared table. The count shows which platform to add next.
- We build nothing that collects jobs from other sites in bulk or in the background: one job at a time, started by the person.

## Countries

| | US | UK | India |
|---|---|---|---|
| Jobs at launch come from | The five built platforms | The same platforms' UK jobs, then Round 12's | The same platforms' Indian jobs, then Round 12's |
| Titles and grades | O\*NET titles | The UK coding index | The ISCO bridge, plus the pack's aliases |
| Pay | USD a year or an hour | GBP a year | INR, often "LPA" and "CTC"; kept as written |
| Before people there can sign up | Open | [0017](../decisions/0017-one-prod-region-for-all-countries.md)'s list | 0017's list |

## Who may do what

- **Planner:** reads `catalog-boards` and writes visit requests on it. Nothing else.
- **Visit worker:** reads and writes the two catalog tables and `catalog/` in S3. No access to any table keyed by `userId`.
- **Publisher:** reads the stream and `catalog-jobs`; writes the snapshots and the archive; deletes an expired job's description; adds a job ID to a board's `detailsRequested` when the repair finds a description file missing.
- **API and MCP functions:** read the catalog. (Built in #374, `apps/api/src/catalog-first.ts`, with the resolver in `packages/catalog/src/resolve.ts`. The crawl API: `GetItem` on both tables, `UpdateItem` on `catalog-boards` for the visit request only, and the switches. The MCP server's `find_jobs`: the same reads, no write. A site on the never-read list is refused, 422 `never_read`, and an `opted_out` or `paused` board, 409 `not_read`, whatever the switches say; a board whose adapter is off, 409 `not_read`; with `answers` on, a posting not seen on a `failing` or `blocked` board, 409 `not_seen`, and a `failing` or `blocked` board, or a job on one the catalog has, is answered from what the catalog last read (with it off, crawled). A catalog that cannot be read: 503, never a read of the site; any refusal still returns the page's crawl already running. The never-read list also holds on every redirect of a person's crawl, and for a list run's companies.) On `catalog-boards` they write only a visit request (which may set a `removed` board back to `new`), a job ID in `detailsRequested`, and a missing-site count. They never write to `catalog-jobs`.
- **Crawl worker (per person):** reads the catalog and adds a board row, with the board count, after it read a new board successfully and found jobs there (`discoveredBy` `user`, or `list` for a list run's company). Nothing else in the catalog. (Built in #374 PR B, `apps/worker/src/jobs/catalog-answer.ts`: `GetItem` on `catalog-boards`, `GetItem` and `Query` on `catalog-jobs`, `PutItem` limited to a new board's attributes and `UpdateItem` limited to `META#boards`, and the switches. It answers a link the API found in the catalog from `catalog-jobs`, and before it reads any board, the link's or one a page redirects to or embeds, it asks the catalog as the API does: an `opted_out`, `paused` or adapter-off board is not read by any path, and, with `answers` on, a `failing` or `blocked` one is answered from the catalog. Each hop of a redirect is asked before anything is requested for it, its robots.txt included. A held board is answered as of its last whole read (`lastCompleteAt`); one never read whole gives no list (`not_read`), though a posting it holds is still answered. One known gap: an address on a board host that names no board (a Workday tenant's root `https://acme.wd5.myworkdayjobs.com/` or its locale page, `boards.greenhouse.io/`) is requested, with its host's robots.txt, before the hop to the board it redirects to is asked. An opt-out is kept per board, and the host alone does not name one.)
- **An employer who asks us to stop:** the maintainer runs a script from the catalog runbook (`scripts/catalog-opt-out.sh`, #384), which sets the board to `opted_out` whatever its visit state; for a board the table does not hold yet, with `--new-board`, it writes a minimal `opted_out` row where no row is, which nothing plans or visits and no crawl can replace ([data-model.md](../data-model.md), section 19). The planner queues an opted-out board that still has open jobs (`reason: close`, at most once a day), and a visit already waiting finds the status when it starts. A run already under way finishes first (at most about 100 seconds; its last write leaves the status alone), and the closing visit follows. The closing visit makes no request to the site and closes every open job of the board. The planner queues it even when the catalog or the adapter is switched off or the cost mode is `paused`. It waits its turn in the host's lane, so the jobs close within the time that lane takes to drain: normally within the hour, a few hours on the longest lane. The script reports when the board has no open job left. After that the board is never queued again. The crawler's public page, `/bot` on the site, which its user agent links to (`JobDeputyBot/0.1 (+https://jobdeputy.com/bot)`, [#384](https://github.com/jobdeputy/jobdeputy/issues/384)), tells an employer how to ask.
- **Maintainer scripts** (the runbook: a stage's boards (the import, #387), an opt-out, launching a field, a reclassify run): they run with the maintainer's own role and write only `catalog-boards` (board rows, a status, visit requests). Jobs are rewritten only by the visit worker, in a visit: a `details` visit for a launch, and a `reclassify` visit, which makes no request to the site, classifies the board's stored jobs again and writes only those whose result changed.

## Failure modes

| What happens | Result |
|---|---|
| A board returns an empty or cut-off list | The mass-close guard: nothing closes until a second full read agrees. A cut-off read that says it is not complete closes nothing at all |
| A platform changes its feed format | Visits fail cleanly; the adapter switches itself off above 20% failures; alarm |
| A host answers 429 or 503, or two visits in a row time out | The lane's item records a time to wait until (the site's `Retry-After`, from a minute up to a day; 15 minutes without one), every waiting visit in the lane respects it, and the boards retry next wave. We never push harder. It is not a failed visit; but after 12 such visits in a row (`notNows`, about a week of waves) each further one counts as failed, so a site that is gone does not keep its jobs open for ever. A board already `failing` or `blocked` has its weekly or monthly try made again at the next three waves; unanswered every time, that try counts as failed and the board is back on its schedule. A board whose 30 days end on such a try has its jobs closed but is not `removed`: it is tried monthly, like a blocked one, so a host that throttled us for weeks (every board of a platform shares one host) is read again when it stops |
| A host blocks our user agent | The board is `blocked`, and counted. It is tried weekly; after 30 days blocked its jobs close. We do not disguise the crawler |
| A visit runs out of time | It saves its place and continues. It closes nothing until it reaches the end |
| The same message arrives twice | A copy of a visit that is done, or was replaced, takes nothing and is dropped. A message delivered again after its worker failed takes the visit over and resumes; the comparison gives the same result, so nothing is written twice |
| One bad board in a lane | Its failure is recorded on the board and the message is removed, so the lane moves on |
| The publisher fails in the middle of a batch | The batch is retried; conditional writes and `rev` keep the files correct; the weekly rebuild repairs the rest |
| Two publishers write one file | The second write is refused and retried on the new file |
| The cost mode is set to `paused` (by hand, as [0005](../decisions/0005-pre-launch-cost-guardrails.md) says) | The planner queues nothing, and a visit already waiting ends without a request, because every visit checks the mode first. The one exception is an opted-out board's closing visit, which makes no request |
| A job closes and is posted again with a new ID | It points at the old job and keeps its first-seen date (0018) when the old job closed within 14 days, the time a closed job is kept (decided in #372: no marker is stored for longer). A repost has the same board, the same cleaned title and city, and the same description; without both descriptions' hashes nothing is called a repost. The new posting must also have appeared as the old one went (first seen after it, and no more than 3 days before it closed): two openings of one role listed side by side are two jobs, and if the old job is listed again the link is removed. The two are linked after the complete read, once it is known which jobs are closed; on a board whose list carries no descriptions, when the description step first stores the new posting's text (#381) |
| A pasted job matches the wrong catalog job | The person sees the match and can remove it. The pasted text is kept either way |

## Tests and monitoring

- **Adapter contract tests:** every adapter runs the same suite on recorded fixtures.
- **Unit:** the visit comparison (new, changed, unchanged, reopened, closed, partial, mass close), tiers, lanes, the classifier against the labelled set, the personal-data scrubber, each of the resolver's cases.
- **Integration on the PR stack:** a fixture adapter serves a fake board. A visit, a change, a close and a snapshot are checked end to end. CI never calls a real site.
- **Nightly on dev:** one real board per adapter, so a format change is noticed within a day.
- **Before each stage:** a run at that size on dev, with the cost read from the bill.
- **Watched:** boards visited, failed and blocked per adapter; jobs new, changed and closed per day; the age of the oldest waiting visit, with an alarm when a visit has waited longer than the gap between two waves; snapshot age; the share of `unclassified`; mass-close guard hits; catalog cost per day. Built in #383 except snapshot age (with #382): a dashboard and a daily email, both from the visit worker's one log line per message, read with Logs Insights ([runbook](../runbooks/catalog.md#the-dashboard-and-the-daily-report)).
- **Targets:** on a weekday, a new job on a `hot` board is in the snapshot within 14 hours at stages 1 and 2 (the longest gap between two waves is 13, and the lanes drain within the hour), and within 25 hours at a weekend. At stage 3 the target is the wave gap plus the measured time the longest lane takes to drain; it is set, with the waiting-visit alarm, from the dev run before that stage. A closed job leaves the snapshot after the board's next complete visit, or the one after it when the mass-close guard waits for a second visit.

## Open questions

| Question | Where it is answered |
|---|---|
| Does Workday serve our honest user agent from AWS? Workday holds about 70% of the jobs on the five platforms. **Answered in part (#375, 2026-12-10 UTC):** from AWS, the robots.txt of the three Workday tenants tried on wd1 and wd5 (nvidia, workday, intel) answered 429 to `JobDeputyBot`, with no `Retry-After`, within one 8-minute window, so no list was asked for there; the one tenant tried on wd12 (salesforce) served its list. Three tenants in one window do not establish a pattern by data centre. A visit reads that 429 as "not now", and twelve in a row count as failures, so those boards would end `failing` and close after 30 days. What to do (ask Workday, or rely on the other platforms) | [#455](https://github.com/jobdeputy/jobdeputy/issues/455) |
| Does every lane drain between two waves? All Greenhouse, Ashby and Workable boards share one host each, and Lever's share two (its US and EU addresses), at one request a second, descriptions included; the largest Workday boards have thousands of descriptions. A rough estimate for Greenhouse at stage 3 is 2 to 3 hours a wave, but it is not measured. If a lane cannot drain, more than one request at a time to a host needs its own decision, since 0018 says never two at once | Measured in the dev run before each stage ([#389](https://github.com/jobdeputy/jobdeputy/issues/389), [#390](https://github.com/jobdeputy/jobdeputy/issues/390)) and in [#381](https://github.com/jobdeputy/jobdeputy/issues/381), which built the description step but could not measure it: with every job `unclassified` until #380, no field is launched, so only requested descriptions are fetched. The visit report's `texts` and `requests` give the numbers |
| One employer with several boards (the cooldown and the jobs-per-company limit) | The employer table, with build step 3 |
| A brought job's item: which of today's required `jobs` attributes a `pasted` or `agent` job carries, how `jobId` is built for pasted text, and whether `schemaVersion` goes up (a `catalog` job carries all of them: #374) | [#385](https://github.com/jobdeputy/jobdeputy/issues/385), in its own research step |

## Rounds

| Round | Issues | Done when |
|---|---|---|
| 7. Catalog foundation | #367 to #369 | The per-person crawl still passes every test, now through adapters |
| 8. Visits | #370 to #375 | Dev visits its boards on schedule and writes only changes |
| 9. Classify | #376 to #380 | The IT pack passes its gate on the labelled set |
| 10. Descriptions and publishing | #381 to #386 | Dev's snapshots match a full rebuild for a week |
| 11. US coverage | #387 to #394 | Prod holds stage 2 within its cost estimate |
| 12. UK and India | #395 to #399 | Each country's IT snapshot passes the same gate as the US |

## What is built

- [#367](https://github.com/jobdeputy/jobdeputy/issues/367): this page and decision 0034.
- [#368](https://github.com/jobdeputy/jobdeputy/issues/368): the `@jobdeputy/catalog` package (`packages/catalog`) with the interface above, the five feed adapters, the registry, and one contract test suite they all pass on recorded answers. The per-person crawl reads boards and postings through the adapters; what it reads and saves is unchanged. Nothing writes to the catalog yet.
- [#369](https://github.com/jobdeputy/jobdeputy/issues/369): the `catalog-boards` and `catalog-jobs` tables (keys, streams and time to live as [data-model.md](../data-model.md) sections 19 and 20 say; no backups), their repositories in `packages/db`, and the 2-day expiry of `catalog/visits/`. Infra tests check that neither table has a user ID or is on the deletion list, and that no role can reach them yet.
- [#370](https://github.com/jobdeputy/jobdeputy/issues/370): the switches in SSM (`/jobdeputy/<stack>/catalog-switches`, all off until switched on, and off whenever the setting is invalid), the checks a visit makes before its first request (`visitBlockedBy`, `robotsVerdict` with the `ROBOTS#<host>` cache), the never-read list (also refused in every adapter's host check), the robots.txt parser moved into `packages/catalog`, and the [runbook](../runbooks/catalog.md). Nothing calls them yet: the planner and the visit worker do (#371, #372).
- [#371](https://github.com/jobdeputy/jobdeputy/issues/371): the planner (`apps/worker/src/catalog-planner.ts`, the rules in `packages/catalog/src/plan.ts`), twice an hour (:05 and :35 UTC, for waves on the hour and India's on the half hour) on the shared stacks only; its conditional write that queues a visit; the boards' stream → Pipe → FIFO visit queue with one message group per lane (the Pipe sets the group from the item's `lane`, so no forwarding function is needed) and its dead-letter queues, watched by the queue health check; and the visit times and tiers the visit worker will write. Personal and PR stacks run no schedule: the dev-only `POST /test/catalog-plan` runs the planner's code on a board of its own, and the integration test checks a due board is queued exactly once and nothing is queued when the catalog is off or paused. On those stacks the route's `pipe` case also sends one board through the Pipe and the queue to the visit worker and waits for the visit to end, so the test checks the whole path (the body, with `seq` as a string of digits, and the lane as the message group: the worker refuses any other).
- [#372](https://github.com/jobdeputy/jobdeputy/issues/372), the rules first (`packages/catalog/src/visit.ts`, no AWS): reading the visit message and whether it may take the visit; comparing a list with the stored jobs (new, changed, reopened, unchanged; a job past its time to live is new again); the close rule and the mass-close guard; the repost rule; the board's result, tier and next visit, with the 30-day close of a failing or blocked board; the adapter's trip rule; and the lane's gap and back-off. Four things the design did not say are settled here: the 30 days of a failing or blocked board are counted from when it became so, and need at least 4 failed visits in that time, with the visit before the last at most two weeks earlier (a pause of ours closes nothing); twelve visits in a row that end "not now" start to count as failed visits; a `new` board is tried again at the next wave after a failure, not in a week; and reposts are linked after the complete read, not while a page is compared, by a rule that looks only at the two jobs. Every job is written `unclassified` until the classifier is wired (#380), and a description was stored only as its hash until #381. Then the storage (`packages/db`: `catalog-visit-store.ts`, `catalog-visit-files.ts`): the conditional writes that take, continue and end a visit; the lane's last request and back-off; the adapter's hour and its `tripped` mark; every job of a board in one query; and the two files in S3. They are proved on a deployed stack by the test route's `storage` case. Last the worker (`apps/worker/src/catalog-visit-worker.ts`, `catalog-visit.ts`): it reads the visit queue one message at a time, at most five lanes at once, and does steps 1 to 5 and 7 of a visit (step 6, descriptions, came with #381; a `reclassify` visit ends as it began until #380). It takes the visit first and then reads the board; the visit's one time is when it was taken, kept in the saved place of a long visit, so a message delivered again dates a job as the first delivery did. The gap is waited before every request, robots.txt and a redirect's hops included, and each request is recorded on the lane. A visit that finds its lane told to wait makes no request and is planned again at the next wave. Only the lane's own host makes the lane wait: a 429 from a host a redirect led to ends that one visit. A visit is not ended on a setting that could not be read (the cost mode; the switches in a container that has never read them): it fails and comes back, and only its last delivery ends it for the next wave. A board whose list or robots.txt now redirects to a host on the never-read list is `blocked` (`never_read`): tried weekly, its jobs closed after 30 days and tried monthly from then, and nothing counted against its adapter. An "unchanged" answer does not read the board's stored jobs. One answer of a visit may be up to 25 MB and take a minute (a list file's limits, not a page's 5 MB and 20 seconds): some platforms send a board's whole list at once. A list that does not move on (a page that is not the last and names no job the run has not been given already) fails the visit as a changed format, where it would be read for ever. As a run starts, the worker hides its message again for the queue's 15 minutes, so the run has ended before the message can come back, however long the invocation had to wait. A run whose message cannot be hidden makes no visit and no request: another delivery makes it. On the message's last delivery no other follows, so that run gives the visit back (`skipped`, `not_held`) and the board is visited at its next wave, not when the planner takes the visit back two days later; it then fails, so the message still reaches the dead-letter queue. A list where more listings could not be read than could (at least five, or all of a list from its first page) is a changed format: nothing of it is written and nothing closes. A message that failed comes back after a minute, not the queue's 15, so one fault does not hold its host's other boards for long; a message delivered again reads what its first delivery wrote before it decides anything, so the board's result still says the board changed. A changed format, and a list that stops before its end with nowhere to go on from, count against the adapter; a 429, a 503 and a robots.txt that cannot be read do not. Two alarms come with it on the shared stacks: a visit that has waited a day in the queue (the longest gap between two waves, the weekend's), and an adapter that switched itself off. On a PR's own stack the test route's `pipe` case proves the path from the board's write through the Pipe and the queue to the worker's end of the visit.
- [#376](https://github.com/jobdeputy/jobdeputy/issues/376): the classifier core (`packages/catalog/src/classify/`, the entry `@jobdeputy/catalog/classify`), not yet called by a visit (#380). The title table is built from O\*NET 31.0, the UK SOC 2020 coding index (version 14) and ESCO v1.2.0: about 88,000 titles, 2.8 MB in the repo, about 0.6 MB compressed in a bundle. A title is brought to one spelling before it is looked up (plurals, British spellings, "X of Y", two words the lists also write as one). The closest match takes only a table title whose last word the posting has, and scores the words they share by how rare they are. The first part of a title names the role ("Recruiter - Software Engineering" is a recruiter), so steps 2 to 4 are asked of it before any later part; one word that names a team or that nothing knows gives way to a later part that is a known title ("Security - Software Engineer"), and a first part that is only close to a title no pack has gives way to a pack's own rule in a later part. Every step's confidence is stored, lower for a later part of the title and for a title with several codes. Without a field pack every job is `unclassified` with its code; the IT pack is #377. Each list's licence and the credit the product must show wherever classified jobs appear are in [`packages/catalog/data/titles/README.md`](../../packages/catalog/data/titles/README.md).
- [#377](https://github.com/jobdeputy/jobdeputy/issues/377): the IT field pack (`packages/catalog/src/classify/packs/`), in `FIELD_PACKS`, which the visit will be made with (#380). Its nine families are the slugs `software`, `data`, `cloud`, `security`, `qa`, `it-support`, `product`, `design` and `tpm`. Precision comes before coverage: IT titles are named by rules, each with its own occupation codes and the words that make a title another field's (who hires, sells to or teaches engineers, the engineering that is not software, pipes and telecoms, alarms and cameras, hotel desks, medicines and consumer goods). The core asks the title tables without a rule's excluded words ("Platform Engineer - Oil and Gas" is the tables' computer systems engineer), so the pack claims only the tables' software developers (O\*NET 15-1252.00); every other IT title needs a rule. So "Sales Engineer", "Solutions Architect", "Engineering Manager", "Staff Engineer", "Mobile Engineer", "Technical Lead", "Program Manager" and "Research Scientist" stay `unclassified`. **#380 must not classify visits with it until the core applies a pack's excluded words before the table steps**, or the pack claims only codes as narrow as this one. The broad Greenhouse or Workday department "Engineering" is no hint; "Data Science" or "Information Technology" is. Its level words: "SDE-2" and the like on our scale with the grade kept; "Staff" right before the role is `lead`, "Senior Staff" `principal` ("IT Support Staff" has no level); "Member of Technical Staff" is no level; a company's ladder ("L5", "IC4") is kept as the grade with no level. The IT facts of a description (skills, stated visa sponsorship, security clearances) are word lists and one function, `readItFacts`, for the `facets` map once descriptions are read (#381), and only for jobs the pack classified IT.
- [#373](https://github.com/jobdeputy/jobdeputy/issues/373): the end-to-end check. On personal and PR stacks (never the shared ones, never prod; an infra test fails if it reaches prod), the dev test route's `visit` case makes a test board the Pipe passes, in the lane of the stack's own test site, and writes its list (Greenhouse's feed format) to `test-fixtures/` in the documents bucket. The visit worker reads test boards through `fixtureAdapter` (`packages/catalog/src/fixture.ts`, not in the registry) on that site, with no switch or trip (a `paused` cost mode still stops it), but through the real fetcher, lane, diff, close rule and mass-close guard. The integration test reads three jobs, then a changed, a new and a dropped one. A nightly check reads one real public board per adapter (no AWS), and `apps/worker/scripts/catalog-seed.ts` adds dev's first boards (runbook).
- [#375](https://github.com/jobdeputy/jobdeputy/issues/375): the two questions about real answers from AWS, asked with a probe (`apps/worker/src/catalog-probe.ts`, dev stacks only, run by hand: [runbook](../runbooks/catalog.md#checking-real-boards-from-aws)) through the real fetcher and our user agent, on 2026-12-10 (UTC). **Workday:** the robots.txt of the three tenants tried on wd1 and wd5 (`nvidia.wd5`, `workday.wd5`, `intel.wd1`) answered 429 (no `Retry-After`) to our user agent from AWS, in every run within one 8-minute window (04:34 to 04:42 UTC), so their lists were not asked for; `salesforce.wd12` served its first page (20 of 1,492 jobs). A pattern by data centre is not established: one window, three tenants on two hosts and one on a third. That it is not AWS's addresses alone rests on one tenant (NVIDIA's 429, also seen from a home connection). Whether it is the user agent was not tested, since we never change it to find out. Follow-up: [#455](https://github.com/jobdeputy/jobdeputy/issues/455). **"Unchanged":** the list-hash validator held within minutes from AWS on one Greenhouse board (GitLab, 233 jobs) and one Ashby board (Ramp, 188 jobs): read twice through their adapters, each answered "unchanged" the second time, with the same hashes in each run of the window. ETag and 304 answers were not examined. Greenhouse's list with descriptions (`?content=true`, 3.6 MB) also came back the same byte for byte within those minutes; the list stays without descriptions as designed (a large board's could pass a list's 25 MB limit, and a quiet board's read stays small), and a new job's description is read on its own ([#381](https://github.com/jobdeputy/jobdeputy/issues/381)).
- [#387](https://github.com/jobdeputy/jobdeputy/issues/387): the board import and its checking tool ([runbook](../runbooks/catalog.md#a-stages-boards-387)). The rules have no AWS (`packages/catalog/src/board-list.ts`: an open list's rows, only addresses our adapters read as whole boards, never the list's names; `board-check.ts`: the verdict on one read (`pass`, `empty`, `demo`, `failed`), the board's name from its own feed, the home country, the first tier, and the order for a stage's limit). The maintainer's command (`apps/worker/src/catalog-import-run.ts`, `catalog-import.ts`, `catalog-check.ts`) never reads a board the catalog holds, whatever its status, nor one whose adapter is switched off or tripped; it reads each other board's first page once, through the visits' fetcher, robots.txt with the stack's cache and the stack's lane for the host, at most 3 hosts at once. A 429, a 5xx, a timeout or no connection is "not now", never a verdict. It keeps each result in a local file, and adds the boards that pass, active and larger first, up to `--limit`, as `new` boards (`discoveredBy: list`) with their `homeCountry` and their newest posting as `seededChangeAt`, from which the board table sets the first tier. A dry run is the default; it adds no board, and its checks write only the `LANE#` and `ROBOTS#` items. They join as `new`, not `ok`, because a pasted link on an `ok` board is answered from the catalog, which holds no job of theirs before their first visit. A seeded board's visits that stop early leave its tier alone; its first complete read (which writes every job, and so says nothing of how often the board changes) sets `lastChangeAt` to the later of the seed and the newest posting it saw, and removes the seed. The import runs with the adapter on and the catalog off (it refuses to run beside the visits unless told to: the two would not keep one gap per host, #452), one run at a time (a lock file), stops on the cost mode `paused`, and adds to a prod stack only with `--write-prod`.
- [#383](https://github.com/jobdeputy/jobdeputy/issues/383): the monitoring, on the shared stacks. The visit worker's one line per message (`Catalog visit`) now also counts the jobs new to the board (`added`) and, of those, the ones left `unclassified`. The CloudWatch dashboard `<stack>-catalog` charts visits per adapter and outcome, jobs new, changed and closed, the unclassified share of new jobs and the mass-close guard's hits (Logs Insights queries over the worker's logs, `packages/shared/src/catalog-monitoring.ts`), the oldest waiting visit and the dead letters (the queues' own metrics), adapters switched off and the planner's and worker's errors, and the worker's and planner's Lambda use. A daily report (`apps/worker/src/catalog-report.ts`, 07:15 UTC) runs the same queries over the last 24 hours, reads which adapters are switched off, estimates the day's cost, and emails the alarm topic, only when there was a visit or an adapter is off. It runs once with no retry; a failed run goes to a failure queue the queue health check watches. No new CloudWatch alarm (the ten free ones are nearly used): the alarms the issue lists are the adapter one (#372) and the dead-letter queues (the queue health check); a stale snapshot and a rebuild difference come with the publisher (#382), as do snapshot age and the snapshot targets.
- [#392](https://github.com/jobdeputy/jobdeputy/issues/392): two adapters read by the catalog only: Gem built and registered (off until switched on), Rippling built and not registered. **Gem** (`packages/catalog/src/gem.ts`): its public Job Board API (`api.gem.com/job_board/v0/<path>/job_posts/`), documented as public and unpaged, every post with its description and `updated_at`, so it has a validator; a link to one post reads `…/job_posts/<id>`; no pay in the feed. **Rippling** (`packages/catalog/src/rippling.ts`), **built, not registered: its terms have not been reviewed; registering it is a separate PR after the maintainer's review** (in no registry, switch, script or nightly check; unit-tested only): the feed its board pages read (`api.rippling.com/platform/api/ats/v1/board/<board>/jobs`), one row per job and place (made one job with every place), no description, date or pay; `readJob` reads `…/jobs/<uuid>` for the description, places, type, pay and creation time; no validator. Both use the same `feedAdapter` as the five (`adapters.ts`), with their own links, requests and readers. The per-person crawl's `boardFromUrl` and `boardFromHtml` (boards.ts) do not know either platform, so a person's crawl reads their links as pages, exactly as before: for a Gem board the catalog only ever refuses one for an opt-out or a pause (`catalogOnlyRefusal` in `resolve.ts`, on the pasted link in `catalog-first.ts` and before each request to Gem's hosts in the crawl worker), never answers it or refuses it for a switch. Gem has one real board in the nightly check. **Not built:** Recruitee (its careers API needs each company's own token from 10 February 2027, by its own docs) and Breezy (its terms forbid access other than through its "publicly supported interfaces", and its board feed is undocumented); both wait for the maintainer.
- [#381](https://github.com/jobdeputy/jobdeputy/issues/381): step 6, descriptions (see Descriptions). The rules in `packages/catalog` (`details.ts`, `scrub.ts`, `facets.ts`, no AWS); the text in S3 through `CatalogDescriptions` (`packages/db`, gzipped, write only for the worker); `endVisit` writes `counts.detailsWanted`, takes settled IDs out of `detailsRequested`, and may queue the next `details` visit. Three things the design left open are settled here (the Decision on #381): Greenhouse's `updated_at` is each posting's revision, so an edit to its text alone is seen; a posting that answers 404 or 410, or gives no text, while listed waits no more (`goneAt`) until its listing changes; a visit reads at most 50 postings (the rest wait for its next visit), and only a person's request left over queues a `details` visit at once. Values read from the text other than `facets` (pay, for one) are not read yet. Until #380 classifies jobs no field is launched, so only a person's requested descriptions are fetched; the catalog switches stay off.
