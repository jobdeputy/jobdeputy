import { DocumentIcon } from '@/components/icons.tsx';
import { isAppliedStage } from '@/components/jobs/stage-steps.tsx';
import { APPLICATIONS_TAB, jobPath, MATCHES_TAB } from '@/components/jobs/tabs.ts';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName, type JobSummary, useAllApplications } from '@/lib/api/jobs.ts';
import { type Tailoring, useLatestTailorings } from '@/lib/api/tailorings.ts';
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
  /** Those applied to, newest first, as Applications lists them. */
  jobs: JobSummary[];
  /** Tailored, with no application to show yet. */
  tailored?: Tailoring;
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

/** The companies with a tailored résumé and none of `applied`, newest first, as a row each. */
export function notApplied(
  tailorings: readonly Tailoring[],
  applied: readonly CompanyResume[],
): CompanyResume[] {
  const known = new Set(applied.map((company) => company.companyKey));
  return tailorings
    .filter((tailored) => !known.has(tailored.companyKey))
    .map((tailored) => ({
      companyKey: tailored.companyKey,
      name: companyName(tailored),
      jobs: [],
      tailored,
    }));
}

/**
 * #1267: the companies' résumés: those tailored and not applied with yet, then those applied
 * with, read from Applications (every page of it).
 */
export function useCompanyResumes() {
  const applications = useAllApplications();
  const latest = useLatestTailorings();
  const applied = byCompany(applications.data ?? []);
  const rows = [...notApplied(latest.data?.tailorings ?? [], applied), ...applied];
  const latestFailed = latest.isError && latest.data === undefined;
  const appliedFailed = applications.isError && applications.data === undefined;
  return {
    rows,
    /** Every one is read, so the count is the whole one. */
    complete:
      applications.data !== undefined &&
      !applications.hasNextPage &&
      latest.data?.total === latest.data?.tailorings.length &&
      latest.data !== undefined,
    loading: applications.isPending || applications.loadingRest || latest.isPending,
    failed: latestFailed || appliedFailed || applications.restFailed,
    retrying: applications.isFetching || latest.isFetching,
    retry: () => {
      if (applications.restFailed) applications.retryRest();
      else if (appliedFailed) void applications.refetch();
      if (latestFailed) void latest.refetch();
    },
  };
}

/** Under the table while the companies' résumés are read, or why they aren't all there. */
export function CompaniesState({ companies }: { companies: ReturnType<typeof useCompanyResumes> }) {
  if (companies.failed) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="m-0 text-sm text-danger-ink">
          {companies.rows.length > 0 ? text.restFailed : text.loadFailed}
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

/** A company's row: its jobs, each a link to its application; none yet: the job it is for. */
export function CompanyRow({ company }: { company: CompanyResume }) {
  const applied = company.jobs[0]?.appliedAt;
  const { tailored } = company;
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
          {tailored && <TailoredFor name={company.name} tailored={tailored} />}
        </ul>
      </td>
      <td colSpan={2} className={cn(CELL_CLASS, 'text-[0.8125rem] text-muted-foreground')}>
        {applied && fill(text.applied, { day: shortDay(applied) })}
        {tailored &&
          fill(text.tailored, { day: shortDay(tailored.finishedAt ?? tailored.createdAt) })}
      </td>
    </tr>
  );
}

/** Its best job's match, and a link there: a version keeps its jobs' IDs, not their titles. */
function TailoredFor({ name, tailored }: { name: string; tailored: Tailoring }) {
  const jobId = tailored.jobIds[0];
  const score = tailored.scores?.find((each) => each.jobId === jobId)?.tailored;
  if (!jobId) return null;
  const path = jobPath(MATCHES_TAB.path, jobId);
  return (
    <li className="grid justify-items-start">
      <a href={path} onClick={(event) => followLink(event, path)} className={LINK_CLASS}>
        {text.seeJob}
        <span className="sr-only">&nbsp;{fill(text.seeJobAt, { name })}</span>
      </a>
      {typeof score === 'number' && (
        <span className="text-[0.8125rem] text-muted-foreground">
          {fill(text.match, { score: String(Math.round(score)) })}
        </span>
      )}
    </li>
  );
}

const LINK_CLASS =
  'inline-flex min-h-11 items-center rounded-md font-[650] text-ink underline underline-offset-4 outline-none wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid @3xl:min-h-8';

function JobLink({ job }: { job: JobSummary }) {
  const path = jobPath(APPLICATIONS_TAB.path, job.jobId);
  return (
    <a href={path} onClick={(event) => followLink(event, path)} className={LINK_CLASS}>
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
