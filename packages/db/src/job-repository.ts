import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { BatchGetCommand, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  APPLIED_INDEX,
  type ApplicationNote,
  type ApplicationNoteBody,
  type BroughtOrigin,
  type EmployerSponsor,
  type FollowUp,
  type FollowUpBody,
  JOB_SUMMARY_FIELDS,
  type JobStage,
  type PutAside,
  type PutAsideReason,
} from '@jobdeputy/shared';
import type { AgentRating } from './agent-ratings.js';
import { type SentResult, versionFacts, versionMark } from './applied-versions.js';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { isConditionFailure } from './client.js';
import {
  type CompanyApplicationsRepository,
  cooldownKeys,
  type StageGuard,
} from './company-applications-repository.js';
import { type GrantGuardItem, withGrantGuard } from './grant-repository.js';
import type { JobKeywordsCache } from './tailoring-repository.js';
import { ConcurrentUpdateError, cancellationCodes, transactWrite } from './transact.js';

/**
 * `jobs` (docs/data-model.md §8, decision 0008): jobs found for the user. Keys: `userId`,
 * `jobId` (a hash of the posting's dedupe key), so a posting is stored once per user and
 * every re-crawl updates the same item.
 */

export interface JobLocation {
  text: string;
  city?: string;
  region?: string;
  country?: string;
}

/** What one crawl read about one posting (the posting group of the item). */
export interface JobPosting {
  jobId: string;
  dedupeKey: string;
  title: string;
  /**
   * The posting's page. Required for a crawled or catalog job; #385: a brought job has it only
   * when the person gave a link (theirs, never fetched).
   */
  jobUrl?: string;
  companyKey: string;
  locations: JobLocation[];
  /** Over what the crawl read, except the description (see `descriptionHash`). */
  contentHash: string;
  companyName?: string;
  applyUrl?: string;
  ats?: string;
  externalId?: string;
  workplace?: string;
  employmentType?: string;
  salary?: { min?: number; max?: number; currency: string; period: string };
  description?: string;
  descriptionTruncated?: boolean;
  /** Set with the description: a list without descriptions leaves both as they were. */
  descriptionHash?: string;
  postedAt?: string;
  extraction: { method: string; version: number };
  /** T08c: what the code filter and the company limit decided in this crawl. */
  fit?: JobFit;
  /**
   * #374: `catalog` when the crawl answered from the shared catalog instead of reading the site;
   * #385 `pasted` and #386 `agent`: a job the person (or their assistant) brought. Written only by
   * the crawl that made the item: how the job first reached the person.
   */
  origin?: 'catalog' | BroughtOrigin;
  /**
   * #374: the catalog job this one is (its key in `catalog-jobs`). #385: on a brought job, the
   * match the person can remove (`removeCatalogRef`).
   */
  catalogRef?: { boardKey: string; jobId: string };
  /**
   * #385, never stored: a brought job saved without looking in the catalog (off, paused, or not
   * readable): a match it already has is kept, not taken as gone.
   */
  matchUnchecked?: true;
  /**
   * #399: the job's text's word on visa sponsorship (`readItFacts`). With `sponsorshipTextRead`
   * (the text read now) no word removes a stored one; without it the stored word stays.
   */
  sponsorshipText?: 'offered' | 'not_offered';
  /** #399, never stored: the text was read for `sponsorshipText`. */
  sponsorshipTextRead?: true;
  /** #399: the employer's record, from the catalog job (`CatalogJob.sponsor`). */
  employerSponsor?: EmployerSponsor;
  /** #399, never stored: the catalog was looked in, so no record removes a stored one. */
  employerSponsorRead?: true;
}

/** T08c: the code filter's verdict, and why (docs/data-model.md §8). */
export interface JobFilterResult {
  state: 'candidate' | 'not_relevant';
  roleIds: string[];
  reasons: string[];
  priority: number;
  /** #760: its title only has the role's words, about something else (for ranking). */
  wordsOnly?: true;
  version: number;
}

export type LimitState = 'counted' | 'over_limit';

export interface JobFit {
  filter: JobFilterResult;
  /** Candidates only: shown within the company's limit, or not. */
  limitState?: LimitState;
}

/**
 * T08d: the LLM's score for the job and what it was scored on (docs/data-model.md §8). A
 * re-crawl scores the job again only when `inputsHash` changes.
 */
export interface JobRelevance {
  /** 0–100. */
  score: number;
  /** One of the user's roles, when one fits. */
  bestRoleId?: string;
  /** At most 3 short reasons, from the model. */
  reasons: string[];
  model: string;
  promptVersion: string;
  /** Over the job's content and description hashes, the profile, and the prompt version. */
  inputsHash: string;
  scoredAt: string;
}

/** T08d: what a scoring run decided for one job. */
export interface RelevanceDecision {
  jobId: string;
  /** Scored too low: the filter's verdict becomes `not_relevant` with these reasons. */
  hide?: { reasons: string[] };
  /** Otherwise: shown within its company's limit, or not. */
  limitState?: LimitState;
}

/**
 * Not listed: the filter dropped it, or the company limit did (T08c: these expire), or (#1037) the
 * person put it aside, which keeps it while its posting is open.
 */
export const isHidden = (job: {
  filter?: { state: string };
  limitState?: LimitState;
  putAside?: PutAside;
}) =>
  job.putAside !== undefined ||
  job.filter?.state === 'not_relevant' ||
  job.limitState === 'over_limit';

/**
 * #52, #125: the tailored résumé and cover letter applying to the job records: its newest of
 * each (`materials`). Also what an application packet hands an assistant (#273), so the packet
 * and the application name the same versions.
 */
export function appliedVersions(job: Pick<Job, 'materials'>): {
  resume?: string;
  letter?: string;
} {
  const resume = job.materials?.resumeDocumentId;
  const letter = job.materials?.coverLetterDocumentId;
  return {
    ...(resume !== undefined ? { resume } : {}),
    ...(letter !== undefined ? { letter } : {}),
  };
}

/**
 * #273: an application packet's evidence on the job it applied to (`usage` `PACKET#` as issued,
 * agent-packets.ts), and the recording: which grant recorded it, when, and the answer versions
 * then (#248 compares them with the packet's). `confirmedBy` `person`: the person's submit as the
 * assistant reported it, not verified by JobDeputy; `auto` (#249): an automatic application the
 * assistant sent under auto-apply (`autoApplyId` names its reservation), never in a streak.
 */
export interface AppliedPacket {
  packetId: string;
  issuedAt: string;
  grantId: string;
  platform: string;
  resumeDocumentId?: string;
  resumeReady?: boolean;
  coverLetterDocumentId?: string;
  letterReady?: boolean;
  questionsVersion?: number;
  applicantVersion?: number;
  /** The same versions when the apply was recorded (only where the packet had them). */
  questionsVersionAtRecord?: number;
  applicantVersionAtRecord?: number;
  confirmedBy: 'person' | 'auto';
  /** #249: the reservation an automatic application was recorded with. */
  autoApplyId?: string;
  recordedAt: string;
  /** The grant that recorded it (the person may have switched apps since the packet). */
  recordedGrantId: string;
  recordedPlatform: string;
}

/**
 * #248: an item for a stage change's own transaction, from the job as read and as it will be
 * saved (undefined: none). Read again on each try.
 */
export type StageSideItem = (
  before: Job,
  after: Job,
  at: Date,
) => Promise<NonNullable<TransactWriteCommandInput['TransactItems']>[number] | undefined>;

/** #52: the job's stage (`JOB_STAGES` in packages/shared). */
export type JobStatus = JobStage;

export { APPLIED_INDEX };

/** #51: a tailored version's score for this job (decision 0015). */
export interface JobMatch {
  resumeDocumentId: string;
  /** The tailored and base résumés' scores (null: no keyword that counts). */
  score: number | null;
  base: number | null;
  missing: string[];
  /** The score code's version (MATCH_SCORE_VERSION). */
  version: number;
  scoredAt: string;
}

export interface Job extends JobPosting {
  userId: string;
  type: 'job';
  /** Saved pages that currently list it; absent once none does (then `closedAt` is set). */
  sourceIds?: Set<string>;
  firstCrawlId: string;
  lastCrawlId: string;
  firstSeenAt: string;
  lastSeenAt: string;
  /** #374: when its content was read (now, or the catalog's read it was answered from). */
  lastReadAt?: string;
  closedAt?: string;
  filter?: JobFilterResult;
  limitState?: LimitState;
  /** T08d: the LLM's score, when it has scored the job. */
  relevance?: JobRelevance;
  /** #273: the person's assistant's own rating (save_ratings); never hides or orders a job. */
  agentRating?: AgentRating;
  /** #51: the job's keywords, cached by its description hash (TailoringRepository). */
  keywords?: JobKeywordsCache;
  /** #51: the score of the tailored résumé made for it, and that version. */
  match?: JobMatch;
  /** #51: the job's newest tailored résumé and (PR D) cover letter. */
  materials?: { resumeDocumentId?: string; coverLetterDocumentId?: string };
  /** Epoch seconds: DynamoDB deletes the job after this (T08c, hidden or closed and untouched). */
  ttl?: number;
  status: JobStatus;
  /** #52: when the user said they applied (kept through later stages; removed on undo). */
  appliedAt?: string;
  /** #52: when the stage last changed. */
  stageAt?: string;
  /** #52: the tailored résumé the job had when the user applied (`materials.resumeDocumentId`). */
  appliedResumeId?: string;
  /** #125: the cover letter the job had when the user applied (`materials.coverLetterDocumentId`). */
  appliedCoverLetterId?: string;
  /** #555: when to follow up and the person's contact there (removed on undo). */
  followUp?: FollowUp;
  /** #1021: the person's own note on the application (removed on undo). Only the web app reads it. */
  note?: ApplicationNote;
  /**
   * #1037: the person put it aside ("Not for me"), and why if they said. Their own field: only they
   * write it, and only a `new` job has one (applying removes it).
   */
  putAside?: PutAside;
  /**
   * #273: the application packet an assistant applied with (record_application), copied from
   * `usage` `PACKET#` when the apply is recorded: the evidence #248's streak compares, kept as
   * long as the job (the packet's record expires after 30 days). Removed on undo.
   */
  appliedPacket?: AppliedPacket;
  /** #551: the picks day the job was one of the person's daily top 3 (absent: it never was). */
  pickedOn?: string;
  starred: boolean;
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
}

/**
 * Optional posting fields a re-crawl sets when it read them and otherwise leaves alone:
 * a board's list can carry less than the posting itself (T08 fills in descriptions,
 * Workday places), so a missing field is not evidence it went away.
 */
const OPTIONAL_POSTING = [
  'companyName',
  'applyUrl',
  'ats',
  'externalId',
  'workplace',
  'employmentType',
  'salary',
  'description',
  'descriptionTruncated',
  'descriptionHash',
  'postedAt',
  'catalogRef',
  'sponsorshipText',
  'employerSponsor',
] as const;

export interface SaveContext {
  sourceId: string;
  crawlId: string;
  /** T08c: epoch seconds a job hidden now is deleted at (kept if it was already hidden). */
  expiresAt?: number;
  /**
   * #374: an answer from the catalog, as its read at `readAt` (its last whole read; absent for a
   * held posting it never read whole). It creates a job, and changes or reopens one only if it
   * was neither read nor closed after `readAt`: an older read never undoes a newer one.
   */
  asOf?: { readAt?: string };
}

/** #374: what the person holds of a job, for weighing an answer from the catalog against it. */
export interface JobSighting {
  closedAt?: string;
  /** When its content was last read (absent before #374: `lastSeenAt` then). */
  readAt: string;
}

/** A job a crawl closed, so its company's shown list can free its place. */
export interface ClosedJob {
  jobId: string;
  companyKey: string;
}

export interface SaveStats {
  /** Jobs the crawl read (after duplicates within it were removed). */
  found: number;
  /** Not stored before. */
  created: number;
  /** Stored before, and what the user reads changed. */
  updated: number;
  /**
   * #385: jobs this crawl made, a retry of it too (`created` counts only the attempt that wrote
   * them first). Absent when none.
   */
  madeHere?: number;
}

/** #52: the result of a stage change; `conflict` carries the job as it is now. */
export type StageResult =
  | { kind: 'ok'; job: Job }
  | { kind: 'not-found' }
  | { kind: 'conflict'; job: Job }
  /** #52 PR E: applying is refused while the company cools down, until this time. */
  | { kind: 'cooling-down'; job: Job; until: string; limit: number; days: number };

/** Tries of a stage change whose company cooldown item changed meanwhile, then 409 "try again". */
export const STAGE_GUARD_ATTEMPTS = 3;

/** #52: where a page of the applications index ends. */
export interface AppliedCursor {
  jobId: string;
  appliedAt: string;
}

/** Writes at the same time while saving one crawl's jobs: fast, and gentle on the table. */
export const SAVE_CONCURRENCY = 10;
/** #555, #1021: what `setFollowUp` or `setNote` did; with the job as it is now. */
export type FollowUpResult =
  | { kind: 'ok'; job: Job }
  | { kind: 'not-found' }
  | { kind: 'not-applied'; job: Job }
  | { kind: 'conflict'; job: Job };

/** #1037: what `putAside` did; `applied`: the job has its own stages, so it can't be put aside. */
export type PutAsideResult =
  | { kind: 'ok'; job: Job }
  | { kind: 'not-found' }
  | { kind: 'applied'; job: Job };

/** #1037: pages of a person's jobs (1 MB each) read for one page of those they put aside. */
export const PUT_ASIDE_READS = 5;

/** #49: the fields a list of jobs shows (`JOB_SUMMARY_FIELDS` in packages/shared). */
export const SUMMARY_FIELDS = JOB_SUMMARY_FIELDS satisfies readonly (keyof Job)[];

export type JobSummaryItem = Pick<Job, (typeof SUMMARY_FIELDS)[number]> &
  Partial<Pick<Job, 'description'>>;

/** DynamoDB's limit of keys per BatchGetItem. */
const BATCH_GET_MAX = 100;
const BATCH_GET_ATTEMPTS = 4;

/**
 * #374: an answer from the catalog as of `readAt` writes a job only if it is new, or was neither
 * read nor closed after `readAt` (an item from before #374 has `lastSeenAt` only). A close dated
 * `readAt` was made by an answer of that same read (`closeMissing`): it may open it again.
 */
function asOfCondition(
  asOf: { readAt?: string },
  names: Record<string, string>,
  values: Record<string, unknown>,
): string {
  if (asOf.readAt === undefined) return 'attribute_not_exists(userId)';
  names['#lastReadAt'] = 'lastReadAt';
  names['#lastSeenAt'] = 'lastSeenAt';
  values[':readAt'] = asOf.readAt;
  const notReadAfter =
    '(#lastReadAt <= :readAt OR (attribute_not_exists(#lastReadAt) AND #lastSeenAt <= :readAt))';
  return `attribute_not_exists(userId) OR (${notReadAfter} AND (attribute_not_exists(#closedAt) OR #closedAt <= :readAt))`;
}

export class JobRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
    /**
     * #125: the documents table. Set, a stage change also marks the versions it records
     * (`appliedJobIds`), in the same transaction, so pruning keeps them.
     */
    private readonly options: { documentsTable?: string } = {},
  ) {}

  /**
   * Creates or updates each job, one idempotent update per job (a retried crawl writes
   * the same values again). Never overwrites the user's own fields (`status`,
   * `starred`, `note`, `putAside`), and never removes a field this crawl did not read.
   */
  async save(userId: string, jobs: JobPosting[], context: SaveContext): Promise<SaveStats> {
    const stats: SaveStats = { found: jobs.length, created: 0, updated: 0 };
    const now = this.now().toISOString();
    let next = 0;
    const lane = async () => {
      while (next < jobs.length) {
        const job = jobs[next++] as JobPosting;
        const { outcome, made } = await this.saveOne(userId, job, context, now);
        if (made) stats.madeHere = (stats.madeHere ?? 0) + 1;
        if (outcome === 'created') stats.created += 1;
        else if (outcome === 'updated') stats.updated += 1;
      }
    };
    await Promise.all(Array.from({ length: Math.min(SAVE_CONCURRENCY, jobs.length) }, lane));
    return stats;
  }

  private async saveOne(
    userId: string,
    job: JobPosting,
    context: SaveContext,
    now: string,
  ): Promise<{ outcome: 'created' | 'updated' | 'unchanged'; made: boolean }> {
    // Every attribute name goes through a placeholder: several are reserved words
    // (`status`, `type`, `name`, …), and a mocked client cannot tell.
    const names: Record<string, string> = {};
    const values: Record<string, unknown> = {};
    const set: string[] = [];
    const bind = (attribute: string, value: unknown, onlyIfMissing = false) => {
      const i = set.length;
      names[`#a${i}`] = attribute;
      values[`:v${i}`] = value;
      set.push(onlyIfMissing ? `#a${i} = if_not_exists(#a${i}, :v${i})` : `#a${i} = :v${i}`);
    };

    bind('type', 'job');
    bind('dedupeKey', job.dedupeKey);
    bind('title', job.title);
    // #385: a brought job without the person's link has none.
    if (job.jobUrl !== undefined) bind('jobUrl', job.jobUrl);
    bind('companyKey', job.companyKey);
    bind('contentHash', job.contentHash);
    bind('extraction', job.extraction);
    // Required, but a list may name no places ("3 Locations"): keep ones read before.
    bind('locations', job.locations, job.locations.length === 0);
    // #385: a brought job's match is its own write (below): one the person removed stays removed.
    const brought = job.origin === 'pasted' || job.origin === 'agent';
    for (const field of OPTIONAL_POSTING) {
      // #399: as is the match's employer record, which follows the match.
      if (
        brought &&
        (field === 'catalogRef' || field === 'applyUrl' || field === 'employerSponsor')
      ) {
        continue;
      }
      if (job[field] !== undefined) bind(field, job[field]);
    }
    bind('lastCrawlId', context.crawlId);
    bind('lastSeenAt', now);
    // #374: when its content was read: now, or the catalog's read it was answered from.
    const readAt = context.asOf ? context.asOf.readAt : now;
    if (readAt !== undefined) bind('lastReadAt', readAt);
    bind('updatedAt', now);
    bind('schemaVersion', 1);
    bind('firstCrawlId', context.crawlId, true);
    bind('firstSeenAt', now, true);
    bind('createdAt', now, true);
    bind('status', 'new', true);
    bind('starred', false, true);

    // Seen again: open (T07c closes jobs a complete crawl no longer lists).
    const remove = ['#closedAt'];
    // #399: each signal read now and saying nothing: the one stored goes; one not read stays.
    if (job.sponsorshipText === undefined && job.sponsorshipTextRead) {
      names['#sponsorshipText'] = 'sponsorshipText';
      remove.push('#sponsorshipText');
    }
    if (job.employerSponsor === undefined && job.employerSponsorRead && !brought) {
      names['#employerSponsor'] = 'employerSponsor';
      remove.push('#employerSponsor');
    }
    // #385: brought again without a link: the earlier link goes (the person's own, as given now).
    if (brought && job.jobUrl === undefined) {
      names['#jobUrl'] = 'jobUrl';
      remove.push('#jobUrl');
    }
    const { fit } = job;
    const hides = fit !== undefined && isHidden(fit) && context.expiresAt !== undefined;
    if (fit) {
      bind('filter', fit.filter);
      if (fit.limitState) bind('limitState', fit.limitState);
      else {
        names['#limitState'] = 'limitState';
        remove.push('#limitState');
      }
      // Hidden: expires 7 days after it was first hidden, not after every crawl. Shown: kept.
      if (hides) bind('ttl', context.expiresAt, true);
      else if (!isHidden(fit)) {
        names['#ttl'] = 'ttl';
        remove.push('#ttl');
      }
    }

    names['#sourceIds'] = 'sourceIds';
    names['#closedAt'] = 'closedAt';
    values[':source'] = new Set([context.sourceId]);

    let res: { Attributes?: Record<string, unknown> | undefined };
    try {
      res = await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, jobId: job.jobId },
          UpdateExpression: `SET ${set.join(', ')} ADD #sourceIds :source REMOVE ${remove.join(', ')}`,
          ...(context.asOf
            ? { ConditionExpression: asOfCondition(context.asOf, names, values) }
            : {}),
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          // #1037: a job hidden now needs to know whether the person put it aside (the whole item
          // before the write: this one never touches that field).
          ReturnValues: hides ? 'ALL_OLD' : 'UPDATED_OLD',
        }),
      );
    } catch (error) {
      if (!context.asOf || !isConditionFailure(error)) throw error;
      // Read or closed after the catalog's read: left as it is. A retry of the crawl that made
      // the item is refused too when nothing may be changed: its origin is still written.
      await this.writeOrigin(userId, job, context);
      return { outcome: 'unchanged', made: false };
    }
    // `type` is set on every save: no old value means the item did not exist.
    const old = res.Attributes;
    // #374: how the job first reached the person, only when this crawl made the item (a retry of
    // that crawl too); a crawl's job has none (data-model §8). A job a crawl saved first and the
    // catalog answers later stays a crawl's.
    if (old?.firstCrawlId === undefined || old.firstCrawlId === context.crawlId) {
      await this.writeOrigin(userId, job, context);
    }
    if (brought && job.catalogRef !== undefined) await this.writeMatch(userId, job);
    // #385: brought again with no match now: the old match, and the apply page it gave, go.
    else if (brought && job.matchUnchecked === undefined) await this.dropMatch(userId, job.jobId);
    // A job the user acted on is their history: never expired by the filter (T09 sets status).
    // #1037: nor one they put aside while its posting is open, or a later crawl would offer it anew.
    if (
      hides &&
      old?.status !== undefined &&
      (old.status !== 'new' || old.putAside !== undefined)
    ) {
      await this.client
        .send(
          new UpdateCommand({
            TableName: this.table,
            Key: { userId, jobId: job.jobId },
            UpdateExpression: 'REMOVE #ttl',
            ConditionExpression:
              'attribute_exists(userId) AND (#status <> :new OR (attribute_exists(putAside) AND attribute_not_exists(closedAt)))',
            ExpressionAttributeNames: { '#ttl': 'ttl', '#status': 'status' },
            ExpressionAttributeValues: { ':new': 'new' },
          }),
        )
        .catch((error) => {
          if (!isConditionFailure(error)) throw error;
        });
    }
    if (old?.type === undefined) return { outcome: 'created', made: true };
    // A retry of the crawl that made it: made here (#385), though not new now.
    const made = old.firstCrawlId === context.crawlId;
    const changed =
      old.contentHash !== job.contentHash ||
      (job.descriptionHash !== undefined && old.descriptionHash !== job.descriptionHash);
    return { outcome: changed ? 'updated' : 'unchanged', made };
  }

  /**
   * #385: a brought job's match and the apply page it gives, unless the person removed a match
   * from this job (`matchRemoved`): bringing it again never puts one back. #518: nor once it was
   * applied to (`appliedAt`): it keeps the match it was applied under, whose board's cooldown
   * item holds its entry (the person can still remove it). Refused, the rest of the save stands.
   */
  private async writeMatch(userId: string, job: JobPosting) {
    const names: Record<string, string> = {
      '#ref': 'catalogRef',
      '#apply': 'applyUrl',
      '#removed': 'matchRemoved',
      '#appliedAt': 'appliedAt',
    };
    await this.client
      .send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, jobId: job.jobId },
          // #399: the match's employer record with it, or none.
          UpdateExpression: [
            `SET #ref = :ref${job.applyUrl !== undefined ? ', #apply = :apply' : ''}${
              job.employerSponsor !== undefined ? ', #sponsor = :sponsor' : ''
            }`,
            [
              ...(job.applyUrl === undefined ? ['#apply'] : []),
              ...(job.employerSponsor === undefined ? ['#sponsor'] : []),
            ]
              .join(', ')
              .replace(/^(.+)$/, 'REMOVE $1'),
          ]
            .filter(Boolean)
            .join(' '),
          ConditionExpression:
            'attribute_exists(userId) AND attribute_not_exists(#removed) AND attribute_not_exists(#appliedAt)',
          ExpressionAttributeNames: { ...names, '#sponsor': 'employerSponsor' },
          ExpressionAttributeValues: {
            ':ref': job.catalogRef,
            ...(job.applyUrl !== undefined ? { ':apply': job.applyUrl } : {}),
            ...(job.employerSponsor !== undefined ? { ':sponsor': job.employerSponsor } : {}),
          },
        }),
      )
      .catch((error) => {
        if (!isConditionFailure(error)) throw error;
      });
  }

  /**
   * #385: a brought job brought again with no match: its old match and the apply page it gave go.
   * #518: not once it was applied to (as `writeMatch`). Refused, the rest of the save stands.
   */
  private async dropMatch(userId: string, jobId: string) {
    await this.client
      .send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, jobId },
          // #399: and the match's employer record.
          UpdateExpression: 'REMOVE #ref, #apply, #sponsor',
          ConditionExpression: 'attribute_exists(#ref) AND attribute_not_exists(#appliedAt)',
          ExpressionAttributeNames: {
            '#ref': 'catalogRef',
            '#apply': 'applyUrl',
            '#sponsor': 'employerSponsor',
            '#appliedAt': 'appliedAt',
          },
        }),
      )
      .catch((error) => {
        if (!isConditionFailure(error)) throw error;
      });
  }

  /** #374: the job's origin, only on the item this crawl made (its condition checks that). */
  private async writeOrigin(userId: string, job: JobPosting, context: SaveContext) {
    if (job.origin === undefined) return;
    await this.client
      .send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, jobId: job.jobId },
          UpdateExpression: 'SET #origin = :origin',
          ConditionExpression: '#first = :crawl AND attribute_not_exists(#origin)',
          ExpressionAttributeNames: { '#origin': 'origin', '#first': 'firstCrawlId' },
          ExpressionAttributeValues: { ':origin': job.origin, ':crawl': context.crawlId },
        }),
      )
      .catch((error) => {
        if (!isConditionFailure(error)) throw error;
      });
  }

  /**
   * T07c: jobs this source listed before and a complete crawl of it no longer lists. The
   * source is removed from each job's `sourceIds`; a job no saved page lists any more is
   * closed (`closedAt`). Safe to repeat, and to race a crawl of another source that lists
   * the job again: closing requires `sourceIds` to still be empty. T08c: a closed job the
   * user never acted on (`status` `new`) expires at `expiresAt`. Returns the jobs closed.
   */
  async closeMissing(
    userId: string,
    sourceId: string,
    jobIds: string[],
    expiresAt?: number,
    /** #374: an answer from the catalog closes as of its read, not of the crawl's clock. */
    closedAt?: string,
  ): Promise<ClosedJob[]> {
    const now = this.now().toISOString();
    const closed: ClosedJob[] = [];
    let next = 0;
    const lane = async () => {
      while (next < jobIds.length) {
        const jobId = jobIds[next++] as string;
        const job = await this.dropSource(userId, sourceId, jobId, now, expiresAt, closedAt);
        if (job) closed.push(job);
      }
    };
    await Promise.all(Array.from({ length: Math.min(SAVE_CONCURRENCY, jobIds.length) }, lane));
    return closed;
  }

  /** Returns the job when this closed it, or nothing when it was not closed now. */
  private async dropSource(
    userId: string,
    sourceId: string,
    jobId: string,
    now: string,
    expiresAt?: number,
    closedAt: string = now,
  ): Promise<ClosedJob | undefined> {
    try {
      const res = await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, jobId },
          // An empty set is removed, so `sourceIds` is gone when no source lists the job.
          UpdateExpression: 'DELETE #sourceIds :source SET updatedAt = :now',
          ConditionExpression: 'attribute_exists(userId)',
          ExpressionAttributeNames: { '#sourceIds': 'sourceIds' },
          ExpressionAttributeValues: { ':source': new Set([sourceId]), ':now': now },
          ReturnValues: 'ALL_NEW',
        }),
      );
      const job = res.Attributes;
      if (job?.sourceIds !== undefined || job?.closedAt !== undefined) return undefined;
      // Untouched by the user: expires (kept sooner if it was already hidden). Else kept.
      // #52: the user can apply between the two writes, so the expiry also needs `new` now;
      // if that is what failed, it is closed without one.
      const close = (expires: boolean) =>
        this.client.send(
          new UpdateCommand({
            TableName: this.table,
            Key: { userId, jobId },
            UpdateExpression: `SET #closedAt = :closedAt, updatedAt = :now${expires ? ', #ttl = if_not_exists(#ttl, :ttl)' : ''}`,
            ConditionExpression: `attribute_not_exists(#sourceIds) AND attribute_not_exists(#closedAt)${expires ? ' AND #status = :new' : ''}`,
            ...(expires ? { ReturnValuesOnConditionCheckFailure: 'ALL_OLD' as const } : {}),
            ExpressionAttributeNames: {
              '#sourceIds': 'sourceIds',
              '#closedAt': 'closedAt',
              ...(expires ? { '#ttl': 'ttl', '#status': 'status' } : {}),
            },
            ExpressionAttributeValues: {
              ':now': now,
              ':closedAt': closedAt,
              ...(expires ? { ':ttl': expiresAt, ':new': 'new' } : {}),
            },
          }),
        );
      const expires = expiresAt !== undefined && job?.status === 'new';
      try {
        await close(expires);
      } catch (error) {
        if (!expires || !isConditionFailure(error)) throw error;
        // Close it without an expiry only if the stage is what failed: a job listed again or
        // closed meanwhile would fail again (its item comes back raw, not unmarshalled).
        const old = (error as { Item?: Record<string, unknown> }).Item;
        if (!old || 'sourceIds' in old || 'closedAt' in old) return undefined;
        await close(false);
      }
      return { jobId, companyKey: String(job?.companyKey ?? '') };
    } catch (error) {
      // The job is gone, was listed again meanwhile, or is already closed.
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  /**
   * T08d3: jobs whose posting answered 404 or 410 while its board still lists it. Closed
   * like a job no page lists (a later crawl that lists it opens it again); untouched by
   * the user (`status` `new`), it expires at `expiresAt`. Returns the jobs closed now.
   */
  async closeGone(userId: string, jobIds: string[], expiresAt: number): Promise<ClosedJob[]> {
    const now = this.now().toISOString();
    const closed: ClosedJob[] = [];
    await this.eachJob(jobIds, async (jobId) => {
      try {
        const res = await this.client.send(
          new UpdateCommand({
            TableName: this.table,
            Key: { userId, jobId },
            UpdateExpression: 'SET #closedAt = :now, updatedAt = :now',
            ConditionExpression: 'attribute_exists(userId) AND attribute_not_exists(#closedAt)',
            ExpressionAttributeNames: { '#closedAt': 'closedAt' },
            ExpressionAttributeValues: { ':now': now },
            ReturnValues: 'ALL_NEW',
          }),
        );
        const job = res.Attributes;
        closed.push({ jobId, companyKey: String(job?.companyKey ?? '') });
        if (job?.status !== 'new') return;
        await this.client.send(
          new UpdateCommand({
            TableName: this.table,
            Key: { userId, jobId },
            UpdateExpression: 'SET #ttl = if_not_exists(#ttl, :ttl)',
            // Not when it was opened again or acted on meanwhile.
            ConditionExpression: '#closedAt = :now AND #status = :new',
            ExpressionAttributeNames: {
              '#ttl': 'ttl',
              '#closedAt': 'closedAt',
              '#status': 'status',
            },
            ExpressionAttributeValues: { ':ttl': expiresAt, ':now': now, ':new': 'new' },
          }),
        );
      } catch (error) {
        // Deleted, already closed, or changed meanwhile.
        if (!isConditionFailure(error)) throw error;
      }
    });
    return closed;
  }

  /**
   * T08c: jobs another crawl pushed out of their company's shown list. Hidden, so they
   * expire at `expiresAt` unless the user acted on them. Missing jobs are skipped.
   */
  async markOverLimit(userId: string, jobIds: string[], expiresAt: number): Promise<void> {
    await this.eachJob(jobIds, (jobId) =>
      this.hideOrShow(userId, jobId, { set: { limitState: 'over_limit' } }, expiresAt),
    );
  }

  /**
   * T08d: applies a scoring run's decisions. A job scored too low gets the filter's
   * `not_relevant` verdict; the others their place in the company's limit. Hidden jobs
   * expire at `expiresAt` unless the user acted on them (T08c's rule); shown ones never
   * expire. Missing jobs are skipped; repeating is harmless.
   */
  async applyRelevance(
    userId: string,
    decisions: RelevanceDecision[],
    expiresAt: number,
  ): Promise<void> {
    const byId = new Map(decisions.map((d) => [d.jobId, d]));
    await this.eachJob([...byId.keys()], (jobId) => {
      const d = byId.get(jobId) as RelevanceDecision;
      if (d.hide) {
        return this.hideOrShow(
          userId,
          jobId,
          {
            set: { 'filter.state': 'not_relevant', 'filter.reasons': d.hide.reasons },
            remove: ['limitState'],
          },
          expiresAt,
        );
      }
      if (d.limitState === 'over_limit') {
        return this.hideOrShow(userId, jobId, { set: { limitState: 'over_limit' } }, expiresAt);
      }
      return this.hideOrShow(userId, jobId, {
        set: { limitState: 'counted' },
        remove: ['ttl'],
      });
    });
  }

  /** Runs `write` for each job, SAVE_CONCURRENCY at a time. */
  private async eachJob(jobIds: string[], write: (jobId: string) => Promise<void>) {
    let next = 0;
    const lane = async () => {
      while (next < jobIds.length) await write(jobIds[next++] as string);
    };
    await Promise.all(Array.from({ length: Math.min(SAVE_CONCURRENCY, jobIds.length) }, lane));
  }

  /**
   * Sets (and removes) fields on an existing job. With `expiresAt` the job is hidden: it
   * expires then if the user never acted on it (`status` `new`), else it is kept. Missing
   * jobs are skipped. Paths like `filter.state` set one field of a map.
   */
  private async hideOrShow(
    userId: string,
    jobId: string,
    change: { set: Record<string, unknown>; remove?: string[] },
    expiresAt?: number,
  ): Promise<void> {
    const names: Record<string, string> = {};
    const values: Record<string, unknown> = { ':now': this.now().toISOString() };
    const path = (field: string) =>
      field
        .split('.')
        .map((part) => {
          names[`#${part}`] = part;
          return `#${part}`;
        })
        .join('.');
    const sets = Object.entries(change.set).map(([field, value], i) => {
      values[`:v${i}`] = value;
      return `${path(field)} = :v${i}`;
    });
    sets.push('updatedAt = :now');
    const removes = (change.remove ?? []).map(path);
    for (const expires of expiresAt === undefined ? [false] : [true, false]) {
      try {
        await this.client.send(
          new UpdateCommand({
            TableName: this.table,
            Key: { userId, jobId },
            UpdateExpression: `SET ${[...sets, ...(expires ? ['#ttl = if_not_exists(#ttl, :ttl)'] : [])].join(', ')}${removes.length > 0 ? ` REMOVE ${removes.join(', ')}` : ''}`,
            ConditionExpression: expires
              ? // #1037: nor one the person put aside: it stays while its posting is open.
                'attribute_exists(userId) AND #status = :new AND attribute_not_exists(putAside)'
              : 'attribute_exists(userId)',
            // Only the names this try uses: DynamoDB refuses one given and not used.
            ExpressionAttributeNames: {
              ...names,
              ...(expires ? { '#ttl': 'ttl', '#status': 'status' } : {}),
            },
            ExpressionAttributeValues: {
              ...values,
              ...(expires ? { ':ttl': expiresAt, ':new': 'new' } : {}),
            },
          }),
        );
        return;
      } catch (error) {
        // Not `new`, or put aside (the user acted on it): change it without an expiry. Gone: skip.
        if (!isConditionFailure(error)) throw error;
      }
    }
  }

  /** T08d: the given jobs (missing ones left out), read consistently. */
  async getMany(userId: string, jobIds: string[]): Promise<Job[]> {
    return (await this.batchGet(userId, jobIds, { ConsistentRead: true })) as unknown as Job[];
  }

  /**
   * #49: what a list shows of these jobs (`SUMMARY_FIELDS`: no description, no internal fields),
   * strongly consistent: the web app reads the list again the moment a crawl ends, and must see
   * the jobs it closed or hid. (A projection saves bytes, not read units.) Missing jobs are left out.
   */
  async getSummaries(userId: string, jobIds: string[]): Promise<JobSummaryItem[]> {
    const names = Object.fromEntries(SUMMARY_FIELDS.map((field, i) => [`#s${i}`, field]));
    return (await this.batchGet(userId, jobIds, {
      ConsistentRead: true,
      ProjectionExpression: Object.keys(names).join(', '),
      ExpressionAttributeNames: names,
    })) as unknown as JobSummaryItem[];
  }

  /**
   * #374: the person's own jobs among these, with when each was read and closed. Read
   * consistently: a crawl of the site just before may have read them again.
   */
  async sightings(userId: string, jobIds: string[]): Promise<Map<string, JobSighting>> {
    const found = await this.batchGet(userId, jobIds, {
      ProjectionExpression: 'jobId, closedAt, lastSeenAt, lastReadAt',
      ConsistentRead: true,
    });
    return new Map(
      found.map((j) => [
        String(j.jobId),
        {
          readAt: String(j.lastReadAt ?? j.lastSeenAt),
          ...(j.closedAt !== undefined ? { closedAt: String(j.closedAt) } : {}),
        },
      ]),
    );
  }

  /**
   * #1037: which of these jobs the person put aside: a ranking gives them no place at their company.
   * Read consistently: one put aside just before must not take its place back.
   */
  async putAsideAmong(userId: string, jobIds: string[]): Promise<Set<string>> {
    const found = await this.batchGet(userId, jobIds, {
      ProjectionExpression: 'jobId, putAside',
      ConsistentRead: true,
    });
    return new Set(found.filter((j) => j.putAside !== undefined).map((j) => String(j.jobId)));
  }

  /** T08d3: which of these jobs already have a description (missing jobs have none). */
  async withDescription(userId: string, jobIds: string[]): Promise<Set<string>> {
    const found = await this.batchGet(userId, jobIds, {
      ProjectionExpression: 'jobId, descriptionHash',
    });
    return new Set(
      found.filter((j) => j.descriptionHash !== undefined).map((j) => String(j.jobId)),
    );
  }

  private async batchGet(
    userId: string,
    jobIds: string[],
    options: {
      ConsistentRead?: boolean;
      ProjectionExpression?: string;
      ExpressionAttributeNames?: Record<string, string>;
    },
  ): Promise<Record<string, unknown>[]> {
    const found: Record<string, unknown>[] = [];
    for (let i = 0; i < jobIds.length; i += BATCH_GET_MAX) {
      let keys: Record<string, unknown>[] = jobIds
        .slice(i, i + BATCH_GET_MAX)
        .map((jobId) => ({ userId, jobId }));
      for (let attempt = 1; keys.length > 0; attempt++) {
        if (attempt > BATCH_GET_ATTEMPTS) throw new Error('jobs not read after retries');
        const res = await this.client.send(
          new BatchGetCommand({ RequestItems: { [this.table]: { Keys: keys, ...options } } }),
        );
        found.push(...(res.Responses?.[this.table] ?? []));
        // Throttled reads come back unprocessed: wait a little and read them again.
        keys = res.UnprocessedKeys?.[this.table]?.Keys ?? [];
        if (keys.length > 0) await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
      }
    }
    return found;
  }

  async get(userId: string, jobId: string): Promise<Job | undefined> {
    const res = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { userId, jobId } }),
    );
    return res.Item as Job | undefined;
  }

  /**
   * One page of the user's jobs, in key order (stable, not by time: `jobId` is a hash).
   * `shown` (T08c) leaves out jobs the filter or the company limit hid, or (#1037) the person put
   * aside; then a page can
   * hold fewer than `limit` jobs (even none) and still have a next one. Sorting comes
   * with the interface (T09).
   */
  async list(
    userId: string,
    limit: number,
    after?: string,
    view: 'shown' | 'all' = 'all',
  ): Promise<{ items: Job[]; next?: string }> {
    const shown = view === 'shown';
    const res = await this.client.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'userId = :u',
        ...(shown
          ? {
              FilterExpression:
                '(attribute_not_exists(#filter.#state) OR #filter.#state <> :dropped) AND (attribute_not_exists(#limitState) OR #limitState <> :over) AND attribute_not_exists(putAside)',
              ExpressionAttributeNames: {
                '#filter': 'filter',
                '#state': 'state',
                '#limitState': 'limitState',
              },
            }
          : {}),
        ExpressionAttributeValues: {
          ':u': userId,
          ...(shown ? { ':dropped': 'not_relevant', ':over': 'over_limit' } : {}),
        },
        Limit: limit,
        ...(after !== undefined ? { ExclusiveStartKey: { userId, jobId: after } } : {}),
      }),
    );
    const last = res.LastEvaluatedKey?.jobId;
    return {
      items: (res.Items ?? []) as Job[],
      ...(typeof last === 'string' ? { next: last } : {}),
    };
  }

  /**
   * #52: moves a job to `stage`, if it is still at `from` (the stage the user saw), with its
   * audit entry in the same transaction. Leaving `new` records `appliedAt` and the tailored
   * résumé and cover letter the job has now; back to `new` (an undone apply) removes them. With
   * the documents table (#125), those versions are marked applied in the same transaction (the
   * mark removed on undo), so pruning never deletes them. A job the user
   * applied to never expires (`ttl` removed), whatever the filter said; undone, a closed or
   * hidden job expires at `expiresAt` again, as one never acted on (T08c).
   */
  async setStage(
    userId: string,
    jobId: string,
    change: { stage: JobStage; from: JobStage },
    audit: AuditWrite,
    /** Read only when needed: an undone apply on a closed or hidden job. */
    expiresAt: () => Promise<number>,
    /** #52 PR E: the company cooldown, written in the same transaction (or a refusal). */
    guard?: StageGuard,
    /**
     * #236 (0027): an agent's change carries its grant's write guard, last in the transaction;
     * GrantGuardError when the grant changed meanwhile.
     */
    grantGuard?: GrantGuardItem,
    /** #273: the packet the apply was made with (new → applied only), set on the job. */
    appliedPacket?: AppliedPacket,
    /**
     * #248: one more item for the same transaction, built from the job as read and as it will be
     * saved (auto-apply's streak); its failed condition reads everything again.
     */
    sideItem?: StageSideItem,
  ): Promise<StageResult> {
    // #125: versions found gone at the write (pruned between the read and the write): the
    // next try records and marks the others only. Not counted as guard tries (each leaves out
    // one more of the job's 2 versions), but all tries are capped: the job's versions can
    // change between tries.
    const gone = new Set<string>();
    for (let guardTries = 1, tries = 1; ; tries++) {
      if (tries > STAGE_GUARD_ATTEMPTS + 2) throw new ConcurrentUpdateError('applied versions');
      const result = await this.trySetStage(
        userId,
        jobId,
        change,
        audit,
        expiresAt,
        guard,
        gone,
        grantGuard,
        appliedPacket,
        sideItem,
      );
      if (result === 'guard-changed') {
        // The company's applications changed between the read and the write: read again.
        if (guardTries++ >= STAGE_GUARD_ATTEMPTS) throw new ConcurrentUpdateError('stage guard');
        continue;
      }
      if (typeof result === 'object' && 'gone' in result) {
        for (const id of result.gone) gone.add(id);
        continue;
      }
      // Something else on the job changed meanwhile (what it was sent with, its closed or
      // hidden state), not its stage: read it again (capped with the other tries).
      if (result === 'read-again') continue;
      return result;
    }
  }

  private async trySetStage(
    userId: string,
    jobId: string,
    change: { stage: JobStage; from: JobStage },
    audit: AuditWrite,
    expiresAt: () => Promise<number>,
    guard: StageGuard | undefined,
    gone: ReadonlySet<string>,
    grantGuard: GrantGuardItem | undefined,
    appliedPacket: AppliedPacket | undefined,
    sideItem: StageSideItem | undefined,
  ): Promise<StageResult | 'guard-changed' | 'read-again' | { gone: string[] }> {
    const job = await this.getConsistent(userId, jobId);
    if (!job) return { kind: 'not-found' };
    if (job.status !== change.from) return { kind: 'conflict', job };
    if (change.stage === change.from) return { kind: 'ok', job };
    const at = this.now();
    const checked = guard ? await guard.check(job, change, at) : {};
    if ('refuse' in checked) return { kind: 'cooling-down', job, ...checked.refuse };
    const now = at.toISOString();
    const set = ['#status = :stage', 'stageAt = :now', 'updatedAt = :now'];
    const remove: string[] = [];
    const values: Record<string, unknown> = {
      ':stage': change.stage,
      ':from': change.from,
      ':now': now,
    };
    const saved: Job = { ...job, status: change.stage, stageAt: now, updatedAt: now };
    const names: Record<string, string> = { '#status': 'status' };
    const conditions = ['attribute_exists(userId)', '#status = :from'];
    // #125: what it was sent with as read, whatever the change: one made meanwhile (another
    // tab) is a conflict, so the job returned is never stale and an undo never leaves a mark.
    for (const [attribute, key] of [
      ['appliedResumeId', ':wasResume'],
      ['appliedCoverLetterId', ':wasLetter'],
    ] as const) {
      const was = job[attribute];
      if (was === undefined) conditions.push(`attribute_not_exists(${attribute})`);
      else {
        conditions.push(`${attribute} = ${key}`);
        values[key] = was;
      }
    }
    // #555: and its follow-up, so one saved meanwhile is never erased by an undo unseen, nor missing
    // from the job returned: the change is tried again on the job as it is now.
    if (job.followUp === undefined) conditions.push('attribute_not_exists(followUp)');
    else {
      conditions.push('followUp.savedAt = :wasFollowUp');
      values[':wasFollowUp'] = job.followUp.savedAt;
    }
    // #1021: and its note, the same way.
    if (job.note === undefined) conditions.push('attribute_not_exists(note)');
    else {
      conditions.push('note.savedAt = :wasNote');
      values[':wasNote'] = job.note.savedAt;
    }
    // #518: a matched brought job's cooldown items include its board's, chosen by its match as
    // read: that match changed meanwhile fails the write, and the change is tried again from a
    // fresh read (each value a scalar, as dropMatchedApply compares them). Without a board item
    // there is nothing to go wrong: a match written meanwhile only finds no entry to share.
    const ref = job.catalogRef;
    if ('items' in checked && checked.items?.length && ref && cooldownKeys(job).length > 1) {
      names['#catalogRef'] = 'catalogRef';
      names['#refBoard'] = 'boardKey';
      names['#refJob'] = 'jobId';
      conditions.push('#catalogRef.#refBoard = :wasBoard', '#catalogRef.#refJob = :wasJob');
      values[':wasBoard'] = ref.boardKey;
      values[':wasJob'] = ref.jobId;
    }
    // #125: the versions this change records (applying) or lets go (undoing an apply).
    let versions: string[] = [];
    if (change.stage === 'new') {
      remove.push(
        'appliedAt',
        'appliedResumeId',
        'appliedCoverLetterId',
        'appliedPacket',
        'followUp',
        'note',
      );
      delete saved.appliedAt;
      delete saved.appliedResumeId;
      delete saved.appliedCoverLetterId;
      delete saved.appliedPacket;
      delete saved.followUp;
      delete saved.note;
      versions = [job.appliedResumeId, job.appliedCoverLetterId].filter(
        (id): id is string => id !== undefined,
      );
      // Whether it expires follows from whether it is closed or hidden, as read: a crawl that
      // changes either meanwhile fails the write (409), never leaving the wrong expiry.
      Object.assign(names, {
        '#closedAt': 'closedAt',
        '#filter': 'filter',
        '#state': 'state',
        '#limitState': 'limitState',
      });
      conditions.push(
        job.closedAt !== undefined
          ? 'attribute_exists(#closedAt)'
          : 'attribute_not_exists(#closedAt)',
      );
      if (job.filter?.state !== undefined) {
        conditions.push('#filter.#state = :filterState');
        values[':filterState'] = job.filter.state;
      } else conditions.push('attribute_not_exists(#filter.#state)');
      if (job.limitState !== undefined) {
        conditions.push('#limitState = :limitState');
        values[':limitState'] = job.limitState;
      } else conditions.push('attribute_not_exists(#limitState)');
      if (job.closedAt !== undefined || isHidden(job)) {
        const expires = await expiresAt();
        set.push('#ttl = if_not_exists(#ttl, :expires)');
        values[':expires'] = expires;
        saved.ttl = job.ttl ?? expires;
      }
    } else {
      remove.push('#ttl');
      delete saved.ttl;
      if (change.from === 'new') {
        set.push('appliedAt = :now');
        saved.appliedAt = now;
        // #1037: put aside, and applied to after all: an application like any other.
        remove.push('putAside');
        delete saved.putAside;
        // #273: only an apply records a packet; a later stage never carries one.
        if (appliedPacket && change.stage === 'applied') {
          set.push('appliedPacket = :packet');
          values[':packet'] = appliedPacket;
          saved.appliedPacket = appliedPacket;
        }
        const { resume, letter } = appliedVersions(job);
        if (resume !== undefined && !gone.has(resume)) {
          set.push('appliedResumeId = :resume');
          values[':resume'] = resume;
          saved.appliedResumeId = resume;
          versions.push(resume);
        }
        if (letter !== undefined && !gone.has(letter)) {
          set.push('appliedCoverLetterId = :letter');
          values[':letter'] = letter;
          saved.appliedCoverLetterId = letter;
          versions.push(letter);
        }
      }
    }
    const marks = this.options.documentsTable
      ? versions
          .filter((id) => !gone.has(id))
          .map((documentId) => ({
            documentId,
            item: versionMark(
              this.options.documentsTable as string,
              userId,
              documentId,
              jobId,
              change.stage === 'new' ? 'DELETE' : 'ADD',
            ),
          }))
      : [];
    if (set.some((e) => e.includes('#ttl')) || remove.includes('#ttl')) names['#ttl'] = 'ttl';
    const side = sideItem ? await sideItem(job, saved, at) : undefined;
    const items = [
      {
        Update: {
          TableName: this.table,
          Key: { userId, jobId },
          UpdateExpression: `SET ${set.join(', ')}${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`,
          ConditionExpression: conditions.join(' AND '),
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
        },
      },
      auditPut(audit, userId, at),
      // After them, so the job stays first and the audit entry second.
      // #518: one item per company the cooldown counts (a matched brought job's board's too).
      ...(checked.items ?? []),
      // #125: last, after the guard (if any).
      ...marks.map((m) => m.item),
      // #248: after the marks, before the grant's guard.
      ...(side ? [side] : []),
    ];
    try {
      // #236: the grant's guard after everything else, so each item keeps its place; a failed
      // guard is thrown as GrantGuardError before any other item's code is read.
      await withGrantGuard(items, grantGuard, (all) =>
        transactWrite(this.client, { TransactItems: all }),
      );
    } catch (error) {
      const codes = cancellationCodes(error);
      // The job's own condition is a conflict; the guard's, a retry; a version's, a retry
      // without it (it was pruned meanwhile); anything else is thrown.
      if (codes?.[0] !== 'ConditionalCheckFailed') {
        // Each item's code at its own place in the transaction, as built.
        const failed = (item: unknown) =>
          codes?.[items.indexOf(item as never)] === 'ConditionalCheckFailed';
        if (checked.items?.some(failed)) return 'guard-changed';
        const lost = marks.filter((m) => failed(m.item)).map((m) => m.documentId);
        if (lost.length > 0) return { gone: lost };
        // #248: the streak changed meanwhile (another record): read it again.
        if (side && failed(side)) return 'read-again';
        throw error;
      }
      // Changed or deleted (expired) between the read and the write: say what it is now, or,
      // when its stage is still the one the user saw, try again on the job as it is now.
      const current = await this.getConsistent(userId, jobId);
      if (current?.status === change.from) return 'read-again';
      return current ? { kind: 'conflict', job: current } : { kind: 'not-found' };
    }
    // Written exactly as read plus this change (the condition held): no read back needed.
    return { kind: 'ok', job: saved };
  }

  /**
   * #125: changes which tailored résumé (`resume`) and cover letter (`letter`) an applied job
   * records it was sent with; a key left out stays, null records none. Each new version must
   * be the user's, ready, not being pruned, and the job's (a résumé its company's, a letter
   * written for it). In one transaction: the job (still applied, and both versions recorded
   * as read: a change to them meanwhile is a conflict, a stage move is not), the old version's
   * mark let go, the new one's added (both only while the version is not being pruned), and
   * the audit entry. The job returned is read back after the write, so it is never stale.
   * Needs the documents table.
   */
  async setSentWith(
    userId: string,
    jobId: string,
    change: { resume?: string | null; letter?: string | null },
    audit: AuditWrite,
  ): Promise<SentResult> {
    // Old versions found claimed by pruning at the write (never marked): let go of no mark.
    const pruned = new Set<string>();
    for (let tries = 1; tries <= STAGE_GUARD_ATTEMPTS + 2; tries++) {
      const result = await this.trySentWith(userId, jobId, change, audit, pruned);
      if (!('skip' in result)) return result;
      for (const id of result.skip) pruned.add(id);
    }
    throw new ConcurrentUpdateError('sent with');
  }

  private async trySentWith(
    userId: string,
    jobId: string,
    change: { resume?: string | null; letter?: string | null },
    audit: AuditWrite,
    pruned: ReadonlySet<string>,
  ): Promise<SentResult | { skip: string[] }> {
    const documents = this.options.documentsTable;
    if (!documents) throw new Error('setSentWith needs the documents table');
    const job = await this.getConsistent(userId, jobId);
    if (!job) return { kind: 'not-found' };
    if (job.status === 'new') return { kind: 'not-applied', job };
    const fields = {
      resume: { attribute: 'appliedResumeId', kind: 'resume' },
      letter: { attribute: 'appliedCoverLetterId', kind: 'cover_letter' },
    } as const;
    const set: string[] = [];
    const remove: string[] = [];
    // Still applied (its stage may move meanwhile: that is no conflict here), and both versions
    // as read, whichever this changes.
    const conditions = ['attribute_exists(userId)', '#status <> :new'];
    const values: Record<string, unknown> = { ':new': 'new' };
    for (const field of ['resume', 'letter'] as const) {
      const { attribute } = fields[field];
      const was = job[attribute];
      if (was === undefined) conditions.push(`attribute_not_exists(${attribute})`);
      else {
        conditions.push(`${attribute} = :was${field}`);
        values[`:was${field}`] = was;
      }
    }
    const marks: {
      item: ReturnType<typeof versionMark>;
      added?: 'resume' | 'letter';
      old?: string;
    }[] = [];
    for (const field of ['resume', 'letter'] as const) {
      const next = change[field];
      const { attribute, kind } = fields[field];
      const was = job[attribute];
      if (next === undefined || next === (was ?? null)) continue;
      if (next !== null) {
        const facts = await versionFacts(this.client, documents, userId, next);
        const fits =
          facts?.origin === 'generated' &&
          facts.kind === kind &&
          facts.status === 'ready' &&
          facts.pruningAt === undefined &&
          (field === 'resume'
            ? facts.companyKey === job.companyKey
            : (facts.jobIds ?? []).includes(jobId));
        if (!fits) return { kind: 'invalid', field };
        set.push(`${attribute} = :${field}`);
        values[`:${field}`] = next;
        marks.push({ item: versionMark(documents, userId, next, jobId, 'ADD'), added: field });
      } else remove.push(attribute);
      if (was !== undefined && !pruned.has(was)) {
        // Let the old one go, if it is still there to hold a mark (one gone or being pruned
        // was never marked: applied before versions were).
        const old = await versionFacts(this.client, documents, userId, was);
        if (old && old.pruningAt === undefined) {
          marks.push({ item: versionMark(documents, userId, was, jobId, 'DELETE'), old: was });
        }
      }
    }
    if (set.length === 0 && remove.length === 0) return { kind: 'ok', job };
    const at = this.now();
    set.push('updatedAt = :now');
    values[':now'] = at.toISOString();
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.table,
              Key: { userId, jobId },
              UpdateExpression: `SET ${set.join(', ')}${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`,
              ConditionExpression: conditions.join(' AND '),
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: values,
            },
          },
          auditPut(audit, userId, at),
          ...marks.map((m) => m.item),
        ],
      });
    } catch (error) {
      const codes = cancellationCodes(error);
      if (!codes?.includes('ConditionalCheckFailed')) throw error;
      const jobFailed = codes[0] === 'ConditionalCheckFailed';
      // The job and audit first, then the marks.
      const markFailed = (i: number) => codes[2 + i] === 'ConditionalCheckFailed';
      if (!jobFailed) {
        // A version chosen and pruned since its read: not the job's to record any more.
        const lost = marks.find((m, i) => m.added && markFailed(i));
        if (lost?.added) return { kind: 'invalid', field: lost.added };
        // An old, never-marked version claimed by pruning since its read: nothing to let go
        // of, so try again without its mark.
        const claimed = marks.filter((m, i) => m.old && markFailed(i));
        if (claimed.length > 0) return { skip: claimed.map((m) => m.old as string) };
        // Only the audit entry's (never expected): not a change elsewhere.
        throw error;
      }
      // What it was sent with changed (or it was undone) between the read and the write.
      const current = await this.getConsistent(userId, jobId);
      if (!current) return { kind: 'not-found' };
      if (current.status === 'new') return { kind: 'not-applied', job: current };
      return { kind: 'conflict', job: current };
    }
    // As it is now (its stage may have moved meanwhile).
    const now = await this.getConsistent(userId, jobId);
    return now ? { kind: 'ok', job: now } : { kind: 'not-found' };
  }

  /**
   * #555: when to follow up on an applied job and its contact, replaced whole, with the audit entry
   * in the same transaction. `savedAt` is the one the person saw: another saved meanwhile (or the
   * apply undone) is refused, never overwritten. A stage moved meanwhile is no conflict.
   */
  async setFollowUp(
    userId: string,
    jobId: string,
    { on, contact, savedAt }: FollowUpBody,
    audit: AuditWrite,
  ): Promise<FollowUpResult> {
    const followUp = {
      ...(on !== null ? { on } : {}),
      ...(contact && Object.keys(contact).length > 0 ? { contact } : {}),
    };
    return this.replaceOwn(userId, jobId, 'followUp', followUp, savedAt, audit);
  }

  /**
   * #1021: the person's own note on an applied job, replaced whole (blank clears its text), by the
   * follow-up's rules and apart from it: saving one never refuses the other.
   */
  async setNote(
    userId: string,
    jobId: string,
    { note, savedAt }: ApplicationNoteBody,
    audit: AuditWrite,
  ): Promise<FollowUpResult> {
    return this.replaceOwn(userId, jobId, 'note', note ? { text: note } : {}, savedAt, audit);
  }

  /** What the person wrote on an applied job, over the one they saw, with its audit entry. */
  private async replaceOwn(
    userId: string,
    jobId: string,
    attribute: 'followUp' | 'note',
    value: Omit<FollowUp, 'savedAt'> | Omit<ApplicationNote, 'savedAt'>,
    savedAt: string | null,
    audit: AuditWrite,
  ): Promise<FollowUpResult> {
    const at = this.now();
    const now = at.toISOString();
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.table,
              Key: { userId, jobId },
              UpdateExpression: `SET ${attribute} = :${attribute}, updatedAt = :now`,
              ConditionExpression: `attribute_exists(userId) AND #status <> :new AND ${
                savedAt === null
                  ? `attribute_not_exists(${attribute})`
                  : `${attribute}.savedAt = :savedAt`
              }`,
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':new': 'new',
                [`:${attribute}`]: { ...value, savedAt: now },
                ':now': now,
                ...(savedAt === null ? {} : { ':savedAt': savedAt }),
              },
            },
          },
          auditPut(audit, userId, at),
        ],
      });
    } catch (error) {
      if (cancellationCodes(error)?.[0] !== 'ConditionalCheckFailed') throw error;
      const job = await this.getConsistent(userId, jobId);
      if (!job) return { kind: 'not-found' };
      return { kind: job.status === 'new' ? 'not-applied' : 'conflict', job };
    }
    const job = await this.getConsistent(userId, jobId);
    return job ? { kind: 'ok', job } : { kind: 'not-found' };
  }

  /**
   * #1037: the person puts a job aside, or says why (another reason, or none), with its audit entry
   * in the same transaction the first time; a reason alone changes no history. Only a `new` job: an
   * applied one has its stages. While its posting is open it never expires (`ttl` goes), so a crawl
   * that lists it again finds it put aside; the close sets the expiry, as for any job never acted on.
   */
  async setPutAside(
    userId: string,
    jobId: string,
    { reason }: { reason?: PutAsideReason | undefined },
    audit: AuditWrite,
  ): Promise<PutAsideResult> {
    return this.changeAside(userId, jobId, audit, async (job, now) => {
      const putAside: PutAside = { ...(reason ? { reason } : {}), at: job.putAside?.at ?? now };
      const saved: Job = { ...job, putAside, updatedAt: now };
      const open = job.closedAt === undefined;
      if (open) delete saved.ttl;
      return {
        saved,
        set: ['putAside = :aside'],
        remove: open ? ['#ttl'] : [],
        names: open ? { '#ttl': 'ttl' } : {},
        values: { ':aside': putAside },
        audited: job.putAside === undefined,
      };
    });
  }

  /**
   * #1037: the person brings back a job they put aside. A closed one, or one the filter or the
   * company limit hides by now, expires at `expiresAt` again (T08c). Not put aside: nothing to do.
   */
  async bringBack(
    userId: string,
    jobId: string,
    audit: AuditWrite,
    /** Read only when needed: a closed or hidden job. */
    expiresAt: () => Promise<number>,
  ): Promise<PutAsideResult> {
    return this.changeAside(userId, jobId, audit, async (job, now) => {
      if (job.putAside === undefined) return undefined;
      const { putAside: _gone, ...rest } = job;
      const saved: Job = { ...rest, updatedAt: now };
      const expires = job.closedAt !== undefined || isHidden(rest) ? await expiresAt() : undefined;
      if (expires !== undefined) saved.ttl = job.ttl ?? expires;
      return {
        saved,
        set: expires === undefined ? [] : ['#ttl = if_not_exists(#ttl, :expires)'],
        remove: ['putAside'],
        names: expires === undefined ? {} : { '#ttl': 'ttl' },
        values: expires === undefined ? {} : { ':expires': expires },
        audited: true,
      };
    });
  }

  /**
   * One change to a `new` job's `putAside`, from the job as read. What decides its expiry (closed,
   * hidden) and the mark itself are held as read: changed meanwhile, it is read and tried again.
   */
  private async changeAside(
    userId: string,
    jobId: string,
    audit: AuditWrite,
    change: (
      job: Job,
      now: string,
    ) => Promise<
      | {
          saved: Job;
          set: string[];
          remove: string[];
          names: Record<string, string>;
          values: Record<string, unknown>;
          audited: boolean;
        }
      | undefined
    >,
  ): Promise<PutAsideResult> {
    for (let tries = 1; ; tries++) {
      const job = await this.getConsistent(userId, jobId);
      if (!job) return { kind: 'not-found' };
      if (job.status !== 'new') return { kind: 'applied', job };
      const at = this.now();
      const now = at.toISOString();
      const made = await change(job, now);
      if (!made) return { kind: 'ok', job };
      const { saved, set, remove, names, values, audited } = made;
      const conditions = ['#status = :new'];
      const asRead = (path: string, key: string, was: unknown) => {
        if (was === undefined) conditions.push(`attribute_not_exists(${path})`);
        else {
          conditions.push(`${path} = ${key}`);
          values[key] = was;
        }
      };
      asRead('putAside.#at', ':wasAside', job.putAside?.at);
      asRead('closedAt', ':wasClosed', job.closedAt);
      asRead('#filter.#state', ':wasState', job.filter?.state);
      asRead('limitState', ':wasLimit', job.limitState);
      try {
        await transactWrite(this.client, {
          TransactItems: [
            {
              Update: {
                TableName: this.table,
                Key: { userId, jobId },
                UpdateExpression: `SET ${[...set, 'updatedAt = :now'].join(', ')}${
                  remove.length > 0 ? ` REMOVE ${remove.join(', ')}` : ''
                }`,
                ConditionExpression: conditions.join(' AND '),
                ExpressionAttributeNames: {
                  ...names,
                  '#status': 'status',
                  // Reserved in DynamoDB, as `status` is.
                  '#at': 'at',
                  '#filter': 'filter',
                  '#state': 'state',
                },
                ExpressionAttributeValues: { ...values, ':new': 'new', ':now': now },
              },
            },
            ...(audited ? [auditPut(audit, userId, at)] : []),
          ],
        });
      } catch (error) {
        if (cancellationCodes(error)?.[0] !== 'ConditionalCheckFailed') throw error;
        if (tries >= STAGE_GUARD_ATTEMPTS) throw new ConcurrentUpdateError('put aside');
        continue;
      }
      return { kind: 'ok', job: saved };
    }
  }

  /**
   * #1037: the jobs the person put aside, in key order, at most `limit`; their items are found among
   * all of the person's (no index), at most `PUT_ASIDE_READS` pages of them, so a page can be short
   * and still have a next one. Read consistently: a job put aside a moment ago is there.
   */
  async listPutAside(
    userId: string,
    limit: number,
    after?: string,
  ): Promise<{ items: JobSummaryItem[]; next?: string }> {
    const names = Object.fromEntries(SUMMARY_FIELDS.map((field, i) => [`#s${i}`, field]));
    const items: JobSummaryItem[] = [];
    let start = after;
    for (let read = 0; read < PUT_ASIDE_READS; read++) {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'userId = :u',
          FilterExpression: 'attribute_exists(putAside)',
          ProjectionExpression: Object.keys(names).join(', '),
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: { ':u': userId },
          ConsistentRead: true,
          ...(start !== undefined ? { ExclusiveStartKey: { userId, jobId: start } } : {}),
        }),
      );
      items.push(...((res.Items ?? []) as unknown as JobSummaryItem[]));
      const last = res.LastEvaluatedKey?.jobId;
      if (items.length > limit || (items.length === limit && typeof last === 'string')) {
        const page = items.slice(0, limit);
        return { items: page, next: (page.at(-1) as JobSummaryItem).jobId };
      }
      if (typeof last !== 'string') return { items };
      start = last;
    }
    return { items, ...(start !== undefined ? { next: start } : {}) };
  }

  /**
   * #385: the person removes a wrong catalog match from a job they brought (`origin` `pasted` or
   * `agent`): `catalogRef`, and the apply link the match brought (`applyUrl`), with its audit
   * entry in one transaction. The pasted text stays. `no-match` when the job has none (or is not
   * a brought job): a crawled or catalog job's `catalogRef` is the catalog's own, never removed.
   * #518: applied to under that match, its entry leaves the board's cooldown item in the same
   * transaction (`cooldown.release`), while the job's match and `appliedAt` are as read; a change
   * to either, or to the board's item, meanwhile is tried again from a fresh read.
   */
  async removeCatalogRef(
    userId: string,
    jobId: string,
    audit: AuditWrite,
    cooldown?: Pick<CompanyApplicationsRepository, 'release'>,
  ): Promise<{ kind: 'ok'; job: Job } | { kind: 'not-found' } | { kind: 'no-match'; job: Job }> {
    for (let tries = 1; ; tries++) {
      const job = await this.getConsistent(userId, jobId);
      if (!job) return { kind: 'not-found' };
      if (job.catalogRef === undefined || (job.origin !== 'pasted' && job.origin !== 'agent')) {
        return { kind: 'no-match', job };
      }
      const at = this.now();
      const released = cooldown ? await cooldown.release(userId, job, at) : [];
      try {
        await transactWrite(this.client, {
          TransactItems: [
            {
              Update: {
                TableName: this.table,
                Key: { userId, jobId },
                // #385: removed for good: bringing the job again never matches it again.
                // #399: the match's employer record goes with it.
                UpdateExpression:
                  'SET updatedAt = :now, #removed = :true REMOVE #ref, #apply, #sponsor',
                ConditionExpression: [
                  '#origin IN (:pasted, :agent)',
                  '#ref.#refBoard = :board',
                  '#ref.#refJob = :refJob',
                  job.appliedAt === undefined
                    ? 'attribute_not_exists(#appliedAt)'
                    : '#appliedAt = :appliedAt',
                ].join(' AND '),
                ExpressionAttributeNames: {
                  '#sponsor': 'employerSponsor',
                  '#ref': 'catalogRef',
                  '#apply': 'applyUrl',
                  '#origin': 'origin',
                  '#removed': 'matchRemoved',
                  '#refBoard': 'boardKey',
                  '#refJob': 'jobId',
                  '#appliedAt': 'appliedAt',
                },
                ExpressionAttributeValues: {
                  ':now': at.toISOString(),
                  ':true': true,
                  ':pasted': 'pasted',
                  ':agent': 'agent',
                  ':board': job.catalogRef.boardKey,
                  ':refJob': job.catalogRef.jobId,
                  ...(job.appliedAt === undefined ? {} : { ':appliedAt': job.appliedAt }),
                },
              },
            },
            auditPut(audit, userId, at),
            ...released,
          ],
        });
      } catch (error) {
        // The job, or the board's item, changed meanwhile: read both again.
        if (cancellationCodes(error) === undefined) throw error;
        if (tries >= STAGE_GUARD_ATTEMPTS) throw new ConcurrentUpdateError('match removal');
        continue;
      }
      const after = await this.getConsistent(userId, jobId);
      return after ? { kind: 'ok', job: after } : { kind: 'not-found' };
    }
  }

  /**
   * #385: a brought job's match found gone when read: the apply page it gave goes (the match
   * stays, so the pane says it is gone). Only while the job still has that match; false when not.
   */
  async dropMatchedApply(
    userId: string,
    jobId: string,
    ref: { boardKey: string; jobId: string },
  ): Promise<boolean> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, jobId },
          // A read's side effect: `updatedAt` stays (nothing the person did).
          UpdateExpression: 'REMOVE #apply',
          ConditionExpression:
            'attribute_exists(#apply) AND #ref.#board = :board AND #ref.#job = :job',
          ExpressionAttributeNames: {
            '#apply': 'applyUrl',
            '#ref': 'catalogRef',
            '#board': 'boardKey',
            '#job': 'jobId',
          },
          ExpressionAttributeValues: {
            ':board': ref.boardKey,
            ':job': ref.jobId,
          },
        }),
      );
      return true;
    } catch (error) {
      if (isConditionFailure(error)) return false;
      throw error;
    }
  }

  private async getConsistent(userId: string, jobId: string): Promise<Job | undefined> {
    const res = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { userId, jobId }, ConsistentRead: true }),
    );
    return res.Item as Job | undefined;
  }

  /**
   * #52: one page of the jobs the user applied to, newest applied first. The sparse `applied`
   * index holds only jobs with `appliedAt`, keys only (DynamoDB lets an index copy at most 20
   * attributes; a list shows more), so hidden jobs are never read; the page's jobs are then
   * read in one consistent batch, as they are now. The index is eventually consistent: a job
   * undone a moment ago (back to `new`) is dropped here; one applied a moment ago can be
   * missing for a moment.
   */
  async listApplied(
    userId: string,
    limit: number,
    after?: AppliedCursor,
  ): Promise<{ items: JobSummaryItem[]; next?: AppliedCursor }> {
    const res = await this.client.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: APPLIED_INDEX,
        KeyConditionExpression: 'userId = :u',
        ExpressionAttributeValues: { ':u': userId },
        ScanIndexForward: false,
        Limit: limit,
        ...(after !== undefined ? { ExclusiveStartKey: { userId, ...after } } : {}),
      }),
    );
    const ids = (res.Items ?? []).map((k) => String(k.jobId));
    const found = new Map((await this.getSummaries(userId, ids)).map((j) => [j.jobId, j]));
    const last = res.LastEvaluatedKey;
    return {
      items: ids
        .map((id) => found.get(id))
        .filter((j): j is JobSummaryItem => j !== undefined && j.status !== 'new'),
      ...(typeof last?.jobId === 'string' && typeof last.appliedAt === 'string'
        ? { next: { jobId: last.jobId, appliedAt: last.appliedAt } }
        : {}),
    };
  }
}
