import {
  AdminLinkProviderForUserCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { createLogger, isReservedEmailDomain } from '@jobdeputy/shared';
import type { PreSignUpTriggerEvent } from 'aws-lambda';

const logger = createLogger('pre-signup');

export const REJECTED_MESSAGE = 'Sign-up with this email domain is not allowed.';
/** #31: the provider did not vouch for the address, so it can't sign up or reach an account. */
export const UNVERIFIED_MESSAGE = 'Your sign-in provider has not verified this email address.';
/** #31: an account with this address is still waiting for its email code. */
export const UNCONFIRMED_MESSAGE =
  'An account with this email is waiting for its confirmation code. Finish signing up first.';
/**
 * #31: the provider's identity is now joined to the account with the same address. Cognito would
 * still try to make a second user on this attempt, so the attempt stops here; the next sign-in with
 * the provider reaches the account. The web app looks for this text to try again by itself.
 */
export const LINKED_MESSAGE = 'Your account is now linked. Please sign in again.';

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
  return event;
}

/** An address a ListUsers filter can quote as it is (an email never needs `"` or `\`). */
const QUOTABLE = /^[^"\\\s]+@[^"\\\s]+$/;

async function linkOrAdmit(event: PreSignUpTriggerEvent, email: string): Promise<void> {
  // The user name of a provider's user: "<provider>_<its subject>", the provider as named in the
  // pool, in any case (Cognito writes "google_…" for the provider "Google").
  const split = event.userName.indexOf('_');
  const providerPrefix = event.userName.slice(0, split);
  const subject = event.userName.slice(split + 1);
  const provider = event.request.userAttributes['cognito:provider'] ?? providerPrefix;
  if (event.request.userAttributes.email_verified !== 'true' || !QUOTABLE.test(email)) {
    logger.warn('Refused a provider sign-up with an unverified email', { provider });
    throw new Error(UNVERIFIED_MESSAGE);
  }
  cognito ??= new CognitoIdentityProviderClient({});
  const found = await cognito.send(
    new ListUsersCommand({ UserPoolId: event.userPoolId, Filter: `email = "${email}"` }),
  );
  // Only the pool's own users (a password account), never another provider's.
  const local = (found.Users ?? []).filter((user) => user.UserStatus !== 'EXTERNAL_PROVIDER');
  if (local.length === 0) {
    logger.info('Admitted a new provider user', { provider });
    return;
  }
  const account = local[0];
  const verified = account?.Attributes?.some(
    (attribute) => attribute.Name === 'email_verified' && attribute.Value === 'true',
  );
  if (local.length > 1 || account?.Username === undefined) {
    logger.error('More than one account has this email; refused to link', { provider });
    throw new Error(UNCONFIRMED_MESSAGE);
  }
  if (account.UserStatus !== 'CONFIRMED' || !verified) {
    logger.warn('Refused to link to an account that is not confirmed', { provider });
    throw new Error(UNCONFIRMED_MESSAGE);
  }
  await cognito.send(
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
  logger.info('Linked a provider identity to an existing account', { provider });
  throw new Error(LINKED_MESSAGE);
}
