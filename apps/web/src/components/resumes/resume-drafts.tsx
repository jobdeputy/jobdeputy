import { useState } from 'react';
import { BriefcaseIcon } from '@/components/icons.tsx';
import { isAppliedStage } from '@/components/jobs/stage-steps.tsx';
import { APPLICATIONS_TAB, jobPath } from '@/components/jobs/tabs.ts';
import { Section } from '@/components/section.tsx';
import { Button } from '@/components/ui/button.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { JobSummary } from '@/lib/api/jobs.ts';
import { useAllApplications } from '@/lib/api/jobs.ts';
import { navigate } from '@/lib/router.ts';

const text = copy.resumesPage.drafts;
/** Shown before Show all. */
const FIRST = 6;

/**
 * #1022 (design preview): the résumés (and letters) tailored for applications, as the prototype's
 * Tailored drafts: read from the applications list, each opening its application.
 */
export function ResumeDrafts() {
  const applications = useAllApplications();
  const [all, setAll] = useState(false);
  const drafts = (applications.data ?? []).filter((job) => job.match?.resumeDocumentId);
  const shown = all ? drafts : drafts.slice(0, FIRST);
  return (
    <Section
      id="drafts"
      icon={<BriefcaseIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <div className="mt-6">
        {applications.isPending ? (
          <p className="m-0 text-sm text-muted-foreground">{text.loading}</p>
        ) : applications.isError ? (
          <p className="m-0 flex flex-wrap items-center gap-3 text-sm text-danger-ink">
            {text.loadFailed}
            <Button variant="outline" onClick={() => applications.refetch()}>
              {text.retry}
            </Button>
          </p>
        ) : drafts.length === 0 ? (
          <div className="grid justify-items-start gap-1 rounded-[13px] border border-dashed border-line px-[21px] py-[21px]">
            <h3 className="m-0 text-[0.9375rem] font-[700]">{text.emptyTitle}</h3>
            <p className="m-0 text-sm text-muted-foreground">{text.emptyLine}</p>
          </div>
        ) : (
          <>
            <ul aria-label={text.listName} className="m-0 grid list-none gap-2 p-0">
              {shown.map((job) => (
                <Draft key={job.jobId} job={job} />
              ))}
            </ul>
            {drafts.length > FIRST && (
              <Button variant="outline" className="mt-3" onClick={() => setAll((was) => !was)}>
                {all ? text.fewer : fill(text.more, { count: String(drafts.length) })}
              </Button>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

function Draft({ job }: { job: JobSummary }) {
  const company = job.companyName ?? job.companyKey;
  const stage = isAppliedStage(job.status) ? copy.applicationsPage.stage.names[job.status] : '';
  const score = job.match?.score;
  const initials = company
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? '')
    .join('')
    .toUpperCase();
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-[13px] gap-y-2 rounded-[13px] border border-line bg-surface p-[13px]">
      <span className="grid min-w-0 grow basis-60 grid-cols-[34px_minmax(0,1fr)] items-center gap-x-[13px]">
        <span
          aria-hidden="true"
          className="grid size-[34px] place-items-center rounded-[11px] bg-paper-deep text-xs font-[750] text-ink-soft"
        >
          {initials}
        </span>
        <span className="grid min-w-0 gap-1">
          <span className="text-[0.9375rem] font-[650] wrap-anywhere">{job.title}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-muted-foreground">
            <span className="inline-flex min-h-6 items-center rounded-full bg-green-wash px-[9px] text-xs font-[650] text-green-ink">
              {text.resume}
            </span>
            {job.materials?.coverLetterDocumentId && (
              <span className="inline-flex min-h-6 items-center rounded-full bg-blue-soft px-[9px] text-xs font-[650] text-ink">
                {text.letter}
              </span>
            )}
            <span>{stage ? fill(text.meta, { company, stage }) : company}</span>
          </span>
        </span>
      </span>
      <span className="flex items-center gap-3">
        {typeof score === 'number' && (
          <span className="text-[0.8125rem] font-[700] text-green-ink">
            {fill(text.match, { score: String(Math.round(score)) })}
          </span>
        )}
        <Button
          variant="outline"
          aria-label={fill(text.openNamed, { title: job.title, company })}
          onClick={() => navigate(jobPath(APPLICATIONS_TAB.path, job.jobId))}
        >
          {text.open}
        </Button>
      </span>
    </li>
  );
}
