import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { BriefcaseIcon, ClipboardIcon, DocumentIcon } from '@/components/icons.tsx';
import { nextThing } from '@/components/jobs/application-next.ts';
import { nextCoolingEnd, useRedrawAt } from '@/components/jobs/cooldown.ts';
import { useKeepJob } from '@/components/jobs/first-jobs.tsx';
import { FitLabel } from '@/components/jobs/fit-label.tsx';
import { dayHere, pickedDay, postedDay, whereText } from '@/components/jobs/job-text.ts';
import { useListVersion, useRenderAtDeadline } from '@/components/jobs/latest-crawl.ts';
import {
  APPLICATIONS_TAB,
  FOLLOW_UP_HASH,
  jobPath,
  MATCHES_TAB,
  SEARCH_TAB,
} from '@/components/jobs/tabs.ts';
import { RunWatcher } from '@/components/jobs/tailor-section.tsx';
import { Section } from '@/components/section.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { briefing, greeting } from '@/components/today/briefing.ts';
import { TodayItem } from '@/components/today/today-item.tsx';
import {
  companiesAtWork,
  dueApplications,
  isFresh,
  jobsToAct,
  type KnownRuns,
  MOST_SHOWN,
  newJobs,
  notKept,
  reviewTotal,
  type StandingJob,
  standing,
  waitingApplications,
  withWaiting,
} from '@/components/today/today-items.ts';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useSearchPreferences } from '@/lib/api/answers.ts';
import {
  type Crawl,
  crawlName,
  crawlStage,
  isCrawling,
  isStalled,
  useLatestCrawl,
} from '@/lib/api/crawls.ts';
import { draftedByName } from '@/lib/api/drafts.ts';
import { type FirstJob, useFirstJobs } from '@/lib/api/first-jobs.ts';
import {
  companyName,
  fitOf,
  type JobSummary,
  useAllApplications,
  useMatches,
} from '@/lib/api/jobs.ts';
import type { Profile } from '@/lib/api/profile.ts';
import { useRoles } from '@/lib/api/roles.ts';
import {
  companiesTailoring,
  type Tailorings,
  tailoringDraftsKey,
  tailoringsKey,
  useWaitingTailorings,
  type WaitingTailorings,
} from '@/lib/api/tailorings.ts';
import { followLink, navigate } from '@/lib/router.ts';

const text = copy.today;

/**
 * #855: Today, where the app opens (HOME_PAGE): the deputy's briefing (`briefing`), then what needs
 * the person, new jobs that fit, and what waits, each item with one button that opens the place its
 * next step is taken. From what Jobs for you and Applications already read, by the rules in
 * today-items.ts: nothing is stored, nothing here applies for anyone or tailors a résumé.
 * Each part shows as its own read ends, and one that fails says so in its place.
 */
export function TodayPage({
  profile,
  checkEvery,
  pageSize,
}: {
  profile: Profile;
  checkEvery?: number;
  pageSize?: number;
}) {
  const latest = useLatestCrawl(checkEvery);
  const crawl = latest.data ?? null;
  useRenderAtDeadline(crawl);
  const matches = useMatches(useListVersion(latest));
  useRedrawAt(nextCoolingEnd(matches.data?.jobs));
  const apps = useAllApplications(pageSize);
  // #889: what waits for a review, across companies. Where a job stands is not said before it is
  // read (or failed: then by what the jobs say), so no job moves from one list to another.
  const toReview = useWaitingTailorings();
  const reviewFailed = toReview.isError && !toReview.data;
  const reviewRead = reviewFailed || toReview.data !== undefined;
  const jobs = useStanding(reviewRead ? matches.data?.jobs : undefined, toReview.data);

  const applications = apps.data ?? [];
  const due = dueApplications(applications);
  const waiting = waitingApplications(applications);
  const { review, apply } = jobsToAct(jobs.standing);
  const inAll = reviewTotal(toReview.data, review);
  const fresh = newJobs(jobs.standing);
  const atWork = companiesAtWork(jobs.standing);

  const appsFailed = apps.isError && !apps.data;
  const matchesFailed = matches.isError && !matches.data;
  const appsRead = appsFailed || (apps.data !== undefined && !apps.loadingRest);
  // Open jobs fill the room the kept ones leave, once it is known which ones the person has.
  const room = Math.max(0, MOST_SHOWN - fresh.length);
  const open = useOpenJobs(matches.data !== undefined && reviewRead && appsRead && room > 0, [
    ...(matches.data?.jobs ?? []),
    ...applications,
  ]);
  const openShown = open.jobs.slice(0, room);
  const read =
    appsRead && reviewRead && (matchesFailed || (matches.data !== undefined && open.settled));

  const keeping = useKeepJob(crawl);
  const kept = keeping.asked?.crawlId === crawl?.crawlId ? keeping.asked?.job : undefined;
  // The search of a job being kept is said beside that job, any other under Waiting.
  const search = crawl && isCrawling(crawl) && !isStalled(crawl) && !kept ? crawl : null;

  const root = useKeptFocus();
  // The page's one filled button: its first item's.
  let first = true;
  const isFirst = () => {
    const was = first;
    first = false;
    return was;
  };
  const say = briefing({
    due: due.length,
    dueCompany: due[0] && companyName(due[0]),
    review: review.length,
    apply: apply.length,
    found: fresh.length + openShown.length,
    waiting: waiting.length,
    offers: waiting.some((job) => job.status === 'offer'),
  });
  const failed = appsFailed || matchesFailed || reviewFailed || apps.restFailed || open.failed;

  return (
    <div ref={root} className="grid w-full max-w-[880px] content-start gap-8">
      {jobs.watching.map((companyKey) => (
        <RunWatcher key={companyKey} companyKey={companyKey} onDone={jobs.unwatch} />
      ))}
      <Briefing name={firstName(profile)} sentences={read ? say : null} partly={failed} />

      {(due.length + review.length + apply.length > 0 || reviewFailed) && (
        <Section
          id="today-review"
          icon={<DocumentIcon className="size-[22px]" />}
          title={text.review.title}
        >
          {due.length + review.length + apply.length > 0 && (
            <Items>
              {due.slice(0, MOST_SHOWN).map((job) => (
                <TodayItem
                  key={job.jobId}
                  title={job.title}
                  company={companyName(job)}
                  facts={[applied(job)]}
                  action={copy.applicationsPage.list.next.due}
                  main={isFirst()}
                  onAct={() => openApplication(job, FOLLOW_UP_HASH)}
                />
              ))}
              {[...review, ...apply].map((item) => (
                <TodayItem
                  key={item.job.jobId}
                  title={item.job.title}
                  company={companyName(item.job)}
                  {...toAct(item)}
                  main={isFirst()}
                  onAct={() => openJob(item.job)}
                />
              ))}
            </Items>
          )}
          {reviewFailed && (
            <Failed query={toReview} message={text.review.failed} onRetry={toReview.refetch} />
          )}
          {inAll !== undefined && (
            <More
              shown={fill(text.shownReview, counts(review.length, inAll))}
              path={MATCHES_TAB.path}
              label={text.found.seeAll}
            />
          )}
          {due.length > MOST_SHOWN && (
            <More
              shown={fill(text.shownDue, counts(MOST_SHOWN, due.length))}
              path={APPLICATIONS_TAB.path}
              label={text.review.seeDue}
            />
          )}
        </Section>
      )}

      {(fresh.length + openShown.length > 0 || matchesFailed || open.failed) && (
        <Section
          id="today-found"
          icon={<BriefcaseIcon className="size-[22px]" />}
          title={text.found.title}
        >
          {matchesFailed && (
            <Failed query={matches} message={text.found.jobsFailed} onRetry={matches.refetch} />
          )}
          {fresh.length + openShown.length > 0 && (
            <Items>
              {fresh.slice(0, MOST_SHOWN).map((job) => (
                <TodayItem
                  key={job.jobId}
                  title={job.title}
                  company={companyName(job)}
                  facts={[whereText(job), posted(job), picked(job)]}
                  marks={
                    <>
                      {isFresh(job) && <Fresh />}
                      <FitLabel fit={fitOf(job)} />
                    </>
                  }
                  action={copy.matchesPage.next.start}
                  main={isFirst()}
                  onAct={() => openJob(job)}
                />
              ))}
              {openShown.map((job) => (
                <TodayItem
                  key={job.jobUrl}
                  title={job.title}
                  company={job.companyName}
                  href={job.jobUrl}
                  facts={[
                    whereText({
                      locations: job.locations.map((place) => ({ text: place })),
                      ...(job.workplace ? { workplace: job.workplace } : {}),
                    }),
                    posted(job),
                  ]}
                  marks={isFresh(job) && <Fresh />}
                  credit={job.credit}
                  action={firstText.add}
                  opens={false}
                  main={isFirst()}
                  pending={keeping.sending === job.jobUrl}
                  pendingLabel={firstText.adding}
                  blocked={
                    keeping.working || (keeping.sending !== null && keeping.sending !== job.jobUrl)
                  }
                  onAct={() => void keeping.keep(job)}
                />
              ))}
            </Items>
          )}
          <KeepWords
            kept={kept}
            crawl={crawl}
            working={keeping.working}
            problem={keeping.problem}
            // Matches read since its search ended, and it is still here: it brought no job.
            left={
              kept !== undefined &&
              matches.isSuccess &&
              !matches.isFetching &&
              openShown.some((job) => job.jobUrl === kept.jobUrl)
            }
          />
          {open.failed && (
            <Failed query={open} message={text.found.openFailed} onRetry={open.retry} />
          )}
          {!matchesFailed && (
            <More
              shown={
                fresh.length > MOST_SHOWN
                  ? fill(text.shownJobs, counts(MOST_SHOWN, fresh.length))
                  : null
              }
              path={MATCHES_TAB.path}
              label={text.found.seeAll}
            />
          )}
        </Section>
      )}

      {(waiting.length + atWork.length > 0 || search || appsFailed || apps.restFailed) && (
        <Section
          id="today-waiting"
          icon={<ClipboardIcon className="size-[22px]" />}
          title={text.waiting.title}
        >
          {(search || atWork.length > 0) && (
            <div className="mt-5 grid gap-2 text-sm text-ink-soft [overflow-wrap:anywhere]">
              {search && (
                <p className="m-0">
                  {fill(copy.jobsPage.working[crawlStage(search)], { host: crawlName(search) })}
                </p>
              )}
              {atWork.map((company) => (
                <p key={company} className="m-0">
                  {fill(text.waiting.tailoring, { company })}
                </p>
              ))}
            </div>
          )}
          {waiting.length > 0 && (
            <Items>
              {waiting.slice(0, MOST_SHOWN).map((job) => {
                const next = nextThing(job);
                const planned = next?.kind === 'planned';
                return (
                  <TodayItem
                    key={job.jobId}
                    title={job.title}
                    company={companyName(job)}
                    facts={[planned ? applied(job) : next?.words]}
                    action={planned ? next.words : text.waiting.open}
                    // Nothing waits for the person here, so it is never the filled one.
                    main={false}
                    onAct={() => openApplication(job, planned ? FOLLOW_UP_HASH : '')}
                  />
                );
              })}
            </Items>
          )}
          {appsFailed && (
            <Failed query={apps} message={text.waiting.failed} onRetry={apps.refetch} />
          )}
          {apps.restFailed && (
            <Failed
              query={apps}
              message={copy.applicationsPage.list.restFailed}
              onRetry={apps.retryRest}
            />
          )}
          {waiting.length > 0 && (
            <More
              shown={
                waiting.length > MOST_SHOWN
                  ? fill(text.shown, counts(MOST_SHOWN, waiting.length))
                  : null
              }
              path={APPLICATIONS_TAB.path}
              label={text.waiting.seeAll}
            />
          )}
        </Section>
      )}

      {/* What is still on its way, in the place it will take: after what is here already. */}
      {apps.loadingRest && (
        <p role="status" className="m-0 text-sm text-muted-foreground">
          {copy.applicationsPage.list.loadingRest}
        </p>
      )}
      <QueryRegion
        query={{
          data: undefined,
          isLoading: !read && !apps.loadingRest,
          isPending: !read,
          isFetching: !read,
          isPaused: latest.isPaused || apps.isPaused || matches.isPaused || toReview.isPaused,
          isError: false,
        }}
        skeleton={{ kind: 'rows', rows: 4 }}
        label={text.loading}
        error={null}
      >
        {() => null}
      </QueryRegion>
    </div>
  );
}

const firstText = copy.matchesPage.firstJobs;

/** The greeting and what is true now; `sentences` null while it is still being checked. */
function Briefing({
  name,
  sentences,
  partly,
}: {
  name: string | undefined;
  sentences: string[] | null;
  partly: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // As every page's title: it takes the focus when the page comes on, so the change is announced.
  useEffect(() => heading.current?.focus(), []);
  const nothing = sentences?.length === 0 && !partly;
  return (
    <div className="grid justify-items-start gap-3">
      <h1
        id="today-title"
        tabIndex={-1}
        ref={heading}
        className="m-0 font-display text-[clamp(2rem,7vw,2.75rem)] leading-[1.05] font-medium tracking-[-0.045em] text-balance outline-none [overflow-wrap:anywhere]"
      >
        {greeting(new Date().getHours(), name)}
      </h1>
      <div role="status" className="grid gap-1 text-lg leading-snug text-ink">
        {sentences === null ? (
          <p className="m-0 text-muted-foreground">{text.checking}</p>
        ) : (
          <>
            {sentences.map((sentence) => (
              <p key={sentence} className="m-0 [overflow-wrap:anywhere]">
                {sentence}
              </p>
            ))}
            {nothing && <p className="m-0">{text.nothing}</p>}
            {partly && <p className="m-0 text-base text-muted-foreground">{text.partly}</p>}
          </>
        )}
      </div>
      {nothing && (
        <Button asChild className="min-h-11">
          <a href={SEARCH_TAB.path} onClick={(event) => followLink(event, SEARCH_TAB.path)}>
            {text.toSearch}
          </a>
        </Button>
      )}
    </div>
  );
}

function Items({ children }: { children: ReactNode }) {
  return <ul className="m-0 mt-5 grid list-none gap-0 p-0">{children}</ul>;
}

/** Under a list: how much of it shows, when not all, and the page with the rest. */
function More({ shown, path, label }: { shown: string | null; path: string; label: string }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2 text-sm">
      {shown && <p className="m-0 text-muted-foreground">{shown}</p>}
      <a
        href={path}
        className="inline-flex min-h-11 items-center font-[650] text-ink underline decoration-line-strong underline-offset-4"
        onClick={(event) => followLink(event, path)}
      >
        {label}
      </a>
    </div>
  );
}

function Failed({
  query,
  message,
  onRetry,
}: {
  query: { error: unknown; isFetching: boolean };
  message: string;
  onRetry: () => unknown;
}) {
  return (
    <div className="mt-5">
      <LoadFailed
        error={query.error}
        message={message}
        retry={text.retry}
        onRetry={() => void onRetry()}
        retrying={query.isFetching}
      />
    </div>
  );
}

/** How keeping a job goes, as on Jobs for you (first-jobs.tsx). */
function KeepWords({
  kept,
  crawl,
  working,
  problem,
  left,
}: {
  kept: FirstJob | undefined;
  crawl: Crawl | null;
  working: boolean;
  problem: string | null;
  left: boolean;
}) {
  const unread =
    crawl !== null &&
    ((crawl.status === 'failed' && crawl.error?.code !== 'not_found') ||
      isStalled(crawl) ||
      crawl.extraction?.outcome === 'no_readable_jobs');
  const ended = kept && !working && left ? (unread ? firstText.failed : firstText.notKept) : null;
  return (
    <>
      <p role="status" className="m-0 mt-4 text-sm text-ink-soft empty:hidden">
        {kept && working ? fill(firstText.reading, { title: kept.title }) : null}
      </p>
      <p role="alert" className="m-0 mt-4 text-sm font-[650] text-danger-ink empty:hidden">
        {problem ?? (ended && kept ? fill(ended, { title: kept.title }) : null)}
      </p>
    </>
  );
}

function Fresh() {
  return (
    <span className="rounded-full bg-green-soft px-2 py-0.5 text-xs font-bold whitespace-nowrap text-ink">
      {text.found.fresh}
    </span>
  );
}

/** What the person asks to be called, else their first name. */
function firstName({ preferredName, firstName }: Profile): string | undefined {
  return [preferredName, firstName].find(
    (name): name is string => typeof name === 'string' && name.trim() !== '',
  );
}

const counts = (shown: number, count: number) => ({ shown: String(shown), count: String(count) });

function applied(job: JobSummary): string | null {
  const day = dayHere(job.appliedAt);
  return day && fill(text.review.due, { date: day });
}

function posted(job: { postedAt?: string }): string | null {
  const day = postedDay(job);
  return day && fill(firstText.posted, { date: day });
}

function picked(job: JobSummary): string | null {
  const day = pickedDay(job);
  return day && fill(copy.matchesPage.list.dailyPick, { date: day });
}

/** What a job in For you to review is, and its button. */
function toAct({ stage, draftedBy }: StandingJob): { facts: string[]; action: string } {
  const words = text.review;
  if (stage === 'review') return { facts: [words.resume], action: words.reviewResume };
  if (stage === 'draft' || stage === 'draft-read') {
    const name = draftedByName(draftedBy, copy.matchesPage.draft.someoneStart);
    return { facts: [fill(words.draft, { name })], action: words.reviewDraft };
  }
  return { facts: [words.ready], action: words.apply };
}

/** The job's pane, in Jobs for you: Back comes back here, its own Close goes to Jobs for you. */
function openJob(job: JobSummary) {
  navigate(jobPath(MATCHES_TAB.path, job.jobId));
}

function openApplication(job: JobSummary, at: typeof FOLLOW_UP_HASH | '') {
  navigate(`${jobPath(APPLICATIONS_TAB.path, job.jobId)}${at}`);
}

/**
 * Where each job stands (`standing`), with what the app has already read of its company's résumés
 * and what waits for a review (`withWaiting`); nothing is read for a job, but a run seen at work is
 * followed to its end, as on Jobs for you.
 */
function useStanding(jobs: JobSummary[] | undefined, waiting: WaitingTailorings | undefined) {
  const queries = useQueryClient();
  const [watching, setWatching] = useState(() => companiesTailoring(queries));
  const unwatch = useCallback(
    (companyKey: string) => setWatching((was) => was.filter((key) => key !== companyKey)),
    [],
  );
  const versions = (key: readonly unknown[]) => queries.getQueryData<Tailorings>(key)?.tailorings;
  // As the pane knows it (`useLookedAt`): its résumé was read since the app opened.
  const looked = (documentId: string) =>
    queries.getQueryData(['tailorings', 'resume', documentId]) !== undefined;
  // Once a company: all its jobs share it.
  const known = new Map<string, KnownRuns>();
  for (const { companyKey } of jobs ?? []) {
    if (known.has(companyKey)) continue;
    const read = {
      versions: versions(tailoringsKey(companyKey)),
      withDrafts: versions(tailoringDraftsKey(companyKey)),
    };
    known.set(companyKey, withWaiting(read, waiting, companyKey, jobs ?? []));
  }
  return {
    standing: (jobs ?? []).map((job) => standing(job, known.get(job.companyKey) ?? {}, looked)),
    watching,
    unwatch,
  };
}

/** The open jobs that fit (`useFirstJobs`) the person doesn't have; `settled` once that is known. */
function useOpenJobs(wanted: boolean, known: JobSummary[]) {
  const roles = useRoles();
  const search = useSearchPreferences();
  const first = useFirstJobs(wanted);
  // Not read without job titles, nor when what it goes by didn't load: nothing to wait for.
  const noTitles = roles.data?.length === 0;
  const before = [roles, search].find((query) => query.isError && query.data === undefined);
  const failedRead = before ?? (first.isError && first.data === undefined ? first : undefined);
  return {
    // A query turned off still gives what it last read.
    jobs: wanted ? notKept(first.data ?? [], known) : [],
    settled: !wanted || noTitles || failedRead !== undefined || first.data !== undefined,
    failed: wanted && !noTitles && failedRead !== undefined,
    error: failedRead?.error ?? null,
    isFetching: failedRead?.isFetching ?? false,
    retry: () => failedRead?.refetch(),
  };
}

/** The focus is never dropped: when what had it leaves the page, the page's title takes it. */
function useKeptFocus() {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const here = root.current;
    const note = (event: FocusEvent) => {
      last.current = event.target instanceof Element ? event.target : null;
    };
    here?.addEventListener('focusin', note);
    return () => here?.removeEventListener('focusin', note);
  }, []);
  useEffect(() => {
    if (last.current && !last.current.isConnected && document.activeElement === document.body) {
      last.current = null;
      document.getElementById('today-title')?.focus();
    }
  });
  return root;
}
