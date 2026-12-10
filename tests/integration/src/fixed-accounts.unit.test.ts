import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { fixedTestAccount, INTEGRATION_SLOTS } from '@jobdeputy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkGroups,
  ensureFixedAccount,
  isBusy,
  signInFixed,
  testSlot,
  tokenGroups,
} from './fixed-accounts.js';

const outputs = { UserPoolId: 'us-east-1_pool', TestsClientId: 'client' };

const named = (name: string) => Object.assign(new Error(name), { name });

/** A token with these groups (only the payload matters here; the API verifies real ones). */
function token(groups?: string[]): string {
  const payload = Buffer.from(JSON.stringify(groups ? { 'cognito:groups': groups } : {})).toString(
    'base64url',
  );
  return `header.${payload}.signature`;
}

function cognito(handle: (command: unknown) => unknown = () => ({})) {
  const sent: unknown[] = [];
  const send = vi.fn(async (command: unknown) => {
    sent.push(command);
    return handle(command);
  });
  return { client: { send } as never, sent };
}

/** A sign-in answer for a login the tests made, with any of its ID token's claims changed. */
function existing(email: string, change: Record<string, unknown> = {}) {
  const claims = { email, email_verified: true, ...change };
  const idToken = `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  return { AuthenticationResult: { AccessToken: token([]), IdToken: idToken } };
}

describe("the run's Integration slot (decision 0026, #456)", () => {
  it('is slot 1 without JD_SLOT (Nightly, deploy checks, the load test, personal stacks)', () => {
    expect(testSlot({})).toBe(1);
    expect(testSlot({ JD_SLOT: '' })).toBe(1);
  });

  it('is the slot the Integration lock gave the run', () => {
    expect(testSlot({ JD_SLOT: '1' })).toBe(1);
    expect(testSlot({ JD_SLOT: ` ${INTEGRATION_SLOTS} ` })).toBe(INTEGRATION_SLOTS);
  });

  it("refuses a slot that does not exist, rather than share another run's accounts", () => {
    for (const JD_SLOT of ['0', String(INTEGRATION_SLOTS + 1), 'two', '1.5', '-1']) {
      expect(() => testSlot({ JD_SLOT }), JD_SLOT).toThrow('JD_SLOT must be a slot');
    }
  });

  it("makes, signs in and checks that slot's accounts", async () => {
    const email = fixedTestAccount('main', INTEGRATION_SLOTS);
    vi.stubEnv('JD_SLOT', String(INTEGRATION_SLOTS));
    try {
      const { client, sent } = cognito((c) =>
        c instanceof AdminInitiateAuthCommand ? existing(email) : {},
      );
      await ensureFixedAccount(outputs, 'main', client);
      expect((sent[0] as AdminCreateUserCommand).input).toMatchObject({ Username: email });
      await signInFixed(outputs, 'main', client);
      const set = sent.find((c) => c instanceof AdminSetUserPasswordCommand);
      expect((set as AdminSetUserPasswordCommand).input.Username).toBe(email);
      expect(() => checkGroups('main', token([]))).toThrow(email);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// The cases below expect slot 1's addresses, whatever JD_SLOT the shell running them has.
beforeEach(() => {
  vi.stubEnv('JD_SLOT', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('ensureFixedAccount (#232)', () => {
  it('creates the account confirmed and silently, then puts it in the test-users group', async () => {
    const { client, sent } = cognito();
    await ensureFixedAccount(outputs, 'main', client);
    const create = sent[0] as AdminCreateUserCommand;
    expect(create).toBeInstanceOf(AdminCreateUserCommand);
    expect(create.input).toMatchObject({
      UserPoolId: 'us-east-1_pool',
      Username: 'fixed-main@example.com',
      MessageAction: 'SUPPRESS',
    });
    const groups = sent.slice(1).map((c) => (c as AdminAddUserToGroupCommand).input.GroupName);
    expect(groups).toEqual(['integration-tests']);
  });

  it('keeps an existing account and adds premium only to the premium role', async () => {
    const { client, sent } = cognito((c) => {
      if (c instanceof AdminCreateUserCommand) throw named('UsernameExistsException');
      if (c instanceof AdminInitiateAuthCommand) return existing('fixed-premium@example.com');
      return {};
    });
    await ensureFixedAccount(outputs, 'premium', client);
    const groups = sent
      .filter((c) => c instanceof AdminAddUserToGroupCommand)
      .map((c) => (c as AdminAddUserToGroupCommand).input.GroupName);
    expect(groups).toEqual(['integration-tests', 'premium']);
  });

  it.each([
    ['an unverified email', { email_verified: false }],
    ['a provider identity', { identities: [{ providerName: 'Google' }] }],
    ['a different email', { email: 'someone@example.com' }],
  ])('refuses an existing login it did not make (%s), adding no group', async (problem, change) => {
    const { client, sent } = cognito((c) => {
      if (c instanceof AdminCreateUserCommand) throw named('UsernameExistsException');
      if (c instanceof AdminInitiateAuthCommand) return existing('fixed-main@example.com', change);
      return {};
    });
    await expect(ensureFixedAccount(outputs, 'main', client)).rejects.toThrow(problem);
    expect(sent.some((c) => c instanceof AdminAddUserToGroupCommand)).toBe(false);
  });

  it('fails on any other error', async () => {
    const { client } = cognito(() => {
      throw named('AccessDeniedException');
    });
    await expect(ensureFixedAccount(outputs, 'main', client)).rejects.toThrow(
      'AccessDeniedException',
    );
  });
});

describe('signInFixed (#232)', () => {
  it('sets a new random password and signs in with that same password', async () => {
    const { client, sent } = cognito((c) =>
      c instanceof AdminInitiateAuthCommand
        ? { AuthenticationResult: { AccessToken: 't1', IdToken: 'id' } }
        : {},
    );
    expect(await signInFixed(outputs, 'other', client)).toBe('t1');
    const set = sent[0] as AdminSetUserPasswordCommand;
    const auth = sent[1] as AdminInitiateAuthCommand;
    expect(set.input).toMatchObject({ Username: 'fixed-other@example.com', Permanent: true });
    expect(auth.input.AuthParameters?.PASSWORD).toBe(set.input.Password);
    expect(auth.input.AuthFlow).toBe('ADMIN_USER_PASSWORD_AUTH');
  });

  it('never reuses a password between sign-ins', async () => {
    const { client, sent } = cognito((c) =>
      c instanceof AdminInitiateAuthCommand
        ? { AuthenticationResult: { AccessToken: 't', IdToken: 'id' } }
        : {},
    );
    await signInFixed(outputs, 'main', client);
    await signInFixed(outputs, 'main', client);
    const passwords = sent
      .filter((c) => c instanceof AdminSetUserPasswordCommand)
      .map((c) => (c as AdminSetUserPasswordCommand).input.Password);
    expect(new Set(passwords).size).toBe(2);
  });

  it('sets the password again when another run changed it in between', async () => {
    let auths = 0;
    const { client, sent } = cognito((c) => {
      if (!(c instanceof AdminInitiateAuthCommand)) return {};
      auths += 1;
      if (auths === 1) throw named('NotAuthorizedException');
      return { AuthenticationResult: { AccessToken: 't2', IdToken: 'id' } };
    });
    expect(await signInFixed(outputs, 'main', client)).toBe('t2');
    expect(sent.filter((c) => c instanceof AdminSetUserPasswordCommand)).toHaveLength(2);
  });

  it('gives up after a few tries, and at once on other errors', async () => {
    const always = cognito((c) => {
      if (c instanceof AdminInitiateAuthCommand) throw named('NotAuthorizedException');
      return {};
    });
    await expect(signInFixed(outputs, 'main', always.client, 2)).rejects.toThrow(
      'NotAuthorizedException',
    );
    expect(always.sent.filter((c) => c instanceof AdminInitiateAuthCommand)).toHaveLength(2);

    const other = cognito((c) => {
      if (c instanceof AdminInitiateAuthCommand) throw named('UserNotFoundException');
      return {};
    });
    await expect(signInFixed(outputs, 'main', other.client)).rejects.toThrow(
      'UserNotFoundException',
    );
    expect(other.sent.filter((c) => c instanceof AdminInitiateAuthCommand)).toHaveLength(1);
  });

  it('refuses a stack without the test client', async () => {
    const { client } = cognito();
    await expect(signInFixed({ UserPoolId: 'p' }, 'main', client)).rejects.toThrow('TestsClientId');
  });
});

describe('checkGroups (#232)', () => {
  it('reads the groups from the token', () => {
    expect(tokenGroups(token(['integration-tests', 'premium']))).toEqual([
      'integration-tests',
      'premium',
    ]);
    expect(tokenGroups(token())).toEqual([]);
  });

  it('accepts each role on its plan', () => {
    expect(() => checkGroups('main', token(['integration-tests']))).not.toThrow();
    expect(() => checkGroups('premium', token(['integration-tests', 'premium']))).not.toThrow();
  });

  it('refuses a free role in premium, since tests rely on the free limits', () => {
    for (const role of ['main', 'other', 'spare'] as const) {
      expect(() => checkGroups(role, token(['integration-tests', 'premium']))).toThrow(
        'must not be in the premium group',
      );
    }
  });

  it('refuses a premium role without premium, and any account outside the test-users group', () => {
    expect(() => checkGroups('premium', token(['integration-tests']))).toThrow(
      'must be in the premium group',
    );
    expect(() => checkGroups('main', token([]))).toThrow('is not in the integration-tests group');
  });
});

describe('isBusy (#232: what a wipe waits for)', () => {
  it('waits for a crawl that is queued, fetching, or scoring', () => {
    expect(isBusy({ status: 'queued' })).toBe(true);
    expect(isBusy({ status: 'running' })).toBe(true);
    expect(isBusy({ status: 'succeeded', relevance: { status: 'running' } })).toBe(true);
  });

  it('does not wait for a crawl that is over, or only waiting to retry', () => {
    expect(isBusy({ status: 'succeeded' })).toBe(false);
    expect(isBusy({ status: 'failed' })).toBe(false);
    expect(isBusy({ status: 'succeeded', relevance: { status: 'succeeded' } })).toBe(false);
    expect(isBusy({ status: 'running', lastError: { code: 'http-error' } })).toBe(false);
  });
});
