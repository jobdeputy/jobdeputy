import { randomBytes } from 'node:crypto';
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  FIXED_TEST_ACCOUNTS,
  type FixedTestRole,
  groupsFromClaim,
  PREMIUM_GROUP,
  TEST_RESET_PATH,
  TEST_USERS_GROUP,
} from '@jobdeputy/shared';
import { callApi, region } from './stack.js';

/**
 * #232: the tests sign in as four long-lived accounts instead of making new ones (each new
 * login is a Cognito monthly user). Each is made once per user pool and kept; its data is wiped
 * through `POST /test/reset` before every test file. Never call `DELETE /me` on one.
 */
export interface FixedAccount {
  role: FixedTestRole;
  email: string;
  /** A token from this file's sign-in (tokens last an hour; a file takes minutes). */
  accessToken: string;
  /** Signs in again (a fresh auth_time) and returns the new token. */
  signIn: () => Promise<string>;
  /** Wipes this account's data in the stack under test. */
  reset: () => Promise<void>;
}

export const FIXED_ROLES = Object.keys(FIXED_TEST_ACCOUNTS) as FixedTestRole[];

/** Sign-in can lose a race with another run setting the password: try a few times. */
const SIGN_IN_TRIES = 4;

function cognitoClient(): CognitoIdentityProviderClient {
  return new CognitoIdentityProviderClient({ region });
}

function poolAndClient(outputs: Record<string, string>) {
  const UserPoolId = outputs.UserPoolId;
  const ClientId = outputs.TestsClientId;
  if (!UserPoolId || !ClientId) throw new Error('Stack has no UserPoolId or TestsClientId output');
  return { UserPoolId, ClientId };
}

/**
 * Creates the fixed account if this pool doesn't have it yet, and puts it in its groups. Safe to
 * repeat: an existing login and existing memberships are left as they are. Nothing ever takes
 * an account out of `premium`, so `premium` is the only role added to it.
 */
export async function ensureFixedAccount(
  outputs: Record<string, string>,
  role: FixedTestRole,
  cognito: Pick<CognitoIdentityProviderClient, 'send'> = cognitoClient(),
): Promise<void> {
  const { UserPoolId } = poolAndClient(outputs);
  const email = FIXED_TEST_ACCOUNTS[role];
  try {
    await cognito.send(
      new AdminCreateUserCommand({
        UserPoolId,
        Username: email,
        MessageAction: 'SUPPRESS',
        UserAttributes: [
          { Name: 'email', Value: email },
          { Name: 'email_verified', Value: 'true' },
        ],
      }),
    );
  } catch (error) {
    if ((error as Error).name !== 'UsernameExistsException') throw error;
  }
  // The test-users group keeps its reports quiet and lets it use POST /test/reset.
  const groups = role === 'premium' ? [TEST_USERS_GROUP, PREMIUM_GROUP] : [TEST_USERS_GROUP];
  for (const GroupName of groups) {
    await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId, Username: email, GroupName }));
  }
}

/**
 * Sets a new random password and signs in with it. No password is stored anywhere; if another
 * run sets the password between the two calls, sign-in fails and both steps run again.
 */
export async function signInFixed(
  outputs: Record<string, string>,
  role: FixedTestRole,
  cognito: Pick<CognitoIdentityProviderClient, 'send'> = cognitoClient(),
  tries = SIGN_IN_TRIES,
): Promise<string> {
  const { UserPoolId, ClientId } = poolAndClient(outputs);
  const email = FIXED_TEST_ACCOUNTS[role];
  for (let attempt = 1; ; attempt += 1) {
    const password = `${randomBytes(18).toString('base64url')}-Aa1`;
    await cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId,
        Username: email,
        Password: password,
        Permanent: true,
      }),
    );
    try {
      const auth = await cognito.send(
        new AdminInitiateAuthCommand({
          UserPoolId,
          ClientId,
          AuthFlow: 'ADMIN_USER_PASSWORD_AUTH',
          AuthParameters: { USERNAME: email, PASSWORD: password },
        }),
      );
      const token = auth.AuthenticationResult?.AccessToken;
      if (!token) throw new Error('Sign-in returned no access token');
      return token;
    } catch (error) {
      if ((error as Error).name !== 'NotAuthorizedException' || attempt >= tries) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
}

/** The `cognito:groups` an access token carries (read only; the API verifies tokens). */
export function tokenGroups(accessToken: string): string[] {
  const payload = accessToken.split('.')[1];
  if (!payload) return [];
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  return groupsFromClaim(claims['cognito:groups']);
}

/**
 * The plan the tests rely on: `premium` is premium; the others are free (several tests check the
 * free plan's limits). Throws with what to fix, since an admin could change groups by hand.
 */
export function checkGroups(role: FixedTestRole, accessToken: string): void {
  const groups = tokenGroups(accessToken);
  if (!groups.includes(TEST_USERS_GROUP)) {
    throw new Error(`${FIXED_TEST_ACCOUNTS[role]} is not in the ${TEST_USERS_GROUP} group`);
  }
  const premium = groups.includes(PREMIUM_GROUP);
  if (role === 'premium' && !premium) {
    throw new Error(`${FIXED_TEST_ACCOUNTS[role]} must be in the ${PREMIUM_GROUP} group`);
  }
  if (role !== 'premium' && premium) {
    throw new Error(
      `${FIXED_TEST_ACCOUNTS[role]} must not be in the ${PREMIUM_GROUP} group: remove it in the Cognito console`,
    );
  }
}

interface CrawlSummary {
  status: string;
  lastError?: unknown;
  relevance?: { status: string };
}

/**
 * A crawl that is fetching or scoring right now: it may still save jobs, which do not depend on
 * the crawl's record. One that is only waiting to retry (it has a `lastError`, like the test
 * site's 503 page) writes nothing more: after the wipe its next step finds no record and stops.
 */
export function isBusy(crawl: CrawlSummary): boolean {
  const working = (crawl.status === 'queued' || crawl.status === 'running') && !crawl.lastError;
  return working || crawl.relevance?.status === 'running';
}

/** How long a wipe waits for an earlier file's crawl to finish its current step. */
const SETTLE_TIMEOUT_MS = 90_000;

/**
 * Waits until none of the account's latest crawls is busy, so a crawl an earlier file left
 * running can't save jobs after the wipe. Gives up quietly after a while: the wipe still runs,
 * and the timeout is far longer than one step of a test-site crawl.
 */
export async function settleCrawls(
  apiUrl: string,
  accessToken: string,
  { timeoutMs = SETTLE_TIMEOUT_MS, intervalMs = 2_000 } = {},
): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const res = await callApi(apiUrl, 'GET', 'me/crawls?limit=50', accessToken);
    const crawls = (res.status === 200 ? res.body.crawls : []) as CrawlSummary[];
    if (!crawls.some(isBusy)) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** Wipes the account's data through the dev-only route; fails loudly if the stack refuses. */
export async function resetFixedAccount(apiUrl: string, accessToken: string): Promise<void> {
  await settleCrawls(apiUrl, accessToken);
  const res = await callApi(apiUrl, 'POST', TEST_RESET_PATH.slice(1), accessToken);
  if (res.status !== 200) {
    throw new Error(`Test reset failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
}

/** Signs a fixed account in for this file and returns it, ready to use. */
export async function fixedAccount(
  outputs: Record<string, string>,
  role: FixedTestRole,
): Promise<FixedAccount> {
  const cognito = cognitoClient();
  const signIn = () => signInFixed(outputs, role, cognito);
  const account: FixedAccount = {
    role,
    email: FIXED_TEST_ACCOUNTS[role],
    accessToken: await signIn(),
    signIn: async () => {
      account.accessToken = await signIn();
      return account.accessToken;
    },
    reset: () => resetFixedAccount(outputs.ApiUrl ?? '', account.accessToken),
  };
  return account;
}
