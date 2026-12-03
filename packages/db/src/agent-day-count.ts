import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import type { AgentDayLimit } from '@jobdeputy/shared/grants';

type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

/**
 * #273: what a grant's writes count in a UTC day, each on an item of its own (`usage`), in the
 * write's own transaction. Never the call counters' items: those are never in a transaction
 * (agent-call-counter.ts), so a call counted meanwhile never conflicts with a write.
 */
const KINDS = {
  ratings: { sk: 'RATINGS', limit: 'ratings_per_day', type: 'agent_ratings' },
  drafts: { sk: 'DRAFTS', limit: 'drafts_per_day', type: 'agent_drafts' },
  packets: { sk: 'PACKETS', limit: 'packets_per_day', type: 'agent_packets' },
} as const satisfies Record<string, { sk: string; limit: AgentDayLimit; type: string }>;

export type AgentDayKind = keyof typeof KINDS;

/** `GRANT#<grantId>#<KIND>#<yyyy-mm-dd>`: the grant's count of one kind in the UTC day of `at`. */
export function agentCountSk(grantId: string, kind: AgentDayKind, at: Date): string {
  return `GRANT#${grantId}#${KINDS[kind].sk}#${at.toISOString().slice(0, 10)}`;
}

/**
 * The count's update: `n` more, on condition the day's total stays within `perDay` (never past
 * it, and a partial batch neither). Kept 7 days. Its cancellation is the day's limit.
 */
export function agentDayCount(
  table: string,
  userId: string,
  grantId: string,
  kind: AgentDayKind,
  n: number,
  perDay: number,
  at: Date,
): TransactItem {
  return {
    Update: {
      TableName: table,
      Key: { userId, sk: agentCountSk(grantId, kind, at) },
      UpdateExpression: `ADD ${kind} :n SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)`,
      ConditionExpression: `attribute_not_exists(${kind}) OR ${kind} <= :room`,
      ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':n': n,
        ':room': perDay - n,
        ':type': KINDS[kind].type,
        ':ttl': Math.floor(at.getTime() / 1000) + 7 * 24 * 3600,
      },
    },
  };
}

/** A day's limit of the grant reached by a write (its counter is in the same transaction). */
export class AgentDayLimitError extends Error {
  override name = 'AgentDayLimitError';
  constructor(
    readonly limit: AgentDayLimit,
    readonly resetAt: string,
  ) {
    super(`Agent day limit reached: ${limit}`);
  }
}

/** The day's limit of `kind` reached at `at`: it resets at the next UTC midnight. */
export function agentDayLimitError(kind: AgentDayKind, at: Date): AgentDayLimitError {
  const reset = new Date(at);
  reset.setUTCHours(24, 0, 0, 0);
  return new AgentDayLimitError(KINDS[kind].limit, reset.toISOString());
}
