/**
 * #250 (layer 2, decision 0029): the monitor account signs in and reads its own data on a deployed
 * stack. Its password comes from the stack's SSM SecureString, and it signs in through its own
 * client's admin flow, so this needs the stage's deploy role (GitHub OIDC). Reads only: no AI, no
 * crawl, no write. It also checks that the API refuses the monitor's token where it must.
 */
import { groupsFromClaim, MONITOR_EMAIL, MONITOR_GROUP } from '@jobdeputy/shared/auth';
import { type CheckResult, type Fetch, REQUEST_TIMEOUT_MS } from './checks.js';

/** What the command asks of AWS; the runner passes the SDK's, the tests a fake. */
export interface MonitorAws {
  /** The stack's outputs, by key. */
  outputs(stack: string): Promise<Record<string, string>>;
  /** The SecureString's value, decrypted. */
  password(parameter: string): Promise<string>;
  /** An access token from the admin flow (`ADMIN_USER_PASSWORD_AUTH`). */
  signIn(input: {
    userPoolId: string;
    clientId: string;
    username: string;
    password: string;
  }): Promise<string>;
}

export interface MonitorRun {
  readonly results: CheckResult[];
  /** Set when the run stopped because the role may not yet read the password or sign in. */
  readonly skipped?: string;
}

/** The outputs the monitor needs (infra/lib/cell-stack.ts). */
export const MONITOR_OUTPUTS = [
  'ApiUrl',
  'UserPoolId',
  'MonitorClientId',
  'MonitorPasswordParameter',
] as const;

/** IAM's refusals, by the error name each service uses. */
const ACCESS_DENIED = new Set(['AccessDenied', 'AccessDeniedException']);

export function isAccessDenied(error: unknown): boolean {
  return ACCESS_DENIED.has((error as { name?: string } | null)?.name ?? '');
}

const pass = (name: string, detail: string): CheckResult => ({ name, ok: true, detail });
const fail = (name: string, detail: string): CheckResult => ({ name, ok: false, detail });
/** Only the error's name and message: never a token or password (none is ever in them). */
const errorText = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/** A token's claims, read without verifying (the API verifies it). */
export function tokenClaims(token: string): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

type Shape = (body: Record<string, unknown>, ctx: { userId: string }) => string[];

const isNumber = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** The reads, each with what its answer must hold. All on `MONITOR_ROUTES`. */
export const MONITOR_READS: readonly { route: string; path: string; shape: Shape }[] = [
  {
    route: 'GET /me',
    path: '/me',
    shape: (b, { userId }) => [
      b.userId === userId ? '' : `userId is ${JSON.stringify(b.userId)}, not the token's`,
      b.email === MONITOR_EMAIL ? '' : `email is ${JSON.stringify(b.email)}`,
      typeof b.homeCell === 'string' && b.homeCell !== '' ? '' : 'no homeCell',
    ],
  },
  {
    route: 'GET /me/profile',
    path: '/me/profile',
    shape: (b) => [
      isNumber(b.version) ? '' : 'no version',
      Array.isArray(b.skills) ? '' : 'no skills list',
      b.email === undefined || b.email === MONITOR_EMAIL ? '' : 'another email',
    ],
  },
  {
    route: 'GET /me/jobs',
    path: '/me/jobs',
    shape: (b) => [Array.isArray(b.jobs) ? '' : 'no jobs list'],
  },
  {
    route: 'GET /me/crawl-settings',
    path: '/me/crawl-settings',
    shape: (b) => [
      isNumber(b.dailyLimit) ? '' : 'no dailyLimit',
      isNumber(b.usedToday) ? '' : 'no usedToday',
      isNumber(b.version) ? '' : 'no version',
    ],
  },
  {
    route: 'GET /me/ai-settings',
    path: '/me/ai-settings',
    shape: (b) => [
      typeof b.defaultSource === 'string' ? '' : 'no defaultSource',
      isNumber(b.version) ? '' : 'no version',
    ],
  },
];

async function call(
  fetchImpl: Fetch,
  url: string,
  token: string,
  method = 'GET',
): Promise<{ status: number; body: unknown }> {
  const res = await fetchImpl(url, {
    method,
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = undefined;
  }
  return { status: res.status, body };
}

/** One read: 200, JSON, and the shape its route promises. */
export async function checkRead(
  api: string,
  token: string,
  userId: string,
  read: (typeof MONITOR_READS)[number],
  fetchImpl: Fetch,
): Promise<CheckResult> {
  const name = read.route;
  const url = `${api}${read.path}`;
  try {
    const { status, body } = await call(fetchImpl, url, token);
    if (status !== 200) return fail(name, `gave ${status}`);
    if (typeof body !== 'object' || body === null) return fail(name, 'gave 200 but no JSON object');
    const problems = read.shape(body as Record<string, unknown>, { userId }).filter(Boolean);
    if (problems.length > 0) return fail(name, `unexpected answer: ${problems.join('; ')}`);
    return pass(name, '200, as expected');
  } catch (error) {
    return fail(name, `failed: ${errorText(error)}`);
  }
}

/**
 * The API's refusals, live: `DELETE /me` says `monitor-account` (sent with no confirmation, so even
 * a broken guard deletes nothing), and a read off the monitor's list is refused (401).
 */
export async function checkRefusals(
  api: string,
  token: string,
  fetchImpl: Fetch,
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const del = 'DELETE /me is refused';
  try {
    const { status, body } = await call(fetchImpl, `${api}/me`, token, 'DELETE');
    const code = (body as { code?: unknown } | undefined)?.code;
    results.push(
      status === 403 && code === 'monitor-account'
        ? pass(del, '403 monitor-account')
        : fail(del, `gave ${status} ${JSON.stringify(code ?? null)}, not 403 "monitor-account"`),
    );
  } catch (error) {
    results.push(fail(del, `failed: ${errorText(error)}`));
  }
  const off = 'A route off its list is refused';
  try {
    const { status } = await call(fetchImpl, `${api}/me/documents`, token);
    results.push(
      status === 401
        ? pass(off, '401 on GET /me/documents')
        : fail(off, `GET /me/documents gave ${status}, not 401`),
    );
  } catch (error) {
    results.push(fail(off, `failed: ${errorText(error)}`));
  }
  return results;
}

/**
 * Everything, in order: the stack's outputs, the password, the sign-in, the token, the reads and
 * the refusals. With `skipOnAccessDenied`, a role not yet allowed to read the password or sign in
 * stops the run as skipped (decision 0029's maintainer steps), not failed.
 */
export async function runMonitorChecks(options: {
  stack: string;
  aws: MonitorAws;
  fetch?: Fetch;
  skipOnAccessDenied?: boolean;
}): Promise<MonitorRun> {
  const { stack, aws, skipOnAccessDenied = false } = options;
  const fetchImpl = options.fetch ?? fetch;
  const results: CheckResult[] = [];
  const denied = (step: string, error: unknown): MonitorRun | undefined => {
    if (!isAccessDenied(error) || !skipOnAccessDenied) return undefined;
    return {
      results,
      skipped: `The deploy role may not ${step} yet: the maintainer's step in decision 0029 grants it (${(error as Error).name}).`,
    };
  };

  let outputs: Record<string, string>;
  try {
    outputs = await aws.outputs(stack);
  } catch (error) {
    return { results: [fail('Stack outputs', `${stack}: ${errorText(error)}`)] };
  }
  const missing = MONITOR_OUTPUTS.filter((key) => !outputs[key]);
  if (missing.length > 0) {
    return {
      results: [fail('Stack outputs', `${stack} has no ${missing.join(', ')}: no monitor here?`)],
    };
  }
  results.push(pass('Stack outputs', `${stack} has a monitor client and password parameter`));
  const api = (outputs.ApiUrl as string).replace(/\/+$/, '');
  const parameter = outputs.MonitorPasswordParameter as string;

  let password: string;
  try {
    password = await aws.password(parameter);
    if (!password) throw new Error('the parameter is empty');
  } catch (error) {
    const skip = denied(`read ${parameter}`, error);
    if (skip) return skip;
    results.push(fail('Monitor password', `${parameter}: ${errorText(error)}`));
    return { results };
  }
  results.push(pass('Monitor password', `read from ${parameter}`));

  let token: string;
  try {
    token = await aws.signIn({
      userPoolId: outputs.UserPoolId as string,
      clientId: outputs.MonitorClientId as string,
      username: MONITOR_EMAIL,
      password,
    });
  } catch (error) {
    const skip = denied('sign in through the admin flow', error);
    if (skip) return skip;
    results.push(fail('Monitor sign-in', errorText(error)));
    return { results };
  }

  const claims = tokenClaims(token);
  const groups = groupsFromClaim(claims['cognito:groups']);
  const userId = typeof claims.sub === 'string' ? claims.sub : '';
  if (claims.client_id !== outputs.MonitorClientId || !groups.includes(MONITOR_GROUP) || !userId) {
    results.push(
      fail(
        'Monitor sign-in',
        `the token is not the monitor's (client ${String(claims.client_id)}, groups ${groups.join(' ') || 'none'})`,
      ),
    );
    return { results };
  }
  results.push(pass('Monitor sign-in', `signed in as ${MONITOR_EMAIL} through its own client`));

  for (const read of MONITOR_READS) {
    results.push(await checkRead(api, token, userId, read, fetchImpl));
  }
  results.push(...(await checkRefusals(api, token, fetchImpl)));
  return { results };
}
