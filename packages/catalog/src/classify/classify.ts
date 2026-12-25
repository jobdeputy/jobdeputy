/**
 * #376 (docs/flows/catalog.md, "Classifying a job, in code"; decision 0034, section 4): a job's
 * field, family, occupation code, level, job type and workplace, from its title and what the
 * feed gave. Lookup tables and word lists only: no network call, no AI. A title the tables
 * have takes a few hundredths of a millisecond; one that needs the closest title, up to a few
 * milliseconds.
 *
 * The steps, in order: 1. clean the title; 2. a field pack's own title rules; 3. an exact
 * match (a pack's names, then the title tables); 4. the table's closest title by its words,
 * above a threshold; 5. the source's hints; 6. otherwise `unclassified`. How a job matched
 * and how sure the match is are kept with the code, so weak matches can be found and fixed.
 *
 * A title's first part names the role ("Account Executive, Software Tools"), so steps 2 to 4
 * are asked of it before any later part. Two exceptions: a first part of one word gives way
 * to a later part of several words that is a known title ("Security - Software Engineer"),
 * and a later part of one word is a team or a place more often than a role ("…, Security"),
 * so the tables are not asked about it alone, unless a department stands first and the
 * word is a role's bare name ("Engineering - Developer"). A department and any one word after it are asked as one title
 * ("Security - Analyst").
 */
import type { JobField, JobLevel } from '@jobdeputy/shared';
import type { EmploymentType, Workplace } from '../job.js';
import { BARE_ROLES, type CleanedTitle, cleanTitle, MAX_TITLE, type TitlePlace } from './clean.js';
import { checkPack, type FieldPack, type PackField } from './pack.js';
import type { TitleEntry, TitleTable } from './table.js';
import { titleTable } from './titles.js';
import {
  comparable,
  rawWords,
  type Spellings,
  titleKey,
  titleWords,
  writtenWords,
} from './words.js';

/**
 * "Senior/Staff Engineer" is one of two levels, not the "Senior Staff" its words make: the higher
 * is kept (#1169).
 */
const higherOfTwo = (title: string): string =>
  title.replace(/\b(?:senior|sr\.?) ?\/ ?staff\b/i, 'Staff');

/**
 * "Software Engineer - Staff" and "Software Engineer (Senior Staff)" as "Staff Software Engineer"
 * and "Senior Staff Software Engineer", which the pack's levels read (#1178). Only
 * for a role of its ladder: "Network Administrator (Staff)" is a college's staff.
 */
const staffFirst = (title: string): string =>
  title.replace(
    /^(.+?)(?: ?[-\u2013\u2014|] |, | \()((?:senior |sr\.? ?)?staff)\)?(?= \(|$)/i,
    '$2 $1',
  );

/**
 * Stored with every job. Raise it when the steps, the tables or a pack change what a title
 * gets: a reclassify run (#380) then rewrites the jobs whose result changed.
 */
export const CLASSIFIER_VERSION = 25;

/** How the occupation was found: the step that decided. */
export type ClassifyMethod = 'rule' | 'exact' | 'close' | 'hint' | 'none';

export interface ClassifyInput {
  title: string;
  /** The job's places and its employer's name: a title often repeats them. */
  locations?: readonly TitlePlace[] | undefined;
  employer?: string | undefined;
  /** What the feed's own fields said; the title is read only for what they leave open. */
  employmentType?: EmploymentType | undefined;
  workplace?: Workplace | undefined;
  /** The source's own grouping: a Greenhouse department, a Workday job family. */
  hints?: readonly string[] | undefined;
}

export interface Classification {
  field: JobField;
  /** A family of the field; none for an unclassified job. */
  family?: string;
  occ: { onet?: string; isco?: string; method: ClassifyMethod; confidence: number };
  level?: JobLevel;
  grade?: string;
  employmentType?: EmploymentType;
  workplace?: Workplace;
  classifierVersion: number;
}

export interface ClassifierOptions {
  packs?: readonly FieldPack[];
  /** The title table; the one in the repo unless a test gives its own. */
  table?: TitleTable;
  /** A country pack's place names (#378). */
  isPlace?: (text: string) => boolean;
}

/** What is read of the source's hints. */
const MAX_HINTS = 20;
const MAX_HINT = 200;
/** More last words of a role's name, beside the bare roles: "Python Programmer 2". */
const ROLE_ENDS = new Set(
  'programmer tester researcher practitioner writer operator recruiter trainer instructor editor planner strategist auditor inspector nurse therapist mechanic driver clerk agent'.split(
    ' ',
  ),
);
/** A guess: a team's own entry beside an unread part, a bare role's name alone. */
const UNREAD_PART = 0.5;
/** One word before a role that names the team, though the tables know some as titles too. */
const DEPARTMENTS = new Set(
  'engineer security sale marketing finance operation product design data legal support people technology infrastructure platform research analytics commercial compliance risk growth payment it'.split(
    ' ',
  ),
);

/** How sure each step is, before what makes it less sure. */
const SURE = { rule: 0.9, alias: 0.95, exact: 0.9, close: 0.8, hint: 0.4 } as const;
/** A match on a later part of the title ("…, Payments") is less sure than on its first. */
const LATER_PART = 0.9;
/** A title with several codes of one kind is unsure which it means. */
const SEVERAL_CODES = 0.7;

const LEVELS: readonly JobLevel[] = [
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

interface Pack {
  id: PackField;
  rules: {
    family: string;
    phrase?: string[];
    all: string[];
    none: string[];
    anyOf: string[];
    anyPhrase: string[][];
    noneOf: string[][];
    onet?: string;
    isco?: string;
  }[];
  aliases: Map<string, { family: string; onet?: string; isco?: string }>;
  onet: ReadonlyMap<string, string>;
  isco: ReadonlyMap<string, string>;
  hints: { phrase: string[]; family: string }[];
  levels: {
    phrase: string[];
    text: string;
    level?: JobLevel;
    grade: boolean;
    first: boolean;
    roles?: string[];
  }[];
  /** Words that make a title another field's, whichever step would give it to the pack. */
  never: string[];
}

function has(words: readonly string[], phrase: readonly string[]): boolean {
  for (let i = 0; i + phrase.length <= words.length; i++) {
    if (phrase.every((word, k) => words[i + k] === word)) return true;
  }
  return false;
}

const round = (confidence: number) => Math.round(confidence * 100) / 100;

/**
 * A classifier over the given packs. Made once (a pack with a mistake throws here, not per
 * job) and then called for every job.
 */
export function createClassifier(
  options: ClassifierOptions = {},
): (job: ClassifyInput) => Classification {
  const table = options.table ?? titleTable();
  const joins = table.joins;
  const spellings: Spellings = new Map(
    (options.packs ?? []).flatMap((pack) =>
      Object.entries(pack.spellings ?? {}).map(([word, as]) => {
        // A spelling is looked up word by word.
        const written = writtenWords(word);
        if (written.length !== 1) {
          throw new Error(`The ${pack.id} pack: the spelling "${word}" is not one word`);
        }
        // Under the word as a title's is written: ".NET" is "net" there.
        return [written[0] as string, rawWords(as)] as const;
      }),
    ),
  );
  const words = (text: string) => titleWords(text, joins, spellings);
  const packs: Pack[] = (options.packs ?? []).map((pack) => {
    checkPack(pack);
    // And what only shows once the words are read as a title's are.
    const wrong = (what: string) => new Error(`The ${pack.id} pack: ${what}`);
    for (const rule of pack.rules) {
      const phrase = rule.phrase === undefined ? undefined : words(rule.phrase);
      const all = (rule.all ?? []).flatMap(words);
      if (phrase?.length === 0 || (phrase === undefined && all.length === 0)) {
        throw wrong(`a rule for ${rule.family} has no word a title is compared by`);
      }
      // Cleaning takes level, place and contract words out before a rule is asked.
      const cleaned = cleanTitle(rule.phrase ?? '', { joins, spellings });
      if (phrase !== undefined && titleKey(cleaned.words) !== titleKey(phrase)) {
        throw wrong(`the rule "${rule.phrase}" has a word no cleaned title keeps`);
      }
      // A phrase is looked for in one part, its words side by side.
      if (cleaned.parts.length > 1) throw wrong(`the rule "${rule.phrase}" is not one part`);
      // "X of Y" is compared as "Y X", so its words do not stay side by side in a longer title.
      if (/\b(of|to the)\b/i.test(rule.phrase ?? '')) {
        throw wrong(`the rule "${rule.phrase}" has "of" or "to the": name its words in \`all\``);
      }
    }
    for (const title of Object.keys(pack.aliases ?? {})) {
      const cleaned = cleanTitle(title, { joins, spellings });
      if (cleaned.words.length === 0 || titleKey(cleaned.words) !== titleKey(words(title))) {
        throw wrong(`the alias "${title}" has a word no cleaned title keeps`);
      }
      if (cleaned.parts.length > 1) throw wrong(`the alias "${title}" is not one part`);
    }
    for (const rule of pack.rules) {
      for (const word of [...(rule.all ?? []), ...(rule.none ?? []), ...(rule.anyOf ?? [])]) {
        // Beside words that stay, so a word that stands alone is not taken for the role.
        // Before one or after one: "Tech Lead" keeps a word "Lead Engineer" loses.
        const kept = [`widget ${word} widget`, `widget ${word}`].some((title) =>
          has(cleanTitle(title, { joins, spellings }).words, words(word)),
        );
        if (!kept) {
          throw wrong(`the word "${word}" of a rule for ${rule.family} is in no cleaned title`);
        }
      }
    }
    for (const word of pack.rules.flatMap((rule) => rule.anyOf ?? [])) {
      // "SRE" is read as "site reliability engineer": any one of its words would do.
      if (words(word).length !== 1) throw wrong(`"${word}" of a rule's \`anyOf\` is not one word`);
    }
    for (const phrase of pack.rules.flatMap((rule) => [
      ...(rule.noneOf ?? []),
      ...(rule.anyPhrase ?? []),
    ])) {
      // No word is in every title: such a phrase would switch its rule off, or always on.
      if (words(phrase).length === 0) throw wrong(`the phrase "${phrase}" of a rule has no word`);
    }
    for (const hint of pack.hints ?? []) {
      if (words(hint.phrase).length === 0) throw wrong(`the hint "${hint.phrase}" has no word`);
    }
    for (const level of pack.levels ?? []) {
      if (rawWords(level.phrase, spellings).length === 0) {
        throw wrong(`the level "${level.phrase}" has no word`);
      }
    }
    return {
      id: pack.id,
      rules: pack.rules.map((rule) => ({
        family: rule.family,
        ...(rule.phrase !== undefined ? { phrase: words(rule.phrase) } : {}),
        all: (rule.all ?? []).flatMap(words),
        none: (rule.none ?? []).flatMap(words),
        anyOf: (rule.anyOf ?? []).flatMap(words),
        anyPhrase: (rule.anyPhrase ?? []).map(words),
        noneOf: (rule.noneOf ?? []).map(words),
        ...(rule.onet !== undefined ? { onet: rule.onet } : {}),
        ...(rule.isco !== undefined ? { isco: rule.isco } : {}),
      })),
      aliases: new Map(
        Object.entries(pack.aliases ?? {}).map(([title, alias]) => [titleKey(words(title)), alias]),
      ),
      onet: new Map(Object.entries(pack.occupations.onet ?? {})),
      isco: new Map(Object.entries(pack.occupations.isco ?? {})),
      never: (pack.never ?? []).flatMap((word) => {
        const read = words(word);
        if (read.length !== 1) throw wrong(`the word "${word}" of \`never\` is not one word`);
        // As a rule's words: a word cleaning takes out of every title would refuse nothing.
        const kept = [`widget ${word} widget`, `widget ${word}`].some((title) =>
          has(cleanTitle(title, { joins, spellings }).words, read),
        );
        if (!kept) throw wrong(`the word "${word}" of \`never\` is in no cleaned title`);
        return read;
      }),
      hints: (pack.hints ?? []).map((hint) => ({
        phrase: words(hint.phrase),
        family: hint.family,
      })),
      levels: (pack.levels ?? []).map((level) => ({
        phrase: rawWords(level.phrase, spellings),
        text: level.phrase,
        ...(level.level !== undefined ? { level: level.level } : {}),
        grade: level.grade === true,
        first: level.first === true,
        ...(level.roles ? { roles: level.roles.flatMap((role) => rawWords(role, spellings)) } : {}),
      })),
    };
  });

  type Found = Pick<Classification, 'field' | 'family' | 'occ'> & { pack?: Pack };
  /** A joined word's two words. */
  const apart = new Map([...joins].map(([pair, one]) => [one, pair.split(' ')] as const));
  /** A word is in these words, or in the two words the tables write as one ("cyber security"). */
  const says = (words: readonly string[], word: string) =>
    words.some((said) => said === word || apart.get(said)?.includes(word) === true);
  /**
   * Whether the pack refuses these words: they hold one of its `never` words. Asked of the
   * part an answer is read from, so "IT Auditor" is no job of the IT field though the tables
   * hold it under a computing code, while "Software Engineer, Marketing Platform" is one.
   */
  const refuses = (pack: Pack, read: readonly string[]) =>
    pack.never.some((word) => says(read, word));

  /** The pack and family a source's hints name, if any. */
  const hinted = (
    hints: readonly string[][],
    /** The words that may refuse the pack: the title's first part. */
    title: readonly string[],
  ): { pack: Pack; family: string } | undefined => {
    for (const pack of packs) {
      if (refuses(pack, title)) continue;
      for (const hint of pack.hints) {
        if (hints.some((given) => has(given, hint.phrase))) return { pack, family: hint.family };
      }
    }
    return undefined;
  };

  /** Step 2: a pack's own rule, on one part of the title. */
  const byRule = (
    part: readonly string[],
    sure: number,
    title: readonly string[],
  ): Found | undefined => {
    for (const pack of packs) {
      if (refuses(pack, part)) continue;
      for (const rule of pack.rules) {
        if (rule.phrase !== undefined && !has(part, rule.phrase)) continue;
        if (!rule.all.every((word) => says(part, word))) continue;
        // A word the rule excludes counts wherever the title has it ("Recruiter - Backend").
        if (rule.none.some((word) => says(title, word))) continue;
        if (rule.noneOf.some((phrase) => has(title, phrase))) continue;
        if (rule.anyOf.length > 0 && !rule.anyOf.some((word) => says(title, word))) continue;
        if (rule.anyPhrase.length > 0 && !rule.anyPhrase.some((said) => has(title, said))) continue;
        // The rule's own codes. A rule that names none takes the table's for this title, when
        // they are the pack's: its codes are never mixed with a looser match's.
        const own = rule.onet !== undefined || rule.isco !== undefined;
        const entry = own ? undefined : (table.exact(part) ?? table.closest(part)?.entry);
        const onet = rule.onet ?? entry?.onet.find((code) => pack.onet.has(code));
        const isco = rule.isco ?? entry?.isco.find((code) => pack.isco.has(code));
        return {
          pack,
          field: pack.id,
          family: rule.family,
          occ: {
            ...(onet !== undefined ? { onet } : {}),
            ...(isco !== undefined ? { isco } : {}),
            method: 'rule',
            confidence: round(SURE.rule * sure),
          },
        };
      }
    }
    return undefined;
  };

  /** Step 3, first half: a pack's own name for exactly this title. */
  const byAlias = (part: readonly string[], sure: number): Found | undefined => {
    const key = titleKey(part);
    for (const pack of packs) {
      if (refuses(pack, part)) continue;
      const alias = pack.aliases.get(key);
      if (alias === undefined) continue;
      return {
        pack,
        field: pack.id,
        family: alias.family,
        occ: {
          ...(alias.onet !== undefined ? { onet: alias.onet } : {}),
          ...(alias.isco !== undefined ? { isco: alias.isco } : {}),
          method: 'exact',
          confidence: round(SURE.alias * sure),
        },
      };
    }
    return undefined;
  };

  /**
   * A table's entry as a field and family. The title's likeliest code decides; a code that is
   * a pack's but not the likeliest counts only when the source's hints name that pack.
   */
  const byEntry = (
    entry: TitleEntry,
    method: 'exact' | 'close',
    sure: number,
    hint: { pack: Pack } | undefined,
    /** The words the entry was found for. */
    read: readonly string[],
  ): Found => {
    const several = entry.onet.length > 1 || (entry.onet.length === 0 && entry.isco.length > 1);
    const confidence = round(sure * (several ? SEVERAL_CODES : 1));
    for (const pack of packs) {
      // A word the pack refuses beats a code of the tables: the title keeps the codes, and
      // is no job of the pack's field ("IT Auditor").
      if (refuses(pack, read)) continue;
      const o = entry.onet.findIndex((code) => pack.onet.has(code));
      const i = entry.isco.findIndex((code) => pack.isco.has(code));
      // The title's likeliest O*NET code says its field. Its likeliest ISCO code does only
      // where no O*NET code can: the title has none, or the pack names none.
      const likeliest = o === 0 || (i === 0 && (entry.onet.length === 0 || pack.onet.size === 0));
      if (!likeliest && !((o > 0 || i >= 0) && hint?.pack === pack)) continue;
      // The pack's own code of each kind. Where the title has none of the pack's, the title's
      // likeliest only if the pack names no codes of that kind: never another field's code
      // beside the pack's.
      const onet = o >= 0 ? entry.onet[o] : pack.onet.size === 0 ? entry.onet[0] : undefined;
      const isco = i >= 0 ? entry.isco[i] : pack.isco.size === 0 ? entry.isco[0] : undefined;
      const family = (
        o >= 0 ? pack.onet.get(onet as string) : pack.isco.get(isco as string)
      ) as string;
      return {
        pack,
        field: pack.id,
        family,
        occ: {
          ...(onet !== undefined ? { onet } : {}),
          ...(isco !== undefined ? { isco } : {}),
          method,
          confidence,
        },
      };
    }
    const [onet] = entry.onet;
    const [isco] = entry.isco;
    return {
      field: 'unclassified',
      occ: {
        ...(onet !== undefined ? { onet } : {}),
        ...(isco !== undefined ? { isco } : {}),
        method,
        confidence,
      },
    };
  };

  /** A guess: half as sure. */
  const unsure = (one: Found): Found => ({
    ...one,
    occ: { ...one.occ, confidence: round(one.occ.confidence * UNREAD_PART) },
  });

  const occupation = (cleaned: CleanedTitle, hints: readonly string[][]): Found => {
    // The part that names the role may refuse the hint; a later part says where the job is.
    const hint = hinted(hints, cleaned.parts[0] ?? cleaned.words);
    const [first, ...later] = cleaned.parts;
    /** Steps 2 and 3 for one part. The tables are not asked about a later part of one word. */
    const own = (part: readonly string[], sure: number) =>
      byRule(part, sure, cleaned.words) ?? byAlias(part, sure);
    const known = (part: readonly string[], sure: number, tables: boolean): Found | undefined => {
      const found = own(part, sure);
      if (found || !tables) return found;
      const entry = table.exact(part);
      return entry && byEntry(entry, 'exact', SURE.exact * sure, hint, part);
    };
    if (first !== undefined) {
      // The first part names the role: steps 2 and 3 for it before any later part.
      const asked = known(first, 1, true);
      // A team's name standing alone is a guess: "Engineering - Security", "Product Intern".
      const alone =
        later.length === 0 &&
        first.length === 1 &&
        asked?.pack === undefined &&
        DEPARTMENTS.has(first[0] as string) &&
        // "Engineer II" is a role as written; "Engineering" alone was a department (`team`).
        (cleaned.team === true || (first[0] !== 'engineer' && cleaned.level !== undefined));
      const role = alone && asked !== undefined ? unsure(asked) : asked;
      // "Security - Software Engineer": one word that is a department's name, or that nothing
      // knows, gives way to a later known title of several words. A known role does not
      // ("Recruiter - Software Engineering").
      const team =
        first.length === 1 &&
        (role === undefined ||
          DEPARTMENTS.has(first[0] as string) ||
          hinted([first], []) !== undefined);
      if (team) {
        for (const part of later) {
          const found = part.length > 1 ? known(part, LATER_PART, true) : undefined;
          if (found) return found;
        }
        // A department and a role's bare name are one title ("Security - Analyst"), or the
        // role stands alone ("Engineering - Developer"). What a pack knows of either comes
        // first: the lists join some pairs oddly ("Engineer and architect"). A later
        // word that is no role is never asked alone: "IT - Security" names two teams.
        if (DEPARTMENTS.has(first[0] as string)) {
          const roles = later.filter(
            (part) => part.length === 1 && BARE_ROLES.has(part[0] as string),
          );
          // The bare name alone, when no pack knows it, is a guess ("People - Partner").
          const guess = (one: Found | undefined) =>
            one === undefined || one.pack !== undefined
              ? one
              : {
                  ...one,
                  occ: { ...one.occ, confidence: round(one.occ.confidence * UNREAD_PART) },
                };
          const asked = [
            // The two as one title, whatever the later word: "Security - Tester".
            ...later
              .filter((part) => part.length === 1)
              .map((part) => known([...first, ...part], 1, true)),
            ...roles.map((part) => guess(known(part, LATER_PART, true))),
          ];
          const found = asked.find((one) => one?.pack !== undefined) ?? asked.find(Boolean);
          if (found) return found;
        }
        // And to a later part close to a pack's title ("Security - Backend Software Engineer").
        // Or close to any title, when the first word is the team and
        // not the role: "Security - Detection Engineer" is no security guard.
        const aside = DEPARTMENTS.has(first[0] as string) || hinted([first], []) !== undefined;
        let other: Found | undefined;
        for (const part of later) {
          const close = part.length > 1 ? table.closest(part) : undefined;
          if (close === undefined) continue;
          const found = byEntry(
            close.entry,
            'close',
            SURE.close * close.score * LATER_PART,
            hint,
            part,
          );
          if (found.pack !== undefined) return found;
          other ??= found;
        }
        // The team's own table entry is a guess while a later part went unread ("Security -
        // GRC Analyst"), and a later part's closest title comes before it; a pack's own rule
        // for the word still decides.
        if (aside && role?.pack === undefined) {
          if (other !== undefined) return other;
          if (role !== undefined && later.length > 0) return unsure(role);
        }
      }
      if (role) return role;
      // Step 4 for the first part. A close title that is no pack's gives way to what a pack
      // knows in a later part: its rule or name ("Founding Engineer, Machine Learning"), or
      // a title of several words with its code ("Founding Team Member - Software Engineer").
      const close = table.closest(first);
      if (close) {
        const found = byEntry(close.entry, 'close', SURE.close * close.score, hint, first);
        if (found.pack !== undefined) return found;
        for (const part of later) {
          const packs = known(part, LATER_PART, part.length > 1);
          if (packs?.pack !== undefined) return packs;
        }
        return found;
      }
    }
    for (const part of later) {
      const found = known(part, LATER_PART, part.length > 1);
      if (found) return found;
    }
    // Step 4 for the rest: the closest title of a later part, and of all the words together.
    let best: { entry: TitleEntry; sure: number; unit: readonly string[] } | undefined;
    for (const unit of later.length > 0 ? [...later, cleaned.words] : []) {
      const close = unit.length > 1 ? table.closest(unit) : undefined;
      if (close === undefined) continue;
      const sure = SURE.close * close.score * LATER_PART;
      if (best === undefined || sure > best.sure) best = { entry: close.entry, sure, unit };
    }
    if (best) return byEntry(best.entry, 'close', best.sure, hint, best.unit);
    // Step 5: what the source says of the job.
    if (hint) {
      return {
        pack: hint.pack,
        field: hint.pack.id,
        family: hint.family,
        occ: { method: 'hint', confidence: SURE.hint },
      };
    }
    return { field: 'unclassified', occ: { method: 'none', confidence: 0 } };
  };

  // What the tables or a pack know by these words: a number after them is the role's step.
  // The words as one name the tables or a pack's aliases hold: not a rule, which matches
  // a word wherever it stands ("PA - Nurse" is no title "PA Nurse" for a rule on "nurse").
  const isListed = (written: readonly string[]) => {
    const part = comparable(written, joins);
    return table.exact(part) !== undefined || byAlias(part, 1) !== undefined;
  };
  const isTitle = (written: readonly string[]) => {
    const part = comparable(written, joins);
    // A rule only for words that end in a role's name: "Backend Engineer 2", not "Python 3".
    return (
      table.exact(part) !== undefined ||
      byAlias(part, 1) !== undefined ||
      // A rule only for words that end in a role's name: "Python Programmer 2", not
      // "Python 3" or "Python Django 3".
      (part.length > 1 &&
        (BARE_ROLES.has(part[part.length - 1] as string) ||
          ROLE_ENDS.has(part[part.length - 1] as string)) &&
        byRule(part, 1, part) !== undefined)
    );
  };
  return (job) => {
    const cleaned = cleanTitle(job.title, {
      locations: job.locations,
      employer: job.employer,
      isPlace: options.isPlace,
      isTitle,
      isListed,
      joins,
      spellings,
    });
    // A hint is a department's or a family's name: short, as a title is.
    const hints = (job.hints ?? [])
      .slice(0, MAX_HINTS)
      .map((hint) => words(hint.slice(0, MAX_HINT)))
      .filter((hint) => hint.length > 0);
    const { pack, ...found } = occupation(cleaned, hints);

    // The sector's own level words, once the job's field is known.
    let { level, grade } = cleaned;
    if (pack && pack.levels.length > 0) {
      // The title's first part, for a level that names the role's last word.
      const firstPart = rawWords(
        (job.title.slice(0, MAX_TITLE).split(/\s[-–—|]\s|[,(]/)[0] ?? '').trim(),
        spellings,
      );
      const ladder = pack.levels.some((own) => own.roles?.includes(firstPart.at(-1) ?? ''));
      const whole = higherOfTwo(job.title.split(/\s+/).join(' ').trim().slice(0, MAX_TITLE));
      // As much of the title as cleaning read.
      const written = rawWords(ladder ? staffFirst(whole) : whole, spellings);
      for (const own of pack.levels) {
        const found = own.first
          ? written.length > own.phrase.length &&
            own.phrase.every((word, k) => written[k] === word) &&
            (own.roles === undefined || own.roles.includes(firstPart.at(-1) ?? ''))
          : has(written, own.phrase);
        if (!found) continue;
        if (own.grade) grade = own.text;
        if (own.level !== undefined) {
          // A step of the sector's ladder says more than a general word; otherwise the higher.
          const higher = level === undefined || LEVELS.indexOf(own.level) > LEVELS.indexOf(level);
          if (own.grade || higher) level = own.level;
        }
        break;
      }
    }
    const employmentType = job.employmentType ?? cleaned.employmentType;
    const workplace = job.workplace ?? cleaned.workplace;
    return {
      ...found,
      ...(level !== undefined ? { level } : {}),
      ...(grade !== undefined ? { grade } : {}),
      ...(employmentType !== undefined ? { employmentType } : {}),
      ...(workplace !== undefined ? { workplace } : {}),
      classifierVersion: CLASSIFIER_VERSION,
    };
  };
}
