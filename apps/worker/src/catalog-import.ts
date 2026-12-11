import { type FileHandle, open, rm } from 'node:fs/promises';
import {
  type BoardCandidate,
  type BoardCheck,
  boardName,
  type CheckVerdict,
  type FirstTier,
  rankBoards,
} from '@jobdeputy/catalog';
import { type CatalogBoardRepository, isBoardKey, isUtcTime, type NewBoard } from '@jobdeputy/db';
import { type CostMode, isCatalogLane, TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import type { CheckOutcome } from './catalog-check.js';

/**
 * #387 (docs/runbooks/catalog.md, "A stage's boards"): the maintainer's board import. It checks
 * the list's boards that the catalog does not hold yet (each read once, `checkBoard`), keeps
 * each result in a local file as it comes, and adds the boards that passed, largest and most
 * active first, up to the stage's number. A dry run (the default) adds no board and says what
 * it would add; its checks still write the stack's `LANE#` and `ROBOTS#` items, as visits do.
 */

/** One check, as kept in the results file (one JSON object a line). */
export interface CheckRecord {
  boardKey: string;
  checkedAt: string;
  check: BoardCheck;
  /** Requests the check sent: a `pass` read the board, so it sent at least one. */
  requests: number;
}

export interface ImportOptions {
  /** How many of the list's boards the catalog should hold after the run; none: every one. */
  limit?: number;
  /** Check only this many boards of each platform, spread over its list (a dry run's sample). */
  sample?: number;
  /** Add the boards. Without it nothing is written to the board table. */
  write: boolean;
  /** A kept result older than this is checked again. */
  recheckAfterMs: number;
  /** Hosts checked at once; one request at a time to each. */
  hostsAtOnce: number;
}

export interface ImportDeps {
  check: (candidate: BoardCandidate) => Promise<CheckOutcome>;
  /** The results file: every record it holds, and one more at the end. */
  results: { read: () => Promise<CheckRecord[]>; append: (record: CheckRecord) => Promise<void> };
  boards: Pick<CatalogBoardRepository, 'addBoard' | 'getBoard' | 'boardCount'>;
  /** The catalog's largest number of boards (the `maxBoards` switch). */
  maxBoards: number;
  /** Read before every check: `paused` stops the run (the results so far are kept). */
  costMode: () => Promise<CostMode>;
  /** The adapter switched itself off (`ADAPTER#<id>`): its boards are not checked. */
  tripped: (adapter: string) => Promise<boolean>;
  /** The adapter's switch is on: a board of an adapter switched off is read by no path. */
  adapterOn: (adapter: string) => boolean;
  now: () => Date;
  log: (line: string) => void;
}

export interface ImportReport {
  candidates: number;
  /** Candidates whose key or lane the board table would refuse: never checked. */
  invalid: number;
  /**
   * Boards the catalog holds already, whatever their status (an opted-out or paused board too):
   * never checked, and counted towards `--limit`.
   */
  held: number;
  /** Checked in this run, and taken from the results file. */
  checked: number;
  reused: number;
  /** Not checked in this run: the host asked us to wait, or its adapter is off or tripped. */
  unchecked: number;
  verdicts: Record<CheckVerdict, number>;
  /** Per platform: boards judged, and how many passed. */
  byAdapter: Record<string, { judged: number; passed: number }>;
  requests: number;
  /** Boards that would join (dry run) or joined; added meanwhile by another path; refused at
   * `maxBoards`. */
  added: number;
  exists: number;
  full: number;
  /** A dry run: what it would add, in order. */
  planned: string[];
}

const VERDICTS: readonly string[] = ['pass', 'empty', 'demo', 'failed', 'blocked', 'not_now'];
const TIERS: readonly string[] = ['hot', 'daily', 'quiet'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/** A kept check as this tool writes it; anything else in the file is not trusted. */
function asCheck(value: unknown): BoardCheck | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { verdict, code, size, newestPostedAt, homeCountry, tier, name } = value as Record<
    string,
    unknown
  >;
  if (typeof verdict !== 'string' || !VERDICTS.includes(verdict)) return undefined;
  const check: BoardCheck = { verdict: verdict as BoardCheck['verdict'] };
  if (typeof code === 'string' && /^[a-z0-9_]{1,40}$/.test(code)) check.code = code;
  if (Number.isSafeInteger(size) && (size as number) >= 0) check.size = size as number;
  // A time that exists (not 31 February): the board table refuses any other.
  if (typeof newestPostedAt === 'string' && isUtcTime(newestPostedAt)) {
    check.newestPostedAt = newestPostedAt;
  }
  if (typeof homeCountry === 'string' && /^[A-Z]{2}$/.test(homeCountry)) {
    check.homeCountry = homeCountry;
  }
  if (typeof tier === 'string' && TIERS.includes(tier)) check.tier = tier as FirstTier;
  // Cleaned again: the file may have been edited.
  const kept = boardName(name);
  if (kept !== undefined) check.name = kept;
  return check;
}

/**
 * The results file: one record a line. A line that is not one (a run cut off mid-line, an edit
 * by hand) is skipped, and only the fields this tool writes are read back, each checked.
 */
export function parseResults(text: string): CheckRecord[] {
  const records: CheckRecord[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let record: Partial<Record<keyof CheckRecord, unknown>>;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const check = asCheck(record?.check);
    const { boardKey, checkedAt, requests } = record ?? {};
    if (
      typeof boardKey === 'string' &&
      typeof checkedAt === 'string' &&
      ISO.test(checkedAt) &&
      Number.isSafeInteger(requests) &&
      (requests as number) >= 0 &&
      check &&
      // A pass that sent no request read nothing: not this tool's.
      !(check.verdict === 'pass' && (requests as number) < 1)
    ) {
      records.push({ boardKey, checkedAt, check, requests: requests as number });
    }
  }
  return records;
}

/** 0018's number of hosts visited at once. */
export const HOSTS_AT_ONCE = 3;
/** A result is reused for this long. */
export const RECHECK_AFTER_MS = 14 * 24 * 3_600_000;

/** The import is stopped by a setting, not a fault. */
export class ImportRefused extends Error {
  override name = 'ImportRefused';
}

/**
 * #452: the most this machine's clock may be off AWS's before the import refuses to run. Each
 * request's slot is a time on the lane that the stack's visits (on AWS's clock) also read, so a
 * clock off by more than a lane's gap would let a check and a visit come closer than the gap.
 */
export const CLOCK_SKEW_LIMIT_MS = 2_000;
/** #452: how many AWS answers the clock is checked against, after one that warms the client. */
export const CLOCK_SAMPLES = 3;

/** #452: one AWS answer: when the request went and came back (this machine's clock), and its `Date`. */
export interface ClockSample {
  /** Just before the request went (after credentials, DNS and TLS). */
  sentAt: number;
  /** When the answer came back. */
  receivedAt: number;
  /** The answer's `Date` header: whole seconds. */
  serverDate: string;
}

/** #452: what one answer proves about how far this clock is ahead of AWS's (behind when negative). */
export interface ClockBounds {
  /** The skew is at least this. */
  lowMs: number;
  /** The skew is at most this. */
  highMs: number;
  /** The answer's round trip. */
  rttMs: number;
}

/**
 * #452: the skews one answer allows. AWS stamped it between `sentAt` and `receivedAt` (this
 * clock), at a time within the `Date` header's second, so the skew lies within
 * `[sentAt − (date + 1 s), receivedAt − date]`: the midpoint ± (half the round trip + half a
 * second), with no guess about where in the second or the round trip it fell. Undefined when
 * the header is not a date.
 */
export function clockSkewBounds(sample: ClockSample): ClockBounds | undefined {
  const date = Date.parse(sample.serverDate);
  const rttMs = sample.receivedAt - sample.sentAt;
  if (!Number.isFinite(date) || !Number.isFinite(rttMs) || rttMs < 0) return undefined;
  return { lowMs: sample.sentAt - (date + 1_000), highMs: sample.receivedAt - date, rttMs };
}

/** #452: the clock's limit for a run: 2 s, or the shortest lane gap it uses when shorter. */
export function clockLimitMs(gapsMs: readonly number[]): number {
  return Math.min(CLOCK_SKEW_LIMIT_MS, ...gapsMs.filter((gap) => Number.isFinite(gap) && gap > 0));
}

/**
 * #452: checks this machine's clock against AWS's and refuses to run when it is surely more than
 * `limitMs` off. The first answer only warms the client (credentials, connection) and is thrown
 * away; of the next `CLOCK_SAMPLES`, the one with the shortest round trip is used, and the run is
 * refused only when every skew it allows is past the limit, so neither the `Date` header's
 * rounding nor a slow answer can refuse a correct clock. Returns that answer's bounds. Once, at
 * the start: a long run can drift after it, so the machine keeps NTP on (docs/runbooks/catalog.md).
 */
export async function checkClock(
  sample: () => Promise<ClockSample>,
  limitMs: number,
): Promise<ClockBounds> {
  await sample();
  let best: ClockBounds | undefined;
  for (let i = 0; i < CLOCK_SAMPLES; i++) {
    const bounds = clockSkewBounds(await sample());
    if (bounds && (!best || bounds.rttMs < best.rttMs)) best = bounds;
  }
  if (!best) {
    throw new ImportRefused('AWS sent no usable Date header: the clock cannot be checked.');
  }
  const ahead = best.lowMs > limitMs;
  if (ahead || best.highMs < -limitMs) {
    const seconds = (ms: number) => (Math.abs(ms) / 1000).toFixed(1);
    const [near, far] = ahead ? [best.lowMs, best.highMs] : [best.highMs, best.lowMs];
    throw new ImportRefused(
      `This machine's clock is ${ahead ? 'ahead of' : 'behind'} AWS's by ${seconds(near)} to ` +
        `${seconds(far)} s, more than the ${seconds(limitMs)} s the lanes allow: the gap between this ` +
        "import's requests and the stack's visits to one host would not hold. Set the clock " +
        '(turn on network time, NTP) and run again.',
    );
  }
  return best;
}

/** A prod stack: `prod` is one of its name's dash-separated parts (`jobdeputy-prod-iad`, `jobdeputy-prod`). */
export function isProdStack(stack: string): boolean {
  return stack.toLowerCase().split('-').includes('prod');
}

/** Adding boards to prod is never a slip of the stack's name: it needs `--write-prod` too. */
export function refuseProdWrite(stack: string, write: boolean, writeProd: boolean): void {
  if (isProdStack(stack) && write && !writeProd) {
    throw new ImportRefused(
      `${stack} is a prod stack: adding its boards needs --write-prod as well as --write.`,
    );
  }
}

/**
 * A lock file (`<results>.lock`), made only if it is not there: two runs with one results file
 * cannot go at once. A run that was killed leaves it; the message says to delete it.
 */
export async function takeLock(path: string): Promise<{ release: () => Promise<void> }> {
  let handle: FileHandle;
  try {
    handle = await open(path, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new ImportRefused(
      `${path} is there: another import is running with these results. If none is (a run that ` +
        'was killed), delete the file and run again.',
    );
  }
  try {
    await handle.writeFile(`${process.pid} ${new Date().toISOString()}\n`);
  } finally {
    await handle.close();
  }
  return { release: () => rm(path, { force: true }) };
}

/** `count` boards spread over the list: the first, and then every `length / count`-th. */
export function spread<T>(items: readonly T[], count: number): T[] {
  if (count >= items.length) return [...items];
  return Array.from(
    { length: count },
    (_, i) => items[Math.floor((i * items.length) / count)] as T,
  );
}

/** A sample of each platform's boards, in the list's order. */
export function sampled(candidates: readonly BoardCandidate[], perAdapter: number) {
  const byAdapter = new Map<string, BoardCandidate[]>();
  for (const candidate of candidates) {
    const list = byAdapter.get(candidate.adapter) ?? [];
    list.push(candidate);
    byAdapter.set(candidate.adapter, list);
  }
  const kept = new Set([...byAdapter.values()].flatMap((list) => spread(list, perAdapter)));
  return candidates.filter((candidate) => kept.has(candidate));
}

/** The newest kept result of each board, when it still counts. */
function freshResults(records: readonly CheckRecord[], now: Date, maxAgeMs: number) {
  const fresh = new Map<string, CheckRecord>();
  for (const record of records) {
    const at = Date.parse(record.checkedAt);
    // "Not now" judged nothing: such a board is checked again by the next run.
    if (Number.isNaN(at) || now.getTime() - at > maxAgeMs || record.check.verdict === 'not_now') {
      continue;
    }
    const known = fresh.get(record.boardKey);
    if (known === undefined || Date.parse(known.checkedAt) < at) fresh.set(record.boardKey, record);
  }
  return fresh;
}

/** Runs `work` on each lane's boards, one board at a time in a lane, `atOnce` lanes at a time. */
async function byLane<T extends { lane: string }>(
  items: readonly T[],
  atOnce: number,
  work: (lane: T[]) => Promise<void>,
): Promise<void> {
  const lanes = new Map<string, T[]>();
  for (const item of items) {
    const lane = lanes.get(item.lane) ?? [];
    lane.push(item);
    lanes.set(item.lane, lane);
  }
  const queue = [...lanes.values()];
  const runners = Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
    for (let lane = queue.shift(); lane !== undefined; lane = queue.shift()) await work(lane);
  });
  await Promise.all(runners);
}

export async function runImport(
  deps: ImportDeps,
  all: readonly BoardCandidate[],
  options: ImportOptions,
): Promise<ImportReport> {
  if ((await deps.costMode()) === 'paused') {
    throw new ImportRefused('The cost mode is paused: nothing is read (docs/runbooks/catalog.md).');
  }
  // A board the table would refuse (`addBoard`) is not worth a request.
  const valid = all.filter(
    (c) =>
      isBoardKey(c.boardKey) && !c.boardKey.startsWith(TEST_BOARD_PREFIX) && isCatalogLane(c.lane),
  );
  const listed = options.sample !== undefined ? sampled(valid, options.sample) : valid;
  // A board the catalog holds is never read by this tool, whatever its status: an opted-out,
  // paused, removed or blocked board is read by no path, and any other is the visits' own.
  const known = await held(deps.boards, listed);
  const candidates = listed.filter((candidate) => !known.has(candidate.boardKey));
  const report: ImportReport = {
    candidates: candidates.length,
    invalid: all.length - valid.length,
    held: known.size,
    checked: 0,
    reused: 0,
    unchecked: 0,
    verdicts: { pass: 0, empty: 0, demo: 0, failed: 0, blocked: 0, not_now: 0 },
    byAdapter: {},
    requests: 0,
    added: 0,
    exists: 0,
    full: 0,
    planned: [],
  };
  const results = freshResults(await deps.results.read(), deps.now(), options.recheckAfterMs);
  const judged = new Map<string, BoardCheck>();
  const count = (candidate: BoardCandidate, check: BoardCheck) => {
    judged.set(candidate.boardKey, check);
    report.verdicts[check.verdict] += 1;
    if (check.verdict === 'not_now') return;
    const platform = report.byAdapter[candidate.adapter] ?? { judged: 0, passed: 0 };
    report.byAdapter[candidate.adapter] = platform;
    platform.judged += 1;
    if (check.verdict === 'pass') platform.passed += 1;
  };

  const tripped = new Map<string, boolean>();
  const switchedOff = new Set<string>();
  const toCheck: BoardCandidate[] = [];
  for (const candidate of candidates) {
    const kept = results.get(candidate.boardKey);
    if (kept !== undefined) {
      report.reused += 1;
      count(candidate, kept.check);
      continue;
    }
    if (!deps.adapterOn(candidate.adapter)) {
      switchedOff.add(candidate.adapter);
      report.unchecked += 1;
      continue;
    }
    if (!tripped.has(candidate.adapter)) {
      tripped.set(candidate.adapter, await deps.tripped(candidate.adapter));
    }
    if (tripped.get(candidate.adapter)) {
      report.unchecked += 1;
      continue;
    }
    toCheck.push(candidate);
  }
  for (const adapter of switchedOff) {
    deps.log(`The ${adapter} adapter is switched off: its boards are not checked.`);
  }
  for (const [adapter, off] of tripped) {
    if (off) deps.log(`The ${adapter} adapter switched itself off: its boards are not checked.`);
  }

  let paused = false;
  await byLane(toCheck, options.hostsAtOnce, async (lane) => {
    for (const [i, candidate] of lane.entries()) {
      // The cost mode set to `paused` while the run goes on stops it, as it stops visits.
      if (paused || (await deps.costMode()) === 'paused') {
        paused = true;
        report.unchecked += lane.length - i;
        return;
      }
      const outcome = await deps.check(candidate);
      report.requests += outcome.requests;
      report.checked += 1;
      count(candidate, outcome.check);
      await deps.results.append({
        boardKey: candidate.boardKey,
        checkedAt: deps.now().toISOString(),
        check: outcome.check,
        requests: outcome.requests,
      });
      deps.log(describe(candidate, outcome.check));
      if (outcome.stopLane) {
        // The host asked us to wait: the rest of its lane waits for the next run.
        const left = lane.length - i - 1;
        report.unchecked += left;
        if (left > 0)
          deps.log(`${candidate.lane} asked us to wait: ${left} boards left for the next run.`);
        return;
      }
    }
  });

  if (paused) {
    throw new ImportRefused(
      'The cost mode was set to paused: the run stopped. The checks so far are kept in the results file.',
    );
  }

  // The boards that passed, largest and most active first, up to the stage's number.
  const passed = rankBoards(
    candidates.flatMap((candidate) => {
      const check = judged.get(candidate.boardKey);
      return check?.verdict === 'pass' ? [{ ...candidate, check }] : [];
    }),
    deps.now(),
  );
  // The list's boards the catalog holds (or, in a dry run, would hold) so far: those it held
  // before the run count towards the stage's number too.
  const target = options.limit ?? Number.POSITIVE_INFINITY;
  let holding = report.held;
  if (options.write) {
    for (const board of passed) {
      if (holding >= target) break;
      const outcome = await deps.boards.addBoard(
        newBoard(board, board.check, deps.now()),
        deps.maxBoards,
      );
      report[outcome] += 1;
      if (outcome === 'full') {
        deps.log(
          `The catalog holds its largest number of boards (maxBoards ${deps.maxBoards}): nothing more is added.`,
        );
        break;
      }
      holding += 1;
    }
    return report;
  }
  // A dry run reads the count once and adds nothing. It plans the whole stage, and says how
  // many of its boards the cap would refuse.
  let room = deps.maxBoards - (await deps.boards.boardCount());
  for (const board of passed) {
    if (holding >= target) break;
    holding += 1;
    report.planned.push(board.boardKey);
    if (room-- > 0) report.added += 1;
    else report.full += 1;
  }
  return report;
}

/** How many boards are looked up at once. */
const LOOKUPS_AT_ONCE = 20;

/** The candidates the board table holds already, whatever their status. */
async function held(
  boards: Pick<CatalogBoardRepository, 'getBoard'>,
  candidates: readonly BoardCandidate[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < candidates.length; i += LOOKUPS_AT_ONCE) {
    const batch = candidates.slice(i, i + LOOKUPS_AT_ONCE);
    const rows = await Promise.all(batch.map((c) => boards.getBoard(c.boardKey)));
    rows.forEach((row, j) => {
      if (row !== undefined) found.add((batch[j] as BoardCandidate).boardKey);
    });
  }
  return found;
}

/**
 * The board as it joins: `new` until its first visit, with what the check found. Its name is
 * the one its own feed gives (none: its jobs' company names, else its key, are shown), and the
 * newest posting the check saw is its seed (`seededChangeAt`), from which the board table sets
 * its first tier.
 */
export function newBoard(candidate: BoardCandidate, check: BoardCheck, now: Date): NewBoard {
  // A posting dated ahead of our clock (a feed's time zone) changed the board now, not later.
  const newest = check.newestPostedAt;
  const seed =
    newest !== undefined && Date.parse(newest) > now.getTime() ? now.toISOString() : newest;
  return {
    boardKey: candidate.boardKey,
    adapter: candidate.adapter,
    ref: candidate.ref as unknown as Record<string, unknown>,
    lane: candidate.lane,
    discoveredBy: 'list',
    ...(check.name !== undefined ? { name: check.name } : {}),
    ...(check.homeCountry !== undefined ? { homeCountry: check.homeCountry } : {}),
    ...(seed !== undefined
      ? { seededChangeAt: seed }
      : check.tier !== undefined
        ? { tier: check.tier }
        : {}),
  };
}

function describe(candidate: BoardCandidate, check: BoardCheck): string {
  const parts: string[] = [check.verdict.padEnd(7), candidate.boardKey];
  if (check.code !== undefined) parts.push(check.code);
  if (check.size !== undefined) parts.push(`${check.size} jobs`);
  if (check.homeCountry !== undefined) parts.push(check.homeCountry);
  if (check.tier !== undefined) parts.push(check.tier);
  return parts.join('  ');
}
