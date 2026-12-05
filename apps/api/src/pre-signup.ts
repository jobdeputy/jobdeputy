import {
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  AdminLinkProviderForUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { createLogger, isReservedEmailDomain, SIGN_UP_REFUSALS } from '@jobdeputy/shared';
import type { PreSignUpTriggerEvent } from 'aws-lambda';

const logger = createLogger('pre-signup');

// #31: the words live in shared, so the web app can tell them apart (`signUpRefusal`).
export const REJECTED_MESSAGE = SIGN_UP_REFUSALS.reserved;
export const UNVERIFIED_MESSAGE = SIGN_UP_REFUSALS.unverified;
export const NEEDS_PASSWORD_MESSAGE = SIGN_UP_REFUSALS.needsPassword;
export const AMBIGUOUS_MESSAGE = SIGN_UP_REFUSALS.ambiguous;
export const USE_PROVIDER_MESSAGE = SIGN_UP_REFUSALS.useProvider;
export const LINKED_MESSAGE = SIGN_UP_REFUSALS.linked;
export const INVITE_ONLY_MESSAGE = SIGN_UP_REFUSALS.inviteOnly;

/**
 * The providers the pool can have, by the name AdminLinkProviderForUser needs. A provider's user
 * name starts with that name in lower case ("google_…" for "Google").
 */
const PROVIDERS: ReadonlyMap<string, string> = new Map([['google', 'Google']]);

type Cognito = Pick<CognitoIdentityProviderClient, 'send'>;
let cognito: Cognito | undefined;

/** For tests: the Cognito client the trigger calls. */
export function setCognito(client: Cognito | undefined): void {
  cognito = client;
}

type Ssm = Pick<SSMClient, 'send'>;
let ssm: Ssm | undefined;

/** For tests: the SSM client the invite check (#321) calls. */
export function setSsm(client: Ssm | undefined): void {
  ssm = client;
}

/**
 * Cognito pre-sign-up trigger (T13), in every stage. Reserved test domains
 * (example.com, *.test, …) can never become real accounts: self sign-up and social
 * sign-in are always refused, and admin-created users (integration tests)
 * are allowed only where ALLOW_TEST_USERS is "true" (dev pools).
 *
 * #31: a first sign-in through Google (or another provider) is let in only when the provider says
 * the address is verified. If an account already has that address, verified, the provider's
 * identity is linked to it, so one person keeps one account and its data.
 */
export async function handler(event: PreSignUpTriggerEvent): Promise<PreSignUpTriggerEvent> {
  const email = event.request.userAttributes.email ?? '';
  if (isReservedEmailDomain(email)) {
    const adminCreated = event.triggerSource === 'PreSignUp_AdminCreateUser';
    if (adminCreated && process.env.ALLOW_TEST_USERS === 'true') return event;
    logger.warn('Refused a sign-up with a reserved email domain', {
      triggerSource: event.triggerSource,
    });
    throw new Error(REJECTED_MESSAGE);
  }
  // #321: where sign-up is invite-only (prod's private beta), a new account, by password or
  // Google, needs an invited address. Admin-created users (the monitor, #250) are the maintainer's.
  if (process.env.INVITE_ONLY === 'on' && event.triggerSource !== 'PreSignUp_AdminCreateUser') {
    await refuseIfNotInvited(email);
  }
  if (event.triggerSource === 'PreSignUp_ExternalProvider') await linkOrAdmit(event, email);
  // Only where the pool has Google (GOOGLE_SIGN_IN): elsewhere no address can sign in through it.
  if (event.triggerSource === 'PreSignUp_SignUp' && process.env.GOOGLE_SIGN_IN === 'on') {
    await refuseIfProviderUser(event, email);
  }
  return event;
}

/**
 * #321: the invite list is a SecureString the maintainer writes (`scripts/sign-up-invites.sh`):
 * addresses separated by commas, compared in lower case. It's read on every sign-up, so a change
 * applies at once. It fails closed: a list that is missing, empty or can't be read lets no one in.
 * It runs only when an account is created or a first Google sign-in joins one, so taking an address
 * off never locks out an account's password (only its first Google sign-in).
 */
async function refuseIfNotInvited(email: string): Promise<void> {
  const name = process.env.SIGN_UP_INVITES_PARAMETER;
  let invited: string[] = [];
  if (name) {
    ssm ??= new SSMClient({});
    try {
      const found = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      invited = (found.Parameter?.Value ?? '')
        .split(',')
        .map((address) => address.trim().toLowerCase())
        .filter((address) => address !== '');
    } catch (error) {
      logger.error('Could not read the invite list; refused the sign-up', {
        error: (error as { name?: string }).name ?? 'unknown',
      });
      throw new Error(INVITE_ONLY_MESSAGE);
    }
  }
  if (!invited.includes(email.trim().toLowerCase())) {
    logger.warn('Refused a sign-up from an address that is not invited', {
      invites: invited.length,
    });
    throw new Error(INVITE_ONLY_MESSAGE);
  }
}

/**
 * The pool's users with this address (an email never needs `"` or `\` quoted). The pool matches
 * email in any case (`signInCaseSensitive: false`; checked on a dev pool: "it-x@example.com" finds
 * "IT-X@Example.com"), so Google's lower-case address finds an account typed in capitals.
 */
async function usersWithEmail(event: PreSignUpTriggerEvent, email: string) {
  cognito ??= new CognitoIdentityProviderClient({});
  const found = await cognito.send(
    new ListUsersCommand({ UserPoolId: event.userPoolId, Filter: `email = "${email}"` }),
  );
  return found.Users ?? [];
}

/**
 * #31: a password sign-up for an address that already signs in only through a provider would make
 * a second, empty account. (A linked provider is part of the password account, so it isn't here.)
 */
async function refuseIfProviderUser(event: PreSignUpTriggerEvent, email: string): Promise<void> {
  if (!QUOTABLE.test(email)) return;
  let users: UserType[];
  try {
    users = await usersWithEmail(event, email);
  } catch (error) {
    // A lookup that fails (throttled, slow) must never stop an ordinary sign-up: let it in.
    logger.warn('Could not check for a provider account; admitted the sign-up', {
      error: (error as { name?: string }).name ?? 'unknown',
    });
    return;
  }
  if (users.some((user) => user.UserStatus === 'EXTERNAL_PROVIDER')) {
    logger.warn('Refused a password sign-up for an address that signs in with a provider');
    throw new Error(USE_PROVIDER_MESSAGE);
  }
}

/** An address a ListUsers filter can quote as it is (an email never needs `"` or `\`). */
const QUOTABLE = /^[^"\\\s]+@[^"\\\s]+$/;

async function linkOrAdmit(event: PreSignUpTriggerEvent, email: string): Promise<void> {
  // The user name of a provider's user: "<provider>_<its subject>", the provider in lower case.
  const split = event.userName.indexOf('_');
  const provider = PROVIDERS.get(event.userName.slice(0, split).toLowerCase());
  const subject = event.userName.slice(split + 1);
  if (provider === undefined || split < 1 || subject === '') {
    logger.error('Refused a sign-up from a provider the pool does not know', {
      prefix: event.userName.slice(0, Math.max(split, 0)),
    });
    throw new Error(UNVERIFIED_MESSAGE);
  }
  if (event.request.userAttributes.email_verified !== 'true' || !QUOTABLE.test(email)) {
    logger.warn('Refused a provider sign-up with an unverified email', { provider });
    throw new Error(UNVERIFIED_MESSAGE);
  }
  // Only the pool's own users (a password account), never another provider's.
  let found: UserType[];
  try {
    found = await usersWithEmail(event, email);
  } catch (error) {
    // Throttled or slow: which account the address has can't be told, so none is joined.
    logger.error('Could not look up the address for a provider sign-up', {
      provider,
      error: (error as { name?: string }).name ?? 'unknown',
    });
    throw new Error(NEEDS_PASSWORD_MESSAGE);
  }
  const local = found.filter((user) => user.UserStatus !== 'EXTERNAL_PROVIDER');
  if (local.length === 0) {
    logger.info('Admitted a new provider user', { provider });
    return;
  }
  // A sign-up that never got its email code proves nothing about the address, and anyone can
  // start one: it must not keep the address's owner from Google. Google proved the address, so
  // the unconfirmed sign-ups (never signed in, so holding no data) go, and the owner gets one
  // account. Confirming one later would have made a second.
  const ready = local.filter((user) => user.UserStatus !== 'UNCONFIRMED');
  if (ready.length === 0) {
    // Decision 0025's exception to "accounts are deleted only through DELETE /me": a sign-up that
    // was never confirmed never signed in, so it has no data to leave behind.
    for (const user of local) {
      if (user.UserStatus !== 'UNCONFIRMED' || user.Username === undefined) continue;
      try {
        await (cognito as Cognito).send(
          new AdminDeleteUserCommand({ UserPoolId: event.userPoolId, Username: user.Username }),
        );
      } catch (error) {
        // The owner still gets in; the pending sign-up stays (its code alone can confirm it).
        logger.error('Could not remove an unconfirmed sign-up', {
          provider,
          error: (error as { name?: string }).name ?? 'unknown',
        });
      }
    }
    logger.info('Admitted a provider user in place of an unconfirmed sign-up', { provider });
    return;
  }
  if (ready.length > 1) {
    logger.error('More than one account has this email; refused to link', { provider });
    throw new Error(AMBIGUOUS_MESSAGE);
  }
  const account = ready[0] as UserType;
  const verified = account.Attributes?.some(
    (attribute) => attribute.Name === 'email_verified' && attribute.Value === 'true',
  );
  if (account.UserStatus !== 'CONFIRMED' || !verified || account.Username === undefined) {
    logger.warn('Refused to link to an account that is not ready', {
      provider,
      status: account.UserStatus,
    });
    throw new Error(NEEDS_PASSWORD_MESSAGE);
  }
  try {
    await (cognito as Cognito).send(
      new AdminLinkProviderForUserCommand({
        UserPoolId: event.userPoolId,
        DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: account.Username },
        SourceUser: {
          ProviderName: provider,
          ProviderAttributeName: 'Cognito_Subject',
          ProviderAttributeValue: subject,
        },
      }),
    );
  } catch (error) {
    // Cognito runs a trigger again after a timeout: the first run may have linked it already.
    if (await alreadyLinked(event.userPoolId, account.Username, provider, subject)) {
      logger.info('Found a provider identity already linked', { provider });
      throw new Error(LINKED_MESSAGE);
    }
    // Joined to another Google account, say, or throttled: the password still works.
    logger.error('Could not link a provider identity', {
      provider,
      error: (error as { name?: string }).name ?? 'unknown',
    });
    throw new Error(NEEDS_PASSWORD_MESSAGE);
  }
  logger.info('Linked a provider identity to an existing account', { provider });
  throw new Error(LINKED_MESSAGE);
}

/** Whether the account already carries this provider's identity (its `identities` attribute). */
async function alreadyLinked(
  userPoolId: string,
  username: string,
  provider: string,
  subject: string,
): Promise<boolean> {
  try {
    const user = await (cognito as Cognito).send(
      new AdminGetUserCommand({ UserPoolId: userPoolId, Username: username }),
    );
    const raw = user.UserAttributes?.find((attribute) => attribute.Name === 'identities')?.Value;
    const identities = JSON.parse(raw ?? '[]') as { providerName?: string; userId?: string }[];
    return identities.some((one) => one.providerName === provider && one.userId === subject);
  } catch {
    return false;
  }
}
