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
  C->>B: open /oauth2/authorize (MCP client ID, PKCE S256, resource)
  B->>L: sign in, or reuse the shared session (0022): no password
  L-->>C: code to claude.ai (or claude.com)/api/mcp/auth_callback, or localhost:47823/callback (Claude Code)
  C->>L: POST /oauth2/token (code + PKCE verifier, resource)
  Note over L: resource is a registered resource server (the MCP URL), else invalid_grant
  L-->>C: access token (1 h, aud = the MCP URL), refresh token (30 days)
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

## The grant check, before every tool (#237, [0027](../decisions/0027-agent-grants-in-a-table-of-their-own.md))

Every tool is registered behind `authorize()` (a tool with no action in `MCP_TOOL_ACTIONS` can't be registered). It refuses an agent without a grant where the stack sets `AGENT_GRANTS=enforce`: dev and PR stacks since #238 (the integration tests' `test` assistant is granted through `POST /me/grants`, as a person would); prod once existing users are asked once (#242). Without it every tool runs as above.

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
| `limited` {`retryAfter`, `reason`} | the app's own 429 (`reason`: its code, such as `tailoring_allowance`; when: its Retry-After, else its problem's `nextAt`; the daily crawl limits send Retry-After to the next UTC midnight) | tries again after `retryAfter` seconds |

`grant_check_unavailable` is not a tool error: the grant couldn't be read, so the request answers HTTP 503 with `Retry-After` (an outage of ours, which the API's 5xx alarm counts), and the JSON-RPC error says when to try again in words and in its `data`. A tool's other failure is still ours: a 500. An agent's own limits (`rate_limited`, `limit_reached`) come with #241.

## Approving, changing and revoking a grant (#238)

Only in the web app (the routes need its scope; agents get `web_only`). An assistant refused with `consent_required` shows its link, `/connect?platform&scopes&acct`: the consent page checks the link's account against the signed-in one (`GET /me/grants`' `account`; another account is blocked, with Sign out), then posts the person's yes (or adds to a live grant with PATCH). The Assistants page lists, changes and revokes.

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

## Finding jobs, with the person's own model (#122)

`find_jobs` starts a search from a link (a careers page, a job posting, a list of roles), after the person confirms it. It uses their AI setting, as the app does: their own key if they chose one, otherwise the free model. A model they name for this search must be the free one or a key that works (its status, read alone); their default is taken as it is, and a key that stopped working stops the AI work later with a reason (0009). The server never sees the key itself.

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
  M->>M: crawls.startCrawl(client: mcp): the caller's tier,<br/>410 while the account is being deleted
  alt no aiSource named
    M->>DB: preferences GetItem AI_SETTINGS: their default, taken as it is (0009)
  else they name a provider
    M->>DB: ai-keys Query (Select SPECIFIC_ATTRIBUTES, status only): does that key work?
  end
  M->>DB: TransactWrite: crawl PutItem, source claimed, day's count (and a free run when platform),<br/>audit crawl.requested (client mcp)
  M-->>C: the search (queued, its aiSource) + "Open in JobDeputy: /search"<br/>(or the app's refusal: ai-key-not-usable, daily-limit-reached, …)
  DB-->>W: the crawl, as for any search: the worker decrypts their key (KMS) and scores
  C->>M: later: list_matches / get_overview
```

## Tailoring a résumé (#122)

Where grants are enforced (dev and PR stacks since #238; prod after #242), `start_tailoring` is refused for every assistant with `web_only` (0027: agents never start AI work for a person; #240 takes the tool out). Elsewhere it runs as below.

`start_tailoring` asks for a version of the person's default résumé tailored to one company's best jobs in Matches (at most 3), after they confirm it. It goes through the same code as the Tailor button (`tailoring.startTailoring`): their AI setting or a model they name (its key's status read alone), the month's free runs when it's the free model, one at a time per company. The documents stream starts the tailoring worker, as for the app; the version is ready in the job's pane in Matches. The answer links there, and a refusal (`tailoring_allowance`, `tailoring_busy`, `no_resume`, `no_jobs`, `model_needed` when their setting is no model, or `ai-key-not-usable` for a key that isn't saved or doesn't work) is the tool's error, with when to try again where the app says.

## Seeing the results (#122)

Read-only, through the app's own routes: `get_search` (a search's progress, what it found and added), `list_tailorings` (a company's versions and the month's free runs used) and `get_tailoring` (one version: Résumé match per job, the résumé, and PDF and DOCX links). The links are presigned for 5 minutes by the MCP Lambda, which may read only a version's own files; the assistant passes them on as they are, and asks again for fresh ones.

## Bringing your own key (#122)

A key is never typed into the assistant. `get_ai_key_link` answers with a link to the AI model page (`/settings/ai`) and the steps; the person adds the key there (saved encrypted, its consent given), and from then on `find_jobs` and `start_tailoring` use it when it is their setting. The server's instructions tell the assistant never to ask for a key. `get_overview`'s links include the page (`links.ai`).

## Connecting (#122)

The web app's Connect page (`/settings/connect`) shows a person how to add JobDeputy to their assistant. Its two values come from `/config.json` `mcp` (shared stacks, written by the cell from the same URL the server's resource server is named by): the server's address and the MCP client's ID (a public client, PKCE, no secret; Cognito registers no clients itself, so Claude's custom connector takes it under Advanced settings). Claude Code takes one command with both and the fixed callback port.

## Stored

Nothing new: the tokens live in Claude, the tools read what the app already stores, `set_application_stage` writes only what the app's own stage change writes (the job, its audit entry with `client` `mcp`, the `APPLIED#` usage item, the versions' `appliedJobIds`), `find_jobs` only what the app's own search writes (the crawl, its source, the day's counts, `crawl.requested` with `client` `mcp`), and `start_tailoring` only what the Tailor button writes (the queued version, the company's lock and the month's count, `tailoring.requested` with `client` `mcp`).
