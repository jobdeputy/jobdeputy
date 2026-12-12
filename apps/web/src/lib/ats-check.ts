import { readItFacts } from '@jobdeputy/catalog/facts';
import {
  type JobKeyword,
  KEYWORD_REPEAT_CAP,
  MATCH_THRESHOLD,
  type MatchScore,
  matchScore,
  TermIndex,
} from '@jobdeputy/shared/match-score';
import type { LayoutIssue } from './ats-file.ts';

const LAYOUT_ISSUES: LayoutIssue[] = ['tables', 'textBoxes', 'images', 'headerContact', 'columns'];

/**
 * #561: the free ATS check on `/ats-checker`. Plain code in the browser, no AI and no request: a
 * job's keywords come from the catalog's skills list (`readItFacts`), a few certifications and
 * degrees, and the title line; the score is Tailor's own (`matchScore`, decision 0015).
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

/** The keywords an ATS would look for in this post, without AI. */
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
  const words = text.split(/\s+/).filter(Boolean).length;
  return [
    {
      id: 'headings',
      ok:
        has(/^\s*(experience|work experience|employment|work history)\b/im) &&
        has(/^\s*education\b/im) &&
        has(/^\s*(skills|technical skills)\b/im),
    },
    { id: 'email', ok: has(/[^\s@]+@[^\s@]+\.[a-z]{2,}/i) },
    { id: 'phone', ok: has(/\+?\d[\d\s().-]{7,}\d/) },
    { id: 'length', ok: words >= 250 && words <= 1200 },
    { id: 'dates', ok: has(/\b(19|20)\d{2}\b/) },
  ];
}

export interface AtsReport extends MatchScore {
  /** No job post given: only the résumé's own checks (score, matched and missing are empty). */
  resumeOnly: boolean;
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
): AtsReport {
  const checks = formatChecks(resumeText);
  const writing = writingChecks(resumeText);
  const health = healthScore([
    ...checks.map((c) => c.ok),
    ...writing.map((c) => c.ok),
    ...LAYOUT_ISSUES.map((issue) => !layout.includes(issue)),
  ]);
  const resumeOnly = !jobText.trim();
  const keywords = resumeOnly ? [] : jobKeywords(jobText);
  const resume = new TermIndex(resumeText.slice(0, MAX_ATS_TEXT));
  const result = matchScore(keywords, resume);
  return {
    ...result,
    passes: result.score !== null && result.score >= MATCH_THRESHOLD,
    stuffed: result.matched
      .filter((k) => k.kind !== 'title' && resume.count(k.term) > KEYWORD_REPEAT_CAP)
      .map((k) => k.term),
    checks,
    resumeOnly,
    writing,
    layout,
    health,
  };
}

/** Verbs a strong bullet starts with (Resume Worded's "action verbs"), lower case. */
const ACTION_VERBS = new Set(
  (
    'achieved automated built changed cut created delivered designed developed drove enabled ' +
    'engineered established expanded grew implemented improved increased introduced launched led ' +
    'managed mentored migrated optimised optimized owned planned produced raised reduced ' +
    'redesigned refactored released resolved saved scaled shipped simplified streamlined trained ' +
    'wrote analysed analyzed coordinated negotiated organised organized presented secured sold ' +
    'supported tested deployed integrated maintained modernised modernized partnered spearheaded'
  ).split(' '),
);
const CLICHES = [
  'team player',
  'hard-working',
  'hardworking',
  'detail-oriented',
  'go-getter',
  'self-starter',
  'think outside the box',
  'results-driven',
  'synergy',
  'responsible for',
];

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

/** Plain writing checks, no job needed. */
export function writingChecks(resumeText: string): WritingCheck[] {
  const text = resumeText.slice(0, MAX_ATS_TEXT);
  const lines = bullets(text);
  const weak = lines.filter((l) => !ACTION_VERBS.has(l.split(/\s+/)[0]?.toLowerCase() ?? ''));
  const noNumbers = lines.filter((l) => !/\d/.test(l));
  const firstPerson = lines.filter((l) => /\b(I|me|my|myself)\b/.test(l));
  const lower = text.toLowerCase();
  const cliches = CLICHES.filter((c) => lower.includes(c));
  const long = lines.filter((l) => l.split(/\s+/).length > 35);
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
