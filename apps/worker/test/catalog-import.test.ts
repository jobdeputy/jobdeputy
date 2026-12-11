import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { type BoardCandidate, type BoardCheck, readBoardList } from '@jobdeputy/catalog';
import { CatalogBoardRepository, CatalogRobotsCache, CatalogVisitStore } from '@jobdeputy/db';
import { describe, expect, it } from 'vitest';
import { type CheckDeps, type CheckOutcome, checkBoard } from '../src/catalog-check.js';
import {
  type CheckRecord,
  CLOCK_SAMPLES,
  CLOCK_SKEW_LIMIT_MS,
  type ClockSample,
  checkClock,
  clockLimitMs,
  clockSkewBounds,
  type ImportDeps,
  type ImportOptions,
  ImportRefused,
  newBoard,
  parseResults,
  refuseProdWrite,
  runImport,
  sampled,
  spread,
  takeLock,
} from '../src/catalog-import.js';

// Made-up boards on every platform; the checks are the test's own (`catalog-check.test.ts`
// covers a check's requests).
const NOW = new Date('2026-12-09T12:00:00.000Z');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const { candidates: BOARDS } = readBoardList(
  [
    'name,url',
    'Big,https://job-boards.greenhouse.io/big',
    'Small,https://job-boards.greenhouse.io/small',
    'Stale,https://job-boards.greenhouse.io/stale',
    'Empty,https://job-boards.greenhouse.io/empty',
    'Busy,https://jobs.lever.co/busy',
    'Slow,https://jobs.lever.co/slow',
    'Later,https://jobs.lever.co/later',
    'Corp,https://corp.wd5.myworkdayjobs.com/External',
  ].join('\n'),
);
const pass = (size: number, newest: string, over: Partial<BoardCheck> = {}): BoardCheck => ({
  verdict: 'pass',
  size,
  newestPostedAt: newest,
  tier: 'hot',
  ...over,
});
const CHECKS: Record<string, CheckOutcome> = {
  'greenhouse:big': {
    check: pass(300, ago(2), { homeCountry: 'US', name: 'Big Co' }),
    requests: 2,
  },
  'greenhouse:small': { check: pass(4, ago(5)), requests: 1 },
  'greenhouse:stale': { check: pass(900, ago(200), { tier: 'quiet' }), requests: 1 },
  'greenhouse:empty': { check: { verdict: 'empty', size: 0 }, requests: 1 },
  'lever:busy': { check: pass(120, ago(1)), requests: 2 },
  'lever:slow': { check: { verdict: 'not_now', code: 'http_429' }, requests: 1, stopLane: true },
  'lever:later': { check: pass(50, ago(1)), requests: 1 },
  'workday:corp.wd5.myworkdayjobs.com/external': {
    check: { verdict: 'blocked', code: 'blocked' },
    requests: 2,
  },
};

function world(
  given: {
    records?: CheckRecord[];
    stored?: string[];
    maxBoards?: number;
    count?: number;
    paused?: boolean;
    tripped?: string[];
    off?: string[];
  } = {},
) {
  const records = [...(given.records ?? [])];
  const stored = new Set(given.stored ?? []);
  let count = given.count ?? stored.size;
  const checked: string[] = [];
  const added: unknown[] = [];
  const logs: string[] = [];
  let running = 0;
  let mostAtOnce = 0;
  const deps: ImportDeps = {
    check: async (candidate) => {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
      checked.push(candidate.boardKey);
      const outcome = CHECKS[candidate.boardKey];
      if (!outcome) throw new Error(`No check for ${candidate.boardKey}`);
      return outcome;
    },
    results: {
      read: async () => records,
      append: async (record) => {
        records.push(record);
      },
    },
    boards: {
      addBoard: async (board, maxBoards) => {
        if (stored.has(board.boardKey)) return 'exists';
        if (count >= maxBoards) return 'full';
        stored.add(board.boardKey);
        count += 1;
        added.push(board);
        return 'added';
      },
      getBoard: async (key) =>
        stored.has(key)
          ? ({ boardKey: key } as Awaited<ReturnType<ImportDeps['boards']['getBoard']>>)
          : undefined,
      boardCount: async () => count,
    },
    maxBoards: given.maxBoards ?? 100,
    costMode: async () => (given.paused ? 'paused' : 'normal'),
    tripped: async (adapter) => (given.tripped ?? []).includes(adapter),
    adapterOn: (adapter) => !(given.off ?? []).includes(adapter),
    now: () => NOW,
    log: (line) => {
      logs.push(line);
    },
  };
  const options: ImportOptions = { write: false, recheckAfterMs: 14 * DAY, hostsAtOnce: 3 };
  return {
    deps,
    records,
    stored,
    checked,
    added,
    logs,
    mostAtOnce: () => mostAtOnce,
    run: (over: Partial<ImportOptions> = {}, boards: BoardCandidate[] = BOARDS) =>
      runImport(deps, boards, { ...options, ...over }),
  };
}

describe('the board import (#387)', () => {
  it('checks every board, keeps each result, and writes nothing in a dry run', async () => {
    const w = world();
    const report = await w.run();
    expect(report).toMatchObject({
      candidates: 8,
      checked: 7,
      reused: 0,
      unchecked: 1,
      verdicts: { pass: 4, empty: 1, demo: 0, failed: 0, blocked: 1, not_now: 1 },
      byAdapter: {
        greenhouse: { judged: 4, passed: 3 },
        lever: { judged: 1, passed: 1 },
        workday: { judged: 1, passed: 0 },
      },
      requests: 10,
      held: 0,
      added: 4,
      exists: 0,
      full: 0,
    });
    // Largest and most active first: the stale board, though the largest, comes last.
    expect(report.planned).toEqual([
      'greenhouse:big',
      'lever:busy',
      'greenhouse:small',
      'greenhouse:stale',
    ]);
    expect(w.added).toEqual([]);
    expect(w.records.map((r) => r.boardKey).sort()).toEqual(w.checked.sort());
    // A host that asked us to wait: its lane's next board is left for the next run.
    expect(w.checked).not.toContain('lever:later');
    expect(w.logs).toContain('api.lever.co asked us to wait: 1 boards left for the next run.');
  });

  it('checks one request at a time per host, and at most the hosts it is given at once', async () => {
    const one = world();
    await one.run({ hostsAtOnce: 1 });
    expect(one.mostAtOnce()).toBe(1);
    const three = world();
    await three.run({ hostsAtOnce: 3 });
    // Three lanes: Greenhouse's, Lever's, and the Workday company's own host.
    expect(three.mostAtOnce()).toBe(3);
  });

  it('adds the boards that passed, as new, up to the stage’s number', async () => {
    const w = world({ stored: ['lever:busy'] });
    const report = await w.run({ write: true, limit: 3 });
    // The board already there is not checked again, and counts toward the three.
    expect(w.checked).not.toContain('lever:busy');
    expect(report).toMatchObject({ held: 1, added: 2, exists: 0, full: 0, planned: [] });
    expect(w.added).toEqual([
      {
        boardKey: 'greenhouse:big',
        adapter: 'greenhouse',
        ref: { ats: 'greenhouse', slug: 'big' },
        lane: 'boards-api.greenhouse.io',
        discoveredBy: 'list',
        // The feed's own name, never the list's ("Big").
        name: 'Big Co',
        homeCountry: 'US',
        // The board table sets the tier from the seed.
        seededChangeAt: ago(2),
      },
      expect.objectContaining({ boardKey: 'greenhouse:small' }),
    ]);
  });

  it('never reads a board the catalog holds, whatever its status (opted out too)', async () => {
    const w = world({ stored: ['greenhouse:big'] });
    // The fake table holds it as an opted-out board.
    w.deps.boards.getBoard = async (key) =>
      key === 'greenhouse:big'
        ? ({ boardKey: key, status: 'opted_out' } as Awaited<
            ReturnType<ImportDeps['boards']['getBoard']>
          >)
        : undefined;
    const report = await w.run({ write: true });
    expect(w.checked).not.toContain('greenhouse:big');
    expect(report.held).toBe(1);
    expect(w.added.map((b) => (b as { boardKey: string }).boardKey)).not.toContain(
      'greenhouse:big',
    );
  });

  it('does not check the boards of an adapter switched off', async () => {
    const w = world({ off: ['lever'] });
    const report = await w.run();
    expect(w.checked.some((key) => key.startsWith('lever:'))).toBe(false);
    expect(report.unchecked).toBe(3);
    expect(w.logs).toContain('The lever adapter is switched off: its boards are not checked.');
  });

  it('stops at the catalog’s largest number of boards', async () => {
    const w = world({ maxBoards: 1 });
    const report = await w.run({ write: true });
    expect(report).toMatchObject({ added: 1, full: 1 });
    expect(w.logs.some((line) => line.includes('maxBoards 1'))).toBe(true);
    // A dry run plans the whole stage, and says how many the cap would refuse.
    const dry = await world({ maxBoards: 1 }).run();
    expect(dry).toMatchObject({ added: 1, full: 3, exists: 0 });
    expect(dry.planned).toHaveLength(4);
  });

  it('reuses a recent result, and checks again an old one or one that was "not now"', async () => {
    const w = world({
      records: [
        { boardKey: 'greenhouse:big', checkedAt: ago(3), check: pass(10, ago(4)), requests: 1 },
        { boardKey: 'greenhouse:small', checkedAt: ago(20), check: pass(10, ago(4)), requests: 1 },
        { boardKey: 'lever:busy', checkedAt: ago(1), check: { verdict: 'not_now' }, requests: 1 },
      ],
    });
    const report = await w.run();
    expect(report.reused).toBe(1);
    expect(w.checked).not.toContain('greenhouse:big');
    expect(w.checked).toEqual(expect.arrayContaining(['greenhouse:small', 'lever:busy']));
  });

  it('checks a sample of each platform, spread over its list', async () => {
    const w = world();
    const report = await w.run({ sample: 1 });
    expect(report.candidates).toBe(3);
    expect(w.checked.sort()).toEqual([
      'greenhouse:big',
      'lever:busy',
      'workday:corp.wd5.myworkdayjobs.com/external',
    ]);
    expect(spread([1, 2, 3, 4, 5, 6], 3)).toEqual([1, 3, 5]);
    expect(spread([1, 2], 5)).toEqual([1, 2]);
    expect(sampled(BOARDS, 2).map((b) => b.boardKey)).toEqual([
      'greenhouse:big',
      'greenhouse:stale',
      'lever:busy',
      'lever:slow',
      'workday:corp.wd5.myworkdayjobs.com/external',
    ]);
  });

  it('reads nothing while the cost mode is paused', async () => {
    const w = world({ paused: true });
    await expect(w.run()).rejects.toThrow(ImportRefused);
    expect(w.checked).toEqual([]);
  });

  it('stops when the cost mode is set to paused during the run, keeping the checks so far', async () => {
    const w = world();
    let reads = 0;
    // Paused after the run started and two boards were checked.
    w.deps.costMode = async () => (++reads > 3 ? 'paused' : 'normal');
    await expect(w.run({ hostsAtOnce: 1 })).rejects.toThrow(ImportRefused);
    expect(w.checked).toHaveLength(2);
    expect(w.records).toHaveLength(2);
    expect(w.added).toEqual([]);
  });

  it('never checks a board the table would refuse', async () => {
    const w = world();
    const odd = { ...(BOARDS[0] as BoardCandidate), boardKey: 'greenhouse:a"b' };
    const test = { ...(BOARDS[0] as BoardCandidate), boardKey: 'greenhouse:jd-test-one' };
    const report = await w.run({}, [odd, test, ...BOARDS]);
    expect(report.invalid).toBe(2);
    expect(w.checked).not.toContain(odd.boardKey);
    expect(w.checked).not.toContain(test.boardKey);
  });

  it('does not check the boards of an adapter that switched itself off', async () => {
    const w = world({ tripped: ['lever'] });
    const report = await w.run();
    expect(w.checked.some((key) => key.startsWith('lever:'))).toBe(false);
    expect(report.unchecked).toBe(3);
    expect(w.logs).toContain('The lever adapter switched itself off: its boards are not checked.');
  });
});

describe('the results file (#387)', () => {
  it('reads one record a line, skipping a line a run cut off', () => {
    const record = {
      boardKey: 'greenhouse:a',
      checkedAt: ago(1),
      check: { verdict: 'pass' },
      requests: 1,
    };
    const text = `${JSON.stringify(record)}\n\n{"boardKey":"greenhouse:b","che\n{"x":1}\nnull\n`;
    expect(parseResults(text)).toEqual([record]);
  });

  it('reads back only what a check writes, each field checked', () => {
    const line = (check: unknown, checkedAt = ago(1)) =>
      JSON.stringify({ boardKey: 'greenhouse:a', checkedAt, check, requests: 2, extra: 'dropped' });
    const [kept] = parseResults(
      line({
        verdict: 'pass',
        size: 12,
        newestPostedAt: ago(2),
        homeCountry: 'US',
        tier: 'hot',
        code: 'x',
        name: ' Acme\u202e Labs ',
        other: 1,
      }),
    );
    expect(kept).toEqual({
      boardKey: 'greenhouse:a',
      checkedAt: ago(1),
      check: {
        verdict: 'pass',
        size: 12,
        newestPostedAt: ago(2),
        homeCountry: 'US',
        tier: 'hot',
        code: 'x',
        name: 'Acme Labs',
      },
      requests: 2,
    });
    const [cleaned] = parseResults(
      line({
        verdict: 'pass',
        size: -1,
        newestPostedAt: 'soon',
        homeCountry: 'usa',
        tier: 'failing',
      }),
    );
    expect(cleaned?.check).toEqual({ verdict: 'pass' });
    // A date that does not exist is not read back: the board table would refuse it.
    const [rolled] = parseResults(
      line({ verdict: 'pass', newestPostedAt: '2026-02-31T10:00:00Z' }),
    );
    expect(rolled?.check).toEqual({ verdict: 'pass' });
    expect(parseResults(line({ verdict: 'great' }))).toEqual([]);
    // A pass that sent no request read nothing; a record without its count is not this tool's.
    const record = (requests: unknown) =>
      JSON.stringify({
        boardKey: 'greenhouse:a',
        checkedAt: ago(1),
        check: { verdict: 'pass' },
        requests,
      });
    expect(parseResults(record(0))).toEqual([]);
    expect(parseResults(record(undefined))).toEqual([]);
    expect(parseResults(record(-1))).toEqual([]);
    expect(
      parseResults(
        JSON.stringify({
          boardKey: 'b',
          checkedAt: ago(1),
          check: { verdict: 'not_now' },
          requests: 0,
        }),
      ),
    ).toHaveLength(1);
    expect(parseResults(line({ verdict: 'pass' }, 'yesterday'))).toEqual([]);
  });

  it('a board joins with what its check found, named by its own feed', () => {
    const [board] = BOARDS;
    // No posting dates: the check's tier, and no name when the feed gave none.
    expect(newBoard(board as BoardCandidate, { verdict: 'pass', tier: 'daily' }, NOW)).toEqual({
      boardKey: 'greenhouse:big',
      adapter: 'greenhouse',
      ref: { ats: 'greenhouse', slug: 'big' },
      lane: 'boards-api.greenhouse.io',
      discoveredBy: 'list',
      tier: 'daily',
    });
    // A date: the seed, from which the table sets the tier (the check's own is not passed).
    expect(
      newBoard(
        board as BoardCandidate,
        { verdict: 'pass', tier: 'hot', newestPostedAt: ago(18), name: 'Big Co' },
        NOW,
      ),
    ).toEqual(expect.objectContaining({ seededChangeAt: ago(18), name: 'Big Co' }));
    expect(
      newBoard(
        board as BoardCandidate,
        { verdict: 'pass', tier: 'hot', newestPostedAt: ago(18) },
        NOW,
      ),
    ).not.toHaveProperty('tier');
    // A posting dated ahead of our clock: the board changed now.
    const ahead = new Date(NOW.getTime() + DAY).toISOString();
    expect(
      newBoard(board as BoardCandidate, { verdict: 'pass', newestPostedAt: ahead }, NOW),
    ).toMatchObject({ seededChangeAt: NOW.toISOString() });
  });
});

describe('what a dry run writes (#387)', () => {
  it('only the stack’s LANE# and ROBOTS# items, never a board or the board count', async () => {
    // The real stores and the real check, on a table that records every write.
    const writes: string[] = [];
    type Sent = { constructor: { name: string }; input: Record<string, unknown> };
    const keyOf = (item: Record<string, unknown>) => {
      const key = (item.Key ?? item.Item) as { boardKey?: unknown } | undefined;
      return String(key?.boardKey);
    };
    const send = async (command: Sent) => {
      const { name } = command.constructor;
      if (name === 'GetCommand' || name === 'QueryCommand') return {};
      const items =
        name === 'TransactWriteCommand'
          ? (command.input.TransactItems as Record<string, Record<string, unknown>>[]).map(
              (t) => Object.values(t)[0] as Record<string, unknown>,
            )
          : [command.input];
      for (const item of items) writes.push(keyOf(item));
      return { Attributes: {} };
    };
    const client = { send } as unknown as DynamoDBDocumentClient;
    const visits = new CatalogVisitStore(client, 'boards', () => NOW);
    const robots = new CatalogRobotsCache(client, 'boards', () => NOW);
    const boards = new CatalogBoardRepository(client, 'boards', () => NOW);
    const feed = {
      jobs: [
        {
          id: 1,
          title: 'Engineer',
          absolute_url: 'https://job-boards.greenhouse.io/big/jobs/1',
          location: { name: 'Austin, TX' },
          first_published: ago(2),
        },
      ],
    };
    const fetcher: CheckDeps['fetcher'] = (hooks) => ({
      fetch: async (url) => {
        await hooks.allows(new URL(url));
        await hooks.beforeRequest(new URL(url));
        return { url, text: JSON.stringify(feed) };
      },
      fetchRobots: async (url) => {
        await hooks.beforeRequest(new URL(url));
        const host = new URL(url).hostname;
        return { status: 404, text: '', truncated: false, retryAfter: null, host };
      },
    });
    const greenhouse = BOARDS.filter((board) => board.adapter === 'greenhouse');
    const report = await runImport(
      {
        check: (candidate) =>
          checkBoard(
            {
              lanes: visits,
              robots,
              fetcher,
              gapMs: () => 0,
              now: () => NOW,
              sleep: async () => {},
            },
            candidate,
          ),
        results: { read: async () => [], append: async () => {} },
        boards,
        maxBoards: 100,
        costMode: async () => 'normal',
        tripped: async () => false,
        adapterOn: () => true,
        now: () => NOW,
        log: () => {},
      },
      greenhouse,
      { write: false, recheckAfterMs: 14 * DAY, hostsAtOnce: 3 },
    );
    expect(report.verdicts.pass).toBe(4);
    expect(report.planned).toHaveLength(4);
    expect(writes.length).toBeGreaterThan(0);
    expect([...new Set(writes.map((key) => key.split('#')[0]))].sort()).toEqual(['LANE', 'ROBOTS']);
  });
});

describe('what keeps a run deliberate (#387)', () => {
  it('adds to a prod stack only with --write-prod as well as --write', () => {
    expect(() => refuseProdWrite('jobdeputy-prod-iad', true, false)).toThrow(ImportRefused);
    expect(() => refuseProdWrite('jobdeputy-prod-iad', true, true)).not.toThrow();
    // A dry run, and any other stack, need nothing more.
    expect(() => refuseProdWrite('jobdeputy-prod-iad', false, false)).not.toThrow();
    expect(() => refuseProdWrite('jobdeputy-dev-iad', true, false)).not.toThrow();
  });

  it('lets one run at a time hold the results file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'catalog-import-'));
    const path = join(dir, 'checks.jsonl.lock');
    try {
      const first = await takeLock(path);
      await expect(takeLock(path)).rejects.toThrow(ImportRefused);
      await first.release();
      const second = await takeLock(path);
      await second.release();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('the clock check at the import’s start (#452)', () => {
  const SERVER = Date.parse('2026-12-11T09:00:00.000Z');
  /**
   * AWS as seen from a machine whose clock is `skewMs` ahead, through one client: its first call
   * spends `setUpMs` on credentials, DNS and TLS before the request goes (counted in that
   * call's window), each request then takes `rttMs` with the answer made half-way, and the
   * `Date` header has whole seconds only. `phaseMs` moves the calls within the second.
   */
  const aws = (skewMs: number, { setUpMs = 1_000, rttMs = 100, phaseMs = 0 } = {}) => {
    let server = SERVER + phaseMs;
    let calls = 0;
    const sample = async (): Promise<ClockSample> => {
      const sentAt = server + skewMs;
      if (calls++ === 0) server += setUpMs;
      const answeredAt = server + rttMs / 2;
      server += rttMs;
      const taken = {
        sentAt,
        receivedAt: server + skewMs,
        serverDate: new Date(Math.floor(answeredAt / 1000) * 1000).toUTCString(),
      };
      server += 337;
      return taken;
    };
    return { sample, calls: () => calls };
  };

  it('bounds the skew by the whole second of the Date header and the round trip', () => {
    const date = new Date(9_000).toUTCString();
    // Sent at 10.0 s and back at 10.2 s by this clock; AWS answered within 9.0 to 10.0 s.
    expect(clockSkewBounds({ sentAt: 10_000, receivedAt: 10_200, serverDate: date })).toEqual({
      lowMs: 10_000 - 10_000,
      highMs: 10_200 - 9_000,
      rttMs: 200,
    });
    expect(clockSkewBounds({ sentAt: 1, receivedAt: 2, serverDate: 'soon' })).toBeUndefined();
  });

  it('accepts a correct clock behind a slow first call, wherever the calls fall in the second', async () => {
    for (let phaseMs = 0; phaseMs < 1_000; phaseMs += 50) {
      const run = aws(0, { setUpMs: 1_000, rttMs: 100, phaseMs });
      // The lanes' usual limit: every list adapter's gap is 1 s.
      const bounds = await checkClock(run.sample, clockLimitMs([1_000]));
      // The first call warms the client and is not used; then the samples.
      expect(run.calls()).toBe(CLOCK_SAMPLES + 1);
      expect(bounds.rttMs).toBe(100);
      expect(bounds.lowMs).toBeLessThanOrEqual(0);
      expect(bounds.highMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('uses the sample with the shortest round trip', async () => {
    const rtts = [5_000, 900, 60, 700];
    let server = SERVER;
    const sample = async (): Promise<ClockSample> => {
      const rtt = rtts.shift() ?? 100;
      const taken = {
        sentAt: server,
        receivedAt: server + rtt,
        serverDate: new Date(Math.floor((server + rtt / 2) / 1000) * 1000).toUTCString(),
      };
      server += rtt + 250;
      return taken;
    };
    expect((await checkClock(sample, CLOCK_SKEW_LIMIT_MS)).rttMs).toBe(60);
  });

  it('refuses a clock 3 s off, ahead or behind, naming the skew', async () => {
    await expect(checkClock(aws(3_000).sample, CLOCK_SKEW_LIMIT_MS)).rejects.toThrow(ImportRefused);
    await expect(checkClock(aws(3_000).sample, clockLimitMs([1_000]))).rejects.toThrow(
      /ahead of AWS's by [23]\.\d to [34]\.\d s/,
    );
    await expect(checkClock(aws(-3_000).sample, CLOCK_SKEW_LIMIT_MS)).rejects.toThrow(
      /behind AWS's by [23]\.\d to [34]\.\d s/,
    );
  });

  it('refuses only when the whole possible skew is past the limit', async () => {
    // 1.5 s ahead, limit 1 s: some of the interval is within the limit for some phases, and
    // then the run goes on; it is refused only where all of it is past.
    for (let phaseMs = 0; phaseMs < 1_000; phaseMs += 100) {
      const outcome = await checkClock(aws(1_500, { phaseMs }).sample, 1_000).then(
        (bounds) => ({ bounds }),
        (error: unknown) => ({ error }),
      );
      if ('bounds' in outcome) expect(outcome.bounds.lowMs).toBeLessThanOrEqual(1_000);
      else expect(outcome.error).toBeInstanceOf(ImportRefused);
    }
    // 2.5 s ahead is past 1 s however the second falls.
    for (let phaseMs = 0; phaseMs < 1_000; phaseMs += 100) {
      await expect(checkClock(aws(2_500, { phaseMs }).sample, 1_000)).rejects.toThrow(
        ImportRefused,
      );
    }
  });

  it('holds the clock to the shortest lane gap the run uses, when shorter than 2 s', () => {
    expect(clockLimitMs([])).toBe(CLOCK_SKEW_LIMIT_MS);
    expect(clockLimitMs([2_000, 5_000])).toBe(2_000);
    expect(clockLimitMs([1_000, 2_000])).toBe(1_000);
    // A gap that is not a number above zero says nothing.
    expect(clockLimitMs([Number.NaN, 0, -1])).toBe(CLOCK_SKEW_LIMIT_MS);
  });

  it('refuses when AWS sends no usable Date header', async () => {
    const none = async (): Promise<ClockSample> => ({
      sentAt: SERVER,
      receivedAt: SERVER + 50,
      serverDate: 'soon',
    });
    await expect(checkClock(none, CLOCK_SKEW_LIMIT_MS)).rejects.toThrow(ImportRefused);
  });
});
