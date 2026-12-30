import type { DynamoDBDocumentClient, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it, vi } from 'vitest';
import {
  ApplicantRepository,
  GrantGuardError,
  type GrantGuardItem,
  OwnWordsRepository,
  PreferencesRepository,
  ProfileRepository,
  RoleLimitError,
  VersionConflictError,
  VoluntaryRepository,
} from '../src/index.js';
import { fakeTable } from './fake-ddb.js';

const NOW = new Date('2026-09-28T00:00:00.000Z');
let n = 0;
/** An audit write to the fake's `audit` table (T06d). */
const audit = (name: string) => ({
  table: 'audit',
  entry: {
    auditId: `01J8ZQ4Y3N5W6X7Y8Z9A0B1C${String(10 + (n++ % 90))}`,
    name,
    entity: { type: 'x', id: 'y' },
    actor: 'user' as const,
    summary: name,
  },
});
const LATER = new Date('2026-09-29T00:00:00.000Z');
const fields = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  skills: [],
  languages: [],
  links: { other: [] },
  homeCell: 'iad',
};
const role = {
  title: 'Backend Engineer',
  altTitles: [],
  seniority: [],
  mustHave: [],
  exclude: [],
  priority: 50,
  active: true,
};

describe('ProfileRepository', () => {
  it('creates at version 1, then updates with the right version, keeping createdAt', async () => {
    const t = fakeTable();
    let now = NOW;
    const repo = new ProfileRepository(t.client, 'users', () => now);
    const first = await repo.save('u1', fields, 0, audit('profile.saved'));
    expect(first).toMatchObject({ userId: 'u1', sk: 'PROFILE', type: 'profile', version: 1 });
    now = LATER;
    const second = await repo.save(
      'u1',
      { ...fields, firstName: 'Augusta' },
      1,
      audit('profile.saved'),
    );
    expect(second).toMatchObject({
      version: 2,
      firstName: 'Augusta',
      createdAt: NOW.toISOString(),
      updatedAt: LATER.toISOString(),
    });
  });

  it('rejects a stale save with the current version', async () => {
    const t = fakeTable();
    const repo = new ProfileRepository(t.client, 'users');
    await repo.save('u1', fields, 0, audit('profile.saved'));
    await repo.save('u1', fields, 1, audit('profile.saved'));
    await expect(repo.save('u1', fields, 1, audit('profile.saved'))).rejects.toMatchObject({
      name: 'VersionConflictError',
      currentVersion: 2,
    });
    await expect(repo.save('u1', fields, 0, audit('profile.saved'))).rejects.toBeInstanceOf(
      VersionConflictError,
    );
  });

  it('rejects a save that races with another between read and write', async () => {
    const t = fakeTable();
    const repo = new ProfileRepository(t.client, 'users');
    await repo.save('u1', fields, 0, audit('profile.saved'));
    t.hooks.beforePut = () => {
      const k = 'u1|PROFILE';
      const item = t.items.get(k) as Record<string, unknown>;
      t.items.set(k, { ...item, version: 2 });
    };
    await expect(repo.save('u1', fields, 1, audit('profile.saved'))).rejects.toBeInstanceOf(
      VersionConflictError,
    );
    // Only the save that happened was recorded.
    expect(t.audit.map((e) => e.name)).toEqual(['profile.saved']);
  });

  it('keeps users apart', async () => {
    const t = fakeTable();
    const repo = new ProfileRepository(t.client, 'users');
    await repo.save('u1', fields, 0, audit('profile.saved'));
    expect(await repo.get('u2')).toBeUndefined();
  });
});

describe('ApplicantRepository (#53)', () => {
  const answers = {
    workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
    workSetups: ['remote' as const],
    noticePeriodDays: 14,
  };
  it('stores APPLICANT beside PROFILE with its own version, and rejects a stale save', async () => {
    const t = fakeTable();
    const profiles = new ProfileRepository(t.client, 'users', () => NOW);
    const repo = new ApplicantRepository(t.client, 'users', () => NOW);
    await profiles.save('u1', fields, 0, audit('profile.saved'));
    const saved = await repo.save('u1', answers, 0, audit('applicant.saved'));
    expect(saved).toMatchObject({ userId: 'u1', sk: 'APPLICANT', type: 'applicant', version: 1 });
    expect(await repo.get('u1')).toMatchObject(answers);
    expect((await profiles.get('u1'))?.version).toBe(1);
    await expect(repo.save('u1', answers, 0, audit('applicant.saved'))).rejects.toBeInstanceOf(
      VersionConflictError,
    );
    expect(await repo.get('u2')).toBeUndefined();
  });
});

describe('OwnWordsRepository (#1267)', () => {
  it('stores OWN_WORDS with its own version, and rejects a stale save', async () => {
    const t = fakeTable();
    const repo = new OwnWordsRepository(t.client, 'users', () => NOW);
    const jobs = [
      { id: 'a', title: 'Analyst', employer: 'Sample Bank', did: 'Reports.', at: 'then' },
    ];
    const saved = await repo.save('u1', { jobs }, 0, audit('own_words.saved'));
    expect(saved).toMatchObject({ sk: 'OWN_WORDS', type: 'own_words', version: 1, jobs });
    expect(await repo.get('u1')).toMatchObject({ jobs });
    await expect(repo.save('u1', { jobs: [] }, 0, audit('own_words.saved'))).rejects.toBeInstanceOf(
      VersionConflictError,
    );
    expect(await repo.get('u2')).toBeUndefined();
  });
});

describe('VoluntaryRepository (#53)', () => {
  it('stores only the ciphertext under VOLUNTARY, versioned', async () => {
    const t = fakeTable();
    const repo = new VoluntaryRepository(t.client, 'users', () => NOW);
    const ciphertext = new Uint8Array([1, 2, 3]);
    const saved = await repo.save('u1', ciphertext, 0, audit('voluntary.saved'));
    expect(saved).toMatchObject({ sk: 'VOLUNTARY', type: 'voluntary', version: 1, ciphertext });
    expect(Object.keys(saved).sort()).toEqual([
      'ciphertext',
      'createdAt',
      'schemaVersion',
      'sk',
      'type',
      'updatedAt',
      'userId',
      'version',
    ]);
    await expect(repo.save('u1', ciphertext, 0, audit('voluntary.saved'))).rejects.toBeInstanceOf(
      VersionConflictError,
    );
    expect(await repo.get('u2')).toBeUndefined();
  });
});

describe('PreferencesRepository', () => {
  it('saves search settings with versions', async () => {
    const t = fakeTable();
    const repo = new PreferencesRepository(t.client, 'prefs', undefined, 'usage');
    const s = {
      locations: [],
      workplace: ['remote' as const],
      employmentTypes: [],
      seniority: [],
      excludeKeywords: [],
    };
    expect((await repo.saveSearch('u1', s, 0, audit('search.saved'))).version).toBe(1);
    await expect(repo.saveSearch('u1', s, 0, audit('search.saved'))).rejects.toBeInstanceOf(
      VersionConflictError,
    );
  });

  it('creates, lists, updates, and deletes roles', async () => {
    const t = fakeTable();
    const repo = new PreferencesRepository(t.client, 'prefs', undefined, 'usage');
    const created = await repo.createRole('u1', role, 10, () => audit('role.created'));
    expect(created.roleId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(created.sk).toBe(`ROLE#${created.roleId}`);
    expect(await repo.listRoles('u1')).toHaveLength(1);

    const updated = await repo.updateRole(
      'u1',
      created.roleId,
      { ...role, title: 'Staff Engineer' },
      1,
      audit('role.updated'),
    );
    expect(updated).toMatchObject({ title: 'Staff Engineer', version: 2 });
    await expect(
      repo.updateRole('u1', created.roleId, role, 1, audit('role.updated')),
    ).rejects.toBeInstanceOf(VersionConflictError);

    expect(await repo.deleteRole('u1', created.roleId, audit('role.deleted'))).toBe(true);
    expect(await repo.deleteRole('u1', created.roleId, audit('role.deleted'))).toBe(false);
    expect(await repo.listRoles('u1')).toEqual([]);
    // One entry per change that happened; the failed update and delete recorded nothing.
    expect(t.audit.map((e) => e.name)).toEqual(['role.created', 'role.updated', 'role.deleted']);
    expect(t.audit.every((e) => e.userId === 'u1')).toBe(true);
  });

  it("never touches another user's role", async () => {
    const t = fakeTable();
    const repo = new PreferencesRepository(t.client, 'prefs', undefined, 'usage');
    const created = await repo.createRole('u1', role, 10, () => audit('role.created'));
    expect(await repo.getRole('u2', created.roleId)).toBeUndefined();
    expect(
      await repo.updateRole('u2', created.roleId, role, 1, audit('role.updated')),
    ).toBeUndefined();
    expect(await repo.deleteRole('u2', created.roleId, audit('role.deleted'))).toBe(false);
    expect(await repo.listRoles('u2')).toEqual([]);
  });

  it('counts roles in the same transaction as each create and delete', async () => {
    const t = fakeTable();
    const repo = new PreferencesRepository(t.client, 'prefs', undefined, 'usage');
    const a = await repo.createRole('u1', role, 10, () => audit('role.created'));
    await repo.createRole('u1', role, 10, () => audit('role.created'));
    expect(t.counters.get('u1|ROLES')).toBe(2);
    await repo.deleteRole('u1', a.roleId, audit('role.deleted'));
    expect(t.counters.get('u1|ROLES')).toBe(1);
    // A failed delete counts nothing down.
    await repo.deleteRole('u1', a.roleId, audit('role.deleted'));
    expect(t.counters.get('u1|ROLES')).toBe(1);
  });

  it('corrects a counter that drifted above the roles that exist, then creates', async () => {
    const t = fakeTable();
    const repo = new PreferencesRepository(t.client, 'prefs', undefined, 'usage');
    await repo.createRole('u1', role, 3, () => audit('role.created'));
    t.counters.set('u1|ROLES', 3);
    await expect(
      repo.createRole('u1', role, 3, () => audit('role.created')),
    ).resolves.toMatchObject({ version: 1 });
    expect(await repo.listRoles('u1')).toHaveLength(2);
    expect(t.counters.get('u1|ROLES')).toBe(2);
  });

  it('enforces the role limit', async () => {
    const t = fakeTable();
    const repo = new PreferencesRepository(t.client, 'prefs', undefined, 'usage');
    for (let i = 0; i < 3; i++) await repo.createRole('u1', role, 3, () => audit('role.created'));
    await expect(
      repo.createRole('u1', role, 3, () => audit('role.created')),
    ).rejects.toBeInstanceOf(RoleLimitError);
  });
});

describe('ProfileRepository.setSkills (#273, an agent’s save_skills)', () => {
  const guard: GrantGuardItem = {
    ConditionCheck: {
      TableName: 'agent-grants',
      Key: { userId: 'u1' },
      ConditionExpression: 'attribute_exists(userId)',
    },
  };
  const profile = {
    ...fields,
    userId: 'u1',
    sk: 'PROFILE',
    type: 'profile',
    version: 2,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    schemaVersion: 1,
  };
  const named = (name: string, extra: Record<string, unknown> = {}) =>
    Object.assign(new Error(name), { name, ...extra });
  const client = (handler: () => unknown = () => ({})) => {
    const send = vi.fn(async () => handler());
    return { c: { send } as unknown as DynamoDBDocumentClient, send };
  };
  const cancelled = (...codes: string[]) =>
    named('TransactionCanceledException', {
      CancellationReasons: codes.map((Code) => ({ Code })),
    });

  it('updates skills alone on the profile item at its version, then the audit, guard last', async () => {
    const { c, send } = client();
    const saved = await new ProfileRepository(c, 'users', () => LATER).setSkills(
      profile as never,
      ['Go'],
      audit('profile.skillAdded'),
      guard,
    );
    expect(saved).toMatchObject({ skills: ['Go'], version: 3, firstName: 'Ada' });
    const command = send.mock.calls[0] as unknown as [TransactWriteCommand];
    const items = command[0].input.TransactItems ?? [];
    expect(items).toHaveLength(3);
    expect(items[0]?.Update).toMatchObject({
      Key: { userId: 'u1', sk: 'PROFILE' },
      UpdateExpression: 'SET skills = :skills, version = :next, updatedAt = :at',
      ConditionExpression: 'version = :expected AND #type = :profile',
    });
    expect(items[0]?.Put).toBeUndefined();
    expect(items[2]).toBe(guard);
  });

  it('a revoked grant is GrantGuardError (even with a changed version too)', async () => {
    const { c } = client(() => {
      throw cancelled('ConditionalCheckFailed', 'None', 'ConditionalCheckFailed');
    });
    await expect(
      new ProfileRepository(c, 'users').setSkills(profile as never, ['Go'], audit('a'), guard),
    ).rejects.toBeInstanceOf(GrantGuardError);
  });

  it('another save meanwhile is VersionConflictError', async () => {
    const { c } = client(() => {
      throw cancelled('ConditionalCheckFailed', 'None', 'None');
    });
    await expect(
      new ProfileRepository(c, 'users').setSkills(profile as never, ['Go'], audit('a'), guard),
    ).rejects.toBeInstanceOf(VersionConflictError);
  });
});

describe('PreferencesRepository: an assistant’s writes carry its grant’s guard (#615)', () => {
  const guard: GrantGuardItem = {
    ConditionCheck: {
      TableName: 'agent-grants',
      Key: { userId: 'u1' },
      ConditionExpression: 'attribute_exists(userId)',
    },
  };
  const search = {
    locations: [],
    workplace: [],
    employmentTypes: [],
    seniority: [],
    excludeKeywords: [],
  };
  /** A client holding one role; a transaction is cancelled with `codes`, or goes through. */
  const repo = (codes?: string[]) => {
    const sent: TransactWriteCommand[] = [];
    const send = async (command: { constructor: { name: string }; input: object }) => {
      if (command.constructor.name === 'QueryCommand') return { Items: [] };
      if (command.constructor.name === 'GetCommand') {
        // Saved once: the search settings and role R1 (a new role's ID is a ULID).
        const { sk } = (command.input as { Key: { sk: string } }).Key;
        return ['SEARCH', 'ROLE#R1'].includes(sk) ? { Item: { version: 1 } } : {};
      }
      sent.push(command as unknown as TransactWriteCommand);
      if (!codes) return {};
      throw Object.assign(new Error('cancelled'), {
        name: 'TransactionCanceledException',
        CancellationReasons: codes.map((Code) => ({ Code })),
      });
    };
    const client = { send } as unknown as DynamoDBDocumentClient;
    return { repo: new PreferencesRepository(client, 'prefs', () => NOW, 'usage'), sent };
  };
  const writes: [string, number, (r: PreferencesRepository) => Promise<unknown>][] = [
    ['saveSearch', 3, (r) => r.saveSearch('u1', search, 1, audit('a'), guard)],
    ['createRole', 4, (r) => r.createRole('u1', role, 10, () => audit('a'), guard)],
    ['updateRole', 3, (r) => r.updateRole('u1', 'R1', role, 1, audit('a'), guard)],
    ['deleteRole', 4, (r) => r.deleteRole('u1', 'R1', audit('a'), guard)],
  ];

  it.each(writes)(
    '%s sends the guard last, in the same transaction',
    async (_name, size, write) => {
      const { repo: r, sent } = repo();
      await write(r);
      const items = sent[0]?.input.TransactItems ?? [];
      expect(items).toHaveLength(size);
      expect(items.at(-1)).toBe(guard);
    },
  );

  it.each(writes)(
    '%s: a changed grant is GrantGuardError, whatever else failed',
    async (_name, size, write) => {
      const { repo: r } = repo(Array.from({ length: size }, () => 'ConditionalCheckFailed'));
      await expect(write(r)).rejects.toBeInstanceOf(GrantGuardError);
    },
  );

  it('deletes a role only, never another item of the table', async () => {
    const { repo: r, sent } = repo();
    await r.deleteRole('u1', 'R1', audit('a'));
    expect(sent[0]?.input.TransactItems?.[0]?.Delete).toMatchObject({
      ConditionExpression: 'attribute_exists(userId) AND #type = :role',
      ExpressionAttributeValues: { ':role': 'role' },
    });
  });
});
