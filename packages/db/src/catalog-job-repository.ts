import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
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
  async getJob(boardKey: string, jobId: string): Promise<CatalogJob | undefined> {
    const { Item } = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { boardKey, jobId }, ConsistentRead: true }),
    );
    return Item ? fromItem(Item) : undefined;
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
