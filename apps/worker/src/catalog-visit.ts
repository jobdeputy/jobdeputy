import {
  ADAPTER_TRIP,
  type AdapterContext,
  type AdapterFetch,
  adapterById,
  adapterGapMs,
  adapterTrips,
  BACKOFF,
  BlockedByRobotsError,
  type BoardRef,
  backoffUntil,
  boardResult,
  type CloseReason,
  closedJob,
  closePlan,
  diffListed,
  FeedFormatError,
  ForeignHostError,
  forgetSitemapMark,
  forgetSitemapReads,
  hostChecked,
  hostTimedOut,
  isLaunched,
  linkReposts,
  NeverReadError,
  newestPosting,
  overBudget,
  parseVisitMessage,
  type RobotsAnswer,
  type RobotsCache,
  RobotsUnreachable,
  robotsVerdict,
  type SourceAdapter,
  takeDecision,
  type VisitBlock,
  type VisitEnd,
  visitBlockedBy,
} from '@jobdeputy/catalog';
import type { JobReaders } from '@jobdeputy/catalog/classify';
import {
  CATALOG_CARRIED_MAX_CHARS,
  type CatalogBoard,
  type CatalogBoardRepository,
  type CatalogJob,
  type CatalogJobRepository,
  type CatalogVisitFiles,
  type CatalogVisitStore,
  isBoardKey,
  isVisitId,
  type VisitEndWrite,
} from '@jobdeputy/db';
import {
  CATALOG_ADAPTER_TRIPPED,
  CATALOG_OFF,
  CATALOG_READERS_FAILED_LOGGED,
  CATALOG_READERS_STALL_AFTER,
  CATALOG_READERS_STALLED_LOGGED,
  type CatalogSwitches,
  type CostMode,
  TEST_BOARD_PREFIX,
} from '@jobdeputy/shared';
import { LaneRefusedError, takeLaneSlot } from './catalog-lane.js';
import { reclassifyVisit } from './catalog-reclassify.js';
import { FetchError, RefusedHostError, type RobotsFetched } from './fetch/fetcher.js';

/**
 * #372 (docs/flows/catalog.md, "What a visit does"): one message of the visit queue, from
 * taking the visit to the board's result. The rules are `@jobdeputy/catalog`'s (`visit.ts`) and
 * the writes `@jobdeputy/db`'s (`CatalogVisitStore`); this file is the order they happen in.
 *
 * Every step can be done again: a message delivered a second time finds its visit `running`
 * and goes through the same steps, where a job already written compares as unchanged and a job
 * already closed is no longer open. Only an error nobody expected is thrown (the queue then
 * delivers the message again); what a site answers is never thrown.
 */

/** The log line an alarm's metric filter matches: an adapter switched itself off. */
export const ADAPTER_TRIPPED = CATALOG_ADAPTER_TRIPPED;

/**
 * #380: a list visit's classifier-only rewrites a run at most (jobs listed unchanged, read from
 * their list's text by another classifier version): a bound on what a classifier change adds to
 * one visit. The rest are rewritten by the board's next visits.
 */
export const RECLASSIFIED_PER_RUN = 100;

/** Jobs written at a time. A board's first visit writes every job it lists. */
const WRITES_AT_ONCE = 10;

/** What the visit's fetcher is told: both are the visit's own. */
export interface VisitFetchHooks {
  /** Before every request that goes out (a redirect's hops and robots.txt too). */
  beforeRequest: (url: URL) => Promise<void>;
  /** The robots.txt rule for a page's every hop; throws to refuse. */
  allows: (url: URL) => Promise<void>;
}

export interface VisitFetcher {
  /** A page or feed as text. Throws `FetchError`. */
  fetch: AdapterFetch;
  fetchRobots: (robotsUrl: string) => Promise<RobotsFetched>;
}

export interface VisitDeps {
  boards: Pick<CatalogBoardRepository, 'getBoard'>;
  visits: Pick<
    CatalogVisitStore,
    | 'takeVisit'
    | 'continueVisit'
    | 'endVisit'
    | 'lane'
    | 'claimRequest'
    | 'noteTimeout'
    | 'clearTimeout'
    | 'backOff'
    | 'countVisit'
    | 'tripAdapter'
    | 'adapterTripped'
  >;
  jobs: Pick<CatalogJobRepository, 'saveJob' | 'boardJobs'>;
  files: Pick<
    CatalogVisitFiles,
    | 'savePlace'
    | 'readPlace'
    | 'deletePlace'
    | 'savePending'
    | 'readPending'
    | 'deletePending'
    | 'readPages'
    | 'savePages'
  >;
  /** The 24-hour robots.txt cache (`ROBOTS#<host>`). */
  robots: RobotsCache;
  /**
   * A setting that is missing or broken reads as all off, and `paused`. A read that failed
   * throws `SettingsUnreadableError`: the visit is not decided on a guess.
   */
  switches: () => Promise<CatalogSwitches>;
  costMode: () => Promise<CostMode>;
  /**
   * #373, personal and PR stacks only: the fake board the end-to-end test reads, on the stack's own
   * test site. Given, a test board (`greenhouse:jd-test-…`) is read through it; absent (prod and
   * any stack without a test site), a test board is never read.
   */
  fixture?: SourceAdapter;
  /**
   * #380: the classifier and the country packs, made once a container (`createJobReaders`): a
   * list visit reads each listed job before it is compared, a `reclassify` visit reads the stored
   * ones again.
   */
  readers: JobReaders;
  /** The safe fetcher, never reading a never-read host, with the visit's hooks. */
  fetcher: (hooks: VisitFetchHooks) => VisitFetcher;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  log: (
    level: 'info' | 'warn' | 'error',
    message: string,
    detail?: Record<string, unknown>,
  ) => void;
}

/**
 * How the message ended. `error` (#383): the run threw and the message comes back; only the
 * worker logs it, with what the run wrote before. `dropped`: it took nothing (a copy, out of date, or not a message).
 * `continued`: a long board, queued again with its place saved. `ended`: a `details` visit,
 * which does nothing yet (#381), or a `reclassify` visit (#380, `why` says how it ended).
 * `lost`: the planner took the visit back while it ran, so nothing of the board was written at the end. Otherwise the kind of
 * `VisitEnd` the board's result was made from.
 */
export type VisitOutcome = 'error' | 'dropped' | 'continued' | 'ended' | 'lost' | VisitEnd['kind'];

/** A report before anything is done. #383: the caller may pass its own, to log what a run that throws wrote. */
export const newVisitReport = (): VisitReport => ({
  outcome: 'dropped',
  requests: 0,
  written: 0,
  added: 0,
  unclassified: 0,
  closed: 0,
  held: 0,
  reclassified: 0,
  unread: 0,
  unclassifiedTitles: new Map(),
});

/** #380: titles a run notes for the unclassified report, and how much of each is kept. */
export const UNCLASSIFIED_TITLES = Object.freeze({ perRun: 50, chars: 100 });

/**
 * #380: a title as the unclassified report counts it: one line, no control characters, at most
 * `UNCLASSIFIED_TITLES.chars` characters. Posting text, never a person's data, and never a pack's.
 */
export function reportTitle(title: string): string {
  return Array.from(title.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim())
    .slice(0, UNCLASSIFIED_TITLES.chars)
    .join('');
}

export interface VisitReport {
  outcome: VisitOutcome;
  /** Why it was dropped or skipped, or the failure's code. */
  why?: string;
  boardKey?: string;
  visitId?: string;
  seq?: number;
  /** Requests sent, robots.txt and redirects included. */
  requests: number;
  /** Jobs written: new, changed, reopened, relinked. */
  written: number;
  /** #383: of `written`, the jobs seen for the first time (or again after their expiry). */
  added: number;
  /** #383: of `added`, the jobs the classifier left `unclassified` (the dashboard's share). */
  unclassified: number;
  closed: number;
  /** Jobs the mass-close guard holds back. */
  held: number;
  /** #380: jobs a `reclassify` visit rewrote (never counted in `written`). */
  reclassified: number;
  /**
   * #380: listed jobs the readers threw on (`ListDiff.unread`): none written, none closed. A visit
   * with some is not steady, and saves no validator (but a sitemap board's).
   */
  unread: number;
  /**
   * #380: the readers threw on most of the visit's jobs, and the board, stalled after
   * `CATALOG_READERS_STALL_AFTER` skips in a row, read on all the same. Absent otherwise.
   */
  stalled?: true;
  /**
   * #452: the visit was skipped mid-way because the host's lane refused it a slot
   * (`lane_waiting` after another runner's 429, `lane_busy`). Absent otherwise. The daily
   * report counts these apart, so a board that is only ever skipped so is seen.
   */
  skippedBusy?: 1;
  /**
   * #380: of `unclassified`, how many had each title (`reportTitle`), for the daily report's most
   * common unclassified titles; at most `UNCLASSIFIED_TITLES.perRun` titles a run. Not part of
   * the visit's line: the worker logs one line a title (`CATALOG_UNCLASSIFIED_LOGGED`).
   */
  unclassifiedTitles: Map<string, number>;
}

/** A site's answer, or a rule of ours, that ends the visit: never a fault. */
class Stop extends Error {
  constructor(
    readonly kind: 'blocked' | 'not_now',
    readonly code?: string,
  ) {
    super(code ?? kind);
  }
}

/** A board row its adapter cannot read: failed and logged, never thrown at the queue. */
class BadRowError extends Error {
  override name = 'BadRowError';
}

type Part = { changed?: boolean; open?: number };
type Pending = VisitEndWrite['pendingClose'];

/** A setting in SSM could not be read: the visit is not decided on a guess, and comes back. */
export class SettingsUnreadableError extends Error {
  override name = 'SettingsUnreadableError';
}

/** #391: a board nobody reviewed, holding no job, is asked about again after this. */
export const UNREVIEWED_WAIT_MS = 7 * 86_400_000;

/**
 * Fewer unreadable listings than this are the board's own odd postings, not the feed's format.
 * #380: and fewer jobs on a page than this that the readers throw on are those jobs' own fault.
 */
export const UNREADABLE_AT_LEAST = 5;

/**
 * More of a run's listings could not be read than could: the feed's fields changed under the
 * adapter. That is a changed format, never "these jobs are gone". Counted over the run so far,
 * so one odd posting alone on a later page does not fail its board; a handful (fewer than
 * `UNREADABLE_AT_LEAST`) only make the read unsure. `whole`: the count starts at the list's
 * first page, where nothing readable at all is a changed format whatever the number.
 *
 * #391: `kept`, the jobs a list named without reading them again, are not listings read: they
 * never outweigh unreadable ones. They count only where nothing was read at all, as a list that
 * named something.
 */
export function mostlyUnreadable(read: number, skipped: number, whole: boolean, kept = 0): boolean {
  return skipped > read && (skipped >= UNREADABLE_AT_LEAST || (whole && read + kept === 0));
}

/**
 * One message of the visit queue, from taking the visit to the board's result.
 *
 * `group` is the message's group, when the caller knows it: the queue hands out one message a
 * group, so a visit that arrives outside its board's lane was not kept apart from the lane's
 * other visits. That is a fault of the wiring, and thrown.
 *
 * `lastTry`: the queue will not deliver this message again. A setting that still cannot be
 * read then ends the visit for its next wave, where throwing would leave the board `running`
 * until the planner takes it back two days later.
 */
export async function runVisit(
  deps: VisitDeps,
  body: string,
  {
    group,
    lastTry = false,
    release,
    report: given,
  }: {
    group?: string | undefined;
    lastTry?: boolean;
    /** Ends the visit as skipped for this reason, without a request: the board's next wave makes it. */
    release?: string;
    /**
     * #383: filled in as the run goes, so a caller whose run threw can still log what it wrote
     * (a message delivered again finds those jobs stored, and would not count them as new).
     */
    report?: VisitReport;
  } = {},
): Promise<VisitReport> {
  const report = given ?? newVisitReport();
  const message = parseVisitMessage(body);
  // A visit ID is part of a file's key, and a key that is no board's names another kind of item.
  if (!message || !isVisitId(message.visitId) || !isBoardKey(message.boardKey)) {
    return { ...report, why: 'bad_message' };
  }
  const { boardKey } = message;
  const own = { visitId: message.visitId, seq: message.seq };
  Object.assign(report, { boardKey, ...own });
  const started = deps.now().getTime();

  // Take first, then read: the usual visit is one write and one read. A message that takes
  // nothing is a copy, out of date, or the same message again after this worker failed; the
  // board as it is now says which.
  const took = await deps.visits.takeVisit(boardKey, own);
  const board = await deps.boards.getBoard(boardKey);
  const decision = takeDecision(board?.visit, message);
  if (board === undefined || decision === 'drop') {
    return { ...report, why: took ? 'taken_back' : 'not_ours' };
  }
  // Still queued for this very message, yet the take did not hold: let the queue try again.
  if (decision === 'take') throw new Error(`Could not take the visit of ${boardKey}`);

  const host = board.lane;
  if (group !== undefined && group !== host) {
    throw new Error(`A visit of ${boardKey} arrived in the lane ${group}, not ${host}`);
  }
  // The visit's one time: every run of a long visit compares and writes with it, so two jobs
  // first seen in one visit carry one first-seen date. A saved place holds it; before one is
  // saved it is when the visit was taken, which a redelivery reads back.
  // (#380: a reclassify visit keeps its place in `visit.cursor` alone, with no file.)
  const placed =
    board.visit.cursor !== undefined && board.visit.reason !== 'reclassify'
      ? await deps.files.readPlace(boardKey, own.visitId)
      : undefined;
  const at = visitTime(placed?.at, board.visit.startedAt, started);
  const atIso = at.toISOString();
  // A place that is gone while the board names one: the list is read again from its start.
  let cursor = placed ? board.visit.cursor : undefined;
  const seen = new Set(placed?.seen ?? []);
  let changed = placed?.changed ?? false;
  // #380: every run of this visit so far read every listed job with these readers, threw on
  // none and left no classifier rewrite over its cap: only then may a list whose jobs carry
  // their text save a validator (`textValidator`). A place an older build saved has no
  // `readers`, so it is not.
  let steady = placed === undefined || placed.readers === deps.readers.version;
  // #380: the stalled read of a board whose readers still fail most of its list: its
  // `classifierSkips` stay (`finish`), so it reads on at every visit until they are fixed.
  let readersStalled = false;
  // The jobs this run's pages named (kept ones too; earlier runs' are in the place), against which
  // the jobs the readers threw on are weighed at the read's end; and whether a job the catalog
  // does not hold open was left unread in any run of the visit.
  let runJobs = 0;
  let lostUnread = placed?.lostUnread === true;
  // #463: what the adapter carries to the visit's next run, asked when this run stops early.
  let carried: string | undefined;

  // The board's jobs, open and closed, read once and kept in step with this run's writes.
  let stored: Map<string, CatalogJob> | undefined;
  const load = async () => {
    if (stored === undefined) {
      stored = new Map((await deps.jobs.boardJobs(boardKey)).map((job) => [job.jobId, job]));
      // A job this visit already wrote carries the visit's time: an earlier delivery of this
      // same message changed the board, though this one may find nothing left to write.
      if ([...stored.values()].some((job) => job.changedAt === atIso)) changed = true;
    }
    return stored;
  };
  const openJobs = (jobs: Map<string, CatalogJob>) =>
    [...jobs.values()].filter((job) => job.closedAt === undefined);
  /** `added`: the IDs among `jobs` that are new to the board (#383 counts them). */
  const save = async (
    jobs: readonly CatalogJob[],
    count: 'written' | 'closed',
    added: ReadonlySet<string> = new Set(),
  ) => {
    const all = await load();
    for (let i = 0; i < jobs.length; i += WRITES_AT_ONCE) {
      await Promise.all(
        jobs.slice(i, i + WRITES_AT_ONCE).map(async (job) => {
          // `stale`: the stored job is as new already. Only a visit writes a board's jobs, and
          // the stored ones were read in this run, so that is this same write, sent twice by
          // the SDK after the first landed: the job is stored as written here.
          await deps.jobs.saveJob(job);
          all.set(job.jobId, job);
          changed = true;
          report[count] += 1;
          if (added.has(job.jobId)) {
            report.added += 1;
            if (job.field === 'unclassified') {
              report.unclassified += 1;
              noteUnclassified(report, job.title);
            }
          }
        }),
      );
    }
  };
  /**
   * #380: a list visit's classifier-only rewrites (`diff.reclassified`): no change of the board
   * (`changed` stays, the tier and `lastChangeAt` with it) and not `written`; at most
   * `RECLASSIFIED_PER_RUN` a run, the rest left for the board's next visit. Dated when written,
   * not with the visit's time, which marks the visit's own changes for a redelivery.
   */
  let rewrites = 0;
  /** Rewrites past the bound were left for the next visit: its read must not be "unchanged". */
  let leftOver = false;
  const saveReclassified = async (jobs: readonly CatalogJob[]) => {
    const all = await load();
    const some = jobs.slice(0, Math.max(0, RECLASSIFIED_PER_RUN - rewrites));
    if (some.length < jobs.length) {
      leftOver = true;
      steady = false;
    }
    rewrites += some.length;
    const when = deps.now().toISOString();
    for (let i = 0; i < some.length; i += WRITES_AT_ONCE) {
      await Promise.all(
        some.slice(i, i + WRITES_AT_ONCE).map(async (rewritten) => {
          const job = { ...rewritten, changedAt: when };
          // `stale`: as in `save`, this same write sent twice by the SDK after the first landed:
          // the job is stored as written here.
          await deps.jobs.saveJob(job);
          all.set(job.jobId, job);
          report.reclassified += 1;
        }),
      );
    }
  };
  const closeAll = async (reason: CloseReason) => {
    const all = await load();
    await save(
      openJobs(all).map((job) => closedJob(job, at, reason)),
      'closed',
    );
  };
  /** What an earlier page or run already wrote, for a visit that stops before the list's end. */
  const part = async (): Promise<Part> =>
    changed ? { changed: true, open: openJobs(await load()).length } : {};

  /** The board's result, written; then what only an ended visit may do. */
  const finish = async (
    end: VisitEnd,
    options: {
      why?: string;
      pending?: Pending;
      count?: { adapter: string; failed: boolean };
      /** #391: when the board is next due, past the rules' own (a skip that would come back). */
      nextVisitAt?: string;
    } = {},
  ): Promise<VisitReport> => {
    const { closeAll: reason, ...result } = boardResult(visited(board), end, deps.now());
    if (options.nextVisitAt !== undefined) result.nextVisitAt = options.nextVisitAt;
    // #380: the `classifier_failed` skips in a row, counted by such a skip and removed by a read.
    const skips: VisitEndWrite['classifierSkips'] =
      options.why === 'classifier_failed'
        ? (board.classifierSkips ?? 0) + 1
        : end.kind === 'read' &&
            !end.unchanged &&
            board.classifierSkips !== undefined &&
            !readersStalled
          ? null
          : undefined;
    let pending = options.pending;
    if (reason !== undefined) {
      await closeAll(reason);
      // Nothing is left open for a held-back close to settle.
      if (board.pendingClose) pending = null;
    }
    const ended = await deps.visits.endVisit(boardKey, own, {
      ...result,
      ...(pending !== undefined ? { pendingClose: pending } : {}),
      ...(skips !== undefined ? { classifierSkips: skips } : {}),
    });
    if (ended !== 'lost' && options.count) {
      const { adapter, failed } = options.count;
      // The visit has ended: a count that cannot be written is logged, not thrown. Thrown,
      // the message would come back to a board that is no longer its own, and count nothing.
      try {
        const hour = await deps.visits.countVisit(
          adapter,
          { boardKey, formatFailure: failed },
          ADAPTER_TRIP.boards,
        );
        if (!hour.tripped && adapterTrips(hour) && (await deps.visits.tripAdapter(adapter))) {
          deps.log('error', ADAPTER_TRIPPED, { adapter, ...hour });
        }
      } catch (error) {
        deps.log('error', 'Could not count a catalog visit for its adapter', {
          boardKey,
          adapter,
          formatFailure: failed,
          error: error as Error,
        });
      }
    }
    // The files last, after the board's write and the count: a failure here leaves a file too
    // many, never one too few, and is no reason to make the visit again. A file left behind
    // is not read: a place is its own visit's, and a pending close's must name the visit the
    // board names.
    const tidy = [deps.files.deletePlace(boardKey, own.visitId)];
    if (ended !== 'lost' && pending === null) tidy.push(deps.files.deletePending(boardKey));
    for (const outcome of await Promise.allSettled(tidy)) {
      if (outcome.status === 'rejected') {
        deps.log('warn', 'Could not remove a catalog visit’s file', {
          boardKey,
          error: outcome.reason as Error,
        });
      }
    }
    const why = options.why ?? ('code' in end ? end.code : undefined);
    return {
      ...report,
      outcome: ended === 'lost' ? 'lost' : end.kind,
      ...(why !== undefined ? { why } : {}),
    };
  };
  const skip = async (why: VisitBlock | string) =>
    finish({ kind: 'skipped', ...(await part()) }, { why });

  // A message delivered again: what its first delivery wrote is read before anything is
  // decided, so the board's result carries it however this delivery ends.
  if (!took) await load();

  // Step 1, the status first: an opted-out board's visit makes no request and closes its jobs.
  if (board.status === 'opted_out') {
    await closeAll('board_opted_out');
    return finish({ kind: 'closed_out' }, board.pendingClose ? { pending: null } : {});
  }
  if (board.status === 'paused' || board.status === 'removed') return skip(board.status);
  // The worker could not keep the message to itself: no request is made in its name. After
  // the cases above, which make none: an opted-out board's jobs are closed all the same.
  if (release !== undefined) return skip(release);
  const reason = board.visit.reason;
  // A closing visit of a board that is no longer opted out has nothing to do.
  if (reason === 'close') return skip('not_opted_out');
  // #380: classifying the stored jobs again makes no request, so it comes before the switches'
  // adapter checks and the adapter's `reviewed` (#391), as `details` does; it checks the
  // catalog's switch and the cost mode itself. It never writes the board's result.
  if (reason === 'reclassify') {
    return reclassifyVisit({
      deps,
      board,
      own,
      report,
      started,
      lastTry,
      load,
      isUnreadable: (error) => error instanceof SettingsUnreadableError,
    });
  }
  // Descriptions (#381) come with their own step: until then
  // such a visit ends as it began, and the board's list visit stays when it was due. They make
  // no request, so they come before the switches and the adapter's `reviewed` (#391). A step
  // that adds requests must move below those checks first: a test (`details` of a board nobody
  // reviewed) fails if it makes one here.
  if (reason === 'details') {
    const ended = await deps.visits.endVisit(boardKey, own, {});
    return { ...report, outcome: ended === 'lost' ? 'lost' : 'ended', why: reason };
  }

  // The dev test route's boards (`greenhouse:jd-test-…`) are no employer's: never a request to
  // a real site for one. Only the stack's own fake board (#373) reads them, whatever the
  // switches say (it calls nobody else); a `paused` cost mode still stops it.
  const testBoard = boardKey.startsWith(TEST_BOARD_PREFIX);
  if (testBoard && deps.fixture === undefined) return skip('test_board');

  const adapter = testBoard ? deps.fixture : adapterById(board.adapter);
  if (adapter === undefined) {
    deps.log('error', 'A catalog board names an adapter that does not exist', {
      boardKey,
      adapter: board.adapter,
    });
    return skip('no_adapter');
  }
  const settings = await (testBoard
    ? // The stack's cost mode still holds: `paused` stops even the fake board's visits.
      deps.costMode().then((mode) => [CATALOG_OFF, mode, false] as const)
    : Promise.all([deps.switches(), deps.costMode(), deps.visits.adapterTripped(adapter.id)])
  ).catch((error: unknown) => {
    if (error instanceof SettingsUnreadableError && lastTry) return undefined;
    throw error;
  });
  if (settings === undefined) {
    deps.log('error', 'A catalog visit ended without its settings: they could not be read', {
      boardKey,
    });
    return skip('settings_unreadable');
  }
  const [switches, costMode, tripped] = settings;
  const block = testBoard
    ? costMode === 'paused'
      ? ('cost_paused' as const)
      : undefined
    : visitBlockedBy(switches, costMode, adapter, host, tripped);
  // The board's own host is one we never read (it was put on the list after the board was
  // added). No switch will change that, so the board is not skipped until the next wave for
  // ever with its jobs open: it is blocked, as one that now redirects to such a host.
  if (block === 'never_read') {
    return finish(
      { kind: 'blocked', code: 'never_read', ...(await part()) },
      { count: { adapter: adapter.id, failed: false } },
    );
  }
  if (block !== undefined) return skip(block);
  // #391: a board whose own terms nobody reviewed (an adapter that reviews its sources one by
  // one) is never read. One that holds open jobs (its review was withdrawn) is blocked, as a
  // host later put on the never-read list is: tried weekly, its jobs closed after 30 days. One
  // that holds none is skipped, and not asked about again for a week.
  // (A row the adapter cannot read at all is the row checks' to fail, below.)
  let reviewed = true;
  try {
    reviewed = adapter.reviewed?.(board.ref as unknown as BoardRef) ?? true;
  } catch {
    // Below.
  }
  if (!reviewed) {
    if (board.counts.open > 0) {
      return finish(
        { kind: 'blocked', code: 'not_reviewed', ...(await part()) },
        { count: { adapter: adapter.id, failed: false } },
      );
    }
    return finish(
      { kind: 'skipped', ...(await part()) },
      {
        why: 'not_reviewed',
        nextVisitAt: new Date(deps.now().getTime() + UNREVIEWED_WAIT_MS).toISOString(),
      },
    );
  }

  // The lane: a host that asked us to wait is not asked again by the visits already queued.
  // Such a visit made no request, so it says nothing of the board.
  const gapMs = adapterGapMs(switches, adapter);
  const lane = await deps.visits.lane(host);
  const laneNow = deps.now();
  const until = Date.parse(lane?.waitUntil ?? '');
  // A wait longer than any we write (a day) is a bad write, and is not obeyed at all: obeyed,
  // it would stop the lane until the item is gone.
  const ours = until <= laneNow.getTime() + BACKOFF.maxMs;
  if (ours && until > laneNow.getTime()) return skip('lane_waiting');
  // A timeout marked on the lane, with no answer from the host since. The first answer of
  // this visit removes the mark: the timeout was one board's.
  let timedOut = hostTimedOut(lane, laneNow);
  let marked = lane?.timedOutAt !== undefined;
  const hostAnswered = async () => {
    timedOut = false;
    if (!marked) return;
    marked = false;
    await deps.visits.clearTimeout(host);
  };
  let robotsRetryAfter: string | null = null;
  /** The host the last robots.txt answer, or failure to answer, came from. */
  let robotsBy: string | undefined;
  const backOff = (retryAfter: string | null) =>
    deps.visits.backOff(host, backoffUntil(deps.now(), retryAfter));
  const allows = async (url: URL) => {
    const verdict = await robotsVerdict(url, rules, fetchRobots);
    if (verdict === 'disallowed') throw new Stop('blocked', 'blocked_by_robots');
    if (verdict === 'not_now') {
      // The lane waits as after any 429, when it is the lane's own host that said so: a host
      // a redirect led to (the page's, or its robots.txt's own) never makes the lane's other
      // boards wait.
      if (robotsBy === host) await backOff(robotsRetryAfter);
      throw new Stop('not_now');
    }
  };
  const fetcher = deps.fetcher({
    // The lane's next slot before every request, the first of the visit included: claimed on
    // the lane, so the gap holds from the request before, whoever sent it (the visit before,
    // or an import's check running at the same time, #452). The fetcher's time limit for a
    // page does not run while this waits. A lane that starts to wait, or that other runners
    // keep claiming, ends the visit as a skip (below).
    beforeRequest: async () => {
      await takeLaneSlot({ lanes: deps.visits, now: deps.now, sleep: deps.sleep }, host, gapMs);
      report.requests += 1;
    },
    allows,
  });
  /** A page or feed: the robots.txt rule first (the fetcher asks it again for every hop). */
  const fetchPage: AdapterFetch = async (url, options) => {
    await allows(new URL(url));
    const page = await fetcher.fetch(url, options);
    if (new URL(page.url).hostname === host) await hostAnswered();
    return page;
  };
  // The cached rules, read once a visit: every page of a long list asks.
  const read = new Map<string, string>();
  const rules: RobotsCache = {
    get: async (name) => {
      const known = read.get(name) ?? (await deps.robots.get(name));
      if (known !== undefined) read.set(name, known);
      return known;
    },
    put: async (name, value) => {
      read.set(name, value);
      await deps.robots.put(name, value);
    },
  };
  // A clear answer is asked for once a visit, also when its rules are too long to be cached.
  const answered = new Map<string, RobotsAnswer>();
  const fetchRobots = async (robotsUrl: string): Promise<RobotsAnswer> => {
    const known = answered.get(robotsUrl);
    if (known) return known;
    try {
      const answer = await fetcher.fetchRobots(robotsUrl);
      robotsRetryAfter = answer.retryAfter;
      robotsBy = answer.host;
      // Any answer of the lane's host says it is there, its robots.txt's too.
      if (answer.host === host) await hostAnswered();
      if (answer.status !== 429 && answer.status < 500) answered.set(robotsUrl, answer);
      return answer;
    } catch (error) {
      if (error instanceof RefusedHostError) throw new NeverReadError(error.message);
      // Not reached: "not now". An address we may not call, or a bad URL, is a fault.
      if (
        error instanceof FetchError &&
        ['timeout', 'unreachable', 'tls_error'].includes(error.code)
      ) {
        robotsRetryAfter = null;
        robotsBy = error.host;
        throw new RobotsUnreachable(error.message);
      }
      throw error;
    }
  };

  /** Steps 2 to 5. `undefined`: the budget is spent, and the visit continues in a new run. */
  const readList = async (): Promise<{ end: VisitEnd; pending?: Pending } | undefined> => {
    // A row that names one platform's adapter and another's board: the adapter would throw,
    // the message would come back, and its lane would wait each time. A fault of the row.
    const platform = (board.ref as { ats?: unknown } | null | undefined)?.ats;
    // The fake board (#373) is a Greenhouse-shaped one.
    if (platform !== (testBoard ? 'greenhouse' : adapter.id)) {
      throw new BadRowError(`${adapter.id} cannot read a ${String(platform)} board`);
    }
    // And one whose lane is not the host its requests go to: the gap and the back-off of the
    // real host would not hold for it.
    let calls: string | undefined;
    try {
      calls = adapter.host(board.ref as unknown as BoardRef);
    } catch {
      // Not a board this adapter can place: below.
    }
    if (calls !== host) {
      throw new BadRowError(`The lane ${host} is not the host of the board (${String(calls)})`);
    }
    // And one whose board is another's of the same platform: its jobs would be stored under
    // this row's key, and this board's own jobs closed as no longer listed.
    let names: string | undefined;
    try {
      names = adapter.boardKey(board.ref as unknown as BoardRef);
    } catch {
      // Not a board this adapter can name: below.
    }
    if (names !== boardKey) {
      throw new BadRowError(`The row ${boardKey} holds the board ${String(names)}`);
    }
    // #391: a job the catalog holds open, for an adapter that does not read again a page that
    // has not changed (it names such a job in `kept`).
    // (A closed job is the only one with a time to live, so `closedAt` alone says it.)
    const isOpen = (job: CatalogJob | undefined) => job !== undefined && job.closedAt === undefined;
    const keptOpen = async (ids: readonly string[]) => {
      const all = await load();
      return ids.filter((id) => isOpen(all.get(id)));
    };
    const lastComplete = Date.parse(board.lastCompleteAt ?? '');
    const ctx: AdapterContext = {
      fetch: hostChecked(adapter, fetchPage),
      now: at,
      heldOpen: async (ids: readonly string[]) => new Set(await keptOpen(ids)),
      ...(Number.isNaN(lastComplete) ? {} : { since: new Date(lastComplete) }),
      // #463: the board's page memory, read only when the adapter asks (the sitemap adapter, in
      // a visit's first run). One that cannot be read is none: its pages are judged as before.
      pages: async () => {
        try {
          return await deps.files.readPages(boardKey);
        } catch (error) {
          deps.log('warn', 'Could not read a catalog board’s page memory', {
            boardKey,
            error: error as Error,
          });
          return undefined;
        }
      },
      ...(placed?.carried !== undefined ? { carried: placed.carried } : {}),
    };
    const source = {
      boardKey,
      adapter: adapter.id,
      ...(board.name !== undefined ? { employer: board.name } : {}),
    };
    const options = {
      // #380: each listed job is read before it is compared (see `diffListed`), and one listed
      // unchanged without its text again as a reclassify visit would.
      classify: deps.readers.read,
      reread: deps.readers.reread,
      wantsDescription: (field: string, countries: readonly string[]) =>
        isLaunched(switches, field, countries),
    };
    // Only a read from the list's start may answer "unchanged". #380: on a feed whose list
    // carries the jobs' text, only a validator saved by a read with these readers
    // (`textValidator`).
    const textList = carriesText(adapter);
    const saved = board.etag ?? board.listHash;
    let validator =
      cursor !== undefined
        ? undefined
        : textList
          ? trustedValidator(saved, deps.readers.version)
          : saved;
    // Jobs the readers threw on: logged once a run.
    let unreadableByReader = 0;
    const logUnread = () => {
      if (unreadableByReader === 0) return;
      deps.log('error', 'The classifier could not read some listed jobs: none of them is written', {
        boardKey,
        jobs: unreadableByReader,
      });
    };
    // From the page that ends the list: saved, and sent with the next visit's read.
    let listed: string | undefined;
    // #463: and the adapter's page memory, saved for its next read.
    let listedPages: string | undefined;
    // The read may have missed a job the board still lists: more than one request for the
    // list (in this run or an earlier one of the visit), or a listing that could not be read.
    let unsure = cursor !== undefined;
    // What this run's own pages named. Not `seen`: a run that failed after saving its place
    // comes back to a page whose jobs the place already holds.
    const named = new Set<string>();
    // This run's listings so far: read, and not readable.
    const whole = cursor === undefined;
    let listings = 0;
    let unreadable = 0;
    let keptCount = 0;
    for (;;) {
      const page = await adapter.listJobs(
        board.ref as unknown as BoardRef,
        {
          ...(cursor !== undefined ? { cursor } : {}),
          ...(validator !== undefined ? { validator } : {}),
        },
        ctx,
      );
      validator = undefined;
      if ('unchanged' in page) {
        // Every open job is still listed. A close held back stays held (its visit sends no
        // validator, so this is only a board whose pending close could not be read away).
        // The stored jobs are not read for this: one request and one write. (A message
        // delivered again has read them, and counts what its first delivery wrote.)
        return {
          end: {
            kind: 'read',
            unchanged: true,
            changed,
            open: stored !== undefined ? openJobs(stored).length : board.counts.open,
            held: board.pendingClose?.count ?? 0,
          },
        };
      }
      // #391: jobs the list names without reading them again. Only one the catalog holds open
      // counts as listed (and unchanged); any other names nothing.
      const kept = page.kept?.length ? await keptOpen(page.kept) : [];
      // Before anything of the page is written, and so that its missing jobs never close.
      // A page per job (#391): its pages read to an answer, a job or none, are the listings read.
      listings += page.pagesRead ?? page.jobs.length;
      unreadable += page.skipped;
      keptCount += kept.length;
      if (mostlyUnreadable(listings, unreadable, whole, keptCount)) {
        throw new FeedFormatError(
          `${unreadable} of ${listings + unreadable} listings could not be read`,
        );
      }
      if (page.skipped > 0 || page.unsure === true) unsure = true;
      if (page.overCap !== undefined && page.overCap > 0) {
        // A known limit, not a doubt: the read stays sure (#391).
        deps.log('warn', 'A catalog board lists more pages than its adapter keeps', {
          boardKey,
          adapter: adapter.id,
          overCap: page.overCap,
        });
      }
      const diff = diffListed(page.jobs, await load(), source, at, options, seen);
      // #380: the jobs the readers threw on, never written, are weighed at the read's end.
      report.unread += diff.unread;
      runJobs += page.jobs.length + kept.length;
      if (diff.unreadNotOpen > 0) lostUnread = true;
      // A page that is not the last and names no job this run has not been given already: the
      // feed does not move on (it ignores the place it is asked for), and would be read for
      // ever.
      // (Only a page of nothing but unreadable listings is let by: it names no job at all,
      // and such listings are counted above until they are a changed format.)
      const listedIds = [...diff.seen, ...kept];
      const unreadableOnly = listedIds.length === 0 && page.skipped > 0;
      // #391: and a call that read pages has moved on, though they named nothing (gone pages),
      // when its place moved on too.
      const readPages = (page.pagesRead ?? 0) > 0 && page.next !== cursor;
      if (
        !page.complete &&
        !unreadableOnly &&
        !readPages &&
        !listedIds.some((id) => !named.has(id))
      ) {
        throw new FeedFormatError('The list does not move on');
      }
      for (const id of listedIds) named.add(id);
      unreadableByReader += diff.unread;
      if (diff.unread > 0) steady = false;
      await save(
        diff.writes.map((write) => write.job),
        'written',
        new Set(
          diff.writes.filter((write) => write.kind === 'new').map((write) => write.job.jobId),
        ),
      );
      await saveReclassified(diff.reclassified);
      for (const id of listedIds) seen.add(id);
      if (page.complete) {
        listed = page.validator;
        listedPages = page.pages;
        break;
      }
      // More to read, but nowhere to read it from: the jobs it never reached are not gone.
      if (page.next === undefined) throw new FeedFormatError('The list stopped before its end');
      cursor = page.next;
      unsure = true;
      if (overBudget(started, deps.now().getTime())) {
        logUnread();
        const kept = adapter.carry?.(ctx);
        carried = kept !== undefined && kept.length <= CATALOG_CARRIED_MAX_CHARS ? kept : undefined;
        return undefined;
      }
    }
    logUnread();

    // #380: readers that threw on most of the visit's jobs (and on `UNREADABLE_AT_LEAST` or more)
    // are at fault, not the site: the visit stops before its close pass, so no close follows a
    // half-read board (the pages before are written: their unread jobs never are). Fewer are
    // those jobs' own: left as stored, and seen. Weighed over the whole list, earlier runs too,
    // so one bad stretch of it never stops it; and after `CATALOG_READERS_STALL_AFTER` such skips
    // in a row the visit reads on (its unread jobs are seen: only the jobs truly gone close), at
    // every visit until the readers are fixed.
    const visitUnread = (placed?.unread ?? 0) + report.unread;
    const visitJobs = (placed?.listed ?? 0) + runJobs;
    if (visitUnread >= UNREADABLE_AT_LEAST && visitUnread * 2 > visitJobs) {
      const detail = `The classifier threw on ${visitUnread} of ${visitJobs} jobs`;
      if ((board.classifierSkips ?? 0) < CATALOG_READERS_STALL_AFTER) {
        throw new ReadersFailedError(detail);
      }
      readersStalled = true;
      report.stalled = true;
      deps.log('error', CATALOG_READERS_STALLED_LOGGED, {
        boardKey,
        skips: board.classifierSkips,
        detail,
      });
    }

    // Step 5, after a complete read only. The open jobs before this visit: not the ones it
    // first saw itself, which every run of the visit dated with its one time.
    const all = await load();
    const before = openJobs(all)
      .filter((job) => job.firstSeenAt !== atIso)
      .map((job) => job.jobId);
    // The file an earlier visit left, only if it is the one the board names: a later visit
    // that held back a close of its own writes its file first and the board after, so a file
    // of another visit (this one's earlier delivery, or one whose end was lost) is not what
    // the board's pending close means. The guard then starts again from this read.
    const file = board.pendingClose ? await deps.files.readPending(boardKey) : undefined;
    const heldBack = file?.visitId === board.pendingClose?.visitId ? file : undefined;
    const plan = closePlan(before, seen, heldBack ? new Set(heldBack.jobIds) : undefined, unsure);
    await save(
      plan.close.flatMap((id) => {
        const job = all.get(id);
        return job ? [closedJob(job, at, 'not_listed')] : [];
      }),
      'closed',
    );
    await save(linkReposts([...all.values()], at), 'written');
    let pending: Pending | undefined;
    if (plan.hold.length > 0) {
      // The file before the board says there is one.
      await deps.files.savePending(boardKey, {
        visitId: own.visitId,
        at: atIso,
        jobIds: plan.hold,
      });
      pending = { visitId: own.visitId, at: atIso, count: plan.hold.length };
      report.held = plan.hold.length;
    } else if (board.pendingClose) {
      pending = null;
    }
    const newest = board.seededChangeAt !== undefined ? newestPosting(openJobs(all)) : undefined;
    // #463: a sitemap board's page memory. When its mark is forgotten below (a job it could not
    // store was on a page read, or rewrites are left over), every page this visit read is
    // saved as to be read again (`forgetSitemapReads`, review round 1), so that job is read at
    // the next visit, not a round later. One that cannot be saved is logged: the next read
    // judges its pages by the memory before, reading more, never closing more.
    const forget = lostUnread || leftOver;
    const pages =
      listedPages !== undefined && forget
        ? forgetSitemapReads(listedPages, at.getTime())
        : listedPages;
    if (pages !== undefined && adapter.family === 'sitemap') {
      try {
        await deps.files.savePages(boardKey, pages);
      } catch (error) {
        deps.log('warn', 'Could not save a catalog board’s page memory', {
          boardKey,
          error: error as Error,
        });
      }
    }
    return {
      end: {
        kind: 'read',
        unchanged: false,
        changed,
        open: openJobs(all).length,
        held: plan.hold.length,
        // #380: not with classifier rewrites left over: the next visit must read the list again
        // to reach them (a capped rewrite is no incomplete list: closes and dates are as ever).
        // Nor after a job the readers threw on (`steady`): an "unchanged" answer would keep it
        // unwritten. A sitemap board's validator holds its round's place, so it is kept unless
        // that job is one the catalog does not hold open (in any run of the visit), or rewrites
        // are left over: its page is read again only when its `lastmod` moves, so the mark goes
        // back to the previous validator's, and the next visit reads the pages changed since it
        // again while the round goes on.
        ...(listed !== undefined
          ? textList
            ? steady && !leftOver
              ? { validator: textValidator(listed, deps.readers.version) }
              : {}
            : adapter.family === 'sitemap'
              ? lostUnread || leftOver
                ? sitemapForgotten(listed, saved)
                : { validator: listed }
              : steady && !leftOver
                ? { validator: listed }
                : {}
          : {}),
        // #380: jobs left unread, of the visit's listed ones: `boardResult` keeps the last
        // complete read where it was for any, and a `new` board `new` for more than half.
        ...(visitUnread > 0 ? { unread: { jobs: visitUnread, listed: visitJobs } } : {}),
        // #387: a board added from a list takes its change date from its own read, too.
        ...(newest !== undefined ? { newestPostedAt: newest } : {}),
      },
      ...(pending !== undefined ? { pending } : {}),
    };
  };
  let result: Awaited<ReturnType<typeof readList>>;
  try {
    result = await readList();
  } catch (error) {
    // #380: the classifier's fault, neither the board's nor the site's: a skip, so the board's
    // failures, status and tier stay, no validator is saved, and the adapter is never counted.
    if (error instanceof ReadersFailedError) {
      deps.log('error', CATALOG_READERS_FAILED_LOGGED, { boardKey, detail: error.message });
      return skip('classifier_failed');
    }
    // #452: the lane refused a slot mid-visit: another runner's 429 made it wait
    // (`lane_waiting`), or other runners kept claiming its slots (`lane_busy`). Neither says
    // anything of this board: a skip, counted nothing (no `notNows`, no failure, no count for
    // the adapter), the board due at the next wave, and never a whole read, so nothing is
    // closed. Marked `skippedBusy` on the visit's line, for the daily report: a board that is
    // only ever skipped so does not go unseen.
    if (error instanceof LaneRefusedError) {
      return { ...(await skip(error.code)), skippedBusy: 1 };
    }
    const stopped = await stoppedBy(error);
    if (stopped.kind === 'not_now') return finish({ kind: 'not_now', ...(await part()) });
    return finish(
      { kind: stopped.kind, code: stopped.code, ...(await part()) },
      { count: { adapter: adapter.id, failed: stopped.format === true } },
    );
  }
  if (result === undefined) {
    // A long board: the place, then the same visit queued again with the next `seq`.
    await deps.files.savePlace(boardKey, own.visitId, {
      at: atIso,
      seen: [...seen],
      changed,
      ...(steady ? { readers: deps.readers.version } : {}),
      // #380: what the visit's end weighs the unread jobs with, and a lost one (above). A run
      // delivered again after this save (its continue lost) counts its pages twice: more jobs
      // listed only ever lowers the share, so the visit skips less, never wrongly closes.
      // Left so: the place would need each run's own counts to be exact.
      unread: (placed?.unread ?? 0) + report.unread,
      listed: (placed?.listed ?? 0) + runJobs,
      ...(lostUnread ? { lostUnread: true as const } : {}),
      ...(carried !== undefined ? { carried } : {}),
    });
    const next = await deps.visits.continueVisit(boardKey, own, cursor as string);
    if (next === undefined) await deps.files.deletePlace(boardKey, own.visitId);
    return { ...report, outcome: next ? 'continued' : 'lost' };
  }
  return finish(result.end, {
    ...(result.pending !== undefined ? { pending: result.pending } : {}),
    count: { adapter: adapter.id, failed: false },
  });

  /** What ended the read: a site's answer or a rule of ours. Anything else is thrown again. */
  async function stoppedBy(
    error: unknown,
  ): Promise<{ kind: 'not_now' } | { kind: 'failed' | 'blocked'; code: string; format?: true }> {
    if (error instanceof Stop) {
      return error.kind === 'not_now'
        ? { kind: 'not_now' }
        : { kind: 'blocked', code: error.code ?? 'blocked' };
    }
    // The board, or its robots.txt, now leads to a host we never read. A rule of ours, so no
    // fault of the adapter's; but the board cannot be read any more, and a visit that only
    // skipped it would ask again at every wave and leave its jobs open for ever. As a board
    // that refuses us: tried weekly, its jobs closed after 30 days, and monthly from then.
    if (error instanceof NeverReadError || error instanceof RefusedHostError) {
      return { kind: 'blocked', code: 'never_read' };
    }
    if (error instanceof FeedFormatError) {
      return { kind: 'failed', code: 'unreadable_feed', format: true };
    }
    // #391: robots.txt disallows every sitemap of the board, or every job page.
    if (error instanceof BlockedByRobotsError)
      return { kind: 'blocked', code: 'blocked_by_robots' };
    if (error instanceof ForeignHostError) {
      // A board row that points its adapter at a host it does not declare: a bug in the row.
      deps.log('error', 'A catalog board asked for a host its adapter may not call', {
        boardKey,
        detail: error.message,
      });
      return { kind: 'failed', code: 'invalid_url' };
    }
    if (error instanceof BadRowError) {
      deps.log('error', 'A catalog board’s row does not fit its adapter', {
        boardKey,
        detail: error.message,
      });
      return { kind: 'failed', code: 'invalid_board' };
    }
    if (error instanceof FetchError) {
      const http = error.http;
      // Any answer of the lane's host, a refusal or a body we cannot use too, says it is there.
      if ((http?.host ?? error.answeredBy) === host) await hostAnswered();
      // A challenge page refuses us, whatever status it comes with.
      if (http?.challenge) return { kind: 'blocked', code: 'blocked' };
      if (http?.status === 429 || http?.status === 503) {
        // The lane's own host only (see `allows`).
        if (http.host === host) await backOff(http.retryAfter);
        return { kind: 'not_now' };
      }
      // A page that takes too long is tried again, never counted as failed (the maintainer's
      // decision, 2026-12-08). One slow board says nothing of its host, so the first timeout
      // is only marked on the lane; when the visit before timed out too, the host is busy as
      // one that answers 429, and the lane waits, where every board waiting in it would
      // otherwise run into the same timeout in its turn.
      if (error.code === 'timeout') {
        if (error.host === host) {
          if (timedOut) await backOff(null);
          await deps.visits.noteTimeout(host, deps.now());
        }
        return { kind: 'not_now' };
      }
      if (error.code === 'blocked' || error.code === 'blocked_by_robots') {
        return { kind: 'blocked', code: error.code };
      }
      return { kind: 'failed', code: error.code };
    }
    throw error;
  }
}

/** #380: counts one more unclassified job of this title, within the run's cap. */
function noteUnclassified(report: VisitReport, title: string) {
  const key = reportTitle(title);
  if (key === '') return;
  const titles = report.unclassifiedTitles;
  const count = titles.get(key);
  if (count !== undefined) titles.set(key, count + 1);
  else if (titles.size < UNCLASSIFIED_TITLES.perRun) titles.set(key, 1);
}

/**
 * #380: a feed whose list carries the jobs' text (any adapter that `supports.descriptionInList`:
 * today Lever, Ashby, Gem, Teamtailor, Pinpoint and Zoho Recruit, and the unregistered Personio
 * and Keka): an "unchanged" answer there would leave what an older classifier read from the text
 * as it read it, so its validator is trusted only with the readers' version it was saved by. Not
 * the sitemap adapter's: its validator carries its own mark and its place in the round of pages
 * it reads again (without it the round never moves on), so it is sent as it is, and those re-reads
 * correct its jobs in turn (it is forgotten only for a job the readers threw on that the catalog
 * does not hold open).
 */
export function carriesText(adapter: Pick<SourceAdapter, 'family' | 'supports'>): boolean {
  return adapter.family !== 'sitemap' && adapter.supports.descriptionInList;
}

/**
 * #380: a text list's validator as stored: `r<readers' version>|<the adapter's validator>`. Saved
 * only by a visit that read the whole list with one readers' version from its first run to its
 * last, threw on no job and left no classifier rewrite over its cap.
 */
export function textValidator(validator: string, version: number): string {
  return `r${version}|${validator}`;
}

/**
 * #380: the adapter's validator inside a stored one, only if it names these readers' version.
 * Anything else (one stored before #380 or by an older build, unprefixed; another version) is
 * not trusted: no validator is sent, and the list is read whole. Split at the first `|`, so the
 * adapter's own may hold one. The text lists' are `list:<hash>`, which never starts with
 * `r<digits>|`, so an older build's value cannot pass for a prefixed one.
 */
export function trustedValidator(stored: string | undefined, version: number): string | undefined {
  const match = stored === undefined ? null : /^r(\d+)\|/.exec(stored);
  if (match === null || Number(match[1]) !== version) return undefined;
  return (stored as string).slice(match[0].length);
}

/**
 * #380: a sitemap board's validator with its mark put back to the previous one's
 * (`forgetSitemapMark`), or none when it is not the adapter's.
 */
function sitemapForgotten(validator: string, previous: string | undefined): { validator?: string } {
  const kept = forgetSitemapMark(validator, previous);
  return kept !== undefined ? { validator: kept } : {};
}

/** #380: the classifier threw on most of the visit's jobs: it is skipped, nobody blamed. */
class ReadersFailedError extends Error {}

/** The visit's one time: the saved place's, else when it was taken, else this run's start. */
function visitTime(placed: string | undefined, startedAt: string | undefined, started: number) {
  for (const iso of [placed, startedAt]) {
    const time = iso === undefined ? Number.NaN : Date.parse(iso);
    if (!Number.isNaN(time)) return new Date(time);
  }
  return new Date(started);
}

/** What the rules read of a board. */
function visited(board: CatalogBoard) {
  return {
    status: board.status,
    failures: board.failures,
    ...(board.homeCountry !== undefined ? { homeCountry: board.homeCountry } : {}),
    ...(board.lastChangeAt !== undefined ? { lastChangeAt: board.lastChangeAt } : {}),
    ...(board.seededChangeAt !== undefined ? { seededChangeAt: board.seededChangeAt } : {}),
    nextVisitAt: board.nextVisitAt,
    open: board.counts.open,
    tier: board.tier,
    ...(board.lastVisitAt !== undefined ? { lastVisitAt: board.lastVisitAt } : {}),
    pendingClose: board.pendingClose !== undefined,
    ...(board.failingSince !== undefined ? { failingSince: board.failingSince } : {}),
    ...(board.failingFrom !== undefined ? { failingFrom: board.failingFrom } : {}),
    ...(board.notNows !== undefined ? { notNows: board.notNows } : {}),
  };
}
