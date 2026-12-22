import {
  type BoardCandidate,
  BoardGoneError,
  BoardMovedError,
  candidateOf,
  OffHostSitemapError,
} from '@jobdeputy/catalog';
import { CatalogVisitStore } from '@jobdeputy/db';
import { describe, expect, it, vi } from 'vitest';
import { type CheckDeps, checkBoard } from '../src/catalog-check.js';
import { FetchError, RefusedHostError } from '../src/fetch/fetcher.js';
import { laneTable } from './lane-table.js';

// The real Greenhouse adapter and the real rules; only the network is the test's own. Made-up
// boards and postings.
const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const DAY = 86_400_000;
const HOST = 'boards-api.greenhouse.io';
const LIST = `https://${HOST}/v1/boards/acme/jobs`;
const ROBOTS = `https://${HOST}/robots.txt`;
const iso = (ms: number) => new Date(ms).toISOString();

const ACME = candidateOf('https://job-boards.greenhouse.io/acme') as BoardCandidate;
const posting = (id: number, title: string, place: string, daysAgo: number) => ({
  id,
  title,
  absolute_url: `https://job-boards.greenhouse.io/acme/jobs/${id}`,
  location: { name: place },
  first_published: iso(NOW - daysAgo * DAY),
  // The board's own name for its employer: the one the catalog shows.
  company_name: 'Acme Robotics',
});
const FEED = {
  jobs: [
    posting(1, 'Backend Engineer', 'Austin, TX', 2),
    posting(2, 'Data Analyst', 'Remote - US', 20),
    posting(3, 'Designer', 'London, UK', 40),
  ],
};

interface World {
  /** What each URL answers: a body, or an error to throw. */
  answers?: Record<string, unknown>;
  robots?: { status: number; text: string; retryAfter?: string | null; host?: string } | Error;
  lane?: { lastRequestAt?: string; waitUntil?: string; timedOutAt?: string };
  cached?: Record<string, string>;
}

function world(given: World = {}) {
  let clock = NOW;
  const calls = {
    requests: [] as string[],
    sleeps: [] as number[],
    noted: [] as string[],
    backOff: [] as string[],
    timeouts: [] as string[],
    cleared: 0,
  };
  const cache = new Map(Object.entries(given.cached ?? {}));
  let lane = given.lane;
  const deps: CheckDeps = {
    lanes: {
      lane: async () => lane,
      // A claim holds over the lane as read: this test's runner is alone on it.
      claimRequest: async (_host, _seen, at) => {
        calls.noted.push(at.toISOString());
        lane = { ...lane, lastRequestAt: at.toISOString() };
        return true;
      },
      backOff: async (_host, until) => {
        calls.backOff.push(until.toISOString());
      },
      noteTimeout: async (_host, at) => {
        calls.timeouts.push(at.toISOString());
      },
      clearTimeout: async () => {
        calls.cleared += 1;
      },
    },
    robots: {
      get: async (host) => cache.get(host),
      put: async (host, rules) => {
        cache.set(host, rules);
      },
    },
    // As the safe fetcher does: the caller's robots.txt rule and gap before every request.
    fetcher: (hooks) => ({
      fetch: async (url) => {
        await hooks.allows(new URL(url));
        await hooks.beforeRequest(new URL(url));
        calls.requests.push(url);
        const body = given.answers?.[url];
        if (body instanceof Error) throw body;
        if (body === undefined) throw new FetchError('not_found', false);
        return { url, text: JSON.stringify(body) };
      },
      fetchRobots: async (url) => {
        await hooks.beforeRequest(new URL(url));
        calls.requests.push(url);
        const robots = given.robots ?? { status: 404, text: '' };
        if (robots instanceof Error) throw robots;
        return { truncated: false, retryAfter: null, host: new URL(url).hostname, ...robots };
      },
    }),
    gapMs: (adapter) => adapter.policy.minGapMs,
    now: () => new Date(clock),
    sleep: async (ms) => {
      calls.sleeps.push(ms);
      clock += ms;
    },
  };
  return { deps, calls, cache, check: (candidate = ACME) => checkBoard(deps, candidate) };
}

const httpError = (status: number, retryAfter: string | null = null, challenge = false) =>
  Object.assign(new FetchError(status === 403 ? 'blocked' : 'http_error', false), {
    http: { status, retryAfter, challenge, host: HOST },
  });

describe('checking a board before it joins (#387)', () => {
  it('reads the list once, after robots.txt, keeping the gap from the lane’s last request', async () => {
    const w = world({
      answers: { [LIST]: FEED },
      lane: { lastRequestAt: iso(NOW - 400) },
    });
    const outcome = await w.check();
    expect(outcome).toEqual({
      check: {
        verdict: 'pass',
        size: 3,
        newestPostedAt: iso(NOW - 2 * DAY),
        homeCountry: 'US',
        tier: 'hot',
        name: 'Acme Robotics',
      },
      requests: 2,
    });
    expect(w.calls.requests).toEqual([ROBOTS, LIST]);
    // 600 ms left of the gap before robots.txt, then a whole second before the list.
    expect(w.calls.sleeps).toEqual([600, 1000]);
    expect(w.calls.noted).toEqual([iso(NOW + 600), iso(NOW + 1600)]);
    // The answer is kept for the stack's visits (no rules: robots.txt answered 404).
    expect(w.cache.get(HOST)).toBe('');
  });

  it('uses the stack’s cached robots.txt rules, and obeys them', async () => {
    const allowed = world({ answers: { [LIST]: FEED }, cached: { [HOST]: '' } });
    expect((await allowed.check()).requests).toBe(1);
    expect(allowed.calls.requests).toEqual([LIST]);

    const refused = world({ answers: { [LIST]: FEED }, cached: { [HOST]: 'D /v1/' } });
    expect(await refused.check()).toEqual({
      check: { verdict: 'blocked', code: 'blocked_by_robots' },
      requests: 0,
    });
    expect(refused.calls.requests).toEqual([]);
  });

  it('drops an empty board and a demo board', async () => {
    expect((await world({ answers: { [LIST]: { jobs: [] } } }).check()).check).toEqual({
      verdict: 'empty',
      size: 0,
    });
    const demo = { jobs: [posting(1, 'Test Job', 'Austin, TX', 1), posting(2, 'Demo', '', 1)] };
    expect((await world({ answers: { [LIST]: demo } }).check()).check).toEqual({
      verdict: 'demo',
      size: 2,
    });
  });

  it('asks nothing of a host the stack’s lane says is waiting, and stops the lane', async () => {
    const w = world({ answers: { [LIST]: FEED }, lane: { waitUntil: iso(NOW + 60_000) } });
    expect(await w.check()).toEqual({
      check: { verdict: 'not_now', code: 'lane_waiting' },
      requests: 0,
      stopLane: true,
    });
    expect(w.calls.requests).toEqual([]);
  });

  it('on a 429 or 503, makes the lane wait as a visit does, and judges nothing', async () => {
    const w = world({ answers: { [LIST]: httpError(429, '120') }, cached: { [HOST]: '' } });
    expect(await w.check()).toEqual({
      check: { verdict: 'not_now', code: 'http_429' },
      requests: 1,
      stopLane: true,
    });
    expect(w.calls.backOff).toEqual([iso(NOW + 120_000)]);
  });

  it('robots.txt that cannot be read now is "not now", with the lane told to wait', async () => {
    const w = world({ answers: { [LIST]: FEED }, robots: { status: 503, text: '' } });
    const outcome = await w.check();
    expect(outcome).toMatchObject({ check: { verdict: 'not_now' }, stopLane: true });
    expect(w.calls.requests).toEqual([ROBOTS]);
    expect(w.calls.backOff).toHaveLength(1);
    // A robots.txt that redirects to another host, which answers 503: that host's word, so
    // the lane does not wait.
    const moved = world({ robots: { status: 503, text: '', host: 'cdn.example.com' } });
    expect((await moved.check()).check.verdict).toBe('not_now');
    expect(moved.calls.backOff).toEqual([]);
    // Not reachable at all: the same.
    const gone = world({ robots: Object.assign(new FetchError('timeout', true), { host: HOST }) });
    expect((await gone.check()).check.verdict).toBe('not_now');
  });

  it('a slow host is "not now", never judged; as a visit, a second timeout makes the lane wait', async () => {
    const slow = Object.assign(new FetchError('timeout', true), { host: HOST });
    const w = world({ answers: { [LIST]: slow }, cached: { [HOST]: '' } });
    expect(await w.check()).toMatchObject({
      check: { verdict: 'not_now', code: 'timeout' },
      stopLane: true,
    });
    // The first is marked on the lane, and is one board's: the lane does not wait.
    expect(w.calls.timeouts).toHaveLength(1);
    expect(w.calls.backOff).toEqual([]);
    // The one before in the lane timed out too: the host is busy.
    const again = world({
      answers: { [LIST]: slow },
      cached: { [HOST]: '' },
      lane: { timedOutAt: iso(NOW - 60_000) },
    });
    await again.check();
    expect(again.calls.backOff).toHaveLength(1);
    // A read that the host answers clears the mark.
    const answered = world({
      answers: { [LIST]: FEED },
      cached: { [HOST]: '' },
      lane: { timedOutAt: iso(NOW - 60_000) },
    });
    expect((await answered.check()).check.verdict).toBe('pass');
    expect(answered.calls.cleared).toBe(1);
  });

  it('a server error or no connection is "not now" and stops the lane: an outage judges no board', async () => {
    const cached = { [HOST]: '' };
    const cases: [unknown, string][] = [
      [httpError(500), 'http_500'],
      [httpError(502), 'http_502'],
      [new FetchError('unreachable', true), 'unreachable'],
      [new FetchError('tls_error', false), 'tls_error'],
    ];
    for (const [answer, code] of cases) {
      const w = world({ answers: { [LIST]: answer }, cached });
      expect(await w.check()).toMatchObject({
        check: { verdict: 'not_now', code },
        stopLane: true,
      });
      expect(w.calls.backOff).toEqual([]);
    }
  });

  it('a refusal or a challenge blocks; a missing board or a changed format fails', async () => {
    const cached = { [HOST]: '' };
    const cases: [unknown, unknown][] = [
      [httpError(403), { verdict: 'blocked', code: 'blocked' }],
      [httpError(200, null, true), { verdict: 'blocked', code: 'blocked' }],
      [new RefusedHostError('www.linkedin.com'), { verdict: 'blocked', code: 'never_read' }],
      [undefined, { verdict: 'failed', code: 'not_found' }],
      // #380: judged as a visit judges them, never thrown out of the check.
      [new BoardGoneError('gone'), { verdict: 'failed', code: 'not_found' }],
      [new BoardMovedError('moved'), { verdict: 'blocked', code: 'moved' }],
      [
        new OffHostSitemapError('acme.test', 'www.acme.test'),
        { verdict: 'failed', code: 'invalid_board' },
      ],
      [{ not: 'a feed' }, { verdict: 'failed', code: 'unreadable_feed' }],
    ];
    for (const [answer, check] of cases) {
      const w = world({ answers: answer === undefined ? {} : { [LIST]: answer }, cached });
      const outcome = await w.check();
      expect(outcome.check).toEqual(check);
      expect(outcome.stopLane).toBeUndefined();
    }
  });

  it('refuses a candidate whose lane is not where its requests go', async () => {
    const w = world({ answers: { [LIST]: FEED } });
    const elsewhere = { ...ACME, lane: 'other.example.com' };
    expect(await w.check(elsewhere)).toEqual({
      check: { verdict: 'failed', code: 'invalid_board' },
      requests: 0,
    });
    expect(await w.check({ ...ACME, adapter: 'nope' })).toEqual({
      check: { verdict: 'failed', code: 'no_adapter' },
      requests: 0,
    });
    expect(w.calls.requests).toEqual([]);
  });

  it('is "not now" when other runners keep the lane, or it starts to wait, mid-check (#452)', async () => {
    const busy = world({ answers: { [LIST]: FEED }, cached: { [HOST]: '' } });
    busy.deps.lanes.claimRequest = async () => false;
    expect(await busy.check()).toEqual({
      check: { verdict: 'not_now', code: 'lane_busy' },
      requests: 0,
      stopLane: true,
    });
    expect(busy.calls.requests).toEqual([]);

    // Another runner's 429 after this check read the lane: nothing more is sent.
    const waiting = world({ answers: { [LIST]: FEED } });
    let reads = 0;
    waiting.deps.lanes.lane = async () =>
      reads++ === 0 ? undefined : { waitUntil: iso(NOW + 60_000) };
    expect(await waiting.check()).toEqual({
      check: { verdict: 'not_now', code: 'lane_waiting' },
      requests: 0,
      stopLane: true,
    });
    expect(waiting.calls.requests).toEqual([]);
  });

  it('throws a fault of the stack’s table, so the run stops', async () => {
    const w = world({ answers: { [LIST]: FEED }, cached: { [HOST]: '' } });
    w.deps.lanes.claimRequest = async () => {
      throw new Error('DynamoDB is down');
    };
    await expect(w.check()).rejects.toThrow('DynamoDB is down');
  });
});

describe('two checks on one host at once (#452)', () => {
  it('keeps the adapter’s gap between them, through the stack’s lane', async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      // The real store over a table in memory; each call to it takes a few ms.
      let n = 0;
      const table = laneTable(() => (n++ * 7) % 23);
      const BETA = candidateOf('https://job-boards.greenhouse.io/beta') as BoardCandidate;
      const lists: Record<string, unknown> = {
        [LIST]: FEED,
        [`https://${HOST}/v1/boards/beta/jobs`]: FEED,
      };
      const sent: number[] = [];
      /** A runner of its own: its own store, fetcher and robots.txt cache; one table. */
      const deps = (cache = new Map<string, string>()): CheckDeps => ({
        lanes: new CatalogVisitStore(table.client, 'boards', () => new Date()),
        robots: {
          get: async (host) => cache.get(host),
          put: async (host, rules) => {
            cache.set(host, rules);
          },
        },
        fetcher: (hooks) => ({
          fetch: async (url) => {
            await hooks.allows(new URL(url));
            await hooks.beforeRequest(new URL(url));
            sent.push(Date.now());
            return { url, text: JSON.stringify(lists[url]) };
          },
          fetchRobots: async (url) => {
            await hooks.beforeRequest(new URL(url));
            sent.push(Date.now());
            return { status: 404, text: '', truncated: false, retryAfter: null, host: HOST };
          },
        }),
        gapMs: (adapter) => adapter.policy.minGapMs,
        now: () => new Date(),
        sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
      });
      const both = Promise.all([checkBoard(deps(), ACME), checkBoard(deps(), BETA)]);
      await vi.runAllTimersAsync();
      const [a, b] = await both;
      expect(a.check.verdict).toBe('pass');
      expect(b.check.verdict).toBe('pass');
      // Each read robots.txt and its list: four requests, each a second at least from the last.
      expect(sent).toHaveLength(4);
      const times = [...sent].sort((x, y) => x - y);
      for (let i = 1; i < times.length; i++) {
        expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(1000);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
