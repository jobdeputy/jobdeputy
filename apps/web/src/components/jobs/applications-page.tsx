import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { openPlace } from '@/components/app-shell.tsx';
import { ApplicationCard } from '@/components/jobs/application-card.tsx';
import { APPLICATION_GROUPS, groupOf } from '@/components/jobs/application-next.ts';
import { applicationsCsv, applicationsFileName } from '@/components/jobs/applications-csv.ts';
import { CoverLetterSection } from '@/components/jobs/cover-letter-section.tsx';
import { FollowUpSection } from '@/components/jobs/follow-up-section.tsx';
import { JobPreview } from '@/components/jobs/job-preview.tsx';
import { JobSheet } from '@/components/jobs/job-sheet.tsx';
import { focusFreed, sheetPanel } from '@/components/jobs/job-sheet-focus.ts';
import { dayHere } from '@/components/jobs/job-text.ts';
import { TableEmpty } from '@/components/jobs/jobs-table.tsx';
import { NoteSection } from '@/components/jobs/note-section.tsx';
import type { OwnSectionProps } from '@/components/jobs/own-save.ts';
import { SentWith } from '@/components/jobs/sent-with.tsx';
import { isAppliedStage, StageSteps } from '@/components/jobs/stage-steps.tsx';
import {
  APPLICATIONS_TAB,
  FOLLOW_UP_HASH,
  jobAt,
  jobPath,
  MATCHES_TAB,
  PRACTICE_PAGE,
  practicePath,
} from '@/components/jobs/tabs.ts';
import { ResumeMatch, RunsLeft, TailorSection } from '@/components/jobs/tailor-section.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { SECTION_TITLE_CLASS } from '@/components/section.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import {
  type AppliedStage,
  applicationsKey,
  companyName,
  type JobSummary,
  setStage,
  stageGone,
  useAllApplications,
  useJob,
} from '@/lib/api/jobs.ts';
import { useApplicationNotes } from '@/lib/application-notes.ts';
import { useChatEndpoint } from '@/lib/chat/service.ts';
import { followLink, leave as leaveTo, navigate, usePath, useSearch } from '@/lib/router.ts';
import { saveBlob } from '@/lib/save-file.ts';
import { cn } from '@/lib/utils.ts';

const page = copy.applicationsPage;
const text = page.list;

/** #1213: practise the interview for one application, from its card. */
function PractiseLink({ job }: { job: JobSummary }) {
  const path = practicePath(job.jobId);
  return (
    <Button asChild className="mb-1 min-h-11">
      <a
        href={path}
        aria-label={fill(copy.practicePage.openFor, {
          title: job.title,
          company: companyName(job),
        })}
        onClick={(event) => openPlace(event, path)}
      >
        {copy.practicePage.open}
      </a>
    </Button>
  );
}

/** The Applications tab (#52 PR D): the jobs applied to, each with its stage. */
export function ApplicationsPage({ pageSize }: { pageSize?: number | undefined }) {
  // #1213: where the site has it (not in prod).
  const practice = Boolean(useChatEndpoint());
  return (
    <div className="grid w-full max-w-(--app-content-max) content-start gap-8">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="max-w-[880px]">
          <PageIntro
            id="applications-title"
            // #121: the tab names the page; the list starts higher.
            compact
            title={page.title}
            intro={page.intro}
          />
        </div>
        {practice && (
          <Button asChild variant="outline" className="min-h-11">
            <a href={PRACTICE_PAGE.path} onClick={(event) => openPlace(event, PRACTICE_PAGE.path)}>
              {copy.practicePage.title}
            </a>
          </Button>
        )}
      </div>
      <ApplicationsList pageSize={pageSize} />
    </div>
  );
}

/**
 * Every job applied to (#52, locked on the issue), read to the end by itself, 50 at a time (#869,
 * `useAllApplications`), a card each (#850, ApplicationCard) in three groups: Needs you, Waiting, Closed (`groupOf`), newest applied
 * first in each (the server's order). Each card's stage is set in place (StageSteps).
 *
 * The headings and cards are one keyed list, not a list per group: a card whose stage moves it to
 * another group is moved, never made anew, so its save goes on and the focus stays on its step.
 *
 * One rule for a row's stage: the newest known wins, by `stageAt` (the server's time of the
 * change). The stages saved here are kept, and a row read from the server shows its own only when
 * it is as new or newer (`newest`), so a read that was on its way during a save never undoes it.
 * Stages saved here also go into the list's cache (by the same rule), so they show on coming
 * back to the tab. A saved stage is said out loud (a status line, once per choice), and shown with
 * Undo in a bar that stays at the screen's end; a failed one in an alert there. A job changed elsewhere meanwhile is read again, as it is now. Focus is never dropped: a
 * list read again that leaves out what had it hands it to the heading.
 */
export function ApplicationsList({ pageSize }: { pageSize?: number | undefined }) {
  const practice = Boolean(useChatEndpoint());
  const api = useApi();
  const queries = useQueryClient();
  const apps = useAllApplications(pageSize);
  // The stages saved here, by job: each row shows the newer of its own and this (`newest`).
  const [savedHere, setSavedHere] = useState<ReadonlyMap<string, JobSummary>>(new Map());
  const notes = useApplicationNotes();
  // #555, #1021: the follow-ups and notes saved here, by the same rule (`newestOwn`).
  const [ownHere, setOwnHere] = useState<ReadonlyMap<string, JobSummary>>(new Map());
  // #1219: the dashboard's numbers open this list at one stage (`?stage=`).
  const stage = stageAsked(useSearch());
  const allRows = useMemo(
    () =>
      apps.data?.map((row) =>
        newestOwn(newest(row, savedHere.get(row.jobId)), ownHere.get(row.jobId)),
      ),
    [apps.data, savedHere, ownHere],
  );
  const rows = useMemo(
    () => allRows?.filter((row) => !stage || inStage(row, stage)),
    [allRows, stage],
  );
  // #121: a card opens its job over the list, at its own address (`/applications/<jobId>`): the
  // same pane as in Matches, to reach the posting and the résumé and letter. A job not among the
  // rows (an older one, past the pages read) is read on its own, once Applications has been read
  // fresh (a list kept from before may just not have it yet); one not applied to just shows
  // Applications.
  const openId = jobAt(usePath());
  const inRows = openId === null ? undefined : allRows?.find((job) => job.jobId === openId);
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
        ? newestOwn(linked.data, ownHere.get(linked.data.jobId))
        : null,
    [linked.data, ownHere],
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
  // #850: what the card opened its job at (its follow-up, from its next thing). #855: the Dashboard's
  // button opens it there too, by its address.
  const [openedAt, setOpenedAt] = useState<'follow-up' | undefined>(() =>
    openId !== null && window.location.hash === FOLLOW_UP_HASH ? 'follow-up' : undefined,
  );
  /** A card: opens its job, at its own address, over Applications. */
  function show(job: JobSummary, at?: 'follow-up') {
    closed.current = null;
    setOpenedAt(at);
    navigate(jobPath(APPLICATIONS_TAB.path, job.jobId), { stacked: true });
  }
  /** Back to Applications' own address: the sheet closes (Back, when a row opened it). */
  function close() {
    if (openId === null || closed.current === openId) return;
    closed.current = openId;
    leaveTo(APPLICATIONS_TAB.path);
  }
  /** #555: the person closes the job: not while its follow-up saves, so what went wrong is seen. */
  const saving = useRef(0);
  function closeSaved() {
    if (saving.current === 0) close();
  }
  /** The sheet gone: what opened it in its card takes the focus (the heading if it left), unless the
   * focus went somewhere meanwhile. */
  function focusAfterClose(event: Event) {
    event.preventDefault();
    if (!focusFreed(sheetPanel())) return;
    const jobId = lastOpen?.jobId;
    const inCard = (attribute: string) =>
      jobId === undefined
        ? null
        : section.current?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(jobId)}"]`);
    const opener =
      (openedAt === 'follow-up' ? inCard('data-follow-up-of') : null) ?? inCard('data-job-id');
    (opener ?? heading.current)?.focus();
  }
  const section = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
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
    /** #555, #1021: what of whose may not have saved (`ownKey`), which saving it clears. */
    own?: string | undefined;
  } | null>(null);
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
  // #850: the last stage saved here, with Undo; and the job whose Undo is on its way.
  const [change, setChange] = useState<StageChange | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  /** The job whose card takes the focus once the bar's line, which had it, has gone. */
  const focusStage = useRef<string | null>(null);
  useEffect(() => {
    const stageOf = (jobId: string) =>
      section.current?.querySelector(`[data-stage-of="${CSS.escape(jobId)}"]`);
    if (change) {
      // Its steps stay clear of the bar that just came (their scroll margin). A card moved out of
      // sight is left there, so the page never jumps under a finger, unless the keyboard is on it.
      const steps = stageOf(change.job.jobId);
      const at = document.activeElement;
      const box = steps?.getBoundingClientRect();
      const inSight = box !== undefined && box.bottom > 0 && box.top < window.innerHeight;
      if (inSight || (at?.matches(':focus-visible') && steps?.contains(at))) {
        steps?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    const jobId = focusStage.current;
    focusStage.current = null;
    if (jobId === null || !focusFreed()) return;
    (stageOf(jobId)?.querySelector<HTMLElement>('[aria-current]') ?? heading.current)?.focus();
  }, [change]);
  function stageWords(job: JobSummary) {
    const stage = isAppliedStage(job.status) ? page.stage.names[job.status] : '';
    return fill(page.stage.saved, { ...named(job), stage });
  }
  function done(job: JobSummary, from: AppliedStage) {
    setFailure(null);
    setChange(job.status === from ? null : { job, from });
    say(stageWords(job));
  }
  /** The bar's line goes; its card takes the focus if the line had it. */
  function endChange(job: JobSummary) {
    if (bar.current?.contains(document.activeElement)) focusStage.current = job.jobId;
    setChange((was) => (was?.job.jobId === job.jobId ? null : was));
  }
  /** #850: the stage it was at before, by the same rule as any choice (`from`). */
  async function undo({ job, from }: StageChange) {
    if (undoing !== null || !isAppliedStage(job.status)) return;
    setUndoing(job.jobId);
    try {
      const back = await setStage(api, job.jobId, from, job.status);
      saved(back);
      setFailure(null);
      endChange(job);
      say(stageWords(back));
    } catch (error) {
      failed(job, error);
      // Changed elsewhere: nothing left to undo. Any other failure keeps it, to try again.
      if (stageGone(error)) endChange(job);
    } finally {
      setUndoing(null);
    }
  }
  function failed(job: JobSummary, error: unknown) {
    const changed = stageGone(error);
    // Changed elsewhere: Applications as it is now (the job may have left it). Not over a read
    // on its way (the next page): after it, as that read may have started before the change.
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
    // A read on its way (the next page) may write back pages read before the save: read
    // again after it, so the row keeps what was saved.
    sentStale();
  }
  /** #555: an application's follow-up and contact (#1021: or note), as saved: over older reads. */
  function ownSaved(job: JobSummary, what: Own) {
    setOwnHere((was) => new Map(was).set(job.jobId, newestOwn(job, was.get(job.jobId))));
    setFailure((was) => (was?.own === ownKey(job.jobId, what) ? null : was));
    ownStale(job.jobId, what);
  }
  /** #555: the application as it is now, wherever it is read (a save, or one that failed). */
  function ownStale(jobId: string, what: Own, words?: string) {
    sentStale(words, ownKey(jobId, what));
    void queries.invalidateQueries({ queryKey: ['jobs', jobId] });
  }
  /** #125: a row may not be as shown: Applications as it is now, after any read on its way. */
  function sentStale(words?: string, own?: string) {
    // Gone from Applications (the sheet with it): why, in the page's alert.
    if (words) setFailure((was) => ({ words, count: (was?.count ?? 0) + 1, own }));
    const again = { queryKey: applicationsKey };
    void queries
      .invalidateQueries(again, { cancelRefetch: false })
      .then(() => queries.refetchQueries(again, { cancelRefetch: false }));
  }
  /** #1038: the list as shown, as a file made here: nothing is read or sent for it. */
  function downloadList(jobs: JobSummary[]) {
    const file = new Blob([applicationsCsv(jobs, { notes })], { type: 'text/csv;charset=utf-8' });
    saveBlob(file, applicationsFileName(Date.now()));
    say(text.download.started);
  }
  /** #555, #1021: what the open application's own sections share. */
  const ownProps = (job: JobSummary, what: Own): OwnSectionProps => ({
    job,
    isOpen: () => openNow.current === job.jobId,
    onSaving: (now) => {
      saving.current += now ? 1 : -1;
    },
    onSaved: (saved) => ownSaved(saved, what),
    onStale: (words) => ownStale(job.jobId, what, words),
  });
  function card(job: JobSummary) {
    return (
      <ApplicationCard
        key={job.jobId}
        job={job}
        open={job.jobId === openId}
        onOpen={(at) => show(job, at)}
        note={notes ? job.note?.text : undefined}
        practise={practice && job.status === 'interviewing' && <PractiseLink job={job} />}
        stage={
          <StageSteps
            job={job}
            locked={undoing === job.jobId}
            onStart={() => setChange(null)}
            onSaved={saved}
            onDone={done}
            onFailed={failed}
          />
        }
        sent={
          <SentWith
            job={job}
            onFailed={downloadFailed}
            onDone={downloaded}
            onChanged={sentSaved}
            onStale={sentStale}
          />
        }
      />
    );
  }
  /** #850: each group that has any: its heading, then its cards (one flat, keyed list). */
  function grouped(jobs: JobSummary[]) {
    return APPLICATION_GROUPS.flatMap((group) => {
      const members = jobs.filter((job) => groupOf(job) === group);
      if (members.length === 0) return [];
      const count = String(members.length);
      return [
        <h3
          key={`group:${group}`}
          className="m-0 flex items-baseline gap-2 text-base font-[700] not-first:mt-4"
        >
          {text.groups[group]}{' '}
          <span className="text-sm font-[650] text-muted-foreground tabular-nums">
            {/* Older ones still being read may be in it too. */}
            {apps.hasNextPage ? fill(text.someCount, { count }) : count}
          </span>
        </h3>,
        ...members.map(card),
      ];
    });
  }
  return (
    <section
      ref={section}
      aria-labelledby="applications-list-title"
      className="grid gap-5"
      onFocus={(event) => {
        // Not focus in the job's pane (a portal, its events still reach here): the pane places
        // it as it goes. A Change sheet's is kept (its row may go while it's open).
        // Nor the bar's: `endChange` places it.
        lastFocused.current =
          event.target.closest('[data-job-sheet]') || bar.current?.contains(event.target)
            ? null
            : event.target;
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2
          id="applications-list-title"
          ref={heading}
          tabIndex={-1}
          className={cn(SECTION_TITLE_CLASS, 'outline-none')}
        >
          {text.title}
        </h2>
        {/* #1038: not with no applications; and not until all are here, or the file would miss some. */}
        {allRows && allRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button
              variant="outline"
              className="min-h-11"
              aria-disabled={apps.hasNextPage}
              aria-describedby={apps.hasNextPage ? 'applications-download-wait' : undefined}
              // Every application, whichever stage is shown: the file is the whole list.
              onClick={() => downloadList(allRows)}
            >
              {text.download.button}
            </Button>
            {apps.hasNextPage && (
              <p id="applications-download-wait" className="m-0 text-sm text-muted-foreground">
                {text.download.waiting}
              </p>
            )}
          </div>
        )}
      </div>
      {/* #1219: a tab per stage, each with its count; the dashboard's numbers open them. */}
      {allRows && allRows.length > 0 && <StageTabs rows={allRows} stage={stage} />}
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
        // The next pages say their own wait under the cards, not "Updating…" over them.
        query={{ ...apps, isFetching: refreshing }}
        skeleton={{ kind: 'cards', rows: 3 }}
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
            {rows && rows.length > 0 ? (
              <div className="grid gap-3">{grouped(rows)}</div>
            ) : allRows && allRows.length > 0 ? (
              // #1219: some applications, none at this stage.
              <p className="m-0 rounded-[22px] border border-line bg-paper px-[13px] py-[21px] text-center text-sm text-muted-foreground">
                {page.stageEmpty}
              </p>
            ) : (
              <div className="rounded-[22px] border border-line bg-paper px-[13px] py-[21px] text-center text-sm text-muted-foreground">
                <TableEmpty
                  title={text.emptyTitle}
                  line={text.emptyLine}
                  // An empty Applications points to Matches, where jobs are applied to.
                  action={
                    <Button asChild variant="outline">
                      <a
                        href={MATCHES_TAB.path}
                        onClick={(event) => followLink(event, MATCHES_TAB.path)}
                      >
                        {text.toMatches}
                      </a>
                    </Button>
                  }
                />
              </div>
            )}
            {/* #869: the older ones, read by themselves: said quietly, and why if they stop. */}
            <p role="status" className="m-0 text-sm text-muted-foreground empty:hidden">
              {apps.loadingRest ? text.loadingRest : ''}
            </p>
            {apps.restFailed && (
              <LoadFailed
                key={apps.errorUpdateCount}
                error={apps.error}
                message={text.restFailed}
                retry={text.retry}
                onRetry={apps.retryRest}
                retrying={apps.isFetching}
              />
            )}
          </div>
        )}
      </QueryRegion>
      {/* #850: what just changed, with Undo, and what went wrong: at the screen's end while the
          list goes on past it, so it is seen from whichever card was pressed. On a phone that is
          above the menu's bar (#853). */}
      <div
        ref={bar}
        className="sticky bottom-[calc(0.75rem+var(--menu-bar-height,0px))] z-10 grid gap-2"
      >
        <div className={failure ? cn(BAR_CLASS, 'border-line bg-paper') : 'contents'}>
          {/* Always there, so a failure is read out when it comes; a new one is a new alert. */}
          <p
            key={failure?.count ?? 0}
            id="applications-failure"
            role="alert"
            className={
              failure
                ? 'm-0 min-w-0 flex-1 text-sm font-[650] text-danger-ink [overflow-wrap:anywhere]'
                : 'sr-only'
            }
          >
            {failure?.words ?? ''}
          </p>
          {failure && (
            <Dismiss
              onPress={() => {
                setFailure(null);
                heading.current?.focus({ preventScroll: true });
              }}
            />
          )}
        </div>
        {change && (
          <div className={cn(BAR_CLASS, 'border-green-line bg-green-soft')}>
            {/* Seen here; read out by the status line above. */}
            <p className="m-0 min-w-0 flex-1 text-sm font-[650] text-ink [overflow-wrap:anywhere]">
              {stageWords(change.job)}
            </p>
            <Button
              variant="outline"
              aria-label={fill(page.stage.undoFor, named(change.job))}
              pending={undoing !== null}
              pendingLabel={page.stage.undoing}
              onClick={() => void undo(change)}
            >
              {page.stage.undo}
            </Button>
            <Dismiss onPress={() => endChange(change.job)} />
          </div>
        )}
      </div>
      {/* #121: the job in a sheet over the cards, as in Matches. Applied already: its header
          says when, in place of applying; the stage is set in its card. */}
      <JobSheet open={open !== null} onClose={closeSaved} onCloseAutoFocus={focusAfterClose}>
        {shown && (
          <JobPreview
            key={shown.jobId}
            summary={shown}
            onClose={closeSaved}
            back={copy.jobsPage.preview.backApplications}
            apply={<AppliedOn job={shown} />}
            match={<ResumeMatch job={shown} />}
            footer={<RunsLeft job={shown} />}
            actions={
              <>
                <FollowUpSection
                  arrive={openedAt === 'follow-up'}
                  {...ownProps(shown, 'followUp')}
                />
                {notes && <NoteSection {...ownProps(shown, 'note')} />}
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

/** #850: a stage saved here, and the one before it, for Undo. */
interface StageChange {
  job: JobSummary;
  from: AppliedStage;
}

const BAR_CLASS =
  'flex items-center gap-x-3 gap-y-2 rounded-[18px] border px-4 py-2.5 shadow-panel';

/** Closes a line of the bar. */
function Dismiss({ onPress }: { onPress: () => void }) {
  return (
    <Button variant="outline" size="icon" aria-label={page.stage.dismiss} onClick={onPress}>
      <span aria-hidden="true">×</span>
    </Button>
  );
}

/** #121: an open job's header in Applications: when it was applied (nothing if not known). */
function AppliedOn({ job }: { job: JobSummary }) {
  const day = dayHere(job.appliedAt);
  if (!day) return null;
  return (
    <p className="m-0 text-sm font-[650] text-ink-soft">{fill(text.appliedOn, { date: day })}</p>
  );
}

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

/** What of an application is the person's own to write (#555, #1021). */
type Own = 'followUp' | 'note';
const ownKey = (jobId: string, what: Own) => `${jobId} ${what}`;

/**
 * #555, #1021: a row with its follow-up and its note as saved here, unless the row's own is newer
 * (each by its `savedAt`, the server's time) or it was applied to again since (undoing an apply
 * forgets both).
 */
export function newestOwn(row: JobSummary, saved: JobSummary | undefined): JobSummary {
  if (!saved || saved.appliedAt !== row.appliedAt) return row;
  const newer = (what: Own) => (saved[what]?.savedAt ?? '') > (row[what]?.savedAt ?? '');
  if (!newer('followUp') && !newer('note')) return row;
  return {
    ...row,
    ...(newer('followUp') ? { followUp: saved.followUp } : {}),
    ...(newer('note') ? { note: saved.note } : {}),
  } as JobSummary;
}

/** #1219: the stages each dashboard number counts. */
const STAGE_FILTERS = {
  awaiting: ['applied'],
  interviewing: ['interviewing'],
  offer: ['offer'],
  closed: ['rejected', 'withdrawn'],
} as const satisfies Record<string, readonly string[]>;

type Stage = keyof typeof STAGE_FILTERS;

function inStage(row: JobSummary, stage: Stage): boolean {
  return (STAGE_FILTERS[stage] as readonly string[]).includes(row.status ?? '');
}

/** #1219: All, then one tab per stage: links (`?stage=`), so Back and the dashboard reach each. */
function StageTabs({ rows, stage }: { rows: readonly JobSummary[]; stage: Stage | undefined }) {
  const stats = copy.dashboard.overview.stats;
  // On a phone the row scrolls sideways: the chosen tab is brought into view.
  const nav = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again when the chosen tab changes.
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const box = nav.current;
    if (current && box)
      box.scrollLeft = current.offsetLeft - (box.clientWidth - current.offsetWidth) / 2;
  }, [stage]);
  const tabs: { key: Stage | undefined; label: string; count: number }[] = [
    { key: undefined, label: copy.applicationsPage.allTab, count: rows.length },
    ...(Object.keys(STAGE_FILTERS) as Stage[]).map((key) => ({
      key,
      label: stats[key],
      count: rows.filter((row) => inStage(row, key)).length,
    })),
  ];
  return (
    <nav
      ref={nav}
      aria-label={copy.applicationsPage.stagesLabel}
      className="-mx-1 overflow-x-auto px-1"
    >
      <ul className="m-0 flex w-max list-none gap-1 rounded-full border border-line-soft bg-surface p-1 shadow-panel">
        {tabs.map((tab) => {
          const path = tab.key
            ? `${APPLICATIONS_TAB.path}?stage=${tab.key}`
            : APPLICATIONS_TAB.path;
          const current = tab.key === stage;
          return (
            <li key={tab.label}>
              <a
                href={path}
                onClick={(event) => followLink(event, path)}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-[650] whitespace-nowrap no-underline',
                  current
                    ? 'bg-ink text-paper'
                    : 'text-ink-soft hover:bg-paper-deep hover:text-ink',
                )}
              >
                {tab.label}
                <span
                  className={cn(
                    'rounded-full px-1.5 text-xs tabular-nums',
                    current ? 'bg-paper/20' : 'bg-paper-deep',
                  )}
                >
                  {tab.count}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function stageAsked(search: string): keyof typeof STAGE_FILTERS | undefined {
  const asked = new URLSearchParams(search).get('stage');
  // Its own keys only: `in` would also take Object's (`?stage=toString`).
  return asked && Object.hasOwn(STAGE_FILTERS, asked)
    ? (asked as keyof typeof STAGE_FILTERS)
    : undefined;
}
