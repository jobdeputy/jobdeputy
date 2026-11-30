import {
  CognitoIdentityProviderClient,
  CreateIdentityProviderCommand,
  DeleteIdentityProviderCommand,
  UpdateIdentityProviderCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { createLogger } from '@jobdeputy/shared';

// #31 (decision 0025): the pool's Google sign-in, made at deploy time by a CloudFormation custom
// resource. Its client secret is an SSM SecureString (free, encrypted with the AWS managed key):
// CloudFormation can't hand one to Cognito itself, and Secrets Manager costs money while idle
// (decision 0005). The secret is read here, sent to Cognito, and never logged or returned.

const logger = createLogger('google-sign-in-provider');

/** The provider's name in the pool, and on each app client. */
export const GOOGLE = 'Google';
/** Only what one account per person needs: the address and whether Google verified it. */
export const GOOGLE_SCOPES = 'openid email';
export const GOOGLE_ATTRIBUTES = {
  email: 'email',
  email_verified: 'email_verified',
  username: 'sub',
} as const;

export interface GoogleProviderProps {
  UserPoolId: string;
  ClientId: string;
  /** The SecureString's name, never its value. */
  ClientSecretParameter: string;
  /**
   * The secret's SSM version, written by `scripts/google-sign-in.sh` with each new secret: a new
   * one runs this again, and the version read is the one that goes with this client ID (a rolled
   * back deploy gets the old pair, not the old ID with the new secret).
   */
  Revision?: string;
}

export interface CustomResourceEvent {
  RequestType: 'Create' | 'Update' | 'Delete';
  PhysicalResourceId?: string;
  ResourceProperties: GoogleProviderProps & { ServiceToken?: string };
}

type Sender = { send: (command: never) => Promise<unknown> };
let clients: { cognito: Sender; ssm: Sender } | undefined;

/** For tests: the Cognito and SSM clients the handler calls. */
export function setClients(next: { cognito: Sender; ssm: Sender } | undefined): void {
  clients = next;
}

const send = <T>(client: Sender, command: unknown) => client.send(command as never) as Promise<T>;

/** One physical ID per pool: a new pool (replaced) gets its own, and the old one is deleted. */
const physicalId = (userPoolId: string) => `${userPoolId}/${GOOGLE}`;

/** Busy or throttled: tried again. Cognito takes one change to a pool's sign-in at a time. */
const RETRIED = new Set(['ConcurrentModificationException', 'TooManyRequestsException']);
/** Attempts in all: waits of 2, 4, 6 and 8 s between them, inside the function's 30 s. */
const ATTEMPTS = 5;

async function withRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      const name = (error as { name?: string }).name ?? '';
      if (!RETRIED.has(name) || attempt === ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2_000 * attempt));
    }
  }
}

export async function handler(event: CustomResourceEvent): Promise<{ PhysicalResourceId: string }> {
  clients ??= { cognito: new CognitoIdentityProviderClient({}), ssm: new SSMClient({}) };
  const { cognito, ssm } = clients;
  const props = event.ResourceProperties;

  if (event.RequestType === 'Delete') {
    const id = event.PhysicalResourceId ?? physicalId(props.UserPoolId);
    const userPoolId = id.slice(0, id.lastIndexOf('/'));
    try {
      await withRetry(() =>
        send(
          cognito,
          new DeleteIdentityProviderCommand({ UserPoolId: userPoolId, ProviderName: GOOGLE }),
        ),
      );
    } catch (error) {
      // Already gone (with its pool, or by hand): nothing left to delete.
      if ((error as { name?: string }).name !== 'ResourceNotFoundException') throw error;
    }
    logger.info('Removed Google sign-in');
    return { PhysicalResourceId: id };
  }

  const parameter = await send<{ Parameter?: { Value?: string } }>(
    ssm,
    new GetParameterCommand({
      Name: /^\d+$/.test(props.Revision ?? '')
        ? `${props.ClientSecretParameter}:${props.Revision}`
        : props.ClientSecretParameter,
      WithDecryption: true,
    }),
  );
  const secret = parameter.Parameter?.Value;
  if (!secret || !props.ClientId)
    throw new Error('Google sign-in: the client ID or secret is empty');
  const details = {
    ProviderDetails: {
      client_id: props.ClientId,
      client_secret: secret,
      authorize_scopes: GOOGLE_SCOPES,
    },
    AttributeMapping: { ...GOOGLE_ATTRIBUTES },
  };
  try {
    await withRetry(() =>
      send(
        cognito,
        new UpdateIdentityProviderCommand({
          UserPoolId: props.UserPoolId,
          ProviderName: GOOGLE,
          ...details,
        }),
      ),
    );
    logger.info('Updated Google sign-in', { requestType: event.RequestType });
  } catch (error) {
    if ((error as { name?: string }).name !== 'ResourceNotFoundException') throw error;
    await withRetry(() =>
      send(
        cognito,
        new CreateIdentityProviderCommand({
          UserPoolId: props.UserPoolId,
          ProviderName: GOOGLE,
          ProviderType: GOOGLE,
          ...details,
        }),
      ),
    );
    logger.info('Created Google sign-in', { requestType: event.RequestType });
  }
  return { PhysicalResourceId: physicalId(props.UserPoolId) };
}
