import type { DynamoDBDocumentClient, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  AgentDayLimitError,
  ConcurrentUpdateError,
  GrantGuardError,
  type GrantGuardItem,
  saveAgentRatings,
} from '../src/index.js';

const AT = new Date('2026-12-03T10:00:00.000Z');
const guard: GrantGuardItem = {
  ConditionCheck: {
    TableName: 'agent-grants',
    Key: { userId: 'u1' },
    ConditionExpression: 'attribute_exists(userId)',
  },
};
const audit = vi.fn((count: number) => ({
  table: 'audit',
  entry: {
    auditId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E',
    name: 'agent.rated',
    entity: { type: 'grant', id: 'claude' },
    actor: 'user' as const,
    summary: `rated ${count}`,
  },
}));
const input = (ratings: { jobId: string; score: number }[], perDay = 500) => ({
  userId: 'u1',
  grantId: 'G1',
  platform: 'claude',
  at: AT,
  ratings: ratings.map((r) => ({ ...r, reasons: [] })),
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
const items = (send: ReturnType<typeof vi.fn>, n: number) =>
  (send.mock.calls[n] as unknown as [TransactWriteCommand])[0].input.TransactItems ?? [];
const TABLES = { jobs: 'jobs', usage: 'usage' };

describe('saveAgentRatings (#273)', () => {
  it('rates each job, counts the day within its limit, audits, guard last', async () => {
    const { c, send } = client();
    const res = await saveAgentRatings(
      c,
      TABLES,
      input([
        { jobId: 'j1', score: 80 },
        { jobId: 'j2', score: 20 },
      ]),
    );
    expect(res).toEqual({ saved: ['j1', 'j2'], notFound: [] });
    const all = items(send, 0);
    expect(all).toHaveLength(5);
    expect(all[0]?.Update).toMatchObject({
      Key: { userId: 'u1', jobId: 'j1' },
      UpdateExpression: 'SET agentRating = :rating',
      ConditionExpression: 'attribute_exists(userId)',
      ExpressionAttributeValues: {
        ':rating': { score: 80, reasons: [], platform: 'claude', ratedAt: AT.toISOString() },
      },
    });
    expect(all[2]?.Update).toMatchObject({
      Key: { userId: 'u1', sk: 'GRANT#G1#RATINGS#2026-12-03' },
      ExpressionAttributeValues: expect.objectContaining({ ':n': 2, ':room': 498 }),
    });
    expect(all[4]).toBe(guard);
  });

  it('leaves out a job not found and writes the rest again, audited as written', async () => {
    const { c, send } = client(cancelled('None', 'ConditionalCheckFailed', 'None', 'None', 'None'));
    const res = await saveAgentRatings(
      c,
      TABLES,
      input([
        { jobId: 'j1', score: 80 },
        { jobId: 'gone', score: 20 },
      ]),
    );
    expect(res).toEqual({ saved: ['j1'], notFound: ['gone'] });
    expect(items(send, 1)).toHaveLength(4);
    expect(audit).toHaveBeenLastCalledWith(1);
  });

  it('is AgentDayLimitError past the day’s limit, resetting at midnight UTC', async () => {
    const { c } = client(cancelled('None', 'ConditionalCheckFailed', 'None', 'None'));
    await expect(saveAgentRatings(c, TABLES, input([{ jobId: 'j1', score: 1 }]))).rejects.toEqual(
      new AgentDayLimitError('ratings_per_day', '2026-12-04T00:00:00.000Z'),
    );
  });

  it('is GrantGuardError when the grant changed, whatever else failed', async () => {
    const { c } = client(
      cancelled(
        'ConditionalCheckFailed',
        'ConditionalCheckFailed',
        'None',
        'ConditionalCheckFailed',
      ),
    );
    await expect(
      saveAgentRatings(c, TABLES, input([{ jobId: 'j1', score: 1 }])),
    ).rejects.toBeInstanceOf(GrantGuardError);
  });

  it('leaves out jobs missing again on a later try, then rethrows past three tries', async () => {
    const gone = (n: number) =>
      cancelled(
        ...Array.from({ length: n }, (_, i) => (i === 0 ? 'ConditionalCheckFailed' : 'None')),
      );
    const ok = client(gone(6), gone(5));
    const res = await saveAgentRatings(
      ok.c,
      TABLES,
      input([
        { jobId: 'a', score: 1 },
        { jobId: 'b', score: 2 },
        { jobId: 'c', score: 3 },
      ]),
    );
    expect(res).toEqual({ saved: ['c'], notFound: ['a', 'b'] });
    const last = gone(5);
    const bad = client(gone(7), gone(6), last);
    await expect(
      saveAgentRatings(
        bad.c,
        TABLES,
        input([
          { jobId: 'a', score: 1 },
          { jobId: 'b', score: 2 },
          { jobId: 'c', score: 3 },
          { jobId: 'd', score: 4 },
        ]),
      ),
    ).rejects.toBe(last);
    expect(bad.send).toHaveBeenCalledTimes(3);
  });

  it('drops missing jobs before judging the day: a batch that fits without them is written', async () => {
    const { c, send } = client(
      cancelled('ConditionalCheckFailed', 'None', 'ConditionalCheckFailed', 'None', 'None'),
    );
    const res = await saveAgentRatings(
      c,
      TABLES,
      input([
        { jobId: 'gone', score: 1 },
        { jobId: 'j2', score: 2 },
      ]),
    );
    expect(res).toEqual({ saved: ['j2'], notFound: ['gone'] });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('writes one rating per job (the last given)', async () => {
    const { c, send } = client();
    await saveAgentRatings(
      c,
      TABLES,
      input([
        { jobId: 'j1', score: 1 },
        { jobId: 'j1', score: 9 },
      ]),
    );
    const all = items(send, 0);
    expect(all).toHaveLength(4);
    expect(all[0]?.Update?.ExpressionAttributeValues?.[':rating']).toMatchObject({ score: 9 });
  });

  it('writes nothing more when every job is missing', async () => {
    const { c, send } = client(cancelled('ConditionalCheckFailed', 'None', 'None', 'None'));
    const res = await saveAgentRatings(c, TABLES, input([{ jobId: 'gone', score: 1 }]));
    expect(res).toEqual({ saved: [], notFound: ['gone'] });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('passes any other failure through; a lasting conflict is ConcurrentUpdateError (a 409)', async () => {
    const plain = new Error('throttled');
    const one = client(plain);
    await expect(saveAgentRatings(one.c, TABLES, input([{ jobId: 'j1', score: 1 }]))).rejects.toBe(
      plain,
    );
    expect(one.send).toHaveBeenCalledTimes(1);
    const conflict = () => cancelled('TransactionConflict', 'None', 'None', 'None');
    const busy = client(conflict(), conflict(), conflict(), conflict());
    await expect(
      saveAgentRatings(busy.c, TABLES, input([{ jobId: 'j1', score: 1 }])),
    ).rejects.toBeInstanceOf(ConcurrentUpdateError);
  });
});
