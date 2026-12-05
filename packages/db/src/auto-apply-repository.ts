import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  type AutoApplyPauseReason,
  type AutoApplyProgress,
  type AutoApplyResetReason,
  addToStreak,
  type PersonReset,
  type StreakEntry,
} from '@jobdeputy/shared/auto-apply';

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

/**
 * #248 (decision 0028): what agent calls change about auto-apply, in `usage` (the MCP function
 * writes nothing on a grant but `lastUsedOn`): one item per grant, `GRANT#<grantId>#AUTO`, with
 * the clean streak, the last reset and a pause flag; and one per person, `AUTO_APPLY_RESET`, the
 * person's last edit that resets every streak. The person's own setting is on the grant
 * (`autoApply`, written by the web routes only). #249 adds the reservations and the day's count.
 */
export interface AutoApplyRecord extends AutoApplyProgress {
  userId: string;
  sk: string;
  type: 'auto_apply';
  grantId: string;
  platform: string;
  /** Bumped on every write; each write is conditional on the version read. */
  version: number;
  updatedAt: string;
  /** 180 days after the last write: past a grant's 90 days unused, so never before it. */
  ttl: number;
  schemaVersion: 1;
}

export interface PersonResetRecord extends PersonReset {
  userId: string;
  sk: typeof AUTO_APPLY_RESET_SK;
  type: 'auto_apply_reset';
}

/** What a read gives: the grant's progress and the person's last resetting edit (either absent). */
export interface AutoApplyRead {
  progress?: AutoApplyRecord;
  personReset?: PersonResetRecord;
}

export const autoApplySk = (grantId: string) => `GRANT#${grantId}#AUTO`;
export const AUTO_APPLY_RESET_SK = 'AUTO_APPLY_RESET';

const KEEP_DAYS = 180;
const WRITE_TRIES = 3;

/** The progress changed between the read and the write (another call): read again. */
export class AutoApplyChangedError extends Error {
  override name = 'AutoApplyChangedError';
}

/** A record that wasn't clean: the streak starts again. */
export function resetProgress(
  progress: AutoApplyProgress,
  reason: AutoApplyResetReason,
  at: Date,
): AutoApplyProgress {
  return { ...progress, streak: [], resetAt: at.toISOString(), resetReason: reason };
}

/**
 * A clean record added: entries from before the person's last resetting edit are let go first
 * (they no longer count), then the new one, unless its job or company is already in the streak.
 */
export function addClean(
  progress: AutoApplyProgress,
  entry: StreakEntry,
  personReset: PersonReset | undefined,
): AutoApplyProgress {
  const kept = personReset
    ? progress.streak.filter((e) => e.recordedAt > personReset.resetAt)
    : progress.streak;
  return { ...progress, streak: addToStreak(kept, entry) };
}

/** An undone apply (its stage back to new) leaves the streak; the rest keep their places. */
export function removeFromStreak(progress: AutoApplyProgress, jobId: string): AutoApplyProgress {
  return { ...progress, streak: progress.streak.filter((e) => e.jobId !== jobId) };
}

export class AutoApplyRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    /** The `usage` table. */
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The grant's progress and the person's last resetting edit, both read consistently. */
  async read(userId: string, grantId: string): Promise<AutoApplyRead> {
    const [progress, personReset] = await Promise.all([
      this.getItem<AutoApplyRecord>(userId, autoApplySk(grantId)),
      this.personReset(userId),
    ]);
    return {
      ...(progress?.type === 'auto_apply' ? { progress } : {}),
      ...(personReset ? { personReset } : {}),
    };
  }

  /** The person's last edit that resets every streak, or undefined. */
  async personReset(userId: string): Promise<PersonResetRecord | undefined> {
    const item = await this.getItem<PersonResetRecord>(userId, AUTO_APPLY_RESET_SK);
    return item?.type === 'auto_apply_reset' ? item : undefined;
  }

  /**
   * The person edited what a packet carries (their saved answers, their application answers, a
   * tailored résumé): every assistant's streak starts again, and auto-apply that was on returns
   * to locked. Written before the edit, so an edit never lands without it. One item, no condition.
   */
  async markPersonEdit(
    userId: string,
    reason: AutoApplyResetReason = 'person_edited',
  ): Promise<void> {
    await this.client.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { userId, sk: AUTO_APPLY_RESET_SK },
        UpdateExpression: 'SET #type = :type, #resetAt = :now, #reason = :reason',
        ExpressionAttributeNames: { '#type': 'type', '#resetAt': 'resetAt', '#reason': 'reason' },
        ExpressionAttributeValues: {
          ':type': 'auto_apply_reset',
          ':now': this.now().toISOString(),
          ':reason': reason,
        },
        ReturnValues: 'NONE',
      }),
    );
  }

  /**
   * The grant's progress changed by `change` (given the progress as read, or an empty one), as a
   * transaction item at the version read: a stage change puts it in its own transaction, so the
   * streak never misses a record. Undefined when `change` changes nothing.
   */
  async changeItem(
    userId: string,
    grant: { grantId: string; platform: string },
    change: (
      progress: AutoApplyProgress,
      personReset?: PersonReset,
    ) => AutoApplyProgress | undefined,
  ): Promise<TransactItem | undefined> {
    const { progress, personReset } = await this.read(userId, grant.grantId);
    const next = change(progress ?? { streak: [] }, personReset);
    if (!next) return undefined;
    return this.putItem(userId, grant, next, progress?.version);
  }

  /**
   * #249's seam: a failure the assistant reports, or another trouble an agent call finds, pauses
   * auto-apply (a flag on the progress, read against the grant's `enabledAt`). At most 3 tries
   * over writes made meanwhile.
   */
  async pause(
    userId: string,
    grant: { grantId: string; platform: string },
    reason: AutoApplyPauseReason,
  ): Promise<void> {
    for (let tries = 1; ; tries++) {
      const { progress } = await this.read(userId, grant.grantId);
      const next = {
        ...(progress ?? { streak: [] }),
        pausedAt: this.now().toISOString(),
        pausedReason: reason,
      };
      const item = this.putItem(userId, grant, next, progress?.version);
      try {
        await this.client.send(new PutCommand(item.Put as NonNullable<TransactItem['Put']>));
        return;
      } catch (error) {
        const failed = error instanceof Error && error.name === 'ConditionalCheckFailedException';
        if (!failed) throw error;
        if (tries >= WRITE_TRIES) throw new AutoApplyChangedError('auto-apply progress');
      }
    }
  }

  /**
   * Turning on checks that nothing changed since the person's page was answered: the progress and
   * the person's last edit as read, as `ConditionCheck`s in the grant's own transaction.
   */
  unchangedChecks(userId: string, grantId: string, read: AutoApplyRead): TransactItem[] {
    return [
      {
        ConditionCheck: {
          TableName: this.table,
          Key: { userId, sk: autoApplySk(grantId) },
          ...(read.progress
            ? {
                ConditionExpression: '#version = :version',
                ExpressionAttributeNames: { '#version': 'version' },
                ExpressionAttributeValues: { ':version': read.progress.version },
              }
            : {
                ConditionExpression: 'attribute_not_exists(#userId)',
                ExpressionAttributeNames: { '#userId': 'userId' },
              }),
        },
      },
      {
        ConditionCheck: {
          TableName: this.table,
          Key: { userId, sk: AUTO_APPLY_RESET_SK },
          ...(read.personReset
            ? {
                ConditionExpression: '#resetAt = :resetAt',
                ExpressionAttributeNames: { '#resetAt': 'resetAt' },
                ExpressionAttributeValues: { ':resetAt': read.personReset.resetAt },
              }
            : {
                ConditionExpression: 'attribute_not_exists(#userId)',
                ExpressionAttributeNames: { '#userId': 'userId' },
              }),
        },
      },
    ];
  }

  private putItem(
    userId: string,
    grant: { grantId: string; platform: string },
    next: AutoApplyProgress,
    expectedVersion: number | undefined,
  ): TransactItem & { Put: NonNullable<TransactItem['Put']> } {
    const at = this.now();
    const item: AutoApplyRecord = {
      userId,
      sk: autoApplySk(grant.grantId),
      type: 'auto_apply',
      grantId: grant.grantId,
      platform: grant.platform,
      streak: next.streak,
      ...(next.resetAt ? { resetAt: next.resetAt } : {}),
      ...(next.resetReason ? { resetReason: next.resetReason } : {}),
      ...(next.pausedAt ? { pausedAt: next.pausedAt } : {}),
      ...(next.pausedReason ? { pausedReason: next.pausedReason } : {}),
      version: (expectedVersion ?? 0) + 1,
      updatedAt: at.toISOString(),
      ttl: Math.floor(at.getTime() / 1000) + KEEP_DAYS * 24 * 3600,
      schemaVersion: 1,
    };
    return {
      Put: {
        TableName: this.table,
        Item: item,
        ...(expectedVersion === undefined
          ? {
              ConditionExpression: 'attribute_not_exists(#userId)',
              ExpressionAttributeNames: { '#userId': 'userId' },
            }
          : {
              ConditionExpression: '#version = :expected',
              ExpressionAttributeNames: { '#version': 'version' },
              ExpressionAttributeValues: { ':expected': expectedVersion },
            }),
      },
    };
  }

  private async getItem<T>(userId: string, sk: string): Promise<T | undefined> {
    const res = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { userId, sk }, ConsistentRead: true }),
    );
    return res.Item as T | undefined;
  }
}
