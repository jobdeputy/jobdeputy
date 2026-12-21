import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { SkillAnswer } from '@jobdeputy/shared';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt } from './client.js';
import { type GrantGuardItem, withGrantGuard } from './grant-repository.js';
import { transactWrite } from './transact.js';
import { getItem, VersionConflictError, type Versioned } from './versioned.js';

/**
 * #614: `users` → `SKILL_ANSWERS` (docs/data-model.md): the person's answers to skills a job
 * asks for that their résumé lacks (`learning`, `not_for_me`). Never the profile's skills: "I
 * have it" goes to `PROFILE` (`ProfileRepository`), and nothing here is read as evidence.
 */
export interface SkillAnswersFields {
  entries: SkillAnswer[];
}
export type SkillAnswersItem = Versioned<SkillAnswersFields>;

const SK = 'SKILL_ANSWERS';

export class SkillAnswersRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly tableName: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get(userId: string): Promise<SkillAnswersItem | undefined> {
    return getItem<SkillAnswersFields>(this.client, this.tableName, userId, SK);
  }

  /**
   * Every answer as it is to be, at the version read (`current`; none saved yet: undefined), with
   * its audit entry, in one transaction; an assistant's (save_skill_answers) also with its grant's guard, last.
   * `entries` alone is written (an update, never a put: nothing else on the item can change); the
   * first save creates the item, on condition there is none. A save made meanwhile is
   * VersionConflictError; a failed guard, GrantGuardError.
   */
  async save(
    userId: string,
    entries: SkillAnswer[],
    current: SkillAnswersItem | undefined,
    audit: AuditWrite,
    guard?: GrantGuardItem,
  ): Promise<SkillAnswersItem> {
    const at = this.now();
    const iso = at.toISOString();
    const expectedVersion = current?.version ?? 0;
    const version = expectedVersion + 1;
    const write = current
      ? {
          UpdateExpression: 'SET entries = :entries, version = :next, updatedAt = :at',
          ConditionExpression: 'version = :expected AND #type = :kind',
          ExpressionAttributeValues: {
            ':entries': entries,
            ':next': version,
            ':at': iso,
            ':expected': expectedVersion,
            ':kind': 'skill_answers',
          },
        }
      : {
          UpdateExpression:
            'SET entries = :entries, version = :next, updatedAt = :at, createdAt = :at, #type = :kind, schemaVersion = :schema',
          ConditionExpression: 'attribute_not_exists(userId)',
          ExpressionAttributeValues: {
            ':entries': entries,
            ':next': version,
            ':at': iso,
            ':kind': 'skill_answers',
            ':schema': 1,
          },
        };
    try {
      await withGrantGuard(
        [
          {
            Update: {
              TableName: this.tableName,
              Key: { userId, sk: SK },
              ExpressionAttributeNames: { '#type': 'type' },
              ...write,
            },
          },
          auditPut(audit, userId, at),
        ],
        guard,
        (all) => transactWrite(this.client, { TransactItems: all }),
      );
    } catch (error) {
      if (cancelledAt(error, 0)) throw new VersionConflictError(-1);
      throw error;
    }
    return {
      userId,
      sk: SK,
      type: 'skill_answers',
      entries,
      version,
      createdAt: current?.createdAt ?? iso,
      updatedAt: iso,
      schemaVersion: 1,
    };
  }
}
