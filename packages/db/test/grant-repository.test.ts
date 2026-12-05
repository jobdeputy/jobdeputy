import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  type GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  AutoApplyMovedError,
  GRANT_EXPIRY_DAYS,
  GrantChangedError,
  GrantExistsError,
  GrantGuardError,
  GrantRepository,
  grantCutoff,
  grantGuard,
  grantState,
  isGuardFailure,
  withGrantGuard,
} from '../src/index.js';

const NOW = new Date('2026-12-03T10:00:00.000Z');
const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const GRANT = '01JE0000000000000000000000';
const audit = (name: string) => ({
  table: 'Audit',
  entry: {
    auditId: 'A1',
    name,
    entity: { type: 'grant', id: GRANT },
    actor: 'user' as const,
    summary: 's',
  },
});

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any };
function setup(handler: (cmd: unknown) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: unknown) => handler(cmd));
  const repo = new GrantRepository(
    { send } as unknown as DynamoDBDocumentClient,
    'Grants',
    () => NOW,
  );
  return { repo, send, cmd: (n = 0) => send.mock.calls[n]?.[0] as Cmd };
}
const cancelled = (...codes: string[]) =>
  Object.assign(new Error('cancelled'), {
    name: 'TransactionCanceledException',
    CancellationReasons: codes.map((Code) => ({ Code })),
  });

describe('grantState: what a stored grant means now (0027)', () => {
  const live = { status: 'active' as const, lastUsedOn: '2026-12-01' };
  it('is active only when active and used within 90 days', () => {
    expect(grantState(live, NOW)).toBe('active');
    expect(grantState({ ...live, lastUsedOn: grantCutoff(NOW) }, NOW)).toBe('active');
  });
  it('is expired after 90 days unused, or with no lastUsedOn (fail closed)', () => {
    expect(grantCutoff(NOW)).toBe('2026-09-04');
    expect(GRANT_EXPIRY_DAYS).toBe(90);
    expect(grantState({ ...live, lastUsedOn: '2026-09-03' }, NOW)).toBe('expired');
    expect(grantState({ status: 'active' }, NOW)).toBe('expired');
  });
  it('reads an item with no status (a stray partial write) as absent, never as a grant', () => {
    expect(grantState(undefined, NOW)).toBe('absent');
    expect(grantState({ lastUsedOn: '2026-12-03' }, NOW)).toBe('absent');
    expect(grantState({ ...live, status: 'odd' as never }, NOW)).toBe('absent');
    expect(grantState({ ...live, status: 'revoked' }, NOW)).toBe('revoked');
  });
});

describe('the write guard (0027)', () => {
  const guard = grantGuard('Grants', {
    userId: USER,
    platform: 'claude',
    grantId: GRANT,
    version: 3,
  });

  it('checks the grant is the same one, active, at the version authorized', () => {
    expect(guard).toEqual({
      ConditionCheck: {
        TableName: 'Grants',
        Key: { userId: USER, sk: 'GRANT#claude' },
        ConditionExpression: '#status = :active AND grantId = :grantId AND version = :version',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':active': 'active', ':grantId': GRANT, ':version': 3 },
      },
    });
  });

  it('goes last, so every other item keeps its place', async () => {
    const send = vi.fn(async () => 'sent');
    await withGrantGuard([{ Put: {} }, { Update: {} }] as never, guard, send);
    expect(send).toHaveBeenCalledWith([{ Put: {} }, { Update: {} }, guard]);
  });

  it('a failed guard is GrantGuardError, even when another item failed too', async () => {
    const send = async () => {
      throw cancelled('ConditionalCheckFailed', 'None', 'ConditionalCheckFailed');
    };
    const error = await withGrantGuard([{}, {}] as never, guard, send).catch((e) => e);
    expect(error).toBeInstanceOf(GrantGuardError);
    expect(isGuardFailure(error)).toBe(true);
  });

  it('any other failure is thrown as it is', async () => {
    const other = cancelled('ConditionalCheckFailed', 'None', 'None');
    const error = await withGrantGuard([{}, {}] as never, guard, async () => {
      throw other;
    }).catch((e) => e);
    expect(error).toBe(other);
    expect(isGuardFailure(error)).toBe(false);
    expect(isGuardFailure(new Error('x'))).toBe(false);
  });

  it('without a guard (a person, not an agent), sends the items unchanged', async () => {
    const send = vi.fn(async () => 'sent');
    await withGrantGuard([{ Put: {} }] as never, undefined, send);
    expect(send).toHaveBeenCalledWith([{ Put: {} }]);
  });
});

describe('GrantRepository (#236)', () => {
  const input = {
    userId: USER,
    grantId: GRANT,
    platform: 'claude',
    clientId: 'client-1',
    catalogVersion: 1,
    scopes: ['profile:read', 'jobs:read'],
  };

  it('connect: puts the grant and grant.created in one transaction, used today', async () => {
    const { repo, cmd } = setup();
    const grant = await repo.connect(input, audit('grant.created'));
    expect(grant).toMatchObject({
      sk: 'GRANT#claude',
      type: 'grant',
      status: 'active',
      version: 1,
      lastUsedOn: '2026-12-03',
      createdAt: NOW.toISOString(),
    });
    const tx = cmd();
    expect(tx).toBeInstanceOf(TransactWriteCommand);
    const [put, entry] = tx.input.TransactItems;
    expect(put.Put.Item.scopes).toEqual(new Set(['profile:read', 'jobs:read']));
    // Only over nothing, a stray item, a revoked or an expired grant: two consents leave one.
    expect(put.Put.ConditionExpression).toBe(
      'attribute_not_exists(userId) OR attribute_not_exists(#status) OR #status = :revoked OR attribute_not_exists(lastUsedOn) OR lastUsedOn < :cutoff',
    );
    expect(put.Put.ExpressionAttributeValues).toEqual({
      ':revoked': 'revoked',
      ':cutoff': '2026-09-04',
    });
    expect(entry.Put).toMatchObject({
      TableName: 'Audit',
      Item: { userId: USER, name: 'grant.created' },
    });
  });

  it('connect: a live grant already there is GrantExistsError; no scopes is refused', async () => {
    const { repo } = setup(() => {
      throw cancelled('ConditionalCheckFailed', 'None');
    });
    await expect(repo.connect(input, audit('grant.created'))).rejects.toBeInstanceOf(
      GrantExistsError,
    );
    await expect(repo.connect({ ...input, scopes: [] }, audit('x'))).rejects.toThrow(RangeError);
  });

  it('changeScopes: at the version seen, on a live grant, bumping it, with its audit entry', async () => {
    const { repo, cmd } = setup();
    await repo.changeScopes(
      USER,
      'claude',
      { scopes: ['jobs:read'], catalogVersion: 2, grantId: GRANT, expectedVersion: 4 },
      audit('grant.scopes_changed'),
    );
    const [update, entry] = cmd().input.TransactItems;
    expect(update.Update).toMatchObject({
      Key: { userId: USER, sk: 'GRANT#claude' },
      UpdateExpression:
        'SET scopes = :scopes, catalogVersion = :catalog, version = version + :one, updatedAt = :now',
      ConditionExpression:
        '#status = :active AND grantId = :grantId AND version = :expected AND lastUsedOn >= :cutoff',
    });
    expect(update.Update.ExpressionAttributeValues).toMatchObject({
      ':scopes': new Set(['jobs:read']),
      ':grantId': GRANT,
      ':expected': 4,
      ':cutoff': '2026-09-04',
    });
    expect(entry.Put.Item.name).toBe('grant.scopes_changed');
  });

  it('changeScopes: changed, revoked or expired meanwhile is GrantChangedError', async () => {
    const { repo } = setup(() => {
      throw cancelled('ConditionalCheckFailed', 'None');
    });
    await expect(
      repo.changeScopes(
        USER,
        'claude',
        { scopes: ['jobs:read'], catalogVersion: 1, grantId: GRANT, expectedVersion: 1 },
        audit('grant.scopes_changed'),
      ),
    ).rejects.toBeInstanceOf(GrantChangedError);
  });

  it('revoke: marks it revoked, by whom, bumping the version, with grant.revoked', async () => {
    const { repo, cmd } = setup();
    expect(await repo.revoke(USER, 'claude', 'person', audit('grant.revoked'))).toBe(true);
    const [update, entry] = cmd().input.TransactItems;
    expect(update.Update.UpdateExpression).toBe(
      'SET #status = :revoked, version = version + :one, revokedAt = :now, revokedBy = :by, updatedAt = :now REMOVE autoApply',
    );
    expect(update.Update.ConditionExpression).toBe('#status = :active');
    expect(update.Update.ExpressionAttributeValues[':by']).toBe('person');
    expect(entry.Put.Item.name).toBe('grant.revoked');
  });

  it('#248 setAutoApply: the setting at the version seen, with its audit and the checks', async () => {
    const { repo, cmd } = setup();
    const setting = { state: 'on' as const, enabledAt: 'x', changedAt: 'x' };
    const check = { ConditionCheck: { TableName: 'Usage', Key: {}, ConditionExpression: 'c' } };
    await repo.setAutoApply(
      USER,
      'claude',
      { grantId: GRANT, expectedVersion: 4, setting },
      audit('grant.auto_apply_changed'),
      [check],
    );
    const [update, entry, checked] = cmd().input.TransactItems;
    expect(update.Update.UpdateExpression).toBe(
      'SET #autoApply = :setting, version = version + :one, updatedAt = :now',
    );
    expect(update.Update.ConditionExpression).toBe(
      '#status = :active AND grantId = :grantId AND version = :expected AND lastUsedOn >= :cutoff',
    );
    expect(update.Update.ExpressionAttributeNames).toEqual({
      '#status': 'status',
      '#autoApply': 'autoApply',
    });
    expect(update.Update.ExpressionAttributeValues).toMatchObject({
      ':setting': setting,
      ':expected': 4,
      ':grantId': GRANT,
    });
    expect(entry.Put.Item.name).toBe('grant.auto_apply_changed');
    expect(checked).toBe(check);
  });

  it('#248 setAutoApply: the grant changed is GrantChangedError; a check, AutoApplyMovedError', async () => {
    const args = [
      USER,
      'claude',
      { grantId: GRANT, expectedVersion: 4, setting: { state: 'off' as const, changedAt: 'x' } },
      audit('grant.auto_apply_changed'),
      [{ ConditionCheck: {} }, { ConditionCheck: {} }] as never,
    ] as const;
    const changed = setup(() => {
      throw cancelled('ConditionalCheckFailed', 'None', 'None', 'None');
    });
    await expect(changed.repo.setAutoApply(...args)).rejects.toBeInstanceOf(GrantChangedError);
    const moved = setup(() => {
      throw cancelled('None', 'None', 'None', 'ConditionalCheckFailed');
    });
    await expect(moved.repo.setAutoApply(...args)).rejects.toBeInstanceOf(AutoApplyMovedError);
  });

  it('#248 changeScopes: a scope cut pauses auto-apply on the grant, with its own audit entry', async () => {
    const { repo, cmd } = setup();
    await repo.changeScopes(
      USER,
      'claude',
      {
        scopes: ['jobs:read'],
        catalogVersion: 1,
        grantId: GRANT,
        expectedVersion: 2,
        pauseAutoApply: { reason: 'scopes_cut', audit: audit('grant.auto_apply_paused') },
      },
      audit('grant.scopes_changed'),
    );
    const [update, changed, paused] = cmd().input.TransactItems;
    expect(update.Update.UpdateExpression).toBe(
      'SET scopes = :scopes, catalogVersion = :catalog, version = version + :one, updatedAt = :now, #autoApply.#state = :paused, #autoApply.#pausedAt = :now, #autoApply.#pausedReason = :reason, #autoApply.#changedAt = :now',
    );
    expect(update.Update.ConditionExpression).toContain('attribute_exists(#autoApply)');
    // Every name in the expressions is given (state is a reserved word).
    for (const name of ['#autoApply', '#state', '#pausedAt', '#pausedReason', '#changedAt']) {
      expect(update.Update.ExpressionAttributeNames[name]).toBe(name.slice(1));
    }
    expect(update.Update.ExpressionAttributeValues[':reason']).toBe('scopes_cut');
    expect(changed.Put.Item.name).toBe('grant.scopes_changed');
    expect(paused.Put.Item.name).toBe('grant.auto_apply_paused');
  });

  it('revoke: nothing active to revoke writes nothing and says so', async () => {
    const { repo } = setup(() => {
      throw cancelled('ConditionalCheckFailed', 'None');
    });
    expect(await repo.revoke(USER, 'claude', 'person', audit('grant.revoked'))).toBe(false);
  });

  it('touch: today, once a day, on a live grant only, naming no attribute but lastUsedOn', async () => {
    const { repo, cmd } = setup();
    expect(await repo.touch(USER, 'claude')).toBe(true);
    const u = cmd();
    expect(u).toBeInstanceOf(UpdateCommand);
    expect(u.input).toEqual({
      TableName: 'Grants',
      Key: { userId: USER, sk: 'GRANT#claude' },
      UpdateExpression: 'SET lastUsedOn = :today',
      ConditionExpression:
        'attribute_exists(lastUsedOn) AND lastUsedOn >= :cutoff AND lastUsedOn < :today',
      ExpressionAttributeValues: { ':today': '2026-12-03', ':cutoff': '2026-09-04' },
      ReturnValues: 'NONE',
    });
    // IAM counts a condition's attributes as written ones (0027): no #status, no names at all.
    expect(u.input.ExpressionAttributeNames).toBeUndefined();
  });

  it('touch: already today, expired or missing is not an error', async () => {
    const { repo } = setup(() => {
      throw Object.assign(new Error('no'), { name: 'ConditionalCheckFailedException' });
    });
    expect(await repo.touch(USER, 'claude')).toBe(false);
    const { repo: failing } = setup(() => {
      throw new Error('throttled');
    });
    await expect(failing.touch(USER, 'claude')).rejects.toThrow('throttled');
  });

  it('get (consistent on request) and list read the GRANT# items', async () => {
    const { repo, send } = setup((cmd) =>
      cmd instanceof QueryCommand ? { Items: [{ sk: 'GRANT#claude' }] } : { Item: { sk: 'x' } },
    );
    expect(await repo.get(USER, 'claude', { consistent: true })).toEqual({ sk: 'x' });
    const get = send.mock.calls[0]?.[0] as GetCommand;
    expect(get.input).toEqual({
      TableName: 'Grants',
      Key: { userId: USER, sk: 'GRANT#claude' },
      ConsistentRead: true,
    });
    expect(await repo.list(USER)).toEqual([{ sk: 'GRANT#claude' }]);
    const query = send.mock.calls[1]?.[0] as QueryCommand;
    // #238: consistently, so the pages show a change at once.
    expect(query.input.ConsistentRead).toBe(true);
    expect(query.input.ExpressionAttributeValues).toEqual({
      ':u': USER,
      ':p': 'GRANT#',
    });
  });
});
