import { isExpired, jobEmployer, overBudget, reclassifiedJob } from '@jobdeputy/catalog';
import { CLASSIFIER_VERSION } from '@jobdeputy/catalog/classify';
import type { CatalogBoard, CatalogJob, OwnVisit } from '@jobdeputy/db';
import type { CatalogSwitches, CostMode } from '@jobdeputy/shared';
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
 * Its end writes only the visit back to `idle` and, once it has gone through every open job,
 * the board's `classifierVersion`, by which the maintainer's script knows the board is done.
 *
 * Bounded like a long list visit: after about 100 seconds it queues itself again (the same
 * `visitId`, the next `seq`) with its place in `visit.cursor`, the last job ID it went through
 * (jobs are taken in ID order). Safe to deliver again: a job already rewritten reads the same
 * and is not written twice.
 *
 * The catalog's switch and the cost mode hold as for every visit (no pack is applied to the
 * catalog while it is off). The adapter's switch and review do not: no request is made.
 */

/** Jobs written at a time, as a list visit writes them. */
const WRITES_AT_ONCE = 10;

/** Why a reclassify visit ended without reading any job (no request either way). */
export type ReclassifyHeld = 'catalog_off' | 'cost_paused' | 'settings_unreadable';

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
  const end = async (why: string, done: boolean): Promise<VisitReport> => {
    const ended = await deps.visits.endVisit(
      boardKey,
      own,
      done ? { classifierVersion: CLASSIFIER_VERSION } : {},
    );
    return { ...report, outcome: ended === 'lost' ? 'lost' : 'ended', why };
  };

  let settings: [CatalogSwitches, CostMode] | undefined;
  try {
    settings = await Promise.all([deps.switches(), deps.costMode()]);
  } catch (error) {
    if (!(run.isUnreadable(error) && run.lastTry)) throw error;
    deps.log('error', 'A reclassify visit ended without its settings: they could not be read', {
      boardKey,
    });
    return end('settings_unreadable' satisfies ReclassifyHeld, false);
  }
  const [switches, costMode] = settings;
  if (!switches.enabled) return end('catalog_off' satisfies ReclassifyHeld, false);
  if (costMode === 'paused') return end('cost_paused' satisfies ReclassifyHeld, false);

  const now = new Date(started);
  const all = await run.load();
  const after = board.visit.cursor;
  const open = [...all.values()]
    .filter((job) => job.closedAt === undefined && !isExpired(job, now))
    .filter((job) => after === undefined || job.jobId > after)
    .sort((a, b) => (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
  const employer = (job: CatalogJob) =>
    jobEmployer(
      { boardKey, ...(board.name !== undefined ? { employer: board.name } : {}) },
      job.companyName,
    );

  for (let i = 0; i < open.length; i += WRITES_AT_ONCE) {
    const chunk = open.slice(i, i + WRITES_AT_ONCE);
    const writes = chunk.flatMap((job) => {
      const next = reclassifiedJob(job, deps.readers.reread(job, employer(job)), now);
      return next === undefined ? [] : [next];
    });
    await Promise.all(
      writes.map(async (job) => {
        // `stale`: this same write, sent twice by the SDK after the first landed (only a
        // visit writes a board's jobs, one visit at a time).
        await deps.jobs.saveJob(job);
        all.set(job.jobId, job);
        report.reclassified += 1;
      }),
    );
    const last = chunk[chunk.length - 1] as CatalogJob;
    if (i + WRITES_AT_ONCE < open.length && overBudget(started, deps.now().getTime())) {
      const next = await deps.visits.continueVisit(boardKey, own, last.jobId);
      return { ...report, outcome: next ? 'continued' : 'lost', why: 'reclassify' };
    }
  }
  return end('reclassify', true);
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
}

/** The statuses a reclassify visit may be queued on (the repository's condition says the same). */
const READABLE = new Set(['new', 'ok', 'failing', 'blocked']);

/**
 * #380: the boards whose open jobs were last read with another classifier version than this
 * one (never read again, or read by an older or, after a rollback, a newer one), that hold open
 * jobs and whose visit is idle. A board busy with a visit is left for the script's next run.
 * Sorted by key, so a `limit` takes the same boards each time until they are done.
 */
export function boardsToReclassify(
  boards: readonly ReclassifyCandidate[],
  version: number,
  limit = Number.POSITIVE_INFINITY,
): { due: ReclassifyCandidate[]; busy: number; done: number } {
  let busy = 0;
  let done = 0;
  const due: ReclassifyCandidate[] = [];
  for (const board of [...boards].sort((a, b) => (a.boardKey < b.boardKey ? -1 : 1))) {
    if (!READABLE.has(board.status) || board.open <= 0) continue;
    if (board.classifierVersion === version) {
      done++;
      continue;
    }
    if (board.visit.state !== 'idle') {
      busy++;
      continue;
    }
    if (due.length < limit) due.push(board);
  }
  return { due, busy, done };
}
