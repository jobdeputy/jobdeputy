import { z } from 'zod';

// #51 (decision 0015): a résumé as structured data. The base résumé is structured once (PR B),
// tailoring rewrites only its summary, skills, and bullets, and the files and the preview are
// all rendered from this one shape, so what the user previews is what they send.

const text = (max: number) => z.string().trim().min(1).max(max);
/** Short IDs (`e1`, `d1`, `c1`, `p1`) that tailoring uses to refer to base entries. */
const entryId = z.string().regex(/^[a-z]\d{1,2}$/);

export const resumeContact = z
  .object({
    name: text(120),
    headline: text(160).optional(),
    email: text(254).optional(),
    phone: text(40).optional(),
    location: text(120).optional(),
    links: z.array(text(300)).max(4),
  })
  .strict();

export const resumeSkillGroup = z
  .object({
    /** For example "Languages" or "Cloud". */
    group: text(40),
    items: z.array(text(60)).min(1).max(20),
  })
  .strict();

export const resumeExperience = z
  .object({
    id: entryId,
    employer: text(120),
    title: text(120),
    location: text(120).optional(),
    /** As the résumé writes them, for example "Mar 2021" or "2019". */
    start: text(40).optional(),
    end: text(40).optional(),
    bullets: z.array(text(400)).max(10),
  })
  .strict();

export const resumeEducation = z
  .object({
    id: entryId,
    school: text(160),
    degree: text(160).optional(),
    field: text(160).optional(),
    start: text(40).optional(),
    end: text(40).optional(),
    details: z.array(text(300)).max(4),
  })
  .strict();

export const resumeCertification = z
  .object({
    id: entryId,
    name: text(160),
    issuer: text(120).optional(),
    date: text(40).optional(),
  })
  .strict();

export const resumeProject = z
  .object({
    id: entryId,
    name: text(120),
    link: text(300).optional(),
    bullets: z.array(text(400)).max(6),
  })
  .strict();

/** #635: at most this many skills on a résumé's "Currently learning" line. */
export const MAX_RESUME_LEARNING = 5;
/** #635: the label those skills always stand under. */
export const LEARNING_LABEL = 'Currently learning';

export const structuredResume = z
  .object({
    contact: resumeContact,
    summary: text(800).optional(),
    skills: z.array(resumeSkillGroup).max(8),
    /**
     * #635: skills the person is learning, shown apart under "Currently learning". Not skills they
     * have: `resumeText` leaves them out, so no score or check ever counts one.
     */
    learning: z.array(text(60)).min(1).max(MAX_RESUME_LEARNING).optional(),
    experience: z.array(resumeExperience).max(12),
    education: z.array(resumeEducation).max(6),
    certifications: z.array(resumeCertification).max(10),
    projects: z.array(resumeProject).max(8),
  })
  .strict();

export type StructuredResume = z.infer<typeof structuredResume>;

/**
 * The limits a tailored résumé's parts are held to (#51's `tailor-resume` output; #273: also
 * what an assistant's draft must keep to, so the tailoring packet states them).
 */
export const TAILORED_LIMITS = {
  summary: 800,
  skillGroups: 8,
  experience: 12,
  experienceBullets: 10,
  projects: 8,
  projectBullets: 6,
  bullet: 400,
} as const;

const tailoredBullets = (max: number) =>
  z
    .object({
      id: z.string().regex(/^[a-z]\d{1,2}$/),
      bullets: z.array(z.string().trim().min(1).max(TAILORED_LIMITS.bullet)).max(max),
    })
    .strict();

/** A tailored résumé's parts: summary, skills, and bullets by the base's entry IDs. */
export const tailoredParts = z
  .object({
    summary: z.string().trim().min(1).max(TAILORED_LIMITS.summary),
    skills: z.array(resumeSkillGroup).max(TAILORED_LIMITS.skillGroups),
    experience: z
      .array(tailoredBullets(TAILORED_LIMITS.experienceBullets))
      .max(TAILORED_LIMITS.experience),
    projects: z
      .array(tailoredBullets(TAILORED_LIMITS.projectBullets))
      .max(TAILORED_LIMITS.projects),
  })
  .strict();
export type ResumeExperience = z.infer<typeof resumeExperience>;
export type ResumeSkillGroup = z.infer<typeof resumeSkillGroup>;

/**
 * The words a reader (or an ATS) sees, one piece per line, contact excluded: what the match
 * score reads and what the honesty checks compare against. #635: never `learning`: the person
 * doesn't have those skills yet, so none of them scores or proves anything.
 */
export function resumeText(resume: StructuredResume): string {
  const optional = (...values: (string | undefined)[]) =>
    values.filter((v): v is string => v !== undefined);
  return [
    ...optional(resume.contact.headline, resume.summary),
    ...resume.skills.flatMap((g) => [g.group, ...g.items]),
    ...resume.experience.flatMap((e) => [
      ...optional(e.title, e.employer, e.location),
      ...e.bullets,
    ]),
    ...resume.education.flatMap((d) => [...optional(d.degree, d.field, d.school), ...d.details]),
    ...resume.certifications.flatMap((c) => optional(c.name, c.issuer)),
    ...resume.projects.flatMap((p) => [p.name, ...p.bullets]),
  ].join('\n');
}

/**
 * One piece of the ATS-safe template (decision 0015): a single column, standard headings,
 * plain text. The PDF, the DOCX, and the in-app preview all lay out these blocks, in order.
 */
export type ResumeBlock =
  | { kind: 'name'; text: string }
  /** The headline, then the contact line. */
  | { kind: 'line'; text: string }
  | { kind: 'heading'; text: string }
  /** An entry's first line, for example "Software Engineer, Example Logistics". */
  | { kind: 'entry'; text: string }
  /** An entry's place and dates, or a project's link. */
  | { kind: 'meta'; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'paragraph'; text: string }
  /** A skills line: "Languages: TypeScript, SQL". */
  | { kind: 'skills'; group: string; items: string };

/** The name a résumé shows when it has no usable one (neither the résumé's nor the profile's). */
export const FALLBACK_RESUME_NAME = 'Résumé';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Each month's English names (full, short, and "Sept") to its number, 1–12. */
const MONTH_NUMBERS = new Map<string, number>(
  [
    'january',
    'february',
    'march',
    'april',
    'may',
    'june',
    'july',
    'august',
    'september',
    'october',
    'november',
    'december',
  ].flatMap((full, i) => [
    [full, i + 1],
    [full.slice(0, 3), i + 1],
  ]),
).set('sept', 9);

/**
 * #166: a date as every file shows it: `Mon YYYY`, the year alone when that is all it says, and
 * `Present` for now. Only what it reads without doubt is reformatted (`03/2021`, `2021-03`,
 * `March 2021`, `Mar. 2021`, `Sept 2021`, `Current`); anything else stays as written, so a date
 * never changes meaning: ISO's `2021-03` is read, but not when its "month" is the next year's last
 * two digits (`2008-09`, `2011-12`: as likely an academic or fiscal year), which stays as written.
 */
export function displayDate(
  value: string | undefined,
  /** The other date of its entry reads as a month: an ISO `2008-09` beside it is one too. */
  isoMonth = false,
): string | undefined {
  // What a file can hold, without zero-width marks text extraction leaves.
  const date =
    value === undefined
      ? value
      : printable(value)
          .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
          .trim();
  if (!date) return date;
  const word = date.replace(/[.,;:!]+$/, '');
  if (
    /^(?:(?:to|till|until)\s+)?(present|present day|presently|current|currently|now|today|date|ongoing|till date|till now)$/i.test(
      word,
    )
  ) {
    return 'Present';
  }
  const monthYear = (month: number, year: string) =>
    month >= 1 && month <= 12 ? `${MONTHS[month - 1]} ${year}` : date;
  let m = /^(\d{1,2})\s*[/.-]\s*(\d{4})$/.exec(date);
  if (m) return monthYear(Number(m[1]), m[2] as string);
  // ISO's `2021-03` only (`2010/11` is a year range), and never an academic year's `2008-09`.
  m = /^(\d{4})-(\d{2})$/.exec(date);
  if (m) {
    const [year, month] = [Number(m[1]), Number(m[2])];
    return !isoMonth && month === (year + 1) % 100 ? date : monthYear(month, m[1] as string);
  }
  // A two-digit year (`Mar '21`) stays as written: its century is a guess.
  m = /^([A-Za-z]{3,9})(?:\.\s*|,?\s+|\s*[-/]\s*)(\d{4})$/.exec(date);
  if (m) {
    const month = MONTH_NUMBERS.get((m[1] as string).toLowerCase());
    return month ? monthYear(month, m[2] as string) : date;
  }
  return date;
}

/**
 * An entry's two dates as every file shows them. An ISO date that could be an academic year
 * (`2008-09`) is a month when its entry's other date reads as one; two of them
 * (`2005-06 – 2008-09`) are years and stay as written.
 */
export function displayDates(
  start: string | undefined,
  end: string | undefined,
): [string | undefined, string | undefined] {
  const isMonth = (shown?: string) =>
    shown === 'Present' || /^[A-Z][a-z]{2} \d{4}$/.test(shown ?? '');
  let from = displayDate(start);
  let to = displayDate(end);
  if (isMonth(to)) from = displayDate(start, true);
  if (isMonth(from)) to = displayDate(end, true);
  return [from, to];
}

/** The section headings, in order; ATSs look for these words. */
export const RESUME_HEADINGS = {
  summary: 'Summary',
  skills: 'Skills',
  experience: 'Experience',
  education: 'Education',
  certifications: 'Certifications',
  projects: 'Projects',
} as const;

/**
 * Text a file can hold: no control characters (tabs and line breaks become spaces), no
 * U+FFFE or U+FFFF, and no lone surrogates. XML 1.0 forbids them, so a DOCX with one is
 * reported as corrupt; PDF text extraction can leave them in a résumé's text.
 */
export function printable(text: string): string {
  return (
    text
      .replace(/[\t\n\r\v\f]/g, ' ')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
      .replace(/[\u0000-\u001f\u007f\ufffe\uffff]/g, '')
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
  );
}

const joined = (separator: string, ...values: (string | undefined)[]) =>
  values
    .map((v) => (v === undefined ? '' : printable(v).trim()))
    .filter((v) => v !== '')
    .join(separator);

/** "BSc in Computer Science"; the field once when the degree already names it. */
function degreeText(degree?: string, field?: string): string {
  if (degree && field && degree.toLowerCase().includes(field.toLowerCase())) return degree;
  return joined(' in ', degree, field);
}

/** The résumé as the template's blocks; empty sections are left out. */
export function resumeBlocks(resume: StructuredResume): ResumeBlock[] {
  const c = resume.contact;
  const blocks: ResumeBlock[] = [
    { kind: 'name', text: joined('', c.name) || FALLBACK_RESUME_NAME },
  ];
  const headline = joined('', c.headline);
  if (headline) blocks.push({ kind: 'line', text: headline });
  const contact = joined(' | ', c.email, c.phone, c.location, ...c.links);
  if (contact) blocks.push({ kind: 'line', text: contact });
  /**
   * A section, without blocks left empty by `printable` (and without its heading when none
   * are left). An entry whose own line is empty goes with its place, dates, and bullets
   * (`entry`), so they never show under the entry before it.
   */
  const section = (heading: string, body: ResumeBlock[]) => {
    const kept = body.filter((b) => (b.kind === 'skills' ? b.items : b.text) !== '');
    if (kept.length > 0) blocks.push({ kind: 'heading', text: heading }, ...kept);
  };
  // #166: one date format in every file (an ATS reads them best that way).
  const dates = (start?: string, end?: string) => {
    const [from, to] = displayDates(start, end);
    // A start that means now says nothing an end of Present doesn't.
    if (from === 'Present' && (to === 'Present' || !to)) return to ? 'Present' : '';
    return joined(' – ', from, to);
  };
  const meta = (...values: (string | undefined)[]): ResumeBlock[] => {
    const text = joined(' | ', ...values);
    return text ? [{ kind: 'meta', text }] : [];
  };
  const entry = (text: string, ...rest: ResumeBlock[]): ResumeBlock[] =>
    text === '' ? [] : [{ kind: 'entry', text }, ...rest];
  const bullets = (items: string[]): ResumeBlock[] =>
    items
      .map((item) => joined('', item))
      .filter(Boolean)
      .map((text) => ({ kind: 'bullet', text }));

  section(
    RESUME_HEADINGS.summary,
    resume.summary ? [{ kind: 'paragraph', text: joined('', resume.summary) }] : [],
  );
  section(
    RESUME_HEADINGS.skills,
    resume.skills
      .map(
        (g): ResumeBlock => ({
          kind: 'skills',
          group: joined('', g.group) || RESUME_HEADINGS.skills,
          items: joined(', ', ...g.items),
        }),
      )
      .concat(
        resume.learning
          ? [{ kind: 'skills', group: LEARNING_LABEL, items: joined(', ', ...resume.learning) }]
          : [],
      ),
  );
  section(
    RESUME_HEADINGS.experience,
    resume.experience.flatMap((e) =>
      entry(
        joined(', ', e.title, e.employer),
        ...meta(e.location, dates(e.start, e.end)),
        ...bullets(e.bullets),
      ),
    ),
  );
  section(
    RESUME_HEADINGS.education,
    resume.education.flatMap((d) =>
      entry(
        joined(', ', degreeText(d.degree, d.field), d.school),
        ...meta(dates(d.start, d.end)),
        ...bullets(d.details),
      ),
    ),
  );
  section(
    RESUME_HEADINGS.certifications,
    resume.certifications.map((x) => ({
      kind: 'paragraph',
      text: joined(', ', x.name, x.issuer, displayDate(x.date)),
    })),
  );
  section(
    RESUME_HEADINGS.projects,
    resume.projects.flatMap((p) =>
      entry(joined('', p.name), ...meta(p.link), ...bullets(p.bullets)),
    ),
  );
  return blocks;
}
