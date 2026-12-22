import { createHash } from 'node:crypto';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  type AiSource,
  type BroughtOrigin,
  type CrawlErrorCode,
  type CrawlPaste,
  type CrawlStatus,
  isoWeek,
  type ListSource,
  utcDay,
  utcMonth,
} from '@jobdeputy/shared';
import { type AuditInput, auditItem, type Page } from './audit-repository.js';
import { cancelledAt, isConditionFailure } from './client.js';
import { type GrantGuardItem, withGrantGuard } from './grant-repository.js';
import { transactWrite } from './transact.js';

/** `sources` (docs/data-model.md): a page the user saved. Keys: `userId`, `sourceId`. */
export interface Source {
  userId: string;
  sourceId: string;
  type: 'source';
  url: string;
  normalizedUrl: string;
  /**
   * `ats_board` once a crawl read it as a job board (T07b); #385: `pasted`, a brought job's own
   * source (`paste:<jobId>`); otherwise `unknown`.
   */
  kind: 'unknown' | 'ats_board' | 'list' | 'pasted';
  /** The job board, for example `greenhouse` (T07b). */
  ats?: string;
  /** From the last successful crawl (T07b). */
  stats?: { lastFound: number };
  /**
   * T07c: the jobs this page lists, as far as its crawls know (after a complete crawl,
   * exactly what it listed). A later complete crawl closes the ones no longer listed.
   */
  listedJobIds?: Set<string>;
  companyConfirmed: boolean;
  active: boolean;
  schedule: { type: 'manual' };
  lastCrawlId: string;
  lastCrawledAt?: string;
  /** Set while a crawl of this page is queued or running: a second submit returns it. */
  activeCrawlId?: string;
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
}

/** #374: where in the catalog a crawl's answer is read. */
export interface CrawlCatalog {
  boardKey: string;
  jobId?: string;
  /** A `failing` or `blocked` board: never read on demand, only what the catalog last read. */
  held?: true;
  readAt?: string;
}

/** `crawls` (docs/data-model.md): one crawl run. Keys: `userId`, `crawlId`. */
export interface Crawl {
  userId: string;
  crawlId: string;
  type: 'crawl';
  sourceId: string;
  /** The normalized URL at crawl time. */
  url: string;
  /** #50: `list` for a company crawl a list run started. */
  trigger: 'user' | 'list';
  /**
   * #50: a list run: it reads the list, then crawls its best companies as child crawls. #385:
   * `paste`, a job the person brought (its text in `paste`): no site is read.
   */
  kind?: 'list' | 'paste';
  /** #385: the brought job's text and ID (`kind: paste`). */
  paste?: CrawlPaste;
  /** #50: where a list run reads its list. */
  listSource?: ListSource;
  /** #50: the list run that started this company crawl. */
  parentCrawlId?: string;
  /** #50: a company crawl keeps (and describes) at most this many candidates for the list's AI run. */
  listShare?: number;
  /** #50: what a list run read and chose (set once, when the list is read). */
  list?: CrawlList;
  /** #50: how many of `list.companies` have been queued (or skipped), in order. */
  queuedCount?: number;
  /** #50: company crawls queued or running now (a string set; at most `LIST_CONCURRENCY`). */
  runningIds?: Set<string>;
  /** #50: every company crawl queued, in order. */
  childIds?: string[];
  /** #50: company crawls that ended (succeeded or failed). */
  childrenEnded?: number;
  /** T08b2: where this crawl's AI work gets its model (used from T08d). */
  aiSource?: AiSource;
  /**
   * #374: the shared catalog answers this link. From #374 PR B the worker reads the board's open
   * jobs (or the one job) there instead of the site; until then only `held` keeps it off the site.
   */
  catalog?: CrawlCatalog;
  /**
   * T08b3 (0009): the free platform run this crawl used, and the week and month it was
   * counted in (a failed crawl gives it back to them).
   */
  aiRun?: PlatformRun;
  status: CrawlStatus;
  attempts: number;
  startedAt?: string;
  finishedAt?: string;
  result?: CrawlResult;
  /** T07b: what the crawl read and saved. */
  stats?: CrawlStats;
  /**
   * T08d: the candidates the LLM scores, best first (shown ones, then the rest), at most
   * the admin's `relevanceMaxJobs`.
   */
  candidates?: string[];
  /** T08d: the scoring of the candidates (only crawls with an AI source and candidates). */
  relevance?: CrawlRelevance;
  /** T08d: the model and tokens this crawl's AI work used. */
  llm?: CrawlLlm;
  extraction?: CrawlExtraction;
  error?: CrawlError;
  /** The last retriable failure, while a retry is pending. */
  lastError?: CrawlError;
  ttl: number;
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
}

/** #50: a company a list run chose: its name in the list, its board, and how many of its roles matched. */
export interface ListCompany {
  name: string;
  /** The board's own link, crawled like a link the user gave. */
  url: string;
  matches: number;
}

/** #50: what a list run read. */
export interface CrawlList {
  /** Open roles in the list. */
  rows: number;
  /** Roles that passed the keyword filter (roles and US places). */
  matched: number;
  /** Companies with at least one matching role. */
  companiesMatched: number;
  /** Chosen companies, best first (at most the admin's `listCompanies`). */
  companies: ListCompany[];
  /** Companies ranked above the cut whose site we cannot read yet (#64). */
  skipped: number;
  /**
   * #580: of the skipped, the first few whose board is on a platform held until its adapter is on
   * (Workday's, until #503): the board's own link, for a search the person opens. Absent: none.
   */
  held?: { name: string; url: string }[];
  /** Chosen companies not crawled because their board already had a crawl in progress. */
  busy?: number;
}

/** T08d: why a scoring run stopped without scoring (shown to the user). */
export type RelevanceFailure = 'key_missing' | 'key_invalid' | 'key_rejected' | 'model_unavailable';

export interface RelevanceStats {
  /** Candidates still open and kept by the filter when the run started. */
  candidates: number;
  /** Scored by the model in this run. */
  scored: number;
  /** Scored before with the same inputs: that score was used again. */
  reused: number;
  /** Not scored (the model left them out, or the run stopped early): T08c's verdict stays. */
  unscored: number;
  /** Scored below the admin's `relevanceMinScore`: hidden. */
  hidden: number;
  /** Scored, but over the company's limit. */
  overLimit: number;
}

export interface CrawlRelevance {
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt?: string;
  /** Task calls stored so far; a run makes at most a fixed number, across retries too. */
  calls: number;
  /** Jobs sent to the model in this run: a retried message never sends them again. */
  sent: string[];
  /**
   * Until when the delivery working on the run holds it (ISO time): a duplicate delivery of
   * the same crawl arriving meanwhile skips, and a retry after a failed attempt (which comes
   * after the queue's visibility timeout, past this) takes it over.
   */
  leaseUntil?: string;
  /** Which delivery holds the lease (random): its calls and its end must name it (fencing). */
  leaseId?: string;
  reason?: RelevanceFailure;
  stats?: RelevanceStats;
}

export interface CrawlLlm {
  keySource: 'platform' | 'own';
  provider: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface PlatformRun {
  week: string;
  month: string;
}

export interface CrawlResult {
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  bytes: number;
  s3Key: string;
}

export interface CrawlStats {
  jobsFound: number;
  jobsNew: number;
  jobsUpdated: number;
  /** T07c: requests made (robots.txt not counted). */
  pagesFetched?: number;
  /** T07c: jobs closed because this complete crawl no longer listed them. */
  jobsClosed?: number;
  /** T08c: jobs the code filter kept (`candidate`), shown or not. */
  jobsRelevant?: number;
  /** T08c: kept jobs hidden by the per-company limit. */
  jobsOverLimit?: number;
  /** T08d3: candidates' descriptions read from their own posting. */
  descriptions?: DescriptionStats;
  /** #50: a list run's company crawls that succeeded and failed. */
  companies?: { succeeded: number; failed: number };
}

/** T08d3: postings read for candidates whose board list has no description. */
export interface DescriptionStats {
  /** Read, with a description. */
  fetched: number;
  /** Answered 404 or 410: the job was closed. */
  gone: number;
  /** Any other answer: the job keeps no description until a later crawl. */
  failed: number;
  /** Not tried: the crawl's request limit or time ran out. */
  skipped: number;
}

/** Why a crawl saved only part of what it could have read (0008). */
export type PartialReason = 'max_jobs' | 'max_pages' | 'time_budget' | 'page_failed';

/** How jobs were read (0008). */
export interface CrawlExtraction {
  /** `read`: a job board or schema.org data was read (possibly with no jobs). */
  outcome: 'read' | 'no_readable_jobs';
  /** #374: `catalog` when the jobs came from the shared catalog, with no request to the site. */
  method?: 'ats_feed' | 'schema_org' | 'catalog' | BroughtOrigin;
  /** The board read, for example `greenhouse:acme`. */
  board?: string;
  /** Listings without a title or a usable link. */
  skipped: number;
  /** Set when the crawl stopped at a limit and saved only part of what it read. */
  partial?: { reason: PartialReason };
}

/** What a successful crawl learned about its source (T07b). */
export interface SourceUpdate {
  kind: Source['kind'];
  ats?: string;
  lastFound: number;
  /** T07c: the new `listedJobIds`; empty removes it; absent leaves it as it was. */
  listedJobIds?: string[];
}

export interface CrawlError {
  code: CrawlErrorCode;
  message: string;
}

export const CRAWL_TTL_SECONDS = 180 * 24 * 60 * 60;
const MAX_MESSAGE_LENGTH = 300;
/** #50: queries one page of `listCrawls` may take (each up to 1 MB). */
const MAX_LIST_READS = 5;
/** #50: the most company crawls one list run starts (the admin maximum of `listCompanies`). */
const MAX_LIST_CHILDREN = 50;

/** A crawl of this page is already queued or running (see `Source.activeCrawlId`). */
export class ActiveCrawlError extends Error {
  override name = 'ActiveCrawlError';
}

/** The user already has the most crawls allowed in progress at one time. */
export class TooManyActiveCrawlsError extends Error {
  override name = 'TooManyActiveCrawlsError';
}

/** The `usage` item holding the IDs of the user's queued or running crawls. */
export const ACTIVE_SK = 'ACTIVE';

/** Today's crawls have reached the user's daily limit (T06c). */
export class DailyLimitError extends Error {
  override name = 'DailyLimitError';
}

/** T08b3: the free platform runs of this week or month are used up. */
export class PlatformAllowanceError extends Error {
  override name = 'PlatformAllowanceError';
}

/** `usage` `AIWEEK#` items expire 8 weeks after they start (the week is all that matters). */
export const USAGE_WEEK_TTL_SECONDS = 8 * 7 * 24 * 60 * 60;

/** Deterministic, so the same page is one source per user (0007). 128 bits of SHA-256. */
export function sourceIdFor(normalizedUrl: string): string {
  return createHash('sha256').update(normalizedUrl).digest('hex').slice(0, 32);
}

export interface CrawlTables {
  crawls: string;
  sources: string;
  audit: string;
  usage: string;
}

/** `usage` `DAY#` items expire a week after the day (0006). */
export const USAGE_DAY_TTL_SECONDS = 7 * 24 * 60 * 60;

export type FinishOutcome =
  | {
      status: 'succeeded';
      /** The page read; none when the catalog answered (#374), which reads no page. */
      result?: CrawlResult;
      stats?: CrawlStats;
      candidates?: string[];
      extraction?: CrawlExtraction;
      source?: SourceUpdate;
      /** #374: the catalog's answer, when the worker found it (a redirect, an embed, a list). */
      catalog?: CrawlCatalog;
    }
  | { status: 'failed'; error: CrawlError };

export class CrawlRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tables: CrawlTables,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Saves the source, queues the crawl, records `crawl.requested`, and counts it for
   * today and this month, in one transaction. Throws ActiveCrawlError if the page
   * already has an active crawl (unless it is `replacing` that stale or finished crawl),
   * DailyLimitError if today's count has reached `dailyLimit`, and
   * TooManyActiveCrawlsError if `maxActive` crawls are already queued or running. Exact
   * even when submits race: the counters' conditions decide (and conflicts are retried).
   */
  async request(input: {
    userId: string;
    crawlId: string;
    sourceId: string;
    url: string;
    normalizedUrl: string;
    audit: Omit<AuditInput, 'userId'>;
    dailyLimit: number;
    maxActive: number;
    replacing?: string;
    aiSource?: AiSource;
    /** #50: a list run: where it reads its list, and the lists allowed today. */
    list?: { source: ListSource; perDay: number };
    /** T08b3: with the platform model, one free run is counted (exactly) against these. */
    platformRuns?: { perWeek: number; perMonth: number };
    /** #236 (0027): an agent's search carries its grant's write guard. */
    grantGuard?: GrantGuardItem;
    /** #374: answered from the shared catalog. */
    catalog?: CrawlCatalog;
    /** #385: a brought job: its text, on a crawl of kind `paste` (its source is its own). */
    paste?: CrawlPaste;
  }): Promise<Crawl> {
    // #50: no list runs allowed at all (the day's condition below cannot say so before the
    // day's first list).
    if (input.list && input.list.perDay < 1) throw new DailyLimitError();
    const at = this.now();
    const now = at.toISOString();
    const aiRun: PlatformRun | undefined = input.platformRuns
      ? { week: isoWeek(at), month: utcMonth(at) }
      : undefined;
    const crawl: Crawl = {
      userId: input.userId,
      crawlId: input.crawlId,
      type: 'crawl',
      sourceId: input.sourceId,
      url: input.normalizedUrl,
      trigger: 'user',
      ...(input.list ? { kind: 'list' as const, listSource: input.list.source } : {}),
      ...(input.paste ? { kind: 'paste' as const, paste: input.paste } : {}),
      ...(input.aiSource ? { aiSource: input.aiSource } : {}),
      ...(input.catalog ? { catalog: input.catalog } : {}),
      ...(aiRun ? { aiRun } : {}),
      status: 'queued',
      attempts: 0,
      ttl: Math.floor(at.getTime() / 1000) + CRAWL_TTL_SECONDS,
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    };
    try {
      // #236: an agent's search carries its grant's write guard, last, so each item keeps its
      // place below; GrantGuardError when the grant changed meanwhile.
      await withGrantGuard(
        [
          claimSource(this.tables.sources, {
            userId: input.userId,
            sourceId: input.sourceId,
            url: input.url,
            normalizedUrl: input.normalizedUrl,
            crawlId: input.crawlId,
            now,
            ...(input.list ? { kind: 'list' as const } : {}),
            ...(input.paste ? { kind: 'pasted' as const } : {}),
            ...(input.replacing !== undefined ? { replacing: input.replacing } : {}),
          }),
          {
            Put: {
              TableName: this.tables.crawls,
              Item: crawl,
              ConditionExpression: 'attribute_not_exists(userId)',
            },
          },
          {
            Put: {
              TableName: this.tables.audit,
              Item: auditItem({ ...input.audit, userId: input.userId }, at),
              ConditionExpression: 'attribute_not_exists(userId)',
            },
          },
          {
            Update: {
              TableName: this.tables.usage,
              Key: { userId: input.userId, sk: `DAY#${utcDay(at)}` },
              // #50: a list run is also counted in `lists`, only while the day has room for one.
              UpdateExpression: `SET crawls = if_not_exists(crawls, :zero) + :one${input.list ? ', lists = if_not_exists(lists, :zero) + :one' : ''}, #type = :day, #ttl = :ttl, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one`,
              ConditionExpression: input.list
                ? '(attribute_not_exists(crawls) OR crawls < :limit) AND (attribute_not_exists(lists) OR lists < :lists)'
                : 'attribute_not_exists(crawls) OR crawls < :limit',
              ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
              ExpressionAttributeValues: {
                ':zero': 0,
                ':one': 1,
                ':day': 'usage_day',
                ':ttl': Math.floor(at.getTime() / 1000) + USAGE_DAY_TTL_SECONDS,
                ':now': now,
                ':limit': input.dailyLimit,
                ...(input.list ? { ':lists': input.list.perDay } : {}),
              },
            },
          },
          {
            Update: {
              TableName: this.tables.usage,
              Key: { userId: input.userId, sk: `MONTH#${utcMonth(at)}` },
              // T08b3: a platform run is also counted here (a string set of crawl IDs, so a
              // failed crawl can give its run back), only while the month has room.
              UpdateExpression: `SET crawls = if_not_exists(crawls, :zero) + :one, #type = :month, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one${aiRun ? ' ADD platformRunIds :id' : ''}`,
              ...(input.platformRuns
                ? {
                    ConditionExpression:
                      'attribute_not_exists(platformRunIds) OR size(platformRunIds) < :perMonth',
                  }
                : {}),
              ExpressionAttributeNames: { '#type': 'type' },
              ExpressionAttributeValues: {
                ':zero': 0,
                ':one': 1,
                ':month': 'usage_month',
                ':now': now,
                ...(input.platformRuns
                  ? { ':id': new Set([input.crawlId]), ':perMonth': input.platformRuns.perMonth }
                  : {}),
              },
            },
          },
          {
            Update: {
              TableName: this.tables.usage,
              Key: { userId: input.userId, sk: ACTIVE_SK },
              // A string set: adding and removing the same ID is idempotent.
              UpdateExpression:
                'ADD crawlIds :id SET #type = :active, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one',
              ConditionExpression: 'attribute_not_exists(crawlIds) OR size(crawlIds) < :maxActive',
              ExpressionAttributeNames: { '#type': 'type' },
              ExpressionAttributeValues: {
                ':id': new Set([input.crawlId]),
                ':active': 'usage_active',
                ':now': now,
                ':one': 1,
                ':maxActive': input.maxActive,
              },
            },
          },
          ...(aiRun && input.platformRuns
            ? [
                {
                  Update: {
                    TableName: this.tables.usage,
                    Key: { userId: input.userId, sk: `AIWEEK#${aiRun.week}` },
                    UpdateExpression:
                      'ADD platformRunIds :id SET #type = :week, #ttl = :ttl, createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one',
                    ConditionExpression:
                      'attribute_not_exists(platformRunIds) OR size(platformRunIds) < :perWeek',
                    ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
                    ExpressionAttributeValues: {
                      ':id': new Set([input.crawlId]),
                      ':week': 'usage_week',
                      ':ttl': Math.floor(at.getTime() / 1000) + USAGE_WEEK_TTL_SECONDS,
                      ':now': now,
                      ':one': 1,
                      ':perWeek': input.platformRuns.perWeek,
                    },
                  },
                },
              ]
            : []),
        ],
        input.grantGuard,
        (all) => transactWrite(this.client, { TransactItems: all }),
      );
    } catch (error) {
      // An active crawl of the same page wins: a duplicate submit returns it and is not
      // counted. A full day is final; a full active set clears as crawls finish.
      if (cancelledAt(error, SOURCE_ITEM)) throw new ActiveCrawlError();
      if (cancelledAt(error, DAY_ITEM)) throw new DailyLimitError();
      if (cancelledAt(error, ACTIVE_ITEM)) throw new TooManyActiveCrawlsError();
      if (cancelledAt(error, MONTH_ITEM) || cancelledAt(error, WEEK_ITEM)) {
        throw new PlatformAllowanceError();
      }
      throw error;
    }
    return crawl;
  }

  async getSource(userId: string, sourceId: string): Promise<Source | undefined> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.sources,
        Key: { userId, sourceId },
        ConsistentRead: true,
      }),
    );
    return res.Item as Source | undefined;
  }

  async getCrawl(userId: string, crawlId: string): Promise<Crawl | undefined> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.crawls,
        Key: { userId, crawlId },
        ConsistentRead: true,
      }),
    );
    return res.Item as Crawl | undefined;
  }

  /**
   * The user's own crawls, newest first. #50: a list run's company crawls are left out (they
   * are newer than their list, and are reached through it); filtered pages are read until
   * the page is full, at most `MAX_LIST_READS` reads.
   */
  async listCrawls(userId: string, limit: number, after?: string): Promise<Page<Crawl>> {
    const items: Crawl[] = [];
    let start = after;
    for (let read = 0; read < MAX_LIST_READS; read += 1) {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.tables.crawls,
          KeyConditionExpression: 'userId = :u',
          // #385: a brought job's crawl is listed (one of the day's searches): leaving it out here
          // would empty pages after many of them.
          FilterExpression: 'attribute_not_exists(parentCrawlId)',
          ExpressionAttributeValues: { ':u': userId },
          ScanIndexForward: false,
          // A list adds at most `listCompanies` (50) company crawls above it.
          Limit: limit - items.length + MAX_LIST_CHILDREN,
          ...(start !== undefined ? { ExclusiveStartKey: { userId, crawlId: start } } : {}),
        }),
      );
      for (const item of (res.Items ?? []) as Crawl[]) {
        items.push(item);
        if (items.length === limit) return { items, next: item.crawlId };
      }
      const last = res.LastEvaluatedKey?.crawlId;
      if (typeof last !== 'string') return { items };
      start = last;
    }
    // Not full after the most reads allowed: the caller pages on from where they stopped.
    return start !== undefined ? { items, next: start } : { items };
  }

  /** The IDs in the user's active set (queued or running crawls, possibly stale). */
  async getActiveCrawlIds(userId: string): Promise<string[]> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.tables.usage,
        Key: { userId, sk: ACTIVE_SK },
        ConsistentRead: true,
      }),
    );
    const ids = res.Item?.crawlIds as Set<string> | undefined;
    return ids ? [...ids] : [];
  }

  /** Frees slots held by crawls that are finished or gone (self-healing; idempotent). */
  async releaseActive(userId: string, crawlIds: string[]): Promise<void> {
    if (crawlIds.length === 0) return;
    const { Update } = releaseActive(this.tables.usage, userId, crawlIds, this.now().toISOString());
    await this.client.send(new UpdateCommand(Update));
  }

  /**
   * The worker claims an attempt: `queued` or `running` (a retry) → `running`, counting
   * the attempt. Undefined when the crawl is missing or already finished (a duplicate).
   */
  async start(userId: string, crawlId: string): Promise<Crawl | undefined> {
    try {
      const res = await this.client.send(
        new UpdateCommand({
          TableName: this.tables.crawls,
          Key: { userId, crawlId },
          UpdateExpression:
            'SET #status = :running, attempts = attempts + :one, startedAt = if_not_exists(startedAt, :now), updatedAt = :now',
          ConditionExpression: '#status IN (:queued, :running)',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':running': 'running',
            ':queued': 'queued',
            ':one': 1,
            ':now': this.now().toISOString(),
          },
          ReturnValues: 'ALL_NEW',
        }),
      );
      return res.Attributes as Crawl;
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  /** Notes a retriable failure while a retry is pending. */
  async recordRetry(userId: string, crawlId: string, error: CrawlError): Promise<void> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.crawls,
          Key: { userId, crawlId },
          UpdateExpression: 'SET lastError = :error, updatedAt = :now',
          ConditionExpression: '#status = :running',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':error': trimError(error),
            ':running': 'running',
            ':now': this.now().toISOString(),
          },
        }),
      );
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
    }
  }

  /**
   * Ends a crawl and records it in the audit history, in one transaction; then frees
   * the source for the next crawl. False when the crawl was already finished.
   */
  async finish(
    crawl: Pick<Crawl, 'userId' | 'crawlId' | 'sourceId' | 'aiRun' | 'parentCrawlId'> &
      Partial<Pick<Crawl, 'paste'>>,
    outcome: FinishOutcome,
    audit: Omit<AuditInput, 'userId'>,
  ): Promise<boolean> {
    const { userId, crawlId, sourceId } = crawl;
    const at = this.now();
    const now = at.toISOString();
    // Both `result` and `error` are DynamoDB reserved words: always use placeholders.
    const field = outcome.status === 'succeeded' ? '#result' : '#error';
    // #374: a crawl the catalog answered read no page, so it has no `result`.
    const written = outcome.status === 'failed' || outcome.result !== undefined;
    const extra =
      outcome.status === 'succeeded'
        ? {
            ...(outcome.stats ? { ':stats': outcome.stats } : {}),
            ...(outcome.candidates?.length ? { ':candidates': outcome.candidates } : {}),
            ...(outcome.extraction ? { ':extraction': outcome.extraction } : {}),
            ...(outcome.catalog ? { ':catalog': outcome.catalog } : {}),
          }
        : {};
    const extraSet = Object.keys(extra)
      .map((placeholder) => `, #${placeholder.slice(1)} = ${placeholder}`)
      .join('');
    const extraNames = Object.fromEntries(
      Object.keys(extra).map((placeholder) => [`#${placeholder.slice(1)}`, placeholder.slice(1)]),
    );
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Update: {
              TableName: this.tables.crawls,
              Key: { userId, crawlId },
              // #385: a brought job's text is the job's once it ends: the run keeps its ID only,
              // so the run history reads small items.
              UpdateExpression: `SET #status = :status${written ? `, ${field} = :outcome` : ''}${extraSet}, finishedAt = :now, updatedAt = :now REMOVE lastError${crawl.paste ? ', #paste.#pasteText' : ''}`,
              ConditionExpression: '#status IN (:queued, :running)',
              ExpressionAttributeNames: {
                '#status': 'status',
                ...(crawl.paste ? { '#paste': 'paste', '#pasteText': 'description' } : {}),
                ...(!written
                  ? {}
                  : outcome.status === 'failed'
                    ? { '#error': 'error' }
                    : { '#result': 'result' }),
                ...extraNames,
              },
              ExpressionAttributeValues: {
                ':status': outcome.status,
                ...(written
                  ? {
                      ':outcome':
                        outcome.status === 'succeeded' ? outcome.result : trimError(outcome.error),
                    }
                  : {}),
                ':queued': 'queued',
                ':running': 'running',
                ':now': now,
                ...extra,
              },
            },
          },
          {
            Put: {
              TableName: this.tables.audit,
              Item: auditItem({ ...audit, userId }, at),
              ConditionExpression: 'attribute_not_exists(userId)',
            },
          },
          releaseActive(this.tables.usage, userId, [crawlId], now),
          // #50: a company crawl tells its list run it ended, in the same transaction, so the
          // list never waits for a crawl that is over. No condition: a list that ended early
          // (stale) still lets its company crawls finish.
          ...(crawl.parentCrawlId
            ? [
                {
                  Update: {
                    TableName: this.tables.crawls,
                    Key: { userId, crawlId: crawl.parentCrawlId },
                    UpdateExpression:
                      'DELETE runningIds :id ADD childrenEnded :one SET updatedAt = :now',
                    ExpressionAttributeValues: {
                      ':id': new Set([crawlId]),
                      ':one': 1,
                      ':now': now,
                    },
                  },
                },
              ]
            : []),
          // T08b3: a crawl that failed never reached its AI work: its free run is given back.
          ...(outcome.status === 'failed' && crawl.aiRun
            ? refundPlatformRun(this.tables.usage, userId, crawlId, crawl.aiRun, now)
            : []),
        ],
      });
    } catch (error) {
      if (cancelledAt(error, 0)) return false;
      throw error;
    }
    // Separate on purpose: if this page has moved on to a newer crawl, the condition
    // fails and nothing changes. If it never runs, the next submit sees a finished
    // active crawl and replaces it.
    const learned = outcome.status === 'succeeded' ? outcome.source : undefined;
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tables.sources,
          Key: { userId, sourceId },
          UpdateExpression: sourceUpdateExpression(learned),
          ConditionExpression: 'activeCrawlId = :crawlId',
          ...(learned
            ? {
                ExpressionAttributeNames: {
                  '#kind': 'kind',
                  '#stats': 'stats',
                  ...(learned.listedJobIds !== undefined ? { '#listed': 'listedJobIds' } : {}),
                },
              }
            : {}),
          ExpressionAttributeValues: {
            ':now': now,
            ':crawlId': crawlId,
            ...(learned
              ? {
                  ':kind': learned.kind,
                  ':stats': { lastFound: learned.lastFound },
                  ...(learned.ats ? { ':ats': learned.ats } : {}),
                  ...(learned.listedJobIds?.length
                    ? { ':listed': new Set(learned.listedJobIds) }
                    : {}),
                }
              : {}),
          },
        }),
      );
    } catch (error) {
      if (!isConditionFailure(error)) throw error;
    }
    return true;
  }
}

/**
 * Saves the source and makes `crawlId` its active crawl, only if it has none (or has the
 * `replacing` one): one crawl of a page at a time, even when two requests race.
 */
export function claimSource(
  table: string,
  input: {
    userId: string;
    sourceId: string;
    url: string;
    normalizedUrl: string;
    crawlId: string;
    now: string;
    /**
     * #50: a list's source is always a list; #385: a brought job's is `pasted`; any other
     * source's kind is learned when crawled.
     */
    kind?: 'list' | 'pasted';
    replacing?: string;
  },
) {
  return {
    Update: {
      TableName: table,
      Key: { userId: input.userId, sourceId: input.sourceId },
      UpdateExpression: [
        'SET #type = :source, #url = :url, normalizedUrl = :normalized',
        input.kind ? '#kind = :kind' : '#kind = if_not_exists(#kind, :kind)',
        'companyConfirmed = if_not_exists(companyConfirmed, :false)',
        'active = :true, schedule = if_not_exists(schedule, :manual)',
        'lastCrawlId = :crawlId, activeCrawlId = :crawlId',
        'createdAt = if_not_exists(createdAt, :now), updatedAt = :now, schemaVersion = :one',
      ].join(', '),
      ConditionExpression:
        input.replacing === undefined
          ? 'attribute_not_exists(activeCrawlId)'
          : 'attribute_not_exists(activeCrawlId) OR activeCrawlId = :replacing',
      ExpressionAttributeNames: { '#type': 'type', '#url': 'url', '#kind': 'kind' },
      ExpressionAttributeValues: {
        ':source': 'source',
        ':url': input.url,
        ':normalized': input.normalizedUrl,
        ':kind': input.kind ?? 'unknown',
        ':false': false,
        ':true': true,
        ':manual': { type: 'manual' },
        ':crawlId': input.crawlId,
        ':now': input.now,
        ':one': 1,
        ...(input.replacing !== undefined ? { ':replacing': input.replacing } : {}),
      },
    },
  };
}

/** The source's update after a crawl ends. DynamoDB cannot store an empty set: it is removed. */
function sourceUpdateExpression(learned: SourceUpdate | undefined): string {
  const set = ['lastCrawledAt = :now', 'updatedAt = :now'];
  const remove = ['activeCrawlId'];
  if (learned) {
    set.push('#kind = :kind', '#stats = :stats');
    if (learned.ats) set.push('ats = :ats');
    if (learned.listedJobIds?.length) set.push('#listed = :listed');
    else if (learned.listedJobIds !== undefined) remove.push('#listed');
  }
  return `SET ${set.join(', ')} REMOVE ${remove.join(', ')}`;
}

function trimError(error: CrawlError): CrawlError {
  return { code: error.code, message: error.message.slice(0, MAX_MESSAGE_LENGTH) };
}

/** Positions in `request`'s transaction. */
const SOURCE_ITEM = 0;
const DAY_ITEM = 3;
const MONTH_ITEM = 4;
const ACTIVE_ITEM = 5;
const WEEK_ITEM = 6;

/** Removes crawls from the user's active set (idempotent; the set disappears when empty). */
function releaseActive(table: string, userId: string, crawlIds: string[], now: string) {
  return {
    Update: {
      TableName: table,
      Key: { userId, sk: ACTIVE_SK },
      UpdateExpression: 'DELETE crawlIds :ids SET updatedAt = :now',
      ExpressionAttributeValues: { ':ids': new Set(crawlIds), ':now': now },
    },
  };
}

/** Today's (UTC) `DAY#` usage item. */
async function dayUsage(
  client: DynamoDBDocumentClient,
  usageTable: string,
  userId: string,
  at: Date,
): Promise<Record<string, unknown> | undefined> {
  const res = await client.send(
    new GetCommand({
      TableName: usageTable,
      Key: { userId, sk: `DAY#${utcDay(at)}` },
      ConsistentRead: true,
    }),
  );
  return res.Item;
}

/** How many crawls the user has started today (UTC). */
export async function crawlsToday(
  client: DynamoDBDocumentClient,
  usageTable: string,
  userId: string,
  at: Date,
): Promise<number> {
  return Number((await dayUsage(client, usageTable, userId, at))?.crawls ?? 0);
}

/** #50: the crawls and the list runs the user has started today (UTC), in one read. */
export async function usageToday(
  client: DynamoDBDocumentClient,
  usageTable: string,
  userId: string,
  at: Date,
): Promise<{ crawls: number; lists: number }> {
  const item = await dayUsage(client, usageTable, userId, at);
  return { crawls: Number(item?.crawls ?? 0), lists: Number(item?.lists ?? 0) };
}

/** Takes the crawl's ID out of the week's and month's platform runs (idempotent). */
function refundPlatformRun(
  usage: string,
  userId: string,
  crawlId: string,
  run: PlatformRun,
  now: string,
) {
  return [`AIWEEK#${run.week}`, `MONTH#${run.month}`].map((sk) => ({
    Update: {
      TableName: usage,
      Key: { userId, sk },
      UpdateExpression: 'DELETE platformRunIds :id SET updatedAt = :now',
      ExpressionAttributeValues: { ':id': new Set([crawlId]), ':now': now },
    },
  }));
}

/** The free platform runs used this week and month (T08b3), for limits and `GET /me/ai-usage`. */
export async function platformRunsUsed(
  client: DynamoDBDocumentClient,
  usageTable: string,
  userId: string,
  at: Date,
): Promise<{ week: number; month: number }> {
  const [week, month] = await Promise.all(
    [`AIWEEK#${isoWeek(at)}`, `MONTH#${utcMonth(at)}`].map((sk) =>
      client.send(
        new GetCommand({ TableName: usageTable, Key: { userId, sk }, ConsistentRead: true }),
      ),
    ),
  );
  const size = (item: Record<string, unknown> | undefined) =>
    item?.platformRunIds instanceof Set ? item.platformRunIds.size : 0;
  return { week: size(week?.Item), month: size(month?.Item) };
}
