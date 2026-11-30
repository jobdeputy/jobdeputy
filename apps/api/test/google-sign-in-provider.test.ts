import {
  CreateIdentityProviderCommand,
  type DeleteIdentityProviderCommand,
  UpdateIdentityProviderCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type CustomResourceEvent,
  GOOGLE_ATTRIBUTES,
  GOOGLE_SCOPES,
  handler,
  setClients,
} from '../src/google-sign-in-provider.js';

// #31: the deploy-time custom resource that gives the pool its Google sign-in. The secret comes
// from an SSM SecureString and must reach Cognito only, never a log or the response.

const SECRET = 'test-only-not-a-real-secret';
const props = {
  UserPoolId: 'us-east-1_pool',
  ClientId: 'client-id.apps.example',
  ClientSecretParameter: '/jobdeputy/stack/google-sign-in/client-secret',
  Revision: '3',
};

let sent: object[] = [];
/** What Cognito answers, by command: an error name to throw, or nothing. */
let fails: Partial<Record<string, string[]>> = {};

function error(name: string) {
  return Object.assign(new Error(name), { name });
}

beforeEach(() => {
  sent = [];
  fails = {};
  const cognito = {
    send: async (command: object) => {
      sent.push(command);
      const next = fails[command.constructor.name]?.shift();
      if (next) throw error(next);
      return {};
    },
  };
  const ssm = {
    send: async (command: object) => {
      sent.push(command);
      return { Parameter: { Value: SECRET } };
    },
  };
  setClients({ cognito, ssm } as never);
});

afterEach(() => {
  setClients(undefined);
  vi.useRealTimers();
});

const event = (
  RequestType: CustomResourceEvent['RequestType'],
  extra = {},
): CustomResourceEvent => ({
  RequestType,
  ResourceProperties: { ...props },
  ...extra,
});

describe('Google sign-in custom resource', () => {
  it('reads the SecureString decrypted and creates the provider when the pool has none', async () => {
    fails.UpdateIdentityProviderCommand = ['ResourceNotFoundException'];
    const logs = vi.spyOn(process.stdout, 'write');
    const out = await handler(event('Create'));
    expect(out).toEqual({ PhysicalResourceId: 'us-east-1_pool/Google' });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    // The version that goes with this client ID (a rollback gets the old pair).
    expect((sent[0] as GetParameterCommand).input).toEqual({
      Name: `${props.ClientSecretParameter}:3`,
      WithDecryption: true,
    });
    const create = sent.find((c) => c instanceof CreateIdentityProviderCommand) as
      | CreateIdentityProviderCommand
      | undefined;
    expect(create?.input).toEqual({
      UserPoolId: 'us-east-1_pool',
      ProviderName: 'Google',
      ProviderType: 'Google',
      ProviderDetails: {
        client_id: props.ClientId,
        client_secret: SECRET,
        authorize_scopes: GOOGLE_SCOPES,
      },
      AttributeMapping: { ...GOOGLE_ATTRIBUTES },
    });
    expect(logs.mock.calls.flat().join('')).not.toContain(SECRET);
    logs.mockRestore();
  });

  it('updates the provider that exists (a new secret or client ID)', async () => {
    await handler(event('Update'));
    expect(sent.some((c) => c instanceof UpdateIdentityProviderCommand)).toBe(true);
    expect(sent.some((c) => c instanceof CreateIdentityProviderCommand)).toBe(false);
  });

  it('asks only for the address and whether Google verified it', () => {
    expect(GOOGLE_SCOPES).toBe('openid email');
    expect(Object.keys(GOOGLE_ATTRIBUTES).sort()).toEqual(['email', 'email_verified', 'username']);
  });

  it('tries a busy or throttled pool again, at most 5 times', async () => {
    vi.useFakeTimers();
    fails.UpdateIdentityProviderCommand = [
      'ConcurrentModificationException',
      'TooManyRequestsException',
      'ConcurrentModificationException',
      'TooManyRequestsException',
    ];
    const done = handler(event('Update'));
    await vi.runAllTimersAsync();
    await expect(done).resolves.toEqual({ PhysicalResourceId: 'us-east-1_pool/Google' });
    fails.UpdateIdentityProviderCommand = Array(5).fill('ConcurrentModificationException');
    const failed = handler(event('Update'));
    const caught = expect(failed).rejects.toThrow('ConcurrentModificationException');
    await vi.runAllTimersAsync();
    await caught;
  });

  it('fails a deploy whose secret or client ID is empty', async () => {
    setClients({
      cognito: { send: async () => ({}) },
      ssm: { send: async () => ({ Parameter: { Value: '' } }) },
    } as never);
    await expect(handler(event('Create'))).rejects.toThrow('empty');
  });

  it("deletes the provider from the pool its ID names, and doesn't mind one already gone", async () => {
    await handler(event('Delete', { PhysicalResourceId: 'us-east-1_old/Google' }));
    expect((sent[0] as DeleteIdentityProviderCommand).input).toEqual({
      UserPoolId: 'us-east-1_old',
      ProviderName: 'Google',
    });
    fails.DeleteIdentityProviderCommand = ['ResourceNotFoundException'];
    await expect(
      handler(event('Delete', { PhysicalResourceId: 'us-east-1_old/Google' })),
    ).resolves.toEqual({ PhysicalResourceId: 'us-east-1_old/Google' });
    expect(sent.some((c) => c instanceof GetParameterCommand)).toBe(false);
  });
});
