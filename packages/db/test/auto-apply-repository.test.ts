import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { StreakEntry } from '@jobdeputy/shared/auto-apply';
import { describe, expect, it, vi } from 'vitest';
import {
  AUTO_APPLY_RESET_SK,
  AutoApplyChangedError,
  AutoApplyRepository,
  addClean,
  autoApplySk,
  removeFromStreak,
  resetProgress,
} from '../src/index.js';

const NOW = new Date('2026-12-04T10:00:00.000Z');
const USER = 'u1';
const GRANT = { grantId: 'G1', platform: 'claude' };

const entry = (i: number, recordedAt = `2026-12-0${i + 1}T09:00:00.000Z`): StreakEntry => ({
  jobId: `J${i}`,
  companyKey: `c${i}`,
  title: `Job ${i}`,
  packetId: `P${i}`,
  issuedAt: recordedAt,
  recordedAt,
});

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any };
function setup(
  items: Record<string, unknown> = {},
  onWrite: (cmd: unknown) => unknown = () => ({}),
) {
  const send = vi.fn(async (cmd: unknown) => {
    if (cmd instanceof GetCommand) {
      expect(cmd.input.ConsistentRead).toBe(true);
      return { Item: items[cmd.input.Key?.sk as string] };
    }
    return onWrite(cmd);
  });
  const repo = new AutoApplyRepository(
    { send } as unknown as DynamoDBDocumentClient,
    'Usage',
    () => NOW,
  );
  const writes = () =>
    send.mock.calls.map((c) => c[0]).filter((c) => !(c instanceof GetCommand)) as Cmd[];
  return { repo, send, writes };
}

/** Every `#name` in the expressions is defined, and every defined one is used. */
function namesComplete(input: {
  UpdateExpression?: string | undefined;
  ConditionExpression?: string | undefined;
  ExpressionAttributeNames?: Record<string, string> | undefined;
}) {
  const text = `${input.UpdateExpression ?? ''} ${input.ConditionExpression ?? ''}`;
  const used = new Set(text.match(/#[A-Za-z]+/g) ?? []);
  expect(new Set(Object.keys(input.ExpressionAttributeNames ?? {}))).toEqual(used);
}

describe('auto-apply progress (#248, usage items)', () => {
  it('reads the grant’s progress and the person’s last edit, consistently', async () => {
    const progress = { type: 'auto_apply', streak: [entry(0)], version: 3 };
    const reset = { type: 'auto_apply_reset', resetAt: 'r', reason: 'person_edited' };
    const { repo } = setup({ [autoApplySk('G1')]: progress, [AUTO_APPLY_RESET_SK]: reset });
    expect(await repo.read(USER, 'G1')).toEqual({ progress, personReset: reset });
    expect(await setup().repo.read(USER, 'G1')).toEqual({});
    expect(autoApplySk('G1')).toBe('GRANT#G1#AUTO');
  });

  it('the person’s edit sets the reset mark, every name aliased (type is reserved)', async () => {
    const { repo, writes } = setup();
    await repo.markPersonEdit(USER);
    const [update] = writes();
    expect(update).toBeInstanceOf(UpdateCommand);
    expect(update?.input.Key).toEqual({ userId: USER, sk: 'AUTO_APPLY_RESET' });
    expect(update?.input.ExpressionAttributeValues).toEqual({
      ':type': 'auto_apply_reset',
      ':now': NOW.toISOString(),
      ':reason': 'person_edited',
    });
    namesComplete(update?.input);
  });

  it('a change is a put at the version read (or a new item), as a transaction item', async () => {
    const { repo } = setup({ [autoApplySk('G1')]: { type: 'auto_apply', streak: [], version: 3 } });
    const item = await repo.changeItem(USER, GRANT, (p) => addClean(p, entry(0), undefined));
    expect(item?.Put?.Item).toMatchObject({
      userId: USER,
      sk: 'GRANT#G1#AUTO',
      type: 'auto_apply',
      grantId: 'G1',
      platform: 'claude',
      streak: [entry(0)],
      version: 4,
      ttl: Math.floor(NOW.getTime() / 1000) + 180 * 24 * 3600,
    });
    expect(item?.Put?.ConditionExpression).toBe('#version = :expected');
    expect(item?.Put?.ExpressionAttributeValues).toEqual({ ':expected': 3 });
    namesComplete(item?.Put ?? {});

    const first = await setup().repo.changeItem(USER, GRANT, (p) =>
      resetProgress(p, 'no_packet', NOW),
    );
    expect(first?.Put?.Item).toMatchObject({
      streak: [],
      resetAt: NOW.toISOString(),
      resetReason: 'no_packet',
      version: 1,
    });
    expect(first?.Put?.ConditionExpression).toBe('attribute_not_exists(#userId)');
    namesComplete(first?.Put ?? {});

    // Nothing to change: no item.
    expect(await setup().repo.changeItem(USER, GRANT, () => undefined)).toBeUndefined();
  });

  it('a clean record drops entries from before the person’s last edit; an undo takes one out', () => {
    const progress = { streak: [entry(0), entry(1)] };
    const next = addClean(progress, entry(2), {
      resetAt: '2026-12-01T12:00:00.000Z',
      reason: 'person_edited',
    });
    expect(next.streak.map((e) => e.jobId)).toEqual(['J1', 'J2']);
    expect(removeFromStreak(next, 'J1').streak.map((e) => e.jobId)).toEqual(['J2']);
  });

  it('pause (#249’s seam): a flag at the version read, tried again over a write meanwhile', async () => {
    let tries = 0;
    const { repo, writes } = setup(
      { [autoApplySk('G1')]: { type: 'auto_apply', streak: [], version: 2 } },
      () => {
        if (tries++ === 0) {
          throw Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
        }
        return {};
      },
    );
    await repo.pause(USER, GRANT, 'agent_failure');
    const puts = writes();
    expect(puts).toHaveLength(2);
    expect(puts[1]).toBeInstanceOf(PutCommand);
    expect(puts[1]?.input.Item).toMatchObject({
      pausedAt: NOW.toISOString(),
      pausedReason: 'agent_failure',
      version: 3,
    });

    const busy = setup({}, () => {
      throw Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' });
    });
    await expect(busy.repo.pause(USER, GRANT, 'agent_failure')).rejects.toBeInstanceOf(
      AutoApplyChangedError,
    );
  });

  it('turning on checks the progress and the person’s edit are as read', () => {
    const { repo } = setup();
    const [progress, reset] = repo.unchangedChecks(USER, 'G1', {
      progress: { version: 5 } as never,
      personReset: { resetAt: 'r' } as never,
    });
    expect(progress?.ConditionCheck).toMatchObject({
      Key: { userId: USER, sk: 'GRANT#G1#AUTO' },
      ConditionExpression: '#version = :version',
      ExpressionAttributeValues: { ':version': 5 },
    });
    expect(reset?.ConditionCheck).toMatchObject({
      Key: { userId: USER, sk: 'AUTO_APPLY_RESET' },
      ConditionExpression: '#resetAt = :resetAt',
      ExpressionAttributeValues: { ':resetAt': 'r' },
    });
    const none = repo.unchangedChecks(USER, 'G1', {});
    for (const check of [progress, reset, ...none]) namesComplete(check?.ConditionCheck ?? {});
    expect(none.map((c) => c.ConditionCheck?.ConditionExpression)).toEqual([
      'attribute_not_exists(#userId)',
      'attribute_not_exists(#userId)',
    ]);
  });
});
