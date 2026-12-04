import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminListGroupsForUserCommand,
  AdminSetUserPasswordCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  DeleteParameterCommand,
  GetParameterCommand,
  PutParameterCommand,
} from '@aws-sdk/client-ssm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handler,
  type MonitorAccountEvent,
  newPassword,
  setClients,
} from '../src/monitor-account-provider.js';

// #250 (decision 0029): the deploy-time custom resource that makes the monitor account and keeps
// its password in an SSM SecureString. The password must reach Cognito and SSM only.

const props = {
  UserPoolId: 'us-east-1_pool',
  Email: 'monitor@jobdeputy.com',
  PasswordParameter: '/jobdeputy/jobdeputy-dev-iad/monitor/us-east-1_pool/password',
  Revision: '1',
};

let sent: object[] = [];
/** What each command does, by its name: throw this error name, or answer this. */
let answers: Partial<Record<string, { throws?: string; returns?: unknown }>> = {};

function error(name: string) {
  return Object.assign(new Error(name), { name });
}

beforeEach(() => {
  sent = [];
  answers = {};
  const fake = {
    send: async (command: object) => {
      sent.push(command);
      const answer = answers[command.constructor.name];
      if (answer?.throws) throw error(answer.throws);
      return answer?.returns ?? {};
    },
  };
  setClients({ cognito: fake, ssm: fake } as never);
});

afterEach(() => {
  setClients(undefined);
  vi.restoreAllMocks();
});

const event = (
  RequestType: MonitorAccountEvent['RequestType'],
  extra: Partial<MonitorAccountEvent> = {},
): MonitorAccountEvent => ({ RequestType, ResourceProperties: props, ...extra });

const ofType = <C extends abstract new (...args: never[]) => object>(type: C) =>
  sent.filter((c): c is InstanceType<C> => c instanceof type);

describe('the monitor account (#250)', () => {
  it('makes the login, verified and without an email, in the monitor group, with a password kept in SSM', async () => {
    const res = await handler(event('Create'));
    expect(res).toEqual({ PhysicalResourceId: 'us-east-1_pool/monitor' });
    expect(ofType(AdminCreateUserCommand)[0]?.input).toEqual({
      UserPoolId: props.UserPoolId,
      Username: props.Email,
      MessageAction: 'SUPPRESS',
      UserAttributes: [
        { Name: 'email', Value: props.Email },
        { Name: 'email_verified', Value: 'true' },
      ],
    });
    expect(ofType(AdminAddUserToGroupCommand)[0]?.input.GroupName).toBe('monitor');
    const set = ofType(AdminSetUserPasswordCommand)[0]?.input;
    const put = ofType(PutParameterCommand)[0]?.input;
    expect(set?.Permanent).toBe(true);
    expect(set?.Password).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(put).toMatchObject({
      Name: props.PasswordParameter,
      Type: 'SecureString',
      Tier: 'Standard',
      Overwrite: true,
    });
    // The same password in both, and never a customer-managed key (no KeyId: the AWS managed one).
    expect(put?.Value).toBe(set?.Password);
    expect(put).not.toHaveProperty('KeyId');
    // Cognito before SSM: a failed write leaves no parameter, so the next run starts again.
    expect(sent.indexOf(ofType(AdminSetUserPasswordCommand)[0] as object)).toBeLessThan(
      sent.indexOf(ofType(PutParameterCommand)[0] as object),
    );
  });

  it('never logs or returns the password', async () => {
    const lines: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      });
    }
    // The logger writes to the streams itself.
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
        lines.push(String(chunk));
        return true;
      });
    }
    const res = await handler(event('Create'));
    vi.restoreAllMocks();
    const password = ofType(AdminSetUserPasswordCommand)[0]?.input.Password as string;
    expect(lines.join('\n')).toContain('Set the monitor password');
    expect(JSON.stringify(res)).not.toContain(password);
    for (const line of lines) expect(line).not.toContain(password);
  });

  it('leaves an account in place as it is: same password, no new group', async () => {
    answers = {
      AdminCreateUserCommand: { throws: 'UsernameExistsException' },
      AdminListGroupsForUserCommand: { returns: { Groups: [{ GroupName: 'monitor' }] } },
    };
    await handler(event('Update', { OldResourceProperties: props }));
    expect(ofType(GetParameterCommand)[0]?.input).toEqual({
      Name: props.PasswordParameter,
      WithDecryption: false,
    });
    expect(ofType(AdminSetUserPasswordCommand)).toEqual([]);
    expect(ofType(PutParameterCommand)).toEqual([]);
    expect(ofType(AdminAddUserToGroupCommand)).toEqual([]);
  });

  it('makes a fresh password when the parameter is missing, or the revision changes', async () => {
    answers = {
      AdminCreateUserCommand: { throws: 'UsernameExistsException' },
      AdminListGroupsForUserCommand: { returns: { Groups: [{ GroupName: 'monitor' }] } },
      GetParameterCommand: { throws: 'ParameterNotFound' },
    };
    await handler(event('Update', { OldResourceProperties: props }));
    expect(ofType(PutParameterCommand)).toHaveLength(1);

    sent = [];
    answers.GetParameterCommand = {};
    await handler(event('Update', { OldResourceProperties: { ...props, Revision: '0' } }));
    expect(ofType(AdminSetUserPasswordCommand)).toHaveLength(1);
    expect(ofType(PutParameterCommand)).toHaveLength(1);
  });

  it('makes each password anew', () => {
    expect(newPassword()).not.toBe(newPassword());
  });

  it('refuses a login with the address that is not in the monitor group, changing nothing', async () => {
    answers = {
      AdminCreateUserCommand: { throws: 'UsernameExistsException' },
      AdminListGroupsForUserCommand: { returns: { Groups: [{ GroupName: 'premium' }] } },
    };
    await expect(handler(event('Create'))).rejects.toThrow(/not in the monitor group/);
    expect(ofType(AdminAddUserToGroupCommand)).toEqual([]);
    expect(ofType(AdminSetUserPasswordCommand)).toEqual([]);
    expect(ofType(PutParameterCommand)).toEqual([]);
  });

  it('fails the deploy on any other Cognito error', async () => {
    answers = { AdminCreateUserCommand: { throws: 'TooManyRequestsException' } };
    await expect(handler(event('Create'))).rejects.toThrow('TooManyRequestsException');
    expect(ofType(PutParameterCommand)).toEqual([]);
  });

  it('on delete removes only the password, never the login', async () => {
    const res = await handler(event('Delete', { PhysicalResourceId: 'us-east-1_pool/monitor' }));
    expect(res).toEqual({ PhysicalResourceId: 'us-east-1_pool/monitor' });
    expect(sent).toHaveLength(1);
    expect(ofType(DeleteParameterCommand)[0]?.input).toEqual({ Name: props.PasswordParameter });
    expect(ofType(AdminListGroupsForUserCommand)).toEqual([]);
  });

  it('on delete is done when the password is already gone', async () => {
    answers = { DeleteParameterCommand: { throws: 'ParameterNotFound' } };
    await expect(handler(event('Delete'))).resolves.toEqual({
      PhysicalResourceId: 'us-east-1_pool/monitor',
    });
  });
});
