# 0024: Reports of a problem in a table of their own

- **Status:** Accepted
- **Date:** 2026-11-29
- **Task:** #164

## Context

A person can report a problem from the app (#164). The report is stored with their account, deleted with it, and sent to the alert email.

The first design stored it in the `users` table (`sk = REPORT#<id>`) to avoid a new table. Review found that unsafe. The reports API's role would need `PutItem` on `users`, and IAM can't limit a sort key's value: `dynamodb:LeadingKeys` covers the partition key only. A condition on attribute names doesn't help either, since `sk` is one of them. So the role could have written a `DELETION` item, whose stream insert starts the account-deletion worker, or replaced a `PROFILE`.

## Decision

Reports get their own table, `<stack>-reports` (keys `userId`, `reportId`; `ttl` 180 days; no stream).

- **The role:** the reports API's role may `PutItem` there only with a report's own attributes (`REPORT_ATTRIBUTES`), and `UpdateItem` only the day's count. That count lives in the same table, `reportId = DAY#<date>`, `REPORT_DAY_ATTRIBUTES`, rather than in `usage`, where the same sort-key gap would have reached the AI allowances. It may only `GetItem` on `users`, for the deletion record.
- **Account deletion:** the table is in the deletion list (`userTables`), so account deletion erases it, as every table keyed by `userId` must be.

## Consequences

- **Cost:** one more on-demand table, which costs nothing while idle (0005).
- **Blast radius:** a bug in the reports API can only write reports.
- **Pinned:** the infra test fixes the role's actions, tables and condition.
