import { type BoardCandidate, type BoardCheck, readBoardList } from '@jobdeputy/catalog';
import { describe, expect, it } from 'vitest';
import type { CheckOutcome } from '../src/catalog-check.js';
import {
  type CheckRecord,
  type ImportDeps,
  type ImportOptions,
  ImportRefused,
  newBoard,
  parseResults,
  runImport,
  sampled,
  spread,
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
  'greenhouse:big': { check: pass(300, ago(2), { homeCountry: 'US' }), requests: 2 },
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
    // The board already there counts toward the three.
    expect(report).toMatchObject({ added: 2, exists: 1, full: 0, planned: [] });
    expect(w.added).toEqual([
      {
        boardKey: 'greenhouse:big',
        adapter: 'greenhouse',
        ref: { ats: 'greenhouse', slug: 'big' },
        lane: 'boards-api.greenhouse.io',
        discoveredBy: 'list',
        name: 'Big',
        homeCountry: 'US',
        tier: 'hot',
        lastChangeAt: ago(2),
      },
      expect.objectContaining({ boardKey: 'greenhouse:small' }),
    ]);
  });

  it('stops at the catalog’s largest number of boards', async () => {
    const w = world({ maxBoards: 1 });
    const report = await w.run({ write: true });
    expect(report).toMatchObject({ added: 1, full: 1 });
    expect(w.logs.some((line) => line.includes('maxBoards 1'))).toBe(true);
    // A dry run plans the whole stage, and says how many the cap would refuse.
    const dry = await world({ maxBoards: 1 }).run();
    expect(dry).toMatchObject({ added: 1, full: 3 });
    expect(dry.planned).toHaveLength(4);
  });

  it('reuses a recent result, and checks again an old one or one that was "not now"', async () => {
    const w = world({
      records: [
        { boardKey: 'greenhouse:big', checkedAt: ago(3), check: pass(10, ago(4)) },
        { boardKey: 'greenhouse:small', checkedAt: ago(20), check: pass(10, ago(4)) },
        { boardKey: 'lever:busy', checkedAt: ago(1), check: { verdict: 'not_now' } },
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
    const report = await w.run({}, [odd, ...BOARDS]);
    expect(report.invalid).toBe(1);
    expect(w.checked).not.toContain(odd.boardKey);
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
    const record = { boardKey: 'greenhouse:a', checkedAt: ago(1), check: { verdict: 'pass' } };
    const text = `${JSON.stringify(record)}\n\n{"boardKey":"greenhouse:b","che\n{"x":1}\nnull\n`;
    expect(parseResults(text)).toEqual([record]);
  });

  it('reads back only what a check writes, each field checked', () => {
    const line = (check: unknown, checkedAt = ago(1)) =>
      JSON.stringify({ boardKey: 'greenhouse:a', checkedAt, check, extra: 'dropped' });
    const [kept] = parseResults(
      line({
        verdict: 'pass',
        size: 12,
        newestPostedAt: ago(2),
        homeCountry: 'US',
        tier: 'hot',
        code: 'x',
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
      },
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
    expect(parseResults(line({ verdict: 'great' }))).toEqual([]);
    expect(parseResults(line({ verdict: 'pass' }, 'yesterday'))).toEqual([]);
  });

  it('a board joins as the list names it, with what its check found', () => {
    const [board] = BOARDS;
    expect(newBoard(board as BoardCandidate, { verdict: 'pass', tier: 'daily' }, NOW)).toEqual({
      boardKey: 'greenhouse:big',
      adapter: 'greenhouse',
      ref: { ats: 'greenhouse', slug: 'big' },
      lane: 'boards-api.greenhouse.io',
      discoveredBy: 'list',
      name: 'Big',
      tier: 'daily',
    });
    // A posting dated ahead of our clock: the board changed now.
    const ahead = new Date(NOW.getTime() + DAY).toISOString();
    expect(
      newBoard(board as BoardCandidate, { verdict: 'pass', newestPostedAt: ahead }, NOW),
    ).toMatchObject({ lastChangeAt: NOW.toISOString() });
  });
});
