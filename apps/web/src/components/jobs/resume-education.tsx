import type { StructuredResume } from '@jobdeputy/shared/resume';
import type { ReactNode } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { freshIds } from '@/lib/resume-history.ts';
import type { Help } from './resume-facts.tsx';

// #1022, #1039: education and certifications in the base résumé's editor, as the person types them.
// Only what proves no skill can be typed. The honesty checks (`evidenceText` in packages/shared
// resume-checks.ts) take a degree, its field and details, and a certification's name as proof of
// skills, so those are shown and stay as read: a certification, which is nothing without its name,
// can be removed here but not added.

const text = copy.resumesPage.edit.education;

/** The schema's limits (packages/shared resume.ts), kept here as the form's. */
const MAX = { school: 160, issuer: 120, date: 40, schools: 6 } as const;

const SCHOOL_FIELDS = ['school', 'start', 'end'] as const;
type SchoolField = (typeof SCHOOL_FIELDS)[number];

export interface School extends Record<SchoolField, string> {
  key: number;
  /** Its place in the résumé as read; none for one added here. */
  from?: number;
}

export interface Certification {
  key: number;
  /** Its place in the résumé as read. */
  from: number;
  issuer: string;
  date: string;
}

export const schoolsOf = (resume: StructuredResume, nextKey: () => number): School[] =>
  resume.education.map(({ school, start = '', end = '' }, from) => ({
    key: nextKey(),
    from,
    school,
    start,
    end,
  }));

export const certificationsOf = (
  resume: StructuredResume,
  nextKey: () => number,
): Certification[] =>
  resume.certifications.map(({ issuer = '', date = '' }, from) => ({
    key: nextKey(),
    from,
    issuer,
    date,
  }));

/** One added and left empty: not saved, as an empty link isn't. */
const untouched = (row: School) =>
  row.from === undefined && SCHOOL_FIELDS.every((field) => row[field].trim() === '');

/** An entry can't be saved without its school's name. */
export const schoolMissing = (row: School) => row.school.trim() === '' && !untouched(row);

/** The résumé's education as typed; a degree, its field and its details stay as they were. */
export function educationFrom(
  original: StructuredResume,
  schools: School[],
): StructuredResume['education'] {
  const newId = freshIds(
    'd',
    original.education.map((entry) => entry.id),
  );
  return schools
    .filter((row) => !untouched(row))
    .map((row) => {
      const before = row.from === undefined ? undefined : original.education[row.from];
      const { start: _, end: __, ...rest } = before ?? { id: newId(), details: [] };
      const [start, end] = [row.start.trim(), row.end.trim()];
      return {
        ...rest,
        school: row.school.trim(),
        ...(start ? { start } : {}),
        ...(end ? { end } : {}),
      };
    });
}

/** The résumé's certifications as typed; each name stays as it was. */
export function certificationsFrom(
  original: StructuredResume,
  certifications: Certification[],
): StructuredResume['certifications'] {
  return certifications.flatMap((row) => {
    const before = original.certifications[row.from];
    if (!before) return [];
    const [issuer, date] = [row.issuer.trim(), row.date.trim()];
    return [
      {
        id: before.id,
        name: before.name,
        ...(issuer ? { issuer } : {}),
        ...(date ? { date } : {}),
      },
    ];
  });
}

/** One entry: its name with Remove beside it, and its fields as a group of that name. */
function Entry({
  id,
  name,
  onRemove,
  children,
}: {
  id: string;
  name: string;
  onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <fieldset
      aria-labelledby={id}
      className="m-0 grid min-w-0 gap-3 rounded-[14px] border border-line p-3"
    >
      <div className="flex items-start justify-between gap-3">
        <h4 id={id} className="m-0 min-w-0 self-center text-sm font-[700] wrap-anywhere">
          {name}
        </h4>
        <Button
          type="button"
          variant="outline"
          aria-label={fill(text.removeEntry, { entry: name })}
          onClick={onRemove}
        >
          {text.remove}
        </Button>
      </div>
      {children}
    </fieldset>
  );
}

const HINT = 'm-0 text-[0.8125rem] text-muted-foreground';

export function EducationFields({
  schools,
  labels,
  help,
  pending,
  nextKey,
  onChange,
}: {
  schools: School[];
  /** Each entry's name, by its place in the résumé as read. */
  labels: string[];
  help: Help;
  pending: boolean;
  nextKey: () => number;
  onChange: (change: (schools: School[]) => School[]) => void;
}) {
  let added = 0;
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" disabled={pending}>
      <legend className="mb-1 p-0 font-[750]">{text.education}</legend>
      <p className={HINT}>{text.degreeStays}</p>
      {schools.map((row) => {
        const name =
          (row.from === undefined ? undefined : labels[row.from]) ??
          fill(text.newEntry, { n: String(++added) });
        const bind = (field: SchoolField) => ({
          'data-at': `education-${row.from ?? `new-${row.key}`}-${field}`,
          label: text[field],
          value: row[field],
          maxLength: field === 'school' ? MAX.school : MAX.date,
          autoComplete: 'off',
          error: help.get(`education-${field}-${row.key}`) ?? null,
          onChange: (event: { target: { value: string } }) => {
            const typed = event.target.value;
            onChange((was) =>
              was.map((one) => (one.key === row.key ? { ...one, [field]: typed } : one)),
            );
          },
        });
        return (
          <Entry
            key={row.key}
            id={`education-${row.key}`}
            name={name}
            onRemove={() => onChange((was) => was.filter((one) => one.key !== row.key))}
          >
            <Field {...bind('school')} />
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <Field hint={text.startHint} {...bind('start')} />
              <Field hint={text.endHint} {...bind('end')} />
            </div>
          </Entry>
        );
      })}
      {schools.length < MAX.schools && (
        <div>
          <Button
            type="button"
            variant="outline"
            data-at="education-add"
            onClick={() =>
              onChange((was) => [...was, { key: nextKey(), school: '', start: '', end: '' }])
            }
          >
            {text.add}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

export function CertificationFields({
  certifications,
  labels,
  pending,
  onChange,
}: {
  certifications: Certification[];
  /** Each one's name, by its place in the résumé as read. */
  labels: string[];
  pending: boolean;
  onChange: (change: (certifications: Certification[]) => Certification[]) => void;
}) {
  // None in the résumé: nothing to change, and one can't be added here.
  if (labels.length === 0) return null;
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" disabled={pending}>
      <legend className="mb-1 p-0 font-[750]">{text.certifications}</legend>
      <p className={HINT}>{text.nameStays}</p>
      {certifications.map((row) => {
        const bind = (field: 'issuer' | 'date') => ({
          label: text[field],
          value: row[field],
          maxLength: MAX[field],
          autoComplete: 'off',
          onChange: (event: { target: { value: string } }) => {
            const typed = event.target.value;
            onChange((was) =>
              was.map((one) => (one.key === row.key ? { ...one, [field]: typed } : one)),
            );
          },
        });
        return (
          <Entry
            key={row.key}
            id={`certification-${row.key}`}
            name={labels[row.from] ?? ''}
            onRemove={() => onChange((was) => was.filter((one) => one.key !== row.key))}
          >
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <Field {...bind('issuer')} />
              <Field hint={text.dateHint} {...bind('date')} />
            </div>
          </Entry>
        );
      })}
    </fieldset>
  );
}
