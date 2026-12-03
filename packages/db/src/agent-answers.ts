import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { SavedQuestion } from '@jobdeputy/shared';
import { agentDayCount, agentDayLimitError } from './agent-day-count.js';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt } from './client.js';
import { type GrantGuardItem, withGrantGuard } from './grant-repository.js';
import type { Questions } from './profile-repository.js';
import { transactWrite } from './transact.js';
import { VersionConflictError } from './versioned.js';

export interface AddAgentAnswers {
  userId: string;
  grantId: string;
  at: Date;
  /** The questions as read (none yet: undefined), and every entry they are to hold after. */
  current: Questions | undefined;
  entries: SavedQuestion[];
  /** How many of `entries` are new: what the grant's day counts. */
  added: number;
  /** Answers the grant may save in a UTC day. */
  perDay: number;
  audit: AuditWrite;
  guard: GrantGuardItem;
}

/**
 * #273 (save_answers): an assistant's new answers in the person's questions (`users` →
 * `QUESTIONS`), in one transaction: `entries` alone at the version read (an update, never a put:
 * the first save creates the item, on condition there is none), the grant's day count
 * (`drafts`), the audit entry, and the grant's guard last. A save made meanwhile is
 * VersionConflictError; the day's limit, AgentDayLimitError; a failed guard, GrantGuardError.
 */
export async function addAgentAnswers(
  client: DynamoDBDocumentClient,
  tables: { users: string; usage: string },
  input: AddAgentAnswers,
): Promise<Questions> {
  const { userId, at, current } = input;
  const iso = at.toISOString();
  const version = (current?.version ?? 0) + 1;
  const write = current
    ? {
        UpdateExpression: 'SET entries = :entries, version = :next, updatedAt = :at',
        ConditionExpression: 'version = :expected AND #type = :questions',
        ExpressionAttributeValues: {
          ':entries': input.entries,
          ':next': version,
          ':at': iso,
          ':expected': current.version,
          ':questions': 'questions',
        },
      }
    : {
        UpdateExpression:
          'SET entries = :entries, version = :next, updatedAt = :at, createdAt = :at, #type = :questions, schemaVersion = :schema',
        ConditionExpression: 'attribute_not_exists(userId)',
        ExpressionAttributeValues: {
          ':entries': input.entries,
          ':next': version,
          ':at': iso,
          ':questions': 'questions',
          ':schema': 1,
        },
      };
  try {
    await withGrantGuard(
      [
        {
          Update: {
            TableName: tables.users,
            Key: { userId, sk: 'QUESTIONS' },
            ExpressionAttributeNames: { '#type': 'type' },
            ...write,
          },
        },
        agentDayCount(tables.usage, userId, input.grantId, 'drafts', input.added, input.perDay, at),
        auditPut(input.audit, userId, at),
      ],
      input.guard,
      (all) => transactWrite(client, { TransactItems: all }),
    );
  } catch (error) {
    if (cancelledAt(error, 0)) throw new VersionConflictError(-1);
    if (cancelledAt(error, 1)) throw agentDayLimitError('drafts', at);
    throw error;
  }
  return {
    userId,
    sk: 'QUESTIONS',
    type: 'questions',
    entries: input.entries,
    version,
    createdAt: current?.createdAt ?? iso,
    updatedAt: iso,
    schemaVersion: 1,
  } as Questions;
}
