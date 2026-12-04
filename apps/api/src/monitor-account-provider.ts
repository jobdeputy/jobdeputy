import { randomBytes } from 'node:crypto';
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminListGroupsForUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  DeleteParameterCommand,
  GetParameterCommand,
  PutParameterCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import { createLogger, MONITOR_GROUP } from '@jobdeputy/shared';

// #250 (decision 0029): the monitor account, made at deploy time by a CloudFormation custom
// resource on prod stacks and the shared dev stack. Its password is made here, set in Cognito and
// kept in an SSM SecureString (free, the AWS managed key; Secrets Manager costs money while idle,
// decision 0005). It never reaches the template, a log, or the response.

const logger = createLogger('monitor-account-provider');

export interface MonitorAccountProps {
  UserPoolId: string;
  /** The monitor's address (`MONITOR_EMAIL`). */
  Email: string;
  /** The SecureString's name (`monitorPasswordParameter`), never a value. */
  PasswordParameter: string;
  /**
   * `MONITOR_REVISION`: a new one makes a fresh password (and the account again, if it was
   * removed). The runbook's way to reset it through a deploy.
   */
  Revision: string;
}

export interface MonitorAccountEvent {
  RequestType: 'Create' | 'Update' | 'Delete';
  PhysicalResourceId?: string;
  ResourceProperties: MonitorAccountProps & { ServiceToken?: string };
  OldResourceProperties?: Partial<MonitorAccountProps>;
}

type Sender = { send: (command: never) => Promise<unknown> };
let clients: { cognito: Sender; ssm: Sender } | undefined;

/** For tests: the Cognito and SSM clients the handler calls. */
export function setClients(next: { cognito: Sender; ssm: Sender } | undefined): void {
  clients = next;
}

const send = <T>(client: Sender, command: unknown) => client.send(command as never) as Promise<T>;
const nameOf = (error: unknown) => (error as { name?: string }).name ?? '';

/** One physical ID per pool: a new pool (replaced) gets its own account, and the old is let go. */
const physicalId = (userPoolId: string) => `${userPoolId}/monitor`;

/** 256 random bits; the pool asks for 12 characters at least and no character classes. */
export function newPassword(): string {
  return randomBytes(32).toString('base64url');
}

export async function handler(event: MonitorAccountEvent): Promise<{ PhysicalResourceId: string }> {
  clients ??= { cognito: new CognitoIdentityProviderClient({}), ssm: new SSMClient({}) };
  const { cognito, ssm } = clients;
  const props = event.ResourceProperties;

  if (event.RequestType === 'Delete') {
    // The password goes; the login stays (accounts are deleted only through the deletion
    // pipeline, and the pool goes with its stack). Its name holds its pool, so a replaced pool's
    // deletion never removes the new pool's password.
    try {
      await send(ssm, new DeleteParameterCommand({ Name: props.PasswordParameter }));
    } catch (error) {
      if (nameOf(error) !== 'ParameterNotFound') throw error;
    }
    logger.info('Removed the monitor password');
    return { PhysicalResourceId: event.PhysicalResourceId ?? physicalId(props.UserPoolId) };
  }

  const { UserPoolId, Email: Username, PasswordParameter } = props;
  let created = true;
  try {
    await send(
      cognito,
      new AdminCreateUserCommand({
        UserPoolId,
        Username,
        MessageAction: 'SUPPRESS',
        UserAttributes: [
          { Name: 'email', Value: Username },
          { Name: 'email_verified', Value: 'true' },
        ],
      }),
    );
  } catch (error) {
    if (nameOf(error) !== 'UsernameExistsException') throw error;
    created = false;
  }

  if (created) {
    await send(
      cognito,
      new AdminAddUserToGroupCommand({ UserPoolId, Username, GroupName: MONITOR_GROUP }),
    );
  } else {
    // Only a login this resource made is in the group (nobody else adds to it). Anyone else
    // holding the address is never made the monitor: the deploy stops and says so.
    const groups = await send<{ Groups?: { GroupName?: string }[] }>(
      cognito,
      new AdminListGroupsForUserCommand({ UserPoolId, Username }),
    );
    if (!(groups.Groups ?? []).some((g) => g.GroupName === MONITOR_GROUP)) {
      throw new Error(
        `A login with the monitor's address exists but is not in the ${MONITOR_GROUP} group, so this stack did not make it. See docs/runbooks/monitor.md.`,
      );
    }
  }

  const revised =
    event.RequestType === 'Update' && event.OldResourceProperties?.Revision !== props.Revision;
  if (created || revised || !(await parameterExists(ssm, PasswordParameter))) {
    // Cognito first: if the parameter's write fails, the next run finds none and starts again.
    const password = newPassword();
    await send(
      cognito,
      new AdminSetUserPasswordCommand({
        UserPoolId,
        Username,
        Password: password,
        Permanent: true,
      }),
    );
    await send(
      ssm,
      new PutParameterCommand({
        Name: PasswordParameter,
        Value: password,
        Type: 'SecureString',
        Tier: 'Standard',
        Overwrite: true,
        Description: 'The monitor account password (#250). Made by the deploy; never by hand.',
      }),
    );
    logger.info('Set the monitor password', { created, revised });
  } else {
    logger.info('The monitor account is in place', { requestType: event.RequestType });
  }
  return { PhysicalResourceId: physicalId(UserPoolId) };
}

/** Whether the SecureString exists (read without decrypting: the value is never needed here). */
async function parameterExists(ssm: Sender, name: string): Promise<boolean> {
  try {
    await send(ssm, new GetParameterCommand({ Name: name, WithDecryption: false }));
    return true;
  } catch (error) {
    if (nameOf(error) === 'ParameterNotFound') return false;
    throw error;
  }
}
