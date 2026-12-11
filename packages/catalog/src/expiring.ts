/**
 * #382 (docs/flows/catalog.md, "Publishing", Expiry): the archive of closed jobs, ahead of
 * their expiry, so that it does not depend on the stream alone.
 *
 * The publisher archives a job when the stream shows its delete (its time to live). A delete
 * the publisher never processed (a batch it gave up, records older than the stream keeps) is
 * gone with the item: nothing can archive it afterwards. So the weekly repair archives every
 * closed job once *before* it expires: each run writes the summaries of the jobs whose time
 * to live falls on the days after the last run's last day, through `ARCHIVE_AHEAD_DAYS`
 * from now, one file a day, and records the last day it did.
 *
 * - A closed job is kept `CLOSED_JOB_DAYS` (fourteen) and the run is weekly, so every job is
 *   in a run's days while it is still in the table. Eleven days ahead (three short of the
 *   fourteen) leaves four days for a run that is late. It also covers a `closedAt` up to two
 *   days earlier than the write that closed the job, whatever the hour of the run: a visit's
 *   time is at most `LOST_VISIT_MS` (48 hours) before its last write.
 * - A run that comes late does the days it missed too: a job that expired on one of them
 *   is archived if its time to live has not deleted it yet (that takes up to a few days),
 *   and the run says how many such days there were (`late`). Those jobs rest on the stream.
 * - A day's file is written once and never replaced: a later run of the same day would
 *   find fewer of its jobs in the table, not more.
 * - The archive is for statistics. A job is then in it twice: here, with `expiresAt`, and in
 *   the publisher's file, with `deletedAt`. Its readers keep one line per `jobId` and
 *   `closedAt`, the one with `deletedAt` if there is one. A job listed again after it was
 *   archived here stays in the archive as a closing that did not end in a delete.
 * - Never a dev test board's job, as in the publisher's files.
 */
import { type CatalogJob, TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import { ARCHIVE_PREFIX, archiveLine, isWholeJob } from './publish.js';
import { CLOSED_JOB_DAYS } from './visit.js';

/** How many days past today a run archives. */
export const ARCHIVE_AHEAD_DAYS = CLOSED_JOB_DAYS - 3;

/** The last day (UTC, `yyyy-mm-dd`) a run archived: `{"through": "2026-12-24"}`. */
export const EXPIRING_THROUGH_KEY = `${ARCHIVE_PREFIX}expiring-through.json`;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** The UTC day of a time. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Where the jobs that expire on a day are archived ahead: written once. */
export function expiringKey(day: string): string {
  if (!DAY.test(day)) throw new Error(`Not a day: ${day}`);
  return `${ARCHIVE_PREFIX}${day.slice(0, 7)}/${day.slice(8)}/expiring.jsonl.gz`;
}

/** The marker's day, or `undefined` for one that cannot be read (the run then starts today). */
export function readThrough(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  try {
    const through = (JSON.parse(text) as { through?: unknown } | null)?.through;
    return typeof through === 'string' && DAY.test(through) && !Number.isNaN(Date.parse(through))
      ? through
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The days a run archives, in order: after `through`, to `ARCHIVE_AHEAD_DAYS` from today.
 * Empty when a run has done them. `late`: how many of them are before today (no run came in
 * time; at most the days a closed job is kept, older ones hold nothing any more). A first
 * run, and one whose marker is later than any run can have written, starts today.
 */
export function expiringDays(
  through: string | undefined,
  now: Date,
): { days: string[]; late: number } {
  const today = Date.parse(dayOf(now.getTime()));
  const last = today + ARCHIVE_AHEAD_DAYS * DAY_MS;
  const known = through !== undefined && Date.parse(through) <= last;
  const first = known
    ? Math.max(Date.parse(through) + DAY_MS, today - CLOSED_JOB_DAYS * DAY_MS)
    : today;
  const days: string[] = [];
  for (let at = first; at <= last; at += DAY_MS) days.push(dayOf(at));
  return { days, late: days.filter((day) => Date.parse(day) < today).length };
}

/** The day a scanned item expires on, if it is a closed job to archive. */
export function expiryDay(item: {
  boardKey: string;
  closedAt?: unknown;
  ttl?: unknown;
}): string | undefined {
  if (typeof item.closedAt !== 'string' || item.boardKey.startsWith(TEST_BOARD_PREFIX)) {
    return undefined;
  }
  const { ttl } = item;
  // Seconds, as DynamoDB's time to live has it. Far outside any date: not a time.
  if (typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl <= 0 || ttl > 1e11) return undefined;
  return dayOf(ttl * 1000);
}

export interface JobKey {
  boardKey: string;
  jobId: string;
}

export interface ExpiringDeps {
  store: {
    /** Writes only when there is no such object, and says whether it did. */
    put(key: string, text: string, version: undefined): Promise<boolean>;
    write(key: string, text: string): Promise<void>;
  };
  /** The jobs as they are now; one that is not there is left out. */
  getJobs(keys: readonly JobKey[]): Promise<unknown[]>;
  outOfTime?: () => boolean;
}

export interface ExpiringReport {
  /** Summaries written, over the days done. */
  archived: number;
  /** Jobs read that are no job the rules can read: left out, as the publisher leaves them. */
  unreadable: number;
  /** The last day done, if any was: the marker's new value. */
  through?: string;
  /** Days not done: the run's time was nearly up, or a day failed (`failed` says why). */
  left: number;
  failed?: string;
}

/**
 * Archives the closed jobs of each day (`expiring`: what the pass saw, by expiry day), read
 * again as they are now: one that was listed again, or closes on another day by now, is left
 * out. A day with no such job gets no file, and a day that has its file keeps it. Days are
 * done in order, and the marker follows each, so a run that stops, or fails at a day, leaves
 * the rest to the next. Nothing is thrown: what was done before a failure is in the report.
 */
export async function archiveExpiring(
  deps: ExpiringDeps,
  days: readonly string[],
  expiring: ReadonlyMap<string, readonly JobKey[]>,
): Promise<ExpiringReport> {
  const report: ExpiringReport = { archived: 0, unreadable: 0, left: 0 };
  for (const [i, day] of days.entries()) {
    if (deps.outOfTime?.()) {
      report.left = days.length - i;
      break;
    }
    try {
      const keys = expiring.get(day) ?? [];
      const read = keys.length > 0 ? await deps.getJobs(keys) : [];
      const jobs = read.filter(isWholeJob);
      const lines = jobs
        .filter((job) => expiryDay(job) === day)
        .sort((a, b) => (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0))
        .map((job) =>
          JSON.stringify({
            ...archiveLine(job),
            expiresAt: new Date((job.ttl as number) * 1000).toISOString(),
          }),
        );
      // Only if the day has no file yet.
      const wrote =
        lines.length > 0 &&
        (await deps.store.put(expiringKey(day), `${lines.join('\n')}\n`, undefined));
      await deps.store.write(EXPIRING_THROUGH_KEY, `${JSON.stringify({ through: day })}\n`);
      if (wrote) report.archived += lines.length;
      report.unreadable += read.length - jobs.length;
      report.through = day;
    } catch (error) {
      report.left = days.length - i;
      report.failed = error instanceof Error ? error.message : String(error);
      break;
    }
  }
  return report;
}
