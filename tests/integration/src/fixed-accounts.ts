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
  fixedTestAccount,
  groupsFromClaim,
  INTEGRATION_LANES,
  INTEGRATION_SLOTS,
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

/**
 * Decision 0026 (amended 2026-12-10): the Integration slot this run holds, from `JD_SLOT` (set by
 * the Integration workflow from the lock it took). Unset means slot 1: Nightly, deploy checks, the
 * load test and personal stacks.
 */
export function testSlot(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.JD_SLOT?.trim() ?? '';
  if (raw === '') return 1;
  const slot = Number(raw);
  if (!/^[0-9]+$/.test(raw) || slot < 1 || slot > INTEGRATION_SLOTS) {
    throw new Error(`JD_SLOT must be a slot from 1 to ${INTEGRATION_SLOTS}, not "${raw}"`);
  }
  return slot;
}

/**
 * #622: the lane this test file runs in, from `JD_LANE`. The integration suite runs
 * `INTEGRATION_LANES` files at once, and `src/lane-setup.ts` gives each worker its own lane
 * before the file starts. Unset means lane 1: unit tests, the load test, the run's own set-up.
 */
export function testLane(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.JD_LANE?.trim() ?? '';
  if (raw === '') return 1;
  const lane = Number(raw);
  if (!/^[0-9]+$/.test(raw) || lane < 1 || lane > INTEGRATION_LANES) {
    throw new Error(`JD_LANE must be a lane from 1 to ${INTEGRATION_LANES}, not "${raw}"`);
  }
  return lane;
}

/** The address of this file's fixed account for a role (its slot's and its lane's set). */
export function fixedEmail(role: FixedTestRole, lane = testLane()): string {
  return fixedTestAccount(role, testSlot(), lane);
}

/** Sign-in can lose a race with another run setting the password: try a few times. */
const SIGN_IN_TRIES = 4;

/**
 * Up to INTEGRATION_SLOTS PR runs sign in on the one shared test pool at once (decision 0026, amended), so a
 * throttled admin call is retried longer than the SDK's default 3 attempts, with adaptive backoff.
 */
export const COGNITO_RETRY = { maxAttempts: 8, retryMode: 'adaptive' } as const;

function cognitoClient(): CognitoIdentityProviderClient {
  return new CognitoIdentityProviderClient({ region, ...COGNITO_RETRY });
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
  lane = testLane(),
): Promise<void> {
  const { UserPoolId } = poolAndClient(outputs);
  const email = fixedEmail(role, lane);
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
    checkOwnAccount(
      email,
      (await signInTokens(outputs, role, cognito, SIGN_IN_TRIES, lane)).idToken,
    );
  }
  // The test-users group keeps its reports quiet and lets it use POST /test/reset.
  const groups = role === 'premium' ? [TEST_USERS_GROUP, PREMIUM_GROUP] : [TEST_USERS_GROUP];
  for (const GroupName of groups) {
    await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId, Username: email, GroupName }));
  }
}

/**
 * A login that already holds the fixed address must be one these tests made: its email verified
 * (nobody can verify an example.com address, so a user who changed their email to it can't pass)
 * and no Google or other provider identity. Otherwise refuse, rather than give a stranger's login
 * the test and premium groups. Read from the ID token, so the CI role needs no AdminGetUser.
 */
export function checkOwnAccount(email: string, idToken: string): void {
  const claims = tokenClaims(idToken);
  const problems = [
    String(claims.email ?? '').toLowerCase() === email ? '' : 'a different email',
    claims.email_verified === true || claims.email_verified === 'true' ? '' : 'an unverified email',
    claims.identities ? 'a provider identity' : '',
  ].filter((problem) => problem !== '');
  if (problems.length > 0) {
    throw new Error(
      `The login holding ${email} was not made by the tests (${problems.join(', ')}). Remove it through scripts/request-account-deletion.sh, then run again.`,
    );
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
  lane = testLane(),
): Promise<string> {
  return (await signInTokens(outputs, role, cognito, tries, lane)).accessToken;
}

/** The same, with the ID token too (which the API must refuse). */
export async function signInTokens(
  outputs: Record<string, string>,
  role: FixedTestRole,
  cognito: Pick<CognitoIdentityProviderClient, 'send'> = cognitoClient(),
  tries = SIGN_IN_TRIES,
  lane = testLane(),
): Promise<{ accessToken: string; idToken: string }> {
  const { UserPoolId, ClientId } = poolAndClient(outputs);
  const email = fixedEmail(role, lane);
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
      const accessToken = auth.AuthenticationResult?.AccessToken;
      const idToken = auth.AuthenticationResult?.IdToken;
      if (!accessToken || !idToken) throw new Error('Sign-in returned no tokens');
      return { accessToken, idToken };
    } catch (error) {
      if ((error as Error).name !== 'NotAuthorizedException' || attempt >= tries) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
}

/** The `cognito:groups` an access token carries (read only; the API verifies tokens). */
export function tokenGroups(accessToken: string): string[] {
  return groupsFromClaim(tokenClaims(accessToken)['cognito:groups']);
}

/** A token's claims, read without verifying (the API verifies real ones). */
function tokenClaims(token: string): Record<string, unknown> {
  const payload = token.split('.')[1];
  if (!payload) return {};
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

/**
 * The plan the tests rely on: `premium` is premium; the others are free (several tests check the
 * free plan's limits). Throws with what to fix, since an admin could change groups by hand.
 */
export function checkGroups(role: FixedTestRole, accessToken: string, lane = testLane()): void {
  const email = fixedEmail(role, lane);
  const groups = tokenGroups(accessToken);
  if (!groups.includes(TEST_USERS_GROUP)) {
    throw new Error(`${email} is not in the ${TEST_USERS_GROUP} group`);
  }
  const premium = groups.includes(PREMIUM_GROUP);
  if (role === 'premium' && !premium) {
    throw new Error(`${email} must be in the ${PREMIUM_GROUP} group`);
  }
  if (role !== 'premium' && premium) {
    throw new Error(
      `${email} must not be in the ${PREMIUM_GROUP} group: remove it in the Cognito console`,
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
    email: fixedEmail(role),
    accessToken: await signIn(),
    signIn: async () => {
      account.accessToken = await signIn();
      return account.accessToken;
    },
    reset: () => resetFixedAccount(outputs.ApiUrl ?? '', account.accessToken),
  };
  return account;
}
