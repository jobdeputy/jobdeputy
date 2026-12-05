import {
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  AdminLinkProviderForUserCommand,
  ListUsersCommand,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import type { GetParameterCommand } from '@aws-sdk/client-ssm';
import { isReservedEmailDomain } from '@jobdeputy/shared';
import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AMBIGUOUS_MESSAGE,
  handler,
  INVITE_ONLY_MESSAGE,
  LINKED_MESSAGE,
  NEEDS_PASSWORD_MESSAGE,
  setCognito,
  setSsm,
  UNVERIFIED_MESSAGE,
  USE_PROVIDER_MESSAGE,
} from '../src/pre-signup.js';

const event = (email: string, triggerSource: string) =>
  ({
    triggerSource,
    request: { userAttributes: { email } },
    response: {},
  }) as unknown as PreSignUpTriggerEvent;

/** The pool's users the fake ListUsers answers with, and every command sent. */
let users: UserType[] = [];
let sent: object[] = [];

beforeEach(() => {
  users = [];
  sent = [];
  setCognito({
    send: (async (command: object) => {
      sent.push(command);
      return command instanceof ListUsersCommand ? { Users: users } : {};
    }) as never,
  });
});

afterEach(() => {
  delete process.env.ALLOW_TEST_USERS;
  delete process.env.GOOGLE_SIGN_IN;
  delete process.env.INVITE_ONLY;
  delete process.env.SIGN_UP_INVITES_PARAMETER;
  setCognito(undefined);
  setSsm(undefined);
});

describe('pre-sign-up trigger', () => {
  it('lets real addresses sign up', async () => {
    for (const email of [
      'ada@gmail.com',
      'ada@company.co.uk',
      'ada@example.co',
      'ada@notexample.com',
    ]) {
      await expect(handler(event(email, 'PreSignUp_SignUp'))).resolves.toBeDefined();
    }
  });

  it.each([
    'it-123@example.com',
    'x@EXAMPLE.org',
    'x@mail.example.net',
    'x@foo.test',
    'x@a.invalid',
    'x@localhost',
  ])('refuses self sign-up with %s, in every stage', async (email) => {
    process.env.ALLOW_TEST_USERS = 'true';
    await expect(handler(event(email, 'PreSignUp_SignUp'))).rejects.toThrow('not allowed');
    await expect(handler(event(email, 'PreSignUp_ExternalProvider'))).rejects.toThrow(
      'not allowed',
    );
  });

  it('allows admin-created test users only where test users are allowed (dev)', async () => {
    await expect(handler(event('it-1@example.com', 'PreSignUp_AdminCreateUser'))).rejects.toThrow(
      'not allowed',
    );
    process.env.ALLOW_TEST_USERS = 'true';
    await expect(
      handler(event('it-1@example.com', 'PreSignUp_AdminCreateUser')),
    ).resolves.toBeDefined();
  });

  it('matches only reserved domains, not look-alikes', () => {
    expect(isReservedEmailDomain('a@example.com')).toBe(true);
    expect(isReservedEmailDomain('a@examples.com')).toBe(false);
    expect(isReservedEmailDomain('a@example.com.evil.org')).toBe(false);
    expect(isReservedEmailDomain('a@testing.io')).toBe(false);
  });
});

// #31: Google sign-in joins the account with the same verified address.
const google = (attributes: Record<string, string>, userName = 'google_1234567890') =>
  ({
    triggerSource: 'PreSignUp_ExternalProvider',
    userPoolId: 'us-east-1_pool',
    userName,
    request: { userAttributes: attributes },
    response: {},
  }) as unknown as PreSignUpTriggerEvent;

const local = (status: string, verified = 'true'): UserType => ({
  Username: 'local-user-id',
  UserStatus: status as UserType['UserStatus'],
  Attributes: [{ Name: 'email_verified', Value: verified }],
});

describe('pre-sign-up trigger, Google (#31)', () => {
  const verified = { email: 'ada@gmail.com', email_verified: 'true' };

  it('admits a new Google user whose address Google verified', async () => {
    await expect(handler(google(verified))).resolves.toBeDefined();
    expect(sent).toHaveLength(1);
    expect((sent[0] as ListUsersCommand).input).toEqual({
      UserPoolId: 'us-east-1_pool',
      Filter: 'email = "ada@gmail.com"',
    });
  });

  it('refuses an address Google did not verify, and never looks it up', async () => {
    for (const attributes of [
      { email: 'ada@gmail.com' },
      { ...verified, email_verified: 'false' },
    ]) {
      await expect(handler(google(attributes))).rejects.toThrow(UNVERIFIED_MESSAGE);
    }
    await expect(handler(google({ ...verified, email: 'a"b@gmail.com' }))).rejects.toThrow(
      UNVERIFIED_MESSAGE,
    );
    expect(sent).toHaveLength(0);
  });

  it('refuses a provider the pool does not know', async () => {
    for (const name of ['facebook_123', 'google_', '_123', 'nounderscore']) {
      await expect(handler(google(verified, name))).rejects.toThrow(UNVERIFIED_MESSAGE);
    }
  });

  it('links Google to the confirmed account with the same verified address, then asks again', async () => {
    users = [local('CONFIRMED')];
    await expect(handler(google(verified, 'google_1234567890'))).rejects.toThrow(LINKED_MESSAGE);
    const link = sent.find((c) => c instanceof AdminLinkProviderForUserCommand) as
      | AdminLinkProviderForUserCommand
      | undefined;
    expect(link?.input).toEqual({
      UserPoolId: 'us-east-1_pool',
      DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: 'local-user-id' },
      SourceUser: {
        ProviderName: 'Google',
        ProviderAttributeName: 'Cognito_Subject',
        ProviderAttributeValue: '1234567890',
      },
    });
  });

  it('never links to an account that is unverified, not ready, or one of several', async () => {
    for (const account of [
      local('CONFIRMED', 'false'),
      local('FORCE_CHANGE_PASSWORD'),
      local('RESET_REQUIRED'),
    ]) {
      users = [account];
      await expect(handler(google(verified))).rejects.toThrow(NEEDS_PASSWORD_MESSAGE);
    }
    users = [local('CONFIRMED'), { ...local('CONFIRMED'), Username: 'other' }];
    await expect(handler(google(verified))).rejects.toThrow(AMBIGUOUS_MESSAGE);
    expect(sent.some((c) => c instanceof AdminLinkProviderForUserCommand)).toBe(false);
  });

  it("lets an address's owner in, in place of a sign-up that never got its code", async () => {
    users = [{ ...local('UNCONFIRMED', 'false'), Username: 'pending-id' }];
    await expect(handler(google(verified))).resolves.toBeDefined();
    const removed = sent.filter(
      (c) => c instanceof AdminDeleteUserCommand,
    ) as AdminDeleteUserCommand[];
    expect(removed.map((c) => c.input)).toEqual([
      { UserPoolId: 'us-east-1_pool', Username: 'pending-id' },
    ]);
    sent = [];
    users = [local('UNCONFIRMED', 'false'), local('CONFIRMED')];
    await expect(handler(google(verified))).rejects.toThrow(LINKED_MESSAGE);
    expect(sent.some((c) => c instanceof AdminDeleteUserCommand)).toBe(false);
  });

  it('says linked when a retried run finds the identity already joined', async () => {
    users = [local('CONFIRMED')];
    setCognito({
      send: (async (command: object) => {
        if (command instanceof ListUsersCommand) return { Users: users };
        if (command instanceof AdminGetUserCommand) {
          const identities = [{ providerName: 'Google', userId: '1234567890' }];
          return { UserAttributes: [{ Name: 'identities', Value: JSON.stringify(identities) }] };
        }
        throw Object.assign(new Error('x'), { name: 'InvalidParameterException' });
      }) as never,
    });
    await expect(handler(google(verified))).rejects.toThrow(LINKED_MESSAGE);
  });

  it('says to use the password when joining fails, and logs only why', async () => {
    users = [local('CONFIRMED')];
    setCognito({
      send: (async (command: object) => {
        if (command instanceof ListUsersCommand) return { Users: users };
        throw Object.assign(new Error('x'), { name: 'InvalidParameterException' });
      }) as never,
    });
    await expect(handler(google(verified))).rejects.toThrow(NEEDS_PASSWORD_MESSAGE);
  });

  it("ignores another provider's user with the address: it is not a password account", async () => {
    users = [{ ...local('EXTERNAL_PROVIDER'), Username: 'google_999' }];
    await expect(handler(google(verified))).resolves.toBeDefined();
    expect(sent.some((c) => c instanceof AdminLinkProviderForUserCommand)).toBe(false);
  });

  it('refuses a password sign-up for an address that signs in with Google', async () => {
    process.env.GOOGLE_SIGN_IN = 'on';
    users = [{ ...local('EXTERNAL_PROVIDER'), Username: 'google_999' }];
    await expect(handler(event('ada@gmail.com', 'PreSignUp_SignUp'))).rejects.toThrow(
      USE_PROVIDER_MESSAGE,
    );
    users = [local('CONFIRMED')];
    await expect(handler(event('ada@gmail.com', 'PreSignUp_SignUp'))).resolves.toBeDefined();
  });

  it('never looks up a password sign-up where the pool has no Google, and admits one when the lookup fails', async () => {
    users = [{ ...local('EXTERNAL_PROVIDER'), Username: 'google_999' }];
    await expect(handler(event('ada@gmail.com', 'PreSignUp_SignUp'))).resolves.toBeDefined();
    expect(sent).toHaveLength(0);
    process.env.GOOGLE_SIGN_IN = 'on';
    setCognito({
      send: (async () => {
        throw Object.assign(new Error('x'), { name: 'TooManyRequestsException' });
      }) as never,
    });
    await expect(handler(event('ada@gmail.com', 'PreSignUp_SignUp'))).resolves.toBeDefined();
  });
});

// #321: prod's closed private beta: only invited addresses create an account.
describe('invite-only sign-up', () => {
  const PARAMETER = '/jobdeputy/jobdeputy-prod-iad/sign-up-invites';
  let reads: GetParameterCommand[] = [];

  /** The invite list SSM answers with (`undefined`: the parameter is missing). */
  const invites = (value: string | undefined | Error) => {
    reads = [];
    setSsm({
      send: (async (command: GetParameterCommand) => {
        reads.push(command);
        if (value instanceof Error) throw value;
        if (value === undefined) {
          throw Object.assign(new Error('missing'), { name: 'ParameterNotFound' });
        }
        return { Parameter: { Value: value } };
      }) as never,
    });
  };

  beforeEach(() => {
    process.env.INVITE_ONLY = 'on';
    process.env.SIGN_UP_INVITES_PARAMETER = PARAMETER;
  });

  it('lets an invited address sign up, in any case and with spaces in the list', async () => {
    invites(' Ada@Gmail.com , grace@company.co.uk,');
    await expect(handler(event('ada@gmail.com', 'PreSignUp_SignUp'))).resolves.toBeDefined();
    await expect(handler(event('GRACE@company.co.uk', 'PreSignUp_SignUp'))).resolves.toBeDefined();
    expect(reads[0]?.input).toEqual({ Name: PARAMETER, WithDecryption: true });
  });

  it('refuses an address that is not invited, by password and by Google', async () => {
    invites('ada@gmail.com');
    await expect(handler(event('eve@gmail.com', 'PreSignUp_SignUp'))).rejects.toThrow(
      INVITE_ONLY_MESSAGE,
    );
    const viaGoogle = {
      ...event('eve@gmail.com', 'PreSignUp_ExternalProvider'),
      userName: 'google_1',
      request: { userAttributes: { email: 'eve@gmail.com', email_verified: 'true' } },
    } as unknown as PreSignUpTriggerEvent;
    await expect(handler(viaGoogle)).rejects.toThrow(INVITE_ONLY_MESSAGE);
    // Refused before any account is looked up or linked.
    expect(sent).toEqual([]);
  });

  it('never matches a part of an address', async () => {
    invites('ada@gmail.com');
    await expect(handler(event('da@gmail.com', 'PreSignUp_SignUp'))).rejects.toThrow(
      INVITE_ONLY_MESSAGE,
    );
    await expect(handler(event('ada@gmail.co', 'PreSignUp_SignUp'))).rejects.toThrow(
      INVITE_ONLY_MESSAGE,
    );
  });

  it('fails closed: a missing, empty or unreadable list lets no one in', async () => {
    for (const value of [undefined, '', ' , ', new Error('throttled')]) {
      invites(value);
      await expect(handler(event('ada@gmail.com', 'PreSignUp_SignUp'))).rejects.toThrow(
        INVITE_ONLY_MESSAGE,
      );
    }
    delete process.env.SIGN_UP_INVITES_PARAMETER;
    invites('ada@gmail.com');
    await expect(handler(event('ada@gmail.com', 'PreSignUp_SignUp'))).rejects.toThrow(
      INVITE_ONLY_MESSAGE,
    );
  });

  it('lets an invited Google sign-in go on to join its account', async () => {
    invites('ada@gmail.com');
    process.env.GOOGLE_SIGN_IN = 'on';
    users = [
      {
        Username: 'ada-local',
        UserStatus: 'CONFIRMED',
        Attributes: [{ Name: 'email_verified', Value: 'true' }],
      },
    ];
    const viaGoogle = {
      ...event('ada@gmail.com', 'PreSignUp_ExternalProvider'),
      userPoolId: 'us-east-1_pool',
      userName: 'google_1',
      request: { userAttributes: { email: 'ada@gmail.com', email_verified: 'true' } },
    } as unknown as PreSignUpTriggerEvent;
    await expect(handler(viaGoogle)).rejects.toThrow(LINKED_MESSAGE);
    expect(sent.some((command) => command instanceof AdminLinkProviderForUserCommand)).toBe(true);
  });

  it('still refuses reserved domains first, admin-created too, in prod', async () => {
    invites('it-1@example.com');
    await expect(handler(event('it-1@example.com', 'PreSignUp_SignUp'))).rejects.toThrow(
      'not allowed',
    );
    await expect(handler(event('it-1@example.com', 'PreSignUp_AdminCreateUser'))).rejects.toThrow(
      'not allowed',
    );
    expect(reads).toEqual([]);
  });

  it("doesn't gate admin-created users (the monitor, #250)", async () => {
    invites('ada@gmail.com');
    await expect(
      handler(event('monitor@jobdeputy.com', 'PreSignUp_AdminCreateUser')),
    ).resolves.toBeDefined();
    expect(reads).toEqual([]);
  });

  it('is off unless INVITE_ONLY is on (dev and test pools)', async () => {
    process.env.INVITE_ONLY = 'off';
    invites('ada@gmail.com');
    await expect(handler(event('eve@gmail.com', 'PreSignUp_SignUp'))).resolves.toBeDefined();
    expect(reads).toEqual([]);
  });
});
