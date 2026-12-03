import { type Grant, GrantChangedError, GrantExistsError } from '@jobdeputy/db';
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
    });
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

describe('PUT /me/grants/{platform}/auto-apply (#238, Round 5)', () => {
  it('is not available yet: nothing written', async () => {
    const d = deps();
    const res = await route(
      event('PUT /me/grants/{platform}/auto-apply', {
        pathParameters: { platform: 'claude' },
        body: '{"on":true}',
      }),
      d,
    );
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('auto-apply-unavailable');
    expect(d.repo.changeScopes).not.toHaveBeenCalled();
  });
});
