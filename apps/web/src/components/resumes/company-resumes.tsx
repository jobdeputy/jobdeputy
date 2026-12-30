import { DocumentIcon } from '@/components/icons.tsx';
import { isAppliedStage } from '@/components/jobs/stage-steps.tsx';
import { APPLICATIONS_TAB, jobPath } from '@/components/jobs/tabs.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName, type JobSummary, useAllApplications } from '@/lib/api/jobs.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';
import { shortDay } from './document-status.ts';

const text = copy.resumesPage.companies;

/** A row of the table: a line between rows; on a narrow card, a card of its own. */
export const ROW_CLASS =
  'border-t border-line @max-3xl:flex @max-3xl:min-w-0 @max-3xl:flex-wrap @max-3xl:items-center @max-3xl:gap-x-[17px] @max-3xl:gap-y-3 @max-3xl:rounded-[16px] @max-3xl:border @max-3xl:p-[13px]';
export const CELL_CLASS =
  'px-[13px] py-[13px] align-middle @max-3xl:block @max-3xl:min-w-0 @max-3xl:p-0 @max-3xl:first:basis-full';

/** The résumé tailored for a company, with the jobs there it was tailored for. */
export interface CompanyResume {
  companyKey: string;
  name: string;
  /** Newest applied first, as Applications lists them. */
  jobs: JobSummary[];
}

/** One résumé for each company with a job that has a tailored one, in the order of `jobs`. */
export function byCompany(jobs: readonly JobSummary[]): CompanyResume[] {
  const companies = new Map<string, CompanyResume>();
  for (const job of jobs) {
    if (!job.match?.resumeDocumentId) continue;
    const company = companies.get(job.companyKey);
    if (company) company.jobs.push(job);
    else
      companies.set(job.companyKey, {
        companyKey: job.companyKey,
        name: companyName(job),
        jobs: [job],
      });
  }
  return [...companies.values()];
}

/** #1267: the companies' résumés, read from Applications (every page of it). */
export function useCompanyResumes() {
  const applications = useAllApplications();
  return {
    rows: byCompany(applications.data ?? []),
    /** Every application is read, so the count is the whole one. */
    complete: applications.data !== undefined && !applications.hasNextPage,
    loading: applications.isPending || applications.loadingRest,
    failed: applications.isError && applications.data === undefined,
    restFailed: applications.restFailed,
    retrying: applications.isFetching,
    retry: applications.restFailed ? applications.retryRest : () => void applications.refetch(),
  };
}

/** Under the table while the companies' résumés are read, or why they aren't all there. */
export function CompaniesState({ companies }: { companies: ReturnType<typeof useCompanyResumes> }) {
  if (companies.failed || companies.restFailed) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="m-0 text-sm text-danger-ink">
          {companies.failed ? text.loadFailed : text.restFailed}
        </p>
        <Button variant="outline" pending={companies.retrying} onClick={companies.retry}>
          {text.retry}
        </Button>
      </div>
    );
  }
  if (!companies.loading) return null;
  return <p className="m-0 text-sm text-muted-foreground">{text.loading}</p>;
}

/** A company's row: its jobs, each a link to its application. */
export function CompanyRow({ company }: { company: CompanyResume }) {
  const applied = company.jobs[0]?.appliedAt;
  return (
    <tr className={cn(ROW_CLASS, '@max-3xl:border-line @max-3xl:bg-surface')}>
      <th scope="row" className={cn(CELL_CLASS, 'text-start font-normal')}>
        <span className="flex min-w-0 items-center gap-x-[17px]">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-paper-deep text-ink-soft"
          >
            <DocumentIcon />
          </span>
          <span className="grid min-w-0 gap-1">
            <span className="text-[0.9375rem] font-[650] wrap-anywhere">{company.name}</span>
            <span className="text-[0.8125rem] text-muted-foreground">{text.resume}</span>
          </span>
        </span>
      </th>
      <td className={cn(CELL_CLASS, '@max-3xl:basis-full')}>
        <ul className="m-0 grid list-none gap-1 p-0">
          {company.jobs.map((job) => (
            <li key={job.jobId} className="grid justify-items-start">
              <JobLink job={job} />
              <span className="text-[0.8125rem] text-muted-foreground">{jobLine(job)}</span>
            </li>
          ))}
        </ul>
      </td>
      <td colSpan={2} className={cn(CELL_CLASS, 'text-[0.8125rem] text-muted-foreground')}>
        {applied && fill(text.applied, { day: shortDay(applied) })}
      </td>
    </tr>
  );
}

function JobLink({ job }: { job: JobSummary }) {
  const path = jobPath(APPLICATIONS_TAB.path, job.jobId);
  return (
    <a
      href={path}
      onClick={(event) => followLink(event, path)}
      className="inline-flex min-h-11 items-center rounded-md font-[650] text-ink underline underline-offset-4 outline-none wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid @3xl:min-h-8"
    >
      {job.title}
    </a>
  );
}

/** "86% match · Interviewing · Cover letter": what is known of them. */
function jobLine(job: JobSummary): string {
  const score = job.match?.score;
  return [
    typeof score === 'number' && fill(text.match, { score: String(Math.round(score)) }),
    isAppliedStage(job.status) && copy.applicationsPage.stage.names[job.status],
    job.materials?.coverLetterDocumentId && text.letter,
  ]
    .filter(Boolean)
    .join(' · ');
}
