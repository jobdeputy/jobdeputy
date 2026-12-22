/**
 * T08c: the free code filter. Marks each crawled job `candidate` or `not_relevant` from
 * what the list says (title, place, workplace, job type, salary) against the user's
 * target roles and search settings, and says why.
 *
 * Lenient on purpose: what the job does not say is never held against it (many lists
 * have no description, workplace, or type), and the LLM step (T08d) judges candidates
 * properly. A job is dropped only on evidence.
 *
 * #619: imported as `@jobdeputy/catalog/filter` by the worker (Matches) and by `search_jobs`
 * (the API), so both read the person's settings by the same rules. Pure: no AWS, no network.
 */

import { type EmployerSponsor, jobSponsorship } from '@jobdeputy/shared';
import { readRegion, regionsOfPlace } from './classify/packs/countries.js';
import { placeKey } from './classify/packs/country.js';
import { readItFacts } from './classify/packs/it-facts.js';

/**
 * #417: 2 adds the right to work (`no_sponsorship`), so stored verdicts are read again. #615: 3
 * adds only known sponsors (`not_known_sponsor`, `sponsor_in_text`, `sponsor_record`) and
 * `pay_not_stated`. #619: 4 compares a saved place's region. #693: 5 reads "Software development
 * engineer", "SDE-2" and "Dev Ops" as their other spellings. #436: 6 finds a role's title in a job's
 * other spelling (`respelled`).
 */
export const FILTER_VERSION = 6;

export type Seniority =
  | 'intern'
  | 'junior'
  | 'mid'
  | 'senior'
  | 'lead'
  | 'principal'
  | 'manager'
  | 'director'
  | 'executive';

export interface FilterPlace {
  city?: string | undefined;
  region?: string | undefined;
  country: string;
}

export interface FilterRole {
  roleId: string;
  title: string;
  altTitles: string[];
  seniority: Seniority[];
  locations?: FilterPlace[] | undefined;
  exclude: string[];
  priority: number;
}

export interface FilterSearch {
  locations: FilterPlace[];
  workplace: string[];
  employmentTypes: string[];
  minSalary?: { amount: number; currency: string; period: string } | undefined;
  seniority: Seniority[];
  excludeKeywords: string[];
  /** #615: only jobs whose text offers sponsorship, or whose employer has a sponsor record. */
  sponsorsOnly?: boolean | undefined;
}

/** What the filter knows about the user: active roles only. */
export interface FilterProfile {
  roles: FilterRole[];
  search?: FilterSearch | undefined;
  /** Used only when there are no active roles. */
  headline?: string | undefined;
  skills: string[];
  /**
   * #417: countries (two letters) where the person needs visa sponsorship, from their
   * right-to-work answers. A job there whose listing says outright it won't sponsor is hidden.
   */
  needsSponsorshipIn?: string[] | undefined;
}

export interface FilterJob {
  title: string;
  locations: {
    text: string;
    city?: string | undefined;
    region?: string | undefined;
    country?: string | undefined;
  }[];
  /** #619: where a remote job is open, when known (a catalog job's). */
  remoteCountries?: readonly string[] | undefined;
  workplace?: string | undefined;
  employmentType?: string | undefined;
  /** #417: read for the right to work (`no_sponsorship`), and #615 for only known sponsors. */
  description?: string | undefined;
  /** #399: the text's word on sponsorship, where it was already read (a catalog job's facet). */
  sponsorshipText?: 'offered' | 'not_offered' | undefined;
  /** #399: the employer's sponsor record, from the catalog. */
  employerSponsor?: EmployerSponsor | undefined;
  salary?:
    | { min?: number | undefined; max?: number | undefined; currency: string; period: string }
    | undefined;
}

/** Why a job was kept or dropped (codes; `excluded_word:<word>` names the word). */
export type FilterReason =
  | 'title_match'
  | 'headline_match'
  | 'skill_in_title'
  | 'no_target_roles'
  | 'title_no_match'
  | 'seniority'
  | 'place'
  | 'workplace'
  | 'employment_type'
  | 'salary_below'
  /** #417: needs sponsorship in the job's country, and the listing says it won't sponsor. */
  | 'no_sponsorship'
  /** #615: only known sponsors are wanted, and neither the text nor a record says it is one. */
  | 'not_known_sponsor'
  /** #615: kept while only known sponsors are wanted: its text offers sponsorship. */
  | 'sponsor_in_text'
  /** #615: kept while only known sponsors are wanted: its employer has a sponsor record. */
  | 'sponsor_record'
  /** #615: a minimum pay is wanted and the job states none: kept, and said. */
  | 'pay_not_stated'
  /** #385: a job the person brought: always kept (relevance/fit.ts). */
  | 'brought'
  | `excluded_word:${string}`;

/**
 * #615: what a kept job's reasons add beside its match (never why it matched): the model that
 * scores it doesn't get them as hints.
 */
export const NOTE_REASONS: ReadonlySet<string> = new Set<FilterReason>([
  'sponsor_in_text',
  'sponsor_record',
  'pay_not_stated',
]);

export interface JobFilter {
  state: 'candidate' | 'not_relevant';
  /** The roles the job matched (empty when matched from the profile, or with no roles). */
  roleIds: string[];
  reasons: FilterReason[];
  /** For the per-company ranking: the best matching role's priority (1–100). */
  priority: number;
  /**
   * #760: kept, but its title names none of the roles that rank it: it only has their words, about
   * something else (`namesRole`). For ranking only, after the priority; absent when it names one.
   */
  wordsOnly?: true;
  version: number;
}

const DEFAULT_PRIORITY = 50;

/** Level words ignored when matching a title ("Senior Backend Engineer" is a "Backend Engineer"). */
const LEVEL_WORDS = new Set([
  'senior',
  'junior',
  'staff',
  'principal',
  'mid',
  'associate',
  'entry',
  'level',
  'i',
  'ii',
  'iii',
  'iv',
  'v',
  '1',
  '2',
  '3',
  '4',
  '5',
]);
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'of',
  'the',
  'for',
  'in',
  'at',
  'to',
  'with',
  'or',
  '&',
]);

/** One spelling per word, so "Sr. Software Dev" matches "Senior Software Developer". */
const CANONICAL: Record<string, string> = {
  sr: 'senior',
  snr: 'senior',
  jr: 'junior',
  jnr: 'junior',
  mgr: 'manager',
  eng: 'engineer',
  engr: 'engineer',
  engineering: 'engineer',
  engineers: 'engineer',
  dev: 'developer',
  devs: 'developer',
  developers: 'developer',
  programmer: 'developer',
  swe: 'software engineer',
  sde: 'software engineer',
  // The rest of the short forms search_jobs writes out (#616, catalog-search.ts): what a search
  // finds by them, the filter must not drop. A test there holds the two lists together.
  sdet: 'software engineer test',
  sre: 'site reliability engineer',
  mle: 'machine learning engineer',
  k8s: 'kubernetes',
  // Written as one word, two, or with a hyphen: always two.
  frontend: 'front end',
  'front-end': 'front end',
  backend: 'back end',
  'back-end': 'back end',
  fullstack: 'full stack',
  'full-stack': 'full stack',
  devops: 'dev ops',
  'dev-ops': 'dev ops',
  qa: 'quality assurance',
  ml: 'machine learning',
  ai: 'artificial intelligence',
  ui: 'user interface',
  ux: 'user experience',
  vp: 'vice president',
  internship: 'intern',
  trainee: 'intern',
  analytics: 'analyst',
  scientists: 'scientist',
  managers: 'manager',
  designers: 'designer',
  analysts: 'analyst',
};
/** Developers and engineers do the same work in job titles. */
const EQUIVALENT: Record<string, string> = { developer: 'engineer' };

/** Words that tell a job's level, and the levels each can mean. */
const LEVEL_OF: Record<string, Seniority[]> = {
  intern: ['intern'],
  junior: ['junior'],
  graduate: ['junior'],
  entry: ['junior'],
  associate: ['junior', 'mid'],
  senior: ['senior'],
  staff: ['senior', 'lead', 'principal'],
  lead: ['lead'],
  principal: ['principal'],
  manager: ['manager'],
  head: ['director'],
  director: ['director'],
  president: ['executive'],
  chief: ['executive'],
  cto: ['executive'],
  ceo: ['executive'],
  cfo: ['executive'],
  coo: ['executive'],
};

/**
 * A word's own entry in one of the tables above. Read with `table[word]`, the word "constructor"
 * finds what every object inherits, and a "Puzzle Constructor" job stopped the whole filter.
 */
function entryOf<T>(table: Record<string, T>, word: string): T | undefined {
  return Object.hasOwn(table, word) ? table[word] : undefined;
}

/**
 * A word without the dots and dashes around it. Read from each end, not with a pattern: a title is
 * written by strangers, and `[.-]+$` tries a long run of dashes again from every one of them.
 */
function bareWord(word: string): string {
  const mark = (at: number) => word[at] === '.' || word[at] === '-';
  let start = 0;
  let end = word.length;
  while (start < end && mark(start)) start += 1;
  while (end > start && mark(end - 1)) end -= 1;
  return word.slice(start, end);
}

/** #693: a short form with its grade ("SDE-2", "SDE2", "SWE-III"): two words, as in "SDE 2". */
const GRADED = /^(swe|sde|sdet|sre|mle)(?:-?([1-9])|-(i{1,3}|iv|v))$/;

export function tokens(text: string): string[] {
  const words = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    // #693: "Dev Ops" is DevOps; in "Software Dev, Ops Tools" the two stay apart.
    .replace(/\bdev\s+ops\b/g, 'devops')
    // Keep what names technologies: c++, c#, .net, node.js.
    .replace(/[^a-z0-9+#.\-\s]/g, ' ')
    .split(/\s+/)
    .map(bareWord)
    .filter(Boolean)
    .flatMap((word) => {
      const graded = GRADED.exec(word);
      return graded ? [graded[1] ?? '', graded[2] ?? graded[3] ?? ''] : [word];
    });
  const out: string[] = [];
  for (const word of words) {
    const canonical = entryOf(CANONICAL, word);
    if (canonical !== undefined) {
      out.push(...canonical.split(' '));
      continue;
    }
    // Hyphenated words also count as their parts ("full-stack" is "full stack").
    if (word.includes('-')) {
      out.push(word.replaceAll('-', ''), ...word.split('-').filter(Boolean));
      continue;
    }
    out.push(word);
  }
  return out.map((w) => entryOf(EQUIVALENT, w) ?? w);
}

/**
 * The words a title must contain: no level or filler words (unless it is only those). #693: nor the
 * "development" of "Software development engineer", which most employers leave out. Only there: a
 * "Business development manager" needs it, and a job's own title keeps it (`tokens`).
 */
function titleWords(title: string): string[] {
  const all = tokens(title)
    .filter(
      (w, i, words) =>
        w !== 'development' || words[i - 1] !== 'software' || words[i + 1] !== 'engineer',
    )
    .filter((w) => !STOP_WORDS.has(w));
  const core = all.filter((w) => !LEVEL_WORDS.has(w));
  return core.length > 0 ? core : all;
}

function containsAll(haystack: Set<string>, needles: string[]): boolean {
  return needles.length > 0 && needles.every((w) => haystack.has(w));
}

/** Whether a phrase's words (`tokens`) appear in `words` as consecutive words. */
function containsPhrase(words: string[], needle: string[]): boolean {
  if (needle.length === 0) return false;
  for (let i = 0; i + needle.length <= words.length; i++) {
    if (needle.every((w, j) => words[i + j] === w)) return true;
  }
  return false;
}

/**
 * #436: a title in one spelling: "Sysadmin" and "System Admin" are a "Systems Administrator",
 * "Cybersecurity" is "Cyber Security", "NodeJS" and "Node.js" are "Node", and a "System Engineer" is a "Systems Engineer" (not the
 * "System" of "Engineering Manager, Payment System"). Read only where the titles as written don't
 * match (`titleFound`), so it finds more jobs and never hides one. "Admin" alone stays: it is often
 * office work.
 */
export function respelled(title: string): string {
  return title
    .replace(/\bsys(?:tems?)?[\s-]?admin(?:s|istrators?)?\b/gi, 'systems administrator')
    .replace(/\bcyber-?security\b/gi, 'cyber security')
    .replace(/\b(node|react|vue|angular)[ .-]?js\b/gi, '$1')
    .replace(/\bsystem(?=(?:\s+|-)(?:engineer(?:s|ing)?|analysts?|architects?)\b)/gi, 'systems');
}

/** A job's title as words: as written, and in one spelling when a role needs that. */
interface JobTitle {
  words: string[];
  set: Set<string>;
  respelled: () => { words: string[]; set: Set<string> };
}
function jobTitle(title: string): JobTitle {
  const read = (text: string) => {
    const words = tokens(text);
    return { words, set: new Set(words) };
  };
  let other: ReturnType<typeof read> | undefined;
  return {
    ...read(title),
    respelled: () => {
      other ??= read(respelled(title));
      return other;
    },
  };
}

/**
 * The role's title a job has, with the job's words it was found in: as written, else both in one
 * spelling (`other`), where the excluded words are then read so too.
 */
function titleFound(
  c: Pick<Candidate, 'titles' | 'respelled'>,
  job: JobTitle,
): { hit: string[]; words: string[]; other: boolean } | undefined {
  const written = c.titles.find((words) => containsAll(job.set, words));
  if (written) return { hit: written, words: job.words, other: false };
  const { words, set } = job.respelled();
  const hit = c.respelled.find((title) => containsAll(set, title));
  return hit ? { hit, words, other: true } : undefined;
}

/**
 * #619: the grades that say a level when they come right after the role's title ("Software
 * Engineer II"). Companies differ on III and up, so those say nothing.
 */
const GRADE_OF: Record<string, Seniority[]> = {
  i: ['junior'],
  '1': ['junior'],
  ii: ['junior', 'mid'],
  '2': ['junior', 'mid'],
};

/**
 * What each level word of a title can mean, ignoring words that belong to the role's own title. A
 * level word wins over a grade ("Senior Software Engineer II" is senior).
 */
function levelsSaid(jobWords: string[], roleWords: Set<string>): Seniority[][] {
  const said: Seniority[][] = [];
  for (const word of jobWords) {
    const levels = roleWords.has(word) ? undefined : entryOf(LEVEL_OF, word);
    if (levels) said.push(levels);
  }
  if (said.length > 0) return said;
  for (const [at, word] of jobWords.entries()) {
    if (at === 0 || !roleWords.has(jobWords[at - 1] as string)) continue;
    // A digit counts only at the title's end: "Engineer, 2 positions" is no grade.
    if (/^\d$/.test(word) && at !== jobWords.length - 1) continue;
    const levels = entryOf(GRADE_OF, word);
    if (levels) said.push(levels);
  }
  return said;
}

/** Levels the job title states. */
const jobLevels = (jobWords: string[], roleWords: Set<string>): Set<Seniority> =>
  new Set(levelsSaid(jobWords, roleWords).flat());

// --- Places ---

/** Codes the region names also cover that are not ISO countries ("United Kingdom" is GB, not UK). */
const NOT_COUNTRIES = new Set([
  'AN',
  'BU',
  'CS',
  'DD',
  'DY',
  'EU',
  'EZ',
  'FX',
  'HV',
  'NH',
  'NT',
  'QO',
  'RH',
  'SU',
  'TP',
  'UK',
  'UN',
  'VD',
  'YD',
  'YU',
  'ZR',
  'ZZ',
]);

/** English country names and common codes, to find a country in free text. */
const COUNTRY_NAMES: Map<string, string> = (() => {
  const names = new Map<string, string>();
  const display = new Intl.DisplayNames(['en'], { type: 'region' });
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      let name: string | undefined;
      try {
        name = display.of(code);
      } catch {
        name = undefined;
      }
      if (name && name !== code && !NOT_COUNTRIES.has(code)) names.set(name.toLowerCase(), code);
    }
  }
  const aliases: Record<string, string> = {
    usa: 'US',
    'united states of america': 'US',
    america: 'US',
    uk: 'GB',
    'great britain': 'GB',
    england: 'GB',
    scotland: 'GB',
    wales: 'GB',
    'northern ireland': 'GB',
    britain: 'GB',
    ind: 'IN',
    bharat: 'IN',
    deutschland: 'DE',
    uae: 'AE',
    holland: 'NL',
    'the netherlands': 'NL',
  };
  for (const [name, code] of Object.entries(aliases)) names.set(name, code);
  return names;
})();

/** "Austin, TX" and "Toronto, ON": a trailing US state or Canadian province code. */
const US_STATES = new Set(
  'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(
    ' ',
  ),
);
const CA_PROVINCES = new Set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '));

export function countryInText(text: string): string | undefined {
  const parts = text
    .split(/[,;|/()–—]|\s-\s/)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of [...parts].reverse()) {
    const lower = part
      .toLowerCase()
      .replace(/^remote\s*[-:]?\s*/, '')
      .trim();
    const code = COUNTRY_NAMES.get(lower);
    if (code) return code;
    // Upper-case codes only: "IN" is India, "in" is a word.
    const bare = part.replace(/^remote\s*[-:]?\s*/i, '').trim();
    if (bare === 'US' || bare === 'USA') return 'US';
    if (bare === 'UK') return 'GB';
    if (US_STATES.has(bare)) return 'US';
    if (CA_PROVINCES.has(bare)) return 'CA';
  }
  return undefined;
}

type Tri = 'yes' | 'no' | 'unknown';

function isRemote(job: FilterJob): boolean {
  return (
    job.workplace === 'remote' ||
    job.locations.some((l) => /\b(remote|anywhere|work from home|wfh)\b/i.test(l.text))
  );
}

/** #619: `no` only when every region the job's place names is known, and none is the one wanted. */
function regionMatch(
  location: FilterJob['locations'][number],
  country: string,
  wanted: string,
): Tri {
  const region = readRegion(country, wanted);
  if (region === undefined) {
    // No table for the country, or no region we know: only the same words say anything.
    return location.region && placeKey(location.region) === placeKey(wanted) ? 'yes' : 'unknown';
  }
  const { regions, sure } = regionsOfPlace(country, location);
  if (regions.includes(region)) return 'yes';
  return sure ? 'no' : 'unknown';
}

function placeMatch(
  location: FilterJob['locations'][number],
  place: FilterPlace,
  remote: boolean,
): Tri {
  const country = location.country ?? countryInText(location.text);
  if (country !== undefined && country !== place.country) return 'no';
  // A remote job in the user's country (or with no country) fits any city there.
  if (remote) return country === place.country ? 'yes' : 'unknown';
  if (place.city === undefined) {
    if (country === undefined) return 'unknown';
    return place.region === undefined ? 'yes' : regionMatch(location, country, place.region);
  }
  const city = tokens(place.city).join(' ');
  const where = tokens([location.city, location.text].filter(Boolean).join(' ')).join(' ');
  if (` ${where} `.includes(` ${city} `)) return 'yes';
  return country === place.country ? 'no' : 'unknown';
}

/** `no` only when every place the job names is known to be outside every place the user wants. */
function placesMatch(job: FilterJob, places: FilterPlace[]): Tri {
  if (places.length === 0 || job.locations.length === 0) return 'unknown';
  const remote = isRemote(job);
  if (remote && places.some((place) => job.remoteCountries?.includes(place.country))) return 'yes';
  let unknown = false;
  for (const location of job.locations) {
    for (const place of places) {
      const result = placeMatch(location, place, remote);
      if (result === 'yes') return 'yes';
      if (result === 'unknown') unknown = true;
    }
  }
  return unknown ? 'unknown' : 'no';
}

// --- Salary ---

const PER_YEAR: Record<string, number> = { year: 1, month: 12, week: 52, day: 260, hour: 2080 };

/** The job's top pay against a minimum; `undefined` when it states none we can compare. */
export function payMeets(
  job: Pick<FilterJob, 'salary'>,
  min: NonNullable<FilterSearch['minSalary']>,
): boolean | undefined {
  if (!job.salary || job.salary.currency !== min.currency) return undefined;
  const top = job.salary.max ?? job.salary.min;
  const jobRate = PER_YEAR[job.salary.period];
  const minRate = PER_YEAR[min.period];
  if (top === undefined || jobRate === undefined || minRate === undefined) return undefined;
  return top * jobRate >= min.amount * minRate;
}

/** #615: no pay at all, or none that says an amount. */
export function statesPay(job: Pick<FilterJob, 'salary'>): boolean {
  return job.salary !== undefined && (job.salary.min ?? job.salary.max) !== undefined;
}

// --- The filter ---

/** Words to look for, read once for all the jobs a filter is asked about. */
interface Phrase {
  text: string;
  words: string[];
  /** #436: in one spelling, for a job found by its other one. */
  respelled: string[];
}
const phrases = (texts: readonly string[]): Phrase[] =>
  texts.map((text) => ({ text, words: tokens(text), respelled: tokens(respelled(text)) }));
const excludedWord = ({ text }: Phrase): FilterReason => `excluded_word:${text.toLowerCase()}`;

interface Candidate {
  roleId?: string;
  /** #755: the titles, as `namesRole` reads them. */
  names: RoleName[];
  /** #436: `titles` in one spelling. */
  respelled: string[][];
  /** Each title's words (`titleWords`). */
  titles: string[][];
  seniority: Seniority[];
  /** #551: the levels asked for, each as what it can mean: the saved ones, else the title's. */
  asked: Seniority[][];
  places: FilterPlace[];
  exclude: Phrase[];
  priority: number;
  matchedBy: FilterReason;
}

/** A hyphenated word both ways: "Pre-Sales" is "Pre Sales" and "Presales". */
const bothWays = (title: string): string[] =>
  /\w-\w/.test(title) ? [' ', ''].map((by) => title.replace(/(\w)-(?=\w)/g, `$1${by}`)) : [title];

const roleNames = (title: string): RoleName[] => titleForms(title).map(roleName);

/** #755: a title as `namesRole` reads it, technologies of several words as one ("Node JS"). */
const titleForms = (title: string): string[] =>
  bothWays(
    respelled(title)
      .replace(/\bruby on rails\b/gi, 'rails')
      .replace(/(?<!\w)(?:asp)?\.net(?: core)?\b/gi, '.net'),
  );

/** The saved levels, else what the role's own title says ("Senior Software Engineer"). */
const levelsAsked = (seniority: Seniority[], title: string): Seniority[][] =>
  seniority.length > 0
    ? seniority.map((level) => [level])
    : levelsSaid(tokens(title), new Set(titleWords(title)));

/** Roles to match against: the active roles; without any, what the profile says the user does. */
function candidatesFrom(profile: FilterProfile): Candidate[] {
  const search = profile.search;
  if (profile.roles.length > 0) {
    return profile.roles.map((r) => {
      const seniority = r.seniority.length > 0 ? r.seniority : (search?.seniority ?? []);
      return {
        roleId: r.roleId,
        titles: [r.title, ...r.altTitles].map(titleWords),
        names: [r.title, ...r.altTitles].flatMap(roleNames),
        respelled: [r.title, ...r.altTitles].map((title) => titleWords(respelled(title))),
        seniority,
        asked: levelsAsked(seniority, r.title),
        places: r.locations ?? search?.locations ?? [],
        exclude: phrases(r.exclude),
        priority: r.priority,
        matchedBy: 'title_match',
      };
    });
  }
  const common = {
    seniority: search?.seniority ?? [],
    places: search?.locations ?? [],
    exclude: [],
    priority: DEFAULT_PRIORITY,
  };
  const out: Candidate[] = [];
  // "Backend engineer | Kafka, AWS" or "Backend engineer at Acme": the first part is the job.
  const headline = profile.headline?.split(/\s[|·•@–—-]\s|[|·•,]|\sat\s/i)[0]?.trim();
  if (headline)
    out.push({
      ...common,
      titles: [titleWords(headline)],
      names: roleNames(headline),
      respelled: [titleWords(respelled(headline))],
      asked: levelsAsked(common.seniority, headline),
      matchedBy: 'headline_match',
    });
  return out;
}

/**
 * #417: hidden only when the listing says so outright (no sponsorship, or the person must
 * already be a citizen, resident or authorized to work there) and the person needs sponsorship
 * in one of the job's countries. Most listings say nothing: those stay. A job with no country
 * stays too.
 */
export function refusesSponsorship(job: FilterJob, needsSponsorshipIn?: string[]): boolean {
  if (!needsSponsorshipIn?.length || !job.description) return false;
  const countries = job.locations.flatMap((l) => (l.country ? [l.country.toUpperCase()] : []));
  if (!countries.some((c) => needsSponsorshipIn.includes(c))) return false;
  return readItFacts(job.description).sponsorship === 'not_offered';
}

/**
 * #615: which source says the job sponsors: its text first (read already, or read here from its
 * description), then its employer's record, as `jobSponsorship` combines them wherever a job is
 * read. `undefined`: neither says so (its text refusing counts as not).
 */
export function knownSponsor(job: FilterJob): 'sponsor_in_text' | 'sponsor_record' | undefined {
  const text =
    job.sponsorshipText ?? (job.description ? readItFacts(job.description).sponsorship : undefined);
  const said = jobSponsorship(text, job.employerSponsor);
  if (said?.value !== 'sponsors') return undefined;
  return said.from === 'job_text' ? 'sponsor_in_text' : 'sponsor_record';
}

export function filterJob(job: FilterJob, profile: FilterProfile): JobFilter {
  return jobFilter(profile)(job);
}

/** #619: the filter for one person, their words read once: for many jobs in one call. */
export function jobFilter(profile: FilterProfile): (job: FilterJob) => JobFilter {
  const words: ProfileWords = {
    candidates: candidatesFrom(profile),
    excluded: phrases(profile.search?.excludeKeywords ?? []),
    skills: phrases(profile.skills),
  };
  return (job) => judge(job, profile, words);
}

interface ProfileWords {
  candidates: Candidate[];
  excluded: Phrase[];
  skills: Phrase[];
}

function judge(
  job: FilterJob,
  profile: FilterProfile,
  { candidates, excluded, skills }: ProfileWords,
): JobFilter {
  const search = profile.search;
  const title = jobTitle(job.title);
  const jobWords = title.words;
  const result = (
    state: JobFilter['state'],
    reasons: FilterReason[],
    roleIds: string[] = [],
    priority = DEFAULT_PRIORITY,
  ): JobFilter => ({ state, roleIds, reasons, priority, version: FILTER_VERSION });

  // Settings that apply to every role.
  const global: FilterReason[] = [];
  const unwanted = excluded.find((w) => containsPhrase(jobWords, w.words));
  if (unwanted !== undefined) global.push(excludedWord(unwanted));
  if (
    search &&
    search.workplace.length > 0 &&
    job.workplace &&
    !search.workplace.includes(job.workplace)
  ) {
    global.push('workplace');
  }
  if (
    search &&
    search.employmentTypes.length > 0 &&
    job.employmentType &&
    !search.employmentTypes.includes(job.employmentType)
  ) {
    global.push('employment_type');
  }
  if (search?.minSalary && payMeets(job, search.minSalary) === false) global.push('salary_below');
  if (refusesSponsorship(job, profile.needsSponsorshipIn)) global.push('no_sponsorship');
  // #615: what a kept job says beside why it matched.
  const notes: FilterReason[] = [];
  if (search?.sponsorsOnly) {
    const sponsor = knownSponsor(job);
    if (sponsor) notes.push(sponsor);
    else global.push('not_known_sponsor');
  }
  if (search?.minSalary && !statesPay(job)) notes.push('pay_not_stated');

  if (candidates.length === 0) {
    // No roles and no headline: skills in the title add a reason; nothing is dropped for
    // lacking one (titles rarely name skills). The search settings still apply.
    if (placesMatch(job, search?.locations ?? []) === 'no') global.push('place');
    if (global.length > 0) return result('not_relevant', global);
    const skill = skills.some((s) => containsPhrase(jobWords, s.words));
    return result('candidate', [skill ? 'skill_in_title' : 'no_target_roles', ...notes]);
  }

  const matched: Candidate[] = [];
  /** Reasons from the first role whose title matched but something else did not. */
  let closest: FilterReason[] | undefined;
  for (const c of candidates) {
    const found = titleFound(c, title);
    if (!found) continue;
    const reasons: FilterReason[] = [];
    const word =
      c.exclude.find((w) => containsPhrase(jobWords, w.words)) ??
      // A job found by its other spelling: every excluded word is read in it too.
      (found.other
        ? [...excluded, ...c.exclude].find((w) => containsPhrase(found.words, w.respelled))
        : undefined);
    if (word !== undefined) reasons.push(excludedWord(word));
    if (c.seniority.length > 0) {
      const levels = jobLevels(found.words, new Set(found.hit));
      if (levels.size > 0 && ![...levels].some((l) => c.seniority.includes(l))) {
        reasons.push('seniority');
      }
    }
    if (placesMatch(job, c.places) === 'no') reasons.push('place');
    if (reasons.length === 0) matched.push(c);
    else closest ??= reasons;
  }

  // Only from the profile (no roles): a skill in the title also counts as a match.
  if (matched.length === 0 && profile.roles.length === 0) {
    const places = search?.locations ?? [];
    const skill = skills.some((s) => containsPhrase(jobWords, s.words));
    if (skill && placesMatch(job, places) !== 'no') {
      matched.push({
        ...candidates[0],
        priority: DEFAULT_PRIORITY,
        matchedBy: 'skill_in_title',
      } as Candidate);
    }
  }

  if (matched.length === 0) {
    return result('not_relevant', [...new Set([...global, ...(closest ?? ['title_no_match'])])]);
  }
  if (global.length > 0) return result('not_relevant', global);
  const roleIds = matched.flatMap((c) => (c.roleId ? [c.roleId] : []));
  const reasons = [...new Set(matched.map((c) => c.matchedBy)), ...notes];
  const priority = Math.max(...matched.map((c) => c.priority));
  const titles = titleForms(job.title).map(readTitle);
  const named = matched.some(
    (c) =>
      c.priority === priority && c.names.some((role) => titles.some((t) => namesRole(t, role))),
  );
  return {
    ...result('candidate', reasons, roleIds, priority),
    ...(named ? {} : { wordsOnly: true as const }),
  };
}

/**
 * #551: how a job's level answers the one asked for: it is the one, its title says none, or it
 * says another that the filter let through (Staff, for a person who asked for senior).
 */
export type LevelFit = 'asked' | 'not_said' | 'other';
const LEVEL_FITS: readonly LevelFit[] = ['asked', 'not_said', 'other'];

const sameLevels = (a: readonly Seniority[], b: readonly Seniority[]) =>
  a.length === b.length && a.every((level) => b.includes(level));

/** Levels no title word says on its own: `mid`, which only comes as "junior or mid" ("II"). */
const saidAlone = new Set(
  [...Object.values(LEVEL_OF), ...Object.values(GRADE_OF)].flatMap((levels) =>
    levels.length === 1 ? levels : [],
  ),
);

/**
 * Whether what one level word can mean is what was asked for. Sharing a level is not enough:
 * "Staff" can mean senior, and is not what a person who asked for senior wrote. It is when the
 * role's title says the same, when all it can mean was asked for, or when it means a level asked
 * for that no word says more plainly.
 */
const isAsked = (said: readonly Seniority[], asked: readonly Seniority[][]): boolean => {
  const saved = new Set(asked.flatMap((levels) => (levels.length === 1 ? levels : [])));
  return (
    asked.some((levels) => sameLevels(levels, said)) ||
    said.every((level) => saved.has(level)) ||
    said.some((level) => saved.has(level) && !saidAlone.has(level))
  );
};

/**
 * #551: `LevelFit` of the jobs one person's filter kept, for ranking only: it drops nothing. Of
 * the roles a job matched, the one that ranks it (its priority) counts, and the best of several.
 * A role that asks for no level is answered by any.
 */
export function levelFit(profile: FilterProfile): (job: FilterJob, kept: JobFilter) => LevelFit {
  const candidates = candidatesFrom(profile);
  if (candidates.every((c) => c.asked.length === 0)) return () => 'asked';
  return (job, { roleIds, priority }) => {
    const title = jobTitle(job.title);
    const fits = candidates.flatMap((c): LevelFit[] => {
      if (c.priority !== priority || (c.roleId && !roleIds.includes(c.roleId))) return [];
      const found = titleFound(c, title);
      if (!found) return [];
      if (c.asked.length === 0) return ['asked'];
      const said = levelsSaid(found.words, new Set(found.hit));
      if (said.length === 0) return ['not_said'];
      return [said.every((levels) => isAsked(levels, c.asked)) ? 'asked' : 'other'];
    });
    return LEVEL_FITS.find((fit) => fits.includes(fit)) ?? 'not_said';
  };
}

/** Where a title's parts end: "Software Engineer, Backend", "Engineer (AI)", "Engineer - Data". */
const TITLE_PARTS = /[,;:|()[\]–—]|\s-\s?|\s?-\s/;
/** Fields named side by side: "AI/ML Engineer", "Data & Analytics Engineer". */
const SIDE_BY_SIDE = /\/|&|\sand\s/i;
/** Jobs of their own, whatever field is beside them: "Senior Manager, Data Engineering". */
const OTHER_JOBS = new Set(
  'manager director architect head vp president chief counsel partner'.split(' '),
);
/** Words that say how a job is done or at what level, not what it is. */
const ASIDE = new Set('software lead intern internship graduate grad new co op coop'.split(' '));

/** What the work is done with: a "Backend Java Engineer" is a backend engineer. */
const TECHNOLOGIES = new Set(
  (
    'java python go golang rust ruby rails php scala kotlin swift react angular vue vue.js node ' +
    'node.js javascript typescript net c# c++ django spring sql aws azure gcp kubernetes linux'
  ).split(' '),
);

/** A title's words that say what the job is ("Staff+" is a level; "C++" is not "C"). */
const jobWordsOf = (text: string): string[] =>
  titleWords(text.replace(/(\w{3})\+/g, '$1')).filter((w) => !ASIDE.has(w));

/** A role's title, read once for every job. */
interface RoleName {
  asked: Set<string>;
  wanted: string[];
  /** Whether `ASIDE` is left out: not from "Engineering lead", as "engineer" alone names no job. */
  aside: boolean;
  /** The technologies it asks for: any other in a job's title is left aside. */
  uses: string[];
}
function roleName(role: string): RoleName {
  const core = jobWordsOf(role);
  const aside = core.length > 1;
  const wanted = aside ? core : titleWords(role);
  const uses = wanted.filter((w) => TECHNOLOGIES.has(w));
  return { asked: new Set(tokens(role)), wanted, aside, uses };
}

/** A job's title, read once for every role: its parts' words, and each part's fields. */
interface TitleRead {
  /** The other jobs (`OTHER_JOBS`) its first part says. */
  others: string[];
  /** Its parts that say nothing but other jobs: "Data Engineering - Director". */
  alone: string[][];
  /** Each part's words, read whole, field by field, and each field with the job's own word. */
  ways: (role: RoleName) => string[][];
}
function readTitle(title: string): TitleRead {
  const parts = title.split(TITLE_PARTS).filter((part) => /\S/.test(part));
  const waysOf = (read: (text: string) => string[]) =>
    parts.flatMap((part) => {
      const fields = part.split(SIDE_BY_SIDE).map(read);
      if (fields.length === 1) return fields;
      const job = fields.at(-1)?.at(-1);
      // "AI/ML Engineer" is an AI engineer and an ML engineer.
      return [read(part), ...fields, ...(job ? fields.map((f) => [...f, job]) : [])];
    });
  const known = new Map<string, string[][]>();
  return {
    // In the first part, or as a part of its own: not the "Ads Manager" a job works on.
    others: tokens(parts[0] ?? '').filter((w) => OTHER_JOBS.has(w)),
    alone: parts
      .map(titleWords)
      .filter((words) => words.length > 0 && words.every((w) => OTHER_JOBS.has(w))),
    ways: ({ aside, uses }) => {
      const key = `${aside} ${uses.join(' ')}`;
      let ways = known.get(key);
      if (!ways) {
        const read = aside ? jobWordsOf : titleWords;
        ways = waysOf((text) =>
          read(text).filter((w) => !TECHNOLOGIES.has(w) || uses.includes(w)),
        ).filter((words) => words.length > 0);
        known.set(key, ways);
      }
      return ways;
    },
  };
}

/**
 * #755: whether a title names the role, or only has its words about something else ("Data Center
 * Engineer" for a data engineer). It names it when one part has the role's words together and in
 * order ("Applied AI Engineer"), or when the parts that say nothing else have them all, in any
 * order ("Software Engineer, Backend", "Manager of Engineering").
 */
function namesRole(title: TitleRead, role: RoleName): boolean {
  const { asked, wanted } = role;
  if (title.others.some((word) => !asked.has(word))) return false;
  if (title.alone.some((words) => words.every((w) => !asked.has(w)))) return false;
  const ways = title.ways(role);
  if (ways.some((words) => containsPhrase(words, wanted))) return true;
  const said = new Set<string>();
  for (const words of ways) {
    if (words.every((w) => wanted.includes(w))) for (const w of words) said.add(w);
  }
  return wanted.every((w) => said.has(w));
}
