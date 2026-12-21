import {
  CognitoIdentityProviderClient,
  DescribeUserPoolCommand,
  ListUsersCommand,
  ListUsersInGroupCommand,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { AccountRepository, DELETION_SK, documentClient, type UserTable } from '@jobdeputy/db';
import { createLogger, TEST_USERS_GROUP } from '@jobdeputy/shared';
import type { Context } from 'aws-lambda';

const logger = createLogger('test-data-reaper');

/** Logins created by the integration tests' createTestUser(). */
export const TEST_LOGIN = /^it-[0-9a-f-]{36}@example\.com$/;
export const TEST_LOGIN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Safety cap: a surprising number means something else is wrong; stop and alert via logs. */
export const MAX_REQUESTS_PER_RUN = 200;

export interface Login {
  userId: string;
  username: string;
  email?: string;
  createdAt: Date;
}

/** #303: a pool, and the most logins it should hold (DEV_POOL_MAX_LOGINS). */
export interface PoolLimit {
  name: string;
  userPoolId: string;
  max: number;
}

export interface ReaperDeps {
  /** The pools whose size is checked. */
  pools: PoolLimit[];
  /** How many logins a pool holds (Cognito's own estimate). */
  countLogins: (userPoolId: string) => Promise<number>;
  /** Only members of the integration-tests group: real accounts are never even listed. */
  listTestLogins: () => Promise<Login[]>;
  /** Whether a login with this user ID (Cognito sub) still exists. */
  loginExists: (userId: string) => Promise<boolean>;
  /** Every userId with data, and the userIds that already have a deletion request. */
  scanDataOwners: () => Promise<{ owners: Set<string>; marked: Set<string> }>;
  requestDeletion: (userId: string, username: string) => Promise<void>;
  now: () => Date;
}

export interface ReaperResult {
  staleTestLogins: number;
  orphanedAccounts: number;
}

/**
 * Leftovers mean something leaked (a test run died, or a login was deleted by hand).
 * Deletion is already requested when this is thrown; the error makes the reaper's
 * alarm email the maintainers (docs/runbooks/alarms.md).
 */
export class LeftoversFoundError extends Error {
  override name = 'LeftoversFoundError';
}

/**
 * #303: a pool holds more logins than it should: something is making them. Thrown so the
 * reaper's alarm emails the maintainers, days before Cognito's free monthly users run out.
 */
export class TooManyLoginsError extends Error {
  override name = 'TooManyLoginsError';
}

/**
 * Dev stacks only (T13). Requests deletion (T12) for test logins older than a day, and
 * for data whose login no longer exists. It never deletes anything itself. #303: then checks how
 * many logins each pool holds.
 */
export async function reap(deps: ReaperDeps): Promise<ReaperResult> {
  const now = deps.now().getTime();
  // Both conditions: in the test group AND a test address (defence in depth).
  const staleTest = (await deps.listTestLogins()).filter(
    (l) =>
      l.email !== undefined &&
      TEST_LOGIN.test(l.email) &&
      now - l.createdAt.getTime() > TEST_LOGIN_MAX_AGE_MS,
  );

  const { owners, marked } = await deps.scanDataOwners();
  const orphaned: string[] = [];
  for (const id of owners) {
    if (!marked.has(id) && !(await deps.loginExists(id))) orphaned.push(id);
  }

  const requests = [
    ...staleTest.map((l) => ({ userId: l.userId, username: l.username })),
    // With no login left, the username only matters for sign-out, which then finds nobody.
    ...orphaned.map((id) => ({ userId: id, username: id })),
  ];
  if (requests.length > MAX_REQUESTS_PER_RUN) {
    throw new Error(
      `Refusing ${requests.length} deletion requests in one run (cap ${MAX_REQUESTS_PER_RUN})`,
    );
  }
  for (const r of requests) await deps.requestDeletion(r.userId, r.username);

  const result = { staleTestLogins: staleTest.length, orphanedAccounts: orphaned.length };
  logger.info('Reaper finished', { ...result });
  const leftovers =
    requests.length > 0
      ? `Requested deletion of ${result.staleTestLogins} stale test login(s) and ${result.orphanedAccounts} orphaned account(s).`
      : undefined;
  const tooMany = await poolsOverLimit(deps);
  // One error for both, so neither hides the other in the log.
  if (tooMany) throw new TooManyLoginsError([tooMany, leftovers].filter(Boolean).join(' '));
  if (leftovers) throw new LeftoversFoundError(leftovers);
  return result;
}

/** Which pools hold more logins than they should, in words; undefined when none does. */
async function poolsOverLimit(
  deps: Pick<ReaperDeps, 'pools' | 'countLogins'>,
): Promise<string | undefined> {
  const over: string[] = [];
  for (const { name, userPoolId, max } of deps.pools) {
    const logins = await deps.countLogins(userPoolId);
    logger.info('Logins in a user pool', { pool: name, logins, max });
    if (logins > max) over.push(`${name} has ${logins} logins (at most ${max} expected).`);
  }
  return over.length > 0 ? over.join(' ') : undefined;
}

/** Every member of the test group, page by page (Cognito returns at most 60 at a time). */
export async function listTestLogins(
  cognito: Pick<CognitoIdentityProviderClient, 'send'>,
  userPoolId: string,
): Promise<Login[]> {
  const logins: Login[] = [];
  let token: string | undefined;
  do {
    const page = await cognito.send(
      new ListUsersInGroupCommand({
        UserPoolId: userPoolId,
        GroupName: TEST_USERS_GROUP,
        ...(token ? { NextToken: token } : {}),
      }),
    );
    for (const u of page.Users ?? []) {
      const login = toLogin(u);
      if (login) logins.push(login);
    }
    token = page.NextToken;
  } while (token);
  return logins;
}

function toLogin(u: UserType): Login | undefined {
  const attr = (name: string) => u.Attributes?.find((a) => a.Name === name)?.Value;
  const sub = attr('sub');
  if (!sub || !u.Username || !u.UserCreateDate) return undefined;
  const email = attr('email');
  return {
    userId: sub,
    username: u.Username,
    ...(email ? { email } : {}),
    createdAt: u.UserCreateDate,
  };
}

function defaultDeps(): ReaperDeps {
  const { USERS_TABLE_NAME, USER_TABLES, USER_POOL_ID, POOL_LIMITS } = process.env;
  if (!USERS_TABLE_NAME || !USER_TABLES || !USER_POOL_ID || !POOL_LIMITS)
    throw new Error('Reaper environment is incomplete');
  const tables = JSON.parse(USER_TABLES) as UserTable[];
  const client = documentClient();
  const cognito = new CognitoIdentityProviderClient({});
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  return {
    now: () => new Date(),
    pools: JSON.parse(POOL_LIMITS) as PoolLimit[],
    countLogins: async (userPoolId) => {
      const { UserPool } = await cognito.send(
        new DescribeUserPoolCommand({ UserPoolId: userPoolId }),
      );
      // Missing would read as "fine" forever: fail, so the alarm says the check is broken.
      if (UserPool?.EstimatedNumberOfUsers === undefined) {
        throw new Error('Cognito gave no number of users');
      }
      return UserPool.EstimatedNumberOfUsers;
    },
    listTestLogins: () => listTestLogins(cognito, USER_POOL_ID),
    loginExists: async (userId) => {
      const page = await cognito.send(
        new ListUsersCommand({ UserPoolId: USER_POOL_ID, Filter: `sub = "${userId}"`, Limit: 1 }),
      );
      return (page.Users ?? []).length > 0;
    },
    scanDataOwners: async () => {
      const owners = new Set<string>();
      const marked = new Set<string>();
      for (const table of tables) {
        let startKey: Record<string, unknown> | undefined;
        do {
          const page = await client.send(
            new ScanCommand({
              TableName: table.name,
              ProjectionExpression: '#pk, #sk',
              ExpressionAttributeNames: { '#pk': 'userId', '#sk': table.sortKey },
              ...(startKey ? { ExclusiveStartKey: startKey } : {}),
            }),
          );
          for (const item of page.Items ?? []) {
            const id = String(item.userId);
            if (item[table.sortKey] === DELETION_SK) marked.add(id);
            else owners.add(id);
          }
          startKey = page.LastEvaluatedKey;
        } while (startKey);
      }
      return { owners, marked };
    },
    requestDeletion: async (userId, username) => {
      await account.requestDeletion(userId, username);
    },
  };
}

let deps: ReaperDeps | undefined;

export async function handler(_event: unknown, context: Context): Promise<ReaperResult> {
  logger.addContext(context);
  deps ??= defaultDeps();
  return reap(deps);
}
