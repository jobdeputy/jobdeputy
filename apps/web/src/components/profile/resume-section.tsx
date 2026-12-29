import type { StructuredResume } from '@jobdeputy/shared/resume';
import { useQuery } from '@tanstack/react-query';
import { Field } from '@/components/auth/fields.tsx';
import { DocumentIcon } from '@/components/icons.tsx';
import { BaseResumeEditButton } from '@/components/resumes/base-resume-editor.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { QueryRegion, type QueryState } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type Document, getStructured, structuredKey, useDocuments } from '@/lib/api/documents.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { type ResumeSuggestions, useResumeSuggestions } from '@/lib/api/resume-suggestions.ts';
import { type Done, type FactRow, Facts, Group, GroupForm, isEmpty } from './group.tsx';
import type { FormSpec } from './profile-form.tsx';
import { ProfileSection, stateOf } from './profile-section.tsx';
import { SourceNote } from './source-note.tsx';

const text = copy.profilePage.resume;

/** A job or a school as this section lists it, from either the résumé's sections or its reading. */
export interface HistoryLine {
  key: string;
  /** "Staff software engineer, Acme Cloud" */
  name: string;
  /** "2021-03 – present", or nothing. */
  when: string;
}

/**
 * #674: what the deputy read in the résumé (its experience and education, and the years of
 * experience the set-up took from it), said to come from the résumé. The sections are the
 * default résumé's structured copy, which drafts read and the résumé's Edit changes (the set-up's
 * review saves its edits there, #479); before that copy exists, what the reading found
 * (`GET /me/profile/suggestions`), shown as it is. The skills it found are in Skills.
 */
export function ResumeSection({
  profile,
  say,
  bare = false,
}: {
  profile: Profile;
  say: (w: string) => void;
  bare?: boolean;
}) {
  const history = useResumeHistory();
  const years: FactRow[] = [
    [
      text.years.label,
      typeof profile.yearsExperience === 'number'
        ? fill(text.years.value, { years: String(profile.yearsExperience) })
        : undefined,
    ],
  ];
  return (
    <ProfileSection
      id="resume-read"
      icon={<DocumentIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
      state={
        history.document
          ? history.document.title
          : history.query.data?.none === text.noResume
            ? text.noneState
            : ''
      }
      {...stateOf(years)}
      bare={bare}
    >
      {history.document && (
        <div className="mt-[13px] grid justify-items-start gap-[13px]">
          <p className="m-0 text-sm text-muted-foreground">
            {fill(text.readFrom, { name: history.document.title })}
          </p>
          <BaseResumeEditButton
            document={history.document}
            named={<span className="sr-only"> {history.document.title}</span>}
            onSaved={say}
          />
        </div>
      )}
      <QueryRegion
        query={history.query}
        skeleton={{ kind: 'block', rows: 3 }}
        label={text.loading}
        error={
          <LoadFailed
            error={history.error}
            message={text.loadFailed}
            retry={text.retry}
            onRetry={history.retry}
          />
        }
      >
        {({ jobs, schools, none }) => (
          <>
            <Group
              id="resume-experience"
              title={text.experience.title}
              say={say}
              editable={false}
              note={jobs.length > 0 && <SourceNote from="resume" />}
              view={<HistoryList lines={jobs} none={none ?? text.experience.none} />}
              editor={() => null}
            />
            <Group
              id="resume-education"
              title={text.education.title}
              say={say}
              editable={false}
              note={schools.length > 0 && <SourceNote from="resume" />}
              view={<HistoryList lines={schools} none={none ?? text.education.none} />}
              editor={() => null}
            />
          </>
        )}
      </QueryRegion>
      <Group
        id="resume-years"
        title={text.years.title}
        say={say}
        note={typeof profile.yearsExperience === 'number' && <SourceNote from="resume" />}
        empty={isEmpty(years)}
        view={<Facts facts={years} />}
        editor={(done) => <YearsForm profile={profile} {...done} />}
      />
    </ProfileSection>
  );
}

interface History {
  jobs: HistoryLine[];
  schools: HistoryLine[];
  none?: string;
}

function HistoryList({ lines, none }: { lines: readonly HistoryLine[]; none: string }) {
  if (lines.length === 0) {
    return <p className="m-0 text-[0.9375rem] text-muted-foreground">{none}</p>;
  }
  return (
    <ul className="m-0 grid list-none p-0">
      {lines.map((line) => (
        <li
          key={line.key}
          className="grid gap-1 border-b border-line-soft py-[13px] last:border-b-0 @[560px]:grid-cols-[minmax(0,1fr)_auto] @[560px]:items-baseline @[560px]:gap-x-[21px]"
        >
          <span className="min-w-0 text-[0.9375rem] font-[650] wrap-anywhere text-ink">
            {line.name}
          </span>
          {line.when && <span className="text-sm text-muted-foreground">{line.when}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * The résumé's jobs and schools, newest first as written: from the default résumé's structured
 * copy when it has one, else from what the reading found. `none`: why nothing shows yet. The
 * reads behind it are one `query` to the page: "None found" is said only once they have answered.
 */
function useResumeHistory(): {
  document: Document | undefined;
  query: QueryState<History>;
  error: unknown;
  retry: () => void;
} {
  const api = useApi();
  const documents = useDocuments();
  const ready = (documents.data ?? []).filter((d) => d.status === 'ready');
  const document = ready.find((d) => d.isDefault) ?? ready[0];
  const structured = useQuery({
    queryKey: structuredKey(document?.documentId ?? 'none'),
    queryFn: () => getStructured(api, document?.documentId ?? ''),
    enabled: document !== undefined,
    // 409 `not_structured`: no sections yet; the reading's answer is shown instead.
    retry: false,
  });
  const read = useResumeSuggestions({ enabled: document !== undefined });
  const reads = [documents, structured, read];
  const history = ((): History | undefined => {
    if (!documents.data) return undefined;
    if (!document) return { jobs: [], schools: [], none: text.noResume };
    if (structured.data) return fromSections(structured.data.resume);
    if (!structured.error) return undefined;
    if (read.data?.status === 'ready') return fromReading(read.data);
    if (read.data?.status === 'reading') return { jobs: [], schools: [], none: text.reading };
    const notYet =
      structured.error instanceof ApiError && structured.error.code === 'not_structured';
    return notYet && read.data ? { jobs: [], schools: [] } : undefined;
  })();
  const waiting =
    history === undefined &&
    // The other two wait for a résumé: with none known they are off, which also counts as pending.
    (documents.isPending || (document !== undefined && (structured.isPending || read.isPending)));
  return {
    document,
    query: {
      data: history,
      isPending: waiting,
      isLoading: waiting && !reads.some((each) => each.isPaused),
      isPaused: waiting && reads.some((each) => each.isPaused),
      isFetching: waiting,
      isError: history === undefined && !waiting,
    } as QueryState<History>,
    error: documents.error ?? read.error ?? structured.error,
    retry: () => {
      for (const each of reads) if (each.isError) void each.refetch();
    },
  };
}

const span = (start: string | undefined, end: string | undefined, current = false) =>
  start || end ? `${start ?? ''} – ${end ?? (current ? text.present : '')}`.trim() : '';

export function fromSections(resume: Pick<StructuredResume, 'experience' | 'education'>) {
  return {
    jobs: resume.experience.map((job) => ({
      key: job.id,
      name: [job.title, job.employer].filter(Boolean).join(', '),
      when: span(job.start, job.end, true),
    })),
    schools: resume.education.map((school) => ({
      key: school.id,
      name: [[school.degree, school.field].filter(Boolean).join(', '), school.school]
        .filter(Boolean)
        .join(', '),
      when: school.end ?? '',
    })),
  };
}

function fromReading(read: ResumeSuggestions) {
  return {
    jobs: (read.experience ?? []).map((job, at) => ({
      key: `job-${at}`,
      name: [job.title, job.company].filter(Boolean).join(', '),
      when: span(job.start, job.end, true),
    })),
    schools: (read.education ?? []).map((school, at) => ({
      key: `school-${at}`,
      name: [school.degree, school.school].filter(Boolean).join(', '),
      when: school.end ?? '',
    })),
  };
}

export const yearsSpec: FormSpec<'years'> = {
  fields: {
    years: {
      read: (profile) =>
        typeof profile.yearsExperience === 'number' ? String(profile.yearsExperience) : '',
      paths: ['yearsExperience'],
      invalid: text.years.invalid,
    },
  },
  apply(body, answers) {
    const years = Number(answers.years);
    if (answers.years === '') delete body.yearsExperience;
    // Not a whole number: sent as typed, so the API's check names the field.
    else body.yearsExperience = Number.isInteger(years) ? years : answers.years;
  },
  savedMeanwhile: copy.profilePage.errors.savedMeanwhile,
  changedElsewhere: copy.profilePage.errors.changedElsewhere,
};

function YearsForm({ profile, ...done }: Done & { profile: Profile }) {
  return (
    <GroupForm spec={yearsSpec} profile={profile} {...done}>
      {(bind) => (
        <Field
          label={text.years.label}
          inputMode="numeric"
          hint={text.years.hint}
          {...bind('years')}
        />
      )}
    </GroupForm>
  );
}
