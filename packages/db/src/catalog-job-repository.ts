import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import {
  BatchGetCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import type { CatalogJob, JobField, JobLevel } from '@jobdeputy/shared';
import { isConditionFailure } from './client.js';

/**
 * #369 (0034, data-model section 20): one item per posting in the shared catalog, in
 * `catalog-jobs` (keys `boardKey`, `jobId`). About 1 KB an item: the description is in S3.
 * Every write carries `rev`, which only goes up, so a replayed or older write changes nothing.
 */

export type { CatalogJob, JobField, JobLevel };

/** The two string-set attributes: stored as sets, read back as sorted arrays. */
const SETS = ['countries', 'remoteCountries'] as const;

function toItem(job: CatalogJob): Record<string, unknown> {
  const item: Record<string, unknown> = { ...job };
  for (const name of SETS) {
    const values = job[name];
    // DynamoDB has no empty set: an empty list is no attribute at all.
    if (values === undefined || values.length === 0) delete item[name];
    else item[name] = new Set(values);
  }
  return item;
}

/** #385: what a brought job's match reads of a catalog job. */
const MATCH_FIELDS = [
  'boardKey',
  'jobId',
  'title',
  'companyName',
  'locations',
  'jobUrl',
  'applyUrl',
  'closedAt',
  'ttl',
  // #399: a brought job's match carries its employer's sponsor record.
  'sponsor',
] as const;

function fromItem(item: Record<string, unknown>): CatalogJob {
  const job = { ...item } as Record<string, unknown>;
  for (const name of SETS) {
    const values = item[name];
    if (values instanceof Set) job[name] = [...values].map(String).sort();
  }
  return job as unknown as CatalogJob;
}

/**
 * A job from an image of the table's stream (#382), read as the repository reads an item.
 * The image is in DynamoDB's wire form (`{ S: … }`), as a stream record carries it.
 */
export function catalogJobFromImage(image: Record<string, unknown>): CatalogJob {
  return fromItem(
    unmarshall(image as Record<string, AttributeValue>, { wrapNumbers: false }) as Record<
      string,
      unknown
    >,
  );
}

/** DynamoDB reads at most this many items in one batch. */
const BATCH_GET_MAX = 100;
/** The most parts a scan is read in side by side (`scanJobs`). */
export const MAX_SCAN_SEGMENTS = 16;
/**
 * How often a scan's page is asked for when DynamoDB throttles it, and the first wait
 * (doubled each time: 0.2, 0.4, 0.8, 1.6 s). Beside the SDK's own few quick tries.
 */
export const SCAN_ATTEMPTS = 5;
export const SCAN_RETRY_MS = 200;

/** DynamoDB's answers that say "too fast", not "wrong". */
const throttled = (error: unknown): boolean =>
  error instanceof Error &&
  [
    'ProvisionedThroughputExceededException',
    'ThrottlingException',
    'RequestLimitExceeded',
  ].includes(error.name);

/** How often a batch is asked for, its throttled keys again after 50 ms doubling (3 s in all). */
const BATCH_GET_ATTEMPTS = 7;

export class CatalogJobRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  /**
   * Writes the whole job (new, changed, reopened or closed) if it is new or its `rev` is higher
   * than the stored one. `stale` when the stored job is as new or newer: a replay or an older
   * write, which changes nothing and is not an error. Two writers that both built rev N+1 get
   * one `written` and one `stale`: a writer that is told `stale` reads the job again before it
   * changes it. The guard lasts as long as the item: once
   * the time to live has deleted a closed job, an old write would add it again, so a writer
   * builds each job from a read of the table made in the same visit, never from an old message.
   */
  async saveJob(job: CatalogJob): Promise<'written' | 'stale'> {
    if (!Number.isInteger(job.rev) || job.rev < 1) throw new RangeError(`Bad rev: ${job.rev}`);
    if (job.jobId.startsWith('ats:') && !job.jobId.startsWith(`ats:${job.boardKey}:`)) {
      throw new RangeError(`${job.jobId} is not a job of ${job.boardKey}`);
    }
    // A ttl only on a closed job (an open job must never expire), in epoch seconds, within 30
    // days of the close (14 is the rule; milliseconds would keep it for ever).
    if ((job.ttl === undefined) !== (job.closedAt === undefined)) {
      throw new RangeError('A job has a ttl exactly when it is closed');
    }
    if (job.ttl !== undefined && job.closedAt !== undefined) {
      const closed = Date.parse(job.closedAt) / 1000;
      if (!Number.isInteger(job.ttl) || !(job.ttl > closed && job.ttl <= closed + 30 * 86_400)) {
        throw new RangeError(`Bad ttl ${job.ttl} for a job closed at ${job.closedAt}`);
      }
    }
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.table,
          Item: toItem(job),
          ConditionExpression: 'attribute_not_exists(jobId) OR #rev < :rev',
          ExpressionAttributeNames: { '#rev': 'rev' },
          ExpressionAttributeValues: { ':rev': job.rev },
        }),
      );
      return 'written';
    } catch (error) {
      if (isConditionFailure(error)) return 'stale';
      throw error;
    }
  }

  /** A job as stored. DynamoDB deletes late: a caller treats one past its `ttl` as gone. */
  async getJob(
    boardKey: string,
    jobId: string,
    options: { abortSignal?: AbortSignal } = {},
  ): Promise<CatalogJob | undefined> {
    const { Item } = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { boardKey, jobId }, ConsistentRead: true }),
      options.abortSignal ? { abortSignal: options.abortSignal } : {},
    );
    return Item ? fromItem(Item) : undefined;
  }

  /**
   * #385: a board's open jobs as a brought job's match needs them (title, employer, places, links),
   * read at half the cost (not strongly consistent: a match is a help, never a condition) and at
   * most `maxPages` pages (DynamoDB pages at 1 MB). `complete` false when the board is larger:
   * the caller then treats the board as unchecked.
   */
  async matchCandidates(
    boardKey: string,
    options: { maxPages: number; abortSignal?: AbortSignal },
  ): Promise<{ jobs: CatalogJob[]; complete: boolean }> {
    const jobs: CatalogJob[] = [];
    let start: Record<string, unknown> | undefined;
    for (let page = 0; page < options.maxPages; page += 1) {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: '#board = :board',
          FilterExpression: 'attribute_not_exists(#closed)',
          ProjectionExpression: MATCH_FIELDS.map((_, i) => `#f${i}`).join(', '),
          ExpressionAttributeNames: {
            '#board': 'boardKey',
            '#closed': 'closedAt',
            ...Object.fromEntries(MATCH_FIELDS.map((field, i) => [`#f${i}`, field])),
          },
          ExpressionAttributeValues: { ':board': boardKey },
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
        options.abortSignal ? { abortSignal: options.abortSignal } : {},
      );
      for (const item of res.Items ?? []) jobs.push(fromItem(item));
      start = res.LastEvaluatedKey;
      if (start === undefined) return { jobs, complete: true };
    }
    return { jobs, complete: false };
  }

  /** Every open job of a board, from one query over its partition. Strongly consistent. */
  openJobs(boardKey: string): Promise<CatalogJob[]> {
    return this.query(boardKey, true);
  }

  /**
   * #372: every job of a board, open and closed, from one query over its partition. Strongly
   * consistent, so a visit compares the list with what was last written. The closed ones are
   * there to be reopened or matched as a repost's original. DynamoDB deletes late: a closed job
   * past its `ttl` may still be returned, and the caller treats it as gone.
   */
  boardJobs(boardKey: string): Promise<CatalogJob[]> {
    return this.query(boardKey, false);
  }

  /** One partition, page by page (DynamoDB pages at 1 MB). */
  private async query(boardKey: string, openOnly: boolean): Promise<CatalogJob[]> {
    const jobs: CatalogJob[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'boardKey = :board',
          ...(openOnly ? { FilterExpression: 'attribute_not_exists(closedAt)' } : {}),
          ExpressionAttributeValues: { ':board': boardKey },
          ConsistentRead: true,
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
      );
      for (const item of page.Items ?? []) jobs.push(fromItem(item));
      start = page.LastEvaluatedKey;
    } while (start !== undefined);
    return jobs;
  }

  /**
   * #382 (the weekly repair): every item of the table, a page at a time (DynamoDB pages at
   * 1 MB), with only the named attributes. Not strongly consistent, at half the cost: the
   * repair reads again, with `getJobs`, every job it then acts on. Nothing is checked: an
   * item is given as it is stored.
   *
   * `segments`: how many parts of the table are read side by side (DynamoDB's parallel
   * scan), one request in flight a part. The cost is the same; a large table is read that
   * many times faster. The pages then come in the order they arrive, a board's jobs still
   * together in one part. A request DynamoDB throttles is asked again, a few times and
   * slower each time (`SCAN_ATTEMPTS`): parts side by side may meet on one partition. Any
   * other failure, or a throttle after the last try, is thrown, and the pass ends.
   */
  async *scanJobs(
    attributes: readonly string[],
    segments = 1,
  ): AsyncGenerator<Record<string, unknown>[]> {
    if (!Number.isInteger(segments) || segments < 1 || segments > MAX_SCAN_SEGMENTS) {
      throw new Error(`A scan is read in 1 to ${MAX_SCAN_SEGMENTS} parts, not ${segments}`);
    }
    // Every name through a placeholder: none can clash with a reserved word.
    const names = Object.fromEntries(attributes.map((name, i) => [`#a${i}`, name]));
    const command = (segment: number, start: Record<string, unknown> | undefined) =>
      new ScanCommand({
        TableName: this.table,
        ProjectionExpression: Object.keys(names).join(', '),
        ExpressionAttributeNames: names,
        ...(segments > 1 ? { Segment: segment, TotalSegments: segments } : {}),
        ...(start ? { ExclusiveStartKey: start } : {}),
      });
    const send = async (segment: number, start: Record<string, unknown> | undefined) => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await this.client.send(command(segment, start));
        } catch (error) {
          if (!throttled(error) || attempt >= SCAN_ATTEMPTS) throw error;
          await new Promise((r) => setTimeout(r, SCAN_RETRY_MS * 2 ** (attempt - 1)));
        }
      }
    };
    const ask = (segment: number, start: Record<string, unknown> | undefined) => {
      const page = send(segment, start).then((found) => ({ segment, found }));
      // Thrown to the caller by the race below; this keeps a second failure, of a part
      // nobody waits for any more, from being an unhandled one.
      page.catch(() => {});
      return page;
    };
    const waiting = new Map(
      Array.from({ length: segments }, (_, part) => [part, ask(part, undefined)]),
    );
    while (waiting.size > 0) {
      const { segment, found } = await Promise.race(waiting.values());
      if (found.LastEvaluatedKey === undefined) waiting.delete(segment);
      else waiting.set(segment, ask(segment, found.LastEvaluatedKey));
      yield (found.Items ?? []).map((item) => fromItem(item) as unknown as Record<string, unknown>);
    }
  }

  /**
   * #382 (the weekly repair): the jobs with these keys as they are now, strongly consistent,
   * a hundred a request. A job that is not there is left out; the order is not kept. Keys
   * DynamoDB did not process (it throttled) are asked for again, and a batch that is still
   * not read after the retries is thrown.
   */
  async getJobs(keys: readonly { boardKey: string; jobId: string }[]): Promise<CatalogJob[]> {
    const jobs: CatalogJob[] = [];
    for (let i = 0; i < keys.length; i += BATCH_GET_MAX) {
      let left: Record<string, unknown>[] = keys
        .slice(i, i + BATCH_GET_MAX)
        .map(({ boardKey, jobId }) => ({ boardKey, jobId }));
      for (let attempt = 1; left.length > 0; attempt += 1) {
        const res = await this.client.send(
          new BatchGetCommand({
            RequestItems: { [this.table]: { Keys: left, ConsistentRead: true } },
          }),
        );
        for (const item of res.Responses?.[this.table] ?? []) jobs.push(fromItem(item));
        left = res.UnprocessedKeys?.[this.table]?.Keys ?? [];
        if (left.length === 0) break;
        if (attempt >= BATCH_GET_ATTEMPTS) throw new Error('Catalog jobs not read after retries');
        await new Promise((r) => setTimeout(r, 50 * 2 ** (attempt - 1)));
      }
    }
    return jobs;
  }

  /**
   * #374: whether the catalog holds a job that is open: its key and close only, one read unit. A
   * closed job is not one to answer a link with (the link's own posting is read, or asked for).
   */
  async hasOpenJob(boardKey: string, jobId: string): Promise<boolean> {
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { boardKey, jobId },
        ConsistentRead: true,
        ProjectionExpression: 'jobId, closedAt',
      }),
    );
    return Item !== undefined && Item.closedAt === undefined;
  }
}
