import type { DynamoDBDocumentClient, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  AI_SETTINGS_SK,
  AiKeyCheckingError,
  AiKeyNotFoundError,
  AiKeyNotUsableError,
  AiKeyRepository,
  ConcurrentUpdateError,
  KeyCheckLimitError,
  USAGE_DAY_TTL_SECONDS,
} from '../src/index.js';

const NOW = new Date('2026-09-30T12:00:00.000Z');
const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const TABLES = { aiKeys: 'AiKeys', usage: 'Usage', preferences: 'Preferences' };
const AUDIT = {
  table: 'Audit',
  entry: {
    auditId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E',
    name: 'ai_key.saved',
    entity: { type: 'ai_key', id: 'openai' },
    actor: 'user' as const,
    summary: 'x',
  },
};
const cancelled = (...codes: string[]) =>
  Object.assign(new Error('TransactionCanceledException'), {
    name: 'TransactionCanceledException',
    CancellationReasons: codes.map((Code) => ({ Code })),
  });

type Items = NonNullable<TransactWriteCommand['input']['TransactItems']>;

/** A client whose transactions answer with `onTransact`; Get and Query answer from `items`. */
function client(
  options: { onTransact?: (items: Items, n: number) => void; items?: Record<string, unknown> } = {},
) {
  const transactions: Items[] = [];
  const send = vi.fn(async (cmd: unknown) => {
    if (cmd instanceof GetCommand) {
      const key = cmd.input.Key as Record<string, string>;
      return { Item: options.items?.[`${cmd.input.TableName}/${key.sk ?? key.provider}`] };
    }
    if (cmd instanceof QueryCommand) return { Items: Object.values(options.items ?? {}) };
    const items = (cmd as TransactWriteCommand).input.TransactItems as Items;
    transactions.push(items);
    options.onTransact?.(items, transactions.length);
    return {};
  });
  return { c: { send } as unknown as DynamoDBDocumentClient, transactions };
}

const repo = (c: DynamoDBDocumentClient) => new AiKeyRepository(c, TABLES, () => NOW);
const SAVE = {
  userId: USER,
  provider: 'openai' as const,
  ciphertext: new Uint8Array([1, 2, 3]),
  last4: 'abcd',
  modelId: 'gpt-test',
  checkId: 'C1',
  chatConsent: false,
  ownWordsConsent: false,
  maxChecksPerDay: 5,
  audit: AUDIT,
};

describe('save', () => {
  it('stores the key as checking, with its audit entry and one daily check, in one transaction', async () => {
    const { c, transactions } = client();
    const saved = await repo(c).save(SAVE);
    expect(saved).toEqual({
      provider: 'openai',
      last4: 'abcd',
      modelId: 'gpt-test',
      status: 'checking',
      consentAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    const [key, audit, counter] = transactions[0] ?? [];
    expect(key?.Update).toMatchObject({
      TableName: 'AiKeys',
      Key: { userId: USER, provider: 'openai' },
      ExpressionAttributeValues: {
        ':ciphertext': SAVE.ciphertext,
        ':checking': 'checking',
        ':checkId': 'C1',
      },
    });
    expect(key?.Update?.UpdateExpression).toContain('REMOVE #reason, checkedAt');
    expect(audit?.Put?.TableName).toBe('Audit');
    expect(counter?.Update).toMatchObject({
      TableName: 'Usage',
      Key: { userId: USER, sk: 'DAY#2026-09-30' },
      ConditionExpression: 'attribute_not_exists(keyChecks) OR keyChecks < :max',
      ExpressionAttributeValues: {
        ':max': 5,
        ':ttl': Math.floor(NOW.getTime() / 1000) + USAGE_DAY_TTL_SECONDS,
      },
    });
  });

  it('keeps a chat agreement only when this save gives it: a key in place of another asks again (#857)', async () => {
    const { c, transactions } = client();
    const agreed = await repo(c).save({ ...SAVE, chatConsent: true });
    expect(agreed.chatConsentAt).toBe(NOW.toISOString());
    const replaced = await repo(c).save(SAVE);
    expect(replaced).not.toHaveProperty('chatConsentAt');
    const [first, second] = transactions.map((t) => t[0]?.Update?.UpdateExpression ?? '');
    expect(first).toMatch(
      /^SET .*chatConsentAt = :now.* REMOVE #reason, checkedAt, practiceConsentAt, ownWordsConsentAt$/,
    );
    expect(second).toMatch(
      /^SET (?!.*chatConsentAt = ).* REMOVE #reason, checkedAt, practiceConsentAt, chatConsentAt, ownWordsConsentAt$/,
    );
  });

  it('refuses when today’s checks are used up', async () => {
    const { c } = client({
      onTransact: () => {
        throw cancelled('None', 'None', 'ConditionalCheckFailed');
      },
    });
    await expect(repo(c).save(SAVE)).rejects.toBeInstanceOf(KeyCheckLimitError);
  });
});

describe('setChatConsent (#857)', () => {
  const input = { userId: USER, provider: 'openai' as const, audit: AUDIT };
  const refusing = (item?: Record<string, unknown>) =>
    client({
      ...(item ? { items: { 'AiKeys/openai': { userId: USER, ...item } } } : {}),
      onTransact: () => {
        throw cancelled('ConditionalCheckFailed', 'None');
      },
    });

  it('records the agreement and when, with its audit entry, never on a key being checked', async () => {
    const { c, transactions } = client({
      items: {
        'AiKeys/openai': {
          ...{ userId: USER, provider: 'openai', status: 'valid', chatConsentAt: 'now' },
          ciphertext: new Uint8Array([9]),
        },
      },
    });
    const key = await repo(c).setChatConsent({ ...input, agreed: true });
    expect(key).toMatchObject({ provider: 'openai', status: 'valid', chatConsentAt: 'now' });
    expect(key).not.toHaveProperty('ciphertext');
    const [update, audit] = transactions[0] ?? [];
    expect(update?.Update).toMatchObject({
      TableName: 'AiKeys',
      Key: { userId: USER, provider: 'openai' },
      UpdateExpression: 'SET chatConsentAt = :now, updatedAt = :now',
      ConditionExpression:
        'attribute_exists(userId) AND #status <> :checking AND attribute_not_exists(chatConsentAt)',
      ExpressionAttributeValues: { ':now': NOW.toISOString(), ':checking': 'checking' },
    });
    expect(audit?.Put?.TableName).toBe('Audit');
  });

  it('withdraws it: the attribute goes', async () => {
    const { c, transactions } = client({ items: { 'AiKeys/openai': { status: 'valid' } } });
    const key = await repo(c).setChatConsent({ ...input, agreed: false });
    expect(key).not.toHaveProperty('chatConsentAt');
    expect(transactions[0]?.[0]?.Update).toMatchObject({
      UpdateExpression: 'SET updatedAt = :now REMOVE chatConsentAt',
      ConditionExpression:
        'attribute_exists(userId) AND #status <> :checking AND attribute_exists(chatConsentAt)',
    });
  });

  it.each([
    ['agreed already, keeping its first time', true, { status: 'valid', chatConsentAt: 'first' }],
    ['agreed with the save, still checking', true, { status: 'checking', chatConsentAt: 'first' }],
    ['not agreed, nothing to withdraw', false, { status: 'valid' }],
  ])('changes nothing when it is already so: %s', async (_, agreed, item) => {
    const key = await repo(refusing(item).c).setChatConsent({ ...input, agreed });
    expect(key.chatConsentAt).toBe(agreed ? 'first' : undefined);
  });

  it('says when there is no key, it is being checked, or it changed meanwhile', async () => {
    const give = (item?: Record<string, unknown>) =>
      repo(refusing(item).c).setChatConsent({ ...input, agreed: true });
    await expect(give()).rejects.toBeInstanceOf(AiKeyNotFoundError);
    await expect(give({ status: 'checking' })).rejects.toBeInstanceOf(AiKeyCheckingError);
    await expect(give({ status: 'valid' })).rejects.toBeInstanceOf(ConcurrentUpdateError);
    const withdraw = refusing({ status: 'checking', chatConsentAt: 'first' }).c;
    await expect(repo(withdraw).setChatConsent({ ...input, agreed: false })).rejects.toBeInstanceOf(
      AiKeyCheckingError,
    );
  });

  it('passes on any other failure', async () => {
    const { c } = client({
      onTransact: () => {
        throw new Error('network');
      },
    });
    await expect(repo(c).setChatConsent({ ...input, agreed: true })).rejects.toThrow('network');
  });
});

describe('setPracticeConsent (#1213)', () => {
  const input = { userId: USER, provider: 'openai' as const, audit: AUDIT };

  it('is an agreement of its own: given and withdrawn without touching the chat’s', async () => {
    const { c, transactions } = client({
      items: { 'AiKeys/openai': { status: 'valid', practiceConsentAt: 'now' } },
    });
    const key = await repo(c).setPracticeConsent({ ...input, agreed: true });
    expect(key.practiceConsentAt).toBe('now');
    expect(key).not.toHaveProperty('chatConsentAt');
    await repo(c).setPracticeConsent({ ...input, agreed: false });
    expect(transactions.map((t) => t[0]?.Update)).toMatchObject([
      {
        UpdateExpression: 'SET practiceConsentAt = :now, updatedAt = :now',
        ConditionExpression:
          'attribute_exists(userId) AND #status <> :checking AND attribute_not_exists(practiceConsentAt)',
      },
      {
        UpdateExpression: 'SET updatedAt = :now REMOVE practiceConsentAt',
        ConditionExpression:
          'attribute_exists(userId) AND #status <> :checking AND attribute_exists(practiceConsentAt)',
      },
    ]);
  });

  it('isn’t given by the chat’s: refused while checking, with only the chat’s there', async () => {
    const { c } = client({
      items: { 'AiKeys/openai': { status: 'checking', chatConsentAt: 'first' } },
      onTransact: () => {
        throw cancelled('ConditionalCheckFailed', 'None');
      },
    });
    await expect(repo(c).setPracticeConsent({ ...input, agreed: true })).rejects.toBeInstanceOf(
      AiKeyCheckingError,
    );
  });
});

describe('requestCheck', () => {
  const input = {
    userId: USER,
    provider: 'openai' as const,
    checkId: 'C2',
    maxChecksPerDay: 5,
    audit: AUDIT,
  };

  it('sets the key back to checking, only if it exists, and counts the check', async () => {
    const { c, transactions } = client();
    await repo(c).requestCheck(input);
    const [key, , counter] = transactions[0] ?? [];
    expect(key?.Update).toMatchObject({
      ConditionExpression: 'attribute_exists(userId)',
      ExpressionAttributeValues: { ':checking': 'checking', ':checkId': 'C2' },
    });
    expect(counter?.Update?.TableName).toBe('Usage');
  });

  it('reports a missing key, even when DynamoDB names only the counter', async () => {
    const missing = client({
      onTransact: () => {
        throw cancelled('ConditionalCheckFailed', 'None', 'None');
      },
    });
    await expect(repo(missing.c).requestCheck(input)).rejects.toBeInstanceOf(AiKeyNotFoundError);
    const onlyCounter = client({
      onTransact: () => {
        throw cancelled('None', 'None', 'ConditionalCheckFailed');
      },
    });
    await expect(repo(onlyCounter.c).requestCheck(input)).rejects.toBeInstanceOf(
      AiKeyNotFoundError,
    );
  });

  it('reports the daily limit when the key exists', async () => {
    const { c } = client({
      items: { 'AiKeys/openai': { userId: USER, provider: 'openai' } },
      onTransact: () => {
        throw cancelled('None', 'None', 'ConditionalCheckFailed');
      },
    });
    await expect(repo(c).requestCheck(input)).rejects.toBeInstanceOf(KeyCheckLimitError);
  });
});

describe('delete', () => {
  const input = { userId: USER, provider: 'openai' as const, audit: AUDIT };

  it('deletes the key and checks the default does not point to it', async () => {
    const { c, transactions } = client();
    expect(await repo(c).delete(input)).toEqual({ defaultReset: false });
    const [key, , settings] = transactions[0] ?? [];
    expect(key?.Delete).toMatchObject({ Key: { userId: USER, provider: 'openai' } });
    expect(settings?.ConditionCheck).toMatchObject({
      TableName: 'Preferences',
      Key: { userId: USER, sk: AI_SETTINGS_SK },
      ConditionExpression: 'attribute_not_exists(userId) OR defaultSource <> :provider',
    });
  });

  it('sets the default back to platform when it was this key', async () => {
    const { c, transactions } = client({
      items: { [`Preferences/${AI_SETTINGS_SK}`]: { defaultSource: 'openai', version: 4 } },
    });
    expect(await repo(c).delete(input)).toEqual({ defaultReset: true });
    expect(transactions[0]?.[2]?.Update).toMatchObject({
      ConditionExpression: 'version = :seen',
      ExpressionAttributeValues: { ':platform': 'platform', ':seen': 4, ':next': 5 },
    });
  });

  it('reads the default again when it changed meanwhile, a bounded number of times', async () => {
    const retried = client({
      onTransact: (_, n) => {
        if (n === 1) throw cancelled('None', 'None', 'ConditionalCheckFailed');
      },
    });
    await repo(retried.c).delete(input);
    expect(retried.transactions).toHaveLength(2);

    const always = client({
      onTransact: () => {
        throw cancelled('None', 'None', 'ConditionalCheckFailed');
      },
    });
    await expect(repo(always.c).delete(input)).rejects.toBeInstanceOf(ConcurrentUpdateError);
    expect(always.transactions).toHaveLength(3);
  });

  it('reports a missing key', async () => {
    const { c } = client({
      onTransact: () => {
        throw cancelled('ConditionalCheckFailed', 'None', 'None');
      },
    });
    await expect(repo(c).delete(input)).rejects.toBeInstanceOf(AiKeyNotFoundError);
  });
});

describe('recordCheck', () => {
  const base = { userId: USER, provider: 'openai' as const, checkId: 'C1', audit: AUDIT };

  it('records the result only for the current check', async () => {
    const { c, transactions } = client();
    expect(
      await repo(c).recordCheck({ ...base, result: { status: 'invalid', reason: 'rejected' } }),
    ).toBe(true);
    expect(transactions[0]?.[0]?.Update).toMatchObject({
      ConditionExpression: 'checkId = :checkId AND #status = :checking',
      ExpressionAttributeValues: { ':status': 'invalid', ':reason': 'rejected', ':checkId': 'C1' },
    });
    await repo(c).recordCheck({ ...base, result: { status: 'valid' } });
    expect(transactions[1]?.[0]?.Update?.UpdateExpression).toContain('REMOVE #reason');
  });

  it('records nothing when the key was deleted, replaced, or checked again', async () => {
    const { c } = client({
      onTransact: () => {
        throw cancelled('ConditionalCheckFailed', 'None');
      },
    });
    expect(await repo(c).recordCheck({ ...base, result: { status: 'valid' } })).toBe(false);
  });
});

describe('list', () => {
  it('never returns the ciphertext', async () => {
    const { c } = client({
      items: {
        'AiKeys/openai': {
          userId: USER,
          provider: 'openai',
          ciphertext: new Uint8Array([9]),
          last4: 'abcd',
          modelId: 'gpt-test',
          status: 'invalid',
          reason: 'rejected',
          checkId: 'C1',
          consentAt: 'a',
          chatConsentAt: 'c',
          updatedAt: 'b',
        },
      },
    });
    const keys = await repo(c).list(USER);
    expect(keys).toEqual([
      {
        provider: 'openai',
        last4: 'abcd',
        modelId: 'gpt-test',
        status: 'invalid',
        reason: 'rejected',
        consentAt: 'a',
        chatConsentAt: 'c',
        updatedAt: 'b',
      },
    ]);
  });
});

describe('saveSettings', () => {
  it('requires a usable key for a provider, in the same transaction', async () => {
    const { c, transactions } = client();
    await repo(c).saveSettings(USER, 'anthropic', 0, AUDIT);
    expect(transactions[0]?.[2]?.ConditionCheck).toMatchObject({
      TableName: 'AiKeys',
      Key: { userId: USER, provider: 'anthropic' },
      ConditionExpression: 'attribute_exists(userId) AND #status <> :invalid',
    });
  });

  it('needs no key for the platform model or none', async () => {
    for (const source of ['platform', 'none'] as const) {
      const { c, transactions } = client();
      await repo(c).saveSettings(USER, source, 0, AUDIT);
      expect(transactions[0]).toHaveLength(2);
    }
  });

  it('refuses a missing or invalid key', async () => {
    const { c } = client({
      onTransact: () => {
        throw cancelled('None', 'None', 'ConditionalCheckFailed');
      },
    });
    await expect(repo(c).saveSettings(USER, 'openai', 0, AUDIT)).rejects.toBeInstanceOf(
      AiKeyNotUsableError,
    );
  });
});

describe('status (#122)', () => {
  it('asks for the status alone, never the rest of the item', async () => {
    const { c } = client({ items: { 'AiKeys/openai': { status: 'valid' } } });
    expect(await repo(c).status(USER, 'openai')).toBe('valid');
    const query = vi.mocked(c.send).mock.calls[0]?.[0] as QueryCommand;
    // The MCP server's role may read only so (decision 0023): Select set, `status` projected.
    expect(query.input).toMatchObject({
      TableName: 'AiKeys',
      KeyConditionExpression: 'userId = :userId AND provider = :provider',
      ExpressionAttributeValues: { ':userId': USER, ':provider': 'openai' },
      Select: 'SPECIFIC_ATTRIBUTES',
      ProjectionExpression: '#status',
      ExpressionAttributeNames: { '#status': 'status' },
    });
  });

  it('is undefined when there is no key', async () => {
    const { c } = client();
    expect(await repo(c).status(USER, 'anthropic')).toBeUndefined();
  });
});
