import type { DynamoDBDocumentClient, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { GrantGuardError, type GrantGuardItem } from '../src/grant-repository.js';
import { type SkillAnswersItem, SkillAnswersRepository } from '../src/skill-answers-repository.js';
import { VersionConflictError } from '../src/versioned.js';

const NOW = new Date('2026-12-20T00:00:00.000Z');
const audit = {
  table: 'audit',
  entry: {
    auditId: 'A1',
    name: 'skill_answers.saved',
    entity: { type: 'skill_answers', id: 'SKILL_ANSWERS' },
    actor: 'user' as const,
    summary: 'x',
  },
};
const guard: GrantGuardItem = {
  ConditionCheck: { TableName: 'g', Key: { userId: 'u1' }, ConditionExpression: 'x' },
};
const entries = [{ skill: 'Go', answer: 'learning' as const, jobIds: [], at: NOW.toISOString() }];
const current = {
  userId: 'u1',
  sk: 'SKILL_ANSWERS',
  type: 'skill_answers',
  entries: [],
  version: 4,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  schemaVersion: 1,
} as SkillAnswersItem;

function repo(codes?: string[]) {
  const send = vi.fn(async (_command: unknown) => {
    if (codes) {
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: codes.map((Code) => ({ Code })),
      });
    }
    return {};
  });
  const client = { send } as unknown as DynamoDBDocumentClient;
  const items = () =>
    (send.mock.calls[0]?.[0] as TransactWriteCommand | undefined)?.input.TransactItems ?? [];
  return { repo: new SkillAnswersRepository(client, 'users', () => NOW), items };
}

describe('SkillAnswersRepository (#614)', () => {
  it('writes entries alone on its own item at the version read, then the audit, guard last', async () => {
    const t = repo();
    const saved = await t.repo.save('u1', entries, current, audit, guard);
    expect(saved).toMatchObject({ entries, version: 5, createdAt: current.createdAt });
    const items = t.items();
    expect(items).toHaveLength(3);
    expect(items[0]?.Update).toMatchObject({
      Key: { userId: 'u1', sk: 'SKILL_ANSWERS' },
      UpdateExpression: 'SET entries = :entries, version = :next, updatedAt = :at',
      ConditionExpression: 'version = :expected AND #type = :kind',
    });
    expect(items[0]?.Put).toBeUndefined();
    expect(items[2]).toBe(guard);
  });

  it('creates the item on the first save, only if there is none', async () => {
    const t = repo();
    expect(await t.repo.save('u1', entries, undefined, audit)).toMatchObject({ version: 1 });
    expect(t.items()).toHaveLength(2);
    expect(t.items()[0]?.Update?.ConditionExpression).toBe('attribute_not_exists(userId)');
  });

  it('a save meanwhile is VersionConflictError; a revoked grant, GrantGuardError', async () => {
    const failed = 'ConditionalCheckFailed';
    await expect(
      repo([failed, 'None']).repo.save('u1', entries, current, audit),
    ).rejects.toBeInstanceOf(VersionConflictError);
    await expect(
      repo([failed, 'None', failed]).repo.save('u1', entries, current, audit, guard),
    ).rejects.toBeInstanceOf(GrantGuardError);
  });
});
