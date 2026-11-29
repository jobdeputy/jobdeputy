import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { isoWeek, type TailoringError, utcDay, utcMonth } from '@jobdeputy/shared';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt, isConditionFailure } from './client.js';
import {
  type PlatformRun,
  USAGE_DAY_TTL_SECONDS,
  USAGE_WEEK_TTL_SECONDS,
} from './crawl-repository.js';
import {
  ANSWERS_LOCK,
  type GeneratedDocument,
  LETTER_LOCK_TTL_SECONDS,
  TailoringBusyError,
  type TailoringRepository,
  type TailoringTables,
} from './tailoring-repository.js';
import { transactWrite } from './transact.js';

// #160: AI-drafted answers to a form's open questions: a generated `documents` item (`kind:
// answers`) run by the tailoring worker. Counted as a free platform AI run (the crawls' weekly
// and monthly `platformRunIds`), capped per day for every source, and locked per job.

/** #160: a drafting run is deleted (DynamoDB TTL) this long after it was asked for. */
export const ANSWERS_TTL_SECONDS = 30 * 24 * 60 * 60;

/** #160: the free platform AI runs (week or month) a drafting run would exceed. */
export class AiRunAllowanceError extends Error {
  override name = 'AiRunAllowanceError';
  constructor(readonly period: 'week' | 'month') {
    super(`No free AI runs left this ${period}`);
  }
}

/** #160: the day's drafting runs are used (any AI source: the shared queue's guard). */
export class AnswerDraftsDailyError extends Error {
  override name = 'AnswerDraftsDailyError';
}

const DOC_ITEM = 0;
const LOCK_ITEM = 2;
const DAY_ITEM = 3;
const WEEK_ITEM = 4;
const MONTH_ITEM = 5;

export type AnswerDraftsAsk = Omit<
  GeneratedDocument,
  'type' | 'origin' | 'status' | 'tailoring' | 'createdAt' | 'updatedAt' | 'schemaVersion' | 'ttl'
>;

export class AnswerDraftsRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tables: TailoringTables,
    private readonly locks: Pick<TailoringRepository, 'lock'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Asks for a drafting run, in one transaction: the queued item, its audit entry, the job's lock
   * (one run at a time; a lock older than `staleMs` is taken over), the day's count (`DAY#`
   * `answerDrafts`, every source), and, when it uses the platform model, one free AI run (its ID
   * in `platformRunIds` of `AIWEEK#` and `MONTH#`, the sets crawls count too, while each has
   * room; the week and month counted are kept on the run, `aiRun`, to give it back to).
   */
  async request(
    doc: AnswerDraftsAsk,
    audit: AuditWrite,
    limits: { perDay: number; perWeek: number; perMonth: number; staleMs: number },
  ): Promise<GeneratedDocument> {
    if (doc.kind !== 'answers') throw new Error('Not a drafting run');
    const at = this.now();
    const now = at.toISOString();
    const aiRun: PlatformRun | undefined = doc.platformRun
      ? { week: isoWeek(at), month: utcMonth(at) }
      : undefined;
    const item: GeneratedDocument = {
      ...doc,
      ...(aiRun ? { aiRun } : {}),
      type: 'document',
      origin: 'generated',
      status: 'queued',
      tailoring: { calls: 0, attempts: 0 },
      createdAt: now,
      updatedAt: now,
      // Drafts are for the form at hand: a run is deleted a month on, so they never pile up in
      // the partition every documents query reads.
      ttl: Math.floor(at.getTime() / 1000) + ANSWERS_TTL_SECONDS,
      schemaVersion: 1,
    };
    const { userId, documentId } = doc;
    const lock = `${ANSWERS_LOCK}${doc.jobIds[0]}`;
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
      {
        Update: {
          TableName: this.tables.usage,
          Key: { userId, sk: `DAY#${utcDay(at)}` },
          UpdateExpression:
            'SET answerDrafts = if_not_exists(answerDrafts, :zero) + :one, #type = :day, #ttl = :ttl, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one',
          ConditionExpression: 'attribute_not_exists(answerDrafts) OR answerDrafts < :perDay',
          ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
          ExpressionAttributeValues: {
            ':zero': 0,
            ':one': 1,
            ':day': 'usage_day',
            ':ttl': Math.floor(at.getTime() / 1000) + USAGE_DAY_TTL_SECONDS,
            ':now': now,
            ':perDay': limits.perDay,
          },
        },
      },
      ...(aiRun
        ? [
            runSet(
              `AIWEEK#${aiRun.week}`,
              limits.perWeek,
              'usage_week',
              Math.floor(at.getTime() / 1000) + USAGE_WEEK_TTL_SECONDS,
            ),
            runSet(`MONTH#${aiRun.month}`, limits.perMonth, 'usage_month'),
          ]
        : []),
    ];
    try {
      await transactWrite(this.client, { TransactItems: items });
      return item;
    } catch (error) {
      if (cancelledAt(error, WEEK_ITEM)) throw new AiRunAllowanceError('week');
      if (cancelledAt(error, MONTH_ITEM)) throw new AiRunAllowanceError('month');
      if (cancelledAt(error, DAY_ITEM)) throw new AnswerDraftsDailyError();
      if (cancelledAt(error, LOCK_ITEM)) {
        throw new TailoringBusyError((await this.locks.lock(userId, lock)) ?? '');
      }
      if (cancelledAt(error, DOC_ITEM)) throw new Error('Document ID already used');
      throw error;
    }
  }

  /**
   * Keeps a drafting run's checked answers on it, once and only while it is processing, before
   * it ends: a retry then ends it with them, without another model call. False when the run had
   * ended or another delivery kept its own first.
   */
  async save(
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
   * Ends a drafting run while it is queued or processing, in one transaction: ready with its kept
   * answers (`save`), or failed with its error; the page's posting text dropped; the audit entry;
   * the job's lock freed (it expires a day later), unless a newer run took it; and, for a failed
   * platform run that made no model call, its free AI run given back to the week and month it
   * was counted in (`aiRun`). False when the run had already ended (nothing written).
   */
  async end(input: {
    userId: string;
    documentId: string;
    jobId: string;
    aiRun?: PlatformRun;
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
    // Both items exist: the request counted the run in them.
    const giveBack =
      outcome.status === 'failed' && outcome.giveBack && input.aiRun
        ? [`AIWEEK#${input.aiRun.week}`, `MONTH#${input.aiRun.month}`].map((sk) => ({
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
}
