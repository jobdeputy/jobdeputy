# Claude connector directory listing (#244)

Listing JobDeputy in Claude's connector directory lets people find it and add it from Claude (claude.ai, desktop, mobile, Cowork) in one step. The maintainer approved submitting it on 2026-12-04. This page has the prerequisites, the text for each step of Anthropic's developer portal, and what only the maintainer can do.

Since #582 (2026-12-18) nobody pastes a client ID, listed or not: Claude signs in through its own client document (decision [0023](../decisions/0023-mcp-server-sign-in-through-cognito.md)). What the listing adds is being found in the directory. Until then, the Connect page's **Add to Claude** button opens Claude's Add custom connector dialog with the name and address filled in.

Claude Duet uses the apps already connected in Claude ([Anthropic's Duet page](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet), read 2026-12-18). That page doesn't say whether a custom connector carries over, so check it from a Claude account once JobDeputy is connected there.

Anthropic's own pages (checked 2026-12-18): [Submit a connector](https://claude.com/docs/connectors/building/submission), [review criteria](https://claude.com/docs/connectors/building/review-criteria), [authentication](https://claude.com/docs/connectors/building/authentication) and [publishing](https://claude.com/docs/directory/publish).

## Before submitting

| Requirement | Status |
|---|---|
| A remote server over HTTPS, at the address people will use | Done: prod serves `https://api.jobdeputy.com/mcp`, and `https://jobdeputy.com/config.json` gives the same `mcp.url` (checked 2026-12-22). Without a token it answers 401 and names its sign-in metadata, as Claude expects. Never list the dev server: it's a test stack whose data is wiped |
| OAuth 2.0 sign-in from Claude's callbacks | Done: the Claude client allows `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback` (`MCP_CALLBACK_URLS` in `packages/shared/src/mcp.ts`), with PKCE |
| Claude signs in with no client ID (its client document) | Done (#582): the pool admits `https://claude.ai/oauth/mcp-oauth-client-metadata`, the after-deploy check "Client documents" asks managed login for it on dev and prod, and Nightly proves the whole of it on dev |
| Every tool has a `title`, `readOnlyHint` and `destructiveHint` | Done, and pinned by a unit test in `apps/api/test/mcp.test.ts` |
| Separate read and write tools, narrow descriptions, no instructions to Claude in descriptions | Done: each tool does one thing. Re-read the descriptions in `apps/api/src/mcp.ts` and `apps/api/src/read-tools.ts` against the review criteria before submitting |
| Every tool tested in Claude as a custom connector and in MCP Inspector | Started: Claude is connected to prod as a custom connector, and `get_overview` answered there on 2026-12-22. Still to do just before submitting: run every tool once from a test account (the saving tools change that account's data), and connect once with MCP Inspector |
| A privacy policy page | Done (#304), live on prod (200 on 2026-12-22): `/privacy` on the site (`copy.privacyPage`). The maintainer approved its wording on 2026-12-05 (#328). It names the MCP server, auto-apply and what an assistant may see |
| A public documentation page (setup and usage) | Done (#304), live on prod (200 on 2026-12-22): `/help` on the site: connecting from Claude, what each permission does, the extension, contact |
| An icon | Built (#304), live on prod at `https://jobdeputy.com/icons/jobdeputy-512.png`: `apps/web/public/icons/jobdeputy-<size>.png`, 16 to 1024 px (served at `/icons/…`; `pnpm --filter @jobdeputy/web icons` redraws them) |
| A paid Claude plan account to submit from | Maintainer's: Pro, Max, Ultra, Team or Enterprise (a free account can't submit; on Team and Enterprise an Owner submits) |

**What is left (2026-12-22):** the last tool runs above, then the submission itself, which only the maintainer can make: it needs their paid Claude account and their details in step 5.

## Portal steps and our answers

Open [claude.ai/directory/manage](https://claude.ai/directory/manage), choose **Submit new**, then **MCP connector**.

1. **Connection:** the prod MCP URL, one URL for everyone: `https://api.jobdeputy.com/mcp` (decision [0033](../decisions/0033-api-at-its-own-domain.md)). Check that `https://jobdeputy.com/config.json` gives the same `mcp.url` before submitting. Never submit an `execute-api` address: it changes when the API is rebuilt.
2. **Tools:** synced from the server; nothing to type. Fix any flagged tool on the server first.
3. **Listing:**
   - **Name:** JobDeputy
   - **One-liner** (under 200 characters): Find jobs that fit you, tailor your résumé and track your applications, with your say on every step.
   - **Description** (under 2,000 characters):

     > JobDeputy finds jobs that match your profile, scores how well your résumé fits each one, and keeps your applications in one place. Connected to Claude, it lets you ask for your best matches, rate jobs, prepare tailored résumé and cover-letter drafts for you to review, and record applications you've sent.
     >
     > You choose what Claude may do when you connect: each permission is a tick box, and you can change or revoke it at any time in JobDeputy. Drafts Claude writes stay drafts until you use them. Claude never applies for you unless you turn on auto-apply for it in JobDeputy, which unlocks only after it has helped you send 10 applications exactly as prepared; you can turn it off at any time. Claude's actions appear in your account's activity.
     >
     > You need a JobDeputy account. Sign in when Claude asks, then approve the permissions on JobDeputy's own page.

   - **Categories:** Productivity; Career (or the nearest offered).
   - **Documentation URL, privacy policy URL, support contact:** `https://jobdeputy.com/help`, `https://jobdeputy.com/privacy`, and `support@jobdeputy.com`.
   - **Icon:** `jobdeputy-512.png` (or the size the form asks for).
   - **Slug:** `jobdeputy`. It's permanent once published.
4. **Use cases:**
   - Find and rank job matches.
   - Prepare a tailored résumé or cover letter draft for the person to review.
   - Record and follow up on applications.

   **What users need:** a JobDeputy account. **Data:** reads and writes.
5. **Company:** JobDeputy has no company: it's a personal open-source project. Enter the maintainer as the developer (the name the privacy policy gives), `https://jobdeputy.com` as the website, and `support@jobdeputy.com` as the contact. No postal address (the maintainer's call, 2026-12-05). Only the maintainer enters these.
6. **Authentication:**
   - **Authentication requirement:** required.
   - **Method:** OAuth, with Claude's own client document (CIMD), which the portal supports by default (#582). There is no client ID or secret to give Anthropic.
   - **Only if the portal asks for a client Anthropic holds:** the prod Claude client's ID. It's a public client (PKCE, no secret, `generateSecret: false` in `infra/lib/constructs/auth.ts`). If the portal insists on a secret, stop: a confidential client is a new Cognito client and a change to decision 0023.
7. **Data handling:**
   - **API:** our own first-party API.
   - **Personal health data:** no.
   - **Sponsored content:** no.
8. **Test & launch:** confirm every tool was run on prod. Never put credentials in the portal. If Anthropic picks the listing for Verified review, a reviewer asks by email for a test account. Give them a dedicated account, never a real person's and never the monitor account (#250).
9. **Compliance:** read and accept the seven acknowledgements (directory guidelines, first-party API, financial transactions, AI media, prompt injection, conversation data, public docs). We make no payments and generate no media. On conversation data: JobDeputy receives only the requests Claude sends to its tools, which may include text from the conversation Claude chose to send (as the privacy policy says), and keeps no transcripts.
10. **Review and submit:** fix any quality warnings it shows, then submit.

## After submitting

- The status and any reviewer feedback appear in the portal. Escalations go to `mcp-review@anthropic.com`.
- People who added JobDeputy by hand with a pasted client ID (before #582) keep working: the Claude client and its ID stay.
- A change to any tool's name, title or hints shows up in the listing's next sync. Keep descriptions accurate, as the directory terms require.
