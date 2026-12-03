# 0023: JobDeputy as a remote MCP server, signed in through our own Cognito login

- **Status:** Accepted
- **Date:** 2026-11-28
- **Task:** #122

## Context

People should be able to use JobDeputy from their AI assistant (Claude first) as well as from the web app and the extension. Claude connects to remote MCP servers over Streamable HTTP and signs in with OAuth 2.1 and PKCE. It gets a client ID in one of three ways:

- Dynamic Client Registration (RFC 7591);
- a Client ID Metadata Document;
- a client ID the person types in (or, for a connector listed in Claude's directory, one Anthropic holds for it).

Cognito, our only sign-in, supports neither of the first two.

## Options considered

1. **One ready-made public Cognito client for MCP (chosen).**
   - **Directory users:** once we're listed, Anthropic holds the client ID, so they paste nothing.
   - **Claude Code plugin:** it carries the ID.
   - **Until then:** someone adding JobDeputy by hand pastes the public client ID once.
   - **What stays the same:** sign-in is our managed login, reusing an existing session (0022).
2. **Our own OAuth server in front of Cognito**, with Client ID Metadata Documents or DCR, its own tokens, and refresh tokens in DynamoDB. That's no paste, ever, but it's large, security-critical code that holds sessions. Refused for now: a directory listing removes the paste without it.
3. **A local MCP server** (an npm package on the person's machine). Refused: it needs an install, and doesn't work in claude.ai or on mobile.

## Decision

- **Sign-in:** the `McpClient` in `infra/lib/constructs/auth.ts`:
  - Public, with no secret (Claude Code runs on the person's machine).
  - Authorization code with PKCE only. Scopes `openid email`, never the web app's scope.
  - Revocable refresh tokens, with the shared 30-day session of 0022.
  - It returns only to `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback` (Anthropic asks for both; the callback may move), and to Claude Code's fixed `http://localhost:47823/callback` (`--callback-port 47823`), because Cognito matches the port too.
  - Its ID is a stack output (`McpClientId`).
- **The server:** `POST /mcp` on the existing HTTP API, served by `apps/api/src/mcp.ts` (the MCP SDK's web-standard Streamable HTTP transport). It's **stateless**: a new server for each request, JSON answers, no sessions, no event stream. `GET` and `DELETE` get a 405.
- **Open at API Gateway, checked in the Lambda:**
  - **Why:** API Gateway's own 401 can't carry the `WWW-Authenticate` header Claude needs to find where to sign in (RFC 9728).
  - **What's open:** the MCP routes and the protected-resource metadata (`/.well-known/oauth-protected-resource/mcp`; no root document, which RFC 9728 would have name the origin). The metadata names the pool's issuer, and Claude reads Cognito's OpenID discovery from there.
  - **Which tokens pass:** every call to `/mcp` checks its token with `aws-jwt-verify`. It must be an access token from this pool, issued to the MCP client (on dev stacks, also to the tests' client). A token from the web app or the extension is refused.
  - **Pinned:** the infra test lists these routes, by name, as the product API's only open routes.
- **Tools:**
  - They call the app's own routes in-process with the caller's verified claims, so every API rule holds unchanged: whose data, the account being deleted, what each view shows.
  - The first set is **read-only**: `get_profile`, `list_matches`, `list_applications`, `list_resumes`, and (amended 2026-11-28) **`get_overview`**, the "start here" tool: plan, what the profile is missing, résumés, matches, applications by stage, searches running, next steps. It reads the same routes, plus the person's searches (`GET /me/crawls`, a read of the searches table only; of the AI-keys table, see `find_jobs` below). Each answer ends with a link to its page in the app (`SITE_URL`), where the stack has a site.
  - The Lambda is granted reads only and **no KMS**, so self-identification answers can't be read (0019). An infra test pins this.
  - Write tools, each confirmed by the person in their assistant (not read-only, so the assistant asks). Submitting an application is never one of them.
    - **Amended 2026-11-29 (aligned 2026-11-28): `set_application_stage`**, a job moved to another stage as the app's route does it (`jobs.changeStage`: the stage the person saw, the app's own rules, the cooldown), the audit entry's `client` `mcp`. The Lambda gains that transaction's writes only: `UpdateItem` on jobs, `PutItem` on audit and usage, and on documents an `UpdateItem` limited to `appliedJobIds`. The infra test lists these actions, the four tables they reach, and the documents condition; still no KMS and no AI-keys table.
    - **Amended 2026-11-29 (maintainer's direction: JobDeputy is AI-first, usable fully from Claude and ChatGPT, with the person's own model as in the app): `find_jobs`**, a search started from a link as the app's route starts it (`crawls.startCrawl`): the person's AI setting (their own key, or the free model) unless they name another, their tier's limits, refused while the account is being deleted, the audit entry's `client` `mcp`.
      - Their setting is in the preferences table, which the server already read. Whether their key works is the one read of the AI-keys table: a `Query` that must set `Select` to `SPECIFIC_ATTRIBUTES` and names no attribute but `userId`, `provider` and `status` (`AiKeyRepository.status`). There is no `GetItem`: one without a projection returns the whole item whatever an attribute condition says. So the encrypted key never reaches this server, and it still has **no KMS**: the work runs in the worker, which decrypts the key, as for the app.
      - The Lambda also gains the search's own writes (as the searches function has): the crawl (`PutItem`, `GetItem`, `UpdateItem`), the page it claims (sources `GetItem`, `UpdateItem`), and the counts (usage `UpdateItem`). The infra test lists the six tables writes reach and the one AI-keys statement.
    - **Amended 2026-11-29, on the same terms: `start_tailoring`**, a tailored résumé for one company's best jobs in Matches, asked for as the app's route asks (`tailoring.startTailoring`): the person's AI setting unless they name another, the month's free runs, the company's lock, the caller's tier, refused while the account is being deleted, the audit entry's `client` `mcp`. The Lambda gains one write: documents `PutItem`, the queued version, as the tailoring API puts it, and only with a queued version's own attributes (`TAILORING_REQUEST_ATTRIBUTES`), so no item it puts carries an upload's text or its default flag. A policy can't stop a put from replacing an item: the transaction's `attribute_not_exists` condition does. The worker makes it as for the app. The tailoring API's own read of a key is now the same status-only `Query` (`AiKeys.grantStatusRead`), since the two share the code.
    - **Amended 2026-12-03 (#240, decision 0027): agents never use AI.** `start_tailoring` is removed, with the Lambda's documents `PutItem`; `find_jobs` always runs with `aiSource: none` and takes no model, so the Lambda loses its AI-keys status read too. The two amendments above stand as history.
    - **Amended 2026-12-03 (#273, decision 0027): `save_ratings`**, the assistant's own rating of the person's jobs, kept as `jobs.agentRating` apart from the app's score (it never hides or orders a job), counted per grant (500 a day), audited, with the grant's guard. No new right: the Lambda already updates jobs (`set_application_stage`) and the usage counters.
    - **Amended 2026-12-03 (#273, decision 0027): `save_skills`**, skills the person confirmed added to their profile through the profile API's own `addSkill` (never a duplicate, never past the cap, refused while the account is being deleted), the audit naming the agent, the grant's guard in the same transaction. The Lambda gains one `users` `UpdateItem`, limited to the attributes `skills`, `version` and `updatedAt` (with the keys and `type`), never a put or a delete, so it can't replace or erase any item (self-ID's included). The infra test pins it.
    - **Amended 2026-12-03 (#273, decision 0027): `save_answers`**, answers the person approved saved to their own questions through the answers route's own `addAnswers` (never changing a saved answer, refused while the account is being deleted), the grant's day count (30) and guard in the same transaction. The `users` `UpdateItem` also allows `entries`, `createdAt` and `schemaVersion` (the first save creates the item); still never a put or a delete, and never `status` or `username`, so it can't start an account deletion. The infra test pins it.
    - **Amended 2026-12-03 (#273, decision 0027): `application_packet`** (manual mode), what applying to one of the person's new jobs needs: the job, the résumé and cover letter applying records (`appliedVersions`, as `changeStage` records them) with 5-minute download links, the everyday applicant answers and the saved question answers; never the self-ID answers. The documents only with `documents:read` and the answers only with `profile:read` (what their own read tools need); a part left out is named in `missingScopes`. It never applies: the person reviews the form and clicks Submit (0013), then the assistant records it with `record_application`. One transaction: the `usage` `PACKET#<packetId>` record (30 days), the grant's day count (20), the `agent.packet` audit entry and the guard. The Lambda gains only `s3:GetObject` on a cover letter's PDF and DOCX (to presign them; never its JSON); the infra test pins it.
    - **Amended 2026-12-03 (#273, decision 0027): `record_application`**, the person's word that they submitted an application: new → applied through `jobs.changeStage` (the 0013 cooldown, the audit entry, the guard), as `set_application_stage` does. With a `packetId` (the caller's own packet, issued for that job, else 404 and nothing changed), the packet's evidence is kept on the job as `appliedPacket` (with `confirmedBy` `person`) in the same transaction, and the audit entry names it. No new right: the Lambda already updates jobs and reads usage.
    - **Amended 2026-11-29: seeing the results**, read-only, through the app's own routes: `get_search` (`GET /me/crawls/{crawlId}`), `list_tailorings` (`GET /me/tailorings?companyKey=`) and `get_tailoring` (`GET /me/tailorings/{documentId}`: the version, its résumé, and 5-minute download links). The Lambda gains `s3:GetObject` on a tailored version's own files (résumé JSON, PDF, DOCX) only, never an upload or a letter; the infra test pins it.
    - **Amended 2026-11-29: `get_ai_key_link`**, read-only and reading nothing: a link to the AI model page (`/settings/ai`, #197), where the person adds their own key, with the steps. The server's instructions tell the assistant never to ask for a key in the conversation (decided on #122: keys are never typed into an assistant). It is offered only where the stack has a web app (the shared stacks), and named so it is plainly a link: it takes no key.
- **Audit:** one log line per tool call, with the user, tool, outcome and duration, including a call the SDK refused before a tool ran (an unknown name, input that doesn't fit). Never values.
- **One message per request:** a JSON-RPC batch gets a 400 (the 2025-06-18 spec dropped batches), so one request runs at most one tool call within API Gateway's throttle (decision 0005).
- **Silent reuse:** with the shared session of 0022, Connect completes with no page for someone already signed in, as the maintainer asked. That relies on Claude tying the OAuth `state` to the sign-in it started (RFC 6749 §10.12), so an authorize link started by someone else can't link another person's account. The by-hand connect also checks this.
- **Clients:** server-side and native clients only: Claude's hosted apps call from Anthropic's servers, and Claude Code from the person's machine. The open routes keep the API's CORS (the site's origin only), so a client running in a web page (such as the MCP Inspector) can't connect.
- **Faults:** a tool that hits a fault of ours (a route that throws or answers 5xx) makes the whole reply a generic 500, logged, never its message, and API Gateway's 5xx alarm counts it. A token that can't be checked because the pool's keys can't be fetched gets a 503, never a 401, so Claude doesn't send the person back to sign in.
- **Callers:** the routes always see an MCP caller without the web app's scope, as a real MCP token has, whichever client's token it was (dev stacks also take the tests' client).

- **Amended 2026-12-03 (#242, decision [0027](0027-agent-grants-in-a-table-of-their-own.md)): signing in is no longer enough.**
  - **A grant on every call:** every tool call also needs the person's grant for the assistant's platform (`authorize()`, #237), on every stack (`AGENT_GRANTS=enforce`). A token is still checked as above; the grant says what it may do (its scopes), and a revoke stops writes at once and reads within a minute.
  - **Tool errors, not 401s:** a refusal is a tool error with structured content (`consent_required` with the consent link, `web_only`, `rate_limited`, `limit_reached`, `service_paused`, #239, #241), so the assistant shows the link or waits instead of signing in again. A 401 still means the token itself is bad. A grant that can't be checked is a 503.
  - **One Cognito client per agent platform:** (#243 split Claude Code's localhost sign-in into its own client and platform, `claude-code`; #246 added one shared client, `mcp-generic`, for every other MCP app: platform `generic`, one grant, half the limits, never auto-apply.) the client a token was issued to names its platform (`AGENT_CLIENTS`: the MCP client is Claude's; dev stacks' tests client is `test`), and a person grants each platform separately. A new platform (ChatGPT, a generic MCP client) gets its own client.
  - **Existing connections:** nothing about an assistant's access was stored before, so someone connected earlier is refused once with `consent_required` and carries on after saying yes on the consent page.
  - **No AI for agents** (#240): see the amendment of the tools above.

## Consequences

- **Pasting the client ID:** someone adding JobDeputy by hand before it's listed pastes it once. The web app will show it on a "Connect to Claude" page.
- **Claude Code:** it needs `--client-id <ClaudeCodeClientId> --callback-port 47823` (amended 2026-12-03, #243: its own client, the only one returning to localhost; the hosted Claude client no longer does), unless the plugin carries both. Someone who added JobDeputy to Claude Code before #243 runs the new command once: their old connection keeps working until its refresh token ends (30 days), but signing in again needs the new client ID.
- **The two open routes:** each one answers without a token only with the metadata, a 401, or a 405.
- **Discovery:** Claude must use Cognito's OpenID discovery, because Cognito has no RFC 8414 document. MCP clients on the 2025-11-25 spec try both.
- **The `resource` parameter (RFC 8707), amended 2026-11-28 after the first real connect:** Claude sends the MCP server's URL as `resource`. Cognito accepts it at `/oauth2/authorize` but then refuses the code at `/oauth2/token` (`invalid_grant`) unless that URL is one of the pool's **resource servers**, as reproduced against the dev pool. So the stack registers a resource server whose identifier is the MCP URL (`McpResourceServer`, with one scope of its own that no client needs). Cognito then binds the access token to it (`aud` = the MCP URL). Refreshes keep the binding, with or without `resource` (tested by hand, so no hourly sign-in).
  - **One value:** the stack builds the URL once (`MCP_RESOURCE`) for both the resource server's identifier and what the metadata advertises, so the two can never differ (after a custom API domain, say).
  - **The server checks `aud`:** a token bound to another resource is refused. One with no `aud` (a client that sends no `resource`) is bound by its client ID alone.
  - **The scope:** the resource server's own scope (`…/mcp`) is never given to a client, nor listed in `scopes_supported`. Cognito binds tokens without it.
