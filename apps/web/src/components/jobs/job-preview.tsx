import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { FitBox } from '@/components/jobs/fit-box.tsx';
import { JobFacts, JobSkills } from '@/components/jobs/job-facts.tsx';
import { dayHere, postedAgo, whereText } from '@/components/jobs/job-text.ts';
import { SponsorHistory } from '@/components/jobs/sponsor-history.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button, buttonVariants } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { SheetTitle } from '@/components/ui/sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import {
  companyName,
  type Job,
  type JobSummary,
  matchesKey,
  removeCatalogMatch,
  useJob,
} from '@/lib/api/jobs.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.jobsPage.preview;

/**
 * The job open (#49 PR D, the prototype's preview pane), inside its sheet (#121: the caller's
 * Sheet, which names it by this title): a header with what it is and how to apply (`apply`,
 * #854: in Matches where it stands and its one next step), then how well it fits (one headline,
 * #847, why behind it, and its `match`), the rest that can be done, closed (`actions`, and its visa
 * sponsorship, #554), About the job (the posting's own text, read when it opens and cut to 10
 * lines when longer; Open the posting), and its `footer`. Its title takes the focus
 * when it opens, so the change is announced; closing hands the focus back (the caller's job, to
 * the row that opened it).
 */
export function JobPreview({
  summary,
  onClose,
  back = text.back,
  apply,
  match,
  actions,
  footer,
}: {
  /** The job as the list has it: shown at once while the rest is read. */
  summary: JobSummary;
  onClose: () => void;
  /** On a phone, where the sheet fills the screen, its close button's words (#121: the tab). */
  back?: string;
  /** #121: how to apply, in the header under the title (in Matches, NextStep). */
  apply?: ReactNode;
  /** How much of the job the résumé covers, under the fit (in Matches, ResumeMatch). */
  match?: ReactNode;
  /** What else can be done with the job (the résumé, the letter), under its fit, each closed under its name. */
  actions?: ReactNode;
  /** #121: a line at the very foot (in Matches, the free runs left). */
  footer?: ReactNode;
}) {
  // `summary` is the job as the list has it now (read again when a crawl's work ends); the job read
  // here adds the posting's text, when the board shared one (the list says so), and #1020 what the
  // catalog knows of a job it gave (its level, its skills).
  const job = useJob(
    summary.hasDescription === false && summary.origin !== 'catalog' ? null : summary.jobId,
  );
  const title = useRef<HTMLHeadingElement>(null);
  const heads = { about: useId(), posting: useId() };
  // Mounted afresh for each job (the list keys it by its ID).
  useEffect(() => {
    title.current?.focus();
  }, []);
  const stage = summary.status && summary.status !== 'new' ? summary.status : undefined;
  // On-site, hybrid or remote is among the facts under this line (JobFacts).
  const where = whereText({ locations: summary.locations });
  return (
    <section id="job-preview" aria-labelledby="job-preview-title" className="grid content-start">
      {/* #121: what the job is and how to apply, first. Not pinned as the sheet scrolls: with
          the apply question and its notes in it, it took too much of a short screen, and hid
          focused controls under it. */}
      <header className="grid gap-4 border-b border-line-soft px-[17px] pt-6 pb-5 sm:px-8 sm:pt-8">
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
            <JobFacts job={job.data ?? summary} />
          </div>
          {/* One button, its words by the width: the sheet fills a phone, a page with a way back. */}
          <Button variant="outline" onClick={onClose}>
            <span className="sm:hidden">
              <span aria-hidden="true">←</span> {back}
            </span>
            <span className="max-sm:hidden">{text.close}</span>
          </Button>
        </div>
        {stage ? (
          // #854: applied to: when (`apply`), and its stage. Nothing to apply with any more.
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {apply}
            <p className="m-0 rounded-full bg-green-wash px-2.5 py-0.5 text-sm font-[650] text-ink">
              {copy.applicationsPage.stage.names[stage]}
            </p>
          </div>
        ) : (
          apply
        )}
      </header>
      <div className="grid content-start gap-6 px-[17px] py-6 sm:px-8 sm:pb-8">
        {/* #847: how well the job fits, with why, then how much of it the résumé covers. */}
        <FitBox job={summary} full={job.data} match={match} />
        <div className="grid gap-3">
          {actions}
          {/* #554: visa sponsorship, for a person who needs it in the job's country. */}
          <SponsorHistory job={summary} />
        </div>
        {/* #121: after the steps, the job's own story under one heading. */}
        <section
          aria-labelledby={heads.about}
          className="grid gap-5 border-t border-line-soft pt-6"
        >
          <h3 id={heads.about} className="m-0 text-base font-[700]">
            {text.aboutTitle}
          </h3>
          <JobSkills skills={job.data?.skills} />
          <section aria-labelledby={heads.posting} className="grid gap-3">
            <h4 id={heads.posting} className="m-0 text-sm font-[700]">
              {text.postingTitle}
            </h4>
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
                {(full) => (
                  <>
                    <CatalogMatch job={full} />
                    <Posting job={full} />
                  </>
                )}
              </QueryRegion>
            )}
          </section>
          {/* #385: a brought job has its link only when the person gave one. */}
          {summary.jobUrl ? (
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
          ) : (
            <p className="m-0 text-sm text-muted-foreground">{text.broughtNoLink}</p>
          )}
        </section>
        {footer}
      </div>
    </section>
  );
}

/**
 * #385: a brought job the deputy matched to a posting it reads: which posting (so a wrong match
 * can be told), whether the employer closed it, and a way to remove the match. Removing it reads
 * the job again; the list follows on its next read.
 */
function CatalogMatch({ job }: { job: Job }) {
  const api = useApi();
  const queries = useQueryClient();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const match = job.catalogMatch;
  if (!match) return null;
  async function remove() {
    setPending(true);
    setFailed(false);
    try {
      const now = await removeCatalogMatch(api, job.jobId);
      queries.setQueryData(['jobs', job.jobId], now);
      // Every list holding its summary (its apply page went with the match) is read again.
      void queries.invalidateQueries({ queryKey: matchesKey });
      void queries.invalidateQueries({ queryKey: ['jobs'], exact: false, refetchType: 'none' });
    } catch (failure) {
      // Already gone (another tab): read the job again; anything else can be tried again.
      if (failure instanceof ApiError && failure.code === 'no-match') {
        void queries.invalidateQueries({ queryKey: ['jobs', job.jobId] });
      } else setFailed(true);
    } finally {
      setPending(false);
    }
  }
  const closed = 'title' in match ? dayHere(match.closedAt) : null;
  return (
    <div className="grid justify-items-start gap-1.5 rounded-[14px] border border-line bg-surface p-3">
      <p className="m-0 text-sm text-ink-soft [overflow-wrap:anywhere]">
        {'unread' in match
          ? text.matchedUnread
          : 'gone' in match
            ? text.matchedGone
            : match.companyName
              ? fill(text.matched, { title: match.title, company: match.companyName })
              : fill(text.matchedNoCompany, { title: match.title })}
      </p>
      {closed && (
        <p className="m-0 text-sm font-[650] text-danger-ink">
          {fill(text.matchedClosed, { date: closed })}
        </p>
      )}
      <Button
        variant="outline"
        className="mt-1"
        pending={pending}
        pendingLabel={text.removingMatch}
        onClick={() => void remove()}
      >
        {text.removeMatch}
      </Button>
      <p role="alert" className={failed ? 'm-0 text-sm font-[650] text-danger-ink' : 'sr-only'}>
        {failed ? text.removeMatchFailed : ''}
      </p>
    </div>
  );
}

/** The posting's own words: plain text as text (never markup), its lines kept. */
function Posting({ job }: { job: Job }) {
  const [whole, setWhole] = useState(false);
  // #121: shown to 10 lines; the toggle only when that really hides some (measured as drawn,
  // so the sheet's width counts), checked again when the width changes.
  const [cut, setCut] = useState(false);
  const words = useRef<HTMLParagraphElement>(null);
  // Set by Show less: once drawn shorter, the posting's start is brought into view.
  const back = useRef(false);
  const id = useId();
  const description = job.description;
  useLayoutEffect(() => {
    const shown = words.current;
    if (!shown || whole || description === undefined) return;
    if (back.current) {
      back.current = false;
      shown.scrollIntoView?.({ block: 'nearest' });
    }
    const check = () => setCut(shown.scrollHeight > shown.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(check);
    watch.observe(shown);
    return () => watch.disconnect();
  }, [whole, description]);
  if (description === undefined) {
    return <p className="m-0 text-sm text-muted-foreground">{text.postingNone}</p>;
  }
  return (
    <div className="grid justify-items-start gap-2">
      <p
        id={id}
        ref={words}
        className={cn(
          'm-0 text-sm whitespace-pre-line text-ink-soft [overflow-wrap:anywhere]',
          !whole && 'line-clamp-10',
        )}
      >
        {description}
      </p>
      {(cut || whole) && (
        <button
          type="button"
          aria-expanded={whole}
          aria-controls={id}
          onClick={() => {
            // Shown less: back to the posting's start, not left far below it.
            back.current = whole;
            setWhole((was) => !was);
          }}
          className="cursor-pointer text-sm font-[650] text-green-ink underline-offset-3 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {whole ? text.postingLess : text.postingMore}
        </button>
      )}
      {job.descriptionTruncated && (
        <p className="m-0 text-sm text-muted-foreground">{text.postingCut}</p>
      )}
    </div>
  );
}

/** "Posted 3 hours ago", or "Posted Nov 3, 2026" after a week, when the board said. */
function postedText(job: Pick<JobSummary, 'postedAt'>): string | null {
  const day = postedAgo(job);
  return day && fill(text.posted, { date: day });
}
