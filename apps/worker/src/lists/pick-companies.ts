import { type Board, boardFromUrl, boardKey, hostHeld } from '@jobdeputy/catalog';
import { countryInText, type FilterProfile, filterJob } from '@jobdeputy/catalog/filter';
import { parseCrawlUrl } from '@jobdeputy/shared';
import type { ListRow } from './parse.js';

/** The country a cell's list runs look for (US-only launch: the US cell). */
export const LIST_COUNTRY = 'US';

/** A company a list run will crawl. */
export interface PickedCompany {
  name: string;
  /** The board's own link (its list of jobs, not one posting). */
  url: string;
  boardKey: string;
  matches: number;
}

export interface Picked {
  rows: number;
  matched: number;
  companiesMatched: number;
  companies: PickedCompany[];
  /** Companies ranked above the cut that we cannot read yet (#64). */
  skipped: number;
  /**
   * #580: of the skipped, the best ranked whose board is on a held platform (at most
   * `HELD_COMPANIES_MAX`), with the board's own link. Never requested: the person opens it.
   */
  held: { name: string; url: string }[];
}

/** #580: as many as the links show (`EMPLOYER_BRIDGES_MAX`, in a module no worker may import). */
export const HELD_COMPANIES_MAX = 5;

/** The board's own page for a board: the link a person would give to crawl the whole board. */
export function boardUrl(board: Board): string {
  const name = encodeURIComponent;
  switch (board.ats) {
    case 'greenhouse':
      return `https://job-boards.greenhouse.io/${name(board.slug)}`;
    case 'lever':
      return `https://jobs${board.eu ? '.eu' : ''}.lever.co/${name(board.slug)}`;
    case 'ashby':
      return `https://jobs.ashbyhq.com/${name(board.slug)}`;
    case 'workable':
      return `https://apply.workable.com/${name(board.slug)}/`;
    case 'workday':
      return board.host.endsWith('.myworkdaysite.com')
        ? `https://${board.host}/recruiting/${name(board.tenant)}/${name(board.site)}`
        : `https://${board.host}/${name(board.site)}`;
  }
}

/** Where a company's jobs are crawled: its board's own link, and the board's identity. */
interface Site {
  key: string;
  url: string;
}

/** A board named by a link, and its own link, when that passes a crawl's checks. */
function boardSite(url: URL): Site | undefined {
  const board = boardFromUrl(url);
  if (!board) return undefined;
  const { job: _job, ...whole } = board;
  // The board's own link must pass the same checks before it counts as readable.
  const own = parseCrawlUrl(boardUrl(whole));
  return own.ok ? { key: boardKey(whole), url: own.normalizedUrl } : undefined;
}

/** #580: the first board among a row's links on a platform held until its adapter is on. */
function heldSiteOf(row: ListRow, adaptersOn: readonly string[]): Site | undefined {
  for (const link of row.links) {
    const checked = parseCrawlUrl(link);
    if (!checked.ok || !hostHeld(checked.url.hostname, adaptersOn)) continue;
    const site = boardSite(checked.url);
    // By its link: `boardKey` names no tenant on Workday's shared host, where two employers' sites
    // can have one name.
    if (site) return { key: site.url.toLowerCase(), url: site.url };
  }
  return undefined;
}

/**
 * The first board among a row's links. `testHost` (dev stacks' test list only): a link to the
 * test site is a company site of its own. #498: a link on a platform held until its adapter is
 * on (`hostHeld`: Workday's, until #503) is no board we may read.
 */
function siteOf(
  row: ListRow,
  testHost: string | undefined,
  adaptersOn: readonly string[],
): Site | undefined {
  for (const link of row.links) {
    const checked = parseCrawlUrl(link);
    if (!checked.ok || hostHeld(checked.url.hostname, adaptersOn)) continue;
    if (testHost !== undefined && checked.url.hostname === testHost) {
      return { key: `test:${checked.normalizedUrl}`, url: checked.normalizedUrl };
    }
    const site = boardSite(checked.url);
    if (site) return site;
  }
  return undefined;
}

/**
 * A row in this country, or one whose places say nothing we can place: lenient, like the
 * keyword filter ("Remote in Canada" is Canada; "Remote" alone could be anywhere).
 */
function inCountry(row: ListRow, country: string): boolean {
  if (row.locations.length === 0) return true;
  return row.locations.some((place) => {
    const code = countryInText(place.replace(/\bremote\s+in\s+/i, ''));
    return code === undefined || code === country;
  });
}

interface Tally {
  name: string;
  matches: number;
  priority: number;
  postedAt: number;
  sites: SiteCounts;
  /** #580: its boards on a held platform, never crawled. */
  heldSites: SiteCounts;
}

/** Boards by key, with how many of the company's matching roles link to each. */
type SiteCounts = Map<string, { site: Site; count: number }>;

function countSite(sites: SiteCounts, site: Site | undefined): void {
  if (site) sites.set(site.key, { site, count: (sites.get(site.key)?.count ?? 0) + 1 });
}

/** The board most of a company's matching roles link to. */
const bestSite = (sites: SiteCounts): Site | undefined =>
  [...sites.values()].sort((a, b) => b.count - a.count)[0]?.site;

/**
 * #50: which companies a list run crawls. Every open role goes through the keyword filter
 * (T08c: the user's roles and search settings) and must be in `country`; companies are ranked
 * by how many of their roles match (then the best role's priority, the newest role, and the
 * name), and the first `max` whose board we can read are taken. A company's board is the one
 * most of its matching roles link to; companies we cannot read are skipped and counted.
 * #498: `adaptersOn` (none when not given) says which held platforms (Workday's, until #503) may
 * be read: a company only on a held one is one we cannot read yet, skipped and counted. #580: the
 * first few of those are kept in `held`, with their board's link.
 */
export function pickCompanies(
  rows: ListRow[],
  profile: FilterProfile,
  max: number,
  options: { country?: string; testHost?: string; adaptersOn?: readonly string[] } = {},
): Picked {
  const country = options.country ?? LIST_COUNTRY;
  const adaptersOn = options.adaptersOn ?? [];
  // #615: a list's rows say nothing of sponsorship, so "only known sponsors" would skip every
  // company; each picked company's own crawl applies it to the jobs it reads. #1036: nor of pay,
  // and their date is the list's own. A company left out is not crawled.
  const wants: FilterProfile = profile.search
    ? {
        ...profile,
        search: {
          ...profile.search,
          sponsorsOnly: false,
          payStatedOnly: false,
          postedWithin: undefined,
        },
      }
    : profile;
  const byCompany = new Map<string, Tally>();
  let matched = 0;
  for (const row of rows) {
    if (!inCountry(row, country)) continue;
    const verdict = filterJob(
      {
        title: row.title,
        locations: row.locations.map((text) => ({ text })),
        companyName: row.company,
      },
      wants,
    );
    if (verdict.state !== 'candidate') continue;
    matched += 1;
    const key = row.company.toLowerCase();
    const tally = byCompany.get(key) ?? {
      name: row.company,
      matches: 0,
      priority: 0,
      postedAt: 0,
      sites: new Map(),
      heldSites: new Map(),
    };
    tally.matches += 1;
    tally.priority = Math.max(tally.priority, verdict.priority);
    tally.postedAt = Math.max(tally.postedAt, row.postedAt ?? 0);
    countSite(tally.sites, siteOf(row, options.testHost, adaptersOn));
    countSite(tally.heldSites, heldSiteOf(row, adaptersOn));
    byCompany.set(key, tally);
  }

  const ranked = [...byCompany.values()].sort(
    (a, b) =>
      b.matches - a.matches ||
      b.priority - a.priority ||
      b.postedAt - a.postedAt ||
      a.name.localeCompare(b.name),
  );
  const companies: PickedCompany[] = [];
  const taken = new Set<string>();
  let skipped = 0;
  const held = new Map<string, { name: string; url: string }>();
  for (const tally of ranked) {
    if (companies.length >= max) break;
    const best = bestSite(tally.sites);
    if (!best) {
      skipped += 1;
      const site = bestSite(tally.heldSites);
      if (site && !held.has(site.key) && held.size < HELD_COMPANIES_MAX) {
        held.set(site.key, { name: tally.name, url: site.url });
      }
      continue;
    }
    // Two names for one board (a renamed company) are one crawl.
    if (taken.has(best.key)) continue;
    taken.add(best.key);
    companies.push({ name: tally.name, url: best.url, boardKey: best.key, matches: tally.matches });
  }
  return {
    rows: rows.length,
    matched,
    companiesMatched: byCompany.size,
    companies,
    skipped,
    held: [...held.values()],
  };
}
