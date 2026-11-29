import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DeleteCommand, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  type AiSource,
  type AnswerDraftQuestion,
  type CoverLetter,
  isoWeek,
  type JobKeyword,
  type StructuredResume,
  type TailoringError,
  utcMonth,
} from '@jobdeputy/shared';
import { decodeTime } from 'ulid';
import { type AiUsageRecord, aiUsageUpdate } from './ai-usage-repository.js';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt, isConditionFailure } from './client.js';
import { USAGE_WEEK_TTL_SECONDS } from './crawl-repository.js';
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
  aiSource: AiSource;
  /** Counted against the free platform allowance (given back when no model call was made). */
  platformRun: boolean;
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
  /** #160, `kind: answers` only: deleted (DynamoDB TTL) a month after it was asked for. */
  ttl?: number;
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
  /** A letter's kept draft, with `drafted`: a retry renders exactly this letter. */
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
   * #124: when the base content this version came from was read: an edit carries its source's
   * (else the version's own `createdAt`), so a base edit after it is seen (`madeFromCurrentBase`).
   */
  baseAt?: string;
  /** `tailor-resume@v1`, and the score's code version. */
  promptVersion?: string;
  scoreVersion?: number;
}

export type GeneratedKind = 'resume' | 'cover_letter' | 'answers';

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

/** The month's free tailoring runs are used up. */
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

const ANSWERS_LOCK = 'ANSWERS#';
/** #160: a drafting run is deleted (DynamoDB TTL) this long after it was asked for. */
export const ANSWERS_TTL_SECONDS = 30 * 24 * 60 * 60;

/** #160: the free platform AI runs (week and month) a drafting run would exceed. */
export class AiRunAllowanceError extends Error {
  override name = 'AiRunAllowanceError';
  constructor(readonly period: 'week' | 'month') {
    super(`No free AI runs left this ${period}`);
  }
}

const LETTER_LOCK = 'LETTER#';
/** A freed letter lock expires (DynamoDB TTL) this long after its run ends. */
const LETTER_LOCK_TTL_SECONDS = 24 * 60 * 60;
const DOC_ITEM = 0;
const MONTH_ITEM = 2;
const LOCK_ITEM = 3;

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
   * platform allowance (a string set of document IDs in `MONTH#`, only while it has room), and
   * the company's lock (one run at a time; a lock older than `staleMs` is taken over).
   */
  async request(
    doc: Omit<
      GeneratedDocument,
      'type' | 'origin' | 'status' | 'tailoring' | 'createdAt' | 'updatedAt' | 'schemaVersion'
    >,
    audit: AuditWrite,
    /** `editsPerMonth` (#124): an edit's own monthly cap (`tailoringEditIds`), never a free run. */
    limits: { perMonth: number; staleMs: number; editsPerMonth?: number },
    /** #124: an edit's start: what it was edited from, its résumé, and the base's ETag. */
    start: Pick<TailoringRun, 'edit' | 'draftResume' | 'baseETag' | 'baseAt'> = {},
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
    const edits = start.edit !== undefined;
    if (edits && limits.editsPerMonth === undefined) throw new Error('An edit needs its cap');
    try {
      await transactWrite(this.client, {
        TransactItems: [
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
              UpdateExpression: `SET #type = :month, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one${doc.platformRun ? ' ADD tailoringRunIds :id' : edits ? ' ADD tailoringEditIds :id' : ''}`,
              ...(doc.platformRun
                ? {
                    ConditionExpression:
                      'attribute_not_exists(tailoringRunIds) OR size(tailoringRunIds) < :perMonth',
                  }
                : edits
                  ? {
                      ConditionExpression:
                        'attribute_not_exists(tailoringEditIds) OR size(tailoringEditIds) < :edits',
                    }
                  : {}),
              ExpressionAttributeNames: { '#type': 'type' },
              ExpressionAttributeValues: {
                ':month': 'usage_month',
                ':now': now,
                ':one': 1,
                ...(doc.platformRun
                  ? { ':id': new Set([documentId]), ':perMonth': limits.perMonth }
                  : edits
                    ? { ':id': new Set([documentId]), ':edits': limits.editsPerMonth }
                    : {}),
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
        ],
      });
      return item;
    } catch (error) {
      if (cancelledAt(error, MONTH_ITEM)) throw new TailoringAllowanceError();
      if (cancelledAt(error, LOCK_ITEM)) {
        const active = await this.lock(userId, lock);
        throw new TailoringBusyError(active ?? '');
      }
      if (cancelledAt(error, DOC_ITEM)) throw new Error('Document ID already used');
      throw error;
    }
  }

  /**
   * #160: asks for a drafting run, in one transaction: the queued item (`kind: answers`), its
   * audit entry, one free platform AI run when it uses the platform model (its ID in
   * `platformRunIds` of `AIWEEK#` and `MONTH#`, the sets crawls count too, only while each has
   * room), and the job's lock (one run at a time; a lock older than `staleMs` is taken over).
   */
  async requestAnswers(
    doc: Omit<
      GeneratedDocument,
      'type' | 'origin' | 'status' | 'tailoring' | 'createdAt' | 'updatedAt' | 'schemaVersion'
    >,
    audit: AuditWrite,
    limits: { perWeek: number; perMonth: number; staleMs: number },
  ): Promise<GeneratedDocument> {
    if (doc.kind !== 'answers') throw new Error('Not a drafting run');
    const at = this.now();
    const now = at.toISOString();
    const item: GeneratedDocument = {
      ...doc,
      type: 'document',
      origin: 'generated',
      status: 'queued',
      tailoring: { calls: 0, attempts: 0 },
      createdAt: now,
      updatedAt: now,
      // Drafts are for the form at hand: a run is deleted (DynamoDB TTL) a month on, so they
      // never pile up in the partition every documents query reads.
      ttl: Math.floor(at.getTime() / 1000) + ANSWERS_TTL_SECONDS,
      schemaVersion: 1,
    };
    const { userId, documentId } = doc;
    const runSet = (sk: string, limit: number, type: string, ttl?: number) => ({
      Update: {
        TableName: this.tables.usage,
        Key: { userId, sk },
        UpdateExpression: `ADD platformRunIds :id SET #type = :type, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one${ttl ? ', #ttl = :ttl' : ''}`,
        ConditionExpression:
          'attribute_not_exists(platformRunIds) OR size(platformRunIds) < :limit',
        ExpressionAttributeNames: { '#type': 'type', ...(ttl ? { '#ttl': 'ttl' } : {}) },
        ExpressionAttributeValues: {
          ':id': new Set([documentId]),
          ':type': type,
          ':now': now,
          ':one': 1,
          ':limit': limit,
          ...(ttl ? { ':ttl': ttl } : {}),
        },
      },
    });
    const lock = runLock(doc);
    const items = [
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
          Key: { userId, sk: lock },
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
      ...(doc.platformRun
        ? [
            runSet(
              `AIWEEK#${isoWeek(at)}`,
              limits.perWeek,
              'usage_week',
              Math.floor(at.getTime() / 1000) + USAGE_WEEK_TTL_SECONDS,
            ),
            runSet(`MONTH#${utcMonth(at)}`, limits.perMonth, 'usage_month'),
          ]
        : []),
    ];
    try {
      await transactWrite(this.client, { TransactItems: items });
      return item;
    } catch (error) {
      if (cancelledAt(error, 3)) throw new AiRunAllowanceError('week');
      if (cancelledAt(error, 4)) throw new AiRunAllowanceError('month');
      if (cancelledAt(error, 2)) {
        const active = await this.lock(userId, lock);
        throw new TailoringBusyError(active ?? '');
      }
      if (cancelledAt(error, 0)) throw new Error('Document ID already used');
      throw error;
    }
  }

  /**
   * #160: keeps a drafting run's checked answers on it, once and only while it is processing,
   * before it ends: a retry then ends it with them, without another model call. False when the
   * run had ended or another delivery kept its own first.
   */
  async saveAnswers(
    userId: string,
    documentId: string,
    answers: Record<string, string | null>,
    result: 'ok' | 'partial',
  ): Promise<boolean> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.documents,
          Key: { userId, documentId },
          UpdateExpression: 'SET answers = :answers, answersResult = :result, updatedAt = :now',
          ConditionExpression: '#status = :processing AND attribute_not_exists(answers)',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':answers': answers,
            ':result': result,
            ':processing': 'processing',
            ':now': this.now().toISOString(),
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
   * #160: ends a drafting run while it is queued or processing, in one transaction: ready with
   * its kept answers (`saveAnswers`), or failed with its error; the page's posting text dropped;
   * the audit entry; the job's lock freed (it expires a day later), unless a newer run took it;
   * and, for a failed platform run that made no model call, its free AI run given back to the
   * week and the month. False when the run had already ended (nothing written).
   */
  async endAnswers(input: {
    userId: string;
    documentId: string;
    jobId: string;
    outcome: { status: 'ready' } | { status: 'failed'; error: TailoringError; giveBack: boolean };
    audit: AuditWrite;
  }): Promise<boolean> {
    const { userId, documentId, outcome } = input;
    const at = this.now();
    const now = at.toISOString();
    const ready = outcome.status === 'ready';
    const end = {
      Update: {
        TableName: this.tables.documents,
        Key: { userId, documentId },
        UpdateExpression: `SET #status = :status, tailoring.finishedAt = :now, updatedAt = :now${ready ? '' : ', #error = :error'} REMOVE posting`,
        // Ready only with its answers kept.
        ConditionExpression: `#status IN (:queued, :processing)${ready ? ' AND attribute_exists(answers)' : ''}`,
        ExpressionAttributeNames: { '#status': 'status', ...(ready ? {} : { '#error': 'error' }) },
        ExpressionAttributeValues: {
          ':status': outcome.status,
          ':now': now,
          ':queued': 'queued',
          ':processing': 'processing',
          ...(ready ? {} : { ':error': outcome.error }),
        },
      },
    };
    const freeLock = {
      Update: {
        TableName: this.tables.usage,
        Key: { userId, sk: `${ANSWERS_LOCK}${input.jobId}` },
        UpdateExpression: 'REMOVE activeId, activeSince SET updatedAt = :now, #ttl = :ttl',
        ConditionExpression: 'activeId = :id',
        ExpressionAttributeNames: { '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':id': documentId,
          ':now': now,
          ':ttl': Math.floor(at.getTime() / 1000) + LETTER_LOCK_TTL_SECONDS,
        },
      },
    };
    // The run's own week and month (from its ID): both items exist, its request counted it.
    const asked = new Date(decodeTime(documentId));
    const giveBack =
      outcome.status === 'failed' && outcome.giveBack
        ? [`AIWEEK#${isoWeek(asked)}`, `MONTH#${utcMonth(asked)}`].map((sk) => ({
            Update: {
              TableName: this.tables.usage,
              Key: { userId, sk },
              UpdateExpression: 'DELETE platformRunIds :id SET updatedAt = :now',
              ExpressionAttributeValues: { ':id': new Set([documentId]), ':now': now },
            },
          }))
        : [];
    const audit = auditPut(input.audit, userId, at);
    try {
      await transactWrite(this.client, { TransactItems: [end, audit, freeLock, ...giveBack] });
      return true;
    } catch (error) {
      if (cancelledAt(error, 0)) return false;
      // A newer run took the lock (this one went stale): end it without touching the lock.
      if (!cancelledAt(error, 2)) throw error;
    }
    try {
      await transactWrite(this.client, { TransactItems: [end, audit, ...giveBack] });
      return true;
    } catch (again) {
      if (cancelledAt(again, 0)) return false;
      throw again;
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
   * have been taken over by a newer run, which keeps it); and the audit entry. A platform run
   * that made no model call is given back. False if the run had ended already.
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
   * Gives a free run back (a string set: idempotent). In the month the run was asked for:
   * its ID is a ULID, so its own time says which month that was. Only where the run was
   * counted: an item without the set is never created or touched.
   */
  private async giveBack(userId: string, documentId: string): Promise<void> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.usage,
          Key: { userId, sk: `MONTH#${utcMonth(new Date(decodeTime(documentId)))}` },
          UpdateExpression: 'DELETE tailoringRunIds :id SET updatedAt = :now',
          ConditionExpression: 'contains(tailoringRunIds, :one)',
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
  async claimForPruning(userId: string, documentId: string): Promise<boolean> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.documents,
          Key: { userId, documentId },
          UpdateExpression: 'SET pruningAt = :now',
          ConditionExpression:
            'attribute_exists(documentId) AND attribute_not_exists(appliedJobIds)',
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
