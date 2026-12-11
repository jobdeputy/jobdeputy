import {
  BACKOFF,
  type BoardCandidate,
  backoffUntil,
  encodeRules,
  isNeverRead,
  laneWaitMs,
  MAX_CACHED_RULES,
  noSiteDrops,
  type RobotsCache,
  robotsRules,
  robotsWithinLimit,
  type SiteDrop,
  WORKDAY_SITES_LIMITS,
  workdaySitesFromRobots,
} from '@jobdeputy/catalog';
import type { CatalogVisitStore } from '@jobdeputy/db';
import type { CostMode } from '@jobdeputy/shared';
import { ImportRefused } from './catalog-import.js';
import type { VisitFetcher, VisitFetchHooks } from './catalog-visit.js';
import { FetchError, RefusedHostError } from './fetch/fetcher.js';

/**
 * #388 (docs/runbooks/catalog.md, "A Workday company's other sites"): the board import's step
 * that finds a Workday company's other public sites. For each tenant host it reads one file,
 * `https://<host>/robots.txt`, through the visits' fetcher (the honest user agent, the never-read
 * list on every hop), with the Workday adapter's gap kept from the stack's last request to that
 * host (`LANE#<host>`), and caches its rules as a visit does (`ROBOTS#<host>`). Its `Sitemap:`
 * lines name the company's sites (`workdaySitesFromRobots`). It reads nothing else: a site found
 * is only a candidate, which the import then checks and adds as any other board (#387).
 *
 * Nothing is read unless the Workday adapter is switched on (and has not switched itself off),
 * and never with the cost mode `paused`.
 */

export interface SitesDeps {
  lanes: Pick<CatalogVisitStore, 'lane' | 'noteRequest' | 'backOff'>;
  robots: RobotsCache;
  /** The visits' fetcher (`catalogFetcher`), with this step's hooks. */
  fetcher: (hooks: VisitFetchHooks) => VisitFetcher;
  /** The Workday adapter's switch is on. */
  adapterOn: boolean;
  /** The Workday adapter switched itself off (`ADAPTER#workday`). */
  tripped: () => Promise<boolean>;
  costMode: () => Promise<CostMode>;
  /** The gap between two requests to one Workday host (`adapterGapMs`). */
  gapMs: number;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
}

export interface SitesOptions {
  /** Hosts whose robots.txt this run reads at most. */
  maxHosts: number;
  /** New sites this run brings at most. */
  maxSites: number;
}

export interface SitesReport {
  /** Hosts given, and those whose robots.txt was read (answered, whatever the answer). */
  hosts: number;
  read: number;
  /** Not read: the host asked us to wait, did not answer, or answered 429 or a 5xx. */
  notNow: number;
  /** robots.txt not there (a 4xx), or one that moved to another host: it names no site here. */
  noList: number;
  /** Not read: the never-read list (also on a redirect). */
  neverRead: number;
  /** Not read because the run's caps were reached. */
  overRun: number;
  sitemaps: number;
  /** Sites found, as candidates for the import. */
  found: number;
  dropped: Record<SiteDrop, number>;
  requests: number;
}

/** Why the step read nothing at all, or undefined when it may read. */
export async function sitesBlockedBy(
  deps: Pick<SitesDeps, 'adapterOn' | 'tripped' | 'costMode'>,
): Promise<'adapter_off' | 'adapter_tripped' | 'cost_paused' | undefined> {
  if (!deps.adapterOn) return 'adapter_off';
  if (await deps.tripped()) return 'adapter_tripped';
  if ((await deps.costMode()) === 'paused') return 'cost_paused';
  return undefined;
}

export async function findWorkdaySites(
  deps: SitesDeps,
  hosts: readonly string[],
  options: SitesOptions,
): Promise<{ sites: BoardCandidate[]; report: SitesReport }> {
  const report: SitesReport = {
    hosts: hosts.length,
    read: 0,
    notNow: 0,
    noList: 0,
    neverRead: 0,
    overRun: 0,
    sitemaps: 0,
    found: 0,
    dropped: noSiteDrops(),
    requests: 0,
  };
  const sites: BoardCandidate[] = [];
  const blocked = await sitesBlockedBy(deps);
  if (blocked === 'cost_paused') {
    throw new ImportRefused('The cost mode is paused: nothing is read (docs/runbooks/catalog.md).');
  }
  if (blocked !== undefined) {
    deps.log(
      blocked === 'adapter_off'
        ? 'The workday adapter is switched off: no Workday site is looked for.'
        : 'The workday adapter switched itself off: no Workday site is looked for.',
    );
    return { sites, report };
  }

  let attempted = 0;
  for (const [i, host] of hosts.entries()) {
    if (attempted >= options.maxHosts || sites.length >= options.maxSites) {
      report.overRun += hosts.length - i;
      deps.log(`The run's caps are reached: ${hosts.length - i} hosts left for the next run.`);
      break;
    }
    // Checked before any request, as every reader does (the fetcher refuses it too).
    if (isNeverRead(host)) {
      report.neverRead += 1;
      continue;
    }
    // The cost mode set to `paused` while the run goes on stops it.
    if ((await deps.costMode()) === 'paused') {
      throw new ImportRefused(
        'The cost mode was set to paused: the run stopped before adding any site.',
      );
    }
    attempted += 1;
    const room = Math.min(WORKDAY_SITES_LIMITS.sitesPerHost, options.maxSites - sites.length);
    const outcome = await readHost(deps, host, room);
    report.requests += outcome.requests;
    if (outcome.kind === 'not_now') report.notNow += 1;
    else if (outcome.kind === 'never_read') report.neverRead += 1;
    else {
      report.read += 1;
      if (outcome.kind === 'no_list') report.noList += 1;
      else {
        report.sitemaps += outcome.found.sitemaps;
        for (const [why, n] of Object.entries(outcome.found.dropped)) {
          report.dropped[why as SiteDrop] += n;
        }
        sites.push(...outcome.found.sites);
      }
    }
    deps.log(describe(host, outcome));
  }
  report.found = sites.length;
  return { sites, report };
}

type HostOutcome = { requests: number } & (
  | { kind: 'not_now'; code: string }
  | { kind: 'never_read' }
  | { kind: 'no_list'; code: string }
  | { kind: 'listed'; found: ReturnType<typeof workdaySitesFromRobots> }
);

/** One host: its robots.txt, read once. Only a fault of ours (the stack's table) throws. */
async function readHost(deps: SitesDeps, host: string, room: number): Promise<HostOutcome> {
  let requests = 0;
  // A host that asked the stack to wait is not asked again here either.
  const lane = await deps.lanes.lane(host);
  const start = deps.now();
  const until = Date.parse(lane?.waitUntil ?? '');
  if (until > start.getTime() && until <= start.getTime() + BACKOFF.maxMs) {
    return { kind: 'not_now', code: 'lane_waiting', requests };
  }
  let freeAt =
    start.getTime() +
    laneWaitMs(
      lane?.lastRequestAt !== undefined ? { lastRequestAt: lane.lastRequestAt } : undefined,
      deps.gapMs,
      start,
    );
  const fetcher = deps.fetcher({
    // Before every request that goes out, a redirect's hops too: the gap, then the lane's note.
    beforeRequest: async () => {
      const wait = freeAt - deps.now().getTime();
      if (wait > 0) await deps.sleep(wait);
      const sent = deps.now();
      freeAt = sent.getTime() + deps.gapMs;
      requests += 1;
      await deps.lanes.noteRequest(host, sent);
    },
    // Only robots.txt is asked for, and robots.txt is always allowed.
    allows: async () => {},
  });

  let answer: Awaited<ReturnType<VisitFetcher['fetchRobots']>>;
  try {
    answer = await fetcher.fetchRobots(`https://${host}/robots.txt`);
  } catch (error) {
    if (error instanceof RefusedHostError) return { kind: 'never_read', requests };
    // A timeout, no connection, a TLS failure: not judged, nothing is cached.
    if (error instanceof FetchError) return { kind: 'not_now', code: error.code, requests };
    throw error;
  }
  if (answer.status === 429 || answer.status >= 500) {
    // Only this host's own answer makes its lane wait, as a visit's.
    if (answer.host === host) {
      await deps.lanes.backOff(host, backoffUntil(deps.now(), answer.retryAfter));
    }
    return { kind: 'not_now', code: `http_${answer.status}`, requests };
  }
  const ok = answer.status >= 200 && answer.status < 300;
  const text = ok ? robotsWithinLimit(answer.text, answer.truncated) : '';
  const rules = robotsRules(text);
  // Cached as a visit caches it (`robotsVerdict`), so the import's checks of these sites ask the
  // cache instead of the host again. A cache that fails is skipped.
  const encoded = encodeRules(rules);
  if (encoded.length <= MAX_CACHED_RULES) {
    await Promise.resolve()
      .then(() => deps.robots.put(host, encoded))
      .catch(() => undefined);
  }
  if (!ok) return { kind: 'no_list', code: `http_${answer.status}`, requests };
  // A robots.txt that moved to another host still governs this one, but its sitemaps are not
  // this company's.
  if (answer.host !== host) return { kind: 'no_list', code: 'moved', requests };
  return { kind: 'listed', found: workdaySitesFromRobots(host, text, rules, room), requests };
}

function describe(host: string, outcome: HostOutcome): string {
  switch (outcome.kind) {
    case 'not_now':
      return `not_now  ${host}  ${outcome.code}`;
    case 'never_read':
      return `refused  ${host}  never_read`;
    case 'no_list':
      return `no list  ${host}  ${outcome.code}`;
    case 'listed':
      return `listed   ${host}  ${outcome.found.sitemaps} sitemaps, ${outcome.found.sites.length} sites`;
  }
}
