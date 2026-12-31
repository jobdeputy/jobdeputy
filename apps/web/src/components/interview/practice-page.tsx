import { type MouseEvent, useState } from 'react';
import { openPlace } from '@/components/app-shell.tsx';
import { NoKey } from '@/components/chat/key-guide.tsx';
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
import { MATCHES_TAB, practicePath } from '@/components/jobs/tabs.ts';
import { PageIntro } from '@/components/page-intro.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName, type JobSummary, useAllApplications } from '@/lib/api/jobs.ts';
import { useSearch } from '@/lib/router.ts';

const text = copy.practicePage;

/** MOCK-UP: which state to show (`?state=`); the real page reads the person's key and applications. */
export type MockState = 'ready' | 'no-key' | 'agree' | 'key-stopped' | 'empty' | 'limit';

/** An interview may still come: not one that ended, nor one with an offer. Interviewing first, then the newest applied. */
function toPractise(jobs: readonly JobSummary[]) {
  return jobs
    .filter((job) => job.status === 'applied' || job.status === 'interviewing')
    .sort((a, b) => Number(b.status === 'interviewing') - Number(a.status === 'interviewing'));
}

/** #1213: practise an interview: choose an application, answer the questions, read what to work on. */
export function PracticePage() {
  const search = new URLSearchParams(useSearch());
  const state = (search.get('state') ?? 'ready') as MockState;
  const jobId = search.get('job');
  const apps = useAllApplications();
  return (
    <QueryRegion
      query={{ ...apps, isFetching: apps.isFetching && !apps.data }}
      skeleton={JOBS_TABLE_SKELETON}
      label={text.loading}
      error={
        <LoadFailed
          error={apps.error}
          message={text.loadFailed}
          retry={copy.chat.retry}
          onRetry={() => void apps.refetch()}
          retrying={apps.isFetching}
        />
      }
    >
      {(all) => {
        const jobs = state === 'empty' ? [] : toPractise(all);
        const job = jobId === 'first' ? jobs[0] : jobs.find((each) => each.jobId === jobId);
        return job ? (
          <Practice key={job.jobId} job={job} state={state} at={search.get('at')} />
        ) : (
          <Choose jobs={jobs} state={state} />
        );
      }}
    </QueryRegion>
  );
}

/** The résumé the questions are made from: the one sent, else the default one. */
export function resumeUsed(job: JobSummary) {
  return job.appliedResumeId
    ? fill(text.resume.tailored, { company: companyName(job) })
    : text.resume.usual;
}

function stageName(job: JobSummary) {
  return isAppliedStage(job.status) ? copy.applicationsPage.stage.names[job.status] : '';
}

const open = (event: MouseEvent<HTMLAnchorElement>, path: string) => openPlace(event, path);

/** The applications to choose from: the job, the company, the résumé used and the stage. */
function Choose({ jobs, state }: { jobs: JobSummary[]; state: MockState }) {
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
        const path = practicePath(job.jobId, state === 'ready' ? undefined : state);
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
              onClick={(event) => open(event, path)}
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
      {state === 'no-key' && (
        <section aria-labelledby="practice-key" className="grid gap-3">
          <h2 id="practice-key" className="m-0 text-center text-xl font-[700] tracking-[-0.02em]">
            {text.noKey}
          </h2>
          <NoKey onOpen={open} />
        </section>
      )}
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
                <a href={MATCHES_TAB.path} onClick={(event) => open(event, MATCHES_TAB.path)}>
                  {text.empty.action}
                </a>
              </Button>
            }
          />
        }
      />
    </div>
  );
}

/** One application's practice: before it starts, its questions, then what to work on. */
function Practice({ job, state, at }: { job: JobSummary; state: MockState; at: string | null }) {
  const [step, setStep] = useState(at ?? 'start');
  const [answers, setAnswers] = useState<readonly (string | null)[]>([]);
  const facts = (
    <FactLine
      facts={[
        ...factOf('title', job.title),
        ...factOf('company', companyName(job)),
        ...factOf('stage', stageName(job)),
      ]}
    />
  );
  return (
    <div className="mx-auto grid w-full max-w-[46rem] grid-cols-[minmax(0,1fr)] content-start gap-6">
      {step === 'start' && (
        <PracticeSetup job={job} state={state} onStart={() => setStep('questions')} />
      )}
      {(step === 'questions' || step === 'feedback') && (
        <PracticeQuestions
          facts={facts}
          keyStopped={state === 'key-stopped'}
          withFeedback={step === 'feedback'}
          onEnd={(given) => {
            setAnswers(given);
            setStep('summary');
          }}
        />
      )}
      {step === 'summary' && (
        <PracticeSummary
          facts={facts}
          answers={answers}
          onAgain={() => {
            setAnswers([]);
            setStep('questions');
          }}
        />
      )}
    </div>
  );
}
