import { TermIndex, termKey } from './match-score.js';
import { displayDates, FALLBACK_RESUME_NAME, type StructuredResume } from './resume.js';
import { plainText } from './resume-checks.js';
import {
  CLICHES,
  FIRST_PERSON,
  LONG_BULLET_WORDS,
  ODD_DATE,
  RESUME_WORDS,
  wordCount,
  YEAR,
} from './resume-rules.js';
import { holdsSkill, skillKey } from './skill-answers.js';

// #1022: what to fix in a résumé, by rules alone: no AI, nothing stored, no score. It reads the
// structured copy, not the uploaded file: the editor changes only the copy, so a finding about the
// file could never be cleared there. It gives IDs and places, never sentences: the words are the
// screen's. When a rule can't be sure (a date it can't read, a language it doesn't know) it says
// nothing. It reads only the fields named below, and none says anything about a person's age,
// looks, family or nationality.

/**
 * Every finding, with how much it matters:
 * - `fix`: something is missing or wrong, whatever the job.
 * - `improve`: right as it is, and would read better changed.
 * - `note`: worth a look; often fine as it is.
 */
export const RESUME_FINDINGS = {
  'resume-empty': 'fix',
  'contact-name-missing': 'fix',
  'contact-email-missing': 'fix',
  'contact-email-invalid': 'fix',
  'contact-phone-missing': 'fix',
  'link-invalid': 'fix',
  'skills-empty': 'fix',
  'experience-dates-missing': 'fix',
  'dates-reversed': 'fix',
  'contact-phone-unclear': 'improve',
  'contact-location-missing': 'improve',
  'summary-missing': 'improve',
  'summary-long': 'improve',
  'skills-not-listed': 'improve',
  'experience-empty': 'improve',
  'experience-dates-partial': 'improve',
  'date-unclear': 'improve',
  'date-in-future': 'improve',
  'bullets-missing': 'improve',
  'bullets-many': 'improve',
  'bullets-without-number': 'improve',
  'bullets-repeated-opening': 'improve',
  'bullet-long': 'improve',
  'bullet-weak-opening': 'improve',
  'first-person': 'improve',
  cliche: 'improve',
  'length-short': 'improve',
  'length-long': 'improve',
  'contact-links-missing': 'note',
  'skills-not-shown': 'note',
  'employment-gap': 'note',
  'employment-overlap': 'note',
  'education-empty': 'note',
  'education-dates-missing': 'note',
} as const satisfies Record<string, 'fix' | 'improve' | 'note'>;

export type ResumeFindingId = keyof typeof RESUME_FINDINGS;
export type FindingSeverity = 'fix' | 'improve' | 'note';

/** The résumé's sections in the order the files show them, then the résumé as a whole. */
export const FINDING_SECTIONS = [
  'contact',
  'summary',
  'skills',
  'experience',
  'education',
  'certifications',
  'projects',
  'resume',
] as const;
export type FindingSection = (typeof FINDING_SECTIONS)[number];

/** The place in the structured copy, by its own indexes (from 0). No `where`: the whole section. */
export interface FindingPlace {
  /** The entry in its section's list; in `skills` the group; in the contact's links the link. */
  entryIndex?: number;
  /** The entry's bullet; in `skills` the group's item. */
  bulletIndex?: number;
  /** The field to change, by its name in the structured copy. */
  field?:
    | 'name'
    | 'email'
    | 'phone'
    | 'location'
    | 'links'
    | 'link'
    | 'start'
    | 'end'
    | 'bullets'
    | 'items';
}

/** The numbers and names a finding's words need; each only on the findings that say so. */
export interface FindingData {
  /** How many bullets, or skills (`names` holds the first few of them). */
  count?: number;
  /** Out of how many bullets. */
  of?: number;
  words?: number;
  /** The limit gone past (words or bullets), or for `length-short` not reached. */
  limit?: number;
  months?: number;
  /** The other job of a gap or an overlap, in `experience`. */
  otherEntryIndex?: number;
  /** The repeated opening word, or the phrase found, in lower case. */
  phrase?: string;
  names?: string[];
}

export interface ResumeFinding {
  id: ResumeFindingId;
  severity: FindingSeverity;
  section: FindingSection;
  where?: FindingPlace;
  data?: FindingData;
}

export interface ResumeFindings {
  /** By severity, then in the résumé's own order; at most `MAX_FINDINGS`. */
  findings: ResumeFinding[];
  /** All that were found: their sum is more than the list's length when the cap cut it. */
  counts: Record<FindingSeverity, number>;
}

export interface ResumeFindingsOptions {
  /** The clock, for dates in the future and jobs that go on. */
  now: Date;
  /**
   * The skills a text names, for "shown but not listed": the caller's list of names
   * (`wordListSkills` in `@jobdeputy/catalog/skill-keywords`), as this package holds none.
   * Without it that one check is left out.
   */
  skillsIn?: (text: string) => readonly string[];
}

export const MAX_FINDINGS = 50;
/** Three or four lines at the top; a longer summary is skimmed. */
export const LONG_SUMMARY_WORDS = 80;
/** More bullets than this under one job hide the best ones. */
export const MANY_BULLETS = 8;
/** This many bullets of one entry opening with the same word read as a list, not as work done. */
const REPEATED_OPENINGS = 3;
/** A gap of this many whole months or more between two jobs is one a reader may ask about. */
export const LONG_GAP_MONTHS = 6;
/** Two jobs sharing less than this are a handover, not an overlap. */
const OVERLAP_MONTHS = 3;
const MAX_NAMES = 10;

/**
 * How much is read, all well above what a valid copy may hold (`structuredResume`), so every valid
 * copy is read whole and an absurd one costs no more than these.
 */
const READ = { list: 40, text: 1000, section: 100_000, skills: 200, skill: 100 } as const;

/** Openings that say what the job was, not what the person did. */
const WEAK_OPENING =
  /^(responsible for|duties included|worked on|helped (?:with|to)|assisted (?:with|in)|involved in|participated in|tasked with)\b/i;
/** The "I" that isn't the person: I/O, A.I., "Phase I". */
const OTHER_I =
  /\bI(?=[/&])|(?<=[./&])I\b|\b(?:phase|type|class|level|tier|part|stage|grade) I\b/gi;
/** Two of these somewhere: the résumé is in English ("me" and "I" are words elsewhere too). */
const ENGLISH = [/\bthe\b/i, /\band\b/i, /\bwith\b/i, /\bfor\b/i, /\bfrom\b/i, /\bof\b/i];
/** Scripts written without spaces: their words can't be counted by them. */
const NO_SPACES =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** A letter the match score's tokens can't hold. */
const NOT_LATIN = /[^\p{Script=Latin}\P{L}]/u;
/**
 * A number (not a digit inside a name such as S3 or p99, as the honesty checks read them), one
 * written out, or a word that is one. In any script's digits.
 */
const NUMBER =
  /(?<![A-Za-z0-9])\p{Nd}|\b(?:two|three|four|five|six|seven|eight|nine|ten|dozens?|hundreds?|thousands?|millions?|half|halved|twice|doubled|tripled|quadrupled)\b/iu;
/** Spoken languages are rarely named in a job's bullets, so "not shown" says nothing of them. */
const SPOKEN = new Set(
  (
    'arabic bengali cantonese chinese czech danish dutch english finnish french german greek ' +
    'gujarati hebrew hindi hungarian indonesian italian japanese kannada korean malay malayalam ' +
    'mandarin marathi norwegian persian polish portuguese punjabi romanian russian spanish ' +
    'swahili swedish tamil telugu thai turkish ukrainian urdu vietnamese welsh'
  ).split(' '),
);

type Loose = Record<string, unknown>;
interface Item {
  index: number;
  text: string;
}
interface Entry {
  index: number;
  /** Its own lines (title, employer, school, …), without the bullets and the dates. */
  lines: string[];
  employer: string;
  link: string;
  start: string;
  end: string;
  bullets: Item[];
}

/** A field as the files show it: plain text, no invisible marks; '' for anything but text. */
function read(value: unknown, max: number = READ.text): string {
  if (typeof value !== 'string') return '';
  return plainText(value.slice(0, max))
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .trim();
}

const loose = (value: unknown): Loose =>
  typeof value === 'object' && value !== null ? (value as Loose) : {};

/** A list's first items with their own indexes, whatever it holds. */
function listed(value: unknown): { index: number; value: unknown }[] {
  if (!Array.isArray(value)) return [];
  return Array.from({ length: Math.min(value.length, READ.list) }, (_, index) => ({
    index,
    value: value[index],
  }));
}

/** Blank ones are left out, as in the files. */
const texts = (value: unknown): Item[] =>
  listed(value)
    .map((item) => ({ index: item.index, text: read(item.value) }))
    .filter((item) => item.text !== '');

/** A section's entries that say something, until `READ.section` characters are read. */
function entries(value: unknown, lines: string[], bullets?: string): Entry[] {
  const out: Entry[] = [];
  let left: number = READ.section;
  for (const { index, value: raw } of listed(value)) {
    if (left <= 0) break;
    const e = loose(raw);
    const entry: Entry = {
      index,
      lines: lines.map((key) => read(e[key])).filter(Boolean),
      employer: read(e.employer),
      link: read(e.link),
      start: read(e.start ?? e.date),
      end: read(e.end),
      bullets: bullets ? texts(e[bullets]) : [],
    };
    const size = wordsOf(entry).join('').length;
    left -= size;
    if (size > 0) out.push(entry);
  }
  return out;
}

const wordsOf = (e: Entry) => [...e.lines, e.link, e.start, e.end, ...e.bullets.map((b) => b.text)];

/** Months as one count. A date that says only its year may be any month of it: `lo` to `hi`. */
interface Months {
  lo: number;
  hi: number;
}
const MONTH_NAMES = 'JanFebMarAprMayJunJulAugSepOctNovDec';
const NOW = /\b(present|current|now|today|ongoing)\b/i;
const YEARS = new RegExp(YEAR.source, 'g');

/** What a date (as the files show it) surely says; undefined when it can't be read. */
function monthsOf(shown: string, now: number): Months | undefined {
  const named = /^([A-Z][a-z]{2}) (\d{4})$/.exec(shown);
  const month = named ? MONTH_NAMES.indexOf(named[1] as string) / 3 : -1;
  if (named && Number.isInteger(month) && month >= 0) {
    const at = Number(named[2]) * 12 + month;
    return { lo: at, hi: at };
  }
  const years = (shown.match(YEARS) ?? []).map(Number);
  const present = NOW.test(shown);
  if (years.length === 0) return present ? { lo: now, hi: now } : undefined;
  // "2019/20" and "2008-09" run into the next year.
  const into = /\b(?:19|20)\d{2}\s*[-–/]\s*\d{2}\b/.test(shown) ? 12 : 0;
  const lo = Math.min(...years) * 12;
  const hi = Math.max(...years) * 12 + 11 + into;
  return { lo, hi: present ? Math.max(hi, now) : hi };
}

/** One field that holds both dates: "2019 – 2021", "Jan–Mar 2021", "2020 to now". */
function isSpan(shown: string): boolean {
  const years = shown.match(YEARS)?.length ?? 0;
  return (
    years > 1 ||
    (years === 1 &&
      (NOW.test(shown) ||
        /\p{L}\s*(?:[-–—]|\bto\b)\s*\p{L}/u.test(shown) ||
        /\b(?:19|20)\d{2}\s*[-–/]\s*\d{2}\b/.test(shown)))
  );
}

/** Whether an address opens as a web page once `https://` is put before it, as résumés leave out. */
function isWebAddress(link: string): boolean {
  if (/\s/.test(link)) return false;
  const full = /^https?:\/\//i.test(link)
    ? link
    : /^[a-z][a-z\d+.-]*:(?!\d)/i.test(link)
      ? '' // another scheme (mailto:, file:)
      : `https://${link}`;
  if (!URL.canParse(full)) return false;
  const { hostname, username } = new URL(full);
  return username === '' && /\.(?:[a-z]{2,}|xn--[a-z\d-]+)$/.test(hostname);
}

/** What to fix in a résumé's structured copy. Never throws, whatever the copy holds. */
export function resumeFindings(
  resume: StructuredResume | null | undefined,
  { now, skillsIn }: ResumeFindingsOptions,
): ResumeFindings {
  const found: ResumeFinding[] = [];
  const add = (
    id: ResumeFindingId,
    section: FindingSection,
    where?: FindingPlace,
    data?: FindingData,
  ) =>
    found.push({
      id,
      severity: RESUME_FINDINGS[id],
      section,
      ...(where ? { where } : {}),
      ...(data ? { data } : {}),
    });

  const copy = loose(resume);
  const c = loose(copy.contact);
  const name = read(c.name);
  const contact = {
    name: name === FALLBACK_RESUME_NAME ? '' : name,
    headline: read(c.headline),
    email: read(c.email),
    phone: read(c.phone),
    location: read(c.location),
  };
  const links = texts(c.links);
  const summary = read(copy.summary);
  const skills = listed(copy.skills)
    .flatMap(({ index: entryIndex, value }) =>
      listed(loose(value).items).map((item) => ({
        entryIndex,
        bulletIndex: item.index,
        name: read(item.value, READ.skill),
      })),
    )
    .filter((skill) => skill.name !== '')
    .slice(0, READ.skills);
  const experience = entries(copy.experience, ['title', 'employer', 'location'], 'bullets');
  const education = entries(copy.education, ['degree', 'field', 'school'], 'details');
  const certifications = entries(copy.certifications, ['name', 'issuer']);
  const projects = entries(copy.projects, ['name'], 'bullets');

  const written = [
    ...Object.values(contact),
    ...links.map((l) => l.text),
    summary,
    ...skills.map((s) => s.name),
    ...[...experience, ...education, ...certifications, ...projects].flatMap(wordsOf),
  ].filter(Boolean);
  if (written.length === 0) {
    add('resume-empty', 'resume');
    return sorted(found);
  }

  // Contact: a reader who likes the résumé has to be able to answer, and an ATS files the
  // application under these fields.
  if (!contact.name) add('contact-name-missing', 'contact', { field: 'name' });
  if (!contact.email) add('contact-email-missing', 'contact', { field: 'email' });
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@.]+$/.test(contact.email)) {
    // One address and nothing else: a reply to anything more or less bounces.
    add('contact-email-invalid', 'contact', { field: 'email' });
  }
  if (!contact.phone) add('contact-phone-missing', 'contact', { field: 'phone' });
  else if ((contact.phone.match(/\p{Nd}/gu) ?? []).length < 7) {
    // Fewer digits than any full number: part of it was probably lost in reading the file.
    add('contact-phone-unclear', 'contact', { field: 'phone' });
  }
  // Recruiters search by place, and many jobs are open only to people near them.
  if (!contact.location) add('contact-location-missing', 'contact', { field: 'location' });
  // A profile or a portfolio lets a reader see more; plenty of good résumés have none.
  if (links.length === 0) add('contact-links-missing', 'contact', { field: 'links' });
  for (const link of links) {
    // A link that opens nothing looks careless, and the reader can't ask for the right one.
    if (!isWebAddress(link.text)) {
      add('link-invalid', 'contact', { field: 'links', entryIndex: link.index });
    }
  }

  // Summary: the lines read first. Without one a reader has to work out what the person does.
  if (!summary) add('summary-missing', 'summary');
  else if (wordCount(summary) > LONG_SUMMARY_WORDS) {
    add('summary-long', 'summary', undefined, {
      words: wordCount(summary),
      limit: LONG_SUMMARY_WORDS,
    });
  }

  // Wording, wherever the person writes sentences.
  const sentences = [...experience, ...projects].flatMap((e) => e.bullets.map((b) => b.text));
  const prose = [summary, ...sentences].join('\n');
  const english = ENGLISH.filter((word) => word.test(prose)).length >= 2;
  const wording = (text: string, section: FindingSection, where?: FindingPlace) => {
    // A résumé is already about the person: "I" and "my" only take up room.
    if (english && FIRST_PERSON.test(text.replace(OTHER_I, '')))
      add('first-person', section, where);
    const weak = where && WEAK_OPENING.exec(text)?.[1]?.toLowerCase();
    if (weak) {
      add('bullet-weak-opening', section, where, { phrase: weak });
      return;
    }
    // Anyone can write these, so they say nothing about this person.
    const lower = text.toLowerCase();
    const phrase = CLICHES.find((one) => lower.includes(one));
    if (phrase) add('cliche', section, where, { phrase });
  };
  if (summary) wording(summary, 'summary');

  for (const [section, list] of [
    ['experience', experience],
    ['projects', projects],
  ] as const) {
    for (const entry of list) {
      const entryIndex = entry.index;
      const where: FindingPlace = { entryIndex, field: 'bullets' };
      const { bullets } = entry;
      if (entry.link && !isWebAddress(entry.link)) {
        add('link-invalid', section, { entryIndex, field: 'link' });
      }
      // A title alone doesn't say what the person did there.
      if (bullets.length === 0) {
        add('bullets-missing', section, where);
        continue;
      }
      if (bullets.length > MANY_BULLETS) {
        add('bullets-many', section, where, { count: bullets.length, limit: MANY_BULLETS });
      }
      // A number shows how big the work was. As the public check: most should have one, not all.
      const without = bullets.filter((b) => !NUMBER.test(b.text)).length;
      if (without > bullets.length / 2) {
        add('bullets-without-number', section, where, { count: without, of: bullets.length });
      }
      const openings = new Map<string, number>();
      for (const { index: bulletIndex, text } of bullets) {
        const at: FindingPlace = { entryIndex, bulletIndex };
        const words = wordCount(text);
        if (words > LONG_BULLET_WORDS) {
          add('bullet-long', section, at, { words, limit: LONG_BULLET_WORDS });
        }
        wording(text, section, at);
        const first = /^\p{L}[\p{L}\p{M}'’-]*/u.exec(text)?.[0].toLowerCase();
        if (first && !NO_SPACES.test(first)) openings.set(first, (openings.get(first) ?? 0) + 1);
      }
      for (const [phrase, count] of openings) {
        if (count >= REPEATED_OPENINGS) {
          add('bullets-repeated-opening', section, where, { phrase, count, of: bullets.length });
        }
      }
    }
  }

  skillFindings();
  dateFindings();

  // A student may have no jobs and an engineer no degree; an ATS leaves the fields blank.
  if (experience.length === 0) add('experience-empty', 'experience');
  if (education.length === 0) add('education-empty', 'education');

  // Length, by the public check's own limits. Pages can't be told from the copy: the layout, and
  // so what fits on one, is each design's.
  if (!written.some((text) => NO_SPACES.test(text))) {
    const words = written.reduce((sum, text) => sum + wordCount(text), 0);
    if (words < RESUME_WORDS.min) {
      add('length-short', 'resume', undefined, { words, limit: RESUME_WORDS.min });
    } else if (words > RESUME_WORDS.max) {
      add('length-long', 'resume', undefined, { words, limit: RESUME_WORDS.max });
    }
  }
  return sorted(found);

  /** Names are compared as the match score compares them ("K8s" is "Kubernetes"). */
  function skillFindings() {
    // Recruiters filter on skills, and an ATS looks for them in this section first.
    if (skills.length === 0) {
      add('skills-empty', 'skills');
      return;
    }
    // Nothing shows a skill where no entry says what was done: `bullets-missing` says that.
    if (sentences.length === 0) return;
    const shown = [
      ...[...experience, ...projects].flatMap((e) => [...e.lines, ...e.bullets.map((b) => b.text)]),
      ...education.flatMap((e) => [...e.lines, ...e.bullets.map((b) => b.text)]),
      ...certifications.flatMap((e) => e.lines),
    ].join('\n');
    // A skill no entry mentions is only a claim: a reader looks for where it was used.
    const index = new TermIndex(shown);
    const seen = new Set<string>();
    const unshown = skills.filter(({ name: skill }) => {
      // "AWS (Lambda, S3)" is AWS; a capital first, as `skillKey` reads a name.
      const bare = skill.replace(/\([^()]*\)/g, ' ').trim() || skill;
      const term = bare.charAt(0).toUpperCase() + bare.slice(1);
      const key = skillKey(bare);
      if (seen.has(key)) return false;
      seen.add(key);
      return (
        termKey(term) !== '' &&
        !NOT_LATIN.test(term) &&
        !SPOKEN.has(/^\p{L}*/u.exec(term.toLowerCase())?.[0] ?? '') &&
        !index.has(term)
      );
    });
    const first = unshown[0];
    if (first) {
      add(
        'skills-not-shown',
        'skills',
        { entryIndex: first.entryIndex, bulletIndex: first.bulletIndex, field: 'items' },
        { count: unshown.length, names: unshown.slice(0, MAX_NAMES).map((s) => s.name) },
      );
    }
    // The reverse: used at work, yet a search of the skills section doesn't find it.
    if (!skillsIn) return;
    const holds = holdsSkill(skills.map((s) => s.name));
    const unlisted = [...new Set(skillsIn(sentences.join('\n')))].filter((skill) => !holds(skill));
    if (unlisted.length > 0) {
      add('skills-not-listed', 'skills', undefined, {
        count: unlisted.length,
        names: unlisted.slice(0, MAX_NAMES),
      });
    }
  }

  function dateFindings() {
    // The month it already is somewhere on Earth: tomorrow there is not the future.
    const today = new Date(now.getTime() + 14 * 60 * 60 * 1000);
    const month = today.getUTCFullYear() * 12 + today.getUTCMonth();
    /** Each job's months, both ends known and in order; undefined when any job's aren't. */
    const jobs: { index: number; employer: string; start: Months; end: Months }[] = [];
    let jobsKnown = true;
    const covered: { start: number; end: number }[] = [];

    for (const [section, list] of [
      ['experience', experience],
      ['education', education],
    ] as const) {
      const isJob = section === 'experience';
      for (const entry of list) {
        const entryIndex = entry.index;
        const [from = '', to = ''] = displayDates(entry.start, entry.end);
        if (!from && !to) {
          // An ATS works out years of experience from these. A degree's date is the person's
          // choice (many leave it out), so there it is only a note.
          add(isJob ? 'experience-dates-missing' : 'education-dates-missing', section, {
            entryIndex,
            field: isJob ? 'start' : 'end',
          });
          if (isJob) jobsKnown = false;
          continue;
        }
        const span = !to && isSpan(from) ? from : !from && isSpan(to) ? to : '';
        if (isJob && !span && (!from || !to)) {
          // One date alone: a reader can't tell whether the job ended, or how long it took.
          add('experience-dates-partial', section, { entryIndex, field: from ? 'end' : 'start' });
        }
        for (const [field, shown] of [
          ['start', from],
          ['end', to],
        ] as const) {
          // '19 or 01/19: an ATS may take the year for a day or a month.
          if (ODD_DATE.test(shown)) add('date-unclear', section, { entryIndex, field });
        }
        const start = monthsOf(span || from, month);
        const end = monthsOf(span || to, month);
        const reversed = !span && start && end && end.hi < start.lo;
        // One of the two is a slip, and an ATS counts the job as no time at all, or drops it.
        if (reversed) add('dates-reversed', section, { entryIndex, field: 'end' });
        if (isJob) {
          // Usually a slip in the year. Not for a degree: its expected end is often ahead.
          if (start && start.lo > month)
            add('date-in-future', section, { entryIndex, field: 'start' });
          else if (end && end.lo > month)
            add('date-in-future', section, { entryIndex, field: 'end' });
          if (start && end && !reversed) {
            jobs.push({ index: entryIndex, employer: entry.employer.toLowerCase(), start, end });
          } else jobsKnown = false;
        } else if ((start || end) && !reversed) {
          const [a, b] = [start ?? end, end ?? start] as [Months, Months];
          covered.push({ start: a.lo, end: b.hi });
        }
      }
    }

    // Two jobs at once are common (part-time work, a business on the side); a slip in a date looks
    // the same. Two roles at one employer are a promotion, not an overlap.
    let longest: (typeof jobs)[number] | undefined;
    for (const job of [...jobs].sort((a, b) => a.start.hi - b.start.hi)) {
      if (longest && longest.employer !== job.employer) {
        const months = Math.min(longest.end.lo, job.end.lo) - job.start.hi + 1;
        if (months >= OVERLAP_MONTHS) {
          add(
            'employment-overlap',
            'experience',
            { entryIndex: job.index, field: 'start' },
            { months, otherEntryIndex: longest.index },
          );
        }
      }
      if (!longest || job.end.lo > longest.end.lo) longest = job;
    }

    // A reader may ask about a long gap, so better to know it shows. Only between two jobs, only
    // with every job's dates read, and never over a time of study the résumé already gives.
    if (!jobsKnown) return;
    const times = [
      ...covered.map((time) => ({ ...time, job: undefined })),
      ...jobs.map((job) => ({ start: job.start.lo, end: job.end.hi, job: job.index })),
    ].sort((a, b) => a.start - b.start);
    let until = Number.NEGATIVE_INFINITY;
    let last: { end: number; job: number } | undefined;
    for (const { start, end, job } of times) {
      const months = start - until - 1;
      if (job !== undefined && last && months >= LONG_GAP_MONTHS) {
        add(
          'employment-gap',
          'experience',
          { entryIndex: job, field: 'start' },
          { months, otherEntryIndex: last.job },
        );
      }
      until = Math.max(until, end);
      if (job !== undefined && (!last || end > last.end)) last = { end, job };
    }
  }
}

const SEVERITIES: readonly FindingSeverity[] = ['fix', 'improve', 'note'];

/** By severity, then the résumé's own order (an entry before its bullets), then the cap. */
function sorted(found: ResumeFinding[]): ResumeFindings {
  const counts = { fix: 0, improve: 0, note: 0 };
  for (const { severity } of found) counts[severity] += 1;
  const place = (f: ResumeFinding) => [
    SEVERITIES.indexOf(f.severity),
    FINDING_SECTIONS.indexOf(f.section),
    f.where?.entryIndex ?? -1,
    f.where?.bulletIndex ?? -1,
  ];
  const findings = found
    .map((finding) => ({ finding, at: place(finding) }))
    .sort((a, b) => a.at.reduce((by, n, i) => by || n - (b.at[i] as number), 0))
    .slice(0, MAX_FINDINGS)
    .map(({ finding }) => finding);
  return { findings, counts };
}
