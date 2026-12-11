import { readFileSync } from 'node:fs';
import {
  type BoardCandidate,
  candidateOf,
  type SitesMemoryEntry,
  workdaySeedHosts,
} from '@jobdeputy/catalog';
import type { CostMode } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  type ImportDeps,
  ImportRefused,
  isProdStack,
  refuseProdWrite,
  runImport,
} from '../src/catalog-import.js';
import {
  findWorkdaySites,
  refuseProdSites,
  refuseUnreadableWorkday,
  type SitesDeps,
  type SitesOptions,
} from '../src/catalog-sites.js';
import { FetchError, RefusedHostError } from '../src/fetch/fetcher.js';

// #388: the import's step that finds a Workday company's other sites. The real rules; only the
// network and the stack's table are the test's own. Made-up tenants (`acme`, `beta`).
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const A = 'acme.wd12.myworkdayjobs.com';
const B = 'beta.wd3.myworkdayjobs.com';
const ROBOTS_OF_A = readFileSync(
  new URL('../../../packages/catalog/test/fixtures/workday-robots.txt', import.meta.url),
  'utf8',
);
const GAP = 1_000;

type RobotsAnswer = { status: number; text?: string; retryAfter?: string | null; host?: string };

interface World {
  /** What each host's robots.txt answers, or the error it throws. */
  robots?: Record<string, RobotsAnswer | Error>;
  lanes?: Record<string, { lastRequestAt?: string; waitUntil?: string }>;
  adapterOn?: boolean;
  /** One answer, or one per call (the last repeats). */
  tripped?: boolean | boolean[];
  costModes?: CostMode[];
  /**
   * The step's memory (`SITES#<host>`: when it last read the host, and when the host last
   * refused it), shared between runs.
   */
  memory?: Map<string, SitesMemoryEntry>;
  /** `ROBOTS#` entries already there (a visit's). */
  cached?: Record<string, string>;
  /** The run's clock. */
  start?: number;
}

function world(given: World = {}) {
  let clock = given.start ?? NOW;
  const memory = given.memory ?? new Map<string, SitesMemoryEntry>();
  const calls = {
    requests: [] as string[],
    sleeps: [] as number[],
    noted: [] as string[],
    backOff: [] as string[],
    lanesRead: [] as string[],
    logs: [] as string[],
  };
  const cache = new Map<string, string>(Object.entries(given.cached ?? {}));
  const modes = [...(given.costModes ?? [])];
  const trips = Array.isArray(given.tripped) ? [...given.tripped] : [given.tripped ?? false];
  const lanes = { ...given.lanes };
  const deps: SitesDeps = {
    lanes: {
      lane: async (host) => {
        calls.lanesRead.push(host);
        return lanes[host];
      },
      // A claim holds over the lane as read: this test's step is alone on it (#452).
      claimRequest: async (host, _seen, at) => {
        calls.noted.push(`${host} ${at.toISOString()}`);
        lanes[host] = { ...lanes[host], lastRequestAt: at.toISOString() };
        return true;
      },
      backOff: async (host, until) => {
        calls.backOff.push(`${host} ${until.toISOString()}`);
      },
    },
    robots: {
      get: async (host) => cache.get(host),
      put: async (host, rules) => {
        cache.set(host, rules);
      },
    },
    memory: {
      read: async (hosts) =>
        new Map(
          hosts.flatMap((h) => {
            const entry = memory.get(h);
            return entry === undefined ? [] : [[h, { ...entry }] as const];
          }),
        ),
      note: async (host, at) => {
        memory.set(host, { ...memory.get(host), checkedAt: at.toISOString() });
      },
      noteRefused: async (host, at) => {
        memory.set(host, { ...memory.get(host), refusedAt: at.toISOString() });
      },
    },
    // As the safe fetcher does: the caller's gap before every request.
    fetcher: (hooks) => ({
      fetch: async (url) => {
        throw new Error(`No page is read here: ${url}`);
      },
      fetchRobots: async (url) => {
        const host = new URL(url).hostname;
        const answer = given.robots?.[host] ?? { status: 404 };
        if (answer instanceof RefusedHostError) throw answer;
        await hooks.beforeRequest(new URL(url));
        calls.requests.push(url);
        if (answer instanceof Error) throw answer;
        return { text: '', truncated: false, retryAfter: null, host, ...answer };
      },
    }),
    adapterOn: given.adapterOn ?? true,
    tripped: async () => (trips.length > 1 ? (trips.shift() as boolean) : (trips[0] as boolean)),
    costMode: async () => modes.shift() ?? 'normal',
    gapMs: GAP,
    now: () => new Date(clock),
    sleep: async (ms) => {
      calls.sleeps.push(ms);
      clock += ms;
    },
    log: (line) => {
      calls.logs.push(line);
    },
  };
  return {
    deps,
    calls,
    cache,
    memory,
    // A `--write` run unless the test says otherwise.
    find: (
      hosts: string[],
      options: Omit<SitesOptions, 'write'> & { write?: boolean } = { maxHosts: 100, maxSites: 500 },
    ) => findWorkdaySites(deps, hosts, { write: true, ...options }),
  };
}

describe('finding a Workday company’s other sites (#388)', () => {
  it('reads each host’s robots.txt once, keeps the lane’s gap, caches its rules, and names its sites', async () => {
    const w = world({
      robots: { [A]: { status: 200, text: ROBOTS_OF_A } },
      lanes: { [A]: { lastRequestAt: iso(NOW - 400) } },
    });
    const { sites, report } = await w.find([A]);
    expect(w.calls.requests).toEqual([`https://${A}/robots.txt`]);
    // The gap from the lane's last request, whoever made it.
    expect(w.calls.sleeps).toEqual([GAP - 400]);
    expect(w.calls.noted).toEqual([`${A} ${iso(NOW + GAP - 400)}`]);
    expect(sites.map((s) => s.boardKey)).toEqual([
      `workday:${A}/external_career_site`,
      `workday:${A}/acme_newgradroles`,
      `workday:${A}/acme_internships`,
      `workday:${A}/acme_research`,
      `workday:${A}/subsidiary`,
    ]);
    expect(report).toMatchObject({ hosts: 1, read: 1, sitemaps: 5, found: 5, requests: 1 });
    // The import's checks of these sites ask the cache, not the host again.
    expect(w.cache.get(A)).toContain('D /refreshFacet/');
  });

  it('reads nothing, and asks nothing of the table, with the Workday adapter switched off', async () => {
    const w = world({ adapterOn: false, robots: { [A]: { status: 200, text: ROBOTS_OF_A } } });
    const { sites, report } = await w.find([A, B]);
    expect(sites).toEqual([]);
    expect(report.requests).toBe(0);
    expect(w.calls.requests).toEqual([]);
    expect(w.calls.lanesRead).toEqual([]);
    expect(w.calls.logs).toEqual([
      'The workday adapter is switched off: no Workday site is looked for.',
    ]);
  });

  it('reads nothing when the adapter switched itself off', async () => {
    const w = world({ tripped: true, robots: { [A]: { status: 200, text: ROBOTS_OF_A } } });
    const { sites } = await w.find([A]);
    expect(sites).toEqual([]);
    expect(w.calls.requests).toEqual([]);
  });

  it('refuses to run with the cost mode paused, and stops when it is paused mid-run', async () => {
    const paused = world({ costModes: ['paused'] });
    await expect(paused.find([A])).rejects.toBeInstanceOf(ImportRefused);
    expect(paused.calls.requests).toEqual([]);

    const later = world({
      robots: { [A]: { status: 200, text: ROBOTS_OF_A } },
      costModes: ['normal', 'normal', 'paused'],
    });
    await expect(later.find([A, B])).rejects.toBeInstanceOf(ImportRefused);
    expect(later.calls.requests).toEqual([`https://${A}/robots.txt`]);
  });

  it('obeys robots.txt: a site it disallows to us is not named', async () => {
    const text = `${ROBOTS_OF_A}\nUser-agent: JobDeputyBot\nDisallow: /Acme_Research/\n`;
    const w = world({ robots: { [A]: { status: 200, text } } });
    const { sites, report } = await w.find([A]);
    expect(sites.map((s) => s.boardKey)).not.toContain(`workday:${A}/acme_research`);
    expect(report.dropped.robots).toBe(1);
    // Our own group replaces `*`, so the other four are allowed.
    expect(sites).toHaveLength(4);
  });

  it('a 429 or a 5xx is "not now": the lane waits, nothing is cached, no site is named', async () => {
    const w = world({
      robots: { [A]: { status: 429, retryAfter: '120' }, [B]: { status: 503 } },
    });
    const { sites, report } = await w.find([A, B]);
    expect(sites).toEqual([]);
    expect(report).toMatchObject({ notNow: 2, read: 0, requests: 2 });
    // The site's `Retry-After`, else the default 15 minutes; each host is its own lane.
    expect(w.calls.backOff).toEqual([
      `${A} ${iso(NOW + 120_000)}`,
      // B's request came the step's 2 s gap after A's.
      `${B} ${iso(NOW + 2_000 + 15 * 60_000)}`,
    ]);
    expect(w.cache.size).toBe(0);
  });

  it('asks nothing of a host whose lane is told to wait', async () => {
    const w = world({
      robots: { [A]: { status: 200, text: ROBOTS_OF_A } },
      lanes: { [A]: { waitUntil: iso(NOW + 60_000) } },
    });
    const { sites, report } = await w.find([A]);
    expect(sites).toEqual([]);
    expect(report.notNow).toBe(1);
    expect(w.calls.requests).toEqual([]);
  });

  it('asks nothing of a host whose lane other runners keep claiming (#452)', async () => {
    const w = world({ robots: { [A]: { status: 200, text: ROBOTS_OF_A } } });
    w.deps.lanes.claimRequest = async () => false;
    const { sites, report } = await w.find([A]);
    expect(sites).toEqual([]);
    expect(report.notNow).toBe(1);
    expect(w.calls.requests).toEqual([]);
    // Not a refusal of the data centre's: nothing is remembered of the host.
    expect(w.calls.backOff).toEqual([]);
  });

  it('a timeout or no connection is "not now", and nothing is cached', async () => {
    const w = world({ robots: { [A]: new FetchError('timeout', true) } });
    const { report } = await w.find([A]);
    expect(report.notNow).toBe(1);
    expect(w.cache.size).toBe(0);
    expect(w.calls.backOff).toEqual([]);
  });

  it('a robots.txt that is not there names no site, and is cached as no rules', async () => {
    const w = world({ robots: { [A]: { status: 404 } } });
    const { sites, report } = await w.find([A]);
    expect(sites).toEqual([]);
    expect(report).toMatchObject({ read: 1, noList: 1 });
    expect(w.cache.get(A)).toBe('');
  });

  it('a robots.txt that moved to another host still governs, but its sitemaps are not this company’s', async () => {
    const w = world({ robots: { [A]: { status: 200, text: ROBOTS_OF_A, host: 'other.example' } } });
    const { sites, report } = await w.find([A]);
    expect(sites).toEqual([]);
    expect(report.noList).toBe(1);
    expect(w.cache.get(A)).toContain('D /refreshFacet/');
  });

  it('a redirect to a host we never read is refused before its request', async () => {
    const w = world({ robots: { [A]: new RefusedHostError('www.linkedin.com') } });
    const { sites, report } = await w.find([A]);
    expect(sites).toEqual([]);
    expect(report.neverRead).toBe(1);
    expect(w.calls.requests).toEqual([]);
  });

  it('keeps to the run’s caps on hosts and sites', async () => {
    const many = Array.from(
      { length: 30 },
      (_, i) => `Sitemap: https://${B}/Site${i}/siteMap.xml`,
    ).join('\n');
    const w = world({
      robots: { [A]: { status: 200, text: ROBOTS_OF_A }, [B]: { status: 200, text: many } },
    });
    // One host a run: the other waits for the next run.
    const one = await w.find([A, B], { maxHosts: 1, maxSites: 500 });
    expect(one.report).toMatchObject({ read: 1, overRun: 1, requests: 1 });
    // Seven sites a run: the first host's five, then two of the next; then the run stops.
    const seven = await world({
      robots: { [A]: { status: 200, text: ROBOTS_OF_A }, [B]: { status: 200, text: many } },
    }).find([A, B, 'corp.wd1.myworkdayjobs.com'], { maxHosts: 100, maxSites: 7 });
    expect(seven.sites).toHaveLength(7);
    expect(seven.report).toMatchObject({ read: 2, overRun: 1, requests: 2 });
    // And never more than the host's own cap.
    const capped = await world({ robots: { [B]: { status: 200, text: many } } }).find([B]);
    expect(capped.sites).toHaveLength(10);
    expect(capped.report.dropped.over_cap).toBe(20);
  });
});

function importWorld(stored: Set<string>) {
  const checked: string[] = [];
  const deps: ImportDeps = {
    check: async (candidate) => {
      checked.push(candidate.boardKey);
      return {
        check: { verdict: 'pass', size: 20, newestPostedAt: iso(NOW - 86_400_000) },
        requests: 1,
      };
    },
    results: { read: async () => [], append: async () => {} },
    boards: {
      addBoard: async (b) => {
        if (stored.has(b.boardKey)) return 'exists';
        stored.add(b.boardKey);
        return 'added';
      },
      getBoard: async (key) =>
        stored.has(key)
          ? ({ boardKey: key } as Awaited<ReturnType<ImportDeps['boards']['getBoard']>>)
          : undefined,
      boardCount: async () => stored.size,
    },
    maxBoards: 1_000,
    costMode: async () => 'normal',
    tripped: async () => false,
    adapterOn: () => true,
    now: () => new Date(NOW),
    log: () => {},
  };
  return { deps, checked };
}
describe('a Workday company’s sites join as any board (#388)', () => {
  const board = (url: string) => candidateOf(url) as BoardCandidate;

  it('an opted-out board keeps its whole host unread, before any request', async () => {
    const seeds = workdaySeedHosts(
      [board(`https://${A}/External_Career_Site`), board(`https://${B}/External`)],
      [{ boardKey: `workday:${A}/subsidiary`, status: 'opted_out' }],
    );
    const w = world({
      robots: { [A]: { status: 200, text: ROBOTS_OF_A }, [B]: { status: 404 } },
    });
    await w.find(seeds.hosts);
    expect(w.calls.requests).toEqual([`https://${B}/robots.txt`]);
    // A's lane is never read; B's once before the host, and once for its one slot (#452).
    expect(w.calls.lanesRead).toEqual([B, B]);
  });

  it('adds each site once, through the import’s own check; a second run adds nothing', async () => {
    const stored = new Set([`workday:${A}/external_career_site`]);
    const options = { write: true, recheckAfterMs: 0, hostsAtOnce: 3 };

    const first = await world({ robots: { [A]: { status: 200, text: ROBOTS_OF_A } } }).find([A]);
    const one = importWorld(stored);
    const report = await runImport(one.deps, first.sites, options);
    // The board the company was known by is held, so not checked again.
    expect(report).toMatchObject({ candidates: 4, held: 1, checked: 4, added: 4 });
    expect(one.checked).not.toContain(`workday:${A}/external_career_site`);
    expect(stored.size).toBe(5);

    const second = await world({ robots: { [A]: { status: 200, text: ROBOTS_OF_A } } }).find([A]);
    const two = importWorld(stored);
    const again = await runImport(two.deps, second.sites, options);
    expect(again).toMatchObject({ candidates: 0, held: 5, checked: 0, added: 0 });
    expect(two.checked).toEqual([]);
    expect(stored.size).toBe(5);
  });
});

describe('review round 1 (#388)', () => {
  const C = 'corp.wd5.myworkdayjobs.com';
  const lines = (host: string, n: number) =>
    Array.from({ length: n }, (_, i) => `Sitemap: https://${host}/Site${i}/siteMap.xml`).join('\n');

  it('a second run moves on: hosts the step read within 7 days are not asked again, held sites fill no cap', async () => {
    const w = world({
      robots: {
        [A]: { status: 200, text: ROBOTS_OF_A },
        [B]: { status: 200, text: lines(B, 15) },
        [C]: { status: 200, text: lines(C, 3) },
      },
    });
    const first = await w.find([A, B, C], { maxHosts: 100, maxSites: 7 });
    expect(first.sites).toHaveLength(7);
    expect(w.calls.requests).toEqual([`https://${A}/robots.txt`, `https://${B}/robots.txt`]);
    // The first run's sites were added.
    const held = new Set(first.sites.map((s) => s.boardKey));
    const second = await w.find([A, B, C], {
      maxHosts: 100,
      maxSites: 7,
      isHeld: (key) => held.has(key),
    });
    // No second request to A or B: the step read them (`SITES#`) within 7 days.
    expect(w.calls.requests).toEqual([
      `https://${A}/robots.txt`,
      `https://${B}/robots.txt`,
      `https://${C}/robots.txt`,
    ]);
    expect(second.sites.map((s) => s.boardKey)).toEqual(
      [0, 1, 2].map((i) => `workday:${C}/site${i}`),
    );
    expect(second.report.recent).toBe(2);

    // When B's turn comes again: its held sites are their own drop, so the rest come.
    const later = world({ robots: { [B]: { status: 200, text: lines(B, 15) } } });
    const known = new Set([
      ...held,
      ...Array.from({ length: 8 }, (_, i) => `workday:${B}/site${i}`),
    ]);
    const third = await later.find([B], {
      maxHosts: 100,
      maxSites: 500,
      isHeld: (key) => known.has(key),
    });
    expect(third.sites.map((s) => s.boardKey)).toEqual(
      [8, 9, 10, 11, 12, 13, 14].map((i) => `workday:${B}/site${i}`),
    );
    expect(third.report.dropped.held).toBe(8);
  });

  it('keeps one gap of at least 2 s between any two requests, whatever host they go to', async () => {
    const w = world({
      robots: { [A]: { status: 404 }, [B]: { status: 404 }, [C]: { status: 404 } },
    });
    await w.find([A, B, C]);
    expect(w.calls.requests).toHaveLength(3);
    expect(w.calls.sleeps).toEqual([2_000, 2_000]);
    expect(w.calls.noted.map((n) => n.split(' ')[1])).toEqual([
      iso(NOW),
      iso(NOW + 2_000),
      iso(NOW + 4_000),
    ]);
  });

  it('stops a data centre after three 429s in a row, with no fourth request there', async () => {
    const wd5 = ['a1', 'a2', 'a3', 'a4'].map((t) => `${t}.wd5.myworkdayjobs.com`);
    const wd1 = ['b1', 'b2'].map((t) => `${t}.wd1.myworkdayjobs.com`);
    const hosts = [wd1[0], ...wd5, wd1[1]] as string[];
    const w = world({
      robots: {
        ...Object.fromEntries(wd5.map((h) => [h, { status: 429 }])),
        ...Object.fromEntries(wd1.map((h) => [h, { status: 404 }])),
      },
    });
    const { report } = await w.find(hosts);
    // Data centres take turns (round 2): wd1, wd5, wd1, wd5, wd5; the fourth wd5 host is not asked.
    expect(w.calls.requests).toEqual(
      [wd1[0], wd5[0], wd1[1], wd5[1], wd5[2]].map((h) => `https://${h}/robots.txt`),
    );
    expect(report.notNow).toBe(4);
  });

  it('asks before each host whether the adapter switched itself off', async () => {
    const w = world({
      tripped: [false, false, true],
      robots: { [A]: { status: 404 }, [B]: { status: 404 } },
    });
    await w.find([A, B]);
    expect(w.calls.requests).toEqual([`https://${A}/robots.txt`]);
  });

  it('refuses to run when a row it cannot read looks like a Workday key', () => {
    expect(() => refuseUnreadableWorkday(['LANE#x', 'greenhouse:Acme'])).not.toThrow();
    expect(() => refuseUnreadableWorkday(['Workday:acme.wd5.myworkdayjobs.com/External'])).toThrow(
      /Workday:acme\.wd5\.myworkdayjobs\.com\/External/,
    );
    expect(() => refuseUnreadableWorkday(['Workday:x'])).toThrow(ImportRefused);
  });

  it('on a prod stack, any run that looks for sites needs --write-prod, a dry run too', () => {
    expect(() => refuseProdSites('jobdeputy-prod-iad', true, false)).toThrow(ImportRefused);
    expect(() => refuseProdSites('jobdeputy-prod-iad', true, true)).not.toThrow();
    expect(() => refuseProdSites('jobdeputy-dev-iad', true, false)).not.toThrow();
    expect(() => refuseProdSites('jobdeputy-prod-iad', false, false)).not.toThrow();
  });
});

describe('review round 2 (#388)', () => {
  const DAY = 86_400_000;
  const on = (dc: string, ...tenants: string[]) =>
    tenants.map((t) => `${t}.${dc}.myworkdayjobs.com`);
  const robotsOf = (hosts: string[], answer: RobotsAnswer | Error) =>
    Object.fromEntries(hosts.map((h) => [h, answer]));
  const asked = (w: { calls: { requests: string[] } }) =>
    w.calls.requests.map((url) => new URL(url).hostname);

  it('runs a day apart get past the first maxHosts hosts: the step remembers what it read', async () => {
    const hosts = on('wd5', 'h1', 'h2', 'h3', 'h4');
    const memory = new Map<string, SitesMemoryEntry>();
    const first = world({ memory, robots: robotsOf(hosts, { status: 404 }) });
    await first.find(hosts, { maxHosts: 2, maxSites: 500 });
    expect(asked(first)).toEqual(hosts.slice(0, 2));
    expect([...memory.keys()]).toEqual(hosts.slice(0, 2));
    // More than 24 hours later, with no ROBOTS# left: the hosts never read come first.
    const second = world({
      memory,
      start: NOW + 25 * 3_600_000,
      robots: robotsOf(hosts, { status: 404 }),
    });
    const { report } = await second.find(hosts, { maxHosts: 2, maxSites: 500 });
    expect(asked(second)).toEqual(hosts.slice(2));
    // A week after a host was read, its turn comes again, the longest unread first.
    const third = world({ memory, start: NOW + 8 * DAY, robots: robotsOf(hosts, { status: 404 }) });
    await third.find(hosts, { maxHosts: 2, maxSites: 500 });
    expect(asked(third)).toEqual(hosts.slice(0, 2));
    // In the second run the first two hosts were read within the week: not asked.
    expect(report.recent).toBe(2);
  });

  it('a host with a fresh ROBOTS# entry (a visit’s) but no SITES# is read: the cache holds no Sitemap lines', async () => {
    const w = world({
      cached: { [A]: 'D /refreshFacet/' },
      robots: { [A]: { status: 200, text: ROBOTS_OF_A } },
    });
    const { sites, report } = await w.find([A]);
    expect(asked(w)).toEqual([A]);
    expect(sites).toHaveLength(5);
    expect(report.recent).toBe(0);
  });

  it('remembers a host only when its robots.txt was read: not after a 429, a 5xx or a timeout', async () => {
    const w = world({
      robots: {
        ...robotsOf(on('wd1', 'ok'), { status: 200, text: '' }),
        ...robotsOf(on('wd3', 'gone'), { status: 404 }),
        ...robotsOf(on('wd5', 'slow'), { status: 429 }),
        ...robotsOf(on('wd12', 'down'), { status: 503 }),
        ...robotsOf(on('wd103', 'lost'), new FetchError('timeout', true)),
      },
    });
    await w.find([
      ...on('wd1', 'ok'),
      ...on('wd3', 'gone'),
      ...on('wd5', 'slow'),
      ...on('wd12', 'down'),
      ...on('wd103', 'lost'),
    ]);
    const read = [...w.memory].filter(([, e]) => e.checkedAt !== undefined).map(([h]) => h);
    expect(read.sort()).toEqual([...on('wd3', 'gone'), ...on('wd1', 'ok')].sort());
    // Round 3: a refusal is kept apart (`refusedAt`), and the host still counts as never read.
    const refused = [...w.memory].filter(([, e]) => e.refusedAt !== undefined).map(([h]) => h);
    expect(refused.sort()).toEqual(
      [...on('wd5', 'slow'), ...on('wd12', 'down'), ...on('wd103', 'lost')].sort(),
    );
    expect(w.memory.get(on('wd5', 'slow')[0] as string)?.checkedAt).toBeUndefined();
  });

  it('counts timeouts and lost connections as refusals: 429, 429, timeout stops a data centre', async () => {
    const hosts = on('wd5', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9');
    const answers: (RobotsAnswer | Error)[] = [
      { status: 429 },
      { status: 429 },
      new FetchError('timeout', true),
    ];
    const w = world({
      robots: Object.fromEntries(hosts.map((h, i) => [h, answers[i % 3] as RobotsAnswer | Error])),
    });
    const { report } = await w.find(hosts);
    expect(asked(w)).toEqual(hosts.slice(0, 3));
    expect(report.stoppedDataCentres).toEqual(['wd5']);
    expect(report.notNow).toBe(9);

    const lost = world({
      robots: robotsOf(hosts, new FetchError('unreachable', true)),
    });
    await lost.find(hosts);
    expect(asked(lost)).toEqual(hosts.slice(0, 3));
  });

  it('only a real answer that is not 429 or 5xx starts the count again', async () => {
    const hosts = on('wd5', 'a1', 'a2', 'a3', 'a4', 'a5');
    const w = world({
      robots: {
        [hosts[0] as string]: { status: 429 },
        [hosts[1] as string]: { status: 429 },
        [hosts[2] as string]: { status: 404 },
        [hosts[3] as string]: { status: 429 },
        [hosts[4] as string]: { status: 429 },
      },
    });
    await w.find(hosts);
    expect(asked(w)).toEqual(hosts);
  });

  it('a stopped data centre does not stop the others, and data centres take turns', async () => {
    const wd5 = on('wd5', 'a1', 'a2', 'a3', 'a4');
    const wd12 = on('wd12', 'd', 'e');
    const w = world({
      robots: { ...robotsOf(wd5, { status: 429 }), ...robotsOf(wd12, { status: 404 }) },
    });
    const { report } = await w.find([...wd5, ...wd12]);
    expect(asked(w)).toEqual([wd5[0], wd12[0], wd5[1], wd12[1], wd5[2]]);
    expect(report).toMatchObject({ read: 2, notNow: 4, stoppedDataCentres: ['wd5'] });
  });

  it('tells the operator how to fix a row it cannot read, and the key rule', () => {
    expect(() => refuseUnreadableWorkday(['Workday:acme.wd5.myworkdayjobs.com/External'])).toThrow(
      /fix or delete each row.*opt-out.*lowercase/s,
    );
  });

  it('a stack named for prod by any dash-separated part needs --write-prod', () => {
    expect(isProdStack('jobdeputy-prod')).toBe(true);
    expect(isProdStack('jobdeputy-prod-iad')).toBe(true);
    expect(isProdStack('jobdeputy-dev-iad')).toBe(false);
    expect(isProdStack('jobdeputy-production-iad')).toBe(false);
    expect(() => refuseProdSites('jobdeputy-prod', true, false)).toThrow(ImportRefused);
    expect(() => refuseProdWrite('jobdeputy-prod', true, false)).toThrow(ImportRefused);
  });
});

describe('review round 3 (#388)', () => {
  const on = (dc: string, ...tenants: string[]) =>
    tenants.map((t) => `${t}.${dc}.myworkdayjobs.com`);
  const asked = (w: { calls: { requests: string[] } }) =>
    w.calls.requests.map((url) => new URL(url).hostname);

  it('a dry run remembers nothing, so the --write run after it still finds and adds the sites', async () => {
    const memory = new Map<string, SitesMemoryEntry>();
    const robots = { [A]: { status: 200, text: ROBOTS_OF_A }, [B]: { status: 429 } };
    const dry = world({ memory, robots });
    const looked = await dry.find([A, B], { maxHosts: 100, maxSites: 500, write: false });
    expect(looked.sites).toHaveLength(5);
    expect(memory.size).toBe(0);

    const stored = new Set([`workday:${A}/external_career_site`]);
    const wet = world({ memory, start: NOW + 60_000, robots });
    const found = await wet.find([A, B], { maxHosts: 100, maxSites: 500, write: true });
    expect(asked(wet)).toEqual([A, B]);
    expect(found.report.recent).toBe(0);
    const added = await runImport(importWorld(stored).deps, found.sites, {
      write: true,
      recheckAfterMs: 0,
      hostsAtOnce: 3,
    });
    expect(added).toMatchObject({ added: 4 });
    expect(memory.get(A)?.checkedAt).toBeDefined();
  });

  it('hosts that keep refusing go behind the ones never tried, so a centre’s later hosts are reached', async () => {
    const memory = new Map<string, SitesMemoryEntry>();
    const wd5 = on('wd5', 'a1', 'a2', 'a3', 'a4', 'a5');
    const robots = {
      ...Object.fromEntries(wd5.slice(0, 3).map((h) => [h, { status: 429 }])),
      ...Object.fromEntries(wd5.slice(3).map((h) => [h, { status: 404 }])),
    };
    const first = world({ memory, robots });
    await first.find(wd5);
    expect(asked(first)).toEqual(wd5.slice(0, 3));
    expect(memory.get(wd5[0] as string)).toEqual({ refusedAt: iso(NOW) });

    const next = world({ memory, start: NOW + 86_400_000, robots });
    await next.find(wd5);
    // Never tried first (a4, a5), then the refused ones, longest ago first.
    expect(asked(next)).toEqual([wd5[3], wd5[4], wd5[0], wd5[1], wd5[2]]);
  });
});
