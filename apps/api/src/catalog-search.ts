import {
  isFromJobsBoard,
  manifestKey,
  readLines,
  readManifest,
  readShard,
  type SnapshotLine,
  shardKey,
  shardNames,
  textRefusesSponsorship,
} from '@jobdeputy/catalog';
import { CONTRACT_ROLES } from '@jobdeputy/catalog/classify';
import {
  askedPlaces,
  type FilterJob,
  type FilterProfile,
  type FilterSearch,
  hasOtherNames,
  isInPlace,
  isOpenRemotely,
  jobFilter,
  payMeets,
  SPELLINGS,
  statesPay,
  typesInTitle,
  WRITTEN_PAIRS,
} from '@jobdeputy/catalog/filter';
import { type LeftOut, onlyFilter } from '@jobdeputy/catalog/leave-out';
import type { CatalogSnapshotStore } from '@jobdeputy/db';
import {
  adaptersOn,
  type CatalogSwitches,
  createLogger,
  type JobLevel,
  type JobSponsorship,
  jobSponsorship,
  passesSponsorFilter,
  type SearchCounts,
  type SponsorFilter,
  type TextSponsorship,
} from '@jobdeputy/shared';
import { boardAddress, boardCompanyName } from '@jobdeputy/shared/board-name';
import { ANY_CLEARANCE, askedSkills, isSkillName } from './asked-skills.js';
import { searchCounter } from './search-counts.js';

const logger = createLogger('api-catalog-search');

/**
 * #608 (docs/flows/catalog.md, "Searching the catalog"): the shared catalog's open jobs, searched
 * for an assistant. It reads the published snapshots only (never a catalog table, never an
 * employer's site) and nothing about the person. No description text (#517).
 */
export interface CatalogSearchDeps {
  /** Throws while the switches cannot be read: nothing is shown on a guess. */
  switches: () => Promise<CatalogSwitches>;
  store: Pick<CatalogSnapshotStore, 'get'>;
  now: () => number;
  /** The container's cache cap, `SEARCH_CACHE_JOBS` unless a test makes it small. */
  cacheJobs?: number;
}

/** The switches could not be read: the assistant is told to try again (a 503, not a fault). */
export class CatalogUnavailableError extends Error {}

/** The IT pack's job families (a test keeps them equal to the pack's). */
export const SEARCH_FAMILIES = [
  'software',
  'data',
  'cloud',
  'security',
  'qa',
  'it-support',
  'product',
  'design',
  'tpm',
] as const;
export type SearchFamily = (typeof SEARCH_FAMILIES)[number];

export const SEARCH_LEVELS = [
  'intern',
  'junior',
  'mid',
  'senior',
  'lead',
  'principal',
  'manager',
  'director',
  'executive',
] as const satisfies readonly JobLevel[];

export const SEARCH_PAGE = 20;
export const SEARCH_PAGE_MAX = 50;
/** How long a container keeps a file it read: a closed job leaves an answer within this. */
export const SEARCH_CACHE_MS = 5 * 60_000;
/** #1045: how a title says a level where the catalog gives it none: "Staff+ Software Engineer". */
const LEVEL_WORDS: Partial<Record<JobLevel, readonly string[]>> = {
  intern: ['intern', 'internship'],
  junior: ['junior', 'jr'],
  senior: ['senior', 'sr', 'snr'],
  lead: ['staff', 'lead'],
  principal: ['principal'],
};

/** The most jobs a container keeps between calls; the families past it are read at each call. */
export const SEARCH_CACHE_JOBS = 60_000;

export interface CatalogSearch {
  /** ISO 3166-1 alpha-2, one or several; "UK" is read as GB. */
  country: string | readonly string[];
  query?: string | undefined;
  /** #1044: `query` as the lines to choose from: a job that any of them finds. */
  queries?: readonly string[] | undefined;
  /** Several: a job in any of them. */
  place?: string | readonly string[] | undefined;
  family?: SearchFamily | undefined;
  /** Several: a job known to be at any of them. */
  level?: JobLevel | readonly JobLevel[] | undefined;
  /** #1045: no job known to be at any of them. */
  notLevel?: readonly JobLevel[] | undefined;
  /** #619: levels wanted where a job says its own: one that says none is kept. */
  levelIfKnown?: readonly JobLevel[] | undefined;
  /**
   * #619: what the person wants (saved, or asked for in the call), judged by the relevance filter
   * itself (`jobFilter`), so a job shown here is one Matches would keep.
   */
  wanted?: FilterProfile | undefined;
  remote?: boolean | undefined;
  /** #900: only jobs known to be worked this way; a saved setting keeps those that don't say. */
  workplace?: 'hybrid' | 'onsite' | 'remote_or_hybrid' | undefined;
  /** #900: only jobs known to be this; for full time, none known to be something else. */
  employmentType?: 'full_time' | 'part_time' | 'contract' | undefined;
  /** #909: a skill in `query` may be one the job's text asks for, in place of a word of its title. */
  skillsInText?: boolean | undefined;
  sponsor?: SponsorFilter | undefined;
  /** #548: countries where the person needs sponsorship: no job there whose text refuses it. */
  needsSponsorshipIn?: readonly string[] | undefined;
  /** #548: only jobs whose link this accepts (one that a search of that link can bring in). */
  link?: ((jobUrl: string) => boolean) | undefined;
  /** #1025: count the jobs found too, with those `link` refuses. */
  counts?: true | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
}

export interface FoundJob {
  title: string;
  companyName: string;
  jobUrl: string;
  applyUrl?: string;
  locations: string[];
  workplace?: string;
  employmentType?: string;
  salary?: SnapshotLine['salary'];
  postedAt?: string;
  firstSeenAt: string;
  family?: string;
  level?: JobLevel;
  sponsorship?: JobSponsorship;
  /** #619: a minimum pay was asked for, and the job states none. */
  payNotStated?: true;
  /** A credit the job's source requires shown. */
  credit?: string;
}

/**
 * #900: a contract job, not the work of contracts: not "Smart Contract Engineer", "Contract Manager"
 * or "contract-to-hire". Read in a title and in what a person types.
 */
export const CONTRACT = new RegExp(
  `(?<!\\b(?:not|no|non|smart|government|data|general)[ -])\\b(?:contract(?:or)?|fixed[ -]term)\\b(?![ -](?:to\\b|lifecycle\\b|orchestration\\b|assistants?\\b|administration\\b|negotiations?\\b|procurement\\b|pricing\\b|close-?outs?\\b|reviews?\\b|reviewers?\\b|drafting\\b|operations\\b|performance\\b|research\\b|manufacturing\\b|sales\\b|(?:${[...CONTRACT_ROLES].join('|')})s?\\b))`,
  'i',
);

/** What is temporary there is the work: "Temporary Works Engineer". */
export const TEMPORARY_WORK = '(?:works?|structures?|power|housing|staffing)\\b';
/**
 * #929: temporary or freelance, said first or beside a mark: "Temporary Accountant",
 * "Accountant (Temp, Remote)"; not "High Temp Materials".
 */
const TEMPORARY = new RegExp(
  `^(?:temp(?:orary)?|freelancer?)\\b(?! ${TEMPORARY_WORK})|[[(,/–-] ?(?:temp(?:orary)?|freelancer?|c2c|1099)(?: ?[\\])/,–-]|$)`,
  'i',
);

/** As its field or its title says. */
function isOfType(
  { title, employmentType }: FoundJob,
  asked: CatalogSearch['employmentType'],
): boolean {
  if (asked === undefined) return true;
  // The field often gives only the hours: "Data Engineer (Contract)" is typed full time.
  const isContract = employmentType === 'contract' || CONTRACT.test(title);
  const said = typesInTitle(title);
  // Temporary work is on a contract too (#929).
  if (asked === 'contract') {
    return isContract || employmentType === 'temporary' || TEMPORARY.test(title);
  }
  if (asked === 'part_time') return employmentType === asked || said.includes(asked);
  if (isContract) return false;
  if (said.includes(asked)) return true;
  // An internship is often typed full time too.
  const isOther = said.some((type) => type !== 'contract' && type !== asked);
  return (employmentType ?? asked) === asked && !isOther;
}

export interface CatalogSearchAnswer {
  jobs: FoundJob[];
  total: number;
  nextOffset?: number;
  /** The countries whose jobs may be shown now. Empty: the catalog shows nothing yet. */
  countries: string[];
  /** #1036: jobs that fit all else and only this filter left out; no filter that left out none. */
  leftOut?: LeftOut;
  /** #1025: when asked for (`counts`), and the catalog can say. */
  counts?: SearchCounts;
  /** Some files could not be read: there may be more jobs than these. */
  partial?: true;
}

/** A job as the container keeps it: the answer's fields, and what the filters read. */
interface Kept {
  job: FoundJob;
  adapter: string;
  /** #909: as the catalog names them, clearances too (#918); never given out. */
  skills: readonly string[];
  /** #1025: without the clearances; the same list when it has none. */
  namedSkills: readonly string[];
  title: string[];
  text: string[];
  /** Its title's words in each of the filter's `SPELLINGS`, where they are others. */
  spelled: (string[] | undefined)[];
  /** Its title's and company's words as `plainWords` reads them, where they are others. */
  plain?: { title: string[]; text: string[] };
  /** The words of each place, apart: one place must hold all the words asked for. */
  places: string[][];
  /** #619: what the relevance filter reads that the answer's job lacks. */
  facts: Pick<
    FilterJob,
    | 'locations'
    | 'remoteCountries'
    | 'sponsorshipText'
    | 'employerSponsor'
    | 'companyName'
    | 'companyKey'
  >;
  at: number;
}

type Cache = Map<string, { at: number; jobs: Kept[] }>;

/** Words as they are compared: lowercase, no accents; "c++", "c#" and ".net" stay whole. */
export const searchWords = (text: string): string[] =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/\.?[\p{L}\p{N}]+[+#]*/gu) ?? [];

/**
 * Short forms people type and employers write, as the words they stand for, read the same on both
 * sides: "sr sde" finds "Senior Software Engineer", and "software engineer" finds "SDE II". An SDE
 * is a "software engineer" here, not a "software development engineer" as in the IT pack: every
 * word asked for must be there, and most employers leave "development" out.
 */
export const SHORT_FORMS: ReadonlyMap<string, readonly string[]> = new Map([
  ['sr', ['senior']],
  ['snr', ['senior']],
  ['jr', ['junior']],
  ['swe', ['software', 'engineer']],
  ['sde', ['software', 'engineer']],
  ['sdet', ['software', 'engineer', 'test']],
  ['sre', ['site', 'reliability', 'engineer']],
  ['mle', ['machine', 'learning', 'engineer']],
  ['ml', ['machine', 'learning']],
  ['ai', ['artificial', 'intelligence']],
  ['fullstack', ['full', 'stack']],
  ['k8s', ['kubernetes']],
]);

/** A title's, a company's or a query's words, its short forms written out. */
export const titleWords = (text: string): string[] =>
  searchWords(text).flatMap((word) => SHORT_FORMS.get(word) ?? [word]);

/**
 * #809: words written several ways, in one of them, for a second reading of a title and of the words
 * asked for: "front end" is "frontend", and a "Software Developer" is a software engineer, as the
 * relevance filter reads them.
 */
const ONE_WAY: ReadonlyMap<string, string> = new Map([
  ['developer', 'engineer'],
  ['developers', 'engineers'],
  ['cpp', 'c++'],
  ['csharp', 'c#'],
  ['dotnet', '.net'],
  ['internship', 'intern'],
  ['internships', 'intern'],
  // #827: a grade: "Data Scientist 2" is a "Data Scientist II".
  ['1', 'i'],
  ['2', 'ii'],
  ['3', 'iii'],
]);
/** "Java Dev" is a developer. Not "Business Dev", "Dev Ops" or a "Dev Manager". */
const DEV =
  /(?<=[\p{L}\p{N}+#)][ /-])(?<!\b(?:biz|business|corp|corporate|sales|product|people|r&d|research|market|talent|training|partner|leadership|career|curriculum|community|economic|and|&)[ -]?)\bdev(s?)\b(?![ -]?(?:ops|sec|rel|lead|manager|director|center|centre|tools?|kit|test|qa|environment|experience|infrastructure|platform|productivity|rep|representative|partner|officer|associate|specialist|coordinator|technician)\b)/giu;
/** #961: short words whose search finds few jobs, as most titles write them: "SDE2", "AIML". */
const spelledOut = (text: string): string =>
  text
    .replace(DEV, 'developer$1')
    .replace(/\b(swe|sde|sdet|sre|mle)([1-3])\b/gi, '$1 $2')
    .replace(/\bgo[ -]lang\b/gi, 'golang')
    .replace(/\baiml\b/gi, 'ai ml');
const plainWords = (text: string): string[] =>
  titleWords(
    spelledOut(text)
      .replace(/\b(front|back)[ -]end\b/gi, '$1end')
      .replace(/\bdev[ -]ops\b/gi, 'devops')
      .replace(/\bquality assurance\b/gi, 'qa')
      .replace(/\bmlops\b/gi, 'ml ops')
      .replace(/\bux\b/gi, 'user experience')
      .replace(/\binfosec\b/gi, 'information security')
      .replace(/\bappsec\b/gi, 'application security')
      .replace(/\bvp\b/gi, 'vice president')
      .replace(/\bdot[ -]?net\b/gi, '.net')
      .replace(/\b(node|react|vue)[ .]?js\b/gi, '$1')
      .replace(/\bpen(?:etration)?[ -]?test(er|ing)?\b/gi, 'penetration test$1')
      .replace(/\bdevrel\b/gi, 'developer relations'),
  ).map((word) => ONE_WAY.get(word) ?? word);

/**
 * #823: who does a job, asked for as several: "solutions architects" finds what "solutions
 * architect" does, in every reading below. Only these words: no company's name is changed here.
 */
const SEVERAL =
  /\b(administrator|analyst|architect|consultant|designer|developer|director|engineer|manager|programmer|recruiter|researcher|scientist|specialist|technician|tester)s\b/gi;

/**
 * What people end a search with: "data engineer jobs", and after an employer's name (#835) "careers"
 * or "Inc". Only there: a "Job Coach" is a job.
 */
const FILLERS = new Set(
  'job jobs role roles position positions opening openings vacancy vacancies careers inc llc ltd corp gmbh'.split(
    ' ',
  ),
);
/** "Head of Careers" is no "head". */
const isFiller = (word: string, before: string | undefined): boolean =>
  FILLERS.has(word) && before?.toLowerCase() !== 'of';
function withoutFillers(words: readonly string[]): string[] {
  const end = words.findLastIndex((word, at) => !isFiller(word, words[at - 1]));
  return words.slice(0, end + 1);
}
/** The search as typed, without those words at its end; as it is when nothing else is asked for. */
const queryWithoutFillers = (query: string): string => {
  const typed = query.split(/\s+/).filter((word) => word !== '');
  const { length } = withoutFillers(typed.map((word) => word.toLowerCase()));
  return length === 0 ? query : typed.slice(0, length).join(' ');
};
/** #813: words that only link the others: "engineer at Databricks". */
export const LINKS = new Set('a an the at of in for with'.split(' '));
/**
 * The search without them, and without "jobs" at its end or before one of them: "job openings at
 * Databricks". Not split at "&": "AT&T" is a name.
 */
function withoutLinks(query: string): string {
  const typed = query.split(/[\s,;/|()]+/).filter((word) => word !== '');
  const kept: string[] = [];
  let next = '';
  for (const [at, word] of [...typed.entries()].reverse()) {
    const [low = '', ...rest] = searchWords(word);
    if (low === '') continue;
    if (rest.length > 0) {
      kept.push(word);
      next = word;
      continue;
    }
    // `next` stays '' at the end and after a linking word, as long as only fillers come before it.
    if (LINKS.has(low)) next = '';
    else if (next !== '' || !isFiller(low, typed[at - 1])) {
      kept.push(word);
      next = low;
    }
  }
  return kept.reverse().join(' ');
}
/** Beside "developer" these name no field: a "senior developer" is not every senior engineer. */
export const NO_FIELD = new Set(
  [
    'senior junior lead staff principal mid middle entry level experienced associate head chief',
    'intern interns internship internships trainee apprentice graduate grad new early career',
    'i ii iii iv v 1 2 3 4 5',
    'remote hybrid onsite contract contractor freelance temporary permanent part full time',
  ].flatMap((words) => words.split(' ')),
);
/**
 * A plural's singular: of the last word, or of who does a job ("engineers"). Not of "systems" in
 * "systems engineer", which is no "Software Engineer, Payment System".
 */
const singular = (word: string, last: boolean): string | undefined =>
  /^\p{L}{4,}s$/u.test(word) &&
  !word.endsWith('ss') &&
  (last || /(?:er|or|ist|yst|ect)s$/.test(word))
    ? word.slice(0, -1)
    : undefined;

const NAMES_365 = ['microsoft 365', 'office 365', 'm365', 'o365'];
interface PlainAsked {
  words: string[];
  /** Only the role's own word, or its start: a "developer" is then not every engineer. */
  alone: boolean;
}
/** #809: the words asked for in that second reading; none when it would ask for nothing. */
function plainAsked(query: string): PlainAsked {
  // Its short forms written out: "snr" is a level too.
  const phrase = withoutLinks(query);
  const typed = titleWords(phrase);
  const field = typed.filter((word) => !NO_FIELD.has(word));
  const alone =
    field.length > 0 &&
    field.every((word) => ['engineers', 'developers'].some((role) => role.startsWith(word)));
  return {
    words: alone ? typed : plainWords(phrase),
    alone,
  };
}
/** #840: a kind of work, after its field, and who does it. "Risk management" is no such work. */
const WORK: readonly (readonly [RegExp, string])[] = [
  [
    /^(?:software|data|network|security|cloud|platform|infrastructure|systems?|quality|site reliability|reliability|machine learning|ml|ai|devops|test|automation|embedded|firmware|hardware|robotics|front ?end|back ?end) engineering$/,
    'engineer',
  ],
  [
    /^(?:software|web|mobile|ios|android|game|application|app|front ?end|back ?end|full ?stack) development$/,
    'developer',
  ],
  [/^(?:product|program|project) management$/, 'manager'],
  [/^data science$/, 'scientist'],
  [/^(?:data|business|systems?|security) (?:analysis|analytics)$/, 'analyst'],
  [/^(?:product|ux|ui|web|graphic|user experience|user interface) design$/, 'designer'],
  [/^(?:systems?|network|database|linux) administration$/, 'administrator'],
];
const isNoField = (word: string): boolean => titleWords(word).every((w) => NO_FIELD.has(w));
/**
 * The search for who does that work: the level around it and the employer after "at" stay asked for
 * ("senior data science jobs at Databricks"). Undefined when no such work is asked for, or more is:
 * "software engineering manager", "head of data science".
 */
function whoDoes(query: string): string | undefined {
  const [role = '', ...employer] = query.split(/ at /i);
  if (/ of /i.test(role)) return undefined;
  // "Full-stack" is "full stack".
  const words = withoutLinks(role)
    .toLowerCase()
    .split(/[\s-]+/);
  const last = words.findLastIndex((word) => !isNoField(word));
  // #969: a "junior developer", with no field named, is a software developer's level.
  if (
    /^(?:developer|programmer)s?$/.test(words[last] ?? '') &&
    words.slice(0, last).every(isNoField)
  ) {
    const asked = [...words.slice(0, last), 'software developer', ...words.slice(last + 1)];
    return [asked.join(' '), ...employer].join(' at ');
  }
  // "Full" is no field in "full time", and is one in "full stack".
  for (let from = 0; from < last; from += 1) {
    const work = words.slice(from, last + 1).join(' ');
    const as = WORK.find(([names]) => names.test(work))?.[1];
    if (as !== undefined) {
      const asked = [...words.slice(0, last), as, ...words.slice(last + 1)].join(' ');
      return [asked, ...employer].join(' at ');
    }
    if (!isNoField(words[from] ?? '')) return undefined;
  }
  return undefined;
}
/** #972: a field typed alone, by the jobs in it, where few titles have the field's own word. */
const FIELDS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/^devops$/, ['devops engineer']],
  // #989
  [/^ml ?ops$/, ['mlops engineer']],
  // #1001
  [
    /^(?:it )?(?:help|service) ?desk(?:(?: it)? support)?(?: (?:technicians?|specialists?|analysts?|engineers?|agents?))?$/,
    ['help desk technician'],
  ],
  [
    /^it support (?:help ?|service ?)?desk(?: (?:technicians?|specialists?|analysts?|engineers?|agents?))?$/,
    ['help desk technician'],
  ],
  // #1106: employers call nearly all of them engineers.
  [
    /^(?:technical|tech) support(?: (?:technicians?|specialists?|analysts?|agents?))?$/,
    ['technical support engineer'],
  ],
  // #1010
  [
    /^(?:noc|network operations?(?: cent(?:er|re))?)$/,
    ['network operations engineer', 'network operations technician', 'noc'],
  ],
  [
    /^(?:noc|network operations?(?: cent(?:er|re))?) engineers?$/,
    ['network operations engineer', 'noc engineer'],
  ],
  [
    /^(?:noc|network operations?(?: cent(?:er|re))?) technicians?$/,
    ['network operations technician', 'noc technician'],
  ],
  [
    /^(?:cyber|cyber ?security|information security|infosec)$/,
    ['security engineer', 'security analyst'],
  ],
  [/^networking$/, ['network engineer']],
  // #1012: "mean" alone is a plain word.
  [/^mern(?: stack)?(?: (?:developers?|engineers?))?$/, ['mern', 'full stack developer']],
  [/^(?:mevn(?: stack)?|mean stack)(?: (?:developers?|engineers?))?$/, ['full stack developer']],
  [/^(?:qa|quality assurance|software testing)$/, ['qa engineer']],
  // #1161: who does it. Not a "penetration tester", nor an "automation tester", who has names of their own.
  [
    /^(?:(?:software |manual |qa )?testers?|test analysts?)$/,
    ['qa engineer', 'qa tester', 'qa analyst'],
  ],
  [/^(?:ui|ux|ui ?ux|ux ?ui)$/, ['ux designer']],
  [/^mobile$/, ['mobile developer']],
  [/^site reliability$/, ['site reliability engineer']],
  [/^embedded(?: systems?(?: (?:engineers?|developers?))?)?$/, ['embedded engineer']],
  [/^firmware$/, ['firmware engineer']],
  // #1113: few titles name the language beside the phone. Android's are skills the jobs are read for.
  [
    /^(?=.*\b(?:ios|objective c)\b)(?=.*\b(?:swift|objective c)\b)(?:(?:ios|swift|objective c|mobile|app|developers?|engineers?)(?: |$)){1,6}$/,
    ['ios developer'],
  ],
  // #1114
  [/^cc(?:na|np|ie)$/, ['network engineer']],
  // #1125: one product by all its names (`IS_365`).
  [/^(?:(?:microsoft|ms|office|ms office|microsoft office) ?365|[om]365)$/, NAMES_365],
  [
    /^(?:(?:microsoft|ms|office|ms office|microsoft office) ?365|[om]365) (?:administrators?|admins?|engineers?)$/,
    NAMES_365.flatMap((name) => [`${name} administrator`, `${name} engineer`]),
  ],
  [/^java micro ?services?(?: (?:developers?|engineers?))?$/, ['java developer']],
  [
    /^(?:autonomous (?:vehicles?|cars?|driving)|self driving(?: (?:cars?|vehicles?))?)$/,
    ['autonomous driving', 'autonomous vehicle', 'self driving'],
  ],
  [
    /^(?:autonomous (?:vehicles?|cars?|driving)|self driving(?: (?:cars?|vehicles?))?) engineers?$/,
    ['autonomous driving engineer', 'autonomous vehicle engineer', 'self driving engineer'],
  ],
  [/^cloud computing$/, ['cloud engineer']],
  // #1048
  [/^(?:qa automation|automation qa|automated testing)$/, ['qa automation engineer']],
  [/^ethical hack(?:ing|ers?)$/, ['penetration tester']],
  // #1057
  [/^(?:gaming|video ?gam(?:es?|ing))$/, ['game']],
  ...['solutions', 'enterprise', 'software', 'cloud', 'data', 'security', 'technical'].map(
    (field) =>
      [new RegExp(`^${field.replace(/s$/, 's?')} architecture$`), [`${field} architect`]] as const,
  ),
];
/** #976: when a student starts. "Spring" is a framework too, so a season counts only by a year. */
const SEASONS = ['summer', 'fall', 'autumn', 'spring', 'winter'];
const YEAR = /^20[2-4]\d$/;
const FOR_STUDENTS =
  /\b(?:intern(?:s|ships?)?|co[- ]?ops?|new[ -]?grads?|graduates?|grads?|early career|apprentice(?:s|ships?)?)\b/i;
const isYear = (word: string) => YEAR.test(word);
const isSeason = (word: string) => SEASONS.includes(word);
const isWhen = (word = '') => isYear(word) || isSeason(word);
const plainSeason = (word: string) => word.toLowerCase().replace('autumn', 'fall');
/**
 * Which of these words say when. "Java Spring intern 2027" and "intern at Spring Health 2027" name
 * no season, nor does "fall protection": those two count beside the year or another season, or right
 * before the student's word ("fall co-op 2027"); "spring" there only when it comes first.
 */
const datesIn = (words: readonly string[]): boolean[] =>
  words.map((word, at) => {
    if (!isSeason(word)) return isYear(word);
    if (word === 'summer' || word === 'winter') return true;
    // "Fall of 2027" too.
    const after = words[at + 1] === 'of' ? words[at + 2] : words[at + 1];
    if (isWhen(words[at - 1]) || isWhen(after)) return true;
    const next = words.slice(at + 1, at + 3).join(' ');
    return (word !== 'spring' || at === 0) && FOR_STUDENTS.exec(next)?.index === 0;
  });
/**
 * #976: "new grad 2027" or "summer internship 2027" without its year and season, and which titles
 * may answer that: one that states no other year or season. Most state none. Undefined when the
 * search is no student's (`isJunior`: by the level asked for) or states no year.
 */
function undated(
  asked: string,
  isJunior: boolean,
):
  | {
      text: string;
      isOpen: (title: readonly string[]) => boolean;
      states: (title: readonly string[]) => boolean;
    }
  | undefined {
  if (!isJunior && !FOR_STUDENTS.test(asked)) return undefined;
  const query = asked.replace(/\bclass of (?=20\d\d\b)/i, '');
  const words = (query.match(/[\p{L}\p{N}]+/gu) ?? []).map(plainSeason);
  const isDate = datesIn(words);
  const when = words.filter((_, at) => isDate[at]);
  if (!when.some(isYear)) return undefined;
  // With the words that led to it: "at Google for the summer 2027".
  const goes = [...isDate];
  for (let at = words.length - 2; at >= 0; at--)
    if (goes[at + 1] && /^(?:for|in|of|from|starting|the)$/.test(words[at] ?? '')) goes[at] = true;
  /** Whether the title states one of those typed; undefined when it states none at all. */
  const states = (title: readonly string[], is: (word: string) => boolean) => {
    const said = title.map(plainSeason);
    const isSaid = datesIn(said);
    const stated = said.filter((word, at) => isSaid[at] && is(word));
    return stated.length === 0 ? undefined : stated.some((word) => when.includes(word));
  };
  const hasSeason = when.some(isSeason);
  let at = 0;
  return {
    text: query
      .replace(/[\p{L}\p{N}]+/gu, (word) => (goes[at++] ? ' ' : word))
      .split(/\s+/)
      // What stood between them: "2026-2027", "(2027)".
      .filter((word) => /[\p{L}\p{N}]/u.test(word))
      .join(' '),
    isOpen: (title) => {
      const year = states(title, isYear);
      // Without a year beside it, "Summer" may name something else.
      return year === undefined || (year && !(hasSeason && states(title, isSeason) === false));
    },
    states: (title) =>
      states(title, isYear) === true && (!hasSeason || states(title, isSeason) === true),
  };
}
/** Side by side in a title: not "Microsoft Dynamics 365", which is other work. */
const IS_365 = /(?:\b(?:microsoft|office) |\b[mo])365\b/;
/** The other searches read beside this one: who does the work, and the jobs of a field alone. */
function alsoRead(query: string): string[] {
  const doer = whoDoes(query);
  if (doer !== undefined) return [doer];
  const [role = '', ...employer] = query.split(/ at /i);
  const words = withoutLinks(role.replace(/\bdev[ -]ops\b/gi, 'devops'))
    .toLowerCase()
    .split(/[\s-]+/);
  const field = words.filter((word) => !isNoField(word)).join(' ');
  const beside = words.filter(isNoField);
  const jobs = FIELDS.find(([names]) => names.test(field))?.[1] ?? [];
  return jobs.map((job) => [[...beside, job].join(' '), ...employer].join(' at '));
}
const unlinked = (words: readonly string[]): string[] => words.filter((word) => !LINKS.has(word));
/** One word, give or take its ending: "engineer" and "engineering", but not "data" and "datacenter". */
const sameWord = (have: string, asked: string): boolean => {
  const word = singular(asked, true) ?? asked;
  return have.startsWith(word) && /^(?:s|es|ing)?$/.test(have.slice(word.length));
};
/** #817: whether the words asked for stand side by side in the title, in their order. */
const inARow = (title: readonly string[], asked: readonly string[]): boolean =>
  asked.length > 0 &&
  title.some((_, from) => asked.every((word, at) => sameWord(title[from + at] ?? '', word)));
/** As `holds`, but a plural finds its singular too, and "intern" is no start of "Internal". */
const holdsPlain = (text: readonly string[], asked: readonly string[]) =>
  asked.every((word, at) => {
    const one = word === 'intern' ? 'interns' : singular(word, at === asked.length - 1);
    return one === undefined ? holds(text, [word]) : text.includes(one) || text.includes(word);
  });

/**
 * #835: the words asked for beside an employer's name typed apart ("Core Weave engineer") or as one
 * ("oscarhealth"); undefined when they do not name it so.
 */
const COMPANY_FORMS = new Set('inc llc ltd corp gmbh'.split(' '));
/** Words of a name that begin a role as often: "checkpoint software engineer". */
const FIELD_WORDS = new Set(
  'ai cloud data design digital engineering network product robotics security software systems web'.split(
    ' ',
  ),
);
function besideName(asked: readonly string[], company: readonly string[]): string[] | undefined {
  // "Door Dash USA analyst": the name's next words are no title's.
  const rest = (at: number, end: number, first: number, next: number): string[] => {
    const after = asked.slice(end);
    const isName = after.every((word, i) => company[next + i] === word);
    const role = after.findIndex(
      (word, i) =>
        !COMPANY_FORMS.has(word) && (company[next + i] !== word || FIELD_WORDS.has(word)),
    );
    // "AST Space Mobile": so are the name's words before.
    const start = at - first;
    const from = start >= 0 && company.slice(0, first).every((w, i) => asked[start + i] === w);
    return [...asked.slice(0, from ? start : at), ...(isName || role < 0 ? [] : after.slice(role))];
  };
  for (const [at, word] of asked.entries()) {
    for (const long of [2, 3]) {
      const apart = at + long <= asked.length ? asked.slice(at, at + long).join('') : '';
      const named = company.indexOf(apart);
      if (named >= 0) return rest(at, at + long, named, named + 1);
      if (company.length >= long && company.slice(0, long).join('') === word)
        return rest(at, at + 1, 0, long);
    }
  }
  return undefined;
}

/** Each word asked for starts a word of the text; a word of one or two letters is one whole. */
const holds = (text: readonly string[], asked: readonly string[]) =>
  asked.every((word) => text.some((have) => startsAs(have, word)));

/** #966: words that only start like the one asked for: a "sales engineer" is no Salesforce engineer. */
const ONLY_STARTS_LIKE: ReadonlyMap<string, RegExp> = new Map([
  ['sales', /^salesforce/],
  ['product', /^producti/],
  ['java', /^javascript/],
  ['react', /^reactor/],
  ['intern', /^interna/],
]);
/** Whether a word is the one asked for, or starts with it; one of two letters is only itself. */
const startsAs = (have: string, word: string): boolean =>
  word.length <= 2
    ? have === word
    : have.startsWith(word) && ONLY_STARTS_LIKE.get(word)?.test(have) !== true;

/**
 * #967: one title an employer posts in several cities, a page apart, so it does not fill the first
 * one. Each place in the order takes the first job whose title was not in the page before it, only
 * among jobs that match equally well; with none left, the repeats in turns. Each stays a result.
 */
export function spread<T>(
  ranked: readonly T[],
  equal: (a: T, b: T) => boolean,
  keyOf: (one: T) => string | undefined,
): readonly T[] {
  const out: T[] = [];
  const keys: (string | undefined)[] = [];
  const shownAt = new Map<string, number>();
  const show = (one: T, key: string | undefined) => {
    if (key) shownAt.set(key, out.length);
    out.push(one);
    keys.push(key);
  };
  /** Repeats waiting for their place, in order, by title: looked up, as there may be thousands. */
  const held = new Map<string, { jobs: T[]; next: number }>();
  const showHeld = (key: string): boolean => {
    const waiting = held.get(key);
    const one = waiting?.jobs[waiting.next];
    if (waiting === undefined || one === undefined) return false;
    waiting.next += 1;
    if (waiting.next === waiting.jobs.length) held.delete(key);
    show(one, key);
    return true;
  };
  /** Only the title shown a page ago, and not since, can have its place again. */
  const showFreed = () => {
    for (;;) {
      const at = out.length - SEARCH_PAGE;
      const key = keys[at];
      if (!key || shownAt.get(key) !== at || !showHeld(key)) return;
    }
  };
  /** With nothing else left: in turns, the title shown longest ago first. */
  const showRest = () => {
    let turns = [...held.keys()].sort((a, b) => (shownAt.get(a) ?? 0) - (shownAt.get(b) ?? 0));
    while (turns.length > 0) turns = turns.filter(showHeld);
  };
  let before: T | undefined;
  for (const one of ranked) {
    if (before !== undefined && !equal(before, one)) showRest();
    before = one;
    showFreed();
    const key = keyOf(one);
    const at = key ? shownAt.get(key) : undefined;
    if (!key || at === undefined || out.length - at >= SEARCH_PAGE) show(one, key);
    else {
      const waiting = held.get(key);
      if (waiting) waiting.jobs.push(one);
      else held.set(key, { jobs: [one], next: 0 });
    }
  }
  showRest();
  return out;
}

const listed = <T extends string>(value: T | readonly T[] | undefined): readonly T[] =>
  value === undefined ? [] : typeof value === 'string' ? [value] : value;

/** Who does the work: engineers (#1153) and the other hands-on roles (#1159). */
const DOER =
  '(?:engineer|developer|programmer|analyst|architect|designer|administrator|technician|tester|specialist|scientist|researcher)s?';
const NAMES_DOER = new RegExp(
  `\\b(?:${DOER}(?! (?:experience|relations|tools?|tooling|productivity)\\b)|(?:swe|sde|sdet|sre|mle)[1-3]?s?)\\b`,
  'i',
);
/**
 * Whether words name who does the work: not "developer relations", nor who leads them. "Engineering
 * management" leads; an "access management engineer" does not.
 */
export const namesWhoDoes = (line: string): boolean =>
  NAMES_DOER.test(spelledOut(line)) &&
  !/\b(?:managers?|mgr|management$|supervisor|directors?|head|chief|vp|vice president|owners?|scrum masters?)\b/i.test(
    line.trim(),
  );
/**
 * #1153: by the catalog's own reading, but for a title whose role comes first: "Software Engineer, Ads
 * Manager". Not its executives: a bank's "Engineering - Vice President" is a grade.
 */
const leadsOthers = ({ title, level, family }: FoundJob): boolean =>
  (level === 'manager' || level === 'director' || family === 'product' || family === 'tpm') &&
  !namesWhoDoes(title.split(/[,(/|:;]| [-–—]/)[0] ?? '');

/** The two words the first of `SPELLINGS` writes together. */
const RESPELLED_PAIR =
  /^(?:systems (?:administrator|engineer|engineers|engineering|analysts?|architects?)|cyber security|(?:solutions|applications|robotics|controls) (?:engineer(?:s|ing)?|architects?|consultants?|analysts?|developers?|technicians?)|(?:communications|partnerships) (?:managers?|directors?|leads?|specialists?))$/;

/** Whether a spelling keeps two words together: the first its own pairs, the later ones all. */
const together = (pair: string, at: number): boolean =>
  RESPELLED_PAIR.test(pair) || (at > 0 && WRITTEN_PAIRS.has(pair));

/** A title in one of `SPELLINGS`, without its "and"s: "&" is no word here, and is as usual. */
const spelledWords = (title: string, at: number): string[] =>
  titleWords(SPELLINGS[at]?.(title) ?? title).filter((word) => word !== 'and');

/** Settings that narrow nothing. */
const NO_SETTINGS: FilterSearch = {
  locations: [],
  workplace: [],
  employmentTypes: [],
  seniority: [],
  excludeKeywords: [],
};

/**
 * #864: the jobs of the role typed that go by its other names: "Help Desk Technician" finds "IT Support
 * Specialist", as the same role saved does. Undefined when the words are no such role. A level typed
 * beside it stays asked for in the title.
 */
function byOtherName(
  typed: string,
  excludeKeywords: string[],
): ((have: Kept) => boolean) | undefined {
  const words = withoutLinks(typed).split(' ');
  const title = words.filter((word) => !isNoField(word)).join(' ');
  if (!hasOtherNames(title)) return undefined;
  const beside = plainWords(words.filter(isNoField).join(' '));
  const isRole = jobFilter({
    roles: [{ roleId: 'typed', title, altTitles: [], seniority: [], exclude: [], priority: 50 }],
    skills: [],
    search: { ...NO_SETTINGS, excludeKeywords },
  });
  return ({ job, facts, title: own, plain }) =>
    holdsPlain(plain?.title ?? own, beside) && isRole({ ...job, ...facts }).state === 'candidate';
}

const LINK = /^https?:\/\//i;

function kept(line: SnapshotLine): Kept | undefined {
  // Only what a person can open: a link that is no web address is never given to an assistant.
  if (typeof line.title !== 'string' || !LINK.test(line.jobUrl ?? '')) return undefined;
  const companyName = line.companyName ?? boardCompanyName(line.boardKey);
  const locations = line.locations.map((place) => place.text);
  const sponsorship = jobSponsorship(line.facets?.sponsorship as TextSponsorship, line.sponsor);
  const posted = Date.parse(line.postedAt ?? '');
  const seen = Date.parse(line.firstSeenAt);
  const named = (facet: unknown) => (Array.isArray(facet) ? (facet as string[]) : []);
  const skills = named(line.facets?.skills);
  const clearances = named(line.facets?.clearances);
  const title = titleWords(line.title);
  const plain = plainWords(line.title);
  const company = titleWords(companyName);
  // Its board's address finds it too, when it is one word: "horizon3ai", "mistral.ai". Not a site's: "external".
  const said = line.companyName ? '' : boardAddress(line.boardKey);
  const address = /^[a-z0-9]+(?:\.[a-z]+)?$/i.test(said) ? titleWords(said) : [];
  // "Hims and Hers" is Hims & Hers.
  if (companyName.includes('&')) address.push('and');
  const plainCompany = plainWords(companyName);
  const sameCompany = plainCompany.join(' ') === company.join(' ');
  return {
    job: {
      title: line.title,
      companyName,
      jobUrl: line.jobUrl,
      ...(line.applyUrl && LINK.test(line.applyUrl) ? { applyUrl: line.applyUrl } : {}),
      locations,
      ...(line.workplace ? { workplace: line.workplace } : {}),
      ...(line.employmentType ? { employmentType: line.employmentType } : {}),
      ...(line.salary ? { salary: line.salary } : {}),
      ...(line.postedAt ? { postedAt: line.postedAt } : {}),
      firstSeenAt: line.firstSeenAt,
      ...(line.family ? { family: line.family } : {}),
      ...(line.level ? { level: line.level } : {}),
      ...(sponsorship ? { sponsorship } : {}),
      ...(line.source.credit ? { credit: line.source.credit } : {}),
    },
    adapter: line.source.adapter,
    skills: clearances.length > 0 ? [...skills, ...clearances, ANY_CLEARANCE] : skills,
    namedSkills: skills,
    title,
    text: [...title, ...company, ...address],
    ...(plain.join(' ') === title.join(' ') && sameCompany
      ? {}
      : {
          plain: {
            title: plain,
            text: [...plain, ...company, ...(sameCompany ? [] : plainCompany), ...address],
          },
        }),
    spelled: SPELLINGS.map((spell, at) =>
      spell(line.title) === line.title && !title.includes('and')
        ? undefined
        : spelledWords(line.title, at),
    ),
    places: line.locations.map((p) =>
      searchWords([p.text, p.city ?? '', p.region ?? ''].join(' ')),
    ),
    facts: {
      locations: line.locations,
      remoteCountries: line.remoteCountries,
      sponsorshipText: line.facets?.sponsorship as TextSponsorship,
      employerSponsor: line.sponsor,
      // As the listing gives it: the one shown may be the board's.
      companyName: line.companyName,
      companyKey: line.boardKey,
    },
    at: Number.isNaN(posted) ? (Number.isNaN(seen) ? 0 : seen) : posted,
  };
}

/** A family's open jobs, or `undefined` when a file of it could not be read. */
async function familyJobs(
  store: CatalogSearchDeps['store'],
  placement: { country: string; field: string; family: string },
  family: { shards: number; files: Record<string, { seq: number }> },
): Promise<Kept[] | undefined> {
  const jobs: Kept[] = [];
  // One file at a time: a file's text is let go before the next is read.
  for (const name of shardNames(family.shards)) {
    const committed = family.files[name];
    // Never written: no job of the family falls in it.
    if (committed === undefined) continue;
    const key = shardKey(placement, name);
    try {
      const stored = await store.get(key);
      if (stored === undefined) throw new Error('The manifest names a file that is not there');
      let unreadable = 0;
      for (const line of readLines(readShard(stored.text), committed.seq, 0).jobs) {
        if (!isFromJobsBoard(line)) continue;
        // The files' reader checks a line's keys alone: one odd job never hides its family.
        try {
          const job = kept(line);
          if (job) jobs.push(job);
        } catch {
          unreadable += 1;
        }
      }
      if (unreadable > 0) logger.warn('Catalog jobs left out: not readable', { key, unreadable });
    } catch (error) {
      logger.error('Could not read a catalog snapshot', { key, error: error as Error });
      return undefined;
    }
  }
  return jobs;
}

/**
 * Keeps a family's jobs for the next calls where there is room. Only entries past their time make
 * room: dropping a fresh one would, in a country over the cap, drop each family just before the
 * next call asks for it.
 */
function keep(cache: Cache, key: string, jobs: Kept[], at: number, cap: number): void {
  cache.delete(key);
  let held = jobs.length;
  for (const [other, entry] of cache) {
    if (at - entry.at >= SEARCH_CACHE_MS) cache.delete(other);
    else held += entry.jobs.length;
  }
  if (held <= cap) cache.set(key, { at, jobs });
}

/** A country as the catalog names it. */
export function countryOf(asked: string): string {
  const country = asked.toUpperCase();
  return country === 'UK' ? 'GB' : country;
}

/**
 * The search, with its container's cache. Only launched fields and countries are shown, and only
 * sources whose adapter is on (the switches are asked at every call, never cached with the jobs).
 */
export function catalogSearcher(deps: CatalogSearchDeps) {
  const cache: Cache = new Map();

  return async (search: CatalogSearch): Promise<CatalogSearchAnswer> => {
    const switches = await deps.switches().catch((error: unknown) => {
      throw new CatalogUnavailableError('Could not read the catalog switches', { cause: error });
    });
    const on = new Set<string>(adaptersOn(switches));
    const countries =
      on.size > 0 && switches.launched.fields.length > 0 ? [...switches.launched.countries] : [];
    const wantedCountries = [...new Set(listed(search.country).map(countryOf))].filter((c) =>
      countries.includes(c),
    );
    if (wantedCountries.length === 0) return { jobs: [], total: 0, countries };

    /** Which jobs have the words of a search, and how well their titles do. */
    const reader = (typed: string) => {
      const words = titleWords(typed);
      const query = queryWithoutFillers(typed);
      const plain = plainAsked(typed);
      // #827: a developer is an engineer in the spellings too: "golang developer" finds "Engineer (Go)".
      const swapped = plain.alone
        ? query
        : query.replace(/\b(?:developer|engineer)\b/gi, (word) =>
            word.toLowerCase() === 'developer' ? 'engineer' : 'developer',
          );
      const readings = [query, ...(swapped === query ? [] : [swapped])].flatMap((text) =>
        SPELLINGS.map((_, at) => ({ text, at })),
      );
      const spelledQueries = readings.map(({ text, at }) => {
        const asked = spelledWords(text, at);
        // What a spelling writes as two words stays together in the title: "sysadmin" is no
        // "Office Administrator" at "Cisco Systems".
        const pairs = asked.flatMap((word, i) => {
          const next = asked[i + 1];
          if (!next || !together(`${word} ${next}`, at)) return [];
          // Both written out by the person: a title that has both itself may have them apart.
          const own = words.includes(word) && words.includes(next);
          return [{ word, next, own: own && !/^(?:systems|cyber)$/.test(word) }];
        });
        return { asked, pairs, at, asTyped: text === query };
      });
      /** Whether the title has the words in a spelling that `allowed` lets it be read in. */
      const inOther = (
        { title, spelled, text }: Kept,
        company: boolean,
        allowed: (reading: (typeof spelledQueries)[number]) => boolean = () => true,
      ) =>
        spelledQueries.some((reading) => {
          const { asked, pairs, at } = reading;
          const other = spelled[at] ?? title;
          return (
            // "and" alone asks for a word this reading leaves out.
            (asked.length > 0 || words.length === 0) &&
            pairs.every(
              ({ word, next, own }) =>
                (own && holds(title, [word, next])) ||
                other.some((w, i) => w === word && other[i + 1]?.startsWith(next)),
            ) &&
            holds(company ? [...other, ...text.slice(title.length)] : other, asked) &&
            allowed(reading)
          );
        });
      // As written first: the other spellings only add jobs.
      const inTitle = (have: Kept) =>
        holds(have.title, words) || inOther(have, false, ({ asTyped }) => asTyped);
      // #809: last, the same words written another way.
      const readsPlain = (have: Kept, where: 'title' | 'text', asked: PlainAsked) =>
        holdsPlain(have[where], asked.words) ||
        (!asked.alone && holdsPlain(have.plain?.[where] ?? [], asked.words));
      const isPlain = (have: Kept, where: 'title' | 'text') =>
        plain.words.length > 0 && readsPlain(have, where, plain);
      // #835: each employer's name is compared once a search; the other words are the title's.
      const typedWords = searchWords(withoutLinks(typed));
      const besideNames = new Map<string, PlainAsked | undefined>();
      const isAtEmployer = (have: Kept): boolean => {
        const { companyName } = have.job;
        if (!besideNames.has(companyName)) {
          const name = searchWords(companyName);
          // "homedepot" is The Home Depot too.
          const rest =
            besideName(typedWords, name) ??
            (name[0] === 'the' ? besideName(typedWords, name.slice(1)) : undefined);
          // A field is named, by the employer: "Core Weave developer" is its engineers too.
          besideNames.set(companyName, rest && { words: plainWords(rest.join(' ')), alone: false });
        }
        const rest = besideNames.get(companyName);
        return rest !== undefined && readsPlain(have, 'title', rest);
      };
      const isRole = (have: Kept) =>
        words.length === 0 ||
        inARow(have.title, words) ||
        // Without linking words on either side: "VP of Engineering" for "vp engineering".
        inARow(unlinked(have.title), plain.words) ||
        (!plain.alone && inARow(unlinked(have.plain?.title ?? []), plain.words)) ||
        // "Hospice RN" for "registered nurse".
        inOther(have, false, ({ at, asked }) => inARow(have.spelled[at] ?? have.title, asked));
      const hasWords = (have: Kept) =>
        holds(have.text, words) ||
        isPlain(have, 'text') ||
        isAtEmployer(have) ||
        inOther(have, true, ({ at }) => {
          const title = SPELLINGS[at]?.(have.job.title) ?? have.job.title;
          return judgeOther[at]?.({ title, locations: [] }).state !== 'not_relevant';
        });
      /** The words side by side, in either wording; apart, as asked for; written another way; no title. */
      const rank = (have: Kept): 0 | 1 | 2 | 3 =>
        isRole(have) ? 0 : inTitle(have) ? 1 : isPlain(have, 'title') ? 2 : 3;
      return { hasWords, rank };
    };
    // #976: the search is read without its year and season; they only leave titles out and order.
    const isJunior = [...listed(search.level), ...(search.levelIfKnown ?? [])].some(
      (level) => level === 'junior' || level === 'intern',
    );
    const anytime = undated(search.query ?? '', isJunior);
    const query = anytime?.text ?? search.query ?? '';
    /** Which jobs one line finds, and where each stands among them. */
    const lineReader = (line: string) => {
      const said = line.replace(SEVERAL, '$1');
      const typed = spelledOut(said).replace(SEVERAL, '$1');
      const inFull = reader(typed);
      // As typed too: a "software dev intern" may be a "Software Development Intern".
      const short = said === typed ? undefined : reader(said);
      const asTyped: typeof inFull = {
        hasWords: (have) => inFull.hasWords(have) || short?.hasWords(have) === true,
        rank: (have) => {
          const rank = inFull.rank(have);
          const other = rank === 0 ? undefined : short?.rank(have);
          return other !== undefined && other < rank ? other : rank;
        },
      };
      // #840: "data science" is a data scientist's too: that search is read as well.
      const others = alsoRead(typed);
      const readerOf = (other: string): ReturnType<typeof reader> => {
        const read = reader(other);
        const name = IS_365.exec(other)?.[0].split(' ');
        return name
          ? { ...read, hasWords: (have) => inARow(have.title, name) && read.hasWords(have) }
          : read;
      };
      const doing = others.map(readerOf);
      const isAlsoCalled = [typed, ...others].flatMap(
        (text) => byOtherName(text, search.wanted?.search?.excludeKeywords ?? []) ?? [],
      );
      // #909: "python developer" is a developer whose text asks for Python too, after the titles.
      const bySkill = search.skillsInText ? askedSkills(typed) : undefined;
      // Beside a skill, a developer is any engineer.
      const beside = bySkill?.rest ?? '';
      const besideAsTyped = bySkill && short ? askedSkills(said)?.rest : undefined;
      const asksDoer = /\b(?:developer|engineer)\b/i.test(beside);
      // Read in every way a search is. Beside a skill, a developer is any engineer.
      const besideSkill = [
        ...(asksDoer
          ? ['developer', 'engineer'].map((who) =>
              beside.replace(/\b(?:developer|engineer)\b/i, who),
            )
          : [beside]),
        // As typed too, but a "dev" alone: that starts "development".
        besideAsTyped?.includes(' ') ? besideAsTyped : [],
      ]
        .flat()
        .map(reader)
        .concat(alsoRead(beside).map(readerOf));
      const isBesideCalled = byOtherName(beside, search.wanted?.search?.excludeKeywords ?? []);
      // Who does it, not who leads it: no "Engineering Manager", nor an accountant at an engineering firm.
      const isDoer = ({ title }: Kept) =>
        title.some((word) =>
          /^(?:engineer|developer|programmer)s?$|^intern(?:s|ships?)?$/.test(word),
        );
      // A "Backend Dev" is a developer here too; a "Dev Manager" is not.
      const titleInFull = (have: Kept): Kept => {
        const full = spelledOut(have.job.title);
        if (full === have.job.title) return have;
        const title = titleWords(full);
        return { ...have, title, text: [...title, ...have.text.slice(have.title.length)] };
      };
      const hasSkills = (kept: Kept) => {
        if (!bySkill?.skills.every((skill) => kept.skills.includes(skill))) return false;
        const have = titleInFull(kept);
        return (
          (!asksDoer || isDoer(have)) &&
          (besideSkill.some((reading) => reading.hasWords(have)) || isBesideCalled?.(have) === true)
        );
      };
      const isNamed = (have: Kept) =>
        asTyped.hasWords(have) ||
        doing.some((other) => other.hasWords(have)) ||
        isAlsoCalled.some((isCalled) => isCalled(have));
      // The role's words side by side, then every word in the title, then the titles that name the role.
      const inTitle = (have: Kept): number =>
        // Found by what its text asks for alone: after every job found by its words.
        bySkill && !isNamed(have)
          ? 8
          : Math.min(2 * asTyped.rank(have), ...doing.map((other) => 2 * other.rank(have) + 1));
      return { hasWords: (have: Kept) => isNamed(have) || hasSkills(have), inTitle };
    };
    // #1044: "react or angular developer" is a line for each.
    const lines = (
      search.queries?.length
        ? search.queries.map((one) => undated(one, isJunior)?.text ?? one)
        : [query]
    ).map(lineReader);
    const hasWords = (have: Kept) => lines.some((line) => line.hasWords(have));
    // A place with no words asks for nothing, so it narrows nothing.
    const asked = listed(search.place).map(searchWords);
    const places = asked.some((place) => place.length === 0) ? [] : asked;
    // #772: "Texas" is "TX" too. It only adds jobs to the ones whose place has the words.
    const readPlaces =
      places.length === 0
        ? []
        : listed(search.place).flatMap((place) =>
            wantedCountries.flatMap((country) => askedPlaces(place, country)),
          );
    // Many jobs share a place: each is compared once a search. An area is dozens of cities.
    const compared = new Map<string, boolean>();
    const isAsked = (at: Kept['facts']['locations'][number]): boolean => {
      const key = JSON.stringify(at);
      const known = compared.get(key);
      if (known !== undefined) return known;
      const is = readPlaces.some((place) => isInPlace(at, place));
      compared.set(key, is);
      return is;
    };
    const inPlace = (have: Kept) =>
      places.length === 0 ||
      places.some((place) => have.places.some((said) => holds(said, place))) ||
      (readPlaces.length > 0 && have.facts.locations.some(isAsked));
    const levels = listed(search.level);
    const { wanted, levelIfKnown = [] } = search;
    const notWords = new Set((search.notLevel ?? []).flatMap((level) => LEVEL_WORDS[level] ?? []));
    const judge = wanted ? jobFilter(wanted, deps.now()) : undefined;
    // A job found by its other spelling: the excluded words are read in it too.
    const excluded = wanted?.search?.excludeKeywords ?? [];
    const judgeOther = SPELLINGS.map((spell) =>
      excluded.length > 0
        ? jobFilter({
            roles: [],
            skills: [],
            search: { ...NO_SETTINGS, excludeKeywords: excluded.map(spell) },
          })
        : undefined,
    );
    const matches = (have: Kept) => {
      const { job, facts } = have;
      // #1014: a remote job fits wherever the person is; a hybrid one is in the place asked for.
      const isEither = search.workplace === 'remote_or_hybrid';
      const isRemoteToo = isEither && isOpenRemotely({ ...job, ...facts }, wantedCountries);
      return (
        on.has(have.adapter) &&
        (levels.length === 0 || (job.level !== undefined && levels.includes(job.level))) &&
        !(job.level
          ? search.notLevel?.includes(job.level)
          : have.title.some(
              (word, i) =>
                notWords.has(word.replace(/\+$/, '')) &&
                // A "Member of Technical Staff" states no level.
                !(word === 'staff' && have.title[i - 1] === 'technical'),
            )) &&
        (levelIfKnown.length === 0 || !job.level || levelIfKnown.includes(job.level)) &&
        (search.remote !== true || isOpenRemotely({ ...job, ...facts }, wantedCountries)) &&
        (search.workplace === undefined ||
          job.workplace === (isEither ? 'hybrid' : search.workplace) ||
          isRemoteToo) &&
        isOfType(job, search.employmentType) &&
        passesSponsorFilter(job.sponsorship, search.sponsor) &&
        anytime?.isOpen(have.title) !== false &&
        hasWords(have) &&
        (isRemoteToo || inPlace(have)) &&
        !textRefusesSponsorship(facts, search.needsSponsorshipIn ?? [])
      );
    };

    const found: Kept[] = [];
    let partial = false;
    // A job of two countries asked for is in both their files, and is one job.
    const isNew = (seen: Set<string>, { job }: Kept): boolean => {
      if (wantedCountries.length === 1) return true;
      if (seen.has(job.jobUrl)) return false;
      seen.add(job.jobUrl);
      return true;
    };
    const seen = new Set<string>();
    const seenOut = new Set<string>();
    const seenCounted = new Set<string>();
    const counter = search.counts ? searchCounter(deps.now()) : undefined;
    const published = new Set<string>();
    const leftOut: LeftOut = {};
    const { fields } = switches.launched;
    const reads = wantedCountries.flatMap((country) => fields.map((field) => ({ country, field })));
    for (const { country, field } of reads) {
      const stored = await deps.store.get(manifestKey(country.toLowerCase(), field));
      if (stored === undefined) continue;
      published.add(country);
      const { families } = readManifest(stored.text);
      for (const [name, family] of Object.entries(families)) {
        if (search.family !== undefined && name !== search.family) continue;
        const placement = { country: country.toLowerCase(), field, family: name };
        const key = `${placement.country}/${field}/${name}`;
        const held = cache.get(key);
        let jobs = held && deps.now() - held.at < SEARCH_CACHE_MS ? held.jobs : undefined;
        if (jobs === undefined) {
          jobs = await familyJobs(deps.store, placement, family);
          if (jobs === undefined) {
            partial = true;
            continue;
          }
          keep(cache, key, jobs, deps.now(), deps.cacheJobs ?? SEARCH_CACHE_JOBS);
        }
        for (const entry of jobs) {
          if (!matches(entry)) continue;
          const isLinked = search.link === undefined || search.link(entry.job.jobUrl);
          if (!isLinked && !counter) continue;
          // Last: it reads the most of a job.
          const verdict = judge?.({ ...entry.job, ...entry.facts });
          if (verdict?.state === 'not_relevant') {
            const filter = onlyFilter(verdict.reasons);
            if (filter && isLinked && isNew(seenOut, entry))
              leftOut[filter] = (leftOut[filter] ?? 0) + 1;
            continue;
          }
          if (counter && isNew(seenCounted, entry)) {
            const { firstSeenAt } = entry.job;
            counter.add({ firstSeenAt, skills: entry.namedSkills, isAddable: isLinked });
          }
          if (isLinked && isNew(seen, entry)) found.push(entry);
        }
      }
    }
    const minPay = wanted?.search?.minSalary;
    // #619: with a minimum pay, the jobs that state enough come before those that can't be told.
    const pay = ({ job }: Kept) => (minPay && !payMeets(job, minPay) ? 1 : 0);
    // #1036: and with a posting time, those that state a date before those that don't.
    const noDate = ({ job }: Kept) =>
      wanted?.search?.postedWithin && Number.isNaN(Date.parse(job.postedAt ?? '')) ? 1 : 0;
    // #758: a title that names a saved role, before one that only has its words. Any of the roles:
    // the search does not rank by their priority, so they are read as equals.
    const byTitle =
      wanted &&
      jobFilter({ ...wanted, roles: wanted.roles.map((role) => ({ ...role, priority: 0 })) });
    const named = ({ job, facts }: Kept) => (byTitle?.({ ...job, ...facts }).wordsOnly ? 1 : 0);
    // The best of the lines that find it; then the newest; the link settles a tie, so pages hold still.
    const inTitle = (have: Kept): number =>
      Math.min(...lines.flatMap((line) => (line.hasWords(have) ? line.inTitle(have) : [])));
    // #970: "jobs at Databricks": the employer's own first, then the others that have the word.
    const [, employer = ''] = /^.* at (.+)$/i.exec(query) ?? [];
    const nameWords = (name: string): string[] => {
      const words = searchWords(name);
      return words[0] === 'the' ? words.slice(1) : words;
    };
    // Joined, as "Core Weave" is CoreWeave; up to the end of a word of the name.
    const atName = withoutFillers(nameWords(employer)).join('');
    // #1167: "palantir jobs" too, by the whole name. Not a skill's, as "Databricks" may mean either, nor
    // a word that more titles of other employers have than it has jobs: "security".
    const aloneWords = withoutFillers(nameWords(query));
    const alone = aloneWords.join('');
    const isTheirs = ({ job }: Kept) =>
      withoutFillers(nameWords(job.companyName)).join('') === alone;
    // As a title's words are read: "AI" is written out there.
    const inTitles = ` ${withoutFillers(titleWords(query)).join(' ')} `;
    const isEmployer = (() => {
      if (search.queries?.length || alone === '') return false;
      if (askedSkills(query) || isSkillName(aloneWords.join(' '))) return false;
      const own = found.filter(isTheirs).length;
      const others = found.filter(
        (one) => !isTheirs(one) && ` ${one.title.join(' ')} `.includes(inTitles),
      ).length;
      return own > 0 && others <= Math.max(own, 5);
    })();
    const elsewhere = (entry: Kept): number => {
      if (isEmployer) return isTheirs(entry) ? 0 : 1;
      if (atName === '') return 0;
      const name = nameWords(entry.job.companyName);
      return name.some((_, at) => name.slice(0, at + 1).join('') === atName) ? 0 : 1;
    };
    // The employer after "at" is no work: "engineer at Head of Steam".
    const isForDoer =
      ![...levels, ...levelIfKnown].some((level) => level === 'manager' || level === 'director') &&
      (search.queries?.length ? search.queries : [query]).every((line) =>
        namesWhoDoes(line.split(/ at /i)[0] ?? ''),
      );
    const inOrder = found
      .map((entry) => ({
        entry,
        pay: pay(entry),
        noDate: noDate(entry),
        elsewhere: elsewhere(entry),
        // #976: the titles that state the year typed, then those that state none.
        undated: anytime && !anytime.states(entry.title) ? 1 : 0,
        // The words side by side: "Data Engineer" before "Network Engineer, Data Center". Then apart;
        // then only with the company's name. Who does the work (#840) comes right after its name.
        inTitle: inTitle(entry),
        // #1153: "Engineering Manager" has an engineer's words: after the engineers it equals.
        leads: isForDoer && leadsOthers(entry.job) ? 1 : 0,
        named: named(entry),
      }))
      .sort(
        (a, b) =>
          a.pay - b.pay ||
          a.noDate - b.noDate ||
          a.elsewhere - b.elsewhere ||
          a.undated - b.undated ||
          a.inTitle - b.inTitle ||
          a.leads - b.leads ||
          a.named - b.named ||
          b.entry.at - a.entry.at ||
          (a.entry.job.jobUrl < b.entry.job.jobUrl ? -1 : 1),
      );
    const ranked = spread(
      inOrder,
      (a, b) =>
        a.pay === b.pay &&
        a.noDate === b.noDate &&
        a.elsewhere === b.elsewhere &&
        a.undated === b.undated &&
        a.inTitle === b.inTitle &&
        a.leads === b.leads &&
        a.named === b.named,
      ({ entry: { job } }) =>
        job.companyName && `${job.companyName}\n${job.title}`.trim().toLowerCase(),
    );
    const counts = counter?.counts([...published], partial);
    const offset = search.offset ?? 0;
    const end = offset + Math.min(search.limit ?? SEARCH_PAGE, SEARCH_PAGE_MAX);
    return {
      jobs: ranked
        .slice(offset, end)
        .map(({ entry: { job } }) =>
          minPay && !statesPay(job) ? { ...job, payNotStated: true as const } : job,
        ),
      total: ranked.length,
      ...(end < ranked.length ? { nextOffset: end } : {}),
      countries,
      ...(Object.keys(leftOut).length > 0 ? { leftOut } : {}),
      ...(counts ? { counts } : {}),
      ...(partial ? { partial: true as const } : {}),
    };
  };
}
