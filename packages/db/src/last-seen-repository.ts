import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/**
 * #700: `usage` → `SEEN`: the UTC day of a person's last visit (a signed-in call to the web app's
 * API, or an MCP call), so the daily top 3 can skip a person who has been away for 30 days.
 * Written at most once a day: the update's condition refuses a second write the same day, and the
 * API's `seenMarker` keeps a container from even trying twice. Erased with the account (`usage`
 * is on the deletion list).
 */
export const SEEN_SK = 'SEEN';

const utcDay = (at: Date): string => at.toISOString().slice(0, 10);

export class LastSeenRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Today as `seenOn`, unless it is already today (or later). Returns whether it wrote. Only
   * `SEEN`'s own attributes: it can never change another item.
   */
  async markSeen(userId: string): Promise<boolean> {
    const at = this.now();
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { userId, sk: SEEN_SK },
          UpdateExpression:
            'SET seenOn = :today, #type = :type, updatedAt = :at, schemaVersion = :v, createdAt = if_not_exists(createdAt, :at)',
          ConditionExpression: 'attribute_not_exists(seenOn) OR seenOn < :today',
          ExpressionAttributeNames: { '#type': 'type' },
          ExpressionAttributeValues: {
            ':today': utcDay(at),
            ':type': 'seen',
            ':at': at.toISOString(),
            ':v': 1,
          },
          ReturnValues: 'NONE',
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
      throw error;
    }
  }

  /** The UTC day (YYYY-MM-DD) of the person's last visit; undefined when none is recorded. */
  async seenOn(userId: string): Promise<string | undefined> {
    const res = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { userId, sk: SEEN_SK },
        ProjectionExpression: 'seenOn',
      }),
    );
    const seenOn = res.Item?.seenOn;
    return typeof seenOn === 'string' ? seenOn : undefined;
  }
}

/**
 * #700: the API's side of `SEEN`: one `markSeen` a person a UTC day per container, never more,
 * and never failing the request it rides on (a failed write is reported and tried on the next
 * visit). Keeps at most `size` people in mind; past that it starts afresh, which costs at most
 * one more conditional write each.
 */
export function seenMarker(
  repository: Pick<LastSeenRepository, 'markSeen'>,
  options: { now?: () => Date; size?: number; onError?: (error: unknown) => void } = {},
): (userId: string) => Promise<void> {
  const now = options.now ?? (() => new Date());
  const size = options.size ?? 10_000;
  const marked = new Map<string, string>();
  return async (userId) => {
    const today = utcDay(now());
    if (marked.get(userId) === today) return;
    try {
      await repository.markSeen(userId);
      if (marked.size >= size) marked.clear();
      marked.set(userId, today);
    } catch (error) {
      options.onError?.(error);
    }
  };
}
