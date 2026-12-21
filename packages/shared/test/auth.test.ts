import { describe, expect, it } from 'vitest';
import { WEB_SCOPE } from '../src/extension.js';
import {
  callerFromEvent,
  FIXED_TEST_ACCOUNTS,
  fixedTestAccount,
  groupsFromClaim,
  INTEGRATION_LANES,
  INTEGRATION_SLOTS,
  isFixedTestAccount,
  MONITOR_GROUP,
  MONITOR_ROUTES,
  monitorAllows,
  PREMIUM_GROUP,
  scopesFromClaim,
} from '../src/index.js';

const withClaims = (claims?: Record<string, unknown>) => ({
  requestContext: { authorizer: { jwt: { ...(claims ? { claims } : {}) } } },
});

describe('callerFromEvent', () => {
  it('reads the user from verified access-token claims', () => {
    expect(callerFromEvent(withClaims({ sub: 'u-1', username: 'name-1' }))).toStrictEqual({
      userId: 'u-1',
      username: 'name-1',
      tier: 'free',
      webScope: false,
    });
  });

  it('reads auth_time (sent as a string by HTTP API) and ignores bad values', () => {
    expect(
      callerFromEvent(withClaims({ sub: 'u', username: 'n', auth_time: '1790000000' }))?.authTime,
    ).toBe(1790000000);
    expect(
      callerFromEvent(withClaims({ sub: 'u', username: 'n', auth_time: 'x' })),
    ).not.toHaveProperty('authTime');
    expect(callerFromEvent(withClaims({ sub: 'u', username: 'n' }))).not.toHaveProperty('authTime');
  });

  it('accepts the ID-token username claim', () => {
    expect(callerFromEvent(withClaims({ sub: 'u-1', 'cognito:username': 'n' }))?.username).toBe(
      'n',
    );
  });

  it.each([
    ['no authorizer', { requestContext: {} }],
    ['no claims', withClaims()],
    ['empty sub', withClaims({ sub: '', username: 'x' })],
    ['non-string sub', withClaims({ sub: 1, username: 'x' })],
    ['no username', withClaims({ sub: 'u-1' })],
  ])('returns undefined with %s', (_, event) => {
    expect(callerFromEvent(event)).toBeUndefined();
  });
});

describe('the tier (#74)', () => {
  const tierOf = (groups: unknown) =>
    callerFromEvent(withClaims({ sub: 'u', username: 'n', 'cognito:groups': groups }))?.tier;

  it.each([
    ['HTTP API’s one string', '[premium]', 'premium'],
    ['several groups in one string', '[integration-tests premium]', 'premium'],
    ['an array (a REST API)', ['integration-tests', 'premium'], 'premium'],
    ['no groups claim', undefined, 'free'],
    ['other groups only', '[integration-tests]', 'free'],
    ['a name that only contains premium', '[premium-trial not-premium]', 'free'],
    ['an empty list', '[]', 'free'],
    ['not a string or array', 7, 'free'],
  ])('reads %s', (_, groups, tier) => {
    expect(tierOf(groups)).toBe(tier);
  });

  it('reads each group of a claim', () => {
    expect(groupsFromClaim('[a b  c]')).toEqual(['a', 'b', 'c']);
    expect(groupsFromClaim(['a', 1, 'b'])).toEqual(['a', 'b']);
    expect(groupsFromClaim('["premium","integration-tests"]')).toEqual([
      'premium',
      'integration-tests',
    ]);
    expect(groupsFromClaim('')).toEqual([]);
  });
});

describe('the web scope (#54 PR D, decision 0020)', () => {
  const webScopeOf = (scope: unknown) =>
    callerFromEvent(withClaims({ sub: 'u', username: 'n', scope }))?.webScope;

  it.each([
    ['a direct sign-in (the tests)', WEB_SCOPE, true],
    ["the web app's managed login", `openid email ${WEB_SCOPE}`, true],
    ["the extension's managed login", 'openid email', false],
    ['no scope claim', undefined, false],
    ['a scope that only contains it', `${WEB_SCOPE}.extra x${WEB_SCOPE}`, false],
    ['not a string', [WEB_SCOPE], false],
  ])('reads %s', (_, scope, webScope) => {
    expect(webScopeOf(scope)).toBe(webScope);
  });

  it('splits on spaces only, dropping empty parts', () => {
    expect(scopesFromClaim(' openid  email ')).toEqual(['openid', 'email']);
    expect(scopesFromClaim(7)).toEqual([]);
  });
});

describe('signUpRefusal (#31)', () => {
  it("finds our refusal inside Cognito's error_description, and nothing else", async () => {
    const { SIGN_UP_REFUSALS, signUpRefusal } = await import('../src/auth.js');
    for (const [key, text] of Object.entries(SIGN_UP_REFUSALS)) {
      expect(signUpRefusal(`PreSignUp failed with error ${text}.`)).toBe(key);
    }
    expect(signUpRefusal('PreSignUp failed with error Something else.')).toBeUndefined();
    expect(signUpRefusal(null)).toBeUndefined();
    expect(signUpRefusal('')).toBeUndefined();
  });

  it('keeps every refusal to characters no redirect escapes', async () => {
    const { SIGN_UP_REFUSALS } = await import('../src/auth.js');
    for (const text of Object.values(SIGN_UP_REFUSALS)) expect(text).toMatch(/^[A-Za-z0-9 .,-]+$/);
  });
});

describe('the monitor account (#250, decision 0029)', () => {
  const MONITOR_CLIENT = 'monitor-client';
  const monitorClaims = {
    sub: 'm-1',
    username: 'm-1',
    client_id: MONITOR_CLIENT,
    'cognito:groups': `[${MONITOR_GROUP}]`,
  };
  const event = (routeKey: string, claims: Record<string, unknown>) => ({
    routeKey,
    ...withClaims(claims),
  });

  it.each(MONITOR_ROUTES)('lets the monitor read its own data: %s', (route) => {
    expect(callerFromEvent(event(route, monitorClaims), MONITOR_CLIENT)?.userId).toBe('m-1');
  });

  it.each([
    'DELETE /me',
    'PUT /me/profile',
    'POST /me/crawls',
    'GET /me/documents',
    'GET /me/audit',
    'POST /mcp',
  ])('refuses the monitor anywhere else: %s', (route) => {
    expect(callerFromEvent(event(route, monitorClaims), MONITOR_CLIENT)).toBeUndefined();
  });

  it('refuses the monitor with no route at all', () => {
    expect(callerFromEvent(withClaims(monitorClaims), MONITOR_CLIENT)).toBeUndefined();
  });

  it("refuses the monitor's client for any other account, even on the monitor's routes", () => {
    const someone = { sub: 'u-1', username: 'u-1', client_id: MONITOR_CLIENT };
    for (const route of MONITOR_ROUTES) {
      expect(callerFromEvent(event(route, someone), MONITOR_CLIENT)).toBeUndefined();
    }
    // A premium member or a test user is no monitor either.
    const premium = { ...someone, 'cognito:groups': `[${PREMIUM_GROUP} integration-tests]` };
    expect(callerFromEvent(event('GET /me', premium), MONITOR_CLIENT)).toBeUndefined();
  });

  it('refuses the monitor through any other client (the web app, an assistant)', () => {
    const web = { ...monitorClaims, client_id: 'web-client' };
    expect(callerFromEvent(event('GET /me', web), MONITOR_CLIENT)).toBeUndefined();
    const noClient = { sub: 'm-1', username: 'm-1', 'cognito:groups': MONITOR_GROUP };
    expect(callerFromEvent(event('GET /me', noClient), MONITOR_CLIENT)).toBeUndefined();
  });

  it('refuses the monitor group where the stack has no monitor client', () => {
    for (const none of [undefined, '']) {
      expect(callerFromEvent(event('GET /me', monitorClaims), none)).toBeUndefined();
    }
  });

  it('leaves everyone else as they were', () => {
    const person = { sub: 'u-1', username: 'u-1', client_id: 'web-client' };
    expect(callerFromEvent(event('DELETE /me', person), MONITOR_CLIENT)?.userId).toBe('u-1');
    expect(callerFromEvent(event('PUT /me/profile', person), undefined)?.userId).toBe('u-1');
    expect(monitorAllows(person, undefined, MONITOR_CLIENT)).toBe(true);
  });

  it('reads the monitor client from MONITOR_CLIENT_ID by default', () => {
    const before = process.env.MONITOR_CLIENT_ID;
    process.env.MONITOR_CLIENT_ID = MONITOR_CLIENT;
    try {
      expect(callerFromEvent(event('GET /me', monitorClaims))?.userId).toBe('m-1');
      expect(callerFromEvent(event('PUT /me/profile', monitorClaims))).toBeUndefined();
    } finally {
      if (before === undefined) delete process.env.MONITOR_CLIENT_ID;
      else process.env.MONITOR_CLIENT_ID = before;
    }
  });

  it('only reads: every route on the list is a GET', () => {
    for (const route of MONITOR_ROUTES) expect(route).toMatch(/^GET \//);
  });
});

describe('the fixed test accounts per Integration slot (decision 0026, #456)', () => {
  it("keeps slot 1's addresses as they were, so Nightly and personal stacks are unchanged", () => {
    expect(fixedTestAccount('main')).toBe('fixed-main@example.com');
    expect(fixedTestAccount('premium', 1)).toBe(FIXED_TEST_ACCOUNTS.premium);
  });

  it('gives every other slot its own four accounts (fixed-main-s2@…)', () => {
    const slots = Array.from({ length: INTEGRATION_SLOTS }, (_, i) => i + 1);
    for (const slot of slots.slice(1)) {
      expect(fixedTestAccount('main', slot)).toBe(`fixed-main-s${slot}@example.com`);
      expect(fixedTestAccount('premium', slot)).toBe(`fixed-premium-s${slot}@example.com`);
    }
    const roles = Object.keys(FIXED_TEST_ACCOUNTS) as (keyof typeof FIXED_TEST_ACCOUNTS)[];
    const all = slots.flatMap((slot) => roles.map((role) => fixedTestAccount(role, slot)));
    expect(new Set(all).size).toBe(4 * INTEGRATION_SLOTS);
  });

  it("keeps lane 1's addresses as each slot's were, and gives every other lane its own four (#622)", () => {
    expect(fixedTestAccount('main', 1, 1)).toBe('fixed-main@example.com');
    expect(fixedTestAccount('main', 2, 1)).toBe('fixed-main-s2@example.com');
    expect(fixedTestAccount('main', 1, 3)).toBe('fixed-main-l3@example.com');
    expect(fixedTestAccount('premium', 2, 3)).toBe('fixed-premium-s2-l3@example.com');
    const roles = Object.keys(FIXED_TEST_ACCOUNTS) as (keyof typeof FIXED_TEST_ACCOUNTS)[];
    const all: string[] = [];
    for (let slot = 1; slot <= INTEGRATION_SLOTS; slot += 1) {
      for (let lane = 1; lane <= INTEGRATION_LANES; lane += 1) {
        for (const role of roles) all.push(fixedTestAccount(role, slot, lane));
      }
    }
    // No two files running at once, in one run or in two, ever share an account.
    expect(new Set(all).size).toBe(4 * INTEGRATION_SLOTS * INTEGRATION_LANES);
    for (const email of all) expect(isFixedTestAccount(email), email).toBe(true);
  });

  it('refuses a lane that does not exist', () => {
    for (const lane of [0, INTEGRATION_LANES + 1, 1.5, Number.NaN]) {
      expect(() => fixedTestAccount('main', 1, lane)).toThrow('No Integration lane');
    }
    expect(isFixedTestAccount(`fixed-main-l${INTEGRATION_LANES + 1}@example.com`)).toBe(false);
    expect(isFixedTestAccount('fixed-main-l1@example.com')).toBe(false);
    expect(isFixedTestAccount('fixed-main-l2-s2@example.com')).toBe(false);
  });

  it('refuses a slot that does not exist', () => {
    for (const slot of [0, INTEGRATION_SLOTS + 1, 1.5, Number.NaN]) {
      expect(() => fixedTestAccount('main', slot)).toThrow('No Integration slot');
    }
  });

  it("accepts every slot's accounts, in any case and with spaces", () => {
    expect(isFixedTestAccount('fixed-main@example.com')).toBe(true);
    for (let slot = 1; slot <= INTEGRATION_SLOTS; slot += 1) {
      expect(isFixedTestAccount(` ${fixedTestAccount('spare', slot).toUpperCase()} `)).toBe(true);
      expect(isFixedTestAccount(fixedTestAccount('premium', slot))).toBe(true);
    }
  });

  it('refuses addresses outside the slots', () => {
    for (const email of [
      `fixed-main-s${INTEGRATION_SLOTS + 1}@example.com`,
      'fixed-main-s1@example.com',
      'fixed-main-s2@example.org',
      'fixed-boss-s2@example.com',
      'it-00000000-0000-0000-0000-000000000000@example.com',
      'someone@gmail.com',
    ]) {
      expect(isFixedTestAccount(email), email).toBe(false);
    }
  });
});
