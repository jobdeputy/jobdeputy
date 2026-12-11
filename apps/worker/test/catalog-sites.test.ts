import { readFileSync } from 'node:fs';
import { type BoardCandidate, candidateOf, workdaySeedHosts } from '@jobdeputy/catalog';
import type { CostMode } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import { type ImportDeps, ImportRefused, runImport } from '../src/catalog-import.js';
import { findWorkdaySites, type SitesDeps } from '../src/catalog-sites.js';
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
  tripped?: boolean;
  costModes?: CostMode[];
}

function world(given: World = {}) {
  let clock = NOW;
  const calls = {
    requests: [] as string[],
    sleeps: [] as number[],
    noted: [] as string[],
    backOff: [] as string[],
    lanesRead: [] as string[],
    logs: [] as string[],
  };
  const cache = new Map<string, string>();
  const modes = [...(given.costModes ?? [])];
  const deps: SitesDeps = {
    lanes: {
      lane: async (host) => {
        calls.lanesRead.push(host);
        return given.lanes?.[host];
      },
      noteRequest: async (host, at) => {
        calls.noted.push(`${host} ${at.toISOString()}`);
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
    tripped: async () => given.tripped ?? false,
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
    find: (hosts: string[], options = { maxHosts: 100, maxSites: 500 }) =>
      findWorkdaySites(deps, hosts, options),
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
      `${B} ${iso(NOW + 15 * 60_000)}`,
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

describe('a Workday company’s sites join as any board (#388)', () => {
  const board = (url: string) => candidateOf(url) as BoardCandidate;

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
    expect(w.calls.lanesRead).toEqual([B]);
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
