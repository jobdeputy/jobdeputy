import { type LeftOut, onlyFilter } from '@jobdeputy/catalog/leave-out';
import {
  AccountRepository,
  ApplicantRepository,
  type AppliedCursor,
  type AppliedPacket,
  AutoApplyRepository,
  CatalogBoardRepository,
  type CatalogJob,
  CatalogJobRepository,
  CompanyApplicationsRepository,
  CompanyLimitRepository,
  CrawlSettingsRepository,
  cooldownKeys,
  coolingDown,
  DailyPicksRepository,
  documentClient,
  type FollowUpResult,
  isHidden,
  type Job,
  JobRepository,
  type JobSummaryItem,
  PreferencesRepository,
  ProfileRepository,
  type SentResult,
  SkillAnswersRepository,
  ssmCatalogSwitchesOrThrow,
  ssmCrawlLimits,
} from '@jobdeputy/db';
import {
  adaptersOnOrNone,
  applicationNoteBody,
  applicationsCursor,
  applicationsPageQuery,
  BROUGHT_WINDOW_DAYS,
  type Caller,
  type CatalogAdapterId,
  type CatalogSwitches,
  type CoolingDownReason,
  type CrawlLimitsConfig,
  callerFromEvent,
  companiesPageQuery,
  companyLimitFor,
  compareRank,
  createLogger,
  fitLines,
  fitScore,
  followUpBody,
  type HttpResponse,
  type JobStage,
  jobId as jobIdSchema,
  jobSponsorship,
  jobStageBody,
  jobsPageQuery,
  json,
  MATCH_SCORE_VERSION,
  MATCHES_MAX,
  MATCHES_WINDOW_DAYS,
  matchesQuery,
  parseJsonBody,
  passesSponsorFilter,
  picksDay,
  problem,
  putAsideBody,
  type RankedJob,
  rankedJobSchema,
  rankShown,
  type SponsorFilter,
  sentWithBody,
  setRequestKeys,
  sponsorshipFor,
  toRankedJob,
  validationProblem,
  withTitle,
} from '@jobdeputy/shared';
import type { LinkCountry } from '@jobdeputy/shared/employer-countries';
import { EXTENSION_STAGE_CHANGE } from '@jobdeputy/shared/extension';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { ulid } from 'ulid';
import { refuseWritesWhileDeleting } from './account-guard.js';
import { type UserAudit, userAudit } from './audited.js';
import type { AgentWrite } from './authorize.js';
import { autoApplyStageItem } from './auto-apply.js';
import { companyJobsLimit } from './company-jobs-limit.js';
import { employerLinksPage, employerLinksQuery } from './employer-links.js';
import { concurrentUpdateProblem } from './errors.js';
import { type FitReads, fitPerson, ownSkills } from './fit-lines.js';
import { unlistedNow } from './listed-jobs.js';

const logger = createLogger('api-jobs');

export interface JobsDeps {
  repo: Pick<
    JobRepository,
    | 'list'
    | 'get'
    | 'getSummaries'
    | 'setStage'
    | 'listApplied'
    | 'setSentWith'
    | 'setFollowUp'
    | 'setNote'
    | 'setPutAside'
    | 'bringBack'
    | 'listPutAside'
    | 'removeCatalogRef'
    | 'dropMatchedApply'
  >;
  /**
   * #385: one catalog job (`catalog-jobs` `GetItem`), for a brought job's match and (#1020) a
   * found job's facts; absent where the catalog's tables are not granted.
   */
  catalogJob?: (boardKey: string, jobId: string) => Promise<CatalogJob | undefined>;
  /** #385: a catalog board's status and adapter (a match is shown only while it gives out). */
  catalogBoardStatus?: (
    boardKey: string,
  ) => Promise<{ status: string; adapter?: string } | undefined>;
  /** #385: the catalog's switches (a match is shown only while the catalog answers people). */
  catalogSwitches?: () => Promise<CatalogSwitches>;
  /** #49: each company's shown jobs (`usage` `COMPANY#` items); #1037: one job's place there. */
  companies: Pick<CompanyLimitRepository, 'listShown' | 'setPlace'>;
  /** #554: where the person needs visa sponsorship (Matches puts known sponsors first there). */
  applicants: Pick<ApplicantRepository, 'get'>;
  /**
   * #1023: the person's side of one job's fit lines, read-only (their own app alone). #1036: its
   * `preferences` also give the settings that leave jobs out of a list.
   */
  fitReads: FitReads;
  /** #551: the person's daily top 3 (`usage` `PICKS#`), read-only. */
  dailyPicks: Pick<DailyPicksRepository, 'latest'>;
  /** #52 PR E: each company's applications in the last 365 days (`usage` `APPLIED#`). */
  applications: Pick<CompanyApplicationsRepository, 'list' | 'guard' | 'release'>;
  /** #49: the admin's limits (jobs shown per company), and the user's own choice. */
  limits: () => Promise<CrawlLimitsConfig>;
  settings: Pick<CrawlSettingsRepository, 'get'>;
  /** #52: a stage change is the user's write: refused while their account is being deleted. */
  isBeingDeleted: (userId: string) => Promise<boolean>;
  audit: UserAudit;
  now: () => Date;
  /**
   * #248 (0028): auto-apply's progress (`usage` `GRANT#<grantId>#AUTO`), moved in a stage
   * change's own transaction: an assistant's record, or an undone apply.
   */
  autoApply?: Pick<AutoApplyRepository, 'changeItem' | 'commitItem'>;
  /**
   * #1021: whether the stage has a note on each application (`applicationNotes` in `STAGES`).
   * Off, one sent is refused as any body the route doesn't know, so none is ever said saved.
   */
  applicationNotes?: boolean;
  /**
   * #1037: whether a person can put a job aside in this stage (`putAside` in `STAGES`). Off, the
   * change and the list are refused as any the route doesn't know; a job put aside before stays so.
   */
  putAside?: boolean;
}

/** Arguments left out from the last one given (a call without them stays as it was). */
function trimmed<T extends readonly unknown[]>(args: T): T {
  let end = args.length;
  while (end > 0 && args[end - 1] === undefined) end--;
  return args.slice(0, end) as unknown as T;
}

/** Also the MCP server's (#122), which calls this feature's routes in-process. */
export function defaultDeps(): JobsDeps {
  const {
    JOBS_TABLE_NAME,
    USAGE_TABLE_NAME,
    PREFERENCES_TABLE_NAME,
    CRAWL_LIMITS_PARAMETER,
    USERS_TABLE_NAME,
    AUDIT_TABLE_NAME,
    DOCUMENTS_TABLE_NAME,
    CATALOG_JOBS_TABLE_NAME,
    CATALOG_BOARDS_TABLE_NAME,
    CATALOG_SWITCHES_PARAMETER,
    APPLICATION_NOTES,
    PUT_ASIDE,
  } = process.env;
  if (
    !JOBS_TABLE_NAME ||
    !DOCUMENTS_TABLE_NAME ||
    !USAGE_TABLE_NAME ||
    !PREFERENCES_TABLE_NAME ||
    !CRAWL_LIMITS_PARAMETER ||
    !USERS_TABLE_NAME ||
    !AUDIT_TABLE_NAME
  ) {
    throw new Error(
      'JOBS_TABLE_NAME, DOCUMENTS_TABLE_NAME, USAGE_TABLE_NAME, PREFERENCES_TABLE_NAME, CRAWL_LIMITS_PARAMETER, USERS_TABLE_NAME and AUDIT_TABLE_NAME must be set',
    );
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    audit: userAudit(AUDIT_TABLE_NAME, ulid),
    now: () => new Date(),
    // #125: a stage change marks the versions it records, so pruning keeps them.
    repo: new JobRepository(client, JOBS_TABLE_NAME, undefined, {
      documentsTable: DOCUMENTS_TABLE_NAME,
    }),
    companies: new CompanyLimitRepository(client, USAGE_TABLE_NAME),
    applicants: new ApplicantRepository(client, USERS_TABLE_NAME),
    fitReads: {
      profiles: new ProfileRepository(client, USERS_TABLE_NAME),
      skillAnswers: new SkillAnswersRepository(client, USERS_TABLE_NAME),
      preferences: new PreferencesRepository(client, PREFERENCES_TABLE_NAME),
    },
    dailyPicks: new DailyPicksRepository(client, {
      usage: USAGE_TABLE_NAME,
      jobs: JOBS_TABLE_NAME,
    }),
    applications: new CompanyApplicationsRepository(client, USAGE_TABLE_NAME),
    limits: ssmCrawlLimits(CRAWL_LIMITS_PARAMETER),
    settings: new CrawlSettingsRepository(client, PREFERENCES_TABLE_NAME),
    autoApply: new AutoApplyRepository(client, USAGE_TABLE_NAME),
    applicationNotes: APPLICATION_NOTES === 'on',
    putAside: PUT_ASIDE === 'on',
    ...(CATALOG_JOBS_TABLE_NAME
      ? {
          catalogJob: (boardKey: string, jobId: string) =>
            new CatalogJobRepository(client, CATALOG_JOBS_TABLE_NAME).getJob(boardKey, jobId),
        }
      : {}),
    ...(CATALOG_BOARDS_TABLE_NAME
      ? {
          catalogBoardStatus: (boardKey: string) =>
            new CatalogBoardRepository(client, CATALOG_BOARDS_TABLE_NAME).boardStatus(boardKey),
        }
      : {}),
    ...(CATALOG_SWITCHES_PARAMETER
      ? { catalogSwitches: ssmCatalogSwitchesOrThrow(CATALOG_SWITCHES_PARAMETER) }
      : {}),
  };
}

/** #51 PR C: the job's ATS match, when made by today's score code (MATCH_SCORE_VERSION). */
function currentMatch(j: Pick<JobSummaryItem, 'match'>) {
  return j.match && j.match.version === MATCH_SCORE_VERSION ? j.match : undefined;
}

/**
 * #170: a job's rank by the fit shown (its AI score capped by today's ATS match), so a company's
 * slots and the order agree with the fit on screen; and #760 by whether its title names the role.
 */
function shownRank(
  rank: RankedJob,
  job: Pick<JobSummaryItem, 'relevance' | 'match' | 'filter'>,
): RankedJob {
  const titled = withTitle(rank, job);
  return job.relevance
    ? { ...titled, s: fitScore(job.relevance.score, currentMatch(job)).score }
    : titled;
}

/** #399: the job's two stored signals, combined (the text first), as `{sponsorship}` or none. */
function sponsorshipOf(j: Pick<JobSummaryItem, 'sponsorshipText' | 'employerSponsor'>) {
  const sponsorship = jobSponsorship(j.sponsorshipText, j.employerSponsor);
  return sponsorship ? { sponsorship } : {};
}

/** What a list shows: everything but the description (which can be long) and internal fields. */
export function jobSummary(j: JobSummaryItem) {
  const match = currentMatch(j);
  return {
    jobId: j.jobId,
    title: j.title,
    ...(j.companyName ? { companyName: j.companyName } : {}),
    companyKey: j.companyKey,
    locations: j.locations,
    ...(j.workplace ? { workplace: j.workplace } : {}),
    ...(j.employmentType ? { employmentType: j.employmentType } : {}),
    ...(j.salary ? { salary: j.salary } : {}),
    // #385: a brought job has a link only when the person gave one.
    ...(j.jobUrl ? { jobUrl: j.jobUrl } : {}),
    ...(j.applyUrl ? { applyUrl: j.applyUrl } : {}),
    // #385, #386: how it reached the person (absent: a crawl), and whether a brought job is
    // matched to the catalog's (the match's details are the job's own read, `catalogMatch`).
    ...(j.origin ? { origin: j.origin } : {}),
    ...(isBrought(j) && j.catalogRef ? { matched: true } : {}),
    ...(j.ats ? { ats: j.ats } : {}),
    ...(j.postedAt ? { postedAt: j.postedAt } : {}),
    // #551: the day it was one of the person's daily top 3.
    ...(j.pickedOn ? { pickedOn: j.pickedOn } : {}),
    // #399: what the job's text, else its employer's record, says about visa sponsorship.
    ...sponsorshipOf(j),
    hasDescription: j.description !== undefined || j.descriptionHash !== undefined,
    firstSeenAt: j.firstSeenAt,
    lastSeenAt: j.lastSeenAt,
    ...(j.closedAt ? { closedAt: j.closedAt } : {}),
    status: j.status,
    ...(j.appliedAt ? { appliedAt: j.appliedAt } : {}),
    ...(j.stageAt ? { stageAt: j.stageAt } : {}),
    ...(j.appliedResumeId ? { appliedResumeId: j.appliedResumeId } : {}),
    ...(j.appliedCoverLetterId ? { appliedCoverLetterId: j.appliedCoverLetterId } : {}),
    starred: j.starred,
    // T08c: whether it is shown, and why it was kept or dropped (absent before its first filter).
    ...(j.filter
      ? {
          fit: {
            state: j.filter.state,
            roleIds: j.filter.roleIds,
            reasons: j.filter.reasons,
            ...(j.limitState ? { limitState: j.limitState } : {}),
          },
        }
      : {}),
    // T08d: the LLM's score and why (absent until it has scored the job); #170: capped by the
    // job's ATS match once known (fitScore), with the AI's own score in `cap`.
    ...(j.relevance
      ? {
          relevance: {
            ...fitScore(j.relevance.score, match),
            ...(j.relevance.bestRoleId ? { bestRoleId: j.relevance.bestRoleId } : {}),
            reasons: j.relevance.reasons,
            scoredAt: j.relevance.scoredAt,
          },
        }
      : {}),
    // #273: the person's assistant's own rating, apart from the app's score.
    ...(j.agentRating
      ? {
          agentRating: {
            score: j.agentRating.score,
            reasons: j.agentRating.reasons,
            platform: j.agentRating.platform,
            ratedAt: j.agentRating.ratedAt,
          },
        }
      : {}),
    // #51 PR C: the tailored résumé's score and the base one's, when made by today's score code
    // (scores from other code are never compared, MATCH_SCORE_VERSION).
    ...(match
      ? {
          match: {
            score: match.score,
            base: match.base,
            resumeDocumentId: match.resumeDocumentId,
          },
        }
      : {}),
    hidden: isHidden(j),
    ...(j.ttl !== undefined ? { expiresAt: new Date(j.ttl * 1000).toISOString() } : {}),
  };
}

/** #385: a brought job without the apply page its (now gone) match gave it. */
function withoutApply(job: Job): Job {
  const { applyUrl: _gone, ...rest } = job;
  return rest as Job;
}

/**
 * The catalog job a person's job points at (`catalogRef`), read now, while the catalog gives it
 * out: `gone` when the posting left, or its board gives nothing out; `unread` (logged) when the
 * catalog cannot be read now.
 */
async function catalogPosting(
  ref: NonNullable<Job['catalogRef']>,
  deps: JobsDeps,
): Promise<{
  found?: CatalogJob;
  gone?: true;
  unread?: true;
  /** Gone for good (the posting left or its ttl passed, or its board opted out). */
  final?: true;
}> {
  // A stack without the catalog.
  if (!deps.catalogJob || !deps.catalogBoardStatus) return { unread: true };
  try {
    const { boardKey, jobId } = ref;
    // As the worker's `lookUp`: nothing is given out while the catalog is off, not answering
    // people, cost-paused, or the board's adapter is off.
    const [switches, limits, board] = await Promise.all([
      deps.catalogSwitches?.(),
      deps.limits(),
      deps.catalogBoardStatus(boardKey),
    ]);
    const adapters = (switches?.adapters ?? {}) as Record<
      string,
      { enabled?: boolean } | undefined
    >;
    const answering =
      switches !== undefined &&
      switches.enabled &&
      switches.answers &&
      limits.costMode !== 'paused' &&
      // Without a board row the adapter is unknown: the row's absence decides, below.
      (board === undefined ||
        (board.adapter !== undefined && adapters[board.adapter]?.enabled === true));
    if (!answering) return { unread: true };
    // An employer who opted out, a board paused or removed: nothing of theirs is shown.
    // No such board any more, or one that gives nothing out: gone.
    // Opted out: for good. Removed (a board may be added back): withheld, never removed.
    if (board?.status === 'opted_out') return { gone: true, final: true };
    if (board?.status === 'removed') return { gone: true };
    // No board row read (a miss, or one re-imported): withheld for now, never removed.
    if (board === undefined) return { gone: true };
    // Paused, or not read yet: withheld for now.
    if (board.status === 'paused' || board.status === 'new') return { gone: true };
    const found = await deps.catalogJob(boardKey, jobId);
    // Past its `ttl` (DynamoDB deletes late): gone, as if deleted.
    const expired = found?.ttl !== undefined && found.ttl * 1000 <= deps.now().getTime();
    if (!found || expired || found.closedReason === 'board_opted_out') {
      return { gone: true, final: true };
    }
    return { found };
  } catch (error) {
    logger.warn('Catalog job not read', { error: error as Error });
    return { unread: true };
  }
}

/**
 * #385: the catalog job a brought job is matched to: its title and employer, so the person can
 * tell a wrong match, and when the employer closed it. Nothing when it is not matched. A match
 * that is `gone` or `unread` is still said to be there, so it can be removed.
 */
async function catalogMatch(
  job: Job,
  deps: JobsDeps,
): Promise<{
  catalogMatch?:
    | { title: string; companyName?: string; closedAt?: string }
    | { gone: true }
    | { unread: true };
  /** Gone for good: never sent. */
  final?: true;
}> {
  if (!job.catalogRef) return {};
  const { found, gone, final } = await catalogPosting(job.catalogRef, deps);
  if (gone) return { catalogMatch: { gone }, ...(final ? { final } : {}) };
  if (!found) return { catalogMatch: { unread: true } };
  return {
    catalogMatch: {
      title: found.title,
      ...(found.companyName !== undefined ? { companyName: found.companyName } : {}),
      ...(found.closedAt !== undefined ? { closedAt: found.closedAt } : {}),
    },
  };
}

/**
 * #1020: what the catalog knows of a job a search found, beyond what the person's copy keeps (the
 * feed's own values): its level and skills, and the pay, job type and workplace read from the
 * posting where the feed gave none. Read when the job opens, never stored and never for a list.
 * Nothing when the catalog cannot say; never for a brought job, whose match may be wrong.
 */
async function catalogFacts(job: Job, deps: JobsDeps) {
  if (!job.catalogRef) return {};
  const { found } = await catalogPosting(job.catalogRef, deps);
  if (!found) return {};
  const skills = found.facets?.skills;
  return {
    ...(!job.salary && found.salary ? { salary: found.salary } : {}),
    ...(!job.employmentType && found.employmentType
      ? { employmentType: found.employmentType }
      : {}),
    ...(!job.workplace && found.workplace ? { workplace: found.workplace } : {}),
    ...(found.level ? { level: found.level } : {}),
    ...(Array.isArray(skills) && skills.length > 0 ? { skills: skills as string[] } : {}),
  };
}

/**
 * #1023: the skills one job names (the catalog's, else those its own text names) and its fit
 * lines: they, and its level, next to what the person saved. `facts` is the catalog's word, read
 * at the same time as the person's side; a brought job has none (its match may be wrong).
 */
async function skillsAndFit(
  job: Job,
  facts: Promise<{ level?: string; skills?: string[] }> | undefined,
  deps: JobsDeps,
) {
  const own = ownSkills(job);
  const [found, person] = await Promise.all([
    facts,
    fitPerson(job, { skills: !!facts || own.length > 0, level: !!facts }, deps.fitReads),
  ]);
  const skills = found?.skills ?? own;
  const lines = fitLines({ skills, level: found?.level }, person);
  return {
    ...(skills.length > 0 ? { skills } : {}),
    ...(lines ? { fitLines: lines } : {}),
  };
}

/** #385, #386: a job the person (or their assistant) brought. */
const isBrought = (j: Pick<JobSummaryItem, 'origin'>) =>
  j.origin === 'pasted' || j.origin === 'agent';

/**
 * #555, #1021: the person's follow-up, contact and note, for the web app only: a contact is another
 * person's details, and a note may say anything of anyone, so an assistant (an AI) and the
 * extension never get them, and `jobSummary`, which assistants read too, leaves them out.
 */
const webOnlyOf = (j: Pick<JobSummaryItem, 'followUp' | 'note'>) => ({
  ...(j.followUp ? { followUp: j.followUp } : {}),
  ...(j.note ? { note: j.note } : {}),
});

/**
 * #1037: when the person put it aside, and why: the web app only, as their follow-up. A list anyone
 * else reads leaves the job out, and one read by its ID says only that it is `hidden`.
 */
const putAsideOf = (j: Pick<JobSummaryItem, 'putAside'>) =>
  j.putAside ? { putAside: j.putAside } : {};

/** One job in full. Descriptions are plain text; clients must still render them as text. */
export function jobView(j: Job) {
  return {
    ...jobSummary(j),
    ...(j.externalId ? { externalId: j.externalId } : {}),
    ...(j.description !== undefined
      ? { description: j.description, descriptionTruncated: j.descriptionTruncated === true }
      : {}),
    sourceIds: [...(j.sourceIds ?? [])].sort(),
    firstCrawlId: j.firstCrawlId,
    lastCrawlId: j.lastCrawlId,
    ...webOnlyOf(j),
    ...putAsideOf(j),
  };
}

/**
 * #54 PR D (decision 0020): what an extension token sees of a job, enough for the confirmation
 * page's "Mark as applied?" (is it in the user's jobs, at stage New) and nothing else of it.
 */
export function extensionJobView(j: Job) {
  return {
    jobId: j.jobId,
    title: j.title,
    ...(j.companyName !== undefined ? { companyName: j.companyName } : {}),
    status: j.status,
    ...(j.stageAt !== undefined ? { stageAt: j.stageAt } : {}),
  };
}

const encodeCursor = (value: RankedJob | AppliedCursor): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

function decodeCursor(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString());
  } catch {
    return undefined;
  }
}

/**
 * At most this many slices of companies are read to fill one page when jobs hidden or closed
 * since leave companies empty; past it, the page is short and has a next one.
 */
export const COMPANY_PAGE_READS = 3;

/**
 * #49: the caller's companies, the one with the best job first, each with its shown jobs ranked
 * as the crawl ranked them, at most the user's per-company limit now (a lower limit than the one a
 * company was last ranked under applies at once, not only from its next crawl). Read from the
 * companies' `COMPANY#` items (all of them, a few bytes each: the ranking is in memory), then the
 * page's job summaries in a batch. Jobs hidden or closed since are left out, and (#1036) those the
 * person's settings leave out now, as in Matches; a company left with
 * none is skipped and the next one read in its place (at most `COMPANY_PAGE_READS` slices).
 *
 * The cursor is the last company's best job. A crawl that re-ranks companies between two pages
 * can move one across it, so a later page can repeat or miss a company: clients drop repeats and
 * read from the start again when a crawl finishes.
 */
async function companiesPage(
  userId: string,
  limit: number,
  after: RankedJob | undefined,
  deps: JobsDeps,
) {
  const [shown, perCompany, leftOutBy] = await Promise.all([
    deps.companies.listShown(userId),
    companyJobsLimitFor(userId, deps),
    unlistedFor(userId, deps),
  ]);
  const ranked = shown
    .map((c) => {
      const jobs = rankShown(c.shown);
      return { companyKey: c.companyKey, jobs, best: jobs[0] as RankedJob };
    })
    .sort((a, b) => compareRank(a.best, b.best));
  let rest = after ? ranked.filter((c) => compareRank(after, c.best) < 0) : ranked;
  const companies: CompanyView[] = [];
  let last: RankedJob | undefined;
  for (let read = 0; read < COMPANY_PAGE_READS && companies.length < limit && rest.length; read++) {
    const slice = rest.slice(0, limit - companies.length);
    rest = rest.slice(slice.length);
    const found = new Map(
      (
        await deps.repo.getSummaries(
          userId,
          slice.flatMap((c) => c.jobs.map((j) => j.jobId)),
        )
      ).map((j) => [j.jobId, j]),
    );
    for (const c of slice) {
      last = c.best;
      const jobs = c.jobs
        .flatMap((rank) => {
          const job = found.get(rank.jobId);
          return job && job.closedAt === undefined && leftOutBy(job).length === 0
            ? [{ rank: shownRank(rank, job), job }]
            : [];
        })
        .sort((a, b) => compareRank(a.rank, b.rank))
        .map(({ job }) => jobSummary(job))
        .filter((j) => !j.hidden)
        .slice(0, companyLimitFor(c.companyKey, perCompany));
      if (jobs.length === 0) continue;
      const companyName = jobs.find((j) => j.companyName)?.companyName;
      companies.push({ companyKey: c.companyKey, ...(companyName ? { companyName } : {}), jobs });
    }
  }
  return {
    companies,
    ...(rest.length > 0 && last ? { nextCursor: encodeCursor(last) } : {}),
  };
}

/**
 * #554: whether the job is known to sponsor where the person needs it (`sponsorshipFor`, what the
 * page shows). An offer in the job's text counts unless every place of the job states its country
 * and none is one of those; a place's words are never read for one ("Atlanta, Georgia").
 */
function sponsorsFor(job: JobSummaryItem, needs: ReadonlySet<string>): boolean {
  const sponsorship = sponsorshipFor(sponsorshipOf(job).sponsorship, needs);
  if (sponsorship?.value !== 'sponsors') return false;
  if (sponsorship.from !== 'job_text') return true;
  return (
    job.locations.length === 0 ||
    job.locations.some((l) => !l.country || needs.has(l.country.toUpperCase()))
  );
}

/** #52: when a job the user stops acting on (an undone apply) expires, if closed or hidden. */
async function expiresAt(deps: JobsDeps): Promise<number> {
  const { jobExpiryDays } = await deps.limits();
  return Math.floor(deps.now().getTime() / 1000) + jobExpiryDays * 86_400;
}

/** Job summaries read per batch while filling Matches (DynamoDB's BatchGetItem limit)… */
const MATCHES_READ = 100;
/** …and batches read at once. */
const MATCHES_PARALLEL = 4;

/**
 * #551: the newest day's daily top 3, best first, whatever became of them since (applied
 * to, hidden and closed ones too: `status`, `hidden`); one the person no longer has, or (#1037) put
 * aside, is left out. `picks` is
 * null when none was ever made. `pick` says why: the target role matched, and what the pay said.
 */
async function latestPicks(userId: string, deps: JobsDeps, sponsor?: SponsorFilter) {
  const picks = await deps.dailyPicks.latest(userId);
  if (!picks) return { picks: null, jobs: [] };
  const read = picks.jobs.length
    ? await deps.repo.getSummaries(
        userId,
        picks.jobs.map((p) => p.jobId),
      )
    : [];
  const byId = new Map(read.map((j) => [j.jobId, j]));
  return {
    picks: {
      day: picks.day,
      isToday: picks.day === picksDay(deps.now()),
      picked: picks.jobs.length,
      ...(picks.stoppedEarly ? { stoppedEarly: true } : {}),
    },
    jobs: picks.jobs.flatMap(({ jobId, role, pay }) => {
      const job = byId.get(jobId);
      if (!job || job.putAside || !passesSponsorFilter(sponsorshipOf(job).sponsorship, sponsor))
        return [];
      return [{ ...jobSummary(job), pick: { ...(role ? { role } : {}), ...(pay ? { pay } : {}) } }];
    }),
  };
}

/**
 * #52: Matches, every job not applied to yet that is shown now and was seen in the last
 * `MATCHES_WINDOW_DAYS` days, best first (the crawl's rank: score, then role priority, then
 * newest; #554: before newest, a known visa sponsor, for a person who needs one, read now, so a
 * changed answer or record counts at once; in the web app only: an assistant's grant may not cover
 * the person's right-to-work answers, and the order would tell), at most `MATCHES_MAX`. All rows come at once, so the browser can sort any column
 * over all of them. Each company's places are counted as `GET /me/companies` counts them
 * (open, shown jobs, at most the user's jobs per company), and a job applied to keeps its
 * place while its posting is open: it leaves a gap rather than letting the next job in. `truncated` says
 * more than `MATCHES_MAX` jobs qualified. #52 PR E: a company's jobs say `coolingDownUntil`
 * while it cools down, and `cooldown` is the rule. #531: Matches and auto-apply count holds; the
 * stage change counts applications only (an "I applied" while only a hold stands in the way is
 * recorded). #539: next to it, `coolingDownReason`: `limit` when the applications alone reach the
 * limit, `held` when only the other jobs' running holds bring them to it.
 * #1036: the person's leave-out settings are read now and used before a company's places are cut, so
 * a changed one counts at once (`unlisted` says which jobs are always listed). A job left out still
 * has its place in the company's ranking until that is made again, so a company may show fewer than
 * its limit. `leftOut` counts, for each filter, the listed jobs only it took away; the web app only,
 * as it tells of the settings an assistant's grant may not cover.
 */
async function matches(
  { userId, webScope: ownApp }: Pick<Caller, 'userId' | 'webScope'>,
  deps: JobsDeps,
  sponsor?: SponsorFilter,
) {
  const [shown, perCompany, applied, limits, on, applicant, leftOutBy] = await Promise.all([
    deps.companies.listShown(userId),
    companyJobsLimitFor(userId, deps),
    deps.applications.list(userId),
    deps.limits(),
    stageAdaptersOn(deps),
    ownApp ? deps.applicants.get(userId) : undefined,
    unlistedFor(userId, deps),
  ]);
  const now = deps.now();
  const needs = new Set(
    (applicant?.workAuthorization ?? []).flatMap((w) => (w.needsSponsorship ? [w.country] : [])),
  );
  // A job's own entry (undone after a later stage) never counts against applying to it again,
  // as in the stage change. Unlike it, the other jobs' holds count here: auto-apply and Matches
  // count holds; the stage change counts applications only.
  const cooling = (job: JobSummaryItem) => {
    // #518: a matched brought job counts its board's applications too. #531: and the other jobs'
    // automatic packets still out (the job's own never: it may still be applied to by hand).
    const items = cooldownKeys(job).map((key) => applied.get(key) ?? { applied: {}, held: {} });
    // #539: and why (`held`: only those packets bring it to the limit).
    return coolingDown(items, job.jobId, now, {
      limit: limits.applyCompanyLimit,
      days: limits.applyCooldownDays,
    });
  };
  const companies = shown.map((c) => ({
    ranked: rankShown(c.shown),
    cap: companyLimitFor(c.companyKey, perCompany),
  }));
  const ids = companies.flatMap((c) => c.ranked).map((r) => r.jobId);
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += MATCHES_READ) batches.push(ids.slice(i, i + MATCHES_READ));
  const found = new Map<string, JobSummaryItem>();
  for (let i = 0; i < batches.length; i += MATCHES_PARALLEL) {
    const read = await Promise.all(
      batches.slice(i, i + MATCHES_PARALLEL).map((b) => deps.repo.getSummaries(userId, b)),
    );
    for (const j of read.flat()) found.set(j.jobId, j);
  }
  const since = now.getTime() - MATCHES_WINDOW_DAYS * 86_400_000;
  const broughtSince = now.getTime() - BROUGHT_WINDOW_DAYS * 86_400_000;
  const rows: {
    rank: RankedJob & { sponsor: boolean };
    view: ReturnType<typeof jobSummary> & {
      coolingDownUntil?: string;
      coolingDownReason?: CoolingDownReason;
    };
  }[] = [];
  // #385: a brought job is never seen again by a crawl: its own, longer window. #399: the sponsor
  // filter after the company's limit: a job it leaves out is not shown, and none past the limit
  // comes in; an applied job keeps its place.
  const isRow = (job: JobSummaryItem) =>
    passesSponsorFilter(sponsorshipOf(job).sponsorship, sponsor) &&
    job.status === 'new' &&
    Date.parse(job.lastSeenAt) >= (isBrought(job) ? broughtSince : since);
  const leftOut: LeftOut = {};
  for (const { ranked, cap } of companies) {
    const open = ranked
      .map((rank) => ({ rank, job: found.get(rank.jobId) }))
      // A job applied to keeps its place while its posting is open, even if a later crawl hid
      // it (no refill). Once closed, the crawl frees its place (T08c), as for any job.
      .filter(
        (p): p is { rank: RankedJob; job: JobSummaryItem } =>
          p.job !== undefined &&
          p.job.closedAt === undefined &&
          (p.job.status !== 'new' || !isHidden(p.job)),
      )
      .map((p) => ({ rank: shownRank(p.rank, p.job), job: p.job }))
      .sort((a, b) => compareRank(a.rank, b.rank))
      .map((p) => ({ ...p, by: leftOutBy(p.job) }));
    // Only those that would be rows without the settings.
    for (const { job, by } of open.slice(0, cap)) {
      const filter = onlyFilter(by);
      if (filter && isRow(job)) leftOut[filter] = (leftOut[filter] ?? 0) + 1;
    }
    for (const { rank, job } of open.filter((p) => p.by.length === 0).slice(0, cap)) {
      if (isRow(job)) {
        const cools = cooling(job);
        const letter = job.materials?.coverLetterDocumentId;
        const view = {
          ...jobSummary(job),
          ...(cools ? { coolingDownUntil: cools.until, coolingDownReason: cools.reason } : {}),
          // #188: Matches only: the job's ready cover letter (linked once the letter ended ready).
          ...(letter ? { materials: { coverLetterDocumentId: letter } } : {}),
        };
        // #554: in the order alone, never in which jobs have the company's places.
        rows.push({ rank: { ...rank, sponsor: sponsorsFor(job, needs) }, view });
      }
    }
  }
  rows.sort((a, b) => compareRank(a.rank, b.rank));
  return {
    jobs: rows.slice(0, MATCHES_MAX).map((r) => r.view),
    truncated: rows.length > MATCHES_MAX,
    cooldown: { limit: limits.applyCompanyLimit, days: limits.applyCooldownDays },
    // #498: a bridge link gated on an adapter (Workday's) shows while it is off.
    adaptersOn: on,
    ...(ownApp && Object.keys(leftOut).length > 0 ? { leftOut } : {}),
  };
}

/**
 * #498: the catalog adapters on in the stage (`adaptersOn`). Switches that can't be read, or a
 * stack without them, count as all off, so a gated bridge link shows: a link is only a URL the
 * person may open, never a read.
 */
export async function stageAdaptersOn(
  deps: Pick<JobsDeps, 'catalogSwitches'>,
): Promise<CatalogAdapterId[]> {
  return adaptersOnOrNone(deps.catalogSwitches, (error) =>
    logger.warn('Could not read the catalog switches; adapters counted as off', {
      error: error as Error,
    }),
  );
}

/**
 * #634: a few large employers' career sites to link to (also the MCP server's), for a person who
 * searches in `country` (#558).
 */
export const stageEmployerLinks = (
  offset: number,
  deps: Pick<JobsDeps, 'catalogSwitches' | 'catalogBoardStatus'>,
  country: LinkCountry = 'US',
) =>
  employerLinksPage(offset, {
    country,
    adaptersOn: () => stageAdaptersOn(deps),
    boardStatus: deps.catalogBoardStatus,
  });

type CompanyView = {
  companyKey: string;
  companyName?: string;
  jobs: ReturnType<typeof jobSummary>[];
};

/** The jobs shown per company for this user now (company-jobs-limit.ts). */
const companyJobsLimitFor = (userId: string, deps: JobsDeps) => companyJobsLimit(deps)(userId);

/** #1036: which of their jobs the person's settings leave out now (listed-jobs.ts). */
const unlistedFor = (userId: string, { fitReads, now }: JobsDeps) =>
  unlistedNow({ preferences: fitReads.preferences, now })(userId);

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

/**
 * The caller's jobs (T07b). T08c: the list shows only jobs not hidden by the filter or the
 * company limit, unless `view=all`; a page can then be short and still have a next one.
 * #52: Matches, Applications, and the one change the user makes to a job: its stage.
 */
export async function route(event: Event, deps: JobsDeps): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  // Extension tokens reach only two of these routes (EXTENSION_API_ROUTES) and see less of a job.
  const toView = caller.webScope ? jobView : extensionJobView;
  const blocked = await refuseWritesWhileDeleting(
    event.routeKey,
    caller.userId,
    deps.isBeingDeleted,
    requestId,
  );
  if (blocked) return blocked;

  switch (event.routeKey) {
    case 'GET /me/jobs': {
      const query = jobsPageQuery.safeParse(event.queryStringParameters ?? {});
      if (!query.success) return validationProblem(query.error, requestId);
      const { limit, cursor, view, sponsor } = query.data;
      if (view === 'put_aside') return putAsidePage(caller, limit, cursor, deps, requestId);
      const page = await deps.repo.list(caller.userId, limit, cursor, view);
      return json(200, {
        // #399: filtered within the page, so a page can hold fewer than `limit` (even none) and
        // still have a next one.
        // #1037: `all` has the hidden jobs too, but never one put aside: its own view has those.
        jobs: page.items
          .filter((j) => !j.putAside && passesSponsorFilter(sponsorshipOf(j).sponsorship, sponsor))
          .map(jobSummary),
        ...(page.next !== undefined ? { nextCursor: page.next } : {}),
      });
    }
    case 'GET /me/companies': {
      const query = companiesPageQuery.safeParse(event.queryStringParameters ?? {});
      if (!query.success) return validationProblem(query.error, requestId);
      const { limit, cursor } = query.data;
      let after: RankedJob | undefined;
      if (cursor !== undefined) {
        const decoded = rankedJobSchema.safeParse(decodeCursor(cursor));
        if (!decoded.success) return validationProblem(decoded.error, requestId);
        after = toRankedJob(decoded.data);
      }
      return json(200, await companiesPage(caller.userId, limit, after, deps));
    }
    case 'GET /me/jobs/{jobId}': {
      const id = jobIdSchema.safeParse(event.pathParameters?.jobId);
      if (!id.success) return validationProblem(id.error, requestId);
      const job = await deps.repo.get(caller.userId, id.data);
      if (!job) return problem(404, 'Not found', { requestId });
      // The extension's view has no apply page: no catalog reads, never a write.
      if (!caller.webScope) return json(200, toView(job));
      if (!isBrought(job)) {
        const facts = job.catalogRef ? catalogFacts(job, deps) : undefined;
        const fit = await skillsAndFit(job, facts, deps);
        return json(200, { ...jobView(job), ...(await facts), ...fit });
      }
      // #385: a brought job whose match is gone carries no apply page from it: hidden now, and,
      // when the posting itself is gone for good (not a board paused for now), removed from the
      // job so every list shows it without (best effort; no sweep).
      const [{ final, ...match }, fit] = await Promise.all([
        catalogMatch(job, deps),
        skillsAndFit(job, undefined, deps),
      ]);
      const gone = match.catalogMatch !== undefined && 'gone' in match.catalogMatch;
      // Not checkable now (catalog off or unreadable): its apply page is hidden too, kept.
      const unread = match.catalogMatch !== undefined && 'unread' in match.catalogMatch;
      if (gone && final && job.applyUrl !== undefined && job.catalogRef) {
        await deps.repo
          .dropMatchedApply(caller.userId, job.jobId, job.catalogRef)
          .catch((error) => {
            logger.warn('Gone match apply page not removed', { error: error as Error });
          });
      }
      return json(200, {
        ...jobView(gone || unread ? withoutApply(job) : job),
        ...match,
        ...fit,
      });
    }
    case 'DELETE /me/jobs/{jobId}/catalog-ref': {
      // #385: the web app only (an extension token never reaches it: not in EXTENSION_API_ROUTES).
      if (!caller.webScope) return problem(403, 'Forbidden', { requestId });
      const id = jobIdSchema.safeParse(event.pathParameters?.jobId);
      if (!id.success) return validationProblem(id.error, requestId);
      const result = await deps.repo.removeCatalogRef(
        caller.userId,
        id.data,
        deps.audit('job.match_removed', { type: 'job', id: id.data }, 'Catalog match removed'),
        // #518: an apply made under the match leaves its board's cooldown.
        deps.applications,
      );
      if (result.kind === 'not-found') return problem(404, 'Not found', { requestId });
      if (result.kind === 'no-match') {
        return problem(409, 'No match', {
          detail: 'This job is not matched to another posting.',
          code: 'no-match',
          requestId,
          job: jobView(result.job),
        });
      }
      return json(200, jobView(result.job));
    }
    case 'GET /me/matches': {
      const query = matchesQuery.safeParse(event.queryStringParameters ?? {});
      if (!query.success) return validationProblem(query.error, requestId);
      const { sponsor, picks } = query.data;
      return json(
        200,
        picks
          ? await latestPicks(caller.userId, deps, sponsor)
          : await matches(caller, deps, sponsor),
      );
    }
    case 'GET /me/employer-links': {
      // #634: the web app adds the person's keywords, and asks only for a search in the US,
      // (#558) GB or (#559) IN.
      const query = employerLinksQuery.safeParse(event.queryStringParameters ?? {});
      if (!query.success) return validationProblem(query.error, requestId);
      return json(200, await stageEmployerLinks(query.data.offset, deps, query.data.country));
    }
    case 'GET /me/applications': {
      const query = applicationsPageQuery.safeParse(event.queryStringParameters ?? {});
      if (!query.success) return validationProblem(query.error, requestId);
      const { limit, cursor } = query.data;
      let after: AppliedCursor | undefined;
      if (cursor !== undefined) {
        const decoded = applicationsCursor.safeParse(decodeCursor(cursor));
        if (!decoded.success) return validationProblem(decoded.error, requestId);
        after = decoded.data;
      }
      const page = await deps.repo.listApplied(caller.userId, limit, after);
      return json(200, {
        jobs: page.items.map((j) => ({
          ...jobSummary(j),
          ...(caller.webScope ? webOnlyOf(j) : {}),
        })),
        ...(page.next !== undefined ? { nextCursor: encodeCursor(page.next) } : {}),
      });
    }
    case 'PUT /me/jobs/{jobId}/stage': {
      const id = jobIdSchema.safeParse(event.pathParameters?.jobId);
      if (!id.success) return validationProblem(id.error, requestId);
      const raw = parseJsonBody(event.body, event.isBase64Encoded);
      if (raw === undefined) return problem(400, 'Invalid JSON', { requestId });
      const body = jobStageBody.safeParse(raw);
      if (!body.success) return validationProblem(body.error, requestId);
      const { stage, from } = body.data;
      // Decision 0020: an extension token only records an application to a job at stage New (hidden
      // or closed too: the user really applied on the employer's site).
      if (
        !caller.webScope &&
        (stage !== EXTENSION_STAGE_CHANGE.stage || from !== EXTENSION_STAGE_CHANGE.from)
      ) {
        return problem(403, 'Forbidden', {
          detail: 'The extension can only mark a new job as applied. Change it in JobDeputy.',
          code: 'extension-stage',
          requestId,
        });
      }
      return changeStage(
        caller.userId,
        id.data,
        { stage, from },
        caller.webScope ? 'web' : 'extension',
        deps,
        requestId,
      );
    }
    case 'PUT /me/jobs/{jobId}/sent': {
      // #125: the web app only (an extension token never reaches it: not in EXTENSION_API_ROUTES).
      if (!caller.webScope) return problem(403, 'Forbidden', { requestId });
      const id = jobIdSchema.safeParse(event.pathParameters?.jobId);
      if (!id.success) return validationProblem(id.error, requestId);
      const raw = parseJsonBody(event.body, event.isBase64Encoded);
      if (raw === undefined) return problem(400, 'Invalid JSON', { requestId });
      const body = sentWithBody.safeParse(raw);
      if (!body.success) return validationProblem(body.error, requestId);
      const { resumeDocumentId: resume, coverLetterDocumentId: letter } = body.data;
      let result: SentResult;
      try {
        result = await deps.repo.setSentWith(
          caller.userId,
          id.data,
          {
            ...(resume !== undefined ? { resume } : {}),
            ...(letter !== undefined ? { letter } : {}),
          },
          deps.audit(
            'job.sent_changed',
            { type: 'job', id: id.data },
            'Sent with changed',
            // The versions now recorded ('none': none); never their contents.
            {
              ...(resume !== undefined ? { resume: resume ?? 'none' } : {}),
              ...(letter !== undefined ? { letter: letter ?? 'none' } : {}),
            },
          ),
        );
      } catch (error) {
        // Busy past the retries (another write on the job or a version): 409, try again.
        const busy = concurrentUpdateProblem(error, requestId);
        if (busy) return busy;
        throw error;
      }
      if (result.kind === 'not-found') return problem(404, 'Not found', { requestId });
      if (result.kind === 'not-applied') {
        return problem(409, 'Not applied', {
          detail: 'Mark this job as applied first.',
          code: 'not-applied',
          requestId,
          job: toView(result.job),
        });
      }
      if (result.kind === 'invalid') {
        return problem(400, 'Invalid version', {
          detail:
            result.field === 'resume'
              ? 'Choose a ready résumé tailored for this company.'
              : 'Choose a ready cover letter written for this job.',
          code: 'invalid-version',
          field: result.field === 'resume' ? 'resumeDocumentId' : 'coverLetterDocumentId',
          requestId,
        });
      }
      if (result.kind === 'conflict') {
        return problem(409, 'Conflict', {
          detail: 'This was changed elsewhere. Reload, then try again.',
          code: 'sent-changed',
          requestId,
          job: toView(result.job),
        });
      }
      return json(200, toView(result.job));
    }
    case 'PUT /me/jobs/{jobId}/follow-up': {
      // #555: the web app only, as `sent` above.
      if (!caller.webScope) return problem(403, 'Forbidden', { requestId });
      const id = jobIdSchema.safeParse(event.pathParameters?.jobId);
      if (!id.success) return validationProblem(id.error, requestId);
      const raw = parseJsonBody(event.body, event.isBase64Encoded);
      if (raw === undefined) return problem(400, 'Invalid JSON', { requestId });
      // #1037: a body with `putAside` is that alone, on this route so it needs none of its own.
      if (deps.putAside === true && Object.hasOwn(Object(raw), 'putAside')) {
        return changePutAside(caller.userId, id.data, raw, deps, requestId);
      }
      // #1021: a body with `note` is the note alone, on this route so it needs none of its own.
      const isNote = deps.applicationNotes === true && Object.hasOwn(Object(raw), 'note');
      const body = isNote ? applicationNoteBody.safeParse(raw) : followUpBody.safeParse(raw);
      if (!body.success) return validationProblem(body.error, requestId);
      const entity = { type: 'job', id: id.data };
      let result: FollowUpResult;
      try {
        result =
          'note' in body.data
            ? await deps.repo.setNote(
                caller.userId,
                id.data,
                body.data,
                // Never the text: only that it changed.
                deps.audit('job.note_changed', entity, 'Note changed'),
              )
            : await deps.repo.setFollowUp(
                caller.userId,
                id.data,
                body.data,
                // Never the contact: another person's details don't belong in the history.
                deps.audit('job.follow_up_changed', entity, 'Follow-up changed', {
                  on: body.data.on ?? 'default',
                }),
              );
      } catch (error) {
        const busy = concurrentUpdateProblem(error, requestId);
        if (busy) return busy;
        throw error;
      }
      if (result.kind === 'not-found') return problem(404, 'Not found', { requestId });
      if (result.kind === 'not-applied') {
        return problem(409, 'Not applied', {
          detail: 'Mark this job as applied first.',
          code: 'not-applied',
          requestId,
          job: jobView(result.job),
        });
      }
      if (result.kind === 'conflict') {
        return problem(409, 'Conflict', {
          detail: 'This was changed elsewhere. Reload, then try again.',
          code: isNote ? 'note-changed' : 'follow-up-changed',
          requestId,
          job: jobView(result.job),
        });
      }
      return json(200, jobView(result.job));
    }
    default:
      return problem(404, 'Not found', { requestId });
  }
}

/**
 * #1037: the jobs the person put aside (`GET /me/jobs?view=put_aside`), in key order; the web app's
 * alone, and only where the stage has it on.
 */
async function putAsidePage(
  caller: Pick<Caller, 'userId' | 'webScope'>,
  limit: number,
  cursor: string | undefined,
  deps: JobsDeps,
  requestId: string,
): Promise<HttpResponse> {
  if (!caller.webScope) return problem(403, 'Forbidden', { requestId });
  if (deps.putAside !== true) {
    return problem(400, 'Invalid request', { detail: 'Unknown view.', requestId });
  }
  const page = await deps.repo.listPutAside(caller.userId, limit, cursor);
  return json(200, {
    jobs: page.items.map((j) => ({ ...jobSummary(j), ...putAsideOf(j) })),
    ...(page.next !== undefined ? { nextCursor: page.next } : {}),
  });
}

/**
 * #1037: puts a job aside, says why, or brings it back (`PUT /me/jobs/{jobId}/follow-up` with
 * `putAside`; the web app only, checked by the route). Then its place at its company: given up at
 * once, or taken again as it was ranked. The place is a write of its own, after the job's: a failure
 * between the two is put right by trying again (each write is safe to repeat) or by the next crawl.
 */
async function changePutAside(
  userId: string,
  jobId: string,
  raw: unknown,
  deps: JobsDeps,
  requestId: string,
): Promise<HttpResponse> {
  const body = putAsideBody.safeParse(raw);
  if (!body.success) return validationProblem(body.error, requestId);
  const { putAside } = body.data;
  const entity = { type: 'job', id: jobId };
  try {
    // The history says that it happened, never why.
    const result = putAside
      ? await deps.repo.setPutAside(
          userId,
          jobId,
          putAside,
          deps.audit('job.put_aside', entity, 'Put aside'),
        )
      : await deps.repo.bringBack(
          userId,
          jobId,
          deps.audit('job.brought_back', entity, 'Brought back'),
          () => expiresAt(deps),
        );
    if (result.kind === 'not-found') return problem(404, 'Not found', { requestId });
    const { job } = result;
    if (result.kind === 'applied') {
      return problem(409, 'Applied', {
        detail: 'You applied to this job: change its stage instead.',
        code: 'already-applied',
        requestId,
        job: jobView(job),
      });
    }
    if (putAside) {
      // It is put aside whatever happens here: a place not freed now is by the next crawl.
      await deps.companies
        .setPlace(userId, job.companyKey, jobId, undefined)
        .catch((error: Error) => logger.warn('Place of a job put aside not freed', error));
    } else if (job.closedAt === undefined && !isHidden(job)) {
      await deps.companies.setPlace(userId, job.companyKey, jobId, placeOf(job));
    }
    return json(200, jobView(job));
  } catch (error) {
    const busy = concurrentUpdateProblem(error, requestId);
    if (busy) return busy;
    throw error;
  }
}

/** #1037: what a job is ranked by at its company, as the crawl and the scoring run rank it. */
function placeOf(job: Job) {
  return {
    p: job.filter?.priority ?? 0,
    ...(job.filter?.wordsOnly ? { w: true as const } : {}),
    ...(job.postedAt ? { t: job.postedAt } : {}),
    ...(job.relevance ? { s: job.relevance.score } : {}),
  };
}

/** "1 day", "30 days". */
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

let deps: JobsDeps | undefined;

export async function handler(event: Event, context: Context): Promise<HttpResponse> {
  logger.addContext(context);
  // #164: API Gateway's requestId (what the app shows and a report carries) on every line,
  // the helpers' loggers' too.
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}

/**
 * Moves a job to another stage, as the person saw it (`from`), with the audit entry naming the
 * client: the web app, the extension (only New to Applied, checked by the route) or (#122) an
 * MCP client on the person's confirmation in it. The extension's and MCP's answers show the
 * job's narrow view.
 *
 * Precondition: a `web` or `extension` caller comes through `route()`, which refuses every write
 * while the account is being deleted; an `mcp` caller is checked here. A new direct caller adds
 * its own check (or comes as `mcp`).
 */
export async function changeStage(
  userId: string,
  jobId: string,
  { stage, from }: { stage: JobStage; from: JobStage },
  client: 'web' | 'extension' | 'mcp',
  deps: JobsDeps,
  requestId: string,
  /** #237 (0027): an agent's change: its grant's write guard, and who to name in the audit. */
  agent?: AgentWrite,
  /**
   * #273 (record_application): the packet the person applied with, kept on the job and named in
   * the audit entry. Only for new → applied (the caller checks).
   */
  appliedPacket?: AppliedPacket,
): Promise<HttpResponse> {
  // The route refuses writes while the account is being deleted before it gets here; an MCP
  // client calls this directly, so it's refused here (nothing written after the deletion).
  if (client === 'mcp') {
    const blocked = await refuseWritesWhileDeleting(
      'PUT /me/jobs/{jobId}/stage',
      userId,
      deps.isBeingDeleted,
      requestId,
    );
    if (blocked) return blocked;
  }
  const view = client === 'web' ? jobView : extensionJobView;
  const streak = deps.autoApply
    ? autoApplyStageItem({
        repo: deps.autoApply,
        change: { stage, from },
        client,
        ...(agent ? { agent } : {}),
        ...(appliedPacket ? { appliedPacket } : {}),
        minGapSeconds: async () => (await deps.limits()).autoApplyMinGapSeconds,
      })
    : undefined;
  try {
    const result = await deps.repo.setStage(
      userId,
      jobId,
      { stage, from },
      deps.audit(
        'job.stage_changed',
        { type: 'job', id: jobId },
        `Stage ${from} → ${stage}`,
        // Which client moved it: the extension records applications too (#54 PR D).
        {
          from,
          stage,
          client,
          ...(agent ? { platform: agent.platform, grantId: agent.grantId } : {}),
          ...(appliedPacket
            ? { packetId: appliedPacket.packetId, confirmedBy: appliedPacket.confirmedBy }
            : {}),
        },
      ),
      () => expiresAt(deps),
      // Read only when applying or undoing: later stages never need the admin's limits.
      deps.applications.guard(userId, async () => {
        const limits = await deps.limits();
        return { limit: limits.applyCompanyLimit, days: limits.applyCooldownDays };
      }),
      // Only an agent's change carries a guard (a person's call is unchanged), (#273) only
      // record_application a packet, and (#248) only a change that moves a streak its item.
      ...trimmed([agent?.guard, appliedPacket, streak] as const),
    );
    if (result.kind === 'cooling-down') {
      return problem(409, 'Cooling down', {
        detail: `You reached the limit of ${plural(result.limit, 'application')} to this company in ${plural(result.days, 'day')}.`,
        code: 'cooling-down',
        until: result.until,
        requestId,
        job: view(result.job),
      });
    }
    if (result.kind === 'not-found') return problem(404, 'Not found', { requestId });
    if (result.kind === 'conflict') {
      // With the job as it is now, so the app can show its real stage without asking again.
      return problem(409, 'Conflict', {
        detail: 'This job was changed elsewhere. Reload, then try again.',
        code: 'stage-changed',
        requestId,
        job: view(result.job),
      });
    }
    return json(200, view(result.job));
  } catch (error) {
    const busy = concurrentUpdateProblem(error, requestId);
    if (busy) return busy;
    throw error;
  }
}
