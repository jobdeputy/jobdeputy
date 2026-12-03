import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { agentDaySk, agentMinuteSk, countAgentCall } from '../src/agent-call-counter.js';

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any };
const AT = new Date('2026-12-03T14:05:42.500Z');
const LIMITS = { perMinute: 20, perDay: 1000 };
const failed = () => new ConditionalCheckFailedException({ message: 'no', $metadata: {} });

function setup(fail: (sk: string) => boolean = () => false) {
  const send = vi.fn(async (cmd: Cmd) => {
    if (fail(cmd.input.Key.sk)) throw failed();
    return {};
  });
  const client = { send } as unknown as DynamoDBDocumentClient;
  const count = () =>
    countAgentCall(client, 'Usage', { userId: 'u1', grantId: 'g1', at: AT, limits: LIMITS });
  return { send, count, cmd: (n: number) => send.mock.calls[n]?.[0] as Cmd };
}

describe('countAgentCall (#241)', () => {
  it('names its minute and its UTC day by the grant', () => {
    expect(agentMinuteSk('g1', AT)).toBe('GRANT#g1#MIN#202612031405');
    expect(agentDaySk('g1', AT)).toBe('GRANT#g1#DAY#2026-12-03');
  });

  it('counts the minute, then the day, each only while below its limit, with its ttl', async () => {
    const { count, send, cmd } = setup();
    expect(await count()).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(2);
    const now = Math.floor(AT.getTime() / 1000);
    for (const [n, sk, max, ttl] of [
      [0, 'GRANT#g1#MIN#202612031405', 20, now + 86_400],
      [1, 'GRANT#g1#DAY#2026-12-03', 1000, now + 7 * 86_400],
    ] as const) {
      expect(cmd(n).input).toEqual({
        TableName: 'Usage',
        Key: { userId: 'u1', sk },
        UpdateExpression: 'ADD calls :one SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)',
        ConditionExpression: 'attribute_not_exists(calls) OR calls < :max',
        ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':type': 'agent_calls', ':ttl': ttl, ':max': max },
        ReturnValues: 'NONE',
      });
    }
  });

  it('a minute used up: refused until the next minute, and the day is not touched', async () => {
    const { count, send } = setup((sk) => sk.includes('#MIN#'));
    expect(await count()).toEqual({ ok: false, limit: 'calls_per_minute', retryAfter: 18 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a day used up: refused until UTC midnight', async () => {
    const { count } = setup((sk) => sk.includes('#DAY#'));
    expect(await count()).toEqual({
      ok: false,
      limit: 'calls_per_day',
      resetAt: '2026-12-04T00:00:00.000Z',
    });
  });

  it('any other failure is thrown, never a pass', async () => {
    const send = vi.fn(async () => {
      throw new Error('throttled');
    });
    await expect(
      countAgentCall({ send } as unknown as DynamoDBDocumentClient, 'Usage', {
        userId: 'u1',
        grantId: 'g1',
        at: AT,
        limits: LIMITS,
      }),
    ).rejects.toThrow('throttled');
  });
});
