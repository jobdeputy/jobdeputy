import { type HeldEmployer, heldEmployersOf, LIST_RUNS_READ } from '@jobdeputy/shared/bridges';
import { type CrawlWork, isCrawling, isReading, workDeadline } from '@jobdeputy/shared/crawl-work';
import { githubListFromUrl } from '@jobdeputy/shared/lists';

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { type ApiClient, ApiError, isFinal, useApi } from './index.ts';

// #122: the "still at work" rule, shared with the MCP server's overview.
export {
  isCrawling,
  isReading,
  LIST_STALLED_MS,
  SCORING_START_MS,
  STALLED_MS,
  workDeadline,
} from '@jobdeputy/shared/crawl-work';

/**
 * A crawl as the API shows it (apps/api/src/crawls.ts `crawlView`, the parts the screens use): the
 * link is `queued`, then `running`, then `succeeded` or `failed` (with the reason in the person's
 * words). After it succeeds, the AI scores its jobs (`relevance`, when the crawl uses AI), and the
 * jobs shown can change until that is `done`.
 */
export interface Crawl {
  crawlId: string;
  url: string;
  /**
   * #50: `list` for a list of roles (a GitHub repository): its best companies are crawled.
   * #385: `paste` for a job the person brought (in the run history as a brought job; Find
   * jobs' box follows it by its ID).
   */
  kind?: 'list' | 'paste';
  /** #385: the brought job's ID (`kind: paste`). */
  paste?: { jobId: string };
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  /** The AI that scores its jobs: `platform`, a provider (the person's own key), or `none`. */
  aiSource?: string;
  error?: { code: string; message: string };
  stats?: {
    jobsFound: number;
    jobsRelevant?: number;
    /** #50: a list run's company crawls that succeeded and failed. */
    companies?: { succeeded: number; failed: number };
  };
  /**
   * How the page was read, once the crawl succeeded: `no_readable_jobs` when nothing on it was in
   * a form the deputy reads (no job board, no schema.org data), so its 0 jobs say nothing about
   * the page.
   */
  extraction?: { outcome: 'read' | 'no_readable_jobs' };
  /**
   * #374: answered from JobDeputy's catalog with no request to the site. `held`: the board
   * cannot be read now, so these are the jobs the catalog last saw there (on `readAt`).
   */
  catalog?: { held?: true; readAt?: string };
  /** #50: a list run, once its list is read: the companies chosen and how far it is. */
  list?: CrawlList;
  relevance?: { status: 'running' | 'done' | 'failed'; error?: { code: string; message: string } };
  createdAt: string;
  /** When it last moved on (a list run: a company queued, started, or ended). */
  updatedAt?: string;
  startedAt?: string;
  finishedAt?: string;
}

/** #50: what a list run chose, and how far its company crawls are. */
export interface CrawlList {
  /** The companies chosen, best first (at most 20). */
  companies: { name: string; url: string }[];
  /** Companies with matching roles on sites the deputy can't read yet. */
  skipped: number;
  /** #580: the first few of those the person can search on the company's own site. */
  held?: HeldEmployer[];
  /** Chosen companies whose board was already being read. */
  busy: number;
  /** Company crawls not started yet, at work now, and ended. */
  waiting: number;
  running: number;
  ended: number;
  crawlIds: string[];
}

/** How often a crawl at work is asked about again. */
export const CRAWL_CHECK_EVERY_MS = 3000;

type Followed = CrawlWork;

/** At work too long without moving on: shown as stalled, not as done. */
export function isStalled(crawl: Followed, now = Date.now()): boolean {
  const deadline = workDeadline(crawl);
  return (
    deadline !== null &&
    !(now < deadline) &&
    (isReading(crawl) || crawl.relevance?.status === 'running')
  );
}

/** How long a search's outcome shows under Find jobs' box; then it is in Earlier searches only. */
export const NEWS_MS = 60 * 60 * 1000;

/** #851: at work, or ended (or stalled) within the last hour; an unreadable date counts as recent. */
export function isNews(crawl: Crawl, now = Date.now()): boolean {
  const last = [crawl.createdAt, crawl.updatedAt, crawl.finishedAt]
    .flatMap((at) => (at === undefined ? [] : [Date.parse(at)]))
    .concat(workDeadline(crawl) ?? []);
  return isCrawling(crawl, now) || !(Math.max(...last) + NEWS_MS < now);
}

/**
 * Which stage a crawl at work is at, for the deputy's step line. #50: a list run reads its list,
 * then its companies.
 */
export function crawlStage(
  crawl: Pick<Crawl, 'status' | 'kind' | 'list'>,
): 'waiting' | 'reading' | 'readingList' | 'companies' | 'scoring' {
  if (crawl.status === 'queued') return 'waiting';
  if (crawl.status === 'running') {
    if (crawl.kind !== 'list') return 'reading';
    return crawl.list ? 'companies' : 'readingList';
  }
  return 'scoring';
}

/** What a crawl reads, as people say it: a site ("boards.greenhouse.io"), or a list ("owner/repo"). */
export function crawlName(crawl: Pick<Crawl, 'url'> & Partial<Pick<Crawl, 'kind'>>): string {
  try {
    const url = new URL(crawl.url);
    const list = crawl.kind === 'list' ? githubListFromUrl(url) : undefined;
    return list ? `${list.owner}/${list.repo}` : url.hostname.replace(/^www\./, '');
  } catch {
    return crawl.url;
  }
}

/**
 * #50: while a list run is at work (its companies read, then its scoring), a key that changes as
 * each company ends, so Matches is read again in place (MatchesList's `progress`). Undefined before the first company ends, and once the run's work is over (its
 * end changes the list's version, which reads it again from the start).
 */
export function listProgressKey(crawl: Crawl | null): string | undefined {
  if (crawl?.kind !== 'list' || !crawl.list || crawl.list.ended === 0 || !isCrawling(crawl)) {
    return undefined;
  }
  return `${crawl.crawlId}:${crawl.list.ended}`;
}

/**
 * #50: a list run's companies being read: how many are read, of those it will read (the chosen
 * ones, less any passed over because their board was busy or can't be read).
 */
export function listProgress(list: CrawlList): { done: number; total: number } {
  return { done: list.ended, total: list.crawlIds.length + list.waiting };
}

/**
 * When to ask about the latest crawl again: while the deputy is at work on it, unless asking again
 * can't help (signed out, account closed). False: not again.
 */
export function nextCrawlCheck(
  { data, error }: { data: Crawl | null | undefined; error: unknown },
  every: number,
): number | false {
  if (isFinal(error)) return false;
  return data && isCrawling(data) ? every : false;
}

export function latestCrawlQuery(api: ApiClient) {
  return {
    queryKey: ['crawls', 'latest'],
    queryFn: async () =>
      (await api.request<{ crawls: Crawl[] }>('GET', '/me/crawls?limit=1')).crawls[0] ?? null,
  };
}

/**
 * The person's newest crawl (null before their first), asked about again every 3 s while the deputy
 * is at work on it, and on coming back to the tab, so a crawl started earlier (another tab, before
 * a reload) is followed too. A failed read keeps the last answer on screen and is asked again on
 * the next beat; a first read that fails is shown, with a way to try again.
 */
export function useLatestCrawl(checkEvery = CRAWL_CHECK_EVERY_MS) {
  const api = useApi();
  return useQuery({
    ...latestCrawlQuery(api),
    refetchInterval: ({ state }) => nextCrawlCheck(state, checkEvery),
    // Back from another tab (where a link may have been sent), it is read again.
    refetchOnWindowFocus: true,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/**
 * #580: the companies the person's latest list run skipped because their site can't be read yet, to
 * search there themselves. Read for the list's `version`, as Matches is (`useMatches`), and again
 * once a newer list is read (`listRun`, its run's ID): that run may still fail, which changes no
 * version, and its companies count all the same.
 */
export function useHeldEmployers(version: string | undefined, listRun: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: ['crawls', 'held', version ?? '', listRun ?? ''],
    queryFn: async () =>
      heldEmployersOf(
        (
          await api.request<{ crawls: Crawl[] }>(
            'GET',
            `/me/crawls?limit=${LIST_RUNS_READ}&held=true`,
          )
        ).crawls,
      ),
    enabled: version !== undefined,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/**
 * Starts a crawl of `url` (the API checks the address and the limits); resolves with it queued.
 * `withoutAi`: rank by keywords only (`aiSource: none`), when the person's AI can't be used now.
 */
export function startCrawl(
  api: ApiClient,
  url: string,
  { withoutAi = false }: { withoutAi?: boolean } = {},
): Promise<Crawl> {
  return api.request<Crawl>('POST', '/me/crawls', {
    url,
    ...(withoutAi ? { aiSource: 'none' } : {}),
  });
}

/** #385: a job the person brings, as they typed it (the API checks it, `bringJobInput`). */
export interface BroughtJob {
  title: string;
  companyName: string;
  description: string;
  location?: string;
  link?: string;
}

/** #385: brings a job; resolves with the crawl that saves it (`kind: paste`), queued. */
export function bringJob(api: ApiClient, job: BroughtJob): Promise<Crawl> {
  return api.request<Crawl>('POST', '/me/jobs', job);
}

/**
 * #385: one crawl, followed by its ID every `every` ms until its job is saved and scored, or it
 * failed (a
 * brought job's run, in Find jobs' box). Null: nothing to follow.
 */
export function useCrawl(crawlId: string | null, every = CRAWL_CHECK_EVERY_MS) {
  const api = useApi();
  return useQuery({
    queryKey: ['crawls', 'one', crawlId],
    queryFn: () => api.request<Crawl>('GET', `/me/crawls/${encodeURIComponent(crawlId ?? '')}`),
    enabled: crawlId !== null,
    // Until its job is saved and scored (or it failed): the score lands after `succeeded`.
    refetchInterval: ({ state }) =>
      isFinal(state.error) ||
      state.data?.status === 'failed' ||
      // Done and scored, or stalled (no longer at work while still queued or reading).
      (state.data !== undefined && !isCrawling(state.data))
        ? false
        : every,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/** How many runs a page of the run history holds (#52). */
export const RUNS_PAGE = 20;

/** How often the run history is read again while one of its runs is at work. */
export const RUNS_CHECK_EVERY_MS = 15_000;

export const runsKey = ['crawls', 'runs'] as const;

type RunsPage = { crawls: Crawl[]; nextCursor?: string };

/**
 * The person's runs (#52, Search's history): the links they gave, newest first, a page at a time.
 * Only top-level runs: a list run's company crawls are part of it (the API leaves them out).
 * `following`: the run the tab already follows (its row mirrors it). See `nextRunsCheck`.
 */
export function useRuns(following: string | undefined, checkEvery = RUNS_CHECK_EVERY_MS) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: runsKey,
    queryFn: ({ pageParam }) =>
      api.request<RunsPage>(
        'GET',
        `/me/crawls?limit=${RUNS_PAGE}${pageParam ? `&cursor=${pageParam}` : ''}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: ({ state }) =>
      isFinal(state.error) ? false : nextRunsCheck(state.data?.pages, following, checkEvery),
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
    select: (data) => data.pages.flatMap((page) => page.crawls),
  });
}

/**
 * When to read the loaded runs again: every `every` ms while a run in them is at work, other
 * than the one the tab follows (an older run still scoring after a new link was given), so its
 * row moves on; else not again.
 */
export function nextRunsCheck(
  pages: RunsPage[] | undefined,
  following: string | undefined,
  every: number,
  now = Date.now(),
): number | false {
  const atWork = pages?.some((page) =>
    page.crawls.some((crawl) => crawl.crawlId !== following && isCrawling(crawl, now)),
  );
  return atWork ? every : false;
}

/**
 * What a run looks like now, in one word: at work (waiting its turn, reading, scoring), stalled,
 * failed, or done: the history's status column.
 */
export type RunState = 'waiting' | 'reading' | 'scoring' | 'stalled' | 'failed' | 'done';

export function runState(crawl: Crawl, now = Date.now()): RunState {
  if (crawl.status === 'failed') return 'failed';
  if (isStalled(crawl, now)) return 'stalled';
  if (isCrawling(crawl, now)) {
    const stage = crawlStage(crawl);
    return stage === 'waiting' || stage === 'scoring' ? stage : 'reading';
  }
  return 'done';
}
