import { type BoardCandidate, candidateOf } from './board-list.js';
import { feedRequest, WORKDAY_HOST, WORKDAY_SITE_HOST } from './boards.js';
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
  /**
   * New sites one company (one tenant host) may bring in a run. A site the catalog holds is not
   * new, and does not count: the next time the step reads the host (a week later at the soonest,
   * `SITES_RECHECK_MS`) brings the ones past the cap.
   */
  sitesPerHost: 10,
  /** Hosts whose robots.txt one run reads, by default (`--sites-hosts`), and at most. */
  hostsPerRun: 100,
  maxHostsPerRun: 200,
  /** New sites one run may bring, whatever the number of hosts. */
  sitesPerRun: 500,
  /**
   * The least time between any two requests of the step, whatever host they go to: every
   * tenant host is its own lane, but the tenants of one data centre answer from the same place.
   */
  minGapMs: 2_000,
  /** 429s or 5xx answers in a row from one data centre (`wdN`) that stop the step there. */
  refusalsPerDataCentre: 3,
});

/** The data centre of a tenant host (`acme.wd5.myworkdayjobs.com` → `wd5`). */
export function workdayDataCentre(host: string): string | undefined {
  return /\.(wd\d{1,3})\.myworkdayjobs\.com$/.exec(host)?.[1];
}

/** A host the step read (`SITES#<host>`) is read again no sooner than this. */
export const SITES_RECHECK_MS = 7 * 24 * 3_600_000;

/** What the step remembers of a host (`SITES#<host>`): when it read it, when it last refused. */
export interface SitesMemoryEntry {
  checkedAt?: string;
  refusedAt?: string;
}

/** A date that cannot be read is as old as can be. */
function when(iso: string | undefined): number {
  const at = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isNaN(at) ? 0 : at;
}

/**
 * The order a run asks the hosts in, from the step's own `SITES#` memory (never the robots.txt
 * cache). First the hosts it never read: those never tried, then those that refused it (a 429, a
 * 5xx, a timeout), the longest ago first, so hosts that keep refusing do not stand in front of a
 * data centre's others every run. Then the hosts it read, the longest unread first (or refused
 * since, whichever is later). A host read within `SITES_RECHECK_MS` is `recent` and not asked.
 * Within each group the data centres take turns, so one centre's hosts never all come first.
 */
export function workdaySitesOrder(
  hosts: readonly string[],
  memory: ReadonlyMap<string, SitesMemoryEntry>,
  now: Date,
): { due: string[]; recent: string[] } {
  const untried: string[] = [];
  const refused: { host: string; at: number }[] = [];
  const read: { host: string; at: number }[] = [];
  const recent: string[] = [];
  for (const host of hosts) {
    const entry = memory.get(host);
    if (entry?.checkedAt === undefined) {
      if (entry?.refusedAt === undefined) untried.push(host);
      else refused.push({ host, at: when(entry.refusedAt) });
      continue;
    }
    const at = when(entry.checkedAt);
    if (now.getTime() - at < SITES_RECHECK_MS) recent.push(host);
    else
      read.push({
        host,
        at: Math.max(at, entry.refusedAt === undefined ? 0 : when(entry.refusedAt)),
      });
  }
  const oldestFirst = (list: { host: string; at: number }[]) =>
    [...list].sort((a, b) => a.at - b.at).map((r) => r.host);
  return {
    due: [
      ...takingTurns(untried),
      ...takingTurns(oldestFirst(refused)),
      ...takingTurns(oldestFirst(read)),
    ],
    recent,
  };
}

/** One host of each data centre in turn, each centre's hosts in the order given. */
function takingTurns(hosts: readonly string[]): string[] {
  const byCentre = new Map<string, string[]>();
  for (const host of hosts) {
    const centre = workdayDataCentre(host) ?? host;
    const queue = byCentre.get(centre) ?? [];
    queue.push(host);
    byCentre.set(centre, queue);
  }
  const queues = [...byCentre.values()];
  const out: string[] = [];
  for (let i = 0; out.length < hosts.length; i++) {
    for (const queue of queues) {
      const host = queue[i];
      if (host !== undefined) out.push(host);
    }
  }
  return out;
}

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

/**
 * The tenant a Workday board key names, on a tenant host (`workday:acme.wd5.myworkdayjobs.com/x`)
 * or on Workday's shared host (`workday:wd5.myworkdaysite.com/acme/x`): `acme`.
 */
export function workdayTenant(boardKey: string): string | undefined {
  const host = workdayTenantHost(boardKey);
  if (host !== undefined) return WORKDAY_HOST.exec(host)?.[1];
  if (!boardKey.startsWith('workday:')) return undefined;
  const [shared, tenant] = boardKey.slice('workday:'.length).split('/');
  return shared !== undefined && WORKDAY_SITE_HOST.test(shared) && tenant ? tenant : undefined;
}

/**
 * Rows of the board table that no board may have (`scanBoards`'s `unreadable`: written by hand)
 * and that look like a Workday board: a key in mixed case is not read as one, so an opt-out typed
 * that way would be missed. The step refuses to run while there is one.
 */
export function workdayLookalikes(rows: readonly string[]): string[] {
  return rows.filter((row) => {
    const lower = row.trim().toLowerCase();
    return lower.startsWith('workday:') || lower.includes('myworkday');
  });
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
  // By tenant, not host: a board held on the shared host, or on another data centre, closes the
  // tenant's own host on every data centre.
  const closed = new Set<string>();
  for (const board of held) {
    if (!READABLE.has(board.status ?? '')) {
      const tenant = workdayTenant(board.boardKey);
      if (tenant !== undefined) closed.add(tenant);
      continue;
    }
    const host = workdayTenantHost(board.boardKey);
    if (host !== undefined) wanted.add(host);
  }
  for (const candidate of candidates) {
    if (candidate.adapter !== 'workday') continue;
    const host = workdayTenantHost(candidate.boardKey);
    if (host !== undefined && host === candidate.lane) wanted.add(host);
  }
  const skipped: Record<SeedSkip, number> = { host_held: 0, never_read: 0 };
  const hosts: string[] = [];
  for (const host of [...wanted].sort()) {
    if (closed.has(WORKDAY_HOST.exec(host)?.[1] ?? '')) skipped.host_held += 1;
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
  /** The catalog holds it already (whatever its status): not new, and outside every cap. */
  | 'held'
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
  held: 0,
  over_cap: 0,
});

/**
 * The sites one tenant's robots.txt names. `robotsTxt` is the file as `robotsWithinLimit` gives
 * it, from this host itself (not one it redirected to); `rules` are the ones that apply to us.
 * A site the catalog holds (`isHeld`) is counted as `held`, outside the cap; of the others, at
 * most `max` are taken and the rest counted as `over_cap`.
 */
export function workdaySitesFromRobots(
  host: string,
  robotsTxt: string,
  rules: readonly RobotsRule[],
  max: number = WORKDAY_SITES_LIMITS.sitesPerHost,
  isHeld: (boardKey: string) => boolean = () => false,
): SitesFound {
  const dropped = noSiteDrops();
  const sites: BoardCandidate[] = [];
  const seen = new Set<string>();
  // RFC 9309 and our robots.txt parser (`parseRobots`) read a `#` as the start of a comment on
  // any line; `robotsSitemaps` (the sitemap adapter's, #391) does not, so the comments go first.
  const text = robotsTxt
    .split(/\r\n|\r|\n/)
    .map((line) => {
      const hash = line.indexOf('#');
      return hash < 0 ? line : line.slice(0, hash);
    })
    .join('\n');
  const lines = robotsSitemaps(text, WORKDAY_SITES_LIMITS.sitemapLines);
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
    // A site the catalog holds is not new: it takes no room, so the sites past a cap come next.
    if (isHeld(candidate.boardKey)) {
      dropped.held += 1;
      continue;
    }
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
