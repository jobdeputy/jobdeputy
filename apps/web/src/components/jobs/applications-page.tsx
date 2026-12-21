import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CoverLetterSection } from '@/components/jobs/cover-letter-section.tsx';
import { FollowUpSection, followUpDue } from '@/components/jobs/follow-up-section.tsx';
import { JobPreview } from '@/components/jobs/job-preview.tsx';
import { JobSheet } from '@/components/jobs/job-sheet.tsx';
import { focusFreed, sheetPanel } from '@/components/jobs/job-sheet-focus.ts';
import { dayHere } from '@/components/jobs/job-text.ts';
import {
  JOBS_TABLE_SKELETON,
  type JobsColumn,
  JobsTable,
  TableEmpty,
} from '@/components/jobs/jobs-table.tsx';
import { SentWith } from '@/components/jobs/sent-with.tsx';
import { StageSelect } from '@/components/jobs/stage-select.tsx';
import { APPLICATIONS_TAB, HOME_TAB, jobAt, jobPath } from '@/components/jobs/tabs.ts';
import { ResumeMatch, RunsLeft, TailorSection } from '@/components/jobs/tailor-section.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError } from '@/lib/api/index.ts';
import {
  applicationsKey,
  companyName,
  type JobSummary,
  stageGone,
  useApplications,
  useJob,
} from '@/lib/api/jobs.ts';
import { followLink, leave as leaveTo, navigate, usePath } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

const page = copy.applicationsPage;
const text = page.list;

/** The Applications tab (#52 PR D): the jobs applied to, each with its stage. */
export function ApplicationsPage({ pageSize }: { pageSize?: number | undefined }) {
  return (
    <div className="grid w-full max-w-[1120px] content-start gap-8">
      <div className="max-w-[880px]">
        <PageIntro
          id="applications-title"
          // #121: the tab names the page; the list starts higher.
          compact
          title={page.title}
          intro={page.intro}
        />
      </div>
      <ApplicationsList pageSize={pageSize} />
    </div>
  );
}

/**
 * Every job applied to (#52, locked on the issue), newest applied first, 50 at a time with More
 * applications, in the jobs area's table. Each row's stage is set in place (StageSelect); the
 * order is the server's (a page at a time, so the browser never sorts it).
 *
 * One rule for a row's stage: the newest known wins, by `stageAt` (the server's time of the
 * change). The stages saved here are kept, and a row read from the server shows its own only when
 * it is as new or newer (`newest`), so a read that was on its way during a save never undoes it.
 * Stages saved here also go into the list's cache (by the same rule), so they show on coming
 * back to the tab. A saved stage is said out loud (a status line, once per choice); a failed one in an alert above
 * the table. A job changed elsewhere meanwhile is read again, as it is now. Focus is never dropped: after
 * More applications it moves to the first new job's link, or to the heading when none came and
 * the button went; a list read again that leaves out what had it hands it to the heading.
 */
export function ApplicationsList({ pageSize }: { pageSize?: number | undefined }) {
  const queries = useQueryClient();
  const apps = useApplications(pageSize);
  // The stages saved here, by job: each row shows the newer of its own and this (`newest`).
  const [savedHere, setSavedHere] = useState<ReadonlyMap<string, JobSummary>>(new Map());
  // #555: the follow-ups saved here, by the same rule (`newestFollowUp`).
  const [followUpsHere, setFollowUpsHere] = useState<ReadonlyMap<string, JobSummary>>(new Map());
  const rows = useMemo(
    () =>
      apps.data?.map((row) =>
        newestFollowUp(newest(row, savedHere.get(row.jobId)), followUpsHere.get(row.jobId)),
      ),
    [apps.data, savedHere, followUpsHere],
  );
  const { isFetchingNextPage, hasNextPage } = apps;
  // #121: a row opens its job over the table, at its own address (`/applications/<jobId>`): the
  // same pane as in Matches, to reach the posting and the résumé and letter. A job not among the
  // rows (an older one, past the pages read) is read on its own, once Applications has been read
  // fresh (a list kept from before may just not have it yet); one not applied to just shows
  // Applications.
  const openId = jobAt(usePath());
  const inRows = openId === null ? undefined : rows?.find((job) => job.jobId === openId);
  const readFresh = apps.isFetchedAfterMount && !apps.isFetching;
  const missing = openId !== null && rows !== undefined && readFresh && !inRows;
  // Once found missing, the job is read on its own for as long as it is open: a later read of
  // the list (which hides `missing` while it runs) never closes and reopens it.
  const [alone, setAlone] = useState<string | null>(null);
  if (missing && alone !== openId) setAlone(openId);
  const readsAlone = openId !== null && alone === openId && !inRows;
  const linked = useJob(readsAlone ? openId : null);
  // Kept between renders, as `rows` is: `lastOpen` below follows it by identity.
  const linkedJob = useMemo(
    () =>
      linked.data && linked.data.status !== 'new' && linked.data.appliedAt
        ? newestFollowUp(linked.data, followUpsHere.get(linked.data.jobId))
        : null,
    [linked.data, followUpsHere],
  );
  // Which job is open now, for a save that answers after its pane was closed.
  const openNow = useRef(openId);
  useEffect(() => {
    openNow.current = openId;
  }, [openId]);
  const open = inRows ?? linkedJob ?? null;
  // The job open as last seen: shown while its sheet slides out (the address has moved on).
  const [lastOpen, setLastOpen] = useState<JobSummary | null>(null);
  if (open && open !== lastOpen) setLastOpen(open);
  const shown = open ?? lastOpen;
  // The job this page closed: Back is on its way (`leaveTo` is asynchronous), so a second close
  // must not go Back again. Done once the address has moved on.
  const closed = useRef<string | null>(null);
  useEffect(() => {
    if (closed.current !== openId) closed.current = null;
  }, [openId]);
  // The address names a job not in Applications (it left elsewhere, or never was): Applications'
  // own address again, so it never opens later unasked and Back never returns to it.
  // Only when it is known gone (not found, or not applied to): a read that failed otherwise
  // keeps the address, and says so (`linkFailed`).
  const notFound = linked.error instanceof ApiError && linked.error.kind === 'not-found';
  const left = readsAlone && (notFound || (linked.isSuccess && !linkedJob));
  const linkFailed = readsAlone && linked.isError && !notFound;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the job is found missing; `close` reads the address as it is then.
  useEffect(() => {
    if (left) close();
  }, [left, openId]);
  /** A row: opens its job, at its own address, over Applications. */
  function show(job: JobSummary) {
    closed.current = null;
    navigate(jobPath(APPLICATIONS_TAB.path, job.jobId), { stacked: true });
  }
  /** Back to Applications' own address: the sheet closes (Back, when a row opened it). */
  function close() {
    if (openId === null || closed.current === openId) return;
    closed.current = openId;
    leaveTo(APPLICATIONS_TAB.path);
  }
  /** The sheet gone: the row that opened it takes the focus (the heading if it left), unless the
   * focus went somewhere meanwhile. */
  function focusAfterClose(event: Event) {
    event.preventDefault();
    if (!focusFreed(sheetPanel())) return;
    const jobId = lastOpen?.jobId;
    const row =
      jobId === undefined
        ? null
        : section.current?.querySelector<HTMLElement>(`[data-job-id="${CSS.escape(jobId)}"]`);
    (row ?? heading.current)?.focus();
  }
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Said once a choice is saved (emptied first, then filled a moment later, so the same words
  // are read out again), and the last failure (a new one is a new alert).
  const [said, setSaid] = useState('');
  const sayLater = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(sayLater.current), []);
  function say(words: string) {
    window.clearTimeout(sayLater.current);
    setSaid('');
    if (words) sayLater.current = window.setTimeout(() => setSaid(words), SAY_AFTER_MS);
  }
  // `download` (#125): a file that didn't download, which only a download that works clears.
  const [failure, setFailure] = useState<{
    words: string;
    count: number;
    /** Which file (`jobId:file`). */
    download?: string;
  } | null>(() => {
    const words = queries.getQueryData<string>(UNSAID);
    return words ? { words, count: 1 } : null;
  });
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    queries.removeQueries({ queryKey: UNSAID });
    return () => {
      here.current = false;
    };
  }, [queries]);
  // After More applications: where the focus goes once that read ends, however it ended.
  const firstNew = useRef<number | null>(null);
  // Only once a read of the next page has run and ended (not on a render before it starts).
  const readingNext = useRef(false);
  useEffect(() => {
    if (isFetchingNextPage) {
      readingNext.current = true;
      return;
    }
    if (!readingNext.current) return;
    readingNext.current = false;
    const wanted = firstNew.current;
    firstNew.current = null;
    if (wanted === null || !rows) return;
    if (rows[wanted]) {
      section.current?.querySelectorAll<HTMLElement>('tbody [data-job-id]')[wanted]?.focus();
    } else if (!hasNextPage) {
      heading.current?.focus();
    }
  }, [rows, isFetchingNextPage, hasNextPage]);
  // What had the focus in the list: if a read again leaves it out, the heading takes it.
  const lastFocused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    // Not while an open job is found missing: its pane's close places the focus.
    if (!rows || left) return;
    const was = lastFocused.current;
    if (was && !was.isConnected && document.activeElement === document.body) {
      lastFocused.current = null;
      heading.current?.focus();
    }
  }, [rows, left]);
  function named(job: JobSummary) {
    return { title: job.title, company: companyName(job) };
  }
  function saved(job: JobSummary) {
    setSavedHere((was) => new Map(was).set(job.jobId, job));
    queries.setQueriesData<Pages>({ queryKey: applicationsKey }, (was) =>
      was
        ? {
            ...was,
            pages: was.pages.map((each) => ({
              ...each,
              jobs: each.jobs.map((row) => (row.jobId === job.jobId ? newest(row, job) : row)),
            })),
          }
        : was,
    );
  }
  function done(job: JobSummary) {
    setFailure(null);
    const stage = job.status && job.status !== 'new' ? page.stage.names[job.status] : '';
    say(fill(page.stage.saved, { ...named(job), stage }));
  }
  function failed(job: JobSummary, error: unknown) {
    const changed = stageGone(error);
    // Changed elsewhere: Applications as it is now (the job may have left it). Not over a read
    // on its way (More applications): after it, as that read may have started before the change.
    if (changed) {
      const again = { queryKey: applicationsKey };
      void queries
        .invalidateQueries(again, { cancelRefetch: false })
        .then(() => queries.refetchQueries(again, { cancelRefetch: false }));
    }
    const words = changed
      ? page.stage.changed
      : error instanceof ApiError && error.kind === 'offline'
        ? page.stage.offline
        : page.stage.failed;
    say('');
    setFailure((was) => ({ words: fill(words, named(job)), count: (was?.count ?? 0) + 1 }));
  }
  const refreshing = apps.isFetching && !apps.isFetchingNextPage;
  const moreFailed = apps.isFetchNextPageError && !apps.isFetchingNextPage;
  /**
   * #125: a file of the row didn't download: said in the page's alert, as a stage that failed
   * (a stage's words still waiting to be read out are left to be read).
   */
  function downloadFailed(file: string, words: string) {
    setFailure((was) => ({ words, count: (was?.count ?? 0) + 1, download: file }));
  }
  /** Its file is saved: read out, and that file's failure said before is over. */
  function downloaded(file: string, words: string) {
    say(words);
    setFailure((was) => (was?.download === file ? null : was));
  }
  /** #125: what a row was sent with, as saved: in place at once (never over a read on its way). */
  function sentSaved(job: JobSummary, words: string) {
    queries.setQueriesData<Pages>({ queryKey: applicationsKey }, (was) =>
      was
        ? {
            ...was,
            pages: was.pages.map((each) => ({
              ...each,
              jobs: each.jobs.map((row) => (row.jobId === job.jobId ? withSent(row, job) : row)),
            })),
          }
        : was,
    );
    say(words);
    // A read on its way (More applications) may write back pages read before the save: read
    // again after it, so the row keeps what was saved.
    sentStale();
  }
  /** #555: an application's follow-up and contact, as saved: shown over any older read. */
  function followUpSaved(job: JobSummary) {
    setFollowUpsHere((was) => new Map(was).set(job.jobId, job));
    followUpStale(job.jobId);
  }
  /** #555: the application as it is now, wherever it is read (a save, or one that failed). */
  function followUpStale(jobId: string, words?: string) {
    // Another tab is shown by now: said on coming back to Applications.
    if (words && !here.current) queries.setQueryData(UNSAID, words);
    sentStale(words);
    void queries.invalidateQueries({ queryKey: ['jobs', jobId] });
  }
  /** #125: a row may not be as shown: Applications as it is now, after any read on its way. */
  function sentStale(words?: string) {
    // Gone from Applications (the sheet with it): why, in the page's alert.
    if (words) setFailure((was) => ({ words, count: (was?.count ?? 0) + 1 }));
    const again = { queryKey: applicationsKey };
    void queries
      .invalidateQueries(again, { cancelRefetch: false })
      .then(() => queries.refetchQueries(again, { cancelRefetch: false }));
  }
  const columns = columnsFor(
    show,
    openId,
    saved,
    done,
    failed,
    downloadFailed,
    downloaded,
    sentSaved,
    sentStale,
  );
  return (
    <section
      ref={section}
      aria-labelledby="applications-list-title"
      className="grid gap-5"
      onFocus={(event) => {
        // Not focus in the job's pane (a portal, its events still reach here): the pane places
        // it as it goes. A Change sheet's is kept (its row may go while it's open).
        lastFocused.current = event.target.closest('[data-job-sheet]') ? null : event.target;
      }}
    >
      <h2
        id="applications-list-title"
        ref={heading}
        tabIndex={-1}
        className={cn(SECTION_TITLE_CLASS, 'outline-none')}
      >
        {text.title}
      </h2>
      {/* Always there, so a failure is read out when it comes; a new one is a new alert. */}
      <p
        key={failure?.count ?? 0}
        id="applications-failure"
        role="alert"
        className={
          failure
            ? 'm-0 rounded-[18px] border border-line bg-paper px-4 py-3 text-sm font-[650] text-danger-ink [overflow-wrap:anywhere]'
            : 'sr-only'
        }
      >
        {failure?.words ?? ''}
      </p>
      {/* #121: a link to a job whose own read failed (not "gone"): said, the address kept. */}
      {linkFailed && (
        <LoadFailed
          error={linked.error}
          message={text.linkFailed}
          retry={text.retry}
          onRetry={() => void linked.refetch()}
          retrying={linked.isFetching}
        />
      )}
      <p id="applications-said" role="status" className="sr-only">
        {said}
      </p>
      <QueryRegion
        // More applications says its own wait on its button, not "Updating…" over the table.
        query={{ ...apps, isFetching: refreshing }}
        skeleton={JOBS_TABLE_SKELETON}
        label={text.loading}
        error={
          <LoadFailed
            key={apps.errorUpdateCount}
            retrying={apps.isFetching}
            error={apps.error}
            message={text.loadFailed}
            retry={text.retry}
            onRetry={() => apps.refetch()}
          />
        }
      >
        {() => (
          <div className="grid gap-5">
            <JobsTable
              label={text.title}
              columns={columns}
              rows={rows ?? []}
              rowKey={(job) => job.jobId}
              openKey={open?.jobId}
              empty={
                <TableEmpty
                  title={text.emptyTitle}
                  line={text.emptyLine}
                  // An empty Applications points to Matches, where jobs are applied to.
                  action={
                    <Button asChild variant="outline">
                      <a href={HOME_TAB.path} onClick={(event) => followLink(event, HOME_TAB.path)}>
                        {text.toMatches}
                      </a>
                    </Button>
                  }
                />
              }
            />
            {apps.hasNextPage && (
              <div className="grid justify-items-start">
                <Button
                  variant="outline"
                  pending={apps.isFetchingNextPage}
                  pendingLabel={text.loadingMore}
                  // Not while the pages are read again: the next one would follow the old ones.
                  aria-disabled={refreshing}
                  onClick={() => {
                    if (refreshing) return;
                    firstNew.current = rows?.length ?? 0;
                    void apps.fetchNextPage({ cancelRefetch: false });
                  }}
                >
                  {text.more}
                </Button>
              </div>
            )}
            <p
              key={apps.errorUpdateCount}
              role="alert"
              className={moreFailed ? 'm-0 text-sm font-[650] text-danger-ink' : 'sr-only'}
            >
              {moreFailed ? text.moreFailed : ''}
            </p>
          </div>
        )}
      </QueryRegion>
      {/* #121: the job in a sheet over the table, as in Matches. Applied already: its header
          says when, in place of applying; the stage is set in the table. */}
      <JobSheet open={open !== null} onClose={close} onCloseAutoFocus={focusAfterClose}>
        {shown && (
          <JobPreview
            key={shown.jobId}
            summary={shown}
            onClose={close}
            back={copy.jobsPage.preview.backApplications}
            apply={<AppliedOn job={shown} />}
            match={<ResumeMatch job={shown} />}
            footer={<RunsLeft job={shown} />}
            actions={
              <>
                <FollowUpSection
                  job={shown}
                  isOpen={() => openNow.current === shown.jobId}
                  onSaved={followUpSaved}
                  onStale={(words) => followUpStale(shown.jobId, words)}
                />
                <TailorSection job={shown} />
                <CoverLetterSection job={shown} />
              </>
            }
          />
        )}
      </JobSheet>
    </section>
  );
}

/**
 * Applications' columns: the job (#121: opens it over the table), its company, its stage, when
 * applied, and the résumé and cover letter it was sent with (#125).
 */
function columnsFor(
  onOpen: (job: JobSummary) => void,
  openId: string | null,
  onSaved: (job: JobSummary) => void,
  onDone: (job: JobSummary) => void,
  onFailed: (job: JobSummary, error: unknown) => void,
  onDownloadFailed: (file: string, words: string) => void,
  onDownloaded: (file: string, words: string) => void,
  onSentChanged: (job: JobSummary, words: string) => void,
  onSentStale: (words?: string) => void,
): JobsColumn<JobSummary>[] {
  return [
    {
      key: 'job',
      label: text.columns.job,
      title: true,
      // Not stretched over the row, as in Matches: the row's stage and files have their own.
      cell: (job) => (
        <button
          type="button"
          data-job-id={job.jobId}
          aria-haspopup="dialog"
          aria-expanded={job.jobId === openId}
          onClick={() => onOpen(job)}
          className="inline-grid min-h-11 cursor-pointer content-center rounded-[4px] border-0 bg-transparent p-0 text-start font-[680] [overflow-wrap:anywhere] text-ink outline-none hover:underline hover:decoration-green-line hover:underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-green focus-visible:outline-solid"
        >
          {job.title}
        </button>
      ),
    },
    { key: 'company', label: text.columns.company, cell: (job) => companyName(job) },
    {
      key: 'stage',
      label: text.columns.stage,
      cell: (job) => (
        <StageSelect job={job} onSaved={onSaved} onDone={onDone} onFailed={onFailed} />
      ),
    },
    {
      key: 'applied',
      label: text.columns.applied,
      numeric: true,
      cell: (job) => {
        const day = dayHere(job.appliedAt);
        if (!day) return '';
        return (
          <span className="inline-grid justify-items-start gap-1">
            <time dateTime={job.appliedAt}>{day}</time>
            {followUpDue(job) && (
              <span className="rounded-full bg-green-wash px-2 py-0.5 text-xs font-[700] whitespace-nowrap text-ink">
                {text.followUp.due}
              </span>
            )}
          </span>
        );
      },
    },
    {
      key: 'sent',
      label: text.columns.sent,
      cell: (job) => (
        <SentWith
          job={job}
          onFailed={onDownloadFailed}
          onDone={onDownloaded}
          onChanged={onSentChanged}
          onStale={onSentStale}
        />
      ),
    },
  ];
}

/** #121: an open job's header in Applications: when it was applied (nothing if not known). */
function AppliedOn({ job }: { job: JobSummary }) {
  const day = dayHere(job.appliedAt);
  if (!day) return null;
  return (
    <p className="m-0 text-sm font-[650] text-ink-soft">{fill(text.appliedOn, { date: day })}</p>
  );
}

/** #555: a failed save's words, when Applications was left before it answered. */
const UNSAID = ['applications-unsaid'];

/** How long the status line stays empty before new words (long enough to count as a change). */
const SAY_AFTER_MS = 100;

type Pages = InfiniteData<{ jobs: JobSummary[]; nextCursor?: string }>;

/** #125: a row with what it was sent with as saved (a file not recorded is left out). */
export function withSent(row: JobSummary, saved: JobSummary): JobSummary {
  const { appliedResumeId: _r, appliedCoverLetterId: _l, ...rest } = row;
  return {
    ...rest,
    ...(saved.appliedResumeId ? { appliedResumeId: saved.appliedResumeId } : {}),
    ...(saved.appliedCoverLetterId ? { appliedCoverLetterId: saved.appliedCoverLetterId } : {}),
  };
}

/**
 * A row as shown: the stage saved here when it is as new as the row's own or newer (by
 * `stageAt`, the server's ISO time), else the row as read.
 */
export function newest(row: JobSummary, saved: JobSummary | undefined): JobSummary {
  if (!saved || (saved.stageAt ?? '') < (row.stageAt ?? '')) return row;
  return {
    ...row,
    ...(saved.status ? { status: saved.status } : {}),
    ...(saved.stageAt ? { stageAt: saved.stageAt } : {}),
  };
}

/**
 * #555: a row with its follow-up saved here, unless the row's own is newer (by `savedAt`, the
 * server's time) or it was applied to again since (undoing an apply forgets the follow-up).
 */
export function newestFollowUp(row: JobSummary, saved: JobSummary | undefined): JobSummary {
  if (!saved?.followUp || saved.appliedAt !== row.appliedAt) return row;
  if (saved.followUp.savedAt <= (row.followUp?.savedAt ?? '')) return row;
  return { ...row, followUp: saved.followUp };
}
