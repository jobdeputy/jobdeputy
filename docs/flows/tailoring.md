# Flow: a tailored résumé for a company (#51)

One click on **Tailor** for a company makes one version of the user's résumé for that company's top shown jobs (at most 3, and never more than the user's jobs per company), with an ATS match score per job. The model rewrites only the summary, the skills list, and the bullets; code keeps it honest and computes the score. Decision: [0015](../decisions/0015-ats-match-score-and-tailored-resumes.md). Before this: [relevance flow](relevance.md) (which jobs a company shows).

- **Task:** [#51](https://github.com/jobdeputy/jobdeputy/issues/51) (M3 of the apply flow). The screens (PR C) are in the Matches job pane; cover letters (PR D) run the same way, below in [A cover letter for a job](#a-cover-letter-for-a-job-pr-d).
- **Keep it true:** a PR that changes this flow updates this file, like [data-model.md](../data-model.md).

## The big picture

```mermaid
flowchart LR
  U([User]) -->|POST /me/tailorings<br/>companyKey| API[Tailoring API]
  API -->|default résumé, company's<br/>top 3 shown jobs| R[(documents, usage<br/>COMPANY#, jobs)]
  API -->|one transaction: version queued,<br/>free run, company lock, audit| D[(documents<br/>origin generated)]
  D -->|stream INSERT<br/>Pipe: generated, queued| Q[[tailoring queue]]
  Q --> W[Tailoring worker]
  W -->|1. structure once per file| S3[(S3 derived/<br/>structured-eTag.json)]
  W -->|2. keywords once per description| J[(jobs<br/>keywords)]
  W -->|3. tailor: a draft, at most 2 repairs| M[Bedrock Ministral 3 14B<br/>or the user's key]
  W -->|4. render| F[(S3 derived/<br/>resume.json, .pdf, .docx)]
  W -->|ready or failed, scores| D
  W -->|match, materials| J
  W -->|tokens| AI[(usage AI#)]
  U -->|GET /me/tailorings/id| API2[Tailoring API] -->|résumé to preview,<br/>5-minute download links| F
```

## Reading a résumé as it is uploaded (#479)

An uploaded résumé is read once as soon as it is ready, so the set-up can show what it says before any Tailor click. The set-up's roles screen offers its recent job titles and sets the level from it (#547, `apps/web/src/lib/suggested-roles.ts`); read after that screen opened, the titles are added after the examples. It is the same structured copy as step 1 above, cached per file version: tailoring then finds it and makes no call.

On a dev or PR stack (where the test stub is allowed), a test account (`@example.com`) without the stub key isn't read at all, so test runs never pay for the platform model; one with the stub key reads with the stub. Prod reads every upload.

```mermaid
sequenceDiagram
  participant DW as Document worker
  participant DB as documents
  participant P as Pipe (MODIFY, ready, uploaded, no structured)
  participant Q as résumé-reading queue
  participant W as Tailoring worker (readResume)
  participant M as Bedrock (platform model)
  participant S3 as S3 derived/
  participant API as Documents API
  DW->>DB: status ready (text extracted)
  DB-->>P: stream
  P->>Q: {userId, documentId}
  Q->>W: message
  W->>DB: get the résumé (skip if not ready, generated, or already read)
  W->>M: structure-resume (one call, never retried)
  W->>S3: structured-<eTag>.json
  W->>DB: documents.structured (only for this ETag)
  Note over API: GET /me/profile/suggestions
  API->>DB: newest uploaded résumé (the default first)
  API->>S3: its structured copy
  API-->>API: reading | ready (profile, experience, education, documentId, savedAt) | none
```

- One model call at most per message; a failure is logged, not thrown, so the queue never calls again. The set-up then asks for what it needs, and tailoring structures the file later as before.
- `reading` while the file is scanned, and for 3 minutes after it is ready without a copy; then `none`.

## Asking for a version

```mermaid
sequenceDiagram
  actor U as User
  participant A as Tailoring API
  participant DB as DynamoDB
  U->>A: POST /me/tailorings {companyKey, aiSource?}
  A->>DB: AI setting (preferences), key status (ai-keys)
  Note over A: aiSource none → 422 model_needed; a key missing or invalid → 422 ai-key-not-usable
  A->>DB: uploaded documents (Query)
  Note over A: no ready default with text → 422 no_resume
  A->>DB: usage COMPANY#companyKey (shown jobs), preferences SEARCH (#1036: what the person leaves out now), jobs (BatchGet)
  Note over A: ranked, open and shown, top 3 (or the user's jobs per company); none → 422 no_jobs
  A->>DB: TransactWrite: version queued + audit + MONTH# tailoringRunIds (platform, < 10) or tailoringOwnRunIds (own key, < 300) + TAILOR# lock
  alt month full
    A-->>U: 429 tailoring_allowance, or own_key_limit for an own-key run (retry-after: next month)
  else a run for this company in progress
    A-->>U: 409 tailoring_busy
  else
    A-->>U: 202 {tailoring: queued}
  end
```

## The run, inside the worker

```mermaid
sequenceDiagram
  participant Q as Queue
  participant W as Tailoring worker
  participant DB as DynamoDB
  participant S3
  participant M as Model
  Q->>W: {userId, documentId}
  W->>DB: claim (queued/processing → processing, attempts + 1)
  Note over W: ended → skip · asked over 60 min ago → failed stopped · a kept draft → render it (no model call) · an edit (#124) → score it against the jobs' cached keywords, keep it, render it (no model call) · 5 calls used → failed stopped
  W->>DB: base résumé, jobs, key (KMS for an own key), profile, own words (#1267)
  alt no cached structure for this file (ETag) and prompt
    W->>S3: text.txt
    W->>M: structure-resume (first 10,000 characters)
    W->>DB: store the call (tokens) before anything else
    Note over W: grounded in the text; no entries left → failed resume_unreadable
    W->>S3: structured-<eTag>.json
    W->>DB: documents.structured (only for this ETag)
  end
  alt a job without cached keywords for its description
    W->>M: job-keywords (the missing jobs, one call)
    W->>DB: store the call; jobs.keywords
  end
  loop at most 3 tailoring calls
    W->>M: tailor-resume (draft, then repairs naming what failed)
    W->>DB: store the call
    Note over W: honesty checks and scores in code; stop when nothing is left to fix
  end
  alt no draft came back
    W->>DB: failed model_unavailable
  else only dishonest drafts
    W->>DB: failed no_honest_draft
  else
    W->>DB: the kept draft, its scores and company (tailoring.drafted; once per run)
    W->>S3: resume.json, resume.pdf, resume.docx
    W->>DB: jobs.match, jobs.materials (idempotent, before the end)
    W->>DB: ready (scores, ok or partial) + lock freed + audit
    W->>DB: versions past 10 for the company: each claimed (pruningAt, only if not applied with), its files removed, then deleted (#125: never one applied with)
  end
```

- **Calls:** at most 5 task calls a run (structure 1, keywords 1, tailoring 3), counted on the version (`tailoring.calls`) across retries. Each call is stored with its tokens before the next starts; a duplicate delivery cannot store one twice (the count's condition).
- **Retries:** an error goes back to the queue, which tries again 1, then 2 minutes later (not after its visibility timeout). Finished calls are cached (structure, keywords, the kept draft) or counted, and tailoring ends with its best honest draft rather than throwing after its first call, so a retry never repeats a finished call. The last attempt ends the run `failed` whatever went wrong, so it never stays in progress; a rejected own key fails it at once (`key_rejected`). A model that hangs is stopped at the call's own timeout and ends the run (`model_unavailable`), with no retry. When the model fills in the fields but no reply is usable (invalid, broken or cut off), the run ends `resume_unreadable`, and the task's log line names the fields that made the replies invalid (`rejectedFields`, never their contents) (#550).
- **The free allowance:** 10 platform runs a month, counted when asked; given back when no model call was made (no résumé, no jobs, no key). Own-key runs are not counted.
- A structured copy made for a résumé replaced or deleted meanwhile is deleted (only that file version's copy).
- Another delivery of the same message never ends a run: when it loses the race to store a call, its message is kept for a retry (which then finds the run moved on or ended); a second draft is refused, and that delivery stops.
- The jobs are linked before the version ends (a failure there is retried); once it is ready, pruning old versions is best effort (logged).
- A new structured copy, once recorded, deletes the copy of the earlier upload.

## What a version's state can be

| `status` | Meaning | Shown as |
|---|---|---|
| `queued` | Asked for; the worker has not started | in progress |
| `processing` | The worker is running it (or waiting to try again) | in progress (after 60 minutes: failed, `stopped`) |
| `ready` | Files made; `result` `ok` (every job at 80%) or `partial` | the score per job, preview, downloads |
| `failed` | `error`: `no_resume`, `resume_unreadable`, `no_jobs`, `key_missing`, `key_invalid`, `key_rejected`, `model_unavailable`, `no_honest_draft`, or `stopped` | the message (`TAILORING_ERRORS`) |

## Where everything is stored

| What | Where |
|---|---|
| A version | `documents` item, `origin: generated` (never listed, counted, or the default with uploads) |
| A base résumé's structured copy | `documents.structured` on the upload, JSON at `derived/users/<userId>/documents/<id>/structured-<eTag>.json` |
| A version's files | `derived/users/<userId>/documents/<id>/resume.{json,pdf,docx}` |
| A job's keywords and score | `jobs.keywords`, `jobs.match`, `jobs.materials` |
| The free and own-key runs, the company lock | `usage` `MONTH#` `tailoringRunIds`, `tailoringOwnRunIds`, `TAILOR#<companyKey>` |
| Tokens | `usage` `AI#<month>#…` (`structure-resume`, `job-keywords`, `tailor-resume`, `cover-letter`) |
| A cover letter (PR D) | `documents` item, `kind: cover_letter`; files `derived/users/<userId>/documents/<id>/letter.{json,pdf,docx}`; `jobs.materials.coverLetterDocumentId`; lock `usage` `LETTER#<jobId>` |

Account deletion erases all of it (the `documents`, `jobs`, and `usage` tables, and the `derived/users/<userId>/` prefix). Deleting an uploaded résumé deletes its structured copy; versions made from it stay until their company's limit.

## A cover letter for a job (PR D)

**Write cover letter** in the job pane makes one letter for that job (plan agreed on #51, 2026-11-27). It is the same kind of run: a `documents` item (`origin: generated`, `kind: cover_letter`) inserted `queued` starts the same Pipe, queue, and worker, which branches on `kind`. It counts in the same free runs (1 letter = 1 run), and locks the job (`LETTER#<jobId>`), not the company, so it can run beside the company's résumé.

```mermaid
sequenceDiagram
  actor U as User
  participant A as Tailoring API
  participant DB as DynamoDB
  participant W as Tailoring worker
  participant S3
  participant M as Model
  U->>A: POST /me/cover-letters {jobId, aiSource?}
  A->>DB: the job (open and shown, else 404 / 422 no_jobs), AI setting, default résumé
  A->>DB: the company's versions: the newest ready one made from the default's file as it is now → resumeDocumentId
  A->>DB: TransactWrite: letter queued + audit + MONTH# tailoringRunIds or tailoringOwnRunIds + LETTER#jobId lock
  A-->>U: 202 {coverLetter: queued} (or 429 tailoring_allowance, own_key_limit / 409 cover_letter_busy / 422 model_needed, ai-key-not-usable, no_jobs …)
  Note over DB,W: documents stream → Pipe → queue (as a résumé)
  W->>DB: claim; a kept letter → render it (no model call)
  alt resumeDocumentId still ready
    W->>S3: its resume.json
  else
    W->>M: structure-resume (only when the base has no cached copy)
  end
  W->>M: job-keywords (only when not cached for the description)
  loop at most 3 letter calls
    W->>M: cover-letter (the body's paragraphs; repairs name what failed)
    Note over W: honesty checks in code (letter-checks.ts); ends at the first honest letter
  end
  W->>DB: the kept letter (tailoring.draftLetter; once per run)
  W->>S3: letter.json, letter.pdf, letter.docx (greeting, sign-off, and header added by code)
  W->>DB: ready + lock freed (expires in a day) + audit, then jobs.materials.coverLetterDocumentId (only if this delivery ended it)
  W->>DB: letters past 3 for the job deleted (and their files)
  U->>A: GET /me/cover-letters/{id}
  A-->>U: the letter, its text to copy, 5-minute PDF and DOCX links
  Note over U: #188: Matches follows the letter too (LetterWatcher), even once the pane closes
  U->>A: GET /me/matches (once it ends ready; again until the row names it, 3 reads, 2 s apart)
  A-->>U: the job's materials.coverLetterDocumentId: "Cover letter ready" in its row
```

- **Calls:** at most 5, as tailoring (structure 1, keywords 1, letter 3). Written from a tailored résumé, a letter usually makes 1 (the keywords were cached by the résumé run).
- **Which résumé:** the company's newest **ready** tailored résumé made from today's default **as its file is now** (`tailoring.baseETag` equal to the upload's `eTag`: a re-upload keeps the document's ID), chosen when asked and checked again in the worker; otherwise the base. `from` (`tailored` or `base`) says which.
- **The letter file:** the name and contact line from that résumé, "Dear Hiring Manager,", the body, "Sincerely,", the name (`letterBlocks`, shared with the preview). No date: the worker cannot know the user's day, and the DOCX can be edited. Copy gives the same text without the header (`letterText`).
- **Failures** use tailoring's codes, worded for a letter (`COVER_LETTER_ERRORS`): a closed or since-hidden job is `no_jobs`; only dishonest drafts, `no_honest_draft`; a job with no company name, `no_company` (the API refuses it first: a letter never names a company by its key). A board that gives no name (Ashby, Lever) is named from the checked list in `packages/shared/src/board-name.ts` (#1175), never by a name made from its address.
- **The lock** `LETTER#<jobId>` expires a day after its run ends (DynamoDB TTL: one per job would pile up; not a delete, so the worker keeps no DeleteItem); taking it again removes the expiry. A company's `TAILOR#` item stays, its run fields removed.
- **Which jobs:** any job open and shown (not hidden by the filter or the company limit), with a title and a company name; unlike a résumé, not only the company's top shown jobs (a button on every job, as agreed).
- **Known cost:** a letter and its company's résumé run may start together on a new upload, before either has cached the structured copy; both then structure it (one extra call, the same result, each within its own 5). Rare, so not worth a wait between them.

### An assistant's letter draft (#273)

An assistant can write a job's cover letter itself (`save_letter_draft`, [MCP flow](mcp.md#a-cover-letter-draft-from-an-assistant-273)), from what `get_tailoring_packet` gives it when asked with the job's `jobId` (that job alone, with its posting's text and cached keywords, the default résumé's structured copy and `guidelines.letter`). `saveLetterDraft` (`apps/api/src/letter-drafts.ts`) takes the job, the packet's `savedAt`, the body's `paragraphs` and, optionally, the tailored résumé it was written from (`resumeDocumentId`). Before anything is written:

- the job is checked as `POST /me/cover-letters` checks it (the caller's, open and shown, with a title and a company name), the default résumé's current structured copy must be the packet's (`savedAt`, else 409 `structured_changed`), and a `resumeDocumentId` must be a ready résumé of this company that the person asked for (never an assistant's draft: `isAgentDraft`), made from that default (`madeFromCurrentBase`), else 422 `invalid_resume`.
- the header is made as the worker makes ours: the résumé's contact details, the company's name and the job's title within the letter's limits. The body is cleaned as ours is (`plainLetter`: no Markdown, and no greeting or sign-off, which the file adds), then goes through the automatic checks our own letters pass (`checkLetter`, now in `packages/shared/src/letter-checks.ts`: length, numbers and words of scale, links, names, the job's keywords, qualities the résumé doesn't state, placeholders, the company named) against the structured copy, the confirmed skills (only with `profile:read`) and the job's keywords as the packet gives them (`draftKeywords`, [below](#keywords-when-no-ai-run-has-read-the-job-611)). Any issue is 422 `draft_issues` with each message, and nothing is saved. The checks don't prove the letter true: the person's review is the safeguard.

A passing letter becomes a letter version through the letter's request transaction: `kind: cover_letter`, the job's `LETTER#<jobId>` lock (409 `cover_letter_busy`), the letter as `tailoring.draftLetter` (with `from`: `tailored` when `resumeDocumentId` is given, else `base`), `tailoring.agent = {grantId, platform}`, and no `aiSource` or `platformRun`. It is not a free run: the grant's `drafts` day count (with its guard) and its own prune window bound it. The audit entry is `cover_letter.agent_draft` ("Cover letter for Backend Engineer at Acme drafted by Claude"). The worker renders the letter as written (`isAgentDraft`: no model call, no keywords, no structuring) and ends it ready ("Drafted cover letter ready"); a job closed or hidden since is `no_jobs`, and a letter that no longer reads ends `stopped`.

**A letter draft is the person's to review, never the job's letter on its own:**

- the worker never sets `jobs.materials.coverLetterDocumentId` for it, so Matches, `application_packet`, `record_application` and the extension's apply never take it as the job's letter.
- `GET /me/cover-letters?jobId=` leaves drafts out unless asked for (`drafts=include`): the cover-letter section, the extension's filler and the sent-with sheet read the newest ready letter there as the person's. `GET /me/cover-letters/{documentId}` (and the MCP tool `get_cover_letter`) reads a draft as any letter, marked `draftedBy`.
- pruning keeps the newest `COVER_LETTER_AGENT_DRAFTS_KEPT` (3) drafts per job, pruned only when a draft ends; drafts never count in, or push out, the person's own `COVER_LETTER_VERSIONS_KEPT` (3).
- the person may use it in the job pane ([Using an assistant's draft](#using-an-assistants-draft-287)): then it is the job's letter.

```mermaid
sequenceDiagram
  participant A as Assistant (MCP)
  participant M as MCP Lambda
  participant D as DynamoDB
  participant W as Tailoring worker
  A->>M: get_tailoring_packet (companyKey, jobId)
  M-->>A: that job, structured résumé + savedAt, rules (guidelines.letter)
  A->>M: save_letter_draft (jobId, savedAt, paragraphs, resumeDocumentId?)
  M->>D: read the job, default résumé, its tailored version, profile skills
  M->>M: automatic checks, checkLetter (refused with issues: nothing written)
  M->>D: TransactWrite: letter (queued, tailoring.agent, draftLetter, no aiSource), audit, MONTH# (no count), LETTER# lock, GRANT#…#DRAFTS#, grant guard
  M-->>A: {documentId, status: queued}
  D-->>W: documents stream → Pipe → SQS
  W->>W: render the letter as written (no model): letter.json, PDF, DOCX
  Note over W: the job's materials untouched; drafts pruned among drafts (3)
  A->>M: get_cover_letter (documentId) until ready
```

## AI-drafted answers to a form's questions (#160)

**Draft N answers with AI** in the extension's panel drafts a Greenhouse form's open questions (decided on #160, 2026-11-28: on a click, into the fields and marked, both tiers). It is the same kind of run: a `documents` item (`origin: generated`, `kind: answers`) inserted `queued` starts the same Pipe, queue, and worker, which branches on `kind`. One click is **one free AI run** (`AIWEEK#` and `MONTH#` `platformRunIds`, the crawls' allowance, tiered), not a tailoring run; a run on the person's own key counts nothing. It locks the job (`ANSWERS#<jobId>`).

```mermaid
sequenceDiagram
  actor U as User
  participant X as Extension
  participant A as Tailoring API
  participant DB as DynamoDB
  participant W as Tailoring worker
  participant M as Model
  U->>X: Draft N answers with AI
  X->>A: POST /me/answer-drafts {jobId, posting (as the page shows it), questions, aiSource?}
  A->>DB: AI setting, default résumé, the job (in the list: open and shown?)
  A->>DB: a listed job's company versions: the newest ready one made from the default → resumeDocumentId
  A->>DB: TransactWrite: run queued (questions, the page's posting) + audit + ANSWERS#jobId lock + DAY# answerDrafts + AIWEEK# and MONTH# platformRunIds (platform only)
  A-->>X: 202 {answerDrafts: queued} (or 429 ai_runs or answer_drafts_daily, with Retry-After / 409 answers_busy / 422 no_resume, model_needed, ai-key-not-usable)
  Note over DB,W: documents stream → Pipe → queue (as a résumé)
  W->>DB: claim; the job from the list (open and shown), else the stored posting
  alt resumeDocumentId still ready
    W->>W: its resume.json (S3)
  else
    W->>M: structure-resume (only when the base has no cached copy)
  end
  W->>M: job-keywords (a listed job, only when not cached; a posting has none)
  loop at most 3 drafting calls
    W->>M: answer-drafts (every question once, then repairs of the failing ones)
    Note over W: checks in code (claimIssues, greeting, length); a "why" left blank is asked again
  end
  W->>DB: ready with answers (each ID → draft or null) + lock freed (expires in a day) + audit
  X->>A: GET /me/answer-drafts/{id} (polls until ready)
  A-->>X: the drafts; the extension fills each field, outlined, for the person to check
```

- **Calls:** at most 5, as tailoring (structure 1, keywords 1, drafts 3). A retry after the drafts' calls starts over within what is left (the calls are counted per run, never per delivery).
- **Which job:** a job in the person's list (open and shown) with a description uses what JobDeputy holds: its title, description, and keywords. Any other Greenhouse posting, or a listed job without its description yet, uses the page's own description, kept on the run (`posting`, as much as the task reads), without keywords: the honesty checks then refuse only what the résumé cannot show.
- **Limits:** a platform run is one free AI run of the week and the month (tiered); every run, whatever its source, counts in the day's 50 (`DAY#` `answerDrafts`), so no key can flood the shared tailoring queue.
- **Which résumé:** as a letter's: the company's newest ready tailored version made from today's default, else the base.
- **What comes back:** each question's checked draft, or null (no honest answer, a dropped question, or past the 6 one run drafts). `result` is `ok` when every question was settled (a checked draft, or the model's honest null) and `partial` when one ran out of tries or was never drafted, so `ok` does not mean every field has a draft. The answers are kept on the run before it ends (`saveAnswers`), so a retry ends it without a model call; the page's posting text is dropped when it ends, and the run itself is deleted a month on (DynamoDB TTL). Nothing is saved to the person's own answers: the extension's "Save N new answers" (#119) does that only after they submit.
- **Failures** use tailoring's codes, worded for answers (`ANSWER_DRAFT_ERRORS`); every answer null is `no_honest_draft`. A run that made no model call gives its free AI run back to the week and month it was counted in (`aiRun`). A run whose answers were kept ends ready with them, even when its last attempt fails after.

## In the app (PR C)

The **Matches** job pane starts with where the job stands and one next step (#854, [the applications flow](applications.md#where-a-job-stands-and-its-one-next-step-854)): **Get my application ready** starts the tailoring, then **Review your résumé** opens its Preview. **Your résumé for {company}**, closed under its name further down, has the rest (plan agreed on #51, 2026-11-26).

```mermaid
sequenceDiagram
  actor U as User
  participant P as Job pane
  participant M as Matches
  participant A as API
  P->>A: GET /me/tailorings?companyKey (versions, free runs left)
  U->>P: Get my application ready (or Tailor résumé, Re-tailor in the section)
  P->>A: POST /me/tailorings {companyKey}
  A-->>P: 202 queued (or 429 / 409 / 422: said, with a link to fix)
  loop every 5 s while the newest version is queued or processing
    P->>A: GET /me/tailorings?companyKey
  end
  Note over P: ready: this job's score (tailored, base), 80% line, missing keywords (and read out)
  Note over M: follows the run too (RunWatcher), even once the pane closes
  M->>A: GET /me/matches (read again when it ends: the Résumé covers column)
  U->>P: I have this (a keyword the résumé doesn't show)
  P->>A: POST /me/profile/skills {skill}
  Note over A: added at the profile version read (3 tries); 409 profile-needed, 422 skills-full
  U->>P: Re-tailor (the next run reads the skill as evidence)
  U->>P: Preview
  P->>A: GET /me/tailorings/{id} (the résumé, laid out as its files, in a dialog)
  U->>P: Download PDF / DOCX
  P->>A: GET /me/tailorings/{id} (fresh 5-minute links)
  A-->>P: downloads → the browser saves the file
```

- The score shown is the **newest ready** version's, for this job; while a new run works, it stays. A version made before this job showed says so and offers Re-tailor.
- **#121 slice 3:** the score sits at the top of the pane under the job's fit (#847: one headline, "Fit: strong", with its number under it), as one sentence: "Your résumé covers 86% of what this job asks for" (nothing until the company is tailored, #854: the next step says how to get one). The résumé card below holds its actions in one row: **Preview**, a **Download** menu (PDF, DOCX), and **⋯** (Edit, Re-tailor). The keywords still missing are under **Why?**, beside the fit, with "N skills to check" on its line (#854): the skills the résumé doesn't back are asked one at a time ("This job asks for Kafka. Do you have it?", 1 of 4), or all with See all; the answers and their requests are the same. **Slice 4:** the cover letter is one line ("Optional. Not written yet." and Write) until a letter is written; the free runs left (shared by résumés and letters) are said once, at the pane's foot.
- `GET /me/matches` gives each job `match` (`score`, `base`, `resumeDocumentId`) only when made by today's `MATCH_SCORE_VERSION`.
- Below 80% applying is still allowed (decision 0015); Apply on the employer’s site is unchanged.
- **Preview** (PR C2) opens a wide dialog: `GET /me/tailorings/{id}` once, its `resume` laid out from `resumeBlocks` (the PDF and DOCX's own blocks), with the downloads under it.

## Numbers

| | |
|---|---|
| Jobs per version | 3 (the company's top shown; fewer when the user shows fewer per company) |
| Task calls per run | at most 5 |
| Résumé text sent to structure | 10,000 characters |
| Versions kept per company | 10, plus every version applied with (#125) |
| Letters kept per job (PR D) | 3, plus any applied with (#125) |
| Runs with the person's own AI key (#212; résumés and letters together) | 300 a month (`TAILORING_OWN_KEY_RUNS_PER_MONTH`); one that made no model call is given back |
| Platform runs (own-key runs are not counted here; résumés and letters together) | 10 a month, premium 100 (#74); the admin sets both (`platformTailoringsPerMonth`, [runbook](../runbooks/crawl-limits.md)) |
| Worker timeout (one attempt's total limit, #550) | 8 minutes: the three calls every run needs and one repair at their own timeouts (120, 90, 120 and 120 seconds), and rendering; a second repair runs only in the time left; retries after 1 and 2 minutes; a run is stale after 60 |
| Match threshold | 80% (below: `partial`, still usable) |

## Editing a tailored résumé (#124)

`POST /me/tailorings/{documentId}/edits {resume}` takes a ready version and the user's own edit of it, a whole `StructuredResume`. It creates a **new version** through the same request transaction as a Tailor click: the company's lock and the audit entry `tailoring.edited`, but `platformRun: false`, so it is never counted. The new version starts with `tailoring.edit = {fromDocumentId}`, the edited résumé as `draftResume`, and the base's `baseETag`. The documents stream starts the worker as for any version. The worker (`tailoring/edit.ts`):

- scores the résumé against each job's **cached** keywords (`scoreEdited`, no model call).
- keeps it as the draft (`promptVersion: user-edit`) and renders it (a retry takes the kept-draft path). It becomes the jobs' current version (materials), like any run.

The edited text is the user's own, so there is no honesty check. An edit is a version like any other: the newest 10 per company are kept (plus any applied with), so an older version, the one edited from included, can be pruned after enough newer ones. Edits are never free runs, but they have their own cap: `TAILORING_EDITS_PER_MONTH` (100, `MONTH#` `tailoringEditIds`, 429 `edit_limit`). Every open job uses the edit (its match and materials, written before the run ends). A job whose keywords are not cached gets no score for it. The base score is the base résumé's, against the same keywords, from the version's own base file's cached structured copy (none without it), and that copy (else the edit) splits the missing keywords. With no open job left, the edit is rendered unscored, never lost. The view marks an edit with `editedFrom`, and its audit entry says "Edited résumé ready".

## An assistant's draft (#273)

An assistant can write the tailored résumé itself (`save_drafts`, [MCP flow](mcp.md#a-résumé-draft-from-an-assistant-273)), from what `get_tailoring_packet` gives it. `saveResumeDraft` (`apps/api/src/tailoring-drafts.ts`) takes the draft's parts (`TailoredParts`: summary, skills, bullets by entry ID) and the packet's `savedAt`, and, before anything is written:

- reads the default résumé's current structured copy and the company's jobs as the packet did (`tailoringJobs`); a copy other than the one with that `savedAt` (an edit, an upload, another default) is 409 `structured_changed`.
- cleans the parts as our runs do (`plainParts`), then runs the automatic checks our runs pass (`checkTailored`, now in `packages/shared/src/resume-checks.ts`: entries, numbers, links, skills and the jobs' keywords) against that copy, the profile's confirmed skills (only with `profile:read`) and the jobs' keywords as the packet gives them (`draftKeywords`, [below](#keywords-when-no-ai-run-has-read-the-job-611)). Any issue is 422 `draft_issues` with each issue's message, and nothing is saved. The checks don't prove the draft true: the person's review is the safeguard.

A passing draft becomes a version through the edit path's request transaction: `assembleResume(base, parts)` as `draftResume`, `tailoring.agent = {grantId, platform}`, the base's `baseETag` and `baseAt`, and no `aiSource` or `platformRun` (read as `none` and false). It is neither a free run nor one of the person's monthly edits: the grant's `drafts` day count (with its guard) and its own prune window bound it. The audit entry is `tailoring.agent_draft` ("Résumé for Acme drafted by Claude"). The worker treats it as an edit (`isWrittenDraft`), but scores it against the same keywords as its checks (`draftKeywords`: the cached AI ones, else the word list's), each score with its `keywordSource`; `promptVersion: agent-draft`, rendered, "Drafted résumé ready". A version without `aiSource` never gets a model (`runModel`): whatever else it carries, it ends `stopped`.

**A draft is the person's to review, never their résumé on its own** (`isAgentDraft`), until they use it (#287, below):

- its scores stay on the version (its view, `get_tailoring`); the jobs' `match` and `materials.resumeDocumentId` (the current version that Matches shows and applying hands out) are never set by it.
- a cover letter or answer drafts are never written from it (they take the newest ready version that isn't a draft).
- `GET /me/tailorings?companyKey=` leaves drafts out unless asked for (`drafts=include`): every client of the app's own (the extension's filler, the Matches pane, the sent-with sheet, the cover-letter section) reads the newest ready version there as the person's résumé, so it never sees an unreviewed draft. The MCP tools ask for them (`list_tailorings`); `GET /me/tailorings/{documentId}` reads a draft as any version. The allowance numbers are the same either way.
- `GET /me/tailorings?waiting=review` (#889, with no company) lists what waits for the person's review across companies, for Today's *For you to review*: every ready assistant's draft they haven't chosen, and per company the newest of their own ready résumés when they haven't taken it further (not their edit, not edited, approved or applied with). Newest first, at most 20, with `total` counting them all. It reads the same one query of the person's own documents as a company's list (`TailoringRepository.list` without a company): no scan, no new data. A version being made, failed or stopped is never listed, and a draft drops out once the person chooses *Use this draft*.
- `GET /me/tailorings?latest=company` (#1267, with no company) lists the résumé each company has now, for the Résumés page's table: its newest ready version that isn't an unused draft, applied with or not. Newest first, at most 500, with `total` counting them all, from the same one query. The page shows a company here only until it has an application with a tailored résumé; from then on that row, with its jobs, stands for it.
- pruning keeps the newest `TAILORING_AGENT_DRAFTS_KEPT` (5) drafts per company, pruned only when a draft ends; drafts never count in, or push out, the person's own `TAILORING_VERSIONS_KEPT` (10).

The view marks it with `draftedBy` (the platform). The API allows editing a draft like any version (`POST /me/tailorings/{documentId}/edits`: the edit is the person's, and becomes the jobs' current version). The person sees the draft in the job pane and may use it ([below](#using-an-assistants-draft-287)); until they do, JobDeputy doesn't use it for applying.

```mermaid
sequenceDiagram
  participant A as Assistant (MCP)
  participant M as MCP Lambda
  participant D as DynamoDB
  participant W as Tailoring worker
  A->>M: get_tailoring_packet (companyKey)
  M-->>A: jobs (keywords + keywordSource), structured résumé + savedAt, rules
  A->>M: save_drafts (companyKey, savedAt, parts)
  M->>D: read default résumé, jobs, profile skills
  M->>M: automatic checks, checkTailored (refused with issues: nothing written)
  M->>D: TransactWrite: version (queued, tailoring.agent, no aiSource), audit, MONTH# (no count), TAILOR# lock, GRANT#…#DRAFTS#, grant guard
  M-->>A: {documentId, status: queued}
  D-->>W: documents stream → Pipe → SQS
  W->>W: score with cached AI keywords, else the IT word list's (no model), render PDF + DOCX
  Note over W: scores on the version only: jobs' match and materials untouched; drafts pruned among drafts (5)
  A->>M: get_tailoring (documentId) until ready
```

### Keywords when no AI run has read the job (#611)

A job's keywords are cached (`jobs.keywords`) only by the AI tailoring run, with the person's own key or a free run. Without one, an assistant's draft would get no keywords, no score and no missing list. So `get_tailoring_packet`, `save_drafts`' and `save_letter_draft`'s checks, and the worker's score of an assistant's draft all take a job's keywords from `draftKeywords` (`packages/catalog/src/skill-keywords.ts`), in code, with no model call:

1. the job's current AI keywords (`cachedKeywords`), source `ai`;
2. else the skills the catalog's IT word list finds in the description (`readItFacts`), kept only where the score code finds the same name (`groundKeywords`), as hard skills with `required: false` (the list can't tell a must-have from a nice-to-have; every keyword then weighs the same, so the score is the same either way), source `word_list`;
3. else none, when the list finds fewer than `MIN_WORD_LIST_SKILLS` (3): one or two skills would move the score by 50 points each.

The word list's keywords are never written to `jobs.keywords` (that field means the current prompt read the description). A score from them covers skills only (no titles, degrees, certifications or soft skills), so it is said as such everywhere: the packet's `keywordSource` and `guidelines.keywords`, each stored score's `keywordSource` (`tailoring.scores`, shown by `get_tailoring` and the app), and the app's **Skills match** box and draft card, which never hold it to the 80% line. It never makes a draft `ok`, and it never becomes a job's `match`: using such a draft (`POST /me/drafts/{id}/use`) gives its jobs no score (`jobScore`), so the job's fit is never capped by it and auto-apply never reads it. A person's own edit (#124) stays on the AI keywords alone, since its scores become the jobs' match.

### Editing the base résumé (#124)

`GET /me/documents/{documentId}/structured` reads an upload's structured copy, which is made on its first Tailor. `PUT` saves the user's own edit of it. Each save's JSON goes to a key of its own, `structured-<eTag>-edited-<id>.json`, which neither the worker nor another save writes. `documents.structured` then points at that key with `edited: true`, `promptVersion: user-edit`, coverage 1 and the save's time. That happens only while the upload is ready, still the same file (its ETag), and still has the copy the edit was made over: GET returns the copy's `savedAt`, PUT sends it back, so a save made since (another tab) is a 409 `structured_changed` and this save's own file is removed (also when the save fails). The audit entry `document.structured_edited` is in the same transaction, and the copy it replaces is deleted. Later tailoring reads the edited copy for that file whatever the structuring prompt's version. It is never made again over the user's words while it may still be read: a passing failure is thrown, so the queue tries again, and the worker's own save of a copy is refused over an edit of the same file. An edit gone for good (no file: `NoSuchKey`, or 403 `AccessDenied`, since the worker can't list the bucket; or not JSON, or no longer a résumé this code reads) is replaced by a new structure, and so is an earlier upload's edit. A version (and a cover letter's choice of one) counts as made from the current base only if the base content it came from was read after the last edit (`madeFromCurrentBase`, by `tailoring.baseAt`: the time of the structured copy the draft was made from, which an edited version takes from its source). A new upload (another ETag) is structured afresh. There's no copy until the first Tailor: until then it's a 409 `not_structured`. The uploaded file itself is unchanged, and its download is still the original.

The person can change the contact details and links, the summary, the skills, and everything the copy holds of each job (title, employer, place, dates, points), school (name, degree, field, dates, details), certification (name, issuer, date) and project (name, link, points), and can add or remove any of them (#1039, #1022). A job needs its title and employer, and a school, a certification and a project their name, as the schema does: the form says so and sends nothing without them. A job added goes above the first one that started before it, or last when its start can't be read; anything else added goes last. The headline has no field. The PUT takes the whole résumé, so the rest goes back as it was read. Where the facts go from there:

- **Contact details and links** go as they are into the header (and the name into the file name) of every tailored résumé made afterwards, of a cover letter made from the base, into what `get_tailoring_packet` gives an assistant, and into the set-up's profile suggestions while the set-up isn't finished. The tailoring model never reads them, and `checkTailored` never takes them as proof.
- **A job's dates** go into those résumés too, and into the text the model reads for a résumé, a letter and drafted answers. `checkTailored` (and `checkLetter`, for a letter) allows a draft the numbers the base holds, dates included, so a year the person typed may then be written in a summary or a point. Dates prove no skill.
- **A practice interview:** `get_interview_packet` (#157) gives an assistant the same structured résumé, so an edit made here reaches it too.
- **Versions already made** keep the details and dates they were made with. They are not checked again, and count as made from an earlier base, as after any edit.
- **Job titles, degrees (with their field and details), certification names and project names count as proof of a skill**, by the maintainer's decision (#1022, 2026-12-24). `evidenceText` reads them in `checkTailored` and `checkLetter`, and can't tell one typed here from one read from the file: the base résumé is the person's own statement either way, as its skills, summary and points already were. So a typed "AWS Certified …" lets a later tailored résumé or letter name AWS. The checks make sure a tailored version claims no more than the base; they don't check the base. The form says what is written there is used, so it should be true. What counts as proof did not change: employers, schools, issuers, places, dates and links still prove no skill. `ResumeFacts.test.tsx` holds both halves.
- **They also go into the text the model reads** for a résumé, a letter and drafted answers (but not a job's place, a school's details, a certification's date or a project's link), and into every tailored résumé made afterwards: tailoring rewrites only the summary, the skills and the points. `checkTailored` and `checkLetter` allow the numbers these fields hold, and a letter may name what they name. A tailored job's points may name a skill only if that job already does, and its title and employer count for that; the skill must still be proven as above.
- **The match score** reads all of these but dates and links among the résumé's words: a typed title can meet a job's title keyword, a degree and its field a degree keyword, a certification's name a certification keyword. Employers, schools, places and issuers are among those words too, though they prove no skill.
- **The browser extension** fills a form's education rows with the default résumé's schools, degrees, fields and dates. It fills no work history from it.
- **The set-up's profile suggestions**, while the set-up isn't finished, read each job's title, employer, dates and points (the years of experience from the earliest start), and each school's name, degree, field and end date.
- **Removing an entry** also removes what it proved, for résumés made afterwards.
- **The set-up's last screen is another way in** (#479, `withHistory`): there the person checks what was read, job titles and degrees included.

### The person's own words (#1267)

A person can write what they did in each job (`users` `OWN_WORDS`, `GET`/`PUT /me/own-words`), under **In your own words** on the Résumés page: the default résumé's jobs, each with three questions. Nothing waits for it. The page matches words to jobs with the same `matchOwnWords` the worker uses, so words it won't use are marked so; a save reads the list again first, and shows the same job's newer words before replacing them. Two jobs on the résumé that can't be told apart ask for start dates instead of words. The worker reads them before the tailoring call and gives each to the résumé entry it belongs to (`wordsForResume`, `packages/shared/src/own-words.ts`): by employer, title and start, else by employer and title, else by an employer both name once where one title is the other with more words; never two that began in different years, and never a guess. Words for a job the résumé lacks are left out.

- **The model** writes that entry's bullets from them first (`tailor-resume` version 2), and from the résumé for what they leave out. It reads at most 3,000 characters a job and 12,000 in all, shared out so that no answer or job is dropped.
- **The honesty checks** (`checkTailored`) count them as proof: a skill or a number in one entry's words may stand in that entry's bullets and in the summary, and a skill in the skills list. A sentence that denies something ("another team, I never used it") proves nothing (`claimedText`), nor does one about health or leave, nor a phone number, and the model is not shown them. This is best effort, by phrases and in English only: past it, the prompt's rule stands alone. A tool named like an everyday word (Spring, Excel) counts only when written as a tool (`skillProof`). A link or an address in them is never let into a résumé.
- **A keyword said once or twice too often** (`REPEATS_FORGIVEN`) is sent back to be fixed, but no longer ends a run without a résumé when that is a draft's only fault. This holds for every tailoring, with own words or without.
- **With the person's own AI key,** their words are sent only if they agreed to that when they saved the key (`ai-keys.ownWordsConsentAt`, `ownWordsLoader`). A key saved before the agreement named them tailors from the résumé alone.
- **With none written,** the prompt has no such block and the checks are as they were.
- **Not read yet by** cover letters, drafted answers, an edited version's list of missing skills, or an assistant: those still go by the résumé and the profile.

### Checking the base résumé (#1022)

Under the Library, the Résumés page checks the default résumé. The browser reads the same `GET /me/documents/{documentId}/structured` as Edit and runs `resumeFindings` (`packages/shared/src/resume-findings.ts`) on it: rules only, no AI, nothing sent or stored, no score. A saved edit's answer replaces that copy in the page, so it is checked again at once. Every kind of finding has a button that opens the editor at its place (`editFor`): an empty résumé at the name, no jobs listed at **Add a job**, and a gap between two jobs there too, since what clears a gap is what belongs in it (freelance work, a course under Education), never a changed date. The file's own layout is not checked here. A 409 `not_structured` says the résumé has to be read into sections first; for one uploaded from the page, the copy is asked for again for up to a minute.

### Skills the person lacks (#614)

Each missing skill is asked about once. In the job's pane and through an assistant, the person says **I have this** (added to `PROFILE.skills`, evidence for the next draft), **I'll learn it** or **Not for me** (both kept in `users` `SKILL_ANSWERS`, [MCP flow](mcp.md#answers-to-missing-skills-614)). The last two change only what is listed and asked: they are never evidence, never reach a draft, and never move a score. Profile → Skills lists all three and undoes any of them.

## Using an assistant's draft (#287)

The job pane shows the newest of an assistant's drafts beside the person's own résumé (the company's) and letter (the job's), read apart with `drafts=include` (`useTailoringDrafts`, `useCoverLetterDrafts`); the sections' own lists stay the person's. Each unused draft in that list says whether it is `usable` (`draftUsable`, `apps/api/src/generation.ts`: `madeFromCurrentBase` against the default résumé now; a draft saved without the file's ETag never is). A draft is offered (`draftOffer`, `apps/web/src/lib/api/drafts.ts`: the newest unused draft that hasn't failed, so an older ready one is still offered after a failed one) only when it is ready, usable, and newer than every version of the person's that is ready or being made; one that isn't usable is simply not offered. `usable` is about the résumé only: the card can be offered when every job the draft is for has since closed or been hidden, and Use then says so (422 `no_jobs`). While one is offered and the person has no ready version, it is the pane's next step (#854, free runs left or not): **Review the draft**, then, once read, **Use this draft**. A draft being made is said in one quiet line ("Claude is drafting a résumé for this company."), never as the person's "Tailoring…"; a failed draft is not shown. Its card (`DraftCard`, `components/jobs/assistant-draft.tsx`) says who drafted it and when, a résumé draft's match for this job, and that the person's reading is the check, with Preview (the same dialog as the person's own), Download, and **Use this draft**.

Use this draft is `POST /me/drafts/{documentId}/use` (`apps/api/src/draft-use.ts`, in the tailoring function). It is the **person's only**: `ROUTE_ACTIONS` marks it `{ person: true }`, so an agent is refused with `web_only` whatever it was granted, no MCP tool calls it, and API Gateway asks for the web app's scope (it isn't an extension route). Before anything is written:

- refused while the account is being deleted (410);
- **once only**: a draft already used answers 200 with its view and writes nothing (a double click, a second tab);
- 404 unless it is an assistant's draft (`tailoring.agent`) of the caller's own (a résumé or a letter);
- 404 for a draft being pruned (`get` leaves it out); 409 `not_ready` unless it is ready;
- 409 `base_changed` when the default résumé changed since it was made (`madeFromCurrentBase`: another upload, file or default, or an edit of the structured copy after it; a letter draft records the base's `baseETag` and `baseAt` for this);
- 409 `superseded` when the person has a newer version of their own (ready, or being made): the app takes the newest as current, so an older draft would be linked but never shown;
- 422 `no_jobs` when none of its jobs is still open and shown.

Then one transaction (`TailoringRepository.useDraft`): the version gets `tailoring.agent.usedAt` (still ready, an assistant's, not being pruned, and not used yet: `attribute_not_exists(tailoring.agent.usedAt)`; when that fails the draft is read again, and a use that lost the race to another answers the same 200, else 409 `not_ready`); each open, shown job is pointed at it as a finished run would (a résumé: `materials.resumeDocumentId` and the job's `match` from the draft's own scores and `scoreVersion`, as `saveMatches`; a letter: `materials.coverLetterDocumentId`, as `saveCoverLetter`), each still there and open (else 409 `try-again`, nothing written); and the audit entry `tailoring.draft_used` / `cover_letter.draft_used` ("Used Claude’s draft résumé for Acme", `client` `web`, `platform`, `grantId`). It answers the version's view (`usedAt` set). The tailoring API's role may update a job only in the attributes this writes or checks (`dynamodb:Attributes`: `userId`, `jobId`, `materials`, `match`, `updatedAt`, and `closedAt` in the condition; `DRAFT_USE_JOB_ATTRIBUTES`, pinned by the infra test).

**A used draft is the person's** (`isUnusedDraft` is false; `isAgentDraft`, how it was made, still true and its view still says `draftedBy`): it is in the default lists (so the pane, the extension's filler and the sent-with sheet take it as current), a cover letter or answer drafts may be written from it, and pruning keeps it in the person's window (where, as the newest, it stays) rather than the drafts' window: the drafts' window claims a version only while it is unused (`claimForPruning` with `attribute_not_exists(tailoring.agent.usedAt)`), so a draft used between the worker's list and its claim is never pruned. The worker's render paths still use `isAgentDraft` (no model call for a draft). The section reads its lists again and shows it as current ("Drafted by Claude … You chose it."), says so in a status line, moves focus to its heading (the card and its button have gone), and Matches reads its Résumé covers column again. A refusal is said in the section's own alert, outside the card, so it stays when the card goes after the lists are read again; a card that goes while it holds the focus (`DraftCard`'s `onGone`) hands it to the section's heading.

```mermaid
sequenceDiagram
  participant P as Person (web app)
  participant T as Tailoring API
  participant D as DynamoDB
  P->>T: GET /me/tailorings?companyKey=…&drafts=include
  T-->>P: versions with drafts (draftedBy)
  P->>T: POST /me/drafts/{documentId}/use
  T->>D: read the draft, the default résumé, the versions, the jobs
  T->>D: one transaction: version usedAt, each job's materials (and match), audit
  T-->>P: 200, the version (usedAt)
  P->>T: GET /me/tailorings?companyKey=… (the draft is the newest of the person's)
```
