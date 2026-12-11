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

/**
 * #380: the error line a list visit logs when the readers threw on most of the list so far
 * (`classifier_failed`): the visit is skipped. A metric filter counts it.
 */
export const CATALOG_READERS_FAILED_LOGGED =
  "The classifier threw on most of a catalog visit's jobs; the visit is skipped";
/**
 * #380: the error line of a visit that reads on after `CATALOG_READERS_STALL_AFTER` such skips in
 * a row, so the board does not stall: its unread jobs stay as stored. A metric filter counts it.
 */
export const CATALOG_READERS_STALLED_LOGGED =
  "A catalog board's readers failed visit after visit; the visit reads on with jobs unread";
/** #380: `classifier_failed` skips in a row after which a visit reads on all the same. */
export const CATALOG_READERS_STALL_AFTER = 3;

/** #382: the line the publisher logs once per batch of the jobs' stream, with its report. */
export const CATALOG_PUBLISH_LOGGED = 'Catalog publish';

/** #382: the line the weekly repair of the snapshots logs once per run, with its report. */
export const CATALOG_REPAIR_LOGGED = 'Catalog repair';

/**
 * #382: how far behind the table a batch may be before the daily report asks for a look. The
 * publisher waits up to five minutes for a batch to fill, and a failed batch is tried again
 * for about an hour before it goes to the failure queue.
 */
export const CATALOG_PUBLISH_LATE_MS = 60 * 60 * 1000;
/** #382: how far back the daily report looks for the weekly repair's last run. */
export const CATALOG_REPAIR_LOOKBACK_DAYS = 8;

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
      // #380: `reclassified`, the jobs rewritten for a new classifier only (not a change), and
      // `unread`, the listed jobs the readers threw on (not written).
      'fields coalesce(added, 0) as newJob, coalesce(unclassified, 0) as unclassifiedJob, written - coalesce(added, 0) as changedJob, coalesce(reclassified, 0) as reclassifiedJob, coalesce(unread, 0) as unreadJob',
      `stats sum(newJob) as newJobs, sum(changedJob) as changedJobs, sum(closed) as closedJobs, sum(unclassifiedJob) as unclassifiedJobs, sum(reclassifiedJob) as reclassifiedJobs, sum(unreadJob) as unreadJobs${per(byDay)}`,
    ].join('\n| '),
  /**
   * #380: list visits where the readers threw on most of the list: skipped (`classifier_failed`),
   * or read on all the same by a board that stalled (`stalled`, on the visit's line only then),
   * and the boards they were on. Its own query: the visits panel counts outcomes, where such a
   * visit is one more `skipped` or `read`.
   */
  classifierFailed: (byDay = false) =>
    [
      `${VISIT_LINES} and (why = "classifier_failed" or ispresent(stalled))`,
      `stats count(*) as classifierSkips, count_distinct(boardKey) as classifierBoards${per(byDay)}`,
    ].join('\n| '),
  /**
   * #380: the boards with a listed job the readers threw on (`unread`, counted once a visit run):
   * a small board all unread is never skipped, so the daily report asks for a look at these too.
   */
  unreadBoards: (byDay = false) =>
    [
      `${VISIT_LINES} and unread > 0`,
      `stats count_distinct(boardKey) as unreadBoards${per(byDay)}`,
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
  /**
   * #452: visits skipped mid-way because the host's lane refused them a slot (another runner kept
   * claiming it, or another runner's 429 made it wait), and their boards. Such a skip counts
   * nothing against its board, so a board skipped so at every wave would otherwise go unseen.
   */
  skippedBusy: (byDay = false) =>
    [
      `${VISIT_LINES} and skippedBusy > 0`,
      `stats sum(skippedBusy) as skippedBusy, count_distinct(boardKey) as skippedBusyBoards${per(byDay)}`,
    ].join('\n| '),
  /** The mass-close guard's hits: visits that held jobs back, and how many jobs they held. */
  guard: (byDay = false) =>
    [
      `${VISIT_LINES} and held > 0`,
      `stats count(*) as guardHits, sum(held) as heldJobs${per(byDay)}`,
    ].join('\n| '),
  /**
   * #382, over the publisher's log group: its batches (one line each), the ones that failed
   * (logged as errors, and tried again), the jobs they changed and the files they wrote, and
   * the snapshot's age: how long the slowest batch's oldest record had waited since the table
   * wrote it (`lagMs`; a line written before it was logged has none).
   */
  publish: (byDay = false) =>
    [
      `filter message = "${CATALOG_PUBLISH_LOGGED}"`,
      'fields strcontains(level, "ERROR") as failedBatch',
      `stats count(*) as batches, sum(failedBatch) as failedBatches, sum(jobs) as publishedJobs, sum(files) as fileWrites, max(lagMs) as slowestMs, max(@timestamp) as lastPublish${per(byDay)}`,
    ].join('\n| '),
  /**
   * #382, over the weekly repair's log group: its last run that compared the files (a run
   * while the catalog is switched off logs no counts), with the differences it found
   * (`real`). The report's alone.
   */
  repair: () =>
    [
      `filter message = "${CATALOG_REPAIR_LOGGED}" and ispresent(real)`,
      'sort @timestamp desc',
      'limit 1',
      'fields @timestamp as repairAt, real, written, rebuiltJobs, partial, strcontains(level, "ERROR") as repairFailed',
    ].join('\n| '),
  /**
   * The catalog's Lambda use, from each run's `REPORT` line (over the worker's and the planner's
   * log groups): GB-seconds billed and runs. Logs Insights gives `@memorySize` in bytes (512 MB is
   * 512000000), and refuses a `stats` result named as a field the query made (`gbs`).
   * (These queries, `publish` and `repair` too, were checked against dev's log groups with
   * StartQuery.)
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
