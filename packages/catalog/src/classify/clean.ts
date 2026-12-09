/**
 * #376, step 1 of classifying (docs/flows/catalog.md, "Classifying a job, in code"): a job
 * title as an employer wrote it, cleaned to the words that name the role. Places, IDs, level
 * words and contract words are taken out, and what they say (the level, the sector's grade,
 * the job type, the workplace) is kept beside the words.
 */
import type { JobLevel } from '@jobdeputy/shared';
import type { EmploymentType, Workplace } from '../job.js';
import { comparable, type Joins, rawWords, type Spellings } from './words.js';

/** A place of the job, as the feed gave it (`JobLocation`). */
export interface TitlePlace {
  text?: string | undefined;
  city?: string | undefined;
  region?: string | undefined;
  country?: string | undefined;
}

export interface CleanOptions {
  /** The job's own places: a part of the title that only repeats one is dropped. */
  locations?: readonly TitlePlace[] | undefined;
  /** The employer's name, dropped the same way ("Engineer at Acme", "Acme - Engineer"). */
  employer?: string | undefined;
  /** A country pack's place names (#378): whether these words are a place. */
  isPlace?: ((text: string) => boolean) | undefined;
  /** The title table's joined words. */
  joins?: Joins | undefined;
  /** The field packs' own spellings. */
  spellings?: Spellings | undefined;
}

export interface CleanedTitle {
  /** Every word that names the role, in order, as the tables compare them. */
  words: string[];
  /** The same, part by part: "Software Engineer, Payments" has two. The first names the role. */
  parts: string[][];
  level?: JobLevel;
  /** The level as the sector writes it: "II", "L5", "Band 6". */
  grade?: string;
  employmentType?: EmploymentType;
  workplace?: Workplace;
}

type Words = readonly string[];
const phrases = (...texts: string[]): Words[] => texts.map((text) => text.split(' '));

/** Where `phrase` starts in `words`, as words next to each other; -1 when it does not. */
function find(words: Words, phrase: Words, from = 0): number {
  for (let i = from; i + phrase.length <= words.length; i++) {
    if (phrase.every((word, k) => words[i + k] === word)) return i;
  }
  return -1;
}

// --- What is taken out before the words are read ---

/** Requisition numbers and the like: "(R-12345)", "#4411", "Req ID: 88", "JR100234", "2026". */
const IDS = [
  /\b(?:req(?:uisition)?|ref(?:erence)?|job|position|posting)\.?\s*(?:id|no|number)?\.?\s*[:#-]\s*[a-z]{0,4}-?\d+\b/gi,
  /#\s*\d+\b/g,
  /\b[a-z]{1,4}-?\d{4,}\b/gi,
  /\b\d{4,}\b/g,
];
/** "(m/f/d)", "w/m/x", "all genders": a legal note of German and other postings, not the job. */
const GENDERS = [
  /\(?\s*\b[mwfdx]\s*[/|]\s*[mwfdx](?:\s*[/|]\s*[mwfdx*])?(?![a-z])\s*\)?/gi,
  /\(?\s*\ball genders\b\s*\)?/gi,
  /\(\s*gn\s*\)/gi,
];

// --- Workplace ---

const WORKPLACES: readonly (readonly [Workplace, Words[]])[] = [
  [
    'remote',
    phrases(
      'work from home',
      'work from anywhere',
      'fully remote',
      'remote first',
      'home based',
      'remote',
      'wfh',
      'telecommute',
    ),
  ],
  ['hybrid', phrases('hybrid')],
  ['onsite', phrases('on site', 'in office', 'in person', 'office based', 'onsite')],
];
/** "Remote Sensing Scientist" is not a remote job. */
const REMOTE_OF_THE_ROLE = new Set(['sensing', 'pilot', 'control', 'controlled', 'operated']);

// --- Job type ---

const JOB_TYPES: readonly (readonly [EmploymentType, Words[]])[] = [
  ['internship', phrases('summer intern', 'working student', 'internship', 'intern', 'co op')],
  ['part_time', phrases('part time', 'parttime')],
  ['full_time', phrases('full time', 'fulltime', 'permanent')],
  [
    'contract',
    phrases(
      'contract to hire',
      'fixed term contract',
      'fixed term',
      'contract role',
      'contract position',
      'on contract',
      'freelance',
      'c2h',
      'ftc',
    ),
  ],
  ['temporary', phrases('temp to perm', 'temp to hire', 'temporary', 'seasonal', 'temp')],
];
/** "Contract Manager" and "Contracts Administrator" are roles: there the word stays. */
const CONTRACT_ROLES = new Set(
  'manager administrator specialist analyst negotiator attorney officer lawyer coordinator associate director counsel paralegal management compliance law'.split(
    ' ',
  ),
);

// --- Level ---

/** Level words that describe the role's name and are dropped from it. */
const LEVEL_WORDS: readonly (readonly [JobLevel, Words[]])[] = [
  ['intern', phrases('trainee', 'apprentice', 'apprenticeship')],
  [
    'junior',
    // Not "entry" alone: a "Data Entry Clerk" is no junior clerk.
    phrases(
      'entry level',
      'new graduate',
      'new grad',
      'early career',
      'junior',
      'graduate',
      'grad',
    ),
  ],
  ['mid', phrases('mid level', 'midlevel', 'intermediate', 'mid')],
  ['principal', phrases('distinguished')],
];
/** After "senior" these are care for older people ("Senior Living Advisor"), not a level. */
const SENIOR_OF_THE_ROLE = new Set(
  'living care center service citizen housing companion community home'.split(' '),
);
/** After "associate" these make another role ("Associate Professor"), not a junior one. */
const ASSOCIATE_OF_THE_ROLE = new Set(
  'director professor dean partner vice president principal counsel editor producer attorney general creative medical athletic managing'.split(
    ' ',
  ),
);
/** After "lead" these are the metal or the sales lead, not a level. */
const LEAD_OF_THE_ROLE = new Set(
  'generation gen abatement paint burner miner smelter caster time'.split(' '),
);
/** "Principal Investigator" is a role. */
const PRINCIPAL_OF_THE_ROLE = new Set(['investigator']);
/** A "manager" of these manages no people: the level comes from the other words. */
const NOT_PEOPLE_MANAGERS: Words[] = phrases(
  'product',
  'project',
  'program',
  'account',
  'case',
  'community',
  'relationship',
  'success',
  'partner',
  'campaign',
  'content',
  'social media',
  'brand',
  'category',
  'portfolio',
  'release',
  'incident',
  'change',
  'territory',
  'engagement',
  'delivery',
  'property',
  'contract',
);
/** A "director" of these is the craft's own name. */
const NOT_DIRECTORS = new Set('art creative funeral music casting stage choir'.split(' '));
const EXECUTIVES = new Set('chief ceo cto cfo coo cio ciso cmo cpo cro president'.split(' '));

/** From the lowest to the highest: the highest a title names is its level. */
const RANK: readonly JobLevel[] = [
  'intern',
  'junior',
  'mid',
  'senior',
  'lead',
  'principal',
  'manager',
  'director',
  'executive',
];

const ROMAN: Readonly<Record<string, number>> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
/** "Engineer II": 1 is junior, 2 mid, 3 and above senior. Ladders differ; the grade is kept. */
const NUMBERED: readonly JobLevel[] = ['junior', 'mid', 'senior'];
const GRADE_WORDS = new Set(['level', 'grade', 'band', 'tier']);

/** A role named by one of these alone says nothing yet: "Manager, Software Engineering". */
const BARE_ROLES = new Set(
  'manager director head lead president engineer analyst specialist associate coordinator consultant supervisor administrator officer developer designer scientist technician architect advisor representative executive assistant partner counsel intern'.split(
    ' ',
  ),
);

interface Found {
  levels: Set<JobLevel>;
  /** Levels from a part that was nothing else ("…, Principal"): none if it is the whole title. */
  aside: Set<JobLevel>;
  numbered?: JobLevel;
  grade?: string;
  employmentType?: EmploymentType;
  workplace?: Workplace;
}

/** Takes `phrase` out of `words` wherever `keep` does not say it belongs to the role. */
function take(words: string[], phrase: Words, keep?: (at: number) => boolean): boolean {
  let taken = false;
  for (let at = find(words, phrase); at >= 0; at = find(words, phrase, at)) {
    if (keep?.(at)) {
      at += 1;
      continue;
    }
    words.splice(at, phrase.length);
    taken = true;
  }
  return taken;
}

/** The job's own places, as words: "New York", "NY", "United States". */
function placeWords(locations: readonly TitlePlace[] | undefined): Words[] {
  const out: Words[] = [];
  for (const place of locations ?? []) {
    for (const text of [
      place.city,
      place.region,
      place.country,
      ...(place.text ?? '').split(/[,;/|]/),
    ]) {
      const words = rawWords(text ?? '');
      if (words.length > 0) out.push(words);
    }
  }
  return out;
}

/** Regions that are no job's name when they stand alone in a part of the title. */
const REGIONS = new Set(
  'us usa uk eu emea apac latam amer americas europe asia africa global worldwide nationwide anywhere international'.split(
    ' ',
  ),
);

const SEASONS = new Set(['summer', 'fall', 'autumn', 'winter', 'spring']);

/**
 * One part of the title (between dashes, commas or brackets): what it says is put in `found`,
 * and the words that name the role are returned. A part that is only a place, an ID or such
 * words returns nothing.
 */
function readPart(text: string, places: Words[], options: CleanOptions, found: Found): string[] {
  if (options.isPlace?.(text)) return [];
  const words = rawWords(text, options.spellings);

  for (const [workplace, list] of WORKPLACES) {
    for (const phrase of list) {
      const role = (at: number) =>
        phrase.length === 1 &&
        phrase[0] === 'remote' &&
        REMOTE_OF_THE_ROLE.has(words[at + 1] ?? '');
      if (take(words, phrase, role)) found.workplace ??= workplace;
    }
  }
  for (const [type, list] of JOB_TYPES) {
    for (const phrase of list) {
      if (take(words, phrase)) {
        found.employmentType ??= type;
        if (type === 'internship') found.levels.add('intern');
      }
    }
  }
  // "Contract" is a job type when it stands apart, and a role's word before some nouns.
  const contract = words.indexOf('contract');
  const apart = contract === 0 || contract === words.length - 1;
  if (contract >= 0 && apart && !CONTRACT_ROLES.has(words[contract + 1] ?? '')) {
    words.splice(contract, 1);
    found.employmentType ??= 'contract';
  } else if (words.length === 1 && words[0] === 'contractor') {
    words.length = 0;
    found.employmentType ??= 'contract';
  }

  // The job's place at the end of the part, or the whole part: "Engineer - London", "(UK)".
  for (let again = true; again; ) {
    again = false;
    for (const place of places) {
      const at = words.length - place.length;
      if (at >= 0 && find(words, place, at) === at) {
        // A short code ("IN", "OR") is a place only when nothing else is left of the part.
        const code = place.length === 1 && (place[0] as string).length < 3;
        if (code && at > 0) continue;
        words.splice(at, place.length);
        if (words[words.length - 1] === 'in' || words[words.length - 1] === 'at') words.pop();
        again = words.length > 0;
        break;
      }
    }
  }
  // Only a region, or only when the job starts ("Summer 2027", its year gone with the IDs).
  if (words.length > 0 && words.every((word) => REGIONS.has(word) || SEASONS.has(word))) return [];

  // The sector's grade: "Level 2", "Band 6", "L5", "IC4", and a number after the role.
  for (let i = 0; i < words.length; i++) {
    const word = words[i] as string;
    const number = (text: string | undefined) =>
      text === undefined ? undefined : /^\d{1,2}$/.test(text) ? Number(text) : ROMAN[text];
    if (GRADE_WORDS.has(word) && number(words[i + 1]) !== undefined) {
      const value = words[i + 1] as string;
      found.grade ??= `${word[0]?.toUpperCase()}${word.slice(1)} ${ROMAN[value] ? value.toUpperCase() : value}`;
      words.splice(i, 2);
      i -= 1;
    } else if (/^(?:l|ic)\d{1,2}$/.test(word)) {
      found.grade ??= word.toUpperCase();
      words.splice(i, 1);
      i -= 1;
    }
  }
  const last = words[words.length - 1];
  const step = last === undefined ? undefined : /^[1-6]$/.test(last) ? Number(last) : ROMAN[last];
  if (step !== undefined && words.length > 1) {
    found.grade ??= ROMAN[last as string] ? (last as string).toUpperCase() : (last as string);
    found.numbered ??= NUMBERED[Math.min(step, NUMBERED.length) - 1] as JobLevel;
    words.pop();
  }

  for (const [level, list] of LEVEL_WORDS) {
    for (const phrase of list) if (take(words, phrase)) found.levels.add(level);
  }
  if (take(words, ['senior'], (at) => SENIOR_OF_THE_ROLE.has(words[at + 1] ?? ''))) {
    found.levels.add('senior');
  }
  // "Associate Engineer" is a junior engineer; "Sales Associate" and "Associate Director" are
  // roles of their own.
  const associate = words.indexOf('associate');
  if (
    associate >= 0 &&
    associate < words.length - 1 &&
    !ASSOCIATE_OF_THE_ROLE.has(words[associate + 1] as string)
  ) {
    words.splice(associate, 1);
    found.levels.add('junior');
  }
  // "Lead Engineer" and "Principal Engineer" drop the word; "Tech Lead" keeps it as its name.
  for (const [word, level, role] of [
    ['lead', 'lead', LEAD_OF_THE_ROLE],
    ['principal', 'principal', PRINCIPAL_OF_THE_ROLE],
  ] as const) {
    const at = words.indexOf(word);
    if (at < 0 || role.has(words[at + 1] ?? '')) continue;
    if (at < words.length - 1) {
      words.splice(at, 1);
      found.levels.add(level);
    } else if (word === 'lead' && words.length > 1) {
      found.levels.add(level);
    } else if (words.length === 1) {
      // The whole part: "Software Engineer, Lead".
      words.length = 0;
      found.aside.add(level);
    }
  }
  return words;
}

/** The level the role's own words name: "Engineering Manager", "Head of Data", "CTO". */
function levelOfRole(parts: readonly Words[], levels: Set<JobLevel>): void {
  for (const part of parts) {
    const last = part[part.length - 1];
    if (part.some((word) => EXECUTIVES.has(word))) levels.add('executive');
    const director = part.indexOf('director');
    if (director >= 0 && !NOT_DIRECTORS.has(part[director - 1] ?? '')) levels.add('director');
    // "Head of Data" (the name comes last once compared), not "Head Chef".
    if (last === 'head' && part.length > 1) levels.add('director');
    if (last === 'leader' && part.length > 1) levels.add('lead');
    const manager = part.indexOf('manager');
    if (manager >= 0) {
      const before = part.slice(0, manager);
      const alone = NOT_PEOPLE_MANAGERS.some(
        (phrase) => find(before, phrase, before.length - phrase.length) >= 0,
      );
      if (!alone) levels.add('manager');
    }
  }
}

/** Splits a title where an employer separates the role from the rest. */
function split(title: string): { text: string; aside: boolean }[] {
  let text = title.replace(/[\u2010-\u2015\u2212]/g, '-');
  // Before the parts are cut: "(m/f/d)" and "R-12345" hold the signs the parts are cut at.
  for (const pattern of [...GENDERS, ...IDS]) text = text.replace(pattern, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  const asides: string[] = [];
  const main = text.replace(/[([{]([^()[\]{}]*)[)\]}]/g, (_, inside: string) => {
    asides.push(inside);
    return ' ';
  });
  const parts = main
    .split(/\s+[-|:•·@/]+\s+|\s*[;,|•·]\s*|:\s+|\s+-+(?=\S)|(?<=\S)-+\s+|\s+at\s+(?=\S+$)/i)
    .map((part) => ({ text: part.trim(), aside: false }));
  for (const aside of asides) {
    for (const part of aside.split(/\s*[;,|/]\s*|\s+-\s+/))
      parts.push({ text: part.trim(), aside: true });
  }
  return parts.filter((part) => part.text !== '');
}

/** Cleans a job title: the words that name the role, and what the other words said. */
export function cleanTitle(title: string, options: CleanOptions = {}): CleanedTitle {
  const places = placeWords(options.locations);
  const employer = rawWords(options.employer ?? '');
  if (employer.length > 0) places.push(employer);
  const found: Found = { levels: new Set(), aside: new Set() };
  let raw: string[][] = [];
  for (const part of split(title)) {
    const words = readPart(part.text, places, options, found);
    if (words.length > 0) raw.push(words);
  }
  if (raw.length === 0) {
    // Nothing but level, place and contract words: the title is its own name ("Principal",
    // "Trainee"), and a word that stood alone is the role, not its level.
    const whole = rawWords(
      split(title)
        .map((part) => part.text)
        .join(' '),
      options.spellings,
    );
    if (whole.length > 0) raw = [whole];
  } else {
    for (const level of found.aside) found.levels.add(level);
  }
  // "Manager, Software Engineering" and "Engineer (Software)": the role's name comes last.
  const [first, second, ...others] = raw;
  if (first && second && first.length === 1 && BARE_ROLES.has(first[0] as string)) {
    raw = [[...second, ...first], ...others];
  }
  const parts = raw
    .map((words) => comparable(words, options.joins))
    .filter((words) => words.length > 0);
  levelOfRole(parts, found.levels);

  let level: JobLevel | undefined;
  if (found.levels.has('intern')) level = 'intern';
  else {
    for (const rank of RANK) if (found.levels.has(rank)) level = rank;
    level ??= found.numbered;
  }
  return {
    words: parts.flat(),
    parts,
    ...(level !== undefined ? { level } : {}),
    ...(found.grade !== undefined ? { grade: found.grade } : {}),
    ...(found.employmentType !== undefined ? { employmentType: found.employmentType } : {}),
    ...(found.workplace !== undefined ? { workplace: found.workplace } : {}),
  };
}
