# Security

How the app is protected, what was checked, and what is still open. Written in the #167 review
(2026-11-29). Update it when a change adds a route, a role, an open endpoint, or a new kind of
personal data.

## Threat model

| Actor | Can reach | Main risks |
|---|---|---|
| Anyone on the internet | the site (CloudFront), the API's open routes (`/mcp` and its metadata), the sign-in pages | exhausting limits, XSS on the site, account enumeration |
| A signed-in user | every `/me/*` route with their own token | reading or changing another user's data, cost (crawls, AI runs), SSRF through a link they give |
| The extension | only `EXTENSION_API_ROUTES` | a page posting messages to it |
| An MCP client (Claude, ChatGPT) | `/mcp` with a token bound to it | another resource's token, writes beyond what was granted |
| A job site the crawler reads | the crawler and the LLM prompts | SSRF via redirects, prompt injection |

## Controls, and where they live

| Area | Control | Where |
|---|---|---|
| Authorization | Every route needs a Cognito token (`defaultAuthorizer`), except the MCP server's, which checks its own. The user comes only from the token's claims; no route takes a userId from the body, path or query. Every table is keyed by `userId`. | `infra/lib/cell-stack.ts`, `packages/shared/src/auth.ts` |
| Extension | Its tokens reach only its routes: every other route asks for the web scope (an aspect, so new routes count). Permissions: `identity`, `storage`; hosts: the API, the files origin, Greenhouse. `externally_connectable`: the site only, and each message is checked again. | `packages/shared/src/extension.ts`, `apps/extension/src/manifest.ts` (decision 0020) |
| MCP server | `aws-jwt-verify`: access tokens of the MCP clients only, `aud` must be this server. Never given the web scope; no KMS. | `apps/api/src/mcp.ts` (decision 0023) |
| Input | Zod on every body, with limits. Uploads are presigned POSTs that S3 enforces (size range, fixed `Content-Type`). | `packages/shared/src/*.ts`, `apps/api/src/documents.ts` |
| Own AI keys | KMS, encryption context `{userId, provider}`. Encrypt: the key API; decrypt: the LLM workers only. Never logged. Voluntary self-ID answers use their own context (`purpose`), so neither opens the other's. | `infra/lib/constructs/ai-keys.ts` (decisions 0009, 0019) |
| SSRF | URL rules, a connect-time check of every resolved address (IPv4 inside IPv6 included), DNS pinned in the dispatcher, redirects followed by hand. Every crawler fetch goes through it. | `apps/worker/src/fetch/` |
| Site | CSP `script-src 'self'` (no inline script), `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self'`; HSTS, framing denied, strict referrer. No raw HTML rendering. | `infra/lib/web-stack.ts` |
| CORS | The site's origin only. | `infra/lib/cell-stack.ts` |
| Sign-in | Cognito Essentials, `preventUserExistenceErrors` on every client, optional OTP MFA, email-only recovery. The tests client and test users exist on dev only. | `infra/lib/constructs/auth.ts` (decisions 0021, 0022) |
| Logs | No email, answers, résumé text, self-ID values or keys in log lines. | every `logger` call |
| Limits | One stage throttle (prod 50 rps, dev 5); daily limits for crawls, AI runs and reports. | `infra/lib/cell-stack.ts`, `packages/shared/src/crawl.ts` |
| Dependencies | A nightly audit in the alert email; fixes follow the alarms runbook (the first fixed release at least two weeks old). | `docs/runbooks/alarms.md` |

## Accepted risks

- **Sign-in tokens are kept in `localStorage`** (Amplify's default). An XSS could read them; the
  strict CSP is the guard.
- **Refresh tokens last 30 days** (decision 0022). Check Cognito's refresh-token rotation when we
  move to prod.

## Open

| Item | State |
|---|---|
| [#209](https://github.com/jobdeputy/jobdeputy/issues/209): can the open `/mcp` route use up the API's limit? | Parked: confirm whether the stage throttle is per route with a load test; per-IP limits (WAF) cost money while idle |
| [#210](https://github.com/jobdeputy/jobdeputy/issues/210): dependency advisories through the MCP SDK | Fix in review |
| IAM least privilege proven with `aws iam simulate-principal-policy`, per function role | Needs AWS access |
| An automated scan (OWASP ZAP baseline) against dev | Needs AWS access |
| [#154](https://github.com/jobdeputy/jobdeputy/issues/154): account sharing | Before launch |
