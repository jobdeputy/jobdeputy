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

import {
  type EmployerSponsor,
  jobSponsorship,
  POSTED_WITHIN_DAYS,
  type PostedWithin,
} from '@jobdeputy/shared';
import {
  CONTRACT_ROLES,
  INTERNS_OF_THE_ROLE,
  LEVEL_OF_THE_ROLE,
  NOT_PEOPLE_MANAGERS,
  SENIOR_OF_THE_ROLE,
} from './classify/clean.js';
import { readRegion, regionNamed, regionsOfPlace } from './classify/packs/countries.js';
import { placeKey } from './classify/packs/country.js';
import { readItFacts } from './classify/packs/it-facts.js';
import { employerKey, jobEmployerKey } from './employer-name.js';

/**
 * #417: 2 adds the right to work (`no_sponsorship`), so stored verdicts are read again. #615: 3
 * adds only known sponsors (`not_known_sponsor`, `sponsor_in_text`, `sponsor_record`) and
 * `pay_not_stated`. #619: 4 compares a saved place's region. #693: 5 reads "Software development
 * engineer", "SDE-2" and "Dev Ops" as their other spellings. #436: 6 finds a role's title in a job's
 * other spelling. #762: 7 reads short forms written out too (`SPELLINGS`). #764: 8 adds
 * words written two ways. #767: 9 reads a level word with the words beside it (`levelAt`). #770:
 * 10 compares a saved city by its names and its state (`cityMatch`). #777: 11 does not compare a pay
 * too low to be a year's (`LEAST_A_YEAR`). #780: 12 reads the job type in a title too (`jobTypes`).
 * #784: 13 counts a remote place beside the workplace (`isOpenRemotely`).
 * #792: 14 reads "Staff+" as staff.
 * #794: 15 finds a role by its other names (`OTHER_NAMES`).
 * #804: 16 counts a role's own "Director" beside "Senior" (`ownLevels`).
 * #807: 17 finds a phrase however its hyphens are written. #813: 18 reads "infosec", "appsec" and
 * "MLOps" written out. #819: 19 reads a saved area as its cities (`withAreas`).
 * #821: 20 finds more roles by their other names, and reads "Data Engineer jobs" as the role.
 * #825: 21 reads "Registered Nurses" as "Registered Nurse" too.
 * #829: 22 reads "Database Admin" and "Dot Net Developer" as employers write them (`WRITTEN_AS`).
 * #831: 23 reads more saved areas as their cities or states.
 * #833: 24 reads a saved part of a city ("Central London") as the city.
 * #843: 25 reads more kinds of work as who does them ("Software Development").
 * #860: 26 reads more roles by their other names ("Help Desk Technician").
 * #867: 27 reads British spellings as American ones ("Programme Manager").
 * #872: 28 reads "MTS", and embedded and firmware engineers as each other.
 * #881: 29 reads "Data Entry" as that work, not as a level, and three more roles by other names.
 * #884: 30 reads "New Grad" as "Graduate", and first and second line support as help desk work.
 * #886: 31 reads "SW Engineer", "Tech Support" and more titles as they are usually written.
 * #897: 32 finds more narrow or rare titles' jobs under their usual name ("Mobile App Developer").
 * #953: 33 finds a tester's jobs by the work ("Manual Testing"), and "AWS DevOps Engineer".
 * #1036: 34 adds companies left out, posted within, and only jobs that state pay.
 */
export const FILTER_VERSION = 34;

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
  /** #1036: companies never wanted, by name (`employerKey`). */
  excludeCompanies?: readonly string[] | undefined;
  /** #1036: only jobs posted this recently; one that states no date is kept. */
  postedWithin?: PostedWithin | undefined;
  /** #1036: only jobs that state pay (`statesPay`). */
  payStatedOnly?: boolean | undefined;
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
  /** #1036: who posts it: the listing's name, and the board's key where it gives none. */
  companyName?: string | undefined;
  companyKey?: string | undefined;
  /** #1036: when the employer says it was posted (ISO 8601); never when we first saw it. */
  postedAt?: string | undefined;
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
  /** #1036: its company is one the person leaves out. */
  | 'company_left_out'
  /** #1036: posted before the time wanted. */
  | 'posted_too_early'
  /** #1036: a posting time is wanted and the job states no date: kept, and said. */
  | 'posted_not_stated'
  /** #1036: only jobs that state pay are wanted, and it states none. */
  | 'no_stated_pay'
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
  'posted_not_stated',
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

/** "Data Entry" is no entry level, nor are "Re-Entry Vehicles". */
const ENTRY_OF = new Set('data order field re'.split(' '));
const isEntryLevel = (before: string | undefined, after: string | undefined): boolean =>
  after === 'level' || !ENTRY_OF.has(before ?? '');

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
  // #792: staff already reads as every level above senior. "Senior+" and "II+" mean more than their
  // word, so they say no level.
  'staff+': 'staff',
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
  infosec: 'information security',
  appsec: 'application security',
  mlops: 'machine learning ops',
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
  grad: ['junior'],
  grads: ['junior'],
  entry: ['junior'],
  apprentice: ['intern', 'junior'],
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
  // #881: "Data Entry" asks for both its words: alone, "data" is every data job.
  const core = all.filter(
    (w, i) => !LEVEL_WORDS.has(w) || (w === 'entry' && !isEntryLevel(all[i - 1], all[i + 1])),
  );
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
 * "Cybersecurity" is "Cyber Security", "NodeJS" and "Node.js" are "Node", and a "System Engineer"
 * is a "Systems Engineer" (not the "System" of "Engineering Manager, Payment System"), as a
 * "Solution Architect" is a "Solutions Architect" (#764). "Admin" alone stays: it is often office
 * work. A word added here goes in `RESPELLED_PAIR` (catalog-search.ts) too.
 */
function respelled(title: string): string {
  return (
    title
      .replace(/\bsys(?:tems?)?[\s-]?admin(?:s|istrators?)?\b/gi, 'systems administrator')
      .replace(/\bcyber-?security\b/gi, 'cyber security')
      .replace(/\b(node|react|vue|angular)[ .-]?js\b/gi, '$1')
      .replace(/\bsystem(?=(?:\s+|-)(?:engineer(?:s|ing)?|analysts?|architects?)\b)/gi, 'systems')
      .replace(
        /\bsolution(?=\s+(?:engineer(?:s|ing)?|architects?|consultants?|analysts?|developers?)\b)/gi,
        'solutions',
      )
      .replace(
        /\bapplication(?=\s+(?:engineer(?:s|ing)?|developers?|architects?|analysts?|consultants?)\b)/gi,
        'applications',
      )
      .replace(/\brobotic(?=\s+(?:engineer(?:s|ing)?|technicians?)\b)/gi, 'robotics')
      // "Quality Control Engineer" is another job.
      .replace(
        /(?<!\b(?:quality|cost|project|document|production|traffic|access|pest|inventory|stock|material|infection|contamination|corrosion|fire|weight|configuration|version|change|damage)[\s-]|\b(?:quality|assurance|qa)(?:\s(?:&|and)\s|\s?\/\s?))\bcontrol(?=\s+(?:engineer(?:s|ing)?|technicians?)\b)/gi,
        'controls',
      )
      .replace(
        /\b(communication|partnership)(?=\s+(?:managers?|directors?|leads?|specialists?)\b)/gi,
        '$1s',
      )
  );
}

/** Someone who builds things: in their title "SDR" is a radio, "TPM" a chip, "RN" React Native. */
const BUILDER = /\b(?:engineers?|developers?|architects?|technicians?)\b/i;

interface ShortForm {
  short: RegExp;
  long: string;
  /** Titles where the same letters mean something else (see `meansOther`). */
  unless?: RegExp;
  /** The only titles where they mean this. */
  when?: RegExp;
}
/**
 * #884: a line of support, alone ("1st Line") or in a list ("1st/2nd Line", "1st, 2nd & 3rd Line"),
 * where each is one: "first line second line".
 */
const supportLine = (ordinal: string): RegExp => {
  const next = '(?:\\s?[/&,+-]\\s?|\\s(?:and|or|to)\\s)(?:1st|2nd|3rd|first|second|third)';
  return new RegExp(`\\b(?:${ordinal})(?:[\\s-]line\\b|(?=(?:${next}){1,2}[\\s-]line\\b))`, 'gi');
};

/**
 * #762: short forms written out. "PM" is left as it is (a product, project or program manager, or
 * the afternoon), and so is "CPA" (a licence asked for more often than the job).
 */
const SHORT_FORMS: readonly ShortForm[] = [
  { short: /\brns?\b/gi, long: 'registered nurse', unless: BUILDER },
  { short: /\blpns?\b/gi, long: 'licensed practical nurse' },
  { short: /\bdbas?\b/gi, long: 'database administrator' },
  { short: /\btpms?\b/gi, long: 'technical program manager', unless: BUILDER },
  { short: /\bbdrs?\b/gi, long: 'business development representative', unless: BUILDER },
  { short: /\bsdrs?\b/gi, long: 'sales development representative', unless: BUILDER },
  {
    // Not ServiceNow's product, nor the Scrum certificate.
    short: /\bcsms?\b/gi,
    long: 'customer success manager',
    unless: /\b(?:servicenow|scrum|agile|pmp|project|engineers?|developers?)\b/i,
  },
  { short: /\bfp\s?&\s?a\b/gi, long: 'financial planning and analysis' },
  { short: /\br\s?&\s?d\b/gi, long: 'research and development' },
  { short: /\biam\b/gi, long: 'identity and access management' },
  { short: /\binfra\b/gi, long: 'infrastructure' },
  {
    // Not "Power BI", nor a prefix ("bi-weekly", "bi-lingual").
    short:
      /(?<!\bpower[\s-]?)\bbi\b(?![\s-]?(?:weekly|monthly|annual|lingual|litera|directional))/gi,
    long: 'business intelligence',
  },
  {
    // Not hours or pay: "12 HR", "$30/hr", "30 USD/hr", "$30 an hr". "Payroll/HR Manager" is one,
    // and so is a number's when a job's word follows: "2025 HR Intern", "Tier 1 HR Specialist".
    short:
      /(?<!\d\+?[\s-]{0,3}(?:usd)?\s?\/?\s{0,2}|\b(?:per|an?)[\s/]{1,2})\bhr\b|(?<=\d\s(?:-\s)?)hr(?=\s(?:interns?|managers?|assistants?|specialists?|business|generalists?|coordinators?|directors?|partners?|operations|leads?|analysts?|administrators?|representatives?)\b)/gi,
    long: 'human resources',
  },
  // #764: words written two ways, and more short forms.
  { short: /\bhomecare\b/gi, long: 'home care' },
  // #867: British spellings.
  { short: /\bprogramme\b/gi, long: 'program' },
  { short: /\bprogrammes\b/gi, long: 'programs' },
  { short: /\bcentre\b/gi, long: 'center' },
  { short: /\bcentres\b/gi, long: 'centers' },
  { short: /\bmodeller\b/gi, long: 'modeler' },
  { short: /\bmodelling\b/gi, long: 'modeling' },
  { short: /\boptimisation\b/gi, long: 'optimization' },
  { short: /\borganisation\b/gi, long: 'organization' },
  { short: /\bhelpdesk\b/gi, long: 'help desk' },
  { short: /\bgo[\s-]to[\s-]market\b/gi, long: 'gtm' },
  {
    // The language: "Backend Engineer (Go)", "Go/Java". Not "Grab & Go", "Go-Live" or "on the go".
    short:
      /(?<!&\s?|\b(?:[Aa]nd|[Nn]|[Tt]o|[Tt]he|[Oo]n)[\s-])\bGo\b(?![\s-](?:[Tt]o|[Ll]ive|[Gg]etter|[Aa]head)\b)|^\s?go(?=\s(?:engineer|developer|programmer|software|backend)s?\b)/g,
    long: 'golang',
  },
  { short: /\blawyers?\b|\battorneys\b/gi, long: 'attorney' },
  { short: /\btechnicians\b/gi, long: 'technician' },
  // "Dev Ops" is DevOps, and "Co-Ops" are students.
  { short: /(?<!\b(?:dev|co)[\s/-]?)\bops\b/gi, long: 'operations' },
  // Not "Next-Gen AI".
  {
    short: /(?<!\b(?:next|\dnd|\drd|\dth)[\s-])\bgen[\s-]?ai\b/gi,
    long: 'generative artificial intelligence',
  },
  { short: /\bfdes?\b/gi, long: 'forward deployed engineer' },
  // #886: "SW" only before the work it is of: a "SW Region Manager" works in the south-west.
  {
    short:
      /\bs\/?w(?=[\s-](?:engineer(?:s|ing)?|engg|developers?|development|dev|architects?|qa|test(?:er|ing)?|quality)\b)/gi,
    long: 'software',
  },
  { short: /\bengg\b/gi, long: 'engineer' },
  { short: /\btech[\s-]support\b/gi, long: 'technical support' },
  // #884: the UK's "Graduate Software Engineer" is a "Software Engineer, New Grad".
  // Not an internship's "Grad Year: 2027".
  { short: /\b(?:new[\s-])?grad(?:uate)?s?\b(?![\s-](?:year|date))/gi, long: 'graduate' },
  { short: supportLine('1st|first'), long: 'first line' },
  { short: supportLine('2nd|second'), long: 'second line' },
  { short: supportLine('3rd|third'), long: 'third line' },
  // The whole phrase as one word: "member" and "technical" apart are other jobs.
  { short: /\bmembers? of (?:the )?technical staff\b/gi, long: 'mts' },
  { short: /\bgrc\b/gi, long: 'governance risk and compliance' },
  { short: /\behs\b/gi, long: 'environmental health and safety' },
  { short: /\benvironment(?=,?\shealth\b)/gi, long: 'environmental' },
  { short: /\brbts?\b/gi, long: 'registered behavior technician' },
  { short: /\bbcbas?\b/gi, long: 'board certified behavior analyst' },
  {
    short: /\bcnas?\b|\bcertified\snurs(?:e|ing)\s(?:aide|assistant)s?\b/gi,
    long: 'certified nursing assistant',
  },
  { short: /\bslps?\b/gi, long: 'speech language pathologist' },
  // Not the chip, nor a home health visit's "start of care".
  { short: /\bsoc\b/gi, long: 'security operations center', when: /\banalysts?\b/i },
  {
    // Capitals, or first in the title but for its level: "it" is a word. Not "Non-IT".
    short:
      /(?<!\b[Nn][Oo][Nn][\s-]?)\bIT\b|(?<=^\s?(?:(?:[Ss]enior|[Ss]r\.?|[Jj]unior|[Jj]r\.?|[Ll]ead|[Ss]taff|[Pp]rincipal)\s){0,2})\b[Ii]t\b(?!['’])/g,
    long: 'information technology',
  },
];
/**
 * The words `writtenOut` writes next to each other, two by two ("registered nurse"), without
 * its "and"s: a search keeps them together, as words apart in a title say something else. Not
 * "deployed engineer": a "Forward Deployed Software Engineer" is one.
 */
export const WRITTEN_PAIRS: ReadonlySet<string> = new Set(
  SHORT_FORMS.flatMap(({ long }) => {
    const words = long.split(' ').filter((w) => w !== 'and');
    return words.slice(1).map((w, i) => `${words[i]} ${w}`);
  }).filter((pair) => pair !== 'deployed engineer'),
);

/**
 * A hyphen beside a written-out form or inside one: "BI-Developer" is a "Business intelligence
 * developer", and "Speech-Language" is "Speech language".
 */
const LONG_FORMS = SHORT_FORMS.map(({ long }) => long).join('|');
const INSIDE = [...WRITTEN_PAIRS]
  .map((pair) => pair.split(' '))
  .map(([a, b]) => `(?<=\\b${a})-(?=${b}\\b)`)
  .join('|');
const JOINED = new RegExp(
  `(?<=\\b(?:${LONG_FORMS}))-(?=\\w)|(?<=\\w)-(?=(?:${LONG_FORMS})\\b)|${INSIDE}`,
  'gi',
);

/** Where a title's parts end: "Software Engineer, Backend", "Engineer (AI)", "Engineer - Data". */
const TITLE_PARTS = /[,;:|()[\]–—]|\s-\s?|\s?-\s/;
/**
 * Whether a short form means something else here: read in the title's first part when it is there
 * ("Staff TPM, Developer Platform" is no developer), else in all of it ("Engineer - SDR").
 */
function meansOther(title: string, { short, unless }: ShortForm): boolean {
  if (!unless?.test(title)) return false;
  const first = title.split(TITLE_PARTS)[0] ?? '';
  return first.search(short) < 0 || unless.test(first);
}
/** Any of the short forms: most titles have none, and are read once instead of by each. */
const ANY_SHORT = new RegExp(SHORT_FORMS.map(({ short }) => short.source).join('|'), 'i');

function writtenOut(title: string): string {
  const long = ANY_SHORT.test(title)
    ? SHORT_FORMS.reduce(
        (text, form) =>
          form.when?.test(title) === false || meansOther(title, form)
            ? text
            : text.replace(form.short, form.long),
        title,
      )
    : title;
  // As "FP&A" is written out, so an excluded "Planning & Analysis" is the same words.
  const words = long.includes('&') ? long.replace(/\s&\s/g, ' and ') : long;
  return words.includes('-') ? words.replace(JOINED, ' ') : words;
}

/**
 * #764: two words that are one thing, as one word: "Data Center" is "Datacenter". Not the other way
 * round: apart, their words say something else ("Data Engineer", "Operations Engineer").
 */
function joinedUp(title: string): string {
  return title
    .replace(/\bdata[\s-]?centers?\b/gi, 'datacenter')
    .replace(/\b(?:ml|machine\slearning)[\s-]?(?:ops|operations)\b/gi, 'mlops')
    .replace(/\bsec(?:urity\s)?[\s-]?(?:ops|operations)\b(?!\scenter)/gi, 'secops');
}

/** Each step reads what the one before gave. */
const STEPS = [respelled, writtenOut, joinedUp];
/**
 * A title's other spellings, each read only where a job and a role don't match in the one before:
 * so each finds more jobs, and none hides one found without it.
 */
export const SPELLINGS: readonly ((title: string) => string)[] = STEPS.map(
  (_, at) => (title) => STEPS.slice(0, at + 1).reduce((text, step) => step(text), title),
);

/**
 * Whether the role's `WRITTEN_PAIRS` are together in the job: "R&D" gives no "Business development".
 * Not asked of words that both wrote out themselves: "Home Health Care" is home care.
 */
function pairsTogether(job: JobTitle, at: number, role: string[], roleBefore: string[]): boolean {
  const words = job.spelled(at).words.filter((w) => w !== 'and');
  const before = job.spelled(0).set;
  const own = (w: string) => before.has(w) && roleBefore.includes(w);
  return role.every((w, i) => {
    const last = role[i - 1];
    if (last === undefined || !WRITTEN_PAIRS.has(`${last} ${w}`) || (own(last) && own(w)))
      return true;
    return words.some((x, k) => x === w && words[k - 1] === last);
  });
}

/** A title's words. */
interface TitleWords {
  words: string[];
  set: Set<string>;
}
/** A job's title as words: as written, and in each of `SPELLINGS` when a role needs that. */
interface JobTitle extends TitleWords {
  spelled: (at: number) => TitleWords;
}
function jobTitle(title: string): JobTitle {
  const known = new Map<string, TitleWords>();
  const read = (text: string): TitleWords => {
    let found = known.get(text);
    if (!found) {
      const words = tokens(text);
      found = { words, set: new Set(words) };
      known.set(text, found);
    }
    return found;
  };
  // Each step once for a job, however many roles ask.
  const texts = [title];
  return {
    ...read(title),
    spelled: (at) => {
      for (const step of STEPS.slice(texts.length - 1, at + 1))
        texts.push(step(texts.at(-1) ?? ''));
      return read(texts[at + 1] ?? title);
    },
  };
}

const DEVELOPER_RELATIONS = ['engineer', 'relations'];
/**
 * Whether a title has a role's words. #881: "Developer Relations" side by side: "Employee Relations
 * Partner, Engineering" has both.
 */
const hasRole = ({ words, set }: TitleWords, role: string[]): boolean =>
  containsAll(set, role) &&
  (!containsPhrase(role, DEVELOPER_RELATIONS) || containsPhrase(words, DEVELOPER_RELATIONS));

/**
 * The role's title a job has, with the job's words it was found in: as written, else both in the
 * first of `SPELLINGS` that finds it (`at`), where the excluded words are then read so too.
 */
function titleFound(
  c: Pick<Candidate, 'titles' | 'spelled'>,
  job: JobTitle,
): { hit: string[]; words: string[]; at?: number } | undefined {
  const written = c.titles.find((words) => hasRole(job, words));
  if (written) return { hit: written, words: job.words };
  for (const [at, titles] of c.spelled.entries()) {
    const read = job.spelled(at);
    const hit = titles.find(
      (title, i) =>
        hasRole(read, title) &&
        (at === 0 || pairsTogether(job, at, title, c.spelled[0]?.[i] ?? [])),
    );
    if (hit) return { hit, words: read.words, at };
  }
  return undefined;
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

/** Jobs whose "Staff" is no level: a "Staff Accountant" is an accountant on the staff. */
const STAFF_JOBS = new Set(
  'accountant attorney auditor nurse pharmacist physician registered rn therapist'.split(' '),
);
/** Who runs a programme for graduates or early careers is not one of them. */
const RUNS_PROGRAMS = new Set(
  'manager coordinator advisor adviser recruiter director officer specialist head'.split(' '),
);
/** Beside "Co-op" these are a cooperative, not a student's job. */
const COOPERATIVE = new Set(
  'store stores shop grocery food foods bank housing credit market retail'.split(' '),
);
const PROGRAM = /^program(?:me)?s?$/;
/**
 * #767: what the word at `at` says of the level, read with the words beside it: "Early Career" is
 * junior, and the "Staff" of "Member of Technical Staff" is no level. Words that belong to the
 * role ("Senior Living", "Graduate School") are the classifier's.
 */
function levelAt(words: string[], at: number): Seniority[] | undefined {
  const word = words[at] as string;
  const next = words[at + 1] ?? '';
  const last = words[at - 1] ?? '';
  const ofTheRole = LEVEL_OF_THE_ROLE[/^grads?$/.test(word) ? 'graduate' : word];
  // "Software Engineer, Graduate Program" is a graduate's job; its "Manager" runs it.
  const program = (after: string) =>
    PROGRAM.test(after) && !words.some((w) => RUNS_PROGRAMS.has(w));
  if (Object.hasOwn(LEVEL_OF, word) && ofTheRole?.has(next) && !program(next)) return undefined;
  switch (word) {
    // Who runs intern programs, several of them, is no intern. A "Product Manager Internship
    // Program" is one.
    case 'intern':
    case 'interns':
    case 'internship':
    case 'internships':
      return /^program(?:me)?s$/.test(next) && words.slice(0, at).some((w) => RUNS_PROGRAMS.has(w))
        ? undefined
        : entryOf(LEVEL_OF, word);
    case 'early':
      if (next !== 'career') return undefined;
      return PROGRAM.test(words[at + 2] ?? '') && !program(words[at + 2] ?? '')
        ? undefined
        : ['junior'];
    // `tokens` gives "Co-op" as "coop", "co" and "op".
    case 'co':
    case 'coop':
    case 'coops': {
      if (word === 'co' && next !== 'op') return undefined;
      const beside = words.slice(Math.max(0, at - 2), at + 4);
      return beside.some((w) => COOPERATIVE.has(w)) ? undefined : ['intern'];
    }
    case 'staff': {
      const member = words.slice(Math.max(0, at - 5), at);
      const named = member.some((w, i) => /^members?$/.test(w) && member[i + 1] === 'of');
      return named || STAFF_JOBS.has(next) ? undefined : LEVEL_OF.staff;
    }
    case 'senior':
      return SENIOR_OF_THE_ROLE.has(next) ? undefined : LEVEL_OF.senior;
    case 'entry':
      return isEntryLevel(last, next) ? LEVEL_OF.entry : undefined;
    // A bank's "Assistant Vice President" is no executive.
    case 'president':
      return words[at - 2] === 'assistant' ? undefined : LEVEL_OF.president;
    default:
      return entryOf(LEVEL_OF, word);
  }
}

/** Whether a word is the role's own. #881: beside its "Data Entry", an "Entry Level" is a level. */
const isOfRole = (jobWords: string[], at: number, roleWords: Set<string>): boolean => {
  const word = jobWords[at] as string;
  if (!roleWords.has(word)) return false;
  return word !== 'entry' || !isEntryLevel(jobWords[at - 1], jobWords[at + 1]);
};

/**
 * What each level word of a title can mean, ignoring words that belong to the role's own title. A
 * level word wins over a grade ("Senior Software Engineer II" is senior).
 */
function levelsSaid(jobWords: string[], roleWords: Set<string>): Seniority[][] {
  const said: Seniority[][] = [];
  for (const at of jobWords.keys()) {
    const levels = isOfRole(jobWords, at, roleWords) ? undefined : levelAt(jobWords, at);
    if (levels) said.push(levels);
  }
  // "Intern (Grad Year 2027)" is an internship and no junior job, the role's own "Intern" too.
  const interns = jobWords.some((_, at) => sameLevels(levelAt(jobWords, at) ?? [], ['intern']));
  if (interns && said.length > 0) return said.filter((levels) => !sameLevels(levels, ['junior']));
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
function jobLevels(jobWords: string[], roleWords: Set<string>): Set<Seniority> {
  const levels = new Set(levelsSaid(jobWords, roleWords).flat());
  for (const own of ownLevels([...levels], roleWords, jobWords)) levels.add(own);
  return levels;
}
/**
 * #804: a role's own words that lead people: a "Senior Director" is a director. Not "head", which may
 * be a robot\'s.
 */
const LEADS = new Set('director president chief lead'.split(' '));
/** Beside one of these, or a grade alone ("II"), a manager manages people: not a "New Grad". */
const MANAGER_GRADES: readonly Seniority[] = ['senior', 'lead', 'principal'];
/**
 * #767, #804: the levels the role's own words say beside another level: a "Senior Engineering
 * Manager" is a manager too, and so is an "Engineering Manager II". Not a "Senior Product Manager",
 * who manages no people. None when the title says no other level: it is then not read at all.
 */
function ownLevels(
  levels: readonly Seniority[],
  roleWords: Set<string>,
  jobWords: string[],
): Seniority[] {
  if (levels.length === 0) return [];
  // A level word, not only a grade ("II").
  const worded = jobWords.some(
    (_, at) => !isOfRole(jobWords, at, roleWords) && levelAt(jobWords, at),
  );
  // A "Chief of Staff Intern" is no executive, nor a "Technical Lead, New Grad" a lead.
  if (levels.includes('intern') || (worded && levels.every((level) => level === 'junior')))
    return [];
  const own = jobWords.flatMap((word, at) =>
    LEADS.has(word) && roleWords.has(word) ? (levelAt(jobWords, at) ?? []) : [],
  );
  const manages =
    roleWords.has('manager') &&
    (!worded || levels.some((level) => MANAGER_GRADES.includes(level))) &&
    !NOT_PEOPLE_MANAGERS.some((words) => containsPhrase(jobWords, [...words, 'manager']));
  return manages ? [...own, 'manager'] : own;
}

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

/** A country by its whole name or code, and nothing else: "USA", "U.S.", "United Kingdom". */
const countryNamed = (text: string): string | undefined => {
  const name = text.toLowerCase().replace(/\./g, '').trim();
  return name === 'us' || name === 'usa' ? 'US' : COUNTRY_NAMES.get(name);
};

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

/** #770: the other names of one city, as `placeKey` writes them. */
const CITY_NAMES: readonly (readonly [RegExp, string])[] = [
  [/\b(?:new york city|nyc)\b/g, 'new york'],
  [/\bwashington d ?c\b/g, 'washington'],
];
/**
 * A borough, or a well-known part of one, is New York for a job, as a whole name: not "Manhattan
 * Beach" or "Brooklyn Park".
 */
const NAMES_BOROUGH =
  /manhattan|brooklyn|queens|bronx|staten|long island|harlem|flushing|astoria|tribeca/;
const BOROUGH =
  /^(?:(?:(?:downtown|midtown|lower|upper) )?(?:manhattan|brooklyn)|brooklyn heights|queens(?: village)?|(?:the )?bronx|staten island|long island city|(?:east )?harlem|flushing|astoria|tribeca)(?: ny| new york)?(?: \d{5})?$/;
/** Cities with a state's name: after another city it is the state ("Albany, New York"). */
const NAMED_AS_STATE = new Set(['new york', 'washington']);
/** Between the places of one text, and between a place and its state. */
const PLACE_BREAK = /[,;|/()&+–—]|- | (?:and|or) /i;
/** Between two places only: a comma may stand before a state. One space at most: `oneSpaced`. */
const TWO_PLACES = /[;|/&+]| (?:and|or) /i;
const oneSpaced = (text: string): string => text.split(/\s/).filter(Boolean).join(' ');
/** `text` with each city under one name. `boroughs`: nothing says it is outside New York. */
function cityKey(text: string, boroughs: boolean): string {
  const key = CITY_NAMES.reduce((all, [names, city]) => all.replace(names, city), placeKey(text));
  if (!boroughs || !NAMES_BOROUGH.test(key)) return key;
  return oneSpaced(text)
    .split(PLACE_BREAK)
    .map((part) => (BOROUGH.test(placeKey(part)) ? 'new york' : cityKey(part, false)))
    .filter((part) => part !== '')
    .join(' ');
}

/** One city in two states: the saved state says nothing against the other's jobs. */
const IN_TWO_STATES = new Set(['kansas city', 'chandigarh']);

/** Whether a text names a city that shares its state's name as the city: first, or before a state. */
function namesBeforeState(text: string, city: string, boroughs: boolean): boolean {
  return oneSpaced(text)
    .split(TWO_PLACES)
    .some((one) => {
      const parts = one.split(',');
      return parts.some((part, at) => {
        if (!` ${cityKey(part, boroughs)} `.includes(` ${city} `)) return false;
        const next = parts[at + 1];
        // "New York City" and "Washington, DC" say it themselves; "New York 14850" does not.
        const said = placeKey(part).replace(/ (?:state|\d{5}|\d{5} \d{4})$/, '');
        return (
          at === 0 || said !== city || (next !== undefined && regionNamed('US', next) !== undefined)
        );
      });
    });
}

/** #831: an office's street alone, no city: "San Francisco Office (Fremont St)". Read so only
 * when the job says its city apart: the bracket may be all that names it. */
const STREET = /\([^(),;:/–—-]* (?:st|street|ave|avenue|blvd|rd|road)\.?\)/gi;

/** Whether a job's place is in the city: its words name it, and nothing says another place. */
function cityMatch(
  at: FilterJob['locations'][number],
  place: FilterPlace & { city: string },
  country: string | undefined,
): Tri {
  const location =
    at.city && at.text.includes('(') ? { ...at, text: at.text.replace(STREET, ' ') } : at;
  const elsewhere: Tri = country === place.country ? 'no' : 'unknown';
  const { country: _, city: __, region: ___, ...words } = location;
  const city = cityKey(
    place.city,
    place.country === 'US' &&
      (place.region === undefined || readRegion('US', place.region) === readRegion('US', 'NY')),
  );
  // As saved too: "US-NY-Brooklyn" for a saved Brooklyn.
  const saved = placeKey(place.city);
  const names = (text: string) =>
    ` ${text} `.includes(` ${city} `) || ` ${text} `.includes(` ${saved} `);
  // "Washington, D.C." says its region itself.
  const region = place.region ?? (/^washington d ?c$/.test(saved) ? 'DC' : undefined);
  const boroughs =
    city === 'new york' &&
    NAMES_BOROUGH.test(placeKey(`${location.city ?? ''} ${location.text}`)) &&
    regionMatch(location, 'US', 'NY') !== 'no';
  const text = cityKey(location.text, boroughs);
  const own = cityKey(location.city ?? '', boroughs);
  if (city === '' || !(names(own) || names(text))) return elsewhere;
  // "Albany, New York" names the state, not the city.
  const state = place.country === 'US' && NAMED_AS_STATE.has(city);
  if (state && own !== '' && !names(own) && !names(text.replace(`${own} ${city}`, own)))
    return elsewhere;
  // "Portland, ME" for Portland, OR, and "Seattle, Washington" for Washington, DC.
  // "Ithaca, New York" with no city field: the state, or a part of the city we don't know.
  const surely = !state || own !== '' || namesBeforeState(location.text, city, boroughs);
  const named: Tri = surely ? 'yes' : 'unknown';
  if (region === undefined || IN_TWO_STATES.has(city)) return named;
  if (regionMatch(location, place.country, region) !== 'no') return named;
  // The job's words over the feed's fields: "Washington, D.C." filed under Arlington, Virginia, and
  // "Seattle and San Francisco" filed under California, whose state is the other city's.
  const others = own !== '' && !names(own);
  const said = oneSpaced(words.text)
    .split(TWO_PLACES)
    .some((part) => {
      if (!names(cityKey(part, boroughs))) return false;
      const match = regionMatch({ ...words, text: part }, place.country, region);
      return match === 'yes' || (others && match === 'unknown');
    });
  if (said) return 'yes';
  // "Washington, United States": the state or the city.
  const first = cityKey(location.text.split(',')[0] ?? '', boroughs);
  return first === city && location.region === undefined ? 'unknown' : elsewhere;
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
  return cityMatch(location, { ...place, city: place.city }, country);
}

/**
 * #772: a place as a person or an assistant types it, in `country`: "Seattle, WA, USA", "Austin TX",
 * "Texas", "NYC". "New York" and "Washington" alone are the cities.
 */
export function askedPlace(text: string, country: string): FilterPlace {
  // "Austin (TX)", "Austin - TX" and "Seattle / WA" too.
  const parts = oneSpaced(text)
    .split(/[,;|/()–—]|- | -/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  // Only a whole part that is the country's own name or code: "IN" for the US is Indiana.
  const last = parts.at(-1) ?? '';
  const isCountry = countryNamed(last) === country || last.toUpperCase() === country;
  if (regionNamed(country, last) === undefined && isCountry) parts.pop();
  if (parts.length === 0) return last === '' ? { country, city: text } : { country };
  if (parts.length === 1) {
    const only = parts[0] as string;
    const region = regionNamed(country, only);
    if (region !== undefined && !NAMED_AS_STATE.has(placeKey(only))) return { country, region };
    const words = only.split(' ');
    const code = words.at(-1) as string;
    const state = words.length > 1 && code.length === 2 ? regionNamed(country, code) : undefined;
    return state === undefined
      ? { country, city: only }
      : { country, region: state, city: words.slice(0, -1).join(' ') };
  }
  const region = regionNamed(country, parts.at(-1) as string);
  return region === undefined
    ? { country, city: parts.join(' ') }
    : { country, region, city: parts.slice(0, -1).join(' ') };
}

const cities = (region: string, names: string): FilterPlace[] =>
  names.split('|').map((city) => ({ country: 'US', region, city }));
const SILICON_VALLEY = cities(
  'CA',
  'San Jose|Santa Clara|Sunnyvale|Mountain View|Palo Alto|Cupertino|Menlo Park|Milpitas|Los Gatos|Los Altos|Campbell|Redwood City',
);
const BAY_AREA = [
  ...cities(
    'CA',
    'San Francisco|Bay Area|South San Francisco|Oakland|Berkeley|Emeryville|San Mateo|Foster City|Burlingame|San Bruno|San Carlos|Belmont|Fremont|Newark|Hayward|Pleasanton|Livermore|Dublin|San Ramon|Walnut Creek',
  ),
  ...SILICON_VALLEY,
];
const DALLAS = cities(
  'TX',
  'Dallas|Fort Worth|Plano|Irving|Frisco|Arlington|Richardson|Addison|Carrollton|Lewisville|Coppell|Grapevine|Southlake|Westlake|McKinney|Allen|Farmers Branch',
);
const TRIANGLE = cities('NC', 'Raleigh|Durham|Cary|Chapel Hill|Morrisville|Research Triangle Park');
/** #831: more areas. The cities employers name in them, or whole states. */
const states = (codes: string): FilterPlace[] =>
  codes.split(' ').map((region) => ({ country: 'US', region }));
const EAST_BAY = cities(
  'CA',
  'Oakland|Berkeley|Emeryville|Alameda|Fremont|Newark|Hayward|San Leandro|Pleasanton|Livermore|Dublin|San Ramon|Walnut Creek|Concord',
);
const ORANGE_COUNTY = cities(
  'CA',
  'Irvine|Costa Mesa|Santa Ana|Anaheim|Newport Beach|Huntington Beach|Tustin|Fullerton|Aliso Viejo|Lake Forest|Laguna Hills|Mission Viejo',
);
const LOS_ANGELES = cities(
  'CA',
  'Los Angeles|Santa Monica|Culver City|El Segundo|Torrance|Long Beach|Hawthorne|Pasadena|Burbank|Glendale|Manhattan Beach|Redondo Beach|Playa Vista|Venice|Beverly Hills|West Hollywood|Inglewood|Pomona',
);
const SOUTHERN_CALIFORNIA = [
  ...LOS_ANGELES,
  ...ORANGE_COUNTY,
  ...cities(
    'CA',
    'San Diego|Poway|Carlsbad|La Jolla|Riverside|San Bernardino|Ontario|Santa Barbara|Thousand Oaks',
  ),
];
const NORTHERN_CALIFORNIA = [
  ...BAY_AREA,
  ...EAST_BAY,
  ...cities('CA', 'Sacramento|Folsom|Roseville|Santa Rosa|Santa Cruz'),
];
const NORTHERN_VIRGINIA = cities(
  'VA',
  'Arlington|Alexandria|McLean|Reston|Herndon|Tysons|Tysons Corner|Vienna|Fairfax|Falls Church|Chantilly|Ashburn|Sterling|Springfield|Leesburg|Manassas',
);
const DC_AREA = [
  ...cities('DC', 'Washington'),
  ...cities(
    'MD',
    'Bethesda|Rockville|Silver Spring|Gaithersburg|College Park|Greenbelt|Germantown',
  ),
  ...NORTHERN_VIRGINIA,
];
const SOUTH_FLORIDA = cities(
  'FL',
  'Miami|Fort Lauderdale|West Palm Beach|Palm Beach|Boca Raton|Coral Gables|Doral|Aventura|Hollywood|Sunrise|Plantation|Miramar|Delray Beach',
);
const TAMPA_BAY = cities('FL', 'Tampa|St. Petersburg|Clearwater');
const NEW_ENGLAND = 'ME NH VT MA RI CT';
const PACIFIC_NORTHWEST = 'WA OR';

/** #811: US areas and short names people type, as the cities they mean. "LA" stays Louisiana. */
const US_AREAS: ReadonlyMap<string, FilterPlace[]> = new Map([
  ['sf', cities('CA', 'San Francisco')],
  ['bay area', BAY_AREA],
  ['sf bay area', BAY_AREA],
  ['san francisco bay area', BAY_AREA],
  ['silicon valley', SILICON_VALLEY],
  ['dfw', DALLAS],
  ['dallas fort worth', DALLAS],
  ['research triangle', TRIANGLE],
  ['research triangle park', TRIANGLE],
  ['rtp', TRIANGLE],
  [
    'washington dc baltimore',
    [
      ...cities('DC', 'Washington'),
      ...cities('MD', 'Baltimore|Bethesda|Rockville|Silver Spring|Columbia|Gaithersburg'),
      ...cities('VA', 'Arlington|Alexandria|McLean|Reston|Herndon|Tysons|Fairfax|Chantilly'),
    ],
  ],
  ['twin cities', cities('MN', 'Minneapolis|St. Paul|Bloomington|Eden Prairie')],
  ['chicagoland', cities('IL', 'Chicago')],
  ['philly', cities('PA', 'Philadelphia')],
  ['vegas', cities('NV', 'Las Vegas')],
  // #831
  ['south bay', SILICON_VALLEY],
  ['east bay', EAST_BAY],
  ['orange county', ORANGE_COUNTY],
  ['southern california', SOUTHERN_CALIFORNIA],
  ['socal', SOUTHERN_CALIFORNIA],
  ['northern california', NORTHERN_CALIFORNIA],
  ['norcal', NORTHERN_CALIFORNIA],
  ['northern virginia', NORTHERN_VIRGINIA],
  ['nova', NORTHERN_VIRGINIA],
  ['dmv', DC_AREA],
  ['south florida', SOUTH_FLORIDA],
  ['tampa bay', TAMPA_BAY],
  ['silicon slopes', cities('UT', 'Lehi|Salt Lake City|Provo|Orem|Draper|Sandy|American Fork')],
  ['new england', states(NEW_ENGLAND)],
  ['pacific northwest', states(PACIFIC_NORTHWEST)],
  ['pnw', states(PACIFIC_NORTHWEST)],
  ['west coast', states('CA OR WA')],
  ['midwest', states('IL IN IA KS MI MN MO NE ND OH SD WI')],
  ['east coast', states(`${NEW_ENGLAND} NY NJ PA DE MD DC VA NC SC GA FL`)],
]);
/** The cities around these, for "Greater Seattle" and "Boston area". */
const US_AROUND: ReadonlyMap<string, FilterPlace[]> = new Map([
  ['seattle', cities('WA', 'Seattle|Bellevue|Redmond|Kirkland|Bothell|Renton')],
  ['boston', cities('MA', 'Boston|Cambridge|Somerville|Waltham|Burlington|Newton|Watertown')],
  ['san francisco', BAY_AREA],
  ['sf', BAY_AREA],
  ['dallas', DALLAS],
  ['los angeles', LOS_ANGELES],
  ['washington dc', DC_AREA],
  ['washington d c', DC_AREA],
  // "Washington, DC area"; with another state, it is not meant.
  ['washington', DC_AREA],
  ['miami', SOUTH_FLORIDA],
  ['tampa', TAMPA_BAY],
]);
/** With "greater", "near" or "area" these codes are the city: "LA area", "NY metro". */
const US_AROUND_CODE: ReadonlyMap<string, FilterPlace[]> = new Map([
  ['la', LOS_ANGELES],
  ['dc', DC_AREA],
  ['d c', DC_AREA],
  ['ny', cities('NY', 'New York')],
]);
/** With their state alone, only the city: "LA, CA". */
const US_CODE: ReadonlyMap<string, FilterPlace[]> = new Map([
  ['la', cities('CA', 'Los Angeles')],
  ['ny', cities('NY', 'New York')],
]);
const NEAR = /^(?:in|near|around|greater|the) /i;
/** #833: a part of a city is the city. Only London's: "Central Texas" is no Texas. */
const PART = /^(?:downtown |(?:central|inner|outer|north|south|east|west|city of) (?=london\b))/i;
/** At the end, or before the state: "Seattle area, WA". */
const AREA = / (?:(?:metro|metropolitan) area|metroplex|metro|area)(?=,|$)/i;

/** #811: `askedPlace`, and for an area ("Bay Area", "Greater Seattle, WA") the cities in it. */
export function askedPlaces(text: string, country: string): FilterPlace[] {
  const asIs = askedPlace(text, country);
  let typed = oneSpaced(text);
  let around = false;
  let part = false;
  for (;;) {
    const read = askedPlace(typed, country);
    const key = placeKey(read.city ?? typed);
    const state = read.city === undefined ? undefined : read.region;
    // "LA" alone is Louisiana; "LA area" and "LA, CA" are the city.
    const code = around
      ? US_AROUND_CODE.get(key)
      : part || state !== undefined
        ? US_CODE.get(key)
        : undefined;
    const area = code ?? (around ? US_AROUND.get(key) : undefined) ?? US_AREAS.get(key) ?? [];
    // The state says which area is meant, not which part: "Washington DC-Baltimore Area, DC".
    const isMeant =
      country === 'US' &&
      area.some(
        ({ region = '' }) =>
          state === undefined || readRegion('US', region) === readRegion('US', state),
      );
    if (isMeant) return [asIs, ...area];
    // One word at a time: "the Bay Area" is the Bay Area.
    const before = [NEAR, PART].find((words) => words.test(typed)) ?? AREA;
    const shorter = typed.replace(before, '');
    // "Near me" is not Maine; "near ME" is.
    if (/^me$/i.test(shorter) && shorter !== 'ME') return [asIs];
    if (shorter === typed) return typed === oneSpaced(text) ? [asIs] : [asIs, read];
    // "In Seattle" is the city; "near Seattle" and "Seattle area" are around it.
    part ||= before === PART;
    around ||= before !== PART && !/^(?:in|the) /i.test(typed);
    typed = shorter;
  }
}

/** #819: saved places, and for an area saved as a city ("Bay Area, CA") the cities in it. */
const withAreas = (places: FilterPlace[]): FilterPlace[] =>
  places.flatMap((place) => {
    if (place.city === undefined) return [place];
    const text = [place.city, ...(place.region ? [place.region] : [])].join(', ');
    // The first is the text as it is: the saved place itself.
    return [place, ...askedPlaces(text, place.country).slice(1)];
  });

/** #772: whether a job's place is surely in the place asked for; unclear is no, unlike a setting. */
export function isInPlace(location: FilterJob['locations'][number], place: FilterPlace): boolean {
  if (placeMatch(location, place, false) !== 'yes') return false;
  if (place.city === undefined || place.region === undefined) return true;
  const region = regionMatch(location, place.country, place.region);
  // One city in two states: the state asked for is the one meant.
  return IN_TWO_STATES.has(placeKey(place.city)) ? region === 'yes' : region !== 'unknown';
}

/**
 * Whether a job's place is in any of the places wanted. Many jobs share a place, and an area is
 * dozens of cities, so each is compared once per list of places. A list is made once for each
 * filter (`jobFilter`) and never changed; what is kept goes with it, and is emptied when full.
 */
const compared = new WeakMap<FilterPlace[], Map<string, Tri>>();
const COMPARED_KEPT = 5_000;
function inAnyPlace(
  location: FilterJob['locations'][number],
  places: FilterPlace[],
  remote: boolean,
): Tri {
  let known = compared.get(places);
  if (!known) {
    known = new Map();
    compared.set(places, known);
  }
  const key = `${remote}${JSON.stringify(location)}`;
  const before = known.get(key);
  if (before !== undefined) return before;
  const all = places.map((place) => placeMatch(location, place, remote));
  const result = all.includes('yes') ? 'yes' : all.includes('unknown') ? 'unknown' : 'no';
  if (known.size >= COMPARED_KEPT) known.clear();
  known.set(key, result);
  return result;
}

/** `no` only when every place the job names is known to be outside every place the user wants. */
function placesMatch(job: FilterJob, places: FilterPlace[]): Tri {
  if (places.length === 0 || job.locations.length === 0) return 'unknown';
  const remote = isRemote(job);
  // One place of the text may be the remote one: "Remote (US); Toronto, Canada".
  const { workplace: _, ...where } = job;
  if (remote && places.some((place) => isOpenRemotely(where, [place.country]))) return 'yes';
  let unknown = false;
  for (const location of job.locations) {
    const result = inAnyPlace(location, places, remote);
    if (result === 'yes') return 'yes';
    if (result === 'unknown') unknown = true;
  }
  return unknown ? 'unknown' : 'no';
}

// --- Salary ---

const PER_YEAR: Record<string, number> = { year: 1, month: 12, week: 52, day: 260, hour: 2080 };

/**
 * #777: less than this a year is no yearly pay: "200 to 330" in thousands, or "23" an hour. What was
 * meant is not said, so it is not compared.
 */
const LEAST_A_YEAR = 1_000;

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
  if (top * jobRate < LEAST_A_YEAR) return undefined;
  return top * jobRate >= min.amount * minRate;
}

/** #615: no pay at all, or none that says an amount. */
export function statesPay(job: Pick<FilterJob, 'salary'>): boolean {
  return job.salary !== undefined && (job.salary.min ?? job.salary.max) !== undefined;
}

const DAY_MS = 86_400_000;

/**
 * #1036: whether a job was posted within the time wanted; `undefined` when it states no date.
 * Counted in whole UTC days, as many boards give only the day: "the last day" is today or
 * yesterday.
 */
export function isPostedWithin(
  { postedAt }: Pick<FilterJob, 'postedAt'>,
  within: PostedWithin,
  now: number,
): boolean | undefined {
  const posted = Date.parse(postedAt ?? '');
  if (Number.isNaN(posted)) return undefined;
  return Math.floor(posted / DAY_MS) >= Math.floor(now / DAY_MS) - POSTED_WITHIN_DAYS[within];
}

// --- Workplace ---

/** A place that is home. Not "Anywhere, USA": real jobs that say it are a driver's or a mechanic's. */
const AT_HOME = /\b(?:remote|work from home|wfh|home[- ]based)\b/i;
/** "Hybrid Remote, Austin" and "Non-remote" are no remote place. */
const NOT_AT_HOME = /\b(?:hybrid|non|no|not)\b/i;

/**
 * #784: whether a job can be done remotely in one of `countries` (none: anywhere), whatever its one
 * workplace field says: "San Francisco; Remote (US)" is often typed hybrid. `remoteCountries` says
 * it; a job read without them says it in its places.
 */
export function isOpenRemotely(
  job: Pick<FilterJob, 'workplace' | 'locations' | 'remoteCountries'>,
  countries: readonly string[],
): boolean {
  if (job.workplace === 'remote') return true;
  const asked = (country: string) => countries.length === 0 || countries.includes(country);
  if (job.remoteCountries?.length) return job.remoteCountries.some(asked);
  // "San Francisco (Hybrid); Remote (US)": each place says it for itself.
  return job.locations.some(({ text, country: own }) => {
    const places = text.split(/[;|]/);
    return places.some((place) => {
      if (!AT_HOME.test(place) || NOT_AT_HOME.test(place)) return false;
      const country = countryInText(place) ?? own;
      return country === undefined || asked(country);
    });
  });
}

// --- Job type ---

/** After "part-time" or "full-time" these are what is taught or run, not the job's hours. */
export const PROGRAMS: ReadonlySet<string> = new Set(
  'mba program programs students studies degree'.split(' '),
);
const NONE: ReadonlySet<string> = new Set();
/** What each word of a title says of the job's type, unless one of `except` comes right after. */
const HOURS = [
  // "Full or Part Time" says "time" once for both.
  {
    word: /\bpart(?:[- ]?time|-? ?(?:or|and|&|\/) ?full[- ]?time)\b/gi,
    except: PROGRAMS,
    types: ['part_time'],
  },
  {
    word: /\bfull(?:[- ]?time|-? ?(?:or|and|&|\/) ?part[- ]?time)\b/gi,
    except: PROGRAMS,
    types: ['full_time'],
  },
  // Shifts as needed: no full-time job, and as well part time as temporary or contract work.
  {
    word: /\b(?:per[- ]diem|prn)\b/gi,
    except: NONE,
    types: ['part_time', 'temporary', 'contract'],
  },
];
const KINDS = [
  { word: /\bintern(?:ship)?s?\b/gi, except: INTERNS_OF_THE_ROLE, types: ['internship'] },
  { word: /\b(?:temporary|temp|seasonal)\b/gi, except: NONE, types: ['temporary'] },
  {
    word: /\b(?:contract|contractor|fixed[- ]term)\b/gi,
    except: CONTRACT_ROLES,
    types: ['contract'],
  },
];
const typesSaid = (title: string, said: typeof HOURS): string[] =>
  said.flatMap(({ word, except, types }) =>
    [...title.matchAll(word)].some(({ 0: found, index }) => {
      const next = /^ (\w+)/.exec(title.slice(index + found.length))?.[1];
      return !except.has(next?.toLowerCase() ?? '');
    })
      ? types
      : [],
  );

/**
 * #780: the types a job is known to be: its field's, and those its title says beside it. An
 * internship is often typed full time, and a nurse's "PRN" (shifts as needed) not at all. Empty:
 * nothing says. "Intern", "temporary" and "contract" are read beside another type only, so they
 * never hide a job.
 */
function jobTypes({ title, employmentType }: FilterJob): string[] {
  const types = [...(employmentType ? [employmentType] : []), ...typesSaid(title, HOURS)];
  return types.length > 0 ? [...types, ...typesSaid(title, KINDS)] : types;
}

/** #900: every type a title says, whatever the job's field says. */
export const typesInTitle = (title: string): string[] => [
  ...typesSaid(title, HOURS),
  ...typesSaid(title, KINDS),
];

// --- The filter ---

/** Words to look for, read once for all the jobs a filter is asked about. */
interface Phrase {
  text: string;
  /** #807: its words, in each way its hyphens are written: "part-time" is "part time" too. */
  ways: string[][];
  /** In each of `SPELLINGS`, for a job found by one. */
  spelled: string[][][];
}
/** As written too: a title's "Senior Part-Time Nurse" has the joined word between the others. */
const waysOf = (text: string): string[][] => [...new Set([text, ...bothWays(text)])].map(tokens);
const phrases = (texts: readonly string[]): Phrase[] =>
  texts.map((text) => ({
    text,
    ways: waysOf(text),
    spelled: SPELLINGS.map((spell) => waysOf(spell(text))),
  }));
/** Whether a title's words have a phrase, in any of its ways. */
const says = (words: string[], ways: readonly string[][]): boolean =>
  ways.some((way) => containsPhrase(words, way));
const excludedWord = ({ text }: Phrase): FilterReason => `excluded_word:${text.toLowerCase()}`;

interface Candidate {
  roleId?: string;
  /** #755: the titles, as `namesRole` reads them. */
  names: RoleName[];
  /** `titles` in each of `SPELLINGS`. */
  spelled: string[][][];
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

const spelledWords = (titles: string[]): string[][][] =>
  SPELLINGS.map((spell) => titles.map((title) => titleWords(spell(title))));

const roleNames = (title: string): RoleName[] => titleForms(title).map(roleName);

/**
 * #755: a title as `namesRole` reads it, in every spelling (a job and a role name the same in any
 * one of them), technologies of several words as one ("Ruby on Rails").
 */
const titleForms = (title: string): string[] => [
  ...new Set([title, ...SPELLINGS.map((spell) => spell(title))].flatMap(oneTechnology)),
];
const oneTechnology = (title: string): string[] =>
  bothWays(
    title
      .replace(/\bruby on rails\b/gi, 'rails')
      .replace(/(?<!\w)(?:asp)?\.net(?: core)?\b/gi, '.net'),
  );

/** The saved levels, else what the role's own title says ("Senior Software Engineer"). */
const levelsAsked = (seniority: Seniority[], title: string): Seniority[][] =>
  seniority.length > 0
    ? seniority.map((level) => [level])
    : levelsSaid(tokens(title), new Set(titleWords(title)));

/** #860: one job under many names, each of them the others' too. */
const IT_SUPPORT = [
  'IT Support Specialist',
  'IT Support Technician',
  'IT Support Engineer',
  'IT Support Analyst',
  'Help Desk Technician',
  'Help Desk Analyst',
  'Help Desk Specialist',
  'IT Help Desk Technician',
  'IT Help Desk Analyst',
  'IT Help Desk Specialist',
  'Service Desk Analyst',
  'Service Desk Technician',
  'Service Desk Engineer',
  'Desktop Support Technician',
  'Desktop Support Specialist',
  'Desktop Support Engineer',
  'Desktop Support Analyst',
];

/**
 * #794: what else employers call the same job. Only names of one family of the catalog, so the daily
 * picks read the files they are in (`poolParts`), and only for a role that is this title: "Platform
 * Engineer" or "AI Engineer" would bring other work.
 */
export const OTHER_NAMES: readonly (readonly [string, readonly string[]])[] = [
  ['DevOps Engineer', ['Site Reliability Engineer']],
  ['Site Reliability Engineer', ['DevOps Engineer']],
  ['Mobile Developer', ['iOS Engineer', 'Android Engineer']],
  ['QA Engineer', ['Software Test Engineer']],
  ['UX Designer', ['Product Designer', 'UI Designer']],
  ['Data Analyst', ['BI Analyst']],
  ['UI/UX Designer', ['UX Designer', 'UI Designer', 'Product Designer']],
  ['Cybersecurity Engineer', ['Security Engineer']],
  ['Cybersecurity Analyst', ['Security Analyst']],
  ['SOC Analyst', ['Security Analyst']],
  ['AI/ML Engineer', ['Machine Learning Engineer', 'AI Engineer']],
  ['Data Science', ['Data Scientist']],
  ['Product Management', ['Product Manager']],
  ['Program Management', ['Program Manager']],
  // #843: more kinds of work, as who does them.
  ['Project Management', ['Project Manager']],
  ['Software Development', ['Software Developer']],
  ['Web Development', ['Web Developer']],
  ['Frontend Development', ['Frontend Developer']],
  ['Backend Development', ['Backend Developer']],
  ['Full Stack Development', ['Full Stack Developer']],
  ['Mobile Development', ['Mobile Developer', 'iOS Engineer', 'Android Engineer']],
  ['Product Design', ['Product Designer']],
  ['UX Design', ['UX Designer', 'Product Designer', 'UI Designer']],
  ['UI/UX Design', ['UX Designer', 'UI Designer', 'Product Designer']],
  ['Data Analysis', ['Data Analyst', 'BI Analyst']],
  ['Business Analysis', ['Business Analyst']],
  ['System Administration', ['System Administrator']],
  ['Systems Administration', ['System Administrator']],
  ['Database Administration', ['Database Administrator']],
  ['Network Administration', ['Network Administrator']],
  // #860: IT support, testing and security work goes by many names.
  ...IT_SUPPORT.map((title) => [title, IT_SUPPORT.filter((other) => other !== title)] as const),
  // Not the others' name: a grade is read only after the role's words ("… Technician I").
  ['Desktop Support', IT_SUPPORT],
  // #884: what the UK calls it.
  ...[
    'First Line',
    'Second Line',
    'First Line Second Line',
    'Second Line Third Line',
    'First Line Second Line Third Line',
  ].flatMap((line) =>
    ['Support', 'Support Engineer', 'Support Analyst', 'Support Technician', 'Engineer'].map(
      (work) => [`${line} ${work}`, IT_SUPPORT] as const,
    ),
  ),
  // #872
  ['Embedded Software Engineer', ['Firmware Engineer']],
  ['Embedded Engineer', ['Firmware Engineer']],
  ['Firmware Engineer', ['Embedded Engineer']],
  // #881
  [
    'Incident Responder',
    ['Incident Response Engineer', 'Incident Response Analyst', 'Incident Response Specialist'],
  ],
  // "Developer Relations" last: a grade is read after the words of the first name that fits.
  ['Developer Advocate', ['Developer Relations Engineer', 'Developer Relations']],
  ['Developer Relations', ['Developer Advocate']],
  ['Developer Relations Engineer', ['Developer Advocate']],
  [
    'MLOps Engineer',
    ['Machine Learning Infrastructure Engineer', 'Machine Learning Platform Engineer'],
  ],
  // #886: only this way: a "Security Engineer" may do more than information security.
  ['Information Security Engineer', ['Security Engineer']],
  ['Networking Engineer', ['Network Engineer']],
  ['Software Development Manager', ['Software Engineering Manager']],
  ['Customer Support Engineer', ['Technical Support Engineer']],
  ['Product Support Engineer', ['Technical Support Engineer']],
  ...['SQA Engineer', 'Software QA Engineer', 'Software Quality Assurance Engineer'].map(
    (title) => [title, ['QA Engineer', 'Software Test Engineer']] as const,
  ),
  // #897: a narrower or rarer title, never back: a "Data Engineer" finds what it did.
  ...['Mobile App Developer', 'Mobile Application Developer'].map(
    (title) => [title, ['Mobile Developer', 'iOS Engineer', 'Android Engineer']] as const,
  ),
  ['React Native Developer', ['Mobile Developer']],
  ['Flutter Developer', ['Mobile Developer']],
  ['Swift Developer', ['iOS Engineer']],
  ['iPhone Developer', ['iOS Engineer']],
  ['Kotlin Developer', ['Android Engineer']],
  ...[
    'AWS Engineer',
    'AWS Cloud Engineer',
    'Azure Engineer',
    'Azure Cloud Engineer',
    'GCP Engineer',
  ].map((title) => [title, ['Cloud Engineer']] as const),
  ...[
    'AWS Architect',
    'AWS Solutions Architect',
    'Azure Architect',
    'Cloud Solutions Architect',
  ].map((title) => [title, ['Cloud Architect']] as const),
  ...['ETL Engineer', 'Big Data Engineer', 'Data Warehouse Engineer'].map(
    (title) => [title, ['Data Engineer']] as const,
  ),
  ['Database Architect', ['Data Architect']],
  ['Data Modeler', ['Data Architect']],
  ['Decision Scientist', ['Data Scientist']],
  ['Machine Learning Researcher', ['Machine Learning Scientist']],
  ['Ethical Hacker', ['Penetration Tester', 'Offensive Security Engineer']],
  ['Red Team Operator', ['Penetration Tester', 'Offensive Security Engineer']],
  ['Interaction Designer', ['UX Designer', 'Product Designer']],
  ['Design Researcher', ['UX Researcher']],
  ['IT Technician', IT_SUPPORT],
  ['Computer Technician', IT_SUPPORT],
  ['Agile Coach', ['Scrum Master']],
  ['Technical Business Analyst', ['Business Analyst']],
  ['Sales Engineer', ['Solutions Engineer']],
  ['Presales Engineer', ['Solutions Engineer', 'Sales Engineer']],
  ['Smart Contract Engineer', ['Blockchain Engineer']],
  ['MERN Stack Developer', ['Full Stack Developer']],
  ['QA Tester', ['QA Engineer']],
  ['QA Analyst', ['QA Engineer']],
  ['Software Tester', ['QA Engineer']],
  ['Manual Tester', ['QA Tester', 'QA Analyst']],
  // #953: the work, for who does it.
  ...['Testing', 'Software Testing', 'QA Testing', 'Manual Testing'].map(
    (title) =>
      [title, ['QA Engineer', 'QA Tester', 'QA Analyst', 'Software Test Engineer']] as const,
  ),
  ['Penetration Testing', ['Penetration Tester', 'Offensive Security Engineer']],
  ['Automation Testing', ['Test Automation Engineer', 'QA Automation Engineer']],
  ['Test Automation', ['Test Automation Engineer', 'QA Automation Engineer']],
  ...['AWS DevOps Engineer', 'Azure DevOps Engineer'].map(
    (title) => [title, ['DevOps Engineer']] as const,
  ),
  ['Automation Tester', ['Test Automation Engineer', 'QA Automation Engineer']],
  ['QA Automation Engineer', ['Test Automation Engineer']],
  ['Information Security Analyst', ['Security Analyst']],
  ['Penetration Tester', ['Offensive Security Engineer']],
  ['Front End Web Developer', ['Frontend Developer']],
  ['BI Developer', ['BI Engineer', 'BI Analyst']],
  ['Power BI Developer', ['BI Developer', 'BI Engineer', 'BI Analyst']],
];
/** In its last spelling: "Helpdesk" is "Help Desk", "BI" "Business Intelligence", "ML Ops" "MLOps". */
const titleOf = (title: string): string =>
  titleWords(joinedUp(writtenOut(respelled(title))))
    .sort()
    .join(' ');
const NAMED_TOO = new Map(OTHER_NAMES.map(([title, others]) => [titleOf(title), others]));
/** #864: whether employers call this very role something else too. */
export const hasOtherNames = (title: string): boolean =>
  withSingular(title)
    .flatMap(withOtherForms)
    .some((form) => NAMED_TOO.has(titleOf(form)));
const alsoCalled = (titles: string[]): string[] => [
  ...new Set([...titles, ...titles.flatMap((title) => NAMED_TOO.get(titleOf(title)) ?? [])]),
];

/** "Data Engineer jobs", as people type it, is the role "Data Engineer". Only at the end. */
const NO_ROLE = new Set('job jobs role roles position positions opening openings'.split(' '));
/** Only after a word that names a job, and its grade: "Senior roles" and "Remote jobs" stay as they are typed. */
const NAMES_JOB =
  /(?:^|\s)(?:engineer|developer|programmer|analyst|scientist|researcher|designer|architect|administrator|admin|technician|specialist|consultant|tester|recruiter|accountant|nurse|(?:product|program|project|account) manager)s?(?: (?:[1-5]|i{1,3}|iv|v))?$/i;
function roleTitle(title: string): string {
  const words = title.split(/\s+/).filter(Boolean);
  const end = words.findLastIndex((word) => !NO_ROLE.has(word.toLowerCase()));
  const role = words.slice(0, end + 1).join(' ');
  return NAMES_JOB.test(role) ? role : title;
}

/**
 * #825: "Registered Nurses" is the role "Registered Nurse" too. A list, as "Sales Operations" is no
 * "operation", and without the words that name a level: "Team Leads" would ask only for "team".
 */
const SEVERAL =
  /\b(accountant|admin|administrator|advisor|architect|assistant|consultant|coordinator|driver|electrician|executive|master|mechanic|nurse|owner|programmer|recruiter|representative|researcher|specialist|supervisor|teacher|technician|tester|therapist|writer)s$/i;
const withSingular = (title: string): string[] =>
  SEVERAL.test(title) ? [title, title.replace(SEVERAL, '$1')] : [title];

/** #829: what people save, and how employers write it. Only of a role: excluded words stay as typed. */
const WRITTEN_AS: readonly (readonly [RegExp, string])[] = [
  [/\bdot[ -]?net\b/i, '.NET'],
  [/\bpen[ -]?tester\b/i, 'Penetration Tester'],
  [/\bdevrel\b/i, 'Developer Relations'],
  [/\bsfdc\b/i, 'Salesforce'],
  [/\bservice now\b/i, 'ServiceNow'],
  [/\bpre-sales\b/i, 'Presales'],
];
const ADMIN_AS: typeof WRITTEN_AS = [
  [/\badmin$/i, 'Administrator'],
  [/\badministrator$/i, 'Admin'],
];
function withOtherForms(title: string): string[] {
  const withForms = (written: string, forms: typeof WRITTEN_AS) => [
    written,
    ...forms.flatMap(([form, as]) => (form.test(written) ? [written.replace(form, as)] : [])),
  ];
  const all = withForms(title, WRITTEN_AS);
  // Only beside its field: an "Admin" or a "Senior Admin" is office work as often. Of each form:
  // "SFDC Admin" is a "Salesforce Administrator".
  return titleWords(title).length > 1 ? all.flatMap((form) => withForms(form, ADMIN_AS)) : all;
}

/** Roles to match against: the active roles; without any, what the profile says the user does. */
function candidatesFrom(profile: FilterProfile): Candidate[] {
  const search = profile.search;
  if (profile.roles.length > 0) {
    return profile.roles.map((r) => {
      const seniority = r.seniority.length > 0 ? r.seniority : (search?.seniority ?? []);
      const own = [r.title, ...r.altTitles]
        .map(roleTitle)
        .flatMap(withSingular)
        .flatMap(withOtherForms);
      const titles = alsoCalled(own);
      return {
        roleId: r.roleId,
        titles: titles.map(titleWords),
        // Not the other names: a job that has the role's own comes first.
        names: own.flatMap(roleNames),
        spelled: spelledWords(titles),
        seniority,
        asked: levelsAsked(seniority, roleTitle(r.title)),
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
      spelled: spelledWords([headline]),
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

export function filterJob(job: FilterJob, profile: FilterProfile, now?: number): JobFilter {
  return jobFilter(profile, now)(job);
}

/**
 * #619: the filter for one person, their words read once: for many jobs in one call. `now` is
 * what `postedWithin` counts back from.
 */
export function jobFilter(
  saved: FilterProfile,
  now: number = Date.now(),
): (job: FilterJob) => JobFilter {
  const profile: FilterProfile = {
    ...saved,
    roles: saved.roles.map((role) =>
      role.locations ? { ...role, locations: withAreas(role.locations) } : role,
    ),
    ...(saved.search
      ? { search: { ...saved.search, locations: withAreas(saved.search.locations) } }
      : {}),
  };
  const words: ProfileWords = {
    candidates: candidatesFrom(profile),
    excluded: phrases(profile.search?.excludeKeywords ?? []),
    skills: phrases(profile.skills),
    companies: new Set((profile.search?.excludeCompanies ?? []).map(employerKey).filter(Boolean)),
  };
  return (job) => judge(job, profile, words, now);
}

interface ProfileWords {
  candidates: Candidate[];
  excluded: Phrase[];
  skills: Phrase[];
  /** The companies left out, by `employerKey`. */
  companies: ReadonlySet<string>;
}

function judge(
  job: FilterJob,
  profile: FilterProfile,
  { candidates, excluded, skills, companies }: ProfileWords,
  now: number,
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
  const unwanted = excluded.find((w) => says(jobWords, w.ways));
  if (unwanted !== undefined) global.push(excludedWord(unwanted));
  // #784: a job typed hybrid may be remote too, in the countries of the role it matches.
  const typedOff =
    search !== undefined &&
    search.workplace.length > 0 &&
    job.workplace !== undefined &&
    !search.workplace.includes(job.workplace);
  const remoteToo = typedOff && search.workplace.includes('remote') && isOpenRemotely(job, []);
  if (typedOff && !remoteToo) global.push('workplace');
  const wrongWorkplace = (places: FilterPlace[]) =>
    remoteToo &&
    !isOpenRemotely(
      job,
      places.map((place) => place.country),
    );
  if (search && search.employmentTypes.length > 0) {
    const types = jobTypes(job);
    if (types.length > 0 && !types.some((type) => search.employmentTypes.includes(type)))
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
  // #1036
  if (companies.size > 0) {
    const company = jobEmployerKey(job);
    if (company !== undefined && companies.has(company)) global.push('company_left_out');
  }
  if (search?.postedWithin) {
    const recent = isPostedWithin(job, search.postedWithin, now);
    if (recent === false) global.push('posted_too_early');
    else if (recent === undefined) notes.push('posted_not_stated');
  }
  if (search?.payStatedOnly && !statesPay(job)) global.push('no_stated_pay');

  if (candidates.length === 0) {
    // No roles and no headline: skills in the title add a reason; nothing is dropped for
    // lacking one (titles rarely name skills). The search settings still apply.
    const places = search?.locations ?? [];
    if (wrongWorkplace(places)) global.push('workplace');
    if (placesMatch(job, places) === 'no') global.push('place');
    if (global.length > 0) return result('not_relevant', global);
    const skill = skills.some((s) => says(jobWords, s.ways));
    return result('candidate', [skill ? 'skill_in_title' : 'no_target_roles', ...notes]);
  }

  const matched: Candidate[] = [];
  /** Reasons from the first role whose title matched but something else did not. */
  let closest: FilterReason[] | undefined;
  for (const c of candidates) {
    const found = titleFound(c, title);
    if (!found) continue;
    const { at } = found;
    const reasons: FilterReason[] = [];
    const word =
      c.exclude.find((w) => says(jobWords, w.ways)) ??
      // A job found by its other spelling: every excluded word is read in it too.
      (at === undefined
        ? undefined
        : [...excluded, ...c.exclude].find((w) => says(found.words, w.spelled[at] ?? [])));
    if (word !== undefined) reasons.push(excludedWord(word));
    if (c.seniority.length > 0) {
      const levels = jobLevels(found.words, new Set(found.hit));
      if (levels.size > 0 && ![...levels].some((l) => c.seniority.includes(l))) {
        reasons.push('seniority');
      }
    }
    if (wrongWorkplace(c.places)) reasons.push('workplace');
    if (placesMatch(job, c.places) === 'no') reasons.push('place');
    if (reasons.length === 0) matched.push(c);
    else closest ??= reasons;
  }

  // Only from the profile (no roles): a skill in the title also counts as a match.
  if (matched.length === 0 && profile.roles.length === 0) {
    const places = search?.locations ?? [];
    const skill = skills.some((s) => says(jobWords, s.ways));
    if (skill && !wrongWorkplace(places) && placesMatch(job, places) !== 'no') {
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
      const role = new Set(found.hit);
      const said = levelsSaid(found.words, role);
      const other = said.filter((levels) => !isAsked(levels, c.asked));
      if (said.length > 0 && other.length === 0) return ['asked'];
      // A senior manager, for a person who asks for manager, as a manager whose title says no more.
      return [
        other.every((levels) =>
          ownLevels(levels, role, found.words).some((own) => isAsked([own], c.asked)),
        )
          ? 'not_said'
          : 'other',
      ];
    });
    return LEVEL_FITS.find((fit) => fits.includes(fit)) ?? 'not_said';
  };
}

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
