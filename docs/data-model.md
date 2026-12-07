# Data model

The living reference for every DynamoDB table and S3 path. The decisions behind it (why these tables, keys, and rules) are in [0006](decisions/0006-data-model.md).

## Rules for changing the schema

1. **Any PR that adds, renames, or removes an attribute or item kind updates this file in the same PR** and adds a line to the [change log](#change-log). The PR template asks for it.
2. **Adding** an optional attribute is always allowed. **Renaming or removing** one, or changing its meaning, bumps that item's `schemaVersion`, and the code must still read the old version (items are migrated lazily when they are next written).
3. **New tables, new keys, or key changes** need a new decision record, because keys are permanent.
4. The code's source of truth is the Zod input schemas in `packages/shared` and the item types in `packages/db`. This file and the code must agree; reviewers check both, and an infra test fails if a deployed table is missing from the [physical schema](#physical-schema-built-tables) below.
5. Never add attributes that 0006 forbids (government ID numbers, bank or card details), and never put secrets or sensitive answers outside `vault`.

## Conventions

- Types: `S` string, `N` number, `B` boolean, `L` list, `M` map. `?` means optional.
- Dates are ISO-8601 UTC. Months are `yyyy-mm`.
- Money is always `{ amount, currency, period }` (for example `{ 4500000, "INR", "year" }`) and is never converted in storage.
- Every item also has `type`, `createdAt`, `updatedAt`, and `schemaVersion`.
- Table names are prefixed with the stack, for example `jobdeputy-dev-iad-users`.

## Physical schema (built tables)

What is deployed today, per cell. Every table is DynamoDB on-demand (`PAY_PER_REQUEST`), encrypted at rest with the AWS-owned key, has no secondary indexes, and never replicates to another Region ([0004](decisions/0004-regional-cells-and-data-residency.md)). Tables described in the sections below but not listed here are designed, not created yet.

| Table | Partition key | Sort key | Stream | Time to live | Backups (PITR) | On stack deletion | Built in |
|---|---|---|---|---|---|---|---|
| `<stack>-users` | `userId` (S) | `sk` (S) | `NEW_IMAGE` → Pipe (only `DELETION` inserts) → queue | `ttl` (`DELETION` items only) | prod only | dev: deleted; prod: kept | T05b, stream T12 |
| `<stack>-preferences` | `userId` (S) | `sk` (S) | — | — | prod only | dev: deleted; prod: kept | T05b |
| `<stack>-documents` | `userId` (S) | `documentId` (S) | `NEW_IMAGE` → Pipe (only generated `queued` inserts; sends `userId` and `documentId`) → queue (#51) | `ttl` (pending uploads only) | prod only | dev: deleted; prod: kept | T05c, stream #51 |
| `<stack>-sources` | `userId` (S) | `sourceId` (S) | — | — | prod only | dev: deleted; prod: kept | T06b |
| `<stack>-crawls` | `userId` (S) | `crawlId` (S) | `NEW_IMAGE` → Pipe (only `queued` inserts; sends `userId` and `crawlId`) → queue | `ttl` (180 days) | prod only | dev: deleted; prod: kept | T06b |
| `<stack>-audit` | `userId` (S) | `auditId` (S) | — | `ttl` (1 year) | prod only | dev: deleted; prod: kept | T06b |
| `<stack>-usage` | `userId` (S) | `sk` (S) | — | `ttl` (each item that sets it; see [6](#6-usage-counters)) | prod only | dev: deleted; prod: kept | T06c |
| `<stack>-jobs` | `userId` (S) | `jobId` (S) | — | `ttl` (T08c: hidden jobs, and closed ones the user never acted on) | prod only | dev: deleted; prod: kept | T07b, `ttl` T08c; GSI `applied` (#52, [0016](decisions/0016-applications-are-job-stages.md)): `userId` + `appliedAt`, sparse, keys only |
| `<stack>-reports` | `userId` (S) | `reportId` (S) | — | `ttl` (180 days) | prod only | dev: deleted; prod: kept | #164 ([0024](decisions/0024-reports-in-their-own-table.md)) |
| `<stack>-agent-grants` | `userId` (S) | `sk` (S) | — | — | prod only | dev: deleted; prod: kept | #236 ([0027](decisions/0027-agent-grants-in-a-table-of-their-own.md)) |
| `<stack>-ai-keys` | `userId` (S) | `provider` (S) | `NEW_IMAGE` → Pipe (inserts and updates with `status = checking`; sends `userId` and `provider`) → queue | — | prod only | dev: deleted; prod: kept | T08b2 |
| `<stack>-catalog-boards` | `boardKey` (S) | — | `NEW_IMAGE` (#371: the visit Pipe sends each board written `queued` to the visit queue) | `ttl` (`ROBOTS#` and `LANE#` items, the dev test route's boards) | none: public postings that visits rebuild | dev: deleted; prod: kept | #369 ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md)); no user ID, not erased with an account |
| `<stack>-catalog-jobs` | `boardKey` (S) | `jobId` (S) | `NEW_AND_OLD_IMAGES` (nothing reads it yet; #382: the publisher) | `ttl` (14 days after a job closes) | none | dev: deleted; prod: kept | #369 ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md)); no user ID, not erased with an account |
| `<stack>-ping-jobs` | `id` (S) | — | `NEW_IMAGE` → Pipe → queue | `ttl` (1 day) | — | **dev stacks only** (deleted with the stack) | T04 |
| `<stack>-idempotency` | `id` (S) | — | — | `expiration` | — | **dev stacks only** (used by the ping worker only) | T04 |

### Access patterns

Every user-table call is keyed by the caller's `userId` from the token; no request can name another user.

Every `TransactWriteItems` goes through `transactWrite` (`packages/db/src/transact.ts`): a transaction cancelled only by `TransactionConflict` (another write to the same item at the same moment) is retried with jitter, at most 4 attempts in all, then answered with 409 "try again"; a failed condition is never retried.

| Table | Operation | Key | Used by |
|---|---|---|---|
| `users` | `GetItem` (consistent) | `userId`, `sk = PROFILE` | `GET` and `PUT /me/profile` |
| `users` + `audit` | `TransactWriteItems`: `PutItem` with `attribute_not_exists(userId)` or `version = :expected`, `PutItem` audit entry | `userId`, `sk = PROFILE` | `PUT /me/profile`; `POST /me/profile/skills` (#51 PR C: the saved profile with one skill added, at the version read, up to 3 tries) |
| `users` (+ `audit` on save) | `GetItem` (consistent); versioned `PutItem` + audit entry, as `PROFILE` | `userId`, `sk = APPLICANT` / `VOLUNTARY` | `GET`/`PUT /me/applicant`, `GET`/`PUT /me/voluntary` (#53, decision 0019; `VOLUNTARY` is KMS-encrypted and decrypted only by the profile API) |
| `users` (+ `audit` on save) | `GetItem` (consistent); versioned `PutItem` + audit entry, as `PROFILE` | `userId`, `sk = QUESTIONS` | `GET`/`PUT /me/questions` (#119: the web app's edits and deletions at the version read); `POST /me/questions/answers` (the extension's "Save N new answers": only questions not saved yet, by `questionKey`, at the version read, up to 3 tries) |
| `users`, `usage`, `audit`, `agent-grants` | `GetItem` (consistent); `TransactWriteItems`: `UpdateItem` `SET entries, version, updatedAt` on `QUESTIONS` with `version = :expected AND #type = :questions` (none yet: also `createdAt`, `type`, `schemaVersion`, with `attribute_not_exists(userId)`), `UpdateItem` `ADD drafts` on `GRANT#<grantId>#DRAFTS#<date>` with `attribute_not_exists(drafts) OR drafts <= :room`, the `questions.added` audit entry, the grant's `ConditionCheck` last; up to 3 tries over a save made meanwhile | `userId`, `sk = QUESTIONS` | `save_answers` (#273: the answers route's own logic, `addAnswers`) |
| `users` | `PutItem` with `attribute_not_exists(userId)` | `userId`, `sk = DELETION` | `DELETE /me` (T12) |
| `users` | `GetItem` | `userId`, `sk = DELETION` | every write route: refused with 410 while it exists; `GET /me` |
| every user table | `Query` (keys only) + `BatchWriteItem` deletes, paged | `userId` | deletion worker: erases everything but the `DELETION` item |
| `preferences` (+ `audit`) | `GetItem` / conditional `PutItem` with its audit entry (one transaction) | `userId`, `sk = SEARCH` | `/me/preferences/search` |
| `preferences` | `Query` `begins_with(sk, "ROLE#")` (consistent) | `userId` | `GET /me/roles`; role count before `POST` |
| `preferences` (+ `audit`, `usage`) | `GetItem` / conditional `PutItem` with its audit entry (one transaction); a create also counts `usage` `ROLES` with `itemCount < :max` | `userId`, `sk = ROLE#<roleId>` | `POST`, `PUT /me/roles/{roleId}` |
| `preferences` + `audit` + `usage` | `TransactWriteItems`: `DeleteItem` with `attribute_exists(userId)`, `PutItem` audit entry, `UpdateItem` `ROLES` (count down) | `userId`, `sk = ROLE#<roleId>` | `DELETE /me/roles/{roleId}` |
| `documents` | `Query` (consistent) | `userId` | `GET /me/documents`; count before upload; clearing the old default |
| `documents` + `audit` + `usage` | `Query` (consistent); `TransactWriteItems`: `PutItem` with `attribute_not_exists(userId)`, `PutItem` audit entry, `UpdateItem` `DOCUMENTS` (`itemCount < :max`, and for a first document `attribute_not_exists(defaultDocumentId)`) | `userId`, `documentId` | `POST /me/documents` (status `pending`) |
| `documents` + `audit` | `GetItem`; `TransactWriteItems` of the conditional `UpdateItem` (rename; the default switch's updates) or `DeleteItem` (`isDefault = :was`), with the audit entry; then a consistent `GetItem` of the result. Deleting the default also reads the marker, then the list (`Query`, consistent), and in the same transaction makes the newest `ready` document the default (`UpdateItem`, `#status = :ready`) and moves the marker (`defaultDocumentId = :seen`); a failed condition is read again, at most 3 times | `userId`, `documentId` | `GET`, `PUT`, `DELETE /me/documents/{documentId}` |
| `documents` (+ `audit`) | `GetItem`; `TransactWriteItems` of an `UpdateItem` conditioned on `status` or `eTag` (with an audit entry for `ready`, `rejected`, `failed`) | `userId`, `documentId` (parsed from the S3 key) | document worker |
| `sources` + `crawls` + `audit` + `usage` | `TransactWriteItems`: `UpdateItem` source with `attribute_not_exists(activeCrawlId)` (or `= :replacing`), `PutItem` crawl (`queued`), `PutItem` audit entry, `UpdateItem` `DAY#<date>` with `attribute_not_exists(crawls) OR crawls < :limit`, `UpdateItem` `MONTH#<month>`, `UpdateItem` `ACTIVE` (`ADD crawlIds`) with `attribute_not_exists(crawlIds) OR size(crawlIds) < :maxActive` | `userId`, `sourceId` / `crawlId` / `auditId` / `sk` | `POST /me/crawls` (a failed source condition means the page already has an active crawl, which is returned and not counted; a failed day condition means the daily limit is reached: 429) |
| `sources` + `crawls` + `audit` + `usage` (platform model) | The crawl request transaction above, plus: `MONTH#<month>` `ADD platformRunIds :crawlId` with `attribute_not_exists(platformRunIds) OR size(platformRunIds) < :perMonth`, and `UpdateItem` `AIWEEK#<week>` `ADD platformRunIds` with `size(platformRunIds) < :perWeek`. Either failing is 429 `platform-ai-limit-reached`. Ending a crawl as `failed` also `DELETE`s its ID from both (idempotent). | `userId`, `sk` | `POST /me/crawls` with `aiSource` `platform` (T08b3); crawl worker and stale crawls |
| `sources` + `crawls` + `audit` + `usage` (list run, #50) | The crawl request transaction above, with the source's `kind = list`, and `DAY#<date>` also `lists + 1` with `(attribute_not_exists(lists) OR lists < :lists)` | `userId`, `sourceId` / `crawlId` / `auditId` / `sk` | `POST /me/crawls` with a list link (a failed day condition is 429: `daily-list-limit-reached` when the day's lists are used) |
| `usage` | `GetItem` (consistent) `AIWEEK#<week>`, `MONTH#<month>`; `Query` `begins_with(sk, "AI#<month>#")` | `userId` | `GET /me/ai-usage`; the 429 message |
| `usage` | `GetItem` (consistent) | `userId`, `sk = DAY#<today>` / `ACTIVE` | `GET /me/crawl-settings`; the 429 messages; freeing stale slots |
| `usage` | `UpdateItem` `DELETE crawlIds` (idempotent) | `userId`, `sk = ACTIVE` | `POST /me/crawls` freeing slots of finished or gone crawls; in the crawl-ending transaction (worker, stale crawls) |
| `preferences` + `audit` | `GetItem`, then `TransactWriteItems`: `PutItem` with `attribute_not_exists(userId)` or `version = :expected`, `PutItem` audit entry | `userId`, `sk = CRAWL_SETTINGS` | `GET` and `PUT /me/crawl-settings` |
| `sources` | `GetItem` (consistent) | `userId`, `sourceId` | `POST /me/crawls`: find the active crawl |
| `crawls` | `GetItem` (consistent) | `userId`, `crawlId` | `GET /me/crawls/{crawlId}`; `POST /me/crawls` (active crawl) |
| `crawls` | `Query`, newest first, `Limit` (+50), `ExclusiveStartKey`, `FilterExpression attribute_not_exists(parentCrawlId)`; read on (at most 5 queries) until the page is full | `userId` | `GET /me/crawls` (paged; #50: a list run's company crawls left out) |
| `crawls` | `UpdateItem` `SET list, result, queuedCount = 0` with `#status = running AND attribute_not_exists(#list)` | `userId`, `crawlId` | crawl worker (#50): a list run records its choice once |
| `crawls` + `sources` + `audit` | `TransactWriteItems`: `UpdateItem` list run (`queuedCount + 1`, `list_append childIds`, `ADD runningIds`) with `#status = running AND queuedCount = :read AND size(runningIds) < 3`, `PutItem` company crawl (`queued`), `UpdateItem` source with `attribute_not_exists(activeCrawlId)` (or `= :replacing`), `PutItem` audit entry | `userId`, `crawlId` / `sourceId` / `auditId` | crawl worker (#50): queue a list's next company (a failed list condition: read again; a failed source condition: the board is busy) |
| `crawls` | `UpdateItem` `queuedCount + 1`, `list.busy + 1` (or `list.skipped + 1`) with `#status = running AND queuedCount = :read` | `userId`, `crawlId` | crawl worker (#50): pass over a busy board (or one we would never crawl) |
| `crawls` | `UpdateItem` with `#status IN (queued, running)` | `userId`, `crawlId` | crawl worker: claim an attempt; note a retriable error (`= running`) |
| `crawls` + `audit` | `TransactWriteItems`: `UpdateItem` crawl with `#status IN (queued, running)` → `succeeded`/`failed`, `PutItem` audit entry (#50: a company crawl also `DELETE runningIds`, `ADD childrenEnded` on its list run, unconditionally) | `userId`, `crawlId` / `auditId` | crawl worker; `POST /me/crawls` ending a stale crawl |
| `sources` | `UpdateItem` with `activeCrawlId = :crawlId` (`REMOVE activeCrawlId`; after a success also `kind`, `ats`, `stats`) | `userId`, `sourceId` | crawl worker, after a crawl ends |
| `jobs` | `UpdateItem` per job, no condition (idempotent): posting fields `SET`; first-seen and the user's own fields `if_not_exists`; `ADD sourceIds`; `REMOVE closedAt`; T08c: `SET filter`, `SET` or `REMOVE limitState`, and `ttl = if_not_exists(ttl, :expires)` for a hidden job or `REMOVE ttl` for a shown one (a job the user acted on gets its `ttl` removed again, with `#status <> new`); `ReturnValues: UPDATED_OLD` to count new and changed jobs. At most 10 at a time, 500 per crawl. | `userId`, `jobId` | crawl worker (T07b) |
| `sources` | `GetItem` | `userId`, `sourceId` | crawl worker (T07c): which jobs the page listed before |
| `jobs` | `BatchGetItem` of up to 50 jobs, projecting `jobId, descriptionHash` | `userId`, `jobId` | crawl worker (T08d3), for candidates that already have a description |
| `jobs` | `UpdateItem` `SET closedAt` with `attribute_exists(userId) AND attribute_not_exists(closedAt)`, returning the new item; then `ttl = if_not_exists(ttl, :expires)` with `closedAt = :now AND #status = new`. At most 10 at a time. | `userId`, `jobId` | crawl worker (T08d3), for candidates whose posting answered 404 or 410 |
| `jobs` | `UpdateItem` `DELETE sourceIds :source` with `attribute_exists(userId)`, returning the new item; if no source is left, `UpdateItem` `SET closedAt` with `attribute_not_exists(sourceIds) AND attribute_not_exists(closedAt)`, and (T08c) `ttl = if_not_exists(ttl, :expires)` when its `status` is `new` (#52: with `#status = :new` in the condition too; failing that, closed without `ttl`). At most 10 at a time. | `userId`, `jobId` | crawl worker (T07c), for jobs a complete crawl no longer lists |
| `jobs` | `UpdateItem` `SET limitState = over_limit, ttl = if_not_exists(ttl, :expires)` with `attribute_exists(userId) AND #status = new`; if that fails, the same without `ttl` with `attribute_exists(userId)` | `userId`, `jobId` | crawl worker (T08c): jobs another page listed, pushed out of their company's shown list |
| `usage` | `GetItem` (consistent), then `PutItem` with `attribute_not_exists(userId)` or `version = :expected` (read again on conflict, at most 4 times) | `userId`, `sk = COMPANY#<companyKey>` | crawl worker (T08c): rank a company's jobs |
| `usage` | `UpdateItem` `REMOVE shown.<jobId>… SET version = version + 1` with `attribute_exists(shown)` | `userId`, `sk = COMPANY#<companyKey>` | crawl worker (T08c): free the places of jobs it closed |
| `crawls` | `UpdateItem` `SET relevance` (with `leaseUntil`) with `attribute_not_exists(relevance) AND #status = succeeded` | `userId`, `crawlId` | relevance worker (T08d): start a run |
| `crawls` | `UpdateItem` `SET relevance.leaseUntil` with `relevance.#status = running AND (relevance.leaseUntil < :now OR (attribute_not_exists(relevance.leaseUntil) AND relevance.startedAt < :startedBefore))` | `userId`, `crawlId` | relevance worker: a retry takes over a run whose lease passed (or, from before leases, older than one); a duplicate delivery meanwhile skips. Its calls and its end then add `AND relevance.leaseId = :lease` (fencing; `begin` and `claim` set a new random `leaseId`) |
| `crawls`, `usage`, `jobs` | `TransactWriteItems`: the crawl's `relevance.calls`, `relevance.sent`, and `llm` with `relevance.status = running AND relevance.calls = :before`; the `AI#` token item (`runs` 1 on the run's first call); `SET relevance` on each scored job with `attribute_exists(userId)` (jobs gone meanwhile are left out and the rest written again) | `userId`, `crawlId` / `sk` / `jobId` | relevance worker (T08d): store one task call |
| `jobs` | `BatchGetItem` (consistent, 100 keys at a time; unprocessed keys read again) | `userId`, `jobId` | relevance worker (T08d): the crawl's candidates |
| `jobs` | `UpdateItem`: a low score `SET filter.state = not_relevant, filter.reasons`, `REMOVE limitState`; others `SET limitState` (`counted`: `REMOVE ttl`); hidden ones `ttl = if_not_exists(ttl, :expires)` with `#status = new`, else the same without `ttl` | `userId`, `jobId` | relevance worker (T08d): apply the scores |
| `crawls`, `audit` | `TransactWriteItems`: `SET relevance.status, finishedAt, stats, reason?` with `relevance.status = running`; the `crawl.scored` audit entry | `userId`, `crawlId` | relevance worker (T08d): end a run |
| `preferences`, `users` | `Query` `ROLE#`; `GetItem` `SEARCH`, `CRAWL_SETTINGS`; `GetItem` `PROFILE` | `userId` | crawl worker (T08c): what the code filter needs, once per crawl |
| `jobs` | `Query`, key order, `Limit`, `ExclusiveStartKey`; T08c: by default a `FilterExpression` leaves out `filter.state = not_relevant` and `limitState = over_limit` (a page can be short, even empty, and still have a next one) | `userId` | `GET /me/jobs` (paged; `view=all` lists every job) |
| `jobs` | `GetItem` | `userId`, `jobId` | `GET /me/jobs/{jobId}` |
| `jobs`, `usage`, `audit`, `agent-grants` | `TransactWriteItems`: `UpdateItem` `SET agentRating` with `attribute_exists(userId)` on each rated job (at most 50, one per job), `UpdateItem` `ADD ratings` on `GRANT#<grantId>#RATINGS#<date>` with `attribute_not_exists(ratings) OR ratings <= :room`, the `agent.rated` audit entry, the grant's `ConditionCheck` last; jobs not found are left out and the rest written again (at most 3 tries) | `userId`, `jobId` | `save_ratings` (#273) |
| `jobs`, `documents`, `users`, `usage`, `audit`, `agent-grants` | `GetItem` the job (its `status` must be `new`), with `documents:read` its `materials` versions (consistent; a pruned one is left out), with `profile:read` `APPLICANT` and `QUESTIONS`; never `VOLUNTARY`. Then `TransactWriteItems`: `PutItem` `PACKET#<packetId>` with `attribute_not_exists(userId)`, `UpdateItem` `ADD packets` on `GRANT#<grantId>#PACKETS#<date>` with `attribute_not_exists(packets) OR packets <= :room`, the `agent.packet` audit entry, the grant's `ConditionCheck` last | `userId`, `jobId` / `sk` | `application_packet` (#273, manual mode) |
| `documents`, `usage`, `preferences`, `jobs`, `users` | read only: `Query` the person's documents (the default résumé); `GetItem` `COMPANY#<companyKey>` and `CRAWL_SETTINGS`, then `BatchGetItem` the shown jobs' summaries (the selection `POST /me/tailorings` makes); `GetItem` each chosen job (its description and cached `keywords`); with `profile:read`, `GetItem` `PROFILE` (its `skills`); S3 `GetObject` of the résumé's structured copy | `userId`, `sk` / `jobId` | `get_tailoring_packet` (#273) |
| `jobs`, `usage`, `users` | `GetItem` the job (its stage first); `GetItem` (consistent) `usage` `PACKET#<packetId>` for the caller; when the packet had answer versions, `GetItem` (consistent) `QUESTIONS` and `APPLICANT` | `userId` (the caller's), `jobId` / `sk` | `record_application` (#273): the packet named, which must be for the job; then the stage change below with `appliedPacket` |
| `jobs` + `audit` | `GetItem` (consistent); `TransactWriteItems`: `UpdateItem` `SET #status, stageAt` (leaving `new`: `appliedAt`, `appliedResumeId`, `appliedCoverLetterId`, and #273 `appliedPacket` from `record_application`; `REMOVE ttl`; back to `new`: `REMOVE appliedAt, appliedResumeId, appliedCoverLetterId, appliedPacket`) with `attribute_exists(userId) AND #status = :from` and (#125) `appliedResumeId`, `appliedCoverLetterId` as read (back to `new`: also the closed and hidden state read, and `ttl = if_not_exists(ttl, :expires)` when closed or hidden), `PutItem` audit entry (`job.stage_changed`: `from`, `stage`, `client` `web`, `extension` (#54 PR D) or `mcp` (#122); #273: `packetId` and `confirmedBy` when recorded with a packet); applying, or undoing an apply before any later stage: `GetItem` (consistent) `usage` `APPLIED#<companyKey>` first, and in the transaction `PutItem` it with `attribute_not_exists(userId)` or `version = :expected` (read again on conflict, at most 3 tries); #125: for each version recorded or let go, `UpdateItem` `documents` `ADD` (undo: `DELETE`) `appliedJobIds :jobId` with `attribute_exists(documentId) AND attribute_not_exists(pruningAt)` (a version pruned meanwhile is left out on the next try); #248: an assistant's apply (new → applied through the MCP server, an eligible platform) and an undone apply recorded by one also `PutItem` `usage` `GRANT#<grantId>#AUTO` at the version read (its failed condition reads everything again), before the grant's guard | `userId`, `jobId` | `PUT /me/jobs/{jobId}/stage` (#52; PR E cooldown) |
| `jobs` (GSI `applied`), `jobs` | `Query` (keys only), newest first, `Limit`, `ExclusiveStartKey` (eventually consistent); then `BatchGetItem` (consistent, summary fields) of the page; a job back at `new` is dropped | `userId` / `jobId` | `GET /me/applications` (#52) |
| `usage`, `jobs` | as `GET /me/companies` below: every `COMPANY#` item, then `BatchGetItem` (consistent) of every shown job, 100 a batch, 4 batches at a time; the best 500 kept; PR E: also `Query` `begins_with(sk, APPLIED#)`, projection `sk, applied` | `userId`, `jobId` | `GET /me/matches` (#52) |
| `usage` | `Query` `begins_with(sk, COMPANY#)`, every page, projection `sk, shown`; ranked in memory (best job first, the worker's `compareRank`) | `userId` | `GET /me/companies` (#49; cursor = the last company's best job) |
| `jobs` | `BatchGetItem` (consistent: read right after a crawl ends; projection of the summary fields only, every name aliased: no description) of the page's shown jobs; hidden or closed ones are left out, and a page left short reads the next companies (at most 3 reads) | `userId`, `jobId` | `GET /me/companies` (#49) |
| `preferences` | `GetItem` `CRAWL_SETTINGS` (with the admin's `crawl-limits` parameter) | `userId`, `sk` | `GET /me/companies` (#49): each company capped at the user's jobs per company now |
| `jobs` + `documents` + `audit` | `GetItem` (consistent) the job; for each version named, `GetItem` (consistent, projected to `userId, documentId, origin, kind, status, companyKey, jobIds, pruningAt`: IAM allows no more), and the one it replaces; `TransactWriteItems`: `UpdateItem` job `SET`/`REMOVE` `appliedResumeId`, `appliedCoverLetterId` with `attribute_exists(userId) AND #status <> new` and both fields as read (a stage move meanwhile is no conflict; the job is read back after), `PutItem` audit entry (`job.sent_changed`: `resume`, `letter`, a version ID or `none`), `UpdateItem` `documents` `ADD` (the new) / `DELETE` (the old, unless gone or being pruned; claimed meanwhile: tried again without it, at most 5 tries) `appliedJobIds :jobId` with `attribute_exists(documentId) AND attribute_not_exists(pruningAt)` | `userId`, `jobId` / `documentId` | `PUT /me/jobs/{jobId}/sent` (#125) |
| `documents` + `audit` + `usage` | `TransactWriteItems`: `PutItem` generated version (`queued`) with `attribute_not_exists(userId)`; `PutItem` audit entry; `UpdateItem` `MONTH#<month>` (`ADD tailoringRunIds :id` with `attribute_not_exists(tailoringRunIds) OR size(tailoringRunIds) < :perMonth`, platform runs only); `UpdateItem` `TAILOR#<companyKey>` (a letter: `LETTER#<jobId>`) `SET activeId, activeSince` with `attribute_not_exists(activeId) OR activeSince < :stale` | `userId`, `documentId` / `sk` | `POST /me/tailorings`, `POST /me/cover-letters` (#51, PR D), `POST /me/tailorings/{documentId}/edits` (#124: never a free run; `MONTH#` `ADD tailoringEditIds :id` with `size < :edits` instead; the version starts with `tailoring.edit`, `draftResume`, `baseETag`); `save_drafts` (#273: as an edit, but no `aiSource` or `platformRun` on the item and no `ADD` on `MONTH#` (neither a free run nor an edit); the version starts with `tailoring.agent`, `draftResume`, `baseETag`, `baseAt`; also `UpdateItem` `ADD drafts` on `GRANT#<grantId>#DRAFTS#<date>` with `attribute_not_exists(drafts) OR drafts <= :room`, and the grant's `ConditionCheck` last); `save_letter_draft` (#273: the same for a letter, on `LETTER#<jobId>`; the letter starts with `tailoring.agent` and its checked `draftLetter`, and may carry `resumeDocumentId`) |
| `documents` | `Query` (consistent), every page, `FilterExpression origin = :generated AND #kind = :resume (AND companyKey = :company)`, newest first in memory | `userId` | `GET /me/tailorings` (#51; #273: an assistant's drafts, `tailoring.agent`, left out in memory unless `drafts=include`); the worker keeping 10 versions per company (#273: and 5 assistant drafts, apart); `POST /me/cover-letters` (the company's newest ready version that isn't a draft) |
| `documents` + `audit` + `usage` | #160 `requestAnswers`: `TransactWriteItems`: `PutItem` drafting run (`kind: answers`, `queued`) with `attribute_not_exists(userId)`; `PutItem` audit entry; `UpdateItem` `ANSWERS#<jobId>` `SET activeId, activeSince` with `attribute_not_exists(activeId) OR activeSince < :stale`; `UpdateItem` `DAY#<date>` `answerDrafts + 1` with `attribute_not_exists(answerDrafts) OR answerDrafts < :perDay` (50 a day, every AI source: 429 `answer_drafts_daily`); platform runs only: `UpdateItem` `AIWEEK#<week>` and `MONTH#<month>` `ADD platformRunIds :id` with `attribute_not_exists(platformRunIds) OR size(platformRunIds) < :limit` (the crawls' free AI runs: 429 `ai_runs`). `saveAnswers`: `UpdateItem` `SET answers, answersResult` with `#status = processing AND attribute_not_exists(answers)`. `endAnswers`, one `TransactWriteItems`: `ready` (with `attribute_exists(answers)`) or `failed` with `error`, `REMOVE posting`, with `#status IN (queued, processing)`; audit entry; `REMOVE activeId` and `SET ttl` (a day) on `ANSWERS#` with `activeId = :id` (left out when a newer run took the lock); for a failed platform run that made no model call, `DELETE platformRunIds` from the `AIWEEK#` and `MONTH#` in its `aiRun`. The run item has `ttl` (30 days) | `userId`, `documentId` / `sk` | `POST /me/answer-drafts`, tailoring worker |
| `documents` | `Query` (consistent), every page, `FilterExpression origin = :generated AND #kind = :cover_letter AND contains(jobIds, :job)`, newest first in memory | `userId` | `GET /me/cover-letters` (PR D; #273: an assistant's letter drafts, `tailoring.agent`, left out in memory unless `drafts=include`); the worker keeping 3 letters per job (#273: and 3 assistant drafts, apart) |
| `documents` + `jobs` + `audit` | #287 `useDraft`: `TransactWriteItems`: `UpdateItem` version `SET tailoring.agent.usedAt` with `#status = :ready AND #kind = :kind AND attribute_exists(tailoring.agent) AND attribute_not_exists(pruningAt) AND attribute_not_exists(tailoring.agent.usedAt)` (once only); for each open, shown job, `UpdateItem` `SET materials.#field` (or `materials = :map` when it has none) and, for a résumé, `#match` from the draft's scores, with `attribute_exists(userId) AND attribute_not_exists(closedAt)` and whether `materials` exists as read; `PutItem` audit entry (`tailoring.draft_used` / `cover_letter.draft_used`) | `userId`, `documentId` / `jobId` | `POST /me/drafts/{documentId}/use`, the person only: an assistant's draft becomes the jobs' résumé or the job's letter |
| `documents` | `Query` with `FilterExpression attribute_not_exists(origin) OR origin <> :generated`; `GetItem` (a generated item reads as absent) | `userId` (/ `documentId`) | every uploaded-document path: generated versions are never listed, counted, or made the default (#51) |
| `documents` + `audit` | `GetItem`; `TransactWriteItems`: `UpdateItem` `SET structured` (the edited copy's key, `edited: true`) with `#status = :ready AND eTag = :eTag AND structured.createdAt = :was` (the copy's `savedAt` as the user read it), `PutItem` audit entry | `userId`, `documentId` | `PUT /me/documents/{documentId}/structured` (#124) |
| `documents` | `UpdateItem` claim (`#status = processing`, `tailoring.attempts + 1`) with `origin = :generated AND #status IN (queued, processing)`; `TransactWriteItems`: `tailoring.calls`, `generation` with `#status = processing AND tailoring.calls = :before`, and the `AI#` token item; `TransactWriteItems` end (`ready` with `s3Key`, `fileName`, `sizeBytes`, `tailoring.result`, `scores`; or `failed` with `error`) with `#status IN (queued, processing)`, `REMOVE activeId` on `TAILOR#` with `activeId = :id` (PR D: on `LETTER#` also `SET ttl` a day later; the lock request `REMOVE ttl`) (left out when a newer run took the lock), audit entry; `UpdateItem` `DELETE tailoringRunIds` with `contains(tailoringRunIds, :id)` (a platform run that made no model call); for each version past 10 (letters past 3; #125: never one applied with: marked ones are not counted, ones only their job records are kept but counted) `UpdateItem` `SET pruningAt` with `attribute_exists(documentId) AND attribute_not_exists(appliedJobIds)` (#287: in the drafts' window also `AND attribute_not_exists(tailoring.agent.usedAt)`), then its files, then `DeleteItem` with `attribute_not_exists(appliedJobIds)`; `UpdateItem` `SET tailoring.drafted, tailoring.draftLetter` with `#status = processing AND attribute_not_exists(tailoring.drafted)` (PR D) | `userId`, `documentId` | tailoring worker (#51) |
| `documents` | `UpdateItem` `SET tailoring.drafted, draftResume, result, scores…, companyName = if_not_exists(…)` with `#status = :processing AND attribute_not_exists(tailoring.drafted)` | `userId`, `documentId` | tailoring worker (#51): the kept draft, once per run, before rendering |
| `documents` | `UpdateItem` `SET structured` with `#status = :ready AND eTag = :eTag AND (attribute_not_exists(structured) OR attribute_not_exists(structured.edited) OR structured.eTag <> :eTag [OR structured.s3Key = :replacing])` (#124: never over the user's edit of the same file, unless that edit can never be read again) | `userId`, `documentId` (the base résumé) | tailoring worker (#51): the structured copy of the file it was made from |
| `jobs` | `UpdateItem` `SET keywords` with `attribute_exists(userId)`; `SET match` (before the version ends) or `coverLetterDocumentId` (PR D: only after the letter ended ready, best effort) as a `materials` field: first `SET materials = :map` with `attribute_exists(userId) AND attribute_not_exists(materials)`, else `SET materials.#field` with `attribute_exists(materials)` (the other field is kept; the map is never removed) | `userId`, `jobId` | tailoring worker (#51; PR D `coverLetterDocumentId`) |
| `audit` | `Query`, newest first, `Limit`, `ExclusiveStartKey` | `userId` | `GET /me/audit` (paged) |
| `ai-keys` + `audit` + `usage` | `TransactWriteItems`: `UpdateItem` key (`status = checking`, new `checkId`; a re-check with `attribute_exists(userId)`), `PutItem` audit entry, `UpdateItem` `DAY#<date>` with `attribute_not_exists(keyChecks) OR keyChecks < :max` | `userId`, `provider` | `PUT /me/ai-keys/{provider}`, `POST /me/ai-keys/{provider}/check` (T08b2; a failed day condition is 429) |
| `ai-keys` + `audit` + `preferences` | `GetItem` `AI_SETTINGS`; `TransactWriteItems`: `DeleteItem` with `attribute_exists(userId)`, `PutItem` audit entry, and either `UpdateItem` `AI_SETTINGS` back to `platform` with `version = :seen` (it was this key) or `ConditionCheck` `defaultSource <> :provider`; read again at most 3 times | `userId`, `provider` | `DELETE /me/ai-keys/{provider}` |
| `ai-keys` | `Query` (consistent; the API drops `ciphertext`) / `GetItem` | `userId` (/ `provider`) | `GET /me/ai-keys`; `POST /me/crawls` (status of a chosen key); key-check worker |
| `ai-keys` + `audit` | `TransactWriteItems`: `UpdateItem` result with `checkId = :checkId AND #status = checking`, `PutItem` audit entry (`ai_key.checked`) | `userId`, `provider` | key-check worker |
| `preferences` + `audit` (+ `ai-keys`) | `GetItem`, then `TransactWriteItems`: `PutItem` with `attribute_not_exists(userId)` or `version = :expected`, `PutItem` audit entry, and for a provider `ConditionCheck` the key with `attribute_exists(userId) AND #status <> invalid` | `userId`, `sk = AI_SETTINGS` | `GET` and `PUT /me/ai-settings` |
| `ping-jobs` | `PutItem` / `GetItem` / conditional `UpdateItem` | `id` | ping API and worker |
| `idempotency` | Powertools reads and writes | `id` | ping worker |

### Example items

Synthetic data. `version`, `createdAt`, `updatedAt`, and `schemaVersion` are on every item.

```json
{
  "userId": "14e85498-0000-0000-0000-000000000000",
  "sk": "PROFILE",
  "type": "profile",
  "version": 1,
  "firstName": "Ada",
  "lastName": "Lovelace",
  "email": "ada@example.com",
  "homeCell": "iad",
  "skills": ["TypeScript"],
  "languages": [],
  "links": { "other": [] },
  "createdAt": "2026-09-28T20:00:00.000Z",
  "updatedAt": "2026-09-28T20:00:00.000Z",
  "schemaVersion": 1
}
```

```json
{
  "userId": "14e85498-0000-0000-0000-000000000000",
  "sk": "ROLE#01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D",
  "type": "role",
  "roleId": "01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D",
  "version": 2,
  "title": "Staff Engineer",
  "altTitles": [],
  "seniority": ["senior"],
  "mustHave": [],
  "exclude": [],
  "priority": 50,
  "active": true,
  "createdAt": "2026-09-28T20:00:00.000Z",
  "updatedAt": "2026-09-28T20:05:00.000Z",
  "schemaVersion": 1
}
```

## 1. `users`: who the user is

| `sk` | Attributes |
|---|---|
| `PROFILE` | `version` (optimistic concurrency: a save must send the version it read), `firstName`, `lastName`, `preferredName?`, `email`, `phone? {countryCode, number}`, `location {city, region, country, postalCode?}`, `address? {line1, line2?, city, region, postalCode, country}` (accepted from product Phase 2), `headline?`, `summary?`, `yearsExperience?`, `skills L<S>`, `languages L<{name, level}>`, `links {linkedin?, github?, portfolio?, website?, other L}`, `homeCell` (`iad`, `bom`, or `lhr`), `timezone` |
| `APPLICANT` | #53 ([0019](decisions/0019-application-answers-and-voluntary-self-id.md)): `version`, the answers application forms ask for; every one optional (absent = unanswered, the extension never guesses it): `workAuthorization L<{country, authorized B, needsSponsorship B}>` (each country once, at most 5; US only at launch), `noticePeriodDays?` (0–365), `earliestStartDate?` (yyyy-mm-dd), `expectedSalary? {min, max?, currency, period: year\|hour}`, `willingToRelocate? B`, `workSetups L` (`remote`, `hybrid`, `onsite`), `over18? B`, `securityClearance?` (`none`, `public_trust`, `confidential`, `secret`, `top_secret`, `ts_sci`), `pronouns?`, `heardAbout?` (`company_website`, `job_board`, `linkedin`, `referral`, `recruiter`, `social_media`, `other`). Current salary is never stored. Links stay in `PROFILE`. |
| `QUESTIONS` | #119: `version`, `entries L<{id (ULID), question (≤ 300), answer (≤ 1,000), savedAt}>`, at most 200 and 300,000 bytes (`QUESTIONS_MAX_BYTES`: each entry's text in UTF-8 plus 80; DynamoDB counts bytes, and Devanagari or CJK is 3 a character), each question once by `questionKey` (case, accents, punctuation, "(optional)"/"*" and filler words ignored). The person's own answers to questions beyond the profile, saved once answered. Never logged; audited only by how many. |
| `VOLUNTARY` | #53 (0019): `version`, `ciphertext` (binary) only: the US voluntary self-identification answers `{gender, hispanicLatino, race, veteran, disability}` (each also `decline`, the default before any save) as JSON, encrypted with the cell's KMS key, encryption context `{userId, purpose: voluntary-self-id}`. Only the profile API may encrypt or decrypt with that context; never sent to AI, logged, or audited with values. |
| `EXPERIENCE#<id>` | `company`, `companyId?`, `title`, `employmentType?`, `location?`, `startDate` (yyyy-mm), `endDate?` (absent while current), `description?`, `highlights L`, `skills L` |
| `EDUCATION#<id>` | `school`, `degree`, `field?`, `startDate?`, `endDate?`, `grade?`, `highlights L` |
| `CERTIFICATION#<id>` | `name`, `issuer`, `issuedOn?`, `expiresOn?`, `credentialUrl?` |
| `DELETION` | The account-deletion request (T12): `username` (Cognito), `status` (`queued` → `deleting` → `done`), `requestedAt`, `ttl` (2 hours after the request). No personal details. While it exists, every write from this user is refused; it outlives any access token, then expires. |

Work history and education are prefilled from the parsed résumé, and the user edits them. Application forms (for example Workday's employment history) are filled from these items.

## 2. `preferences`: what the user wants

| `sk` | Attributes |
|---|---|
| `SEARCH` | `version`, `locations L<{city?, region?, country}>`, `workplace L` (`onsite`, `hybrid`, `remote`), `employmentTypes L` (`full_time`, `contract`, …), `minSalary?` (money), `seniority L`, `excludeKeywords L` |
| `ROLE#<roleId>` | `roleId` (ULID), `version`, `title`, `altTitles L`, `seniority L`, `locations? L` (overrides `SEARCH`), `mustHave L`, `exclude L`, `resumeDocumentId?`, `priority N`, `active B` |
| `COMPANY_RULE#<companyId>` | Later (with the shared company list, [#40](https://github.com/jobdeputy/jobdeputy-archive/issues/40)): per-company rules, `mode` (`limit`, `block`, or `prefer`), `maxJobs N`, `extraCompanyIds L`, `note?`. The one limit for every company is in `CRAWL_SETTINGS` (T08c). |
| `AI_SETTINGS` | T08b2: `version`, `defaultSource` (`platform`, `none` (T08b3), `openai`, or `anthropic`; `stub` in dev stacks). A provider needs a saved key that is not `invalid`; deleting that key sets it back to `platform`. |
| `CRAWL_SETTINGS` | T06c: `version`, `dailyLimit?` (the user's own daily crawl limit, 1 to the admin maximum; absent = the admin default). The limit applied is `min(dailyLimit ?? default, maximum)`, so an admin lowering the maximum always wins. T08c: `companyJobsLimit?` (jobs shown per company, 1 to the admin's `companyJobsMax`; absent = `companyJobsDefault`), applied the same way. |
| `APPLY_SETTINGS` | `mode` (`off`, `review_each`, or `auto_within_rules`; default `review_each`; `auto_within_rules` arrives in Phase 2), `dailyMax N`, `alwaysReview L` (for example `cover_letter`, `custom_questions`), `quietHours? {start, end, timezone}`, `notify {email B}` |

## 3. `documents`: files

Key: `userId`, `documentId` (ULID).

`kind` (`resume` now; `cover_letter`, `transcript`, `portfolio`, or `other` later), `origin` (`uploaded` now; `generated` later), `title`, `fileName`, `mimeType`, `format` (`pdf` or `docx`), `s3Key`, `status`, `isDefault B` (at most one per user), `version N` (user edits only: title and default), `eTag?` (S3 ETag of the file processed), `sizeBytes?`, `error?` (shown to the user), `ttl?` (only while `pending`: 1 day).

`status`: `pending` (upload link issued, waiting for the file and its malware scan) → `processing` → `ready`, or `rejected` (failed the malware scan; the file is deleted) or `failed` (unusable file, scan not possible, or processing error; the file is deleted). A re-upload with a new ETag goes back through `processing`.

- For uploaded résumés: `parsed? {textS3Key, pageCount?, charCount, noText B, truncated B}`. `noText` means the file has no text layer (for example a scanned image PDF). Structured fields (`skills`, `experienceIds`) come with AI later.
- For uploaded résumés (#51): `structured? {s3Key, eTag, promptVersion, coverage, rejections, createdAt}`: the résumé as structured data (`structure-resume`), made on the first Tailor click and kept for the file with that `eTag`; the JSON is in S3 at `…/<documentId>/structured-<eTag>.json` (`structuredKey`).
- For generated documents (#51, decision 0015: tailored résumés, one per company and Tailor click): `origin: generated`, `kind: resume`, `status` `queued` → `processing` → `ready` or `failed`, `title`, `companyKey`, `companyName?`, `jobIds L` (the company's top shown jobs, at most 3, best first), `baseDocumentId`, `aiSource`, `platformRun B` (counted in the free tailoring allowance), `tailoring {calls N (task calls, at most 5 across retries), attempts N, startedAt?, finishedAt?, drafted? B and draftResume? (the kept draft, its scores, and the company's name, stored once per run: a retry only renders it), result? (ok or partial), scores? L<{jobId, base, tailored, missingProven L, missingUnproven L}>, coverage?, baseETag? (the ETag of the base file the draft was made from; PR D: a cover letter uses the version only while the base's file is the same), promptVersion? (user-edit for an edit, agent-draft for an assistant's draft), scoreVersion?, edit? {fromDocumentId} (#124: the user's own edit of a ready version, its résumé in draftResume from the request: scored against the jobs' cached keywords and rendered with no model call), agent? {grantId, platform, usedAt?} (#287: usedAt, when the person used the draft in the app, after which it is theirs; #273: a draft an assistant wrote from the base's structured copy and sent with save_drafts, through the automatic checks (checkTailored) before it was saved; put without aiSource and platformRun, read as none and false, so no model run starts for it; scored and rendered as an edit is, its scores on the version only: never a job's match or materials; the newest 5 drafts per company kept, apart from the person's 10)}`, `generation? {keySource, provider, model, calls, inputTokens, outputTokens}`, `error?` (`TAILORING_ERRORS`). When ready: `s3Key` (the PDF), `fileName` ("Name – Company.pdf"), `sizeBytes`; #249: `approvedAt?`, when the person approved a ready résumé of theirs for automatic applications (`PUT /me/tailorings/{documentId}/approval`: `SET approvedAt` or `REMOVE approvedAt` with `#origin = :generated AND #kind = :resume AND #status = :ready AND attribute_not_exists(pruningAt)` and not an assistant's draft they haven't used, with the audit `tailoring.approved` / `tailoring.unapproved`; an edit is a new version, without it). Not counted in `DOCUMENTS`, never the default, never in `GET /me/documents`; the last 10 ended versions per company are kept, plus every version applied with (`appliedJobIds SS`: the jobs whose application recorded it, #125; `pruningAt`: claimed by pruning, its files removed next, then the item).
- Cover letters (#51 PR D, one job per Write cover letter click): the same item with `kind: cover_letter`, `jobIds` `[jobId]`, `title` ("Cover letter for {job} at {company}"), `baseDocumentId` (the default résumé when asked), `resumeDocumentId?` (the company's newest ready version made from it as its file is now, `tailoring.baseETag` equal to the base's `eTag`, which the letter is written from; absent: the base), and in `tailoring` `drafted? B` and `draftLetter? {contact, company, jobTitle, paragraphs L, from (tailored or base)}` (the checked letter, stored once per run), `promptVersion?`, `agent? {grantId, platform}` (#273: a letter an assistant wrote and sent with save_letter_draft, through the automatic checks (checkLetter) before it was saved; its `draftLetter` set on the request, without `drafted`; put without aiSource and platformRun, so no model run starts for it; rendered as written; never the job's `materials.coverLetterDocumentId`; the newest 3 drafts per job kept, apart from the person's 3); no scores. `error?` codes are tailoring's (`COVER_LETTER_ERRORS` words them). When ready: `s3Key` (the PDF), `fileName` ("Name – Cover letter – Company.pdf"). Counted in the same `MONTH#` `tailoringRunIds`; the last 3 ended letters per job are kept, plus any applied with (`appliedJobIds`, #125).
- Answer drafts (#160, one form's open questions per click in the extension): the same item with `kind: answers`, `jobIds` `[jobId]` (the extension's `jobIdFor`, the job in the list or not), `title` ("Answers for {job} at {company}"), `companyKey`, `companyName`, `baseDocumentId`, `resumeDocumentId?` (as a letter's), `questions L {id, question, maxChars?}` (at most 20; the first 6 drafted), `posting? {title, description}` (the page's text, its first 6,000 characters of description: the drafts' job when it isn't in the list or the list's has no description), `aiRun? {week, month}` (a platform run: where its free AI run was counted, to give it back to), and when ready `answers M` (each question's ID → its checked draft, or null) and `answersResult` (`ok` or `partial`). No file, no scores. Counted as one free AI run in `AIWEEK#` and `MONTH#` `platformRunIds` (beside crawls), never in `tailoringRunIds`. `posting` is removed when the run ends; `ttl` deletes the run 30 days after it was asked for (drafts are for the form at hand; the person's own answers are kept by #119).

## 4. `sources`: pages the user saved

Key: `userId`, `sourceId` (the first 32 hex characters of SHA-256 of `normalizedUrl`, [0007](decisions/0007-crawler.md): the same page cannot be saved twice by one user).

`url` (as submitted), `normalizedUrl` (lowercase host, no fragment or tracking parameters), `label?`, `kind` (`ats_board` once a crawl read it as a job board, T07b; `list` for a list of roles such as a GitHub repository, #50, its `normalizedUrl` then `https://github.com/<owner>/<repo>` in lowercase; otherwise `unknown`; `company_careers`, `aggregator`, and `linkedin_search` later), `ats?` (`greenhouse`, `lever`, `ashby`, `workday`, or `workable` (#64); set by the crawl worker, T07b), `companyHint?` (`companyId`, for single-company pages), `companyConfirmed B`, `active B`, `schedule {type}` (`manual` now; `daily` later), `lastCrawlId?`, `lastCrawledAt?`, `activeCrawlId?` (T06b: set while a crawl of this page is queued or running, so a second submit returns it; replaced if that crawl is finished, missing, or older than 15 minutes), `stats? {lastFound}` (T07b: jobs read by the last successful crawl; `totalJobs` later), `listedJobIds? SS` (T07c: the jobs this page lists as far as its crawls know: exactly what the last complete crawl read, plus what later partial crawls added; newest first, at most 2,000; absent when it lists none).

## 5. `crawls`: crawl runs (stream → crawl worker)

Key: `userId`, `crawlId` (ULID).

`sourceId`, `url` (the normalized URL at crawl time), `trigger` (`user`, `list` (#50: a company crawl a list run queued), `schedule`, or `redrive`), `kind?` (#50: `list` for a list run), `listSource? {kind: github, owner, repo} | {kind: test, url}` (#50: where a list run reads its list; `test` on dev stacks only; never shown by the API), `list? {rows, matched, companiesMatched, companies L of {name, url, matches}, skipped, busy?}` (#50: set once when the list is read: open roles, roles that passed the keyword filter in the US, companies with a match, the companies chosen best first (at most the admin's `listCompanies`), companies above the cut whose site we cannot read yet (a board link we would refuse to crawl counts as unreadable), chosen companies passed over because their board had a crawl in progress), `queuedCount? N` (#50: chosen companies handed on so far, in order), `runningIds? SS` (#50: company crawls queued or running, at most 3; removed by each one's `finish`), `childIds? L` (#50: every company crawl queued, in order), `childrenEnded? N` (#50; a list run's `updatedAt` also moves when one of its company crawls starts an attempt, so a quiet list is a stopped one), `parentCrawlId?` (#50: on a company crawl, its list run), `listShare? N` (#50: on a company crawl, the candidates it keeps and reads descriptions for), `aiSource?` (T08b2: where the crawl's AI work gets its model: `platform`, `none` (T08b3: keyword filter only), or a provider; the user's choice for this crawl, else their default at the time), `aiRun? {week, month}` (T08b3: the free platform run this crawl used, and where it was counted; a failed crawl gives it back), `status` (`queued`, `running`, `succeeded`, `failed`, or `cancelled`), `attempts N`, `startedAt?`, `finishedAt?`, `result? {finalUrl, httpStatus, contentType, bytes, s3Key}` (T06b: the fetched page; `s3Key` is never shown by the API), `stats? {jobsFound, jobsNew, jobsUpdated, pagesFetched, jobsClosed, jobsRelevant, jobsOverLimit, descriptions? {fetched, gone, failed, skipped}, companies? {succeeded, failed}}` (T07b, T07c, T08c; #50: a list run's totals are its company crawls' added up, and `companies` counts them; `pagesFetched` counts requests, not robots.txt, nor postings read for descriptions; `jobsRelevant` the candidates, `jobsOverLimit` those hidden by the per-company limit; T08d3 `descriptions`: postings read for top candidates without one, `gone` closed by a 404 or 410, `skipped` not tried in time), `extraction? {outcome, method?, board?, skipped N, partial? {reason}}` (`outcome` `read` or `no_readable_jobs`; `method` `ats_feed` or `schema_org`; `board` for example `greenhouse:acme`; `reason` `max_jobs`, `max_pages`, `time_budget`, or `page_failed`) (T07b; only on `succeeded`), `error? {code, message}` (`code` from `CRAWL_ERRORS` in `packages/shared`), `lastError? {code, message}` (T06b: the latest retriable failure while a retry is pending), `candidates? L` (T08d: the job IDs the LLM scores, shown ones first, at most the admin's `relevanceMaxJobs`; only crawls with an AI source; never shown by the API. #50: a company crawl keeps its `listShare`, and its list run takes each company's first, then each one's second, and so on), `relevance? {status (running, done, or failed), startedAt, finishedAt?, calls N (task calls stored; at most 6 per crawl), sent L (job IDs already sent: a retried message never sends them again), leaseUntil? and leaseId? (until when, and which delivery (random), holds the run: a duplicate meanwhile skips, a retry after it takes over; its calls and its end name the leaseId), reason? (`RELEVANCE_ERRORS` in `packages/shared`), stats? {candidates, scored, reused, unscored, hidden, overLimit}}` (T08d; its own writes carry `relevance`, which keeps the relevance Pipe from starting again), `llm? {keySource, provider, model, calls, inputTokens, outputTokens}` (T08d: what the crawl's AI work used), `ttl` (180 days).

## 6. `usage`: counters

| `sk` | Attributes |
|---|---|
| `COMPANY#<companyKey>` | T08c: `companyKey`, `shown M<jobId, {p N, t?, s?}>` (the company's shown jobs, at most the user's per-company limit; `p` the matched role's priority, `t` `postedAt`, T08d `s` the LLM's score, to rank them again: scored jobs first, by score), `version N` (each crawl replaces the item only at the version it read). No `ttl`: shown jobs are kept while open; a closed job frees its place. |
| `APPLIED#<companyKey>` | #52 PR E ([0013](decisions/0013-apply-flow-rules.md)): `companyKey`, `applied M<jobId, appliedAt>` (the company's applications in the last 365 days, the longest window an admin can set; the cooldown counts those in the current window; an apply undone before any later stage is taken out), `version N` (replaced whole in the stage change's transaction, only at the version read), `ttl` (365 days after the newest; at once when empty). |
| `AIWEEK#<yyyy-Www>` | T08b3: `platformRunIds SS` (the crawls, and #160 answer drafts, that used a free platform AI run this ISO week; at most `platformRunsPerWeek`), `ttl` (8 weeks). |
| `AI#<yyyy-mm>#<keySource>#<provider>#<modelId>` | T08b3: token use in a month for one model: `keySource` (`platform` or `own`), `provider`, `modelId`, `month`, `calls N`, `inputTokens N`, `outputTokens N`, `runs N`, and per task `task_<task>_calls`, `task_<task>_inputTokens`, `task_<task>_outputTokens` (`-` in a task name becomes `_`). Written in the same transaction as the task's result (T08d). |
| `DAY#<yyyy-mm-dd>` | `crawls N` (T06c), `answerDrafts N` (#160: answer-drafting runs, any AI source; at most 50), `lists N` (#50: list runs, also counted in `crawls`; at most the admin's `listsPerDay`), `keyChecks N` (T08b2: key saves and re-checks, at most 5), `applications N`, `ttl` (7 days). Enforces daily caps. Days are UTC. |
| `MONTH#<yyyy-mm>` | `crawls N` (T06c), `platformRunIds SS` (T08b3: crawls, and #160 answer drafts, that used a free platform AI run this month; at most `platformRunsPerMonth`), `tailoringRunIds SS` (#51: tailored versions on the free platform model this month; at most 10; given back when no model call was made), `applications N`. Token use moved to the `AI#` items. |
| `TAILOR#<companyKey>` | #51: `companyKey`, `activeId?` and `activeSince?`: the company's tailoring run in progress (one at a time; taken over after 60 minutes). |
| `LETTER#<jobId>` | #51 PR D: the same for a job's cover-letter run (`companyKey` is the job's company): one letter per job at a time, beside the company's résumé run. When the run ends it expires a day later (`ttl`, set with `activeId = :id`; taking the lock again removes it), so they never pile up. |
| `ANSWERS#<jobId>` | #160: the same lock for a job's answer-drafting run: one at a time per job, freed when it ends and expiring a day later (`ttl`). |
| `ROLES` | `itemCount N`: the user's target roles. Counted in the same transaction as each create (only while fewer than 10) and delete; corrected once if it ever disagrees with the roles that exist. |
| `DOCUMENTS` | `itemCount N`, `defaultDocumentId?`: counted like `ROLES` (cap 10). A first upload becomes the default only if it claims `defaultDocumentId` in its transaction; a default switch requires the marker it read; deleting the default hands it to the newest `ready` document in the same transaction (#33), or frees it when none is ready. Pending uploads expire without running code, so a count or marker that disagrees with the documents that exist is corrected once, then the create retried. |
| `GRANT#<grantId>#MIN#<yyyymmddhhmm>` | #241 ([0027](decisions/0027-agent-grants-in-a-table-of-their-own.md)): an agent grant's calls in one UTC minute, `type` (`agent_calls`), `calls N` (each `ADD` with a condition below the limit), `ttl` (1 day). Keyed by `grantId`, so a reconnect counts afresh. No transaction touches it. |
| `GRANT#<grantId>#DAY#<yyyy-mm-dd>` | #241 (0027): an agent grant's day, `type` (`agent_calls`), `calls N` (each `ADD` with a condition below its limit), `ttl` (7 days). Days are UTC. A write tool's count is on an item of its own (`#RATINGS#`, `#DRAFTS#`, `#PACKETS#`). |
| `GRANT#<grantId>#RATINGS#<yyyy-mm-dd>` | #273 (0027): an agent grant's ratings that UTC day (`save_ratings`), `type` (`agent_ratings`), `ratings N`, `ttl` (7 days). `ADD` in the ratings' own transaction on condition the day stays within 500 (a generic app: its share). Its own item, apart from `#DAY#`: the call counters' items are never in a transaction, so a call counted at the same time never conflicts with one. |
| `GRANT#<grantId>#DRAFTS#<yyyy-mm-dd>` | #273 (0027): answers an agent grant saved to the person's questions that UTC day (`save_answers`) and résumé and cover-letter drafts it saved (`save_drafts`, `save_letter_draft`, one each), `type` (`agent_drafts`), `drafts N`, `ttl` (7 days). `ADD` in the write's own transaction on condition the day stays within 30 (a generic app: its share); only answers actually added count. |
| `GRANT#<grantId>#PACKETS#<yyyy-mm-dd>` | #273 (0027): application packets an agent grant got that UTC day (`application_packet`), `type` (`agent_packets`), `packets N`, `ttl` (7 days). `ADD 1` in the packet's own transaction on condition the day stays within 20 (a generic app: its share, half). |
| `PACKET#<packetId>` | #273 (0027): an application packet issued to an assistant (`application_packet`, manual mode): `type` (`agent_packet`), `packetId` (ULID), `jobId`, `grantId`, `platform`, `issuedAt`, `resumeDocumentId?` and `coverLetterDocumentId?` (the versions in it: those applying records, the job's `materials`; only when the grant has `documents:read`), each with `resumeReady?` / `letterReady?` (whether it had its downloads when issued), `questionsVersion?` and `applicantVersion?` (the `QUESTIONS` and `APPLICANT` versions read, 0: none saved; only when the grant has `profile:read`), `ttl` (30 days). Only what was actually issued. Put on condition it is absent, with the day's count, the `agent.packet` audit entry and the grant's guard. What `record_application` checks a `packetId` against (the caller's own, for that job); it copies this evidence onto the job (`jobs.appliedPacket`) when it records, so the 30 days never lose what #248's streak compares (no change since the packet). |
| `GRANT#<grantId>#AUTO` | #248 ([0028](decisions/0028-auto-apply-for-one-trusted-agent.md)): auto-apply's progress for an agent grant, what agent calls change (the MCP function writes nothing on a grant but `lastUsedOn`): `type` (`auto_apply`), `grantId`, `platform`, `streak L<{jobId, companyKey, title, companyName?, packetId, issuedAt, recordedAt}>` (the clean applications in a row, oldest first: distinct jobs and companies; at most 30, the first kept), `resetAt?`, `resetReason?` (a record that wasn't clean: `no_packet`, `other_grant`, `draft_changed`, `draft_not_ready`, `answers_changed`, `too_soon`), `pausedAt?`, `pausedReason?` (`auto_undone`; #249: `agent_failure`, `reservation_expired`, `late_record`, `auto_mismatch`), `version N`, `updatedAt`, `ttl` (180 days after the last write), `schemaVersion`. `PutItem` at the version read (`#version = :expected`, or `attribute_not_exists(#userId)` for the first), in the stage change's own transaction: an assistant's apply (`record_application`, or `set_application_stage` new → applied) is judged clean (added) or not (the streak emptied, `resetAt` set); an undone apply takes its job out. Only for platforms that can be eligible (never local or shared ones). #249: a pause an agent call causes (`report_auto_apply_failure`, an expired reservation found by the sweep, a late or mismatched `record_application`) is a `PutItem` at the version read, in one transaction with its `grant.auto_apply_paused` audit entry (at most 3 tries). |
| `GRANT#<grantId>#AUTO#RES#<autoApplyId>` | #249 (0028): one automatic application's reservation: `type` (`auto_apply_reservation`), `autoApplyId` (ULID), `grantId`, `platform`, `jobId`, `packetId`, `reservedAt`, `expiresAt` (+1 hour), `state` (`reserved` → `committed` by `record_application`, `failed` by `report_auto_apply_failure`, or `expired` by the sweep), `recordedAt?`, `endedAt?`, `ttl` (7 days). Put with `attribute_not_exists(userId)` in the automatic packet's own transaction (after the audit entry, with the day's count, the grant's guard last). Committed in the stage change's own transaction (`SET #state = :committed, recordedAt` with `#type = :type AND #state IN (:reserved, :expired)`: a late record still commits). Failed or expired: `SET #state, endedAt` with `#state = :reserved`, the day's count given back in the same transaction when still its UTC day. Listed with `Query` `begins_with(sk, GRANT#<grantId>#AUTO#RES#)` (consistent): the sweep before each automatic packet, and the grants page (one still `reserved` past `expiresAt` reads as paused). |
| `GRANT#<grantId>#AUTO#DAY#<yyyy-mm-dd>` | #249: the grant's automatic applications in a UTC day: `type` (`auto_apply_day`), `reserved N`, `ttl` (7 days). `ADD #reserved :one` with `attribute_not_exists(#reserved) OR #reserved <= :room` (the person's cap less one, at most 5) in the reservation's transaction (its failed condition is the day's cap); `ADD #reserved :minus` with `#reserved > :zero` when a reservation of the day fails or expires. |
| `AUTO_APPLY_RESET` | #248 (0028): the person's last edit that resets every assistant's streak: `type` (`auto_apply_reset`), `resetAt`, `reason` (`person_edited`). `UpdateItem` `SET #type, #resetAt, #reason` (no condition), before the edit itself: a changed or removed saved answer (`PUT /me/questions`; adding one is not an edit), the application answers (`PUT /me/applicant`), an edited tailored résumé (`POST /me/tailorings/{documentId}/edits`). Clean records from before it no longer count. No `ttl`. |
| `GRANT#<grantId>#READ#<yyyy-mm-dd>#<kind>` | #274 (0027): the mark that the grant's one `agent.read` audit entry for that UTC day and kind (`profile` or `documents`) is written: `type` (`agent_read`), `ttl` (7 days). Put on condition it is absent, in one transaction with the audit entry. An item of its own, not on the DAY item, so no transaction touches the counters. |
| `ACTIVE` | `crawlIds SS`: the user's queued or running crawls. Added in the crawl request transaction (only while fewer than the admin's `maxActive`), removed in the transaction that ends the crawl; a submit that finds the set full first frees IDs of crawls that are finished, gone, or stale. |

**How the per-company limit works (T08c):** "company" is the job's `companyKey` until the shared company list exists ([#40](https://github.com/jobdeputy/jobdeputy-archive/issues/40)). It is a snapshot, not a count over time: after the code filter, each crawl ranks the company's candidates it read together with the shown jobs other pages listed (by role priority, then the newest posting; T08d ranks by score). The best, up to the limit, are `counted`; the rest `over_limit` (hidden and kept 7 days, ranked again on the next crawl). Jobs the crawl read and dropped leave the list; closed jobs free their places. The replace is conditional on `version`, so two crawls at once stay exact.

## 7. `audit`: audit history (renamed from `events`, [0007](decisions/0007-crawler.md))

Key: `userId`, `auditId` (ULID, so entries are ordered by time). Written in the same transaction as the action it records; never changed; erased only with the account.

`name`: every change to the user's data (T06d), written in the same transaction as the change; a failed change writes none:

- by the user: `profile.saved`, `profile.skillAdded`, `applicant.saved`, `voluntary.saved` (#53: no values, only the new version), `search.saved`, `role.created`, `role.updated`, `role.deleted`, `document.upload_started`, `document.renamed`, `document.default_changed`, `document.deleted`, `crawl.requested`, `crawl_limit.changed`, `report.sent` (#164: no words, only its ID);
- by the system: `document.ready`, `document.rejected`, `document.failed`, `crawl.succeeded`, `crawl.failed`;
- not recorded: account deletion (it erases the history too) and internal steps (a document starting processing, a crawl attempt starting).

Other attributes: `entity {type, id}`, `actor` (`user` or `system`), `summary` (short, for example `Crawl failed: jobs.example.com (blocked)`), `detail? M` (IDs, codes, and sizes only), `ttl` (1 year).

`name` (for example `crawl.started`, `job.found`, `rule.changed`, `application.submitted`), `entity {type, id}`, `actor` (`user`, `system`, or `automation`), `summary`, `detail? M` (never secrets or sensitive answers), `ttl` (1 year).

## 8. `jobs`: jobs found for the user

Key: `userId`, `jobId`. One shape for every job, whatever it was read from (a job-board feed, schema.org data, or later an LLM); each source's own format is converted into these fields ([0008](decisions/0008-job-extraction.md)).

`jobId` is the first 32 hex characters of SHA-256 of `dedupeKey`, the best available posting key:

1. `ats:<companyKey>:<externalId>`: the job board and its posting ID (the title or link can change; the job is the same);
2. otherwise `url:<jobUrl>` (normalized, tracking parameters dropped);
3. otherwise `text:<companyKey>|<title>|<first location>` (lowercase), only when one link lists several jobs.

So the same job is stored once per user, and a re-crawl updates it.

**A re-crawl sets what it read and never removes a posting field it did not read**: a board's list can carry less than the posting itself (no description, "3 Locations"), so a missing field is not evidence it went away. **Required** means every saved job has it: a listing without a title or a usable link is skipped and counted, never saved. **Optional** attributes are absent (not `null`) until known. Later tasks only add attributes; they never change a required one.

### Posting: read from the site (built in T07b)

| Attribute | Type | Required | Notes |
|---|---|---|---|
| `dedupeKey` | S | yes | See above |
| `title` | S | yes | Plain text, at most 300 characters |
| `jobUrl` | S | yes | The posting's page; `http(s)` only, passing the crawl URL rules (no private addresses, credentials, or LinkedIn) |
| `companyKey` | S | yes | Who is hiring, until the shared company list exists ([#40](https://github.com/jobdeputy/jobdeputy-archive/issues/40)): `greenhouse:acme`, `lever:acme`, `ashby:acme`, `workable:acme` (#64), `workday:<host>/<site>`, or `site:<domain>`. Lowercase. |
| `locations` | L | yes, may be empty | `{text, city?, region?, country?}`: `text` as the site wrote it; the parts only when the site gives them; `country` only as an ISO 3166 alpha-2 code. At most 20. Empty when the list only says "3 Locations". |
| `contentHash` | S | yes | Hash of what the user reads except the description (title, company, places, workplace, type, salary, apply link); a change, or a new `descriptionHash`, means re-score |
| `companyName` | S | no | As the site wrote it, at most 200 characters. Lever, Ashby, and Workday lists do not give it, nor a Workable posting read alone (#64); the app then shows the board. |
| `companyId` | S | no | Resolved from `companyKey` once `companies` exists ([#40](https://github.com/jobdeputy/jobdeputy-archive/issues/40)) |
| `applyUrl` | S | no | Only when it differs from `jobUrl`; same rules |
| `ats` | S | no | `greenhouse`, `lever`, `ashby`, `workday`, or `workable` (#64); absent for a company's own site |
| `externalId` | S | no | The board's posting ID (Workday: the requisition ID) |
| `workplace` | S | no | `onsite`, `hybrid`, or `remote` |
| `employmentType` | S | no | `full_time`, `part_time`, `contract`, `internship`, or `temporary` |
| `salary` | M | no | A range, unlike the single-amount money convention: `{min?, max?, currency, period}`, at least one amount; `currency` ISO 4217; `period` `year`, `month`, `week`, `day`, or `hour`. Never converted. |
| `description` | S | no | Plain text (never HTML), at most 32,000 characters. Absent when the list has none (Greenhouse, Workday): fetched later for relevant jobs only (T08). |
| `descriptionTruncated` | B | no | Set with the description: `true` when it was cut |
| `descriptionHash` | S | no | Hash of the description, set with it. Kept apart from `contentHash` because a board's list has no description: re-crawling it must not look like a change to a job whose description was fetched later. |
| `postedAt` | S | no | ISO 8601; absent when unknown or implausible (Workday's "30+ days ago") |

### Discovery: where and when it was found (T07b, T07c)

| Attribute | Type | Required | Notes |
|---|---|---|---|
| `sourceIds` | SS | yes, until closed | The saved pages that currently list it (a string set, so saving again adds nothing). A complete crawl of a page that no longer lists it removes that page; absent once no page lists it. |
| `firstCrawlId`, `lastCrawlId` | S | yes | |
| `firstSeenAt`, `lastSeenAt` | S | yes | |
| `extraction` | M | yes | `{method, version}`: `ats_feed` or `schema_org` now; `llm` later ([T07d](https://github.com/jobdeputy/jobdeputy-archive/issues/41)) |
| `closedAt` | S | no | Set when no saved page lists it any more (T07c: after complete crawls, never partial ones), or (T08d3) its posting answered 404 or 410 when its description was read, though its board still lists it; removed when a crawl lists it again |

### Fit for the user (T08 and later)

Designed with the LLM work; the shapes below are the layout, not final.

| Attribute | Type | Required | Notes |
|---|---|---|---|
| `relevance` | M | no | T08d, the LLM's score: `{score N, bestRoleId?, reasons L, model, promptVersion, inputsHash, scoredAt}`. `score` 0–100; `bestRoleId` one of the user's roles; at most 3 short `reasons` (from `relevance@v2`, never one that quotes a short ID such as `r1`: those are dropped, #62; nor, #170, one that credits the person with a skill only the job names); `promptVersion` for example `relevance@v2`; `inputsHash` over `contentHash`, `descriptionHash`, the profile the model saw, and the prompt version (a re-crawl scores the job again only when it changes). A score below the admin's `relevanceMinScore` (default 30) sets `filter.state` to `not_relevant` and adds the reason `llm_low_score`; the others rank the company's shown jobs by score. |
| `agentRating` | M | no | #273 ([0027](decisions/0027-agent-grants-in-a-table-of-their-own.md)): the person's assistant's own rating (`save_ratings`): `{score N (0–100), reasons L (at most 3, each at most 200 characters), platform, ratedAt}`. Kept apart from `relevance`: it never hides a job, orders Matches or spends a platform run. Written with `SET agentRating` on condition the job exists, in one transaction with the grant's day count, the `agent.rated` audit entry and the grant's guard. |
| `match` | M | no | #51 (decision 0015): the tailored résumé made for it, against the job (the "ATS score", computed in code): `{resumeDocumentId, score N or null, base N or null (the base résumé's), missing L, version N (`MATCH_SCORE_VERSION`), scoredAt}` |
| `keywords` | M | no | #51: the job's keywords, cached: `{descriptionHash, promptVersion, terms L<{term, kind, required}>}`; asked again when the description or prompt changes |
| `materials` | M | no | Documents made for this job: `{resumeDocumentId?, coverLetterDocumentId?}` (#51 sets `resumeDocumentId`, PR D `coverLetterDocumentId`; each write keeps the other). The files are `documents` items (`origin: generated`, `baseDocumentId`, `jobIds`), so they are listed, versioned, and deleted with the account like any document. |
| `filter` | M | no | T08c, the free code filter: `{state (candidate or not_relevant), roleIds L (roles it matched), reasons L, priority N (the best matching role's), version N}`. Reasons: `title_match`, `headline_match`, `skill_in_title`, `no_target_roles` (kept); `title_no_match`, `seniority`, `place`, `workplace`, `employment_type`, `salary_below`, `excluded_word:<word>` (dropped); T08d `llm_low_score` (dropped by the LLM's score, after the crawl). Set on every crawl that reads the job. |
| `limitState` | S | no | T08c, candidates only: `counted` (shown, within the company's limit) or `over_limit` (hidden). Absent for `not_relevant` jobs. |
| `ttl` | N | no | T08c, epoch seconds: set when a job is hidden (`not_relevant` or `over_limit`; kept from when it was first hidden), or closes with `status` `new`; removed when it is shown again. Never set for a job the user acted on. Expiry days: the admin's `jobExpiryDays` (default 7). |
| `companyNeedsReview` | B | no | With the shared company list: set when the company cannot be resolved |

### The user's own fields (T07b)

A re-crawl updates only the posting and discovery groups; it never overwrites these.

| Attribute | Type | Required | Notes |
|---|---|---|---|
| `status` | S | yes | The job's stage (#52, [0016](decisions/0016-applications-are-job-stages.md)): `new` (on first save; shown in Matches), then, set by the user: `applied`, `interviewing`, `offer`, `rejected`, or `withdrawn` (shown in Applications). Back to `new` undoes an apply (only from `applied`). |
| `appliedAt` | S | no | #52: when the user said they applied; kept through later stages, removed when the apply is undone. The `applied` index's sort key, so only applied jobs are in it. |
| `stageAt` | S | no | #52: when the stage last changed |
| `appliedResumeId` | S | no | #52: the tailored résumé (`materials.resumeDocumentId`) the job had when the user applied |
| `appliedCoverLetterId` | S | no | #125: the cover letter (`materials.coverLetterDocumentId`) the job had when the user applied |
| `appliedPacket` | M | no | #273 (`record_application`): the application packet the person applied with, copied from `usage` `PACKET#` in the stage change's own transaction: `{packetId, issuedAt, grantId, platform, resumeDocumentId?, resumeReady?, coverLetterDocumentId?, letterReady?, questionsVersion?, applicantVersion?, questionsVersionAtRecord?, applicantVersionAtRecord?, confirmedBy, recordedAt, recordedGrantId, recordedPlatform}`. The packet's own fields as issued; `…AtRecord`, the `QUESTIONS` and `APPLICANT` versions when the apply was recorded (consistent reads, only where the packet had them), so #248 can tell whether an answer changed since; `recordedGrantId` and `recordedPlatform`, the grant that recorded it (another app may; never refused). `confirmedBy` `person`: the person's submit as their assistant reported it, not verified by JobDeputy; `auto` (#249): an application the assistant sent under auto-apply, with `autoApplyId` (its reservation), never in a streak, and its undo pauses auto-apply. Kept as long as the job (the packet's record expires after 30 days): what #248's streak compares (`judgeRecord`: the recording grant's own packet, the résumé and letter applied with the packet's and ready, the answer versions unchanged, recorded at least the admin's `autoApplyMinGapSeconds`, default 300, after the packet). Removed on undo, with `appliedAt`. Not in any view the app shows. |
| `starred` | B | yes | `false` on first save |
| `notes` | S | no | The user's own text |
| `applicationId` | S | no | Phase 2 |

### Designed with the shared catalog ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md); not built)

Two optional attributes, added when their issues build them. A job without them reads as today's. A job that is not crawled (`catalog`, `pasted`, `agent`) cannot carry every attribute this section requires today (a crawl ID, `sourceIds`, a `jobUrl` that passes the crawl rules). Which of them become conditional on `origin`, how `jobId` is built for pasted text, and whether `schemaVersion` goes up, is decided by #374 and #385 in their own research steps; until then these values are reserved.

| Attribute | Type | Required | Notes |
|---|---|---|---|
| `origin` | S | no | How the job reached the person: `crawl` (today's crawl; also what a missing value means), `catalog` (answered from the catalog with no crawl, #374; it always has `catalogRef`), `pasted` (the person pasted its text, #385) or `agent` (their assistant handed it over, #386). A pasted or handed-over job is never copied into the catalog. |
| `catalogRef` | M | no | `{boardKey, jobId}`: the catalog job this one is (#374, #385, #386). Set when a pasted link, pasted text or a handed-over job matches a catalog job; the person can remove a wrong match. |

### Example (abridged)

```jsonc
{
  "userId": "…", "jobId": "bead180324ab962b9b6f84408d10f120",
  "type": "job", "schemaVersion": 1, "createdAt": "2026-09-30T10:00:00Z", "updatedAt": "2026-09-30T10:00:00Z",
  "dedupeKey": "ats:greenhouse:acme:4001001",
  "title": "Backend Engineer", "companyName": "Acme Robotics", "companyKey": "greenhouse:acme",
  "locations": [{ "text": "Dublin" }],
  "jobUrl": "https://job-boards.greenhouse.io/acme/jobs/4001001",
  "ats": "greenhouse", "externalId": "4001001", "postedAt": "2026-09-03T17:30:34.000Z",
  "contentHash": "…",
  "sourceIds": ["…"], "firstCrawlId": "01K…", "lastCrawlId": "01K…",
  "firstSeenAt": "2026-09-30T10:00:00Z", "lastSeenAt": "2026-09-30T10:00:00Z",
  "extraction": { "method": "ats_feed", "version": 1 },
  "status": "new", "starred": false
}
```

## 9. `companies`: shared company list (public, per cell)

Deferred to the first feature that needs a resolved company, such as company rules ([0008](decisions/0008-job-extraction.md), [#40](https://github.com/jobdeputy/jobdeputy-archive/issues/40)). Until then jobs carry `companyKey`.

Key: `companyId` (a slug, for example `amazon`).

This table is about who an employer is. The boards the shared catalog visits are in [`catalog-boards`](#19-catalog-boards-the-boards-the-shared-catalog-visits-0034), not here: one employer can have several boards, and a board is not always one employer ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md)).

`name`, `normalizedName`, `domains L`, `parentCompanyId?`, `atsBoards L<{ats, slug}>`, `careersUrl?`, `createdBy` (`parser`, `llm`, or `curated`), `confidence N`, `verified B`, `mergedInto?` (set when a duplicate is merged later, so old references still resolve).

## 10. `company-aliases`

Key: `alias` (a normalized name, domain, or ATS board, for example `aws`, `amazon.jobs`, or `greenhouse:stripe`).

`companyId`, `kind` (`name`, `domain`, or `ats_board`), `createdBy`, `confidence N`.

## 11. `answers`: reusable screening answers (Phase 2)

Key: `userId`, `answerId` (a hash of the normalized question, so the same question is stored once).

`question`, `category` (`work_authorization`, `compensation`, `availability`, `experience`, `motivation`, or `custom`), `answerType` (`text`, `yes_no`, `choice`, `number`, or `date`), `answer`, `options? L`, `scope` (`global`, or a `companyId`), `source` (`user` or `llm_suggested`), `approved B` (LLM suggestions are used only after the user approves them), `useCount N`, `lastUsedAt?`.

Sensitive questions (gender, ethnicity, veteran status, disability) are never stored here; see `vault`.

## 12. `applications`: Phase 2 (stream → apply worker)

Key: `userId`, `sk`. One application and its steps share a prefix, so `begins_with(sk, "<applicationId>")` returns the application with its full trace.

| `sk` | Attributes |
|---|---|
| `<applicationId>` | `jobId`, `companyId?`, `status` (`draft`, `awaiting_review`, `queued`, `in_progress`, `needs_input`, `submitted`, `failed`, `cancelled`, or `withdrawn`), `mode` (`manual`, `assisted`, or `auto`), `approvedAt?`, `documents {resumeId, coverLetterId?}`, `answers L<{question, answerId?, source}>` (references, not sensitive values), `siteLoginRef?` (a `vault` key), `attempts N`, `submittedAt?`, `confirmation? {reference?, screenshotS3Key?}`, `error? {code, message}`, `outcome?` (`no_response`, `rejected`, `interview`, or `offer`; set by the user), `outcomeAt?` |
| `<applicationId>#STEP#<ulid>` | `action` (`open`, `login`, `fill`, `upload`, `answer`, `review`, or `submit`), `status`, `detail`, `screenshotS3Key?`, `llm? {calls, inputTokens, outputTokens}` |

## 13. `vault`: encrypted secrets (Future)

Key: `userId`, `sk`. Values are encrypted in the application before they are written. The encryption design (KMS, which needs a cost exception under [0005](decisions/0005-pre-launch-cost-guardrails.md)) is decided when this table is built.

| `sk` | Attributes |
|---|---|
| `SITE_LOGIN#<domain>` | `username`, `ciphertext` (password), `createdBy` (`user` or `automation`, for example a Workday account created while applying), `lastLoginAt?` |
| `SENSITIVE` | `ciphertext` of `dateOfBirth` and the voluntary equal-opportunity answers (gender, ethnicity, veteran status, disability). Equal-opportunity answers default to "decline to answer". |

## 16. `ai-keys`: the user's own AI keys (T08b2, [0009](decisions/0009-llm-architecture-and-own-keys.md))

Key: `userId`, `provider` (`openai`, `anthropic`; `stub` in dev stacks only, for integration tests). Replaces the planned `vault` `AI_KEY#<provider>` item.

`ciphertext B` (the key encrypted with the cell's KMS key from the keys stack, encryption context `{userId, provider}`; only the key API encrypts, only the key-check worker and later the LLM workers decrypt; never returned or logged), `last4`, `modelId`, `status` (`checking`, `valid`, or `invalid`), `reason?` (why `invalid`: `rejected`, `model-not-found`, `no-credit`, `model-refused`, or `check-failed`), `checkId` (the current check; a result is recorded only for it), `consentAt` (the user agreed to send job data to the provider when saving), `checkedAt?`.

Audit entries: `ai_key.saved`, `ai_key.check_requested`, `ai_key.checked` (system), `ai_key.deleted`, `ai_settings.changed`. None holds the key or its last 4 characters.

## 17. `reports`: a person's reports of a problem (#164, [0024](decisions/0024-reports-in-their-own-table.md))

Key: `userId`, `reportId` (ULID). `type` (`report`), `description` (≤ 2,000), `path` (the page's path: printable ASCII, no query or fragment), `appVersion?`, `userAgent?`, `requestIds L` (≤ 5, the last API calls'), `errors L` (≤ 5, ≤ 300 each: message and first frame), `client` (`web` or `extension`, the token's), `createdAt`, `ttl` (180 days), `schemaVersion`. Never form answers, résumé text, or the email. Deleted with the account. Audit entry: `report.sent` (its ID only).

The day's count is in the same table, `reportId = DAY#<yyyy-mm-dd>`: `type` (`report_day`), `count` (at most 5), `ttl` (7 days), so the reports API's role never touches `usage`.

## 18. `agent-grants`: what each AI agent may do for the person (#236, [0027](decisions/0027-agent-grants-in-a-table-of-their-own.md))

Built in #236 (the repository, `packages/db/src/grant-repository.ts`; the routes come with #237 and #238). Key: `userId`, `sk` (`GRANT#<platform>`): one live grant per person per agent platform. `type` (`grant`), `grantId` (ULID, new on every reconnect), `platform` and `clientId` (from the client registry in `packages/shared`), `scopes SS` (what the person ticked), `catalogVersion N` (the scope catalogue it was approved under: adding scopes never widens an old grant), `status` (`active` or `revoked`), `version N` (bumped on every change except `lastUsedOn`; the write guard checks it), `createdAt`, `updatedAt`, `lastUsedOn` (a UTC date: set when the grant is made, then at most once a day, conditional on `attribute_exists(lastUsedOn) AND lastUsedOn >= :cutoff AND lastUsedOn < :today`, so it never makes an item or revives an expired grant), `revokedAt?`, `revokedBy?` (`person` or `deletion`), `limits? M` (overrides of the SSM defaults), `autoApply? M` (#248, [0028](decisions/0028-auto-apply-for-one-trusted-agent.md): the person's setting, written only by the web routes: `state` (`on`, `off` or `paused`), `enabledAt?` (when last turned on), `unlockedAt?` (when first turned on), `cleanStreak? L` (the 10 applications behind the last turning on, as the streak keeps them), `pausedAt?`, `pausedReason?` (`scopes_cut`), `changedAt`; #249 adds `minScore`, `dailyCap`, `roles`, `companies`, `locations`, `ruleIds`; removed on revoke), `schemaVersion`. No `ttl`.

- **Expiry** is read, not stored: `lastUsedOn` older than 90 days, or missing, reads as expired (fail closed; one cutoff constant for this and the daily update's `:cutoff`) (the design's `createdAt` fallback isn't needed, as `lastUsedOn` is set at creation). An item with no `status` (a stray partial write) reads as absent, so reconnect replaces it.
- **Reconnect** replaces the item with a new `grantId`, on condition that it is absent, has no `status`, is revoked, or is expired.
- **Write guard:** an agent's write includes a `ConditionCheck` on this item, `#status = :active AND grantId = :grantId AND version = :version` (`grantGuard`), last in its transaction, so each other item keeps its place; a failed guard is `GrantGuardError` (`consent_required` to the agent). `grantId` too, so a reconnected grant never passes an old one's guard. Today: a stage change (`setStage`), a search (`CrawlRepository.request`), and (#273) an assistant's skills (`ProfileRepository.setSkills`), answers (`addAgentAnswers`), ratings (`saveAgentRatings`) and application packets (`issueAgentPacket`); each new agent write takes it too.
- **Audit:** `grant.created`, `grant.scopes_changed`, `grant.revoked`, `grant.auto_apply_changed`, `grant.auto_apply_paused`. Agent writes carry `client` `mcp` (as today), plus `platform` and `grantId`; agent reads of profile and documents get one `agent.read` line per grant, per UTC day and kind (`profile`, `documents`; #274); an assistant's ratings, one `agent.rated` line per call (#273); an application packet, one `agent.packet` line (`jobId`, `packetId`; #273).
- **Auto-apply (#248, 0028):** the state is worked out on each read, from the grant's `autoApply` (the person's), the grant's progress (`usage` `GRANT#<grantId>#AUTO`, what agent calls changed) and the person's last resetting edit (`usage` `AUTO_APPLY_RESET`): locked (fewer than 10 clean in a row, or a local or shared platform, never eligible), available (the streak met), on (`enabledAt`, with no reset and no pause since), paused (`autoApply.state` `paused`, or the progress's `pausedAt` after `enabledAt`). A reset after `enabledAt` returns it to locked. Turning on (`PUT /me/grants/{platform}/auto-apply`) is one transaction: `UpdateItem` `SET #autoApply = :setting, version = version + :one, updatedAt` with the grant's condition (`#status = :active AND grantId = :grantId AND version = :expected AND lastUsedOn >= :cutoff`), the `grant.auto_apply_changed` audit entry, and a `ConditionCheck` on each progress item as read (`#version = :version` or `#resetAt = :resetAt`; absent: `attribute_not_exists(#userId)`). #249: the person's rules are `autoApply.rules` (`{minScore 85–100, dailyCap 1–5, roles L, companies L, locations L}`, defaults 85, 5 and none), set with `PUT /me/grants/{platform}/auto-apply/rules` (the same update, recent sign-in) and kept through off and on; a reservation still `reserved` past its hour reads as paused (`reservation_expired`) from its `expiresAt` when after `enabledAt`. A scope cut while on sets `#autoApply.#state = :paused`, `#autoApply.#pausedAt`, `#autoApply.#pausedReason`, `#autoApply.#changedAt` in the scope change's own update (with `attribute_exists(#autoApply)`) and adds `grant.auto_apply_paused`.
- Deleted with the account. The counters are `GRANT#` items in `usage`.

## 19. `catalog-boards`: the boards the shared catalog visits ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md))

Created in #369, with its repository (`catalog-board-repository.ts`). The planner (#371, twice an hour) scans it and queues visits; the visit worker (#372) comes next. A queued board reaches the FIFO queue `<stack>-catalog-visits.fifo` as `{boardKey, visitId, seq}` in the message group of its `lane` (content-based deduplication); `seq` arrives as a string of digits (`"1"`), as the Pipe copies the stream's number. The queue keeps a message 47 hours, just under the 48 after which the planner takes a visit back, so a taken-back visit's first message is gone. Another write to a waiting board more than 5 minutes later sends a copy, which the worker drops (it finds nothing to take). On dev stacks, the test route `POST /test/catalog-plan` writes and removes boards keyed `greenhouse:jd-test-<uuid>` (never counted in `META#boards`, never sent to the queue by the Pipe, never planned by the scheduled planner). Shared by everyone, and it holds **no user ID**, so it is not on the account-deletion list (`infra/test/catalog.test.ts` checks that no catalog table has a `userId` key, and that no role reaching it reaches user data). How it is used: [flows/catalog.md](flows/catalog.md).

Key: `boardKey`: `greenhouse:acme`, `lever:eu:acme`, `workday:<host>/<site>`, and `workday:<host>/<tenant>/<site>` on Workday's shared host (`wdN.myworkdaysite.com`). It is the value a per-person job carries as `companyKey`, except on that shared host, where `companyKey` keeps its old form without the tenant so that nothing a person has saved changes ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md)). A new adapter adds its own prefix. A key is lowercase and never holds `#`, a space, a control character, `"` or `\` (the Pipe copies it unescaped into the visit message's JSON). Time to live: `ttl` (only the `ROBOTS#` and `LANE#` items carry one, and the dev test route's boards, an hour after they are made; DynamoDB deletes late, so a reader treats an item past its `ttl` as absent). Stream: the new image, to request visits. A Pipe passes an item whose `visit.state` is `queued` and whose `discoveredBy` is `seed`, `list` or `user`; the planner queues only such boards and reports any other. A write that sets `queued` raises `visit.seq` and is conditional. The planner needs the state to be `idle` (it also takes a visit lost for over 48 hours) and a `status` of `new`, `ok`, `failing` or `blocked`, or `opted_out` with open jobs left (`reason: close`). The API needs `idle` and a `status` of `new` or `ok`; it may set a `removed` board back to `new` in the same write, at most once in 30 days (`revivedAt`). A worker continuing its own long visit needs `running` with its own `visitId`. The worker takes a visit with a conditional write from `queued` to `running` for its `visitId` and `seq`, so an out-of-date message, or a second copy sent because another attribute of a waiting item was written, takes nothing and is dropped. A message that finds its own `visitId` and `seq` already `running` is a redelivery after a failed run (the lane delivers one message at a time): it takes the visit over and resumes from `cursor`. The worker's last write never replaces a `status` of `opted_out`, `paused` or `removed`.

| Attribute | Notes |
|---|---|
| `adapter`, `ref` | Which source adapter reads it, and that adapter's parameters (slug, host, site) |
| `lane` | The politeness lane, used as the visit queue's message group: the host the adapter calls for this board (lowercase, at most 128 characters, SQS's limit for a group; `addBoard` refuses another) |
| `name?`, `homeCountry?`, `employerKey?` | `homeCountry` (ISO 3166 alpha-2) is where most of its jobs are, and picks the visit times. `employerKey` waits for the employer table (section 9) |
| `status` | `new` (not checked yet), `ok`, `failing`, `blocked` (the site refuses us: tried weekly, its jobs close after 30 days, then tried monthly), `opted_out` (the employer asked us to stop: set by the runbook script whatever the visit state; one last visit closes its jobs without a request, then it is never visited), `paused`, `removed` |
| `tier` | `hot`, `daily`, `quiet` or `failing`: how often it is visited |
| `visit` | `{state, visitId, seq N, reason, queuedAt, startedAt?, cursor?}`; `startedAt` is when the worker took it (#372), and a running visit counts as lost 48 hours after it (a queued one, 48 hours after `queuedAt`); `state` is `idle`, `queued` or `running`; `reason` is `schedule`, `user`, `details` (descriptions only, no list), `reclassify` (no request to the site: the stored jobs are classified again) or `close` (an opted-out board's last visit: no request, closes its open jobs). A long visit continues with the same `visitId` and `reason` and the next `seq`; `cursor` marks a continuation. Writing `queued` is how a visit is requested |
| `nextVisitAt`, `lastVisitAt?`, `lastCompleteAt?`, `lastChangeAt?` | `lastCompleteAt` is the "last seen" time of all its open jobs, so open jobs are never rewritten to say they are still there (0018) |
| `etag?`, `listHash?` | The validator from the last complete read, to skip a board that has not changed. Removed while a close is pending, whenever the board's jobs are closed without a list read (blocked or failing for 30 days, opted out), and when a `removed` board is revived |
| `pendingClose?` | `{visitId, at, count}`: the mass-close guard held a close back. The held-back job IDs are in S3 (`catalog/pending/`), kept until this is cleared; the next full read, at the next wave, closes only the jobs missing from both reads |
| `failures`, `lastError?` | Failed visits in a row, and the last failure's code |
| `failingSince?`, `notNows? N` | #372. When the board became `failing` or `blocked`: its jobs close 30 days after this, not after its last complete read, so time with the catalog off does not count. And how many visits in a row ended "not now" (429, 503, robots.txt not reachable): after 12, about a week of waves, each further one counts as a failed visit. A complete read removes both, and so does the visit that makes the board `removed`; any other answer from the host removes `notNows` |
| `counts` | Open jobs, in total and per field; and `detailsWanted`, the jobs still waiting for a description, so that an unchanged board is still visited for them |
| `closeQueuedAt?` | #371: when the planner last queued an opted-out board's closing visit; it queues one at most once a day, so a closing visit that left jobs open is not queued again on every run |
| `detailsRequested SS?` | Job IDs whose description a person's search needs though the field is not launched; added by the API whatever the visit state; a visit removes only the IDs it fetched or found gone. The planner queues a visit for them at most once a day (`detailsQueuedAt`), and only for a `new` or `ok` board. Also added by the publisher's weekly repair for a missing description file. At most 100 |
| `revivedAt?` | When a pasted link last set this board back from `removed` to `new` (at most once in 30 days) |
| `discoveredBy`, `discoveredAt` | How we learned of the board, never who (`test` only for the dev test route's boards, which the visit Pipe never passes): `seed` or `list` (a stage's board list, added by the maintainer's script) or `user` (a person's link, after their crawl read it) |

Five more item kinds share the table, under their own key prefixes:

- `ROBOTS#<host>` (#370): a host's robots.txt rules that apply to us, `rules` (one per line, `A <path>` or `D <path>`; empty for no rules), `checkedAt`, and a `ttl` (N, epoch seconds) of 24 hours. Only a clear answer is stored (the rules, or "no rules" for a 4xx other than 429 or redirects that cannot be followed to the end); a 429, a 5xx or an unreachable site is never stored.
- `LANE#<host>`: `lastRequestAt` (so the gap between requests holds from one visit to the next) and `waitUntil` (after a 429 or 503, nothing is sent to the host before this time), with a `ttl`.
- `META#boards`: `count`, the number of boards, raised in the same transaction that adds a board, so the catalog never passes its largest number of boards.
- `ADAPTER#<id>`: an adapter's visits and format failures for the current hour, and `tripped` when it switched itself off (cleared by a person).
- `MISSING#<host>`: how many jobs people brought from that site that matched nothing in the catalog (`count`). Only for a host on a list kept in code (the hosts our adapters read, the never-read list, and known hiring platforms with no adapter yet); every other host is counted in `MISSING#other`, so a person's own domain is never stored here. It shows which platform to add next.

## 20. `catalog-jobs`: one item per posting in the shared catalog ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md))

Created in #369, with its repository (`catalog-job-repository.ts`); the visit worker (#372) is its first writer. No user ID, and not on the account-deletion list. About 1 KB an item: the description is in S3, not here.

Key: `boardKey`, `jobId`. `jobId` follows the rule of [section 8](#8-jobs-jobs-found-for-the-user), with `ats:<boardKey>:<posting ID>` first, so a job has the same ID here and in a person's `jobs` (except on Workday's shared host, where the keys differ: section 19). Stream: new and old images, for the publisher. Time to live: `ttl`.

| Group | Attributes |
|---|---|
| Posting | As section 8's posting fields, without the description: `title`, `jobUrl`, `applyUrl?`, `companyName?`, `externalId?`, `workplace?`, `employmentType?`, `salary?`, `postedAt?`, `contentHash` |
| Places | `locations` (as section 8), `countries SS?` (where the job is; absent when no country is known, and such a job is not published), `remoteCountries SS?` (where a remote job is open) |
| Classification | `field` (`it`, or `unclassified`), `family?` (a job family of the field, such as `software`), `occ` (`{onet?, isco?, method, confidence}`: the occupation codes, how the title matched and how sure the match is), `level?` (`intern`, `junior`, `mid`, `senior`, `lead`, `principal`, `manager`, `director` or `executive`), `grade?` (as the sector writes it: "SDE-2", "Band 6"), `facets M?` (the field's own facts, such as skills for IT), `classifierVersion N` |
| Lifecycle | `firstSeenAt`, `changedAt`, `rev N` (goes up on every write, so a replayed stream record is harmless; a write is built from a read made in the same visit, since after the time to live deletes a job nothing is left to compare with), `closedAt?`, `closedReason?` (`not_listed`, `board_opted_out`, `board_failing` or `board_blocked`), `ttl N?` (epoch seconds, 14 days after `closedAt`; removed when the job reopens. 0018 calls it `expiresAt`), `repostOf?` (the job it reposts, 0018: one of the same board with the same `dupKey` and `descriptionHash`, closed within the 14 days a closed job is kept, #372; a repost keeps that job's `firstSeenAt`), `dupKey` (the board's employer name, cleaned title and city; a snapshot collapses two jobs only when they share it, are on different boards and have the same `descriptionHash`) |
| Description | `descriptionHash?` (the hash of the description as last read: set by a visit whose list carries the text, #372, and with the stored text, #381), `detail` (`{state}`: whether the description is wanted, fetched, or not needed). The text itself is in S3 |
| Source | `source` (`{adapter, credit?}`; `credit` for a source that requires a visible credit) |

`facets` is a map so that a new field adds its own facts without a schema change. What every field shares (level, type, workplace, places, pay) stays as attributes.

## 14–15. Infrastructure

- `ping-jobs` (key `id`): `userId` (owner; only the owner can read it), `status`, `attempts`, `sideEffectCount`, `deliveries` (every queue delivery, including duplicates), `fail?` (dev-only test flag), `error?`, `ttl` (1 day). **Dev stacks only** (T04 test scaffolding): it holds a user ID outside the user tables, so account deletion does not reach it; in dev only test users exist, and items expire after a day.
- `idempotency` (key `id`): Powertools' own schema, with `expiration` as its time-to-live.

## S3 layout (one bucket per cell)

```text
users/<userId>/documents/<documentId>/original             the uploaded file (PDF or DOCX, at most 5 MB)
derived/users/<userId>/documents/<documentId>/text.txt     its extracted text (at most 200,000 characters)
derived/users/<userId>/documents/<documentId>/structured-<eTag>.json   #51: an uploaded résumé as structured data (one per file version)
derived/users/<userId>/documents/<documentId>/resume.{json,pdf,docx}   #51: a tailored version: the résumé and its two files
derived/users/<userId>/documents/<documentId>/letter.{json,pdf,docx}   #51 PR D: a cover letter: the letter and its two files
derived/users/<userId>/crawls/<crawlId>/page             the fetched page (at most 5 MB; expires after 30 days)
users/<userId>/applications/<applicationId>/...    screenshots and confirmations
users/<userId>/snapshots/<jobId>/...               page snapshots (deleted after 30 days)
```

Everything under `users/<userId>/` and `derived/users/<userId>/` goes with account deletion or export.

The shared catalog's files ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md)) are under `catalog/`, in the same bucket. None is written yet; the 2-day expiry of `catalog/visits/` is in place (#369). They hold no user data, so account deletion does not touch them:

```text
catalog/descriptions/<boardKey>/<jobId>.txt.gz                           a job's description as cleaned text (launched fields, and any job a person's search keeps)
catalog/snapshots/v1/<country>/<field>/<family>/<shard>.jsonl.gz         open jobs' summaries, for readers
catalog/snapshots/v1/<country>/<field>/manifest.json                     families, shards, job counts, each family's sequence number, last update
catalog/archive/<yyyy-mm>/...                                            summaries of expired jobs, for statistics
catalog/visits/<boardKey>/<visitId>.json                                 a long visit's place: the job IDs seen so far, kept across its continuations (deleted after 2 days)
catalog/pending/<boardKey>.json                                          a pending close's held-back job IDs (removed when the close is settled)
```

- **`users/`** holds what users upload. GuardDuty scans every new object there and tags it `GuardDutyMalwareScanStatus`; the API can only read an `original` tagged `NO_THREATS_FOUND` (bucket policy).
- **`derived/users/`** holds files we produce: text extracted from clean uploads, and pages the crawl worker fetched (T06b). It is not scanned, so each upload is scanned exactly once; fetched pages are never served to a browser. Only workers can write there (the crawl worker only to `…/crawls/*/page`).
- Fetched pages carry the tag `retention=crawl-page`; a lifecycle rule deletes them after 30 days.
- The prefixes and key format are defined once, in `packages/shared` (`documentKeys`, `crawlKeys`, `tailoringKeys`, `coverLetterKeys`, `structuredKey`). The bucket is private, S3-encrypted, HTTPS-only, and never replicated.

## Change log

| Date | Change | PR |
|---|---|---|
| 2026-09-28 | Initial schema for all 15 tables ([0006](decisions/0006-data-model.md)) | T04 |
| 2026-09-28 | `ping-jobs`: add `deliveries`, so tests wait on a counted delivery instead of sleeping | T04 |
| 2026-09-28 | `ping-jobs`: add `userId` (owner from the token); other users get 404 | T05 |
| 2026-09-28 | `users` `PROFILE`, `preferences` `SEARCH` and `ROLE#`: add `version`; `ROLE#` also stores `roleId`. `users` and `preferences` tables built. | T05b |
| 2026-09-28 | Documented the physical schema (keys, settings, access patterns, examples) of built tables; an infra test checks it lists every deployed table | T05b |
| 2026-09-28 | `users`: `DELETION` item, stream (filtered to `DELETION` inserts), and `ttl`; account deletion erases every table keyed by `userId` and both S3 prefixes (an infra test enforces coverage) | T12 |
| 2026-09-28 | Extracted text moved to `derived/users/…/text.txt`, outside the scanned prefix: one malware scan per upload instead of two | T05c |
| 2026-09-28 | `documents` table and file bucket built: statuses `pending`/`processing`/`ready`/`rejected`/`failed`, `format`, `eTag`, `error`, `ttl`, and `parsed` fields; S3 `original` and `text.txt` | T05c |
| 2026-09-28 | `events` renamed `audit` (key `auditId`); `sourceId` is a hash of the normalized URL ([0007](decisions/0007-crawler.md)); design only, tables not built yet | T06 |
| 2026-09-28 | `sources`, `crawls` (stream), and `audit` tables built; `sources.activeCrawlId`, `crawls.result` and `lastError`; `audit` crawl entries; S3 `derived/users/…/crawls/<crawlId>/page` (30-day expiry by tag) | T06b |
| 2026-09-28 | `usage` table built (`DAY#` and `MONTH#` `crawls`, counted in the crawl request transaction); `preferences` `CRAWL_SETTINGS` (`dailyLimit`); audit `crawl_limit.changed` | T06c |
| 2026-09-28 | `audit`: entries for every change to the profile, search settings, roles, and résumés (T05 actions), each in the same transaction as the change | T06d |
| 2026-09-29 | `usage` `ACTIVE` item (`crawlIds`): a per-user limit on crawls in progress at once; every transaction retries conflicts | fix after T06d |
| 2026-09-29 | `usage` `ROLES` and `DOCUMENTS` counters (exact caps under concurrent creates; one default document) | fix after T06d |
| 2026-09-29 | `ping-jobs` and `idempotency`: dev stacks only; `ping-jobs` items expire after 1 day (were 7), because they hold a user ID that account deletion does not reach | deep check |
| 2026-09-29 | `jobs` layout: required and optional attributes, `dedupeKey` rules, `companyKey`, `locations` items `{text, city?, region?, country?}`, `salary` as a range, `description` as plain text (32,000 characters), `descriptionTruncated`; groups for relevance, résumé match, and generated materials; `companies` deferred ([0008](decisions/0008-job-extraction.md)); design only, table not built yet | docs |
| 2026-09-29 | `jobs` table built (T07b): `sourceIds` is a string set; `descriptionHash` added and `contentHash` no longer covers the description; `descriptionTruncated` set with every description; a re-crawl never removes a posting field. `crawls`: `stats {jobsFound, jobsNew, jobsUpdated}` and `extraction`. `sources`: `kind` `ats_board`, `ats`, `stats {lastFound}`. | T07b |
| 2026-09-29 | T07c: `crawls.stats` gains `pagesFetched` and `jobsClosed`; `extraction.partial.reason` gains `max_pages`, `time_budget`, `page_failed`; `sources.listedJobIds`; `jobs.sourceIds` means the pages that currently list the job, and is absent once it is closed | T07c |
| 2026-09-30 | `ai-keys` table (the user's own keys, encrypted with the cell's KMS key from its keys stack; replaces `vault` `AI_KEY#`); `preferences` `AI_SETTINGS`; `usage` `DAY#` `keyChecks`; `crawls.aiSource` | T08b2 |
| 2026-09-30 | T08b3: `usage` `AIWEEK#` and `MONTH#` `platformRunIds` (free platform AI runs, counted at submit, given back on failure); `usage` `AI#<month>#…` token items replace `MONTH#` `llmCalls`, `inputTokens`, `outputTokens`; `crawls.aiRun`; `aiSource` and `defaultSource` `none` | T08b3 |
| 2026-09-30 | `jobs`: `filter`, `limitState`, and `ttl` (time to live on); `usage` `COMPANY#<companyKey>` (shown jobs per company, replacing the windowed counter design); `preferences` `CRAWL_SETTINGS` `companyJobsLimit`; `crawls.stats` `jobsRelevant`, `jobsOverLimit` | T08c |
| 2026-10-01 | `jobs.relevance` built (`score`, `bestRoleId`, `reasons`, `model`, `promptVersion`, `inputsHash`, `scoredAt`; replaces the `byRole`/`method` design); `filter.reasons` `llm_low_score`; `crawls.candidates`, `relevance`, and `llm` (replaces the T07d `llm` design); `usage` `COMPANY#` `shown` entries gain `s`; audit `crawl.scored` | T08d2 |
| 2026-10-01 | `crawls.stats.descriptions`; `jobs.closedAt` also set when a candidate's posting is gone; the crawl worker batch-reads `jobs` (`jobId`, `descriptionHash`) | T08d3 |
| 2026-10-01 | `jobs.relevance` from `relevance@v2`: `reasons` never quote a short ID | #62 |
| 2026-11-21 | No new fields: `GET /me/companies` reads `usage` `COMPANY#` items and batch-reads `jobs`; the admin default for jobs shown per company is 3 (was 10) | #49 |
| 2026-11-21 | `documents`: deleting the default hands `isDefault` (and `usage` `DOCUMENTS.defaultDocumentId`) to the newest `ready` document in the same transaction, instead of freeing it | #33 6b1 |
| 2026-11-22 | List runs: `crawls.kind`, `listSource`, `list`, `queuedCount`, `runningIds`, `childIds`, `childrenEnded`, `parentCrawlId`, `listShare`; `trigger` `list`; `stats.companies`; `sources.kind` `list`; `usage` `DAY#` `lists`. Company crawls are `crawls` items too; `GET /me/crawls` leaves them out | #50 |
| 2026-11-22 | `documents`: stream (only generated `queued` inserts → the tailoring worker); generated versions (`origin: generated`, `companyKey`, `jobIds`, `baseDocumentId`, `aiSource`, `platformRun`, `tailoring`, `generation`, `fileName`), never listed or counted with uploads; uploads' `structured`. `jobs`: `keywords`, `match` (built), `materials.resumeDocumentId`. `usage`: `MONTH#` `tailoringRunIds`, `TAILOR#<companyKey>` lock. S3: `structured-<eTag>.json`, `resume.{json,pdf,docx}` | #51 |
| 2026-11-22 | `crawls.relevance.leaseUntil`, `leaseId`: one delivery scores a crawl at a time (a duplicate delivery had ended a run early, counting its scores as reused) | fix after #71 |
| 2026-11-25 | `jobs.status` is the job's stage: `new`, `applied`, `interviewing`, `offer`, `rejected`, `withdrawn` (the unused `shortlisted`, `dismissed`, `applying`, `archived` dropped); `appliedAt`, `stageAt`, `appliedResumeId`; GSI `applied`; audit `job.stage_changed`. The `applications` table stays Phase 2 (the extension's runs) | #52 |
| 2026-11-26 | `usage` `APPLIED#<companyKey>` (applications per company in the last 365 days, the longest cooldown window: `applied`, `version`, `ttl`) | #52 PR E |
| 2026-11-26 | No new attribute: `POST /me/profile/skills` writes `users` `PROFILE` (`skills`, audit `profile.skillAdded`); `GET /me/matches` reads `jobs.match` (its `score`, `base`, `resumeDocumentId`, only at today's `MATCH_SCORE_VERSION`) | #51 PR C |
| 2026-11-27 | `documents`: generated `kind` `cover_letter` (`jobIds` [jobId], `resumeDocumentId`, `tailoring.draftLetter`); résumé queries filter on `kind`. `jobs.materials.coverLetterDocumentId` (each `materials` field written without dropping the other). Résumé versions record `tailoring.baseETag`. `usage` `LETTER#<jobId>` lock. S3 `letter.{json,pdf,docx}` | #51 PR D |
| 2026-11-27 | `users` `APPLICANT` reshaped (`workAuthorization` `{country, authorized, needsSponsorship}`, `expectedSalary` range, `workSetups`, `pronouns`, `heardAbout`; dropped `currentCompensation`, `visaType`, `relocationCountries`, `maxTravelPercent`, `formerEmployers`) and built; new `VOLUNTARY` (KMS ciphertext); audit `applicant.saved`, `voluntary.saved` | #53 PR A |
| 2026-11-28 | Audit `job.stage_changed` detail gains `client` (`web` or `extension`): the browser extension may record an application (`new` → `applied`, decision 0020) | #54 PR D |
| 2026-11-28 | `jobs.appliedCoverLetterId`; `documents.appliedJobIds` (SS) on generated versions, set in the stage change; pruning keeps applied versions | #125 |
| 2026-11-28 | Audit `job.sent_changed`: what an applied job was sent with changed (`PUT /me/jobs/{jobId}/sent`) | #125 |
| 2026-11-28 | `documents.tailoring.edit` (`{fromDocumentId}`) on a version the user edited; `usage` `MONTH#` `tailoringEditIds` (SS, at most `TAILORING_EDITS_PER_MONTH`); audit `tailoring.edited` (`from`) | #124 |
| 2026-11-28 | `documents.tailoring.baseAt` (the time of the base's structured copy a draft was made from; an edit's is its source's); `documents.structured.edited` (B): the user's own edit of an upload's structured copy, its JSON at `structured-<eTag>-edited-<id>.json` (one per save); audit `document.structured_edited` | #124 |
| 2026-11-28 | New `users` `QUESTIONS` (`entries`, at most 200); audit `questions.saved`, `questions.added` (counts only) | #119 PR A |
| 2026-11-28 | No new attribute: `POST /me/profile/fill-ins` writes `users` `PROFILE` (`preferredName`, `links.*`), `APPLICANT` (`pronouns`, `willingToRelocate`, `over18`) and `VOLUNTARY` (only while never saved), each only where empty; audit `profile.filled_in`, `applicant.filled_in` (field names only), `voluntary.filled_in` (no names) | #118 D1 |
| 2026-11-28 | `users` `VOLUNTARY` `fromForm` (B): made from forms' answers only (#118 fill-ins), removed by the person's own save on the Profile page | #118 D1 |
| 2026-11-29 | `documents` `kind: answers` (`questions`, `posting`, `aiRun`, `answers`, `answersResult`, `ttl`); `usage` `ANSWERS#<jobId>` lock, `DAY#` `answerDrafts`; `AIWEEK#` and `MONTH#` `platformRunIds` also count answer drafts | #160 |
| 2026-11-29 | Audit `job.stage_changed` `client` may be `mcp`: an assistant moved the job, on the person's confirmation (`set_application_stage`) | #122 |
| 2026-11-29 | Audit `crawl.requested` detail gains `client` (`web` or `mcp`): an assistant started the search, on the person's confirmation (`find_jobs`) | #122 |
| 2026-11-29 | Audit `tailoring.requested` detail gains `client` (`web` or `mcp`): an assistant asked for the version, on the person's confirmation (`start_tailoring`) | #122 |
| 2026-11-29 | New table `reports` (a report of a problem, 180-day `ttl`, and the day's count `DAY#<date>`, [0024](decisions/0024-reports-in-their-own-table.md)); audit `report.sent` | #164 |
| 2026-11-29 | Jobs and pages: `ats` may be `workable`, and `companyKey` `workable:<account>` (Workable boards, read from the jobs widget feed) | #64 |
| 2026-12-03 | Designed: table `agent-grants` (an AI agent's grant, [0027](decisions/0027-agent-grants-in-a-table-of-their-own.md)), and `usage` counters `GRANT#<grantId>#MIN#…` (`ttl` 1 day) and `GRANT#<grantId>#DAY#…` (`ttl` 7 days); built in #236 and #241 | #235 |
| 2026-12-03 | Built: table `agent-grants` and its repository; the grant's write guard also names `grantId` | #236 |
| 2026-12-03 | Audit `tailoring.requested` with `client` `mcp` is no longer written (no assistant starts a tailoring); an assistant's `crawl.requested` searches have `aiSource` `none` | #240 |
| 2026-12-03 | Built: `usage` `GRANT#<grantId>#MIN#…` and `#DAY#…` items count an agent grant's calls (`type` `agent_calls`, `calls`, `ttl`) | #241 |
| 2026-12-03 | Built: `usage` `GRANT#<grantId>#READ#<date>#<kind>` (`type` `agent_read`, `ttl` 7 days) marks an agent's daily `agent.read` audit entry, in place of the designed `readAudited` on the DAY item | #274 |
| 2026-12-03 | Audit `profile.skillAdded` may carry `client` `mcp`, `platform` and `grantId`: an assistant added the skill on the person's confirmation (`save_skills`), its grant's guard in the same transaction | #273 |
| 2026-12-03 | `jobs.agentRating` (an assistant's own rating, `save_ratings`), `usage` `GRANT#…#RATINGS#…`, audit `agent.rated` | #273 |
| 2026-12-03 | `users` `QUESTIONS` may be written by an assistant (`save_answers`: `entries` alone, never a put), `usage` `GRANT#…#DRAFTS#…`; the `#DAY#` item keeps only `calls` (the drafts and packets counts it once planned are on items of their own); audit `questions.added` may carry `client` `mcp`, `platform` and `grantId` | #273 |
| 2026-12-03 | `jobs.appliedPacket` (the packet an application was recorded with, `record_application`; removed on undo); audit `job.stage_changed` may carry `packetId` and `confirmedBy` | #273 |
| 2026-12-03 | `usage` `PACKET#<packetId>` (an application packet issued to an assistant, `application_packet`, `ttl` 30 days) and `GRANT#…#PACKETS#…` (`type` `agent_packets`, `packets`), audit `agent.packet` | #273 |
| 2026-12-03 | `documents.tailoring.agent` (`{grantId, platform}`) on a version an assistant drafted (`save_drafts`, `promptVersion` `agent-draft`), counted only in the grant's `GRANT#…#DRAFTS#…` (not `MONTH#`); a generated version's `aiSource` and `platformRun` may be absent (an assistant's draft: read as `none` and false); drafts never set a job's `match` or `materials`, and are pruned apart (5 per company); audit `tailoring.agent_draft` (`client` `mcp`, `platform`, `grantId`, `companyKey`) | #273 |
| 2026-12-04 | `documents.tailoring.agent` on a cover letter an assistant drafted (`save_letter_draft`), its checked letter in `tailoring.draftLetter` from the request (no `drafted`), no `aiSource` or `platformRun`, counted only in `GRANT#…#DRAFTS#…`; never a job's `materials.coverLetterDocumentId`, pruned apart (3 per job), left out of `GET /me/cover-letters` unless `drafts=include`; audit `cover_letter.agent_draft` (`client` `mcp`, `platform`, `grantId`, `jobId`) | #273 |
| 2026-12-04 | `documents.tailoring.agent.usedAt`: when the person used an assistant's draft (`POST /me/drafts/{documentId}/use`, in one transaction with the jobs' `materials` (and a résumé's `match`) and the audit `tailoring.draft_used` / `cover_letter.draft_used`); a used draft is the person's (in the default lists, a letter's or answers' source, pruned in the person's window); an assistant's letter draft now also keeps `tailoring.baseETag` and `baseAt` (refused without the file's ETag, as `save_drafts`); the drafts' window claims a version for pruning only while `tailoring.agent.usedAt` doesn't exist | #287 |
| 2026-12-04 | `usage` `GRANT#<grantId>#AUTO` (auto-apply's clean streak, last reset and pause flag, written in the stage change's transaction) and `AUTO_APPLY_RESET` (the person's last resetting edit); `agent-grants.autoApply` built (`state`, `enabledAt`, `unlockedAt`, `cleanStreak`, `pausedAt`, `pausedReason`, `changedAt`; removed on revoke); audit `grant.auto_apply_changed`, `grant.auto_apply_paused`; crawl limits `autoApplyMinGapSeconds` | #248 |
| 2026-12-05 | `usage` `GRANT#<grantId>#AUTO#RES#<autoApplyId>` (an automatic application's reservation, 1 hour, `ttl` 7 days) and `GRANT#<grantId>#AUTO#DAY#<date>` (`reserved`, the day's cap); `GRANT#<grantId>#AUTO.pausedReason` adds `reservation_expired`, `late_record`, `auto_mismatch`; `jobs.appliedPacket.confirmedBy` may be `auto`, with `autoApplyId`; `agent-grants.autoApply.rules`; `documents.approvedAt`; audit `tailoring.approved`, `tailoring.unapproved`, and `grant.auto_apply_paused` from agent calls (`client` `mcp`) | #249 |
| 2026-12-06 | Designed, not built ([0034](decisions/0034-shared-catalog-tables-sources-and-fields.md)): `catalog-boards` (key `boardKey`; also `ROBOTS#<host>`, `LANE#<host>`, `ADAPTER#<id>`, `META#boards` and `MISSING#<host>` items) and `catalog-jobs` (key `boardKey`, `jobId`) in place of 0018's `companies` and `catalog-jobs`; S3 `catalog/` (descriptions, snapshots, archive, visits, pending); `jobs.origin` and `jobs.catalogRef` | #367 |
| 2026-12-06 | Built: the `catalog-boards` and `catalog-jobs` tables (keys, streams and time to live as sections 19 and 20 say; no backups), their repositories, and the 2-day expiry of `catalog/visits/`. Nothing reads or writes them yet | #369 |
| 2026-12-06 | `catalog-boards` `ROBOTS#<host>`: `rules`, `checkedAt`, `ttl` (the robots.txt cache). SSM `/jobdeputy/<stack>/catalog-switches` (the catalog's switches, first value `{"enabled":false}`) | #370 |
| 2026-12-07 | `catalog-boards`: the planner writes `visit` (`queued`, a new `visitId`, the next `seq`, `reason`, `queuedAt`; or `idle` and the next `seq` to release a lost visit) and, for descriptions, `detailsQueuedAt`, and for an opted-out board's closing visit `closeQueuedAt` (at most one a day); `visit.startedAt` (written by the worker, #372); a key never holds `"` or `\`, nor starts `greenhouse:jd-test-` outside the dev test route; a `lane` is a lowercase host of at most 128 characters; the dev test route's boards carry `discoveredBy: test` (or `seed` for its Pipe check) and a `ttl`; SQS `<stack>-catalog-visits.fifo` (`{boardKey, visitId, seq}`, `seq` a string of digits such as `"1"`, one message group per `lane`) and its dead-letter queues | #371 |
| 2026-12-07 | `catalog-jobs`: `closedReason` values; `repostOf` matches a job closed within 14 days (the repost window of 0018 was 60 days; nothing is kept that long); `descriptionHash` may be set by a visit whose list carries the text, before the text is stored. `catalog-boards`: `failingSince`, `notNows`. No item is written yet: the rules only (`packages/catalog/src/visit.ts`) | #372 |
