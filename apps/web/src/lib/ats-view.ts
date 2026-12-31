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
import { hasPhone, opensWithName } from '@/lib/ats-contact.ts';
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
const HEADING_WORDS = 6;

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
  return t.length > 0 && t.length < 50 && t.split(' ').length <= HEADING_WORDS && !/[.@]/.test(t);
};

/** The word that names a section, inside a longer heading ("Education & Certifications"). */
const NAMED: Record<Exclude<Section, 'contact'>, RegExp> = {
  summary: /\b(summary|profile)\b/i,
  experience: /\b(experience|employment|work history)\b/i,
  education: /\beducation\b/i,
  skills: /\bskills\b/i,
};
const NOT_THE_SECTION =
  /\b(?:user|customer|client|candidate|employee|developer|digital|guest|patient|brand) experience\b/i;
/** After the word that names the section: nothing, another part, or a word like "history". */
const ENDS_THE_NAME =
  /\b(?:summary|profile|experience|employment|work history|education|skills)\b(?=\s*(?:$|[&/,(–-]|and\b|(?:history|highlights|summary|background|profile|overview|section|details|record)\b|(?:contact|experience|education|skills)\b))/i;
const SMALL_WORD = /^(and|of|the|&|\/|-|–)$/i;
/**
 * #1290: a heading of the person's own that still names its section: "Clinical Skills", "Work
 * Experience & Projects". In capitals or title case, not a job ("Skills Trainer"), and not two
 * headings a table or two columns ran together ("CONTACT EXPERIENCE").
 */
function namesSection(heading: string, section: Exclude<Section, 'contact'>): boolean {
  if (!NAMED[section].test(heading) || /\d/.test(heading) || isJobTitle(heading)) return false;
  // "User Experience Research", "Customer Experience", "Employment Law": work, not a section.
  if (NOT_THE_SECTION.test(heading) || !ENDS_THE_NAME.test(heading)) return false;
  const words = heading.split(' ');
  if (!words.every((word) => SMALL_WORD.test(word) || /^\p{Lu}/u.test(word))) return false;
  const named = [/\bcontact\b/i, NAMED.experience, NAMED.education, NAMED.skills];
  return /[&/]|\band\b/i.test(heading) || named.filter((re) => re.test(heading)).length < 2;
}
/** "Skills: Python, SQL": the heading and what is under it, on one line. */
const inlineHeading = (line: string) => /^([\p{L} &]{5,30}):\s+\S/u.exec(line.trim())?.[1] ?? null;

const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const LINKEDIN = /linkedin\.com\/in\//i;
/** Words a job title has. */
export const TITLE =
  /\b(engineer|developer|manager|designer|analyst|lead|director|consultant|specialist|architect|scientist|intern|administrator|officer|coordinator|associate|head of)\b/i;
/** Job titles past those, which are mostly office and IT ones. */
const MORE_TITLES =
  /\b(nurse|teacher|tutor|operator|clerk|assistant|accountant|technician|driver|supervisor|representative|cashier|chef|cook|waiter|barista|carer|writer|editor|programmer|tester|planner|lawyer|attorney|therapist|physician|lecturer|professor|researcher|producer|president|founder|strategist|adviser|advisor|trainer|recruiter|mechanic|electrician|receptionist|bookkeeper)\b/i;
export const isJobTitle = (text: string): boolean => TITLE.test(text) || MORE_TITLES.test(text);

/** Each section: found under a standard heading, under an unusual one, or missing. */
export function sectionsOf(text: string): Record<Section, SectionState> {
  const lines = text.split('\n');
  const headings = [
    ...lines.filter(isHeadingLine).map(clean),
    ...lines.flatMap((line) => inlineHeading(line) ?? []),
  ];
  const state = (section: Exclude<Section, 'contact'>): SectionState =>
    headings.some((h) => STANDARD[section].test(h) || namesSection(h, section))
      ? 'found'
      : headings.some((h) => UNUSUAL[section].test(h))
        ? 'unusual'
        : 'missing';
  return {
    contact: EMAIL.test(text) && hasPhone(text) ? 'found' : 'missing',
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
  const contact = (found: boolean): FieldState =>
    found ? { ok: 'yes' } : { ok: 'no', reason: inHeader ? 'header' : 'missing' };
  const named = opensWithName(
    text,
    (line) => isJobTitle(line) || Object.values(sectionsOf(line)).some((s) => s !== 'missing'),
  );
  const section = (s: Section): FieldState =>
    sections[s] === 'found'
      ? { ok: 'yes' }
      : sections[s] === 'unusual'
        ? { ok: 'warn', reason: 'unusual' }
        : { ok: 'no', reason: 'missing' };
  return {
    name: named ? { ok: 'yes' } : { ok: 'no', reason: 'missing' },
    email: contact(EMAIL.test(text)),
    phone: contact(hasPhone(text)),
    linkedin: LINKEDIN.test(text) ? { ok: 'yes' } : { ok: 'no', reason: 'missing' },
    titles: isJobTitle(text) ? { ok: 'yes' } : { ok: 'no', reason: 'missing' },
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

/** The lines under a section's heading, up to the next one; empty when it has no heading. */
export const linesUnder = (text: string, section: 'experience' | 'education'): string[] =>
  numberedUnder(text, section).map(({ line }) => line);

/** The same lines, each with its place in the text. */
export function numberedUnder(
  text: string,
  section: 'experience' | 'education',
): { line: string; at: number }[] {
  const lines = text.split('\n');
  const starts = (line: string, one: Exclude<Section, 'contact'>) => {
    const t = clean(line);
    return (
      isHeadingLine(line) && (STANDARD[one].test(t) || UNUSUAL[one].test(t) || namesSection(t, one))
    );
  };
  const other = (line: string) => {
    const t = clean(line);
    return (
      (Object.keys(STANDARD) as Exclude<Section, 'contact'>[]).some((s) => starts(line, s)) ||
      /^(projects|personal projects|certifications?|licen[cs]es.*|awards|publications|languages|interests|references|volunteering)$/i.test(
        t,
      )
    );
  };
  const from = lines.findIndex((line) => starts(line, section));
  if (from < 0) return [];
  const rest = lines.slice(from + 1);
  const to = rest.findIndex(other);
  return (to < 0 ? rest : rest.slice(0, to))
    .map((line, i) => ({ line: line.trim(), at: from + 1 + i }))
    .filter(({ line }) => line);
}

/**
 * #1290: whether the file reads as a résumé at all. Two signs of one (a section, contact details,
 * a job title, a year), so a file of something else gets no score.
 */
export function looksLikeResume(text: string, sections: Record<Section, SectionState>): boolean {
  const signs = [
    sections.experience !== 'missing',
    sections.education !== 'missing',
    sections.skills !== 'missing',
    EMAIL.test(text) || hasPhone(text),
    isJobTitle(text),
    YEAR.test(text),
  ];
  return signs.filter(Boolean).length >= 2;
}

/**
 * The formatting rows. Null: can't be read. A PDF has no page header to look in, and no file says
 * its fonts to us.
 */
export function formattingOf(
  layout: LayoutIssue[],
  pdf: boolean,
  sizeOk: boolean,
  sections: Record<Section, SectionState>,
): Record<FormatRow, FormatState> {
  const known = (issue: LayoutIssue) => !layout.includes(issue);
  return {
    columns: known('columns'),
    tables: known('tables'),
    images: !layout.includes('images') && !layout.includes('textBoxes'),
    headerContact: pdf ? null : known('headerContact'),
    fonts: null,
    fileType: true,
    fileSize: sizeOk,
    headings:
      // The summary is optional: its heading costs nothing.
      !(['experience', 'education', 'skills'] as const).some((s) => sections[s] === 'unusual') &&
      (['experience', 'education', 'skills'] as const).some((s) => sections[s] === 'found'),
  };
}

/** Rows every file passes (another type or size isn't read at all): shown, never scored. */
const NOT_SCORED: ReadonlySet<FormatRow> = new Set(['fileType', 'fileSize', 'fonts']);
const scoredRows = (formatting: Record<FormatRow, FormatState>) =>
  (Object.entries(formatting) as [FormatRow, FormatState][])
    .filter(([row, state]) => !NOT_SCORED.has(row) && state !== null)
    .map(([, state]) => state === true);
const share = (known: boolean[]) => {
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

/** Whether the keywords count: a job post was pasted and it named enough to match. */
export const hasKeywords = (report: AtsReport) => !report.resumeOnly && report.score !== null;

/** How much of what the job asks for the résumé shows, 0 to 1; a required keyword counts twice. */
export function keywordShare(report: AtsReport): number {
  const total = [...report.matched, ...report.missing].reduce((sum, k) => sum + weight(k), 0);
  return total ? report.matched.reduce((sum, k) => sum + weight(k), 0) / total : 1;
}
/** Under a third of the keywords, good formatting can't lift the score past "low" (#1290). */
export const LOW_MATCH = 1 / 3;
const LOW_MATCH_CAP = 49;

/** Each part's points and the most it can have. */
export function scoreParts(
  report: AtsReport,
  formatting: Record<FormatRow, FormatState>,
  sections: Record<Section, SectionState>,
): { part: 'keywords' | 'formatting' | 'sections'; points: number; of: number }[] {
  const withJob = hasKeywords(report);
  const [f, s] = withJob ? [30, 20] : [60, 40];
  return [
    ...(withJob ? [{ part: 'keywords' as const, points: 50 * keywordShare(report), of: 50 }] : []),
    { part: 'formatting', points: f * share(scoredRows(formatting)), of: f },
    { part: 'sections', points: s * sectionShare(sections), of: s },
  ];
}

/** The page's score, 0–100. */
export function pageScore(
  report: AtsReport,
  formatting: Record<FormatRow, FormatState>,
  sections: Record<Section, SectionState>,
): number {
  const sum = scoreParts(report, formatting, sections).reduce((all, p) => all + p.points, 0);
  const low = hasKeywords(report) && keywordShare(report) < LOW_MATCH;
  return Math.round(low ? Math.min(sum, LOW_MATCH_CAP) : sum);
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
  const known = scoredRows(formatting).length || 1;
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
