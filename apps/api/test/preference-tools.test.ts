import { type Role, RoleLimitError, type Search, VersionConflictError } from '@jobdeputy/db';
import type { HttpResponse } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AgentWrite } from '../src/authorize.js';
import {
  type PreferenceCall,
  readPreferences,
  SEARCH_SETTINGS_INPUT,
  saveSearchSettings,
  saveTargetRoles,
  TARGET_ROLES_INPUT,
} from '../src/preference-tools.js';
import * as profile from '../src/profile.js';

const ID = (n: number) => `01J8ZQ4Y3N5W6X7Y8Z9A0B1C${String(n).padStart(2, '0')}`;
const agent: AgentWrite = {
  guard: { ConditionCheck: { TableName: 'G', Key: {}, ConditionExpression: 'x' } },
  platform: 'claude',
  grantId: 'g1',
};

/** The profile API's own routes and writes, over one person's preferences in memory. */
function store(maxRoles = 10) {
  let search: Search | undefined;
  const roles = new Map<string, Role>();
  let n = 0;
  const audit = vi.fn((name: string, entity: unknown, summary: string, detail?: unknown) => ({
    table: 'Audit',
    entry: { name, entity, summary, detail },
  }));
  const preferences = {
    getSearch: async () => search,
    saveSearch: vi.fn(async (_u: string, fields: object, version: number) => {
      if (version !== (search?.version ?? 0)) throw new VersionConflictError(search?.version ?? 0);
      search = { ...fields, userId: 'u', sk: 'SEARCH', version: version + 1 } as unknown as Search;
      return search;
    }),
    listRoles: async () => [...roles.values()],
    createRole: vi.fn(
      async (_u: string, fields: object, _max: number, entry: (id: string) => unknown) => {
        if (roles.size >= maxRoles) throw new RoleLimitError('full');
        n += 1;
        entry(ID(n));
        const role = { ...fields, roleId: ID(n), version: 1 } as unknown as Role;
        roles.set(ID(n), role);
        return role;
      },
    ),
    updateRole: vi.fn(async (_u: string, id: string, fields: object, version: number) => {
      const role = roles.get(id);
      if (!role) return undefined;
      if (role.version !== version) throw new VersionConflictError(role.version);
      const next = { ...fields, roleId: id, version: version + 1 } as unknown as Role;
      roles.set(id, next);
      return next;
    }),
    deleteRole: vi.fn(async (_u: string, id: string) => roles.delete(id)),
  };
  const isBeingDeleted = vi.fn(async () => false);
  const deps = { preferences, audit, isBeingDeleted } as unknown as profile.ProfileDeps;
  const read = vi.fn(
    (routeKey: string): Promise<HttpResponse> =>
      profile.route(
        {
          routeKey,
          requestContext: {
            requestId: 'r',
            authorizer: { jwt: { claims: { sub: 'u', username: 'u', 'cognito:username': 'u' } } },
          },
        } as never,
        deps,
      ),
  );
  const call = (over: Partial<PreferenceCall> = {}): PreferenceCall => ({
    userId: 'u',
    requestId: 'r',
    read,
    writes: {
      saveSearch: (u, input, r, a) => profile.saveSearch(u, input, deps, r, a),
      createRole: (u, input, r, a) => profile.createRole(u, input, deps, r, a),
      updateRole: (u, id, input, r, a) => profile.updateRole(u, id, input, deps, r, a),
      deleteRole: (u, id, r, a) => profile.deleteRole(u, id, deps, r, a),
    },
    agent,
    mayRead: true,
    ...over,
  });
  return { call, read, preferences, audit, isBeingDeleted, search: () => search, roles };
}
const body = (res: HttpResponse) => JSON.parse(res.body ?? '{}');
const PAY = { amount: 150_000, currency: 'USD', period: 'year' as const };

describe('save_search_settings (#615)', () => {
  it('leaves a setting not given as it is saved: the input has no defaults to clear it with', () => {
    expect(z.object(SEARCH_SETTINGS_INPUT).parse({ sponsorsOnly: true })).toEqual({
      sponsorsOnly: true,
    });
    const update = { roleId: ID(1), title: 'SDE' };
    expect(z.object(TARGET_ROLES_INPUT).parse({ update: [update] })).toEqual({ update: [update] });
  });

  it('saves the first settings, then changes only what is given', async () => {
    const s = store();
    const first = await saveSearchSettings(
      { locations: [{ region: 'Washington', country: 'US' }], minSalary: PAY },
      s.call(),
    );
    expect(first.statusCode).toBe(200);
    const res = await saveSearchSettings({ sponsorsOnly: true }, s.call());
    expect(body(res)).toEqual({
      saved: { sponsorsOnly: true },
      search: {
        locations: [{ region: 'Washington', country: 'US' }],
        workplace: [],
        employmentTypes: [],
        minSalary: PAY,
        seniority: [],
        excludeKeywords: [],
        sponsorsOnly: true,
      },
    });
    expect(s.search()?.version).toBe(2);
    // null removes the minimum pay; the rest stays.
    await saveSearchSettings({ minSalary: null }, s.call());
    expect(s.search()).not.toHaveProperty('minSalary');
    expect(s.search()?.sponsorsOnly).toBe(true);
  });

  it('saves the leave-out settings, and shows them (#1036)', async () => {
    const s = store();
    const change = z.object(SEARCH_SETTINGS_INPUT).parse({
      excludeCompanies: [' Example Corp', 'example corp'],
      postedWithin: 'week',
      payStatedOnly: true,
    });
    const settings = {
      excludeCompanies: ['Example Corp'],
      postedWithin: 'week',
      payStatedOnly: true,
    };
    const res = await saveSearchSettings(change, s.call());
    expect(body(res)).toMatchObject({ saved: settings, search: settings });
    // The audit entry has no company's name.
    expect(JSON.stringify(s.audit.mock.calls)).not.toContain('Example');
    // Another change keeps them; null removes the posting time, an empty list the companies.
    await saveSearchSettings({ workplace: ['remote'] }, s.call());
    expect(s.search()).toMatchObject(settings);
    await saveSearchSettings({ postedWithin: null, excludeCompanies: [] }, s.call());
    expect(s.search()).not.toHaveProperty('postedWithin');
    expect(s.search()).toMatchObject({ excludeCompanies: [], payStatedOnly: true });
  });

  it('writes with the grant’s guard, and names the assistant in the audit', async () => {
    const s = store();
    await saveSearchSettings({ workplace: ['remote'] }, s.call());
    expect(s.preferences.saveSearch.mock.calls[0]?.[4 as never]).toBe(agent.guard);
    expect(s.audit).toHaveBeenCalledWith(
      'search.saved',
      { type: 'search', id: 'SEARCH' },
      'Search settings saved',
      { version: 1, client: 'mcp', platform: 'claude', grantId: 'g1' },
    );
  });

  it('makes the same change on what another save left meanwhile, at most 3 times', async () => {
    const s = store();
    s.preferences.saveSearch.mockRejectedValueOnce(new VersionConflictError(1));
    expect((await saveSearchSettings({ sponsorsOnly: true }, s.call())).statusCode).toBe(200);
    s.preferences.saveSearch.mockClear();
    s.preferences.saveSearch.mockRejectedValue(new VersionConflictError(1));
    expect((await saveSearchSettings({ sponsorsOnly: true }, s.call())).statusCode).toBe(409);
    expect(s.preferences.saveSearch).toHaveBeenCalledTimes(3);
  });

  it('tells a grant without profile:read only what it saved', async () => {
    const s = store();
    await saveSearchSettings({ minSalary: PAY }, s.call());
    const res = await saveSearchSettings({ sponsorsOnly: true }, s.call({ mayRead: false }));
    expect(body(res)).toEqual({ saved: { sponsorsOnly: true } });
  });

  it('writes nothing for no change, or while the account is being deleted', async () => {
    const s = store();
    expect((await saveSearchSettings({}, s.call())).statusCode).toBe(400);
    s.isBeingDeleted.mockResolvedValue(true);
    expect((await saveSearchSettings({ sponsorsOnly: true }, s.call())).statusCode).toBe(410);
    expect((await saveTargetRoles({ add: [{ title: 'SDE' }] }, s.call())).statusCode).toBe(410);
    expect(s.preferences.saveSearch).not.toHaveBeenCalled();
    expect(s.preferences.createRole).not.toHaveBeenCalled();
  });
});

describe('save_target_roles (#615)', () => {
  it('adds, changes and removes roles; a field left out stays', async () => {
    const s = store();
    const added = await saveTargetRoles(
      { add: [{ title: 'Software Engineer', altTitles: ['SDE'] }, { title: 'Data Engineer' }] },
      s.call(),
    );
    expect(body(added).added).toEqual([
      { roleId: ID(1), title: 'Software Engineer' },
      { roleId: ID(2), title: 'Data Engineer' },
    ]);
    const res = await saveTargetRoles(
      { update: [{ roleId: ID(1), seniority: ['senior'] }], remove: [ID(2)] },
      s.call(),
    );
    expect(body(res)).toMatchObject({
      updated: [{ roleId: ID(1), title: 'Software Engineer' }],
      removed: [ID(2)],
      roles: [{ roleId: ID(1), altTitles: ['SDE'], seniority: ['senior'], active: true }],
    });
    expect(body(res)).not.toHaveProperty('notSaved');
    expect(s.preferences.deleteRole.mock.calls[0]?.[3 as never]).toBe(agent.guard);
  });

  it('is safe to run again: a title there (in any case) is not added twice, a gone role is removed', async () => {
    const s = store();
    const change = { add: [{ title: 'Software Engineer' }] };
    await saveTargetRoles(change, s.call());
    const res = await saveTargetRoles(
      { add: [{ title: 'software engineer' }], remove: [ID(9)] },
      s.call(),
    );
    expect(body(res)).toMatchObject({
      added: [],
      alreadyThere: ['software engineer'],
      removed: [ID(9)],
    });
    expect(s.roles.size).toBe(1);
  });

  it('removes first, so new roles fit under the limit, and says what did not fit', async () => {
    const s = store(1);
    await saveTargetRoles({ add: [{ title: 'A' }] }, s.call());
    const res = await saveTargetRoles(
      { add: [{ title: 'B' }, { title: 'C' }], remove: [ID(1)] },
      s.call(),
    );
    expect(body(res)).toMatchObject({
      added: [{ title: 'B' }],
      removed: [ID(1)],
      notSaved: [{ title: 'C', reason: 'You can have at most 10 target roles.' }],
    });
  });

  it('gives the refusal as it is when nothing went in', async () => {
    const s = store(0);
    expect((await saveTargetRoles({ add: [{ title: 'A' }] }, s.call())).statusCode).toBe(422);
    expect(
      (await saveTargetRoles({ update: [{ roleId: ID(5), title: 'X' }] }, s.call())).statusCode,
    ).toBe(404);
    expect((await saveTargetRoles({}, s.call())).statusCode).toBe(400);
  });

  it('changes a role on what another save left meanwhile', async () => {
    const s = store();
    await saveTargetRoles({ add: [{ title: 'A' }] }, s.call());
    s.preferences.updateRole.mockRejectedValueOnce(new VersionConflictError(1));
    const res = await saveTargetRoles(
      { update: [{ roleId: ID(1), active: false }] },
      s.call({ mayRead: false }),
    );
    expect(body(res)).toEqual({
      added: [],
      updated: [{ roleId: ID(1), title: 'A' }],
      removed: [],
      alreadyThere: [],
    });
    expect(s.roles.get(ID(1))?.active).toBe(false);
  });
});

describe('get_search_settings (#615)', () => {
  it('gives the settings and the roles with their IDs, without versions', async () => {
    const s = store();
    await saveTargetRoles({ add: [{ title: 'A' }] }, s.call());
    const seen = body(await readPreferences(s.read));
    expect(seen.search).toMatchObject({ locations: [], workplace: [] });
    expect(seen.search).not.toHaveProperty('version');
    expect(seen.roles).toEqual([
      { roleId: ID(1), title: 'A', altTitles: [], seniority: [], exclude: [], active: true },
    ]);
  });
});
