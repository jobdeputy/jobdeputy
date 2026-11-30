import { z } from 'zod';

/**
 * #164: a person's report of a problem, as the web app (and later the extension) sends it: what
 * they wrote, and what the app attaches so it can be traced (shown to them before sending). Never
 * form answers, résumé text, page contents, or the email: the account is the token's `sub`.
 */
export const REPORT_LIMITS = {
  description: 2000,
  path: 300,
  appVersion: 64,
  userAgent: 400,
  /** The last API calls' requestIds, and the last client errors (message and first frame). */
  requestIds: 5,
  requestId: 64,
  errors: 5,
  error: 300,
} as const;

/** The log line of a report whose alert wasn't sent: an alarm counts it (infra). */
export const REPORT_ALERT_FAILED = 'Report saved, but its alert was not sent';

/** Reports a day per account (the reports table's `DAY#<date>` count). */
export const REPORTS_PER_DAY = 5;

/** How long a report is kept (its `ttl`). */
export const REPORT_TTL_DAYS = 180;

export const createReportInput = z.strictObject({
  description: z.string().trim().min(1).max(REPORT_LIMITS.description),
  /**
   * The page's path only: printable ASCII (the browser's own encoding of it), no query string
   * or fragment (they can carry IDs or tokens).
   */
  path: z
    .string()
    .max(REPORT_LIMITS.path)
    .regex(/^\/[\x21-\x22\x24-\x3e\x40-\x7e]*$/, 'A path, without a query or fragment'),
  // One line of printable ASCII each: they go into the alert as fields (never a forged line).
  appVersion: z
    .string()
    .max(REPORT_LIMITS.appVersion)
    .regex(/^[\x20-\x7e]*$/)
    .optional(),
  userAgent: z
    .string()
    .max(REPORT_LIMITS.userAgent)
    .regex(/^[\x20-\x7e]*$/)
    .optional(),
  requestIds: z
    .array(
      z
        .string()
        .max(REPORT_LIMITS.requestId)
        .regex(/^[A-Za-z0-9=._-]+$/),
    )
    .max(REPORT_LIMITS.requestIds)
    .default([]),
  errors: z.array(z.string().max(REPORT_LIMITS.error)).max(REPORT_LIMITS.errors).default([]),
});
export type CreateReportInput = z.infer<typeof createReportInput>;

/**
 * The attributes a report is stored with (the `reports` table, 0024): the reports API's role may
 * put an item with these alone. A test keeps the repository's item within them.
 */
export const REPORT_ATTRIBUTES = [
  'userId',
  'type',
  'reportId',
  'description',
  'path',
  'appVersion',
  'userAgent',
  'requestIds',
  'errors',
  'client',
  'createdAt',
  'ttl',
  'schemaVersion',
] as const;

/**
 * The day's count (`reportId = DAY#<yyyy-mm-dd>` in the reports table): the attributes the
 * reports API's role may update, so it never touches `usage` (no allowance is reachable).
 */
export const REPORT_DAY_ATTRIBUTES = [
  'userId',
  'reportId',
  'type',
  'count',
  'ttl',
  'createdAt',
  'updatedAt',
  'schemaVersion',
] as const;
