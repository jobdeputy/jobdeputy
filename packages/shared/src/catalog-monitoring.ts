/**
 * #383 (docs/flows/catalog.md, "Tests and monitoring"): what the catalog's dashboard and its
 * daily report read. Both read the visit worker's logs with Logs Insights (paid per gigabyte a
 * query scans, so nothing while the catalog is idle), from the one line the worker writes per
 * message. The worker, the dashboard and the report share these words, so they cannot drift.
 */

import { TEST_BOARD_PREFIX } from './auth.js';

/**
 * The line the visit worker logs once per delivery of a message, with its `VisitReport` (a run
 * that throws logs it too, as `error`, with what it wrote before).
 */
export const CATALOG_VISIT_LOGGED = 'Catalog visit';

/**
 * #380: one line per title a visit's run left `unclassified` among the jobs new to the board,
 * with `boardKey`, `title` (one line, at most 100 characters) and `jobs` (how many had it).
 */
export const CATALOG_UNCLASSIFIED_LOGGED = 'Catalog unclassified title';

/** The daily report's list of unclassified titles: this many, the most common first. */
export const UNCLASSIFIED_REPORT_TITLES = 20;
/** #380: a title reaches the report only when this many boards listed it that day. */
export const UNCLASSIFIED_REPORT_MIN_BOARDS = 3;

/** #382: the line the publisher logs once per batch of the jobs' stream, with its report. */
export const CATALOG_PUBLISH_LOGGED = 'Catalog publish';

/** Visit lines, without the dev test route's own boards (never planned, never real work). */
const VISIT_LINES = `filter message = "${CATALOG_VISIT_LOGGED}" and boardKey not like "${TEST_BOARD_PREFIX}"`;

/** `by bin(1d)` for the dashboard's charts; nothing for the report's totals over its day. */
const per = (byDay: boolean, keys = '') =>
  byDay ? ` by bin(1d)${keys ? `, ${keys}` : ''}` : keys ? ` by ${keys}` : '';

/** Logs Insights queries over the visit worker's log group. */
export const catalogQueries = {
  /** Visits per adapter (the board key's prefix) and outcome: read, failed, blocked, and so on. */
  visits: (byDay = false) =>
    [
      `${VISIT_LINES} and ispresent(boardKey)`,
      'parse boardKey /^(?<adapter>[a-z0-9-]+):/',
      `stats count(*) as visits${per(byDay, 'adapter, outcome')}`,
    ].join('\n| '),
  /**
   * Jobs new, changed (written but not new: changed, reopened, relinked) and closed, and the new
   * ones the classifier left `unclassified`. A line written before #383 has no `added`: its
   * written jobs count as changed.
   */
  jobs: (byDay = false) =>
    [
      VISIT_LINES,
      // #380: `reclassified`, the jobs rewritten for a new classifier only (not a change).
      'fields coalesce(added, 0) as newJob, coalesce(unclassified, 0) as unclassifiedJob, written - coalesce(added, 0) as changedJob, coalesce(reclassified, 0) as reclassifiedJob',
      `stats sum(newJob) as newJobs, sum(changedJob) as changedJobs, sum(closed) as closedJobs, sum(unclassifiedJob) as unclassifiedJobs, sum(reclassifiedJob) as reclassifiedJobs${per(byDay)}`,
    ].join('\n| '),
  /**
   * #380: the most common titles left `unclassified`, from the visit worker's title lines (no
   * scan of the jobs table, no metric per title). The report's alone, not the dashboard's.
   */
  unclassifiedTitles: () =>
    [
      `filter message = "${CATALOG_UNCLASSIFIED_LOGGED}" and boardKey not like "${TEST_BOARD_PREFIX}" and ispresent(title)`,
      // Only a title seen on several boards: not one board's many copies of a title, nor a
      // title that names one person.
      'stats sum(jobs) as unclassifiedJobs, count_distinct(boardKey) as boards by title',
      `filter boards >= ${UNCLASSIFIED_REPORT_MIN_BOARDS}`,
      'sort unclassifiedJobs desc',
      `limit ${UNCLASSIFIED_REPORT_TITLES}`,
    ].join('\n| '),
  /** The mass-close guard's hits: visits that held jobs back, and how many jobs they held. */
  guard: (byDay = false) =>
    [
      `${VISIT_LINES} and held > 0`,
      `stats count(*) as guardHits, sum(held) as heldJobs${per(byDay)}`,
    ].join('\n| '),
  /**
   * The catalog's Lambda use, from each run's `REPORT` line (over the worker's and the planner's
   * log groups): GB-seconds billed and runs. Logs Insights gives `@memorySize` in bytes (512 MB is
   * 512000000), and refuses a `stats` result named as a field the query made (`gbs`).
   * (All four queries were checked against dev's log groups with StartQuery.)
   */
  usage: (byDay = false) =>
    [
      'filter @type = "REPORT"',
      'fields @billedDuration / 1000 * @memorySize / 1000000 / 1024 as gbs',
      `stats sum(gbs) as gbSeconds, count(*) as runs${per(byDay)}`,
    ].join('\n| '),
} as const;

/**
 * The prices the daily report estimates the catalog's cost with (us-east-1, on demand, December
 * 2026): Lambda on ARM per GB-second and per run, and a DynamoDB on-demand write unit. Only an
 * estimate of the main costs: the bill is the truth.
 */
export const CATALOG_COST_PRICES = {
  lambdaGbSecond: 0.0000133334,
  lambdaRun: 0.2 / 1_000_000,
  writeUnit: 0.625 / 1_000_000,
} as const;
