import {
  adapterById,
  type BoardRef,
  isExpired,
  isLaunched,
  jobEmployer,
  overBudget,
  reclassifiedJob,
  visitBlockedBy,
} from '@jobdeputy/catalog';
import type { CatalogBoard, CatalogJob, OwnVisit, VisitEndWrite } from '@jobdeputy/db';
import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import type { VisitDeps, VisitReport } from './catalog-visit.js';

/**
 * #380 (docs/flows/catalog.md, "Classifying a job, in code"; "Who may do what"): a visit with
 * `reason: reclassify`. It makes no request to the site: it reads the board's stored open jobs
 * again with the deployed classifier (`JobReaders.reread`, from the feed's own values each job
 * keeps) and writes only those whose result changed (`reclassifiedJob`: `rev` up, `dupKey`,
 * `detail`, `descriptionHash` and `facets` kept).
 *
 * It never touches what a list visit decides: not `lastVisitAt`, `lastCompleteAt`,
 * `lastChangeAt`, the tier, the validator, `failures`, a pending close or any job's close.
 * Its end writes only the visit back to `idle`, `reclassifyRanFor` (this version: the script
 * does not queue the board again for it) and, for a board whose list carries no text, once it
 * read every open job without a fault, the board's `classifierVersion`. A board whose list
 * carries the jobs' text (`supports.descriptionInList`) is marked only by its list visit
 * (`marksBoard` in catalog-visit.ts): a reclassify visit has no text, so it cannot know the
 * jobs read from it are current.
 *
 * Bounded like a long list visit: after about 100 seconds it queues itself again (the same
 * `visitId`, the next `seq`) with its place in `visit.cursor`, the last job ID it went through
 * (jobs are taken in ID order). Safe to deliver again: a job already rewritten reads the same
 * and is not written twice. A job the readers throw on is left as it is (logged once a run,
 * with a count) and the board is not marked; a run that throws otherwise comes back, and on
 * its last delivery ends the visit (not marked, not `reclassifyRanFor`), so the board's list
 * visits are not held up behind a dead letter.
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
 * again: the next run goes on from the cursor, and only the board's version is withheld at the
 * end. Job IDs never start with it.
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
  const end = async (why: string, write: VisitEndWrite): Promise<VisitReport> => {
    const ended = await deps.visits.endVisit(boardKey, own, write);
    return { ...report, outcome: ended === 'lost' ? 'lost' : 'ended', why };
  };
  const held = (why: ReclassifyHeld) => end(why, {});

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
  const listHasText = adapter.supports.descriptionInList;
  const wants = (field: string, countries: readonly string[]) =>
    isLaunched(switches, field, countries);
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
    // An earlier run of this visit left a job unread: carried to the end (only the version).
    const carried = cursor?.startsWith(UNREADABLE_MARK) === true;
    const after = carried ? cursor?.slice(UNREADABLE_MARK.length) : cursor;
    const open = [...all.values()]
      .filter((job) => job.closedAt === undefined && !isExpired(job, now))
      .filter((job) => after === undefined || job.jobId > after)
      .sort((a, b) => (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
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
        // Left as it is; the board's version is then not written, so it is read again later.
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
        // Goes on from the cursor; a job left unread is carried, so only the board's version
        // is withheld at the end, and the rest of the board is still read again.
        const mark = carried || unreadable > 0 ? UNREADABLE_MARK : '';
        const next = await deps.visits.continueVisit(boardKey, own, `${mark}${last.jobId}`);
        return { ...report, outcome: next ? 'continued' : 'lost', why: 'reclassify' };
      }
    }
    logUnreadable();
    // Ran for this version: the script does not queue the board again for it, marked or not.
    const ran = { reclassifyRanFor: deps.readers.version };
    if (carried || unreadable > 0) return end('unreadable', ran);
    // A list with the jobs' text: only its list visit marks the board (see the header).
    if (listHasText) return end('reclassify', ran);
    return end('reclassify', { ...ran, classifierVersion: deps.readers.version });
  }
}

// ---------------------------------------------------------------------------------------------
// The maintainer's script (`catalog-reclassify-run.ts`): which boards to queue
// ---------------------------------------------------------------------------------------------

/** What the script reads of a board (`CatalogBoardRepository.reclassifyScan`). */
export interface ReclassifyCandidate {
  boardKey: string;
  status: string;
  visit: { state: string; seq: number };
  open: number;
  classifierVersion?: number;
  /** The version a reclassify visit last ran for. */
  reclassifyRanFor?: number;
}

/** The statuses a reclassify visit may be queued on (the repository's condition says the same). */
const READABLE = new Set(['new', 'ok', 'failing']);

/**
 * #380: the boards that hold open jobs, are not marked with this classifier version
 * (`classifierVersion`: never read again, or read by an older or, after a rollback, a newer
 * one) and had no reclassify visit for it yet (`reclassifyRanFor`). A board busy with a visit is
 * left for the script's next run. Boards never queued for any version come first, then by key,
 * so a `limit` always takes boards not yet done and each run makes progress. A board a
 * reclassify visit ran for but did not mark (its list carries text, or a job was unreadable)
 * is left to its list visits: counted as `ran`, not queued again.
 */
export function boardsToReclassify(
  boards: readonly ReclassifyCandidate[],
  version: number,
  limit = Number.POSITIVE_INFINITY,
): { due: ReclassifyCandidate[]; busy: number; done: number; ran: number } {
  let busy = 0;
  let done = 0;
  let ran = 0;
  const due: ReclassifyCandidate[] = [];
  const order = (board: ReclassifyCandidate) => (board.reclassifyRanFor === undefined ? 0 : 1);
  const sorted = [...boards].sort(
    (a, b) => order(a) - order(b) || (a.boardKey < b.boardKey ? -1 : 1),
  );
  for (const board of sorted) {
    if (!READABLE.has(board.status) || board.open <= 0) continue;
    if (board.classifierVersion === version) {
      done++;
      continue;
    }
    if (board.reclassifyRanFor === version) {
      ran++;
      continue;
    }
    if (board.visit.state !== 'idle') {
      busy++;
      continue;
    }
    if (due.length < limit) due.push(board);
  }
  return { due, busy, done, ran };
}
