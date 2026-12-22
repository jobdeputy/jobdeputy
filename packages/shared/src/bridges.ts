import type { CatalogAdapterId } from './catalog-switches.js';
import { WORKDAY_SITE_HOST } from './job-id.js';
import { cutAtWord } from './text.js';
import { tenantName, type WorkdayBoard, workdayBoardOf } from './workday-board.js';

// #576: Workday's link parsing lives apart (the API's packets name a company by it too).
export {
  tenantName,
  WORKDAY_TENANT_HOST,
  type WorkdayBoard,
  workdayBoardOf,
  workdayCompanyName,
} from './workday-board.js';

/**
 * #498: bridge links. For a job site JobDeputy may not read (its terms forbid it, or a permission
 * request is waiting), a link to the site's **own** search page with the person's own filters,
 * which the person opens in their browser. JobDeputy fetches nothing from these hosts and stores
 * nothing from them: this module only builds URLs, and only the web app and the MCP server's
 * answers import it (`packages/catalog/test/bridges-guard.test.ts` keeps it so).
 *
 * What may go in an outside URL, all the person's own (the maintainer's decisions on #498,
 * 2026-12-12): their target-role keywords, their place, and, as the site's own filters, their
 * years of experience, whether the role manages people, and full time. Nothing else.
 */

/** A place as the profile and the search settings store it. */
export interface BridgePlace {
  city?: string;
  region?: string;
  country?: string;
}

/** The person's filters a bridge URL may carry. */
export interface BridgeFilters {
  /** Words from the person's target role, such as "software engineer". */
  keywords?: string;
  /** Where: their search's first place, else their own (not for a remote-only search). */
  place?: BridgePlace;
  /** Whether the person wants remote work only (no site here takes it yet). */
  remote?: boolean;
  /** The person's years of experience, from their profile. */
  yearsExperience?: number;
  /** Whether their target role manages people: only when that is clear, else left out. */
  manager?: boolean;
  /** Full time is the only kind of work they chose. */
  fullTime?: boolean;
}

/** A field of work a bridge site covers; `all` for a site that lists every kind of job. */
export type BridgeField = 'all' | 'it';

/**
 * Why a bridge's site isn't read, and so when its link shows:
 * - `never_read`: its terms forbid reading it. Its hosts are on the never-read list, so no path
 *   reads them, and the link always shows (until its ID is in `BRIDGE_SOURCES_ON`).
 * - `{ adapter }`: a catalog adapter reads it once a permission request is granted. The link shows
 *   only while that adapter is off in the stage (`adaptersOn`, from `GET /me/matches`).
 * - `link_only` (#636): an employer's own site no adapter reads. The link always shows (until its
 *   ID is in `BRIDGE_SOURCES_ON`), and our servers never name its host.
 */
export type BridgeGate = 'never_read' | 'link_only' | { adapter: CatalogAdapterId };

/** Whether a bridge's link shows, given the adapters on in the stage. */
export function gateOpen(gate: BridgeGate, adaptersOn: readonly string[]): boolean {
  return typeof gate === 'string' || !adaptersOn.includes(gate.adapter);
}

export interface BridgeSite {
  /** Stable ID, also the `sourceOn` key. */
  id: string;
  /** The site's name, as the link says it: "Search on {name}". */
  name: string;
  /** The host the link opens (never fetched by JobDeputy). */
  host: string;
  /** The countries whose people see it (ISO 3166-1 alpha-2). */
  countries: readonly string[];
  /** The fields of work it lists jobs in. */
  fields: readonly BridgeField[];
  /**
   * Who checked the URL pattern by hand on the site's own search page (never our bot), and
   * when (yyyy-mm-dd). The pattern is checked before it ships.
   */
  checkedBy: 'maintainer';
  checkedOn: string;
  /** Why the site is bridged, and the permission request that would end it. */
  notes: string;
  /** Why it isn't read, and so when its link shows. */
  gate: BridgeGate;
  /** The site's search page with these filters. Pure: no request, no clock. */
  url: (filters: BridgeFilters) => string;
  /**
   * The site's older search, kept should the main one stop working: not shown. Its host is
   * guarded like the main one's.
   */
  fallback?: { host: string; url: (filters: BridgeFilters) => string };
}

/** A filter's longest length in an outside URL: past it, cut at a word. */
export const BRIDGE_KEYWORDS_MAX = 100;
export const BRIDGE_LOCATION_MAX = 100;

/** Text fit for a search box: printable, one space between words, at most `max` characters. */
export function bridgeText(value: string | undefined, max: number): string {
  if (!value) return '';
  // Control characters (a pasted newline or tab) become spaces; then one space between words.
  const flat = value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cutAtWord(flat, max);
}

/** The US states (and DC) by their postal code, written out as Amazon's search writes them. */
export const US_STATES: Readonly<Record<string, string>> = Object.freeze({
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
});

/** A US state written out in full, from its code or its name in any case; undefined if unclear. */
export function usStateName(region: string | undefined): string | undefined {
  const text = bridgeText(region, 40).replace(/\.$/, '');
  if (!text) return undefined;
  const byCode = US_STATES[text.toUpperCase()];
  if (byCode) return byCode;
  const lower = text.toLowerCase();
  return Object.values(US_STATES).find((name) => name.toLowerCase() === lower);
}

/**
 * The experience bands Amazon's search takes, only those seen in real search URLs (the
 * maintainer's, 2026-12-12): 4 to 6 years. Any other number is left out, never guessed.
 */
export const AMAZON_EXPERIENCE_BANDS: readonly { min: number; max: number; value: string }[] =
  Object.freeze([{ min: 4, max: 6, value: 'four_to_six_years' }]);

/** One of Amazon's search filters, as its `filters` parameter lists them. */
interface AmazonFilter {
  filterName: 'isManager' | 'state' | 'city' | 'scheduleTypeGroup' | 'industryExperience';
  filterValues: string[];
}

/** Amazon's filters from the person's own: each only when it is known and clean. */
export function amazonFilters(filters: BridgeFilters): AmazonFilter[] {
  const out: AmazonFilter[] = [];
  if (filters.manager !== undefined) {
    out.push({ filterName: 'isManager', filterValues: [filters.manager ? '1' : '0'] });
  }
  const place = filters.place;
  const city = bridgeText(place?.city, BRIDGE_LOCATION_MAX);
  // The state only for a US place, and only when its name is certain.
  const state = place?.country === 'US' ? usStateName(place.region) : undefined;
  if (state) out.push({ filterName: 'state', filterValues: [state] });
  if (city) out.push({ filterName: 'city', filterValues: [city] });
  if (filters.fullTime) out.push({ filterName: 'scheduleTypeGroup', filterValues: ['Full Time'] });
  const years = filters.yearsExperience;
  const band =
    years === undefined
      ? undefined
      : AMAZON_EXPERIENCE_BANDS.find((b) => years >= b.min && years <= b.max);
  if (band) out.push({ filterName: 'industryExperience', filterValues: [band.value] });
  return out;
}

const AMAZON_SEARCH = 'https://atoz.amazon/en-us/jobs/search';
const AMAZON_JOBS_SEARCH = 'https://www.amazon.jobs/en/search';

/** A place as one line: "Seattle, WA". */
const placeLine = (place: BridgePlace | undefined) =>
  [place?.city, place?.region].filter((part) => part?.trim()).join(', ');

/** #636: a link-only employer's search page: how it takes the keywords, and the country. */
interface EmployerSearch {
  id: string;
  name: string;
  /** The search page with no filter. */
  page: string;
  /** The parameter the keywords go in; none where the site's address takes none. */
  keywords?: string;
  /** What else goes with the keywords: the United States, as the site writes it. */
  us?: Readonly<Record<string, string>>;
  notes?: string;
}

/**
 * #636: large US employers with a job search of their own. The maintainer opened each link by hand
 * on 2026-12-21 and saw its filters applied. For people in the US only: that is what was checked.
 * IBM is left out: its link did not work.
 */
const EMPLOYER_SEARCHES: readonly EmployerSearch[] = [
  {
    id: 'google',
    name: 'Google',
    page: 'https://www.google.com/about/careers/applications/jobs/results/',
    keywords: 'q',
    us: { location: 'United States' },
  },
  {
    id: 'apple',
    name: 'Apple',
    page: 'https://jobs.apple.com/en-us/search',
    keywords: 'search',
    us: { location: 'united-states-USA' },
  },
  {
    id: 'microsoft',
    name: 'Microsoft',
    page: 'https://apply.careers.microsoft.com/careers',
    keywords: 'query',
    us: { location: 'United States' },
  },
  {
    id: 'meta',
    name: 'Meta',
    // Where metacareers.com/jobs?q= sends the browser.
    page: 'https://www.metacareers.com/jobsearch/',
    keywords: 'q',
    notes: 'Its address takes the keywords only: the person picks the place there.',
  },
  {
    id: 'tesla',
    name: 'Tesla',
    page: 'https://www.tesla.com/careers/search/',
    keywords: 'query',
    us: { site: 'US' },
  },
  {
    id: 'cognizant',
    name: 'Cognizant',
    page: 'https://careers.cognizant.com/us-en/jobs/',
    keywords: 'keyword',
    notes: 'Its US site: no place in the address.',
  },
  {
    id: 'infosys',
    name: 'Infosys',
    page: 'https://career.infosys.com/joblist',
    notes: 'Its address takes no filter: the person searches there. It refused our bot (#560).',
  },
];

const employerSite = (search: EmployerSearch): BridgeSite => ({
  id: search.id,
  name: search.name,
  host: new URL(search.page).host,
  countries: ['US'],
  fields: ['all'],
  checkedBy: 'maintainer',
  checkedOn: '2026-12-21',
  notes: search.notes ?? 'Keywords and the United States, both applied.',
  gate: 'link_only',
  url: (filters) =>
    siteSearchUrl(search.page, { keywords: search.keywords, with: search.us }, filters.keywords),
});

/** What an employer's own search takes in its address. */
export interface SiteSearch {
  /** The parameter the keywords go in; none where the address takes none. */
  keywords?: string | undefined;
  /** What always goes with them: the United States, as the site writes it. */
  with?: Readonly<Record<string, string>> | undefined;
  /** For a site that takes the keywords in its path: what comes before them (`q-`). */
  path?: string | undefined;
  /**
   * Or, for one that takes them in its path as they are: the path, with `{words}` for them; #559:
   * or the query, for one that wants them amid it (`?country=in&search={words}`). No keywords: none.
   */
  inPath?: string | undefined;
  /**
   * #557: spaces written `+`, as the site's own search form writes them (`q=software+engineer`);
   * #558: in `inPath` too (`?country=United+Kingdom&search={words}`).
   */
  plus?: true | undefined;
}

/**
 * The keywords as one part of a path: `software-engineer`. Undefined for any with a sign (`C++`):
 * the site would search for something else.
 */
const pathWords = (words: string): string | undefined =>
  /^[a-z0-9]+(?:[ -][a-z0-9]+)*$/i.test(words)
    ? words.toLowerCase().replaceAll(' ', '-')
    : undefined;

/** An employer's own search page, for the keywords. */
function siteSearchUrl(page: string, search: SiteSearch, keywords: string | undefined): string {
  const words = bridgeText(keywords, BRIDGE_KEYWORDS_MAX);
  const inPath = search.path === undefined ? undefined : pathWords(words);
  if (inPath) return `${page}${search.path}${inPath}/`;
  // Words with a letter or digit only: `..` would name another page.
  const asIs = search.inPath !== undefined && /[a-z0-9]/i.test(words) ? search.inPath : '';
  const encode = (value: string) =>
    search.plus ? encodeURIComponent(value).replaceAll('%20', '+') : encodeURIComponent(value);
  const at = page + asIs.replace('{words}', () => encode(words));
  const query = {
    ...(words && search.keywords ? { [search.keywords]: words } : {}),
    ...search.with,
  };
  const pairs = Object.entries(query).map(([key, value]) => `${key}=${encode(value)}`);
  return pairs.length > 0 ? `${at}?${pairs.join('&')}` : at;
}

/**
 * The bridge sites. Each URL pattern is checked by hand on the site's own search page. When a
 * site's catalog source is switched on (its permission came through), add its ID to
 * `BRIDGE_SOURCES_ON`: its link then stops showing.
 */
export const BRIDGE_SITES: readonly BridgeSite[] = Object.freeze([
  {
    id: 'amazon',
    name: 'Amazon',
    // amazon.jobs now sends its search here (the maintainer's check, 2026-12-12).
    host: 'atoz.amazon',
    countries: ['US', 'GB', 'IN'],
    fields: ['all'],
    checkedBy: 'maintainer',
    // The maintainer opened the #498 sample link by hand on atoz.amazon: it works.
    checkedOn: '2026-12-12',
    notes:
      'Amazon’s terms forbid collecting its job postings (docs/flows/catalog.md, amazon.jobs). Covered by the same Amazon permission request, #504.',
    gate: 'never_read',
    // `q` and `filters` (a JSON array of {filterName, filterValues}); no remote filter. With no
    // keywords, the plain search page.
    url: (filters) => {
      const words = bridgeText(filters.keywords, BRIDGE_KEYWORDS_MAX);
      if (!words) return AMAZON_SEARCH;
      const chosen = amazonFilters(filters);
      return `${AMAZON_SEARCH}?q=${encodeURIComponent(words)}${
        chosen.length ? `&filters=${encodeURIComponent(JSON.stringify(chosen))}` : ''
      }`;
    },
    // amazon.jobs' own search (`base_query`, `loc_query`), which now redirects to atoz.amazon.
    fallback: {
      host: 'www.amazon.jobs',
      url: (filters) => {
        const words = bridgeText(filters.keywords, BRIDGE_KEYWORDS_MAX);
        if (!words) return AMAZON_JOBS_SEARCH;
        const where = bridgeText(placeLine(filters.place), BRIDGE_LOCATION_MAX);
        return `${AMAZON_JOBS_SEARCH}?base_query=${encodeURIComponent(words)}${
          where ? `&loc_query=${encodeURIComponent(where)}` : ''
        }`;
      },
    },
  },
  ...EMPLOYER_SEARCHES.map(employerSite),
]);

/**
 * The bridge sites whose catalog source has been switched on: their links no longer show (the
 * catalog reads them). Empty while every bridged site waits on its permission.
 */
export const BRIDGE_SOURCES_ON: readonly string[] = Object.freeze([]);

/** One link, as the web app shows it and the MCP tools give it. */
export interface BridgeLink {
  site: string;
  /** An employer's own career site (a Workday one): the employer, as the link names it. */
  company?: string;
  /** #580: from the person's GitHub list, not from their own jobs. */
  fromList?: true;
  host: string;
  url: string;
}

/**
 * The person's bridge links: one per site that serves their country and field and whose source
 * isn't switched on. No country known: none (a site is shown only where it applies).
 */
export function bridgesFor(
  person: { country?: string | undefined; field?: BridgeField | undefined } & BridgeFilters,
  {
    sites = BRIDGE_SITES,
    sourcesOn = BRIDGE_SOURCES_ON,
    adaptersOn = [],
  }: {
    sites?: readonly BridgeSite[];
    sourcesOn?: readonly string[];
    adaptersOn?: readonly string[];
  } = {},
): BridgeLink[] {
  const { country, field, ...filters } = person;
  if (!country) return [];
  return sites
    .filter(
      (site) =>
        !sourcesOn.includes(site.id) &&
        gateOpen(site.gate, adaptersOn) &&
        site.countries.includes(country) &&
        (site.fields.includes('all') || (field !== undefined && site.fields.includes(field))),
    )
    .map((site) => ({ site: site.name, host: site.host, url: site.url(filters) }));
}

/**
 * #498 part 2: an employer's own career site on a platform JobDeputy may not read yet, linked
 * per employer: the Workday boards found in the person's own jobs. Unlike `BRIDGE_SITES`, the
 * host is the employer's (`<tenant>.wdN.myworkdayjobs.com`, `wdN.myworkdaysite.com`), so the
 * site is described by its host shapes.
 */
export interface EmployerBridgeSite {
  /** Stable ID, also the `BRIDGE_SOURCES_ON` key. */
  id: string;
  /** The platform's name, as the MCP tools give it (`site`). */
  name: string;
  /** A host of each shape it links to: its gate's adapter must own them (the guard test). */
  hosts: readonly string[];
  /** Who checked the URL pattern by hand, and when (yyyy-mm-dd). */
  checkedBy: 'maintainer';
  checkedOn: string;
  /** Why the site is bridged, and the permission request that would end it. */
  notes: string;
  gate: BridgeGate;
}

/** At most this many employers' links (the maintainer's decision on #498, 2026-12-12). */
export const EMPLOYER_BRIDGES_MAX = 5;

export const WORKDAY_BRIDGE: EmployerBridgeSite = Object.freeze({
  id: 'workday',
  name: 'Workday',
  hosts: Object.freeze(['acme.wd5.myworkdayjobs.com', 'wd3.myworkdaysite.com']),
  checkedBy: 'maintainer',
  // The maintainer opened
  // https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite?q=software%20engineer by hand.
  checkedOn: '2026-12-12',
  notes:
    'Workday’s catalog adapter waits on the permission request #503; until it is on, a pasted Workday link is not read either. Keywords only: its other filters are each employer’s own IDs.',
  gate: Object.freeze({ adapter: 'workday' as const }),
});

/**
 * The career site's own search for the keywords (the maintainer checked the pattern by hand):
 * `?q=` only, no locale, the site's case kept. No keywords: the plain site.
 */
export function workdaySearchUrl(board: WorkdayBoard, keywords?: string): string {
  const base = WORKDAY_SITE_HOST.test(board.host)
    ? `https://${board.host}/recruiting/${board.tenant}/${board.site}`
    : `https://${board.host}/${board.site}`;
  const words = bridgeText(keywords, BRIDGE_KEYWORDS_MAX);
  return words ? `${base}?q=${encodeURIComponent(words)}` : base;
}

/** One of the person's own jobs, as `GET /me/matches` and `GET /me/applications` give it. */
export interface BridgeJob {
  companyName?: string | undefined;
  jobUrl?: string | undefined;
  applyUrl?: string | undefined;
  /** `pasted` or `agent`: brought by the person or their assistant; else found. */
  origin?: string | undefined;
  /** Its stage: anything but `new` is applied (Applications). */
  status?: string | undefined;
  appliedAt?: string | undefined;
  firstSeenAt?: string | undefined;
}

/** An employer's Workday site, with the name its link gives. */
export interface WorkdayEmployer extends WorkdayBoard {
  company: string;
}

/** The key two links to one career site share. */
const workdayKey = (board: WorkdayBoard) =>
  (WORKDAY_SITE_HOST.test(board.host)
    ? `${board.host}/${board.tenant}/${board.site}`
    : `${board.host}/${board.site}`
  ).toLowerCase();

/**
 * #498 part 2: the Workday career sites in the person's own jobs, one per site (lowercase host and
 * site, and the tenant on the shared host): applied first, then brought, then found, newest first
 * in each; at most `EMPLOYER_BRIDGES_MAX`. Each named by its job's company, else its tenant.
 */
export function workdayBoardsFrom(jobs: readonly BridgeJob[]): WorkdayEmployer[] {
  const group = (job: BridgeJob) =>
    (job.status !== undefined && job.status !== 'new') || job.appliedAt !== undefined
      ? 0
      : job.origin === 'pasted' || job.origin === 'agent'
        ? 1
        : 2;
  const time = (value: string | undefined) => {
    const at = Date.parse(value ?? '');
    return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
  };
  const ordered = jobs
    .map((job, i) => {
      const g = group(job);
      return {
        job,
        i,
        g,
        at: time(g === 0 ? (job.appliedAt ?? job.firstSeenAt) : job.firstSeenAt),
      };
    })
    .sort((a, b) => a.g - b.g || b.at - a.at || a.i - b.i);
  const seen = new Set<string>();
  const out: WorkdayEmployer[] = [];
  for (const { job } of ordered) {
    const board = workdayBoardOf(job.jobUrl) ?? workdayBoardOf(job.applyUrl);
    if (!board) continue;
    const key = workdayKey(board);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...board, company: bridgeText(job.companyName, 100) || tenantName(board.tenant) });
    if (out.length === EMPLOYER_BRIDGES_MAX) break;
  }
  return out;
}

/** #580: a company a list run skipped, as `GET /me/crawls` gives it (`list.held`). */
export interface HeldEmployer {
  name: string;
  url: string;
}

/** #580: how many of the person's newest runs are looked at for their latest list. */
export const LIST_RUNS_READ = 10;

/**
 * #580: the companies the person's latest list run skipped because their board is held: the newest
 * of `crawls` (newest first) that read its list. A newer list replaces an older one's, even with none.
 */
export function heldEmployersOf(
  crawls: readonly { list?: { held?: readonly HeldEmployer[] } | undefined }[],
): readonly HeldEmployer[] {
  return crawls.find((crawl) => crawl.list)?.list?.held ?? [];
}

/**
 * The person's employer links: one per Workday career site in their own jobs, searched for their
 * keywords, while the Workday adapter is off in the stage (`adaptersOn`). `first`: a link the
 * person gave that JobDeputy didn't read (held until #503): its site comes first, named as their
 * own job there names it, else by its tenant. `listed` (#580): the companies their latest list run
 * skipped, after their own jobs' employers and within the same limit, marked `fromList`.
 */
export function employerBridgesFor(
  jobs: readonly BridgeJob[],
  filters: Pick<BridgeFilters, 'keywords'>,
  {
    adaptersOn = [],
    sourcesOn = BRIDGE_SOURCES_ON,
    site = WORKDAY_BRIDGE,
    first,
    listed = [],
  }: {
    adaptersOn?: readonly string[];
    sourcesOn?: readonly string[];
    site?: EmployerBridgeSite;
    first?: string | undefined;
    listed?: readonly HeldEmployer[];
  } = {},
): BridgeLink[] {
  if (sourcesOn.includes(site.id) || !gateOpen(site.gate, adaptersOn)) return [];
  let boards: (WorkdayEmployer & { fromList?: true })[] = workdayBoardsFrom(jobs);
  const given = workdayBoardOf(first);
  if (given) {
    const key = workdayKey(given);
    const known = boards.find((board) => workdayKey(board) === key);
    boards = [
      known ?? { ...given, company: tenantName(given.tenant) },
      ...boards.filter((board) => board !== known),
    ].slice(0, EMPLOYER_BRIDGES_MAX);
  }
  // By tenant: an employer is never linked twice, whichever of its sites the list names.
  const linked = new Set(boards.map((board) => board.tenant.toLowerCase()));
  for (const { company, ...board } of workdayBoardsFrom(
    listed.map(({ name, url }) => ({ companyName: name, jobUrl: url })),
  )) {
    if (boards.length >= EMPLOYER_BRIDGES_MAX) break;
    const tenant = board.tenant.toLowerCase();
    if (linked.has(tenant)) continue;
    linked.add(tenant);
    boards.push({ ...board, company, fromList: true });
  }
  return boards.map((board) => ({
    site: site.name,
    company: board.company,
    ...(board.fromList ? { fromList: true as const } : {}),
    host: board.host,
    url: workdaySearchUrl(board, filters.keywords),
  }));
}

/**
 * #634: a large US employer's career site, as `GET /me/employer-links` gives it (from
 * `workday-employers.ts` and `employer-sites.ts`, which only the API holds: the web app is sent a
 * few at a time).
 */
export interface LinkedEmployer {
  company: string;
  /** The career site, without a search. */
  url: string;
  /** #653: how a site that is not on Workday takes a search. Absent: a Workday site. */
  search?: SiteSearch;
}

/**
 * #634: a few of those employers' links, searched for the person's keywords. One whose Workday
 * tenant already has a link from the person's own jobs (`personal`) is left out: an employer is
 * never linked twice.
 */
export function largeEmployerBridges(
  employers: readonly LinkedEmployer[],
  filters: Pick<BridgeFilters, 'keywords'>,
  personal: readonly BridgeLink[] = [],
): BridgeLink[] {
  const tenantOf = (url: string) => workdayBoardOf(url)?.tenant.toLowerCase();
  const linked = new Set(personal.map((link) => tenantOf(link.url)));
  return employers.flatMap(({ company, url, search }) => {
    if (search) {
      return [
        {
          site: company,
          company,
          host: new URL(url).host,
          url: siteSearchUrl(url, search, filters.keywords),
        },
      ];
    }
    const board = workdayBoardOf(url);
    if (!board || linked.has(board.tenant.toLowerCase())) return [];
    return [
      {
        site: WORKDAY_BRIDGE.name,
        company,
        host: board.host,
        url: workdaySearchUrl(board, filters.keywords),
      },
    ];
  });
}

/** What the person's saved details look like, as the API stores and returns them (loosely). */
interface PlaceLike {
  city?: unknown;
  region?: unknown;
  country?: unknown;
}
export interface BridgeSources {
  /** `GET /me/profile`: its `location` and `yearsExperience`. */
  profile?: Record<string, unknown> | undefined;
  /** `GET /me/preferences/search`: its `locations`, `workplace` and `employmentTypes`. */
  search?: Record<string, unknown> | undefined;
  /** `GET /me/roles`: each role's `title`, `seniority`, `active` and `priority`. */
  roles?: readonly Record<string, unknown>[] | undefined;
}

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const asPlace = (value: unknown): BridgePlace | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const { city, region, country } = value as PlaceLike;
  const place: BridgePlace = {
    ...(str(city) ? { city: str(city) as string } : {}),
    ...(str(region) ? { region: str(region) as string } : {}),
    ...(str(country) ? { country: str(country) as string } : {}),
  };
  return place.city || place.region ? place : undefined;
};

/**
 * #634: whether the person looks for work in a country: a place they search in is there (each
 * active target role's own places, else the search settings'), or, with no place saved, they
 * live there.
 */
export function searchesIn(country: string, { profile, search, roles }: BridgeSources): boolean {
  const countriesOf = (places: unknown) =>
    (Array.isArray(places) ? (places as (PlaceLike | null)[]) : []).flatMap(
      (place) => str(place?.country) ?? [],
    );
  const saved = countriesOf(search?.locations);
  const active = (roles ?? []).filter((role) => role.active !== false);
  const wanted = active.length
    ? active.flatMap((role) => {
        const own = countriesOf(role.locations);
        return own.length ? own : saved;
      })
    : saved;
  if (wanted.length) return wanted.includes(country);
  return str((profile?.location as PlaceLike | undefined)?.country) === country;
}

/** Seniorities that manage people (packages/shared/src/profile.ts `SENIORITY`). */
const MANAGING = new Set(['manager', 'director', 'executive']);
/** Titles that clearly manage people. */
const MANAGER_TITLE =
  /\b(?:director|head of|vp|vice president|chief|cto|cio|ceo|engineering manager|people manager|team manager|manager of)\b/i;
/** Titles that may or may not (a product manager manages no one; a lead may). */
const UNCLEAR_TITLE = /\b(?:manager|management|lead|leader|supervisor|principal|head|owner)\b/i;

/**
 * Whether a role manages people, only when its title and seniority agree: true for a title that
 * says so ("Director of engineering", "Engineering manager"), or a managing seniority on a title
 * that allows it ("Operations manager"); false for a plain individual title ("Software engineer")
 * with no managing seniority; undefined for anything unclear ("Product manager", "Tech lead",
 * a title and seniority that disagree, a mix of seniorities).
 */
export function managesPeople(role: { title?: unknown; seniority?: unknown }): boolean | undefined {
  const title = str(role.title);
  if (!title) return undefined;
  const levels = Array.isArray(role.seniority) ? (role.seniority as unknown[]) : [];
  const managing = levels.filter((level) => MANAGING.has(String(level)));
  const others = levels.length - managing.length;
  if (managing.length && others) return undefined;
  const byTitle = MANAGER_TITLE.test(title)
    ? 'manager'
    : UNCLEAR_TITLE.test(title)
      ? 'unclear'
      : 'individual';
  if (managing.length) return byTitle === 'individual' ? undefined : true;
  if (byTitle === 'manager') return others ? undefined : true;
  if (byTitle === 'individual') return false;
  return undefined;
}

/**
 * The person's filters from their saved details: the keywords are the title of their top active
 * target role (highest priority, then the first listed), and whether it manages people (when
 * clear); the place is the first in their search settings, else their own (not for a
 * remote-only search); remote when it is the only workplace they chose; full time when it is
 * the only kind of work they chose; their years of experience; the country is their own, else
 * their first search place's.
 */
export function bridgeFilters({ profile, search, roles }: BridgeSources): BridgeFilters & {
  country?: string;
} {
  const active = (roles ?? []).filter((r) => r.active !== false && str(r.title));
  let top: Record<string, unknown> | undefined;
  for (const role of active) {
    const p = typeof role.priority === 'number' ? role.priority : 50;
    const best = top && typeof top.priority === 'number' ? top.priority : 50;
    if (!top || p > best) top = role;
  }
  const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);
  const workplace = list(search?.workplace);
  const remote = workplace.length > 0 && workplace.every((w) => w === 'remote');
  const types = list(search?.employmentTypes);
  const fullTime = types.length > 0 && types.every((t) => t === 'full_time');
  const places = list(search?.locations);
  const home = profile?.location as PlaceLike | undefined;
  const place = asPlace(places[0]) ?? (remote ? undefined : asPlace(home));
  const country =
    str(home?.country) ?? str((places[0] as PlaceLike | undefined)?.country) ?? undefined;
  const keywords = top ? str(top.title) : undefined;
  const manager = top ? managesPeople(top) : undefined;
  const years = profile?.yearsExperience;
  return {
    ...(keywords ? { keywords } : {}),
    ...(place ? { place } : {}),
    ...(remote ? { remote } : {}),
    ...(typeof years === 'number' && Number.isInteger(years) && years >= 0
      ? { yearsExperience: years }
      : {}),
    ...(manager !== undefined ? { manager } : {}),
    ...(fullTime ? { fullTime } : {}),
    ...(country && /^[A-Z]{2}$/.test(country) ? { country } : {}),
  };
}
