import { fixedTestAccount, INTEGRATION_SLOTS } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { route, type TestResetDeps } from '../src/test-reset.js';

function event(claims?: Record<string, unknown>, body?: unknown) {
  return {
    routeKey: 'POST /test/reset',
    requestContext: { requestId: 'req-1', ...(claims ? { authorizer: { jwt: { claims } } } : {}) },
    isBase64Encoded: false,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const testCaller = (groups = '[integration-tests]') => ({
  sub: 'user-a',
  username: 'name-a',
  'cognito:groups': groups,
});

function deps(over: Partial<TestResetDeps> = {}) {
  const d = {
    stage: 'dev',
    emailOf: vi.fn(async () => 'fixed-main@example.com' as string | undefined),
    isBeingDeleted: vi.fn(async () => false),
    eraseItems: vi.fn(async () => 7),
    eraseFiles: vi.fn(async () => 2),
    ...over,
  };
  return d as typeof d & TestResetDeps;
}

describe('POST /test/reset', () => {
  it("wipes the fixed test account's own items and files", async () => {
    const d = deps();
    const res = await route(event(testCaller()), d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ items: 7, files: 2 });
    expect(d.emailOf).toHaveBeenCalledWith('name-a');
    expect(d.eraseItems).toHaveBeenCalledWith('user-a');
    expect(d.eraseFiles).toHaveBeenCalledWith('user-a');
  });

  it("wipes only the token's user, whatever the body says", async () => {
    const d = deps();
    await route(event(testCaller(), { userId: 'someone-else' }), d);
    expect(d.eraseItems).toHaveBeenCalledWith('user-a');
    expect(d.eraseItems).not.toHaveBeenCalledWith('someone-else');
  });

  it('accepts the premium account too (groups in any claim form)', async () => {
    const d = deps({ emailOf: vi.fn(async () => 'fixed-premium@example.com') });
    const res = await route(event(testCaller('["integration-tests","premium"]')), d);
    expect(res.statusCode).toBe(200);
  });

  it("accepts another Integration slot's accounts (decision 0026, #456)", async () => {
    const d = deps({ emailOf: vi.fn(async () => fixedTestAccount('other', INTEGRATION_SLOTS)) });
    expect((await route(event(testCaller()), d)).statusCode).toBe(200);
    expect(d.eraseItems).toHaveBeenCalledWith('user-a');
  });

  it('refuses an address outside the slots', async () => {
    const d = deps({ emailOf: vi.fn(async () => 'fixed-main-s9@example.com') });
    expect((await route(event(testCaller()), d)).statusCode).toBe(403);
    expect(d.eraseItems).not.toHaveBeenCalled();
  });

  it('refuses outside dev, before reading anything', async () => {
    const d = deps({ stage: 'prod' });
    expect((await route(event(testCaller()), d)).statusCode).toBe(404);
    expect(d.emailOf).not.toHaveBeenCalled();
    expect(d.eraseItems).not.toHaveBeenCalled();
  });

  it('rejects requests without verified claims', async () => {
    const d = deps();
    expect((await route(event(), d)).statusCode).toBe(401);
    expect(d.eraseItems).not.toHaveBeenCalled();
  });

  it('refuses a real user (not in the test-users group)', async () => {
    for (const groups of [undefined, '[premium]', '[]']) {
      const d = deps();
      const claims = { ...testCaller(), 'cognito:groups': groups };
      const res = await route(event(claims), d);
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body).code).toBe('not-a-test-account');
      expect(d.eraseItems).not.toHaveBeenCalled();
      expect(d.eraseFiles).not.toHaveBeenCalled();
    }
  });

  it('refuses a throwaway test user (in the group, but not a fixed account)', async () => {
    const d = deps({ emailOf: vi.fn(async () => 'it-0f8fad5b-d9cb@example.com') });
    expect((await route(event(testCaller()), d)).statusCode).toBe(403);
    expect(d.eraseItems).not.toHaveBeenCalled();
  });

  it('refuses when the login is gone', async () => {
    const d = deps({ emailOf: vi.fn(async () => undefined) });
    expect((await route(event(testCaller()), d)).statusCode).toBe(403);
    expect(d.eraseItems).not.toHaveBeenCalled();
  });

  it('leaves an account that is being deleted to the deletion worker', async () => {
    const d = deps({ isBeingDeleted: vi.fn(async () => true) });
    expect((await route(event(testCaller()), d)).statusCode).toBe(409);
    expect(d.eraseItems).not.toHaveBeenCalled();
  });

  it('fails the request (no partial success) when erasing fails', async () => {
    const d = deps({
      eraseFiles: vi.fn(async () => {
        throw new Error('Could not delete 1 files');
      }),
    });
    await expect(route(event(testCaller()), d)).rejects.toThrow('Could not delete 1 files');
  });
});
