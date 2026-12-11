import { type BoardCandidate, candidateOf } from './board-list.js';
import { feedRequest, WORKDAY_HOST } from './boards.js';
import { isNeverRead } from './never-read.js';
import { type RobotsRule, rulesAllow } from './robots.js';
import { robotsSitemaps } from './sitemap.js';

/**
 * #388 (docs/runbooks/catalog.md, "A Workday company's other sites"): the other public career
 * sites of a Workday company, from what the company publishes itself. A tenant's robots.txt
 * (`https://acme.wd5.myworkdayjobs.com/robots.txt`) has one `Sitemap:` line for each of its
 * public sites (`https://acme.wd5.myworkdayjobs.com/External/siteMap.xml`), so one known board
 * names the others. Only the site's name is taken from a line: the sitemap itself is never read,
 * and nothing is guessed (no list of likely site names, no other data centres). No AWS and no
 * network here: the caller reads robots.txt (`apps/worker/src/catalog-sites.ts`), and a site
 * found becomes a board only through the board import's own check (#387).
 */

export const WORKDAY_SITES_LIMITS = Object.freeze({
  /** `Sitemap:` lines read from one robots.txt; any after them are not read. */
  sitemapLines: 50,
  /** New sites one company (one tenant host) may bring in a run. */
  sitesPerHost: 10,
  /** Hosts whose robots.txt one run reads, by default (`--sites-hosts`), and at most. */
  hostsPerRun: 100,
  maxHostsPerRun: 1_000,
  /** New sites one run may bring, whatever the number of hosts. */
  sitesPerRun: 500,
});

/**
 * The statuses that let a host be read. A tenant host holding any board in another status
 * (`opted_out`, `paused`, `removed`, `blocked`, `failing`) is not read at all: an employer who
 * asked us to stop one board did not ask us to find its others, and a host that refuses us is
 * not asked again by this step.
 */
const READABLE = new Set(['new', 'ok']);

/**
 * The tenant host of a Workday board key (`workday:acme.wd5.myworkdayjobs.com/external`), from
 * the key alone: an opt-out row written by the runbook script has no `lane`. Workday's shared
 * host (`wdN.myworkdaysite.com`) is no tenant's, so it gives none.
 */
export function workdayTenantHost(boardKey: string): string | undefined {
  if (!boardKey.startsWith('workday:')) return undefined;
  const rest = boardKey.slice('workday:'.length);
  const slash = rest.indexOf('/');
  const host = slash < 0 ? rest : rest.slice(0, slash);
  return WORKDAY_HOST.test(host) ? host : undefined;
}

/** A board the catalog holds, as the planner's scan reads it. */
export interface HeldBoard {
  boardKey: string;
  status?: string;
}

/** Why a host is not read. */
export type SeedSkip =
  /** A board on it is not `new` or `ok` (an opt-out, a pause, a block, a failure, removed). */
  | 'host_held'
  /** On the never-read list. */
  | 'never_read';

export interface SeedHosts {
  /** Tenant hosts to read, in order (sorted, so a run is repeatable). */
  hosts: string[];
  skipped: Record<SeedSkip, number>;
}

/**
 * The tenant hosts whose robots.txt may be read: those of the given Workday boards (a list's,
 * #387) and of the catalog's own `new` and `ok` Workday boards, less every host where the
 * catalog holds a board in any other status, whatever the list says. Decided before any request.
 */
export function workdaySeedHosts(
  candidates: readonly BoardCandidate[],
  held: readonly HeldBoard[],
): SeedHosts {
  const wanted = new Set<string>();
  const closed = new Set<string>();
  for (const board of held) {
    const host = workdayTenantHost(board.boardKey);
    if (host === undefined) continue;
    if (READABLE.has(board.status ?? '')) wanted.add(host);
    else closed.add(host);
  }
  for (const candidate of candidates) {
    if (candidate.adapter !== 'workday') continue;
    const host = workdayTenantHost(candidate.boardKey);
    if (host !== undefined && host === candidate.lane) wanted.add(host);
  }
  const skipped: Record<SeedSkip, number> = { host_held: 0, never_read: 0 };
  const hosts: string[] = [];
  for (const host of [...wanted].sort()) {
    if (closed.has(host)) skipped.host_held += 1;
    else if (isNeverRead(host)) skipped.never_read += 1;
    else hosts.push(host);
  }
  return { hosts, skipped };
}

/** Why a `Sitemap:` line brings no site. */
export type SiteDrop =
  /** Not an HTTPS address on this very host (another tenant's, another host, a port, a login). */
  | 'other_host'
  /** Not `/<site>/siteMap.xml` (or with a locale before it), or no site our adapter reads. */
  | 'not_a_site'
  /** On the never-read list. */
  | 'never_read'
  /** robots.txt does not let us read the site's page or its list. */
  | 'robots'
  /** Named by an earlier line. */
  | 'duplicate'
  /** Past the number of sites this host may bring. */
  | 'over_cap';

export interface SitesFound {
  /** The sites, as the board import's candidates, in robots.txt's order. */
  sites: BoardCandidate[];
  /** `Sitemap:` lines read (at most `sitemapLines`). */
  sitemaps: number;
  dropped: Record<SiteDrop, number>;
}

const LOCALE = /^[a-z]{2}(-[A-Za-z]{2})?$/;

export const noSiteDrops = (): Record<SiteDrop, number> => ({
  other_host: 0,
  not_a_site: 0,
  never_read: 0,
  robots: 0,
  duplicate: 0,
  over_cap: 0,
});

/**
 * The sites one tenant's robots.txt names. `robotsTxt` is the file as `robotsWithinLimit` gives
 * it, from this host itself (not one it redirected to); `rules` are the ones that apply to us.
 * At most `max` sites; the rest are counted as `over_cap`.
 */
export function workdaySitesFromRobots(
  host: string,
  robotsTxt: string,
  rules: readonly RobotsRule[],
  max: number = WORKDAY_SITES_LIMITS.sitesPerHost,
): SitesFound {
  const dropped = noSiteDrops();
  const sites: BoardCandidate[] = [];
  const seen = new Set<string>();
  const lines = robotsSitemaps(robotsTxt, WORKDAY_SITES_LIMITS.sitemapLines);
  for (const line of lines) {
    const site = siteOf(host, line);
    if (typeof site === 'string') {
      dropped[site] += 1;
      continue;
    }
    const candidate = candidateOf(`https://${host}/${encodeURIComponent(site.name)}`);
    if (typeof candidate === 'string') {
      dropped[candidate === 'never_read' ? 'never_read' : 'not_a_site'] += 1;
      continue;
    }
    // The board's requests must go to this host, and to no other tenant's.
    if (candidate.adapter !== 'workday' || candidate.lane !== host) {
      dropped.not_a_site += 1;
      continue;
    }
    if (seen.has(candidate.boardKey)) {
      dropped.duplicate += 1;
      continue;
    }
    // What a check and a visit would ask for: the site's page and its list.
    const ref = candidate.ref;
    const list = ref.ats === 'workday' ? new URL(feedRequest(ref).url) : undefined;
    if (
      list === undefined ||
      !rulesAllow(rules, list) ||
      !rulesAllow(rules, new URL(`https://${host}/${encodeURIComponent(site.name)}/`))
    ) {
      dropped.robots += 1;
      continue;
    }
    seen.add(candidate.boardKey);
    if (sites.length >= max) {
      dropped.over_cap += 1;
      continue;
    }
    sites.push(candidate);
  }
  return { sites, sitemaps: lines.length, dropped };
}

/** The site a `Sitemap:` line names on `host`, or why it names none. */
function siteOf(host: string, line: string): { name: string } | 'other_host' | 'not_a_site' {
  let url: URL;
  try {
    url = new URL(line);
  } catch {
    return 'not_a_site';
  }
  // Exactly this host, over HTTPS on its default port, with no login in the address.
  if (
    url.protocol !== 'https:' ||
    url.hostname !== host ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== ''
  ) {
    return 'other_host';
  }
  if (url.search !== '' || url.hash !== '') return 'not_a_site';
  const parts = url.pathname.split('/').filter(Boolean);
  const path = parts[0] !== undefined && LOCALE.test(parts[0]) ? parts.slice(1) : parts;
  if (path.length !== 2 || path[1]?.toLowerCase() !== 'sitemap.xml') return 'not_a_site';
  let name: string;
  try {
    name = decodeURIComponent(path[0] as string);
  } catch {
    return 'not_a_site';
  }
  return { name };
}
