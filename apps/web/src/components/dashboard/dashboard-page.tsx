import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { briefing } from '@/components/dashboard/briefing.ts';
import { Dashboard, type Notice, weekLine } from '@/components/dashboard/dashboard.tsx';
import { OpenJobsCard } from '@/components/dashboard/open-jobs-card.tsx';
import { TodoItem } from '@/components/dashboard/todo-item.tsx';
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
} from '@/components/dashboard/todo-items.ts';
import { nextThing } from '@/components/jobs/application-next.ts';
import { nextCoolingEnd, useRedrawAt } from '@/components/jobs/cooldown.ts';
import { type Fact, factOf, whereFacts } from '@/components/jobs/fact-line.tsx';
import { KeepNote, useKeepJob } from '@/components/jobs/first-jobs.tsx';
import { FitLabel } from '@/components/jobs/fit-label.tsx';
import { dayHere, pickedDay, postedDay } from '@/components/jobs/job-text.ts';
import { useListVersion, useRenderAtDeadline } from '@/components/jobs/latest-crawl.ts';
import {
  APPLICATIONS_TAB,
  FOLLOW_UP_HASH,
  jobPath,
  MATCHES_TAB,
  SEARCH_TAB,
} from '@/components/jobs/tabs.ts';
import { RunWatcher } from '@/components/jobs/tailor-section.tsx';
import { useDetails } from '@/components/profile/profile-details.ts';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill, plural } from '@/copy/index.ts';
import { useSearchPreferences } from '@/lib/api/answers.ts';
import { crawlName, crawlStage, isCrawling, isStalled, useLatestCrawl } from '@/lib/api/crawls.ts';
import { draftedByName } from '@/lib/api/drafts.ts';
import { useFirstJobs } from '@/lib/api/first-jobs.ts';
import {
  companyName,
  fitOf,
  type JobSummary,
  useAllApplications,
  useAsideJobs,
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
import { usePutAside } from '@/lib/put-aside.ts';
import { followLink, navigate } from '@/lib/router.ts';

const text = copy.dashboard;
/** #1241: how many optional profile details the To-do shows (all required ones show). */
const PROFILE_OPTIONAL_SHOWN = 2;

/**
 * #855, #1219: the dashboard, where the app opens (HOME_PAGE): a welcome and this week, the numbers,
 * the To-do (what needs the person now, and what waits), what's new, new jobs that fit and the
 * latest changes (components/dashboard/dashboard.tsx), each item with one button that opens the place its
 * next step is taken. From what Jobs for you and Applications already read, by the rules in
 * todo-items.ts: nothing is stored, nothing here applies for anyone or tailors a résumé.
 * Last, how many open jobs the saved search finds (#1025), when the API says.
 * Each part shows as its own read ends, and one that fails says so in its place.
 */
export function DashboardPage({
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
  // #1241: what the profile still misses: forms and the search need the required ones, so they
  // come first; then a few that help. Each opens the form that fills it in.
  const missing = (useDetails() ?? [])
    .filter((each) => !each.done)
    .sort((a, b) => Number(b.required) - Number(a.required));
  const profileShown = [
    ...missing.filter((each) => each.required),
    ...missing.filter((each) => !each.required).slice(0, PROFILE_OPTIONAL_SHOWN),
  ];
  // The walk's fix: one row for them all, so the extra line saying how many more is not needed.
  const profileMore = 0;
  const neededCount = missing.filter((each) => each.required).length;

  const appsFailed = apps.isError && !apps.data;
  const matchesFailed = matches.isError && !matches.data;
  const appsRead = appsFailed || (apps.data !== undefined && !apps.loadingRest);
  // Open jobs fill the room the kept ones leave, once it is known which ones the person has.
  const room = Math.max(0, MOST_SHOWN - fresh.length);
  // #1025: read with no room for them too, for the counts it brings; the lists never wait for those.
  const listsRead = matches.data !== undefined && reviewRead && appsRead;
  const open = useOpenJobs(listsRead, listsRead && room > 0, [
    ...(matches.data?.jobs ?? []),
    ...applications,
  ]);
  const openShown = open.jobs.slice(0, room);
  const read =
    appsRead && reviewRead && (matchesFailed || (matches.data !== undefined && open.settled));

  // Matches read since the newest search ended: a job still listed here wasn't brought by it.
  const keeping = useKeepJob(crawl, matches.isSuccess && !matches.isFetching);
  // The search of a job being kept is said beside that job, any other under Waiting.
  const search = crawl && isCrawling(crawl) && !isStalled(crawl) && !keeping.mine ? crawl : null;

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

  const nothing = read && say.length === 0 && !failed;
  const week = weekLine(applications);
  const notices = yourNotices({
    found: fresh.length + openShown.length,
    review,
    applications,
    waiting,
  });

  return (
    <Dashboard
      root={root}
      name={firstName(profile)}
      profileGap={(() => {
        const gap = missing.find((each) => each.required) ?? missing[0];
        return gap ? copy.profilePage.overview.details[gap.key].short : undefined;
      })()}
      status={
        !read ? (
          <p className="m-0">{text.checking}</p>
        ) : (
          <>
            {nothing && profileShown.length > 0 ? (
              <p className="m-0">{plural(text.profile.status, neededCount || missing.length)}</p>
            ) : nothing ? (
              <p className="m-0">{text.nothing}</p>
            ) : (
              week && <p className="m-0">{week}</p>
            )}
            {failed && <p className="m-0">{text.partly}</p>}
          </>
        )
      }
      statusAfter={
        nothing && (
          <Button asChild className="mt-2 min-h-11">
            <a href={SEARCH_TAB.path} onClick={(event) => followLink(event, SEARCH_TAB.path)}>
              {text.toSearch}
            </a>
          </Button>
        )
      }
      notices={notices}
      applications={applications}
      showNumbers={appsRead && !appsFailed && applications.length > 0}
      today={{
        count: due.length + review.length + apply.length + (profileShown.length > 0 ? 1 : 0),
        rows: due.length + review.length + apply.length + profileShown.length > 0 && (
          <Items>
            {profileShown.length > 0 && (
              <TodoItem
                key="profile"
                title={text.profile.title}
                company={text.profile.where}
                facts={[
                  ...(neededCount > 0
                    ? factOf('need', plural(text.profile.needed, neededCount))
                    : factOf('why', plural(text.profile.helps, missing.length))),
                  ...(neededCount > 0
                    ? factOf(
                        'why',
                        fill(text.profile.missing, {
                          names: missing
                            .filter((each) => each.required)
                            .map((each) => copy.profilePage.overview.details[each.key].short)
                            .join(', '),
                        }),
                      )
                    : []),
                ]}
                action={text.profile.finish}
                main={isFirst()}
                onAct={() => navigate(`/profile#${(missing[0] ?? profileShown[0])?.target ?? ''}`)}
              />
            )}
            {due.slice(0, MOST_SHOWN).map((job) => (
              <TodoItem
                key={job.jobId}
                title={job.title}
                company={companyName(job)}
                facts={applied(job)}
                action={copy.applicationsPage.list.next.due}
                main={isFirst()}
                onAct={() => openApplication(job, FOLLOW_UP_HASH)}
              />
            ))}
            {[...review, ...apply].map((item) => (
              <TodoItem
                key={item.job.jobId}
                title={item.job.title}
                company={companyName(item.job)}
                {...toAct(item)}
                main={isFirst()}
                onAct={() => openJob(item.job)}
              />
            ))}
          </Items>
        ),
        after: (profileMore > 0 ||
          reviewFailed ||
          inAll !== undefined ||
          due.length > MOST_SHOWN) && (
          <>
            {profileMore > 0 && (
              <More
                shown={fill(text.profile.more, { count: String(profileMore) })}
                path="/profile"
                label={text.profile.open}
              />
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
          </>
        ),
      }}
      upcoming={{
        count: waiting.length,
        rows: waiting.length > 0 && (
          <Items>
            {waiting.slice(0, MOST_SHOWN).map((job) => {
              const next = nextThing(job);
              const planned = next?.kind === 'planned';
              return (
                <TodoItem
                  key={job.jobId}
                  title={job.title}
                  company={companyName(job)}
                  facts={planned ? applied(job) : factOf('next', next?.words)}
                  action={planned ? next.words : text.waiting.open}
                  // Nothing waits for the person here, so it is never the filled one.
                  main={false}
                  onAct={() => openApplication(job, planned ? FOLLOW_UP_HASH : '')}
                />
              );
            })}
          </Items>
        ),
        after: waiting.length > 0 && waiting.length > 0 && (
          <More
            shown={
              waiting.length > MOST_SHOWN
                ? fill(text.shown, counts(MOST_SHOWN, waiting.length))
                : null
            }
            path={APPLICATIONS_TAB.path}
            label={text.waiting.seeAll}
          />
        ),
      }}
      todoFoot={
        (search || atWork.length > 0 || appsFailed || apps.restFailed) && (
          <>
            {(search || atWork.length > 0) && (
              <div className="mt-3 grid gap-2 text-sm text-ink-soft [overflow-wrap:anywhere]">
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
          </>
        )
      }
      found={
        fresh.length + openShown.length > 0 || matchesFailed || open.failed
          ? {
              count: fresh.length + openShown.length,
              rows: (
                <>
                  {matchesFailed && (
                    <Failed
                      query={matches}
                      message={text.found.jobsFailed}
                      onRetry={matches.refetch}
                    />
                  )}
                  {fresh.length + openShown.length > 0 && (
                    <Items>
                      {fresh.slice(0, MOST_SHOWN).map((job) => (
                        <TodoItem
                          key={job.jobId}
                          title={job.title}
                          company={companyName(job)}
                          facts={[...whereFacts(job), ...posted(job), ...picked(job)]}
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
                        <TodoItem
                          key={job.jobUrl}
                          title={job.title}
                          company={job.companyName}
                          href={job.jobUrl}
                          facts={[
                            ...whereFacts({
                              locations: job.locations.map((place) => ({ text: place })),
                              ...(job.workplace ? { workplace: job.workplace } : {}),
                            }),
                            ...posted(job),
                          ]}
                          marks={isFresh(job) && <Fresh />}
                          credit={job.credit}
                          action={firstText.add}
                          opens={false}
                          main={isFirst()}
                          pending={keeping.sending === job.jobUrl}
                          pendingLabel={firstText.adding}
                          blocked={
                            keeping.working ||
                            (keeping.sending !== null && keeping.sending !== job.jobUrl)
                          }
                          note={<KeepNote keeping={keeping} job={job} />}
                          onAct={() => void keeping.keep(job)}
                        />
                      ))}
                    </Items>
                  )}
                </>
              ),
              after: (
                <>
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
                </>
              ),
            }
          : null
      }
      after={
        <>
          {jobs.watching.map((companyKey) => (
            <RunWatcher key={companyKey} companyKey={companyKey} onDone={jobs.unwatch} />
          ))}
          {/* Last: the dashboard is first about what needs the person. */}
          <OpenJobsCard counts={open.counts} />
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
        </>
      }
    />
  );
}

/**
 * #1215: what the person should know, from their own data only: new jobs that fit, résumés ready
 * to review, offers, and applications with no reply for 3 weeks. JobDeputy's own notices (to
 * everyone) join these once they are stored.
 */
function yourNotices({
  found,
  review,
  applications,
  waiting,
}: {
  found: number;
  review: StandingJob[];
  applications: readonly JobSummary[];
  waiting: readonly JobSummary[];
}): Notice[] {
  const words = copy.dashboard.overview.notices;
  const short = (at: string | undefined) => dayHere(at) ?? '';
  const stalled = waiting.filter(
    (job) =>
      job.status === 'applied' &&
      job.appliedAt !== undefined &&
      Date.now() - Date.parse(job.appliedAt) > STALLED_MS,
  );
  return [
    ...(found > 0
      ? [
          {
            key: 'matches',
            from: 'you' as const,
            words: plural(words.matches, found),
            when: '',
            onOpen: () => navigate(MATCHES_TAB.path),
          },
        ]
      : []),
    ...review.map((item) => ({
      key: `resume-${item.job.jobId}`,
      from: 'you' as const,
      words: fill(words.resume, { company: companyName(item.job) }),
      when: '',
      onOpen: () => openJob(item.job),
    })),
    ...applications
      .filter((job) => job.status === 'offer')
      .map((job) => ({
        key: `offer-${job.jobId}`,
        from: 'you' as const,
        words: fill(words.offer, { company: companyName(job) }),
        when: short(job.stageAt),
        onOpen: () => openApplication(job, ''),
      })),
    ...(stalled.length > 0
      ? [
          {
            key: 'stalled',
            from: 'you' as const,
            words: plural(words.stalled, stalled.length),
            when: '',
            onOpen: () => navigate(`${APPLICATIONS_TAB.path}?stage=awaiting`),
          },
        ]
      : []),
  ];
}

/** No reply for this long: said in What's new. */
const STALLED_MS = 21 * 24 * 60 * 60 * 1000;

const firstText = copy.matchesPage.firstJobs;

function Items({ children }: { children: ReactNode }) {
  return <ul className="m-0 mt-2 grid list-none gap-0 p-0">{children}</ul>;
}

/** Under a list: how much of it shows, when not all, and the page with the rest. */
function More({ shown, path, label }: { shown: string | null; path: string; label: string }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2 text-sm">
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
    <div className="mt-3">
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

function Fresh() {
  return (
    <span className="rounded-full bg-green-soft px-2 py-0.5 text-xs font-bold whitespace-nowrap text-ink">
      {text.found.fresh}
    </span>
  );
}

/** What the person asks to be called, else their first name. */
export function firstName({ preferredName, firstName }: Profile): string | undefined {
  return [preferredName, firstName].find(
    (name): name is string => typeof name === 'string' && name.trim() !== '',
  );
}

const counts = (shown: number, count: number) => ({ shown: String(shown), count: String(count) });

function applied(job: JobSummary): Fact[] {
  const day = dayHere(job.appliedAt);
  return factOf('applied', day && fill(text.review.due, { date: day }));
}

function posted(job: { postedAt?: string }): Fact[] {
  const day = postedDay(job);
  return factOf('posted', day && fill(firstText.posted, { date: day }));
}

function picked(job: JobSummary): Fact[] {
  const day = pickedDay(job);
  return factOf('picked', day && fill(copy.matchesPage.list.dailyPick, { date: day }));
}

/** What a job in For you to review is, and its button. */
function toAct({ stage, draftedBy }: StandingJob): { facts: Fact[]; action: string } {
  const words = text.review;
  if (stage === 'review')
    return { facts: factOf('ready', words.resume), action: words.reviewResume };
  if (stage === 'draft' || stage === 'draft-read') {
    const name = draftedByName(draftedBy, copy.matchesPage.draft.someoneStart);
    return { facts: factOf('ready', fill(words.draft, { name })), action: words.reviewDraft };
  }
  return { facts: factOf('ready', words.ready), action: words.apply };
}

/** "Add a phone number" → "phone number": a missing detail's name, in a list. */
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

/**
 * The open jobs that fit (`useFirstJobs`) the person doesn't have, when `wanted`; `settled` once
 * that is known. `reading` alone reads them for `counts` (#1025), which are never waited for.
 */
function useOpenJobs(reading: boolean, wanted: boolean, known: JobSummary[]) {
  const roles = useRoles();
  const search = useSearchPreferences();
  const first = useFirstJobs(reading);
  // #1037: nor one the person put aside: none is offered before it is known which those are.
  const canPutAside = usePutAside();
  const aside = useAsideJobs(canPutAside && wanted);
  // Not read without job titles, nor when what it goes by didn't load: nothing to wait for.
  const noTitles = roles.data?.length === 0;
  const before = [roles, search, ...(canPutAside ? [aside] : [])].find(
    (query) => query.isError && query.data === undefined,
  );
  const failedRead = before ?? (first.isError && first.data === undefined ? first : undefined);
  const isAsideKnown = !canPutAside || aside.data !== undefined;
  return {
    // A query turned off still gives what it last read.
    jobs:
      wanted && isAsideKnown
        ? notKept(first.data?.jobs ?? [], [...known, ...(aside.data ?? [])])
        : [],
    counts: reading ? first.data?.counts : undefined,
    settled:
      !wanted || noTitles || failedRead !== undefined || (first.data !== undefined && isAsideKnown),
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
      document.getElementById('dashboard-title')?.focus();
    }
  });
  return root;
}
