import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { FitLabel } from '@/components/jobs/fit-label.tsx';
import { dayHere, postedDay, whereText } from '@/components/jobs/job-text.ts';
import { SponsorHistory } from '@/components/jobs/sponsor-history.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button, buttonVariants } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { SheetTitle } from '@/components/ui/sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import {
  companyName,
  fitOf,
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
 * #121: first), then one score block (Job fit and its `match`), the steps (`actions`), one
 * About the job group (why it fits, the AI's reasons; its visa sponsorship, #554; the posting's own text, read when it opens
 * and cut to 10 lines when longer; Open the posting), and its `footer`. Its title takes the focus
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
  /** #121: how to apply, in the header under the title (in Matches, ApplyActions). */
  apply?: ReactNode;
  /** #121: the Résumé match box, beside Job fit (in Matches, ResumeMatch). */
  match?: ReactNode;
  /** What else can be done with the job (the résumé, the letter), under its fit. */
  actions?: ReactNode;
  /** #121: a line at the very foot (in Matches, the free runs left). */
  footer?: ReactNode;
}) {
  // `summary` is the job as the list has it now (read again when a crawl's work ends); the job read
  // here only adds the posting's text, and only when the board shared one (the list says so).
  const job = useJob(summary.hasDescription === false ? null : summary.jobId);
  const title = useRef<HTMLHeadingElement>(null);
  const heads = { about: useId(), why: useId(), posting: useId() };
  // Mounted afresh for each job (the list keys it by its ID).
  useEffect(() => {
    title.current?.focus();
  }, []);
  const fit = fitOf(summary);
  const where = whereText(summary);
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
          </div>
          {/* One button, its words by the width: the sheet fills a phone, a page with a way back. */}
          <Button variant="outline" onClick={onClose}>
            <span className="sm:hidden">
              <span aria-hidden="true">←</span> {back}
            </span>
            <span className="max-sm:hidden">{text.close}</span>
          </Button>
        </div>
        {apply}
      </header>
      <div className="grid content-start gap-6 px-[17px] py-6 sm:px-8 sm:pb-8">
        {/* #121: one score block, Job fit and Résumé match side by side (stacked when narrow). */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3">
          <section
            aria-labelledby="job-fit-title"
            className="grid content-start gap-1 rounded-[14px] border border-line bg-paper p-3"
          >
            <h3
              id="job-fit-title"
              className="m-0 text-xs font-[750] tracking-[0.12em] text-ink-soft uppercase"
            >
              {text.fitTitle}
            </h3>
            {/* #121: a number, as Résumé match beside it, so the two read as one score block. */}
            <p className="m-0 font-display text-[1.75rem] leading-none font-medium tracking-[-0.03em]">
              {summary.relevance ? (
                String(summary.relevance.score)
              ) : (
                <span aria-hidden="true" className="text-ink-soft">
                  {text.fitDash}
                </span>
              )}
            </p>
            <FitLabel fit={fit} />
            {summary.relevance && (
              <p className="m-0 text-sm text-muted-foreground">
                {summary.relevance.cap
                  ? fill(text.capped, {
                      from: String(summary.relevance.cap.from),
                      score: String(summary.relevance.score),
                      match: String(summary.relevance.cap.match),
                    })
                  : text.score}
              </p>
            )}
          </section>
          {match}
        </div>
        {actions}
        {/* #121: after the steps, the job's own story under one heading. */}
        <section
          aria-labelledby={heads.about}
          className="grid gap-5 border-t border-line-soft pt-6"
        >
          <h3 id={heads.about} className="m-0 text-base font-[700]">
            {text.aboutTitle}
          </h3>
          <section aria-labelledby={heads.why} className="grid gap-3">
            <h4 id={heads.why} className="m-0 text-sm font-[700]">
              {text.whyTitle}
            </h4>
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
          {/* #554: visa sponsorship, for a person who needs it in the job's country. */}
          <SponsorHistory job={summary} />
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

/** "Posted Nov 3, 2026", when the board said. */
function postedText(job: Pick<JobSummary, 'postedAt'>): string | null {
  const day = postedDay(job);
  return day && fill(text.posted, { date: day });
}
