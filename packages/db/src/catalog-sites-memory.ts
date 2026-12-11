import { BatchGetCommand, type DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

/**
 * #388 (data-model section 19): `SITES#<host>` items in `catalog-boards`, when the board
 * import's `--workday-sites` step last read a Workday tenant host's robots.txt itself (an answer:
 * a 2xx, or a 4xx that names no site; never a 429, a 5xx or no answer). The step reads the hosts
 * it never read first, then the longest unread, and none read within a week, so runs a day apart
 * move through every host. Not the robots.txt cache (`ROBOTS#`, 24 hours, rules only, refreshed
 * by every visit): only this step writes or reads these. Kept 30 days; DynamoDB deletes late, so
 * an item past its `ttl` reads as absent.
 */
export const SITES_TTL_SECONDS = 30 * 24 * 60 * 60;

const HOST = /^[a-z0-9.-]{1,253}$/;
/** BatchGetItem's most keys a call. */
const BATCH = 100;
/** Calls for unprocessed keys before the rest are left as never read (read first: the safe side for progress, one more request each). */
const MAX_ROUNDS = 10;

export class CatalogSitesMemory {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** When the step last read each of these hosts (only those it read within 30 days). */
  async checkedAt(hosts: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    let pending = [...new Set(hosts.filter((h) => HOST.test(h)))].map((h) => ({
      boardKey: `SITES#${h}`,
    }));
    const nowS = this.now().getTime() / 1000;
    // Every key once, and a few more calls for the keys DynamoDB leaves unprocessed.
    const maxCalls = Math.ceil(pending.length / BATCH) + MAX_ROUNDS;
    for (let call = 0; pending.length > 0 && call < maxCalls; call++) {
      const keys = pending.slice(0, BATCH);
      pending = pending.slice(BATCH);
      const answer = await this.client.send(
        new BatchGetCommand({ RequestItems: { [this.table]: { Keys: keys } } }),
      );
      for (const item of answer.Responses?.[this.table] ?? []) {
        const key = String(item.boardKey);
        if (
          key.startsWith('SITES#') &&
          typeof item.checkedAt === 'string' &&
          typeof item.ttl === 'number' &&
          item.ttl > nowS
        ) {
          found.set(key.slice('SITES#'.length), item.checkedAt);
        }
      }
      const again = answer.UnprocessedKeys?.[this.table]?.Keys ?? [];
      pending.push(...(again as { boardKey: string }[]));
    }
    return found;
  }

  /** The step read this host's robots.txt at `at`. */
  async note(host: string, at: Date): Promise<void> {
    if (!HOST.test(host)) return;
    await this.client.send(
      new PutCommand({
        TableName: this.table,
        Item: {
          boardKey: `SITES#${host}`,
          checkedAt: at.toISOString(),
          ttl: Math.floor(at.getTime() / 1000) + SITES_TTL_SECONDS,
          schemaVersion: 1,
        },
      }),
    );
  }
}
