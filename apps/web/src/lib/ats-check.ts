import { readItFacts } from '@jobdeputy/catalog/facts';
import {
  type JobKeyword,
  KEYWORD_REPEAT_CAP,
  MATCH_THRESHOLD,
  type MatchScore,
  matchScore,
  TermIndex,
} from '@jobdeputy/shared/match-score';
import {
  CLICHES,
  FIRST_PERSON,
  LONG_BULLET_WORDS,
  RESUME_WORDS,
  wordCount,
} from '@jobdeputy/shared/resume-rules';
import { hasPhone } from './ats-contact.ts';
import type { LayoutIssue } from './ats-file.ts';
import { enoughKeywords, ResumeTerms, readJobPost } from './ats-keywords.ts';
import { isJobTitle, linesUnder, looksLikeResume, sectionsOf } from './ats-view.ts';

const LAYOUT_ISSUES: LayoutIssue[] = ['tables', 'textBoxes', 'images', 'headerContact', 'columns'];

/**
 * #561, #1290: the free ATS check on `/ats-checker`. Plain code in the browser, no AI and no
 * request: a job's keywords are read by `readJobPost` (ats-keywords.ts), for every field; the match
 * is Tailor's own (`matchScore`, decision 0015).
 */

/** Checks a signed-out visitor gets, counted in their browser (a soft limit: #561). */
export const FREE_ATS_CHECKS = 3;
const COUNT_KEY = 'jd.atsChecks';

/** Checks this browser has used while signed out (0 when storage is unavailable). */
export function usedAtsChecks(
  store: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage,
): number {
  try {
    const n = Number.parseInt(store?.getItem(COUNT_KEY) ?? '0', 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

/** Counts one more signed-out check. */
export function countAtsCheck(
  store: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage,
): number {
  const next = usedAtsChecks(store) + 1;
  try {
    store?.setItem(COUNT_KEY, String(next));
  } catch {
    // Private browsing without storage: the check still runs.
  }
  return next;
}

/** The longest text read of each box (as the catalog reads a description). */
export const MAX_ATS_TEXT = 30_000;

/** Certifications an ATS looks for, as posts write them. */
const CERTIFICATIONS = [
  'AWS Certified',
  'Azure Certified',
  'Google Cloud Certified',
  'CKA',
  'CKAD',
  'CISSP',
  'CISM',
  'CompTIA Security+',
  'PMP',
  'CSM',
  'Scrum Master',
  'ITIL',
  'CCNA',
  'CPA',
  'CFA',
];

/** Degrees, as posts write them; the first one found is the requirement. */
const DEGREES = ["Bachelor's degree", "Master's degree", 'PhD', 'Bachelor', 'Master', 'degree'];

/** A heading that starts the part of a post that asks (required) or would like (preferred). */
const REQUIRED_HEADING =
  /^(requirements?|qualifications?|minimum qualifications|basic qualifications|required|must[- ]haves?|what you(?:'|’)ll need|what we(?:'|’)re looking for|you have)\b/i;
const PREFERRED_HEADING =
  /^(preferred|preferred qualifications|nice[- ]to[- ]haves?|bonus|pluses|desired|good to have|it(?:'|’)s a plus)\b/i;

type Part = 'required' | 'preferred' | 'other';

/** The post's lines, each with the part it sits in (by the last heading above it). */
function parts(job: string): { line: string; part: Part }[] {
  let part: Part = 'other';
  return job.split(/\r?\n/).map((raw) => {
    const line = raw.trim().replace(/[:：]$/, '');
    if (line.length <= 60 && PREFERRED_HEADING.test(line)) part = 'preferred';
    else if (line.length <= 60 && REQUIRED_HEADING.test(line)) part = 'required';
    return { line, part };
  });
}

/**
 * Required when the post names it under a "requirements" heading, preferred when only under a
 * "nice to have" one. A post with no such headings: every skill counts as required.
 */
function requiredIn(lines: { line: string; part: Part }[], found: (text: string) => boolean) {
  const headed = lines.some((l) => l.part !== 'other');
  if (!headed) return true;
  const where = lines.filter((l) => found(l.line)).map((l) => l.part);
  return where.includes('required') || (where.includes('other') && !where.includes('preferred'));
}

/** A tech post's keywords from the catalog's list, for the cover letter's draft (#773). */
export function jobKeywords(jobText: string): JobKeyword[] {
  const job = jobText.slice(0, MAX_ATS_TEXT);
  const lines = parts(job);
  const index = new TermIndex(job);
  const keywords: JobKeyword[] = [];
  for (const skill of readItFacts(job).skills) {
    const inLine = (text: string) => readItFacts(text).skills.includes(skill);
    keywords.push({ term: skill, kind: 'hard_skill', required: requiredIn(lines, inLine) });
  }
  for (const cert of CERTIFICATIONS) {
    if (!index.has(cert)) continue;
    const inLine = (text: string) => new TermIndex(text).has(cert);
    keywords.push({ term: cert, kind: 'certification', required: requiredIn(lines, inLine) });
  }
  const degree = DEGREES.find((d) => index.has(d));
  if (degree) {
    const inLine = (text: string) => new TermIndex(text).has(degree);
    keywords.push({ term: degree, kind: 'education', required: requiredIn(lines, inLine) });
  }
  // The title: the post's first line, when it reads as one (a few words, no sentence).
  const first = lines.find((l) => l.line !== '')?.line ?? '';
  const words = first.split(/\s+/).filter(Boolean).length;
  if (words > 0 && words <= 8 && !/[.!?]$/.test(first)) {
    keywords.push({ term: first, kind: 'title', required: true });
  }
  return keywords;
}

export interface FormatCheck {
  id: 'headings' | 'email' | 'phone' | 'length' | 'dates';
  ok: boolean;
}

/** Plain checks on the pasted résumé an ATS reader relies on. */
export function formatChecks(resumeText: string): FormatCheck[] {
  const text = resumeText.slice(0, MAX_ATS_TEXT);
  const has = (re: RegExp) => re.test(text);
  const words = wordCount(text);
  const sections = sectionsOf(text);
  return [
    {
      id: 'headings',
      ok: (['experience', 'education', 'skills'] as const).every((s) => sections[s] === 'found'),
    },
    { id: 'email', ok: has(/[^\s@]+@[^\s@]+\.[a-z]{2,}/i) },
    { id: 'phone', ok: hasPhone(text) },
    { id: 'length', ok: words >= RESUME_WORDS.min && words <= RESUME_WORDS.max },
    { id: 'dates', ok: has(/\b(19|20)\d{2}\b/) },
  ];
}

export interface AtsReport extends MatchScore {
  /** No job post given: only the résumé's own checks (score, matched and missing are empty). */
  resumeOnly: boolean;
  /** The file reads as a résumé: if not, the page gives no score (#1290). */
  isResume: boolean;
  /** The jobs under Experience, and those with no dates beside them. */
  roles: {
    total: number;
    undated: string[];
    /** For each undated one: how many lines before it, under Experience, read the same. */
    undatedNth: number[];
  };
  writing: WritingCheck[];
  layout: LayoutIssue[];
  /** 0–100 from the format, layout and writing checks. */
  health: number;
  /** Pass at MATCH_THRESHOLD, as Tailor's score. */
  passes: boolean;
  /** Keywords the résumé repeats past KEYWORD_REPEAT_CAP (stuffing). */
  stuffed: string[];
  checks: FormatCheck[];
}

/** The whole report for a résumé (its text and layout) and an optional job post. */
export function atsReport(
  resumeText: string,
  jobText: string,
  layout: LayoutIssue[] = [],
  /** The text as a person reads it, when the file stores it in another order (a PDF). */
  inOrder: string = resumeText,
): AtsReport {
  const checks = formatChecks(resumeText);
  const writing = writingChecks(inOrder);
  const health = healthScore([
    ...checks.map((c) => c.ok),
    ...writing.map((c) => c.ok),
    ...LAYOUT_ISSUES.map((issue) => !layout.includes(issue)),
  ]);
  const resumeOnly = !jobText.trim();
  const asked = resumeOnly ? [] : readJobPost(jobText.slice(0, MAX_ATS_TEXT));
  const keywords = enoughKeywords(asked) ? asked : [];
  const text = resumeText.slice(0, MAX_ATS_TEXT);
  const resume = new ResumeTerms(text, linesUnder(text, 'education'));
  const result = matchScore(keywords, resume);
  return {
    ...result,
    passes: result.score !== null && result.score >= MATCH_THRESHOLD,
    stuffed: result.matched
      .filter((k) => k.kind !== 'title' && resume.count(k.term) > KEYWORD_REPEAT_CAP)
      .map((k) => k.term),
    checks,
    resumeOnly,
    isResume: looksLikeResume(text, sectionsOf(text)),
    roles: rolesOf(inOrder.slice(0, MAX_ATS_TEXT)),
    writing,
    layout,
    health,
  };
}

/** Verbs a strong bullet starts with (Resume Worded's "action verbs"), lower case. */
export const ACTION_VERBS = new Set(
  (
    'achieved automated built changed cut created delivered designed developed drove enabled ' +
    'engineered established expanded grew implemented improved increased introduced launched led ' +
    'managed mentored migrated optimised optimized owned planned produced raised reduced ' +
    'redesigned refactored released resolved saved scaled shipped simplified streamlined trained ' +
    'wrote analysed analyzed coordinated negotiated organised organized presented secured sold ' +
    'supported tested deployed integrated maintained modernised modernized partnered spearheaded'
  ).split(' '),
);

export interface WritingCheck {
  id: 'verbs' | 'numbers' | 'firstPerson' | 'cliches' | 'longBullets';
  ok: boolean;
  /** Up to 3 lines or phrases to fix. */
  examples: string[];
}

/** The résumé's bullets: lines that start with a bullet mark, or long lines under a job. */
export function bullets(resumeText: string): string[] {
  return resumeText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[-•*▪◦–]\s+/.test(l) || l.split(/\s+/).length >= 8)
    .map((l) => l.replace(/^[-•*▪◦–]\s+/, ''));
}

const MARK = /^[-•*▪◦–●‣]\s*/;
/**
 * #1290: what the person did, one entry each, from under their Experience heading: marked lines
 * with their wrapped lines joined, or without marks (Word loses them) the full lines. Without that
 * heading, `bullets` as before.
 */
export function workLines(resumeText: string): string[] {
  // A bullet with its dates in a rail beside it: the bullet is what comes after the tab.
  const lines = linesUnder(resumeText, 'experience').map((l) => l.replace(/^.*\t(?=[•▪◦●‣])/, ''));
  if (lines.length === 0) return bullets(resumeText);
  const marked = lines.some((l) => MARK.test(l));
  const out: string[] = [];
  let open = false;
  for (const line of lines) {
    // With marks, an unmarked line goes on from the one before, unless it is the next job's dates.
    // Without them only a small letter after a full line says so ("iOS app" starts a line).
    const goesOn =
      open &&
      !MARK.test(line) &&
      (marked
        ? /^[\p{Ll}\d$£€₹(]/u.test(line) && !STARTS_WITH_DATES.test(line)
        : /^\p{Ll}+\b/u.test(line) && wordCount(out.at(-1) ?? '') >= 10);
    if (goesOn) out[out.length - 1] += ` ${line}`;
    else if (MARK.test(line) || (!marked && line.split(/\s+/).length >= 6 && !DATED.test(line))) {
      out.push(line.replace(MARK, ''));
      open = true;
    } else open = false;
  }
  return out;
}

const STARTS_WITH_DATES =
  /^(?:\d{1,2}[/.])?(?:19|20)\d{2}\s*(?:$|[-–—|,]|to\b)|^\d{1,2}\/\d{2}\s*(?:$|[-–—]|to\b)/i;
const DATED = /\b(19|20)\d{2}\b|\bpresent\b|['’]\d{2}\b|\b\d{1,2}\/\d{2,4}\b/i;
/** The jobs under Experience: each needs its dates on its own line or one beside it. */
export function rolesOf(resumeText: string): AtsReport['roles'] {
  const lines = linesUnder(resumeText, 'experience');
  const isRole = (l: string) =>
    !MARK.test(l) &&
    l.split(/\s+/).length <= 14 &&
    !/[.!?]$/.test(l) &&
    isJobTitle(l) &&
    !saysWhatWasDone(l);
  const roles = lines.flatMap((line, i) => (isRole(line) ? [{ line, i }] : []));
  const undated = roles.filter(({ i }) => {
    const near = [lines[i]];
    // The line above only when it isn't part of the job before.
    if (i > 0 && !MARK.test(lines[i - 1] ?? '') && (lines[i - 1] ?? '').split(/\s+/).length <= 6)
      near.push(lines[i - 1]);
    for (const at of [i + 1, i + 2]) {
      const line = lines[at];
      if (!line || MARK.test(line) || isRole(line)) break;
      near.push(line);
    }
    return !near.some((l) => l && DATED.test(l));
  });
  // Two jobs may have one title: which of the lines that read the same it is.
  const nth = (at: number) => lines.slice(0, at).filter((l) => l === lines[at]).length;
  const some = undated.slice(0, 3);
  return {
    total: roles.length,
    undated: some.map((r) => r.line),
    undatedNth: some.map((r) => nth(r.i)),
  };
}

/** "Reported to the director": a duty that names a job. "Registered Nurse" is one. */
function saysWhatWasDone(line: string): boolean {
  const first = /^[\p{L}-]+/u.exec(line)?.[0].toLowerCase() ?? '';
  if (
    /^(registered|certified|licen[sc]ed|chartered|advanced|skilled|qualified|accredited|embedded|distributed|applied|unlimited|limited|related|retired|based)$/.test(
      first,
    )
  )
    return false;
  return ACTION_VERBS.has(first) || /[a-z]{2}ed$/.test(first) || PAST_VERBS.test(first);
}
const PAST_VERBS =
  /^(ran|won|made|set|taught|gave|kept|found|oversaw|drew|brought|spoke|held|wrote|rebuilt|began|chose|took|met|beat)$/;

/** Starts with what the person did: a verb we know, or a past tense. */
const startsWithVerb = (line: string) => {
  const word =
    line
      .split(/\s+/)[0]
      ?.toLowerCase()
      .replace(/[^\p{L}-]/gu, '') ?? '';
  return ACTION_VERBS.has(word) || /[a-z]{2}ed$/.test(word) || MORE_VERBS.test(word);
};
const MORE_VERBS =
  /^(ran|won|made|set|taught|gave|kept|found|founded|oversaw|drew|brought|spoke|held|wrote|rebuilt|began|chose|put|took|met|beat|lead|manage|build|design|develop|create|run|teach|provide|support|own|write|deliver|coordinate|maintain|prepare|assist)$/;

/** Plain writing checks, no job needed. */
export function writingChecks(resumeText: string): WritingCheck[] {
  const text = resumeText.slice(0, MAX_ATS_TEXT);
  const lines = workLines(text);
  const weak = lines.filter((l) => !startsWithVerb(l));
  const noNumbers = lines.filter((l) => !/\d/.test(l));
  const firstPerson = lines.filter((l) => FIRST_PERSON.test(l));
  const lower = text.toLowerCase();
  const cliches = CLICHES.filter((c) => lower.includes(c));
  const long = lines.filter((l) => wordCount(l) > LONG_BULLET_WORDS);
  const some = (list: string[]) => list.slice(0, 3);
  return [
    // Most bullets should start with an action verb and carry a number.
    { id: 'verbs', ok: lines.length > 0 && weak.length <= lines.length / 3, examples: some(weak) },
    {
      id: 'numbers',
      ok: lines.length > 0 && noNumbers.length <= lines.length / 2,
      examples: some(noNumbers),
    },
    { id: 'firstPerson', ok: firstPerson.length === 0, examples: some(firstPerson) },
    { id: 'cliches', ok: cliches.length === 0, examples: some(cliches) },
    { id: 'longBullets', ok: long.length === 0, examples: some(long) },
  ];
}

/** A résumé's health from 0 to 100: the share of format, layout and writing checks it passes. */
export function healthScore(passed: boolean[]): number {
  return passed.length ? Math.round((100 * passed.filter(Boolean).length) / passed.length) : 0;
}
