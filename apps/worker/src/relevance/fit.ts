import { type FilterProfile, filterJob, type JobFilter } from '@jobdeputy/catalog/filter';
import type {
  ApplicantRepository,
  CrawlSettingsRepository,
  JobPosting,
  PreferencesRepository,
  ProfileRepository,
  ShownJobs,
} from '@jobdeputy/db';
import { ShownConflictError } from '@jobdeputy/db';
import {
  BROUGHT_REASON,
  type CrawlLimitsConfig,
  companyLimitFor,
  compareRank,
  effectiveCompanyJobsLimit,
  type RankedJob,
  type SearchStatus,
} from '@jobdeputy/shared';
import { applyCompanyLimit, type LimitResult } from './company-limit.js';

/** What the crawl needs to decide which jobs to show (read once per crawl). */
export interface FitInputs {
  profile: FilterProfile;
  /** Jobs shown per company (the user's own limit, or the admin default). */
  companyLimit: number;
  /** Days before a hidden job is deleted. */
  expiryDays: number;
  /** T08d: candidates the LLM scores per crawl. */
  relevanceMaxJobs: number;
  /** T08d: a score below this hides the job. */
  relevanceMinScore: number;
  /** #549: how actively the person is looking (the set-up's answer, or the Profile page's). */
  searchStatus?: SearchStatus;
  /** The country the person lives in (the Profile's), two letters: the daily picks' place when none is saved. */
  homeCountry?: string;
}

/** Reads what the filter and the ranking need: active roles, search, profile, limits. */
export function fitInputsLoader(repos: {
  preferences: Pick<PreferencesRepository, 'listRoles' | 'getSearch'>;
  profiles: Pick<ProfileRepository, 'get'>;
  /** #417: the right-to-work answers (where the person needs sponsorship). */
  applicants: Pick<ApplicantRepository, 'get'>;
  crawlSettings: Pick<CrawlSettingsRepository, 'get'>;
  limits: () => Promise<CrawlLimitsConfig>;
}): (userId: string) => Promise<FitInputs> {
  return async (userId) => {
    const [roles, search, profile, applicant, settings, config] = await Promise.all([
      repos.preferences.listRoles(userId),
      repos.preferences.getSearch(userId),
      repos.profiles.get(userId),
      repos.applicants.get(userId),
      repos.crawlSettings.get(userId),
      repos.limits(),
    ]);
    return {
      profile: {
        roles: roles.filter((r) => r.active),
        ...(search ? { search } : {}),
        ...(profile?.headline ? { headline: profile.headline } : {}),
        skills: profile?.skills ?? [],
        needsSponsorshipIn: (applicant?.workAuthorization ?? [])
          .filter((w) => w.needsSponsorship)
          .map((w) => w.country),
      },
      companyLimit: effectiveCompanyJobsLimit(config, settings?.companyJobsLimit),
      expiryDays: config.jobExpiryDays,
      relevanceMaxJobs: config.relevanceMaxJobs,
      relevanceMinScore: config.relevanceMinScore,
      ...(profile?.searchStatus ? { searchStatus: profile.searchStatus } : {}),
      ...(profile?.location?.country ? { homeCountry: profile.location.country } : {}),
    };
  };
}

export interface ShownStore {
  get(userId: string, companyKey: string): Promise<ShownJobs>;
  put(
    userId: string,
    companyKey: string,
    shown: ShownJobs['shown'],
    expectedVersion: number,
  ): Promise<void>;
}

export interface FitResult {
  jobs: JobPosting[];
  /** Jobs other pages listed that this crawl pushed out of their company's shown list. */
  pushedOut: string[];
  relevant: number;
  overLimit: number;
  /** T08d: this crawl's candidates, best first: shown ones, then the rest. */
  ranked: string[];
}

/** Companies ranked at the same time (each is a read and a write). */
export const COMPANY_CONCURRENCY = 10;
/** Another crawl changed the company's list meanwhile: read it again, at most this often. */
export const SHOWN_ATTEMPTS = 4;

/** A role's highest priority: a brought job ranks first among its employer's unscored jobs. */
const BROUGHT_PRIORITY = 100;

/**
 * The code filter's verdict. #385: a job the person (or #386 their assistant) brought is always a
 * candidate: they chose it, so the filter never hides it (`brought`), though it keeps the roles
 * it matched.
 */
function verdict(job: JobPosting, profile: FilterProfile): JobFilter {
  const verdict = filterJob(job, profile);
  if (job.origin !== 'pasted' && job.origin !== 'agent') return verdict;
  // Chosen by hand, so how its title compares says nothing (#760).
  const { wordsOnly: _, ...filter } = verdict;
  return {
    ...filter,
    state: 'candidate',
    roleIds: filter.state === 'candidate' ? filter.roleIds : [],
    reasons: [BROUGHT_REASON],
    priority: BROUGHT_PRIORITY,
  };
}

/**
 * T08c: filters each job, then ranks each company's candidates against what is already
 * shown for it. Returns the jobs with their `fit`, ready to save. #1037: a job the person put aside
 * takes no place at its company, isn't scored, and counts neither as relevant nor as over the limit.
 */
export async function fitJobs(
  userId: string,
  jobs: JobPosting[],
  inputs: FitInputs,
  store: ShownStore,
  putAsideAmong: (userId: string, jobIds: string[]) => Promise<Set<string>>,
): Promise<FitResult> {
  const filters = new Map(jobs.map((j) => [j.jobId, verdict(j, inputs.profile)]));
  const kept = jobs.filter((j) => filters.get(j.jobId)?.state === 'candidate');
  const aside =
    kept.length > 0
      ? await putAsideAmong(
          userId,
          kept.map((j) => j.jobId),
        )
      : new Set<string>();
  const byCompany = new Map<string, JobPosting[]>();
  for (const job of jobs) {
    const list = byCompany.get(job.companyKey) ?? [];
    list.push(job);
    byCompany.set(job.companyKey, list);
  }

  const limitState = new Map<string, 'counted' | 'over_limit'>();
  const pushedOut: string[] = [];
  const companies = [...byCompany.entries()];
  let next = 0;
  const lane = async () => {
    while (next < companies.length) {
      const [companyKey, companyJobs] = companies[next++] as [string, JobPosting[]];
      const read = new Set(companyJobs.map((j) => j.jobId));
      const candidates: RankedJob[] = companyJobs.flatMap((j) => {
        const f = filters.get(j.jobId);
        if (f?.state !== 'candidate' || aside.has(j.jobId)) return [];
        return [
          {
            jobId: j.jobId,
            p: f.priority,
            ...(f.wordsOnly ? { w: true as const } : {}),
            ...(j.postedAt ? { t: j.postedAt } : {}),
          },
        ];
      });
      const result = await rankCompany(
        store,
        userId,
        companyKey,
        read,
        candidates,
        inputs.companyLimit,
      );
      for (const id of result.counted) limitState.set(id, 'counted');
      for (const id of result.overLimit) limitState.set(id, 'over_limit');
      pushedOut.push(...result.pushedOut);
    }
  };
  await Promise.all(Array.from({ length: Math.min(COMPANY_CONCURRENCY, companies.length) }, lane));

  let relevant = 0;
  let overLimit = 0;
  const ranked: (RankedJob & { shown: boolean })[] = [];
  const fitted = jobs.map((job) => {
    const filter = filters.get(job.jobId) as NonNullable<ReturnType<typeof filters.get>>;
    const state = limitState.get(job.jobId);
    if (filter.state === 'candidate' && !aside.has(job.jobId)) {
      relevant += 1;
      ranked.push({
        jobId: job.jobId,
        p: filter.priority,
        ...(filter.wordsOnly ? { w: true as const } : {}),
        ...(job.postedAt ? { t: job.postedAt } : {}),
        shown: state === 'counted',
      });
    }
    if (state === 'over_limit') overLimit += 1;
    return { ...job, fit: { filter, ...(state ? { limitState: state } : {}) } };
  });
  ranked.sort((a, b) => (a.shown !== b.shown ? (a.shown ? -1 : 1) : compareRank(a, b)));
  return { jobs: fitted, pushedOut, relevant, overLimit, ranked: ranked.map((j) => j.jobId) };
}

/**
 * Ranks one company's jobs and saves its shown list, reading it again when another crawl
 * or scoring run changed it meanwhile (at most SHOWN_ATTEMPTS times).
 */
export async function rankCompany(
  store: ShownStore,
  userId: string,
  companyKey: string,
  read: Set<string>,
  candidates: RankedJob[],
  limit: number,
): Promise<LimitResult> {
  for (let attempt = 1; ; attempt++) {
    const current = await store.get(userId, companyKey);
    // #385: a brought employer's jobs are never hidden by the limit (`companyLimitFor`).
    const result = applyCompanyLimit(
      current.shown,
      read,
      candidates,
      companyLimitFor(companyKey, limit),
    );
    try {
      await store.put(userId, companyKey, result.shown, current.version);
      return result;
    } catch (error) {
      if (error instanceof ShownConflictError && attempt < SHOWN_ATTEMPTS) continue;
      throw error;
    }
  }
}
