import {
  AutoApplyMovedError,
  type AutoApplyRead,
  type AutoApplyRecord,
  type Grant,
  GrantChangedError,
  GrantExistsError,
} from '@jobdeputy/db';
import { DEFAULT_AUTO_APPLY_RULES, type StreakEntry } from '@jobdeputy/shared/auto-apply';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { userAudit } from '../src/audited.js';
import { accountHint } from '../src/authorize.js';
import { type GrantsDeps, grantView, route } from '../src/grants.js';

const NOW = new Date('2026-12-03T10:00:00.000Z');

function event(
  routeKey: string,
  extra: Record<string, unknown> = {},
  claims: Record<string, unknown> = {
    sub: 'user-a',
    username: 'u-a',
    scope: `openid ${WEB_SCOPE}`,
  },
) {
  return {
    routeKey,
    requestContext: { requestId: 'req-1', authorizer: { jwt: { claims } } },
    isBase64Encoded: false,
    ...extra,
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}
const body = (res: { body: string }) => JSON.parse(res.body);

function grant(over: Partial<Grant> = {}): Grant {
  return {
    userId: 'user-a',
    sk: 'GRANT#claude',
    type: 'grant',
    grantId: 'G1',
    platform: 'claude',
    clientId: 'mcp-client',
    scopes: new Set(['profile:read', 'jobs:read']),
    catalogVersion: 1,
    status: 'active',
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    lastUsedOn: '2026-12-02',
    schemaVersion: 1,
    ...over,
  };
}

function deps(over: Partial<GrantsDeps['repo']> = {}) {
  const repo = {
    get: vi.fn(async () => grant({ version: 2 })),
    list: vi.fn(async () => [] as Grant[]),
    connect: vi.fn(async (input: { scopes: readonly string[]; grantId: string }) =>
      grant({ grantId: input.grantId, scopes: new Set(input.scopes), lastUsedOn: '2026-12-03' }),
    ),
    changeScopes: vi.fn(async () => undefined),
    revoke: vi.fn(async () => true),
    ...over,
  } as unknown as GrantsDeps['repo'];
  const d: GrantsDeps = {
    repo,
    autoApply: {
      read: vi.fn(async () => ({})),
      unchangedChecks: vi.fn(() => []),
    },
    audit: userAudit('Audit', () => 'A1'),
    clients: new Map([
      ['mcp-client', 'claude'],
      ['code-client', 'claude-code'],
      ['tests-client', 'test'],
    ]),
    isBeingDeleted: vi.fn(async () => false),
    now: () => NOW,
    newId: () => 'G9',
  };
  return d;
}

describe('grants routes: who may (#238)', () => {
  it('answer only the web app: a token without its scope (the extension’s) is refused', async () => {
    const d = deps();
    const res = await route(
      event('GET /me/grants', {}, { sub: 'user-a', username: 'u-a', scope: 'openid' }),
      d,
    );
    expect(res.statusCode).toBe(403);
    expect(body(res).code).toBe('web-only');
    expect(d.repo.list).not.toHaveBeenCalled();
  });

  it('401 without a caller', async () => {
    expect((await route(event('GET /me/grants', {}, {}), deps())).statusCode).toBe(401);
  });

  it('refuse every write while the account is being deleted, nothing written', async () => {
    const d = { ...deps(), isBeingDeleted: vi.fn(async () => true) };
    const res = await route(
      event('POST /me/grants', {
        body: JSON.stringify({ platform: 'claude', scopes: ['jobs:read'] }),
      }),
      d,
    );
    expect(res.statusCode).toBe(410);
    expect(d.repo.connect).not.toHaveBeenCalled();
  });
});

describe('GET /me/grants (#238)', () => {
  it('lists each grant as it stands now: active (with its expiry), revoked, expired', async () => {
    const d = deps({
      list: vi.fn(async () => [
        grant({ platform: 'test', sk: 'GRANT#test', status: 'revoked', revokedAt: 'r' }),
        grant(),
        grant({ platform: 'old', sk: 'GRANT#old', lastUsedOn: '2026-08-01' }),
        // A stray partial write reads as absent: never listed.
        { userId: 'user-a', sk: 'GRANT#x', lastUsedOn: '2026-12-01' } as unknown as Grant,
      ]),
    });
    const res = await route(event('GET /me/grants'), d);
    expect(res.statusCode).toBe(200);
    const grants = body(res).grants;
    // The signed-in account's hint, as the consent link carries it (never the user ID).
    expect(body(res).account).toBe(accountHint('user-a'));
    expect(res.body).not.toContain('user-a');
    expect(grants.map((g: { platform: string; status: string }) => [g.platform, g.status])).toEqual(
      [
        ['claude', 'active'],
        ['old', 'expired'],
        ['test', 'revoked'],
      ],
    );
    expect(grants[0]).toEqual({
      platform: 'claude',
      name: 'Claude',
      grantId: 'G1',
      scopes: ['jobs:read', 'profile:read'],
      status: 'active',
      version: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      lastUsedOn: '2026-12-02',
      expiresOn: '2027-03-03',
      // #248: an active grant carries its auto-apply, from its progress (none yet: locked).
      autoApply: {
        state: 'locked',
        eligible: true,
        streak: 0,
        needed: 10,
        waitingForDays: false,
        applications: [],
        // #249: the person's rules (the defaults until saved).
        rules: DEFAULT_AUTO_APPLY_RULES,
      },
    });
    // Only the live, eligible grant's progress is read (#249: with its reservations).
    expect(d.autoApply.read).toHaveBeenCalledTimes(1);
    expect(d.autoApply.read).toHaveBeenCalledWith('user-a', 'G1', { reservations: true });
  });

  it('a grant’s expiry is the first day authorize() reads it as expired', () => {
    // Last used 2026-12-02: live through 2027-03-02 (90 days), expired from 2027-03-03.
    const view = grantView(grant(), NOW);
    const lastLive = new Date('2027-03-02T23:59:59.000Z');
    const firstDead = new Date('2027-03-03T00:00:00.000Z');
    expect(grantView(grant(), lastLive).status).toBe('active');
    expect(grantView(grant(), firstDead).status).toBe('expired');
    expect(view.expiresOn).toBe('2027-03-03');
  });
});

describe('POST /me/grants: the consent page’s yes (#238)', () => {
  const post = (b: unknown) => event('POST /me/grants', { body: JSON.stringify(b) });

  it('grants the ticked scopes (each once) to a platform this stack signs in, with its audit entry', async () => {
    const d = deps();
    const res = await route(
      post({ platform: 'claude', scopes: ['jobs:read', 'search:run', 'jobs:read'] }),
      d,
    );
    expect(res.statusCode).toBe(201);
    expect(d.repo.connect).toHaveBeenCalledWith(
      {
        userId: 'user-a',
        grantId: 'G9',
        platform: 'claude',
        clientId: 'mcp-client',
        catalogVersion: 1,
        scopes: ['jobs:read', 'search:run'],
      },
      {
        table: 'Audit',
        entry: expect.objectContaining({
          name: 'grant.created',
          entity: { type: 'grant', id: 'claude' },
          actor: 'user',
          detail: { platform: 'claude', scopes: 'jobs:read,search:run' },
        }),
      },
    );
    expect(body(res)).toMatchObject({ platform: 'claude', grantId: 'G9', status: 'active' });
  });

  it.each([
    ['an unknown scope', { platform: 'claude', scopes: ['jobs:read', 'admin'] }],
    ['no scope', { platform: 'claude', scopes: [] }],
    ['an unknown platform', { platform: 'chatgpt', scopes: ['jobs:read'] }],
    ['anything else', { platform: 'claude', scopes: ['jobs:read'], autoApply: true }],
  ])('refuses %s (400), nothing written', async (_, b) => {
    const d = deps();
    expect((await route(post(b), d)).statusCode).toBe(400);
    expect(d.repo.connect).not.toHaveBeenCalled();
  });

  it('grants Claude Code its own grant, through its own client (#243)', async () => {
    const d = deps();
    const res = await route(post({ platform: 'claude-code', scopes: ['jobs:read'] }), d);
    expect(res.statusCode).toBe(201);
    expect(d.repo.connect).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'claude-code', clientId: 'code-client' }),
      expect.anything(),
    );
  });

  it('refuses a known platform this stack has no client for (prod: no test agent)', async () => {
    const d = { ...deps(), clients: new Map([['mcp-client', 'claude' as const]]) };
    const res = await route(post({ platform: 'test', scopes: ['jobs:read'] }), d);
    expect(res.statusCode).toBe(404);
    expect(body(res).code).toBe('unknown-platform');
    expect(d.repo.connect).not.toHaveBeenCalled();
  });

  it('409 grant-exists when the platform already has a live grant (the page changes it instead)', async () => {
    const d = deps({
      connect: vi.fn(async () => {
        throw new GrantExistsError();
      }),
    });
    const res = await route(post({ platform: 'claude', scopes: ['jobs:read'] }), d);
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('grant-exists');
  });
});

describe('PATCH /me/grants/{platform}: what it may do (#238)', () => {
  const patch = (platform: string, b: unknown) =>
    event('PATCH /me/grants/{platform}', { pathParameters: { platform }, body: JSON.stringify(b) });

  it('changes the scopes of the grant the person saw, at its version, and answers the new grant', async () => {
    const d = deps();
    const res = await route(
      patch('claude', { scopes: ['profile:read'], grantId: 'G1', version: 1 }),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(d.repo.changeScopes).toHaveBeenCalledWith(
      'user-a',
      'claude',
      { scopes: ['profile:read'], catalogVersion: 1, grantId: 'G1', expectedVersion: 1 },
      expect.objectContaining({
        entry: expect.objectContaining({
          name: 'grant.scopes_changed',
          detail: { platform: 'claude', grantId: 'G1', scopes: 'profile:read' },
        }),
      }),
    );
    // Read back consistently: the page shows what is stored.
    expect(d.repo.get).toHaveBeenCalledWith('user-a', 'claude', { consistent: true });
    expect(body(res).version).toBe(2);
  });

  it('409 grant-changed when it changed meanwhile (revoked, reconnected, edited elsewhere)', async () => {
    const d = deps({
      changeScopes: vi.fn(async () => {
        throw new GrantChangedError();
      }),
    });
    const res = await route(
      patch('claude', { scopes: ['profile:read'], grantId: 'G1', version: 1 }),
      d,
    );
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('grant-changed');
  });

  it('needs the grant and version it changes; refuses unknown platforms', async () => {
    const d = deps();
    expect((await route(patch('claude', { scopes: ['profile:read'] }), d)).statusCode).toBe(400);
    expect(
      (await route(patch('chatgpt', { scopes: ['profile:read'], grantId: 'G1', version: 1 }), d))
        .statusCode,
    ).toBe(404);
    expect(d.repo.changeScopes).not.toHaveBeenCalled();
  });
});

describe('DELETE /me/grants/{platform}: disconnect (#238)', () => {
  const del = (platform: string) =>
    event('DELETE /me/grants/{platform}', { pathParameters: { platform } });

  it('revokes by the person, with its audit entry: 204', async () => {
    const d = deps();
    const res = await route(del('claude'), d);
    expect(res.statusCode).toBe(204);
    expect(d.repo.revoke).toHaveBeenCalledWith(
      'user-a',
      'claude',
      'person',
      expect.objectContaining({ entry: expect.objectContaining({ name: 'grant.revoked' }) }),
    );
  });

  it('revokes even a platform this stack no longer signs in (a person can always disconnect)', async () => {
    const d = { ...deps(), clients: new Map<string, 'claude' | 'test'>() };
    expect((await route(del('claude'), d)).statusCode).toBe(204);
    expect((await route(del('chatgpt'), d)).statusCode).toBe(404);
  });

  it('404 when there is no active grant to revoke', async () => {
    const d = deps({ revoke: vi.fn(async () => false) });
    const res = await route(del('claude'), d);
    expect(res.statusCode).toBe(404);
    expect(body(res).code).toBe('grant-not-found');
  });
});

/** An audit entry named `name` (with these details). */
const audited = (name: string, detail?: Record<string, unknown>) =>
  expect.objectContaining({
    entry: expect.objectContaining({
      name,
      ...(detail ? { detail: expect.objectContaining(detail) } : {}),
    }),
  });

describe('PUT /me/grants/{platform}/auto-apply (#248, decision 0028)', () => {
  const DAY = 24 * 60 * 60 * 1000;
  /** Ten clean applications, one every 8 hours from 4 days ago (span: 3 days). */
  const ten = (): StreakEntry[] =>
    Array.from({ length: 10 }, (_, i) => ({
      jobId: `J${i}`,
      companyKey: `c${i}`,
      title: `Job ${i}`,
      companyName: `Company ${i}`,
      packetId: `P${i}`,
      issuedAt: new Date(NOW.getTime() - 4 * DAY + i * 8 * 3600_000 - 600_000).toISOString(),
      recordedAt: new Date(NOW.getTime() - 4 * DAY + i * 8 * 3600_000).toISOString(),
    }));
  const progress = (over: Partial<AutoApplyRecord> = {}): AutoApplyRecord => ({
    userId: 'user-a',
    sk: 'GRANT#G1#AUTO',
    type: 'auto_apply',
    grantId: 'G1',
    platform: 'claude',
    streak: ten(),
    version: 10,
    updatedAt: NOW.toISOString(),
    ttl: 1,
    schemaVersion: 1,
    ...over,
  });
  /** Signed in `ago` seconds before NOW. */
  const claims = (ago = 60) => ({
    sub: 'user-a',
    username: 'u-a',
    scope: `openid ${WEB_SCOPE}`,
    auth_time: String(NOW.getTime() / 1000 - ago),
  });
  const put = (b: unknown, platform = 'claude', ago = 60) =>
    event(
      'PUT /me/grants/{platform}/auto-apply',
      { pathParameters: { platform }, body: JSON.stringify(b) },
      claims(ago),
    );
  function withProgress(read: AutoApplyRead, over: Partial<Grant> = {}) {
    const stored = { current: grant(over) };
    const d = deps({
      get: vi.fn(async () => stored.current),
      setAutoApply: vi.fn(
        async (_u: string, _p: string, change: { setting: Grant['autoApply'] }) => {
          stored.current = {
            ...stored.current,
            version: stored.current.version + 1,
            ...(change.setting ? { autoApply: change.setting } : {}),
          };
        },
      ),
    });
    d.autoApply.read = vi.fn(async () => read);
    d.autoApply.unchangedChecks = vi.fn(() => [{ ConditionCheck: { Key: 'checks' } }] as never);
    return d;
  }

  it('turns on once the streak is met, with a recent sign-in: the answer lists the 10', async () => {
    const d = withProgress({ progress: progress() });
    const res = await route(put({ on: true, grantId: 'G1', version: 1 }), d);
    expect(res.statusCode).toBe(200);
    const view = body(res).autoApply;
    expect(view.state).toBe('on');
    expect(view.applications).toHaveLength(10);
    expect(view.applications[0]).toEqual({
      jobId: 'J0',
      title: 'Job 0',
      companyName: 'Company 0',
      recordedAt: ten()[0]?.recordedAt,
    });
    // At the version seen, with the progress as read checked in the same transaction.
    expect(d.repo.setAutoApply).toHaveBeenCalledWith(
      'user-a',
      'claude',
      expect.objectContaining({
        grantId: 'G1',
        expectedVersion: 1,
        setting: expect.objectContaining({
          state: 'on',
          enabledAt: NOW.toISOString(),
          unlockedAt: NOW.toISOString(),
          cleanStreak: ten(),
        }),
      }),
      audited('grant.auto_apply_changed', {
        state: 'on',
        jobIds: 'J0,J1,J2,J3,J4,J5,J6,J7,J8,J9',
      }),
      [{ ConditionCheck: { Key: 'checks' } }],
    );
  });

  it('needs a recent real sign-in to turn on: nothing written, the page asks to sign in again', async () => {
    const d = withProgress({ progress: progress() });
    const res = await route(put({ on: true, grantId: 'G1', version: 1 }, 'claude', 16 * 60), d);
    expect(res.statusCode).toBe(403);
    expect(body(res).code).toBe('reauthentication-required');
    expect(d.repo.setAutoApply).not.toHaveBeenCalled();
  });

  it('is locked before 10 clean applications over 3 days: nothing written', async () => {
    for (const streak of [
      ten().slice(0, 9),
      ten().map((e) => ({ ...e, recordedAt: NOW.toISOString() })),
    ]) {
      const d = withProgress({ progress: progress({ streak }) });
      const res = await route(put({ on: true, grantId: 'G1', version: 1 }), d);
      expect(res.statusCode).toBe(409);
      expect(body(res).code).toBe('auto-apply-locked');
      expect(d.repo.setAutoApply).not.toHaveBeenCalled();
    }
  });

  it('a reset (the person’s edit) after the streak locks it again', async () => {
    const d = withProgress({
      progress: progress(),
      personReset: {
        userId: 'user-a',
        sk: 'AUTO_APPLY_RESET',
        type: 'auto_apply_reset',
        resetAt: new Date(NOW.getTime() - 3600_000).toISOString(),
        reason: 'person_edited',
      },
    });
    const res = await route(put({ on: true, grantId: 'G1', version: 1 }), d);
    expect(body(res).code).toBe('auto-apply-locked');
  });

  it('is never for a local or shared assistant (Claude Code, other MCP apps)', async () => {
    for (const platform of ['claude-code', 'generic', 'test']) {
      const d = withProgress({ progress: progress() }, { platform, sk: `GRANT#${platform}` });
      d.clients = new Map([
        ['mcp-client', 'claude'],
        ['code-client', 'claude-code'],
        ['generic-client', 'generic'],
        ['tests-client', 'test'],
      ]);
      const res = await route(put({ on: true, grantId: 'G1', version: 1 }, platform), d);
      expect(res.statusCode).toBe(409);
      expect(body(res).code).toBe('auto-apply-unavailable');
      expect(d.autoApply.read).not.toHaveBeenCalled();
      expect(d.repo.setAutoApply).not.toHaveBeenCalled();
    }
  });

  it('turns on again after a pause without a new streak; off needs no sign-in', async () => {
    const enabledAt = new Date(NOW.getTime() - DAY).toISOString();
    const d = withProgress(
      // An agent call paused it after it was turned on; the streak since is short.
      {
        progress: progress({
          streak: ten().slice(0, 2),
          pausedAt: new Date(NOW.getTime() - 3600_000).toISOString(),
          pausedReason: 'agent_failure',
        }),
      },
      {
        autoApply: {
          state: 'on',
          enabledAt,
          unlockedAt: enabledAt,
          cleanStreak: ten(),
          changedAt: enabledAt,
        },
      },
    );
    const listed = await route(event('GET /me/grants'), {
      ...d,
      repo: { ...d.repo, list: vi.fn(async () => [await d.repo.get('user-a', 'claude')]) } as never,
    });
    expect(body(listed).grants[0].autoApply).toMatchObject({
      state: 'paused',
      pausedReason: 'agent_failure',
    });
    const on = await route(put({ on: true, grantId: 'G1', version: 1 }), d);
    expect(on.statusCode).toBe(200);
    expect(body(on).autoApply.state).toBe('on');
    expect(body(on).autoApply.applications).toHaveLength(10);
    // Off: an hour after the sign-in, still allowed.
    const off = await route(put({ on: false, grantId: 'G1', version: 2 }, 'claude', 3600), d);
    expect(off.statusCode).toBe(200);
    expect(body(off).autoApply.state).toBe('locked');
    expect(d.repo.setAutoApply).toHaveBeenLastCalledWith(
      'user-a',
      'claude',
      expect.objectContaining({
        setting: {
          state: 'off',
          unlockedAt: enabledAt,
          cleanStreak: ten(),
          changedAt: NOW.toISOString(),
        },
      }),
      audited('grant.auto_apply_changed'),
      [],
    );
  });

  it('a grant or progress changed meanwhile is a 409 to read again', async () => {
    const stale = withProgress({ progress: progress() });
    expect(body(await route(put({ on: true, grantId: 'G1', version: 7 }), stale)).code).toBe(
      'grant-changed',
    );
    const moved = withProgress({ progress: progress() });
    moved.repo.setAutoApply = vi.fn(async () => {
      throw new AutoApplyMovedError();
    });
    const res = await route(put({ on: true, grantId: 'G1', version: 1 }), moved);
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('grant-changed');
  });

  it('a scope cut pauses it, with its own audit entry', async () => {
    const enabledAt = new Date(NOW.getTime() - DAY).toISOString();
    const d = withProgress(
      { progress: progress() },
      {
        scopes: new Set(['profile:read', 'jobs:read']),
        autoApply: { state: 'on', enabledAt, changedAt: enabledAt },
      },
    );
    await route(
      event('PATCH /me/grants/{platform}', {
        pathParameters: { platform: 'claude' },
        body: JSON.stringify({ scopes: ['jobs:read'], grantId: 'G1', version: 1 }),
      }),
      d,
    );
    expect(d.repo.changeScopes).toHaveBeenCalledWith(
      'user-a',
      'claude',
      expect.objectContaining({
        pauseAutoApply: {
          reason: 'scopes_cut',
          audit: audited('grant.auto_apply_paused', { reason: 'scopes_cut' }),
        },
      }),
      audited('grant.scopes_changed'),
    );
    // Adding a scope pauses nothing.
    const added = withProgress(
      { progress: progress() },
      { autoApply: { state: 'on', enabledAt, changedAt: enabledAt } },
    );
    await route(
      event('PATCH /me/grants/{platform}', {
        pathParameters: { platform: 'claude' },
        body: JSON.stringify({
          scopes: ['jobs:read', 'profile:read', 'search:run'],
          grantId: 'G1',
          version: 1,
        }),
      }),
      added,
    );
    expect(added.repo.changeScopes).toHaveBeenCalledWith(
      'user-a',
      'claude',
      expect.not.objectContaining({ pauseAutoApply: expect.anything() }),
      expect.anything(),
    );
  });
});

describe('PUT /me/grants/{platform}/auto-apply/rules (#249, decision 0028)', () => {
  const claims = (ago = 60) => ({
    sub: 'user-a',
    username: 'u-a',
    scope: `openid ${WEB_SCOPE}`,
    auth_time: String(NOW.getTime() / 1000 - ago),
  });
  const rules = {
    minScore: 90,
    dailyCap: 3,
    roles: ['Platform Engineer'],
    companies: [],
    locations: ['Remote'],
  };
  const put = (b: unknown, platform = 'claude', ago = 60) =>
    event(
      'PUT /me/grants/{platform}/auto-apply/rules',
      { pathParameters: { platform }, body: JSON.stringify(b) },
      claims(ago),
    );
  function stored(over: Partial<Grant> = {}) {
    const current = { value: grant(over) };
    const d = deps({
      get: vi.fn(async () => current.value),
      setAutoApply: vi.fn(
        async (_u: string, _p: string, change: { setting: Grant['autoApply'] }) => {
          current.value = {
            ...current.value,
            version: current.value.version + 1,
            ...(change.setting ? { autoApply: change.setting } : {}),
          };
        },
      ),
    });
    return d;
  }

  it('saves the rules at the version seen, keeping the state, and answers with them', async () => {
    const on = {
      state: 'on' as const,
      enabledAt: '2026-12-02T00:00:00.000Z',
      changedAt: '2026-12-02T00:00:00.000Z',
    };
    const d = stored({ autoApply: on });
    const res = await route(put({ grantId: 'G1', version: 1, rules }), d);
    expect(res.statusCode).toBe(200);
    expect(body(res).autoApply.rules).toEqual(rules);
    expect(d.repo.setAutoApply).toHaveBeenCalledWith(
      'user-a',
      'claude',
      expect.objectContaining({
        expectedVersion: 1,
        setting: expect.objectContaining({ state: 'on', enabledAt: on.enabledAt, rules }),
      }),
      expect.objectContaining({
        entry: expect.objectContaining({ name: 'grant.auto_apply_changed' }),
      }),
    );
  });

  it('refuses a score below 85 or a cap above 5, changing nothing', async () => {
    const d = stored();
    for (const bad of [
      { ...rules, minScore: 80 },
      { ...rules, dailyCap: 6 },
    ]) {
      const res = await route(put({ grantId: 'G1', version: 1, rules: bad }), d);
      expect(res.statusCode).toBe(400);
    }
    expect(d.repo.setAutoApply).not.toHaveBeenCalled();
  });

  it('needs a recent sign-in, the version seen, and an eligible assistant', async () => {
    const d = stored();
    const stale = await route(put({ grantId: 'G1', version: 1, rules }, 'claude', 3600), d);
    expect(stale.statusCode).toBe(403);
    expect(body(stale).code).toBe('reauthentication-required');
    const moved = await route(put({ grantId: 'G1', version: 9, rules }), d);
    expect(moved.statusCode).toBe(409);
    const local = await route(put({ grantId: 'G1', version: 1, rules }, 'claude-code'), d);
    expect(local.statusCode).toBe(409);
    expect(d.repo.setAutoApply).not.toHaveBeenCalled();
  });

  it('turning on keeps the rules (#249)', async () => {
    const d = stored({
      autoApply: {
        state: 'off',
        unlockedAt: '2026-12-01T00:00:00.000Z',
        rules,
        changedAt: '2026-12-01T00:00:00.000Z',
      },
    });
    const DAY = 24 * 60 * 60 * 1000;
    const streak = Array.from({ length: 10 }, (_, i) => ({
      jobId: `J${i}`,
      companyKey: `c${i}`,
      title: `Job ${i}`,
      packetId: `P${i}`,
      issuedAt: new Date(NOW.getTime() - 4 * DAY + i * 8 * 3600_000 - 600_000).toISOString(),
      recordedAt: new Date(NOW.getTime() - 4 * DAY + i * 8 * 3600_000).toISOString(),
    }));
    d.autoApply.read = vi.fn(async () => ({
      progress: {
        userId: 'user-a',
        sk: 'GRANT#G1#AUTO',
        type: 'auto_apply' as const,
        grantId: 'G1',
        platform: 'claude',
        streak,
        version: 10,
        updatedAt: NOW.toISOString(),
        ttl: 1,
        schemaVersion: 1 as const,
      },
    }));
    d.autoApply.unchangedChecks = vi.fn(() => []);
    const res = await route(
      event(
        'PUT /me/grants/{platform}/auto-apply',
        {
          pathParameters: { platform: 'claude' },
          body: JSON.stringify({ on: true, grantId: 'G1', version: 1 }),
        },
        claims(),
      ),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(body(res).autoApply).toMatchObject({ state: 'on', rules });
  });
});
