# Report a problem (#164)

A person tells us something went wrong. The app attaches what traces it, shows them what that is before sending, and the report reaches the alert email with a ready query for its requests' logs.

```mermaid
sequenceDiagram
  actor P as Person
  participant W as Web app (or the extension's popup)
  participant A as Reports API
  participant DB as DynamoDB
  participant T as Alarm topic (email)
  P->>W: Report a problem: what happened
  W->>W: attaches the page's path (no query), the app version, the browser,<br/>the last 5 requestIds and client errors (shown before sending)
  W->>A: POST /me/reports
  A->>A: 410 while the account is being deleted; checks the body (createReportInput)
  A->>DB: TransactWrite: reports <id> (180-day ttl) + audit report.sent + reports DAY#<date> count (≤ 5)
  A-->>W: 202 {reportId} (or 429 reports_daily, with Retry-After)
  A->>T: Publish: the report's ID, page, start of what they wrote (quoted), and a Logs Insights<br/>query for its requestIds (never the email; integration-test users' only where no one subscribes)
```

## Stored

- The `reports` table ([0024](../decisions/0024-reports-in-their-own-table.md)) holds what the person wrote and what the app attached ([data model](../data-model.md)). Each report is deleted with the account and expires after 180 days.
- The alert is best effort. A report whose alert couldn't be sent is still stored. Its log line has an alarm (shared stacks), so it is still seen.

## In the web app

**Report a problem** sits in the signed-in header (on phones, its icon alone). It opens a sheet that shows exactly what is sent with the person's words.

- **Attached:** the page's path (never its query), the build's commit, the browser, the last 5 API requests' IDs, and the last 5 unhandled errors.
- **Where those come from:** the API client records each response's `apigw-requestid`; CORS exposes it to the site. `watchErrors` records errors.
- **The limit:** the day's limit is said in words.

## In the extension

**Report a problem** sits beside **Sign out** in the toolbar popup (signed in only: the report goes with the person's own token). It opens a form in the popup, which shows what is sent with the person's words.

- **Attached:** the extension's version, the browser, and the last 5 API requests' IDs, failed ones first. The path is always `/extension`: the job site is never sent, so the form asks for it.
- **No errors are attached,** unlike the web app: the extension handles a form's answers, and an error's message can quote one.
- **Where the IDs come from:** the service worker's API client keeps them in `chrome.storage.session` (`src/trace.ts`), as Chrome stops the worker after some 30 seconds. They belong to one sign-in and are never read in another.
- The popup sends the report through the service worker, which alone holds the token. No answer is said as "it may have been sent", never as a failure.

## Tracing

Every API handler logs API Gateway's requestId as `apiRequestId` (#164). That is the `requestId` the app shows in a problem and a report carries. The alert's Logs Insights query filters on it (`filter apiRequestId in [...]`) over the stack's API log groups.

## Access

The reports API's role may:

- `PutItem` in `reports`, with a report's own attributes only (`REPORT_ATTRIBUTES`);
- update the day's count, in the same table;
- put the audit entry;
- read `users` (the deletion record);
- publish to the cell's alarm topic.

The infra test pins all of this.
