import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { isConditionFailure } from './client.js';
import { ConcurrentUpdateError } from './transact.js';

/**
 * `usage` → `COMPANY#<companyKey>` (T08c): the jobs shown for one company, at most the
 * user's per-company limit. Replaced whole by each crawl that ranks the company, only
 * if nobody changed it meanwhile (`version`), so two crawls at once stay exact.
 */
export interface ShownJobs {
  /**
   * jobId → what it was ranked by: role priority `p`, #760 `w` (its title only has the role's
   * words), `postedAt` `t`, T08d LLM score `s`.
   */
  shown: Record<string, { p: number; w?: true; t?: string; s?: number }>;
  /** 0 when the item does not exist yet. */
  version: number;
}

/** One company's shown jobs, as `GET /me/companies` reads them (#49). */
export interface CompanyShown {
  companyKey: string;
  shown: ShownJobs['shown'];
}

export class ShownConflictError extends Error {
  override name = 'ShownConflictError';
}

/** #1037: tries of one job's place while crawls rank its company. */
const PLACE_ATTEMPTS = 4;

export const companySk = (companyKey: string) => `COMPANY#${companyKey}`;

export class CompanyLimitRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async get(userId: string, companyKey: string): Promise<ShownJobs> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { userId, sk: companySk(companyKey) },
        ConsistentRead: true,
      }),
    );
    const item = res.Item;
    return {
      shown: (item?.shown as ShownJobs['shown']) ?? {},
      version: (item?.version as number) ?? 0,
    };
  }

  /** Replaces the shown jobs if the item is still at `expectedVersion`; else ShownConflictError. */
  async put(
    userId: string,
    companyKey: string,
    shown: ShownJobs['shown'],
    expectedVersion: number,
  ): Promise<void> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.table,
          Item: {
            userId,
            sk: companySk(companyKey),
            type: 'company_shown',
            companyKey,
            shown,
            version: expectedVersion + 1,
            updatedAt: this.now().toISOString(),
            schemaVersion: 1,
          },
          ConditionExpression:
            expectedVersion === 0 ? 'attribute_not_exists(userId)' : 'version = :expected',
          ...(expectedVersion === 0
            ? {}
            : { ExpressionAttributeValues: { ':expected': expectedVersion } }),
        }),
      );
    } catch (error) {
      if (isConditionFailure(error)) throw new ShownConflictError(companyKey);
      throw error;
    }
  }

  /** Closed jobs free their places (and a crawl ranking the company meanwhile starts again). */
  async release(userId: string, companyKey: string, jobIds: string[]): Promise<void> {
    if (jobIds.length === 0) return;
    const names: Record<string, string> = { '#shown': 'shown' };
    const paths = jobIds.map((id, i) => {
      names[`#j${i}`] = id;
      return `#shown.#j${i}`;
    });
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, sk: companySk(companyKey) },
          UpdateExpression: `REMOVE ${paths.join(', ')} SET version = version + :one, updatedAt = :now`,
          ConditionExpression: 'attribute_exists(#shown)',
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: { ':one': 1, ':now': this.now().toISOString() },
        }),
      );
    } catch (error) {
      // Nothing shown for this company yet: nothing to free.
      if (!isConditionFailure(error)) throw error;
    }
  }

  /**
   * #1037: a job the person put aside gives up its place at once (`entry` undefined), or one they
   * brought back has it again (it may then be one too many: a reader shows the best up to the limit,
   * and the next ranking settles it). Only its own entry changes; a crawl ranking the company
   * meanwhile starts again, as this does when a crawl was first. With GetItem and PutItem alone, as
   * a ranking.
   */
  async setPlace(
    userId: string,
    companyKey: string,
    jobId: string,
    entry: ShownJobs['shown'][string] | undefined,
  ): Promise<void> {
    for (let tries = 1; ; tries++) {
      const { shown, version } = await this.get(userId, companyKey);
      if (jobId in shown === (entry !== undefined)) return;
      const { [jobId]: _was, ...others } = shown;
      try {
        await this.put(userId, companyKey, entry ? { ...others, [jobId]: entry } : others, version);
        return;
      } catch (error) {
        if (!(error instanceof ShownConflictError)) throw error;
        if (tries >= PLACE_ATTEMPTS) throw new ConcurrentUpdateError('company place');
      }
    }
  }

  /**
   * #49: every company with shown jobs, in key order (the caller ranks them). One item per
   * company the user crawled, each at most the per-company maximum, so this stays small;
   * eventually consistent is enough for a list.
   */
  async listShown(userId: string): Promise<CompanyShown[]> {
    const companies: CompanyShown[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'userId = :u AND begins_with(sk, :p)',
          ExpressionAttributeValues: { ':u': userId, ':p': 'COMPANY#' },
          ProjectionExpression: 'sk, shown',
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
      );
      for (const item of res.Items ?? []) {
        const shown = (item.shown as ShownJobs['shown'] | undefined) ?? {};
        if (Object.keys(shown).length === 0) continue;
        companies.push({ companyKey: String(item.sk).slice('COMPANY#'.length), shown });
      }
      start = res.LastEvaluatedKey;
    } while (start);
    return companies;
  }
}
