import { type ReactNode, useEffect, useRef } from 'react';
import { FitLabel } from '@/components/jobs/fit-label.tsx';
import { postedDay, whereText } from '@/components/jobs/job-text.ts';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button, buttonVariants } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { SheetTitle } from '@/components/ui/sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError } from '@/lib/api/index.ts';
import { companyName, fitOf, type Job, type JobSummary, useJob } from '@/lib/api/jobs.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.jobsPage.preview;

/**
 * The job open (#49 PR D, the prototype's preview pane), inside its sheet (#121: the caller's
 * Sheet, which names it by this title): what it is, its fit and score, what can be done with it
 * (`actions`: in Matches, applying, #52), why it fits (the AI's reasons), then the posting's own
 * text, read when it opens. Its title takes the focus when it opens, so the change is announced;
 * closing hands the focus back (the caller's job, to the row that opened it).
 */
export function JobPreview({
  summary,
  onClose,
  actions,
}: {
  /** The job as the list has it: shown at once while the rest is read. */
  summary: JobSummary;
  onClose: () => void;
  /** What can be done with the job, under its fit. */
  actions?: ReactNode;
}) {
  // `summary` is the job as the list has it now (read again when a crawl's work ends); the job read
  // here only adds the posting's text, and only when the board shared one (the list says so).
  const job = useJob(summary.hasDescription === false ? null : summary.jobId);
  const title = useRef<HTMLHeadingElement>(null);
  // Mounted afresh for each job (the list keys it by its ID).
  useEffect(() => {
    title.current?.focus();
  }, []);
  const fit = fitOf(summary);
  const where = whereText(summary);
  return (
    <section
      id="job-preview"
      aria-labelledby="job-preview-title"
      className="grid content-start gap-6 px-[17px] py-6 sm:px-8 sm:py-8"
    >
      <div className="flex flex-wrap-reverse items-start justify-between gap-3">
        <p className="m-0 text-xs font-[750] tracking-[0.12em] text-muted-foreground uppercase">
          {text.label}
        </p>
        {/* One button, its words by the width: the sheet fills a phone, a page with a way back. */}
        <Button variant="outline" onClick={onClose}>
          <span className="sm:hidden">
            <span aria-hidden="true">←</span> {text.back}
          </span>
          <span className="max-sm:hidden">{text.close}</span>
        </Button>
      </div>
      <header className="grid gap-2">
        <SheetTitle asChild>
          <h2
            id="job-preview-title"
            ref={title}
            tabIndex={-1}
            className="m-0 font-display text-[clamp(1.5rem,4vw,2rem)] leading-tight font-medium tracking-[-0.03em] text-balance [overflow-wrap:anywhere] outline-none"
          >
            {summary.title}
          </h2>
        </SheetTitle>
        <p className="m-0 text-sm text-muted-foreground">
          {[companyName(summary), where, postedText(summary)].filter(Boolean).join(' · ')}
        </p>
      </header>
      <div className="grid gap-1">
        <FitLabel fit={fit} />
        {summary.relevance && (
          <p className="m-0 text-sm text-muted-foreground">
            {summary.relevance.cap
              ? fill(text.capped, {
                  from: String(summary.relevance.cap.from),
                  score: String(summary.relevance.score),
                  match: String(summary.relevance.cap.match),
                })
              : fill(text.score, { score: String(summary.relevance.score) })}
          </p>
        )}
      </div>
      {actions}
      <section aria-labelledby="job-why-title" className="grid gap-3">
        <h3 id="job-why-title" className="m-0 text-base font-[700]">
          {text.whyTitle}
        </h3>
        {summary.relevance?.reasons.length ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {summary.relevance.reasons.map((reason, index) => (
              <li
                // The AI's reasons never change order; two can read the same.
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, possibly with repeats.
                key={index}
                className="relative ps-5 text-sm [overflow-wrap:anywhere] before:absolute before:start-1 before:top-[0.55em] before:size-1.5 before:rounded-full before:bg-green before:content-['']"
              >
                {reason}
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">
            {summary.relevance ? text.whyNoReasons : text.whyNone}
          </p>
        )}
      </section>
      <section aria-labelledby="job-posting-title" className="grid gap-3">
        <h3 id="job-posting-title" className="m-0 text-base font-[700]">
          {text.postingTitle}
        </h3>
        {summary.hasDescription === false ? (
          <p className="m-0 text-sm text-muted-foreground">{text.postingNone}</p>
        ) : (
          <QueryRegion
            query={job}
            skeleton={{ kind: 'block', rows: 3 }}
            label={text.loading}
            error={
              // A job taken down since the list was read: trying again can't help.
              job.error instanceof ApiError && job.error.kind === 'not-found' ? (
                <p role="alert" className="m-0 text-sm text-muted-foreground">
                  {text.gone}
                </p>
              ) : (
                <LoadFailed
                  key={job.errorUpdateCount}
                  error={job.error}
                  message={text.loadFailed}
                  retry={text.retry}
                  retrying={job.isFetching}
                  onRetry={() => job.refetch()}
                />
              )
            }
          >
            {(full) => <Posting job={full} />}
          </QueryRegion>
        )}
      </section>
      <div>
        <a
          href={summary.jobUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(buttonVariants({ variant: 'outline' }), 'no-underline')}
        >
          {text.openPosting}
          <span className="sr-only"> {text.newTab}</span>
        </a>
      </div>
    </section>
  );
}

/** The posting's own words: plain text as text (never markup), its lines kept. */
function Posting({ job }: { job: Job }) {
  if (job.description === undefined) {
    return <p className="m-0 text-sm text-muted-foreground">{text.postingNone}</p>;
  }
  return (
    <div className="grid gap-2">
      <p className="m-0 text-sm whitespace-pre-line text-ink-soft [overflow-wrap:anywhere]">
        {job.description}
      </p>
      {job.descriptionTruncated && (
        <p className="m-0 text-sm text-muted-foreground">{text.postingCut}</p>
      )}
    </div>
  );
}

/** "Posted Nov 3, 2026", when the board said. */
function postedText(job: Pick<JobSummary, 'postedAt'>): string | null {
  const day = postedDay(job);
  return day && fill(text.posted, { date: day });
}
