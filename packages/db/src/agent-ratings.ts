import type { DynamoDBDocumentClient, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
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

/**
 * #273: the grant's ratings in a UTC day, on an item of their own: the call counters' items are
 * never in a transaction (agent-call-counter.ts), so a call counted meanwhile never conflicts.
 */
export function agentRatingsSk(grantId: string, at: Date): string {
  return `GRANT#${grantId}#RATINGS#${at.toISOString().slice(0, 10)}`;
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
 * count on the grant's RATINGS item (`ratings`, on condition it stays within `perDay`), the audit
 * entry, and the grant's guard last. A job not found is left out and the rest written again
 * once; the day's limit is AgentDayLimitError; a failed guard, GrantGuardError.
 */
export async function saveAgentRatings(
  client: DynamoDBDocumentClient,
  tables: { jobs: string; usage: string },
  input: SaveAgentRatings,
): Promise<{ saved: string[]; notFound: string[] }> {
  const notFound: string[] = [];
  // One rating per job (DynamoDB refuses two writes to one item in a transaction): the last wins.
  let ratings = [...new Map(input.ratings.map((r) => [r.jobId, r])).values()];
  // Jobs found missing are left out and the rest written again (a job deleted meanwhile, again).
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
      // Missing jobs first: without them the batch may well fit the day.
      const missing = ratings.filter((_, i) => codes[i] === 'ConditionalCheckFailed');
      if (missing.length > 0 && tries < MAX_TRIES) {
        notFound.push(...missing.map((r) => r.jobId));
        ratings = ratings.filter((r) => !missing.includes(r));
        continue;
      }
      if (missing.length === 0 && codes[ratings.length] === 'ConditionalCheckFailed') {
        const reset = new Date(input.at);
        reset.setUTCHours(24, 0, 0, 0);
        throw new AgentDayLimitError('ratings_per_day', reset.toISOString());
      }
      throw error;
    }
  }
}

/** Writes of one call: the first, and again without jobs found missing (twice at most). */
const MAX_TRIES = 3;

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
        Key: { userId, sk: agentRatingsSk(input.grantId, at) },
        UpdateExpression: 'ADD ratings :n SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)',
        // Within the day's limit after these: never past it, a partial batch neither.
        ConditionExpression: 'attribute_not_exists(ratings) OR ratings <= :room',
        ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':n': ratings.length,
          ':room': input.perDay - ratings.length,
          ':type': 'agent_ratings',
          ':ttl': nowS + 7 * 24 * 3600,
        },
      },
    },
    auditPut(input.audit(ratings.length), userId, at),
  ];
}
