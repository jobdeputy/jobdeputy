import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { type AuditWrite, auditPut } from './audit-repository.js';
import { cancelledAt, isConditionFailure } from './client.js';

/**
 * #241 (decision 0027): an agent's calls per grant, counted in `usage` on items no transaction
 * touches: `GRANT#<grantId>#MIN#<yyyymmddhhmm>` (`ttl` 1 day) and `GRANT#<grantId>#DAY#<date>`
 * (`ttl` 7 days), each an UpdateItem ADD on condition the count is still below the limit. Keyed
 * by `grantId`, so a reconnect counts afresh. Times are UTC.
 */
export type CallCount =
  | { ok: true }
  | { ok: false; limit: 'calls_per_minute'; retryAfter: number }
  | { ok: false; limit: 'calls_per_day'; resetAt: string };

export interface AgentCallLimits {
  perMinute: number;
  perDay: number;
}

const DAY_S = 24 * 3600;

export function agentMinuteSk(grantId: string, at: Date): string {
  const t = at.toISOString(); // yyyy-mm-ddThh:mm:...
  return `GRANT#${grantId}#MIN#${t.slice(0, 4)}${t.slice(5, 7)}${t.slice(8, 10)}${t.slice(11, 13)}${t.slice(14, 16)}`;
}

export function agentDaySk(grantId: string, at: Date): string {
  return `GRANT#${grantId}#DAY#${at.toISOString().slice(0, 10)}`;
}

/**
 * Counts one call for the grant: the minute first, then the day (so a call refused for the
 * minute never uses up the day). Refused when either is at its limit; nothing else is written.
 */
export async function countAgentCall(
  client: DynamoDBDocumentClient,
  table: string,
  call: { userId: string; grantId: string; at: Date; limits: AgentCallLimits },
): Promise<CallCount> {
  const { userId, grantId, at, limits } = call;
  const nowS = Math.floor(at.getTime() / 1000);
  if (
    !(await countUp(
      client,
      table,
      userId,
      agentMinuteSk(grantId, at),
      limits.perMinute,
      nowS + DAY_S,
    ))
  ) {
    return {
      ok: false,
      limit: 'calls_per_minute',
      retryAfter: Math.max(1, 60 - at.getUTCSeconds()),
    };
  }
  if (
    !(await countUp(
      client,
      table,
      userId,
      agentDaySk(grantId, at),
      limits.perDay,
      nowS + 7 * DAY_S,
    ))
  ) {
    const reset = new Date(at);
    reset.setUTCHours(24, 0, 0, 0);
    return { ok: false, limit: 'calls_per_day', resetAt: reset.toISOString() };
  }
  return { ok: true };
}

/** One more on the item, while below `max`; false when it is at its limit. */
async function countUp(
  client: DynamoDBDocumentClient,
  table: string,
  userId: string,
  sk: string,
  max: number,
  ttl: number,
): Promise<boolean> {
  try {
    await client.send(
      new UpdateCommand({
        TableName: table,
        Key: { userId, sk },
        UpdateExpression: 'ADD calls :one SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)',
        ConditionExpression: 'attribute_not_exists(calls) OR calls < :max',
        ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':type': 'agent_calls', ':ttl': ttl, ':max': max },
        ReturnValues: 'NONE',
      }),
    );
    return true;
  } catch (error) {
    if (isConditionFailure(error)) return false;
    throw error;
  }
}

/** #274: the kinds of agent read summarized once a day in the person's audit log. */
export type AgentReadKind = 'profile' | 'documents';

export function agentReadSk(grantId: string, at: Date, kind: AgentReadKind): string {
  return `GRANT#${grantId}#READ#${at.toISOString().slice(0, 10)}#${kind}`;
}

/**
 * #274 (0027): the first read of this kind by this grant today writes one `agent.read` audit
 * entry; later ones write nothing. The day's mark is an item of its own in `usage` (`ttl` 7
 * days), put on condition it isn't there yet, in one transaction with the entry: never an entry
 * without its mark, or the other way round. Not on the DAY counter item: the counters stay on
 * items no transaction touches, so a count never conflicts with one. True when it wrote.
 */
export async function noteAgentRead(
  client: DynamoDBDocumentClient,
  table: string,
  read: { userId: string; grantId: string; kind: AgentReadKind; at: Date; audit: AuditWrite },
): Promise<boolean> {
  const { userId, grantId, kind, at, audit } = read;
  try {
    await client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: table,
              Item: {
                userId,
                sk: agentReadSk(grantId, at, kind),
                type: 'agent_read',
                ttl: Math.floor(at.getTime() / 1000) + 7 * DAY_S,
              },
              ConditionExpression: 'attribute_not_exists(userId)',
            },
          },
          auditPut(audit, userId, at),
        ],
      }),
    );
    return true;
  } catch (error) {
    if (cancelledAt(error, 0)) return false;
    throw error;
  }
}
