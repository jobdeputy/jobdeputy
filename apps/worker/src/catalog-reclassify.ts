import {
  adapterById,
  type BoardRef,
  isExpired,
  isLaunched,
  jobEmployer,
  launchKey,
  overBudget,
  reclassifiedJob,
  visitBlockedBy,
} from '@jobdeputy/catalog';
import type { CatalogBoard, CatalogJob, OwnVisit } from '@jobdeputy/db';
import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import {
  carriesText,
  trustedValidator,
  type VisitDeps,
  type VisitReport,
} from './catalog-visit.js';

/**
 * #380 (docs/flows/catalog.md, "Classifying a job, in code"; "Who may do what"): a visit with
 * `reason: reclassify`. It makes no request to the site: it reads the board's stored open jobs
 * again with the deployed classifier (`JobReaders.reread`, from the feed's own values each job
 * keeps) and writes only those whose result changed (`reclassifiedJob`: `rev` up, `dupKey`,
 * `detail`, `descriptionHash` and `facets` kept).
 *
 * It never touches what a list visit decides: not `lastVisitAt`, `lastCompleteAt`,
 * `lastChangeAt`, the tier, `failures`, a pending close or any job's close. Its end writes only
 * the visit back to `idle`: nothing on the board says it ran (the script keeps no "done" state;
 * it records only that it queued the visit). One exception: on a board whose list carries the
 * jobs' text (`carriesText`), a visit that read a job (in this run, or an earlier one of it)
 * forgets the list's validator at its end, whatever ends it. Its jobs were read without the
 * text, perhaps by other readers than the validator was saved with (a visit queued before a
 * rollback, run after it), so the next list visit must read the list whole. A job whose values
 * came partly from its list's text (`asListed.text`) is read again only as far as it can be
 * without the text; the board's list visits, which have the text, do the rest.
 *
 * Bounded like a long list visit: after about 100 seconds it queues itself again (the same
 * `visitId`, the next `seq`) with its place in `visit.cursor`, the last job ID it went through
 * (jobs are taken in ID order). Safe to deliver again: a job already rewritten reads the same
 * and is not written twice. A job the readers throw on is left as it is (logged once a run,
 * with a count); a run that throws otherwise comes back, and on its last delivery ends the visit,
 * so the board's list visits are not held up behind a dead letter.
 *
 * It writes only where a list visit could: not while the catalog is off or the cost mode is
 * `low-cost` or `paused`, not for a board whose adapter is off, unknown or not reviewed for it,
 * whose host is never read, or that is `blocked` (the script does not queue those) or one of the
 * dev test route's. So a classifier change never widens what is published.
 */

/** Jobs written at a time, as a list visit writes them. */
const WRITES_AT_ONCE = 10;

/** Why a reclassify visit ended without reading any job (no request either way). */
export type ReclassifyHeld =
  | 'catalog_off'
  | 'cost_paused'
  | 'cost_low'
  | 'adapter_off'
  | 'never_read'
  | 'no_adapter'
  | 'not_reviewed'
  | 'blocked'
  | 'test_board'
  | 'settings_unreadable'
  | 'failed_last_try';

/**
 * Put before the cursor (`visit.cursor`) when a run of this visit left a job it could not read
 * again: the next run goes on from the cursor, and the visit's end still says `unreadable`.
 * Job IDs never start with it.
 */
export const UNREADABLE_MARK = '!';

export async function reclassifyVisit(run: {
  deps: VisitDeps;
  board: CatalogBoard;
  own: OwnVisit;
  report: VisitReport;
  /** When this run started (ms): the budget is counted from here. */
  started: number;
  lastTry: boolean;
  /** The board's jobs, open and closed, read once a run (shared with the visit). */
  load: () => Promise<Map<string, CatalogJob>>;
  /** Thrown by a settings read that failed: the visit is not decided on a guess. */
  isUnreadable: (error: unknown) => boolean;
}): Promise<VisitReport> {
  const { deps, board, own, report, started } = run;
  const { boardKey } = board;
  // #380: whether this visit read a job (an earlier run of it did, when it goes on from a cursor):
  // then, on a board whose list carries text, every end forgets the list's validator, holds and
  // a message delivered again included.
  let readJobs = board.visit.cursor !== undefined;
  const known = adapterById(board.adapter);
  const textList = known !== undefined && carriesText(known);
  // A saved validator of these readers stays when the visit rewrote nothing: the jobs read as
  // that read wrote them. Known only of this run and a delivery of it again (a job it rewrote
  // carries a `changedAt` from after the visit was queued, less `CLOCK_SKEW_MS`: the queue time
  // is the maintainer's clock, so a skew forgets rather than keeps); an earlier run's rewrites
  // are not known, so a visit that goes on from a cursor forgets it.
  const current =
    trustedValidator(board.etag ?? board.listHash, deps.readers.version) !== undefined;
  const queuedAt = Date.parse(board.visit.queuedAt ?? '');
  const rewrote = async () =>
    board.visit.cursor !== undefined ||
    report.reclassified > 0 ||
    Number.isNaN(queuedAt) ||
    [...(await run.load()).values()].some(
      (job) => Date.parse(job.changedAt) >= queuedAt - CLOCK_SKEW_MS,
    );
  // #974: marked for another launch than the switches describe: the mark goes, as on a list visit.
  let launchStale = false;
  const end = async (why: string): Promise<VisitReport> => {
    const forget = textList && readJobs && !(current && !(await rewrote()));
    const ended = await deps.visits.endVisit(boardKey, own, {
      ...(forget ? { validator: null } : {}),
      ...(launchStale ? { launchedFor: null } : {}),
    });
    return { ...report, outcome: ended === 'lost' ? 'lost' : 'ended', why };
  };
  const held = (why: ReclassifyHeld) => end(why);

  if (board.status === 'blocked') return held('blocked');
  if (boardKey.startsWith(TEST_BOARD_PREFIX)) return held('test_board');
  const adapter = adapterById(board.adapter);
  if (adapter === undefined) return held('no_adapter');
  const readSettings = () => Promise.all([deps.switches(), deps.costMode()]);
  let settings: Awaited<ReturnType<typeof readSettings>>;
  try {
    settings = await readSettings();
  } catch (error) {
    if (!(run.isUnreadable(error) && run.lastTry)) throw error;
    deps.log('error', 'A reclassify visit ended without its settings: they could not be read', {
      boardKey,
    });
    return held('settings_unreadable');
  }
  const [switches, costMode] = settings;
  launchStale = board.launchedFor !== undefined && board.launchedFor !== launchKey(switches);
  // #381: a text is wanted only where it can be had, as on a list visit (not, say, Rippling's).
  const textsReadable = adapter.supports.descriptionInList || adapter.readJob !== undefined;
  const wants = (field: string, countries: readonly string[]) =>
    textsReadable && isLaunched(switches, field, countries);
  // As a list visit is gated (no request is made, so an adapter tripped by the site's answers
  // does not matter here).
  const block = visitBlockedBy(switches, costMode, adapter, board.lane, false);
  if (block === 'catalog_off' || block === 'cost_paused') return held(block);
  if (block === 'adapter_off' || block === 'never_read') return held(block);
  if (costMode === 'low-cost') return held('cost_low');
  let reviewed = false;
  try {
    reviewed = adapter.reviewed?.(board.ref as unknown as BoardRef) ?? true;
  } catch {
    // A row its adapter cannot read: not reviewed.
  }
  if (!reviewed) return held('not_reviewed');

  try {
    return await readAgain(run);
  } catch (error) {
    if (!run.lastTry) throw error;
    // The message's last delivery: the visit ends, so the board's list visits go on; the board
    // stays due, and the script queues it again.
    deps.log('error', 'A reclassify visit failed on its last delivery; it ends', {
      boardKey,
      error: error instanceof Error ? error.message : String(error),
    });
    return held('failed_last_try');
  }

  async function readAgain({ load }: typeof run): Promise<VisitReport> {
    const now = new Date(started);
    const all = await load();
    const cursor = board.visit.cursor;
    // An earlier run of this visit left a job unread: carried to the end (`why: unreadable`).
    const carried = cursor?.startsWith(UNREADABLE_MARK) === true;
    const after = carried ? cursor?.slice(UNREADABLE_MARK.length) : cursor;
    const open = [...all.values()]
      .filter((job) => job.closedAt === undefined && !isExpired(job, now))
      .filter((job) => after === undefined || job.jobId > after)
      .sort((a, b) => (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
    if (open.length > 0) readJobs = true;
    const employer = (job: CatalogJob) =>
      jobEmployer(
        { boardKey, ...(board.name !== undefined ? { employer: board.name } : {}) },
        job.companyName,
      );
    let unreadable = 0;
    const reread = (job: CatalogJob): CatalogJob[] => {
      try {
        const next = reclassifiedJob(job, deps.readers.reread(job, employer(job)), now, wants);
        return next === undefined ? [] : [next];
      } catch {
        // Left as it is (a reader fix raises the version, and the script queues it again).
        unreadable += 1;
        return [];
      }
    };
    const logUnreadable = () => {
      if (unreadable === 0) return;
      deps.log(
        'error',
        'A reclassify visit could not read some jobs again; they are left as they are',
        {
          boardKey,
          jobs: unreadable,
        },
      );
    };

    for (let i = 0; i < open.length; i += WRITES_AT_ONCE) {
      const chunk = open.slice(i, i + WRITES_AT_ONCE);
      const writes = chunk.flatMap(reread);
      await Promise.all(
        writes.map(async (job) => {
          // `stale`: a newer write is stored already, which can only be this one sent twice by
          // the SDK after the first landed. Not counted here (decided in review): `reclassified`
          // is the measure of a classifier change and only counts writes this run saw land. A
          // list visit treats it as written instead, because the rest of its run (closes,
          // reposts) goes on from the job as stored.
          if ((await deps.jobs.saveJob(job)) === 'stale') return;
          all.set(job.jobId, job);
          report.reclassified += 1;
        }),
      );
      const last = chunk[chunk.length - 1] as CatalogJob;
      if (i + WRITES_AT_ONCE < open.length && overBudget(started, deps.now().getTime())) {
        logUnreadable();
        // Goes on from the cursor; a job left unread is carried to the end, and the rest of the
        // board is still read again.
        const mark = carried || unreadable > 0 ? UNREADABLE_MARK : '';
        const next = await deps.visits.continueVisit(boardKey, own, `${mark}${last.jobId}`);
        return { ...report, outcome: next ? 'continued' : 'lost', why: 'reclassify' };
      }
    }
    logUnreadable();
    return end(carried || unreadable > 0 ? 'unreadable' : 'reclassify');
  }
}

// ---------------------------------------------------------------------------------------------
// The maintainer's script (`catalog-reclassify-run.ts`): which boards to queue
// ---------------------------------------------------------------------------------------------

/** What the script reads of a board (`CatalogBoardRepository.reclassifyScan`). */
export interface ReclassifyCandidate {
  boardKey: string;
  status: string;
  adapter: string;
  visit: { state: string; seq: number };
  open: number;
  /** The version the script last queued a reclassify visit for, and when. */
  reclassifyQueuedFor?: number;
  reclassifyQueuedAt?: string;
}

/** #380: how far the maintainer's clock (a visit's `queuedAt`) may be from the worker's. */
const CLOCK_SKEW_MS = 5 * 60_000;

/** The statuses a reclassify visit may be queued on (the repository's condition says the same). */
const READABLE = new Set(['new', 'ok', 'failing']);

/**
 * #380: which boards the script queues. It keeps no "done" state, only what it queued: readable
 * boards (`new`, `ok`, `failing`) with open jobs and an idle visit, not yet queued for this
 * version, in key order; with `again`, those queued for it already too, after them and the one
 * queued longest ago first (one with no time first of all), so a limit below their number moves
 * on from run to run (after a rollback, or for a visit that ended without running). `adapter`
 * keeps one adapter's boards. `pending` counts the readable boards with open jobs not yet queued
 * for this version, busy ones too: zero says every board has been queued. `left`: of each group,
 * the idle boards the limit kept back (the next run's).
 */
export function boardsToReclassify(
  boards: readonly ReclassifyCandidate[],
  version: number,
  options: { limit?: number; again?: boolean; adapter?: string } = {},
): {
  due: ReclassifyCandidate[];
  pending: number;
  queuedBefore: number;
  busy: number;
  left: { fresh: number; again: number };
  /**
   * With `again`: the oldest `reclassifyQueuedAt` of the group's boards the limit kept back
   * (`''` for one with no time). Once it passes the time the runs with `--again` began, every
   * board has been queued again. Absent: none kept back.
   */
  againOldest?: string;
} {
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  let pending = 0;
  let queuedBefore = 0;
  let busy = 0;
  const fresh: ReclassifyCandidate[] = [];
  const again: ReclassifyCandidate[] = [];
  for (const board of [...boards].sort((a, b) => (a.boardKey < b.boardKey ? -1 : 1))) {
    if (!READABLE.has(board.status) || board.open <= 0) continue;
    if (options.adapter !== undefined && board.adapter !== options.adapter) continue;
    const before = board.reclassifyQueuedFor === version;
    if (before) queuedBefore++;
    else pending++;
    if (board.visit.state !== 'idle') {
      busy++;
      continue;
    }
    if (!before) fresh.push(board);
    else if (options.again) again.push(board);
  }
  again.sort((a, b) => {
    const at = (board: ReclassifyCandidate) => board.reclassifyQueuedAt ?? '';
    return at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0;
  });
  const due = [...fresh, ...again].slice(0, limit);
  const takenFresh = Math.min(fresh.length, due.length);
  const left = {
    fresh: fresh.length - takenFresh,
    again: again.length - (due.length - takenFresh),
  };
  const kept = again.slice(due.length - takenFresh);
  return {
    due,
    pending,
    queuedBefore,
    busy,
    left,
    ...(kept.length > 0 ? { againOldest: kept[0]?.reclassifyQueuedAt ?? '' } : {}),
  };
}

/**
 * #380: the version the script queues for. Nothing on the stack reports the classifier version
 * it runs, so the maintainer names it (`--version`), and it must be this checkout's: run from the
 * commit the stack was deployed from, the two are the deployed one.
 */
export function reclassifyVersion(given: string | undefined, checkout: number): number {
  if (given === undefined || !/^\d{1,6}$/.test(given)) {
    throw new Error('--version <n>: the classifier version deployed on the stack');
  }
  const version = Number(given);
  if (version !== checkout) {
    throw new Error(
      `--version ${version} is not this checkout's classifier version (${checkout}): check out the commit the stack was deployed from`,
    );
  }
  return version;
}
