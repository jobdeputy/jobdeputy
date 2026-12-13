import {
  BACKOFF,
  type BoardCandidate,
  backoffUntil,
  encodeRules,
  isNeverRead,
  MAX_CACHED_RULES,
  noSiteDrops,
  type RobotsCache,
  robotsRules,
  robotsWithinLimit,
  type SiteDrop,
  WORKDAY_SITES_LIMITS,
  workdayDataCentre,
  workdayLookalikes,
  workdaySitesFromRobots,
  workdaySitesOrder,
} from '@jobdeputy/catalog';
import type { CatalogSitesMemory, CatalogVisitStore } from '@jobdeputy/db';
import type { CostMode } from '@jobdeputy/shared';
import { ImportRefused, isProdStack } from './catalog-import.js';
import { LaneRefusedError, takeLaneSlot } from './catalog-lane.js';
import type { VisitFetcher, VisitFetchHooks } from './catalog-visit.js';
import { FetchError, RefusedHostError } from './fetch/fetcher.js';

/**
 * #388 (docs/runbooks/catalog.md, "A Workday company's other sites"): the board import's step
 * that finds a Workday company's other public sites. For each tenant host it reads one file,
 * `https://<host>/robots.txt`, through the visits' fetcher (the honest user agent, the never-read
 * list on every hop), and caches its rules as a visit does (`ROBOTS#<host>`). Its `Sitemap:`
 * lines name the company's sites (`workdaySitesFromRobots`). It reads nothing else: a site found
 * is only a candidate, which the import then checks and adds as any other board (#387).
 *
 * Which hosts, in what order: a `--write` run remembers when it read each host itself
 * (`SITES#<host>` `checkedAt`, 30 days, written only when robots.txt answered) and when a host
 * last refused it (`refusedAt`); a dry run remembers nothing, so the write run after it reads the
 * same hosts. It asks the hosts never tried first, then those that refused longest ago, then the
 * longest unread, the data centres taking turns, and none it read within a week, so runs a day
 * apart move through every host. The robots.txt cache (`ROBOTS#`, rules only, refreshed by
 * every visit) cannot say which sites a host lists, so it never makes a host skipped.
 *
 * Pacing: the Workday adapter's gap from the stack's last request to the host, a slot claimed
 * on its lane (`LANE#<host>`) before each request so visits and checks running at the same
 * time keep it too (#452), and one gap of at least 2 s between any two requests of the step,
 * whatever the host (every tenant is its own lane, but a data centre's tenants answer from one
 * place). Three refusals in a row from one data centre (a 429, a 5xx, a timeout, no
 * connection) stop the step there; the other data centres go on.
 *
 * Nothing is read unless the Workday adapter is switched on (and has not switched itself off,
 * asked before each host), and never with the cost mode `paused`.
 */

export interface SitesDeps {
  lanes: Pick<CatalogVisitStore, 'lane' | 'claimRequest' | 'backOff'>;
  robots: RobotsCache;
  /** The step's own memory of the hosts it read or that refused it (`SITES#<host>`). */
  memory: Pick<CatalogSitesMemory, 'read' | 'note' | 'noteRefused'>;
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
  /** A `--write` run: only then does the step remember a host (`SITES#`). */
  write: boolean;
  /** A board the catalog holds (any status): not new, so outside both caps. */
  isHeld?: (boardKey: string) => boolean;
}

export interface SitesReport {
  /** Hosts given, and those whose robots.txt was read (answered, whatever the answer). */
  hosts: number;
  read: number;
  /** Not asked: the step read its robots.txt within the last week (`SITES#`). */
  recent: number;
  /**
   * Not read: the host asked us to wait, did not answer, or answered 429 or a 5xx; or its data
   * centre was stopped after refusals.
   */
  notNow: number;
  /** robots.txt not there (a 4xx), or one that moved to another host: it names no site here. */
  noList: number;
  /** Not read: the never-read list (also on a redirect). */
  neverRead: number;
  /** Not read because the run's caps were reached, or the adapter switched itself off. */
  overRun: number;
  /** Data centres stopped after refusals in a row. */
  stoppedDataCentres: string[];
  sitemaps: number;
  /** New sites found, as candidates for the import. */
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

/** The step's least time between two requests. */
export function stepGapMs(gapMs: number): number {
  return Math.max(gapMs, WORKDAY_SITES_LIMITS.minGapMs);
}

/**
 * The least time a run of `hosts` hosts takes, one request each, a step's gap apart. A host that
 * does not answer takes longer (up to the fetcher's timeout).
 */
export function sitesRunMs(hosts: number, gapMs: number): number {
  return Math.max(0, hosts - 1) * stepGapMs(gapMs);
}

/**
 * A row of the board table that looks like a Workday key but is not one (a key typed by hand in
 * mixed case): an opt-out it holds would not be seen, so the step refuses to run.
 */
export function refuseUnreadableWorkday(unreadable: readonly string[]): void {
  const rows = workdayLookalikes(unreadable);
  if (rows.length === 0) return;
  throw new ImportRefused(
    `The board table has rows that look like Workday boards but are not keys a board may have: ` +
      `${JSON.stringify(rows)}. A key is lowercase, with no spaces, as the runbook's opt-out step ` +
      'gives it (docs/data-model.md section 19). An opt-out among these would not be seen, so ' +
      'nothing is read: fix or delete each row; if it records an opt-out, write it again with the ' +
      "runbook's opt-out step (scripts/catalog-opt-out.sh), key in lowercase, then run again.",
  );
}

/**
 * Looking for sites on a prod stack needs `--write-prod`, a dry run too: a dry run still asks the
 * sites and writes the stack's `LANE#` and `ROBOTS#` items.
 */
export function refuseProdSites(stack: string, sites: boolean, writeProd: boolean): void {
  if (isProdStack(stack) && sites && !writeProd) {
    throw new ImportRefused(
      `${stack} is a prod stack: looking for Workday sites there needs --write-prod, a dry run too.`,
    );
  }
}

/** What a data centre's refusal is: a 429 or a 5xx, a timeout, no connection, a TLS failure. */
const REFUSAL_CODES: ReadonlySet<string> = new Set(['timeout', 'unreachable', 'tls_error']);

export async function findWorkdaySites(
  deps: SitesDeps,
  given: readonly string[],
  options: SitesOptions,
): Promise<{ sites: BoardCandidate[]; report: SitesReport }> {
  const report: SitesReport = {
    hosts: given.length,
    read: 0,
    recent: 0,
    notNow: 0,
    noList: 0,
    neverRead: 0,
    overRun: 0,
    stoppedDataCentres: [],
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

  // Never read first, then the longest unread; none read within the week.
  const { due: hosts, recent } = workdaySitesOrder(
    given,
    await deps.memory.read(given),
    deps.now(),
  );
  report.recent = recent.length;

  const isHeld = options.isHeld ?? (() => false);
  const pace = { freeAt: Number.NEGATIVE_INFINITY, gapMs: stepGapMs(deps.gapMs) };
  const refusals = new Map<string, number>();
  const stopped = new Set<string>();
  let attempted = 0;
  for (const [i, host] of hosts.entries()) {
    const left = hosts.length - i;
    if (attempted >= options.maxHosts || sites.length >= options.maxSites) {
      report.overRun += left;
      deps.log(`The run's caps are reached: ${left} hosts left for the next run.`);
      break;
    }
    // Checked before any request, as every reader does (the fetcher refuses it too).
    if (isNeverRead(host)) {
      report.neverRead += 1;
      continue;
    }
    // A stopped data centre's hosts wait for a later run; the others go on.
    const centre = workdayDataCentre(host) ?? host;
    if (stopped.has(centre)) {
      report.notNow += 1;
      continue;
    }
    // The cost mode set to `paused` while the run goes on stops it.
    if ((await deps.costMode()) === 'paused') {
      throw new ImportRefused(
        'The cost mode was set to paused: the run stopped before adding any site.',
      );
    }
    // An adapter that switched itself off while the run goes on stops it too.
    if (await deps.tripped()) {
      report.overRun += left;
      deps.log(`The workday adapter switched itself off: ${left} hosts left unread.`);
      break;
    }
    attempted += 1;
    const room = Math.min(WORKDAY_SITES_LIMITS.sitesPerHost, options.maxSites - sites.length);
    const outcome = await readHost(deps, host, room, pace, isHeld);
    report.requests += outcome.requests;
    if (outcome.kind === 'not_now') report.notNow += 1;
    else if (outcome.kind === 'never_read') report.neverRead += 1;
    else {
      report.read += 1;
      // robots.txt answered: the step has read this host (a 429, a 5xx or no answer has not).
      // Only a `--write` run remembers it: a dry run adds nothing, so the write run after it
      // must still read the host.
      if (options.write) await deps.memory.note(host, deps.now());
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

    // Refusals in a row, per data centre. Only a real answer that is not a refusal starts the
    // count again; a lane already waiting, or a never-read redirect, neither counts nor resets.
    if (outcome.kind === 'not_now' && outcome.refused) {
      // Remembered apart (`refusedAt`), so the host goes behind those never tried next time.
      if (options.write) await deps.memory.noteRefused(host, deps.now());
      const count = (refusals.get(centre) ?? 0) + 1;
      refusals.set(centre, count);
      if (count >= WORKDAY_SITES_LIMITS.refusalsPerDataCentre) {
        stopped.add(centre);
        report.stoppedDataCentres.push(centre);
        deps.log(
          `${centre} refused ${count} times in a row: its other hosts wait for a later run.`,
        );
      }
    } else if (outcome.kind === 'listed' || outcome.kind === 'no_list') {
      refusals.set(centre, 0);
    }
  }
  report.found = sites.length;
  return { sites, report };
}

/**
 * `refused`: the host answered 429 or a 5xx, timed out, or could not be reached (not a lane
 * already waiting).
 */
type HostOutcome = { requests: number } & (
  | { kind: 'not_now'; code: string; refused?: true }
  | { kind: 'never_read' }
  | { kind: 'no_list'; code: string }
  | { kind: 'listed'; found: ReturnType<typeof workdaySitesFromRobots> }
);

/** One host: its robots.txt, read once. Only a fault of ours (the stack's table) throws. */
async function readHost(
  deps: SitesDeps,
  host: string,
  room: number,
  pace: { freeAt: number; gapMs: number },
  isHeld: (boardKey: string) => boolean,
): Promise<HostOutcome> {
  let requests = 0;
  // A host that asked the stack to wait is not asked again here either.
  const lane = await deps.lanes.lane(host);
  const start = deps.now();
  const until = Date.parse(lane?.waitUntil ?? '');
  if (until > start.getTime() && until <= start.getTime() + BACKOFF.maxMs) {
    return { kind: 'not_now', code: 'lane_waiting', requests };
  }
  const fetcher = deps.fetcher({
    // Only Workday's hosts are read here (#572: a hop to another platform's is refused).
    adapter: 'workday',
    // Before every request that goes out, a redirect's hops too: the lane's next slot, claimed
    // on the lane so the gap holds with visits and checks running at the same time (#452), and
    // no sooner than the step's own pace.
    beforeRequest: async () => {
      const sent = await takeLaneSlot(deps, host, deps.gapMs, pace.freeAt);
      // The step's gap is never shorter than the lane's.
      pace.freeAt = sent.getTime() + pace.gapMs;
      requests += 1;
    },
    // Only robots.txt is asked for, and robots.txt is always allowed.
    allows: async () => {},
  });

  let answer: Awaited<ReturnType<VisitFetcher['fetchRobots']>>;
  try {
    answer = await fetcher.fetchRobots(`https://${host}/robots.txt`);
  } catch (error) {
    if (error instanceof RefusedHostError) return { kind: 'never_read', requests };
    // The lane started to wait (another runner's 429), or other runners kept claiming it: not
    // asked now, and no refusal of the data centre's.
    if (error instanceof LaneRefusedError) return { kind: 'not_now', code: error.code, requests };
    // A timeout, no connection, a TLS failure: not judged, nothing is cached.
    if (error instanceof FetchError) {
      // A timeout, no connection or a TLS failure is a refusal of the data centre's too: a
      // centre that drops our connections must stop as one that answers 429 does.
      return {
        kind: 'not_now',
        code: error.code,
        ...(REFUSAL_CODES.has(error.code) ? { refused: true as const } : {}),
        requests,
      };
    }
    throw error;
  }
  if (answer.status === 429 || answer.status >= 500) {
    // Only this host's own answer makes its lane wait, as a visit's.
    if (answer.host === host) {
      await deps.lanes.backOff(host, backoffUntil(deps.now(), answer.retryAfter));
    }
    return { kind: 'not_now', code: `http_${answer.status}`, refused: true, requests };
  }
  const ok = answer.status >= 200 && answer.status < 300;
  const text = ok ? robotsWithinLimit(answer.text, answer.truncated) : '';
  const rules = robotsRules(text);
  // Cached as a visit caches it (`robotsVerdict`): a 4xx is cached as no rules (all allowed), as
  // RFC 9309 reads it. The import's checks of these sites then ask the cache instead of the host.
  // A cache that fails is skipped.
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
  return {
    kind: 'listed',
    found: workdaySitesFromRobots(host, text, rules, room, isHeld),
    requests,
  };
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
      return `listed   ${host}  ${outcome.found.sitemaps} sitemaps, ${outcome.found.sites.length} new sites, ${outcome.found.dropped.held} held`;
  }
}
