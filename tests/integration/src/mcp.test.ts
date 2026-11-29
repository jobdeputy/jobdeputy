import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  callApi,
  createTestUser,
  region,
  stackName,
  stackOutputs,
  type TestUser,
} from './stack.js';

/**
 * #122 (decision 0023): the deployed MCP server. Its routes are open at API Gateway, so the
 * Lambda's own token check, the 401 that says where to sign in, and the tools reading the
 * caller's own data through the app's routes are proven here. The protocol details are
 * unit-tested (apps/api/test/mcp.test.ts). On dev stacks the server also accepts the tests'
 * client, whose tokens these use.
 */
let api: string;
let outputs: Record<string, string>;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  outputs = await stackOutputs();
  api = outputs.ApiUrl ?? '';
  [alice, bob] = await Promise.all([createTestUser(outputs), createTestUser(outputs)]);
});

afterAll(async () => {
  await Promise.allSettled([alice?.delete(), bob?.delete()]);
});

/** One JSON-RPC call to /mcp, as Claude sends it (JSON, and it takes an event stream too). */
async function mcp(token: string | undefined, method: string, params: unknown = {}) {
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
    if (res.status === 429 && attempt < 5) {
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      continue;
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {}
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON-RPC answers.
    return { status: res.status, headers: res.headers, body: body as any };
  }
}

describe('the MCP server (#122, deployed)', () => {
  it('says where to sign in: this API, and the pool as the authorization server', async () => {
    const metadata = await callApi(
      api,
      'GET',
      '.well-known/oauth-protected-resource/mcp',
      undefined,
    );
    expect(metadata.status).toBe(200);
    expect(metadata.body).toMatchObject({
      resource: new URL('mcp', api).toString(),
      authorization_servers: [`https://cognito-idp.${region}.amazonaws.com/${outputs.UserPoolId}`],
    });
    expect(outputs.McpClientId).toMatch(/^[a-z0-9]+$/);
  });

  it('refuses a call without a valid token, naming the metadata', async () => {
    const unsigned = await mcp(undefined, 'tools/list');
    expect(unsigned.status).toBe(401);
    expect(unsigned.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${new URL('.well-known/oauth-protected-resource/mcp', api)}"`,
    );
    const forged = await mcp(`${alice.accessToken.slice(0, -4)}AAAA`, 'tools/list');
    expect(forged.status).toBe(401);
    expect(forged.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('starts, lists its tools, and reads only the caller’s own data', async () => {
    const init = await mcp(alice.accessToken, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'integration', version: '1' },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe('jobdeputy');

    const list = await mcp(alice.accessToken, 'tools/list');
    expect(list.body.result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
      'get_overview',
      'get_profile',
      'list_applications',
      'list_matches',
      'list_resumes',
      'set_application_stage',
    ]);

    const call = async (name: string) => {
      const res = await mcp(alice.accessToken, 'tools/call', { name, arguments: {} });
      expect(res.status, name).toBe(200);
      expect(res.body.result.isError, `${name}: ${res.body.result.content?.[0]?.text}`).toBeFalsy();
      return JSON.parse(res.body.result.content[0].text);
    };
    // Another person's saved profile is theirs alone: Alice's, not saved yet, shows her sign-in
    // email (GET /me/profile's own).
    const saved = await callApi(api, 'PUT', 'me/profile', bob.accessToken, {
      version: 0,
      firstName: 'Bob',
      lastName: 'Other',
    });
    expect(saved.status).toBe(200);
    const own = await call('get_profile');
    expect(own).toMatchObject({ version: 0, email: alice.email });
    expect(own.firstName).toBeUndefined();
    expect(await call('list_matches')).toBeTypeOf('object');
    expect((await call('list_applications')).jobs).toEqual([]);
    // A saved profile: the item itself, read with the MCP server's own grants.
    const mine = await callApi(api, 'PUT', 'me/profile', alice.accessToken, {
      version: 0,
      firstName: 'Ada',
      lastName: 'Lovelace',
    });
    expect(mine.status).toBe(200);
    expect(await call('get_profile')).toMatchObject({ version: 1, firstName: 'Ada' });
    expect((await call('list_resumes')).documents).toEqual([]);
    // #122: where Alice stands, from the same reads (a new account: nothing yet, next steps).
    const view = await call('get_overview');
    expect(view).toMatchObject({
      plan: 'Free',
      resumes: { count: 0, defaultReady: false },
      matches: { count: 0 },
      applications: { count: 0 },
      searches: { running: 0 },
    });
    expect(view.nextSteps.length).toBeGreaterThan(0);
  });

  // #122 write tools: the stage change's own transaction, on the deployed grants (the job, its
  // audit entry, the APPLIED# usage item), for the caller's own job only.
  it('moves the caller’s own job through its stages, and never another person’s', async () => {
    const userId = (token: string): string =>
      JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()).sub;
    const jobId = 'c'.repeat(32);
    const now = new Date().toISOString();
    const db = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
    await db.send(
      new PutCommand({
        TableName: `${stackName()}-jobs`,
        Item: {
          userId: userId(alice.accessToken),
          jobId,
          type: 'job',
          dedupeKey: 'url:https://example.com/mcp-role',
          title: 'MCP Role',
          jobUrl: 'https://example.com/mcp-role',
          companyKey: 'site:example.com',
          companyName: 'Example Test Co',
          locations: [],
          contentHash: 'seeded',
          extraction: { method: 'schema_org', version: 1 },
          firstCrawlId: 'c',
          lastCrawlId: 'c',
          firstSeenAt: now,
          lastSeenAt: now,
          status: 'new',
          starred: false,
          createdAt: now,
          updatedAt: now,
          schemaVersion: 1,
        },
      }),
    );
    const move = async (token: string, stage: string, from: string) =>
      (
        await mcp(token, 'tools/call', {
          name: 'set_application_stage',
          arguments: { jobId, stage, from },
        })
      ).body.result;

    const applied = await move(alice.accessToken, 'applied', 'new');
    expect(applied.isError, applied.content?.[0]?.text).toBeFalsy();
    expect(JSON.parse(applied.content[0].text)).toMatchObject({ jobId, status: 'applied' });
    const interviewing = await move(alice.accessToken, 'interviewing', 'applied');
    expect(JSON.parse(interviewing.content[0].text)).toMatchObject({ status: 'interviewing' });
    // The same change again (a retry): it's where it was asked to be, so not an error.
    const again = await move(alice.accessToken, 'interviewing', 'applied');
    expect(again.isError, again.content?.[0]?.text).toBeFalsy();
    // As the app shows it.
    const job = await callApi(api, 'GET', `me/jobs/${jobId}`, alice.accessToken);
    expect(job.body.status).toBe('interviewing');
    // Bob can't reach Alice's job: his own data only.
    const theirs = await move(bob.accessToken, 'rejected', 'interviewing');
    expect(theirs.isError).toBe(true);
    expect((await callApi(api, 'GET', `me/jobs/${jobId}`, alice.accessToken)).body.status).toBe(
      'interviewing',
    );
  });
});
