import type { Grant } from '@jobdeputy/db';
import { type GrantAction, ROUTE_ACTIONS } from '@jobdeputy/shared/grants';
import { describe, expect, it, vi } from 'vitest';
import {
  type AuthorizeDeps,
  accountHint,
  consentUrl,
  createAuthorizer,
  GRANT_CACHE_TTL_MS,
} from '../src/authorize.js';

const USER = 'user-1';
const NOW = new Date('2026-12-03T10:00:00.000Z');
const agent = { kind: 'agent' as const, userId: USER, platform: 'claude' as const };
const JOBS: GrantAction = { scope: 'jobs:read' };

function grant(over: Partial<Grant> = {}): Grant {
  return {
    userId: USER,
    sk: 'GRANT#claude',
    type: 'grant',
    grantId: 'G1',
    platform: 'claude',
    clientId: 'c',
    scopes: new Set(['jobs:read', 'profile:read']),
    catalogVersion: 1,
    status: 'active',
    version: 2,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    lastUsedOn: '2026-12-03',
    schemaVersion: 1,
    ...over,
  };
}

function setup(reads: (Grant | undefined | Error)[], over: Partial<AuthorizeDeps> = {}) {
  let at = NOW;
  let n = 0;
  const get = vi.fn(async () => {
    const next = reads[Math.min(n++, reads.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  });
  const touch = vi.fn(async () => true);
  const authorize = createAuthorizer({
    grants: { get, touch },
    now: () => at,
    site: 'https://app.example',
    ...over,
  });
  return {
    authorize,
    get,
    touch,
    later: (ms: number) => {
      at = new Date(at.getTime() + ms);
    },
  };
}

describe('authorize(): people (#237)', () => {
  it('lets a person through, and person-only actions only with the web app’s scope', async () => {
    const { authorize, get } = setup([]);
    const web = { kind: 'person' as const, userId: USER, webScope: true };
    const extension = { ...web, webScope: false };
    expect(await authorize(web, JOBS)).toEqual({ allow: true });
    expect(await authorize(web, { person: true })).toEqual({ allow: true });
    expect(await authorize(extension, JOBS)).toEqual({ allow: true });
    expect(await authorize(extension, { person: true })).toEqual({
      allow: false,
      refusal: { code: 'web_only' },
    });
    // A person never needs a grant.
    expect(get).not.toHaveBeenCalled();
  });
});

describe('authorize(): agents (#237)', () => {
  it('allows a live grant holding the scope, and any live grant for a scope-free action', async () => {
    const { authorize } = setup([grant()]);
    expect(await authorize(agent, JOBS)).toMatchObject({ allow: true, grant: { grantId: 'G1' } });
    expect(await authorize(agent, { scope: null })).toMatchObject({ allow: true });
  });

  it.each([
    ['no grant', undefined],
    ['a revoked one', grant({ status: 'revoked' })],
    ['one unused for over 90 days', grant({ lastUsedOn: '2026-09-03' })],
    ['one without the scope', grant({ scopes: new Set(['profile:read']) })],
    ['a stray item with no status', { lastUsedOn: '2026-12-03' } as unknown as Grant],
  ])('asks for consent with %s, after a consistent read again', async (_, stored) => {
    const { authorize, get } = setup([stored]);
    const decision = await authorize(agent, JOBS);
    expect(decision).toEqual({
      allow: false,
      refusal: {
        code: 'consent_required',
        missingScopes: ['jobs:read'],
        consentUrl: `https://app.example/connect?platform=claude&scopes=jobs%3Aread&acct=${accountHint(USER)}`,
      },
    });
    expect(get).toHaveBeenNthCalledWith(1, USER, 'claude');
    expect(get).toHaveBeenNthCalledWith(2, USER, 'claude', { consistent: true });
  });

  it('never lets an agent use a draft, whatever it was granted; the web app may (#287)', async () => {
    const use = ROUTE_ACTIONS['POST /me/drafts/{documentId}/use'];
    expect(use).toEqual({ person: true });
    const every = grant({
      scopes: new Set(['documents:read', 'drafts:write', 'applications:write', 'jobs:read']),
    });
    const { authorize, get } = setup([every]);
    expect(await authorize(agent, use as GrantAction)).toEqual({
      allow: false,
      refusal: { code: 'web_only' },
    });
    expect(get).not.toHaveBeenCalled();
    const web = { kind: 'person' as const, userId: USER, webScope: true };
    const extension = { ...web, webScope: false };
    expect(await authorize(web, use as GrantAction)).toEqual({ allow: true });
    expect((await authorize(extension, use as GrantAction)).allow).toBe(false);
  });

  it('a grant approved a moment ago works at once (the consistent read finds it)', async () => {
    const { authorize } = setup([undefined, grant()]);
    expect(await authorize(agent, JOBS)).toMatchObject({ allow: true });
  });

  it('refuses person-only actions with web_only, without reading any grant', async () => {
    const { authorize, get } = setup([grant()]);
    expect(await authorize(agent, { person: true })).toEqual({
      allow: false,
      refusal: { code: 'web_only' },
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('caches allows for at most a minute: a revoke stops reads within 60 seconds', async () => {
    // The design's bound: a revoke stops reads within a minute.
    expect(GRANT_CACHE_TTL_MS).toBeLessThanOrEqual(60_000);
    const { authorize, get, later } = setup([grant(), grant({ status: 'revoked' })]);
    expect((await authorize(agent, JOBS)).allow).toBe(true);
    later(GRANT_CACHE_TTL_MS - 1);
    expect((await authorize(agent, JOBS)).allow).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
    later(1);
    expect((await authorize(agent, JOBS)).allow).toBe(false);
  });

  it('fresh: skips the cache and reads the stored grant consistently, once', async () => {
    const { authorize, get } = setup([grant(), grant({ version: 3 })]);
    await authorize(agent, JOBS);
    const decision = await authorize(agent, JOBS, { fresh: true });
    expect(decision).toMatchObject({ allow: true, grant: { version: 3 } });
    expect(get).toHaveBeenLastCalledWith(USER, 'claude', { consistent: true });
    expect(get).toHaveBeenCalledTimes(2);
    // And the fresh grant is what is cached now.
    expect(await authorize(agent, JOBS)).toMatchObject({ grant: { version: 3 } });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('never caches a deny', async () => {
    const { authorize, get } = setup([undefined, undefined, grant()]);
    expect((await authorize(agent, JOBS)).allow).toBe(false);
    expect((await authorize(agent, JOBS)).allow).toBe(true);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('a cached grant without the scope asked for is read again', async () => {
    const narrow = grant({ scopes: new Set(['profile:read']) });
    const { authorize, get } = setup([narrow, grant()]);
    expect((await authorize(agent, { scope: 'profile:read' })).allow).toBe(true);
    expect((await authorize(agent, JOBS)).allow).toBe(true);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('keeps at most `size` grants, the least recently used going first', async () => {
    const reads = [grant(), grant(), grant(), grant()];
    const { authorize, get } = setup(reads, { cache: { size: 2 } });
    const as = (userId: string) => ({ ...agent, userId });
    await authorize(as('a'), JOBS);
    await authorize(as('b'), JOBS);
    await authorize(as('a'), JOBS); // a used again: b is now the oldest
    await authorize(as('c'), JOBS); // b goes
    expect(get).toHaveBeenCalledTimes(3);
    await authorize(as('a'), JOBS);
    expect(get).toHaveBeenCalledTimes(3);
    await authorize(as('b'), JOBS);
    expect(get).toHaveBeenCalledTimes(4);
  });

  it('marks the grant used today once a day; a failed mark never refuses', async () => {
    const onError = vi.fn();
    const { authorize, touch } = setup([grant({ lastUsedOn: '2026-12-01' })], { onError });
    expect((await authorize(agent, JOBS)).allow).toBe(true);
    expect(touch).toHaveBeenCalledWith(USER, 'claude');
    // Cached as used today: no second write.
    await authorize(agent, JOBS);
    expect(touch).toHaveBeenCalledTimes(1);

    const failing = setup([grant({ lastUsedOn: '2026-12-01' })], { onError });
    failing.touch.mockRejectedValueOnce(new Error('throttled'));
    expect((await failing.authorize(agent, JOBS)).allow).toBe(true);
    expect(onError).toHaveBeenCalledWith('touch', expect.any(Error));

    const today = setup([grant()]);
    await today.authorize(agent, JOBS);
    expect(today.touch).not.toHaveBeenCalled();
  });

  it('fails closed when the grant can’t be read: paused on a deny-all, else try later', async () => {
    const denied = Object.assign(new Error('no'), { name: 'AccessDeniedException' });
    expect(await setup([denied]).authorize(agent, JOBS)).toEqual({
      allow: false,
      refusal: { code: 'service_paused' },
    });
    expect(await setup([new Error('timeout')]).authorize(agent, JOBS)).toEqual({
      allow: false,
      refusal: { code: 'grant_check_unavailable', retryAfter: 5 },
    });
    // A failing consistent re-read fails closed too.
    expect((await setup([undefined, new Error('timeout')]).authorize(agent, JOBS)).allow).toBe(
      false,
    );
  });
});

describe('the consent link (#237)', () => {
  it('names the platform, the scopes and a hash of the account, never the user ID', () => {
    const url = new URL(
      consentUrl('https://app.example', 'claude', ['jobs:read', 'search:run'], USER) as string,
    );
    expect(url.pathname).toBe('/connect');
    expect(url.searchParams.get('platform')).toBe('claude');
    expect(url.searchParams.get('scopes')).toBe('jobs:read,search:run');
    expect(url.searchParams.get('acct')).toBe(accountHint(USER));
    expect(url.toString()).not.toContain(USER);
    expect(accountHint(USER)).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(accountHint('user-2')).not.toBe(accountHint(USER));
  });

  it('has no link without a site, and no scopes when none is missing', () => {
    expect(consentUrl(undefined, 'claude', ['jobs:read'], USER)).toBeUndefined();
    expect(
      new URL(consentUrl('https://a.example', 'claude', [], USER) as string).searchParams.has(
        'scopes',
      ),
    ).toBe(false);
  });
});
