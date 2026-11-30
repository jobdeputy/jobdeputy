import {
  AdminLinkProviderForUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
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

/**
 * The providers the pool can have, by the name AdminLinkProviderForUser needs. A provider's user
 * name starts with that name in lower case ("google_…" for "Google").
 */
const PROVIDERS: Readonly<Record<string, string>> = { google: 'Google' };

type Cognito = Pick<CognitoIdentityProviderClient, 'send'>;
let cognito: Cognito | undefined;

/** For tests: the Cognito client the trigger calls. */
export function setCognito(client: Cognito | undefined): void {
  cognito = client;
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
  if (event.triggerSource === 'PreSignUp_ExternalProvider') await linkOrAdmit(event, email);
  if (event.triggerSource === 'PreSignUp_SignUp') await refuseIfProviderUser(event, email);
  return event;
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
  const users = await usersWithEmail(event, email);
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
  const provider = PROVIDERS[event.userName.slice(0, split).toLowerCase()];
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
  const local = (await usersWithEmail(event, email)).filter(
    (user) => user.UserStatus !== 'EXTERNAL_PROVIDER',
  );
  if (local.length === 0) {
    logger.info('Admitted a new provider user', { provider });
    return;
  }
  // A sign-up that never got its email code proves nothing about the address, and anyone can
  // start one: it must not keep the address's owner from Google. They get an account of their own.
  const ready = local.filter((user) => user.UserStatus !== 'UNCONFIRMED');
  if (ready.length === 0) {
    logger.info('Admitted a provider user beside an unconfirmed sign-up', { provider });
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
    // Already joined to another Google account, say, or throttled: the password still works.
    logger.error('Could not link a provider identity', {
      provider,
      error: (error as { name?: string }).name ?? 'unknown',
    });
    throw new Error(NEEDS_PASSWORD_MESSAGE);
  }
  logger.info('Linked a provider identity to an existing account', { provider });
  throw new Error(LINKED_MESSAGE);
}
