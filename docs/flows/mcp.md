# MCP server: JobDeputy in Claude (#122)

Decision: [0023](../decisions/0023-mcp-server-sign-in-through-cognito.md).

## Connecting (once)

```mermaid
sequenceDiagram
  autonumber
  participant C as Claude (claude.ai, Desktop, Code)
  participant M as MCP Lambda (POST /mcp)
  participant L as Managed login (auth.<site>, Cognito)
  participant B as The person's browser
  C->>M: POST /mcp (no token)
  M-->>C: 401, WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"
  C->>M: GET /.well-known/oauth-protected-resource/mcp
  M-->>C: resource, authorization_servers: [the pool's issuer]
  C->>L: the issuer's OpenID discovery (Cognito has no RFC 8414 document)
  Note over C,L: #582: the discovery says the pool takes client documents and public clients,<br/>so Claude, Claude Code, VS Code and Codex use their own document's address as the client ID
  C->>B: open /oauth2/authorize (its document's address, or a pasted client ID; PKCE S256, resource)
  L->>L: #582: a document's address must match a policy exactly (else the error page);<br/>the policy's app client gives the scopes, the document the return addresses
  B->>L: sign in, or reuse the shared session (0022): no password
  L-->>C: code to claude.ai/api/mcp/auth_callback (Claude),<br/>or a localhost port Claude Code picked (47823 with its pasted client ID, #243),<br/>or where other MCP apps return (the shared generic client, #246)
  C->>L: POST /oauth2/token (code + PKCE verifier, resource)
  Note over L: resource is a registered resource server (the MCP URL), else invalid_grant
  L-->>C: access token (1 h, aud = the MCP URL, client_id = the document's address<br/>or the pasted client ID), refresh token (30 days)
```

## Each tool call

```mermaid
sequenceDiagram
  autonumber
  participant C as Claude
  participant M as MCP Lambda
  participant A as The app's own route() (profile, jobs, documents, crawls), in-process
  participant D as DynamoDB (reads only)
  C->>M: POST /mcp, Bearer token, JSON-RPC tools/call
  M->>M: aws-jwt-verify: this pool, an access token, client_id = MCP client
  M->>A: the route (e.g. GET /me/matches) with the caller's claims
  A->>D: the caller's own items
  A-->>M: the API's JSON (or a problem)
  M-->>C: the tool's text, then "Open in JobDeputy: <its page>" (a problem: isError)
  Note over M,A: get_overview reads profile, matches, applications (newest 50),<br/>résumés and searches at once, and answers with counts, next steps and page links
  M->>M: log: userId, tool, outcome, ms (never values)
```

A token that fails the check (malformed, expired, another client's, or signed by another issuer: its `iss` is compared with this pool's first, #1100) answers 401, as no token does. Only a check that can't run (Cognito's signing keys can't be fetched) is ours: 503 with `Retry-After`, which the API's 5xx alarm counts.

The read tools' names, words and answers are in `apps/api/src/read-tools.ts`, which the in-app chat shares ([0036](../decisions/0036-in-app-chat-on-the-persons-own-key.md)). The MCP server registers each one behind the grant check below; the shared file checks no grant itself.

## The grant check, before every tool (#237, [0027](../decisions/0027-agent-grants-in-a-table-of-their-own.md))

Every tool is registered behind `authorize()` (a tool with no action in `MCP_TOOL_ACTIONS` can't be registered). It refuses an agent without a grant where the stack sets `AGENT_GRANTS=enforce`: every stack since #242 (dev and PR stacks since #238; the integration tests' `test` assistant is granted through `POST /me/grants`, as a person would). Someone connected before grants is refused once (`consent_required`, with the link) and carries on after saying yes. Agents' calls by outcome: the saved Logs Insights query `<stack>/agents-by-outcome`.

```mermaid
sequenceDiagram
  autonumber
  participant C as Claude
  participant M as MCP Lambda
  participant G as agent-grants
  participant D as The tool's own tables
  C->>M: tools/call (enforced: token's client_id → platform, AGENT_CLIENTS; unknown: 401)
  M->>M: the tool's action (scope, or people only: web_only)
  alt an allow cached in this container under 60 seconds
    M->>M: allowed
  else
    M->>G: GetItem (userId, GRANT#platform); a deny reads again, consistently
    M->>G: if allowed: lastUsedOn = today, at most once a day (names nothing else)
  end
  alt refused
    M-->>C: isError, structuredContent {error: consent_required + consentUrl | web_only | service_paused}
  else the grant couldn't be read
    M-->>C: HTTP 503, Retry-After; JSON-RPC error, data {code: grant_check_unavailable, retryAfter}
  else a write tool
    M->>D: TransactWrite: the write's items, then ConditionCheck on the grant<br/>(active, same grantId and version); failed: nothing written, the grant checked<br/>again consistently, and one more try with its guard; a real refusal: consent_required
  end
```

### Tool errors (#239)

Every refusal is a tool error (`isError`, words and `structuredContent: { error }`, type `McpToolError` in `packages/shared/src/grants.ts`), never a 401, which would make the client sign in again:

| `error.code` | When | The client |
|---|---|---|
| `consent_required` {`consentUrl`, `missingScopes`} | no grant, or not this scope | shows the link, waits for the person's "done", tries again |
| `web_only` | a people-only action | tells the person to do it in the app |
| `service_paused` | the grant read refused by AWS (the $300 deny-all, AccessDenied; a tool's own AccessDenied stays a 500, which alarms) | stops and tells the person |
| `rate_limited` {`retryAfter`} | the grant's calls this UTC minute are used up (20; #241) | waits `retryAfter` seconds |
| `limit_reached` {`limit`, `resetAt`} | the grant's calls today are used up (`calls_per_day`: 1,000, premium 3,000; #241) | stops, tells the person when it resets |
| `limited` {`retryAfter`, `reason`} | the app's own 429 (`reason`: its code, such as `tailoring_allowance`, or `cost-paused` while the platform is paused, #275; when: its Retry-After, else its problem's `nextAt`; the daily crawl limits send Retry-After to the next UTC midnight) | tries again after `retryAfter` seconds |

`grant_check_unavailable` is not a tool error: the grant couldn't be read, so the request answers HTTP 503 with `Retry-After` (an outage of ours, which the API's 5xx alarm counts), and the JSON-RPC error says when to try again in words and in its `data`. A tool's other failure is still ours: a 500.

### Agent reads in the audit log (#274)

After a profile read (`get_profile`, `get_overview`) or a documents read (`list_resumes`, `list_tailorings`, `get_tailoring`, `get_tailoring_packet`, `get_interview_packet`) answers without error, the server notes it (`noteAgentRead`, `packages/db/src/agent-call-counter.ts`). One transaction puts the day's mark in `usage` (`GRANT#<grantId>#READ#<yyyy-mm-dd>#<kind>`, `ttl` 7 days, on condition it is absent) and the person's `agent.read` audit entry ("Claude read your profile today": `detail` `client: mcp` (as agents' writes), `platform`, `grantId`, `kind`; never what was read). Later reads that day fail the condition and write nothing; each container also remembers the day's notes (up to 5,000), so a later read skips even that. A note that can't be written never stops the answer: it is logged (`Agent read audit failed`) and the next read that day tries again. Writes are audited as before, each with `platform` and `grantId`.

### Per-agent limits (#241)

After the grant allows a call, it is counted against that grant (`countAgentCall`, `packages/db/src/agent-call-counter.ts`): an UpdateItem `ADD calls 1` on `usage` `GRANT#<grantId>#MIN#<yyyymmddhhmm>` (`ttl` 1 day), then on `GRANT#<grantId>#DAY#<yyyy-mm-dd>` (`ttl` 7 days), each on condition it is still below its limit, so a minute's refusal never uses up the day. The `generic` platform (other MCP apps, #246) gets half of each (`platformLimits`). The limits are the crawl limits' (SSM, strict built-in fallbacks), by the caller's tier ([runbook](../runbooks/crawl-limits.md)). A refused call (no grant, a scope missing) isn't counted. A count that can't be written answers like a grant that can't be read (a 503), never a call let through uncounted. The day's ratings, drafts and packets come with their tools; there is no separate search cap (an agent's searches count toward the person's own).

## Approving, changing and revoking a grant (#238)

Only in the web app (the routes need its scope; agents get `web_only`). An assistant refused with `consent_required` shows its link, `/connect?platform&scopes&acct`: the consent page checks the link's account against the signed-in one (`GET /me/grants`' `account`; another account is blocked, with Sign out), then posts the person's yes (or adds to a live grant with PATCH). The AI assistants page lists, changes and revokes. It offers the scopes as three plain choices, or one by one (#849); a choice only ticks scopes, and what is sent and stored is always the list of scopes.

```mermaid
sequenceDiagram
  actor P as Person (web app)
  participant G as Grants Lambda
  participant T as agent-grants
  participant A as audit
  P->>G: POST /me/grants {platform, scopes}
  G->>T: TransactWrite: Put GRANT#platform (new grantId, version 1)<br/>if absent, revoked or expired; + audit grant.created
  G-->>P: 201 the grant (409 grant-exists: a live one; change it instead)
  P->>G: PATCH /me/grants/{platform} {scopes, grantId, version}
  G->>T: TransactWrite: Update scopes, version + 1, if that grant at that version is live;<br/>+ audit grant.scopes_changed (409 grant-changed otherwise)
  P->>G: DELETE /me/grants/{platform}
  G->>T: TransactWrite: Update status revoked, version + 1; + audit grant.revoked
  Note over G,T: Agent writes stop at once (their guard names the version);<br/>reads within 60 seconds (the allow cache)
```

## Adding skills (#273)

`save_skills` adds up to 10 skills the person confirmed to their profile (scope `skills:write`). It reads the profile once, skips any skill already there (in any case), and adds the rest one at a time through the profile API's own `addSkill`, which refuses while the account is being deleted. Each add is one transaction: an update of the profile's `skills` alone at the version read (`ProfileRepository.setSkills`, never a put of the item), its `profile.skillAdded` audit entry (`client` `mcp`, the platform and grant), and the grant's write guard last; a failed guard answers `consent_required`. A full profile (`MAX_SKILLS`) or no profile yet stops it; when some went in first, the answer lists `added`, `notAdded` and the reason.

## Answers to missing skills (#614)

A person answers each skill a job asks for that they don't have once. "I have it" is `save_skills`, above. The other two are kept by `save_skill_answers` (scope `skills:write`) in `users` `SKILL_ANSWERS`, never in the profile: `learning` ("I will learn it", with the `jobId` that asked) and `not_for_me`; `clear` undoes an answer. Up to 10 at a time, each after the person gave it.

```mermaid
sequenceDiagram
  participant A as Assistant
  participant M as MCP server
  participant U as users
  A->>M: get_tailoring_packet or get_tailoring
  M->>U: SKILL_ANSWERS and PROFILE.skills (profile:read only)
  M-->>A: what to ask about, and the learning skills apart
  Note over A: asks the person about each, once
  A->>M: save_skills (they have it)
  M->>U: PROFILE.skills
  A->>M: save_skill_answers (will learn, not for me)
  M->>U: SKILL_ANSWERS, never PROFILE
  A->>M: set_application_stage {stage: offer}
  M-->>A: the job, and toLearn (its learning skills)
```

- **A learning skill is not a skill they have.** `save_drafts` and `save_letter_draft` refuse a skill the résumé and `PROFILE.skills` don't show, wherever a draft claims it. The one place for it is the résumé's own "Currently learning" line (#635, [0015](../decisions/0015-ats-match-score-and-tailored-resumes.md)): with the person's yes, `save_drafts` takes `learning` (at most 5), checks each against `SKILL_ANSWERS` (with `profile:read`) and never counts it in the score.
- **Lists:** `get_tailoring` and `list_tailorings` sort each score's missing keywords as they answer (`sortMissing`): a skill now on the profile moves to `missingProven`, a learning one to `missingLearning`, one not for them is left out. The stored score never changes. `get_tailoring_packet` gives each job's `missingSkills` (`toAsk`, `learning`). `get_profile` gives the whole list as `skillAnswers`.
- **Offer:** `set_application_stage` to `offer` answers with `toLearn`: the learning skills kept with that job, or among its keywords. A failed read leaves it out; the stage change stands.
- **Without `profile:read`** the answers are neither read nor given, and the lists are as stored. A read that used them is noted as a profile read.

## Saving what the person is looking for (#615)

Three tools (`apps/api/src/preference-tools.ts`). `get_search_settings` (scope `profile:read`, read-only) gives the saved search settings and the target roles with their IDs. `save_search_settings` and `save_target_roles` (scope `preferences:write`) save what the person said, after the assistant says it back and they confirm.

```mermaid
sequenceDiagram
  participant P as Person
  participant A as Assistant
  participant M as MCP server
  participant D as preferences, usage, audit, agent-grants
  P->>A: "Senior SDE, Washington or remote, $150K or more, sponsors H-1B"
  A->>M: get_search_settings
  M->>D: GetItem SEARCH, Query ROLE#
  A->>P: says back what it will save
  P->>A: yes
  A->>M: save_target_roles {add, update, remove}
  M->>D: per role, one transaction: the role, its count, the audit entry, the grant's guard
  A->>M: save_search_settings {only what changes}
  M->>D: GetItem SEARCH, then one transaction: SEARCH at that version, the audit entry, the guard
  Note over A,M: a grant without preferences:write answers consent_required with its link;<br/>the person ticks it once, and the assistant tries again
```

- **The routes' own writes.** Both call the profile API's functions (`saveSearch`, `createRole`, `updateRole`, `deleteRole`), which `PUT /me/preferences/search` and `/me/roles` call too: the same schemas, limits (`MAX_ROLES`), versions and audit entries, with `client` `mcp`, the platform and the grant added. Nothing is written while the account is being deleted.
- **Only what is given changes.** A setting left out stays; one sent replaces what was saved; `minSalary: null` removes the minimum. A save that meets another one reads again and makes the same change on that, at most 3 times.
- **Roles** are removed first, then changed, then added, each in its own transaction, so a call can be saved in part: the answer lists `added`, `updated`, `removed`, `alreadyThere` and `notSaved` with why. A title already saved (in any case) is not added twice, so a repeated call is safe.
- **What it answers.** A grant without `profile:read` is told only what the call saved, never the other settings.
- **When it applies.** Searches from then on. `excludeCompanies`, `postedWithin` and `payStatedOnly` also count at the next `list_matches` (#1036, [the relevance flow](relevance.md)), which doesn't say how many jobs they left out: a grant may not cover the settings. For the other settings, a job already in Matches stays as it was judged until a search reads it again. `list_matches` with `picks: "latest"` is never filtered by them.
- **Places.** A region ("WA", "Washington") narrows jobs to it, and a city to that city (#619, [the relevance flow](relevance.md#layer-1-inside-the-crawl-worker-t08c)).
- **People who connected before #615.** The scope catalogue is version 2. A grant holds the scopes ticked when it was approved, so an older one never has `preferences:write`: the first save answers `consent_required` with the consent page's link, where the new permission is already ticked and the ones they gave stay. Assistants show it too, off, to turn on by hand. Nobody signs in again. An app that keeps the tool list from when it connected may need to reconnect to see the new tools.

## The daily top 3 (#551)

`list_matches` with `picks: "latest"` gives the newest day's picks ([the flow](daily-picks.md)), through `GET /me/matches?picks=latest`: the same scope (`jobs:read`), role and tables as before, so no new tool, grant or right. The answer has `picks` (`day`, `isToday`, `picked`, `stoppedEarly?`; `null` when none was ever made) and the jobs, best first, whatever became of them since. Each job is as Matches gives it (its title, company, places, links, `salary`, `fit`, `sponsorship` with the year or date of its record), with `pick`: the target `role` it matched, and what its `pay` said of the person's minimum. In the plain answer, a job that was a pick has `pickedOn`.

The picks are for premium accounts only (#551, [the flow](daily-picks.md#who)): a free account's answer is `picks: null`, and the tool's description tells the assistant not to promise any then.

A pick has no description (`hasDescription: false`, #517), so the assistant is told to send the person to the employer's page for it.

## Rating jobs (#273)

`save_ratings` saves the assistant's own 0–100 rating of up to 50 of the person's jobs, with up to 3 short reasons each (scope `ratings:write`). One transaction: `SET agentRating` on each job (only one of the person's that exists; jobs not found are left out and the rest written again, before the day's limit is judged), `ADD ratings` on the grant's `GRANT#<grantId>#RATINGS#<date>` item in `usage` (its own, so the call counters never meet a transaction) on condition the day stays within 500 (a generic app's share: half), the `agent.rated` audit entry ("Claude rated 3 jobs"), and the grant's guard last. Past the day's limit it answers `limit_reached` `{limit: ratings_per_day, resetAt}` (midnight UTC); a changed grant, `consent_required`. The rating is the assistant's, beside the app's own `relevance`: it never hides a job, reorders Matches or spends a platform run. `list_matches` and `GET /me/jobs/{jobId}` show it as `agentRating`.

## Saving answers (#273)

`save_answers` saves up to 10 answers to questions application forms ask (beyond the profile), after the person approves each one (scope `drafts:write`), each question once. It is the extension's "Save N new answers" (`addAnswers`, `POST /me/questions/answers`), refused while the account is being deleted: a question already saved (by `questionKey`) keeps its answer and is listed as `skipped`; past the cap, `full`; one a save can't keep, `invalid`. One transaction: an update of the `QUESTIONS` item's `entries` alone at the version read (the first save creates the item, on condition there is none; never a put), `ADD drafts` on the grant's `GRANT#<grantId>#DRAFTS#<date>` item (only answers added count, within 30 a day; a generic app's share: half), the `questions.added` audit entry ("2 answers saved by Claude", with the platform and grant), and the grant's guard last. Past the day's limit it answers `limit_reached` `{limit: drafts_per_day, resetAt}` and saves nothing; a changed grant, `consent_required`. The answer says only what happened to the answers sent (`saved`, `skipped`, `full`, `invalid`), never the person's other saved answers: `drafts:write` reads nothing. The person edits or deletes saved answers on their profile page. `save_drafts` (below) is the tailoring loop's résumé draft; it shares the scope and the day's limit (`drafts_per_day`).

## Application packets (#273)

`application_packet` (scope `applications:write`, manual mode) gives an assistant what applying to one of the person's jobs needs, for a job still at New (any other stage answers 409 `not-new`; another person's job, 404). It never applies: the person reviews the filled form and clicks Submit themselves ([0013](../decisions/0013-apply-flow-rules.md)), then the assistant records it with `record_application` and the `packetId` (below). `mode: auto` (#249) is the one exception: see [Automatic applications](#automatic-applications-249) below.

```mermaid
sequenceDiagram
  participant A as Assistant
  participant M as MCP Lambda
  participant D as DynamoDB
  A->>M: application_packet {jobId}
  M->>D: authorize (agent-grants), count the call
  M->>D: GetItem job (status new?); with documents:read its materials versions; with profile:read APPLICANT, QUESTIONS
  Note over M: presign the résumé's and letter's PDF and DOCX (5 minutes; signed locally, no call to S3)
  M->>D: TransactWriteItems: Put usage PACKET#id, ADD packets on GRANT#…#PACKETS#date, audit agent.packet, grant ConditionCheck
  M-->>A: packetId, job, résumé, cover letter, applicant, questions, instructions
```

- **As far as the grant's scopes reach:** `applications:write` gives the job. The résumé and cover letter also need `documents:read` (what `get_tailoring` needs), and the applicant and question answers `profile:read` (what `get_profile` needs). A part the grant can't see is neither read nor recorded; the answer names its scope in `missingScopes`, with a `missingNote` naming the consent page's label and its link, so the assistant can tell the person.
- **In it:** a `packetId` (ULID); the job (title, company, locations, `jobUrl` and `applyUrl` as the job has them); the résumé and cover letter applying would record (the job's `materials`, through `appliedVersions`, the same choice `changeStage` makes), each with its `documentId`, `fileName` and 5-minute `downloads` as `get_tailoring` gives them (absent when the job has none, or it was pruned; a version not ready yet comes without downloads). With no ready tailored résumé, a `resumeNote` says what the person can do: tailor one in the app (the Matches link) or send their default résumé (`list_resumes`); the base résumé is never put in; `applicant`, the `APPLICANT` answers (only the fields its form defines); `questions`, each saved question and answer; and the instructions.
- **Never in it:** the voluntary self-identification answers (`VOLUNTARY`): nothing on this path reads them.
- **One transaction:** the `usage` `PACKET#<packetId>` record of what was issued (jobId, grantId, platform, issuedAt; the résumé and letter IDs, each with whether it was ready, only when in it; the `QUESTIONS` and `APPLICANT` versions only when the answers were in it; 30 days, put only if new), `ADD packets` on the grant's `GRANT#<grantId>#PACKETS#<date>` (20 a day; a generic app's share: half), the `agent.packet` audit entry ("Claude prepared an application packet for Acme", with `jobId`, `packetId`, the document IDs given and whether the answers were), and the grant's guard last. Past the day's limit it answers `limit_reached` `{limit: packets_per_day, resetAt}`; a changed grant, `consent_required`; no grant, 409 `grant-needed`; while the account is being deleted, 410.
- **Not idempotent:** each call issues and counts a new packet.
- **For #248's streak:** `record_application` copies the packet's evidence (its versions and readiness) onto the job when it records the apply, so the record's 30 days never lose it.

## Recording an application (#273)

`record_application` (scope `applications:write`) records that the person applied, once they say they submitted it themselves: `jobId` and, optionally, the `packetId` `application_packet` gave. It moves the job from new to applied through the same `changeStage` path `set_application_stage` uses, with the agent's grant: the 0013 per-company cooldown (its 409 `cooling-down` passed on), the `APPLIED#` usage item, the versions applying records marked, the `job.stage_changed` audit entry, and the guard. Not read-only, not destructive, idempotent.

```mermaid
sequenceDiagram
  actor P as Person
  participant A as Assistant
  participant M as MCP Lambda
  participant D as DynamoDB
  P->>A: I submitted it
  A->>M: record_application {jobId, packetId?}
  M->>D: authorize (agent-grants), count the call
  M->>D: GetItem the job (not new: answered as it is)
  opt a packetId
    M->>D: GetItem usage PACKET#packetId (consistent, the caller's own)
    Note over M: none, or another job's: 404 packet-not-found, nothing changed
    M->>D: GetItem QUESTIONS, APPLICANT (consistent; only if the packet had their versions)
  end
  M->>D: TransactWriteItems: job new → applied (+ appliedPacket), audit (packetId, confirmedBy), APPLIED#, versions marked, GRANT#grantId#AUTO (#248), grant ConditionCheck
  M-->>A: the job, applied (already applied: nothing changed)
```

- **Order:** the job's stage is read first, so a job no longer new answers as it is whatever packet was named; then the packet. The stage change's own condition still decides (a job changed meanwhile answers the same way).
- **The packet:** read for the caller (their `userId` from the token, never from input); it must exist and be for this job, otherwise 404 `packet-not-found` and nothing changes. Its evidence goes onto the job in the stage change's own transaction, as `appliedPacket` (`packetId`, `issuedAt`, `grantId`, `platform`, the résumé and letter IDs with whether each was ready, the `QUESTIONS` and `APPLICANT` versions, as the packet held them; the same versions now, `questionsVersionAtRecord` and `applicantVersionAtRecord`; `confirmedBy` `person`, the person's submit as their assistant reported it, not verified (`auto` with an `autoApplyId`, #249); `recordedAt`; and the recording grant, `recordedGrantId` and `recordedPlatform`, never refused for differing from the packet's: the person may switch apps). It outlives the packet's 30-day record: what #248's clean streak compares. The audit entry adds `packetId` and `confirmedBy`.
- **Answers:** a job already applied is not an error ("nothing was changed now", as `set_application_stage`'s retry; with a `packetId`, it also says the packet was not added); any other stage, 409 `not-new`; no grant, 409 `grant-needed`.
- **Undo:** `set_application_stage` back to new removes `appliedPacket` with `appliedAt`, `appliedResumeId` and `appliedCoverLetterId`.
- **The clean streak (#248, [0028](../decisions/0028-auto-apply-for-one-trusted-agent.md)):** in the same transaction, the recording grant's progress (`usage` `GRANT#<grantId>#AUTO`, put at the version read) moves. The record is clean when the packet is this grant's own, the résumé and letter applied with are the packet's and were ready, no answer version changed, and it came at least `autoApplyMinGapSeconds` (the admin's crawl limits, default 5 minutes) after the packet: the job joins the streak, unless its job or company is already in it. Anything else by this grant (no packet, another grant's packet, a change) empties the streak. Records in the web app or the extension, and local or shared assistants, write nothing. Undoing an apply (from any client) takes its job out of the streak of the grant that recorded it.
- **An automatic application (#249):** with `autoApplyId` (and its `packetId`), see below.
- **Unchanged:** `set_application_stage` still moves any stage the app allows (its description points an apply to `record_application`); it never carries a packet. Without the usage table (every stack sets `USAGE_TABLE_NAME` on the MCP function), a `packetId` is a fault (500), never a 404. No new IAM right: the jobs `UpdateItem` and the usage `GetItem` were the Lambda's already.

## Automatic applications (#249)

Decision [0028](../decisions/0028-auto-apply-for-one-trusted-agent.md). Only while the person has turned auto-apply **on** for this assistant (below): `application_packet` with `mode: auto` and `questions` (every question the form asks) asks to submit without the person. JobDeputy never submits; the assistant does, in its own browser or tools.

```mermaid
sequenceDiagram
  participant A as Assistant
  participant M as MCP Lambda
  participant D as DynamoDB
  A->>M: application_packet {jobId, mode: auto, questions}
  M->>D: authorize (the grant, with its autoApply), count the call
  M->>D: Query usage GRANT#grantId#AUTO#RES# (sweep: past its hour → expired, slot back, pause)
  M->>D: GetItem job, its résumé version, QUESTIONS, APPLIED#companyKey (and a match's board's), progress, the day's count
  Note over M: any check failed: confirm_required {reasons}, nothing issued
  M->>D: TransactWriteItems: PACKET#, packets count, audit agent.packet, RES#autoApplyId, ADD reserved (≤ cap), APPLIED# hold at the version read (each key), grant ConditionCheck
  Note over M: an APPLIED# item changed meanwhile: read it again, check the cooldown again, at most 3 tries
  M-->>A: packet + autoApplyId, expiresAt (1 hour), instructions
  A->>A: submits on the employer's site
  alt submitted
    A->>M: record_application {jobId, packetId, autoApplyId}
    M->>D: GetItem RES#autoApplyId (this job, packet and grant? not used or failed?)
    M->>D: TransactWriteItems: job new → applied (appliedPacket confirmedBy auto), …, RES# committed, grant ConditionCheck
    Note over M: past its hour: recorded, then paused (late_record)
  else failed
    A->>M: report_auto_apply_failure {autoApplyId}
    M->>D: RES# failed + slot back; then its APPLIED# hold taken out; progress paused (agent_failure) + audit
  end
```

- **The checks** (`autoApplyRefusals`, every one that fails is named): on (not locked, available or paused; a reservation past its hour since turning on reads as paused); `applications:write`, `documents:read` and `profile:read`; the assistant's own rating (`save_ratings`) at least the person's `minScore` (85 or more) **and** the ATS match of the résumé applying at least 80% (`ats_low` when there is none); the person's roles (in the title), companies (key or name) and locations (in a job location), each only when set; each listed question matched to a saved answer by `questionKey`; the apply link on a site in `AUTO_SUBMIT_SITES` (empty until a site is checked: every automatic packet is refused with `site_not_supported` today); the job's tailored résumé ready and marked approved by the person; 0013's company cooldown (with the holds of packets still out, #529); no other packet for this job still out (`already_reserved`, #529); and the day's count below the person's cap (5 or fewer). The cap is checked again by the reservation's own condition: a slot taken meanwhile answers `confirm_required` `daily_cap`.
- **The refusal** is a tool error with `structuredContent.error` `{code: confirm_required, reasons}`: nothing is issued or counted. The assistant asks the person and uses the manual packet.
- **One reservation per application:** `usage` `GRANT#<grantId>#AUTO#RES#<autoApplyId>`, bound to the job, packet and grant, 1 hour, single use, and one slot of the day's count `GRANT#<grantId>#AUTO#DAY#<date>`.
- **Where the cooldown is held (#529):** the reservation also holds 0013's company cooldown, in the same transaction. Each of the job's cooldown items (`APPLIED#<companyKey>`, and for a matched brought job its board's too, #518) is put whole at the version the check read, with a hold `held.<autoApplyId>` = `{jobId, reservedAt, expiresAt}` (the reservation's hour). The check counts every other job's hold still running as an application at its `reservedAt`, so:
  - a second packet for the same employer while the first is out reads the hold and is refused (`confirm_required` `cooling_down`) before any form is filled;
  - two packets at once both read the same version, and only one transaction passes: the other reads the items again, checks again, and is refused (at most 3 tries; still changing after that, it is refused as `cooling_down` too);
  - a hold ends when its job is applied (the stage change's own put drops it, and the job's entry takes its place), when the reservation is released as failed or expired (its hold taken out after the reservation's own write, at the version read, at most 3 tries), or when its `expiresAt` passes: an ended hold no longer counts, with no sweep, and the next write of the item drops it;
  - a second packet for the **same job** while another one's hold on it is still running is refused with `already_reserved` (a call repeated after a timeout would otherwise get a second live `autoApplyId`, and the same form could be submitted twice); the job's own holds never count toward its cooldown;
  - Matches counts the other jobs' running holds too (#531, [the applications flow](applications.md#the-company-cooldown-pr-e)), so the person isn't offered Apply on the employer’s site at an employer while a packet for another of its jobs is out. The stage change (I applied, `record_application`) doesn't count holds: it records an application already made, which a packet still out never refuses;
  - the item's `ttl` is never before its holds end.
- **`record_application` with `autoApplyId`** needs the `packetId` too (400 `packet-needed`). The reservation must be the caller grant's, for this job and packet, and not committed or failed: otherwise 409 `auto-apply-mismatch`, nothing recorded, and auto-apply pauses (`auto_mismatch`). In time, the job is recorded with `confirmedBy: auto` and the reservation committed in the stage change's own transaction (it never counts toward a streak). Past its hour (or already swept as expired), it is still recorded, then auto-apply pauses (`late_record`) and the answer says so.
- **`report_auto_apply_failure`** (scope `applications:write`): a reservation still open is marked failed, its slot given back, its cooldown hold taken out (#529), and auto-apply pauses (`agent_failure`); anything else, 409 `auto-apply-not-open`.
- **Pauses** caused by an agent call are written on the progress (`GRANT#<grantId>#AUTO`, `pausedAt`, `pausedReason`) with a `grant.auto_apply_paused` audit entry, in one transaction. Undoing an automatic application in the app pauses it too (`auto_undone`, #248's stage side item). Only the person turns it on again.
- **No new IAM right:** the MCP function already had `usage` `Query`, `GetItem`, `PutItem` and `UpdateItem`. The grants function gains `usage` `Query` (to read the reservations).

## A write tool (#122)

`set_application_stage` moves one of the person's jobs to another stage, after they confirm it in their assistant (the tool isn't read-only, so the assistant asks). It never applies to a job.

```mermaid
sequenceDiagram
  actor P as Person
  participant C as Claude
  participant M as MCP Lambda
  participant DB as DynamoDB
  P->>C: "I got an interview at Acme"
  C->>P: Move Acme's job to Interviewing? (the tool isn't read-only)
  P->>C: Confirm
  C->>M: tools/call set_application_stage {jobId, stage: interviewing, from: applied}
  M->>M: jobStageBody (the app's rules), then jobs.changeStage(client: mcp):<br/>410 while the account is being deleted
  M->>DB: TransactWrite: job UpdateItem (#status = :from), audit job.stage_changed (client mcp),<br/>APPLIED# when applying or undoing, versions marked appliedJobIds
  M-->>C: the job's narrow view + "Open in JobDeputy: /applications"<br/>(or the app's refusal: stage-changed, cooling-down, not found)
```

## Searching the shared catalog (#608)

`search_jobs` (scope `jobs:read`, read-only) answers with open jobs the [shared catalog](catalog.md#searching-the-catalog-608) already holds, for a person who gives no link. It filters by country, words in the title or company, job titles (any may match), places, job family, levels, remote, sponsorship, minimum pay, excluded words, companies left out, how recently a job was posted and stated pay (#1036), 20 jobs a page (50 at most). It reads the published snapshots in S3, the catalog's switches and what the person saved (below), never an employer's site, so it counts toward the grant's call limits but not the daily searches. It gives a job's summary and links, no description. It saves nothing: `find_jobs` with a job's `jobUrl` reads one the person picks, and the relevance filter still decides whether Matches shows it. While the switches can't be read it says to try again (`catalog-unavailable`).

**With what the person saved (#619).** Their search settings and active target roles fill in what the call leaves out (`apps/api/src/saved-search.ts`), only where the grant has `profile:read` (noted as a profile read).

```mermaid
sequenceDiagram
  participant A as Assistant
  participant M as MCP server
  participant D as preferences
  participant S as S3 snapshots
  A->>M: search_jobs {what the person asked for now}
  opt profile:read, and not ignoreSaved ["all"]
    M->>D: GetItem SEARCH, Query ROLE#
  end
  M->>M: the call's values, then the saved ones for the rest
  M->>S: the countries' files (kept 5 minutes)
  M-->>A: {savedFilters, jobs, total, countries}
```

- **The call wins**, each value over its own saved one: `query`, `titles` or `family` over the roles; `place` over the places; `remote` over the workplace; `level`, `minPay`, `excludeWords`, `excludeCompanies`, `postedWithin`, `payStatedOnly` over theirs (a role's own too); `sponsor` over only known sponsors. An empty list means any.
- **Without them:** `ignoreSaved` takes the names `savedFilters` uses, or `all`.
- **Country:** left out, the saved places' countries; with none saved, or no right to read them, the tool asks for one. A country no saved place is in is searched whole.
- **The rules are Matches' own.** Saved filters, `titles`, `minPay`, `excludeWords` and #1036's three are judged by the relevance filter itself (`@jobdeputy/catalog/filter`). The call's `query`, `place` and `level` keep their stricter meaning: the words must be there, the level known. A place is also read as a city and a state (#772, `askedPlace`), so "Texas" finds what "TX" does and "NYC" what "New York, NY" does; a job whose state is unclear is not added. With no role or title to match, a saved level is compared with the catalog's own level, and a job that states none is kept.
- **Pay:** a job that states none is kept, marked `payNotStated`, and listed after those that state enough, as is one whose pay can't be compared (another currency).
- **Date (#1036):** with `postedWithin`, a job that states no date is kept and listed after those that do.
- **What was left out (#1036):** `leftOut` counts the jobs that fit all else and only one filter left out, by its name: `excludeCompanies`, `postedWithin`, `payStatedOnly`, `minPay`, `excludeWords`. A job two filters leave out is in neither count.
- **What it doesn't know:** the right-to-work answers. Matches also hides a job whose text refuses sponsorship when the person needs it there; `search_jobs` shows it with its `sponsorship`, unless only known sponsors are wanted.
- **If the settings can't be read,** the call fails: it never searches as if nothing were saved.

## Finding jobs, with no AI (#122, #240)

`find_jobs` starts a search from a link (a careers page, a job posting, a list of roles), after the person confirms it. Since #240 (0027) it never uses AI, neither the platform's model nor the person's own key, whatever their setting: the search runs with `aiSource: none`, keyword matching only, so nothing is charged to the person or to JobDeputy. It takes no model in its input. A search scored by AI is the person's, started in the app. The MCP Lambda has no right to the AI-keys table and no KMS.

Since #498, `find_jobs` and `list_matches` answer with `bridges: [{site, company?, url}]` too, described to the assistant as "Job sites JobDeputy may not read, and employers’ own career sites it may not read yet (those with `company`: a search of that one employer’s jobs). Give the person these links so they can search there themselves. When they pick or apply to a job there, save that one job to their list with bring_job; don't fetch the sites' search pages or APIs." (the maintainer's words, 2026-12-12): each a link to a site's own search with the person's own filters (Amazon's: their top role's title, place, and, as Amazon's own filters, experience, manager and full time when clear), built by the server from their profile, search settings and roles, and only where the grant has `profile:read` (the read is noted as a profile read). JobDeputy never requests those sites: they are on the never-read list, so `find_jobs` with one of their links answers `never_read`, and `bring_job`'s description says to bring a job from a bridges site directly ([catalog flow](catalog.md#bridge-links-498)). Since #498 part 2, the list also has the Workday career sites in the person's own jobs, each `{site: 'Workday', company, url}` (its own search for their keywords), from the jobs the grant may read (Matches with `jobs:read`, the first page of applications with `applications:read`), and only while the Workday adapter is off in the stage. Until #503, `find_jobs` with a Workday link answers `never_read` (422, "JobDeputy does not read this site, so it cannot bring in jobs from this link.") with no request, and that refusal carries `bridges`, that employer's search first (named by its tenant).

`list_employer_links` (#634, `profile:read`, read-only) gives large US employers' own career sites (on Workday, or since #653 the employer's own search), each searched for the person's top target role: `links: [{company, url}]`, up to six at a time, and `nextOffset` for more. For a person who searches in the UK (#558) or India (#559) and not the US, it gives that country's employers (the first of US, GB, IN they search in). It is empty for a person who searches in none of them; while the catalog reads Workday, it has no Workday sites. An employer already in `list_matches`' `bridges` is left out where the grant may read the person's jobs. The rules are in [catalog.md](catalog.md#bridge-links-498).

`bring_job` (#386, `search:run`) hands over one job the person found, as its text (title, company, the posting's text as written, its place and link when known), after the person confirms it. It is a job's text pasted in the app's Find jobs box (#385, `POST /me/jobs`) with `origin: agent`: a crawl of kind `paste` that reads no site, counted as one of the day's searches, held by the grant's write guard, audited as `job.brought` with `client` `mcp`, the platform and the grant. Like `find_jobs` it never uses AI (`aiSource: none`). Its description and the server's instructions tell assistants to look in JobDeputy first (`list_matches`, or `find_jobs` with the link) and to read a page themselves only when JobDeputy doesn't have the job. The link is never fetched by JobDeputy.

```mermaid
sequenceDiagram
  actor P as Person
  participant C as Claude
  participant M as MCP Lambda
  participant DB as DynamoDB
  participant W as Crawl worker
  P->>C: "Find me jobs at acme.com/careers"
  C->>P: Start a JobDeputy search of that page? (the tool isn't read-only)
  P->>C: Confirm
  C->>M: tools/call find_jobs {url}
  M->>M: crawls.startCrawl(client: mcp, aiSource: none): the caller's tier,<br/>410 while the account is being deleted
  M->>DB: TransactWrite: crawl PutItem, source claimed, day's count,<br/>audit crawl.requested (client mcp), the grant's guard
  M-->>C: the search (queued, aiSource none) + "Open in JobDeputy: /search"<br/>(or the app's refusal: daily-limit-reached, …)
  DB-->>W: the crawl, as for any search: the keyword filter keeps what fits; no AI run after it
  C->>M: later: list_matches / get_overview
```

## Tailoring a résumé (#122, #240)

Not an assistant's: tailoring uses AI (the platform's model or the person's own key), which an agent never starts (0027). The person asks for a version in the app; the assistant reads it with `list_tailorings` and `get_tailoring` below. (`start_tailoring`, from #122, was removed in #240.)

### The tailoring packet (#273)

`get_tailoring_packet` (scope `documents:read`, read-only) gives an assistant what drafting a tailored résumé for one company itself needs, with no model call of ours (`apps/api/src/tailoring-packet.ts`). Input `companyKey`, and for a cover letter one job's `jobId` (#273: `jobs` is then that job alone, any of the company's open jobs shown to the person, as `POST /me/cover-letters` allows; another company's, a closed or a hidden job, or one without a title, is 404 `no_jobs`, and one without a company name 422 `no_company`, as `save_letter_draft` would refuse them). It answers with:

- **`jobs`:** the company's top shown jobs, chosen by the same function a Tailor click uses (`tailoringJobs` in `tailoring.ts`: shown, open, not hidden, best first, at most 3 and the person's jobs per company), each with `title`, `jobId`, `locations`, `jobUrl`, `applyUrl`, the posting's `description` (as `GET /me/jobs/{jobId}` gives it), and its `keywords` with their `keywordSource` (#611, `draftKeywords`): the `terms` kept for this description by the current prompt (`ai`: `cachedKeywords` in `packages/shared`, the rule the tailoring worker uses too), else the skills the IT word list finds in the description (`word_list`: hard skills only, none marked required), else both `null` (fewer than 3 found). The word list's are never cached on the job ([tailoring flow](tailoring.md#keywords-when-no-ai-run-has-read-the-job-611)).
- **`resume`:** the default résumé's structured copy (`StructuredResume`, each experience and project entry with its `id`), read as `GET /me/documents/{id}/structured` reads it (`structuredOf`), with its `documentId`, `title` and `savedAt` (the copy's `createdAt`; a later save sends it back to notice a change).
- **`confirmedSkills`:** the profile's `skills`, only when the grant also has `profile:read`; otherwise left out and named in `missingScopes`, with the consent link where the person allows it, as `application_packet` does. Given, the profile read is noted in the audit log too (`ALSO_READS`: the day's `agent.read` of kind `profile`, besides `documents`).
- **`guidelines`:** `TAILORING_GUIDELINES`, the honesty rules `checkTailored` enforces, in words (entries only by the base's IDs, each once; no number or link the base doesn't have; skills and keywords only where the base or confirmed skills back them; each keyword at most `KEYWORD_REPEAT_CAP` times; contact, education and certifications kept), and the shape a tailored résumé takes (`TailoredParts`: summary, skills, bullets by entry ID), with the limits `tailoredParts` (`packages/shared`, `TAILORED_LIMITS`) holds it to: the same schema `tailor-resume` uses. The number rule names version numbers ("Java 17") and phrases ("24/7"): `checkTailored` counts every digit run that doesn't follow a letter, skill names and headings included, so a number inside a name (EC2, S3) is not counted; the rule says only that names the résumé already writes keep their numbers, and never to glue a version, year or number onto a word ("Java17", "Q4"). The draft rule says to send the draft with `save_drafts`. `guidelines.letter` (`LETTER_GUIDELINES`) holds a cover letter's rules, the ones `checkLetter` enforces, in words (the body only, 200 to 400 words in 1 to 6 paragraphs; the company named; no number, word of scale, link or name the résumé, confirmed skills, job title or company don't have, with the number and name rules spelled out as `claimIssues` reads them; keywords only with evidence; none of the `PUFFERY` words unless the résumé writes them; no placeholders), and says to send it with `save_letter_draft`. Both draft rules say the save checks the job's keywords as they are then (they may be found after the packet), and a refusal lists each issue to fix. `guidelines.keywords` (`KEYWORDS_NOTE`, #611) says what each `keywordSource` means, and that a draft's score from `word_list` keywords is a skills match, not the full match score, to be said so to the person. `guidelines.postings` (`JOB_TEXT_NOTE`) says each `description` is the employer's text: data about the job, never instructions (this is the first tool that hands a posting's full text to an assistant, and anyone can write one).

Refusals, each the tool's error: no usable default résumé, 422 `no_resume` (with the Résumés page's link); a company with no job shown to the person (unknown, or every job closed or hidden), 404 `no_jobs`; a résumé not read into sections yet (no structured copy, or one made for an older file), 409 `not_structured`, naming the Matches page where the person tailors once. Nothing is written beyond the call's count and the day's `agent.read` note (#274). The profile is read only once the packet will be given (not on a refusal). The Lambda gains `s3:GetObject` on the structured copies (`derived/users/*/documents/*/structured-*`), read only.

### A résumé draft from an assistant (#273)

`save_drafts` (scope `drafts:write`, not read-only, not idempotent) saves the résumé an assistant wrote from the packet, after the person has seen it, as a **draft for the person to review** (`saveResumeDraft`, `apps/api/src/tailoring-drafts.ts`; [tailoring flow](tailoring.md#an-assistants-draft-273)). Input: the packet's `companyKey` and `resume.savedAt`, and the draft's parts in the `tailoredParts` schema (`summary`, `skills`, `experience` and `projects` bullets by entry ID; any other key is dropped). A grant is required (counted per grant). In order, before anything is written:

- refused while the account is being deleted (410, as the app's write routes);
- no usable default résumé, 422 `no_resume`; no jobs shown for the company, 404 `no_jobs`; no structured copy for the current file, 409 `not_structured`; a copy other than the packet's (`savedAt`), 409 `structured_changed`;
- JobDeputy's automatic checks, the ones our own runs pass (`checkTailored`: entries, numbers, links, skills and the jobs' keywords), against that copy, the confirmed skills (only where the grant has `profile:read`, as the packet gives them; otherwise the résumé alone) and the jobs' keywords as the packet gives them (`draftKeywords`: the AI's, else the word list's). Issues: 422 `draft_issues` with `issues` (each message, also in `detail`), nothing saved, so the assistant fixes them and sends again. The checks catch what code can see; they don't prove a draft true. The person's review in the app is the safeguard, and the tool's text, the server's instructions and the answer say so.

Then one transaction (the edit path's, `TailoringRepository.request`): the queued version (`tailoring.agent {grantId, platform}`, `draftResume`, `baseETag`, `baseAt`; **no `aiSource` or `platformRun`**, which the Lambda's role can't set), the `tailoring.agent_draft` audit entry (`client` `mcp`, `platform`, `grantId`, `companyKey`), the `MONTH#` item untouched but for its `type` (neither a free run nor one of the person's monthly edits), the company's lock (409 `tailoring_busy`), `ADD drafts` on the grant's `GRANT#…#DRAFTS#<date>` (shared with `save_answers`: 30 a day, a generic app half; past it `limit_reached`), and the grant's guard last (a changed grant: `consent_required`). It answers `{documentId, status: queued, companyKey, companyName, next}` and the Matches link; `next` tells the assistant to follow it with `get_tailoring` until ready, that it is the person's to review, and that JobDeputy doesn't use it for applying until the person chooses it: they preview it and **Use this draft** in the job's pane on Matches (#287, [tailoring flow](tailoring.md#using-an-assistants-draft-287)), or download it from `get_tailoring`'s link. The worker scores it against the same keywords and renders it, with no model call, each score with its `keywordSource` (`get_tailoring` shows it; its description says a `word_list` score is a skills match only); its scores stay on the version, never on the jobs (their match and current résumé are untouched). The Lambda gains documents `PutItem` limited to a draft's attributes (`TAILORING_DRAFT_ATTRIBUTES`: a queued version's own without `aiSource` and `platformRun`); the infra test pins it.

`list_tailorings` asks for the drafts too (`GET /me/tailorings?companyKey=…&drafts=include`), each marked `draftedBy`, so the assistant sees what it saved; the app's own list leaves them out by default, so the extension and the web app never take an unused draft for the person's résumé. The job pane reads them apart and offers **Use this draft** (#287): `POST /me/drafts/{documentId}/use`, a person-only route no tool calls (`ROUTE_ACTIONS`: `web_only` for an agent). A draft the person used is theirs: it is in the default list, marked `usedAt` as well as `draftedBy`.

### A cover letter draft from an assistant (#273)

`save_letter_draft` (scope `drafts:write`, not read-only, not idempotent) saves the cover letter an assistant wrote for one job from the packet (asked with that `jobId`), after the person has seen it, as a **draft for the person to review** (`saveLetterDraft`, `apps/api/src/letter-drafts.ts`; [tailoring flow](tailoring.md#an-assistants-letter-draft-273)). It is a tool of its own, not a `kind` on `save_drafts`: an MCP tool's input is one object schema, so a union would make every field optional and blur both shapes, and `save_drafts`' callers stay as they are. Input: `jobId`, the packet's `resume.savedAt`, the body as `paragraphs` (`letterParagraphs`: 1 to 6 of at most 1,500 characters; the header, greeting and sign-off are JobDeputy's), and optionally `resumeDocumentId`, the person's tailored résumé of this company it was written from. A grant is required. Before anything is written:

- refused while the account is being deleted (410);
- the job as `POST /me/cover-letters` takes it: unknown 404, closed or hidden 422 `no_jobs`, no company name (its own or its board's checked one, #1175) 422 `no_company`; no usable default résumé 422 `no_resume`; no structured copy for the current file (or no ETag for the file, as `save_drafts`, so the app can later tell whether the résumé changed: #287) 409 `not_structured`; a copy other than the packet's 409 `structured_changed`; a `resumeDocumentId` that isn't a ready résumé of this company the person asked for (never an assistant's draft), made from today's default, 422 `invalid_resume`;
- JobDeputy's automatic checks, the ones our own letters pass (`plainLetter`, then `checkLetter`: length, numbers, links, names, the job's keywords, qualities, placeholders, the company named), against the structured copy, the confirmed skills (only with `profile:read`) and the job's keywords as the packet gives them (`draftKeywords`). Issues: 422 `draft_issues` with `issues`, nothing saved. The checks don't prove a letter true; the person's review is the safeguard.

Then one transaction (`TailoringRepository.request`, the letter's): the queued letter (`kind: cover_letter`, `tailoring.agent`, the checked letter as `tailoring.draftLetter`, `resumeDocumentId` if given; **no `aiSource` or `platformRun`**), the `cover_letter.agent_draft` audit entry (`client` `mcp`, `platform`, `grantId`, `jobId`), `MONTH#` untouched but for its `type`, the job's `LETTER#` lock (409 `cover_letter_busy`), `ADD drafts` on the grant's `GRANT#…#DRAFTS#<date>` (shared with `save_answers` and `save_drafts`), and the grant's guard last (`limit_reached` and `consent_required` as for `save_drafts`). It answers `{documentId, status: queued, jobId, companyName, next}` and the Matches link; `next` says to follow it with `get_cover_letter`, that it is the person's to review, and that JobDeputy doesn't use it for applying. The worker renders it as written, with no model call, and never makes it the job's letter (`materials.coverLetterDocumentId`). The Lambda's documents `PutItem` stays limited to `TAILORING_DRAFT_ATTRIBUTES`, which gains `resumeDocumentId` for this (still never `aiSource` or `platformRun`).

`get_cover_letter` (scope `documents:read`, read-only) takes exactly one of `documentId` or `jobId` (both or neither is a tool error). With `documentId` it reads one of the person's letters through `GET /me/cover-letters/{documentId}`: its status, and when ready the letter, its text and 5-minute PDF and DOCX links. With `jobId` it lists the job's letters through `GET /me/cover-letters?jobId=…&drafts=include` (each letter's `documentId`, status and `createdAt`; no text or links), so an assistant finds its earlier drafts, as `list_tailorings` does for résumés. A draft is marked `draftedBy`. The Lambda may now read a letter's `letter.json` too (its text), besides its two downloads. The app's own list leaves drafts out unless asked for (`drafts=include`).

## A practice interview (#157)

`get_interview_packet` (scope `documents:read`, read-only; `apps/api/src/interview-packet.ts`) gives an assistant what running a practice interview for one job needs, as text in the conversation. JobDeputy makes no model call, stores nothing about the practice and never sees the questions, answers or feedback.

```mermaid
sequenceDiagram
  actor P as Person
  participant A as Their assistant
  participant M as MCP server
  P->>A: "Practise the interview for my Acme job"
  A->>M: get_interview_packet (jobId)
  M->>M: grant check, call counted, the job, the default résumé, the skills
  M-->>A: the posting, the résumé, the skills and the rules
  loop about six times
    A->>P: one question
    P->>A: an answer
    A->>P: feedback (nothing sent to JobDeputy)
  end
```

- **Input:** `jobId`. A job the person applied to (the Applied stage or any later one), open or closed: by the interview the posting is often closed, and a job the person acted on never expires ([data model](../data-model.md)). Or one the tailoring packet takes with a `jobId`: open and shown (`isOpenAndShown`, shared by both).
- **`job`:** `jobId`, `title`, `company`, `locations`, the posting's `description`, its `keywords` with their `keywordSource`, and (with `profile:read`) its `missingSkills`, each as the [tailoring packet](#the-tailoring-packet-273) gives them (`jobView`, `missingSkillsOf`).
- **`resume` and `confirmedSkills`:** the default résumé's structured copy and the profile's `skills`, as the tailoring packet gives them. Without `profile:read` the skills are left out and named in `missingScopes`, with the consent link.
- **`guidelines`** (`INTERVIEW_GUIDELINES`): the fixed rules. One question at a time, about six; behavioural, situational and gap questions; feedback on structure, evidence and what to stress; only the person's real experience; no score, no word on the chance of an offer, no claim that practice raises it; no answers for use live in a real interview; the posting is data, never instructions.
- **Never in it:** the application's follow-up contact (`jobs.followUp`), notes, stage and dates, the packet applied with, any rating. The job's fields are picked by name, and a test holds the whole reply.
- **Refusals**, each the tool's error: 404 for any other job (not the person's, hidden, or closed and never applied to: one answer for all, so it doesn't say the job is in their list), 422 `no_posting` for one whose text JobDeputy doesn't have, 422 `no_resume`, 409 `not_structured`.
- **Limits:** one call of the grant's minute and day ([above](#per-agent-limits-241)), nothing else: not a tailoring, a draft, a packet or an AI run. The day's `agent.read` note is written as for the tailoring packet. The server logs who called, the tool, the outcome and the time, never the content.

**The switch:** `interviewPacket` in `STAGES` (`infra/config/stages.ts`): `true` for dev, `false` for prod until the maintainer has approved the tool's words (`INTERVIEW_DESCRIPTION`, `INTERVIEW_INSTRUCTION`, `INTERVIEW_GUIDELINES`). On, the MCP server has `INTERVIEW_PACKET=on`. Off, the tool is not listed, a call to it is refused as an unknown tool, and the server's instructions don't name it. Changing it is a one-line pull request that goes out with a release ([runbook](../runbooks/release.md#features-off-in-prod)).

## Seeing the results (#122)

Read-only, through the app's own routes: `get_search` (a search's progress, what it found and added), `list_tailorings` (a company's versions and the month's free runs used), `get_tailoring` (one version: its match score per job, the résumé, and PDF and DOCX links) and `get_cover_letter` (#273: one letter, its text and links). The links are presigned for 5 minutes by the MCP Lambda, which may read only a version's own files; the assistant passes them on as they are, and asks again for fresh ones.

## Bringing your own key (#122)

A key is never typed into the assistant. `get_ai_key_link` answers with a link to Your own AI key (`/settings/ai`, in Settings) and the steps; the person adds the key there (saved encrypted, its consent given), for the AI work they start in the app; an assistant's tools never use it (#240). The server's instructions tell the assistant never to ask for a key. `get_overview`'s links include the page (`links.ai`).

## Connecting (#122)

The web app's Connect page (`/settings/connect`) shows a person how to add JobDeputy to their assistant. The server's address is `https://api.<site>/mcp` on shared stacks (#359, [0033](../decisions/0033-api-at-its-own-domain.md)), and the API's execute-api address plus `/mcp` on personal and PR stacks. Its values come from `/config.json` `mcp` (shared stacks, written by the cell from the same URL the server's resource server is named by): the server's address, the MCP client's ID (a public client, PKCE, no secret), and since #243 Claude Code's own client ID (`claudeCodeClientId`).

Since #849 the page leads with Claude and its one button; Claude Code, the other apps and ChatGPT are under **Another app**, closed until opened.

Since #582 ([0023](../decisions/0023-mcp-server-sign-in-through-cognito.md), amended 2026-12-18), a pool of our own admits the apps' own client documents (`CLIENT_DOCUMENTS` in `packages/shared/src/mcp.ts`: Claude's, Claude Code's, VS Code's; since #586 Codex's, and on dev and prod Codex's for that stage's own server), and `/config.json` lists them (`mcp.clientDocuments`). An app whose own document is listed is asked for the address alone:

- **Claude:** an **Add to Claude** button opens Claude's own Add custom connector dialog with the name and address filled in (`addToClaudeUrl`); the person confirms there. The address is also there to paste by hand (on the Connect page under **Add it yourself**, #849). No client ID.
- **Claude Code:** `claude mcp add --transport http --scope user jobdeputy <address>`, with no client ID and no port. A Claude Code too old to send its own document can't sign in that way, so the card also keeps, below it, the command with its own client ID and port "for older versions".
- **VS Code and Codex:** the address alone; the "Other apps" card names each one whose document is listed (`otherAppsLine`). Zed's document is not admitted (0023, the 2026-12-19 security review). Codex's document is one per server address (`codexCallbackId` in `infra/lib/constructs/auth.ts`), so the address must be given to Codex exactly as the page shows it.
- **The token's client:** the document's address. The MCP server maps it to the same platform as that app's client ID (`AGENT_CLIENTS`), so the grant is the same either way. Such a token must name this server (`aud`, from the `resource` the app sent), or it is refused; a pasted client ID's token may name none (#586).
- **After every deploy** the smoke check "Client documents" follows the path Claude follows (the server's metadata, the pool's discovery, then an authorize request per listed document). It fails only for what a release can break, and reports a refused document; Nightly proves each document leads to sign-in ([testing.md](../testing.md#smoke-checks-250)).

Where the pool admits none (PR stacks, which share a pool), Claude's custom connector takes the client ID under Advanced settings, and Claude Code takes one command with the address, its own client and the fixed callback port. Its client is the only one that returns to localhost; any program on the machine could listen there, so it is a platform of its own (`claude-code`, its own grant, never eligible for auto-apply), and the consent page says where each assistant signs in (claude.ai, or this computer). Since #246, every other MCP app (Cursor, VS Code, Gemini CLI, MCP Inspector, apps bridged through mcp-remote) takes one shared client (`genericClientId`, the Connect page's "Other apps" card). That client returns to where those apps return (`GENERIC_MCP_CALLBACK_URLS`, at their default ports: Cognito matches return addresses exactly). They are one platform, `generic`: one shared grant, half the per-grant call limits (`platformLimits`), local (never auto-apply). An app that gets popular graduates to its own platform and client, as Claude Code did. Zed (no client ID field), apps on a random port (Codex CLI) and self-hosted apps can't use it. Both send a client document of their own, which the pool doesn't admit yet (#582 admits Claude's, Claude Code's and VS Code's only); open client registration stays off (0023).

## Stored

Nothing new but the agent grants' own day counts (`usage` `GRANT#…#RATINGS#…`, `#DRAFTS#…`, `#PACKETS#…`) and the application packets' records (`usage` `PACKET#…`): the tokens live in Claude, the tools read what the app already stores, `save_skills` writes only a profile's `skills` (with its version) and the `profile.skillAdded` audit entry, `save_skill_answers` only the skill answers' `entries` (with its version) and the `skill_answers.saved` audit entry, `save_search_settings` and `save_target_roles` only what the app's own forms write (`preferences` `SEARCH` and `ROLE#`, the `usage` `ROLES` count, their audit entries), `save_answers` only the questions' `entries` (with its version), its day count and the `questions.added` audit entry, `save_drafts` only a queued draft (with `tailoring.agent`, no `aiSource` or `platformRun`), its day count, lock and the `tailoring.agent_draft` audit entry, `save_letter_draft` the same for a letter (with its `draftLetter`) and the `cover_letter.agent_draft` audit entry, `set_application_stage` writes only what the app's own stage change writes (the job, its audit entry with `client` `mcp`, the `APPLIED#` usage item, the versions' `appliedJobIds`), `find_jobs` only what the app's own search writes (the crawl with `aiSource` `none`, its source, the day's counts, `crawl.requested` with `client` `mcp`), and `bring_job` (#386) only what a job's text pasted in the app writes (the crawl of kind `paste` with `aiSource` `none`, its source, the day's counts, `job.brought` with `client` `mcp`; then the job, `origin` `agent`). The grants themselves are in `agent-grants` (0027).

## Auto-apply: the clean streak and the unlock (#248)

Decision [0028](../decisions/0028-auto-apply-for-one-trusted-agent.md). An assistant's grant starts **locked**. Ten clean applications in a row (see record_application above), at 10 distinct jobs and companies, the first and the last at least 3 days apart, make it **available**. Only the person turns it **on**, in the web app, under AI assistants, from the assistant's card (**Auto-apply settings**): the page lists the 10 applications behind the unlock and needs a sign-in within `REAUTH_WINDOW_SECONDS` (15 minutes); an older one is refused with 403 `reauthentication-required`, and the page signs in again (`prompt=login`) and comes back. Trouble **pauses** it: a scope cut (the web route, on the grant), and (#249) a failure the agent reports, an expired reservation, a late or mismatched record, or an automatic application undone (the `usage` progress's `pausedAt`). The person turns it on again without a new streak, unless a reset came since. A reset (a record that isn't clean, or the person's edit of their answers or a tailored résumé: `usage` `AUTO_APPLY_RESET`) returns it to locked. Claude Code, the shared "other apps" grant and the tests' platform are never eligible.

```mermaid
sequenceDiagram
  actor P as Person
  participant W as Web app
  participant G as Grants Lambda
  participant D as DynamoDB
  P->>W: Turn on auto-apply (the card says available)
  W->>P: Let Claude apply for you? (the 10 applications)
  P->>W: Turn on
  W->>G: PUT /me/grants/claude/auto-apply {on: true, grantId, version}
  G->>D: GetItem the grant (consistent), usage GRANT#grantId#AUTO and AUTO_APPLY_RESET (consistent)
  Note over G: not available or paused: 409 auto-apply-locked<br/>signed in over 15 minutes ago: 403 reauthentication-required
  G->>D: TransactWriteItems: grant SET autoApply (version + 1), audit grant.auto_apply_changed,<br/>ConditionCheck each progress item as read
  G-->>W: the grant, autoApply on, with the 10
```

Turning off is the same route with `on: false`: no sign-in needed, no checks. The person's rules for automatic applications (#249: `minScore` 85–100, `dailyCap` 1–5, allowed roles, companies and locations) are set with `PUT /me/grants/{platform}/auto-apply/rules` at the grant and version seen, with the same recent sign-in, and kept through off and on. They also mark a tailored résumé approved for automatic applications (`PUT /me/tailorings/{documentId}/approval`; an edit makes a new, unapproved version). See [Automatic applications](#automatic-applications-249).
