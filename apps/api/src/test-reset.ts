import { S3Client } from '@aws-sdk/client-s3';
import {
  AccountRepository,
  documentClient,
  eraseUserFiles,
  eraseUserItems,
  type UserTable,
} from '@jobdeputy/db';
import {
  callerFromEvent,
  createLogger,
  groupsFromClaim,
  type HttpResponse,
  isFixedTestAccount,
  json,
  problem,
  setRequestKeys,
  TEST_USERS_GROUP,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { z } from 'zod';
import { cognitoEmailLookup } from './cognito.js';

const logger = createLogger('api-test-reset');

export interface TestResetDeps {
  /** The stage this function runs in. It exists only on dev; anything else refuses. */
  stage: string;
  /** The login's verified email; undefined once the login is gone. */
  emailOf: (username: string) => Promise<string | undefined>;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  /** Deletes every item under the user in every user table; returns the count. */
  eraseItems: (userId: string) => Promise<number>;
  /** Deletes every file under the user's two prefixes; returns the count. */
  eraseFiles: (userId: string) => Promise<number>;
}

const userTables = z.array(z.object({ name: z.string().min(1), sortKey: z.string().min(1) }));

function defaultDeps(): TestResetDeps {
  const { STAGE, USER_POOL_ID, USERS_TABLE_NAME, USER_TABLES, DOCUMENTS_BUCKET_NAME } = process.env;
  if (!STAGE || !USER_POOL_ID || !USERS_TABLE_NAME || !USER_TABLES || !DOCUMENTS_BUCKET_NAME) {
    throw new Error(
      'STAGE, USER_POOL_ID, USERS_TABLE_NAME, USER_TABLES, and DOCUMENTS_BUCKET_NAME must be set',
    );
  }
  const tables: UserTable[] = userTables.parse(JSON.parse(USER_TABLES));
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  const s3 = new S3Client({});
  return {
    stage: STAGE,
    emailOf: cognitoEmailLookup(USER_POOL_ID),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    eraseItems: (userId) => eraseUserItems(client, tables, userId),
    eraseFiles: (userId) => eraseUserFiles(s3, DOCUMENTS_BUCKET_NAME, userId),
  };
}

/**
 * #232: POST /test/reset wipes the caller's own data so the next integration test file starts
 * from a brand-new account, without making a new login (each counts as a Cognito monthly user).
 * Dev only (never built in prod), and only for the fixed test accounts in the test-users group.
 * The user is always the token's `sub`; nothing in the request can name another.
 */
export async function route(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: TestResetDeps,
): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  // Defence in depth: the route is only built on dev, but refuse if it ever runs elsewhere.
  if (deps.stage !== 'dev') return problem(404, 'Not found', { requestId });
  const caller = callerFromEvent(event);
  if (!caller) return problem(401, 'Unauthorized', { requestId });
  const forbidden = () =>
    problem(403, 'Forbidden', {
      detail: 'Only the fixed integration-test accounts can reset their data.',
      code: 'not-a-test-account',
      requestId,
    });
  const groups = groupsFromClaim(event.requestContext.authorizer?.jwt?.claims?.['cognito:groups']);
  if (!groups.includes(TEST_USERS_GROUP)) return forbidden();
  const email = await deps.emailOf(caller.username);
  if (email === undefined || !isFixedTestAccount(email)) return forbidden();
  // A fixed account is never deleted; if one is, leave the deletion worker to it.
  if (await deps.isBeingDeleted(caller.userId)) {
    return problem(409, 'Account is being deleted', { code: 'account-deleted', requestId });
  }

  const items = await deps.eraseItems(caller.userId);
  const files = await deps.eraseFiles(caller.userId);
  logger.info('Test account reset', { userId: caller.userId, items, files });
  return json(200, { items, files });
}

let deps: TestResetDeps | undefined;

export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  context: Context,
): Promise<HttpResponse> {
  logger.addContext(context);
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    deps ??= defaultDeps();
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}
