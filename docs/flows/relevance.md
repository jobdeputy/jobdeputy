# Flow: which jobs the user sees, and why (T08)

A crawl can find hundreds of jobs. T08 decides which few a person sees, each with a score and short reasons, in two layers: a free keyword filter on every job, then an AI model that scores the best candidates.

- **Tasks:** [T08](../tasks/t08-relevance-filter.md): [T08a](../tasks/t08a-ai-model.md) model, [T08b](../tasks/t08b-llm-foundation.md) LLM foundation, own keys, usage, [T08c](../tasks/t08c-code-filter.md) keyword filter, company limit, expiry, [T08d](../tasks/t08d-llm-relevance.md) AI scoring, [T08e](../tasks/t08e-live-effectiveness.md) live quality. What comes before: [crawl flow](crawl.md).
- **Visual version** (maintainer only, private link): <https://claude.ai/artifact/VYgD3aAFUeBMutL9gKkujZ>
- **Keep it true:** a PR that changes this flow updates this file, like [data-model.md](../data-model.md).

## The two layers

| | Layer 1: keyword filter | Layer 2: AI score |
|---|---|---|
| Runs in | the crawl worker, on every crawl (T08c) | the relevance worker, after AI crawls only (T08d) |
| Costs | nothing | model tokens (platform allowance or the user's key) |
| Looks at | title, place, workplace, type, salary against the target roles and search settings; the right to work (#417): a listing that says outright it won't sponsor, or needs a citizen, resident or someone already authorized, when the person needs sponsorship in that country; only known sponsors (#615), when the person asks for that | the profile and résumé excerpt next to up to 50 candidates |
| Gives | `candidate` or `not_relevant`, with reasons | a score 0–100, the best role, up to 3 reasons |
| Hides | only on evidence (lenient: what a list does not say never counts against a job, except whether it sponsors while the person sees only known sponsors) | a score below 30 |

On top of both, each company shows at most **10 jobs** (the user can change it), and hidden jobs expire after **7 days**.

## The big picture

```mermaid
flowchart LR
  U([User]) -->|POST /me/crawls<br/>aiSource: platform, own key, or none| API[Crawls API]
  API -->|platform: count the free run| USG[(usage<br/>AIWEEK#, MONTH#)]
  API --> CR[(crawls<br/>queued)]
  CR --> CW[Crawl worker<br/>T06/T07]
  CW -->|Layer 1: keyword filter<br/>and company limit| J[(jobs<br/>filter, limitState, ttl)]
  CW --> CO[(usage<br/>COMPANY#)]
  CW -->|succeeded with candidates| CR2[(crawls<br/>candidates)]
  CR2 -->|stream MODIFY<br/>Pipe filter| RQ[[relevance queue]]
  RQ --> RW[Relevance worker<br/>T08d]
  RW -->|platform| BR[Bedrock<br/>Ministral 3 14B<br/>same Region]
  RW -->|own key| KMS[KMS decrypt] --> PR[OpenAI or Anthropic]
  RW -->|Layer 2: score, hide, re-rank| J
  RW --> CO
  RW -->|tokens| AI[(usage<br/>AI# per month and model)]
  RW -->|one log line per call| LOG[Logs and metrics<br/>daily LLM report]
  U -->|GET /me/jobs<br/>GET /me/companies| JAPI[Jobs API] --> J
  JAPI -->|companies| CO
```

## Before the crawl: choosing the AI

Every crawl carries an `aiSource`: the user's choice for that crawl, or their default (`/me/ai-settings`).

| `aiSource` | Meaning | Checked at submit |
|---|---|---|
| `platform` | Our model: Ministral 3 14B on Amazon Bedrock, in the user's Region ([0010](../decisions/0010-platform-ai-model.md)). Free within an allowance. | 1 run a week, 4 a month, counted in the crawl's transaction (`usage` `AIWEEK#`, `MONTH#`); `429` when used up. |
| `openai`, `anthropic` | The user's own key (T08b2, [0009](../decisions/0009-llm-architecture-and-own-keys.md)), encrypted with the cell's KMS key and bound to that user and provider. The profile and résumé text go to that provider; the consent text says so. | The key exists and is not marked invalid (keys are checked in the background when saved, by one small call that offers a tool as a run does, #984; at most 5 checks a day). A gpt-6 model is asked for no reasoning (`reasoning_effort: none`, #979): OpenAI allows tool calls in Chat Completions only so, and every task answers by one. The page suggests a model for a new key (`RECOMMENDED_MODEL` in the web app). |
| `none` | Keyword filter only; no model call. | Nothing. |

## Layer 1, inside the crawl worker (T08c)

Runs between reading the jobs and saving them (`apps/worker/src/relevance/`). The filter itself is `packages/catalog/src/job-filter.ts`: pure, and also what `search_jobs` judges the shared catalog's jobs with (#619, [MCP flow](mcp.md#searching-the-shared-catalog-608)).

```mermaid
flowchart TD
  A[Jobs read from the board] --> B[Load the user's roles,<br/>search settings, profile, limits]
  B --> C{Keyword filter<br/>per job}
  C -->|title matches a role,<br/>or the headline, or a skill| K[candidate<br/>title_match, headline_match, skill_in_title]
  C -->|no roles set yet| K2[candidate<br/>no_target_roles]
  C -->|evidence against it:<br/>title, seniority, place, workplace,<br/>type, salary, excluded word,<br/>won't sponsor (#417),<br/>not a known sponsor (#615, if asked),<br/>company left out, posted too early,<br/>states no pay (#1036, if asked)| N[not_relevant<br/>hidden, expires in 7 days]
  K --> R[Rank each company's candidates:<br/>AI score if known, role priority,<br/>title names the role, date]
  K2 --> R
  R --> T{Within the company limit?<br/>default 3}
  T -->|yes| S[limitState: counted<br/>shown]
  T -->|no| O[limitState: over_limit<br/>hidden, expires in 7 days]
  S --> D[Read missing descriptions<br/>for the top 50, T08d3]
  O --> D
  N --> D
  D --> SV[(Save to jobs)]
  SV --> F[Finish the crawl with candidates:<br/>the top 50 ranked, if aiSource is not none]
```

**Only employers known to sponsor (#615).** `SEARCH` `sponsorsOnly`, off by default, set on the Profile page (Job preferences, Visa sponsorship) or by an assistant. On, a job is kept only when its text offers sponsorship (reason `sponsor_in_text`) or its employer has a sponsor record (`sponsor_record`: USCIS H-1B approvals, or the UK register). The text wins: one that refuses is hidden whatever the record. Every other job is hidden as `not_known_sponsor`, including one where nothing is known. The filter has only what the crawl read: an employer's record comes with a catalog answer, never with a read of the site itself, and a board whose list carries no descriptions gives no text at this step, so more of those jobs are hidden. A GitHub list's rows say nothing of sponsorship, so picking its companies ignores the setting and each company's own crawl applies it.

**Companies left out, posted within, only stated pay (#1036).** Three `SEARCH` settings, each off unless saved, on the Profile page (Your search, *More filters*, beside the words to leave out) or by an assistant. Turned off there, a setting is removed, not saved as empty. While one is on, Find jobs names it with the other saved filters and says how many jobs it alone left out (`leftOut`), and an empty Matches' *What you are looking for* shows it. They hide jobs at a crawl, a daily pick and a catalog search.

- **`excludeCompanies`** (reason `company_left_out`): a job whose company has one of these names. The name is the listing's, else the one the board's key says (`greenhouse:acme`, Workday's tenant). It is compared without case, accents, punctuation, spaces and legal endings (`employerKey`): "Example Corp" is "example corp." and "Example, Inc.". Not caught: a company that posts under another name ("Example Holdings", a brand, #528), a board's short name that differs from the company's, and a company's own site whose listing names nobody. The `companyKey` that counts a company's 3 jobs is a board, not a name, so it can't be compared with what a person types. A GitHub list never crawls a company left out.
- **`postedWithin`** (`posted_too_early`): the employer's own `postedAt`, never when we first saw the job. Counted in whole UTC days, as many boards give only the day: `day` is today or yesterday, `month` 30 days. A job that states no date is kept, with the reason `posted_not_stated`, as one that states no pay is for a minimum pay. A GitHub list's dates are its own, so picking its companies ignores this setting and the next.
- **`payStatedOnly`** (`no_stated_pay`): only a job that states an amount.

A job the person brought is always kept.

**These three are also judged each time the list is read.** `GET /me/matches` reads `SEARCH` with its other reads and leaves out what the settings leave out now, so a change shows at once and "the last week" is right every day. Nothing is stored: a setting taken off brings those jobs back at the next read.

- **One rule** (`unlisted` in `packages/catalog/src/leave-out.ts`, on the same `leaveOut` the filter uses) for Matches, `GET /me/companies` and the jobs a résumé is tailored for (`tailoringJobs`), so Tailor never picks a job the person can't see.
- **Always listed:** a job applied to, one the person brought, and one with a tailored résumé or a cover letter (`materials`). An assistant's draft the person hasn't chosen yet is in no job's `materials`, so it doesn't keep its job listed. Applications is another read, and is never filtered.
- **Before the cut** to the jobs per company and to 500, so neither comes back short for it.
- **What it says:** `leftOut`, as Find jobs has it, counts the jobs that would be listed and only one filter left out; Jobs for you shows it with a link to the settings. It tells of the person's settings, so only the web app gets it, never an assistant.
- **If the settings can't be read,** every job is listed, and a warning is logged.
- **Not judged at the read:** the words to leave out, level, places, lowest pay and the rest. For those the verdict of the last search stays, and the form says so. A job a search hid by one of the three comes back only when a search reads it again.
- **Known limit:** a job left out at the read keeps its place in the company's ranking until a search or a scoring run ranks that company again, so a company may show fewer than 3 jobs until then. The daily top 3 of a day (`picks=latest`) stays whole.

**A person who needs sponsorship sees known sponsors first (#554).** `GET /me/matches` puts a job known to sponsor before one that says nothing when both have the same AI score (or none), the same role priority and titles that name the role alike (#760); then the date decides. It never passes a better score, and nothing is hidden for lacking a record. What counts is the sponsorship line the page shows that person (`sponsorshipFor` in packages/shared): the posting's own offer, or its employer's record from a country they need it in; an offer in its text doesn't when every place of the job states its country and the person needs sponsorship in none of them. Only the web app's Matches is ordered so: an assistant's grant may not cover the person's right-to-work answers, and the order would tell. It is worked out at each read from what is stored, never saved in the company's `shown`, so a changed answer or a new record counts at once. A company's places are still given by the crawl's own order.

**Workplace.** A job is dropped (`workplace`) when it says its workplace and that is not wanted. One whose places include a remote one ("San Francisco; Remote (US)") counts as remote too, whatever its one field says (#784, `isOpenRemotely`; `search_jobs` reads `remote` the same way): when its `remoteCountries`, or without them that place's country, is one the person looks in. A job that says no workplace is kept.

**Job types (#780).** A job is dropped (`employment_type`) when it says its type and none is wanted. Its type is its employer's field and what its title says beside it (`jobTypes`): an "Intern" typed full time is both, and "PRN" or "per diem" (shifts as needed) is part time, temporary and contract, but not full time. "Intern", "temporary" and "contract" are read only beside another type, so a "Contract Specialist" with no type is kept for everyone. A job that says no type is kept.

**A minimum pay and a job that states none (#615).** Kept, with the reason `pay_not_stated` beside why it matched. It is not ranked below jobs that meet the minimum: the order is the AI score, then the role's priority, then a title that names the role (#760), then the date. A job is hidden (`salary_below`) only when its stated top is below the minimum in the same currency. A top of less than 1,000 a year is not compared (#777): employers write "200 to 330" for thousands, or an hour's pay as a year's.

**Titles that name the role come first (#760).** The filter keeps a job when a role's words are anywhere in its title, so "Data Center Engineer" is kept for a data engineer. Such a job has `wordsOnly` in its verdict, and among jobs with the same AI score (or none) and the same role priority it goes after those whose title names the role: "Data Engineer, Marketing", or "Software Engineer, Data". So it takes a company's place, or one of the 50 sent to AI scoring, only when no job naming the role wants it. Nothing is hidden for it, and a brought job never has it. The daily picks and the first jobs use the same field.

**Words to leave out.** A job whose title has one is dropped (`excluded_word`). A hyphen is read each way it is written (#807): "part-time" also finds "Part Time", and "on-site" "Onsite". Plurals are not added: "contract" does not hide a "Contracts Manager".

**Other names (#794).** A few roles are posted under another name: "DevOps Engineer" and "Site Reliability Engineer", "QA Engineer" and "Software Test Engineer", IT support and help desk roles (`IT_SUPPORT`, #860), which the UK's first and second line support roles find too (#884), titles few employers use, such as "Networking Engineer" (#886), narrower ones, such as "Mobile App Developer" or "AWS Engineer" (#897), embedded and firmware engineers (#872), incident response, developer relations and MLOps roles (#881), "Cybersecurity Engineer" and "Security Engineer", "AI/ML Engineer" and either of its halves (`OTHER_NAMES`). The name of the work is read as who does it: "Data Science", "Software Development" or "UX Design" (#843). British spellings are read as American ones: "Programme Manager" is "Program Manager" (#867). A role that is one of these titles finds the others too, ranked below jobs with its own name (`wordsOnly`). Broader titles ("Platform Engineer") are not added. "Jobs" or "roles" at the end of a saved role is left out when the word before it names a job (#821). A role that ends in a common job word for several people ("Registered Nurses") finds its singular too (`SEVERAL`, #825), and "Database Admin", "Dot Net Developer", "Pentester" and "DevRel" are also read as employers write them (`WRITTEN_AS`, #829).

**Levels (#619).** Read from the title: a level word ("Senior", "Staff", "Lead"), else a grade right after the role's own title. "Software Engineer I" is junior; "II" is junior or mid. III and up say nothing, since companies differ. A title with no level is kept. A level word is read with the words beside it (#767, `levelAt`): "New Grad" and "Early Career" are junior, "Co-op" is an internship, and "Member of Technical Staff", "Staff Accountant" and "Senior Living" say no level. "Staff+" is staff (#792); "Senior+" says no level, since it means more than its word. A role's own leadership word counts beside another level (`ownLevels`): a "Senior Engineering Manager" and an "Engineering Manager II" are kept for a person who asks for manager, and a "Senior Director" for one who asks for director (#804).

**Places (#619).** A place with a city keeps jobs in that city, by any of its names ("New York City", "NYC" and "Brooklyn" are New York; #770, `cityMatch`), and not in a city of the same name when the job's state is known to be another; one with a region and no city, jobs in that region; a country alone, any job there. A region is read by the catalog's country packs, as a code or a name ("WA", "Washington", "Washington state"), on both sides. A job is dropped (`place`) only when every place it names is known to be elsewhere. It is kept when its region is unknown ("United States", "Springfield"), when it is remote and open to that country, and when the settings' region is one no pack knows (US, UK and India have packs). An area saved as a city ("Bay Area", "Greater Seattle", "Dallas-Fort Worth Metroplex") keeps jobs in its cities (#819, `askedPlaces`).

The company limit is a snapshot in `usage` `COMPANY#<companyKey>`: the jobs shown for that company and their rank. A crawl replaces it only if nobody changed it since it was read (a version check), so two crawls cannot both take the same places. A job that closes frees its place.

## Layer 2, the AI scoring run (T08d)

**List runs (#50):** a list's company crawls have no AI of their own (`aiSource: none`); each keeps its share of candidates, and the list run, when its last company crawl ends, hands on the 50 best across them. The run below then starts once, on the list ([crawl flow 3b](crawl.md#3b-a-list-of-roles-50)).

### How the run starts

When the crawl worker marks a crawl `succeeded`, the crawls stream emits a `MODIFY`. A second EventBridge Pipe passes it to the relevance queue only when:

- the status is `succeeded`;
- `aiSource` is not `none`;
- the crawl found at least one relevant job (`jobsRelevant` > 0);
- the crawl has no `relevance` run yet. The worker's first write adds one, so its own writes never start another run.

### What the worker does

```mermaid
sequenceDiagram
  autonumber
  participant Q as relevance queue
  participant W as Relevance worker
  participant DB as DynamoDB
  participant K as KMS
  participant M as Model
  Q->>W: { userId, crawlId }
  W->>DB: Crawl finished over 30 min ago with no run? Skip (stream replay)
  W->>DB: Start the run: crawl.relevance = running (only if absent)
  W->>DB: Load the candidates (BatchGet), keep those still candidate and open
  W->>DB: Load roles, profile, the start of the default résumé
  W->>W: inputsHash per job (job, profile, prompt version)
  Note over W: An unchanged hash reuses the stored score: no model call
  alt platform
    W->>M: Bedrock in this Region
  else own key
    W->>DB: Read the encrypted key (ai-keys)
    W->>K: Decrypt (only with this userId and provider)
    W->>M: OpenAI or Anthropic
  end
  loop batches of 10 jobs, at most 6 task calls
    W->>M: relevance@v3 prompt, jobs j1..j10, roles r1..
    M-->>W: results: id, score, bestRoleId, reasons
    W->>W: Grounding checks: only the IDs sent, once each,<br/>known roles, no reason quoting an ID,<br/>no reason crediting a skill only the job names (#170)
    W->>DB: One transaction: crawl progress, AI# tokens, scores
    W->>W: One metrics log line (no user ID, no text)
  end
  opt jobs the model left out
    W->>M: One follow-up call with just those jobs
  end
  W->>DB: Apply: below 30 is not_relevant (llm_low_score),<br/>the rest re-ranked by score within the company limit
  W->>DB: End the run: status, stats, audit crawl.scored
```

Each task call is its own transaction: the crawl stores `relevance.calls` and `relevance.sent` with the scores and the tokens, so a retried message never sends a job twice, never counts tokens twice, and never goes past 6 task calls.

One delivery scores a crawl at a time. The one that starts the run holds it for 6 minutes (`relevance.leaseUntil`, longer than the worker runs); a duplicate delivery of the same crawl arriving meanwhile skips. A retry after a failed attempt comes after the queue's 30-minute visibility timeout, finds the lease passed, and takes the run over. Each delivery stores its calls, changes the jobs, and ends the run only while it still holds its lease (`relevance.leaseId`, random per delivery); one that finds it lost stops quietly.

## Why a job fits, in lines (#1023)

When one job opens, `GET /me/jobs/{jobId}` also answers `fitLines` (`packages/shared/src/fit-lines.ts`): what the posting says next to what the person saved. Rules only: no AI, nothing stored, and the score is neither read nor changed. The job's pane shows them in its fit box.

- **Skills:** the skills the posting names, sorted into in the profile, not in the profile yet, learning, and not for me. The names come from the catalog's facts of a found job, else from the job's own text (`readItFacts`, in code). They are compared as the match score compares them (`holdsSkill`, `skillKey`). The list can't tell a must-have from a nice-to-have, so it is "skills it names". A count comes with 3 names or more (`MIN_WORD_LIST_SKILLS`).
- **Level:** the catalog's level of a found job, next to the levels the person asked for: those of the role it fits best, else of every role its title matched, else the search's. It is what they want, not what they are.
- **A line needs both sides.** No skill in the profile, no level on the job, or a role that takes any level: that line is left out. A brought job gets no level, since its match may be wrong.
- The person's side is read at the same time as the catalog's. If any of those reads fails, the job is shown without its lines.
- Only the web app's own token gets them: never a list, the extension, or an assistant.
- **On screen** (`apps/web/src/components/jobs/fit-lines.tsx`): the count and the level in one line under the score, and the skills by name under *Why?*. A job with no score shows them without a number. The skills show only until a résumé is scored for the job, and not while the résumés are being read: after that the box says only what that résumé lacks, since the two lists can disagree. The level always shows.
- **The skill question, before tailoring:** until a tailored résumé has a score for the job, the pane asks about the skills not in the profile yet, one at a time. The answers go where they go after tailoring (`POST /me/profile/skills`, `PUT /me/skill-answers`), with no AI. The job is then read again, so its lines follow. Once a résumé is scored, the pane asks about the skills that résumé lacks instead.

## What a job's state can be

```mermaid
stateDiagram-v2
  [*] --> not_relevant: keyword filter finds evidence against it
  [*] --> candidate: keyword filter keeps it
  candidate --> counted: within the company limit
  candidate --> over_limit: the company has 10 better jobs
  counted --> hidden_low_score: AI score below 30
  counted --> counted: AI score 30 or more, re-ranked
  counted --> over_limit: pushed out by higher scores
  over_limit --> counted: a place frees up
  not_relevant --> expired: 7 days, user never acted
  over_limit --> expired: 7 days
  hidden_low_score --> expired: 7 days
  counted --> closed: the board no longer lists it
  closed --> expired: 7 days, user never acted
  counted --> put_aside: the person says Not for me (#1037)
  put_aside --> counted: brought back
  put_aside --> closed: the board no longer lists it
  expired --> [*]: DynamoDB TTL deletes it
```

`GET /me/jobs` shows **counted** jobs by default; `?view=all` shows everything but the jobs put aside. A job the user acted on never expires.

A job **put aside** (#1037, [flow](applications.md#putting-a-job-aside-1037)) keeps its verdict and score, but no list shows it, it takes no place at its company and it is not scored again. It outlives the 7 days while its posting is open, so a later crawl that lists the posting finds the job, mark and all, and never brings it in as new.

`GET /me/companies` (#49) shows the same counted jobs **by company**: it reads the user's `COMPANY#` items, ranks the companies by their best job (the same order the worker ranks a company's jobs: AI score, role priority, newest), pages them (10 at a time, an opaque cursor), and batch-reads that page's job summaries (consistent, no descriptions). Jobs hidden or closed since are left out, and a company left with none gives its place to the next one. At most 3 jobs per company by default (the admin's `companyJobsDefault`, [runbook](../runbooks/crawl-limits.md)); the list applies the user's limit at once, the crawl from each company's next crawl. A crawl that re-ranks between two pages can move a company across the cursor (repeated or missed): the web app drops repeats and reads from the first page again when a crawl ends.

## Safety rules around the model

| Rule | How it is enforced |
|---|---|
| Bounded cost | At most 50 jobs, 6 task calls, and 18 model calls per crawl, across retries. Each call has an output token cap and a 60 s timeout. A job sends 1,500 description characters, its requirements first (#172: most postings open with the company's story, so their requirements start past character 1,500); the résumé its first ~6,000 ([0002](../decisions/0002-llm-loop-and-token-budget.md)). |
| Prompt injection | Job text is untrusted. Code accepts only the job IDs sent, once each, and only the user's real roles. Injection cases are in the eval ([0010](../decisions/0010-platform-ai-model.md)). |
| No silent fallback | A missing or invalid own key ends the run (`key_missing`, `key_invalid`); a key the provider rejects ends it at once (`key_rejected`). It never switches to the platform model. |
| Provider outage | The queue retries; the last attempt ends the run (`model_unavailable`). Unscored jobs keep their keyword verdict. |
| The model answers, but no reply is usable and no job was scored (#550) | The run ends `failed` (`model_unavailable`), not `done` with no scores. |
| Data residency | The platform model runs in the user's Region. Own keys send data to that provider, with consent. |
| Readable reasons (#62) | Reasons name roles by title; a reason quoting an internal ID such as `r1` is dropped and counted. |
| Honest reasons (#170) | A reason that names a skill the job has and the profile and résumé do not ("ML frameworks (e.g., PyTorch, JAX) are directly relevant") is dropped and counted, unless it says the skill is missing (`unbackedNames`). |
| Fit capped by the ATS match (#170) | Once a résumé has been tailored for the job, the API caps the score it shows by the job's ATS match (`fitScore`, `packages/shared/src/fit.ts`): below 10% at 49 (Stretch), below 30% at 69 (Good), with the AI's own score in `relevance.cap`. The stored score, and the hiding of jobs below 30, do not change. |
| Quality gate | Every prompt, schema, or model change runs the eval against a saved baseline; a regression fails the PR. |

## Where everything is stored

Details: [data-model.md](../data-model.md).

| Store | Item or field | What it holds |
|---|---|---|
| `jobs` | `filter` | Keyword verdict, matched roles, reasons, role priority |
| `jobs` | `relevance` | AI score, best role, reasons, model, prompt version, inputs hash, when |
| `jobs` | `limitState`, `ttl` | `counted` or `over_limit`; when a hidden job expires |
| `crawls` | `candidates`, `relevance`, `llm` | The top 50 to score; the run's status, calls, jobs sent, stats; tokens used |
| `usage` | `COMPANY#<company>` | Each company's shown jobs and rank (versioned) |
| `usage` | `AIWEEK#`, `MONTH#` | Crawls that used a free platform run |
| `usage` | `AI#<month>#<source>#<provider>#<model>` | Calls and tokens per month and model (`GET /me/ai-usage`) |
| `ai-keys` | `userId`, `provider` | The encrypted own key and its check status |
| `preferences` | `ROLE#`, `SEARCH`, `AI_SETTINGS` | Target roles, search settings, default AI source |
| SSM | `crawl-limits` | Admin settings: company limit, expiry days, free runs, jobs to score, low-score cut-off |

## How we know it keeps working

- **Every task call** writes one log line: calls, tokens, latency, rejected outputs, grounding rejections, score spread, jobs sent, low scores. Never a user ID or text.
- **Metrics and alarms** (T08b3): totals and per task; alarms on 10 or more rejected outputs, or 5 or more timeouts, in an hour.
- **Queue health check** (T08d1): every 5 minutes; emails when the relevance queue backs up or has dead letters.
- **Daily LLM report** (T08e1, [#65](https://github.com/jobdeputy/jobdeputy-archive/issues/65)): per prompt version and model against limits; emails only when one is crossed.
- **Next** (T08e2, [#66](https://github.com/jobdeputy/jobdeputy-archive/issues/66)): a sample rescored by a second model, a shadow prompt, and gradual rollout of prompt or model changes.

## Numbers

| What | Value |
|---|---|
| Jobs shown per company | 10 (admin and user settings) |
| Hidden below score | 30 |
| Hidden jobs expire after | 7 days |
| Jobs scored per crawl | at most 50, 10 per call |
| Calls per crawl | at most 6 task calls, 18 model calls |
| Free platform runs | 1 a week, 4 a month |
