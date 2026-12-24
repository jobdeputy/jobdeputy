import { STANDARD, TITLE, UNUSUAL } from '@/lib/ats-view.ts';

/**
 * #912: which lines of a résumé are section headings, and what kind of section each starts, for
 * the template reader (lib/resume-template.ts). The ATS checker's own headings (ats-view.ts), the
 * others people write, and any short line made only of heading words ("Relevant Work History").
 * Fixed rules, English headings only.
 */

/** Section words an ATS knows, as a heading may write them; shown as written, in title case. */
const HEADINGS =
  /^(summary|professional summary|profile|about( me)?|objective|experience|work experience|professional experience|employment( history)?|work history|education|skills|technical skills|core skills|key skills|expertise|projects|personal projects|certifications?|licen[cs]es( (and|&) certifications)?|awards|honou?rs|achievements|publications|languages|volunteering|volunteer experience|interests|currently learning)$/i;
const CONTACT_HEADING =
  /^(contact( (me|info|information|details))?|personal (details|information|info|data))$/i;
const FILE_HEADINGS = [...Object.values(STANDARD), ...Object.values(UNUSUAL)];

/** A longer heading is made only of these words, and has one that names a section. */
const NAMES_SECTION =
  /^(experiences?|employment|history|background|summary|profile|objective|skills|competenc(y|ies)|proficienc(y|ies)|expertise|technologies|education|qualifications|certifications?|certificates|licen[cs]es|projects|publications|awards|honou?rs|achievements|accomplishments|languages|volunteering|interests|hobbies|activities|coursework|references|referees|internships|memberships|affiliations)$/i;
const GOES_WITH =
  /^(and|of|in|the|&|work|professional|relevant|selected|key|core|technical|career|academic|personal|additional|other|related|recent|industry|executive|leadership|volunteer|community|research|teaching|training|extracurricular|tools|courses|computer|software|soft|hard|language|professional|statement|highlights|notable|major|areas|development|continuing|open-source)$/i;

/** Job titles past the checker's own words (`TITLE`), which are mostly office and IT ones. */
const MORE_TITLES =
  /\b(nurse|teacher|tutor|operator|clerk|assistant|accountant|technician|driver|supervisor|representative|cashier|chef|cook|waiter|barista|carer|writer|editor|programmer|tester|planner|lawyer|attorney|therapist|physician|lecturer|professor|researcher|producer|president|founder|strategist|adviser|advisor|trainer|recruiter|mechanic|electrician|receptionist|bookkeeper)\b/i;
export const isJobTitle = (text: string): boolean => TITLE.test(text) || MORE_TITLES.test(text);

/** A line without its decoration: "═══ SKILLS: ═══" → "SKILLS"; letters set apart are joined. */
export function bareHeading(line: string): string {
  const bare = line.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N})]+$/u, '');
  if (bare.length > 80 || !/^(\p{L} ){3,}\p{L}$/u.test(bare)) return bare;
  const joined = bare.replaceAll(' ', '');
  // "W O R K E X P E R I E N C E": the space between the words is lost, so find it again.
  for (let i = 2; !isKnownHeading(joined) && i < joined.length - 1; i++) {
    const split = `${joined.slice(0, i)} ${joined.slice(i)}`;
    if (HEADINGS.test(split) || FILE_HEADINGS.some((re) => re.test(split))) return split;
  }
  return joined;
}

/** "WORK EXPERIENCE:" → "Work experience". */
export function headingText(line: string): string {
  const bare = bareHeading(line);
  if (bare !== bare.toUpperCase()) return bare;
  const lower = bare.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Whether these words (`bareHeading`) are a section's heading, in capitals or not. */
export function isKnownHeading(bare: string): boolean {
  if (HEADINGS.test(bare) || CONTACT_HEADING.test(bare)) return true;
  if (FILE_HEADINGS.some((re) => re.test(bare))) return true;
  const words = bare.split(/[\s,/]+/);
  return (
    words.length <= 6 &&
    /^\p{Lu}/u.test(bare) &&
    words.some((w) => NAMES_SECTION.test(w)) &&
    words.every((w) => NAMES_SECTION.test(w) || GOES_WITH.test(w))
  );
}

/** A short line all in capitals, without digits or contact details: a heading of the person's own. */
export const isCapitals = (bare: string): boolean =>
  bare.length >= 3 &&
  bare.length <= 32 &&
  /\p{Lu}/u.test(bare) &&
  bare === bare.toUpperCase() &&
  !/\d|@|\|/.test(bare);

/** Two headings on one line ("SKILLS EXPERIENCE"): two columns read across, not down. */
export function isTwoHeadings(text: string): boolean {
  if (HEADINGS.test(text) || FILE_HEADINGS.some((re) => re.test(text))) return false;
  const words = text.split(' ');
  const one = (part: string[]) => {
    const bare = part.join(' ');
    return (
      HEADINGS.test(bare) ||
      CONTACT_HEADING.test(bare) ||
      Object.values(STANDARD).some((re) => re.test(bare))
    );
  };
  return words.some((_, i) => i > 0 && one(words.slice(0, i)) && one(words.slice(i)));
}

/** A heading in capitals with other words beside it ("+1 555 0100 EXPERIENCE"): columns again. */
export const hasHeadingBeside = (line: string): boolean =>
  /^(CONTACT|SUMMARY|PROFILE|SKILLS|EDUCATION|LANGUAGES|(WORK |PROFESSIONAL )?EXPERIENCE|PROJECTS|CERTIFICATIONS|AWARDS|INTERESTS) [^&:]/.test(
    line,
  ) ||
  /[^&] (CONTACT|SUMMARY|PROFILE|SKILLS|EDUCATION|LANGUAGES|EXPERIENCE|PROJECTS|CERTIFICATIONS|AWARDS|INTERESTS)$/.test(
    line,
  );

export type SectionKind = 'contact' | 'summary' | 'skills' | 'education' | 'entries' | 'other';

/** What kind of section a heading starts. */
export function kindOf(heading: string): SectionKind {
  if (CONTACT_HEADING.test(heading)) return 'contact';
  if (/education|academic|studies/i.test(heading)) return 'education';
  if (
    /summary|profile|about|objective|introduction|statement|who i am/i.test(heading) ||
    UNUSUAL.summary.test(heading)
  )
    return 'summary';
  if (
    /experience|employment|work|projects|volunteer|history|background|positions|journey|internships/i.test(
      heading,
    )
  )
    return 'entries';
  if (/skills|expertise|languages|learning|proficienc|competenc|tools/i.test(heading))
    return 'skills';
  if (/technolog/i.test(heading) || UNUSUAL.skills.test(heading)) return 'skills';
  return 'other';
}
