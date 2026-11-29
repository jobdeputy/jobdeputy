import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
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
 * Sheet, which names it by this title): a header with what it is and how to apply (`apply`,
 * #121: first, and in view as the sheet scrolls), then its Job fit, what else can be done with it
 * (`actions`), why it fits (the AI's reasons), and the posting's own text, read when it opens. Its title takes the focus when it opens, so the change is announced;
 * closing hands the focus back (the caller's job, to the row that opened it).
 */
export function JobPreview({
  summary,
  onClose,
  apply,
  actions,
}: {
  /** The job as the list has it: shown at once while the rest is read. */
  summary: JobSummary;
  onClose: () => void;
  /** #121: how to apply, in the header under the title (in Matches, ApplyActions). */
  apply?: ReactNode;
  /** What else can be done with the job (the résumé, the letter), under its fit. */
  actions?: ReactNode;
}) {
  // `summary` is the job as the list has it now (read again when a crawl's work ends); the job read
  // here only adds the posting's text, and only when the board shared one (the list says so).
  const job = useJob(summary.hasDescription === false ? null : summary.jobId);
  const title = useRef<HTMLHeadingElement>(null);
  const header = useRef<HTMLElement>(null);
  usePinnedRoom(header);
  // Mounted afresh for each job (the list keys it by its ID).
  useEffect(() => {
    title.current?.focus();
  }, []);
  const fit = fitOf(summary);
  const where = whereText(summary);
  return (
    <section id="job-preview" aria-labelledby="job-preview-title" className="grid content-start">
      {/* #121: what the job is and how to apply, first. On a screen wide and tall enough it
          stays in view as the sheet scrolls (on a phone, or one turned sideways, it would take too
          much of it); the sheet then keeps focused controls clear of it (`usePinnedRoom`). */}
      <header
        ref={header}
        className="grid gap-4 border-b border-line-soft bg-paper px-[17px] pt-6 pb-5 sm:px-8 sm:pt-8 [@media(min-width:40rem)_and_(min-height:40rem)]:sticky [@media(min-width:40rem)_and_(min-height:40rem)]:top-0 [@media(min-width:40rem)_and_(min-height:40rem)]:z-10"
      >
        {/* Wrapped in reverse, so on a narrow screen the button goes above the title; its cross
            axis is reversed too, so `items-end` keeps both at the top. */}
        <div className="flex flex-wrap-reverse items-end justify-between gap-3">
          <div className="grid min-w-0 flex-1 basis-60 gap-2">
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
          </div>
          {/* One button, its words by the width: the sheet fills a phone, a page with a way back. */}
          <Button variant="outline" onClick={onClose}>
            <span className="sm:hidden">
              <span aria-hidden="true">←</span> {text.back}
            </span>
            <span className="max-sm:hidden">{text.close}</span>
          </Button>
        </div>
        {apply}
      </header>
      <div className="grid content-start gap-6 px-[17px] py-6 sm:px-8 sm:pb-8">
        <section
          aria-labelledby="job-fit-title"
          className="grid gap-1 rounded-[14px] border border-line bg-paper p-3"
        >
          <h3
            id="job-fit-title"
            className="m-0 text-xs font-[750] tracking-[0.12em] text-ink-soft uppercase"
          >
            {text.fitTitle}
          </h3>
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
        </section>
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
      </div>
    </section>
  );
}

/**
 * #121: while the header is pinned, the sheet scrolls focused controls into view below it, not
 * under it (WCAG 2.4.11): its scroll padding follows the header's height, and is none when the
 * header isn't pinned.
 */
function usePinnedRoom(header: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const pinned = header.current;
    const sheet = pinned?.closest<HTMLElement>('[data-slot="sheet-content"]');
    if (!pinned || !sheet) return;
    const update = () => {
      const isPinned = getComputedStyle(pinned).position === 'sticky';
      sheet.style.scrollPaddingTop = isPinned ? `${pinned.offsetHeight}px` : '';
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(pinned);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      sheet.style.scrollPaddingTop = '';
    };
  }, [header]);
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
