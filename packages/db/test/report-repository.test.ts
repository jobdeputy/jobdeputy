import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { REPORT_ATTRIBUTES, REPORT_DAY_ATTRIBUTES } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import { DailyReportsError, ReportRepository } from '../src/index.js';

const NOW = new Date('2026-11-29T06:00:00.000Z');
const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const REPORT = '01M4YDQK00AAAAAAAAAAAAAAAA';
const AUDIT = {
  table: 'audit',
  entry: {
    auditId: 'a1',
    name: 'report.sent',
    entity: { type: 'report', id: REPORT },
    actor: 'user' as const,
    summary: 'Problem reported',
  },
};
const INPUT = {
  userId: USER,
  reportId: REPORT,
  description: 'The Tailor button did nothing.',
  path: '/matches',
  requestIds: ['abc='],
  errors: [],
  client: 'web' as const,
};

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any };
function setup(handler: (cmd: Cmd) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: Cmd) => handler(cmd));
  const repo = new ReportRepository(
    { send } as unknown as DynamoDBDocumentClient,
    { reports: 'reports', audit: 'audit' },
    () => NOW,
  );
  return { repo, send };
}

describe('ReportRepository.save (#164)', () => {
  it('puts the report, its audit entry, and the day’s count, in one transaction', async () => {
    const { repo, send } = setup();
    const report = await repo.save(INPUT, AUDIT, 5);
    expect(report).toMatchObject({
      reportId: REPORT,
      type: 'report',
      createdAt: NOW.toISOString(),
      // 180 days, then DynamoDB deletes it.
      ttl: Math.floor(NOW.getTime() / 1000) + 180 * 24 * 60 * 60,
    });
    const items = (send.mock.calls[0] as [Cmd])[0].input.TransactItems;
    expect(items).toHaveLength(3);
    expect(items[0].Put).toMatchObject({
      TableName: 'reports',
      ConditionExpression: 'attribute_not_exists(userId)',
    });
    expect(items[1].Put.TableName).toBe('audit');
    // The day's count in the reports table itself, never usage.
    expect(items[2].Update).toMatchObject({
      TableName: 'reports',
      Key: { userId: USER, reportId: 'DAY#2026-11-29' },
      ConditionExpression: 'attribute_not_exists(#count) OR #count < :perDay',
    });
    expect(items[2].Update.ExpressionAttributeValues[':perDay']).toBe(5);
  });

  it('says when the day’s reports are used', async () => {
    const { repo } = setup(() => {
      throw Object.assign(new Error('TransactionCanceledException'), {
        name: 'TransactionCanceledException',
        CancellationReasons: [
          { Code: 'None' },
          { Code: 'None' },
          { Code: 'ConditionalCheckFailed' },
        ],
      });
    });
    await expect(repo.save(INPUT, AUDIT, 5)).rejects.toBeInstanceOf(DailyReportsError);
  });

  it('puts a report with the attributes the reports API’s role allows, and no other', async () => {
    const { repo, send } = setup();
    await repo.save({ ...INPUT, appVersion: 'abc', userAgent: 'UA', errors: ['e'] }, AUDIT, 5);
    const item = (send.mock.calls[0] as [Cmd])[0].input.TransactItems[0].Put.Item;
    const allowed: readonly string[] = REPORT_ATTRIBUTES;
    expect(Object.keys(item).filter((k) => !allowed.includes(k))).toEqual([]);
    // Every one of them, when all are present.
    expect(Object.keys(item).sort()).toEqual([...REPORT_ATTRIBUTES].sort());
  });

  it('updates the day’s count with the attributes the reports API’s role allows', async () => {
    const { repo, send } = setup();
    await repo.save(INPUT, AUDIT, 5);
    const update = (send.mock.calls[0] as [Cmd])[0].input.TransactItems[2].Update;
    const used = [
      ...Object.keys(update.Key),
      ...Object.values(update.ExpressionAttributeNames as Record<string, string>),
      'createdAt',
      'updatedAt',
      'schemaVersion',
    ];
    const allowed: readonly string[] = REPORT_DAY_ATTRIBUTES;
    expect(used.filter((name) => !allowed.includes(name))).toEqual([]);
  });
});
