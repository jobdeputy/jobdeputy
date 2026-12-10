import { countryCode, type ExtractedJob } from './job.js';
import { type BoardTier, boardTier } from './plan.js';

/**
 * #387 (docs/flows/catalog.md, "A stage's boards"): what one read of a board's list says about
 * it, before it joins the catalog. No AWS, no network: the maintainer's import reads the list
 * (`apps/worker/src/catalog-check.ts`) and these rules judge it.
 */

const DAY_MS = 24 * 3_600_000;

/**
 * `pass`: it joins. `empty`: its whole list was read and holds no job. `demo`: every posting it
 * lists is a test posting. `failed`: the read failed (`code`). `blocked`: the site, or its
 * robots.txt, refuses us. `not_now`: the host asked us to wait (429, 503, a timeout, robots.txt
 * not reachable): not judged, and checked again by the next run.
 */
export type CheckVerdict = 'pass' | 'empty' | 'demo' | 'failed' | 'blocked' | 'not_now';

/** A board's first tier: never `failing`, which only visits make. */
export type FirstTier = Exclude<BoardTier, 'failing'>;

export interface BoardCheck {
  verdict: CheckVerdict;
  /** Why it failed or was blocked (a fetch error's code). */
  code?: string;
  /** Its open jobs: the feed's total when it gives one, else the jobs this read listed. */
  size?: number;
  /** The newest posting date the read saw. */
  newestPostedAt?: string;
  /** Where most of its jobs are (ISO 3166-1 alpha-2), when the read can tell. */
  homeCountry?: string;
  /** How often it is visited until its first visits say otherwise. */
  tier?: FirstTier;
  /**
   * The employer's name as the board's own feed gives it (the name most of its jobs carry),
   * when it gives one. Never a third-party list's name: this one is shown on every job.
   */
  name?: string;
}

/** One page of a board's list, as an adapter's `listJobs` gave it. */
export interface CheckedRead {
  jobs: readonly Pick<ExtractedJob, 'title' | 'locations' | 'postedAt' | 'companyName'>[];
  skipped: number;
  complete: boolean;
  total?: number;
}

/** Fewer unreadable listings than this are the board's own odd postings (as a visit counts). */
const UNREADABLE_AT_LEAST = 5;

/** The verdict on one read of the board's list. */
export function judgeRead(read: CheckedRead, now: Date): BoardCheck {
  const { jobs, skipped } = read;
  if (jobs.length === 0) {
    // Nothing readable: an empty board only when the list said so and every listing was read.
    if (read.complete && skipped === 0) return { verdict: 'empty', size: 0 };
    return { verdict: 'failed', code: 'unreadable_feed' };
  }
  // More listings unreadable than readable: the feed's format, not the board (as a visit).
  if (skipped > jobs.length && skipped >= UNREADABLE_AT_LEAST) {
    return { verdict: 'failed', code: 'unreadable_feed' };
  }
  if (jobs.every((job) => isTestPosting(job.title))) return { verdict: 'demo', size: jobs.length };
  const newest = newestPosting(jobs);
  const home = homeCountryOf(jobs);
  const name = feedName(jobs);
  return {
    verdict: 'pass',
    size: Math.max(read.total ?? 0, jobs.length),
    ...(newest !== undefined ? { newestPostedAt: newest } : {}),
    ...(home !== undefined ? { homeCountry: home } : {}),
    tier: firstTier(newest, now),
    ...(name !== undefined ? { name } : {}),
  };
}

/** The longest board name kept: it is shown, and is its jobs' employer name. */
export const BOARD_NAME_CHARS = 200;

/**
 * A name as it is kept: one line, without control or format characters (no bidirectional
 * overrides or zero-width marks), at most `BOARD_NAME_CHARS` code points, never cutting a
 * character in two. None when nothing is left.
 */
export function boardName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value
    // A lone half of a surrogate pair (a name cut elsewhere) is no character.
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text === '') return undefined;
  const points = Array.from(text);
  if (points.length <= BOARD_NAME_CHARS) return text;
  return `${points
    .slice(0, BOARD_NAME_CHARS - 1)
    .join('')
    .trimEnd()}…`;
}

/** The company name most of the read's jobs carry (the first such, on a tie), or none. */
export function feedName(jobs: readonly Pick<ExtractedJob, 'companyName'>[]): string | undefined {
  const counts = new Map<string, number>();
  let best: string | undefined;
  for (const job of jobs) {
    const name = boardName(job.companyName);
    if (name === undefined) continue;
    const count = (counts.get(name) ?? 0) + 1;
    counts.set(name, count);
    if (best === undefined || count > (counts.get(best) ?? 0)) best = name;
  }
  return best;
}

/**
 * A posting nobody can apply to: a title that is only "Test", "Demo job", "Sample posting 2",
 * or one that says "do not apply" or is lorem ipsum. A real role that starts with such a word
 * ("Test Engineer", "Demo Specialist") is not one, and a board is a demo only when every
 * posting it lists is.
 */
export function isTestPosting(title: string): boolean {
  const text = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (
    /^(?:(?:this is )?an? )?(?:test|testing|demo|sample|example|dummy|fake|placeholder)(?: (?:job|role|position|posting|post|opening|listing|vacancy|requisition|ad|advert|job posting|job ad|title))?(?: \d{1,4})?$/.test(
      text,
    )
  ) {
    return true;
  }
  return /\b(?:do not apply|don t apply|dont apply|lorem ipsum|this is a test|test (?:job|posting|position|requisition)|dummy (?:job|posting|position))\b/.test(
    text,
  );
}

/** The newest `postedAt` among the jobs read, or none. */
export function newestPosting(jobs: readonly Pick<ExtractedJob, 'postedAt'>[]): string | undefined {
  let newest: number | undefined;
  for (const job of jobs) {
    const at = job.postedAt === undefined ? Number.NaN : Date.parse(job.postedAt);
    if (!Number.isNaN(at) && (newest === undefined || at > newest)) newest = at;
  }
  return newest === undefined ? undefined : new Date(newest).toISOString();
}

/**
 * The first tier, from the newest posting: within 7 days `hot`, within 30 `daily`, older
 * `quiet` (the visit rules' own thresholds, `boardTier`). With no posting dates, `daily`: what
 * a new board gets when nothing is known.
 */
export function firstTier(newestPostedAt: string | undefined, now: Date): FirstTier {
  if (newestPostedAt === undefined) return 'daily';
  const tier = boardTier({ status: 'ok', failures: 0, lastChangeAt: newestPostedAt }, now);
  return tier === 'failing' ? 'quiet' : tier;
}

/**
 * The US states' (and DC's) postal codes that are no country's ISO code too: "Austin, TX" is
 * Texas, but "Chennai, TN" may be Tamil Nadu (or Tunisia) and "Toronto, CA" Canada, so CA, IN,
 * IL, GA, PA, MA and the like say nothing.
 */
const US_ONLY_STATES = new Set(
  'AK CT DC FL HI IA KS MI ND NJ NM NV NY OH OK OR RI TX UT VT WA WI WV WY'.split(' '),
);

/** Names of the three launch countries, as whole words of a place. */
const COUNTRY_WORDS: readonly [RegExp, string][] = [
  [/\b(?:united states(?: of america)?|usa)\b/i, 'US'],
  // "US" and "UK" only in capitals: "us" is a word.
  [/(?:^|[^\p{L}])US(?:$|[^\p{L}])/u, 'US'],
  // Not "New South Wales" (Australia) or "New England" (the US).
  [
    /\b(?:united kingdom|great britain|(?<!new )england|scotland|(?<!new south )wales|northern ireland)\b/i,
    'GB',
  ],
  [/(?:^|[^\p{L}])UK(?:$|[^\p{L}])/u, 'GB'],
  [/\bindia\b/i, 'IN'],
];

/**
 * The countries a job is in: each place's code when the feed gave one, else a few unambiguous
 * words for the launch countries (the country packs, #378, will read places properly).
 */
export function jobCountries(job: Pick<ExtractedJob, 'locations'>): Set<string> {
  const found = new Set<string>();
  for (const place of job.locations) {
    const code = countryCode(place.country);
    if (code !== undefined) {
      found.add(code);
      continue;
    }
    // A country the feed gave that we cannot read is a country all the same: nothing guessed.
    if (typeof place.country === 'string' && place.country.trim() !== '') continue;
    const text = place.text.trim();
    const words = COUNTRY_WORDS.find(([pattern]) => pattern.test(text));
    if (words) {
      found.add(words[1]);
      continue;
    }
    // "Austin, TX" or "Austin, TX 78701": a city and a state and nothing else, with a state code
    // no country has. When unsure, no country.
    const state = /^[^,]+,\s*([A-Z]{2})(?:\s+\d{5})?$/.exec(text)?.[1];
    if (state !== undefined && US_ONLY_STATES.has(state)) found.add('US');
  }
  return found;
}

/**
 * Where most of the board's jobs are: the country of at least half of the jobs whose country is
 * known, when one country leads. None when no job's country is known, or no country has half.
 */
export function homeCountryOf(
  jobs: readonly Pick<ExtractedJob, 'locations'>[],
): string | undefined {
  const counts = new Map<string, number>();
  let known = 0;
  for (const job of jobs) {
    const countries = jobCountries(job);
    if (countries.size === 0) continue;
    known += 1;
    for (const country of countries) counts.set(country, (counts.get(country) ?? 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [first, second] = ranked;
  if (first === undefined || first[1] * 2 < known) return undefined;
  // Two countries each in every job (or each in half): no one home.
  if (second !== undefined && second[1] === first[1]) return undefined;
  return first[0];
}

/** Within this long of its newest posting, a board counts as active when ranked. */
export const ACTIVE_WITHIN_MS = 30 * DAY_MS;

/**
 * Largest and most active first, for a stage's limit: boards with a posting in the last 30
 * days (or no posting dates to tell) before the rest, then the larger first, then by key so a
 * run is repeatable.
 */
export function rankBoards<T extends { boardKey: string; check: BoardCheck }>(
  boards: readonly T[],
  now: Date,
): T[] {
  const active = (check: BoardCheck) => {
    const at = check.newestPostedAt === undefined ? Number.NaN : Date.parse(check.newestPostedAt);
    return Number.isNaN(at) || now.getTime() - at < ACTIVE_WITHIN_MS ? 1 : 0;
  };
  return [...boards].sort(
    (a, b) =>
      active(b.check) - active(a.check) ||
      (b.check.size ?? 0) - (a.check.size ?? 0) ||
      (a.boardKey < b.boardKey ? -1 : a.boardKey > b.boardKey ? 1 : 0),
  );
}
