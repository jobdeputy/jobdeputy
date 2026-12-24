import type { StructuredResume } from '@jobdeputy/shared/resume';
import type { ReactNode } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { freshIds, monthOf } from '@/lib/resume-history.ts';
import type { Help } from './resume-facts.tsx';

// #124: a résumé's jobs and projects in its editor, as typed. #1022, #1039: in the base résumé's
// editor their own facts can be typed too (a title, an employer, dates, a project's name and link),
// and one added or removed. The base résumé is the person's own statement, as their file is: a
// title typed here counts as proof of a skill, as one read from the file does (`evidenceText`).

const text = copy.resumesPage.edit.facts;
const words = copy.resumesPage.edit.experience;
const { sameName, entryLabel } = copy.matchesPage.tailor.edit;

/** The schema's limits (packages/shared resume.ts), kept here as the form's. */
export const MAX_ENTRIES = { experience: 12, projects: 8 } as const;
const MAX = {
  title: 120,
  employer: 120,
  location: 120,
  start: 40,
  end: 40,
  name: 120,
  link: 300,
} as const;

/** A line as typed, with a key of its own (rows keep theirs when one above is removed). */
export interface Point {
  key: number;
  text: string;
}

interface Entry {
  key: number;
  /** Its place in the résumé as read; none for one added here. */
  from?: number;
  /** Its name as read, which doesn't change as it is typed; none for one added here. */
  label?: string;
  bullets: Point[];
}

const JOB_FIELDS = ['title', 'employer', 'location', 'start', 'end'] as const;
export type JobField = (typeof JOB_FIELDS)[number];
export interface Job extends Entry, Record<JobField, string> {}

const PROJECT_FIELDS = ['name', 'link'] as const;
export type ProjectField = (typeof PROJECT_FIELDS)[number];
export interface Project extends Entry, Record<ProjectField, string> {}

/** Entries named alike (a role held twice) get their place in the name, so each control's name is its own. */
export function distinct<T extends { label: string }>(entries: T[]): T[] {
  const count = new Map<string, number>();
  for (const e of entries) count.set(e.label, (count.get(e.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return entries.map((e) => {
    if ((count.get(e.label) ?? 0) < 2) return e;
    const n = (seen.get(e.label) ?? 0) + 1;
    seen.set(e.label, n);
    return { ...e, label: fill(sameName, { label: e.label, n: String(n) }) };
  });
}

export const pointsOf = (list: readonly string[], nextKey: () => number): Point[] =>
  list.map((text) => ({ key: nextKey(), text }));

/** The points as typed, without the empty ones. */
export const typedPoints = (list: readonly Point[]) =>
  list.map((point) => point.text.trim()).filter(Boolean);

export const jobsOf = (resume: StructuredResume, nextKey: () => number) =>
  distinct(
    resume.experience.map(
      ({ title, employer, location = '', start = '', end = '', bullets }, from) => ({
        key: nextKey(),
        from,
        label: fill(entryLabel, { title, employer }),
        ...{ title, employer, location, start, end },
        bullets: pointsOf(bullets, nextKey),
      }),
    ),
  );

export const projectsOf = (resume: StructuredResume, nextKey: () => number) =>
  distinct(
    resume.projects.map(({ name, link = '', bullets }, from) => ({
      key: nextKey(),
      from,
      label: name,
      ...{ name, link },
      bullets: pointsOf(bullets, nextKey),
    })),
  );

/** One to fill in, with a first point to write. */
export const newJob = (nextKey: () => number): Job => ({
  key: nextKey(),
  ...{ title: '', employer: '', location: '', start: '', end: '' },
  bullets: pointsOf([''], nextKey),
});
export const newProject = (nextKey: () => number): Project => ({
  key: nextKey(),
  ...{ name: '', link: '' },
  bullets: pointsOf([''], nextKey),
});

/** Each entry's name: as read, or "New job 1" for one added here. */
export function namesOf(entries: readonly Entry[], newEntry: string): string[] {
  let added = 0;
  return entries.map((entry) => entry.label ?? fill(newEntry, { n: String(++added) }));
}

/** One added and left empty: not saved, as an empty link isn't. */
const untouched = (entry: Entry, fields: readonly string[]) =>
  entry.from === undefined &&
  fields.every((typed) => typed.trim() === '') &&
  typedPoints(entry.bullets).length === 0;
const jobUntouched = (job: Job) =>
  untouched(
    job,
    JOB_FIELDS.map((field) => job[field]),
  );
const projectUntouched = (project: Project) => untouched(project, [project.name, project.link]);

/** What a job can't be saved without, as the API: its title and its employer. */
export const jobMissing = (job: Job): ('title' | 'employer')[] =>
  jobUntouched(job) ? [] : (['title', 'employer'] as const).filter((f) => job[f].trim() === '');

export const projectMissing = (project: Project) =>
  project.name.trim() === '' && !projectUntouched(project);

/** The fields that were filled in, trimmed; a blank one is left out. */
export function given<K extends string>(typed: Record<K, string>): Partial<Record<K, string>> {
  const kept = Object.entries<string>(typed)
    .map(([field, value]) => [field, value.trim()])
    .filter(([, value]) => value);
  return Object.fromEntries(kept) as Partial<Record<K, string>>;
}

/**
 * The résumé's jobs as typed. One added goes above the first job that started before it (a résumé
 * lists the newest first), or last when its start can't be read.
 */
export function jobsFrom(original: StructuredResume, jobs: Job[]): StructuredResume['experience'] {
  const newId = freshIds(
    'e',
    original.experience.map((entry) => entry.id),
  );
  const made = (job: Job, id: string) => ({
    id,
    title: job.title.trim(),
    employer: job.employer.trim(),
    ...given({ location: job.location, start: job.start, end: job.end }),
    bullets: typedPoints(job.bullets),
  });
  const list: StructuredResume['experience'] = [];
  for (const job of jobs) {
    const before = job.from === undefined ? undefined : original.experience[job.from];
    if (before) list.push(made(job, before.id));
  }
  for (const job of jobs) {
    if (job.from !== undefined || jobUntouched(job)) continue;
    const start = monthOf(job.start);
    const at = start ? list.findIndex((one) => (monthOf(one.start) ?? start) < start) : -1;
    list.splice(at < 0 ? list.length : at, 0, made(job, newId()));
  }
  return list;
}

/** The résumé's projects as typed; one added goes last. */
export function projectsFrom(
  original: StructuredResume,
  projects: Project[],
): StructuredResume['projects'] {
  const newId = freshIds(
    'p',
    original.projects.map((entry) => entry.id),
  );
  return projects
    .filter((project) => !projectUntouched(project))
    .map((project) => ({
      id: (project.from === undefined ? undefined : original.projects[project.from]?.id) ?? newId(),
      name: project.name.trim(),
      ...given({ link: project.link }),
      bullets: typedPoints(project.bullets),
    }));
}

/** One entry: its name with Remove beside it, and its fields as a group of that name. */
export function EntryCard({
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
          aria-label={fill(words.removeEntry, { entry: name })}
          onClick={onRemove}
        >
          {text.remove}
        </Button>
      </div>
      {children}
    </fieldset>
  );
}

/** An entry's place in the form (`data-at`): as read, or its own key for one added here. */
export const placeOf = ({ from, key }: { from?: number; key: number }) => from ?? `new-${key}`;

/** A job's title, employer, place, and dates as its résumé writes them: "Mar 2021", "Present". */
export function JobFields({
  job,
  name,
  help,
  onChange,
}: {
  job: Job;
  /** The job's name, read out with its dates. */
  name: string;
  help: Help;
  onChange: (field: JobField, typed: string) => void;
}) {
  const bind = (field: JobField) => ({
    'data-at': `experience-${placeOf(job)}-${field}`,
    value: job[field],
    maxLength: MAX[field],
    autoComplete: 'off',
    ...help.get(`${field}-${job.key}`),
    onChange: (event: { target: { value: string } }) => onChange(field, event.target.value),
  });
  return (
    <>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label={words.title} {...bind('title')} />
        <Field label={words.employer} hint={words.employerHint} {...bind('employer')} />
      </div>
      <Field label={words.location} hint={words.locationHint} {...bind('location')} />
      <fieldset className="m-0 grid min-w-0 items-start gap-3 border-0 p-0 sm:grid-cols-2">
        <legend className="sr-only">{fill(text.datesOf, { entry: name })}</legend>
        <Field label={text.start} hint={text.startHint} {...bind('start')} />
        <Field label={text.end} hint={text.endHint} {...bind('end')} />
      </fieldset>
    </>
  );
}

export function ProjectFields({
  project,
  name,
  help,
  onChange,
}: {
  project: Project;
  name: string;
  help: Help;
  onChange: (field: ProjectField, typed: string) => void;
}) {
  const bind = (field: ProjectField) => ({
    'data-at': `projects-${placeOf(project)}-${field}`,
    value: project[field],
    maxLength: MAX[field],
    ...help.get(`${field}-${project.key}`),
    onChange: (event: { target: { value: string } }) => onChange(field, event.target.value),
  });
  return (
    <>
      <Field label={words.projectName} autoComplete="off" {...bind('name')} />
      <Field
        label={fill(text.projectLink, { entry: name })}
        hint={text.linkHint}
        inputMode="url"
        autoCapitalize="none"
        spellCheck={false}
        {...bind('link')}
      />
    </>
  );
}
