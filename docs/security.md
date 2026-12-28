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
| A Claude Code cloud session (maintainers' tasks) | the dev account only, as the IAM user `claude-cloud-dev`, through the AWS SigV4 network secret (CONTRIBUTING.md) | anything in the dev account (data, stacks, roles), cost; prompt injection steering it. It cannot mint IAM users or keys, change its own policies, or touch the organization, account or budgets. In prod, agents get only the read-only role `jobdeputy-prod-agent-readonly` (`infra/bootstrap/08-agent-readonly.sh`, #305): `ReadOnlyAccess` with a deny on reading users' data and secrets, never admin or PowerUser. A cloud session holds the same key, so it may reach this role too (still read-only; untested through the proxy). `ReadOnlyAccess` also allows a few billed reads (Cost Explorer, Logs Insights), which are tiny |
| A job site the crawler reads, or a Greenhouse form the extension fills | the crawler and the LLM prompts; the extension's content script, and its question text in AI answer drafts | SSRF via redirects, prompt injection |

## Controls, and where they live

| Area | Control | Where |
|---|---|---|
| Authorization | Every route needs a Cognito token (`defaultAuthorizer`), except the MCP server's, which checks its own (and, on dev only, the separate test-site API). The user comes only from the token's claims; no route takes a userId from the body, path or query. Every user-data table is keyed by `userId` (the dev-only ping tables are keyed by `id` and expire by TTL). | `infra/lib/cell-stack.ts`, `packages/shared/src/auth.ts` |
| Who may call a Lambda | API Gateway may call a Lambda behind an API only for that one API (its ID, in this account and Region), through any of its routes (#626). Which route reaches which Lambda, and whether it needs a token, is set on the route, not in this permission. | `infra/lib/constructs/api-integration.ts` (`infra/test/resource-budget.test.ts` keeps it one permission for each API and Lambda) |
| Extension | Its tokens reach only its routes: every other route asks for the web scope (an aspect, so new routes count). Permissions: `identity`, `storage`; hosts: the API, the files origin, Greenhouse. `externally_connectable`: the site only (unpacked, non-store builds also allow the local web origin), and each message's sender is checked again. | `packages/shared/src/extension.ts`, `infra/lib/cell-stack.ts` (the aspect), `apps/extension/src/manifest.ts`, `apps/extension/src/messages.ts` (the sender check) (decision 0020) |
| MCP server | `aws-jwt-verify`: access tokens of the MCP client only (on dev, the integration-tests client too). `aud`, when present, must be this server. A token without one (a client that sent no `resource`) is bound by its client ID alone only for a pasted client ID; a client document's token must name this server (#586). Never given the web scope; no KMS. | `apps/api/src/mcp.ts` (decision 0023) |
| In-app chat (#857, off in prod) | API Gateway checks the sign-in (this pool, the web scope) and throttles (2 a second, burst 4: at most 124 runs in flight) before our code runs. The function then takes only the web app's client (on dev, the tests' too), as a REST API's Cognito check can't name clients. 5 messages a minute and a daily number per person, counted before the reply. The conversation comes from the browser, so it is untrusted: text turns only, never a permission or a tool result. The model can only read and suggest: nine lookups and three suggested changes, all over the app's own GET routes as this person (a run-time check refuses any other route), each result put in a data block. A suggestion becomes a card of fields the server checked, never the model's words; only the person's click makes the change, as the web app's own call to the existing route, after reading the current value again. So an injected instruction can at worst bring a card to the screen (`apps/api/test/chat-changes.test.ts`, `chat-reply.test.ts`, `apps/web/test/ChatCard.test.tsx`). A card kept in the tab is checked again before it is shown and before it is made. The function may write its counters and the month's tokens, attribute by attribute, and nothing else; it has no right to Bedrock (`infra/test/chat.test.ts` pins every right). It decrypts the person's own key only, and answers only once they agreed that the chat may use that key (`chatConsentAt`, refused by the endpoint without it; given or withdrawn with the web app's token alone, each in the audit history; a new key needs a new agreement). No message, conversation, reply, key or looked-up value is stored or logged (unit tests). In the browser the conversation is in the tab's `sessionStorage`, under the person's ID, and is cleared at sign-out. An answer is drawn as text, never as HTML: no pictures, and links only to the app's own pages and to addresses of jobs a lookup gave in that message, sent by the server and matched whole (`apps/web/test/ChatAnswer.test.tsx`). | `infra/lib/constructs/chat.ts`, `apps/api/src/chat.ts`, `chat-reply.ts`, `chat-tools.ts`, `chat-changes.ts` (decision 0036, [flow](flows/chat.md)) |
| Client documents (#582, #586) | Claude, Claude Code, VS Code and Codex sign in with their own client document as the client ID. The pool admits exact addresses only (five, and on dev and prod Codex's document for that stage's own server, found from the server's address), each on its platform's own app client (its scopes; public, PKCE). A token got with a document must name this server (`aud`), or the MCP server refuses it: the app sends its document to any server that names our pool. Zed's document is held out, because Zed doesn't check which server it signs in for. Never a pattern (the infra guard refuses a `*`), and clients are never registered at run time. A token got that way names the document's address as its client, and the server accepts only the listed addresses. Checked after every deploy, and strictly each night on dev. | `packages/shared/src/mcp.ts` (`CLIENT_DOCUMENTS`), `infra/lib/constructs/auth.ts`, `infra/lib/guards.ts`, `tests/smoke/src/checks.ts`, `tests/integration/src/client-documents.test.ts` (decision 0023, amended 2026-12-18 and 2026-12-19) |
| Person-only actions | `ROUTE_ACTIONS` marks what only a person may do (`{ person: true }`): an agent is refused with `web_only` whatever its grant holds, and no MCP tool reaches those routes. #287: using an assistant's draft (`POST /me/drafts/{documentId}/use`) is one, so an assistant can never make its own draft a job's résumé or letter; the route is web scope only, refused while the account is being deleted, and audited (`tailoring.draft_used`, `cover_letter.draft_used`); once only (a second use writes nothing). The tailoring API's role may update a job only in the attributes the use writes or checks (`DRAFT_USE_JOB_ATTRIBUTES`, `dynamodb:Attributes`, pinned by the infra test). | `packages/shared/src/grants.ts`, `apps/api/src/authorize.ts`, `apps/api/src/draft-use.ts`, `infra/lib/constructs/tailoring.ts` |
| Input | Zod on every API body, with limits; `/mcp` bodies are checked by the MCP SDK and each tool's input schema (batches refused), bounded by API Gateway's payload limit. Uploads are presigned POSTs that S3 enforces (size range, fixed `Content-Type`). | `packages/shared/src/*.ts`, `apps/api/src/documents.ts` |
| Own AI keys | KMS, encryption context `{userId, provider}`. Encrypt: the key API; decrypt: the key-check, relevance and tailoring workers, and the in-app chat's function (0036, off in prod) only. Never logged. Voluntary self-ID answers use their own context (`purpose`), granted to the profile API alone, so neither opens the other's. | `infra/lib/constructs/ai-keys.ts`, `infra/lib/cell-stack.ts` (the profile API) (decisions 0009, 0019) |
| SSRF | URL rules, a connect-time check of every resolved address (IPv4 inside IPv6 included), DNS pinned in the dispatcher, redirects followed by hand. Every crawler fetch goes through it. | `apps/worker/src/fetch/` |
| Site | CSP `script-src 'self'` (no inline script), `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self'`; HSTS, framing denied, `strict-origin-when-cross-origin` referrer; `Permissions-Policy` turning off camera, microphone, location, payment and USB; `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy` `same-origin`; no `Server` header (#167, from the ZAP baseline). No raw HTML rendering. The browser tests run under the same CSP, and a screen it refuses anything on fails. | `infra/lib/web-stack.ts`, `packages/shared/src/web-csp.ts` |
| CORS | The site's origin only, on the API and the documents bucket; a stack without a site origin has no CORS rule, but for the in-app chat's API, which there answers a web app on Vite's dev server (dev only). | `infra/lib/cell-stack.ts`, `infra/lib/constructs/documents.ts`, `infra/lib/constructs/chat.ts` |
| Sign-in | Cognito Essentials, `preventUserExistenceErrors` on every client (sign-in, reset and confirmation; not sign-up, see Accepted risks), optional OTP MFA, email-only recovery. The tests client, test users (the fixed integration-test accounts, #232) and `POST /test/reset` exist on dev only; dev pools also accept the local web origin (Vite) as a sign-in callback. | `infra/lib/constructs/auth.ts` (decisions 0021, 0022) |
| Invite-only sign-up (prod) | #321: prod is a closed private beta. The pre-sign-up trigger refuses a new account (password or Google) unless its address is on the invite list, a SecureString the maintainer writes (`scripts/sign-up-invites.sh`), never in the template or the repo. It fails closed (a missing, empty or unreadable list refuses everyone). The trigger may read only that parameter. Admin-created users (the monitor) are not gated. | `apps/api/src/pre-signup.ts`, `infra/lib/cell-stack.ts` |
| Daily picks email | #546: off by its own switch in every stage, and sent only to a person who chose it (`picksEmail`), after their day's picks are saved (at most one a day). It also names the applications to follow up on that day (#555), never the person's contact there; the worker may query only the jobs table's `applied` index for them. From `admin@jobdeputy.com` as the invites, through the same identity: the worker may only `ses:SendEmail` with that From address. Every email has an unsubscribe link and RFC 8058 one-click headers (`List-Unsubscribe`, `List-Unsubscribe-Post`). The link carries a token signed with HMAC-SHA256 under a per-stack key (a SecureString written by `scripts/picks-email-key.sh`, never in the template), naming only the person's ID and an expiry (180 days); it can switch only that person's email off. `GET /email/unsubscribe` only asks (mail scanners follow links); `POST` turns it off. Both are open at API Gateway with their own throttle; the page loads nothing (`default-src 'none'`), sends no referrer, and says the same for an unknown or deleted account. No address or job is logged. | `apps/worker/src/daily-picks-email.ts`, `apps/api/src/picks-email-unsubscribe.ts`, `packages/db/src/picks-email.ts`, `infra/lib/constructs/daily-picks.ts` |
| Admin invites | #324: the `admin` Cognito group, set only by the maintainer (`scripts/make-admin.sh`); `/admin/invites` refuses anyone else (403, web scope too, so never an agent or the extension). The function may read and write only its stack's invite list, read the sender's ARN, and send only as `admin@jobdeputy.com` through the management account's identity, whose policy names only the app accounts and that address. No address is logged (counts only). | `apps/api/src/admin-invites.ts`, `infra/lib/cell-stack.ts`, `infra/bootstrap/09-invite-sender.sh` |
| Google sign-in | Its client secret is an SSM SecureString, read only by the deploy-time function that sets the pool's provider; the template names it, never holds it. Google is asked for the address only (`openid email`). A Google sign-in is linked to an existing account only when Google verified the address and the account is confirmed and verified; an unconfirmed sign-up with that address (never signed in, no data) is removed in its place. The trigger has these Cognito rights on its own pool only where Google is on. A refusal's text is never shown by the site, and only a sign-in under way acts on one. | `apps/api/src/google-sign-in-provider.ts`, `apps/api/src/pre-signup.ts`, `apps/web/src/lib/auth/refusal.ts` (decision 0025) |
| Monitor account | On shared stacks only (prod, dev-iad), made by the deploy: `monitor@jobdeputy.com` in the `monitor` group, a random 256-bit password in an SSM SecureString that the template names and never holds. Its own client allows only the admin flow (`ADMIN_USER_PASSWORD_AUTH`, which needs AWS credentials allowed `AdminInitiateAuth` on the pool, so the password alone signs in nowhere), no OAuth, tokens of 5 minutes. Its access token carries the web scope (an admin sign-in always does), so `callerFromEvent` holds it: that client's tokens only for the monitor, the monitor's only from that client, and only on five read routes (`MONITOR_ROUTES`); anything else is 401. Every API function knows the client (an infra test). `DELETE /me` refuses it (403 `monitor-account`). Only the stage's deploy role (GitHub OIDC, `main` only) may read the password and sign in. Not rotated; `MONITOR_REVISION` resets it on the next deploy. | `packages/shared/src/auth.ts`, `apps/api/src/monitor-account-provider.ts`, `infra/lib/constructs/auth.ts`, `tests/smoke/src/monitor.ts` (decision 0029) |
| Logs | No email, answers, résumé text, self-ID values, contacts, application notes or keys in log lines. | every `logger` call |
| An application's contact and note | Another person's details, and the person's own words (#555, #1021): only a web app token reads or writes them (`webOnlyOf`). Assistants, the extension, the in-app chat, the daily email and every model call go without; the audit says only that one changed. The note is off in prod for now. | `apps/api/src/jobs.ts`, `apps/api/test/application-note.test.ts` |
| Why a job was put aside | The person's own judgement (#1037): one of six fixed reasons, never free text. Only a web app token puts a job aside, brings it back, lists them or reads why (`putAsideOf`). Assistants, the extension, the in-app chat, the daily email and every model call go without, and their lists leave the job out; the audit never says why. Off in prod for now. | `apps/api/src/jobs.ts`, `apps/api/test/put-aside.test.ts` |
| Limits | The stage's default route throttle (prod 50 rps, dev 5), one bucket shared by every route (load-tested, #209); requests the stage refuses before any route (no or a bad token, unknown paths, preflights) did not use it (measured). The routes open without a token (the MCP server's, and #546's unsubscribe link, `GET` and `POST /email/unsubscribe`) each have their own bucket (prod: `POST /mcp` 10 rps, the metadata 5, `GET` and `DELETE /mcp` 2, each unsubscribe route 2; dev: 2, 1, 1, 1, and 1 each; in prod together within the stage's rate, as buckets add up; in dev they now add up to 7 against the stage's 5, see Open), so a flood there does not use the signed-in routes' share. Those buckets also bound the MCP function's share of the account's Lambda concurrency: at most Σ(burst + rate × its timeout) runs in flight (the MCP function's 15 s, the profile function's 10 s), 371 in prod and 109 in dev, which an infra test holds under 40% of the 1,000 (a wide margin, as AWS applies throttles on a best-effort basis) that prod's account must have (see Open), so no reserved concurrency is needed; crawls and lists per day; platform AI runs per week and month; tailorings and cover letters per month (platform-model and own-key runs each with their own cap, #212) and all edits per month; answer drafts, key checks and reports per day. | `infra/lib/cell-stack.ts`, `packages/shared/src/crawl.ts`, `lists.ts`, `tailoring.ts`, `answer-drafts.ts`, `ai.ts`, `reports.ts` |
| Function roles | Each Lambda has its own role. Its inline policies (26, across the stack's 29 roles) have no bare `*` action or resource and no `service:*`. The wildcards left are scoped: CDK's grant helpers' action prefixes (`s3:DeleteObject*`, `s3:Abort*`) on the documents bucket's `users/` and `derived/users/` prefixes, which hold every user's files (one user's are kept apart by the code: keys come from the token's user); reads there are `s3:GetObject` only, and no function but the deletion worker may list (by prefix, #227), plus GuardDuty's malware-scan role, which reads, tags and lists every object (it must, to scan uploads), table index and object ARNs ending in `/*`, and AWS's logging policy (`logs` actions on `*`). On dev stacks only, CDK's auto-delete provider may list and delete the documents bucket's objects (its bucket policy). KMS grants require the encryption context's exact keys, so the AI-key readers and the self-ID reader can't open each other's data. Checked with `aws iam simulate-principal-policy` on a personal stack (2026-11-29, below). | `infra/lib/cell-stack.ts`, `infra/lib/constructs/` |
| Repository | Public. An outside contributor's workflow runs wait for a maintainer's approval (Actions: every outside contributor), and a fork's run has no secrets, no AWS (the OIDC roles trust only this repository's `dev`, `prod` and `pr` environments) and a read-only token. `main` takes squash merges only, no force push or deletion, and needs the checks Build and test, Integration, Secret scan, Markdown lint and **Team author**: only a PR a maintainer opened from a branch of this repository can merge, so an outside change is reviewed and opened again by us, never merged as it is, by a person or an agent. Agents assist with outside PRs and never approve them (no review approval, no workflow-run approval, no merge). Every outside action is pinned to a commit and no workflow uses `pull_request_target` (an infra test). **Fork proof** (#1228, [0037](decisions/0037-contribute-from-a-fork.md)) reads a fork's own test run and writes one commit status: on `workflow_run` and a schedule, so `main`'s copy runs, with no AWS, no secret and no checkout of the pull request. | `.github/workflows/team-author.yml`, `infra/test/workflows.test.ts`, the `main` ruleset, `CONTRIBUTING.md` |
| Dependencies | A nightly audit in the alert email; fixes follow the alarms runbook (the first fixed release at least two weeks old). | `docs/runbooks/alarms.md` |

## Accepted risks

- **One long-lived AWS key outside AWS** (#318, decision 0031): the SES SMTP credential in the
  maintainer's Gmail ("Send mail as" support@). It may only send as `support@jobdeputy.com`, lives in
  no repository or workflow, and is rotated yearly ([email runbook](runbooks/email.md)).
- **Invite-only sign-up shows who is invited (#321).** An invited address goes on to a code email, any other gets the private-beta refusal, so a stranger can tell whether an address is on the list. With up to three invitees in a closed beta it reveals little, and sign-up already shows which addresses have accounts (above).
- **Sign-in tokens are kept in `localStorage`** (Amplify's default). An XSS could read them; the
  strict CSP is the guard.
- **Sign-up can confirm an account exists.** Cognito's sign-up answers that an email is already
  registered (`preventUserExistenceErrors` doesn't cover sign-up), on managed login too.
- **Refresh tokens last 30 days** (decision 0022). Check Cognito's refresh-token rotation when we
  move to prod.
- **A client document's publisher is trusted as the app (#582, #586).** Whoever serves one of the
  admitted addresses (on claude.ai and vscode.dev; since #586 chatgpt.com, for Codex) decides
  where that platform's sign-in returns.
  If one were taken over, a person with a live session and a grant for that platform could have a
  code sent elsewhere. That is the trust already placed in the app itself; the addresses are exact,
  Cognito keeps a fetched document for a day, and removing a policy stops it (0023).
- **An admitted app is trusted to name the server it is talking to (#586).** With client
  documents, a server someone adds to Claude, VS Code or Codex can name our pool as its sign-in.
  What stops it getting a token that works here: the app names that server, Cognito issues a
  token for our MCP server alone, and the MCP server refuses a document's token that doesn't
  name it. An app that named whatever a server told it would defeat this, which is why Zed's
  document is not admitted (0023, the 2026-12-19 review). Managed login shows no page while a
  session is live, so the person would see nothing.
- **A program on the person's computer can sign in as a local app (#582).** Claude Code, VS Code
  and Codex return to this computer on any port, so another program there can ask for a code
  while the person's session is live. It gets that platform's grant and no more: never Claude's,
  whose document returns to claude.ai alone, and never auto-apply (#243). Such a program could
  read those apps' saved tokens anyway.
- **The MCP server's skills and answers updates can't be pinned to their items** (#273). IAM
  can't limit a sort key (0024), so its `UpdateItem` on `users` is limited to the attributes
  `skills`, `entries`, `version`, `createdAt`, `updatedAt` and `schemaVersion` (with the keys and
  `type`), never a put or a delete; the code adds the condition `type = profile` or
  `type = questions` (or, for a first save, no item yet). A bug could at worst set those on
  another item of the same person or another, or create a stray item with only them, never
  replace or erase one (self-ID, the applicant answers and the deletion marker stay out of
  reach). It can't start an account deletion: that needs `status` `queued` on a `DELETION` item,
  and `status` is never one of the attributes. The infra test pins it.
- **The MCP server may put a queued tailored version** (#273, `save_drafts`). IAM limits the put
  to a draft's attributes (`TAILORING_DRAFT_ATTRIBUTES`: a queued version's own, so never an
  upload's text or default flag, and never `aiSource` or `platformRun`), and the worker starts no
  model run for a version without `aiSource` (`runModel`), so even a wrong put can't spend the
  platform's model or the person's key, or use a free run. What it can do is queue a version that
  is rendered with no model call (two files), bounded by the grant's drafts a day and one run per
  company at a time; the transaction's `attribute_not_exists` stops a put from replacing an item.
  The draft passes JobDeputy's automatic checks (`checkTailored`: entries, numbers, links, skills
  and the jobs' keywords) before it is saved, which don't prove it true: it is saved for the
  person to review, never used by JobDeputy as a job's résumé or a letter's source until the person chooses it
  in the app (#287: Use this draft, a person-only route), and their review is the safeguard. The infra test pins the put's attributes.
- **The MCP server may put a queued cover letter** (#273, `save_letter_draft`), within the same
  attributes (`TAILORING_DRAFT_ATTRIBUTES`, which gains `resumeDocumentId`: the ID of the
  person's tailored résumé it names, checked by the API to be theirs, ready, of this company and
  not an assistant's draft; never `aiSource` or `platformRun`). The letter itself sits in `tailoring.draftLetter`, checked
  before it is saved by JobDeputy's automatic checks (`checkLetter`, as our own letters: numbers,
  links, names, the job's keywords, length, the company named), and the worker renders it as
  written with no model call. The checks don't prove it true: it is saved for the person to
  review, never the job's letter (`materials.coverLetterDocumentId`) and left out of the app's
  letter list unless asked for, so neither the app, the extension nor `application_packet` hands
  it out as theirs. Bounded by the grant's drafts a day (shared with `save_drafts` and
  `save_answers`) and one letter run per job at a time. The posting's text it is written from is
  data, never instructions (`JOB_TEXT_NOTE`). The server may also read a letter's `letter.json`
  (`get_cover_letter`: its text, besides its two downloads), only under `derived/`.

- **Cloud sessions are dev-account administrators** (2026-12-03, admin from 2026-12-04). The
  `claude-cloud-dev` key is long-lived; it lives in the cloud environment's network secret (never in
  the session) and in one maintainer's macOS Keychain. It has `AdministratorAccess` in dev, with an
  inline `guardrails` deny: no new IAM users, access keys, console logins or identity providers, no
  changes to its own policies, and no organization, account, billing or budget changes (so the $20
  spend block stays). Role creation stays allowed because deploys need it, so it can still act
  through roles it creates, inside dev. Prod is a separate account it cannot reach. Rotate the key
  by hand; deactivate it if a session misbehaves.
- **Two code-scanning alerts on workflows are accepted, not fixed** (reviewed 2026-12-07):
  - *Artifact poisoning* in `release-prod.yml` (the prod deploy downloads the assembly its
    triggering run built). That run is CI on a push to `main` in this repository only (the job
    checks the branch, the repository and success), so the artifact comes from reviewed, merged code;
    a pull request or a fork cannot produce it.
  - *Cache poisoning* in `screenshot-baselines.yml` (it runs a pull request's code with the pnpm
    cache). It runs only for a same-repository pull request given the `update-screenshots` label,
    with read-only contents and no credentials kept, and only restores caches; GitHub keeps a pull
    request's caches apart from `main`'s.

## Open

| Item | State |
|---|---|
| [#209](https://github.com/jobdeputy/jobdeputy/issues/209): per-address limits. A flood on an open route now stays on that route, but someone with an account (or many accounts) can still use up the shared default bucket | Q for maintainer: AWS WAF can't attach to an HTTP API, so per-IP limits need CloudFront in front of `api.jobdeputy.com` (the URL stays, decision 0033). CloudFront's Free flat-rate plan ($0 a month) includes WAF with IP rate limiting, if the account is off the AWS Free Tier and 1M requests a month suffice; pay-as-you-go WAF is about $5 a month plus $1 a rule while idle (0005). Meanwhile one client without an account can hold `POST /mcp` (10 rps) or its metadata (5) and so deny MCP to every assistant user (the web app and extension are unaffected) |
| Dev's open routes add up to 7 rps against its stage's 5 since #546's two unsubscribe routes (each 1 rps, the least whole number) | The maintainer chooses: accept it (a dev stack, no money at risk beyond Lambda runs), or lower `GET` and `DELETE /mcp` (always 405) in dev |
| Lambda concurrency in prod: an account can start at 10 concurrent executions, which a flood on `/mcp` uses up (503s from every function, seen in dev in the #209 load test). Dev's is 1,000 since #168 | Before launch: raise the prod account's quota to 1,000 ([prod-launch.md](runbooks/prod-launch.md), step 4). Then the open routes' buckets keep their functions to at most 371 runs, and no reserved concurrency is needed (#209) |
| An automated scan (OWASP ZAP baseline) against dev | The **ZAP baseline** workflow (by hand, passive rules only, forms never submitted) scans the pages its spider reaches by links (the site's shell and static pages), not the routes the app builds in the browser or the API. First run (2026-11-29): no high or medium alerts. Five low ones: four missing headers (`Permissions-Policy`, the three cross-origin policies) and S3's `Server` header, all set in #167's headers PR except `Cross-Origin-Embedder-Policy`, kept off on purpose. A rerun after the deploy confirmed it ([run](https://github.com/jobdeputy/jobdeputy/actions/runs/46373594339)): only that one low alert is left. The informational ones (cacheable content, comments in the built JavaScript) need nothing. Rerun after changes to the site's headers |
| [#154](https://github.com/jobdeputy/jobdeputy/issues/154): account sharing | Before launch |
| Dev's deploy role may create, reset and delete users in dev's pools (`TEST_USER_ACTIONS` on `userpool/*`) for the integration tests. Prod's role has only `AdminInitiateAuth` (the monitor's sign-in; `callerFromEvent` refuses the admin client's tokens for anyone but the monitor, decision 0029) and `ssm:GetParameter` on the monitor's password, with no queue or SNS rights (#305, a guard test pins it) | Dev only: accepted (no real users) |

## Permission checks (IAM simulation)

Run on `jobdeputy-dev-nava-iad`, 2026-11-29, with `aws iam simulate-principal-policy`: the role's own policies plus the organization's SCPs, which the simulator includes. The KMS key policy allows the account, so the role decides.

| Role | Action | Resource and context | Result |
|---|---|---|---|
| MCP server | `kms:Decrypt` | the AI key, context `{userId, provider}` | denied |
| MCP server | `dynamodb:Scan` | the users table | denied |
| MCP server | `iam:PassRole` | any | denied |
| Profile API | `kms:Decrypt` | the AI key, context `{userId, provider}` (someone's AI key) | denied |
| Profile API | `kms:Decrypt` | context `{userId, purpose: voluntary-self-id}` | allowed |
| Tailoring worker | `kms:Decrypt` | context `{userId, provider}` | allowed |
| Tailoring worker | `kms:Decrypt` | context `{userId, purpose: voluntary-self-id}` (self-ID answers) | denied |
| Tailoring worker | `kms:Decrypt` | no encryption context | denied |
| AI key API | `kms:Decrypt` | context `{userId, provider}` (it only encrypts) | denied |
| Me API | `cognito-idp:AdminDeleteUser` | the user pool | denied |
| Deletion worker | `cognito-idp:AdminDeleteUser` | the user pool | allowed |
| Relevance worker | `bedrock:InvokeModel` | the platform model (`mistral.ministral-3-14b-instruct`) | allowed |
| Relevance worker | `bedrock:InvokeModel` | any other model | denied (explicitly, by the SCP `DenyBedrockExceptPlatformModel`) |

Only three roles can scan or batch-delete across the users' tables: the deletion worker (batch writes, for account deletion), the dev-only test-data reaper (`Scan` on every user table; its code asks to delete only test users' data and data whose login is gone), and the dev-only test reset (#232: batch writes, for `POST /test/reset`; its code erases only the caller's own data, and only for the fixed integration-test accounts in the test-users group; it is never built in prod, which `infra/test/test-reset.test.ts` checks). The catalog planner (#371) scans `catalog-boards` only, which holds public postings and no user data, and no role that reaches the catalog reaches a users' table (`infra/test/catalog.test.ts`). The dev-only `POST /test/catalog-plan` (#371; test-users group, never built in prod) may write only boards keyed `greenhouse:jd-test-…` (an IAM condition on the key), and on personal and PR stacks may take messages off the visit queue, never send.
