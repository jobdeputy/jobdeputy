import { PRACTICE_LISTS, PRACTICE_PARTS } from '@jobdeputy/shared/practice';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { openPlace } from '@/components/app-shell.tsx';
import { type ChatKey, chatKey } from '@/components/chat/key-states.tsx';
import {
  PracticeKey,
  PracticeProblem,
  resumeUsed,
} from '@/components/interview/practice-parts.tsx';
import { PracticeQuestions } from '@/components/interview/practice-questions.tsx';
import { PracticeSetup } from '@/components/interview/practice-setup.tsx';
import { PracticeSummary } from '@/components/interview/practice-summary.tsx';
import { FactLine, factOf } from '@/components/jobs/fact-line.tsx';
import { dayHere } from '@/components/jobs/job-text.ts';
import {
  JOBS_TABLE_SKELETON,
  type JobsColumn,
  JobsTable,
  TableEmpty,
} from '@/components/jobs/jobs-table.tsx';
import { isAppliedStage } from '@/components/jobs/stage-steps.tsx';
import { HOME_PAGE, MATCHES_TAB, practicePath } from '@/components/jobs/tabs.ts';
import { PageIntro } from '@/components/page-intro.tsx';
import { LoadFailed, useSaying } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { AI_QUERY_KEY, useAiModel } from '@/lib/api/ai.ts';
import { companyName, type JobSummary, useAllApplications } from '@/lib/api/jobs.ts';
import { useAuth } from '@/lib/auth/index.ts';
import { useChatSite } from '@/lib/chat/service.ts';
import type { ChatEndpoint } from '@/lib/chat/stream.ts';
import type { Practice } from '@/lib/practice/kept.ts';
import {
  type PracticeStep,
  usePractice,
  usePracticeEndpoint,
} from '@/lib/practice/use-practice.ts';
import { navigate, useSearch } from '@/lib/router.ts';

const text = copy.practicePage;
const SIGNED_OUT = { code: 'signed-out' };

/** An interview may still come: not one that ended, nor one with an offer. Interviewing first, then the newest applied. */
function toPractise(jobs: readonly JobSummary[]) {
  return jobs
    .filter((job) => job.status === 'applied' || job.status === 'interviewing')
    .sort((a, b) => Number(b.status === 'interviewing') - Number(a.status === 'interviewing'));
}

/**
 * #1213 (0038): practise an interview: choose an application, answer the questions, read what to
 * work on. Only where the site has the in-app chat; elsewhere (prod) its address opens the app's
 * first page.
 */
export function PracticePage({ email }: { email: string }) {
  const site = useChatSite();
  const endpoint = usePracticeEndpoint();
  const auth = useAuth();
  const user = useQuery({
    queryKey: ['user-id', email],
    queryFn: () => auth.userId(),
    staleTime: Infinity,
    enabled: Boolean(endpoint),
  });
  const jobId = new URLSearchParams(useSearch()).get('job');
  const apps = useAllApplications();
  const ai = useAiModel();
  const none = endpoint === null;
  useEffect(() => {
    if (none) navigate(HOME_PAGE.path, { replace: true });
  }, [none]);
  if (none) return null;
  const userId = user.data;
  const signedOut = userId === null;
  const reads = [site, apps, ai, user];
  const failed = reads.find((read) => read.isError && !read.data);
  const jobs = toPractise(apps.data ?? []);
  const job = jobs.find((each) => each.jobId === jobId);
  // The job asked for, or the only one there is, may be on a later page of the applications.
  const looking = apps.loadingRest && !job && (jobId !== null || jobs.length === 0);
  const data = endpoint && userId && apps.data && ai.data && !looking;
  return (
    <QueryRegion
      query={{
        data: data ? { endpoint, userId, ai: ai.data } : undefined,
        isLoading: !data && !failed && !signedOut,
        isPending: !data && !failed && !signedOut,
        isPaused: !data && reads.some((read) => read.isPaused),
        isError: failed !== undefined || signedOut,
        // Read again in the background: nothing to say under a person's answer.
        isFetching: !data && reads.some((read) => read.isFetching),
      }}
      skeleton={JOBS_TABLE_SKELETON}
      label={text.loading}
      error={
        signedOut ? (
          <PracticeProblem problem={SIGNED_OUT} />
        ) : (
          <LoadFailed
            error={failed?.error}
            message={text.loadFailed}
            retry={copy.chat.retry}
            onRetry={() => {
              for (const read of reads) if (read.isError) void read.refetch();
            }}
            retrying={reads.some((read) => read.isError && read.isFetching)}
          />
        )
      }
    >
      {(read) => {
        const found = chatKey(read.ai, Date.now(), 'practice');
        return job ? (
          <PracticeFor
            key={job.jobId}
            job={job}
            found={found}
            endpoint={read.endpoint}
            userId={read.userId}
          />
        ) : (
          <Choose jobs={jobs} found={found} rest={apps} />
        );
      }}
    </QueryRegion>
  );
}

function stageName(job: JobSummary) {
  return isAppliedStage(job.status) ? copy.applicationsPage.stage.names[job.status] : '';
}

/** The applications to choose from: the job, the company, the résumé used and the stage. */
function Choose({
  jobs,
  found,
  rest,
}: {
  jobs: JobSummary[];
  found: ChatKey;
  rest: ReturnType<typeof useAllApplications>;
}) {
  const columns: JobsColumn<JobSummary>[] = [
    {
      key: 'job',
      label: text.table.job,
      title: true,
      cell: (job) => <span className="[overflow-wrap:anywhere]">{job.title}</span>,
    },
    { key: 'company', label: text.table.company, cell: companyName },
    { key: 'resume', label: text.table.resume, cell: resumeUsed },
    { key: 'applied', label: text.table.applied, cell: (job) => dayHere(job.appliedAt) },
    { key: 'stage', label: text.table.stage, cell: stageName },
    {
      key: 'practise',
      label: text.table.practise,
      cell: (job) => {
        const path = practicePath(job.jobId);
        return (
          <Button
            asChild
            variant={job.status === 'interviewing' ? 'default' : 'outline'}
            className="min-h-11"
          >
            <a
              href={path}
              aria-label={fill(text.table.practiseFor, {
                title: job.title,
                company: companyName(job),
              })}
              onClick={(event) => openPlace(event, path)}
            >
              {text.table.practise}
            </a>
          </Button>
        );
      },
    },
  ];
  return (
    <div className="grid w-full max-w-(--app-content-max) grid-cols-[minmax(0,1fr)] content-start gap-8">
      <div className="max-w-[880px]">
        <PageIntro id="practice-title" compact title={text.title} intro={text.intro} />
      </div>
      {found.state === 'none' && <PracticeKey found={found} onAgreed={() => undefined} />}
      {rest.restFailed && (
        <LoadFailed
          key={rest.errorUpdateCount}
          error={rest.error}
          message={copy.applicationsPage.list.restFailed}
          retry={copy.chat.retry}
          onRetry={rest.retryRest}
          retrying={rest.isFetching}
        />
      )}
      {(jobs.length > 0 || !rest.restFailed) && (
        <JobsTable
          label={text.table.label}
          columns={columns}
          rows={jobs}
          rowKey={(job) => job.jobId}
          empty={
            <TableEmpty
              title={text.empty.title}
              line={text.empty.line}
              action={
                <Button asChild>
                  <a
                    href={MATCHES_TAB.path}
                    onClick={(event) => openPlace(event, MATCHES_TAB.path)}
                  >
                    {text.empty.action}
                  </a>
                </Button>
              }
            />
          }
        />
      )}
    </div>
  );
}

/** One application's practice: before it starts, its questions, then what to work on. */
function PracticeFor({
  job,
  found,
  endpoint,
  userId,
}: {
  job: JobSummary;
  found: ChatKey;
  endpoint: ChatEndpoint;
  userId: string;
}) {
  const queries = useQueryClient();
  const { spoken, say } = useSaying();
  const state = usePractice(endpoint, userId, job.jobId, (step, practice, problem) => {
    // The page's alert says a problem. It may be the key, or its agreement: read again.
    if (problem) {
      if (problem.code.startsWith('practice-')) {
        void queries.invalidateQueries({ queryKey: AI_QUERY_KEY });
      }
      return;
    }
    // Read out once, whole: word by word would never be heard to the end.
    if (step === 'feedback') say(spokenFeedback(practice));
    if (step === 'summary') say(spokenSummary(practice));
  });
  const { practice, busy } = state;
  const facts = (
    <FactLine
      facts={[
        ...factOf('title', job.title),
        ...factOf('company', companyName(job)),
        ...factOf('stage', stageName(job)),
      ]}
    />
  );
  const shown = { facts, found, state };
  return (
    <div className="mx-auto grid w-full max-w-[46rem] grid-cols-[minmax(0,1fr)] content-start gap-6">
      {!practice ? (
        <PracticeSetup job={job} found={found} state={state} />
      ) : practice.ended ? (
        <PracticeSummary {...shown} practice={practice} />
      ) : (
        <PracticeQuestions {...shown} practice={practice} />
      )}
      <p role="status" className="sr-only">
        {busy ? WAITS[busy] : spoken}
      </p>
    </div>
  );
}

/** Read out while a step is on its way. */
const WAITS: Record<PracticeStep, string> = {
  questions: text.setup.starting,
  feedback: text.questions.reading,
  summary: text.summary.writing,
};

function spokenFeedback(practice: Practice | null): string {
  const feedback = practice?.answers[practice.at]?.feedback ?? {};
  return PRACTICE_PARTS.flatMap((part) =>
    feedback[part] ? [`${text.questions.feedback[part]}: ${feedback[part]}`] : [],
  ).join('\n');
}

function spokenSummary(practice: Practice | null): string {
  return PRACTICE_LISTS.flatMap((list) => {
    const points = practice?.points[list] ?? [];
    return points.length > 0 ? [`${text.summary[list]}: ${points.join(' ')}`] : [];
  }).join('\n');
}
