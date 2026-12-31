import { type KeywordSource, MATCH_THRESHOLD } from '@jobdeputy/shared/match-score';
import type { StructuredResume } from '@jobdeputy/shared/resume';
import type { waitingTailoringsQuery } from '@jobdeputy/shared/tailoring';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { type ApiClient, ApiError, isFinal, useApi } from './index.ts';
import type { Profile } from './profile.ts';

type WaitingQuery = (typeof waitingTailoringsQuery)['_output'];

/**
 * #51 (decision 0015): tailored résumés, one version a run for a company's top shown jobs
 * (apps/api/src/tailoring.ts `tailoringView`; docs/flows/tailoring.md).
 */

/** One job's ATS match: the base résumé's score and the tailored one's (null: nothing to count). */
export interface JobScore {
  jobId: string;
  base: number | null;
  tailored: number | null;
  /** Keywords the résumé backs, that the draft could not fit in. */
  missingProven: string[];
  /** Keywords the résumé doesn't show: added only when the user says they have them. */
  missingUnproven: string[];
  /**
   * #611: what it was scored against: `ai` (the full match), or `word_list` (an assistant's
   * draft, against the skills found in code: a skills match only). Absent: no score.
   */
  keywordSource?: KeywordSource;
}

export type TailoringStatus = 'queued' | 'processing' | 'ready' | 'failed';

export interface Tailoring {
  documentId: string;
  companyKey: string;
  companyName?: string;
  /** The company's top shown jobs when it was asked for (at most 3), best first. */
  jobIds: string[];
  status: TailoringStatus;
  /** Failed: why, and what to say (`TAILORING_ERRORS`). */
  error?: string;
  message?: string;
  /** Ready: `ok` when every job reaches 80%, else `partial` (still usable). */
  result?: 'ok' | 'partial';
  scores?: JobScore[];
  /** The share of the résumé's text its structured copy covers (0–1). */
  coverage?: number;
  fileName?: string;
  /** #124: the user's own edit of this version (no AI wrote it). */
  editedFrom?: string;
  /** #273: an assistant's draft: which one (its platform, `AGENT_PLATFORMS`). */
  draftedBy?: string;
  /** #287: when the person chose the draft: theirs from then on (in the default list). */
  usedAt?: string;
  /**
   * #287: an unused draft only (`drafts=include`): made from the default résumé as it is now, so
   * the person can use it. The app offers only a usable one.
   */
  usable?: boolean;
  /** #249: when the person approved it for an assistant's automatic applications. */
  approvedAt?: string;
  createdAt: string;
  finishedAt?: string;
}

/** `GET /me/tailorings?companyKey=`: the company's versions, newest first, and the free runs. */
export interface Tailorings {
  tailorings: Tailoring[];
  allowance: { used: number; perMonth: number; nextAt: string };
}

/** `GET /me/tailorings/{id}` of a ready version: its résumé (to preview) and 5-minute links. */
export interface TailoringFiles extends Tailoring {
  resume?: StructuredResume;
  downloads?: { pdf: string; docx: string };
}

/** The ATS match a version must reach for each job (decision 0015). */
export const READY_SCORE = MATCH_THRESHOLD;

/** How often a run at work is asked about (runs take a minute or two). */
export const TAILORING_CHECK_MS = 5000;

export function isTailoring(t: Pick<Tailoring, 'status'> | undefined): boolean {
  return t?.status === 'queued' || t?.status === 'processing';
}

export const tailoringsKey = (companyKey: string) => ['tailorings', companyKey] as const;

/**
 * A company's versions, asked about again every 5 s while its newest one is at work. A failed
 * read while polling keeps the last answer and is asked again on the next beat, unless asking
 * again can't help (signed out, account closed).
 */
export function useTailorings(companyKey: string, checkEvery = TAILORING_CHECK_MS) {
  const api = useApi();
  return useQuery({
    queryKey: tailoringsKey(companyKey),
    queryFn: () =>
      api.request<Tailorings>(
        'GET',
        `/me/tailorings?${new URLSearchParams({ companyKey }).toString()}`,
      ),
    refetchOnWindowFocus: false,
    refetchInterval: ({ state }) =>
      !isFinal(state.error) && isTailoring(state.data?.tailorings[0]) ? checkEvery : false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/** #287: a company's versions with an assistant's drafts (`drafts=include`), apart from the list. */
export const tailoringDraftsKey = (companyKey: string) =>
  ['tailorings', companyKey, 'drafts'] as const;

/**
 * #287: a company's versions with an assistant's drafts, read apart from `useTailorings` (whose
 * list is the person's own: its newest ready one is their résumé). Asked about again while the
 * newest draft is being made.
 */
export function useTailoringDrafts(companyKey: string, checkEvery = TAILORING_CHECK_MS) {
  const api = useApi();
  return useQuery({
    queryKey: tailoringDraftsKey(companyKey),
    queryFn: () =>
      api.request<Tailorings>(
        'GET',
        `/me/tailorings?${new URLSearchParams({ companyKey, drafts: 'include' }).toString()}`,
      ),
    refetchOnWindowFocus: false,
    refetchInterval: ({ state }) =>
      !isFinal(state.error) &&
      isTailoring(state.data?.tailorings.find((t) => t.draftedBy && !t.usedAt))
        ? checkEvery
        : false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/**
 * #889: `GET /me/tailorings?waiting=review`: what waits for the person's review across companies,
 * newest first: an assistant's drafts they haven't chosen, and a company's newest résumé they haven't
 * taken further (edited, approved or applied with). At most 20; `total` counts them all.
 */
export interface WaitingTailorings {
  tailorings: Tailoring[];
  total: number;
}

export const waitingTailoringsKey = ['waiting-tailorings'] as const;

/** The list the Dashboard reads, once each time it opens (and when a run it follows ends: `RunWatcher`). */
export function useWaitingTailorings() {
  const api = useApi();
  const query = new URLSearchParams({ waiting: 'review' } satisfies WaitingQuery);
  return useQuery({
    queryKey: waitingTailoringsKey,
    queryFn: () => api.request<WaitingTailorings>('GET', `/me/tailorings?${query.toString()}`),
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/**
 * #1267: `GET /me/tailorings?latest=company`: the résumé each company has now (its newest ready
 * version), newest first, at most 500; `total` counts them all. Read each time the page opens.
 */
export function useLatestTailorings() {
  const api = useApi();
  const query = new URLSearchParams({ latest: 'company' });
  return useQuery({
    queryKey: ['latest-tailorings'],
    queryFn: () => api.request<WaitingTailorings>('GET', `/me/tailorings?${query.toString()}`),
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: (failures, error) =>
      failures < 1 && error instanceof ApiError && error.kind === 'offline',
  });
}

/**
 * The companies whose newest run was last seen at work, from the cached version lists: Matches
 * follows them again when it opens anew (another tab and back) while a run is still going.
 */
export function companiesTailoring(queries: QueryClient): string[] {
  return queries
    .getQueriesData<Tailorings>({ queryKey: ['tailorings'] })
    .flatMap(([key, data]) =>
      key.length === 2 && isTailoring(data?.tailorings?.[0]) ? [String(key[1])] : [],
    );
}

/** `POST /me/tailorings`: one run for the company (202, queued), with the user's AI setting. */
export function requestTailoring(api: ApiClient, companyKey: string) {
  return api.request<{ tailoring: Tailoring }>('POST', '/me/tailorings', { companyKey });
}

/** A ready version's files, read when a download is asked for (the links last 5 minutes). */
export function tailoringFiles(api: ApiClient, documentId: string) {
  return api.request<TailoringFiles>('GET', `/me/tailorings/${documentId}`);
}

/**
 * #124: `POST /me/tailorings/{id}/edits`: the user's own edit of a ready version, as a whole
 * résumé. A new version (202, queued), scored and rendered with no model call, not counted.
 */
export function editTailoring(api: ApiClient, documentId: string, resume: StructuredResume) {
  return api.request<{ tailoring: Tailoring }>('POST', `/me/tailorings/${documentId}/edits`, {
    resume,
  });
}

/**
 * #249 (decision 0028): `PUT /me/tailorings/{id}/approval`: the person approves a ready résumé of
 * theirs for an assistant's automatic applications, or takes it back. The version as it is now.
 */
export function approveTailoring(api: ApiClient, documentId: string, approved: boolean) {
  return api.request<Tailoring>('PUT', `/me/tailorings/${documentId}/approval`, { approved });
}

/** `POST /me/profile/skills` ("I have this"): the profile with the skill added. */
export function addSkill(api: ApiClient, skill: string) {
  return api.request<Profile>('POST', '/me/profile/skills', { skill });
}
