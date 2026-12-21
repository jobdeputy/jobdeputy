import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DeleteCommand, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  type AiSource,
  type AnswerDraftQuestion,
  type CoverLetter,
  type JobKeyword,
  type StructuredResume,
  type TailoringError,
  utcMonth,
} from '@jobdeputy/shared';
import type { KeywordSource } from '@jobdeputy/shared/match-score';
import { decodeTime } from 'ulid';
import { agentDayCount, agentDayLimitError } from './agent-day-count.js';
import { type AiUsageRecord, aiUsageUpdate } from './ai-usage-repository.js';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt, isConditionFailure } from './client.js';
import type { PlatformRun } from './crawl-repository.js';
import { type GrantGuardItem, isGuardFailure, withGrantGuard } from './grant-repository.js';
import { transactWrite } from './transact.js';

/**
 * #51 (decision 0015): a generated version, a `documents` item with `origin: generated`
 * (docs/data-model.md): a tailored résumé for a company (`kind: resume`), or a cover letter for
 * one job (`kind: cover_letter`, PR D). The API creates it `queued`; the documents stream starts
 * the tailoring worker, which makes the files and ends it `ready` or `failed`.
 */
export interface GeneratedDocument {
  userId: string;
  documentId: string;
  type: 'document';
  kind: GeneratedKind;
  origin: 'generated';
  status: 'queued' | 'processing' | 'ready' | 'failed';
  title: string;
  /** The PDF's download name ("Sam Example – Example Cloud.pdf"); set when ready. */
  fileName?: string;
  companyKey: string;
  companyName?: string;
  /**
   * A résumé: the company's shown jobs when the run was asked for (at most 3), best first.
   * A letter: its one job.
   */
  jobIds: string[];
  /** The uploaded résumé it was made from (a letter: the default when it was asked for). */
  baseDocumentId: string;
  /**
   * A letter only: the company's newest ready tailored résumé (made from `baseDocumentId`) it
   * is written from; absent, it is written from the base résumé.
   */
  resumeDocumentId?: string;
  /**
   * The model that makes it. #273: absent on an assistant's draft (`tailoring.agent`), which the
   * MCP server puts without it (its role can't set it): read as `none`, and the worker never
   * starts a model run for a version without one.
   */
  aiSource?: AiSource;
  /**
   * Counted against the free platform allowance (given back when no model call was made).
   * #273: absent on an assistant's draft: read as false.
   */
  platformRun?: boolean;
  tailoring: TailoringRun;
  generation?: Generation;
  /**
   * #160, `kind: answers`: the posting as the page showed it (for a job not in the list), the
   * questions asked (by the form's field IDs), and, once ready, each one's checked draft or null.
   */
  posting?: { title: string; description: string };
  questions?: AnswerDraftQuestion[];
  answers?: Record<string, string | null>;
  /** ok: every question settled; partial: some ran out of tries or past the limit. */
  answersResult?: 'ok' | 'partial';
  /** #160, `kind: answers` only: the free AI run's week and month, to give it back to. */
  aiRun?: PlatformRun;
  /** #160, `kind: answers` only: deleted (DynamoDB TTL) a month after it was asked for. */
  ttl?: number;
  /**
   * #249 (0028): when the person marked this ready tailored résumé approved for automatic
   * applications (`PUT /me/tailorings/{documentId}/approval`); removed when they take it back.
   * An edit makes a new version, which starts without it.
   */
  approvedAt?: string;
  /** The PDF (the default download); set when ready. */
  s3Key?: string;
  sizeBytes?: number;
  error?: TailoringError;
  /**
   * #125: the jobs the user applied to with this version (the jobs repository's stage change
   * adds and removes them). Pruning never deletes a version that has any.
   */
  appliedJobIds?: Set<string>;
  /** #125: when pruning claimed it (its files are removed next, then the item). */
  pruningAt?: string;
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
}

export interface TailoringRun {
  /** Task calls stored so far, across retries of the message (decision 0002: at most 5). */
  calls: number;
  attempts: number;
  startedAt?: string;
  finishedAt?: string;
  /** ok: every job reaches the threshold; partial: kept below it (decision 0015). */
  result?: 'ok' | 'partial';
  scores?: JobScoreRecord[];
  /** Share of the base résumé's text its structured copy covers (0–1). */
  coverage?: number;
  /**
   * The kept draft's scores and result, saved (with `resume.json` in S3) before the files are
   * rendered: a retry renders this draft instead of calling the model again.
   */
  drafted?: boolean;
  /** The kept draft itself, with `drafted`: a retry renders exactly this résumé. */
  draftResume?: StructuredResume;
  /**
   * A letter's kept draft, with `drafted`: a retry renders exactly this letter. #273: an
   * assistant's letter draft (`agent`) carries it from the request, checked by the API.
   */
  draftLetter?: LetterDraft;
  /**
   * The ETag of the base résumé's file the draft was made from: a re-upload keeps the
   * document's ID, so a cover letter uses this version only while the file is the same.
   */
  baseETag?: string;
  /**
   * #124: a version the user edited from another (`fromDocumentId`): its résumé is the user's
   * (`draftResume`, set on the request), scored and rendered with no model call.
   */
  edit?: { fromDocumentId: string };
  /**
   * #273 (save_drafts): a version an assistant drafted from the base résumé's structured copy
   * (its `draftResume`, checked by `checkTailored` and set on the request), by which grant:
   * scored and rendered with no model call, as an edit is. A letter draft (`save_letter_draft`)
   * carries its letter instead (`draftLetter`, checked by `checkLetter`), rendered as written.
   * #287: `usedAt`, when the person chose it in the app (`POST /me/drafts/{id}/use`): from then
   * on it is theirs (`isUnusedDraft` is false), the jobs' current version or the job's letter.
   */
  agent?: { grantId: string; platform: string; usedAt?: string };
  /**
   * #124: when the base content this version came from was read: an edit carries its source's
   * (else the version's own `createdAt`), so a base edit after it is seen (`madeFromCurrentBase`).
   */
  baseAt?: string;
  /** `tailor-resume@v1`, and the score's code version. */
  promptVersion?: string;
  scoreVersion?: number;
}

export type GeneratedKind = 'resume' | 'cover_letter' | 'answers';

/**
 * #273: a version an assistant drafted (`save_drafts`, `save_letter_draft`). It is the person's
 * to review: never a job's résumé or letter on its own (no `materials` or match), never the
 * résumé a letter or answers are written from, and pruned only among the other drafts (the
 * company's résumés, the job's letters).
 */
export function isAgentDraft(doc: Pick<GeneratedDocument, 'tailoring'>): boolean {
  return doc.tailoring.agent !== undefined;
}

/**
 * #287: an assistant's draft the person hasn't chosen (`agent.usedAt`). Once used it is the
 * person's: in the app's lists, the source a letter or answers are written from, and pruned in
 * the person's window (where, as the newest, it is kept). How it was made (`isAgentDraft`) stays.
 */
export function isUnusedDraft(doc: Pick<GeneratedDocument, 'tailoring'>): boolean {
  return doc.tailoring.agent !== undefined && doc.tailoring.agent.usedAt === undefined;
}

/** #287: an assistant's draft the person chose: the version is no longer a ready draft. */
export class DraftNotUsableError extends Error {
  override name = 'DraftNotUsableError';
}

/** #287: a job changed while a draft was being used (closed, gone, or its materials made). */
export class DraftJobChangedError extends Error {
  override name = 'DraftJobChangedError';
}

/** #287: a job a used draft is linked to, as read (whether it has a `materials` map yet). */
export interface DraftUseJob {
  jobId: string;
  hasMaterials: boolean;
  /** A résumé draft: the job's score on the draft (its `match`); a letter has none. */
  score?: JobScoreRecord;
}

/** A letter as checked (its header, its body), and which résumé it was written from. */
export interface LetterDraft extends CoverLetter {
  from: 'tailored' | 'base';
}

export interface JobScoreRecord {
  jobId: string;
  /** The base résumé's score and the tailored one's (null: no keyword that counts). */
  base: number | null;
  tailored: number | null;
  missingProven: string[];
  missingUnproven: string[];
  /**
   * #611: the keywords both were scored against: `ai` (the job's cached AI keywords) or
   * `word_list` (an assistant's draft only: the IT word list's skills, so a skills score, never
   * a job's `match`). Absent: none (no score), or a score kept before #611 (AI).
   */
  keywordSource?: KeywordSource;
}

export interface Generation {
  keySource: 'platform' | 'own';
  provider: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

/** A job's keywords, cached by its description hash (decision 0015). */
export interface JobKeywordsCache {
  descriptionHash: string;
  promptVersion: string;
  terms: JobKeyword[];
}

export interface FinishInput {
  userId: string;
  documentId: string;
  /** The run's lock (`runLock`): freed only while it is still this run's. */
  lock: string;
  outcome:
    | {
        status: 'ready';
        s3Key: string;
        sizeBytes: number;
        fileName: string;
        /** A résumé's scores; a letter has none. */
        tailoring?: Pick<
          TailoringRun,
          'result' | 'scores' | 'coverage' | 'promptVersion' | 'scoreVersion'
        >;
      }
    | { status: 'failed'; error: TailoringError; giveBack: boolean };
  audit: AuditWrite;
}

export interface TailoringTables {
  documents: string;
  usage: string;
  audit: string;
  jobs: string;
}

/** The month's runs of that kind (free, own-key, or edits) are used up. */
export class TailoringAllowanceError extends Error {
  override name = 'TailoringAllowanceError';
}
/** A run for this company (a letter: this job) is already queued or running. */
export class TailoringBusyError extends Error {
  override name = 'TailoringBusyError';
  constructor(readonly activeId: string) {
    super('A run for this company or job is already in progress');
  }
}
/**
 * Another delivery of the same message stored a call meanwhile: this delivery stops without
 * ending the run, and its message is tried again (by then the run has moved on or ended).
 */
export class TailoringConflictError extends Error {
  override name = 'TailoringConflictError';
}

/**
 * A run's lock in `usage`: one résumé run per company (`TAILOR#<companyKey>`), one letter run
 * per job (`LETTER#<jobId>`), so a letter can run beside its company's résumé.
 */
export function runLock(doc: Pick<GeneratedDocument, 'kind' | 'companyKey' | 'jobIds'>): string {
  if (doc.kind === 'cover_letter') return `${LETTER_LOCK}${doc.jobIds[0]}`;
  // #160: one drafting run per job at a time.
  if (doc.kind === 'answers') return `${ANSWERS_LOCK}${doc.jobIds[0]}`;
  return `TAILOR#${doc.companyKey}`;
}

/** #160: the job's lock of an answer-drafting run (answer-drafts-repository.ts). */
export const ANSWERS_LOCK = 'ANSWERS#';

const LETTER_LOCK = 'LETTER#';
/** A freed letter lock expires (DynamoDB TTL) this long after its run ends. */
export const LETTER_LOCK_TTL_SECONDS = 24 * 60 * 60;
const DOC_ITEM = 0;
const MONTH_ITEM = 2;
const LOCK_ITEM = 3;
/** #273: an assistant's draft's day count (`drafts`), right after the lock. */
const DAY_ITEM = 4;

/**
 * #125: whether a list keeps versions being pruned (`pruningAt`: their files may be gone).
 * Only pruning itself does, to finish them; everything else treats them as gone.
 */
export interface Pruning {
  includePruning?: boolean;
}

const pruned = (versions: GeneratedDocument[], { includePruning = false }: Pruning) =>
  includePruning ? versions : versions.filter((v) => v.pruningAt === undefined);

export class TailoringRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tables: TailoringTables,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Asks for a run, in one transaction: the queued version, its audit entry, the free
   * platform allowance (a string set of document IDs in `MONTH#`, only while it has room; an
   * own-key run has a set and a cap of its own, #212), and
   * the company's lock (one run at a time; a lock older than `staleMs` is taken over).
   */
  async request(
    doc: Omit<
      GeneratedDocument,
      'type' | 'origin' | 'status' | 'tailoring' | 'createdAt' | 'updatedAt' | 'schemaVersion'
    >,
    audit: AuditWrite,
    /** `editsPerMonth` (#124): an edit's own monthly cap (`tailoringEditIds`), never a free run. */
    limits: {
      perMonth: number;
      staleMs: number;
      editsPerMonth?: number;
      /** #212: the cap of runs with the person's own key (`tailoringOwnRunIds`). */
      ownPerMonth?: number;
    },
    /**
     * #124: an edit's start: what it was edited from, its résumé, and the base's ETag. #273: an
     * assistant's draft (`agent`) starts the same way, counted in neither (a free run nor an
     * edit): the grant's day count bounds it. An assistant's letter draft (`kind: cover_letter`)
     * carries its letter (`draftLetter`), which the worker renders with no model call.
     */
    start: Pick<
      TailoringRun,
      'edit' | 'agent' | 'draftResume' | 'draftLetter' | 'baseETag' | 'baseAt'
    > = {},
    /**
     * #273: an assistant's draft (`start.agent`): one more in the grant's `drafts` day count
     * (within `perDay`), and the grant's guard, last in the same transaction.
     */
    grant?: { perDay: number; guard: GrantGuardItem },
  ): Promise<GeneratedDocument> {
    const at = this.now();
    const now = at.toISOString();
    const item: GeneratedDocument = {
      ...doc,
      type: 'document',
      origin: 'generated',
      status: 'queued',
      tailoring: { calls: 0, attempts: 0, ...start },
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    };
    const { userId, documentId } = doc;
    const lock = runLock(doc);
    // #124: an edit counts toward its own monthly cap, never the free runs; never uncapped.
    // #273: an assistant's draft counts in neither: its grant's day count (and its own prune
    // window) bound it.
    const edits = start.edit !== undefined;
    if (edits && limits.editsPerMonth === undefined) throw new Error('An edit needs its cap');
    // #212: any other run without a free one is on the person's own key; never uncapped.
    const own = !doc.platformRun && !edits && start.agent === undefined;
    if (own && limits.ownPerMonth === undefined) throw new Error('An own-key run needs its cap');
    // What the run counts in, if anything.
    const counted = doc.platformRun
      ? { set: 'tailoringRunIds', max: ':perMonth', cap: limits.perMonth }
      : edits
        ? { set: 'tailoringEditIds', max: ':edits', cap: limits.editsPerMonth }
        : own
          ? { set: 'tailoringOwnRunIds', max: ':own', cap: limits.ownPerMonth }
          : undefined;
    if ((start.agent === undefined) !== (grant === undefined)) {
      throw new Error("An assistant's draft needs its grant's count and guard");
    }
    // Put by the MCP server, whose role may not set them: never a model or a free run.
    if (start.agent && (doc.aiSource !== undefined || doc.platformRun !== undefined)) {
      throw new Error("An assistant's draft has no aiSource or platformRun");
    }
    // A letter set on the request is an assistant's only, and only on a letter.
    if (start.draftLetter && (!start.agent || doc.kind !== 'cover_letter')) {
      throw new Error("Only an assistant's letter draft carries its letter");
    }
    try {
      await withGrantGuard(
        [
          {
            Put: {
              TableName: this.tables.documents,
              Item: item,
              ConditionExpression: 'attribute_not_exists(userId)',
            },
          },
          auditPut(audit, userId, at),
          {
            Update: {
              TableName: this.tables.usage,
              Key: { userId, sk: `MONTH#${utcMonth(at)}` },
              UpdateExpression: `SET #type = :month, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one${counted ? ` ADD ${counted.set} :id` : ''}`,
              ...(counted
                ? {
                    ConditionExpression: `attribute_not_exists(${counted.set}) OR size(${counted.set}) < ${counted.max}`,
                  }
                : {}),
              ExpressionAttributeNames: { '#type': 'type' },
              ExpressionAttributeValues: {
                ':month': 'usage_month',
                ':now': now,
                ':one': 1,
                ...(counted ? { ':id': new Set([documentId]), [counted.max]: counted.cap } : {}),
              },
            },
          },
          {
            Update: {
              TableName: this.tables.usage,
              Key: { userId, sk: lock },
              // REMOVE #ttl: a letter lock freed earlier expires; taken again, it must not.
              UpdateExpression:
                'SET activeId = :id, activeSince = :now, companyKey = :company, #type = :lock, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one REMOVE #ttl',
              ConditionExpression: 'attribute_not_exists(activeId) OR activeSince < :stale',
              ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
              ExpressionAttributeValues: {
                ':id': documentId,
                ':now': now,
                ':company': doc.companyKey,
                ':lock': 'usage_tailoring',
                ':one': 1,
                ':stale': new Date(at.getTime() - limits.staleMs).toISOString(),
              },
            },
          },
          ...(start.agent && grant
            ? [
                agentDayCount(
                  this.tables.usage,
                  userId,
                  start.agent.grantId,
                  'drafts',
                  1,
                  grant.perDay,
                  at,
                ),
              ]
            : []),
        ],
        grant?.guard,
        (all) => transactWrite(this.client, { TransactItems: all }),
      );
      return item;
    } catch (error) {
      // The grant changed (revoked, a scope taken away): nothing was written.
      if (isGuardFailure(error)) throw error;
      if (cancelledAt(error, MONTH_ITEM)) throw new TailoringAllowanceError();
      if (cancelledAt(error, DAY_ITEM)) throw agentDayLimitError('drafts', at);
      if (cancelledAt(error, LOCK_ITEM)) {
        const active = await this.lock(userId, lock);
        throw new TailoringBusyError(active ?? '');
      }
      if (cancelledAt(error, DOC_ITEM)) throw new Error('Document ID already used');
      throw error;
    }
  }

  /** The run holding a lock (`runLock`), if any. */
  async lock(userId: string, lock: string): Promise<string | undefined> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.usage,
        Key: { userId, sk: lock },
        ConsistentRead: true,
      }),
    );
    return res.Item?.activeId as string | undefined;
  }

  /** The free runs used this month. */
  async platformRunsUsed(userId: string, at: Date): Promise<number> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.usage,
        Key: { userId, sk: `MONTH#${utcMonth(at)}` },
        ConsistentRead: true,
      }),
    );
    const ids = res.Item?.tailoringRunIds;
    return ids instanceof Set ? ids.size : 0;
  }

  async get(userId: string, documentId: string): Promise<GeneratedDocument | undefined> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.documents,
        Key: { userId, documentId },
        ConsistentRead: true,
      }),
    );
    const item = res.Item as GeneratedDocument | undefined;
    // #125: one being pruned is gone already (its files may be).
    return item?.origin === 'generated' && item.pruningAt === undefined ? item : undefined;
  }

  /**
   * #249: the person marks a ready tailored résumé approved for automatic applications, or takes
   * the mark back, with its audit entry. Only their own (not an assistant's draft they haven't
   * chosen) and not being pruned. Returns false when it isn't one (nothing changed).
   */
  async setApproval(
    userId: string,
    documentId: string,
    approved: boolean,
    audit: AuditWrite,
  ): Promise<boolean> {
    const at = this.now();
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.tables.documents,
              Key: { userId, documentId },
              UpdateExpression: approved
                ? 'SET approvedAt = :now, updatedAt = :now'
                : 'SET updatedAt = :now REMOVE approvedAt',
              ConditionExpression:
                '#origin = :generated AND #kind = :resume AND #status = :ready AND attribute_not_exists(pruningAt) AND (attribute_not_exists(tailoring.#agent) OR attribute_exists(tailoring.#agent.usedAt))',
              ExpressionAttributeNames: {
                '#origin': 'origin',
                '#kind': 'kind',
                '#status': 'status',
                '#agent': 'agent',
              },
              ExpressionAttributeValues: {
                ':now': at.toISOString(),
                ':generated': 'generated',
                ':resume': 'resume',
                ':ready': 'ready',
              },
            },
          },
          auditPut(audit, userId, at),
        ],
      });
      return true;
    } catch (error) {
      if (cancelledAt(error, 0)) return false;
      throw error;
    }
  }

  /** The résumé versions for one company (or every company), newest first. */
  async list(
    userId: string,
    companyKey?: string,
    options: Pruning = {},
  ): Promise<GeneratedDocument[]> {
    return pruned(
      await this.query(
        userId,
        companyKey ? '#kind = :kind AND companyKey = :company' : '#kind = :kind',
        { ':kind': 'resume', ...(companyKey ? { ':company': companyKey } : {}) },
      ),
      options,
    );
  }

  /** The cover-letter versions for one job, newest first. */
  async listLetters(
    userId: string,
    jobId: string,
    options: Pruning = {},
  ): Promise<GeneratedDocument[]> {
    return pruned(
      await this.query(userId, '#kind = :kind AND contains(jobIds, :job)', {
        ':kind': 'cover_letter',
        ':job': jobId,
      }),
      options,
    );
  }

  /** The user's generated versions matching `filter` (besides `origin`), newest first. */
  private async query(
    userId: string,
    filter: string,
    values: Record<string, unknown>,
  ): Promise<GeneratedDocument[]> {
    const items: GeneratedDocument[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.tables.documents,
          KeyConditionExpression: 'userId = :u',
          FilterExpression: `origin = :generated AND ${filter}`,
          ExpressionAttributeNames: { '#kind': 'kind' },
          ExpressionAttributeValues: { ':u': userId, ':generated': 'generated', ...values },
          ConsistentRead: true,
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
      );
      items.push(...((res.Items ?? []) as GeneratedDocument[]));
      start = res.LastEvaluatedKey;
    } while (start);
    // ULIDs sort by time.
    return items.sort((a, b) => b.documentId.localeCompare(a.documentId));
  }

  /**
   * Claims an attempt: a queued or processing version becomes processing, `attempts` + 1.
   * Undefined when it has ended (a replayed or duplicate message).
   */
  async claim(userId: string, documentId: string): Promise<GeneratedDocument | undefined> {
    const now = this.now().toISOString();
    try {
      const res = await this.client.send(
        new UpdateCommand({
          TableName: this.tables.documents,
          Key: { userId, documentId },
          UpdateExpression:
            'SET #status = :processing, tailoring.attempts = tailoring.attempts + :one, tailoring.startedAt = if_not_exists(tailoring.startedAt, :now), updatedAt = :now',
          ConditionExpression: 'origin = :generated AND #status IN (:queued, :processing)',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':processing': 'processing',
            ':queued': 'queued',
            ':generated': 'generated',
            ':one': 1,
            ':now': now,
          },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return res.Attributes as GeneratedDocument;
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  /**
   * Stores one task call: the run's call count and `generation` totals, and the tokens in
   * `usage`, in one transaction; only if the run is still at `callsBefore` calls (else
   * TailoringConflictError), so a retried message never counts a call twice.
   */
  async saveCall(input: {
    userId: string;
    documentId: string;
    callsBefore: number;
    generation: Generation;
    usage: AiUsageRecord;
  }): Promise<void> {
    const at = this.now();
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.tables.documents,
              Key: { userId: input.userId, documentId: input.documentId },
              UpdateExpression:
                'SET tailoring.calls = :calls, generation = :generation, updatedAt = :now',
              ConditionExpression: '#status = :processing AND tailoring.calls = :before',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':calls': input.callsBefore + 1,
                ':generation': input.generation,
                ':now': at.toISOString(),
                ':processing': 'processing',
                ':before': input.callsBefore,
              },
            },
          },
          aiUsageUpdate(this.tables.usage, input.userId, at, input.usage),
        ],
      });
    } catch (error) {
      if (cancelledAt(error, 0)) throw new TailoringConflictError();
      throw error;
    }
  }

  /**
   * Ends a run, in one transaction: the version `ready` (with its files and scores) or
   * `failed`; the company's lock freed (only while it is still this run's: a stale lock may
   * have been taken over by a newer run, which keeps it); and the audit entry. A run
   * that made no model call is given back (a free run, or an own-key one, #212). False if the run had ended already.
   */
  async finish(input: FinishInput): Promise<boolean> {
    try {
      await this.end(input, true);
    } catch (error) {
      if (cancelledAt(error, 0)) return false;
      if (!cancelledAt(error, 1)) throw error;
      try {
        await this.end(input, false);
      } catch (again) {
        if (cancelledAt(again, 0)) return false;
        throw again;
      }
    }
    if (input.outcome.status === 'failed' && input.outcome.giveBack) {
      await this.giveBack(input.userId, input.documentId);
    }
    return true;
  }

  private async end(input: FinishInput, freeLock: boolean): Promise<void> {
    const { userId, documentId, outcome } = input;
    const at = this.now();
    const now = at.toISOString();
    const ready = outcome.status === 'ready';
    const scores = ready ? outcome.tailoring : undefined;
    const sets = [
      '#status = :status',
      'tailoring.finishedAt = :now',
      'updatedAt = :now',
      ...(ready
        ? [
            's3Key = :s3Key',
            'sizeBytes = :size',
            'fileName = :fileName',
            ...(scores
              ? [
                  'tailoring.#result = :result',
                  'tailoring.scores = :scores',
                  'tailoring.promptVersion = :promptVersion',
                  'tailoring.scoreVersion = :scoreVersion',
                  ...(scores.coverage !== undefined ? ['tailoring.coverage = :coverage'] : []),
                ]
              : []),
          ]
        : ['#error = :error']),
    ];
    await transactWrite(this.client, {
      TransactItems: [
        {
          Update: {
            TableName: this.tables.documents,
            Key: { userId, documentId },
            UpdateExpression: `SET ${sets.join(', ')}`,
            ConditionExpression: '#status IN (:queued, :processing)',
            ExpressionAttributeNames: {
              '#status': 'status',
              ...(scores ? { '#result': 'result' } : {}),
              ...(ready ? {} : { '#error': 'error' }),
            },
            ExpressionAttributeValues: {
              ':status': outcome.status,
              ':now': now,
              ':queued': 'queued',
              ':processing': 'processing',
              ...(ready
                ? {
                    ':s3Key': outcome.s3Key,
                    ':size': outcome.sizeBytes,
                    ':fileName': outcome.fileName,
                    ...(scores
                      ? {
                          ':result': scores.result,
                          ':scores': scores.scores,
                          ':promptVersion': scores.promptVersion,
                          ':scoreVersion': scores.scoreVersion,
                          ...(scores.coverage !== undefined
                            ? { ':coverage': scores.coverage }
                            : {}),
                        }
                      : {}),
                  }
                : { ':error': outcome.error }),
            },
          },
        },
        ...(freeLock
          ? [
              // The lock's run fields removed. A job's letter lock also expires a day later
              // (one per job a letter was asked for would pile up); expiring, not a delete, so
              // the worker needs no DeleteItem. Taking the lock again removes the expiry.
              {
                Update: {
                  TableName: this.tables.usage,
                  Key: { userId, sk: input.lock },
                  UpdateExpression: input.lock.startsWith(LETTER_LOCK)
                    ? 'REMOVE activeId, activeSince SET updatedAt = :now, #ttl = :ttl'
                    : 'REMOVE activeId, activeSince SET updatedAt = :now',
                  ConditionExpression: 'activeId = :id',
                  ...(input.lock.startsWith(LETTER_LOCK)
                    ? { ExpressionAttributeNames: { '#ttl': 'ttl' } }
                    : {}),
                  ExpressionAttributeValues: {
                    ':id': documentId,
                    ':now': now,
                    ...(input.lock.startsWith(LETTER_LOCK)
                      ? { ':ttl': Math.floor(at.getTime() / 1000) + LETTER_LOCK_TTL_SECONDS }
                      : {}),
                  },
                },
              },
            ]
          : []),
        auditPut(input.audit, userId, at),
      ],
    });
  }

  /**
   * Gives a free or own-key run back (string sets, and its ID is in one at most: idempotent). In the month the run was asked for:
   * its ID is a ULID, so its own time says which month that was. Only where the run was
   * counted: an item without the set is never created or touched.
   */
  private async giveBack(userId: string, documentId: string): Promise<void> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.usage,
          Key: { userId, sk: `MONTH#${utcMonth(new Date(decodeTime(documentId)))}` },
          UpdateExpression:
            'DELETE tailoringRunIds :id, tailoringOwnRunIds :id SET updatedAt = :now',
          ConditionExpression:
            'contains(tailoringRunIds, :one) OR contains(tailoringOwnRunIds, :one)',
          ExpressionAttributeValues: {
            ':id': new Set([documentId]),
            ':one': documentId,
            ':now': this.now().toISOString(),
          },
        }),
      );
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
    }
  }

  /**
   * Keeps the chosen draft on the version (the résumé, its scores, and the company's name),
   * once per run and only while it is processing: a retry renders it rather than tailoring
   * again. False when the run had ended or another delivery kept its own draft first.
   */
  async saveDraft(
    userId: string,
    documentId: string,
    draft: Pick<
      TailoringRun,
      'result' | 'scores' | 'coverage' | 'promptVersion' | 'scoreVersion' | 'baseETag' | 'baseAt'
    >,
    resume: StructuredResume,
    /** The jobs' company name; absent, the item keeps none (never its key as a name). */
    companyName: string | undefined,
  ): Promise<boolean> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.documents,
          Key: { userId, documentId },
          UpdateExpression: `SET tailoring.drafted = :true, tailoring.draftResume = :resume, tailoring.#result = :result, tailoring.scores = :scores, tailoring.promptVersion = :promptVersion, tailoring.scoreVersion = :scoreVersion${draft.coverage !== undefined ? ', tailoring.coverage = :coverage' : ''}${draft.baseETag !== undefined ? ', tailoring.baseETag = :baseETag' : ''}${draft.baseAt !== undefined ? ', tailoring.baseAt = :baseAt' : ''}${companyName !== undefined ? ', companyName = if_not_exists(companyName, :company)' : ''}, updatedAt = :now`,
          // One draft per run: a duplicate delivery's later draft is refused.
          ConditionExpression: '#status = :processing AND attribute_not_exists(tailoring.drafted)',
          ExpressionAttributeNames: { '#status': 'status', '#result': 'result' },
          ExpressionAttributeValues: {
            ':true': true,
            ':resume': resume,
            ':result': draft.result,
            ':scores': draft.scores,
            ':promptVersion': draft.promptVersion,
            ':scoreVersion': draft.scoreVersion,
            ...(draft.coverage !== undefined ? { ':coverage': draft.coverage } : {}),
            ...(draft.baseETag !== undefined ? { ':baseETag': draft.baseETag } : {}),
            ...(draft.baseAt !== undefined ? { ':baseAt': draft.baseAt } : {}),
            ...(companyName !== undefined ? { ':company': companyName } : {}),
            ':now': this.now().toISOString(),
            ':processing': 'processing',
          },
        }),
      );
      return true;
    } catch (error) {
      if (isConditionFailure(error)) return false;
      throw error;
    }
  }

  /** Caches a job's grounded keywords; skipped when the job has gone. */
  async saveKeywords(userId: string, jobId: string, keywords: JobKeywordsCache): Promise<void> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.jobs,
          Key: { userId, jobId },
          UpdateExpression: 'SET keywords = :keywords, updatedAt = :now',
          ConditionExpression: 'attribute_exists(userId)',
          ExpressionAttributeValues: {
            ':keywords': keywords,
            ':now': this.now().toISOString(),
          },
        }),
      );
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
    }
  }

  /** Points each job at the version made for it, with its score; jobs that have gone are skipped. */
  async saveMatches(
    userId: string,
    documentId: string,
    scores: JobScoreRecord[],
    scoreVersion: number,
  ): Promise<void> {
    const now = this.now().toISOString();
    for (const s of scores) {
      await this.setMaterial(userId, s.jobId, 'resumeDocumentId', documentId, {
        set: '#match = :match',
        names: { '#match': 'match' },
        values: {
          ':match': {
            resumeDocumentId: documentId,
            score: s.tailored,
            base: s.base,
            missing: [...s.missingProven, ...s.missingUnproven],
            version: scoreVersion,
            scoredAt: now,
          },
        },
      });
    }
  }

  /**
   * #287: the person uses an assistant's ready draft, in one transaction: the version marked
   * used (`tailoring.agent.usedAt`; still ready, an assistant's, unused, not being pruned), each job
   * pointed at it as a finished run does (`saveMatches`: the job's `match` from the draft's
   * scores and `materials.resumeDocumentId`; a letter: `materials.coverLetterDocumentId`, as
   * `saveCoverLetter`), each job still there and open, and the audit entry. A failed condition
   * on the version is `DraftNotUsableError`; on a job (closed, gone, or its `materials` map
   * made meanwhile), `DraftJobChangedError`: nothing was written, and the person tries again.
   * Returns when it was used.
   */
  async useDraft(input: {
    userId: string;
    documentId: string;
    kind: 'resume' | 'cover_letter';
    jobs: DraftUseJob[];
    scoreVersion: number;
    audit: AuditWrite;
  }): Promise<string> {
    const { userId, documentId, kind } = input;
    const at = this.now();
    const now = at.toISOString();
    const field = kind === 'resume' ? 'resumeDocumentId' : 'coverLetterDocumentId';
    const jobUpdates = input.jobs.map((job) => {
      const match = job.score
        ? {
            resumeDocumentId: documentId,
            score: job.score.tailored,
            base: job.score.base,
            missing: [...job.score.missingProven, ...job.score.missingUnproven],
            version: input.scoreVersion,
            scoredAt: now,
          }
        : undefined;
      const sets = [
        job.hasMaterials ? 'materials.#field = :id' : 'materials = :materials',
        ...(match ? ['#match = :match'] : []),
        'updatedAt = :now',
      ];
      return {
        Update: {
          TableName: this.tables.jobs,
          Key: { userId, jobId: job.jobId },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ConditionExpression: `attribute_exists(userId) AND attribute_not_exists(closedAt) AND ${job.hasMaterials ? 'attribute_exists(materials)' : 'attribute_not_exists(materials)'}`,
          ...(job.hasMaterials || match
            ? {
                ExpressionAttributeNames: {
                  ...(job.hasMaterials ? { '#field': field } : {}),
                  ...(match ? { '#match': 'match' } : {}),
                },
              }
            : {}),
          ExpressionAttributeValues: {
            ':now': now,
            ...(job.hasMaterials
              ? { ':id': documentId }
              : { ':materials': { [field]: documentId } }),
            ...(match ? { ':match': match } : {}),
          },
        },
      };
    });
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.tables.documents,
              Key: { userId, documentId },
              // `agent` is a DynamoDB reserved word: always through `#agent`.
              UpdateExpression: 'SET tailoring.#agent.usedAt = :now, updatedAt = :now',
              ConditionExpression:
                '#status = :ready AND #kind = :kind AND attribute_exists(tailoring.#agent) AND attribute_not_exists(pruningAt) AND attribute_not_exists(tailoring.#agent.usedAt)',
              ExpressionAttributeNames: { '#status': 'status', '#kind': 'kind', '#agent': 'agent' },
              ExpressionAttributeValues: { ':now': now, ':ready': 'ready', ':kind': kind },
            },
          },
          ...jobUpdates,
          auditPut(input.audit, userId, at),
        ],
      });
    } catch (error) {
      if (cancelledAt(error, 0)) throw new DraftNotUsableError();
      if (input.jobs.some((_, i) => cancelledAt(error, i + 1))) throw new DraftJobChangedError();
      throw error;
    }
    return now;
  }

  /** #51 PR D: points the job at its newest cover letter; skipped when the job has gone. */
  async saveCoverLetter(userId: string, jobId: string, documentId: string): Promise<void> {
    await this.setMaterial(userId, jobId, 'coverLetterDocumentId', documentId);
  }

  /**
   * Sets one field of a job's `materials` map, keeping the other (a résumé and a letter are
   * linked apart). A job without the map gets one; it is never removed, so when the map's own
   * write loses to another one, the field's write then finds it. A job gone is skipped.
   */
  private async setMaterial(
    userId: string,
    jobId: string,
    field: 'resumeDocumentId' | 'coverLetterDocumentId',
    documentId: string,
    extra: { set: string; names: Record<string, string>; values: Record<string, unknown> } = {
      set: '',
      names: {},
      values: {},
    },
  ): Promise<void> {
    const sets = (own: string) => [extra.set, own, 'updatedAt = :now'].filter(Boolean).join(', ');
    const base = {
      TableName: this.tables.jobs,
      Key: { userId, jobId },
      ExpressionAttributeValues: {
        ...extra.values,
        ':now': this.now().toISOString(),
      },
    };
    try {
      await this.client.send(
        new UpdateCommand({
          ...base,
          UpdateExpression: `SET ${sets('materials = :materials')}`,
          ConditionExpression: 'attribute_exists(userId) AND attribute_not_exists(materials)',
          ...(Object.keys(extra.names).length > 0 ? { ExpressionAttributeNames: extra.names } : {}),
          ExpressionAttributeValues: {
            ...base.ExpressionAttributeValues,
            ':materials': { [field]: documentId },
          },
        }),
      );
      return;
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
    }
    try {
      await this.client.send(
        new UpdateCommand({
          ...base,
          UpdateExpression: `SET ${sets('materials.#field = :id')}`,
          ConditionExpression: 'attribute_exists(materials)',
          ExpressionAttributeNames: { ...extra.names, '#field': field },
          ExpressionAttributeValues: { ...base.ExpressionAttributeValues, ':id': documentId },
        }),
      );
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
    }
  }

  /**
   * Keeps a letter's checked draft on the version, once per run and only while it is
   * processing: a retry renders it rather than writing again. False when the run had ended or
   * another delivery kept its own draft first.
   */
  async saveLetterDraft(
    userId: string,
    documentId: string,
    draft: LetterDraft & { promptVersion: string },
    /** The job's company name; absent, the item keeps none (never its key as a name). */
    companyName: string | undefined,
  ): Promise<boolean> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.documents,
          Key: { userId, documentId },
          UpdateExpression: `SET tailoring.drafted = :true, tailoring.draftLetter = :letter, tailoring.promptVersion = :promptVersion${companyName !== undefined ? ', companyName = if_not_exists(companyName, :company)' : ''}, updatedAt = :now`,
          ConditionExpression: '#status = :processing AND attribute_not_exists(tailoring.drafted)',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':true': true,
            ':letter': {
              contact: draft.contact,
              company: draft.company,
              jobTitle: draft.jobTitle,
              paragraphs: draft.paragraphs,
              from: draft.from,
            },
            ':promptVersion': draft.promptVersion,
            ...(companyName !== undefined ? { ':company': companyName } : {}),
            ':now': this.now().toISOString(),
            ':processing': 'processing',
          },
        }),
      );
      return true;
    } catch (error) {
      if (isConditionFailure(error)) return false;
      throw error;
    }
  }

  /**
   * #125: claims a version for pruning, unless it is applied with. Once claimed, a stage change
   * can no longer mark it, so its files may be removed; a prune that fails after this leaves
   * the claimed item, and the next prune finds it again. False when it is applied with or gone.
   */
  async claimForPruning(
    userId: string,
    documentId: string,
    /**
     * #287: claimed from the drafts' window: only while still unused (a draft the person used
     * just now is theirs, kept in their own window).
     */
    { unusedDraft = false }: { unusedDraft?: boolean } = {},
  ): Promise<boolean> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.documents,
          Key: { userId, documentId },
          UpdateExpression: 'SET pruningAt = :now',
          // `agent` is a DynamoDB reserved word: always through `#agent`.
          ConditionExpression: `attribute_exists(documentId) AND attribute_not_exists(appliedJobIds)${unusedDraft ? ' AND attribute_not_exists(tailoring.#agent.usedAt)' : ''}`,
          ...(unusedDraft ? { ExpressionAttributeNames: { '#agent': 'agent' } } : {}),
          ExpressionAttributeValues: { ':now': this.now().toISOString() },
        }),
      );
      return true;
    } catch (error) {
      if (isConditionFailure(error)) return false;
      throw error;
    }
  }

  /**
   * Deletes version items (their files are the caller's, removed first), one conditional
   * delete each: a version marked applied (#125) is kept. Returns the ones deleted.
   */
  async deleteVersions(userId: string, documentIds: string[]): Promise<string[]> {
    const deleted: string[] = [];
    for (const documentId of documentIds) {
      try {
        await this.client.send(
          new DeleteCommand({
            TableName: this.tables.documents,
            Key: { userId, documentId },
            ConditionExpression: 'attribute_not_exists(appliedJobIds)',
          }),
        );
        deleted.push(documentId);
      } catch (error) {
        if (!isConditionFailure(error)) throw error;
      }
    }
    return deleted;
  }
}
