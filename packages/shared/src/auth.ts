import type { Tier } from './crawl.js';
import { WEB_SCOPE } from './extension.js';

/**
 * The signed-in caller, taken only from the JWT claims that API Gateway has
 * already verified. Never read a user ID from the request body or URL.
 */
export interface Caller {
  /** Cognito `sub`: the stable user ID used as the key for all user data (0006). */
  userId: string;
  /** Cognito username (for pools with email sign-in, a generated ID). */
  username: string;
  /** When the user last actually signed in (seconds since epoch); refreshing a session keeps it. */
  authTime?: number;
  /** #74: `premium` when the token says the user is in the Cognito group of that name. */
  tier: Tier;
  /**
   * Decision 0020: whether the token carries `WEB_SCOPE` (the web app's and the tests' tokens). The
   * extension's never do: they reach only `EXTENSION_API_ROUTES`, and a route there that also
   * serves the web app limits what they may do. A token without a `scope` claim counts as without.
   */
  webScope: boolean;
  /** #324: true when the token says the user is in the `admin` group (the invite routes). */
  admin?: boolean;
}

/** #74: an admin adds a user to this group in their home cell's pool (never in code). */
export const PREMIUM_GROUP = 'premium';

/**
 * The token's `cognito:groups`. HTTP API passes an array claim as one string, `[a b]`;
 * a JSON-style string (`["a","b"]`) or a real array (a REST API, or a test) is read too.
 * Our group names never hold whitespace, commas, or quotes.
 */
export function groupsFromClaim(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((g): g is string => typeof g === 'string');
  if (typeof value !== 'string') return [];
  return value
    .replace(/^\[|\]$/g, '')
    .split(/[\s,"]+/)
    .filter((g) => g !== '');
}

/** An access token's `scope`: one space-separated string (RFC 8693); anything else is none. */
export function scopesFromClaim(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value.split(' ').filter((scope) => scope !== '');
}

interface EventWithClaims {
  /** API Gateway's `METHOD /path` (the MCP server's own events carry one too). */
  routeKey?: string;
  requestContext: { authorizer?: { jwt?: { claims?: Record<string, unknown> } } };
}

/**
 * #250 (decision 0029): the monitor account, made by each prod stack and the shared dev stack
 * (`dev-iad`) at deploy time. It signs in after every deploy through its own app client and reads
 * its own data. On our own domain, never a reserved one: prod's pre-sign-up trigger refuses those.
 */
export const MONITOR_EMAIL = 'monitor@jobdeputy.com';

/**
 * #250 (decision 0029): the Cognito group that marks the monitor account. Only the stack's deploy
 * puts anyone in it. Anything that counts or reports on users leaves its members out, and
 * `DELETE /me` refuses them (`monitor-account`).
 */
export const MONITOR_GROUP = 'monitor';

/**
 * #250 (decision 0029): the only routes the monitor may call, all reads of its own data. Its
 * client's tokens carry the web scope (an admin sign-in always does), so this list, not the
 * scope, is what keeps them from everything else.
 */
export const MONITOR_ROUTES: readonly string[] = [
  'GET /me',
  'GET /me/profile',
  'GET /me/jobs',
  'GET /me/crawl-settings',
  'GET /me/ai-settings',
];

/**
 * #250 (decision 0029): whether a verified token may be used, as far as the monitor goes. A token
 * from the monitor's client must be the monitor's (its group), and the monitor's tokens must come
 * from that client; either way, only on `MONITOR_ROUTES`. Without a monitor client (PR and
 * personal stacks) nobody may hold the monitor's group. Everyone else is unaffected.
 */
export function monitorAllows(
  claims: Record<string, unknown>,
  routeKey: string | undefined,
  monitorClientId: string | undefined,
): boolean {
  const fromMonitorClient =
    monitorClientId !== undefined && monitorClientId !== '' && claims.client_id === monitorClientId;
  const isMonitor = groupsFromClaim(claims['cognito:groups']).includes(MONITOR_GROUP);
  if (!fromMonitorClient && !isMonitor) return true;
  return (
    fromMonitorClient && isMonitor && routeKey !== undefined && MONITOR_ROUTES.includes(routeKey)
  );
}

/** #250: the environment variable that tells each API function the monitor's client. */
export const MONITOR_CLIENT_ID_ENV = 'MONITOR_CLIENT_ID';

/** The API functions' `MONITOR_CLIENT_ID` (set where the stack has a monitor); none in a browser. */
function monitorClientIdFromEnv(): string | undefined {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[
    MONITOR_CLIENT_ID_ENV
  ];
}

/**
 * The caller, or undefined (the route then answers 401). #250: also undefined for a token the
 * monitor rule refuses (`monitorAllows`), so every route applies it through this one function.
 */
export function callerFromEvent(
  event: EventWithClaims,
  monitorClientId: string | undefined = monitorClientIdFromEnv(),
): Caller | undefined {
  const claims = event.requestContext.authorizer?.jwt?.claims;
  const userId = claims?.sub;
  const username = claims?.username ?? claims?.['cognito:username'];
  if (typeof userId !== 'string' || userId === '' || typeof username !== 'string') {
    return undefined;
  }
  if (!monitorAllows(claims ?? {}, event.routeKey, monitorClientId)) return undefined;
  // HTTP API passes claims as strings.
  const authTime = Number(claims?.auth_time);
  const groups = groupsFromClaim(claims?.['cognito:groups']);
  const tier: Tier = groups.includes(PREMIUM_GROUP) ? 'premium' : 'free';
  return {
    userId,
    username,
    ...(Number.isFinite(authTime) && authTime > 0 ? { authTime } : {}),
    tier,
    webScope: scopesFromClaim(claims?.scope).includes(WEB_SCOPE),
    // #324: the group's name, kept here so auth.ts needs nothing from admin.ts (it imports us).
    ...(groups.includes('admin') ? { admin: true } : {}),
  };
}

/** T12: deleting an account needs a typed confirmation and a recent real sign-in. */
export const DELETE_CONFIRMATION = 'delete my account';
export const REAUTH_WINDOW_SECONDS = 15 * 60;

export const ACCOUNT_DELETION_NOTICE =
  'Your account is being deleted. This is permanent. You are signed out on all devices now, your profile, roles, and résumés are deleted immediately, and a final check runs within 15 minutes.';

/** The message returned for any change attempted while an account is being deleted. */
export const ACCOUNT_DELETED_DETAIL =
  'This account is being deleted, so it can no longer be changed.';

/**
 * Reserved for documentation and testing (RFC 2606 and RFC 6761): nobody can own
 * these, so no real person can use them. Test users live here (T13).
 */
const RESERVED_DOMAIN = /(^|\.)(example\.(com|net|org)|test|example|invalid|localhost)$/i;

export function isReservedEmailDomain(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@').pop() ?? '';
  return RESERVED_DOMAIN.test(domain);
}

/** The Cognito group every integration-test user belongs to (dev pools only). */
export const TEST_USERS_GROUP = 'integration-tests';

/**
 * #232: the long-lived accounts the integration tests sign in as, one set per dev user pool.
 * Made once and kept (each new login counts as a Cognito monthly user); their data is wiped
 * through `POST /test/reset` before every test file. Not `it-<uuid>@…`, which the dev reaper
 * removes after a day. `premium` is always in `PREMIUM_GROUP`; the others never are.
 */
export const FIXED_TEST_ACCOUNTS = {
  main: 'fixed-main@example.com',
  other: 'fixed-other@example.com',
  spare: 'fixed-spare@example.com',
  premium: 'fixed-premium@example.com',
} as const;

export type FixedTestRole = keyof typeof FIXED_TEST_ACCOUNTS;

/**
 * Decision 0026, amended 2026-12-10: how many PR Integration runs may go at once. Each run holds
 * one slot, and each slot has its own four fixed accounts (`fixedTestAccount`). Slot 1's are the
 * addresses above, the only ones Nightly, deploy checks, the load test and personal stacks use.
 * The slot count is reviewed before launch (#456). `scripts/integration-lock.sh` reads this line.
 */
export const INTEGRATION_SLOTS = 3;

/**
 * Decision 0026, amended 2026-12-21 (#622): how many test files of one integration run go at
 * once. Each file wipes its accounts before it starts, so files that run side by side need
 * accounts of their own: each lane has its own four, in every slot. Lane 1's are the slot's
 * addresses as they were.
 */
export const INTEGRATION_LANES = 3;

/**
 * A fixed account's address in a slot and a lane: slot 1, lane 1 is `fixed-main@…`; slot 2
 * `fixed-main-s2@…`; lane 3 `fixed-main-l3@…`; slot 2, lane 3 `fixed-main-s2-l3@…`.
 */
export function fixedTestAccount(role: FixedTestRole, slot = 1, lane = 1): string {
  if (!Number.isInteger(slot) || slot < 1 || slot > INTEGRATION_SLOTS) {
    throw new Error(`No Integration slot ${slot}: slots are 1 to ${INTEGRATION_SLOTS}`);
  }
  if (!Number.isInteger(lane) || lane < 1 || lane > INTEGRATION_LANES) {
    throw new Error(`No Integration lane ${lane}: lanes are 1 to ${INTEGRATION_LANES}`);
  }
  const tag = `${slot === 1 ? '' : `-s${slot}`}${lane === 1 ? '' : `-l${lane}`}`;
  return FIXED_TEST_ACCOUNTS[role].replace('@', `${tag}@`);
}

/**
 * Every slot's and lane's fixed accounts: `DELETE /me` refuses them and only they may
 * `POST /test/reset`.
 */
export function isFixedTestAccount(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const roles = Object.keys(FIXED_TEST_ACCOUNTS) as FixedTestRole[];
  for (let slot = 1; slot <= INTEGRATION_SLOTS; slot += 1) {
    for (let lane = 1; lane <= INTEGRATION_LANES; lane += 1) {
      if (roles.some((role) => fixedTestAccount(role, slot, lane) === normalized)) return true;
    }
  }
  return false;
}

const TEST_ROLES = Object.keys(FIXED_TEST_ACCOUNTS).length;

/**
 * #303: how many logins a dev user pool should hold at most; the daily reaper emails when one has
 * more. Each new login is a Cognito monthly user, which costs nothing until the free allowance is
 * gone, so a leak would show in the bill only once it was large. `testPool` holds the fixed
 * accounts, with room for a PR that adds a slot or a lane (its accounts are made before it merges);
 * the others have room for the team and a day's throwaway logins.
 */
export const DEV_POOL_MAX_LOGINS = {
  testPool:
    TEST_ROLES *
    (INTEGRATION_SLOTS * INTEGRATION_LANES + Math.max(INTEGRATION_SLOTS, INTEGRATION_LANES)),
  shared: 60,
  personal: 20,
} as const;

/** #232: the dev-only route that wipes a fixed test account's own data. Never in prod. */
export const TEST_RESET_PATH = '/test/reset';

/** #371: the dev-only route that runs the catalog planner's code on a board of its own. */
export const TEST_CATALOG_PLAN_PATH = '/test/catalog-plan';

/**
 * #371: the key prefix of that route's boards (the only boards it may write, by IAM too). They
 * are `discoveredBy: test`, which the visit Pipe never passes, and the planner skips them.
 */
export const TEST_BOARD_PREFIX = 'greenhouse:jd-test-';
/** #373, dev stacks only: the fake catalog board's lists in the documents bucket. */
export const TEST_FIXTURES_PREFIX = 'test-fixtures/';
/**
 * #372: what that route's own lane (`LANE#jd-test-….example.test`) and adapter item
 * (`ADAPTER#jd-test-…`) start with: the only ones it may write, by IAM too.
 */
export const TEST_LANE_PREFIX = 'jd-test-';

/**
 * #111 (decision 0021): the web app signs in through managed login (code + PKCE) and comes back
 * here on its own origin.
 */
export const WEB_SIGN_IN_CALLBACK_PATH = '/auth/callback';

/**
 * Vite's dev server: dev stacks also let a web app run on it sign in (#111). Never prod. Open it
 * at exactly this origin (not 127.0.0.1): managed login returns only here.
 */
export const LOCAL_WEB_ORIGIN = 'http://localhost:5173';

/**
 * The OAuth scopes the web app asks managed login for: who you are, your email, and
 * `WEB_SCOPE` (aws.cognito.signin.user.admin), which every API route outside
 * `EXTENSION_API_ROUTES` asks for (decision 0020). The extension's client may never ask for it.
 */
export const WEB_SCOPES: readonly string[] = ['openid', 'email', WEB_SCOPE];

/**
 * #31: what the pre-sign-up trigger says when it refuses a sign-up or a first Google sign-in.
 * Managed login shows a refused password sign-up itself; a refused Google sign-in comes back to
 * the web app as `error_description` ("PreSignUp failed with error <text>."), which shows its own
 * words for the refusals it knows (`signUpRefusal`), never the description's text.
 */
// ASCII letters and plain punctuation only, no apostrophes or quotes: the web app finds them in
// Cognito's `error_description`, which might escape anything else (a test holds this).
export const SIGN_UP_REFUSALS = {
  reserved: 'Sign-up with this email domain is not allowed.',
  /** The provider did not vouch for the address, so it can't sign up or reach an account. */
  unverified: 'Your sign-in provider has not verified this email address.',
  /**
   * The account with this address can't take Google yet (its email isn't verified, it must
   * change or reset its password, or joining it failed): its password still works.
   */
  needsPassword:
    'Your account with this email cannot use Google sign-in yet. Sign in with your email and password.',
  /** More than one account has this address, so which one to join can't be told. */
  ambiguous: 'More than one account uses this email. Sign in with your password instead.',
  /** The address already signs in through Google, so a password account would be a second. */
  useProvider: 'This email already signs in with Google. Use Continue with Google instead.',
  /**
   * Google is now joined to the account with the same address. Cognito would still make a second
   * user on this attempt, so it stops here, and the web app signs in with Google again by itself.
   */
  linked: 'Your account is now linked. Please sign in again.',
  /** #321: prod is a closed private beta: only invited addresses can create an account. */
  inviteOnly: 'JobDeputy is in a private beta. Sign-up is by invitation only for now.',
} as const;

export type SignUpRefusal = keyof typeof SIGN_UP_REFUSALS;

/** Which of our refusals a managed login `error_description` carries, if any. */
export function signUpRefusal(description: string | null | undefined): SignUpRefusal | undefined {
  if (!description) return undefined;
  const refusals = Object.entries(SIGN_UP_REFUSALS) as [SignUpRefusal, string][];
  return refusals.find(([, text]) => description.includes(text))?.[0];
}
