import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { agentDaySk } from './agent-call-counter.js';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { type GrantGuardItem, withGrantGuard } from './grant-repository.js';
import { cancellationCodes, transactWrite } from './transact.js';

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

/**
 * #273 (0027): an assistant's own 0–100 rating of one of the person's jobs (save_ratings), kept
 * apart from the app's `relevance`: it never hides a job, never orders Matches, and never spends
 * a platform run. `platform` is the assistant that rated it.
 */
export interface AgentRating {
  score: number;
  reasons: string[];
  platform: string;
  ratedAt: string;
}

/** A day's limit of the grant reached by a write (its counter is in the same transaction). */
export class AgentDayLimitError extends Error {
  override name = 'AgentDayLimitError';
  constructor(
    readonly limit: 'ratings_per_day',
    readonly resetAt: string,
  ) {
    super(`Agent day limit reached: ${limit}`);
  }
}

export interface SaveAgentRatings {
  userId: string;
  grantId: string;
  platform: string;
  at: Date;
  ratings: { jobId: string; score: number; reasons: string[] }[];
  /** Ratings the grant may save in a UTC day. */
  perDay: number;
  /** The audit entry for the ratings actually written (jobs not found are left out). */
  audit: (count: number) => AuditWrite;
  guard: GrantGuardItem;
}

/**
 * One transaction: each rating on its job (only a job of the person's that exists), the day's
 * count on the grant's DAY item (`ratings`, on condition it stays within `perDay`), the audit
 * entry, and the grant's guard last. A job not found is left out and the rest written again
 * once; the day's limit is AgentDayLimitError; a failed guard, GrantGuardError.
 */
export async function saveAgentRatings(
  client: DynamoDBDocumentClient,
  tables: { jobs: string; usage: string },
  input: SaveAgentRatings,
): Promise<{ saved: string[]; notFound: string[] }> {
  const notFound: string[] = [];
  let ratings = input.ratings;
  for (let tries = 1; ; tries += 1) {
    if (ratings.length === 0) return { saved: [], notFound };
    const items = transaction(tables, { ...input, ratings });
    try {
      await withGrantGuard(items, input.guard, (all) =>
        transactWrite(client, { TransactItems: all }),
      );
      return { saved: ratings.map((r) => r.jobId), notFound };
    } catch (error) {
      const codes = cancellationCodes(error);
      if (!codes) throw error;
      if (codes[ratings.length] === 'ConditionalCheckFailed') {
        const reset = new Date(input.at);
        reset.setUTCHours(24, 0, 0, 0);
        throw new AgentDayLimitError('ratings_per_day', reset.toISOString());
      }
      const missing = ratings.filter((_, i) => codes[i] === 'ConditionalCheckFailed');
      if (missing.length === 0 || tries >= 2) throw error;
      notFound.push(...missing.map((r) => r.jobId));
      ratings = ratings.filter((r) => !missing.includes(r));
    }
  }
}

function transaction(
  tables: { jobs: string; usage: string },
  input: SaveAgentRatings,
): TransactItem[] {
  const { userId, at, ratings } = input;
  const ratedAt = at.toISOString();
  const nowS = Math.floor(at.getTime() / 1000);
  return [
    ...ratings.map(
      (r): TransactItem => ({
        Update: {
          TableName: tables.jobs,
          Key: { userId, jobId: r.jobId },
          UpdateExpression: 'SET agentRating = :rating',
          ConditionExpression: 'attribute_exists(userId)',
          ExpressionAttributeValues: {
            ':rating': {
              score: r.score,
              reasons: r.reasons,
              platform: input.platform,
              ratedAt,
            } satisfies AgentRating,
          },
        },
      }),
    ),
    {
      Update: {
        TableName: tables.usage,
        Key: { userId, sk: agentDaySk(input.grantId, at) },
        UpdateExpression: 'ADD ratings :n SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)',
        // Within the day's limit after these: never past it, a partial batch neither.
        ConditionExpression: 'attribute_not_exists(ratings) OR ratings <= :room',
        ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':n': ratings.length,
          ':room': input.perDay - ratings.length,
          ':type': 'agent_calls',
          ':ttl': nowS + 7 * 24 * 3600,
        },
      },
    },
    auditPut(input.audit(ratings.length), userId, at),
  ];
}
