import { beforeAll, describe, expect, it } from 'vitest';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { callApi, stackOutputs } from './stack.js';

/**
 * Deployed wiring of #324: the admin invite routes exist behind the Cognito authorizer and refuse
 * an account outside the `admin` group (the test accounts never join it). What an admin may do is
 * unit-tested (apps/api/test/admin-invites.test.ts); no test sends an invite email.
 */
let api: string;
let user: FixedAccount;

beforeAll(async () => {
  api = (await stackOutputs()).ApiUrl ?? '';
  user = account('main');
}, 120_000);

describe('admin invites (deployed)', () => {
  it('refuses a signed-in account that isn’t an admin, and anyone signed out', async () => {
    for (const [method, path, body] of [
      ['GET', 'admin/invites', undefined],
      ['POST', 'admin/invites', { email: 'someone@gmail.com' }],
      ['DELETE', 'admin/invites?email=someone%40gmail.com', undefined],
    ] as const) {
      const refused = await callApi(api, method, path, user.accessToken, body);
      expect(refused.status, `${method} ${path}`).toBe(403);
      expect((refused.body as { code?: string }).code).toBe('not-admin');
      const signedOut = await callApi(api, method, path, undefined, body);
      expect(signedOut.status, `${method} ${path} signed out`).toBe(401);
    }
  });
});
