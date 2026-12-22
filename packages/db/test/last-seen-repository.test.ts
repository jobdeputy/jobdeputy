import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import { LastSeenRepository, SEEN_SK, seenMarker } from '../src/last-seen-repository.js';

const USER = '11111111-1111-4111-8111-111111111111';

/** One `SEEN` item per person, with the update's own condition applied. */
function seenTable() {
  const items = new Map<string, Record<string, unknown>>();
  const send = vi.fn(async (command: unknown) => {
    if (command instanceof UpdateCommand) {
      const { Key, ExpressionAttributeValues: v = {} } = command.input;
      const id = String(Key?.userId);
      const item = items.get(id);
      if (item && !(String(item.seenOn) < String(v[':today']))) {
        throw Object.assign(new Error('no'), { name: 'ConditionalCheckFailedException' });
      }
      items.set(id, {
        ...item,
        userId: id,
        sk: SEEN_SK,
        seenOn: v[':today'],
        type: v[':type'],
        updatedAt: v[':at'],
        createdAt: item?.createdAt ?? v[':at'],
      });
      return {};
    }
    if (command instanceof GetCommand) {
      const item = items.get(String(command.input.Key?.userId));
      return item ? { Item: { seenOn: item.seenOn } } : {};
    }
    throw new Error('Unexpected command');
  });
  return { items, send, client: { send } as unknown as DynamoDBDocumentClient };
}

describe('LastSeenRepository (#700)', () => {
  it('writes today once a day, with a condition, and reads it back', async () => {
    const clock = { now: new Date('2026-12-21T23:59:00Z') };
    const { send, client, items } = seenTable();
    const repo = new LastSeenRepository(client, 'usage', () => clock.now);
    expect(await repo.seenOn(USER)).toBeUndefined();

    expect(await repo.markSeen(USER)).toBe(true);
    const update = send.mock.calls[1]?.[0] as UpdateCommand;
    expect(update.input).toMatchObject({
      TableName: 'usage',
      Key: { userId: USER, sk: 'SEEN' },
      ConditionExpression: 'attribute_not_exists(seenOn) OR seenOn < :today',
      ReturnValues: 'NONE',
    });
    expect(await repo.seenOn(USER)).toBe('2026-12-21');

    // The same UTC day: refused by the condition, not an error, nothing changed.
    expect(await repo.markSeen(USER)).toBe(false);
    expect(items.get(USER)?.updatedAt).toBe('2026-12-21T23:59:00.000Z');

    // The next day: written again.
    clock.now = new Date('2026-12-22T00:01:00Z');
    expect(await repo.markSeen(USER)).toBe(true);
    expect(await repo.seenOn(USER)).toBe('2026-12-22');
    expect(items.get(USER)?.createdAt).toBe('2026-12-21T23:59:00.000Z');
  });

  it('passes on any other failure', async () => {
    const send = vi.fn(async () => {
      throw new Error('throttled');
    });
    const repo = new LastSeenRepository({ send } as unknown as DynamoDBDocumentClient, 'usage');
    await expect(repo.markSeen(USER)).rejects.toThrow('throttled');
  });
});

describe('seenMarker (#700)', () => {
  it('tries at most one write a person a UTC day, however many requests', async () => {
    const clock = { now: new Date('2026-12-21T10:00:00Z') };
    const markSeen = vi.fn(async () => true);
    const seen = seenMarker({ markSeen }, { now: () => clock.now });
    for (let i = 0; i < 50; i += 1) await seen(USER);
    expect(markSeen).toHaveBeenCalledTimes(1);
    await seen('another');
    expect(markSeen).toHaveBeenCalledTimes(2);
    clock.now = new Date('2026-12-22T00:00:01Z');
    await seen(USER);
    await seen(USER);
    expect(markSeen).toHaveBeenCalledTimes(3);
  });

  it('never fails the request, and tries again on the next one after a failure', async () => {
    const onError = vi.fn();
    const markSeen = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error('throttled'))
      .mockResolvedValue(true);
    const seen = seenMarker({ markSeen }, { onError });
    await expect(seen(USER)).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
    await seen(USER);
    await seen(USER);
    expect(markSeen).toHaveBeenCalledTimes(2);
  });

  it('keeps at most `size` people in mind', async () => {
    const markSeen = vi.fn(async () => true);
    const seen = seenMarker({ markSeen }, { size: 2 });
    await seen('a');
    await seen('b');
    await seen('c');
    await seen('c');
    expect(markSeen).toHaveBeenCalledTimes(3);
  });
});
