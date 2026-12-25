/**
 * #376, step 1 of classifying (docs/flows/catalog.md, "Classifying a job, in code"): a job
 * title as an employer wrote it, cleaned to the words that name the role. Places, IDs, level
 * words and contract words are taken out, and what they say (the level, the sector's grade,
 * the job type, the workplace) is kept beside the words.
 */
import type { JobLevel } from '@jobdeputy/shared';
import type { EmploymentType, Workplace } from '../job.js';
import { AIDES, comparable, type Joins, rawWords, type Spellings } from './words.js';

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
  /** Whether these words, as written, are a title the tables know: decides "… Engineer 2". */
  isTitle?: ((words: readonly string[]) => boolean) | undefined;
  /** Whether the tables hold these words as one title: decides "IT - Director" in Italy. */
  isListed?: ((words: readonly string[]) => boolean) | undefined;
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
  /** The only part is one word left beside a department: "Engineering - Security". */
  team?: true;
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
  /\b(?:req(?:uisition)?|ref(?:erence)?|job|position|posting)\.? ?(?:id|no|number)?\.? ?[:#-] ?[a-z]{0,4}-?\d+\b/gi,
  /# ?\d+\b/g,
  /\b[a-z]{1,4}-?\d{4,}\b/gi,
  /\b\d{4,}[a-z]{0,3}\b/gi,
];
/** Money in a title: "$5,000 Sign-On Bonus", "£30k". Its digits are no step and no part. */
const MONEY = [
  // With what it is paid by: "$15/hr", "£12 per hour".
  /[$£€] ?\d[\d,.]* ?k?\b(?: ?(?:\/|per|an|a) ?(?:hr|hour|wk|week|mo|month|yr|year|annum|day)\b)?/gi,
  /\b\d{1,3}(?:,\d{3})+\b/g,
  /\b\d+k\b/gi,
];
/** "(m/f/d)", "w/m/x", "all genders": a legal note of German and other postings, not the job. */
const GENDERS = [
  // In brackets; three letters or more; or two where a part of the title ends. Not the
  // letters of a role: "F/X Artist", "H/W / F/W Engineer".
  /\( ?[mwfdx](?: ?[/|] ?(?:[mwfdx*]|div|divers|diverse)){1,4} ?\)/gi,
  /(?<![a-z/])[mwfdx](?: ?[/|] ?(?:[mwfdx*]|div|divers|diverse)){2,4}(?![a-z/])/gi,
  /(?<![a-z/])[mwfdx] ?[/|] ?[mwfdx*](?= ?(?:$|[-,|()]))/gi,
  // Or between the title's words: "Sales Manager m/f Germany".
  // Not "F/W" (firmware): one of the two is "m".
  /(?<=[a-z]\s)(?:m ?\/ ?[wf]|[wf] ?\/ ?m)(?= [a-z])/gi,
  /\(? ?\ball genders\b ?\)?/gi,
  /\( ?gn ?\)/gi,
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
/** "Hybrid Cloud Architect" works on hybrid clouds, wherever from. */
export const HYBRID_OF_THE_ROLE: ReadonlySet<string> = new Set(
  'cloud clouds vehicle vehicles electric engine battery powertrain event events learning'.split(
    ' ',
  ),
);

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
/** "Internship Program Manager" runs the interns' programme: there the word stays. */
export const INTERNS_OF_THE_ROLE: ReadonlySet<string> = new Set(
  'program programs programme programmes coordinator manager director recruiter recruiting recruitment specialist office supervisor'.split(
    ' ',
  ),
);
/** "Contract Manager" and "Contracts Administrator" are roles: there the word stays. */
export const CONTRACT_ROLES: ReadonlySet<string> = new Set(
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
const STAFFED = new Set('program programs programme programmes scheme schemes'.split(' '));
/** Level words that are the role's own before these: "Mid-Market", "Junior High", "Graduate School". */
export const LEVEL_OF_THE_ROLE: Readonly<Record<string, ReadonlySet<string>>> = {
  mid: new Set(
    'market atlantic west south cap size sized office century range rise city town state coast america valley'.split(
      ' ',
    ),
  ),
  junior: new Set('high college school league achievement varsity kindergarten'.split(' ')),
  // Nor is who runs the apprentices' or the trainees' programme one of them.
  apprentice: STAFFED,
  trainee: STAFFED,
  // Who runs or teaches apprenticeships is no apprentice.
  apprenticeship: new Set(
    'program programs programme programmes coordinator manager director recruiter assessor tutor trainer coach skills officer lead advisor adviser specialist'.split(
      ' ',
    ),
  ),
  graduate: new Set(
    'program programs programme programmes admission admissions school studies student students education recruitment recruiter assistant teaching research medical college division affairs'.split(
      ' ',
    ),
  ),
};
/** After "senior" these are care for older people ("Senior Living Advisor"), not a level. */
export const SENIOR_OF_THE_ROLE: ReadonlySet<string> = new Set(
  'living care center centre citizen citizens companion'.split(' '),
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
export const NOT_PEOPLE_MANAGERS: readonly Words[] = phrases(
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
/** Short forms that are an executive's whole title ("CTO", "CFO and Co-Founder"). */
const EXECUTIVES = new Set('ceo cto cfo coo cio ciso cmo cpo cro'.split(' '));
/** Before an executive's title these say the job serves one: "Assistant to the CEO". */
const SERVES = new Set('to for assistant secretary aide office'.split(' '));
/** Who serves a manager or a director: "Assistant to the General Manager", "PA to Director". */
const ASSISTANTS = new Set('assistant secretary aide pa ea advisor adviser'.split(' '));
/** A number after these counts something else than the role's step: "Shift 2", "Grades 3-5". */
const NOT_STEPS = new Set(
  'shift year years grades class zone unit team phase stage room line site area region district store k route ward floor building plant lot dock gate terminal station title tier type part'.split(
    ' ',
  ),
);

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

// A map: a title's word may be "constructor" or another name every object has.
const ROMAN: ReadonlyMap<string, number> = new Map(
  Object.entries({ i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 }),
);
/** "Engineer II": 1 is junior, 2 mid, 3 and above senior. Ladders differ; the grade is kept. */
const NUMBERED: readonly JobLevel[] = ['junior', 'mid', 'senior'];
const GRADE_WORDS = new Set(['level', 'grade', 'band', 'tier']);

/** A role named by one of these alone says nothing yet: "Manager, Software Engineering". */
export const BARE_ROLES: ReadonlySet<string> = new Set(
  'manager director head lead president engineer analyst specialist associate coordinator consultant supervisor administrator officer developer designer scientist technician architect advisor representative executive assistant partner counsel intern'.split(
    ' ',
  ),
);

/**
 * #1186: "Staff Engineer" and nothing more. Not a staff architect or developer: a building firm's
 * "Staff Architect" is a job's name, and "Staff Developer" is known without its team.
 */
const isStaffEngineer = (words: readonly string[] | undefined) =>
  words?.length === 2 && words[0] === 'staff' && words[1] === 'engineer';

interface Found {
  levels: Set<JobLevel>;
  /** Levels from a part that was nothing else ("…, Principal"): none if it is the whole title. */
  aside: Set<JobLevel>;
  /** The first part's words, when they are a short code of the job's own place. */
  leadsWithPlace?: string[];
  /** Parts of several words that end in a department's name ("Software Engineering"). */
  fields: Set<string[]>;
  /** Parts that are only a department's name ("Engineering"). */
  departments: Set<string[]>;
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
  // Each place once, and no more than a job has: every part is compared with each.
  const out = new Map<string, Words>();
  for (const place of (locations ?? []).slice(0, MAX_PLACES)) {
    for (const text of [
      place.city,
      place.region,
      place.country,
      ...(place.text ?? '').slice(0, MAX_TITLE).split(/[,;/|]/),
    ]) {
      const words = rawWords((text ?? '').slice(0, MAX_TITLE));
      if (words.length > 0) out.set(words.join(' '), words);
    }
  }
  return [...out.values()];
}

/** Regions that are no job's name when they stand alone in a part of the title. */
const REGIONS = new Set(
  'us usa uk eu emea apac latam amer americas europe asia africa global worldwide nationwide anywhere international'.split(
    ' ',
  ),
);

const SEASONS = new Set(['summer', 'fall', 'autumn', 'winter', 'spring']);
/** The size of the customers a role sells to or serves: never the role's name. */
const SEGMENTS: Words[] = phrases('mid market', 'midmarket');
/** The legal form after an employer's name. */
const COMPANY_FORMS = new Set(
  'inc incorporated llc ltd limited corp corporation co company gmbh plc ag sa bv nv pvt private llp lp pty'.split(
    ' ',
  ),
);
/** A title with these is a school's: its "Principal" is the role, not a level. */
const SCHOOLS =
  /\b(?:schools?|elementary|academy|kindergarten|k-?12|primary|secondary|district)\b/i;

interface PartOptions extends CleanOptions {
  school?: boolean;
  /** A part outside brackets: a step after its words is the role's ("Engineer II"). */
  open?: boolean;
  /** The first part of the title. */
  lead?: boolean;
  /** The part that names the role: the first, or the one after a first part of one word. */
  role?: boolean;
  employers?: Words[];
}
/** Words of who heads something: "Vice President", "Senior Manager", "Managing Director". */
const HEADS = new Set(
  'vice president senior executive assistant associate general managing manager director head lead'.split(
    ' ',
  ),
);

/**
 * One part of the title (between dashes, commas or brackets): what it says is put in `found`,
 * and the words that name the role are returned. A part that is only a place, an ID or such
 * words returns nothing.
 */
function readPart(text: string, places: Words[], options: PartOptions, found: Found): string[] {
  if (options.isPlace?.(text)) return [];
  const words = rawWords(text, options.spellings);
  for (const phrase of SEGMENTS) take(words, phrase);
  // "Engineering" alone is the department ("Engineering - Data Analyst"), not an engineer:
  // what the other parts say decides whether it stays (`cleanTitle`).
  if (words.length === 1 && words[0] === 'engineer' && /engineering/i.test(text)) {
    found.departments.add(words);
    return words;
  }

  for (const [workplace, list] of WORKPLACES) {
    for (const phrase of list) {
      const role = (at: number) =>
        phrase.length === 1 &&
        ((phrase[0] === 'remote' && REMOTE_OF_THE_ROLE.has(words[at + 1] ?? '')) ||
          (phrase[0] === 'hybrid' && HYBRID_OF_THE_ROLE.has(words[at + 1] ?? '')));
      if (take(words, phrase, role)) found.workplace ??= workplace;
    }
  }
  for (const [type, list] of JOB_TYPES) {
    for (const phrase of list) {
      const role = (at: number) =>
        type === 'internship' && INTERNS_OF_THE_ROLE.has(words[at + phrase.length] ?? '');
      if (take(words, phrase, role)) {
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
        // Or the job's own place stands before it: "Store Manager Pittsburgh PA".
        const after = places.some(
          (other) =>
            other !== place &&
            (other.length > 1 || (other[0] as string).length > 2) &&
            at >= other.length &&
            find(words, other, at - other.length) === at - other.length,
        );
        if (code && at > 0 && !after) continue;
        // At the start of the title it may be the whole role ("PA" in Pennsylvania): it
        // stays for now, and goes when another part follows (`cleanTitle`).
        if (code && at === 0 && options.lead === true) {
          found.leadsWithPlace = words;
          continue;
        }
        words.splice(at, place.length);
        if (words[words.length - 1] === 'in' || words[words.length - 1] === 'at') words.pop();
        again = words.length > 0;
        break;
      }
    }
  }
  // The employer's name, when it is the whole part or follows "at": its words may be the
  // role's own elsewhere ("Head of Software" at Software AG).
  for (const employer of options.employers ?? []) {
    const at = words.length - employer.length;
    if (at < 0 || find(words, employer, at) !== at) continue;
    if (at > 0 && words[at - 1] !== 'at') continue;
    words.splice(at > 0 ? at - 1 : 0);
    break;
  }
  // Only a region, or only when the job starts ("Summer 2027", its year gone with the IDs).
  if (words.length > 0 && words.every((word) => REGIONS.has(word) || SEASONS.has(word))) return [];

  // The sector's grade: "Level 2", "Band 6", "L5", "IC4", and a number after the role.
  for (let i = 0; i < words.length; i++) {
    const word = words[i] as string;
    const number = (text: string | undefined) =>
      text === undefined ? undefined : /^\d{1,2}$/.test(text) ? Number(text) : ROMAN.get(text);
    if (GRADE_WORDS.has(word) && number(words[i + 1]) !== undefined) {
      // A range, when the title writes one: "Band 5/6", not "Level 3 30 hours".
      // As many values as it writes with a sign between them: "Tier 1/2/3".
      const range = new RegExp(`\\b${word} ?\\w{1,3}((?: ?[/-] ?\\w{1,3}\\b){1,3})`, 'i').exec(
        text,
      );
      const more = range?.[1]?.split(/[/-]/).length ?? 1;
      let end = i + 1;
      while (end < i + more && number(words[end + 1]) !== undefined) end += 1;
      const values = words
        .slice(i + 1, end + 1)
        .map((value) => (ROMAN.has(value) ? value.toUpperCase() : value));
      found.grade ??= `${word[0]?.toUpperCase()}${word.slice(1)} ${values.join('/')}`;
      words.splice(i, end + 1 - i);
      i -= 1;
    } else if (/^(?:l|ic)\d{1,2}$/.test(word)) {
      found.grade ??= word.toUpperCase();
      words.splice(i, 1);
      i -= 1;
    }
  }
  // The steps after the role: "Engineer II", and a range ("Engineer I/II") as it is written.
  const stepOf = (word: string | undefined) =>
    word === undefined ? undefined : /^[1-6]$/.test(word) ? Number(word) : ROMAN.get(word);
  // After a part's words outside brackets, wherever the role stands ("Security - Engineer
  // II"); a part that is nothing else ("…, II", "(III)"); never after a word that counts
  // something else ("Shift 2").
  const steps: string[] = [];
  let lowest: number | undefined;
  let from = words.length;
  while (from > 0 && stepOf(words[from - 1]) !== undefined) from -= 1;
  // Elsewhere after the part's words when they are a known title ("Acme Cloud - Software
  // Engineer 2") or the step is Roman; any other number there counts a tool or a site
  // ("… - Python 3") and is no word of the role.
  const roman = words.slice(from).every((word) => ROMAN.has(word) && word !== 'i');
  const counted = NOT_STEPS.has(words[from - 1] ?? '');
  const role =
    from === 0
      ? options.lead !== true
      : options.lead === true ||
        (options.open === true &&
          (roman || (options.isTitle?.(words.slice(0, from)) ?? options.role === true)));
  if (from > 0 && from < words.length && !role && !counted && options.open === true) {
    words.splice(from);
  }
  if (from < words.length && role && !counted) {
    for (const written of words.splice(from)) {
      steps.push(ROMAN.has(written) ? written.toUpperCase() : written);
      lowest = Math.min(lowest ?? 9, stepOf(written) as number);
    }
  }
  if (lowest !== undefined) {
    found.grade ??= steps.join('/');
    found.numbered ??= NUMBERED[Math.min(lowest, NUMBERED.length) - 1] as JobLevel;
  }

  for (const [level, list] of LEVEL_WORDS) {
    for (const phrase of list) {
      const role = (at: number) =>
        phrase.length === 1 &&
        LEVEL_OF_THE_ROLE[phrase[0] as string]?.has(words[at + 1] ?? '') === true;
      if (take(words, phrase, role)) found.levels.add(level);
    }
  }
  const elders = (at: number) =>
    SENIOR_OF_THE_ROLE.has(words[at + 1] ?? '') ||
    ((words[at + 1] === 'home' || words[at + 1] === 'day') && words[at + 2] === 'care');
  if (take(words, ['senior'], elders)) found.levels.add('senior');
  // "Associate Engineer" is a junior engineer; "Sales Associate" and "Associate Director" are
  // roles of their own.
  const associates = (at: number) =>
    at === words.length - 1 || ASSOCIATE_OF_THE_ROLE.has(words[at + 1] as string);
  if (take(words, ['associate'], associates)) found.levels.add('junior');
  // "Lead Engineer" and "Principal Engineer" drop the word; "Tech Lead" keeps it as its name.
  for (const [word, level, role] of [
    ['lead', 'lead', LEAD_OF_THE_ROLE],
    ['principal', 'principal', PRINCIPAL_OF_THE_ROLE],
  ] as const) {
    // The first that is not the role's own: "Lead Generation Lead" is a lead.
    let at = words.indexOf(word);
    while (at >= 0 && role.has(words[at + 1] ?? '')) at = words.indexOf(word, at + 1);
    if (at < 0) continue;
    if (at < words.length - 1) {
      words.splice(at, 1);
      found.levels.add(level);
    } else if (word === 'lead' && words.length > 1) {
      found.levels.add(level);
    } else if (words.length === 1 && !(word === 'principal' && options.school === true)) {
      // The whole part: "Software Engineer, Lead". Not a school's principal.
      words.length = 0;
      found.aside.add(level);
    }
  }
  // "Software Engineering": a department of several words, should a head's title follow.
  if (words.length > 1 && words.at(-1) === 'engineer' && /engineering\b/i.test(text)) {
    found.fields.add(words);
  }
  return words;
}

/** Whether the words as written name an executive, and not a job that serves or mentions one. */
function executive(written: readonly string[]): boolean {
  return written.some((word, at) => {
    if (written.slice(0, at).some((before) => SERVES.has(before))) return false;
    // "Chief Technology Officer", "Chief Executive", "Chief of Staff": not a "Chief Engineer".
    if (word === 'chief') {
      const rest = written.slice(at + 1);
      return rest.includes('officer') || rest[0] === 'executive' || rest.join(' ') === 'of staff';
    }
    if (word === 'president') return true;
    // A short form is the title itself, or starts it: "CTO", "CFO and Co-Founder", "CEO of …".
    const next = written[at + 1];
    return EXECUTIVES.has(word) && (next === undefined || next === 'and' || next === 'of');
  });
}

/** A bank's grade, with nothing else in its part: "Vice President", "Senior Vice President". */
const VP_GRADE = new Set(['assistant', 'associate', 'senior', 'executive', 'vice', 'president']);
/** What a grade may follow (#1178): a job of its own, not who heads something. */
const GRADED_ROLES: ReadonlySet<string> = new Set(
  'manager engineer analyst specialist consultant administrator developer programmer designer scientist architect tester writer researcher'.split(
    ' ',
  ),
);
/** Before "manager": who heads a business or a place, whose "Vice President" is no grade. */
const BUSINESS_HEADS = new Set(['general', 'country', 'regional', 'area', 'managing']);

/** Whether a title's first part is a job a bank gives a grade to ("Data Engineer - Vice President"). */
const graded = (lead: Words): boolean =>
  GRADED_ROLES.has(lead[lead.length - 1] ?? '') &&
  !(lead[lead.length - 1] === 'manager' && BUSINESS_HEADS.has(lead[lead.length - 2] ?? ''));

/**
 * The level the role's own words name: "Engineering Manager", "Head of Data", "CTO". Read
 * from the words before the table's joins ("team leader" is one word to the table).
 */
function levelOfRole(
  written: readonly Words[],
  { levels, fields }: Pick<Found, 'levels' | 'fields'>,
): void {
  // Who assists says whom in a later part too: "Executive Assistant, CEO".
  const lead = written[0] ?? [];
  const assists =
    AIDES.has(lead[lead.length - 1] ?? '') ||
    lead.some((word, at) => word === 'to' && lead.slice(0, at).some((w) => AIDES.has(w)));
  const isGrade = (words: Words) =>
    words.includes('vice') && words.every((word) => VP_GRADE.has(word));
  // "Assistant Vice President / Vice President": from the lower grade up, so none is said.
  const range = written.some(
    (words) =>
      words !== lead &&
      words.every((word) => VP_GRADE.has(word)) &&
      (words.includes('assistant') || words.includes('associate')),
  );
  for (const words of assists ? written.slice(0, 1) : written) {
    // "Assistant - Director of Nursing", its role's name put last.
    if (words.length > 1 && AIDES.has(words[words.length - 1] as string)) continue;
    const part = comparable(words);
    const last = part[part.length - 1];
    // "Data Engineer - Vice President" is a bank's senior engineer, not one of its executives;
    // "Software Engineering, Payments - Vice President" heads a department.
    if (words !== lead && !fields.has(lead as string[]) && graded(lead) && isGrade(words)) {
      if (!range) levels.add('senior');
    } else if (executive(words)) levels.add('executive');
    // "Assistant to the General Manager" manages nobody.
    const serves = (word: string) => {
      const to = words.lastIndexOf('to', words.indexOf(word));
      return to > 0 && words.slice(0, to).some((before) => ASSISTANTS.has(before));
    };
    const director = part.indexOf('director');
    if (director >= 0 && !NOT_DIRECTORS.has(part[director - 1] ?? '') && !serves('director')) {
      levels.add('director');
    }
    // "Head of Data" (the name comes last once compared), not "Head Chef".
    if (last === 'head' && part.length > 1) levels.add('director');
    if (last === 'leader' && part.length > 1) levels.add('lead');
    const manager = part.indexOf('manager');
    if (manager >= 0) {
      const before = part.slice(0, manager);
      const alone = NOT_PEOPLE_MANAGERS.some(
        (phrase) => find(before, phrase, before.length - phrase.length) >= 0,
      );
      if (!alone && !serves('manager')) levels.add('manager');
    }
  }
}

/** What is read of a title: real ones are far shorter. */
export const MAX_TITLE = 300;
const MAX_PLACES = 50;

/** Splits a title where an employer separates the role from the rest. */
function split(title: string): { text: string; aside: boolean }[] {
  let text = title.replace(/[\u2010-\u2015\u2212]/g, '-');
  // No title is longer, and one space between words: the patterns below then have nothing
  // to try again and again on a long run of spaces.
  text = text.split(/\s+/).join(' ').trim().slice(0, MAX_TITLE);
  // Before the parts are cut: "(m/f/d)" and "R-12345" hold the signs the parts are cut at.
  for (const pattern of [...GENDERS, ...MONEY, ...IDS]) text = text.replace(pattern, ' ');
  text = text.split(/\s+/).join(' ').trim();
  const asides: string[] = [];
  const main = text.replace(/[([{]([^()[\]{}]*)[)\]}]/g, (_, inside: string) => {
    asides.push(inside);
    return ' ';
  });
  const parts = main
    .split(/\s+[-|:•·@/]+\s+|\s*[;,|•·]\s*|:\s+|\s+-+(?=\S)|(?<=\S)-+\s+|\s+at\s+(?=\S+$)/i)
    .map((part) => ({ text: part.trim(), aside: false }));
  for (const aside of asides) {
    // Not at the sign of a range: "(Band 5/6)".
    for (const part of aside.split(/ ?[;,|] ?|(?<!\d) ?\/ ?| ?\/ ?(?!\d)| - /))
      parts.push({ text: part.trim(), aside: true });
  }
  return parts.filter((part) => part.text !== '');
}

/** Cleans a job title: the words that name the role, and what the other words said. */
export function cleanTitle(title: string, options: CleanOptions = {}): CleanedTitle {
  const places = placeWords(options.locations);
  const employer = rawWords((options.employer ?? '').slice(0, MAX_TITLE));
  const employers = employer.length > 0 ? [employer] : [];
  // "Acme, Inc." is "Acme" in a title: the legal form at the end of the name.
  let named = employer.length;
  while (named > 1 && COMPANY_FORMS.has(employer[named - 1] as string)) named -= 1;
  if (named < employer.length) employers.push(employer.slice(0, named));
  const found: Found = {
    levels: new Set(),
    aside: new Set(),
    departments: new Set(),
    fields: new Set(),
  };
  const reading: PartOptions = { ...options, school: SCHOOLS.test(title), employers };
  let raw: string[][] = [];
  for (const part of split(title)) {
    const lead = raw.length === 0 && !part.aside;
    const role = !part.aside && (lead || (raw.length === 1 && raw[0]?.length === 1));
    const at = { open: !part.aside, lead, role };
    const words = readPart(part.text, places, { ...reading, ...at }, found);
    if (words.length > 0) raw.push(words);
  }
  // "MD - Registered Nurse" in Maryland: before another part the job's own state or country
  // is the place, as anywhere else in the title. (A physician assistant's "PA - Urgent Care"
  // in Pennsylvania loses its role this way: rarer, and then not sure of a wrong one.)
  // Not when the tables know the code and the word after it as one title: "IT - Director"
  // is an IT director in Italy too.
  if (found.leadsWithPlace !== undefined && raw[0] === found.leadsWithPlace && raw.length > 1) {
    // Only when the two are the whole title and the code is a word the tables compare
    // ("IN" and "OR" are not); they are then one part, as the tables hold them.
    const code = found.leadsWithPlace;
    const next = raw[1] as string[];
    const one =
      raw.length === 2 &&
      next.length === 1 &&
      comparable(code, options.joins).length > 0 &&
      options.isListed?.([...code, ...next]) === true;
    if (one) raw = [[...code, ...next]];
    else raw.shift();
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
  // "Staff / Sr. Staff Engineer, Backend": the level is written twice.
  if (raw.length > 2 && raw[0]?.join() === 'staff' && isStaffEngineer(raw[1])) raw.shift();
  // Beside a team, "Staff Engineer" is as bare as "Engineer". The level is read elsewhere. Not
  // beside a grade or a heading ("Vice President"), and not the department "Staff Engineering".
  const [role, beyond] = raw;
  if (
    role &&
    beyond &&
    isStaffEngineer(role) &&
    !found.fields.has(role) &&
    !beyond.every((word) => HEADS.has(word) || VP_GRADE.has(word))
  ) {
    raw = [['engineer'], ...raw.slice(1)];
  }
  // "Manager, Software Engineering" and "Engineer (Software)": the role's name comes last.
  const [first, second, ...others] = raw;
  const department = (words: string[] | undefined) =>
    words !== undefined && found.departments.has(words);
  const heading = (words: string[]) =>
    /^(manager|director|head|president|lead)$/.test(words.at(-1) ?? '') &&
    words.every((word) => HEADS.has(word));
  if (first && second && found.fields.has(first) && heading(second)) {
    // "Software Engineering - Director", as "Director, Software Engineering".
    raw = [[...first, ...second], ...others];
  } else if (first && second && department(first)) {
    // "Engineering - Director": who heads the department, written after it.
    if (heading(second)) {
      raw = [[...first, ...second], ...others];
    } else if (second.length === 1 && BARE_ROLES.has(second[0] as string)) {
      // "Engineering - Architect": the two stay apart, for the tables to say whether they
      // are one title. Not beside a team or a place ("Engineering - Payments").
      found.departments.delete(first);
    }
  } else if (first && second) {
    if (first.length === 1 && first[0] === 'associate') {
      // "Associate, Software Engineering" is a junior of what follows.
      found.levels.add('junior');
      raw = [second, ...others];
    } else if (first.length === 1 && BARE_ROLES.has(first[0] as string)) {
      raw = [[...second, ...first], ...others];
    } else if (department(second) && first.every((word) => HEADS.has(word))) {
      // "VP, Engineering" and "Senior Manager, Engineering": who heads the department.
      raw = [[...second, ...first], ...others];
    }
  }
  // Beside a part that names a role, the department says nothing of it.
  const beside = raw.some(department) && raw.some((words) => !department(words));
  if (beside) raw = raw.filter((words) => !department(words));
  // "Engineering - Security": what is left is the team's name more often than a role.
  // Only after the department: "Recruiter - Engineering" names the role first.
  const team = beside && department(first) && raw.length === 1 && raw[0]?.length === 1;
  const parts = raw
    .map((words) => comparable(words, options.joins))
    .filter((words) => words.length > 0);
  levelOfRole(raw, found);

  let level: JobLevel | undefined;
  // An intern or a trainee is one whatever else the title says ("Store Manager Trainee"). Who
  // runs the interns' programme kept the word above, and is none.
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
    ...(team ? { team: true as const } : {}),
  };
}
