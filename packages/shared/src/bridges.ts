import { cutAtWord } from './text.js';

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
    // TODO(#498): the maintainer checks a generated link by hand on atoz.amazon before merge.
    checkedOn: 'TODO',
    notes:
      'Amazon’s terms forbid collecting its job postings (docs/flows/catalog.md, amazon.jobs). Covered by the same Amazon permission request, #504.',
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
]);

/**
 * The bridge sites whose catalog source has been switched on: their links no longer show (the
 * catalog reads them). Empty while every bridged site waits on its permission.
 */
export const BRIDGE_SOURCES_ON: readonly string[] = Object.freeze([]);

/** One link, as the web app shows it and the MCP tools give it. */
export interface BridgeLink {
  site: string;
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
  }: { sites?: readonly BridgeSite[]; sourcesOn?: readonly string[] } = {},
): BridgeLink[] {
  const { country, field, ...filters } = person;
  if (!country) return [];
  return sites
    .filter(
      (site) =>
        !sourcesOn.includes(site.id) &&
        site.countries.includes(country) &&
        (site.fields.includes('all') || (field !== undefined && site.fields.includes(field))),
    )
    .map((site) => ({ site: site.name, host: site.host, url: site.url(filters) }));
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
