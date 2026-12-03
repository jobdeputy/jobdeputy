import type { DynamoDBDocumentClient, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentDayLimitError,
  addAgentAnswers,
  agentCountSk,
  agentDayCount,
  GrantGuardError,
  type GrantGuardItem,
  type Questions,
  VersionConflictError,
} from '../src/index.js';

const AT = new Date('2026-12-03T10:00:00.000Z');
const guard: GrantGuardItem = {
  ConditionCheck: {
    TableName: 'agent-grants',
    Key: { userId: 'u1' },
    ConditionExpression: 'attribute_exists(userId)',
  },
};
const audit = {
  table: 'audit',
  entry: {
    auditId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E',
    name: 'questions.added',
    entity: { type: 'questions', id: 'QUESTIONS' },
    actor: 'user' as const,
    summary: '1 answer saved by Claude',
  },
};
const OLD = { id: 'Q1', question: 'Notice period?', answer: 'Two weeks.', savedAt: 'x' };
const NEW = { id: 'Q2', question: 'Why us?', answer: 'Your API work.', savedAt: AT.toISOString() };
const saved: Questions = {
  userId: 'u1',
  sk: 'QUESTIONS',
  type: 'questions',
  entries: [OLD],
  version: 4,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 1,
} as Questions;
const input = (current: Questions | undefined, perDay = 30) => ({
  userId: 'u1',
  grantId: 'G1',
  at: AT,
  current,
  entries: [...(current?.entries ?? []), NEW],
  added: 1,
  perDay,
  audit,
  guard,
});
const cancelled = (...codes: string[]) =>
  Object.assign(new Error('TransactionCanceledException'), {
    name: 'TransactionCanceledException',
    CancellationReasons: codes.map((Code) => ({ Code })),
  });
function client(...results: (Error | undefined)[]) {
  const send = vi.fn(async () => {
    const next = results.shift();
    if (next) throw next;
    return {};
  });
  return { c: { send } as unknown as DynamoDBDocumentClient, send };
}
const items = (send: ReturnType<typeof vi.fn>) =>
  (send.mock.calls[0] as unknown as [TransactWriteCommand])[0].input.TransactItems ?? [];
const TABLES = { users: 'users', usage: 'usage' };

describe('addAgentAnswers (#273)', () => {
  it('updates entries alone at the version read, counts the day, audits, guard last', async () => {
    const { c, send } = client();
    const res = await addAgentAnswers(c, TABLES, input(saved));
    const [write, count, put, check] = items(send);
    expect(write?.Update).toMatchObject({
      TableName: 'users',
      Key: { userId: 'u1', sk: 'QUESTIONS' },
      UpdateExpression: 'SET entries = :entries, version = :next, updatedAt = :at',
      ConditionExpression: 'version = :expected AND #type = :questions',
      ExpressionAttributeValues: {
        ':entries': [OLD, NEW],
        ':next': 5,
        ':expected': 4,
        ':questions': 'questions',
      },
    });
    // Never a put: nothing else on any users item can be written.
    expect(items(send).some((i) => i.Put?.TableName === 'users')).toBe(false);
    expect(count?.Update).toMatchObject({
      TableName: 'usage',
      Key: { userId: 'u1', sk: 'GRANT#G1#DRAFTS#2026-12-03' },
      UpdateExpression: 'ADD drafts :n SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)',
      ExpressionAttributeValues: { ':n': 1, ':room': 29, ':type': 'agent_drafts' },
    });
    expect(put?.Put?.TableName).toBe('audit');
    expect(check).toEqual(guard);
    expect(res).toMatchObject({ entries: [OLD, NEW], version: 5, createdAt: saved.createdAt });
  });

  it('creates the item when there is none, on condition there still is none', async () => {
    const { c, send } = client();
    const res = await addAgentAnswers(c, TABLES, input(undefined));
    expect(items(send)[0]?.Update).toMatchObject({
      ConditionExpression: 'attribute_not_exists(userId)',
      ExpressionAttributeValues: {
        ':entries': [NEW],
        ':next': 1,
        ':questions': 'questions',
        ':schema': 1,
      },
    });
    expect(res).toMatchObject({ version: 1, createdAt: AT.toISOString(), type: 'questions' });
  });

  it('a save made meanwhile is a version conflict', async () => {
    const { c } = client(cancelled('ConditionalCheckFailed', 'None', 'None', 'None'));
    await expect(addAgentAnswers(c, TABLES, input(saved))).rejects.toBeInstanceOf(
      VersionConflictError,
    );
  });

  it('the day’s answers used up is the drafts limit, resetting at UTC midnight', async () => {
    const { c } = client(cancelled('None', 'ConditionalCheckFailed', 'None', 'None'));
    const error = await addAgentAnswers(c, TABLES, input(saved)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentDayLimitError);
    expect(error).toMatchObject({ limit: 'drafts_per_day', resetAt: '2026-12-04T00:00:00.000Z' });
  });

  it('a grant changed meanwhile fails its guard', async () => {
    const { c } = client(cancelled('None', 'None', 'None', 'ConditionalCheckFailed'));
    await expect(addAgentAnswers(c, TABLES, input(saved))).rejects.toBeInstanceOf(GrantGuardError);
  });

  it('counts within the day’s limit, kept 7 days, for each kind', () => {
    for (const [kind, type] of [
      ['drafts', 'agent_drafts'],
      ['ratings', 'agent_ratings'],
    ] as const) {
      expect(agentDayCount('usage', 'u1', 'G1', kind, 3, 30, AT)).toEqual({
        Update: {
          TableName: 'usage',
          Key: { userId: 'u1', sk: agentCountSk('G1', kind, AT) },
          UpdateExpression: `ADD ${kind} :n SET #type = :type, #ttl = if_not_exists(#ttl, :ttl)`,
          ConditionExpression: `attribute_not_exists(${kind}) OR ${kind} <= :room`,
          ExpressionAttributeNames: { '#type': 'type', '#ttl': 'ttl' },
          ExpressionAttributeValues: {
            ':n': 3,
            ':room': 27,
            ':type': type,
            ':ttl': AT.getTime() / 1000 + 7 * 24 * 3600,
          },
        },
      });
    }
  });

  it('counts each kind on its own item, never the call counters’ DAY item', () => {
    expect(agentCountSk('G1', 'drafts', AT)).toBe('GRANT#G1#DRAFTS#2026-12-03');
    expect(agentCountSk('G1', 'ratings', AT)).toBe('GRANT#G1#RATINGS#2026-12-03');
  });
});
