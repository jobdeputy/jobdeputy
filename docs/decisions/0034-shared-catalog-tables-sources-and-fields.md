# 0034: The shared catalog's tables, sources, fields and stages

- **Status:** Accepted (design; built in Rounds 7 to 12, [#367](https://github.com/jobdeputy/jobdeputy/issues/367) to [#399](https://github.com/jobdeputy/jobdeputy/issues/399))
- **Date:** 2026-12-06
- **Task:** [#367](https://github.com/jobdeputy/jobdeputy/issues/367) (the maintainer agreed the design on 2026-12-06)
- **Amends:** [0018](0018-shared-job-catalog-and-matching.md) (the `companies` table becomes `catalog-boards`, the key attribute becomes `boardKey`, snapshots are per country, field and job family, and the sources and size change), [0006](0006-data-model.md) (two new tables, and two optional attributes on `jobs`), [0003](0003-serverless-aws-stack.md) (one stated exception to stream → Pipe → queue)
- **Builds on:** [0007](0007-crawler.md) (the crawler's rules), [0008](0008-job-extraction.md) (feeds and schema.org first), [0017](0017-one-prod-region-for-all-countries.md) (one Region, so one catalog)

## Context

[0018](0018-shared-job-catalog-and-matching.md) chose a shared job catalog, visited on a schedule and read by everyone. None of it is built. Making it buildable showed four gaps:

- **A name clash.** 0018 names the table of boards `companies`. [data-model.md](../data-model.md) section 9 already designs a different `companies` table, about who an employer is. Table names and keys are permanent, so this had to be settled before the first table exists.
- **Only five platforms.** 0018 lists the five boards we read today. The catalog should grow to every hiring platform we are allowed to read, without a redesign for each one.
- **Only one kind of job.** Nothing in 0018 says what kind of role a job is. The catalog starts with IT jobs and must take healthcare and other fields later, in the US, the UK and India.
- **Size.** 0018 planned about 500 companies. An open list names about 22,500 live boards on our five platforms, with about 1.5 million open jobs (a third party's count, not ours). One snapshot per country does not work at that size, and readers need jobs by field.

The design in full, with diagrams, is in [flows/catalog.md](../flows/catalog.md). This record holds what is permanent or was a choice.

## Options considered

1. **Build 0018 as written:** `companies` and `catalog-jobs`, and one snapshot per country. The name clashes with the employer table. One file per country grows to hundreds of megabytes at 1.5 million jobs, and cannot serve one field.
2. **Query the table by country and field,** through secondary indexes or a search service. An index on country and field would about double the cost of every write. A search service costs money while idle, which [0005](0005-pre-launch-cost-guardrails.md) forbids.
3. **Two tables named for what they hold, three ways to extend, and snapshots kept from the table's stream.** Chosen.

## Decision

### 1. Two tables

| Table | Key | Holds |
|---|---|---|
| `catalog-boards` | `boardKey` | One item per board we visit: which adapter reads it, its state, and when it is next due. It replaces the `companies` table of 0018. |
| `catalog-jobs` | `boardKey`, `jobId` | One item per posting: a summary of about 1 KB. It keeps the name 0018 gave it; its partition key is renamed from `companyKey` to `boardKey`. |

- `boardKey` is what `boardKey()` builds (`greenhouse:acme`, `lever:eu:acme`, `workday:acme.wd5.myworkdayjobs.com/external`). It is the same value a per-person job carries as `companyKey`. A new adapter adds its own prefix.
- **One fix before the key is permanent.** Today's Workday key is `workday:<host>/<site>`. On Workday's shared host (`wdN.myworkdaysite.com/recruiting/<tenant>/<site>`) the employer is named only in the path, so two employers could share one key. The catalog's key there is `workday:<host>/<tenant>/<site>`; where the host itself names the employer it is the same as today's. The per-person crawl keeps today's `companyKey` everywhere, because a job's ID, the apply cooldown and the per-company limit are built from it, and changing it would turn a job a person already applied to into a new one. So on a shared-host board the two keys differ, and a person's job and the catalog's job have different IDs there; `catalogRef` links them, and the move onto the catalog in build step 3 settles it. The per-person key's own flaw on that host (two employers, one key) is tracked in [#400](https://github.com/jobdeputy/jobdeputy/issues/400).
- `jobId` keeps today's rule: the hash of `ats:<boardKey>:<posting ID>` first ([data-model.md](../data-model.md) section 8). So a job has the same ID in a person's `jobs` and in the catalog, except on Workday's shared host (above).
- **A board is not a company.** One employer can have several boards, a staffing agency's board lists many employers, and an official feed is not a company at all. The name `companies` stays free for the employer table (data-model section 9).
- **No user ID in either table.** They are not on the account-deletion list, and an infra test checks that no catalog table has a `userId` key.
- Both tables are on-demand, encrypted with the AWS-owned key, with no secondary index.
- `catalog-boards` also holds a few small item kinds under their own key prefixes, none with user data: `ROBOTS#<host>` (a host's robots.txt verdict, kept 24 hours), `LANE#<host>` (when a host was last called, and when it asked us to slow down), `ADAPTER#<id>` (an adapter's failure count), `META#boards` (how many boards there are) and `MISSING#<host>` (section 9).

### 2. What we read, and three ways to extend

**Sources.** We read employers' own boards, and official APIs whose terms allow storing jobs. We never read a job board whose terms or robots.txt forbid it, such as LinkedIn or Indeed. The crawler's rules in [0007](0007-crawler.md) apply unchanged: robots.txt, the honest `JobDeputyBot` user agent, no logins, no proxies, no challenge solving. A site that blocks us is marked `blocked`. The user agent links to a public page that says what the crawler reads and how an employer asks us to stop ([#384](https://github.com/jobdeputy/jobdeputy/issues/384)).

**Extending** never changes a table:

| To add | Write | Family |
|---|---|---|
| A hiring platform | One **source adapter**: how to list a board's jobs and read one posting, the only hosts it may call, its gap between requests, its terms page and the date we reviewed it | `feed` (one call or paged), `sitemap` (a sitemap of pages carrying schema.org `JobPosting` data), or `api` (an official API with a key) |
| A kind of role | One **field pack**: its job families, title rules, level words and the facts to read from a description | |
| A country | One **country pack**: place names, pay words, visit times, its legal note | |
| A board | A row in `catalog-boards` | |

Every adapter has its own on/off switch in SSM, so a platform is turned off without a deploy. A separate `answers` switch (#374) decides whether the catalog answers people's links at all: off, the catalog only visits, and people's crawls read the sites as before. It stays off until answers carry the job's description (#381).

### 3. What is stored

- **A summary of every job a board lists,** whatever its field. It is cheap, and a field added later starts with its jobs already there.
- **Descriptions and published snapshots only for launched fields.** IT is the first. Descriptions are the costly part: one request per job on most platforms. The one exception: a job that a person's search keeps always gets its description, whatever its field.
- Recruiters' email addresses and phone numbers are removed from a description before it is stored.

### 4. Classification, in code

Every job is classified when it is read, with lookup tables and no AI call:

- **Field and job family:** ours, from the field pack. IT's families at launch are software engineering, data and machine learning, cloud and DevOps, security, QA, IT support and administration, product, design, and technical program management. A title that matches nothing is `unclassified`, and is counted.
- **Occupation code:** an O\*NET-SOC code where a title matches, and an ISCO-08 code as the bridge to UK and Indian titles. Both come from open title lists.
- **Level:** the scale the code already uses (`intern` to `executive`), with the sector's own grade kept beside it.
- **Facts of one field** (skills for IT; licence and shift for healthcare) go in a `facets` map, so a new field adds facts without a schema change.

The IT pack must pass a gate on a hand-labelled set of at least 1,000 titles before launch. The targets, to confirm against the first measurement: at least 95% of the jobs it calls IT are IT, and it finds at least 85% of the IT jobs.

### 5. Publishing, and one exception to the async rule

No reader queries `catalog-jobs` by country or field. A publisher keeps one compressed file per country, field and job family in S3, with a manifest. It replaces the one snapshot per country of 0018.

**The exception:** the publisher reads the `catalog-jobs` stream directly, not through a Pipe and a queue as [0003](0003-serverless-aws-stack.md) asks. Order matters here (a job opens, then closes), and a stream keeps each item's changes in order. Each write to S3 is conditional on the file not having changed, and a weekly rebuild from the table repairs anything missed. Every other part of the catalog uses the usual path.

### 6. Stages and the first board list

| Stage | Boards | Estimated cost a month |
|---|---|---|
| 1 | 500 | under $1 |
| 2 | 5,000 | $3 to $6 |
| 3 | 22,500 | $20 to $30 |

- The costs are estimates. Each stage is run at its size on dev first, and its cost is read from the bill.
- The maintainer gives the go before each stage reaches prod. Stage 3 does not fit under the $20 stop of [0005](0005-pre-launch-cost-guardrails.md), so the stop is raised first, which is the maintainer's call.
- **The first board list** comes from an open CC0 list of public board addresses. We take addresses only, never that project's job data, and each board is checked against its live feed before it joins.

### 7. Countries

The catalog holds UK and Indian jobs from the first day. Letting people in the UK or India sign up is a separate step with its own list ([0017](0017-one-prod-region-for-all-countries.md)).

### 8. Visits

0018's rules stand: writing only what changed, closing only after a complete visit, and the health rules. Six things change or are added:

- **One lane per host.** Every request the catalog makes to a board, for its list or for a description, is part of a visit. Visits wait in one FIFO queue with one message group per host, so catalog visits never make two requests at a time to a host. (The per-person crawl keeps its own queue until build step 3.) The number of hosts visited at once is a setting; it starts at the 3 that 0018 set.
- **Tiers.** 0018 visits every board at every wave. With thousands of boards, how often a board is visited follows how often it changes: every wave if it changed in the last 7 days, once a day if in the last 30, weekly after that. 0018's rules for failing and empty boards stand.
- **Local time.** 0018's visit times are US Eastern. They are now read in the one time zone its country pack names for the board's home country (US Eastern for the US), and stay US Eastern for a board whose country is not known.
- **A mass-close guard.** If a complete visit would close more than 30% of a board's open jobs (and at least 5), or every open job it has, nothing closes until the next full read, at the next wave, also misses the same jobs.
- **Blocked is not opted out.** A board whose site refuses us is `blocked`: it is tried weekly, its jobs close after 30 days, and it is tried monthly from then on. A board whose employer asked us to stop is `opted_out`: one last visit closes its jobs without a request to the site, and it is never visited again. A pasted link starts a visit only for a `new` or `ok` board, and no person's crawl reads a `failing` or `blocked` board, so a link cannot make us try such a site more often.
- **The repost window is 14 days** (settled while building the visit worker, #372). 0018 matched a repost for 60 days but keeps a closed job for 14. A repost is matched against the closed jobs still in the table, so nothing more is stored; a marker kept for 60 days can be added if real boards show reposts after longer gaps.

### 9. Jobs people bring themselves

A person may bring a job they found anywhere, by pasting its link or its text, or through their assistant.

- **A link is checked against the catalog first.** If the catalog has the job or the board, nothing is crawled again. A new board on a supported platform joins the catalog only after a person's own crawl has read it successfully, within that person's crawl limits.
- **A job on a site we do not read** is never fetched by us. The person pastes its text. It is stored in their own `jobs` data (`origin`), is never copied into the catalog, and is deleted with their account.
- When a brought job matches a catalog job, the person's item points at it (`catalogRef`).
- When it matches nothing, we count the site it came from in `MISSING#<host>`, and only for a site on a list we keep in code (the hosts we read, the never-read list, and known hiring platforms we have no adapter for yet); any other host is counted as "other", so a person's own domain never reaches a shared table. The count shows which platform to add next.
- We build nothing that collects jobs from other sites in bulk or in the background.

### 10. Not now

- **Shared reports from assistants** about a job (closed, duplicate, scam). Our own visits already notice closed jobs, and shared reports need abuse rules first.
- **The employer table** (data-model section 9). Until it exists, a snapshot collapses two jobs only when they are on different boards with the same employer name, title, city and description; two jobs on one board are never collapsed.
- **Embeddings for titles the tables miss.** That is an AI call, and would be its own decision.

## Why

- Names that say what the tables hold end the clash before any data exists, when it costs nothing.
- An adapter per platform keeps each platform's quirks in one file. Everything after reading is shared, so a new platform is days of work, not a redesign.
- Field packs and a `facets` map keep the tables the same for every kind of role.
- Files in S3 cost almost nothing, need no index, and give build step 3 a simple contract: load the files for a person's country and job families, and filter in memory.
- Reading only employers' own boards keeps us inside each site's rules, and the employer's page is where a person applies anyway.
- Stages let cost and politeness be measured before each step up.

## Consequences

- **New stores:** two tables, and `catalog/` in the cell's bucket (descriptions, snapshots, archive, visit scratch, pending closes). [data-model.md](../data-model.md) describes them as designed until [#369](https://github.com/jobdeputy/jobdeputy/issues/369) builds them.
- **A new package,** `packages/catalog`, holds the adapters, the packs and the classifier, with no AWS code. Today's five readers move behind the adapter interface ([#368](https://github.com/jobdeputy/jobdeputy/issues/368)); the per-person crawl keeps working through them.
- **The per-person crawl stays** until build step 3 moves people onto the catalog. The migration 0018 describes is not part of these rounds.
- **Coverage has a limit.** Jobs posted only on a closed job board are out of reach of the crawler, and India is thin at launch, because its large job boards cannot be read. People bring those jobs themselves.
- **Revisit:**
  - the gate's two numbers, after the first measurement;
  - the number of hosts visited at once, at each stage;
  - Workday's answer to our user agent ([#375](https://github.com/jobdeputy/jobdeputy/issues/375)): it holds about 70% of the jobs on the five platforms;
  - the stream exception, if the publisher ever needs more than one reader of the stream.
