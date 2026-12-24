import type { StructuredResume } from '@jobdeputy/shared/resume';
import type { ResumeFinding } from '@jobdeputy/shared/resume-findings';
import { type EditorPlace, schoolNames } from '@/components/jobs/resume-editor.tsx';
import { distinct } from '@/components/jobs/resume-entries.tsx';
import { copy, fill, plural } from '@/copy/index.ts';

// #1022: a finding (packages/shared resume-findings.ts gives only its ID, place and numbers) in
// words, and where in the app the person can change it.

const text = copy.resumesPage.check;

const number = (value: number | undefined) =>
  value === undefined ? '' : new Intl.NumberFormat(copy.locale).format(value);

/** An entry by the résumé's own words; two alike get their place, as in the editor. */
function entryName(resume: StructuredResume, section: string, index: number | undefined): string {
  if (section === 'education') return schoolNames(resume)[index ?? -1] ?? '';
  const names =
    section === 'experience'
      ? resume.experience.map((e) => fill(text.place.job, { title: e.title, employer: e.employer }))
      : section === 'projects'
        ? resume.projects.map((p) => p.name)
        : [];
  return distinct(names.map((label) => ({ label })))[index ?? -1]?.label ?? '';
}

function placeName({ section, where }: ResumeFinding, resume: StructuredResume): string {
  if (section === 'contact') return text.place.contact;
  return entryName(resume, section, where?.entryIndex);
}

/** The résumé's own text the finding is about: a link, a date, an address or a number. */
function valueAt({ id, section, where }: ResumeFinding, resume: StructuredResume): string {
  const at = where?.entryIndex ?? -1;
  if (id === 'link-invalid') {
    return (section === 'projects' ? resume.projects[at]?.link : resume.contact.links[at]) ?? '';
  }
  if (id === 'contact-email-invalid') return resume.contact.email ?? '';
  if (id === 'contact-phone-unclear') return resume.contact.phone ?? '';
  const field = where?.field;
  if (field !== 'start' && field !== 'end') return '';
  if (section !== 'experience' && section !== 'education') return '';
  return resume[section][at]?.[field] ?? '';
}

/** What a finding says, and where, in the person's own terms. */
export function findingWords(finding: ResumeFinding, resume: StructuredResume): string {
  const { id, section, where, data = {} } = finding;
  const place = placeName(finding, resume);
  const count = data.count ?? data.months ?? data.words ?? 0;
  const names = data.names ?? [];
  const unnamed = names.length > 0 ? count - names.length : 0;
  const everyOne = id === 'bullets-without-number' && count > 1 && count === data.of;
  const words: string | { one: string; other: string } =
    id === 'experience-dates-partial' && where?.field === 'start'
      ? text.noStart
      : everyOne
        ? text.noNumbers
        : text.findings[id];
  const template =
    typeof words === 'string'
      ? words
      : new Intl.PluralRules(copy.locale).select(count) === 'one'
        ? words.one
        : words.other;
  // Filled in one go: a résumé's own words are never read as a template.
  return fill(template, {
    place,
    where:
      section === 'summary'
        ? text.place.summary
        : fill(text.place.point, { n: number((where?.bulletIndex ?? 0) + 1), place }),
    other: entryName(resume, 'experience', data.otherEntryIndex),
    value: valueAt(finding, resume),
    which: where?.field === 'end' ? text.dates.end : text.dates.start,
    names: new Intl.ListFormat(copy.locale, { type: 'conjunction' }).format(
      unnamed > 0 ? [...names, fill(text.place.more, { count: number(unnamed) })] : names,
    ),
    phrase: data.phrase ?? '',
    count: number(count),
    of: number(data.of),
    words: number(data.words),
    limit: number(data.limit),
  });
}

export interface FindingEdit {
  /** The button's words. */
  label: string;
  /** Read out after them: whose points. */
  of?: string;
  /** Where the editor opens; none: at its start. */
  at?: EditorPlace;
}

/**
 * Where the editor can clear a finding: it has a field for everything the rules look at (`resumeOf`
 * in resume-editor.tsx). One that says no place opens it at its start.
 */
export function editFor(finding: ResumeFinding, resume: StructuredResume): FindingEdit {
  const { id, section, where } = finding;
  const start: FindingEdit = { label: text.open.resume };
  // Nothing in it yet: at its first field.
  if (id === 'resume-empty') return { ...start, at: { part: 'contact', field: 'name' } };
  if (id === 'experience-empty') {
    return { label: text.open.experience, at: { part: 'experience', field: 'add' } };
  }
  // A gap is cleared by what belongs in it, never by a changed date.
  if (id === 'employment-gap') {
    return {
      label: text.open.experience,
      of: fill(text.open.before, { place: placeName(finding, resume) }),
      at: { part: 'experience', entry: where?.entryIndex, field: 'add' },
    };
  }
  if (section === 'summary') return { label: text.open.summary, at: { part: 'summary' } };
  if (section === 'skills') {
    return { label: text.open.skills, at: { part: 'skills', entry: where?.entryIndex } };
  }
  const field = where?.field;
  if (section === 'contact') {
    // A contact finding always names its field.
    if (!field || !(field in text.open.contactField)) return start;
    const at = field as keyof typeof text.open.contactField;
    return {
      label: text.open.contact,
      of: text.open.contactField[at],
      at: { part: 'contact', entry: where?.entryIndex, field: at },
    };
  }
  if (section === 'education') {
    if (id === 'education-empty') return { label: text.open.education, at: { part: 'education' } };
    if (field !== 'start' && field !== 'end') return start;
    return {
      label: text.open.education,
      of: fill(text.open.forEntry, { place: placeName(finding, resume) }),
      at: { part: 'education', entry: where?.entryIndex, field },
    };
  }
  if (section !== 'experience' && section !== 'projects') return start;
  if (field === 'start' || field === 'end' || field === 'link') {
    return {
      label: field === 'link' ? text.open.link : text.open.dates,
      of: fill(text.open.ofEntry, { place: placeName(finding, resume) }),
      at: { part: section, entry: where?.entryIndex, field },
    };
  }
  const point = where?.bulletIndex;
  if (point === undefined && field !== 'bullets') return start;
  return {
    label: point === undefined ? text.open.points : fill(text.open.point, { n: number(point + 1) }),
    of: fill(text.open.of, { place: placeName(finding, resume) }),
    at: { part: section, entry: where?.entryIndex, point },
  };
}

/** The one line of counts, in words: "2 things to fix, 5 to improve, 1 to note." */
export function countsLine(counts: Record<'fix' | 'improve' | 'note', number>): string {
  if (counts.fix + counts.improve + counts.note === 0) return text.clear;
  const parts = [
    counts.fix > 0 ? plural(text.counts.fix, counts.fix) : text.counts.noFix,
    counts.improve > 0 && plural(text.counts.improve, counts.improve),
    counts.note > 0 && plural(text.counts.note, counts.note),
  ].filter(Boolean);
  return fill(text.counts.line, { parts: parts.join(', ') });
}
