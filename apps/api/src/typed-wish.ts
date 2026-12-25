import {
  COUNTRY_PACKS,
  cityRows,
  HYBRID_OF_THE_ROLE,
  isCountryPlace,
  placeKey,
  regionNamed,
} from '@jobdeputy/catalog/classify';
import { PROGRAMS } from '@jobdeputy/catalog/filter';
import type { JobLevel } from '@jobdeputy/shared';
import { askedPay } from './asked-pay.js';
import { askedSkills } from './asked-skills.js';
import { CONTRACT } from './catalog-search.js';
import { withoutLevelsOf } from './not-level.js';
import type { SearchCall } from './saved-search.js';

/**
 * #890: what a person types in Find jobs is often a whole wish: "remote software engineer in
 * Seattle". Every word of a search must be in a job's title or company, so the words that are a
 * filter of the search are read out of it here. Plain rules: no request, and no model is called.
 */

/** The levels a person types, the lowest first, as the catalog calls them. */
const LEVELS = [
  ['intern', 'intern(?:ship)?'],
  ['junior', '(?:junior|jr\\.?|entry)'],
  ['mid', 'mid(?:dle)?'],
  ['senior', '(?:senior|sr\\.?)'],
  ['lead', '(?:staff|lead)'],
  ['principal', '(?:principal|(?:senior|sr\\.?)[ -]staff)'],
] as const;
type TypedLevel = (typeof LEVELS)[number][0];

/** What was read out of the words, as the answer names it. */
export interface Understood {
  remote?: true;
  workplace?: 'hybrid' | 'onsite' | 'remote_or_hybrid';
  employmentType?: 'full_time' | 'part_time' | 'contract';
  /** #1035: a list where more than one was named: "senior or staff". */
  level?: TypedLevel | TypedLevel[];
  sponsor?: 'sponsors';
  place?: string;
  /** #921: the lowest pay wanted. */
  minPay?: NonNullable<SearchCall['minPay']>;
  /** #902: the words searched for, where the ones typed were misspelled and found nothing. */
  query?: string;
}

/** Not the work itself ("Remote Sensing Engineer"), the company called Remote, nor "not remote". */
const REMOTE =
  /(?<!\b(?:at|not|no|non)[ -](?:fully[ -])?)\b(?:(?:fully[ -]|100% )?remote(?:[ -]only)?|work from home|wfh)\b(?![ -](?:sensing|sensors?|access|desktop|monitoring|pilots?|operators?|hands|control\w*|sites?(?! reliability)|patient|proctor\w*)\b)/i;
/** Not a school or a name: "Junior High Teacher", "Junior Achievement". */
const JUNIOR =
  /(?<!\b(?:not|no|non)[ -])\b(?:entry[ -]level|early[ -]career|(?:junior|jr)\b(?:[ -]level\b)?(?!\.? (?:high|college|school|league|achievement|varsity|kindergarten)\b))\b\.?/i;
const MID = /(?<!\b(?:not|no|non)[ -])\bmid(?:dle)?[ -]?level\b/i;
/** Not the work itself: "Hybrid Cloud", "Onsite Support", "jobs in office administration". */
const HYBRID = new RegExp(
  `(?<!\\b(?:not|no|non)[ -](?:fully[ -])?)\\b(?:fully[ -])?hybrid\\b(?![ -](?:mobile|apps?|applications?|it|infrastructure|identity|systems?|${[...HYBRID_OF_THE_ROLE].join('|')})\\b)`,
  'i',
);
const ONSITE =
  /(?<!\b(?:not|no|non)[ -](?:fully[ -])?)\b(?:fully[ -]|100% )?(?:on[ -]?site|in-(?:office|person)|(?<=^|% |\bfully )in (?:office|person)|in (?:office|person)(?=$|,| [-–|]| (?:in|near) ))\b(?![ -](?:support|managers?|coordinators?|services?)\b)/i;
/** #1014: "remote or hybrid", "hybrid/remote": both are wanted. Not "remote or hybrid cloud". */
const REMOTE_OR_HYBRID = ((either: string) =>
  new RegExp(
    `${REMOTE.source}${either}${HYBRID.source}|${HYBRID.source}${either}${REMOTE.source}`,
    'i',
  ))(' ?(?:[/&]|\\b(?:and/or|or|and)\\b) ?');
/** Not "Part-Time MBA Program Manager". */
const hours = (part: 'full' | 'part') =>
  new RegExp(
    `(?<!\\b(?:not|no|non)[ -])\\b${part}[ -]?time\\b(?! (?:${[...PROGRAMS].join('|')})\\b)`,
    'i',
  );
const FULL_TIME = hours('full');
const PART_TIME = hours('part');
/** The rest of a list of choices: "onsite, hybrid or remote". */
const LISTED =
  /^(?:, ?(?:remote|hybrid|on[ -]?site|in[ -]office|in[ -]person|(?:full|part)[ -]?time|contract|fixed[ -]term))*(?:(?<=[a-z])|,) ?(?:or|and)\b/i;
/** The same of levels: "junior, mid or senior". */
const LISTED_LEVELS =
  /^(?:, ?(?:junior|mid(?:dle)?(?:[ -]?level)?|entry[ -]level|senior|staff|lead|principal))*(?:(?<=[a-z])|,) ?(?:or|and)\b/i;
/** #902: these name no work. Where to look is saved, so "near me" says nothing new. */
const NEAR_ME = /,? ?\b(?:near|around|close to) (?:me|us)\b/i;
/** Not "recent graduate", "urgent care" or "USA Today". */
const HURRY_START =
  /^(?:latest|newest|(?:recently|newly|just) (?:posted|added|listed)|recent(?! grad)|(?:now|urgent|urgently) hiring)\b[ :-]*(?=\S+ \S)/i;
export const HURRY_END =
  /,? (?:(?<!\busa )today|this week|(?:now|urgent|urgently) hiring|hiring (?:now|urgently))$/i;
/**
 * #1040: "new software engineer jobs", "new remote data analyst jobs in Austin": the newest come first
 * anyway. Only before a job we know, and its "jobs": not "new grad", "New York" or "new business development".
 */
const NEW_JOBS =
  /^new ((?:\S+ ){1,8}?)(?=(?:jobs?|roles?|positions?|openings?|vacanc(?:y|ies))\b)/i;
const BESIDE_JOB =
  /\b(?:remote|hybrid|on-?site|contract|(?:full|part)[- ]time|entry[- ]level|mid(?:dle)?(?:[- ]?level)?|(?<=\b(?:senior|staff|principal|lead|junior) )level|(?:senior|staff|principal|lead|junior)(?= or )|or) /gi;
const withoutNew = (line: string): string =>
  line.replace(NEW_JOBS, (said, job: string) =>
    isFullJob(job.replace(BESIDE_JOB, '').trim()) ? job : said,
  );
/** #907: who does a job, after its fields: "data platform engineer"; or both in one short word. */
const WHO =
  'engineer|developer|analyst|scientist|manager|designer|architect|administrator|technician|specialist|consultant|programmer|tester|researcher|(?<!\\b(?:business|product|research) )dev';
const FIELD =
  'front[ -]?end|back[ -]?end|full[ -]?stack|software|data|ml|ai|machine learning|cloud|platform|devops|network|systems?|security|cyber ?security|web|mobile|ios|android|java|javascript|python|react|golang|salesforce|aws|azure|qa|test|automation|product|program|project|technical|business|analytics|research|solutions?|ux|ui|embedded|firmware|hardware|database|infrastructure|site reliability|applications?|game|it|help ?desk|support';
const LEVEL = '(?:senior|sr\\.?|staff|principal|lead|junior|jr\\.?)';
const ONE_JOB = new RegExp(
  `^(?:(senior|sr\\.?) )?(?:((?:${FIELD})(?: (?:${FIELD}))*)(?: (${WHO})s?)?|((?:swe|sde|sre)[1-3]?)s?)$`,
  'i',
);
/** #1099: these are jobs as they stand. Without who does it, by the name the search knows. */
const SUPPORT_JOB = new RegExp(
  `^(?:(senior|sr\\.?) )?((?:(?:it )?(?:help|service) ?desk|(?:desktop|it|technical|tech) support))(?: (${WHO})s?)?$`,
  'i',
);
/** Without who does it, always an engineer's: "backend". */
const ENGINEERS =
  'qa|devops|front[ -]?end|back[ -]?end|full[ -]?stack|software|cloud|platform|infrastructure|ml|ai|machine learning|embedded|firmware|site reliability|test|automation';
/** An engineer's too, where nothing beside it says otherwise: "network or IT support technician". */
const MAYBE_ENGINEERS =
  'data|network|systems?|security|cyber ?security|web|mobile|ios|android|java|javascript|python|react|golang|hardware';
const ANY_ENGINEERS = `(?:${ENGINEERS}|${MAYBE_ENGINEERS})`;
const IS_ENGINEERS = new RegExp(`^(?:${ANY_ENGINEERS} )*(?:${ENGINEERS})$`, 'i');
const MAY_BE_ENGINEERS = new RegExp(`^${ANY_ENGINEERS}(?: ${ANY_ENGINEERS})*$`, 'i');
/** #958: a job said in full, with its field: "data engineer", not "engineer" alone. */
const FULL_JOB = new RegExp(`^(?:${LEVEL} )*(?:(?:${FIELD}) )+(?:${WHO})s?$`, 'i');
export const isFullJob = (work: string): boolean =>
  FULL_JOB.test(work.replace(/ (?:jobs?|roles?|positions?)$/i, ''));
/** A senior manager of people is a manager to the catalog, not a senior. */
const isOfPeople = (title: string): boolean =>
  /(?<!\b(?:product|project|program) )\bmanagers?\b/i.test(title);

interface OneJob {
  /** "SRE": a title of its own. */
  short?: string | undefined;
  field: string;
  who?: string | undefined;
  isSupport: boolean;
  isSenior: boolean;
}
function oneJob(part: string): OneJob | undefined {
  const support = SUPPORT_JOB.exec(part.trim());
  const said = support ?? ONE_JOB.exec(part.trim());
  if (!said) return undefined;
  const [, senior, field = '', who, short] = said;
  return { short, field, who, isSupport: support !== null, isSenior: senior !== undefined };
}
const HAS_TECHNICIANS =
  /(?:^| )(?:network|hardware|systems?|automation|test|infrastructure|security)$/i;
const GO_TOGETHER: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:data|business|product|systems?|security|cyber ?security|research)$/i, /^analyst$/i],
  [/^(?:web|mobile|ios|android|java|javascript|python|react|golang)$/i, /^dev(?:eloper)?$/i],
  [/^(?:network|systems?|security|database|cloud|infrastructure)$/i, /^administrator$/i],
  [
    /^(?:cloud|data|security|cyber ?security|network|infrastructure|business|solutions?)$/i,
    /^(?:consultant|specialist)$/i,
  ],
  [/^(?:product|project|program)$/i, /^manager$/i],
  [/^(?:ux|ui|product)$/i, /^designer$/i],
  [
    /^(?:cloud|data|software|security|network|infrastructure|platform|solutions?)$/i,
    /^architect$/i,
  ],
  [/^(?:data|ml|ai|machine learning|research)$/i, /^(?:scientist|researcher)$/i],
  [/^(?:qa|software|test|automation)$/i, /^tester$/i],
];
/** Who does a job typed without it. `after` are the jobs after it in the list. */
function whoDoes({ field, isSupport }: OneJob, after: readonly OneJob[]): string | undefined {
  const last = after.at(-1);
  if (isSupport) {
    // "Help desk or IT support manager", "help desk or IT manager". Not past a job of another kind:
    // "help desk, data analyst or IT manager".
    const said = after.find((job) => job.who || job.short);
    const who =
      said && (said.isSupport || /^(?:it|support|it support)$/i.test(said.field)) ? said.who : '';
    // As employers call them: every "technical support" title in the US files is an engineer's.
    if (/^tech/i.test(field)) return who && !/^technician$/i.test(who) ? who : 'engineer';
    // No help desk has engineers, and "IT administrator" is no support job's word.
    const isShared =
      !(/help/i.test(field) && /^(?:engineer|architect)$/i.test(who ?? '')) &&
      (said?.isSupport || /^(?:technician|analyst|specialist|manager|engineer)$/i.test(who ?? ''));
    return who && isShared ? who : 'technician';
  }
  // "Frontend or mobile developer". "Backend or help desk technician" has no backend technician.
  const isTechnicians = last?.isSupport && /^technician$/i.test(last.who ?? '');
  if (last?.who && !isTechnicians) return last.who;
  // Said before the last, where the two go together: "data, business or product analyst or QA".
  const next = after.find((job) => job.who && !job.isSupport)?.who;
  if (next && GO_TOGETHER.some(([fields, who]) => fields.test(field) && who.test(next)))
    return next;
  const mayBe = MAY_BE_ENGINEERS.test(field);
  // "Data or software engineer or help desk". "Data or product manager or QA" stays as typed.
  if (mayBe && /^engineer$/i.test(next ?? '')) return 'engineer';
  // "Network or IT support technician", but "data or IT support technician" is a data engineer.
  if (isTechnicians) return mayBe && !HAS_TECHNICIANS.test(field) ? 'engineer' : last?.who;
  // "Data or SRE": who does both is an engineer.
  if (last?.short || IS_ENGINEERS.test(field)) return 'engineer';
  if (next) return undefined;
  // "Security or DevOps". Not "UX or QA".
  return mayBe && last && !last.isSupport && IS_ENGINEERS.test(last.field) ? 'engineer' : undefined;
}

/**
 * The jobs of "software engineer or data engineer"; undefined unless each part names one, by words
 * known here: another may be an employer's ("Google software engineer"), which no title has.
 */
function eitherJob(line: string): { titles: string[]; isSenior: boolean } | undefined {
  const parts = line
    .replace(/ (?:jobs?|roles?|positions?)$/i, '')
    // A comma parts them only in a list that ends in "or".
    .split(/ or /i.test(line) ? /,? or |, | \/ /i : / \/ /)
    .map(oneJob);
  if (parts.length < 2 || parts.length > 5) return undefined;
  const jobs = parts.filter((part) => part !== undefined);
  if (jobs.length < parts.length) return undefined;
  // "AI / ML" is one field, whoever works in it, and "product manager / platform" one job.
  // "Cloud / technical support" too.
  const last = jobs.at(-1);
  const isSaid =
    last?.who || last?.short || jobs.every((job) => job.isSupport || job.who || job.short);
  if (!/ or /i.test(line) && !isSaid) return undefined;
  const titles = jobs.flatMap((job, at) => {
    if (job.short) return [job.short];
    const who = job.who ?? whoDoes(job, jobs.slice(at + 1))?.replace(/^dev$/i, 'developer');
    // The names the search knows: "service desk technician", "technical support engineer".
    const field = job.field
      .replace(/^tech /i, 'technical ')
      .replace(/^(?:it )?service ?desk$/i, 'service desk');
    return who ? [`${field} ${who}`] : [];
  });
  if (titles.length < parts.length) return undefined;
  // "Senior frontend or backend engineer": said once at the start, it is meant for each. Said only
  // later, it is one job's, which the search can't ask for.
  const senior = jobs.map((job) => job.isSenior);
  if (senior.includes(true) && !senior[0]) return undefined;
  if (senior[0] && titles.some(isOfPeople)) return undefined;
  return { titles, isSenior: senior[0] === true };
}

// The last first: "senior staff" before "senior".
const LEVEL_SAID = `(?:${LEVELS.map(([, words]) => words)
  .reverse()
  .join('|')})(?:[ -]level)?`;
const LEVELS_SAID = `${LEVEL_SAID}(?:(?:(?:, ?| (?:or|and) | ?/ ?)${LEVEL_SAID}){0,3},? (?:or|and|to) | ?/ ?(?:${LEVEL_SAID} ?/ ?){0,2}| ?- ?)${LEVEL_SAID}`;
/** Not a school, nor work of its own: "senior or junior high", "lead or staff nurse". */
const LEVELS_FIRST = new RegExp(
  `^(${LEVELS_SAID}) (?!(?:or|and|to|senior|staff|lead|principal|high|college|school|nurses?|rn|accountants?|attorneys?)\\b)(?=\\S)`,
  'i',
);
const LEVELS_LAST = new RegExp(`(?:,| [-–])? (${LEVELS_SAID})$`, 'i');

const levelCalled = (said: string): number =>
  LEVELS.findIndex(([, words]) => new RegExp(`^${words}(?:[ -]level)?$`, 'i').test(said));

/**
 * #1035: the levels a job is typed with, and the job: "senior or staff software engineer", "engineer,
 * mid or senior", "senior data engineer or staff data engineer". "Junior to senior" is what lies
 * between as well. "Senior staff" is one level, and no list.
 */
function eitherLevel(line: string): { rest: string; levels: TypedLevel[] } | undefined {
  // The job said twice is said once.
  const [first = '', right = '', ...more] = line.split(/ or /i);
  const jobOf = (part: string) =>
    new RegExp(`^${LEVEL_SAID} (.+)$`, 'i').exec(part)?.[1]?.toLowerCase();
  const job = more.length === 0 ? jobOf(right) : undefined;
  const text =
    job !== undefined && job === jobOf(first) ? `${first.slice(0, -job.length)}or ${right}` : line;
  const found = LEVELS_FIRST.exec(text) ?? LEVELS_LAST.exec(text);
  if (!found?.[1]) return undefined;
  const said = found[1];
  const left = text.replace(found[0], '').replace(/^[ ,]+|[ ,]{1,9}$/g, '');
  if (isOfPeople(left)) return undefined;
  // "Engineer, not senior or staff".
  if (/\b(?:not|no|non|without)$/i.test(left)) return undefined;
  // "Tech lead or principal", "QA lead or senior": the lead is the job's own word.
  const isParted = found.index === 0 || /^ ?[,–-]/.test(found[0]);
  if (!isParted && (/^lead\b/i.test(said) || !ONE_JOB.test(left))) return undefined;
  const at = [...said.matchAll(new RegExp(LEVEL_SAID, 'gi'))].map(([one]) => levelCalled(one));
  const [low, high] = [Math.min(...at), Math.max(...at)];
  if (low < 0) return undefined;
  const isDash = !/\/|,| (?:or|and|to) /i.test(said);
  // "Senior-staff" is one level; "mid-senior" is two.
  if (isDash && at[0] !== undefined && at[0] > levelCalled('mid')) return undefined;
  const isRange = isDash || / to /i.test(said);
  return {
    rest: left,
    levels: LEVELS.flatMap(([level], i) =>
      (isRange ? i >= low && i <= high : at.includes(i)) ? [level] : [],
    ),
  };
}

/** #1045: levels typed to be left out, and what goes with each: a principal is no less than senior. */
const RULED_OUT_LEVELS: readonly (readonly [RegExp, readonly JobLevel[]])[] = [
  [/\b(?:intern(?:ship)?s?)\b/i, ['intern']],
  [/\b(?:junior|jr|entry)\b/i, ['intern', 'junior']],
  [/\bmid(?:dle)?\b/i, ['mid']],
  [/\b(?:senior|sr)\b/i, ['senior', 'lead', 'principal', 'manager', 'director', 'executive']],
  [/\b(?:staff|lead)\b/i, ['lead', 'principal']],
  [/\bprincipal\b/i, ['principal']],
  [/\b(?:managers?|management)\b/i, ['manager', 'director', 'executive']],
];
const SAID_ITSELF: Partial<Record<JobLevel, RegExp>> = {
  intern: /\bintern/i,
  lead: /\b(?:staff|lead)\b/i,
  principal: /\bprincipal\b/i,
  manager: /\bmanage/i,
};
const NO_LEVEL = `(?:intern(?:ship)?s?|junior|jr\\.?|entry|mid(?:dle)?|senior|sr\\.?|staff|lead|principal|managers?|management)(?:[ -]level)?`;
const NO_LEVELS = `(?:not|no|non|except|excluding)[ -](?:an? |any |for )?${NO_LEVEL}(?:(?:, ?${NO_LEVEL}){0,2},? (?:or|and|nor) (?:not |no )?${NO_LEVEL}|, ?(?:not|no) ${NO_LEVEL}| ?/ ?${NO_LEVEL}){0,3}`;
/** At the end, or before a place or another filter: not "no lead generation". */
const LEVELS_OUT = new RegExp(
  `(?:,? (?:but )?|^)${NO_LEVELS}(?: (?:roles?|jobs?|positions?|ones))?(?=$|,| (?:in|near|remote|hybrid|on-?site|contract|(?:full|part)[- ]time)\\b)`,
  'i',
);
const LEVELS_OUT_FIRST = new RegExp(`^${NO_LEVELS} (?=\\S)`, 'i');
function levelsOut(
  line: string,
): { rest: string; levels: JobLevel[]; named: JobLevel[] } | undefined {
  const first = LEVELS_OUT_FIRST.exec(line)?.[0];
  const said =
    first && ONE_JOB.test(line.slice(first.length).replace(AROUND_JOB, ''))
      ? first
      : LEVELS_OUT.exec(line)?.[0];
  if (!said) return undefined;
  const rest = spaced(line.replace(said, ' ')).replace(/^[ ,]+/, '');
  const levels = RULED_OUT_LEVELS.flatMap(([word, out]) => (word.test(said) ? out : []));
  const named = levels.filter((level) => SAID_ITSELF[level]?.test(said));
  return { rest, levels: withoutLevelsOf([...new Set(levels)], named, rest), named };
}

/** Whether the words are one skill and no more. "Go" is one only before who writes it. */
function isSkill(words: string): boolean {
  // "With go": the joining word is the line's, not the skill's.
  if (/^(?:with|in|using|and|of|for|on|or)\b|\b(?:with|in|using|and|of|for|on|or)$/i.test(words))
    return false;
  const asked = askedSkills(`${words} developer`);
  return asked?.skills.length === 1 && asked.rest.trim().toLowerCase() === 'developer';
}

/**
 * The names to search a skill by. These are read as skills only before "developer", so the name that
 * is one anywhere is used; a title says "Spark" as well, which no spelling reads for "Apache Spark".
 */
const NAMES: Readonly<Record<string, readonly string[]>> = {
  go: ['golang'],
  node: ['nodejs'],
  rails: ['rails', 'ruby on rails'],
  spark: ['spark', 'apache spark'],
};
const namesOf = (skill: string): readonly string[] => NAMES[skill.toLowerCase()] ?? [skill];

/**
 * #1044: the lines to choose from in "react or angular developer", "cloud engineer aws, azure or
 * gcp": one for each skill, with the other words. Undefined unless all of them are skills we know:
 * "Google or Amazon" is searched as typed.
 */
function eitherSkill(typed: string): { queries: string[]; isSenior: boolean } | undefined {
  // Said once at the start, it is meant for each, as in `eitherJob`.
  const line = isOfPeople(typed) ? typed : typed.replace(/^(?:senior|sr\.?) /i, '');
  const [before = '', after = '', ...more] = line.split(/,? or /i);
  if (!before || !after || more.length > 0) return undefined;
  const right = after.split(' ');
  // "Power BI", "Ruby on Rails": the longest first.
  const lengths = [3, 2, 1];
  const long = lengths.find((n) => n <= right.length && isSkill(right.slice(0, n).join(' ')));
  if (!long) return undefined;
  const skills = [right.slice(0, long).join(' ')];
  // Only a comma makes a skill before it one more to choose: "python aws or gcp" asks for Python.
  const parts = before.split(',').map((part) => part.split(/\s+/).filter(Boolean));
  for (;;) {
    const part = parts.at(-1) ?? [];
    const n = lengths.find((n) => n <= part.length && isSkill(part.slice(-n).join(' ')));
    if (!n) break;
    skills.unshift(part.splice(-n).join(' '));
    if (part.length > 0) break;
    parts.pop();
    // "Backend, java or python engineer": the first is one to choose as well, and no skill.
    const isChoice = (parts.at(-1) ?? []).length > 0 && right.length > long;
    if (isChoice && !lengths.some((n) => isSkill((parts.at(-1) ?? []).slice(-n).join(' '))))
      return undefined;
  }
  if (skills.length < 2 || skills.length > 5) return undefined;
  return {
    queries: skills
      .flatMap(namesOf)
      .map((skill) => [...parts.flat(), skill, ...right.slice(long)].join(' ')),
    isSenior: line !== typed,
  };
}

/** #916: what is left of "remote jobs" or "jobs that offer visa sponsorship": no kind of work. */
const NO_WORK = new Set(
  'new newest latest recent recently newly posted added listed job jobs career careers role roles position positions opening openings vacancy vacancies work company companies employer employers any all that which who offer offers sponsor sponsors sponsoring and with a the in'.split(
    ' ',
  ),
);
/** #997: every job here is one, so it names no work either. In India "IT jobs" says the same. */
const TECH_JOBS =
  /^(?:tech|technology)(?: company)? (?:jobs?|roles?|positions?|careers?|openings?|vacancies)$/i;
const IT_JOBS =
  /^(?:it|information technology) (?:jobs?|roles?|positions?|careers?|openings?|vacancies)$/i;
export const isAnyTechJob = (line: string, home: readonly string[]): boolean =>
  TECH_JOBS.test(line) || (home[0] === 'IN' && IT_JOBS.test(line));
/** How a wish starts when it is said, not searched: "I'm looking for a …". */
export const SAID =
  /^(?:(?:i|i['’]m|i am|we|please) )?(?:want|need|looking for|searching for|search for|find(?: me)?|show me|get me)(?: (?:an?|some|any))? (?!for\b)(?=\S+ \S)/i;
/** Not "no H1B visa sponsorship", nor the work of a "Visa Sponsorship Manager". */
const SPONSORS =
  /(?<!\b(?:no|not|non|without|don['’]?t|doesn['’]?t)[ -](?:(?:with|offer(?:s|ing)?|need(?:s|ing)?|requir(?:es?|ing))(?: for)? )?(?:h-?1b )?)(?:\b(?:with|offer(?:s|ing)?|need(?:s|ing)?|requir(?:es?|ing)) )?\b(?:h-?1b(?: visa)?(?: sponsor(?:ship|s)?| transfers?)?|visa sponsor(?:ship|s)?)\b(?: (?:required|needed|available|provided|offered)\b)?(?! (?:is )?(?:not|(?:un)?available|required|needed|provided|offered)\b)(?! (?:(?:visa|sponsor\w*) ){0,2}(?:visa|sponsor\w*|managers?|specialists?|analysts?|coordinators?|paralegals?|attorneys?|lawyers?)\b)/i;
/**
 * #927: "companies that sponsor visas", "who sponsor", "offering sponsorship", "engineer sponsorship".
 * "Sponsorship" alone may be the work: "corporate sponsorship", "sponsorship manager".
 */
const SPONSORS_SAID = new RegExp(
  [
    // Not "don't need sponsorship", "no visa sponsorship required".
    String.raw`(?<!\b(?:no|not|non|without|don['’]?t|doesn['’]?t|won['’]?t|cannot|can['’]?t|never)[ -](?:(?:visa|h-?1b|work|employer|need|offer\w*|requir\w*|provid\w*) ){0,2})\b(?:`,
    '(?:(?:(?:at|from|for|by) )?(?:companies|company|employers?) )?(?:(?:that|who|which|can|will|do|does|may) ){0,3}(?:',
    'sponsor(?:s|ing)? (?:for )?(?:(?:work|us|my|an?) )?(?:h-?1bs?(?: visas?)?|visas?)',
    String.raw`|(?<=\b(?:that|who|which|will|can) (?:(?:can|will|do|does|may) )?)sponsors?(?=$|,| (?:in|near|remote|hybrid|on-?site|full|part|contract|entry|junior|mid|senior)\b)`,
    '|(?:with|offers?|offering|provides?|providing|needs?|needing|requires?|requiring) (?:(?:employer|work|visa|h-?1b) )?sponsorship(?: (?:required|needed|available|provided|offered|included))?',
    ')|(?:(?:employer|work|visa|h-?1b) )?sponsorship (?:required|needed|available|provided|offered)',
    String.raw`|(?<=\b(?:engineer|developer|programmer|analyst|scientist|designer|architect|administrator|tester|job|role)s? )sponsorship`,
    String.raw`)\b(?! (?:is )?(?:not|unavailable)\b)(?! (?:managers?|sales|specialists?|coordinators?|directors?|teams?|programs?|partnerships?|marketing|experience|background|skills|deals|packages|events|strategy|research)\b)`,
  ].join(''),
  'i',
);
/** "Does not sponsor H1B", "unable to offer sponsorship", "sponsorship isn't required". */
const NEGATIVE =
  "(?:not|never|cannot|unable to|unwilling to|refus(?:es?|ing) to|no longer|(?:do|does|wo|ca|is|are)n['’]?t)";
const SPONSORS_NOT = new RegExp(
  String.raw`\b(?:no|without|${NEGATIVE}) (?:(?:able|willing|going|planning|open|usually|always|currently|to|be|offer(?:s|ing)?|provid(?:es?|ing)|need(?:s|ing)?|requir(?:es?|ing)|any|future|current|for|employer|work) ){0,4}(?:sponsor|visa|h-?1b)|\bsponsorship (?:is )?(?:${NEGATIVE}|unavailable|unnecessary|unneeded)\b`,
  'i',
);
/** The most words of a place: "in Salt Lake City, UT, United States". */
const PLACE_WORDS = 6;
const COUNTRY_WORDS = 3;
const STATE_WORDS = 3;
/** What people type for a city. "LA" is Louisiana's code too, but not in what a person types. */
const SHORT: Readonly<Record<string, string>> = { sf: 'San Francisco', la: 'Los Angeles' };
/** States' codes that are also words of the work: "in OR" (operating room), "in HR", "in ML". */
const WORK_CODES = new Set(['OR', 'AR', 'HR', 'ML', 'AP', 'TS']);
const IN = /^(?:in|near|around)$/i;

const SIGNS = new Set(' ,;|–-');

/** One space between words, and no sign left at either end. */
function spaced(text: string): string {
  const line = text
    .split(/\s/)
    .filter((word) => word !== '')
    .join(' ');
  let from = 0;
  let to = line.length;
  while (from < to && SIGNS.has(line[from] as string)) from++;
  while (to > from && SIGNS.has(line[to - 1] as string)) to--;
  return line.slice(from, to);
}

interface Named {
  country: string;
  name: string;
  /** The region it is, or lies in; a country has none. */
  region?: string;
  /** It is that region itself: a state, not a city in one. */
  whole?: true;
}

interface NamedAs extends Named {
  /** Its state or country stands after it ("Austin TX"). */
  sure: boolean;
  /** As the search takes it. */
  asked: string[];
}

/** Every place the country packs name, by each way it is written. A city comes before a state. */
const PLACES = new Map<string, Named[]>();
for (const pack of COUNTRY_PACKS) {
  const { country } = pack;
  const add = (written: string, place: Named) => {
    const key = placeKey(written);
    const known = PLACES.get(key) ?? [];
    if (key !== '') PLACES.set(key, [...known, place]);
  };
  for (const [name = '', region = '', ...aliases] of cityRows(pack)) {
    for (const written of [name, ...aliases]) add(written, { country, name, region });
  }
  for (const { name, region = '' } of pack.areas) add(name, { country, name, region });
  for (const { id, name, aliases = [] } of pack.regions) {
    for (const written of [name, ...aliases])
      add(written, { country, name, region: id, whole: true });
  }
  for (const written of new Set([...pack.names, country])) {
    add(written, { country, name: pack.names[0] ?? country });
  }
}

/** The country some words are the name of. */
const countryCalled = (words: string) =>
  PLACES.get(placeKey(words))?.find(({ region }) => region === undefined)?.country;

/** One country's places among these: the person's own when several have the name. */
function ofOneCountry(places: Named[], home: readonly string[]): Named[] {
  const near = places.filter(({ country }) => home.includes(country));
  const kept = near.length > 0 ? near : places;
  return kept.every(({ country }) => country === kept[0]?.country) ? kept : [];
}

/** A whole state, or a city of the same name as one: "New York". */
const isStateName = ({ name, whole }: Named): boolean =>
  whole === true || (PLACES.get(placeKey(name)) ?? []).some((place) => place.whole);

/** The place some words name, with its state or country after it or not. */
function placeNamed(said: string, home: readonly string[]): NamedAs | undefined {
  const words = said.split(' ');
  // "Salem, IN" is Indiana's to a person in the US, not India's.
  const isState = home.some((country) => regionNamed(country, words.at(-1) ?? '') !== undefined);
  // "Austin, TX, United States": the country first.
  for (let n = Math.min(COUNTRY_WORDS, words.length - 1); n > (isState ? 1 : 0); n--) {
    const country = countryCalled(words.slice(-n).join(' '));
    const place = country && placeNamed(spaced(words.slice(0, -n).join(' ')), [country]);
    if (place && place.country === country && place.region !== undefined) {
      return { ...place, sure: true };
    }
  }
  const [first] = ofOneCountry(PLACES.get(placeKey(said)) ?? [], home);
  if (first) {
    // "Bangalore" is "Bengaluru" in some jobs: either will do. But "Washington" is a state besides
    // "Washington DC", which the search reads as the city.
    const isAlsoState = isStateName(first);
    const asked = first.whole || isAlsoState ? [said] : [...new Set([said, first.name])];
    return { ...first, sure: false, asked };
  }
  // Its state after it, in full or as a code: "Charlotte, North Carolina".
  for (let n = Math.min(STATE_WORDS, words.length - 1); n > 0; n--) {
    const state = words.slice(-n).join(' ');
    const city = spaced(words.slice(0, -n).join(' '));
    const cities = (PLACES.get(placeKey(city)) ?? []).filter(
      ({ country, region, whole }) =>
        !whole && region !== undefined && regionNamed(country, state) === region,
    );
    const [one] = ofOneCountry(cities, home);
    if (!one) continue;
    const asked = [...new Set([city, one.name])].map((name) =>
      one.country === 'US' ? `${name}, ${one.region}` : name,
    );
    return { ...one, sure: true, asked };
  }
  return undefined;
}

/** #928: regions of the United States, by the states in them: a
 * state whose code is a word too ("in USA", "Austin or Dallas") by its name. */
const REGIONS: readonly (readonly [RegExp, string, string, string?])[] = [
  [/^new england$/i, 'New England', 'CT Maine MA NH RI VT'],
  [
    /^(?:us )?east(?:ern)? coast$/i,
    'East Coast',
    'Maine NH VT MA RI CT NY NJ PA DE MD DC VA NC SC GA FL',
  ],
  [/^(?:us )?west(?:ern)? coast$/i, 'West Coast', 'CA Oregon WA'],
  [/^(?:us )?mid-?west$/i, 'Midwest', 'IL Indiana IA KS MI MN MO NE ND OH SD WI'],
  [/^(?:pacific northwest|pnw)$/i, 'Pacific Northwest', 'WA Oregon'],
  [/^dmv(?: area)?$/i, 'DMV', 'DC MD VA'],
  [/^tri[- ]?state(?: area)?$/i, 'Tri-State Area', 'NY NJ CT'],
  [
    /^(?:dfw|dallas[-/ ]?(?:fort|ft\.?) ?worth)(?: (?:area|metroplex))?$/i,
    'Dallas-Fort Worth',
    'Dallas|near Dallas|Fort Worth|near Fort Worth',
  ],
  // #953
  [
    /^(?:(?:new )?delhi ?[-/]? ?ncr|ncr[- ]delhi|(?:delhi )?national capital region)$/i,
    'Delhi NCR',
    'Delhi|New Delhi|Gurugram|Gurgaon|Noida|Greater Noida|Ghaziabad|Faridabad',
    'IN',
  ],
];

function regionOf(typed: string, home: readonly string[]): NamedAs | undefined {
  // "Midwest USA", "New England, United States".
  const [, area = typed, after] = /^(.*?),? (us|usa|united states|india)$/i.exec(typed) ?? [];
  // Of the country typed after it, if one is: "East Coast India" is not the US's.
  const of = after && (/^india$/i.test(after) ? 'IN' : 'US');
  // "NCR" alone is an employer, but to a person in India.
  const isNcr = /^ncr$/i.test(area) && (of ? of === 'IN' : home.includes('IN'));
  const said = isNcr ? 'Delhi NCR' : area;
  const [, name, states, country = 'US'] =
    REGIONS.find(([ways, , , its = 'US']) => ways.test(said) && (!of || of === its)) ?? [];
  if (!name || !states) return undefined;
  return {
    country,
    sure: true,
    name,
    region: '',
    // Some jobs give the region itself as their place: "Midwest", "DFW".
    asked: [...states.split(states.includes('|') ? '|' : ' '), name, said],
  };
}

/**
 * A place typed in short after "in": "WA" as a state's code is written, "LA" for the city. A code two
 * countries have ("TN") is the person's own country's.
 */
function shortPlace(said: string, home: readonly string[]): NamedAs | undefined {
  const city = Object.hasOwn(SHORT, said.toLowerCase()) ? SHORT[said.toLowerCase()] : undefined;
  if (city) return { country: 'US', sure: true, name: city, region: 'CA', asked: [city] };
  if (!/^[A-Z]{2}$/.test(said) || WORK_CODES.has(said)) return undefined;
  // "In IN" is India to a person there.
  if (home.includes(said)) return undefined;
  const states = COUNTRY_PACKS.flatMap(({ country }): Named[] => {
    const region = regionNamed(country, said);
    return region === undefined ? [] : [{ country, name: said, region, whole: true }];
  });
  const [state] = ofOneCountry(states, home);
  // Another country's codes are little known, and often short for the work: only the US's are read.
  if (!state || (state.country !== 'US' && !home.includes(state.country))) return undefined;
  return { ...state, sure: true, asked: [said] };
}

/**
 * Whether the words before a place name another one, or one we don't know: "Seattle or Austin",
 * "in London, Ontario", "in Paris, Texas". Half of what was asked for is not to be searched.
 */
function isUnread(rest: string, isIn: boolean, home: readonly string[]): boolean {
  const words = rest.split(' ');
  if (/^(?:or|and|&|\/)$/i.test(words.at(-1) ?? '')) return true;
  if (!isIn && words.some((word) => IN.test(word))) return true;
  return endingPlace(rest, home) !== undefined;
}

/** The place the words end in, and the words before it. */
function endingPlace(
  text: string,
  home: readonly string[],
): { rest: string; place: NamedAs } | undefined {
  const words = text.split(' ');
  // The longest first: "New York" before "York". A word at least stays.
  for (let n = Math.min(PLACE_WORDS, words.length - 1); n > 0; n--) {
    const said = spaced(words.slice(-n).join(' '));
    const before = words.slice(0, -n);
    // "Near Seattle" and "Greater Seattle" are the cities around it too.
    let around = /^greater$/i.test(before.at(-1) ?? '');
    if (around) before.pop();
    if (/^the$/i.test(before.at(-1) ?? '') && IN.test(before.at(-2) ?? '')) before.pop();
    const isIn = IN.test(before.at(-1) ?? '');
    around ||= isIn && !/^in$/i.test(before.at(-1) ?? '');
    const area = regionOf(said, home);
    if (area) {
      if (/^the$/i.test(before.at(-1) ?? '')) before.pop();
      if (isIn || /^on$/i.test(before.at(-1) ?? '')) before.pop();
      // Not "Bank of New England", nor "clerk at the DMV".
      if (/^(?:not|of|at)$/i.test(before.at(-1) ?? '')) return undefined;
      const rest = spaced(before.join(' '));
      return rest === '' || isUnread(rest, isIn, home) ? undefined : { rest, place: area };
    }
    const place =
      (isIn || /^sf$/i.test(said) ? shortPlace(said, home) : undefined) ?? placeNamed(said, home);
    if (!place) continue;
    if (isIn) {
      before.pop();
      if (/^not$/i.test(before.at(-1) ?? '')) return undefined;
    }
    // Without "in" it may be the end of a name: "Bank of America", "The Hartford", "Air India".
    else if (/^(?:of|at|the)$/i.test(before.at(-1) ?? '')) return undefined;
    else if (
      !place.sure &&
      !/^(?:uk|UK|usa|USA|US|[Uu]nited (?:[Ss]tates|[Kk]ingdom))$/.test(said)
    ) {
      if (place.region === undefined || !isCountryPlace(said)) return undefined;
    }
    const rest = spaced(before.join(' '));
    if (rest === '' || isUnread(rest, isIn, home)) return undefined;
    if (!around) return { rest, place };
    const near = place.asked.map((one) => `near ${one}`);
    // "Near DC" is the cities around it, which the code alone would not be.
    const isCode = place.whole === true && said.length === 2;
    return { rest, place: { ...place, asked: isCode ? near : [...place.asked, ...near] } };
  }
  return undefined;
}

/** The most places of one line: "in Boston, New York or Seattle". */
const MOST_PLACES = 4;
/**
 * #940: the place a line ends in, or the places: "New York or New Jersey". Each is one we know, all
 * of one country; a whole country is no part of a list.
 */
function endingPlaces(
  text: string,
  home: readonly string[],
  most = MOST_PLACES,
): { rest: string; place: NamedAs } | undefined {
  const one = endingPlace(text, home);
  // "Seattle/New York" is no York: the place read begins after the slash, and leaves some of it.
  const [, left = '', right = ''] = /^(.*[^\s/]) ?\/ ?([^/]+)$/.exec(text) ?? [];
  const isCut =
    one !== undefined &&
    one.rest.length > left.length + 1 &&
    endingPlace(`x ${right}`, home)?.rest === 'x' &&
    endingPlace(left, home)?.place.region !== undefined;
  if (isCut && most > 1) return placePair(text, home, most);
  if (one || most < 2) return one;
  return placePair(text, home, most);
}

/** Two places or more, at the end of the line. */
function placePair(
  text: string,
  home: readonly string[],
  most: number,
): { rest: string; place: NamedAs } | undefined {
  // At the last joining word: the "OR" of "Portland, OR or Seattle" is Oregon.
  const splits = [/^(.*[^\s,])(?:,? (?:or|and|&) | ?\/ ?)((?:(?! (?:or|and|&) |\/).)+)$/i];
  // "Boston, Denver, CO or Seattle": a comma alone joins only before the last. A state stays
  // with its city.
  if (most < MOST_PLACES) splits.push(/^(.*[^\s,]), ([^,]+, [^,]+)$/, /^(.*[^\s,]), ([^,]+)$/);
  for (const split of splits) {
    const [, left, right] = split.exec(text) ?? [];
    if (!left || !right) continue;
    const first = endingPlaces(left, home, most - 1);
    if (first?.place.region === undefined) continue;
    // "In NY or NJ", "near Boston or Seattle": said of the first, it is said of both.
    const lead = IN.test(right.split(' ')[0] ?? '')
      ? undefined
      : left.split(' ').findLast((word) => IN.test(word));
    const last = endingPlace(['x', lead, right].filter(Boolean).join(' '), home);
    if (last?.rest !== 'x' || last.place.region === undefined) continue;
    if (last.place.country !== first.place.country) continue;
    // "Charleston, WV": a state after a comma is its city's, though we don't know the city there.
    const isComma = split !== splits[0];
    if (isComma && last.place.whole && !isStateName(first.place)) return undefined;
    return {
      rest: first.rest,
      place: {
        country: first.place.country,
        sure: true,
        name: `${first.place.name} or ${last.place.name}`,
        region: '',
        ...(isStateName(first.place) && isStateName(last.place) ? { whole: true as const } : {}),
        asked: [...new Set([...first.place.asked, ...last.place.asked])],
      },
    };
  }
  return undefined;
}

/** Read at the start without "in", before a job: not "IT", "QA", "ML" or "PR", the work itself. */
const LEAD_CODE = /^(?:ny|nj|ca|tx|wa|fl|il|va|nc|mi|oh|dc|ma|az|ga|la|sf|us)$/i;
/** More of them at the end of a line, after a job; and those that need an "in": a TN is a visa too. */
const LAST_CODE = /^(?:md|pa|mn|ut|ct|wi|mo|sc|ky|nv|nm|nh|ri|ks|ia|vt|wv|wy)$/i;
const CODE_IN = /^(?:co|tn|al|ak|mt|ne|nd|sd)$/i;
/** Such codes as they are written: "ny or nj" as "NY or NJ"; undefined for a text with none. */
function inCodes(
  text: string,
  home: readonly string[],
  isCode = (one: string) => LEAD_CODE.test(one),
): string | undefined {
  // Elsewhere they are other words: "CA jobs" in India are an accountant's.
  if (!home.includes('US')) return undefined;
  const parts = text.split(/( (?:or|and|&) | ?\/ ?|, )/i);
  if (!parts.some(isCode)) return undefined;
  return parts.map((one) => (isCode(one) ? one.toUpperCase() : one)).join('');
}
/** A country by its name, not a code: "India". */
const isCountry = (text: string) => text.length > 3 && countryCalled(text) !== undefined;
/** Universities, which hire too: "Georgia Tech jobs". */
const IS_SCHOOL =
  /^(?:arkansas|georgia|louisiana|michigan|montana|tennessee|texas|virginia|west virginia) tech\b/i;
/** Places that are a field of work too: "mobile developer" is not in Alabama. */
export const IS_FIELD = new RegExp(`^(?:(?:${FIELD})(?: |$))+$`, 'i');
/** What may follow a place at the start: "staff software engineer intern", "tech jobs". */
const JOBS = '(?:jobs?|roles?|positions?|openings?|vacanc(?:y|ies)|careers?)';
const JUST_JOBS = new RegExp(
  `^(?:(?:tech|technology|engineering|developer|${FIELD}) )*(?:${JOBS}|internships?)$`,
  'i',
);
/** #1053: no more than who does it: "Seattle engineer", "London senior developer". */
const JUST_WHO = new RegExp(`^(?:${WHO})s?$`, 'i');
/** Codes that say more than a state before one: numerical control, a distribution center, veterans. */
const OTHER_CODE = /^(?:nc|dc|va)$/i;
const AROUND_JOB = new RegExp(
  `^(?:${LEVEL} )+|(?: (?:interns?|internships?|co-?ops?|(?:level )?(?:[1-5]|i{1,3}|iv|v)))?(?: ${JOBS})?$`,
  'gi',
);
/** #1116: languages, tools and kinds of work that a place may stand before as well: "Dallas .NET developer". */
const TOOL =
  '(?:asp)?\\.net(?: core)?|c#|c\\+\\+|php|ruby(?: on rails)?|rails|rust|scala|kotlin|swift|flutter|react native|node(?:[ .]?js)?|next(?:[ .]?js)?|vue(?:[ .]?js)?|angular|typescript|django|laravel|spring boot|sql|etl|tableau|power bi|snowflake|databricks|kafka|spark|hadoop|airflow|docker|kubernetes|terraform|ansible|linux|gen ?ai|ai ?/ ?ml|llm|iam|unity|gpu|kernel|compiler|hpc';
/** Not alone: a "build" or "sales" what. */
const KIND = 'applied|founding|forward[ -]deployed|sales|release|build|performance';
const TOOL_JOB = new RegExp(
  `^(?:(?:(?:${TOOL}|${KIND}|${FIELD}) )+(?:${WHO})s?|sdets?|(?:director|head) of engineering)$`,
  'i',
);
const TOOL_ALONE = new RegExp(`^(?:${TOOL}|${FIELD})(?: (?:${TOOL}|${FIELD}))*$`, 'i');
const TOOL_JOBS = new RegExp(`^(?:(?:${TOOL}|${FIELD}) )+${JOBS}$`, 'i');
/** "DC build technician" is a data center's, and "GA release manager" general availability's. */
const isOtherWork = (code: string, plain: string): boolean =>
  (OTHER_CODE.test(code) && /\b(?:build|release|performance|technicians?)\b/i.test(plain)) ||
  (/^ga$/i.test(code) && /\brelease\b/i.test(plain));
/** "React or Angular developer", ".NET / C# jobs". */
function isToolJob(plain: string, rest: string): boolean {
  if (TOOL_JOB.test(plain) || TOOL_JOBS.test(rest)) return true;
  const parts = plain.split(/ or | \/ /i);
  const last = parts.pop() ?? '';
  if (parts.length === 0 || parts.length > 4) return false;
  const isJob = (part: string) => oneJob(part) !== undefined || TOOL_JOB.test(part);
  return (
    (isJob(last) || TOOL_JOBS.test(rest.split(/ or | \/ /i).at(-1) ?? '')) &&
    parts.every((part) => isJob(part) || TOOL_ALONE.test(part))
  );
}
/**
 * #950: the place a line starts with, or the places: "Seattle software engineer", "NYC jobs". What
 * follows is a job we know, or no more than "jobs": "Boston Scientific software engineer" names an
 * employer.
 */
function leadingPlace(
  text: string,
  home: readonly string[],
): { rest: string; place: NamedAs } | undefined {
  const levels = new RegExp(`^(?:${LEVEL} )+`, 'i').exec(text)?.[0] ?? '';
  if (IS_SCHOOL.test(text)) return undefined;
  const words = text.slice(levels.length).replace(/^in /i, '').split(' ');
  // The longest first: "New York City" before "New York".
  for (let n = Math.min(2 * PLACE_WORDS, words.length - 1); n > 0; n--) {
    const typed = spaced(words.slice(0, n).join(' '));
    const codes = inCodes(typed, home);
    const rest = `${levels}${words.slice(n).join(' ')}`;
    const job = eitherLevel(rest)?.rest ?? rest;
    const plain = job.replace(AROUND_JOB, '');
    const isJob =
      oneJob(plain) !== undefined ||
      (isToolJob(plain, rest) && !isOtherWork(typed, plain)) ||
      (JUST_WHO.test(plain) && !OTHER_CODE.test(typed)) ||
      eitherJob(job) !== undefined;
    // "Seattle jobs", "senior Seattle jobs", "Seattle senior jobs".
    const isJobs =
      /^(?:(?:senior|sr\.?) )?$/i.test(levels) &&
      JUST_JOBS.test(rest.replace(/^(?:senior|sr\.?) /i, '')) &&
      !IS_SCHOOL.test(text.slice(levels.length));
    if (!isJob && !isJobs) continue;
    if (IS_FIELD.test(typed)) continue;
    const at = codes ?? (isCountry(typed) ? typed : undefined);
    const place = endingPlaces(at ? `x in ${at}` : `x ${typed}`, home);
    if (place?.rest === 'x') return { rest, place: place.place };
  }
  return undefined;
}

/** Words of the work beside `FIELD` and `WHO`, one by one. */
const WORK_WORD = new RegExp(
  `^(?:${LEVEL}|${JOBS}|${FIELD}|(?:${WHO}|intern|lead|owner|master|writer|hacker|recruiter|accountant|operator|coach|dba|sre|swe|sde)s?|(?:swe|sde|sdet|sre|mle)[1-3]|aiml|front|back|full|end|stack|help|desk|machine|learning|cyber|site|reliability|engineering|development|science|design|testing|administration|management|intelligence|artificial|generative|gen|llm|nlp|mlops|devsecops|finops|scrum|agile|big|bi|power|etl|sql|sap|erp|crm|node|vue|angular|typescript|kubernetes|terraform|linux|windows|desktop|computer|vision|deep|robotics|blockchain|penetration|information|assurance|quality|integration|principal|associate|of|and|&)$`,
  'i',
);
const WHO_OR_JOBS = new RegExp(`^(?:${JOBS}|(?:${WHO}|intern)s?|${LEVEL})$`, 'i');
/** Those that alone may be an employer's: "Georgia Power". One of the others has to be there. */
const VAGUE_WORD =
  /^(?:power|big|deep|of|and|&|quality|intelligence|information|integration|artificial|generative|vision|computer|windows|desktop|site|front|back|full|end|stack|help|desk|associates?|principal|lead|learning|machine|master|development|management|design)$/i;
/**
 * Wherever they are said, unless they are the work: "sponsorship program manager", "contract
 * management", "data contract".
 */
const FILTERS =
  /(?:^| )(?:(?:(?:with (?:h-?1b )?(?:visa )?|h-?1b (?:visa )?|visa )sponsorship|(?<!\b(?:program|project|product|business|research|analytics|design) )sponsorship(?=$)|h-?1b(?: visa)?)(?! (?:visa|sponsor\w*|managers?|specialists?|analysts?|coordinators?|paralegals?|attorneys?|lawyers?)\b)|(?:full|part)[- ]time|(?<!\b(?:smart|government|data|general) )contract(?=$))(?= |$)/gi;
/**
 * #954: "Seattle data science" as "data science in Seattle", for the second try: any words of the
 * work after the place, not only a job we know. "Boston Scientific" stays an employer.
 */
export function placeLast(typed: string, home: readonly string[]): string | undefined {
  // #1122: other filters go last: "Seattle H1B data engineering".
  const filters = (typed.match(FILTERS) ?? []).map((said) => ` ${said.trim()}`).join('');
  const without = typed.replace(FILTERS, ' \n');
  // "Portland full time or part time data science": either, and not Oregon.
  if (/\n ?(?:(?:or|and|to)\b|[&/])/i.test(without)) return undefined;
  const line = spaced(without.replaceAll('\n', ''));
  if (IS_SCHOOL.test(line)) return undefined;
  // "Remote Seattle data science": what is said before the place stays before the work.
  const [first] =
    /^(?:(?:remote|hybrid|on-?site|contract|entry[- ]level|(?:full|part)[- ]time|junior|jr\.?|mid[- ]level|senior|sr\.?) ){0,3}/i.exec(
      line,
    ) ?? [''];
  const [, near = 'in', placed = ''] =
    /^(?:(in|near|around) )?(.*)$/i.exec(line.slice(first.length)) ?? [];
  const words = placed.split(' ');
  for (let n = Math.min(PLACE_WORDS, words.length - 1); n > 0; n--) {
    const said = spaced(words.slice(0, n).join(' '));
    // The filters are read after the work as well: "Seattle data science remote".
    const work = words.slice(n).filter((word) => !/^(?:remote|hybrid|on-?site)$/i.test(word));
    if (work.length === 0 || IS_FIELD.test(said)) continue;
    if (!work.every((word) => WORK_WORD.test(word))) continue;
    // "Data science full time and part time": both, not the last.
    if (filters && [work[0], work.at(-1)].some((word) => /^(?:and|&)$/i.test(word ?? ''))) continue;
    // Two such words are the work again: "machine learning", "help desk". Not "Power jobs".
    const named = work.filter((word) => !WHO_OR_JOBS.test(word));
    if (named.length === 1 && VAGUE_WORD.test(named[0] ?? '')) continue;
    if (placeAlone(said, home))
      return `${first}${words.slice(n).join(' ')} ${near} ${(inCodes(said, home) ?? said).replace(/ or$/i, ' OR')}${filters}`;
  }
  return undefined;
}

const CITY_AND_STATE = /^(?:new york(?: city)?|nyc|washington,? d\.?c\.?)$/i;
/** What may stand after the places: "Seattle Bellevue remote". */
const AFTER_PLACES =
  /(?: (?:remote|hybrid|on-?site|(?:full|part)[- ]time|contract|h-?1b|visa sponsorship)){0,6}$/i;
/**
 * #1129: two places side by side, for the second try: "software engineer Seattle Bellevue" as
 * "Seattle or Bellevue". "Washington DC" is one.
 */
export function eitherPlace(typed: string, home: readonly string[]): string | undefined {
  // "Seattle / Austin", "Portland or Boston": read as they are.
  if (readWish(typed, home).understood?.place) return undefined;
  const [after] = AFTER_PLACES.exec(typed) ?? [''];
  const line = typed.slice(0, typed.length - after.length);
  const [, job = '', near = 'in', said] =
    /^(.*?)(?: (in|near|around))?((?: (?:[a-z]{2}|nyc)){2,4})$/i.exec(line) ?? [];
  const codes = said?.trim().split(' ') ?? [];
  const isCode = (code: string) =>
    /^nyc$/i.test(code) || (!/^us$/i.test(code) && LEAD_CODE.test(code)) || LAST_CODE.test(code);
  if (codes.length > 0 && codes.every(isCode)) {
    // "SF CA" is one place, and so is what ends in "Boston MA".
    const isOne =
      /^(?:(?:sf|la) ca|nyc ny)\b/i.test(codes.join(' ')) ||
      new Set(codes.map((code) => code.toLowerCase())).size < codes.length ||
      // The first of more codes: "ny, nj ct".
      job === '' ||
      /[,/&]$/.test(job) ||
      isCode(job.split(' ').at(-1) ?? '') ||
      / (?:or|and)$/i.test(job) ||
      endingPlace(job, home)?.place.region !== undefined;
    return isOne ? undefined : `${job} ${near} ${codes.join(' or ')}${after}`;
  }
  const words = line.replace(/([a-z])-(?=[a-z]+$)/i, '$1 ').split(' ');
  for (let n = Math.min(PLACE_WORDS, words.length - 2); n > 0; n--) {
    const right = words.slice(-n).join(' ');
    const left = words.slice(0, -n).join(' ');
    if (/^[/&]|[/&]$/.test(right) || /[/&]$/.test(left)) continue;
    const last = endingPlace(`x in ${right}`, home);
    const first = last?.rest === 'x' ? endingPlace(left, home) : undefined;
    if (!first?.rest || !first.place.region || !last?.place.region) continue;
    if (first.place.country !== last.place.country) continue;
    // "Navi Mumbai Pune", with no work: not "Navi" in Mumbai.
    if (placeAlone(left, home)) return undefined;
    const [, near = 'in', one = ''] =
      /^(?:(in|near|around) )?(.*)$/i.exec(spaced(left.slice(first.rest.length))) ?? [];
    // "Kansas City Missouri" is one.
    if (endingPlace(`x in ${one} ${right}`, home)?.rest === 'x') return undefined;
    // So is a city we don't know in the state after it, "Lexington MA", or one after its state,
    // "Washington Seattle". New York and Washington DC are both.
    const isMixed = Boolean(first.place.whole) !== Boolean(last.place.whole);
    if (isMixed && ![one, right].some((name) => CITY_AND_STATE.test(name))) return undefined;
    if (/^la$/i.test(right) && first.place.region !== 'CA') return undefined;
    if (
      (/^new york$/i.test(one) && last.place.region === 'NY') ||
      (/^washington$/i.test(one) && last.place.region === 'WA')
    )
      return undefined;
    return `${first.rest} ${near} ${one} or ${right}${after}`;
  }
  return undefined;
}

/**
 * #952: a line that is only a place, or places: "Bangalore", "New York". Not "mobile", which is work,
 * nor "it", which is Italy's code too.
 */
function placeAlone(
  text: string,
  home: readonly string[],
): { rest: string; place: NamedAs } | undefined {
  // The VA and the DMV are employers as well.
  if (IS_FIELD.test(text) || /^(?:va|dmv)$/i.test(text)) return undefined;
  const codes = inCodes(text, home);
  const at = endingPlaces(codes || isCountry(text) ? `x in ${codes ?? text}` : `x ${text}`, home);
  return at?.rest === 'x' ? { rest: '', place: at.place } : undefined;
}

const ENDS_IN_CODES =
  /^(.*?) (?:(in|near|around) )?((?:[a-z]{2}|nyc)(?:(?: or | and | ?\/ ?|, )(?:[a-z]{2}|nyc)){0,3})$/i;
/**
 * #959: a line that ends in states' codes, as they are written: "in ny", and after a job we know
 * "software engineer ny or nj" too. Not "join us", which is no country.
 */
function codesLast(line: string, home: readonly string[]): string {
  const [, before = '', near, typed = ''] = ENDS_IN_CODES.exec(line) ?? [];
  // "SF, CA" and "NYC, US" are one place, not two to choose from.
  const last = typed
    .replace(/, us$/i, '')
    .replace(/\b(nyc), ny\b/gi, '$1')
    .replace(/\b(sf|la), ca\b/gi, '$1');
  // The country is read for a person anywhere; the states' codes are other words elsewhere.
  const parts = last.split(/ or | and | ?\/ ?|, /i);
  const isClear = (one: string) =>
    (LEAD_CODE.test(one) && (parts.length === 1 || !/^us$/i.test(one))) ||
    LAST_CODE.test(one) ||
    /^nyc$/i.test(one);
  // "GA or TN": beside a clear one each is a state. "CA or QA" is not two of them.
  const isAny = near !== undefined || parts.some(isClear);
  const isCode = (one: string) => isClear(one) || (isAny && CODE_IN.test(one));
  if (!parts.every(isCode)) return line;
  const codes = /^us$/i.test(last) ? 'US' : inCodes(last, home, isCode);
  if (!codes) return line;
  const isJob =
    ONE_JOB.test(before.replace(AROUND_JOB, '')) ||
    before.split(' ').every((word) => WORK_WORD.test(word));
  // "In NY, NJ": either.
  return near || isJob ? `${before} ${near ?? 'in'} ${codes.replaceAll(', ', ' or ')}` : line;
}

/** A job and its place, and its level after them: "software engineer Seattle senior jobs". */
const LEVEL_LAST = new RegExp(
  `^(?!(?:senior|sr\\.?|staff|principal|lead) )(.*?[^ ,]),? (?:((?:senior|sr\\.?)(?: staff)?)|(staff|principal))(?: ${JOBS})?$`,
  'i',
);
const SAYS_WHO = new RegExp(`\\b(?:${WHO})s?\\b`, 'i');
/** Not "job" or "careers": "job developer" and "careers consultant" are titles. */
const JOBS_FIRST = /^(jobs|roles|positions|openings|vacancies),? (?:(senior|sr\.?)(?: |$))?(.*)$/i;
/**
 * #1124: "jobs senior", "jobs senior Seattle" as "senior jobs" there, and "jobs data analyst" as
 * the job alone.
 */
function jobsFirst(line: string, home: readonly string[]): string {
  const [, jobs, level, after = ''] = JOBS_FIRST.exec(line) ?? [];
  // "Jobs at Databricks data engineer" keeps the employer's "at" after a word.
  if (!jobs || /^(?:at|with|for|of|from|by) /i.test(after)) return line;
  const isPlace = () => endingPlaces(codesLast(`jobs ${after}`, home), home)?.rest === 'jobs';
  if (level && (!after || isPlace())) return spaced(`${level} ${jobs} ${after}`);
  const job = endingPlaces(codesLast(after, home), home)?.rest ?? after;
  // #1125: "jobs IT in Pune" as "IT jobs" there, which may be any job.
  if (/^(?:it|information technology|tech|technology)$/i.test(job) && after.startsWith(job))
    return spaced(`${level ?? ''} ${job} ${jobs}${after.slice(job.length)}`);
  const isJob =
    SAYS_WHO.test(job) ||
    eitherJob(job) !== undefined ||
    job.split(' ').every((word) => WORK_WORD.test(word));
  return isJob ? spaced(`${level ?? ''} ${after}`) : line;
}
/** "Senior" after a place is a level; "help desk Seattle staff" is the staff. */
function levelFirst(line: string, home: readonly string[]): string {
  const [, said = '', senior, other] = LEVEL_LAST.exec(line) ?? [];
  const at = said && (endingPlaces(codesLast(said, home), home) ?? leadingPlace(said, home));
  if (!at || !(senior || SAYS_WHO.test(at.rest))) return line;
  return `${senior ?? other} ${said}`;
}
/**
 * The search a typed line asks for; the line as it is when it holds nothing but such words. `home`:
 * the person's own countries.
 */
export function readWish(
  typed: string,
  home: readonly string[],
  readsPay = true,
): {
  call: Pick<
    SearchCall,
    | 'query'
    | 'queries'
    | 'titles'
    | 'country'
    | 'place'
    | 'level'
    | 'notLevel'
    | 'notLevelNamed'
    | 'remote'
    | 'workplace'
    | 'employmentType'
    | 'sponsor'
    | 'minPay'
    | 'ignoreSaved'
  >;
  understood?: Understood;
} {
  const understood: Understood = {};
  // "Software Engineer (Remote, US)": the search reads no brackets either.
  let rest = spaced(typed.replace(/[()[\]]/g, ' '))
    .replace(SAID, '')
    .replace(NEAR_ME, (said, _at, line: string) =>
      // "Near ME" is Maine, unless the whole line is in capitals.
      /(?:ME|US)$/.test(said) && /\p{Ll}/u.test(line) ? said : '',
    )
    // #953: all of it. Said first too: "pan India software engineer".
    .replace(/^(.*?),? ?\b(?:(?:in|from|at|for) )?(?:pan|across)[- ]india\b(.*)$/i, '$1$2 in India')
    .replace(/\b(?:blr|hyd)\b/gi, (said) =>
      home.includes('IN') ? (/^blr$/i.test(said) ? 'Bangalore' : 'Hyderabad') : said,
    )
    .replace(/\b(?:usa?|united states)[- ]only\b/i, 'USA')
    .replace(HURRY_END, '')
    .replace(HURRY_START, '');
  rest = withoutNew(rest).replace(
    /\b(senior|staff|principal|lead)[ -]level\b(?! (?:design|artist|build))/i,
    '$1',
  );
  const pay = readsPay ? askedPay(rest, home[0]) : undefined;
  if (pay) rest = spaced(pay.rest);
  const take = (words: RegExp, listed = LISTED): boolean => {
    const found = words.exec(rest);
    if (!found) return false;
    const before = rest.slice(0, found.index).trim();
    const after = rest.slice(found.index + found[0].length).trim();
    // One of two: "in Seattle or remote", "junior to mid level". Half of it is not to be searched.
    // But "Portland, OR" is a place.
    const isOregon =
      / OR$/.test(before) && (endingPlaces(before, home) ?? placeAlone(before, home)) !== undefined;
    if (
      (!isOregon && /(?:\b(?:or|and|to)|[&/])$/i.test(before)) ||
      /^(?:(?:or|and|to)\b|[&/])/i.test(after) ||
      listed.test(after)
    )
      return false;
    rest = spaced(`${before} ${after}`);
    // Said twice: "remote, work from home".
    take(words, listed);
    return true;
  };
  // Before "H1B" alone is taken: "that sponsor H1B".
  const maySponsor = !SPONSORS_NOT.test(rest);
  if (maySponsor && [take(SPONSORS_SAID), take(SPONSORS)].includes(true))
    understood.sponsor = 'sponsors';
  // Every such word is taken out, or it would have to be in a title. Of two, the last here is
  // meant: "hybrid remote" and "hybrid, onsite" are hybrid.
  // Not of three: "onsite, hybrid or remote" leaves nothing out.
  const isEither = !ONSITE.test(rest) && take(REMOTE_OR_HYBRID);
  if (take(ONSITE)) understood.workplace = 'onsite';
  if (take(HYBRID)) understood.workplace = 'hybrid';
  if (isEither) understood.workplace = 'remote_or_hybrid';
  if (take(REMOTE) && !understood.workplace) understood.remote = true;
  let notLevel: { notLevel?: JobLevel[]; notLevelNamed?: JobLevel[] } = {};
  const takeLevelsOut = () => {
    // Each time one is said: "not senior engineer, no managers".
    for (let out = levelsOut(rest); out; out = levelsOut(rest)) {
      rest = out.rest;
      const named = [...new Set([...(notLevel.notLevelNamed ?? []), ...out.named])];
      notLevel = {
        notLevel: [...new Set([...(notLevel.notLevel ?? []), ...out.levels])],
        ...(named.length > 0 ? { notLevelNamed: named } : {}),
      };
    }
  };
  takeLevelsOut();
  const takeLevels = () => {
    const found = understood.level ? undefined : eitherLevel(rest);
    if (!found) return;
    rest = found.rest;
    understood.level = found.levels;
  };
  // Before one of them is taken alone: "junior, mid or senior".
  takeLevels();
  if (!understood.level) {
    if (take(MID, LISTED_LEVELS)) understood.level = 'mid';
    if (take(JUNIOR, LISTED_LEVELS)) understood.level = 'junior';
  }
  // "Full time contract" is a contract: of several, the rarest says the most.
  // An internship is rarely typed full time: there the words say only its hours.
  if (take(FULL_TIME) && !/\bintern(?:ship)?s?\b/i.test(rest))
    understood.employmentType = 'full_time';
  if (take(PART_TIME)) understood.employmentType = 'part_time';
  if (take(CONTRACT)) understood.employmentType = 'contract';
  // "Engineer remote sponsorship": beside the job once the others are out.
  if (maySponsor && take(SPONSORS_SAID)) understood.sponsor = 'sponsors';
  // "Engineer in Austin TX sponsorship", but not "manager in charge of sponsorship".
  const placed = / sponsorship$/i.test(rest)
    ? codesLast(rest.slice(0, -' sponsorship'.length), home)
    : '';
  if (maySponsor && placed && endingPlaces(placed, home)) {
    rest = placed;
    understood.sponsor = 'sponsors';
  }
  // #1118: "software engineer Seattle senior".
  const inOrder = jobsFirst(rest, home);
  const isMoved = inOrder !== rest;
  rest = levelFirst(inOrder, home);
  rest = codesLast(rest, home);
  const at = placeAlone(rest, home) ?? endingPlaces(rest, home) ?? leadingPlace(rest, home);
  if (at) {
    rest = at.rest;
    understood.place = at.place.name;
    // "Engineer that sponsor Austin, TX".
    if (maySponsor && take(SPONSORS_SAID)) understood.sponsor = 'sponsors';
  }
  // "Senior or staff engineer in Seattle", "engineer, mid or senior, Seattle": once the place is out.
  // "Not senior data engineer in Seattle", once the place is out.
  takeLevelsOut();
  takeLevels();
  if (pay) {
    const minPay = pay.minPay(at?.place.country ?? home[0]);
    // An amount in no currency we know stays among the words.
    if (!minPay) return readWish(typed, home, false);
    understood.minPay = minPay;
  }
  // "Software engineer level 2" is a "Software Engineer 2".
  rest = rest.replace(/ level ([1-5]|i{1,3}|iv|v)$/i, ' $1');
  // #916: "remote jobs" names no work: what the person saved says which. "Jobs" alone says nothing.
  const words = rest.match(/[\p{L}\p{N}]+/gu) ?? [];
  const namesNone =
    // "New Boston", a town we don't know, is not Boston.
    (words.every((word) => NO_WORK.has(word.toLowerCase())) &&
      !/^new$/i.test(words.at(-1) ?? '')) ||
    isAnyTechJob(rest.trim(), home);
  if (namesNone && !notLevel.notLevel && Object.keys(understood).length === 0)
    return { call: { query: isMoved ? rest : typed } };
  const bySkill = namesNone ? undefined : eitherSkill(rest);
  const either = bySkill ? undefined : eitherJob(rest);
  const work = namesNone
    ? {}
    : bySkill
      ? { query: rest, queries: bySkill.queries }
      : either
        ? { titles: either.titles }
        : { query: rest };
  // A title is matched without its level.
  if ((either?.isSenior || bySkill?.isSenior) && !understood.level) understood.level = 'senior';
  if (Object.keys(understood).length === 0) {
    // What they saved says nothing of a level they rule out.
    if (notLevel.notLevel) return { call: { ...work, ...notLevel, ignoreSaved: ['levels'] } };
    if (either || bySkill) return { call: work };
    const isAsTyped = rest === spaced(typed.replace(/[()[\]]/g, ' '));
    return { call: { query: isAsTyped ? typed : rest } };
  }
  const { place: _, ...filters } = understood;
  const ignoreSaved: SearchCall['ignoreSaved'] = [
    // The country typed, whole: not the saved places in it.
    ...(at ? (['places'] as const) : []),
    ...(notLevel.notLevel ? (['levels'] as const) : []),
    ...(filters.workplace ? (['workplace'] as const) : []),
    ...(filters.employmentType ? (['employmentTypes'] as const) : []),
  ];
  return {
    call: {
      ...work,
      ...filters,
      ...notLevel,
      ...(ignoreSaved.length > 0 ? { ignoreSaved } : {}),
      ...(at ? { country: at.place.country } : {}),
      // A country alone is the search's own input, not a place in it.
      ...(at?.place.region !== undefined ? { place: at.place.asked } : {}),
    },
    understood,
  };
}
