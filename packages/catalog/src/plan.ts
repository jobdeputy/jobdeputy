import {
  CATALOG_ADAPTER_IDS,
  CATALOG_BOARD_STATUSES,
  CATALOG_PIPED_DISCOVERED_BY,
  type CatalogSwitches,
  type CostMode,
  isCatalogLane,
  tierByChange,
} from '@jobdeputy/shared';
import { launchKey, visitBlockedBy } from './visit-gate.js';

/**
 * #371 (docs/flows/catalog.md, "Requesting a visit", "Planner" and "When"): which boards the
 * planner queues (twice an hour), and when a board is next due. Pure: the planner Lambda reads the table
 * and writes the visits; the visit worker (#372) writes the next time and tier after a visit.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** A visit `queued` or `running` this long is lost, and the planner may queue the board again. */
export const LOST_VISIT_MS = 48 * HOUR_MS;
/** Description requests queue a `details` visit at most this often. */
export const DETAILS_EVERY_MS = DAY_MS;
/** #974: boards one pass queues for a launch: many share a host, and their scheduled visits wait there too. */
export const LAUNCH_VISITS_PER_PASS = 25;
/** An opted-out board's closing visit is queued at most this often. */
export const CLOSE_EVERY_MS = DAY_MS;

/** What the planner reads of a board. */
export interface PlannerBoard {
  adapter: string;
  lane: string;
  /** How the board was discovered: the visit Pipe passes only some (`CATALOG_PIPED_DISCOVERED_BY`). */
  discoveredBy: string;
  status: string;
  visit: {
    state: 'idle' | 'queued' | 'running';
    seq: number;
    queuedAt?: string;
    /** When the worker took it (#372): a running visit is timed from here. */
    startedAt?: string;
  };
  nextVisitAt: string;
  counts: { open: number };
  detailsRequested?: readonly string[];
  detailsQueuedAt?: string;
  /** #974: the launch (`launchKey`) its stored jobs were last marked for. */
  launchedFor?: string;
  /** When a closing visit was last queued for an opted-out board: at most one a day. */
  closeQueuedAt?: string;
}

export interface PlanContext {
  switches: CatalogSwitches;
  costMode: CostMode;
  /** Adapters whose `ADAPTER#<id>` item says they switched themselves off. */
  tripped: ReadonlySet<string>;
  now: Date;
  /** The dev test route's own pass: its boards (`discoveredBy: test`) are queued too. */
  testBoards?: boolean;
}

/** Why a visit is queued. */
export type QueuedReason = 'schedule' | 'details' | 'close';

export interface PlannedVisit {
  /**
   * The visit to queue, or `release`: a lost visit that cannot be queued again now (a board that
   * may no longer be visited, is blocked by a switch or the never-read list, or is not due) goes
   * back to `idle`, so the board is never held waiting for good (the API and a `removed` board's
   * revival need `idle`).
   */
  reason: QueuedReason | 'release';
  /** The board's visit was `queued` or `running` for over 48 hours: it is taken back. */
  lost: boolean;
  /** #974: a `details` visit for a launch, not for a job a person asked for. */
  launch?: true;
}

/** Statuses whose boards the planner visits on their schedule. */
const SCHEDULED = new Set(['new', 'ok', 'failing', 'blocked']);
/** Statuses whose waiting description requests may queue a `details` visit. */
const DETAILS = new Set(['new', 'ok']);

const VISIT_STATES = new Set(['idle', 'queued', 'running']);

/** A lane is a lowercase host of at most 128 characters: SQS's limit for a message group. */
export const isLane: (lane: unknown) => boolean = isCatalogLane;

const STATUSES: ReadonlySet<string> = new Set(CATALOG_BOARD_STATUSES);
const PIPED: ReadonlySet<string> = new Set(CATALOG_PIPED_DISCOVERED_BY);
const ADAPTER_IDS: ReadonlySet<string> = new Set(CATALOG_ADAPTER_IDS);

const before = (iso: string | undefined, at: number) => {
  const t = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isNaN(t) ? undefined : t <= at;
};

/**
 * The visit the planner queues for this board now, or undefined. A board that is waiting is
 * never queued again, however long its lane; only a visit lost for 48 hours is taken back. An
 * opted-out board with open jobs gets its one closing visit (no request) even when the catalog
 * is off or the cost mode is `paused`; every other visit obeys the switches, the cost mode, the
 * adapter's switch and trip, and the never-read list.
 */
export function plannedVisit(board: PlannerBoard, ctx: PlanContext): PlannedVisit | undefined {
  // A visit the writes cannot condition on (no state or `seq`) is reported, never written.
  const visit = board.visit as Partial<PlannerBoard['visit']> | undefined;
  if (!visit || !VISIT_STATES.has(String(visit.state)) || !Number.isInteger(visit.seq)) {
    throw new RangeError('Not a visit');
  }
  const now = ctx.now.getTime();
  let lost = false;
  if (board.visit.state !== 'idle') {
    // A queued visit is timed from when it was queued, a running one from when it started (so
    // one that waited long in its lane is not taken back as soon as it runs). No time at all
    // would hold the board forever: it counts as lost.
    const since =
      board.visit.state === 'running'
        ? (board.visit.startedAt ?? board.visit.queuedAt)
        : board.visit.queuedAt;
    lost = before(since, now - LOST_VISIT_MS) ?? true;
    if (!lost) return undefined;
  }
  const release = lost ? ({ reason: 'release', lost } as const) : undefined;
  // A status no board may have (missing, misspelt) is reported: it would otherwise look like a
  // board that is simply not visited.
  if (!STATUSES.has(board.status)) {
    throw new RangeError(`Not a status: ${String(board.status).slice(0, 40)}`);
  }
  // A board that may not be visited at all is never queued, whatever else its row holds: only
  // its lost visit is released.
  // The closing visit, at most once a day: one that left jobs open (a failure part-way, a count
  // that drifted) is not queued again on every run, which no switch would stop.
  const closing =
    board.status === 'opted_out' &&
    (board.counts?.open ?? 0) > 0 &&
    (before(board.closeQueuedAt, now - CLOSE_EVERY_MS) ?? true);
  if (!closing && !SCHEDULED.has(board.status)) return release;
  // The lane becomes the queue's message group: one SQS refuses would fail in the Pipe on every
  // try, so such a board is never queued; the pass counts and logs it. A release goes back to
  // `idle` and never reaches the Pipe, so a lost visit is released even so.
  if (!isLane(board.lane)) {
    if (release) return release;
    throw new RangeError(`Not a lane: ${String(board.lane).slice(0, 140)}`);
  }
  // Likewise an adapter that does not exist (missing, misspelt): it would otherwise read as one
  // that is merely switched off, and never be visited.
  if (!ADAPTER_IDS.has(board.adapter)) {
    if (release) return release;
    throw new RangeError(`Not an adapter: ${String(board.adapter).slice(0, 40)}`);
  }
  // Likewise a board the Pipe's filter would drop (no `discoveredBy`, or one it does not list):
  // queued, it would wait for a message that is never sent.
  const piped = PIPED.has(board.discoveredBy) || (ctx.testBoards && board.discoveredBy === 'test');
  if (!piped) {
    if (release) return release;
    throw new RangeError(
      `Not passed by the visit Pipe: ${String(board.discoveredBy).slice(0, 40)}`,
    );
  }
  // A lost visit that cannot be queued again now (the board may not be visited, is blocked, or
  // is not due) goes back to `idle`: a board is never held waiting for good.
  return queueable(board, ctx, now, lost) ?? release;
}

function queueable(
  board: PlannerBoard,
  ctx: PlanContext,
  now: number,
  lost: boolean,
): PlannedVisit | undefined {
  // Its one visit, whatever the switches say: the closing one.
  if (board.status === 'opted_out') return { reason: 'close', lost };
  const blocked = visitBlockedBy(
    ctx.switches,
    ctx.costMode,
    { id: board.adapter },
    board.lane,
    ctx.tripped.has(board.adapter),
  );
  if (blocked !== undefined) return undefined;
  // A time that cannot be read is due: the visit writes a good one.
  if (before(board.nextVisitAt, now) ?? true) return { reason: 'schedule', lost };
  if (
    !DETAILS.has(board.status) ||
    !(before(board.detailsQueuedAt, now - DETAILS_EVERY_MS) ?? true)
  )
    return undefined;
  if ((board.detailsRequested?.length ?? 0) > 0) return { reason: 'details', lost };
  // #974: its jobs from before the launch are marked as wanting their text by such a visit. One
  // that did not get to it (skipped, failed) is queued again the next day.
  const launch = launchKey(ctx.switches);
  if (launch !== undefined && board.launchedFor !== launch && (board.counts?.open ?? 0) > 0)
    return { reason: 'details', lost, launch: true };
  return undefined;
}

/**
 * The one time zone a country's visit times are read in (its country pack's, 0034). US Eastern
 * for the US and for a board whose country is not known, as 0018 reasoned.
 */
export const VISIT_TIME_ZONES: Readonly<Record<string, string>> = Object.freeze({
  US: 'America/New_York',
  GB: 'Europe/London',
  IN: 'Asia/Kolkata',
});
const DEFAULT_ZONE = 'America/New_York';

export function visitTimeZone(country: string | undefined): string {
  // As a seed list may write it: `gb`, or `UK` for `GB`.
  const upper = typeof country === 'string' ? country.trim().toUpperCase() : undefined;
  const code = upper === 'UK' ? 'GB' : upper;
  return code !== undefined && Object.hasOwn(VISIT_TIME_ZONES, code)
    ? (VISIT_TIME_ZONES[code] ?? DEFAULT_ZONE)
    : DEFAULT_ZONE;
}

const formats = new Map<string, Intl.DateTimeFormat>();
function localTime(at: Date, zone: string): { weekday: string; hour: number; minute: number } {
  let format = formats.get(zone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formats.set(zone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
  return {
    weekday: String(parts.weekday),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

const SLOT_MS = 15 * 60 * 1000;
const WEEKEND = new Set(['Sat', 'Sun']);

/**
 * The first wave at or after `from` (0018): about 3 PM and 2 AM on weekdays, 2 AM at weekends,
 * local time in the board's country (`night`: the 2 AM waves only). Waves fall on a quarter hour
 * in every zone we use. On the night a clock change skips 2 AM, the night wave is at 3 AM.
 */
export function nextWave(from: Date, country?: string, only?: 'night'): Date {
  const zone = visitTimeZone(country);
  let t = Math.ceil(from.getTime() / SLOT_MS) * SLOT_MS;
  // Eight days always hold a wave.
  for (const end = t + 8 * DAY_MS; t <= end; t += SLOT_MS) {
    const { weekday, hour, minute } = localTime(new Date(t), zone);
    if (minute !== 0) continue;
    const afternoon = only === undefined && hour === 15 && !WEEKEND.has(weekday);
    // The night a clock change skips 2 AM (spring forward in New York), the wave is at 3 AM, the
    // first minute after the gap: every day has a night wave.
    const night = hour === 2 || (hour === 3 && localTime(new Date(t - HOUR_MS), zone).hour === 1);
    if (night || afternoon) {
      return new Date(t);
    }
  }
  throw new Error(`No wave found in ${zone}`);
}

export type BoardTier = 'hot' | 'daily' | 'quiet' | 'failing';

/** Failed visits in a row that make a board `failing`. */
export const FAILING_AFTER = 7;

/**
 * How often a board is visited follows how often it changes (0034): `hot` changed in the last
 * 7 days, `daily` in the last 30, `quiet` otherwise (a board with no open jobs for 60 days has
 * not changed for 30 either), and `failing` after 7 failed visits in a row or while the site
 * refuses us.
 */
export function boardTier(
  board: { status: string; failures: number; lastChangeAt?: string },
  now: Date,
): BoardTier {
  if (board.status === 'blocked' || board.failures >= FAILING_AFTER) return 'failing';
  return tierByChange(board.lastChangeAt, now);
}

/**
 * When a board is next due after a visit that ended at `after`: the next wave (`hot`), the next
 * 2 AM wave (`daily`), the same wave a week later (`quiet`, `failing`), or a month later
 * (`monthly`: a blocked board whose jobs have closed). A `daily` board keeps to the 2 AM wave,
 * the one every day has: timed from its last visit it would leave the 3 PM wave at the first
 * weekend and skip that Saturday. The margins let a visit end hours after its wave and still
 * keep its slot.
 */
export function nextVisitAt(
  tier: BoardTier,
  after: Date,
  country?: string,
  options: { monthly?: boolean } = {},
): Date {
  const t = after.getTime();
  if (options.monthly) return nextWave(new Date(t + 30 * DAY_MS - 4 * HOUR_MS), country);
  switch (tier) {
    case 'hot':
      // Strictly after: a visit that ended exactly on a wave is not due again at once.
      return nextWave(new Date(t + 1), country);
    case 'daily':
      // At least an hour on, so a visit that ended just before a wave is not due again at once;
      // no more, so one that ended late in the evening still has the coming night's wave.
      return nextWave(new Date(t + HOUR_MS), country, 'night');
    default:
      return nextWave(new Date(t + 7 * DAY_MS - 4 * HOUR_MS), country);
  }
}

/** What one planner pass needs; the Lambda passes the table and SSM, a test passes its own. */
export interface PlanDeps<B extends PlannerBoard & { boardKey: string }> {
  switches: () => Promise<CatalogSwitches>;
  costMode: () => Promise<CostMode>;
  /** `unreadable`: keys of rows the scan could not take as boards (a key no board may have). */
  scan: () => Promise<{
    boards: B[];
    tripped: ReadonlySet<string>;
    unreadable?: readonly string[];
  }>;
  /** The conditional write; undefined when the board changed since the scan. */
  requestVisit: (
    boardKey: string,
    request: { reason: QueuedReason; seen: B['visit'] },
  ) => Promise<unknown>;
  /** Sets a lost visit back to `idle`; undefined when the board changed since the scan. */
  releaseVisit: (boardKey: string, seen: B['visit']) => Promise<unknown>;
  now: () => Date;
  /** Only the dev test route: its own boards (`discoveredBy: test`) are queued too. */
  testBoards?: boolean;
}

export interface PlanResult {
  boards: number;
  queued: Record<QueuedReason, number>;
  /** Of those queued, how many took back a lost visit (each one is logged). */
  lost: number;
  /** Lost visits set back to `idle` on boards that may no longer be visited (each one logged). */
  released: number;
  /** Changed between the scan and the write: left for the next run. */
  changed: number;
  /**
   * Board rows the rules cannot read (no `visit`, a lane SQS would refuse, a key no board may
   * have). Logged on every run;
   * they do not fail it, so one bad row never holds the alarm on and hides a real failure.
   */
  unreadable: number;
  /** Writes that failed: the run then fails. */
  failed: number;
}

const errorText = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/** Writes at the same time: the table is on demand, and a pass must end well within the hour. */
const WRITES_AT_ONCE = 10;

/**
 * One planner pass: every board the rules queue gets its conditional write. A board row that
 * cannot be read is counted and logged; a write that fails for another reason is counted, the
 * rest go on, and the pass then throws, so the run shows as failed (and alarms on the shared
 * stacks).
 */
export async function planVisits<B extends PlannerBoard & { boardKey: string }>(
  deps: PlanDeps<B>,
  log: (
    level: 'info' | 'error',
    message: string,
    detail: Record<string, unknown>,
  ) => void = () => {},
): Promise<PlanResult> {
  const [switches, costMode, { boards, tripped, unreadable = [] }] = await Promise.all([
    deps.switches(),
    deps.costMode(),
    deps.scan(),
  ]);
  const ctx: PlanContext = {
    switches,
    costMode,
    tripped,
    now: deps.now(),
    ...(deps.testBoards ? { testBoards: true } : {}),
  };
  const result: PlanResult = {
    boards: boards.length,
    queued: { schedule: 0, details: 0, close: 0 },
    lost: 0,
    released: 0,
    changed: 0,
    unreadable: unreadable.length,
    failed: 0,
  };
  for (const key of unreadable)
    log('error', 'Could not read a board', { boardKey: key.slice(0, 200) });
  // A row that cannot be read (a script wrote it wrong) is counted and logged; the rest go on.
  const due = boards.flatMap((board) => {
    try {
      const planned = plannedVisit(board, ctx);
      return planned ? [{ board, planned }] : [];
    } catch (error) {
      result.unreadable++;
      log('error', 'Could not read a board', { boardKey: board.boardKey, error: errorText(error) });
      return [];
    }
  });
  // #974: a launch's boards a few a pass. A lost visit left out is taken back by a later one.
  let launches = 0;
  const queue = due.filter(
    ({ planned }) => planned.launch !== true || ++launches <= LAUNCH_VISITS_PER_PASS,
  );
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const item = queue[next++];
      if (item === undefined) break;
      const { board, planned } = item;
      try {
        if (planned.reason === 'release') {
          if ((await deps.releaseVisit(board.boardKey, board.visit)) === undefined) {
            result.changed++;
          } else {
            result.released++;
            log('info', 'Released a lost visit', {
              boardKey: board.boardKey,
              status: board.status,
            });
          }
          continue;
        }
        const visit = await deps.requestVisit(board.boardKey, {
          reason: planned.reason,
          seen: board.visit,
        });
        if (visit === undefined) {
          result.changed++;
          continue;
        }
        result.queued[planned.reason]++;
        if (planned.lost) {
          result.lost++;
          log('info', 'Took back a lost visit', { boardKey: board.boardKey, visit: board.visit });
        }
      } catch (error) {
        result.failed++;
        const what = planned.reason === 'release' ? 'release a lost visit' : 'queue a visit';
        log('error', `Could not ${what}`, { boardKey: board.boardKey, error: errorText(error) });
      }
    }
  };
  await Promise.all(Array.from({ length: WRITES_AT_ONCE }, worker));
  if (result.failed > 0) {
    // The counts first: the run's summary is kept even though it fails.
    log('error', 'Planned catalog visits, with failures', { ...result });
    throw new Error(`Could not write ${result.failed} of ${queue.length} visits`);
  }
  return result;
}
