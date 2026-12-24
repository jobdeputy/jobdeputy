/**
 * The ATS checker page's view of a check (components/public/ats-checker-page.tsx): which sections
 * and fields an ATS finds, which lines are risky, the formatting rows, the page's own score and
 * the fixes ranked by what they add. Worked out in the browser from the résumé's text, its layout
 * (DOCX only) and the report (lib/ats-check.ts); nothing is sent anywhere.
 *
 * The page's score is its own (the maintainer's call, 2026-12-20): with a job post, keywords 50%,
 * formatting 30%, sections 20%; without, formatting 60% and sections 40%. Tailor's match score
 * (packages/shared/match-score) is left alone.
 */
import type { JobKeyword } from '@jobdeputy/shared/match-score';
import { ODD_DATE, YEAR } from '@jobdeputy/shared/resume-rules';
import type { AtsReport } from '@/lib/ats-check.ts';
import type { LayoutIssue } from '@/lib/ats-file.ts';

export type Section = 'contact' | 'summary' | 'experience' | 'education' | 'skills';
export type SectionState = 'found' | 'missing' | 'unusual';
export type Field =
  | 'name'
  | 'email'
  | 'phone'
  | 'linkedin'
  | 'titles'
  | 'dates'
  | 'education'
  | 'skills';
/** ✓, ✗ or ⚠, with why when not ✓. */
export type FieldState = {
  ok: 'yes' | 'no' | 'warn';
  reason?: 'missing' | 'header' | 'odd' | 'unusual';
};
export type FormatRow =
  | 'columns'
  | 'tables'
  | 'images'
  | 'headerContact'
  | 'fonts'
  | 'fileType'
  | 'fileSize'
  | 'headings';
/** null: can't be checked (a PDF's layout, fonts). */
export type FormatState = boolean | null;
export type LineMark = 'heading' | 'date' | null;

/** A heading is a short line: at most this many words. */
const HEADING_WORDS = 5;

/** The headings an ATS files each section under. The template reader knows them too (#912). */
export const STANDARD: Record<Exclude<Section, 'contact'>, RegExp> = {
  summary: /^(summary|profile|professional summary|about( me)?|objective)$/i,
  experience:
    /^(experience|work experience|professional experience|employment( history)?|work history)$/i,
  education: /^(education|education and training)$/i,
  skills: /^(skills|technical skills|key skills|core skills)$/i,
};
/** Headings that mean the section but that an ATS may not file as it. */
export const UNUSUAL: Record<Exclude<Section, 'contact'>, RegExp> = {
  summary: /^(introduction|who i am|personal statement|career objective)$/i,
  experience:
    /^(career history|professional background|where i'?ve worked|my journey|positions held|work)$/i,
  education: /^(academic( background| history)?|qualifications|studies|learning)$/i,
  skills: /^(expertise|competencies|core competencies|what i do|toolbox|technologies|strengths)$/i,
};

const clean = (line: string) =>
  line
    .trim()
    .replace(/[:：]$/, '')
    .replace(/\s+/g, ' ');
const isHeadingLine = (line: string) => {
  const t = clean(line);
  return t.length > 0 && t.length < 40 && t.split(' ').length <= HEADING_WORDS && !/[.@]/.test(t);
};

const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const PHONE = /\+?\d[\d\s().-]{7,}\d/;
const LINKEDIN = /linkedin\.com\/in\//i;
/** Words a job title has. */
export const TITLE =
  /\b(engineer|developer|manager|designer|analyst|lead|director|consultant|specialist|architect|scientist|intern|administrator|officer|coordinator|associate|head of)\b/i;

/** Each section: found under a standard heading, under an unusual one, or missing. */
export function sectionsOf(text: string): Record<Section, SectionState> {
  const headings = text.split('\n').filter(isHeadingLine).map(clean);
  const state = (section: Exclude<Section, 'contact'>): SectionState =>
    headings.some((h) => STANDARD[section].test(h))
      ? 'found'
      : headings.some((h) => UNUSUAL[section].test(h))
        ? 'unusual'
        : 'missing';
  return {
    contact: EMAIL.test(text) && PHONE.test(text) ? 'found' : 'missing',
    summary: state('summary'),
    experience: state('experience'),
    education: state('education'),
    skills: state('skills'),
  };
}

/** What an ATS would fill in from the text. Contact details in a DOCX's header are not in it. */
export function fieldsOf(
  text: string,
  layout: LayoutIssue[],
  sections: Record<Section, SectionState>,
): Record<Field, FieldState> {
  const inHeader = layout.includes('headerContact');
  const contact = (re: RegExp): FieldState =>
    re.test(text) ? { ok: 'yes' } : { ok: 'no', reason: inHeader ? 'header' : 'missing' };
  const first = text.split('\n').map(clean).find(Boolean) ?? '';
  const named = /^[\p{L}'’.-]+( [\p{L}'’.-]+){1,3}$/u.test(first) && !TITLE.test(first);
  const section = (s: Section): FieldState =>
    sections[s] === 'found'
      ? { ok: 'yes' }
      : sections[s] === 'unusual'
        ? { ok: 'warn', reason: 'unusual' }
        : { ok: 'no', reason: 'missing' };
  return {
    name: named ? { ok: 'yes' } : { ok: 'no', reason: 'missing' },
    email: contact(EMAIL),
    phone: contact(PHONE),
    linkedin: LINKEDIN.test(text) ? { ok: 'yes' } : { ok: 'no', reason: 'missing' },
    titles: TITLE.test(text) ? { ok: 'yes' } : { ok: 'no', reason: 'missing' },
    dates: !YEAR.test(text)
      ? { ok: 'no', reason: 'missing' }
      : ODD_DATE.test(text)
        ? { ok: 'warn', reason: 'odd' }
        : { ok: 'yes' },
    education: section('education'),
    skills: section('skills'),
  };
}

/** Each line's risk in the parsed text: an unusual heading, or a date an ATS may misread. */
export function lineMarks(text: string): { line: string; mark: LineMark }[] {
  return text.split('\n').map((line) => {
    const t = clean(line);
    const unusual =
      isHeadingLine(line) &&
      Object.values(UNUSUAL).some((re) => re.test(t)) &&
      !Object.values(STANDARD).some((re) => re.test(t));
    return { line, mark: unusual ? 'heading' : ODD_DATE.test(line) ? 'date' : null };
  });
}

/** The formatting rows. A PDF's layout and every file's fonts can't be read: null. */
export function formattingOf(
  layout: LayoutIssue[],
  pdf: boolean,
  sizeOk: boolean,
  sections: Record<Section, SectionState>,
): Record<FormatRow, FormatState> {
  const known = (issue: LayoutIssue) => (pdf ? null : !layout.includes(issue));
  return {
    columns: known('columns'),
    tables: known('tables'),
    images: pdf ? null : !layout.includes('images') && !layout.includes('textBoxes'),
    headerContact: known('headerContact'),
    fonts: null,
    fileType: true,
    fileSize: sizeOk,
    headings: !Object.values(sections).includes('unusual'),
  };
}

const share = (states: FormatState[]) => {
  const known = states.filter((s): s is boolean => s !== null);
  return known.length ? known.filter(Boolean).length / known.length : 1;
};
/** The four sections that count (the summary is optional); an unusual heading counts half. */
const REQUIRED: Section[] = ['contact', 'experience', 'education', 'skills'];
const sectionShare = (sections: Record<Section, SectionState>) =>
  REQUIRED.reduce(
    (sum, s) => sum + (sections[s] === 'found' ? 1 : sections[s] === 'unusual' ? 0.5 : 0),
    0,
  ) / REQUIRED.length;

/** A keyword's weight: required ones count twice. */
const weight = (k: JobKeyword) => (k.required ? 2 : 1);

/** Whether the keywords count: a job post was pasted and skills were found in it. */
export const hasKeywords = (report: AtsReport) => !report.resumeOnly && report.score !== null;

/** The page's score, 0–100. */
export function pageScore(
  report: AtsReport,
  formatting: Record<FormatRow, FormatState>,
  sections: Record<Section, SectionState>,
): number {
  const f = share(Object.values(formatting));
  const s = sectionShare(sections);
  if (!hasKeywords(report)) return Math.round(100 * (0.6 * f + 0.4 * s));
  const all = [...report.matched, ...report.missing];
  const total = all.reduce((sum, k) => sum + weight(k), 0);
  const k = total ? report.matched.reduce((sum, m) => sum + weight(m), 0) / total : 1;
  return Math.round(100 * (0.5 * k + 0.3 * f + 0.2 * s));
}

export type Fix =
  | { kind: 'keyword'; keyword: JobKeyword; points: number }
  | { kind: 'layout'; row: FormatRow; points: number }
  | { kind: 'section'; section: Section; points: number }
  | { kind: 'unusual'; section: Section; points: number }
  | { kind: 'contact'; what: 'email' | 'phone'; points: number };

/**
 * Every fix with what it adds to the page's score, largest first, at most `limit`. Keywords marked
 * "I don't" are never suggested.
 */
export function fixesOf(
  report: AtsReport,
  formatting: Record<FormatRow, FormatState>,
  sections: Record<Section, SectionState>,
  text: string,
  declined: ReadonlySet<string>,
  limit = 3,
): Fix[] {
  const withJob = hasKeywords(report);
  const fWeight = withJob ? 30 : 60;
  const sWeight = withJob ? 20 : 40;
  const fixes: Fix[] = [];
  if (withJob) {
    const all = [...report.matched, ...report.missing];
    const total = all.reduce((sum, k) => sum + weight(k), 0) || 1;
    for (const keyword of report.missing) {
      if (declined.has(keyword.term)) continue;
      fixes.push({ kind: 'keyword', keyword, points: Math.round((50 * weight(keyword)) / total) });
    }
  }
  const rows = Object.entries(formatting) as [FormatRow, FormatState][];
  const known = rows.filter(([, s]) => s !== null).length || 1;
  for (const [row, ok] of rows) {
    if (ok === false && row !== 'headings') {
      fixes.push({ kind: 'layout', row, points: Math.round(fWeight / known) });
    }
  }
  const per = sWeight / REQUIRED.length;
  for (const section of REQUIRED) {
    if (section === 'contact') {
      if (sections.contact === 'missing') {
        fixes.push({
          kind: 'contact',
          what: EMAIL.test(text) ? 'phone' : 'email',
          points: Math.round(per),
        });
      }
    } else if (sections[section] === 'missing') {
      fixes.push({ kind: 'section', section, points: Math.round(per) });
    } else if (sections[section] === 'unusual') {
      fixes.push({ kind: 'unusual', section, points: Math.round(per / 2 + fWeight / known) });
    }
  }
  return fixes.sort((a, b) => b.points - a.points).slice(0, limit);
}
