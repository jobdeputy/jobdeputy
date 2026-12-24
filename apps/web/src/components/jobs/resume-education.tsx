import type { StructuredResume } from '@jobdeputy/shared/resume';
import { Field, TextAreaField } from '@/components/auth/fields.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { freshIds } from '@/lib/resume-history.ts';
import { EntryCard, given, type Point, placeOf, pointsOf, typedPoints } from './resume-entries.tsx';
import type { Help } from './resume-facts.tsx';

// #1022, #1039: education and certifications in the base résumé's editor, as the person types them.
// The honesty checks (`evidenceText` in packages/shared resume-checks.ts) take a degree, its field
// and details, and a certification's name as proof of skills. One typed here counts as one read
// from the person's file does: both are their own statement (the maintainer's decision on #1022).

const text = copy.resumesPage.edit.education;

/** The schema's limits (packages/shared resume.ts), kept here as the form's. */
const MAX = {
  school: 160,
  degree: 160,
  field: 160,
  start: 40,
  end: 40,
  detail: 300,
  name: 160,
  issuer: 120,
  date: 40,
  schools: 6,
  details: 4,
  certifications: 10,
} as const;

const SCHOOL_FIELDS = ['school', 'degree', 'field', 'start', 'end'] as const;
type SchoolField = (typeof SCHOOL_FIELDS)[number];

export interface School extends Record<SchoolField, string> {
  key: number;
  /** Its place in the résumé as read; none for one added here. */
  from?: number;
  details: Point[];
}

const CERTIFICATION_FIELDS = ['name', 'issuer', 'date'] as const;
type CertificationField = (typeof CERTIFICATION_FIELDS)[number];

export interface Certification extends Record<CertificationField, string> {
  key: number;
  /** Its place in the résumé as read; none for one added here. */
  from?: number;
}

export const schoolsOf = (resume: StructuredResume, nextKey: () => number): School[] =>
  resume.education.map(
    ({ school, degree = '', field = '', start = '', end = '', details }, from) => ({
      key: nextKey(),
      from,
      ...{ school, degree, field, start, end },
      details: pointsOf(details, nextKey),
    }),
  );

export const certificationsOf = (
  resume: StructuredResume,
  nextKey: () => number,
): Certification[] =>
  resume.certifications.map(({ name, issuer = '', date = '' }, from) => ({
    key: nextKey(),
    from,
    name,
    issuer,
    date,
  }));

/** One added and left empty: not saved, as an empty link isn't. */
const untouched = (row: School) =>
  row.from === undefined &&
  SCHOOL_FIELDS.every((field) => row[field].trim() === '') &&
  typedPoints(row.details).length === 0;
const certificationUntouched = (row: Certification) =>
  row.from === undefined && CERTIFICATION_FIELDS.every((field) => row[field].trim() === '');

/** An entry can't be saved without its school's name. */
export const schoolMissing = (row: School) => row.school.trim() === '' && !untouched(row);
export const certificationMissing = (row: Certification) =>
  row.name.trim() === '' && !certificationUntouched(row);

/** The résumé's education as typed; one added goes last. */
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
    .map((row) => ({
      id: (row.from === undefined ? undefined : original.education[row.from]?.id) ?? newId(),
      school: row.school.trim(),
      ...given({ degree: row.degree, field: row.field, start: row.start, end: row.end }),
      details: typedPoints(row.details),
    }));
}

/** The résumé's certifications as typed; one added goes last. */
export function certificationsFrom(
  original: StructuredResume,
  certifications: Certification[],
): StructuredResume['certifications'] {
  const newId = freshIds(
    'c',
    original.certifications.map((entry) => entry.id),
  );
  return certifications
    .filter((row) => !certificationUntouched(row))
    .map((row) => ({
      id: (row.from === undefined ? undefined : original.certifications[row.from]?.id) ?? newId(),
      name: row.name.trim(),
      ...given({ issuer: row.issuer, date: row.date }),
    }));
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
      <p className={HINT}>{text.uses}</p>
      {schools.map((row) => {
        const name =
          (row.from === undefined ? undefined : labels[row.from]) ??
          fill(text.newEntry, { n: String(++added) });
        const bind = (field: SchoolField) => ({
          'data-at': `education-${placeOf(row)}-${field}`,
          label: text[field],
          value: row[field],
          maxLength: MAX[field],
          autoComplete: 'off',
          ...help.get(`education-${field}-${row.key}`),
          onChange: (event: { target: { value: string } }) => {
            const typed = event.target.value;
            onChange((was) =>
              was.map((one) => (one.key === row.key ? { ...one, [field]: typed } : one)),
            );
          },
        });
        const setDetails = (change: (details: Point[]) => Point[]) =>
          onChange((was) =>
            was.map((one) =>
              one.key === row.key ? { ...one, details: change(one.details) } : one,
            ),
          );
        return (
          <EntryCard
            key={row.key}
            id={`education-${row.key}`}
            name={name}
            onRemove={() => onChange((was) => was.filter((one) => one.key !== row.key))}
          >
            <Field {...bind('school')} />
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <Field hint={text.degreeHint} {...bind('degree')} />
              <Field hint={text.fieldHint} {...bind('field')} />
            </div>
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <Field hint={text.startHint} {...bind('start')} />
              <Field hint={text.endHint} {...bind('end')} />
            </div>
            {row.details.map((detail, n) => (
              <div key={detail.key} className="grid grid-cols-[1fr_auto] items-end gap-2">
                <TextAreaField
                  label={fill(text.detail, { n: String(n + 1), entry: name })}
                  value={detail.text}
                  maxLength={MAX.detail}
                  rows={2}
                  onChange={(event) => {
                    const typed = event.target.value;
                    setDetails((was) =>
                      was.map((one) => (one.key === detail.key ? { ...one, text: typed } : one)),
                    );
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  aria-label={fill(text.removeDetail, { n: String(n + 1), entry: name })}
                  onClick={() => setDetails((was) => was.filter((one) => one.key !== detail.key))}
                >
                  {copy.matchesPage.tailor.edit.removeMark}
                </Button>
              </div>
            ))}
            {row.details.length < MAX.details && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  aria-label={fill(text.addDetailTo, { entry: name })}
                  onClick={() => setDetails((was) => [...was, { key: nextKey(), text: '' }])}
                >
                  {text.addDetail}
                </Button>
              </div>
            )}
          </EntryCard>
        );
      })}
      {schools.length < MAX.schools && (
        <div>
          <Button
            type="button"
            variant="outline"
            data-at="education-add"
            onClick={() =>
              onChange((was) => [
                ...was,
                {
                  key: nextKey(),
                  ...{ school: '', degree: '', field: '', start: '', end: '' },
                  details: [],
                },
              ])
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
  help,
  pending,
  nextKey,
  onChange,
}: {
  certifications: Certification[];
  /** Each one's name, by its place in the résumé as read. */
  labels: string[];
  help: Help;
  pending: boolean;
  nextKey: () => number;
  onChange: (change: (certifications: Certification[]) => Certification[]) => void;
}) {
  let added = 0;
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" disabled={pending}>
      <legend className="mb-1 p-0 font-[750]">{text.certifications}</legend>
      {certifications.map((row) => {
        const name =
          (row.from === undefined ? undefined : labels[row.from]) ??
          fill(text.newCertification, { n: String(++added) });
        const bind = (field: CertificationField) => ({
          value: row[field],
          maxLength: MAX[field],
          autoComplete: 'off',
          ...help.get(`certification-${field}-${row.key}`),
          onChange: (event: { target: { value: string } }) => {
            const typed = event.target.value;
            onChange((was) =>
              was.map((one) => (one.key === row.key ? { ...one, [field]: typed } : one)),
            );
          },
        });
        return (
          <EntryCard
            key={row.key}
            id={`certification-${row.key}`}
            name={name}
            onRemove={() => onChange((was) => was.filter((one) => one.key !== row.key))}
          >
            <Field label={text.certificationName} {...bind('name')} />
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <Field label={text.issuer} {...bind('issuer')} />
              <Field label={text.date} hint={text.dateHint} {...bind('date')} />
            </div>
          </EntryCard>
        );
      })}
      {certifications.length < MAX.certifications && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              onChange((was) => [...was, { key: nextKey(), name: '', issuer: '', date: '' }])
            }
          >
            {text.addCertification}
          </Button>
        </div>
      )}
    </fieldset>
  );
}
