import { TermIndex } from '@jobdeputy/shared/match-score';
import { bullets, jobKeywords, MAX_ATS_TEXT } from './ats-check.ts';
import { markName, type NameMark, readNames, withoutMarks } from './letter-names.ts';

/**
 * #773: the free cover letter on `/cover-letter`. Plain code in the browser, no AI and no request,
 * like the ATS checker (ats-check.ts): the post's role, company and keywords, the résumé's name,
 * contact and lines, and our own sentences (copy `coverLetterPage.tones`) with slots. It never
 * invents experience: a skill is written about only when the résumé names it, with the résumé's
 * own line that shows it; anything it can't know is left as a `[gap]` for the person to fill in.
 */

export type Tone = 'formal' | 'warm' | 'short';
export const TONES: readonly Tone[] = ['formal', 'warm', 'short'];

/** Letters a signed-out visitor gets, counted in their browser (a soft limit, as #561's). */
export const FREE_COVER_LETTERS = 3;
const COUNT_KEY = 'jd.coverLetters';

/** Letters this browser has made while signed out (0 when storage is unavailable). */
export function usedCoverLetters(
  store: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage,
): number {
  try {
    const n = Number.parseInt(store?.getItem(COUNT_KEY) ?? '0', 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Counts one more signed-out letter. */
export function countCoverLetter(
  store: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage,
): number {
  const next = usedCoverLetters(store) + 1;
  try {
    store?.setItem(COUNT_KEY, String(next));
  } catch {
    // Private browsing without storage: the letter is still made.
  }
  return next;
}

/** One tone's sentences. `{slot}`s are filled; a sentence whose fact is missing is not used. */
export interface ToneCopy {
  /**
   * Names the role and the company, and may say the experience fits: #911, only when the résumé
   * shows most of what the post asks for and no required skill is missing. Slots: {role}, {company}.
   */
  opening: string;
  /** The same with no claim about experience: no résumé, or one that shows little of the post. */
  openingPost: string;
  /** The person now, from the résumé's latest title, saying it fits the role (#911: only when it does). Slot: {title}. */
  current: string;
  /** The same, the title only: no claim that the work fits. Slot: {title}. */
  currentPlain: string;
  /** One per matched skill, with the résumé's line that shows it. Slots: {skill}, {evidence}. */
  skill: string;
  /** Matched skills with no line to quote: named together. Slot: {skills}. */
  skillsListed: string;
  /** The one required skill the résumé doesn't show: the person writes how they meet it. */
  gap: string;
  /** Slots: {company}. */
  closing: string;
}
export type Part = 'opening' | 'current' | 'skills' | 'gap' | 'closing';

/** Each tone's shape (not words, so not in copy): its skill sentences, and its paragraphs' parts. */
export const TONE_SHAPES: Record<Tone, { skills: number; layout: readonly (readonly Part[])[] }> = {
  formal: { skills: 3, layout: [['opening'], ['current', 'skills'], ['gap'], ['closing']] },
  warm: { skills: 3, layout: [['opening'], ['current', 'skills'], ['gap'], ['closing']] },
  short: { skills: 2, layout: [['opening', 'current'], ['skills', 'gap'], ['closing']] },
};

/** What the gaps say until the person writes them (copy `coverLetterPage.gaps`). */
export interface GapCopy {
  company: string;
  role: string;
  /** Slot: {skill}. */
  skill: string;
  /** With no résumé, one per skill the post asks for. Slot: {skill}. */
  fromPost: string;
  name: string;
}

export interface DraftFacts {
  name: string | null;
  email: string | null;
  phone: string | null;
  linkedin: string | null;
  role: string | null;
  company: string | null;
  /** The company as the post states it, whatever the person changed it to. */
  readCompany: string | null;
  title: string | null;
  /** Skills the post asks for that the résumé names, required first. */
  matched: string[];
  /** The first required skill the résumé doesn't name. */
  missing: string | null;
  /** Every skill the post asks for, required first. */
  skills: string[];
  /** For the deputy's log: how many skills the post asks for, and the résumé's words. */
  asked: number;
  words: number;
  /** The skills the letter backs with the résumé's own line. */
  quoted: string[];
}

export interface Draft {
  facts: DraftFacts;
  paragraphs: string[];
  /** #943: where the paragraphs, joined by a blank line, name the company and the role. */
  names: readonly NameMark[];
  /** The gaps still in the paragraphs, as written there (`[…]`). */
  gaps: string[];
}

const GAP = /\[[^\]\n]{1,80}\]/g;
/** The gaps still in a letter's text. */
export function gapsIn(paragraphs: readonly string[]): string[] {
  return paragraphs.flatMap((p) => p.match(GAP) ?? []);
}
/** A letter's text with its gaps taken out: what the person has written so far. */
export const withoutGaps = (text: string) => text.replace(GAP, ' ');

const EMAIL = /[^\s@|,;<>()]+@[^\s@|,;<>()]+\.[a-z]{2,}/i;
const PHONE = /\+?\d[\d\s().-]{7,}\d/;
const LINKEDIN = /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[\w-]+\/?/i;
const NAME = /^[\p{Lu}][\p{L}'’.-]*( [\p{Lu}][\p{L}'’.-]*){1,3}$/u;
const TITLE =
  /\b(engineer|developer|manager|designer|analyst|lead|director|consultant|specialist|architect|scientist|intern|administrator|officer|coordinator|associate|head of)\b/i;
const HEADING = /^(summary|profile|experience|work experience|education|skills|projects|contact)$/i;

const lines = (text: string) =>
  text
    .slice(0, MAX_ATS_TEXT)
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

/** The résumé's facts: the name (its first line, when it reads as one), contact, latest title. */
function resumeFacts(resume: string) {
  const all = lines(resume);
  const first = all[0] ?? '';
  const name = NAME.test(first) && !TITLE.test(first) ? first : null;
  // The latest title: the first short line under Experience that names a job, else anywhere.
  const at = all.findIndex((l) => /^(work |professional )?experience$/i.test(l));
  const titled = (l: string) =>
    TITLE.test(l) && l.split(' ').length <= 8 && !/[.!?]$/.test(l) && !HEADING.test(l);
  const title =
    (at >= 0 ? all.slice(at + 1).find(titled) : undefined) ?? all.slice(1).find(titled) ?? null;
  return {
    name,
    email: EMAIL.exec(resume)?.[0] ?? null,
    phone: PHONE.exec(resume)?.[0]?.trim() ?? null,
    linkedin: LINKEDIN.exec(resume)?.[0] ?? null,
    // "Senior Engineer, Acme · 2021 – now" → "Senior Engineer".
    title: title ? (title.split(/\s[|·–—-]\s|,\s|\s(?:at|@)\s/)[0]?.trim() ?? null) : null,
  };
}

/** A company's name, as posts write it: "Company: X", "About X", "X is a/an/the …", "at X". */
const COMPANY_PATTERNS: RegExp[] = [
  /^(?:company|employer|organi[sz]ation)\s*[:：]\s*(.{2,60})$/im,
  /^about\s+(?!the role|the job|you|us\b|this)([\p{Lu}][\p{L}\d&.'’ -]{1,50}?)\s*[:：]?$/imu,
  /^([\p{Lu}][\p{L}\d&.'’-]*(?: [\p{Lu}][\p{L}\d&.'’-]*){0,3}) is (?:a|an|the|hiring|building|on a mission)\b/mu,
  /\b(?:[Jj]oin|at)\s+([\p{Lu}][\p{L}\d&.'’-]*(?: [\p{Lu}][\p{L}\d&.'’-]*){0,3})(?=[,.!]|\s(?:as|and|we|to|in|where|is)\b)/u,
];
const NOT_COMPANY = /^(the|our|a|an|we|you|this|team|remote|london|new york|home)$/i;

/**
 * The role as the post states it: "Job title: …", "hiring a …", "join us as a …", or a short
 * title-case first line. Only when the keyword list (`jobKeywords`) knows no title.
 */
const ROLE_PATTERNS: RegExp[] = [
  /^(?:job title|title|role|position)\s*[:：]\s*(.{2,80})$/im,
  /\b(?:hiring|looking for|seeking)\s+(?:an?|our next|a new)\s+([\p{Lu}][\p{L}\d/&+.'’ -]{2,60}?)(?=\s+(?:to|who|with|in|at|for|on)\b|[,.!\n]|$)/mu,
  /\b(?:join (?:us|our team|the team) as)\s+(?:an?\s+)?([\p{Lu}][\p{L}\d/&+.'’ -]{2,60}?)(?=[,.!\n]|\s(?:and|to|in|at)\b|$)/mu,
];
const FIRST_LINE_ROLE =
  /^(?:senior |junior |lead |staff |principal )?[\p{Lu}][\p{L}/&+.'’-]*(?: [\p{Lu}][\p{L}/&+.'’-]*){0,4}$/u;

function roleIn(post: string): string | null {
  const [labelled, ...others] = ROLE_PATTERNS;
  const stated = labelled
    ?.exec(post)?.[1]
    ?.trim()
    .replace(/[.,:;]+$/, '');
  if (stated) return stated;
  const known = jobKeywords(post).find((k) => k.kind === 'title')?.term;
  if (known) return known;
  for (const re of others) {
    const found = re
      .exec(post)?.[1]
      ?.trim()
      .replace(/[.,:;]+$/, '');
    if (found) return found;
  }
  const first =
    post
      .split(/\r?\n/)
      .find((l) => l.trim())
      ?.trim() ?? '';
  return first.length <= 50 && FIRST_LINE_ROLE.test(first) ? first : null;
}

function postFacts(post: string) {
  const role = roleIn(post.slice(0, MAX_ATS_TEXT));
  let company: string | null = null;
  for (const re of COMPANY_PATTERNS) {
    const found = re
      .exec(post.slice(0, MAX_ATS_TEXT))?.[1]
      ?.trim()
      .replace(/[.,:;]+$/, '');
    if (found && !NOT_COMPANY.test(found) && found !== role) {
      company = found;
      break;
    }
  }
  return { role, company };
}

const fillSlots = (template: string, slots: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => slots[key] ?? all);

/** A line of the résumé that shows the skill, cut to a sentence's length, or null. */
function evidenceFor(skill: string, resumeLines: string[]): string | null {
  const line = resumeLines.find((l) => new TermIndex(l).has(skill));
  if (!line) return null;
  const cut = line.length > 180 ? `${line.slice(0, 177).replace(/\s+\S*$/, '')}…` : line;
  // As part of our sentence: no closing stop, and a lower-case first letter unless it's a name.
  const body = cut.replace(/[.;]+$/, '');
  return /^[A-Z][a-z]/.test(body) ? body[0]?.toLowerCase() + body.slice(1) : body;
}

/** A tone's paragraphs from its sentences, with where they name the company and the role. */
function putTogether(
  layout: readonly (readonly Part[])[],
  sentences: Record<Part, string[]>,
): Omit<Draft, 'facts'> {
  const marked = layout
    .map((parts) =>
      parts
        .flatMap((p) => sentences[p])
        .join(' ')
        .trim(),
    )
    .filter(Boolean);
  const paragraphs = marked.map(withoutMarks);
  return { paragraphs, names: readNames(marked.join('\n\n')).names, gaps: gapsIn(paragraphs) };
}

/**
 * The draft letter, from a résumé's text and a post's, in a tone. `edits` (company, role) win
 * over what was read, so a person's own fix is kept when the tone changes: one they emptied is a
 * blank again, not what was read.
 */
export function draftLetter(
  resumeText: string,
  postText: string,
  toneId: Tone,
  tone: ToneCopy,
  gaps: GapCopy,
  edits: { company?: string; role?: string } = {},
): Draft {
  const resume = withoutMarks(resumeText.slice(0, MAX_ATS_TEXT));
  const post = withoutMarks(postText.slice(0, MAX_ATS_TEXT));
  const person = resumeFacts(resume);
  const read = postFacts(post);
  const role = edits.role === undefined ? read.role : edits.role.trim() || null;
  const company = edits.company === undefined ? read.company : edits.company.trim() || null;
  const index = new TermIndex(resume);
  const asked = jobKeywords(post).filter((k) => k.kind !== 'title' && k.kind !== 'education');
  const ordered = [...asked.filter((k) => k.required), ...asked.filter((k) => !k.required)];
  const matched = ordered.filter((k) => index.has(k.term)).map((k) => k.term);
  const missing = ordered.find((k) => k.required && !index.has(k.term))?.term ?? null;

  const slot = {
    role: markName('role', role ?? gaps.role),
    company: markName('company', company ?? gaps.company),
  };
  const resumeLines = bullets(resume);
  const quoted: string[] = [];
  const proven: string[] = [];
  const listed: string[] = [];
  const shape = TONE_SHAPES[toneId];
  for (const skill of matched.slice(0, shape.skills)) {
    const evidence = evidenceFor(skill, resumeLines);
    if (evidence) {
      quoted.push(fillSlots(tone.skill, { skill, evidence }));
      proven.push(skill);
    } else listed.push(skill);
  }
  if (listed.length > 0) quoted.push(fillSlots(tone.skillsListed, { skills: listed.join(', ') }));
  const facts: DraftFacts = {
    ...person,
    role,
    company,
    readCompany: read.company,
    matched,
    missing,
    skills: ordered.map((k) => k.term),
    asked: ordered.length,
    words: resume.split(/\s+/).filter(Boolean).length,
    quoted: proven,
  };

  // #602: with no résumé, written from the post alone: nothing claimed, a blank per skill it asks
  // for, for the person to fill with their own experience.
  if (facts.words === 0) {
    const blanks = ordered
      .slice(0, Math.max(2, shape.skills))
      .map((k) => fillSlots(gaps.fromPost, { skill: k.term }));
    const sentences: Record<Part, string[]> = {
      opening: [fillSlots(tone.openingPost, slot)],
      current: [],
      skills: blanks.length > 0 ? blanks : [fillSlots(gaps.fromPost, { skill: slot.role })],
      gap: [],
      closing: [fillSlots(tone.closing, slot)],
    };
    return { facts: { ...facts, missing: null }, ...putTogether(shape.layout, sentences) };
  }

  // #911: the opening says the experience fits only when the résumé shows it.
  const fits = ordered.length > 0 && matched.length * 2 >= ordered.length && missing === null;
  const sentences: Record<Part, string[]> = {
    opening: [fillSlots(fits ? tone.opening : tone.openingPost, slot)],
    current: person.title
      ? [fillSlots(fits ? tone.current : tone.currentPlain, { title: person.title })]
      : [],
    skills: quoted,
    gap: missing ? [fillSlots(tone.gap, { skill: fillSlots(gaps.skill, { skill: missing }) })] : [],
    closing: [fillSlots(tone.closing, slot)],
  };
  return { facts, ...putTogether(shape.layout, sentences) };
}
