# Security

How the app is protected, what was checked, and what is still open. Written in the #167 review
(2026-11-29). Update it when a change adds a route, a role, an open endpoint, or a new kind of
personal data.

## Threat model

| Actor | Can reach | Main risks |
|---|---|---|
| Anyone on the internet | the site (CloudFront), the API's open routes (`/mcp` and its metadata), the sign-in pages; on dev only, the test-site API (public, holds no data) | exhausting limits, XSS on the site, account enumeration |
| A signed-in user | every `/me/*` route with their own token | reading or changing another user's data, cost (crawls, AI runs), SSRF through a link they give |
| The extension | only `EXTENSION_API_ROUTES` | a page posting messages to it |
| An MCP client (Claude; ChatGPT later, through the same client) | `/mcp` with a token from its own client | another resource's token, writes beyond what was granted |
| A job site the crawler reads, or a Greenhouse form the extension fills | the crawler and the LLM prompts; the extension's content script, and its question text in AI answer drafts | SSRF via redirects, prompt injection |

## Controls, and where they live

| Area | Control | Where |
|---|---|---|
| Authorization | Every route needs a Cognito token (`defaultAuthorizer`), except the MCP server's, which checks its own (and, on dev only, the separate test-site API). The user comes only from the token's claims; no route takes a userId from the body, path or query. Every user-data table is keyed by `userId` (the dev-only ping tables are keyed by `id` and expire by TTL). | `infra/lib/cell-stack.ts`, `packages/shared/src/auth.ts` |
| Extension | Its tokens reach only its routes: every other route asks for the web scope (an aspect, so new routes count). Permissions: `identity`, `storage`; hosts: the API, the files origin, Greenhouse. `externally_connectable`: the site only (unpacked, non-store builds also allow the local web origin), and each message's sender is checked again. | `packages/shared/src/extension.ts`, `infra/lib/cell-stack.ts` (the aspect), `apps/extension/src/manifest.ts`, `apps/extension/src/messages.ts` (the sender check) (decision 0020) |
| MCP server | `aws-jwt-verify`: access tokens of the MCP client only (on dev, the integration-tests client too). `aud`, when present, must be this server; a token without one (a client that sent no `resource`) is bound by its client ID alone. Never given the web scope; no KMS. | `apps/api/src/mcp.ts` (decision 0023) |
| Input | Zod on every API body, with limits; `/mcp` bodies are checked by the MCP SDK and each tool's input schema (batches refused), bounded by API Gateway's payload limit. Uploads are presigned POSTs that S3 enforces (size range, fixed `Content-Type`). | `packages/shared/src/*.ts`, `apps/api/src/documents.ts` |
| Own AI keys | KMS, encryption context `{userId, provider}`. Encrypt: the key API; decrypt: the key-check, relevance and tailoring workers only. Never logged. Voluntary self-ID answers use their own context (`purpose`), granted to the profile API alone, so neither opens the other's. | `infra/lib/constructs/ai-keys.ts`, `infra/lib/cell-stack.ts` (the profile API) (decisions 0009, 0019) |
| SSRF | URL rules, a connect-time check of every resolved address (IPv4 inside IPv6 included), DNS pinned in the dispatcher, redirects followed by hand. Every crawler fetch goes through it. | `apps/worker/src/fetch/` |
| Site | CSP `script-src 'self'` (no inline script), `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self'`; HSTS, framing denied, `strict-origin-when-cross-origin` referrer. No raw HTML rendering. | `infra/lib/web-stack.ts` |
| CORS | The site's origin only, on the API and the documents bucket; a stack without a site origin has no CORS rule. | `infra/lib/cell-stack.ts`, `infra/lib/constructs/documents.ts` |
| Sign-in | Cognito Essentials, `preventUserExistenceErrors` on every client (sign-in, reset and confirmation; not sign-up, see Accepted risks), optional OTP MFA, email-only recovery. The tests client and test users exist on dev only; dev pools also accept the local web origin (Vite) as a sign-in callback. | `infra/lib/constructs/auth.ts` (decisions 0021, 0022) |
| Google sign-in | Its client secret is an SSM SecureString, read only by the deploy-time function that sets the pool's provider; the template names it, never holds it. Google is asked for the address only (`openid email`). A Google sign-in is linked to an existing account only when Google verified the address and the account is confirmed and verified; an unconfirmed sign-up with that address (never signed in, no data) is removed in its place. The trigger has these Cognito rights on its own pool only where Google is on. A refusal's text is never shown by the site, and only a sign-in under way acts on one. | `apps/api/src/google-sign-in-provider.ts`, `apps/api/src/pre-signup.ts`, `apps/web/src/lib/auth/refusal.ts` (decision 0025) |
| Logs | No email, answers, résumé text, self-ID values or keys in log lines. | every `logger` call |
| Limits | The stage's default route throttle (prod 50 rps, dev 5), one bucket shared by every route (load-tested, #209); requests the stage refuses before any route (no or a bad token, unknown paths, preflights) did not use it (measured). The routes open without a token (the MCP server's) each have their own bucket (prod: `POST /mcp` 10 rps, the metadata 5, `GET` and `DELETE /mcp` 2; dev: 2, 1, 1, 1; together within the stage's rate, as buckets add up), so a flood there does not use the signed-in routes' share. It still lands on the account's Lambda concurrency, which the functions share (see Open); crawls and lists per day; platform AI runs per week and month; platform-model tailorings (and cover letters) and all edits per month (own-key tailorings have no monthly cap, #212); answer drafts, key checks and reports per day. | `infra/lib/cell-stack.ts`, `packages/shared/src/crawl.ts`, `lists.ts`, `tailoring.ts`, `answer-drafts.ts`, `ai.ts`, `reports.ts` |
| Dependencies | A nightly audit in the alert email; fixes follow the alarms runbook (the first fixed release at least two weeks old). | `docs/runbooks/alarms.md` |

## Accepted risks

- **Sign-in tokens are kept in `localStorage`** (Amplify's default). An XSS could read them; the
  strict CSP is the guard.
- **Sign-up can confirm an account exists.** Cognito's sign-up answers that an email is already
  registered (`preventUserExistenceErrors` doesn't cover sign-up), on managed login too.
- **Refresh tokens last 30 days** (decision 0022). Check Cognito's refresh-token rotation when we
  move to prod.

## Open

| Item | State |
|---|---|
| [#209](https://github.com/jobdeputy/jobdeputy/issues/209): per-address limits. A flood on an open route now stays on that route, but someone with an account (or many accounts) can still use up the shared default bucket | Q for maintainer: AWS WAF can't attach to an HTTP API, so per-IP limits need CloudFront in front of the API (a web ACL is about $5 a month plus $1 a rule while idle, and the API's address changes: the MCP URL, its resource server and the Connect page follow it). Meanwhile one client without an account can hold `POST /mcp` (10 rps) or its metadata (5) and so deny MCP to every assistant user (the web app and extension are unaffected) |
| Lambda concurrency: the dev account runs at most 10 functions at once (no reserve possible); a flood on `/mcp` used it up in the #209 load test (503s), so in dev the route limit does not keep the other functions running | Before launch: raise the prod account's quota, then give the MCP function a reserved cap so it cannot starve the others (#168) |
| [#210](https://github.com/jobdeputy/jobdeputy/issues/210): dependency advisories through the MCP SDK | Production fixed (#211); the test tooling's in #214 |
| IAM least privilege proven with `aws iam simulate-principal-policy`, per function role | Needs AWS access |
| An automated scan (OWASP ZAP baseline) against dev | Needs AWS access |
| [#212](https://github.com/jobdeputy/jobdeputy/issues/212): own-key tailorings have no monthly cap | To decide |
| [#154](https://github.com/jobdeputy/jobdeputy/issues/154): account sharing | Before launch |
