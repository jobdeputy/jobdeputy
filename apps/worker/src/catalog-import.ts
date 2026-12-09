import {
  type BoardCandidate,
  type BoardCheck,
  type CheckVerdict,
  type FirstTier,
  rankBoards,
} from '@jobdeputy/catalog';
import { type CatalogBoardRepository, isBoardKey } from '@jobdeputy/db';
import { type CostMode, isCatalogLane } from '@jobdeputy/shared';
import type { CheckOutcome } from './catalog-check.js';

/**
 * #387 (docs/runbooks/catalog.md, "A stage's boards"): the maintainer's board import. It checks
 * the list's boards (each read once, `checkBoard`), keeps each result in a local file as it
 * comes, and adds the boards that passed, largest and most active first, up to the stage's
 * number. A dry run (the default) adds nothing and says what it would add.
 */

/** One check, as kept in the results file (one JSON object a line). */
export interface CheckRecord {
  boardKey: string;
  checkedAt: string;
  check: BoardCheck;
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
  now: () => Date;
  log: (line: string) => void;
}

export interface ImportReport {
  candidates: number;
  /** Candidates whose key or lane the board table would refuse: never checked. */
  invalid: number;
  /** Checked in this run, and taken from the results file. */
  checked: number;
  reused: number;
  /** Not checked in this run: the host asked us to wait, or its adapter tripped. */
  unchecked: number;
  verdicts: Record<CheckVerdict, number>;
  /** Per platform: boards judged, and how many passed. */
  byAdapter: Record<string, { judged: number; passed: number }>;
  requests: number;
  /** Boards that would join (dry run) or joined; already there; refused at `maxBoards`. */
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
  const { verdict, code, size, newestPostedAt, homeCountry, tier } = value as Record<
    string,
    unknown
  >;
  if (typeof verdict !== 'string' || !VERDICTS.includes(verdict)) return undefined;
  const check: BoardCheck = { verdict: verdict as BoardCheck['verdict'] };
  if (typeof code === 'string' && /^[a-z0-9_]{1,40}$/.test(code)) check.code = code;
  if (Number.isSafeInteger(size) && (size as number) >= 0) check.size = size as number;
  if (typeof newestPostedAt === 'string' && ISO.test(newestPostedAt)) {
    check.newestPostedAt = newestPostedAt;
  }
  if (typeof homeCountry === 'string' && /^[A-Z]{2}$/.test(homeCountry)) {
    check.homeCountry = homeCountry;
  }
  if (typeof tier === 'string' && TIERS.includes(tier)) check.tier = tier as FirstTier;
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
    const { boardKey, checkedAt } = record ?? {};
    if (
      typeof boardKey === 'string' &&
      typeof checkedAt === 'string' &&
      ISO.test(checkedAt) &&
      check
    ) {
      records.push({ boardKey, checkedAt, check });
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
  const valid = all.filter((c) => isBoardKey(c.boardKey) && isCatalogLane(c.lane));
  const candidates = options.sample !== undefined ? sampled(valid, options.sample) : valid;
  const report: ImportReport = {
    candidates: candidates.length,
    invalid: all.length - valid.length,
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
  const toCheck: BoardCandidate[] = [];
  for (const candidate of candidates) {
    const kept = results.get(candidate.boardKey);
    if (kept !== undefined) {
      report.reused += 1;
      count(candidate, kept.check);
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
  const target = options.limit ?? passed.length;
  // Boards of the list the catalog holds (or, in a dry run, would hold) so far.
  let held = 0;
  if (options.write) {
    for (const board of passed) {
      if (held >= target) break;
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
      held += 1;
    }
    return report;
  }
  // A dry run reads each board, and the count once, and writes nothing. It plans the whole
  // stage, and says how many of its boards the cap would refuse.
  let room = deps.maxBoards - (await deps.boards.boardCount());
  for (const board of passed) {
    if (held >= target) break;
    held += 1;
    if ((await deps.boards.getBoard(board.boardKey)) !== undefined) {
      report.exists += 1;
      continue;
    }
    report.planned.push(board.boardKey);
    if (room-- > 0) report.added += 1;
    else report.full += 1;
  }
  return report;
}

/** The board as it joins: `new` until its first visit, with what the check found. */
export function newBoard(candidate: BoardCandidate, check: BoardCheck, now: Date) {
  // A posting dated ahead of our clock (a feed's time zone) changed the board now, not later.
  const newest = check.newestPostedAt;
  const lastChangeAt =
    newest !== undefined && Date.parse(newest) > now.getTime() ? now.toISOString() : newest;
  return {
    boardKey: candidate.boardKey,
    adapter: candidate.adapter,
    ref: candidate.ref as unknown as Record<string, unknown>,
    lane: candidate.lane,
    discoveredBy: 'list' as const,
    ...(candidate.name !== undefined ? { name: candidate.name } : {}),
    ...(check.homeCountry !== undefined ? { homeCountry: check.homeCountry } : {}),
    ...(check.tier !== undefined ? { tier: check.tier as FirstTier } : {}),
    ...(lastChangeAt !== undefined ? { lastChangeAt } : {}),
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
