import { randomBytes, randomUUID } from 'node:crypto';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetMalwareProtectionPlanCommand, GuardDutyClient } from '@aws-sdk/client-guardduty';
import { PREMIUM_GROUP, TEST_USERS_GROUP } from '@jobdeputy/shared';
import { cleanUpTestUser } from './cleanup.js';

/**
 * Finds the stack under test by name:
 * JD_STACK, or jobdeputy-dev-<JD_OWNER>-iad for a personal stack.
 * AWS credentials come from the normal chain (for example AWS_PROFILE=jobdeputy-dev-iad).
 */
export function stackName(): string {
  if (process.env.JD_STACK) return process.env.JD_STACK;
  if (process.env.JD_OWNER) return `jobdeputy-dev-${process.env.JD_OWNER}-iad`;
  throw new Error('Set JD_STACK or JD_OWNER to choose the stack under test.');
}

export const region = process.env.AWS_REGION ?? 'us-east-1';

export async function stackOutputs(): Promise<Record<string, string>> {
  const cfn = new CloudFormationClient({ region });
  const res = await cfn.send(new DescribeStacksCommand({ StackName: stackName() }));
  const outputs = res.Stacks?.[0]?.Outputs ?? [];
  return Object.fromEntries(outputs.map((o) => [o.OutputKey ?? '', o.OutputValue ?? '']));
}

/** A Cognito prefix domain in this Region (`jobdeputy-<id>.auth.<region>.amazoncognito.com`). */
export const PREFIX_SIGN_IN_URL = new RegExp(
  `^https://[a-z0-9-]+\\.auth\\.${region}\\.amazoncognito\\.com$`,
);

/**
 * Where managed login must be for this stack (#54, #111): `https://<SignInDomain>` where the
 * stack serves its custom domain (the site's cell), the pool's prefix domain elsewhere.
 */
export function signInUrlPattern(outputs: Record<string, string>): RegExp {
  if (!outputs.SignInDomain) return PREFIX_SIGN_IN_URL;
  return new RegExp(`^https://${outputs.SignInDomain.replaceAll('.', '\\.')}$`);
}

export interface TestUser {
  email: string;
  accessToken: string;
  /** Signs in again (a fresh auth_time), for example before deleting the account. */
  signIn: () => Promise<string>;
  /**
   * Deletes the account through `DELETE /me`, so all its data goes (T12). If that fails,
   * the login is still removed and the run fails loudly (T13): see cleanup.ts.
   */
  delete: () => Promise<void>;
}

/**
 * A throwaway, already-confirmed user (no email is sent), signed in through the
 * IAM-only admin flow of the dev `integration-tests` client. Always call delete().
 */
export async function createTestUser(
  outputs: Record<string, string>,
  options: { premium?: boolean } = {},
): Promise<TestUser> {
  const cognito = new CognitoIdentityProviderClient({ region });
  const UserPoolId = outputs.UserPoolId;
  const ClientId = outputs.TestsClientId;
  if (!UserPoolId || !ClientId) throw new Error('Stack has no UserPoolId or TestsClientId output');
  const email = `it-${randomUUID()}@example.com`;
  const password = `${randomBytes(18).toString('base64url')}-Aa1`;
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
  /** Returns false if the user did not exist. */
  const adminDelete = async (): Promise<boolean> => {
    try {
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId, Username: email }));
      return true;
    } catch (error) {
      if ((error as Error).name === 'UserNotFoundException') return false;
      throw error;
    }
  };
  const signIn = async () => {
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
  };
  const deleteAccount = async () => {
    await cleanUpTestUser({
      deleteViaApi: async () =>
        (
          await callApi(outputs.ApiUrl ?? '', 'DELETE', 'me', await signIn(), {
            confirm: 'delete my account',
          })
        ).status,
      adminDelete,
    });
  };
  try {
    // Marks it as a test user: the dev reaper only ever looks inside this group (T13).
    await cognito.send(
      new AdminAddUserToGroupCommand({
        UserPoolId,
        Username: email,
        GroupName: TEST_USERS_GROUP,
      }),
    );
    if (options.premium) {
      // #74: before the first sign-in, so the token already carries the group.
      await cognito.send(
        new AdminAddUserToGroupCommand({ UserPoolId, Username: email, GroupName: PREMIUM_GROUP }),
      );
    }
    await cognito.send(
      new AdminSetUserPasswordCommand({
        UserPoolId,
        Username: email,
        Password: password,
        Permanent: true,
      }),
    );
    return { email, accessToken: await signIn(), signIn, delete: deleteAccount };
  } catch (error) {
    await adminDelete().catch(() => undefined);
    throw error;
  }
}

/** Files uploaded before a new stack's GuardDuty plan is ACTIVE are never scanned. */
export async function waitForMalwareScanning(outputs: Record<string, string>): Promise<void> {
  // #1228: a contributor's stack has a stand-in, ready as soon as the stack is.
  if (outputs.MalwareScan === 'stand-in') return;
  const guardduty = new GuardDutyClient({ region });
  await waitFor(
    async () => {
      const plan = await guardduty.send(
        new GetMalwareProtectionPlanCommand({
          MalwareProtectionPlanId: outputs.MalwareProtectionPlanId,
        }),
      );
      return plan.Status === 'ACTIVE' ? true : undefined;
    },
    { timeoutMs: 300_000, intervalMs: 5_000 },
  );
}

/** Starts a résumé upload and posts the file with the presigned form. */
export async function uploadDocument(
  api: string,
  user: Pick<TestUser, 'accessToken'>,
  fileName: string,
  contentType: string,
  bytes: Uint8Array,
  formType = contentType,
): Promise<{ documentId: string; s3Status: number }> {
  const started = await callApi(api, 'POST', 'me/documents', user.accessToken, {
    fileName,
    contentType,
  });
  if (started.status !== 201) throw new Error(`Upload start failed: ${started.status}`);
  const form = new FormData();
  for (const [k, v] of Object.entries(started.body.upload.fields as Record<string, string>)) {
    form.append(k, k === 'Content-Type' ? formType : v);
  }
  form.append('file', new Blob([bytes], { type: formType }), fileName);
  const s3 = await fetch(started.body.upload.url, { method: 'POST', body: form });
  return { documentId: started.body.document.documentId as string, s3Status: s3.status };
}

export interface ApiResponse {
  status: number;
  contentType: string | null;
  // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON responses.
  body: any;
}

/** Calls the API with a bearer token (or none). */
export async function callApi(
  baseUrl: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  token: string | undefined,
  body?: unknown,
): Promise<ApiResponse> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(new URL(path, baseUrl), {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    // API Gateway's own throttle (dev stacks: 5 requests a second, burst 10), never the app's
    // limits (those are problem+json with a code, and tests check them): wait, then send again.
    // It refused the request before the API saw it, so sending again is safe, writes included.
    const throttled =
      res.status === 429 &&
      (parsed as { message?: unknown } | null)?.message === 'Too Many Requests';
    if (!throttled || attempt >= THROTTLE_TRIES) {
      return { status: res.status, contentType: res.headers.get('content-type'), body: parsed };
    }
    await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
  }
}

/**
 * Sends of one call while API Gateway throttles it: about 11 s of waiting in all. It was 5 sends
 * (4 s) while one test file ran at a time; three files now share the stack's limit (#622), so a
 * call may wait behind another file's burst.
 */
export const THROTTLE_TRIES = 8;

export async function waitFor<T>(
  check: () => Promise<T | undefined>,
  {
    timeoutMs,
    intervalMs = 2_000,
    describe,
  }: {
    timeoutMs: number;
    intervalMs?: number;
    /** What was last seen, added to the timeout's message (so a CI failure says where it stood). */
    describe?: () => string;
  },
): Promise<T> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const value = await check();
    if (value !== undefined) return value;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs} ms${describe ? `: last seen ${describe()}` : ''}`);
}

/** #122: one JSON-RPC call to the MCP server's /mcp, as Claude sends it (JSON, and it takes an event stream too). */
export async function callMcp(
  api: string,
  token: string | undefined,
  method: string,
  params: unknown = {},
  /** Off where a test checks the per-minute refusal itself (grants.test.ts). */
  options: { retryRateLimited?: boolean } = {},
) {
  const retryRateLimited = options.retryRateLimited ?? true;
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(new URL('mcp', api), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const text = await res.text();
    // API Gateway's own throttle (dev stacks): send again, as callApi does.
    if (res.status === 429 && attempt < THROTTLE_TRIES) {
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      continue;
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {}
    // The grant's calls per minute (#237): the suite calls tools faster than an assistant would,
    // so it does what the refusal tells an assistant to do: wait as long as it says, then again.
    const refused = (
      body as {
        result?: { structuredContent?: { error?: { code?: string; retryAfter?: number } } };
      }
    )?.result?.structuredContent?.error;
    if (retryRateLimited && refused?.code === 'rate_limited' && attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, ((refused.retryAfter ?? 5) + 1) * 1000));
      continue;
    }
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON-RPC answers.
    return { status: res.status, headers: res.headers, body: body as any };
  }
}
