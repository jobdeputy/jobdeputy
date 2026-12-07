import { type DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

/**
 * #370 (data-model section 19): `ROBOTS#<host>` items in `catalog-boards`, a host's robots.txt
 * rules that apply to us (one per line, `encodeRules` in `@jobdeputy/catalog`; empty for no
 * rules), kept 24 hours. Only a clear answer is stored. DynamoDB deletes late: an item past its
 * `ttl` reads as absent. Fits `RobotsCache` in `@jobdeputy/catalog`.
 */
export const ROBOTS_TTL_SECONDS = 24 * 60 * 60;

const HOST = /^[a-z0-9.-]{1,253}$/;

export class CatalogRobotsCache {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async get(host: string): Promise<string | undefined> {
    if (!HOST.test(host)) return undefined;
    const { Item } = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { boardKey: `ROBOTS#${host}` } }),
    );
    if (typeof Item?.rules !== 'string' || typeof Item.ttl !== 'number') return undefined;
    return Item.ttl > this.now().getTime() / 1000 ? Item.rules : undefined;
  }

  async put(host: string, rules: string): Promise<void> {
    // A host outside plain names (an IPv6 literal, an underscore) is not cached, as `get` says.
    if (!HOST.test(host)) return;
    const at = this.now();
    await this.client.send(
      new PutCommand({
        TableName: this.table,
        Item: {
          boardKey: `ROBOTS#${host}`,
          rules,
          checkedAt: at.toISOString(),
          ttl: Math.floor(at.getTime() / 1000) + ROBOTS_TTL_SECONDS,
          schemaVersion: 1,
        },
      }),
    );
  }
}
