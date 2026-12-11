import { BatchGetCommand, type DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/**
 * #388 (data-model section 19): `SITES#<host>` items in `catalog-boards`, the board import's
 * `--workday-sites` step's memory of a Workday tenant host, written only by a `--write` run of
 * that step. `checkedAt`: when the step last read the host's robots.txt itself (an answer: a 2xx,
 * or a 4xx that names no site). `refusedAt`: when the host last refused it (a 429, a 5xx, a
 * timeout, no connection), kept apart so the host still counts as never read. The step asks the
 * hosts never tried first, then those refused longest ago, then the longest unread, and none read
 * within a week, so runs a day apart move through every host. Not the robots.txt cache
 * (`ROBOTS#`, 24 hours, rules only, refreshed by every visit): only this step writes or reads
 * these. Kept 30 days from the last write; DynamoDB deletes late, so an item past its `ttl` reads
 * as absent.
 */
export const SITES_TTL_SECONDS = 30 * 24 * 60 * 60;

/** What the step remembers of one host. */
export interface SitesMemoryRecord {
  checkedAt?: string;
  refusedAt?: string;
}

const HOST = /^[a-z0-9.-]{1,253}$/;
/** BatchGetItem's most keys a call. */
const BATCH = 100;
/** Calls for unprocessed keys before the rest are left as never read (one more request each at most). */
const MAX_ROUNDS = 10;
/** The first pause before unprocessed keys are asked again; it doubles each time, up to 2 s. */
const RETRY_BASE_MS = 50;
const RETRY_MAX_MS = 2_000;

export class CatalogSitesMemory {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /** What the step remembers of each of these hosts (only those it wrote within 30 days). */
  async read(hosts: readonly string[]): Promise<Map<string, SitesMemoryRecord>> {
    const found = new Map<string, SitesMemoryRecord>();
    let pending = [...new Set(hosts.filter((h) => HOST.test(h)))].map((h) => ({
      boardKey: `SITES#${h}`,
    }));
    const nowS = this.now().getTime() / 1000;
    // Every key once, and a few more calls for the keys DynamoDB leaves unprocessed.
    const maxCalls = Math.ceil(pending.length / BATCH) + MAX_ROUNDS;
    let retries = 0;
    for (let call = 0; pending.length > 0 && call < maxCalls; call++) {
      const keys = pending.slice(0, BATCH);
      pending = pending.slice(BATCH);
      const answer = await this.client.send(
        new BatchGetCommand({ RequestItems: { [this.table]: { Keys: keys } } }),
      );
      for (const item of answer.Responses?.[this.table] ?? []) {
        const key = String(item.boardKey);
        if (!key.startsWith('SITES#') || typeof item.ttl !== 'number' || item.ttl <= nowS) continue;
        const record: SitesMemoryRecord = {};
        if (typeof item.checkedAt === 'string') record.checkedAt = item.checkedAt;
        if (typeof item.refusedAt === 'string') record.refusedAt = item.refusedAt;
        if (record.checkedAt !== undefined || record.refusedAt !== undefined) {
          found.set(key.slice('SITES#'.length), record);
        }
      }
      const again = (answer.UnprocessedKeys?.[this.table]?.Keys ?? []) as { boardKey: string }[];
      if (again.length > 0) {
        pending.push(...again);
        // DynamoDB leaves keys unprocessed when it is busy: pause before asking again.
        await this.sleep(Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** retries));
        retries += 1;
      }
    }
    return found;
  }

  /** The step read this host's robots.txt at `at`. */
  async note(host: string, at: Date): Promise<void> {
    await this.set(host, 'checkedAt', at);
  }

  /** The host refused the step at `at`; when it was last read stays as it was. */
  async noteRefused(host: string, at: Date): Promise<void> {
    await this.set(host, 'refusedAt', at);
  }

  private async set(host: string, field: 'checkedAt' | 'refusedAt', at: Date): Promise<void> {
    if (!HOST.test(host)) return;
    await this.client.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { boardKey: `SITES#${host}` },
        UpdateExpression: `SET ${field} = :at, #ttl = :ttl, schemaVersion = :v`,
        ExpressionAttributeNames: { '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':at': at.toISOString(),
          ':ttl': Math.floor(at.getTime() / 1000) + SITES_TTL_SECONDS,
          ':v': 1,
        },
      }),
    );
  }
}
