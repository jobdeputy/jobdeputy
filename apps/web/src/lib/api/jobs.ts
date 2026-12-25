import {
  type ApplicationNote,
  type ApplicationNoteBody,
  type CoolingDownReason,
  type FollowUp,
  type FollowUpBody,
  JOB_STAGES,
  type JobStage,
  type PutAside,
  type PutAsideReason,
} from '@jobdeputy/shared/applications';
import type { LinkedEmployer } from '@jobdeputy/shared/bridges';
import type { CatalogSalary, JobSponsorship } from '@jobdeputy/shared/catalog-job';
import type { LinkCountry } from '@jobdeputy/shared/employer-countries';
import { FIT_GOOD, FIT_STRONG } from '@jobdeputy/shared/fit';
import type { FitLines } from '@jobdeputy/shared/fit-lines';
import { workdayCompanyName } from '@jobdeputy/shared/workday-board';
import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import { type ApiClient, ApiError, useApi } from './index.ts';
import type { LeftOut } from './open-jobs.ts';

/** #52: a job's stage, as the API has them (packages/shared `JOB_STAGES`). */
export type { JobStage };

export type AppliedStage = Exclude<JobStage, 'new'>;

/** The stages Applications shows and sets (#52, locked): every one but `new`, in the API's order. */
export const APPLIED_STAGES = JOB_STAGES.filter((stage): stage is AppliedStage => stage !== 'new');

/**
 * A job as a list gives it (`GET /me/matches`; apps/api/src/jobs.ts `jobSummary`, the parts the
 * screens use). `relevance` is the AI's score (0–100) and its reasons, absent until it has scored
 * the job. `status` is its stage (#52): Matches lists `new` jobs only.
 */
export interface JobSummary {
  jobId: string;
  title: string;
  companyName?: string;
  companyKey: string;
  locations: { text: string }[];
  workplace?: string;
  employmentType?: string;
  /** #1020: its pay as posted, never converted; `basis` `ctc`: India's cost to the company. */
  salary?: CatalogSalary;
  /** #385: a job the person brought has one only when they gave its link. */
  jobUrl?: string;
  applyUrl?: string;
  /** #385: `pasted` or `agent` for a job the person brought (absent: a search found it). */
  origin?: 'catalog' | 'pasted' | 'agent';
  postedAt?: string;
  firstSeenAt: string;
  status?: JobStage;
  /** When it was marked applied, and when its stage last changed (#52: applied jobs only). */
  appliedAt?: string;
  stageAt?: string;
  /** #125: the tailored résumé and cover letter the job had when applied (absent: none then). */
  appliedResumeId?: string;
  appliedCoverLetterId?: string;
  /** #555: when to follow up, and the person's contact there (absent: never saved). */
  followUp?: FollowUp;
  /** #1021: the person's own note on the application (absent: never written). */
  note?: ApplicationNote;
  /** #1037: when the person put it aside, and why if they said (`useAsideJobs` only). */
  putAside?: PutAside;
  /** When its posting closed (only a job put aside is still listed then). */
  closedAt?: string;
  /** Whether the board shared the posting's text (read with the job itself). */
  hasDescription?: boolean;
  /** #170: `score` is capped by the ATS match once known; `cap` then holds the AI's own score. */
  relevance?: { score: number; reasons: string[]; cap?: { from: number; match: number } };
  /**
   * #52 PR E: Matches only. The company had the most applications for now (`Matches.cooldown`):
   * applying there is refused until this time.
   */
  coolingDownUntil?: string;
  /**
   * #539: why, next to `coolingDownUntil`: `held` when only another job's automatic packet still
   * out brings the company to the limit, `limit` when the applications alone reach it. Absent
   * (an older API): the limit.
   */
  coolingDownReason?: CoolingDownReason;
  /**
   * #51 PR C: the company's tailored résumé's ATS match for this job, and the base résumé's
   * (null: no keyword that counts); absent until a version has scored it.
   */
  match?: { score: number | null; base: number | null; resumeDocumentId: string };
  /**
   * #188 (Matches only): the job's newest cover letter, linked by the worker once it ended ready:
   * Matches says a letter is ready.
   */
  materials?: { coverLetterDocumentId?: string };
  /** #551: the day (`yyyy-mm-dd`) it was one of the person's daily top 3. */
  pickedOn?: string;
  /**
   * #399, #554: what the job's text says about visa sponsorship, else its employer's government
   * record (only a job the catalog holds has one); absent when nothing is known.
   */
  sponsorship?: JobSponsorship;
}

/**
 * How well a job fits (#49, agreed on the issue): from the AI's score, Strong 70+, Good 50–69,
 * Stretch 30–49 (below 30 is hidden by the server); `unscored` before the AI has scored it, or
 * when the crawl ran without AI.
 */
export type Fit = 'strong' | 'good' | 'stretch' | 'unscored';

export function fitOf(job: Pick<JobSummary, 'relevance'>): Fit {
  const score = job.relevance?.score;
  if (score === undefined) return 'unscored';
  if (score >= FIT_STRONG) return 'strong';
  if (score >= FIT_GOOD) return 'good';
  return 'stretch';
}

/**
 * One job in full (`GET /me/jobs/{jobId}`, apps/api/src/jobs.ts `jobView`): the summary, and the
 * posting's own description as plain text (rendered as text, never as markup), cut at 32,000
 * characters (`descriptionTruncated`). Absent when the board shared none.
 */
export interface Job extends JobSummary {
  /** The board's own ID for the posting (#54 PR D: Auto apply builds a Greenhouse form from it). */
  externalId?: string;
  /** #1020: what the catalog says of a job a search found (absent when it can't say). */
  level?: string;
  /** The skills the posting names: the catalog's, else (#1023) those found in its own text. */
  skills?: string[];
  /**
   * #1023: its skills and level next to what the person saved, only the lines both sides can
   * back; absent when there is none.
   */
  fitLines?: FitLines;
  description?: string;
  descriptionTruncated?: boolean;
  /**
   * #385: a brought job matched to a catalog posting: that posting as it is now (its title and
   * employer, and when it closed), or `gone` once it left the catalog.
   */
  catalogMatch?:
    | { title: string; companyName?: string; closedAt?: string }
    | { gone: true }
    | { unread: true };
}

/** #385: removes a brought job's wrong match; resolves with the job as it is now. */
export function removeCatalogMatch(api: ApiClient, jobId: string): Promise<Job> {
  return api.request<Job>('DELETE', `/me/jobs/${encodeURIComponent(jobId)}/catalog-ref`);
}

/** The job open in the preview, read when it opens (its description is long, so lists leave it out). */
export function useJob(jobId: string | null) {
  const api = useApi();
  return useQuery({
    queryKey: ['jobs', jobId],
    queryFn: () => api.request<Job>('GET', `/me/jobs/${jobId}`),
    enabled: jobId !== null,
    // A posting doesn't change while it is looked at: going back to a job doesn't read it again.
    staleTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/**
 * #1023: a skill was saved or answered: every job read before has fit lines from before it. The
 * open one (`jobId`) is read again now, the rest when they are next opened.
 */
export function skillsChanged(queries: QueryClient, jobId?: string) {
  void queries.invalidateQueries({ queryKey: ['jobs'], refetchType: 'none' });
  if (jobId) void queries.invalidateQueries({ queryKey: ['jobs', jobId] });
}

/**
 * A company's name as people say it: its own; else a Workday board's tenant (#576:
 * "workday:cadence.wd1.myworkdayjobs.com/site" → "Cadence"); else its board's slug
 * ("greenhouse:acme" → "acme").
 */
export function companyName(company: {
  companyKey: string;
  companyName?: string | undefined;
}): string {
  return (
    company.companyName ??
    workdayCompanyName(company.companyKey) ??
    company.companyKey.split(':').pop() ??
    company.companyKey
  );
}

/** `GET /me/matches` (#52): every shown, not-applied job, best first; `truncated` past 500. */
export interface Matches {
  jobs: JobSummary[];
  truncated: boolean;
  /**
   * #498 part 2: the catalog adapters on in the stage; a bridge link gated on one (Workday's
   * employer links) shows while it is off. Absent (an older API): none on.
   */
  adaptersOn?: string[];
  /**
   * #1036: how many of the person's jobs only one of their filters leaves out of `jobs` now; absent
   * when none.
   */
  leftOut?: LeftOut;
  /** #52 PR E: the cooldown rule, `limit` applications to one company in `days` rolling days. */
  cooldown?: Cooldown;
}

export interface Cooldown {
  limit: number;
  days: number;
}

/** The Matches query's key, before what it reflects (the newest ended crawl). */
export const matchesKey = ['matches'] as const;

/**
 * The jobs in Matches (#52), all at once (the table sorts them in the browser). `version` names
 * what they reflect (the newest crawl whose work ended, `useListVersion`): a new one reads them
 * again, showing the ones before meanwhile (no blank skeleton). Undefined while that isn't known
 * yet: nothing is read, so they are never read just before a crawl is seen as ended.
 */
export function useMatches(version: string | undefined) {
  const api = useApi();
  return useQuery({
    queryKey: [...matchesKey, version ?? ''],
    queryFn: () => api.request<Matches>('GET', '/me/matches'),
    enabled: version !== undefined,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/** `GET /me/employer-links` (#634): a few employers' own career sites, largest first. */
export interface EmployerLinks {
  employers: LinkedEmployer[];
  /** Where the next few start; absent: no more. */
  nextOffset?: number;
}

/**
 * #634: large employers' career sites to link to, a few at a time, for a person who searches in
 * `country` (#558: the US or GB; #559: IN); none asked for without one.
 */
export function useEmployerLinks(country: LinkCountry | undefined) {
  const api = useApi();
  return useInfiniteQuery({
    queryKey: ['employer-links', country],
    queryFn: ({ pageParam }) =>
      api.request<EmployerLinks>(
        'GET',
        `/me/employer-links?offset=${pageParam}${country && country !== 'US' ? `&country=${country}` : ''}`,
      ),
    initialPageParam: 0,
    getNextPageParam: (page: EmployerLinks) => page.nextOffset,
    enabled: country !== undefined,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/**
 * `PUT /me/jobs/{jobId}/stage` (#52): moves a job from the stage the user saw (`from`) to
 * `stage`. A job changed meanwhile (another tab or device) is refused: `conflict`.
 */
export function setStage(api: ApiClient, jobId: string, stage: JobStage, from: JobStage) {
  return api.request<JobSummary>('PUT', `/me/jobs/${jobId}/stage`, { stage, from });
}

/**
 * `PUT /me/jobs/{jobId}/sent` (#125): which tailored résumé and cover letter an applied job was
 * sent with. A key left out stays; null records none.
 */
export function setSentWith(
  api: ApiClient,
  jobId: string,
  change: { resumeDocumentId?: string | null; coverLetterDocumentId?: string | null },
) {
  return api.request<JobSummary>('PUT', `/me/jobs/${jobId}/sent`, change);
}

/**
 * `PUT /me/jobs/{jobId}/follow-up` (#555): when to follow up on an applied job, and its contact,
 * replaced whole over the one the person saw (409 `follow-up-changed` otherwise).
 */
export function saveFollowUp(api: ApiClient, jobId: string, change: FollowUpBody) {
  return api.request<JobSummary>('PUT', `/me/jobs/${jobId}/follow-up`, change);
}

/**
 * The same route (#1021): the person's note alone, replaced whole over the one they saw (409
 * `note-changed` otherwise); blank clears it.
 */
export function saveNote(api: ApiClient, jobId: string, change: ApplicationNoteBody) {
  return api.request<JobSummary>('PUT', `/me/jobs/${jobId}/follow-up`, change);
}

/**
 * #1037: puts a job aside ("Not for me"), or changes why; no `reason`: none given. On the
 * follow-up's route: what the person says of a job of theirs, for the web app alone.
 */
export function putJobAside(api: ApiClient, jobId: string, reason?: PutAsideReason) {
  return api.request<JobSummary>('PUT', `/me/jobs/${jobId}/follow-up`, {
    putAside: reason ? { reason } : {},
  });
}

/** #1037: brings a job put aside back to Jobs for you. */
export function bringJobBack(api: ApiClient, jobId: string) {
  return api.request<JobSummary>('PUT', `/me/jobs/${jobId}/follow-up`, { putAside: null });
}

/** #1037: a job can't be put aside, or brought back, any more: applied to elsewhere, or gone. */
export function asideGone(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.kind === 'not-found' || (error.kind === 'conflict' && error.code === 'already-applied'))
  );
}

/** Every job put aside, the last one first. A page may be short, or empty, with more to come. */
export async function readAsideJobs(api: ApiClient): Promise<JobSummary[]> {
  const jobs: JobSummary[] = [];
  let cursor: string | undefined;
  do {
    const page: { jobs: JobSummary[]; nextCursor?: string } = await api.request(
      'GET',
      `/me/jobs?view=put_aside&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
    jobs.push(...page.jobs);
    // The cursor it was read with is the end too, never the same page again and again.
    cursor = page.nextCursor === cursor ? undefined : page.nextCursor;
  } while (cursor);
  const at = (job: JobSummary) => job.putAside?.at ?? '';
  return jobs.sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
}

/**
 * #1037: brings a job back and reads Jobs for you again; true when it isn't in it all the same (a
 * filter, or the company's other jobs, leave it out). A read that failed says nothing about it.
 */
export async function bringBackAndLook(
  api: ApiClient,
  queries: QueryClient,
  jobId: string,
): Promise<boolean> {
  await bringJobBack(api, jobId);
  await queries.invalidateQueries({ queryKey: matchesKey });
  return queries
    .getQueryCache()
    .findAll({ queryKey: matchesKey, type: 'active' })
    .filter((query) => query.state.status === 'success' && !query.state.isInvalidated)
    .map((query) => query.state.data as Matches)
    .some((list) => !list.truncated && !list.jobs.some((job) => job.jobId === jobId));
}

/** #1037: the jobs put aside, read afresh by each part that opens with them (`wanted`). */
export function useAsideJobs(wanted: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: ['aside-jobs'],
    queryFn: () => readAsideJobs(api),
    enabled: wanted,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/** #52 PR E: applying was refused because the company cools down (409 `cooling-down`). */
export function coolingDown(error: unknown): boolean {
  return error instanceof ApiError && error.kind === 'conflict' && error.code === 'cooling-down';
}

/**
 * Whether a stage change was refused because the job is not at the stage seen any more (409
 * `stage-changed`: moved on in another tab or device) or is gone (404). Another 409 (a write
 * that collided, `try-again`) changed nothing: it can be tried again.
 */
export function stageGone(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.kind === 'not-found' || (error.kind === 'conflict' && error.code === 'stage-changed'))
  );
}

/** `GET /me/applications` (#52): a page of applied jobs, newest applied first. */
interface ApplicationsPage {
  jobs: JobSummary[];
  nextCursor?: string;
}

export const applicationsKey = ['applications'] as const;

/** Applied jobs read at a time: the API's most. */
export const APPLICATIONS_PAGE = 50;

/**
 * The jobs in Applications (#52): every job applied to, newest applied first, a page (50, the
 * API's most) at a time. Read again each time the tab opens (a job applied to in Matches joins).
 */
export function useApplications(
  pageSize: number = APPLICATIONS_PAGE,
  /** #498: false until the caller needs them (Search's employer links wait for Matches). */
  enabled = true,
) {
  const api = useApi();
  return useInfiniteQuery({
    enabled,
    // Its page size in the key (a test's small pages never mix with the real ones).
    queryKey: [...applicationsKey, pageSize],
    queryFn: ({ pageParam }) =>
      api.request<ApplicationsPage>(
        'GET',
        `/me/applications?limit=${pageSize}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: '',
    // An empty cursor is the end too (else page 1 would be read again and again), and so is the
    // one the page was read with (#869: the pages are followed by themselves).
    getNextPageParam: (last, _pages, readWith) =>
      last.nextCursor === readWith ? undefined : last.nextCursor || undefined,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
    select: (data) => data.pages.flatMap((page) => page.jobs),
  });
}

/**
 * #869: every application, read to the end by itself, a page after another, so a due follow-up on an
 * old one is never missed. `data` has what is read so far. `loadingRest`: more is on its way;
 * `restFailed`: a later page didn't load (what was read stays, and it waits for `retryRest`).
 * Shared by Applications and Today.
 */
export function useAllApplications(pageSize?: number) {
  const apps = useApplications(pageSize);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = apps;
  useEffect(() => {
    // Not while the pages are read again: the next one would follow the old ones.
    if (hasNextPage && !isFetching && !isFetchNextPageError) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);
  const restFailed = hasNextPage && isFetchNextPageError;
  return {
    ...apps,
    loadingRest: hasNextPage && !restFailed,
    restFailed,
    retryRest: () => void fetchNextPage({ cancelRefetch: false }),
  };
}
