/**
 * #382 (docs/flows/catalog.md, "Publishing", Expiry): the archive of closed jobs, ahead of
 * their expiry, so that it does not depend on the stream alone.
 *
 * The publisher archives a job when the stream shows its delete (its time to live). A delete
 * the publisher never processed (a batch it gave up, records older than the stream keeps) is
 * gone with the item: nothing can archive it afterwards. So the weekly repair archives closed
 * jobs *before* they expire: each run writes the summaries of the jobs whose time to live
 * falls on today or one of the next `ARCHIVE_AHEAD_DAYS` days, one file per such day and
 * run, and records the last day it covered.
 *
 * - Every run covers its days anew, whatever an earlier run did. A closed job is kept
 *   `CLOSED_JOB_DAYS` (fourteen) and the run is weekly, so every job is among a run's days
 *   while it is still in the table, also one whose closing was written days after the time
 *   it carries (a long visit closes with its first hour): up to a week after, less the
 *   days a run comes late.
 * - Eleven days ahead (three short of the fourteen): two runs a week apart overlap by five
 *   days, so a run up to four days late leaves no day uncovered, and a job closed in the last
 *   three days, which may yet be listed again, waits for the next run.
 * - A run that comes later than that also does the days no run covered: a job that expired
 *   on one of them is archived if its time to live has not deleted it yet (that takes up to
 *   a few days). The run says how many such days there were (`late`); their other jobs rest
 *   on the stream.
 * - A file is written once: a second run on the same day does not replace the first's
 *   (it would lack the jobs deleted since), and a closing written between the two waits
 *   for the next run.
 * - The archive is for statistics. A job is then in it more than once: here, with
 *   `expiresAt`, in the files of one or two runs, and in the publisher's file, with
 *   `deletedAt`. Its readers keep one line per `jobId` and `closedAt`, the one with
 *   `deletedAt` if there is one. A job listed again after it was archived here stays in the
 *   archive as a closing that did not end in a delete.
 * - Never a dev test board's job, as in the publisher's files.
 */
import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import { ARCHIVE_PREFIX, archiveLine, isWholeJob, type Stored } from './publish.js';
import { CLOSED_JOB_DAYS } from './visit.js';

/** How many days past today a run archives. */
export const ARCHIVE_AHEAD_DAYS = CLOSED_JOB_DAYS - 3;

/** The last day (UTC, `yyyy-mm-dd`) any run covered: `{"through": "2026-12-24"}`. */
export const EXPIRING_THROUGH_KEY = `${ARCHIVE_PREFIX}expiring-through.json`;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** The UTC day of a time. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Where a run archives the jobs that expire on a day: beside the publisher's files of that
 * day, under the day of the run. Written once.
 */
export function expiringKey(day: string, runDay: string): string {
  if (!DAY.test(day) || !DAY.test(runDay)) throw new Error(`Not a day: ${day}, ${runDay}`);
  return `${ARCHIVE_PREFIX}${day.slice(0, 7)}/${day.slice(8)}/expiring-${runDay}.jsonl.gz`;
}

/** The marker's day, or `undefined` for one that cannot be read. */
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
 * The days a run archives, in order: today to `ARCHIVE_AHEAD_DAYS` from today, and before
 * them the days no run covered (after `through`, the last day an earlier run covered; at
 * most the days a closed job is kept, older ones hold nothing any more).
 *
 * `late`: how many days came without a run having covered them, today among them (what
 * expired since midnight may be deleted already), however long ago: more than the days done
 * when the last run is longer ago than a closed job is kept. None on a first run, and none
 * for a marker later than any run can have written, which is not believed.
 */
export function expiringDays(
  through: string | undefined,
  now: Date,
): { days: string[]; late: number } {
  const today = Date.parse(dayOf(now.getTime()));
  const last = today + ARCHIVE_AHEAD_DAYS * DAY_MS;
  const known = through !== undefined && Date.parse(through) <= last;
  const first = known
    ? Math.min(today, Math.max(Date.parse(through) + DAY_MS, today - CLOSED_JOB_DAYS * DAY_MS))
    : today;
  const days: string[] = [];
  for (let at = first; at <= last; at += DAY_MS) days.push(dayOf(at));
  const covered = known ? Date.parse(through) : today;
  return { days, late: covered < today ? (today - covered) / DAY_MS : 0 };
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
    get(key: string): Promise<Stored | undefined>;
    /** Writes only when the object is still at `version` (`undefined`: when there is none). */
    put(key: string, text: string, version: string | undefined): Promise<boolean>;
  };
  /** The jobs as they are now; one that is not there is left out. */
  getJobs(keys: readonly JobKey[]): Promise<unknown[]>;
  /** The time the run began: the one `expiringDays` was asked with. */
  now: () => Date;
  outOfTime?: () => boolean;
}

export interface ExpiringReport {
  /** Summaries written by this run. */
  archived: number;
  /** Jobs read that are no job the rules can read: left out, as the publisher leaves them. */
  unreadable: number;
  /** The last day done, if any was. */
  through?: string;
  /**
   * Days not done, and the first of them: the run's time was nearly up, or a day failed
   * (`failed` says why). A run that comes before that day ends loses nothing.
   */
  left: number;
  next?: string;
  failed?: string;
}

/**
 * The marker moves forward only: of two runs at once, neither sets it back. A few tries,
 * as each is conditional on what was read. A marker later than any run can have written
 * (`latest`) is replaced, as `expiringDays` does not believe it.
 */
async function advanceThrough(
  store: ExpiringDeps['store'],
  day: string,
  latest: string,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const stored = await store.get(EXPIRING_THROUGH_KEY);
    const through = readThrough(stored?.text);
    if (through !== undefined && through >= day && through <= latest) return;
    const text = `${JSON.stringify({ through: day })}\n`;
    if (await store.put(EXPIRING_THROUGH_KEY, text, stored?.version)) return;
  }
  throw new Error('The archive’s marker kept changing under the write');
}

/**
 * Archives the closed jobs of each day (`expiring`: what the pass saw, by expiry day), read
 * again as they are now: one that was listed again, or closes on another day by now, is left
 * out. A day with no such job gets no file. Days are done in order, and a run that stops, or
 * fails at a day, leaves the rest to the next. Nothing is thrown: what was done before a
 * failure is in the report, and the marker says the last day done.
 */
export async function archiveExpiring(
  deps: ExpiringDeps,
  days: readonly string[],
  expiring: ReadonlyMap<string, readonly JobKey[]>,
): Promise<ExpiringReport> {
  const report: ExpiringReport = { archived: 0, unreadable: 0, left: 0 };
  const began = deps.now().getTime();
  const runDay = dayOf(began);
  const stop = (i: number) => {
    report.left = days.length - i;
    const next = days[i];
    if (next !== undefined) report.next = next;
  };
  for (const [i, day] of days.entries()) {
    if (deps.outOfTime?.()) {
      stop(i);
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
      report.unreadable += read.length - jobs.length;
      // Only if this run day has no file for the day yet.
      if (
        lines.length > 0 &&
        (await deps.store.put(expiringKey(day, runDay), `${lines.join('\n')}\n`, undefined))
      ) {
        report.archived += lines.length;
      }
      report.through = day;
    } catch (error) {
      stop(i);
      report.failed = error instanceof Error ? error.message : String(error);
      break;
    }
  }
  if (report.through !== undefined) {
    try {
      await advanceThrough(deps.store, report.through, dayOf(began + ARCHIVE_AHEAD_DAYS * DAY_MS));
    } catch (error) {
      report.failed ??= error instanceof Error ? error.message : String(error);
    }
  }
  return report;
}
