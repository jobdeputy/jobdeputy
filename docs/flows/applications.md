# Flow: Matches, applying by hand, and Applications (#52)

A job lives in one `jobs` item, and its **stage** (`status`) says which tab shows it: `new` in **Jobs for you** (called Matches until #847, and still in the code and these pages); `applied`, `interviewing`, `offer`, `rejected` or `withdrawn` in **Applications**. Moving a job changes that one item; nothing is copied. Decision: [0016](../decisions/0016-applications-are-job-stages.md). Before this: [relevance flow](relevance.md) (which jobs a company shows).

- **Task:** [#52](https://github.com/jobdeputy/jobdeputy/issues/52). Matches and applying by hand: PR C. The Applications tab: PR D. The cooldown (3 applications per company in a rolling 30 days, [0013](../decisions/0013-apply-flow-rules.md)): PR E.
- **Keep it true:** a PR that changes this flow updates this file, like [data-model.md](../data-model.md).

## Matches

```mermaid
sequenceDiagram
  participant Web as Web app (Matches tab)
  participant API as Jobs API
  participant U as usage (COMPANY#, APPLIED#)
  participant J as jobs
  Web->>API: GET /me/matches
  API->>U: Query every COMPANY# item (shown jobs and their rank)<br/>and every APPLIED# item (applications per company), at the same time
  Note over API: #1036: and, with them, preferences SEARCH (the leave-out settings)
  API->>J: BatchGetItem the shown jobs (summary fields), 100 a batch, 4 at a time
  Note over API: per company: open, not hidden, not left out by the settings now, at most the user's jobs per company<br/>(an applied job keeps its place while open: no refill)<br/>then only stage new, seen in the last 30 days
  Note over API: PR E: a company with 3 applications in 30 days marks its jobs<br/>coolingDownUntil (when its oldest counted application is 30 days old)<br/>#539: and coolingDownReason, held (only another job's packet out) or limit
  API-->>Web: jobs best first (at most 500), truncated, leftOut, cooldown {limit, days}
  Note over Web: sorts any column in the browser: every row is there
```

## Fill the form for me (#54 PR D3; called Auto apply until #248, Autofill until #847)

The button is named Fill the form for me since #847 (Autofill since #248: [0028](../decisions/0028-auto-apply-for-one-trusted-agent.md)'s name clash: auto-apply is an assistant applying for the person; this button only fills the form). The job's pane hands the job to the browser extension ([extension flow](extension.md#auto-apply-and-recording-the-application-54-pr-d)); the person still submits on the employer's form.

```mermaid
sequenceDiagram
  actor User
  participant Web as Web app (job pane)
  participant X as Extension (service worker)
  participant API as Jobs API
  Web->>X: hello (chrome.runtime.sendMessage, each ID in /config.json extensionIds)
  X-->>Web: version, signed in (none answers: missing; no IDs: Soon)
  Web->>API: GET /me/jobs/{jobId} (a Greenhouse job: its externalId)
  User->>Web: Fill the form for me
  Web->>X: auto-apply {jobId, url: job-boards.greenhouse.io/<board>/jobs/<externalId>}
  X-->>Web: ok (it opened and fills the form) / signed-out / no-form / site-off / wrong-job / failed
  Web->>User: ok: "Did you apply?" (as Apply on the employer’s site); else why, said below
  Note over Web: back on the page (focus): GET /me/matches again;<br/>a job the extension recorded has left it, and the pane closes, saying so
```

- Fill the form for me is unavailable, saying why, for a job not on Greenhouse, while its company cools down, and without the extension (then it says to add it). Signed out of the extension, it can still be pressed: the extension tries a sign-in without a window first.
- The form's address is built from the job's board and posting ID (`greenhouseFormUrl`), never `jobUrl`, which is often the company's careers page.

## Where a job stands, and its one next step (#854)

The top of a job's pane in Matches says where the job stands and shows one main button. The stage is worked out in the browser from what the pane already reads, by one fixed rule (`jobNextStep`, `components/jobs/job-next-step.ts`): no AI call, and nothing new is stored. The first line that fits wins:

| Where it stands | Main button |
|---|---|
| Applied to (any later stage; shown in Applications) | none: the date, the stage and the follow-up |
| The employer's site was opened from here: "Did you apply?" | **I applied** (and a quiet Not yet) |
| The posting has closed | **See your other jobs** |
| The company's résumés are being read; or didn't load | none (*Loading…* in its place); or **Try again** |
| A résumé is being made | the same button, at work: *Tailoring…* (*Saving…* for an edit) |
| A tailored résumé not looked at yet, or below 80% for this job | **Review your résumé** |
| Looked at, but the company is cooling down | **Apply on the employer’s site**, unavailable, saying until when |
| Looked at, for a job added without a link | **I applied** |
| Looked at: ready to apply | **Apply on the employer’s site** |
| An assistant's draft, and no résumé of the person's: not read; then read | **Review the draft**; then **Use this draft** |
| No free résumé left this month, and no AI key of their own in use | **Use your own AI key** |
| The last tailoring didn't finish | **Try again** |
| Nothing made yet | **Get my application ready** |

- The next step is as tall at every stage (#905), so the sections under it stay in place while a person reads or taps. The words and the main button each keep a place for the tallest stage, measured from the stages' own words, not a fixed number of pixels. What only a failure, an edit or a draft just used says is added under it. The résumé's score, in the fit box, still comes when a first run ends.
- "Looked at" and "opened the employer's site" are known only while the app is open (the résumé read into the query cache by its Preview; the pane's own state). A résumé the person edited or approved counts as looked at.
- Below 80% applying is still allowed (0015): Apply on the employer’s site stays beside the main button, as it does at every stage before (Apply without tailoring when there is no résumé).
- The person's AI setting (`GET /me/ai-keys` and `GET /me/ai-settings`) is read only when the free runs are used up and there is no résumé or draft.

## Putting a job aside (#1037)

**Not for me**, a quiet action on each job in Jobs for you (its row, and its pane under the next step), puts the job aside at one press. A line takes the job's place, with **Undo** and six reasons, none of which has to be pressed: *Wrong level*, *Wrong place*, *Pay too low*, *Wrong kind of work*, *Not this company*, *Something else*. A reason is stored; there is no free text. After one, the app may offer the change to the search settings that goes with it ([below](#a-reason-offers-a-change-to-the-search-settings-1037)), made only with the person's yes. **Jobs you put aside**, on the same page, lists them, the last one first, each with **Bring back** while its posting is open.

```mermaid
sequenceDiagram
  actor User
  participant Web as Web app
  participant API as Jobs API
  participant DB as jobs + audit
  participant U as usage COMPANY#
  participant C as Later crawls
  User->>Web: Not for me
  Web->>API: PUT /me/jobs/{jobId}/follow-up {putAside: {}}
  API->>DB: TransactWrite: SET putAside, REMOVE ttl; job.put_aside
  API->>U: the job's place freed
  API-->>Web: the job, hidden
  Web->>User: Put aside: … Undo, and why?
  opt a reason
    Web->>API: the same, {putAside: {reason}}
  end
  opt Undo or Bring back
    Web->>API: {putAside: null}
    API->>DB: TransactWrite: REMOVE putAside; job.brought_back
    API->>U: the place given back
  end
  C->>DB: the posting still listed: the job is updated, putAside untouched, no ttl
```

- **It never comes back by itself.** The mark is on the person's own job (`jobs` `putAside`), which no crawl, scoring run or daily pick writes. While its posting is open the job has no expiry, so a later crawl finds it and never saves it as new. Once the posting closes, it goes after 7 days, as any closed job. A job added without a page to read again (pasted, or one of the daily picks) is never seen to close, so it stays until the account is deleted.
- **Where it is left out:** Jobs for you, the Dashboard and its counts, the companies and jobs lists, the daily picks and their email, a tailoring's and a letter's choice of jobs, and the open jobs the Dashboard and an empty Jobs for you offer. Find jobs still lists the posting: there, *Keep this job* brings the job back.
- **Its company's place** is freed at once; the next job at that company comes in with the next crawl. A job brought back takes its place again. If a crawl filled it meanwhile, or a filter now leaves the job out, the app says it isn't in Jobs for you.
- **Not a stage.** `status` stays `new`. An application can't be put aside (409 `already-applied`), and applying removes the mark.
- **The web app only.** The change goes on the follow-up's route, which only a web sign-in may use: what a person says of a job of theirs. It has a body of its own, so neither changes the other. Assistants, the extension and the in-app chat can't put a job aside, bring it back or read why: the job is not in what they list. The audit says a job was put aside or brought back, never the reason.
- **The switch:** `putAside` in `STAGES` (`infra/config/stages.ts`): `true` for dev, `false` for prod until the maintainer has approved the privacy policy's lines. On, the jobs API has `PUT_ASIDE` `on`, and the web app's `/config.json` has `putAside: true`. Off, both are absent: the web app shows no *Not for me* and no list, and the API refuses the change and the list (400), so a page open since before never says it saved. A job already put aside stays out of every list.
- **Failures:** one that didn't save says so by the button and changes nothing. If the place could not be freed after the job was saved, the job is still put aside, and the next crawl frees it.

### A reason offers a change to the search settings (#1037)

Worked out in the browser from the job and the saved settings by a pure function (`components/jobs/reason-offer.ts`): no AI, no route of its own, and nothing stored but the setting itself. The settings are read once a reason that needs them is chosen.

| Reason | Offer | Saves | None when | Counts |
|---|---|---|---|---|
| Not this company | Leave the company out from now on | `excludeCompanies`, with this company added: its name, or its board's where it gives none, checked by #1036's own match | it is left out already, the list is full, or only a site's address is known | at once |
| Pay too low | Set the lowest pay just above this job's | `minSalary`: the job's top stated pay, up to the next round number (the next multiple of 1, 2 or 5 with noughts that is at most a twentieth of the pay, and at least 1), in its own currency and period | it states no pay, the saved lowest pay has another currency or period, or it leaves the job out already | from the next search |
| Wrong level | Take the job's level off the levels looked for | `seniority` without it | the job's level isn't known or isn't in that list, it is the only one there (an empty list means any level), a target role has levels of its own, or the title's word can mean several ("Staff") | from the next search |
| Wrong place | No change: a link to remote, hybrid or on-site, where the job says which it is | | | |
| Wrong kind of work | No change: a link to the words left out of titles | | | |
| Something else | Nothing | | | |

```mermaid
sequenceDiagram
  actor User
  participant Web as Web app
  participant P as Profile API
  participant J as Jobs API
  User->>Web: a reason
  Web->>P: GET /me/preferences/search
  Web->>User: the offer (ignored: nothing changes)
  User->>Web: yes
  Web->>P: PUT /me/preferences/search, at the version read
  alt changed elsewhere (409)
    Web->>P: GET again; the offer worked out again, for a new yes
  else saved
    Web->>J: GET /me/matches again
    Web->>User: what changed, with Undo
  end
  opt Undo
    Web->>P: GET, then PUT with that one setting as it was
  end
```

- **At once, or from the next search:** the company list is one of the settings used as Jobs for you is read ([relevance flow](relevance.md)), so that company's other jobs leave the list and "Left out by your filters" counts them. They are not put aside: undoing the setting brings them back. A job with a tailored résumé or a letter, or one the person brought, stays, as with any leave-out setting. The lowest pay and the levels are judged by the crawl's filter only: jobs already listed stay until a search reads them again, and the line says so.
- **Undo** puts back that one setting, over what is saved then, so other settings changed meanwhile stay. If the same setting was changed elsewhere since, it is left alone, and the line says so.
- **The job's own Undo** brings back the job, not the setting: if its company is now left out, the app says that the job isn't in Jobs for you.
- **Failures:** settings that didn't load give no offer. A save that failed says so and can be pressed again; one whose answer was lost is read again to see whether it went through.

## The Dashboard, the home screen (#855)

The app opens on the Dashboard (`/dashboard`, called Today and at `/today` before #1245, which still leads there; `HOME_PAGE` in `components/jobs/tabs.ts`): a greeting, up to three sentences, then up to three lists. It is worked out in the browser from what Matches and Applications already read, and the list of what waits for a review (`components/dashboard/`): no AI call, nothing stored, and nothing here applies for the person or starts a tailoring run.

| List | What is in it, in order | Its button |
|---|---|---|
| For you to review | Applications to follow up on now (5 at most); a résumé or an assistant's draft to look at (each once, though it covers up to 3 jobs); jobs ready to apply to | *Follow up today* (the application, at its follow-up); *Review your résumé*, *Review the draft* or *Apply* (the job's pane in Matches) |
| New jobs that fit | 5 at most: the jobs in Matches with nothing made yet, the newest day first; then, in the room left, open jobs that fit and the person doesn't have (`GET /me/first-jobs`) | *Get my application ready* (the job's pane, where the run is started); *Keep this job* |
| Waiting | The search running now and the résumés being made, a line each; then applications (5 at most): an offer, then the soonest day to follow up, then the rest | *Follow up on Dec 2*, or *Open application* |

- **The sentences** (`briefing.ts`) are fixed patterns filled with the lists' counts, the most urgent first: follow-ups due, résumés to review, jobs ready to apply to, new jobs, applications waiting. With none: *Nothing needs you today.* and the way to Find jobs. A list cut at 5 says how many there are.
- **What changed** since the last visit is said by the order and a *New* mark (kept or posted in the last 7 days): when the person last came is not stored.
- **Where a job stands** is the pane's own rule (above), from the job itself (its `match` says a résumé is ready), what waits for a review (below), and the résumés the app has read since it opened. A run at work that was started elsewhere is known only once the company's job was opened.
- **What waits for a review** (#889) is `GET /me/tailorings?waiting=review` ([its rules](tailoring.md)), read each time the Dashboard opens and when a run it follows ends. So an assistant's draft shows on the first load. `withWaiting` (`todo-items.ts`) puts it together with what the app read:
  - What the app read of a résumé since it opened counts, whichever answer came last: one looked at, approved, edited or used in this visit doesn't come back from an older list. The list adds only those not read, or seen still being made.
  - A company's own résumé that a whole list leaves out was reviewed before (edited, approved or applied with): its jobs are ones to apply to. A cut list says nothing of what it leaves out.
  - A résumé that was reviewed isn't asked about again for a job it is below 80% for: that job is one to apply to (the pane says it is below 80%, and offers both).
  - An item shows at the best job it was made for. A company with no job in Matches is left out, as is a draft that can't be used or is older than the company's current résumé. A job that has a résumé of the person's own stands by that one, as in the pane (which shows the draft too).
  - When the list was cut (more than 20), the section says how many there are.
- **What’s out there** (#1025, `open-jobs-card.tsx`), last on the page: how many open jobs match the saved search and where, how many were added this week, the five skills most of them name (one not in the profile says so), the day counted, and the way to Find jobs. It is the `counts` of `GET /me/first-jobs` ([what they mean](catalog.md)). Without them, or with none matching, nothing shows; the page never waits for them.
- **Loading and failures:** each list shows as its own read ends; one that fails says so in its place, with *Try again*, and the sentences then say there may be more. The jobs wait for the list of what waits for a review, so none moves from one list to another; when it fails they show by what they say themselves.
- **Requests:** the newest crawl, Matches, a page of applications per 50, the job titles, the search settings, the profile, what waits for a review, and `first-jobs`, once (also when five kept jobs are new, for its counts): at most 8 for up to 50 applications.

## Applying by hand, and moving a stage

```mermaid
sequenceDiagram
  actor User
  participant Emp as Employer's site (new tab)
  participant Web as Web app
  participant API as Jobs API
  participant J as jobs
  participant U as usage (APPLIED#)
  participant A as audit
  User->>Web: a Matches row → the job's pane → Apply on the employer’s site
  Web->>Emp: open applyUrl (else jobUrl) in a new tab
  User->>Emp: applies there, and clicks Submit
  Web->>User: "Did you apply?" (I applied / Not yet)
  User->>Web: I applied
  Web->>API: PUT /me/jobs/{jobId}/stage {stage: applied, from: new}
  API->>J: GetItem (consistent)
  API->>U: GetItem APPLIED#<companyKey> (consistent; applying, or undoing an apply not yet moved on;<br/>#518: a matched brought job also its board's)
  alt gone / not at "from"
    API-->>Web: 404 / 409 stage-changed (with the job as it is now)
  else 3 applications to the company in the last 30 days (PR E)
    API-->>Web: 409 cooling-down, until (with the job)
  else
    API->>J: TransactWriteItems: SET status, stageAt, appliedAt, appliedResumeId, appliedCoverLetterId, REMOVE ttl<br/>if status = from; ADD the job to each version's appliedJobIds
    API->>A: (same transaction) PutItem job.stage_changed
    API->>U: (same transaction) PutItem APPLIED# + this job, if still at the version read<br/>(#518: a matched brought job, both items, each at its own version)<br/>(changed meanwhile: read both again, at most 3 tries, then 409 try-again)
    API-->>Web: 200 the job
  end
  Note over J: appliedAt puts the job in the sparse "applied" index
  Note over Web: 200: out of the table at once, the pane closes, "Marked as applied" with Undo<br/>(PUT {stage: new, from: applied}); then GET /me/matches again.<br/>An error: said in the question, and Matches read again (a job gone from it closes the pane, saying why)
```

From `new` the only move is to `applied` (nothing else has an applied date). The browser extension (#54 PR D, decision 0020) may make that one move, and no other (403 `extension-stage`): its tokens carry no `WEB_SCOPE`. Later stages change `status` and `stageAt` only; `appliedAt` stays. Applying records the tailored résumé and cover letter the job has then (`appliedResumeId`, `appliedCoverLetterId`, #125) and marks both versions in the same transaction (`appliedJobIds`), so the tailoring worker's pruning never deletes them; a version pruned between the read and the write is left out. Back to `new` (an apply undone, only from `applied`) removes `appliedAt`, `appliedResumeId` and `appliedCoverLetterId` and the versions' marks, which takes the job out of the index; a closed or hidden job then expires again (`ttl`), as one never acted on, and takes the job out of its company's `APPLIED#` item (freeing its place in the cooldown) if its stage never moved past applied. The undo is conditioned on the closed and hidden state it read, so a crawl changing either meanwhile makes it a 409 rather than a wrong expiry. A crawl closing a job sets its expiry only if it is still `new` at that moment (the user may apply between the crawl's two writes).

## The company cooldown (PR E)

Applying (`new` → `applied`) to a company the user applied to 3 times in the last 30 days is refused (409 `cooling-down`, with `until`); Matches marks that company's jobs `coolingDownUntil` (a job's own entry never counts against applying to it again, in Matches as in the stage change). Every application counts for 30 days from `appliedAt`, whatever its later stage (withdrawn and rejected too: the company saw it); an apply undone straight away (a "Yes" by mistake) does not count, but one undone after a later stage (set back to applied, then undone) still does; applying to that job again keeps the earlier entry, so undoing the new apply never erases it. The count lives in one `usage` item per company, `APPLIED#<companyKey>`, replaced whole in the stage change's own transaction only at the version read, so two applies at once (two tabs) can never both take the last place: the second reads again and is refused. Applications are kept for 365 days (the longest window an admin can set, so raising the window counts the ones already made), and the item expires (`ttl`) a year after its newest one; one left empty expires at once. In the app (PR E2), the Company column says `Cooling down until <date and time>`, and the job's pane has Apply on the employer’s site unavailable, saying why and until when; an I applied refused this way (Matches out of date) says so, and Matches read again turns Apply on the employer’s site off. The app treats a job as cooling down only while `coolingDownUntil` is ahead (by the browser's clock), and draws Matches again when the soonest one ends, so applying opens on time without reading Matches again. The limit and the window are the admin's `applyCompanyLimit` and `applyCooldownDays` ([runbook](../runbooks/crawl-limits.md)). Applications made before PR E have no entry, so they do not count (there were none in prod).

Where a new submission starts, an automatic packet still out counts as an application too (#531; the hold is #529's, written when the packet is reserved): while another job's packet for the company is out (`held` in its `APPLIED#` item, its `expiresAt` ahead), Matches marks the company's other jobs `Cooling down until` the packet's hour ends (so Apply on the employer’s site is unavailable there), as auto-apply counts it. A hold counts as an application made the window's length before its `expiresAt`, so it counts exactly while it runs, and the cooldown it makes ends when it does; one past its hour counts nowhere, with no sweep. The job holding the packet is never cooled down by its own hold, and applying to it ends the hold (the same put).

Matches says why each job cools down (#539): next to `coolingDownUntil`, `coolingDownReason` is `limit` when the other jobs' applications alone reach the limit (a hold running too changes nothing), and `held` when they don't and the other jobs' running holds make up the rest (`coolingDown` in `packages/db`; the type is `CoolingDownReason` in `packages/shared`). MCP's `list_matches` passes the field on as it is. In the app, Apply on the employer’s site's line keeps the limit sentence ("You reached the limit of 3 applications to …") for `limit`, and for `held` says "Your deputy is applying to {company} now. You can apply here again from {date}." (the same date and time as the limit's). A job without the field (an older API) reads as the limit. The Company column's `Cooling down until <date and time>` is the same for both.

The stage change (I applied, the extension's apply, `record_application`) counts applications only, never holds (the maintainer's call, #531): it records an application the person already made, which must be recorded even when only another job's packet stands in the way. Applications still refuse it at the limit, as before. A packet reserved between an apply's read and its write changes the item's version, so the apply reads again and is written keeping the hold. In the app, the "Did you apply on the employer site?" question, once Apply on the employer’s site has opened the employer's page, stays open while the person is away even if Matches read again now says the company cools down (a packet reserved meanwhile); only a real refusal (409 `cooling-down`) puts it away.

A job brought in (#385, #386) is filed under its employer's name (`name:<employer>`), not under a board. When it is matched to a catalog posting (`catalogRef`), its cooldown is shared with that posting's board (#518), so the same job reached two ways doesn't cool down twice as slowly:

- applying to it reads both `APPLIED#name:<employer>` and the board's `APPLIED#<companyKey>`, counts their applications together (one job in both counted once), and writes its entry to both in the same transaction, each at its own version;
- the board's key is the catalog's board key, the same one a crawl of that board uses (0034). A match on Workday's shared host shares nothing: a crawl's key there leaves out the tenant, so it can stand for more than one employer (#400);
- with a board item, the job's write needs its match as read (`catalogRef.boardKey` and `catalogRef.jobId` unchanged). A match changed meanwhile fails it, and the apply is tried again from a fresh read;
- a crawled job applied to writes only its board's item, and a brought job matched to that board counts it when applied to. So applying to either cools down the other, in both orders;
- Matches counts a matched brought job's applications the same way, and so does the auto-apply check;
- an automatic packet's reservation holds the cooldown of every one of these items until its job is applied, it fails, or its hour ends (#529, `held` in the item: [the MCP flow](mcp.md#automatic-applications-249)). Auto-apply and Matches count it (#531): below;
- undoing the apply takes the entry out of each item that holds this apply's time. A re-apply keeps each item's own earlier time, and an item that never held one gets the new time. Undoing also removes `appliedAt`, so the job can be matched again;
- once applied to (it has `appliedAt`), a brought job keeps the match it was applied under: bringing it again with another match, or with none, leaves the match as it is (the rest of the job is still saved). The person can still remove it (Remove the match): that takes this apply's entry out of the board's item in the same transaction, while the job's match and `appliedAt` are as read, and a change meanwhile is tried again (at most 3 times);
- a job found in both items is counted once, at its later time;
- applies made before #518 were written to the employer's item only: a matched brought job still counts them (it reads both), but the board's crawled jobs don't;
- applying to both the brought job and the crawled one counts as two applications. The two have different IDs until the employer table (catalog build step 3) makes them one job.

## Applications

```mermaid
sequenceDiagram
  participant Web as Web app (Applications tab)
  participant API as Jobs API
  participant I as jobs, index "applied"
  participant J as jobs
  Web->>API: GET /me/applications?cursor=…
  API->>I: Query userId, newest appliedAt first, 50, keys only (eventually consistent)
  API->>J: BatchGetItem the page's jobs (consistent, summary fields); drop any back at new
  API-->>Web: jobs, nextCursor
  Note over Web: a card each (#850), grouped by the browser: Needs you (a follow-up is due), Waiting, Closed,<br/>the server's order in each (#869: the next pages are read by themselves, to the end; until then a count shows as "3+")
  Web->>API: PUT /me/jobs/{jobId}/stage {stage: interviewing, from: applied}
  alt changed meanwhile (another tab or device)
    API-->>Web: 404 / 409 stage-changed
    Note over Web: said in an alert; GET /me/applications again (the job as it is now, or gone)
  else saved
    API-->>Web: 200, the job
    Note over Web: the card shows the stage saved, in its group now, and a line offers Undo<br/>(PUT …/stage back to the stage before, from the one saved);<br/>a card read later shows its own stage only if its stageAt is as new or newer
  end
```

In Applications a stage moves between `applied`, `interviewing`, `offer`, `rejected` and `withdrawn` in any direction (a stage set by mistake can be put back). Back to `new` is only Matches' Undo.

Each card (#850) shows the stage as steps (Applied, Interviewing, Offer, then Rejected or Withdrawn), each one press away, and **one next thing**, worked out in the browser from the stage and the follow-up day (`application-next.ts`; fixed sentences, no AI call):

| The application | Its group | Its next thing |
|---|---|---|
| Applied, the follow-up day has come | Needs you | *Follow up today* (opens the job at its follow-up) |
| Applied, the day is ahead | Waiting | *Follow up on Dec 2* (opens the job at its follow-up) |
| Applied with no reminder, or interviewing | Waiting | *Heard back? Update the stage* |
| Offer | Waiting | *Reply to the offer when you’re ready* |
| Rejected or withdrawn | Closed | none |

A card's title opens its job over the list (#121), at `/applications/<jobId>`: the same pane as Matches (`GET /me/jobs/{jobId}` for the posting, the company's tailorings and the job's cover letters), with when it was applied and its stage in place of the next step. No new request or data: the pane reads what Matches' does.

An open application also has its follow-up and contact (#555). While the job is still at `applied`, a reminder falls 7 days after the day it was applied to, or on a day the person chose; once it comes, the card says *Follow up today* and the pane offers *I followed up*, which sets the next one 7 days on. The app works this out from the jobs already read. The daily picks' email names it too, on its day, for a person who gets that email ([daily-picks.md](daily-picks.md#the-daily-email-546)).

Under it is **Your note** (#1021): the person's own text about the application, 2,000 characters at most, written in a form with Save and Cancel as the follow-up is. The card shows its start on one line. Only the web app reads it: no assistant, extension, in-app chat, email or model gets it, and it is in no log.

**The switch:** `applicationNotes` in `STAGES` (`infra/config/stages.ts`): `true` for dev, `false` for prod until the maintainer has approved the privacy policy's sentence.

- **On:** the jobs API has `APPLICATION_NOTES` `on`, and the web app's `/config.json` has `applicationNotes: true`.
- **Off:** both are absent. The web app shows nothing of the note (not in the pane, on the card or in the downloaded file), and the API refuses one (400, as any field it doesn't know), so a page open since before never says it saved. Follow-ups work as ever. A note already kept stays on the job, and still goes when the apply is undone or the account deleted.

## Where the data is

| What | Where |
|---|---|
| A change to what it was sent with (#125) | `PUT /me/jobs/{jobId}/sent` (web only): another ready résumé of the company or letter for the job, or none; the job and both versions' marks in one transaction, audited `job.sent_changed` |
| When to follow up, and the contact (#555) | `PUT /me/jobs/{jobId}/follow-up` (web only): `jobs` `followUp`, replaced whole over the one the person saw (409 `follow-up-changed` otherwise), audited `job.follow_up_changed` without the contact. `followUpDate` (`packages/shared`) gives the day: 7 days after the day they applied, in their time zone, unless the person set another, and none past the `applied` stage |
| The person's note (#1021) | The same route with a body of its own, `{note, savedAt}`: `jobs` `note`, replaced whole over the one the person saw (409 `note-changed` otherwise; blank clears it), audited `job.note_changed` without the text. Apart from the follow-up: saving one never refuses the other. Undoing the apply removes both |
| The files it was sent with, downloaded from its card in Applications (#125) | `GET /me/tailorings/{appliedResumeId}`, `GET /me/cover-letters/{appliedCoverLetterId}`: 5-minute S3 links read on the click (404 when no longer kept) |
| The list as a file, Download my applications (#1038) | A CSV made in the browser from the rows already read (`apps/web/src/components/jobs/applications-csv.ts`): nothing is stored or sent. It has the contact and (#1021) the note, which leave only in this file |
| The stage, when applied, the résumé and cover letter used | `jobs` item: `status`, `appliedAt`, `stageAt`, `appliedResumeId`, `appliedCoverLetterId`; the versions' `appliedJobIds` |
| Applied jobs, newest first | `jobs` GSI `applied` (`userId`, `appliedAt`), keys only |
| Who changed what | `audit` `job.stage_changed` (`from`, `stage`, `client`: `web` or `extension`, #54 PR D) |
| Applications per company in the last 365 days (PR E) | `usage` `APPLIED#<companyKey>`: `applied` (`jobId` → `appliedAt`), `version`, `ttl` |
