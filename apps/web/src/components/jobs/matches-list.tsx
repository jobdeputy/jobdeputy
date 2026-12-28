import { useQueryClient } from '@tanstack/react-query';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChangeThem, SEARCH_SETTINGS } from '@/components/jobs/change-them.tsx';
import {
  coolingUntil,
  momentHere,
  nextCoolingEnd,
  useRedrawAt,
} from '@/components/jobs/cooldown.ts';
import { LetterWatcher } from '@/components/jobs/cover-letter-section.tsx';
import { FactLine, factOf, whereFacts } from '@/components/jobs/fact-line.tsx';
import { FitLabel } from '@/components/jobs/fit-label.tsx';
import { JobSheet } from '@/components/jobs/job-sheet.tsx';
import { focusFreed, jobLayers, sheetPanel } from '@/components/jobs/job-sheet-focus.ts';
import { pickedDay, postedDay, postedTime, whereText } from '@/components/jobs/job-text.ts';
import {
  JOBS_TABLE_SKELETON,
  type JobsColumn,
  JobsTable,
  ROW_BUTTON_CLASS,
  TableEmpty,
} from '@/components/jobs/jobs-table.tsx';
import { MatchPane } from '@/components/jobs/match-pane.tsx';
import { AsideJobs, AsideLine, NotForMe } from '@/components/jobs/put-aside.tsx';
import { leftOutText } from '@/components/jobs/saved-filters.ts';
import { shownSponsorship, sponsorShort, useSponsorNeeds } from '@/components/jobs/sponsor-text.ts';
import { jobAt, jobPath, MATCHES_TAB, SEARCH_TAB } from '@/components/jobs/tabs.ts';
import { QUIET_BUTTON, RunWatcher } from '@/components/jobs/tailor-section.tsx';
import { SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { jobsWritingLetters } from '@/lib/api/cover-letters.ts';
import { useApi } from '@/lib/api/index.ts';
import {
  companyName,
  fitOf,
  type JobSummary,
  type Matches,
  matchesKey,
  setStage,
  stageGone,
  useAsideJobs,
  useMatches,
} from '@/lib/api/jobs.ts';
import type { LeftOut } from '@/lib/api/open-jobs.ts';
import { companiesTailoring, waitingTailoringsKey } from '@/lib/api/tailorings.ts';
import { usePutAside } from '@/lib/put-aside.ts';
import { followLink, leave as leaveTo, navigate, usePath } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.matchesPage.list;
const applyText = copy.matchesPage.apply;
const asideText = copy.matchesPage.aside;

/**
 * What the list says above the table after the job open left it: marked applied here (with
 * Undo), back again after Undo, or gone without this page's doing (applied in another tab, or a
 * crawl closed its posting). #1037: a job put aside here says so in its own place in the table
 * (`AsideLine`), not above it.
 */
type Notice =
  | {
      kind: 'applied';
      job: JobSummary;
      /** Undo: offered, on its way, failed (`tries` times), or refused (changed elsewhere). */
      undo: 'ready' | 'undoing' | 'failed' | 'changed';
      tries: number;
    }
  | { kind: 'undone'; job: JobSummary }
  | { kind: 'aside'; job: JobSummary }
  /** #1037: put aside no more, but the person's filters or the company's other jobs leave it out. */
  | { kind: 'notListed'; job: JobSummary }
  | { kind: 'left'; job: JobSummary };

/**
 * Matches (#52 PR C): every job not applied to yet, in the jobs area's table, best fit first
 * (each column sorts in the browser: every row is loaded). A row opens its job in the pane
 * (MatchPane, in a sheet over the table since #121, at the job's own address, `/matches/<id>`:
 * Back closes it, and a link opens it), where the job is applied to (its next step, #854); once marked
 * applied, it leaves the table, and the list says so with Undo. `version` is what the list
 * reflects (useMatches).
 *
 * Focus is never dropped: closing the pane hands it back to the job's row; a job that left
 * hands it to the line saying so (never taken from another job opened meanwhile); a list read
 * again that leaves out what had it, to the heading.
 */
export function MatchesList({
  version,
  progress,
  offline = false,
  onPutAside,
}: {
  version: string | undefined;
  /**
   * #50: changes while a list run's companies are read (one each time one ends): Matches is
   * read again in place.
   */
  progress?: string | undefined;
  /** The newest crawl's first read is waiting for a connection (the list waits for it). */
  offline?: boolean;
  /** #1037: a job was put aside here: a line stands in its place. */
  onPutAside?: () => void;
}) {
  const api = useApi();
  const queries = useQueryClient();
  const matches = useMatches(version);
  const { refetch, isFetching } = matches;
  // #51 PR C: companies whose tailoring run is at work, followed here to their end (RunWatcher),
  // so the Score column updates even once the pane that started one closes.
  // Rebuilt from the cache when Matches opens anew (another tab and back) mid-run.
  const [watching, setWatching] = useState<ReadonlySet<string>>(
    () => new Set(companiesTailoring(queries)),
  );
  const watch = useCallback(
    (companyKey: string) =>
      setWatching((was) => (was.has(companyKey) ? was : new Set(was).add(companyKey))),
    [],
  );
  // #188: jobs whose letter is being written, followed here to their end (LetterWatcher), so
  // the row says the letter is ready even once the pane closes; rebuilt from the cache too.
  const [letters, setLetters] = useState<ReadonlySet<string>>(
    () => new Set(jobsWritingLetters(queries)),
  );
  const watchLetter = useCallback(
    (jobId: string) => setLetters((was) => (was.has(jobId) ? was : new Set(was).add(jobId))),
    [],
  );
  const unwatchLetter = useCallback(
    (jobId: string) =>
      setLetters((was) => {
        if (!was.has(jobId)) return was;
        const next = new Set(was);
        next.delete(jobId);
        return next;
      }),
    [],
  );
  const unwatch = useCallback(
    (companyKey: string) =>
      setWatching((was) => {
        if (!was.has(companyKey)) return was;
        const next = new Set(was);
        next.delete(companyKey);
        return next;
      }),
    [],
  );
  // A company ended: read the list again, once no read is on its way (a read sent before it
  // ended may miss it).
  const lastProgress = useRef(progress);
  const due = useRef(false);
  useEffect(() => {
    if (progress !== lastProgress.current && progress !== undefined) due.current = true;
    lastProgress.current = progress;
    if (!due.current || isFetching) return;
    due.current = false;
    void refetch();
  }, [progress, isFetching, refetch]);
  // The job open is the one at this address (#121).
  const openId = jobAt(usePath());
  const [notice, setNotice] = useState<Notice | null>(null);
  // #1037: jobs can be put aside here, and the ones that are take the table's place when asked for.
  const canPutAside = usePutAside();
  const [showsAside, setShowsAside] = useState(false);
  const aside = notice?.kind === 'aside' ? notice.job : null;
  /** The job just brought back by Undo: said, and its row takes the focus. */
  const [back, setBack] = useState<JobSummary | null>(null);
  // As they are now, for a save that ends after the person moved on.
  const openNow = useRef(openId);
  const noticeNow = useRef(notice);
  // Before any save that ends can read them (a passive effect could run after it).
  useLayoutEffect(() => {
    openNow.current = openId;
    noticeNow.current = notice;
  });
  const rows = matches.data?.jobs;
  // #52 PR E: a cooldown that ends turns applying back on, with nothing else changing.
  useRedrawAt(nextCoolingEnd(rows));
  const open = (openId !== null && rows?.find((job) => job.jobId === openId)) || null;
  // The job open as last seen: named by the line if it leaves, and shown while its sheet slides
  // out (the address has moved on by then). Its row is read again.
  const [lastOpen, setLastOpen] = useState<JobSummary | null>(null);
  if (open && open !== lastOpen) setLastOpen(open);
  const shown = open ?? lastOpen;
  // The address names a job the list doesn't have: it left without this page's doing (another
  // tab, a crawl), and the pane closes and says why; or a link to a job not in Matches, which
  // just shows Matches. A list being read again is waited for first: a link to a job just saved
  // (#385, Open the job) lands while the cached list is still the one from before it.
  const left = openId !== null && rows !== undefined && !open && !(matches.isStale && isFetching);
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const noticeBox = useRef<HTMLDivElement>(null);
  const noticeLine = useRef<HTMLParagraphElement>(null);
  // Whether the next notice takes the focus (see `focusFreed`).
  const noticeTakesFocus = useRef(false);
  // The job this page closed: Back is on its way (`leaveTo` is asynchronous), so a second close,
  // or a list that already left it out (it was applied to here), must not go Back again. Done
  // once the address has moved on.
  const closed = useRef<string | null>(null);
  useEffect(() => {
    if (closed.current !== openId) closed.current = null;
  }, [openId]);
  // A job opening, however (a row, Forward, a link), puts away the line about an earlier one.
  const openedId = open?.jobId;
  useEffect(() => {
    if (openedId !== undefined) setNotice(null);
  }, [openedId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the job is found left; `close` and `lastOpen` are read as they are then.
  useEffect(() => {
    if (!left || closed.current === openId) return;
    // Said only of the job that was open here, and not over a line already about it (Forward
    // back to a job marked applied here keeps its line, and its Undo).
    const was = lastOpen?.jobId === openId ? lastOpen : null;
    const now = noticeNow.current;
    const said = now?.kind === 'applied' || now?.kind === 'aside';
    const say = was !== null && !(said && now.job.jobId === openId);
    // Its pane is already gone (the sheet may still hold the focus): the line takes it.
    if (say) noticeTakesFocus.current = focusFreed(...jobLayers());
    close();
    if (say) setNotice({ kind: 'left', job: was });
  }, [left, openId]);
  useEffect(() => {
    if (!notice || !noticeTakesFocus.current) return;
    // While the sheet slides out the page is hidden from screen readers: the line takes the
    // focus once it's gone (`focusAfterClose`).
    if (sheetPanel()) return;
    noticeTakesFocus.current = false;
    noticeLine.current?.focus();
  }, [notice]);
  // What the page shows once it changes to the jobs put aside, or back, is said by its heading.
  const switched = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the other list is shown.
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    heading.current?.focus();
  }, [showsAside]);
  const backTakesFocus = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs as a job comes back; `rowOf` only looks in the page.
  useEffect(() => {
    if (!back || !backTakesFocus.current) return;
    backTakesFocus.current = false;
    rowOf(back.jobId)?.focus();
  }, [back]);
  // What had the focus in the list: if a list read again leaves it out, the heading takes it
  // (unless a job that left is about to say so: that line takes it). Only focus in the table:
  // focus in the pane is `close`'s to place, after the pane goes (a read landing in between
  // must not move it to the heading first).
  const lastFocused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!rows || left) return;
    const was = lastFocused.current;
    if (was && !was.isConnected && document.activeElement === document.body) {
      lastFocused.current = null;
      heading.current?.focus();
    }
  }, [rows, left]);
  const tablePart = useRef<HTMLDivElement>(null);
  /** A job's row: the button that opens it. */
  function rowOf(jobId: string) {
    return section.current?.querySelector<HTMLElement>(`[data-job-id="${CSS.escape(jobId)}"]`);
  }
  /** Back to Matches' own address: the sheet closes (Back, when a row opened it). */
  function close() {
    if (openId === null || closed.current === openId) return;
    closed.current = openId;
    leaveTo(MATCHES_TAB.path);
  }
  /**
   * The sheet gone: a line saying a job left takes the focus if it was waiting for it; else the
   * row that opened it, or the heading if a list read again left it out. Not if the focus went
   * somewhere meanwhile.
   */
  function focusAfterClose(event: Event) {
    event.preventDefault();
    if (noticeTakesFocus.current && noticeLine.current) {
      noticeTakesFocus.current = false;
      noticeLine.current.focus();
      return;
    }
    if (!focusFreed(sheetPanel())) return;
    const jobId = lastOpen?.jobId;
    const row = jobId === undefined ? null : rowOf(jobId);
    (row ?? heading.current)?.focus();
  }
  /** A row: opens its job, at its own address, over Matches. */
  function show(job: JobSummary) {
    setNotice(null);
    closed.current = null;
    navigate(jobPath(MATCHES_TAB.path, job.jobId), { stacked: true });
  }
  /**
   * A job out of Matches: marked applied here, or found applied elsewhere (or gone) when this
   * page tried. Out of the table at once, then read again (a read on its way could bring it
   * back). Its pane closes if it is still open; the line saying so takes the focus only if the
   * focus was in that pane, or lost.
   */
  function leave(job: JobSummary, said: Notice) {
    const stillOpen = openNow.current === job.jobId;
    // Before its row goes: the focus may be there (the pane closed, and handed it back).
    const row = rowOf(job.jobId)?.closest('tr');
    noticeTakesFocus.current = focusFreed(...(stillOpen ? jobLayers() : []), row ?? null);
    queries.setQueriesData<Matches>({ queryKey: matchesKey }, (was) =>
      was ? { ...was, jobs: was.jobs.filter((each) => each.jobId !== job.jobId) } : was,
    );
    if (stillOpen) close();
    setBack(null);
    setNotice(said);
    void queries.invalidateQueries({ queryKey: matchesKey });
  }
  /** #1037: a job put aside is back by Undo: in its place in the table, with the focus on it. */
  function broughtBack(job: JobSummary, isLeftOut: boolean) {
    const now = noticeNow.current;
    if (isLeftOut) {
      if (now?.kind !== 'aside' || now.job.jobId !== job.jobId) return;
      noticeTakesFocus.current = focusFreed(noticeLine.current?.closest('tr') ?? null);
      setNotice({ kind: 'notListed', job });
      return;
    }
    queries.setQueriesData<Matches>({ queryKey: matchesKey }, (was) =>
      was && !was.jobs.some((each) => each.jobId === job.jobId)
        ? { ...was, jobs: [...was.jobs, job] }
        : was,
    );
    void queries.invalidateQueries({ queryKey: matchesKey });
    // Another job was put aside, or opened, meanwhile.
    if (now?.kind !== 'aside' || now.job.jobId !== job.jobId) return;
    backTakesFocus.current = focusFreed(noticeLine.current?.closest('tr') ?? null);
    setNotice(null);
    setBack(job);
  }
  /** Whether the line still offers this job's Undo (the person may have moved on). */
  function offersUndo(job: JobSummary) {
    const now = noticeNow.current;
    return now?.kind === 'applied' && now.job.jobId === job.jobId;
  }
  /** #1037: Not for me saved: the job out of Matches, and its place says so (`AsideLine`). */
  function putAside(job: JobSummary) {
    leave(job, { kind: 'aside', job });
    onPutAside?.();
  }
  async function undo(job: JobSummary) {
    setNotice((was) => (was?.kind === 'applied' ? { ...was, undo: 'undoing' } : was));
    try {
      await setStage(api, job.jobId, 'new', 'applied');
      // Saved: back in the table at once (it sorts itself in), then the list read again.
      queries.setQueriesData<Matches>({ queryKey: matchesKey }, (was) =>
        was && !was.jobs.some((each) => each.jobId === job.jobId)
          ? { ...was, jobs: [...was.jobs, job] }
          : was,
      );
      void queries.invalidateQueries({ queryKey: matchesKey });
      if (!offersUndo(job)) return;
      // Undo goes with the line's change: the line takes the focus if Undo had it.
      noticeTakesFocus.current = focusFreed(noticeBox.current);
      setNotice({ kind: 'undone', job });
    } catch (error) {
      // Whatever happened, Matches as it is now (an undo done elsewhere brings the job back).
      void queries.invalidateQueries({ queryKey: matchesKey });
      if (!offersUndo(job)) return;
      // Changed elsewhere for good: Undo goes (the line takes the focus if it had it); any
      // other failure keeps it, to try again.
      const changed = stageGone(error);
      noticeTakesFocus.current = changed && focusFreed(noticeBox.current);
      setNotice((was) =>
        was?.kind === 'applied'
          ? { ...was, undo: changed ? 'changed' : 'failed', tries: was.tries + 1 }
          : was,
      );
    }
  }
  // #554: a job's visa sponsorship shows only to a person who needs it in its country.
  const needs = useSponsorNeeds();
  const columns = columnsFor(openId, show, needs);
  const none = rows?.length === 0;
  // With no job left to list, the way to the ones put aside shows only if there are any.
  const asideJobs = useAsideJobs(canPutAside && none);
  const offersAside =
    canPutAside && (showsAside || aside !== null || !none || (asideJobs.data?.length ?? 0) > 0);
  return (
    <section
      ref={section}
      aria-labelledby="matches-list-title"
      className="grid gap-5"
      onFocus={(event) => {
        lastFocused.current = tablePart.current?.contains(event.target) ? event.target : null;
      }}
    >
      {[...watching].map((companyKey) => (
        <RunWatcher key={companyKey} companyKey={companyKey} onDone={unwatch} />
      ))}
      {[...letters].map((jobId) => (
        <LetterWatcher
          key={jobId}
          jobId={jobId}
          linkedId={
            matches.data?.jobs.find((j) => j.jobId === jobId)?.materials?.coverLetterDocumentId
          }
          onDone={unwatchLetter}
        />
      ))}
      <div className="flex flex-wrap items-center justify-between gap-x-6">
        <h2
          id="matches-list-title"
          ref={heading}
          tabIndex={-1}
          className={cn(SECTION_TITLE_CLASS, 'outline-none')}
        >
          {showsAside ? asideText.title : text.title}
        </h2>
        {offersAside && rows && (
          <Button
            variant="outline"
            className={QUIET_BUTTON}
            onClick={() => {
              setNotice(null);
              setBack(null);
              setShowsAside(!showsAside);
              switched.current = true;
            }}
          >
            {showsAside ? asideText.close : asideText.open}
          </Button>
        )}
      </div>
      {/* #1037: Undo's row takes the focus, which says only its title. */}
      <p role="status" className="sr-only">
        {back ? fill(applyText.undone, { title: back.title, company: companyName(back) }) : ''}
      </p>
      {notice && notice.kind !== 'aside' && (
        <NoticeLine
          notice={notice}
          box={noticeBox}
          line={noticeLine}
          onUndo={undo}
          canPutAside={canPutAside}
        />
      )}
      <div className="grid gap-5">
        <div ref={tablePart} className="min-w-0">
          {showsAside ? (
            <AsideJobs />
          ) : (
            <QueryRegion
              query={{
                data: matches.data,
                isLoading: matches.isLoading || version === undefined,
                isFetching: matches.isFetching,
                isPending: matches.isPending,
                isPaused: matches.isPaused || (version === undefined && offline),
                isError: matches.isError,
              }}
              skeleton={JOBS_TABLE_SKELETON}
              label={text.loading}
              error={
                <LoadFailed
                  // A new failure is a new alert, so the same words are read out again.
                  key={matches.errorUpdateCount}
                  retrying={matches.isFetching}
                  error={matches.error}
                  message={text.loadFailed}
                  retry={text.retry}
                  onRetry={() => matches.refetch()}
                />
              }
            >
              {(shown) => (
                <div className="grid gap-3">
                  <LeftOutLine leftOut={shown.leftOut} />
                  <JobsTable
                    label={text.title}
                    columns={columns}
                    // The job just put aside keeps its place, for the words that stand there.
                    rows={
                      aside
                        ? [...shown.jobs.filter((job) => job.jobId !== aside.jobId), aside]
                        : shown.jobs
                    }
                    rowKey={(job) => job.jobId}
                    openKey={open?.jobId}
                    sort={{ key: 'fit', direction: 'descending' }}
                    compact={(job) => compactLine(job, needs)}
                    {...(canPutAside && {
                      action: (job: JobSummary) => (
                        <NotForMe
                          job={job}
                          onAside={putAside}
                          onGone={(gone) => leave(gone, { kind: 'left', job: gone })}
                          className="-mb-2.5 min-h-11 text-[0.8125rem] font-[600] sm:mb-0 sm:min-h-6"
                        />
                      ),
                      instead: (job: JobSummary) =>
                        job.jobId === aside?.jobId ? (
                          <AsideLine
                            key={job.jobId}
                            job={job}
                            line={noticeLine}
                            onUndone={broughtBack}
                            onGone={(gone) => leave(gone, { kind: 'left', job: gone })}
                          />
                        ) : null,
                    })}
                    empty={
                      <TableEmpty
                        title={text.emptyTitle}
                        line={text.emptyLine}
                        // #52: an empty Matches points to Search, where links are given.
                        action={
                          <Button asChild variant="outline">
                            <a
                              href={SEARCH_TAB.path}
                              onClick={(event) => followLink(event, SEARCH_TAB.path)}
                            >
                              {text.toSearch}
                            </a>
                          </Button>
                        }
                      />
                    }
                  />
                  {shown.truncated && (
                    <p className="m-0 text-sm text-muted-foreground">
                      {fill(text.truncated, { count: String(shown.jobs.length) })}
                    </p>
                  )}
                </div>
              )}
            </QueryRegion>
          )}
        </div>
        {/* #121: the job in a sheet over the table. */}
        <JobSheet open={open !== null} onClose={close} onCloseAutoFocus={focusAfterClose}>
          {shown && (
            <MatchPane
              key={shown.jobId}
              job={shown}
              onClose={close}
              {...(matches.data?.cooldown ? { cooldown: matches.data.cooldown } : {})}
              onApplied={() => {
                leave(shown, { kind: 'applied', job: shown, undo: 'ready', tries: 0 });
                // #1204: its résumé no longer waits, on the header's bell.
                void queries.invalidateQueries({ queryKey: waitingTailoringsKey });
              }}
              onGone={() => leave(shown, { kind: 'left', job: shown })}
              onFailed={() => void refetch()}
              onReturn={() => void refetch()}
              onAside={canPutAside ? putAside : undefined}
              onWorking={watch}
              onWritingLetter={watchLetter}
            />
          )}
        </JobSheet>
      </div>
    </section>
  );
}

/**
 * #1036: how many jobs the person's own filters leave out of the list, and where they are changed;
 * nothing when none are.
 */
function LeftOutLine({ leftOut }: { leftOut: LeftOut | undefined }) {
  const words = leftOutText(leftOut, text.leftOut);
  if (!words) return null;
  return (
    <p className="m-0 text-sm text-muted-foreground">
      {words}
      <ChangeThem at={SEARCH_SETTINGS} />
    </p>
  );
}

/**
 * Matches' columns: the job (it opens the pane), its company (#554: and its visa sponsorship, for
 * a person who needs it, `needs`), where, its fit, and when posted.
 */
function columnsFor(
  openId: string | null,
  onOpen: (job: JobSummary) => void,
  needs: ReadonlySet<string>,
) {
  const columns: JobsColumn<JobSummary>[] = [
    {
      key: 'job',
      label: text.columns.job,
      title: true,
      sortValue: (job) => job.title,
      cell: (job) => (
        <button
          type="button"
          data-job-id={job.jobId}
          aria-haspopup="dialog"
          aria-expanded={job.jobId === openId}
          onClick={() => onOpen(job)}
          className={cn(ROW_BUTTON_CLASS, 'font-[680] [overflow-wrap:anywhere]')}
        >
          {job.title}
        </button>
      ),
    },
    {
      key: 'company',
      label: text.columns.company,
      sortValue: (job) => companyName(job),
      // #52 PR E: a company that had the most applications for now says until when; #554: what
      // is known of its visa sponsorship, under it.
      cell: (job) => {
        const until = coolingUntil(job);
        const sponsorship = shownSponsorship(job, needs);
        return until === undefined && sponsorship === undefined ? (
          companyName(job)
        ) : (
          <span className="grid gap-0.5">
            <span>{companyName(job)}</span>
            {until !== undefined && (
              <span className="text-xs text-muted-foreground">
                {fill(text.coolingDown, { date: momentHere(until) })}
              </span>
            )}
            {sponsorship && (
              <span className="text-xs text-muted-foreground">{sponsorShort(sponsorship)}</span>
            )}
          </span>
        );
      },
    },
    {
      key: 'where',
      label: text.columns.where,
      sortValue: (job) => whereText(job) || undefined,
      cell: (job) => {
        const where = whereFacts(job);
        return where.length > 0 ? (
          <div className="wrap-break-word">
            <FactLine facts={where} />
          </div>
        ) : (
          <span className="text-muted-foreground">{text.whereNone}</span>
        );
      },
    },
    {
      key: 'fit',
      label: text.columns.fit,
      sortValue: (job) => job.relevance?.score,
      sortFirst: 'descending',
      cell: (job) => <FitLabel fit={fitOf(job)} />,
    },
    {
      key: 'score',
      label: text.columns.score,
      // #51 PR C: the tailored résumé's ATS match, once the company has one.
      sortValue: (job) => job.match?.score ?? undefined,
      sortFirst: 'descending',
      numeric: true,
      cell: (job) => {
        const score = !job.match ? (
          // #121: a dash, not words, so the column scans; read out as words.
          <span className="text-muted-foreground">
            <span aria-hidden="true">{text.scoreDash}</span>
            <span className="sr-only">{text.scoreNone}</span>
          </span>
        ) : job.match.score === null ? (
          // Tailored, with no keyword that counts for this job.
          <span className="text-muted-foreground">{copy.matchesPage.tailor.scoreNone}</span>
        ) : (
          `${job.match.score}%`
        );
        // #188: what else is ready to apply with, under the résumé's match.
        if (!job.materials?.coverLetterDocumentId) return score;
        // Its own line, aligned as the cell is (end on wide tables, start once rows stack).
        return (
          <>
            {score}
            {/* A pause when read out, not one run-on phrase. */}
            <span className="sr-only">, </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">{text.letterReady}</span>
          </>
        );
      },
    },
    {
      key: 'posted',
      label: text.columns.posted,
      sortValue: postedTime,
      sortFirst: 'descending',
      numeric: true,
      cell: (job) => {
        const picked = pickedDay(job);
        return (
          <>
            {/* #121: a date on one line. */}
            <span className="whitespace-nowrap">
              {postedDay(job) ?? <span className="text-muted-foreground">{text.postedNone}</span>}
            </span>
            {/* #551: one of the daily top 3, and whose day. */}
            {picked && (
              <>
                <span className="sr-only">, </span>
                <span className="mt-0.5 block whitespace-nowrap text-xs text-muted-foreground">
                  {fill(text.dailyPick, { date: picked })}
                </span>
              </>
            )}
          </>
        );
      },
    },
  ];
  return columns;
}

/**
 * #121: a Matches row on a phone, under its title: the fit, the company (and its cooldown), where,
 * its visa sponsorship (#554, as the company's cell), the résumé match once tailored, its cover
 * letter once ready (#188), when it was posted, and the day it was a daily pick (#551), on one line (the cells it stands for
 * are hidden there).
 */
function compactLine(job: JobSummary, needs: ReadonlySet<string>) {
  const until = coolingUntil(job);
  const sponsorship = shownSponsorship(job, needs);
  const posted = postedDay(job);
  const picked = pickedDay(job);
  // A value the board didn't give is left out.
  return (
    <FactLine
      facts={[
        { key: 'fit', words: <FitLabel fit={fitOf(job)} /> },
        ...factOf('company', companyName(job)),
        ...factOf(
          'cooling',
          until === undefined ? null : fill(text.coolingDown, { date: momentHere(until) }),
        ),
        // #554: for a person who needs visa sponsorship in the job's country.
        ...factOf('sponsor', sponsorship ? sponsorShort(sponsorship) : null),
        ...whereFacts(job),
        ...factOf(
          'match',
          !job.match
            ? text.scoreNone
            : job.match.score === null
              ? text.compactNotScored
              : fill(text.compactScore, { score: String(job.match.score) }),
        ),
        ...factOf('letter', job.materials?.coverLetterDocumentId ? text.letterReady : null),
        ...factOf('posted', posted ? fill(text.compactPosted, { date: posted }) : null),
        ...factOf('picked', picked ? fill(text.dailyPick, { date: picked }) : null),
      ]}
    />
  );
}

/** The line above the table after the open job left it (see Notice). */
function NoticeLine({
  notice,
  box,
  line,
  onUndo,
  canPutAside,
}: {
  notice: Exclude<Notice, { kind: 'aside' }>;
  box: RefObject<HTMLDivElement | null>;
  line: RefObject<HTMLParagraphElement | null>;
  onUndo: (job: JobSummary) => void;
  canPutAside: boolean;
}) {
  const words = fill(
    notice.kind === 'left'
      ? canPutAside
        ? asideText.leftOrAside
        : text.left
      : notice.kind === 'notListed'
        ? asideText.notListed
        : notice.kind === 'applied'
          ? applyText.applied
          : applyText.undone,
    { title: notice.job.title, company: companyName(notice.job) },
  );
  return (
    <div
      ref={box}
      className={cn(
        'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[18px] border px-4 py-3',
        notice.kind === 'left' || notice.kind === 'notListed'
          ? 'border-line bg-paper'
          : 'border-green-line bg-green-wash',
      )}
    >
      {/* Takes the focus when it shows, so it is read out (no live region: it would be read twice). */}
      <p
        ref={line}
        tabIndex={-1}
        className="m-0 min-w-0 flex-1 basis-60 text-sm font-[650] text-ink [overflow-wrap:anywhere] outline-none"
      >
        {words}
      </p>
      {notice.kind === 'applied' && notice.undo !== 'changed' && (
        <Button
          variant="outline"
          pending={notice.undo === 'undoing'}
          pendingLabel={applyText.undoing}
          onClick={() => onUndo(notice.job)}
        >
          {applyText.undo}
        </Button>
      )}
      {notice.kind === 'applied' && (
        // Always there while Undo is, so a failed Undo is read out when it comes.
        <p
          key={notice.tries}
          role="alert"
          className={notice.tries > 0 ? 'm-0 w-full text-sm font-[650] text-danger-ink' : 'sr-only'}
        >
          {notice.undo === 'changed'
            ? applyText.undoChanged
            : notice.undo === 'failed'
              ? applyText.undoFailed
              : ''}
        </p>
      )}
    </div>
  );
}
