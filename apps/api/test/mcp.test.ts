import { AgentDayLimitError, ConcurrentUpdateError, GrantGuardError } from '@jobdeputy/db';
import { CRAWL_ERRORS, type HttpResponse, problem } from '@jobdeputy/shared';
import { bridgesFor } from '@jobdeputy/shared/bridges';
import { type GrantAction, MCP_TOOL_ACTIONS } from '@jobdeputy/shared/grants';
import type { APIGatewayProxyEventV2, APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import type { Decision } from '../src/authorize.js';
import { CatalogUnavailableError } from '../src/catalog-search.js';
import {
  agentRatingsAudit,
  agentReadAudit,
  isTokenFault,
  limitSeconds,
  type McpDeps,
  refusedToolCall,
  route,
  verifyToken,
} from '../src/mcp.js';
import { overview, pageUrl } from '../src/mcp-overview.js';

const DOMAIN = 'abc123.execute-api.us-east-1.amazonaws.com';
const CLAIMS = {
  sub: 'user-1',
  username: 'user-1-n',
  client_id: 'mcp-client',
  scope: 'openid email',
};

function event(
  routeKey: string,
  { token, body }: { token?: string; body?: unknown } = {},
): APIGatewayProxyEventV2 {
  return {
    routeKey,
    rawPath: routeKey.split(' ')[1],
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    isBase64Encoded: false,
    requestContext: { domainName: DOMAIN, requestId: 'req-1' },
  } as unknown as APIGatewayProxyEventV2;
}

const ok = (body: unknown): HttpResponse => ({
  statusCode: 200,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

function deps(over: Partial<McpDeps> = {}) {
  const seen: APIGatewayProxyEventV2WithJWTAuthorizer[] = [];
  const api = (body: unknown) =>
    vi.fn(async (e: APIGatewayProxyEventV2WithJWTAuthorizer) => {
      seen.push(e);
      return ok(body);
    });
  const d: McpDeps = {
    verify: async (token) => (token === 'good' ? CLAIMS : undefined),
    issuer: () => 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_pool',
    resource: `https://${DOMAIN}/mcp`,
    profile: api({ version: 1, firstName: 'Ada' }),
    jobs: api({ companies: [] }),
    searchCatalog: vi.fn(async () => ({ jobs: [], total: 0, countries: ['US'] })),
    documents: api({ documents: [] }),
    crawls: api({ crawls: [] }),
    tailoring: api({ tailorings: [] }),
    setStage: vi.fn(async () => ok({ jobId: 'j', status: 'interviewing' })),
    addSkill: vi.fn(async () => ok({ version: 2, skills: ['Go'] })),
    saveSkillAnswers: vi.fn(async () => ok({ recorded: [], cleared: [], alreadyHave: [] })),
    skillContext: vi.fn(async () => ({ answers: [], held: [] })),
    jobSkills: vi.fn(async () => []),
    preferences: {
      saveSearch: vi.fn(async (_u, input) => ok({ ...input, version: 2 })),
      createRole: vi.fn(async (_u, input) => ({
        ...ok({ ...input, roleId: 'R' }),
        statusCode: 201,
      })),
      updateRole: vi.fn(async () => ok({})),
      deleteRole: vi.fn(async () => ({ statusCode: 204, headers: {}, body: '' })),
    },
    saveRatings: vi.fn(async () => ok({ saved: ['j'], notFound: [] })),
    applicationPacket: vi.fn(async () => ok({ packetId: 'P1', instructions: 'x' })),
    tailoringPacket: vi.fn(async () => ok({ companyKey: 'greenhouse:acme', jobs: [] })),
    interviewPacket: vi.fn(async () => ok({ job: { jobId: 'j' } })),
    saveResumeDraft: vi.fn(async () => ({
      ...ok({ documentId: 'D9', status: 'queued' }),
      statusCode: 202,
    })),
    saveLetterDraft: vi.fn(async () => ({
      ...ok({ documentId: 'L9', status: 'queued' }),
      statusCode: 202,
    })),
    readPacket: vi.fn(async () => undefined),
    answerVersions: vi.fn(async () => ({ questionsVersion: 6, applicantVersion: 3 })),
    autoApply: {
      reservation: vi.fn(async () => undefined),
      release: vi.fn(async () => true),
      pause: vi.fn(async () => undefined),
    },
    saveAnswers: vi.fn(async () =>
      ok({ version: 2, entries: [], skipped: [], full: [], invalid: [] }),
    ),
    startCrawl: vi.fn(async () => ({ ...ok({ crawlId: 'c', status: 'queued' }), statusCode: 202 })),
    bringJob: vi.fn(async () => ({
      ...ok({ crawlId: 'b', status: 'queued', kind: 'paste', paste: { jobId: 'j' } }),
      statusCode: 202,
    })),
    site: 'https://app.example',
    now: () => 1_000,
    ...over,
  };
  return { d, seen };
}

/** A JSON-RPC call to `/mcp` with a good token. */
async function rpc(d: McpDeps, method: string, params: unknown = {}) {
  const res = await route(
    event('POST /mcp', { token: 'good', body: { jsonrpc: '2.0', id: 1, method, params } }),
    d,
  );
  return { res, body: res.body ? JSON.parse(res.body) : undefined };
}

describe('the MCP server (#122)', () => {
  it('says where to sign in (RFC 9728), for /mcp only', async () => {
    const { d } = deps();
    // A root document would have to name the origin as its resource: none.
    expect((await route(event('GET /.well-known/oauth-protected-resource'), d)).statusCode).toBe(
      405,
    );
    for (const key of ['GET /.well-known/oauth-protected-resource/mcp']) {
      const res = await route(event(key), d);
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({
        resource: `https://${DOMAIN}/mcp`,
        authorization_servers: ['https://cognito-idp.us-east-1.amazonaws.com/us-east-1_pool'],
        scopes_supported: ['openid', 'email'],
        bearer_methods_supported: ['header'],
        resource_name: 'JobDeputy',
      });
    }
  });

  it('answers an unsigned or bad call with a 401 that names the metadata, and nothing else', async () => {
    const { d, seen } = deps();
    const unsigned = await route(event('POST /mcp', { body: {} }), d);
    expect(unsigned.statusCode).toBe(401);
    expect(unsigned.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="https://${DOMAIN}/.well-known/oauth-protected-resource/mcp"`,
    );
    const bad = await route(event('POST /mcp', { token: 'forged', body: {} }), d);
    expect(bad.statusCode).toBe(401);
    expect(bad.headers['www-authenticate']).toContain('error="invalid_token"');
    // A token that can't be checked now (the keys can't be fetched) is our fault: a 503, never
    // "sign in again".
    const throwing = deps({ verify: async () => Promise.reject(new Error('jwks down')) });
    const down = await route(event('POST /mcp', { token: 'good', body: {} }), throwing.d);
    expect(down.statusCode).toBe(503);
    expect(down.headers['www-authenticate']).toBeUndefined();
    expect(seen).toHaveLength(0);
  });

  it('takes POST only (no event stream, no sessions)', async () => {
    const { d } = deps();
    for (const key of ['GET /mcp', 'DELETE /mcp']) {
      const res = await route(event(key, { token: 'good' }), d);
      expect(res.statusCode).toBe(405);
      expect(res.headers.allow).toBe('POST');
    }
  });

  it('starts, and lists five read-only tools', async () => {
    const { d } = deps();
    const init = await rpc(d, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.res.statusCode).toBe(200);
    expect(init.body.result.serverInfo).toMatchObject({ name: 'jobdeputy' });
    expect(init.res.headers['mcp-session-id']).toBeUndefined();

    const list = await rpc(d, 'tools/list');
    const tools = list.body.result.tools as {
      name: string;
      annotations: { readOnlyHint: boolean };
    }[];
    expect(tools.map((t) => t.name).sort()).toEqual([
      'application_packet',
      'bring_job',
      'find_jobs',
      'get_ai_key_link',
      'get_cover_letter',
      'get_interview_packet',
      'get_overview',
      'get_profile',
      'get_search',
      'get_search_settings',
      'get_tailoring',
      'get_tailoring_packet',
      'list_applications',
      'list_employer_links',
      'list_matches',
      'list_resumes',
      'list_tailorings',
      'record_application',
      'report_auto_apply_failure',
      'save_answers',
      'save_drafts',
      'save_letter_draft',
      'save_ratings',
      'save_search_settings',
      'save_skill_answers',
      'save_skills',
      'save_target_roles',
      'search_jobs',
      'set_application_stage',
    ]);
    // #244: Claude's directory refuses a tool without a title and an explicit read-only or
    // destructive hint, so every tool states all three.
    const unlabelled = (
      list.body.result.tools as {
        name: string;
        title?: string;
        annotations?: { title?: string; readOnlyHint?: unknown; destructiveHint?: unknown };
      }[]
    )
      .filter(
        (t) =>
          !(t.title ?? t.annotations?.title) ||
          typeof t.annotations?.readOnlyHint !== 'boolean' ||
          typeof t.annotations?.destructiveHint !== 'boolean',
      )
      .map((t) => t.name);
    expect(unlabelled).toEqual([]);
    // Every tool reads, but the writes (#122), which the assistant asks the person to confirm.
    expect(
      tools
        .filter((t) => !t.annotations.readOnlyHint)
        .map((t) => t.name)
        .sort(),
    ).toEqual([
      'application_packet',
      'bring_job',
      'find_jobs',
      'record_application',
      'report_auto_apply_failure',
      'save_answers',
      'save_drafts',
      'save_letter_draft',
      'save_ratings',
      'save_search_settings',
      'save_skill_answers',
      'save_skills',
      'save_target_roles',
      'set_application_stage',
    ]);
  });

  it('calls the app’s own route as the caller, and gives its JSON', async () => {
    const { d, seen } = deps();
    const { body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(body.result.isError).toBeUndefined();
    expect(JSON.parse(body.result.content[0].text)).toEqual({ companies: [] });
    expect(seen[0]?.routeKey).toBe('GET /me/matches');
    // Always as an MCP caller: never with the web app's scope, whichever client's token it was.
    expect(seen[0]?.requestContext.authorizer.jwt.claims).toEqual({
      ...CLAIMS,
      scope: 'openid email',
    });

    await rpc(d, 'tools/call', { name: 'get_profile', arguments: {} });
    expect(seen[1]?.routeKey).toBe('GET /me/profile');
    await rpc(d, 'tools/call', { name: 'list_resumes', arguments: {} });
    expect(seen[2]?.routeKey).toBe('GET /me/documents');
  });

  it('#399: passes the sponsor filter on to the matches route, and refuses another value', async () => {
    const { d, seen } = deps();
    await rpc(d, 'tools/call', { name: 'list_matches', arguments: { sponsor: 'sponsors' } });
    expect(seen[0]?.queryStringParameters).toEqual({ sponsor: 'sponsors' });
    await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(seen[1]?.queryStringParameters ?? {}).toEqual({});
    const { body } = await rpc(d, 'tools/call', {
      name: 'list_matches',
      arguments: { sponsor: 'maybe' },
    });
    expect(body.result?.isError ?? body.error !== undefined).toBe(true);
    expect(seen).toHaveLength(2);
  });

  it('#551: asks for the newest daily picks, refuses another value, and says what it gives', async () => {
    const { d, seen } = deps();
    await rpc(d, 'tools/call', { name: 'list_matches', arguments: { picks: 'latest' } });
    expect(seen[0]?.queryStringParameters).toEqual({ picks: 'latest' });
    await rpc(d, 'tools/call', {
      name: 'list_matches',
      arguments: { picks: 'latest', sponsor: 'sponsors' },
    });
    expect(seen[1]?.queryStringParameters).toEqual({ picks: 'latest', sponsor: 'sponsors' });
    const { body } = await rpc(d, 'tools/call', {
      name: 'list_matches',
      arguments: { picks: 'all' },
    });
    expect(body.result?.isError ?? body.error !== undefined).toBe(true);
    expect(seen).toHaveLength(2);
    const { body: listed } = await rpc(d, 'tools/list');
    const tool = listed.result.tools.find((t: { name: string }) => t.name === 'list_matches');
    expect(tool.description).toContain('`picks: null` means none was ever made');
  });

  it('passes a cursor on to the applications page, and a refused call is the tool’s error', async () => {
    const jobs = vi.fn(
      async (_e: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<HttpResponse> => ({
        statusCode: 400,
        headers: { 'content-type': 'application/problem+json' },
        body: JSON.stringify({ title: 'Invalid request', status: 400 }),
      }),
    );
    const { d } = deps({ jobs });
    const { body } = await rpc(d, 'tools/call', {
      name: 'list_applications',
      arguments: { cursor: 'abc' },
    });
    expect(jobs.mock.calls[0]?.[0].routeKey).toBe('GET /me/applications');
    expect(jobs.mock.calls[0]?.[0].queryStringParameters).toEqual({ cursor: 'abc' });
    expect(body.result.isError).toBe(true);
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({ status: 400 });
  });

  it('never tells a fault of ours to Claude: a 5xx, logged', async () => {
    const thrown = deps({
      jobs: async () => {
        throw new Error('User: arn:aws:sts::123:assumed-role/McpApi is not authorized');
      },
    });
    const a = await rpc(thrown.d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(a.res.statusCode).toBe(500);
    expect(a.res.body).not.toContain('arn:aws');
    const failing = deps({
      documents: async () => ({ statusCode: 500, headers: {}, body: '{"title":"Internal error"}' }),
    });
    const b = await rpc(failing.d, 'tools/call', { name: 'list_resumes', arguments: {} });
    expect(b.res.statusCode).toBe(500);
  });
});

describe('isTokenFault (#122)', () => {
  it('reads a bad token as one, and a key-fetch failure as ours', async () => {
    const errors = await import('aws-jwt-verify/error');
    expect(isTokenFault(new errors.JwtExpiredError('expired', 1))).toBe(true);
    expect(isTokenFault(new errors.CognitoJwtInvalidClientIdError('client', 'web', ['mcp']))).toBe(
      true,
    );
    expect(isTokenFault(new errors.JwtParseError('bad'))).toBe(true);
    expect(isTokenFault(new errors.FetchError('https://x', 'down'))).toBe(false);
    expect(isTokenFault(new Error('anything'))).toBe(false);
  });
});

describe('verifyToken (#1100: a token from another issuer is a bad token, not our fault)', () => {
  const ours = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_abcdefghi';
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = (iss: string) =>
    `${b64({ alg: 'RS256', kid: 'k' })}.${b64({ iss, token_use: 'access', client_id: 'mcp', exp: 9999999999 })}.c2ln`;

  it('answers undefined, never throws, through the real verifier', async () => {
    const { CognitoJwtVerifier } = await import('aws-jwt-verify');
    const verifier = CognitoJwtVerifier.create({
      userPoolId: 'us-east-1_abcdefghi',
      tokenUse: 'access',
      clientId: ['mcp', 'other'],
    });
    await expect(
      verifyToken(verifier, ours, token('https://issuer.example.com')),
    ).resolves.toBeUndefined();
    await expect(verifyToken(verifier, ours, 'not.a.jwt')).resolves.toBeUndefined();
  });

  it('still checks a token of ours, and still throws a fault of ours', async () => {
    const verify = vi.fn(async () => ({ sub: 'u1' }));
    await expect(verifyToken({ verify }, ours, token(ours))).resolves.toEqual({ sub: 'u1' });
    const down = { verify: async () => Promise.reject(new Error('jwks down')) };
    await expect(verifyToken(down, ours, token(ours))).rejects.toThrow('jwks down');
  });
});

describe('refusedToolCall (#122: every tool call audited)', () => {
  const call = (name: unknown) => ({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name },
  });
  it('names a tool call no tool ran for, and nothing else', () => {
    expect(refusedToolCall(JSON.stringify(call('nope')), 0)).toBe('nope');
    expect(refusedToolCall(JSON.stringify(call(7)), 0)).toBe('(none)');
    expect(refusedToolCall(JSON.stringify(call('list_matches')), 1)).toBeUndefined();
    expect(refusedToolCall(JSON.stringify({ method: 'tools/list' }), 0)).toBeUndefined();
    expect(refusedToolCall('not json', 0)).toBeUndefined();
    expect(refusedToolCall(undefined, 0)).toBeUndefined();
  });

  it('takes one message per request: a batch runs nothing', async () => {
    const { d, seen } = deps();
    const res = await route(
      event('POST /mcp', { token: 'good', body: [call('list_matches'), call('list_matches')] }),
      d,
    );
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.code).toBe(-32600);
    expect(seen).toHaveLength(0);
  });

  it('refuses a cursor that doesn’t fit before the tool runs, and still answers', async () => {
    const { d, seen } = deps();
    const { body } = await rpc(d, 'tools/call', {
      name: 'list_applications',
      arguments: { cursor: '' },
    });
    expect(body.result?.isError ?? body.error).toBeTruthy();
    expect(seen).toHaveLength(0);
  });
});

describe('a token bound to a resource (#122, Cognito resource binding)', () => {
  it('takes a token bound to this server or to none, and refuses one bound elsewhere', async () => {
    const bound = (aud: string | string[] | undefined, clientId = 'mcp-client'): McpDeps => ({
      verify: async () => ({
        sub: 'user-1',
        username: 'u',
        client_id: clientId,
        ...(aud ? { aud } : {}),
      }),
      issuer: () => 'https://issuer',
      resource: 'https://abc.example/mcp',
      profile: async () => ({ statusCode: 200, headers: {}, body: '{}' }),
      jobs: async () => ({ statusCode: 200, headers: {}, body: '{}' }),
      documents: async () => ({ statusCode: 200, headers: {}, body: '{}' }),
      crawls: async () => ({ statusCode: 200, headers: {}, body: '{}' }),
      tailoring: async () => ({ statusCode: 200, headers: {}, body: '{}' }),
      setStage: async () => ({ statusCode: 200, headers: {}, body: '{}' }),
      startCrawl: async () => ({ statusCode: 202, headers: {}, body: '{}' }),
      bringJob: async () => ({ statusCode: 202, headers: {}, body: '{}' }),
      now: () => 0,
    });
    const send = (d: McpDeps) =>
      route(
        {
          routeKey: 'POST /mcp',
          rawPath: '/mcp',
          headers: {
            authorization: 'Bearer t',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
          isBase64Encoded: false,
          requestContext: { domainName: 'abc.example', requestId: 'r' },
        } as unknown as APIGatewayProxyEventV2,
        d,
      );
    expect((await send(bound('https://abc.example/mcp'))).statusCode).toBe(200);
    expect((await send(bound(undefined))).statusCode).toBe(200);
    // An array form is read too.
    const asArray = bound(undefined);
    asArray.verify = async () => ({
      sub: 'user-1',
      username: 'u',
      aud: ['https://abc.example/mcp'],
    });
    expect((await send(asArray)).statusCode).toBe(200);
    const elsewhere = await send(bound('https://other.example/api'));
    expect(elsewhere.statusCode).toBe(401);
    expect(elsewhere.headers['www-authenticate']).toBe(
      'Bearer resource_metadata="https://abc.example/.well-known/oauth-protected-resource/mcp", error="invalid_token"',
    );

    // #586's security review: a client document's token must name this server. Its app sends
    // that document to any server that names our pool as its sign-in, so a token bound to none
    // could have been asked for by a server the person added elsewhere, and handed to it.
    for (const document of [
      'https://claude.ai/oauth/mcp-oauth-client-metadata',
      'https://claude.ai/oauth/claude-code-client-metadata',
      'https://vscode.dev/oauth/client-metadata.json',
      'https://chatgpt.com/oauth/codex/vZavSzYCkq-_/client.json',
    ]) {
      const unbound = await send(bound(undefined, document));
      expect(`${document}: ${unbound.statusCode}`).toBe(`${document}: 401`);
      expect(unbound.headers['www-authenticate']).toContain('error="invalid_token"');
      expect(JSON.parse(unbound.body)).toEqual({ error: 'invalid_token' });
      expect((await send(bound('https://other.example/api', document))).statusCode).toBe(401);
      expect((await send(bound(['https://other.example/api'], document))).statusCode).toBe(401);
      // Bound to this server, it is taken as before.
      expect((await send(bound('https://abc.example/mcp', document))).statusCode).toBe(200);
      expect((await send(bound(['https://abc.example/mcp'], document))).statusCode).toBe(200);
    }
    // Close is not this server: a trailing slash, the root, another path.
    for (const near of [
      'https://abc.example/mcp/',
      'https://abc.example/',
      'https://abc.example',
    ]) {
      const res = await send(bound(near, 'https://claude.ai/oauth/mcp-oauth-client-metadata'));
      expect(`${near}: ${res.statusCode}`).toBe(`${near}: 401`);
    }
  });
});

describe('get_overview and links (#122)', () => {
  const ok = (body: unknown) => async () => ({
    statusCode: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('says where the person stands, from the app’s own reads, with links and next steps', async () => {
    const jobs = vi.fn(
      async (e: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<HttpResponse> =>
        ok(
          e.routeKey === 'GET /me/matches'
            ? { jobs: [{ status: 'new' }, { status: 'new' }], truncated: false }
            : { jobs: [{ status: 'applied' }, { status: 'interviewing' }] },
        )(),
    );
    const { d } = deps({
      verify: async () => ({ ...CLAIMS, 'cognito:groups': '[premium]' }),
      profile: ok({ version: 3, firstName: 'Ada', lastName: 'Lovelace', skills: [] }),
      jobs,
      documents: ok({ documents: [{ status: 'ready', isDefault: true }] }),
      crawls: ok({
        crawls: [
          {
            status: 'running',
            url: 'https://boards.greenhouse.io/acme',
            createdAt: new Date(500).toISOString(),
            updatedAt: new Date(500).toISOString(),
          },
        ],
      }),
    });
    const { body } = await rpc(d, 'tools/call', { name: 'get_overview', arguments: {} });
    const view = JSON.parse(body.result.content[0].text);
    expect(view).toMatchObject({
      name: 'Ada Lovelace',
      plan: 'Premium',
      profile: { missing: ['phone', 'location', 'LinkedIn', 'skills'] },
      resumes: { count: 1, defaultReady: true },
      matches: { count: 2 },
      applications: { count: 2, byStage: { applied: 1, interviewing: 1 } },
      searches: { running: 1 },
      links: { matches: 'https://app.example/matches', profile: 'https://app.example/profile' },
    });
    // #197: Your own AI key’s page too, where a person adds their own key (get_ai_key_link).
    expect(view.links.ai).toBe('https://app.example/settings/ai');
    expect(view.nextSteps.map((s: { step: string }) => s.step)).toEqual([
      'Fill in the profile: phone, location, LinkedIn, skills.',
      'Prepare for the interviews under way.',
    ]);
    // Read as the app's routes, as an MCP caller.
    expect(jobs.mock.calls.map(([e]) => e.routeKey).sort()).toEqual([
      'GET /me/applications',
      'GET /me/matches',
    ]);
  });

  it('says what couldn’t be read, and a fault of ours is a 5xx', async () => {
    const { d } = deps({ crawls: async () => ({ statusCode: 404, headers: {}, body: '{}' }) });
    const { body } = await rpc(d, 'tools/call', { name: 'get_overview', arguments: {} });
    expect(JSON.parse(body.result.content[0].text).searches).toBe('unread');
    const broken = deps({
      documents: async () => {
        throw new Error('dynamo down');
      },
    });
    expect(
      (await rpc(broken.d, 'tools/call', { name: 'get_overview', arguments: {} })).res.statusCode,
    ).toBe(500);
  });

  it('links each read to its page in the app, and none where there is no site', async () => {
    const { d } = deps();
    const { body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(body.result.content[1]).toEqual({
      type: 'text',
      text: 'Open in JobDeputy: https://app.example/matches',
    });
    const { site: _site, ...noSite } = deps().d;
    const plain = await rpc(noSite, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(plain.body.result.content).toHaveLength(1);
  });
});

describe('overview (#122 review)', () => {
  const NOW = Date.parse('2026-11-28T12:00:00Z');
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  const steps = (view: ReturnType<typeof overview>) => view.nextSteps.map((s) => s.step);

  it('marks a recent search whose scoring stopped, as get_search does', () => {
    const view = overview(
      {
        matches: { jobs: [] },
        crawls: {
          crawls: [
            {
              crawlId: 'c2',
              status: 'succeeded',
              createdAt: ago(60 * 60_000),
              finishedAt: ago(59 * 60_000),
              relevance: { status: 'running' },
            },
          ],
        },
      },
      'free',
      undefined,
      NOW,
    );
    expect(view.searches).toMatchObject({
      running: 0,
      recent: [{ crawlId: 'c2', status: 'succeeded', scoring: 'stalled' }],
    });
  });

  it('never calls a search that stopped long ago running, and suggests finding jobs', () => {
    const view = overview(
      {
        matches: { jobs: [] },
        crawls: {
          crawls: [
            {
              crawlId: 'c1',
              status: 'running',
              createdAt: ago(60 * 60_000),
              updatedAt: ago(60 * 60_000),
            },
          ],
        },
      },
      'free',
      undefined,
      NOW,
    );
    // With its ID, for get_search.
    expect(view.searches).toMatchObject({
      running: 0,
      recent: [{ crawlId: 'c1', status: 'stalled' }],
    });
    expect(steps(view)[0]).toMatch(/^Find jobs/);
  });

  it('counts a search still being scored as under way, and says nothing of finding jobs', () => {
    const view = overview(
      {
        matches: { jobs: [] },
        crawls: {
          crawls: [
            {
              status: 'succeeded',
              relevance: { status: 'running' },
              createdAt: ago(3 * 60_000),
              finishedAt: ago(60_000),
            },
          ],
        },
      },
      'free',
      undefined,
      NOW,
    );
    expect(view.searches).toMatchObject({ running: 1 });
    expect(steps(view).some((s) => s.startsWith('Find jobs'))).toBe(false);
    // Searches unread: never "find jobs" on a guess.
    expect(steps(overview({ matches: { jobs: [] } }, 'free', undefined, NOW))).toEqual([]);
  });

  it('counts a finished search whose scoring hasn’t started yet as under way (the web app’s rule)', () => {
    const waiting = {
      status: 'succeeded',
      aiSource: 'platform',
      stats: { jobsRelevant: 4 },
      createdAt: ago(4 * 60_000),
      finishedAt: ago(60_000),
    };
    const view = overview(
      { matches: { jobs: [] }, crawls: { crawls: [waiting] } },
      'free',
      undefined,
      NOW,
    );
    expect(view.searches).toMatchObject({ running: 1 });
    // A list stuck before queuing any company has stopped after 15 minutes, as the API says.
    const stuck = {
      status: 'running',
      kind: 'list',
      createdAt: ago(30 * 60_000),
      updatedAt: ago(30 * 60_000),
    };
    expect(
      overview({ crawls: { crawls: [stuck] } }, 'free', undefined, NOW).searches,
    ).toMatchObject({
      running: 0,
    });
  });

  it('knows a résumé still being read from none, and an unusable one', () => {
    const reading = overview(
      { documents: { documents: [{ isDefault: true, status: 'processing' }] } },
      'free',
      undefined,
      NOW,
    );
    expect(reading.resumes).toMatchObject({
      count: 1,
      defaultReady: false,
      defaultBeingRead: true,
    });
    expect(steps(reading)).toEqual([]);
    const failed = overview(
      { documents: { documents: [{ isDefault: true, status: 'failed' }] } },
      'free',
      undefined,
      NOW,
    );
    expect(steps(failed)).toEqual(['The default résumé couldn’t be read: upload it again.']);
  });

  it('asks for a default, not an upload, when there are résumés but none is the default', () => {
    const view = overview(
      { documents: { documents: [{ isDefault: false, status: 'processing' }] } },
      'free',
      undefined,
      NOW,
    );
    expect(steps(view)).toEqual(['Choose which résumé is the default.']);
    expect(steps(overview({ documents: { documents: [] } }, 'free', undefined, NOW))).toEqual([
      'Upload a résumé.',
    ]);
  });

  it('says the stage counts are the newest 50’s when there are more', () => {
    const view = overview(
      { applications: { jobs: [{ status: 'applied' }], nextCursor: 'c' } },
      'free',
      undefined,
      NOW,
    );
    expect(view.applications).toMatchObject({ more: true, byStageOfNewest: true });
  });

  it('gives no link, never a failure, for a site that isn’t an address', () => {
    expect(pageUrl('dev.jobdeputy.com', 'matches')).toBeUndefined();
    expect(pageUrl('https://dev.jobdeputy.com', 'matches')).toBe(
      'https://dev.jobdeputy.com/matches',
    );
  });
});

describe('answers to missing skills (#614)', () => {
  const JOB = 'a'.repeat(32);
  const ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
  const at = '2026-12-20T00:00:00.000Z';
  const context = {
    answers: [
      { skill: 'Kubernetes', answer: 'learning' as const, jobIds: [JOB], at },
      { skill: 'PHP', answer: 'not_for_me' as const, at },
    ],
    held: ['Go'],
  };
  const score = {
    jobId: JOB,
    base: 20,
    tailored: 40,
    missingProven: [],
    missingUnproven: ['Kubernetes', 'PHP', 'Go', 'Rust'],
  };
  const sorted = {
    ...score,
    missingProven: ['Go'],
    missingUnproven: ['Rust'],
    missingLearning: ['Kubernetes'],
  };
  const read = async (over: Partial<McpDeps>, name: string, args: unknown = {}) => {
    const { d } = deps({ skillContext: vi.fn(async () => context), ...over });
    const { body } = await rpc(d, 'tools/call', { name, arguments: args });
    expect(body.result.isError).toBeUndefined();
    return JSON.parse(body.result.content[0].text);
  };

  it('get_tailoring and list_tailorings leave answered skills out, the learning ones apart, the score as it was', async () => {
    const one = await read(
      { tailoring: vi.fn(async () => ok({ scores: [score] })) },
      'get_tailoring',
      {
        documentId: ID,
      },
    );
    expect(one.scores).toEqual([sorted]);
    const list = await read(
      {
        tailoring: vi.fn(async () =>
          ok({ tailorings: [{ scores: [score] }, { status: 'queued' }] }),
        ),
      },
      'list_tailorings',
      { companyKey: 'greenhouse:acme' },
    );
    expect(list.tailorings).toEqual([{ scores: [sorted] }, { status: 'queued' }]);
  });

  it('get_profile gives the learning list apart from the skills they have', async () => {
    const profile = await read(
      { profile: vi.fn(async () => ok({ skills: ['Go'] })) },
      'get_profile',
    );
    expect(profile.skills).toEqual(['Go']);
    expect(profile.skillAnswers).toEqual({
      learning: [{ skill: 'Kubernetes', jobIds: [JOB], at }],
      notForMe: ['PHP'],
    });
  });

  it('an offer answers with the job’s learning skills; another stage, or none, says nothing', async () => {
    const stage = (to: string, over: Partial<McpDeps> = {}) =>
      read({ setStage: vi.fn(async () => ok({ status: to })), ...over }, 'set_application_stage', {
        jobId: JOB,
        stage: to,
        from: 'applied',
      });
    const offer = await stage('offer');
    expect(offer.status).toBe('offer');
    expect(offer.toLearn.skills).toEqual(['Kubernetes']);
    expect(offer.toLearn.note).toContain('do not have them yet');
    expect((await stage('interviewing')).toLearn).toBeUndefined();
    const none = { skillContext: vi.fn(async () => ({ answers: [], held: [] })) };
    expect((await stage('offer', none)).toLearn).toBeUndefined();
  });

  it('a failed read of the answers never fails an offer already recorded', async () => {
    const { d } = deps({
      setStage: vi.fn(async () => ok({ status: 'offer' })),
      skillContext: vi.fn(async () => {
        throw new Error('down');
      }),
    });
    const { res, body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'offer', from: 'applied' },
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(body.result.content[0].text)).toEqual({ status: 'offer' });
  });

  it('save_skill_answers never adds a skill to the profile', async () => {
    const { d } = deps();
    const answers = [{ skill: 'Rust', answer: 'learning', jobId: JOB }];
    await rpc(d, 'tools/call', { name: 'save_skill_answers', arguments: { answers } });
    expect(d.saveSkillAnswers).toHaveBeenCalledWith('user-1', answers, 'req-1', undefined);
    expect(d.addSkill).not.toHaveBeenCalled();
  });

  it('a grant without profile:read gets the lists as they were, the answers unread', async () => {
    const skillContext = vi.fn(async () => context);
    const { d } = deps({
      skillContext,
      tailoring: vi.fn(async () => ok({ scores: [score] })),
      grants: {
        enforce: true,
        platformFor: () => 'claude',
        authorize: vi.fn(async () => ({
          allow: true as const,
          grant: {
            userId: 'user-1',
            platform: 'claude',
            grantId: 'G1',
            version: 1,
            scopes: new Set(['documents:read']),
          } as unknown as import('@jobdeputy/db').Grant,
        })),
        table: 'Grants',
      },
    });
    const { body } = await rpc(d, 'tools/call', {
      name: 'get_tailoring',
      arguments: { documentId: ID },
    });
    expect(JSON.parse(body.result.content[0].text).scores).toEqual([score]);
    expect(skillContext).not.toHaveBeenCalled();
  });
});

describe('the visit an MCP call records (#700)', () => {
  const grants = (allow: boolean) => ({
    enforce: true,
    platformFor: () => 'claude' as const,
    authorize: vi.fn(async () =>
      allow
        ? {
            allow: true as const,
            grant: {
              userId: 'user-1',
              platform: 'claude',
              grantId: 'G1',
              version: 1,
              scopes: new Set(['documents:read']),
            } as unknown as import('@jobdeputy/db').Grant,
          }
        : {
            allow: false as const,
            refusal: { code: 'consent_required' as const, missingScopes: [] },
          },
    ),
    table: 'Grants',
  });

  it('a call the grant allows records the visit; a refused one does not', async () => {
    const seen = vi.fn(async () => {});
    const { d } = deps({ seen, grants: grants(true) });
    await rpc(d, 'tools/call', { name: 'list_resumes', arguments: {} });
    expect(seen).toHaveBeenCalledWith('user-1');
    const refused = vi.fn(async () => {});
    const { d: other } = deps({ seen: refused, grants: grants(false) });
    await rpc(other, 'tools/call', { name: 'list_resumes', arguments: {} });
    expect(refused).not.toHaveBeenCalled();
  });
});

describe('save_skills (#273)', () => {
  const profileWith = (skills: string[]) =>
    vi.fn(async () => ok({ version: 1, firstName: 'Ada', skills }));

  it('adds only the skills not on the profile (in any case), one at a time, with a link', async () => {
    const { d } = deps({ profile: profileWith(['Go']) });
    let n = 0;
    d.addSkill = vi.fn(async (_u: string, skill: string) =>
      ok({ version: 2 + n++, skills: ['Go', skill] }),
    );
    const { body } = await rpc(d, 'tools/call', {
      name: 'save_skills',
      arguments: { skills: ['go', 'Rust'] },
    });
    expect(d.addSkill).toHaveBeenCalledTimes(1);
    expect(d.addSkill).toHaveBeenCalledWith('user-1', 'Rust', 'req-1');
    expect(body.result.isError).toBeUndefined();
    expect(JSON.parse(body.result.content[0].text)).toEqual({
      added: ['Rust'],
      alreadyThere: ['go'],
      skills: ['Go', 'Rust'],
    });
    expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/profile');
  });

  it('says what went in when the profile fills up part way', async () => {
    const { d } = deps({ profile: profileWith([]) });
    d.addSkill = vi
      .fn()
      .mockResolvedValueOnce(ok({ version: 2, skills: ['A'] }))
      .mockResolvedValueOnce({
        statusCode: 422,
        headers: {},
        body: JSON.stringify({ code: 'skills-full', detail: 'Skills full' }),
      });
    const { body } = await rpc(d, 'tools/call', {
      name: 'save_skills',
      arguments: { skills: ['A', 'B', 'C'] },
    });
    expect(d.addSkill).toHaveBeenCalledTimes(2);
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({
      added: ['A'],
      notAdded: ['B', 'C'],
      reason: 'Skills full',
    });
  });

  it('gives the refusal as it is when nothing went in (no profile yet)', async () => {
    const { d } = deps({ profile: profileWith([]) });
    d.addSkill = vi.fn(async () => ({
      statusCode: 409,
      headers: {},
      body: JSON.stringify({ code: 'profile-needed', detail: 'Save your profile first' }),
    }));
    const { body } = await rpc(d, 'tools/call', {
      name: 'save_skills',
      arguments: { skills: ['A'] },
    });
    expect(body.result.isError).toBe(true);
  });

  it('refuses an empty list or more than 10 without calling anything', async () => {
    for (const skills of [[], Array.from({ length: 11 }, (_, i) => `s${i}`)]) {
      const { d } = deps();
      const { body } = await rpc(d, 'tools/call', { name: 'save_skills', arguments: { skills } });
      expect(body.result?.isError ?? body.error).toBeTruthy();
      expect(d.addSkill).not.toHaveBeenCalled();
    }
  });
});

describe('save_search_settings and save_target_roles (#615)', () => {
  const settings = {
    version: 1,
    locations: [{ country: 'US' }],
    workplace: [],
    employmentTypes: [],
    seniority: [],
    excludeKeywords: [],
  };
  const saved = vi.fn(async (e: { routeKey: string }) =>
    ok(e.routeKey === 'GET /me/roles' ? { roles: [] } : settings),
  );

  it('saves for the caller on what is saved, and links the profile page', async () => {
    const { d } = deps({ profile: saved as never });
    const { body } = await rpc(d, 'tools/call', {
      name: 'save_search_settings',
      arguments: { sponsorsOnly: true },
    });
    expect(d.preferences?.saveSearch).toHaveBeenCalledWith(
      'user-1',
      { ...settings, sponsorsOnly: true },
      'req-1',
    );
    expect(JSON.parse(body.result.content[0].text).saved).toEqual({ sponsorsOnly: true });
    expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/profile');
  });

  it('refuses what the routes refuse, before anything is written', async () => {
    const { d } = deps({ profile: saved as never });
    for (const [name, args] of [
      ['save_search_settings', { workplace: ['office'] }],
      ['save_search_settings', { minSalary: { amount: -1, currency: 'USD', period: 'year' } }],
      [
        'save_search_settings',
        { locations: Array.from({ length: 21 }, () => ({ country: 'US' })) },
      ],
      ['save_target_roles', { add: [{ title: ' ' }] }],
      ['save_target_roles', { remove: ['nope'] }],
      ['save_target_roles', { add: Array.from({ length: 11 }, (_, i) => ({ title: `T${i}` })) }],
    ] as const) {
      const { body } = await rpc(d, 'tools/call', { name, arguments: args });
      expect(body.result?.isError ?? body.error, JSON.stringify(args)).toBeTruthy();
    }
    expect(d.preferences?.saveSearch).not.toHaveBeenCalled();
    expect(d.preferences?.createRole).not.toHaveBeenCalled();
    expect(d.preferences?.deleteRole).not.toHaveBeenCalled();
  });

  it('tells the assistant to ask first', async () => {
    const { body } = await rpc(deps().d, 'tools/list');
    const tools = body.result.tools as { name: string; description: string }[];
    for (const name of ['save_search_settings', 'save_target_roles']) {
      expect(tools.find((t) => t.name === name)?.description).toMatch(
        /only once (they|the person) confirm/,
      );
    }
  });
});

describe('set_application_stage (#122 write tools)', () => {
  const JOB = 'a'.repeat(32);
  it('changes the caller’s own job as the app does, the audit naming mcp, with a link', async () => {
    const { d } = deps();
    const { body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    });
    expect(d.setStage).toHaveBeenCalledWith(
      'user-1',
      JOB,
      { stage: 'interviewing', from: 'applied' },
      'req-1',
    );
    expect(body.result.isError).toBeUndefined();
    expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/applications');
  });

  it('names no page for an undone apply (the job may be in Matches, hidden or closed)', async () => {
    const { d } = deps();
    const { body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'new', from: 'applied' },
    });
    expect(body.result.content).toHaveLength(1);
  });

  it('refuses a change to the same stage, and a token the routes wouldn’t take', async () => {
    const same = deps();
    const { body } = await rpc(same.d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'applied', from: 'applied' },
    });
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('nothing changed');
    expect(same.d.setStage).not.toHaveBeenCalled();
    const nameless = deps({ verify: async () => ({ sub: 'user-1', client_id: 'mcp-client' }) });
    const refused = await rpc(nameless.d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'applied', from: 'new' },
    });
    expect(refused.body.result.isError).toBe(true);
    expect(nameless.d.setStage).not.toHaveBeenCalled();
  });

  it('refuses a change the app never makes, without calling it', async () => {
    const { d } = deps();
    const { body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'offer', from: 'new' },
    });
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toMatch(/A new job can only move to applied/);
    expect(d.setStage).not.toHaveBeenCalled();
  });

  it('says a retried change that went through as done, not as changed elsewhere', async () => {
    const { d } = deps({
      setStage: vi.fn(async () => ({
        statusCode: 409,
        headers: {},
        body: JSON.stringify({
          code: 'stage-changed',
          job: { jobId: JOB, status: 'interviewing' },
        }),
      })),
    });
    const { body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    });
    expect(body.result.isError).toBeUndefined();
    expect(JSON.parse(body.result.content[0].text)).toEqual({
      jobId: JOB,
      status: 'interviewing',
      unchanged: 'It was already interviewing: nothing was changed now.',
    });
  });

  it('gives the app’s own refusal (a job changed meanwhile) as the tool’s error', async () => {
    const { d } = deps({
      setStage: vi.fn(async () => ({
        statusCode: 409,
        headers: {},
        body: JSON.stringify({
          code: 'stage-changed',
          detail: 'This job was changed elsewhere.',
          job: { jobId: JOB, status: 'offer' },
        }),
      })),
    });
    const { body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'rejected', from: 'applied' },
    });
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('stage-changed');
  });
});

describe('bring_job (#386)', () => {
  const JOB = {
    title: 'Backend Engineer',
    companyName: 'Acme Robotics',
    description: 'Build the robots that sort parcels. Five years of TypeScript.',
    link: 'https://www.linkedin.com/jobs/view/1',
  };
  it('hands the job over as the app brings one, with the caller’s tier, and links to Search', async () => {
    const premium = deps({
      verify: async () => ({ ...CLAIMS, 'cognito:groups': '[premium]' }),
    });
    const { body } = await rpc(premium.d, 'tools/call', { name: 'bring_job', arguments: JOB });
    expect(premium.d.bringJob).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', tier: 'premium' }),
      JOB,
      'req-1',
    );
    expect(body.result.isError).toBeUndefined();
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({
      crawlId: 'b',
      paste: { jobId: 'j' },
    });
    expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/search');
  });

  it('checks each field by the app’s own rules, and sends nothing when one fails', async () => {
    const { d } = deps();
    const { body } = await rpc(d, 'tools/call', {
      name: 'bring_job',
      arguments: { ...JOB, description: 'Too short' },
    });
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('description');
    expect(d.bringJob).not.toHaveBeenCalled();
  });

  it('refuses a token the routes wouldn’t take, before handing anything over', async () => {
    const nameless = deps({ verify: async () => ({ sub: 'user-1', client_id: 'mcp-client' }) });
    const { body } = await rpc(nameless.d, 'tools/call', { name: 'bring_job', arguments: JOB });
    expect(body.result.isError).toBe(true);
    expect(nameless.d.bringJob).not.toHaveBeenCalled();
  });

  it('tells assistants to look in JobDeputy first, and takes no model (#240)', async () => {
    const { body } = await rpc(deps().d, 'tools/list');
    const tool = (
      body.result.tools as {
        name: string;
        description: string;
        inputSchema: { properties: object };
      }[]
    ).find((t) => t.name === 'bring_job');
    expect(tool?.description).toContain('Look in JobDeputy first');
    expect(Object.keys(tool?.inputSchema.properties ?? {}).sort()).toEqual([
      'companyName',
      'description',
      'link',
      'location',
      'title',
    ]);
  });
});

describe('search_jobs (#608)', () => {
  const search = (d: McpDeps, args: unknown) =>
    rpc(d, 'tools/call', { name: 'search_jobs', arguments: args });

  it('answers with the catalog’s jobs, as asked, and starts no search', async () => {
    const found = { jobs: [{ title: 'Backend Engineer' }], total: 1, countries: ['US'] };
    const searchCatalog = vi.fn(async () => found as never);
    const { d, seen } = deps({ searchCatalog });
    const { body } = await search(d, { country: 'US', query: 'backend', remote: true });
    expect(JSON.parse(body.result.content[0].text)).toEqual(found);
    expect(searchCatalog).toHaveBeenCalledWith({ country: 'US', query: 'backend', remote: true });
    expect(d.startCrawl).not.toHaveBeenCalled();
    // #619: what the person saved, and nothing else of theirs.
    expect(seen.map((event) => event.routeKey)).toEqual([
      'GET /me/preferences/search',
      'GET /me/roles',
    ]);
  });

  /** #619: the profile API with settings and one role saved. */
  const saved = () =>
    vi.fn(async (event: { routeKey: string }) =>
      ok(
        event.routeKey === 'GET /me/roles'
          ? { roles: [{ ...ROLE, active: true }] }
          : { version: 1, locations: [{ region: 'WA', country: 'US' }], sponsorsOnly: true },
      ),
    );
  const ROLE = {
    roleId: 'R1',
    title: 'Backend Engineer',
    altTitles: [],
    seniority: [],
    exclude: [],
    priority: 50,
  };

  it('fills in the saved settings, and says which it used (#619)', async () => {
    const { d } = deps({ profile: saved() as never });
    const { body } = await search(d, {});
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({
      savedFilters: {
        countries: ['US'],
        roles: [{ title: 'Backend Engineer' }],
        places: ['WA, US'],
        sponsorsOnly: true,
      },
      jobs: [],
    });
    expect(d.searchCatalog).toHaveBeenCalledWith(
      expect.objectContaining({ country: 'US', sponsor: 'sponsors', wanted: expect.anything() }),
    );
  });

  it('reads nothing saved when asked to ignore it all (#619)', async () => {
    const { d } = deps({ profile: saved() as never });
    const { body } = await search(d, { country: 'US', ignoreSaved: ['all'] });
    expect(JSON.parse(body.result.content[0].text).savedFilters).toBeUndefined();
    expect(d.profile).not.toHaveBeenCalled();
    expect(d.searchCatalog).toHaveBeenCalledWith({ country: 'US' });
  });

  it('asks for a country when nothing saved gives one, and fails when a read fails (#619)', async () => {
    const none = await search(deps().d, {});
    expect(none.body.result.isError).toBe(true);
    expect(none.body.result.content[0].text).toContain('two-letter code');
    const down = deps({ profile: vi.fn(async () => ({ ...ok({}), statusCode: 500 })) as never });
    expect((await search(down.d, { country: 'US' })).res.statusCode).toBe(500);
    expect(down.d.searchCatalog).not.toHaveBeenCalled();
  });

  it('refuses a bad filter before it searches', async () => {
    const { d } = deps();
    for (const args of [{}, { country: 'USA' }, { country: 'US', limit: 500 }]) {
      expect((await search(d, args)).body.result.isError).toBe(true);
    }
    expect(d.searchCatalog).not.toHaveBeenCalled();
  });

  it('says to try again while the switches can’t be read; any other failure is a fault', async () => {
    const down = deps({
      searchCatalog: async () => Promise.reject(new CatalogUnavailableError('ssm down')),
    });
    const { res, body } = await search(down.d, { country: 'US' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code: 'catalog-unavailable' });
    const broken = deps({ searchCatalog: async () => Promise.reject(new Error('denied')) });
    expect((await search(broken.d, { country: 'US' })).res.statusCode).toBe(500);
  });

  it('is not offered where the stack has no catalog', async () => {
    const { d } = deps();
    delete d.searchCatalog;
    const { body } = await rpc(d, 'tools/list');
    expect(body.result.tools.map((t: { name: string }) => t.name)).not.toContain('search_jobs');
  });
});

describe('find_jobs (#122 write tools)', () => {
  const URL_ = 'https://jobs.example.com/careers';
  it('starts a search as the app does, with the caller’s tier, and links to Search', async () => {
    const premium = deps({
      verify: async () => ({ ...CLAIMS, 'cognito:groups': '[premium]' }),
    });
    const { body } = await rpc(premium.d, 'tools/call', {
      name: 'find_jobs',
      arguments: { url: URL_ },
    });
    // #240: never AI for an agent: keyword matching only, whatever the person's setting.
    expect(premium.d.startCrawl).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', tier: 'premium' }),
      { url: URL_, aiSource: 'none' },
      'req-1',
    );
    expect(body.result.isError).toBeUndefined();
    expect(JSON.parse(body.result.content[0].text)).toEqual({ crawlId: 'c', status: 'queued' });
    expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/search');
  });

  it.each(['platform', 'openai', 'anthropic'])(
    'never uses AI, even when the assistant names %s (#240)',
    async (aiSource) => {
      const { d } = deps();
      await rpc(d, 'tools/call', { name: 'find_jobs', arguments: { url: URL_, aiSource } });
      // The SDK drops what the input schema doesn't name: the search starts, with no model.
      expect(d.startCrawl).toHaveBeenCalledTimes(1);
      for (const [, input] of vi.mocked(d.startCrawl).mock.calls) {
        expect(input).toEqual({ url: URL_, aiSource: 'none' });
      }
    },
  );

  it('takes no model in its input (#240)', async () => {
    const { body } = await rpc(deps().d, 'tools/list');
    const tool = (
      body.result.tools as { name: string; inputSchema: { properties: object } }[]
    ).find((t) => t.name === 'find_jobs');
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual(['url']);
  });

  it('gives the app’s refusal as the tool’s error', async () => {
    const refusal = { statusCode: 400, headers: {}, body: JSON.stringify({ code: 'bad-url' }) };
    const { d } = deps({ startCrawl: vi.fn(async () => refusal) });
    const { body } = await rpc(d, 'tools/call', { name: 'find_jobs', arguments: { url: URL_ } });
    expect(body.result.isError).toBe(true);
    expect(JSON.parse(body.result.content[0].text).code).toBe('bad-url');
    expect(body.result.content).toHaveLength(1);
  });

  it('passes on a catalog that could not be read (503) as the app’s words, not a fault (#374)', async () => {
    const unavailable = {
      statusCode: 503,
      headers: {},
      body: JSON.stringify({ code: 'catalog-unavailable', detail: 'Try again in a moment.' }),
    };
    const { d } = deps({ startCrawl: vi.fn(async () => unavailable) });
    const { body } = await rpc(d, 'tools/call', { name: 'find_jobs', arguments: { url: URL_ } });
    expect(body.result.isError).toBe(true);
    expect(JSON.parse(body.result.content[0].text).code).toBe('catalog-unavailable');
  });

  it('says when to try again where the app does (a 429’s Retry-After)', async () => {
    const busy = {
      statusCode: 429,
      headers: { 'retry-after': '60' },
      body: JSON.stringify({ code: 'too-many-active-crawls' }),
    };
    const { d } = deps({ startCrawl: vi.fn(async () => busy) });
    const { body } = await rpc(d, 'tools/call', {
      name: 'find_jobs',
      arguments: { url: URL_ },
    });
    expect(body.result.isError).toBe(true);
    expect(body.result.content[1].text).toBe('Try again in 60 seconds.');
    // #239: and as structured content, with the app's own code.
    expect(body.result.structuredContent).toEqual({
      error: { code: 'limited', retryAfter: 60, reason: 'too-many-active-crawls' },
    });
  });

  it('a 429 that says when only in its problem (nextAt) is limited too; one saying neither isn’t', () => {
    const now = Date.parse('2026-12-03T00:00:00Z');
    expect(limitSeconds(undefined, JSON.stringify({ nextAt: '2027-01-01T00:00:00Z' }), now)).toBe(
      29 * 24 * 3600,
    );
    expect(limitSeconds('30', '{}', now)).toBe(30);
    expect(limitSeconds(undefined, '{"code":"x"}', now)).toBeUndefined();
    expect(limitSeconds('soon', 'not json', now)).toBeUndefined();
  });

  it('a 4xx that isn’t a limit stays the app’s problem, with no structured error', async () => {
    const bad = { statusCode: 400, headers: {}, body: JSON.stringify({ code: 'bad-url' }) };
    const { d } = deps({ startCrawl: vi.fn(async () => bad) });
    const { body } = await rpc(d, 'tools/call', { name: 'find_jobs', arguments: { url: URL_ } });
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent).toBeUndefined();
  });

  it('an AccessDenied inside a tool stays a 500: a missing right must alarm (#239)', async () => {
    // The $300 deny-all is answered at the grant read (service_paused); a tool's own denial is as
    // likely a right its role lacks, which "paused" would hide.
    const denied = Object.assign(new Error('denied'), { name: 'AccessDeniedException' });
    const { d } = deps({ startCrawl: vi.fn(async () => Promise.reject(denied)) });
    const { res } = await rpc(d, 'tools/call', { name: 'find_jobs', arguments: { url: URL_ } });
    expect(res.statusCode).toBe(500);
  });

  it('refuses a token the routes wouldn’t take, before starting anything', async () => {
    const nameless = deps({ verify: async () => ({ sub: 'user-1', client_id: 'mcp-client' }) });
    const { body } = await rpc(nameless.d, 'tools/call', {
      name: 'find_jobs',
      arguments: { url: URL_ },
    });
    expect(body.result.isError).toBe(true);
    expect(nameless.d.startCrawl).not.toHaveBeenCalled();
  });

  it('is marked as a write that reads the open web', async () => {
    const { d } = deps();
    const list = await rpc(d, 'tools/list');
    const tool = (list.body.result.tools as { name: string; annotations: unknown }[]).find(
      (t) => t.name === 'find_jobs',
    );
    expect(tool?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
  });
});

describe('a write that collided (#122)', () => {
  it('is the app’s 409 "try again", never a fault', async () => {
    const { d } = deps({
      startCrawl: vi.fn(async () => {
        throw new ConcurrentUpdateError();
      }),
    });
    const { res, body } = await rpc(d, 'tools/call', {
      name: 'find_jobs',
      arguments: { url: 'https://jobs.example.com/careers' },
    });
    expect(res.statusCode).toBe(200);
    expect(body.result.isError).toBe(true);
    expect(JSON.parse(body.result.content[0].text).code).toBe('try-again');
  });
});

describe('seeing what was started (#122)', () => {
  const CRAWL = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
  it('reads a search as the app’s route does, by its ID, with a link to Search', async () => {
    const { d, seen } = deps();
    const { body } = await rpc(d, 'tools/call', {
      name: 'get_search',
      arguments: { crawlId: CRAWL },
    });
    expect(body.result.isError).toBeUndefined();
    expect(seen[0]?.routeKey).toBe('GET /me/crawls/{crawlId}');
    expect(seen[0]?.pathParameters).toEqual({ crawlId: CRAWL });
    expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/search');
  });

  it('lists a company’s versions and reads one, as the tailoring routes do', async () => {
    const { d, seen } = deps();
    await rpc(d, 'tools/call', {
      name: 'list_tailorings',
      arguments: { companyKey: 'greenhouse:acme' },
    });
    expect(seen[0]?.routeKey).toBe('GET /me/tailorings');
    // #273: with the assistants' drafts, which the app's own list leaves out.
    expect(seen[0]?.queryStringParameters).toEqual({
      companyKey: 'greenhouse:acme',
      drafts: 'include',
    });
    await rpc(d, 'tools/call', { name: 'get_tailoring', arguments: { documentId: CRAWL } });
    expect(seen[1]?.routeKey).toBe('GET /me/tailorings/{documentId}');
    expect(seen[1]?.pathParameters).toEqual({ documentId: CRAWL });
    // #273: a cover letter (an assistant's draft too), as the letter route reads it.
    await rpc(d, 'tools/call', { name: 'get_cover_letter', arguments: { documentId: CRAWL } });
    expect(seen[2]?.routeKey).toBe('GET /me/cover-letters/{documentId}');
    expect(seen[2]?.pathParameters).toEqual({ documentId: CRAWL });
    // A job's letters, with the assistants' drafts, which the app's own list leaves out.
    const job = 'a'.repeat(32);
    await rpc(d, 'tools/call', { name: 'get_cover_letter', arguments: { jobId: job } });
    expect(seen[3]?.routeKey).toBe('GET /me/cover-letters');
    expect(seen[3]?.queryStringParameters).toEqual({ jobId: job, drafts: 'include' });
  });

  it('get_cover_letter takes exactly one of documentId and jobId (#273)', async () => {
    for (const args of [{}, { documentId: CRAWL, jobId: 'a'.repeat(32) }]) {
      const { d, seen } = deps();
      const { body } = await rpc(d, 'tools/call', { name: 'get_cover_letter', arguments: args });
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toContain('exactly one of documentId');
      expect(seen).toHaveLength(0);
    }
  });

  it('says a search stuck reading its link has stalled, as get_overview does', async () => {
    const stuck = { crawlId: CRAWL, status: 'running', createdAt: '2026-01-01T00:00:00.000Z' };
    const { d } = deps({
      crawls: vi.fn(async () => ok(stuck)),
      now: () => Date.parse('2026-01-02'),
    });
    const { body } = await rpc(d, 'tools/call', {
      name: 'get_search',
      arguments: { crawlId: CRAWL },
    });
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({
      crawlId: CRAWL,
      status: 'stalled',
    });
  });

  it('says a search whose scoring stopped has stalled scoring, its jobs kept', async () => {
    const scored = {
      crawlId: CRAWL,
      status: 'succeeded',
      createdAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:01:00.000Z',
      relevance: { status: 'running' },
    };
    const { d } = deps({
      crawls: vi.fn(async () => ok(scored)),
      now: () => Date.parse('2026-01-02'),
    });
    const { body } = await rpc(d, 'tools/call', {
      name: 'get_search',
      arguments: { crawlId: CRAWL },
    });
    expect(JSON.parse(body.result.content[0].text)).toMatchObject({
      status: 'succeeded',
      scoring: 'stalled',
    });
    // Still scoring within its time: no such mark.
    const fresh = deps({
      crawls: vi.fn(async () => ok(scored)),
      now: () => Date.parse('2026-01-01T00:02:00.000Z'),
    });
    const now = await rpc(fresh.d, 'tools/call', {
      name: 'get_search',
      arguments: { crawlId: CRAWL },
    });
    expect(JSON.parse(now.body.result.content[0].text).scoring).toBeUndefined();
  });

  it('refuses an ID that isn’t one before reading anything', async () => {
    const { d, seen } = deps();
    const { body } = await rpc(d, 'tools/call', {
      name: 'get_search',
      arguments: { crawlId: '../me/profile' },
    });
    expect(body.result?.isError ?? body.error).toBeTruthy();
    expect(seen).toHaveLength(0);
  });

  it('are read-only', async () => {
    const { d } = deps();
    const list = await rpc(d, 'tools/list');
    const tools = list.body.result.tools as {
      name: string;
      annotations: { readOnlyHint: boolean };
    }[];
    for (const name of ['get_search', 'list_tailorings', 'get_tailoring', 'get_cover_letter']) {
      expect(tools.find((t) => t.name === name)?.annotations.readOnlyHint, name).toBe(true);
    }
  });
});

describe('get_ai_key_link (#122: keys are never typed into an assistant)', () => {
  it('links to Your own AI key’s page, reading nothing, and is read-only', async () => {
    const { d, seen } = deps();
    const { body } = await rpc(d, 'tools/call', { name: 'get_ai_key_link', arguments: {} });
    expect(body.result.isError).toBeUndefined();
    // The page's own words, in the order they are met (#848: its choice and keys start closed).
    expect(JSON.parse(body.result.content[0].text).steps).toMatch(
      /Settings, then Your own AI key.*Use your own key.*Keys you own.*Add key.*Ready.*Your AI model/,
    );
    expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/settings/ai');
    expect(seen).toHaveLength(0);
    const list = await rpc(d, 'tools/list');
    const tool = (
      list.body.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[]
    ).find((t) => t.name === 'get_ai_key_link');
    expect(tool?.annotations.readOnlyHint).toBe(true);
  });

  it('isn’t offered where the stack has no web app to link to', async () => {
    const { d: withSite } = deps();
    const { site: _site, ...d } = withSite;
    const list = await rpc(d, 'tools/list');
    expect(list.body.result.tools.map((t: { name: string }) => t.name)).not.toContain(
      'get_ai_key_link',
    );
    // And the assistant isn't sent to a page that isn't there, nor ever to ask for a key.
    const init = await rpc(d, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.body.result.instructions).toMatch(/Never ask for an AI key/);
    expect(init.body.result.instructions).not.toMatch(/get_ai_key_link/);
  });

  it('tells the assistant never to ask for a key', async () => {
    const { d } = deps();
    const init = await rpc(d, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.body.result.instructions).toMatch(/Never ask for an AI key/);
    expect(init.body.result.instructions).toMatch(/get_ai_key_link gives the page/);
    // #386: JobDeputy first; a page read by the assistant only for a job JobDeputy doesn't have.
    expect(init.body.result.instructions).toMatch(/look in JobDeputy first/);
    expect(init.body.result.instructions).toMatch(/bring_job/);
  });
});

describe('agent grants on every tool (#237, decision 0027)', () => {
  const JOB = 'a'.repeat(32);
  const allowed = {
    allow: true as const,
    grant: {
      userId: 'user-1',
      platform: 'claude',
      grantId: 'G1',
      version: 3,
    } as unknown as import('@jobdeputy/db').Grant,
  };
  function gated(decision: Decision | ((action: GrantAction) => Decision), enforce = true) {
    const authorize = vi.fn(async (_caller: unknown, action: GrantAction, _options?: unknown) =>
      typeof decision === 'function' ? decision(action) : decision,
    );
    const { d } = deps({
      grants: {
        enforce,
        platformFor: (clientId) => (clientId === 'mcp-client' ? 'claude' : undefined),
        authorize,
        table: 'Grants',
      },
    });
    return { d, authorize };
  }

  describe('save_ratings (#273)', () => {
    it('saves one rating per job (the last given wins) with the grant, linking Matches', async () => {
      const { d } = gated(allowed);
      const { body } = await rpc(d, 'tools/call', {
        name: 'save_ratings',
        arguments: {
          ratings: [
            { jobId: JOB, score: 40 },
            { jobId: JOB, score: 85, reasons: ['Go and AWS, as asked'] },
          ],
        },
      });
      expect(body.result.isError).toBeUndefined();
      expect(d.saveRatings).toHaveBeenCalledWith(
        'user-1',
        [{ jobId: JOB, score: 85, reasons: ['Go and AWS, as asked'] }],
        expect.objectContaining({ grantId: 'G1', platform: 'claude' }),
      );
      expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/matches');
    });

    it('answers limit_reached when the day’s ratings are used', async () => {
      const { d } = gated(allowed);
      d.saveRatings = vi.fn(async () => {
        throw new AgentDayLimitError('ratings_per_day', '2026-12-04T00:00:00.000Z');
      });
      const { body } = await rpc(d, 'tools/call', {
        name: 'save_ratings',
        arguments: { ratings: [{ jobId: JOB, score: 50 }] },
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent).toEqual({
        error: {
          code: 'limit_reached',
          limit: 'ratings_per_day',
          resetAt: '2026-12-04T00:00:00.000Z',
        },
      });
    });

    it('refuses a score out of range or more than 50 jobs, saving nothing', async () => {
      for (const ratings of [
        [{ jobId: JOB, score: 101 }],
        Array.from({ length: 51 }, () => ({ jobId: JOB, score: 1 })),
      ]) {
        const { d } = gated(allowed);
        const { body } = await rpc(d, 'tools/call', {
          name: 'save_ratings',
          arguments: { ratings },
        });
        expect(body.result?.isError ?? body.error).toBeTruthy();
        expect(d.saveRatings).not.toHaveBeenCalled();
      }
    });

    it('audits the ratings as the person reads them, naming the assistant', () => {
      const grant = { grantId: 'G1', platform: 'claude' };
      const one = agentRatingsAudit('Audit', grant, 1);
      expect(one).toMatchObject({
        table: 'Audit',
        entry: {
          name: 'agent.rated',
          entity: { type: 'grant', id: 'claude' },
          actor: 'user',
          summary: 'Claude rated 1 job',
          detail: { client: 'mcp', platform: 'claude', grantId: 'G1', count: 1 },
        },
      });
      expect(agentRatingsAudit('Audit', grant, 3).entry.summary).toBe('Claude rated 3 jobs');
      expect(
        agentRatingsAudit('Audit', { grantId: 'G2', platform: 'elsewhere' }, 2).entry.summary,
      ).toBe('An assistant rated 2 jobs');
    });

    it('saves nothing without a grant (ratings are counted per assistant)', async () => {
      const { d } = deps();
      const { body } = await rpc(d, 'tools/call', {
        name: 'save_ratings',
        arguments: { ratings: [{ jobId: JOB, score: 50 }] },
      });
      expect(body.result.isError).toBe(true);
      expect(d.saveRatings).not.toHaveBeenCalled();
    });
  });

  describe('record_application (#273)', () => {
    const PACKET = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2P';
    const issued = {
      userId: 'user-1',
      sk: `PACKET#${PACKET}`,
      type: 'agent_packet' as const,
      packetId: PACKET,
      jobId: JOB,
      grantId: 'G1',
      platform: 'claude',
      issuedAt: '2026-12-03T09:00:00.000Z',
      resumeDocumentId: 'R1',
      resumeReady: true,
      questionsVersion: 5,
      applicantVersion: 3,
      ttl: 1,
    };
    const record = (d: McpDeps, args: Record<string, unknown> = { jobId: JOB }) =>
      rpc(d, 'tools/call', { name: 'record_application', arguments: args });
    /** The job as the app reads it first (its stage). */
    const at = (d: McpDeps, status: string) => {
      d.jobs = vi.fn(async () => ok({ jobId: JOB, status, stageAt: 's', description: 'long' }));
      return d;
    };
    const stageChanged = (status: string) =>
      problem(409, 'Conflict', {
        code: 'stage-changed',
        requestId: 'req-1',
        job: { jobId: JOB, status },
      });

    it('records new → applied with the grant, without a packet, linking Applications', async () => {
      const d = at(gated(allowed).d, 'new');
      vi.mocked(d.setStage).mockResolvedValueOnce(ok({ jobId: JOB, status: 'applied' }));
      const { body } = await record(d);
      expect(body.result.isError).toBeUndefined();
      expect(d.setStage).toHaveBeenCalledWith(
        'user-1',
        JOB,
        { stage: 'applied', from: 'new' },
        'req-1',
        expect.objectContaining({ grantId: 'G1' }),
      );
      expect(vi.mocked(d.setStage).mock.calls[0]).toHaveLength(5);
      expect(d.readPacket).not.toHaveBeenCalled();
      expect(d.answerVersions).not.toHaveBeenCalled();
      // The job read first, as the app's own route reads it.
      expect(vi.mocked(d.jobs).mock.calls[0]?.[0]).toMatchObject({
        routeKey: 'GET /me/jobs/{jobId}',
        pathParameters: { jobId: JOB },
      });
      expect(body.result.content[1].text).toBe(
        'Open in JobDeputy: https://app.example/applications',
      );
    });

    it('with the caller’s packet for this job: its evidence goes with the change', async () => {
      const d = at(gated(allowed).d, 'new');
      d.readPacket = vi.fn(async () => issued);
      vi.mocked(d.setStage).mockResolvedValueOnce(ok({ jobId: JOB, status: 'applied' }));
      const { body } = await record(d, { jobId: JOB, packetId: PACKET });
      expect(body.result.isError).toBeUndefined();
      // The caller's own userId (from the token), never one from the input.
      expect(d.readPacket).toHaveBeenCalledWith('user-1', PACKET);
      expect(vi.mocked(d.setStage).mock.calls[0]?.[5]).toEqual({
        packetId: PACKET,
        issuedAt: issued.issuedAt,
        grantId: 'G1',
        platform: 'claude',
        resumeDocumentId: 'R1',
        resumeReady: true,
        questionsVersion: 5,
        applicantVersion: 3,
        // The answers now, beside the packet's, for #248.
        questionsVersionAtRecord: 6,
        applicantVersionAtRecord: 3,
        confirmedBy: 'person',
        recordedAt: new Date(1_000).toISOString(),
        recordedGrantId: 'G1',
        recordedPlatform: 'claude',
      });
      expect(d.answerVersions).toHaveBeenCalledWith('user-1');
    });

    it('reads no answer versions for a packet that carried no answers', async () => {
      const d = at(gated(allowed).d, 'new');
      const { questionsVersion: _q, applicantVersion: _a, ...noAnswers } = issued;
      d.readPacket = vi.fn(async () => noAnswers);
      vi.mocked(d.setStage).mockResolvedValueOnce(ok({ jobId: JOB, status: 'applied' }));
      await record(d, { jobId: JOB, packetId: PACKET });
      expect(d.answerVersions).not.toHaveBeenCalled();
      const evidence = vi.mocked(d.setStage).mock.calls[0]?.[5];
      expect(evidence).not.toHaveProperty('questionsVersionAtRecord');
      expect(evidence).not.toHaveProperty('applicantVersionAtRecord');
    });

    it('a guard that fails: checked fresh, the packet read again, written once more', async () => {
      const d = at(gated(allowed).d, 'new');
      const fresh = { ...allowed, grant: { ...allowed.grant, version: 4 } } as Decision;
      vi.mocked(d.grants?.authorize as NonNullable<McpDeps['grants']>['authorize'])
        .mockResolvedValueOnce(allowed)
        .mockResolvedValueOnce(fresh);
      d.readPacket = vi.fn(async () => issued);
      vi.mocked(d.setStage)
        .mockRejectedValueOnce(new GrantGuardError('changed'))
        .mockResolvedValueOnce(ok({ jobId: JOB, status: 'applied' }));
      const { body } = await record(d, { jobId: JOB, packetId: PACKET });
      expect(body.result.isError).toBeUndefined();
      expect(d.readPacket).toHaveBeenCalledTimes(2);
      expect(d.setStage).toHaveBeenCalledTimes(2);
    });

    it('a guard that fails on a revoked grant: consent asked again, recorded once at most', async () => {
      const d = at(gated(allowed).d, 'new');
      vi.mocked(d.grants?.authorize as NonNullable<McpDeps['grants']>['authorize'])
        .mockResolvedValueOnce(allowed)
        .mockResolvedValueOnce({
          allow: false,
          refusal: { code: 'consent_required', missingScopes: ['applications:write'] },
        });
      d.readPacket = vi.fn(async () => issued);
      vi.mocked(d.setStage).mockRejectedValueOnce(new GrantGuardError('changed'));
      const { body } = await record(d, { jobId: JOB, packetId: PACKET });
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent.error).toMatchObject({ code: 'consent_required' });
      expect(d.setStage).toHaveBeenCalledTimes(1);
    });

    it('another job’s packet, or none found: 404 packet-not-found, nothing changed', async () => {
      for (const found of [{ ...issued, jobId: 'b'.repeat(32) }, undefined]) {
        const d = at(gated(allowed).d, 'new');
        d.readPacket = vi.fn(async () => found);
        const { body } = await record(d, { jobId: JOB, packetId: PACKET });
        expect(body.result.isError).toBe(true);
        expect(JSON.parse(body.result.content[0].text)).toMatchObject({
          status: 404,
          code: 'packet-not-found',
        });
        expect(d.setStage).not.toHaveBeenCalled();
      }
    });

    it('already applied: not an error, said as nothing changed; a packet, as not added', async () => {
      // Found applied on the read, and found applied by the write (changed meanwhile).
      for (const where of ['read', 'write'] as const) {
        for (const packetId of [undefined, PACKET]) {
          const d = at(gated(allowed).d, where === 'read' ? 'applied' : 'new');
          d.readPacket = vi.fn(async () => issued);
          vi.mocked(d.setStage).mockResolvedValueOnce(stageChanged('applied'));
          const { body } = await record(d, packetId ? { jobId: JOB, packetId } : { jobId: JOB });
          expect(body.result.isError).toBeUndefined();
          const answer = JSON.parse(body.result.content[0].text);
          expect(answer).toMatchObject({ jobId: JOB, status: 'applied' });
          // Never the job's whole view (its description).
          expect(answer).not.toHaveProperty('description');
          expect(answer.unchanged).toBe(
            packetId
              ? 'It was already applied: nothing was changed, and this packet was not added to it.'
              : 'It was already applied: nothing was changed now.',
          );
          if (where === 'read') {
            expect(d.setStage).not.toHaveBeenCalled();
            expect(d.readPacket).not.toHaveBeenCalled();
          }
        }
      }
    });

    it('any other stage: 409 not-new, before any packet is looked at', async () => {
      for (const where of ['read', 'write'] as const) {
        const d = at(gated(allowed).d, where === 'read' ? 'interviewing' : 'new');
        d.readPacket = vi.fn(async () => issued);
        vi.mocked(d.setStage).mockResolvedValueOnce(stageChanged('interviewing'));
        const { body } = await record(d, { jobId: JOB, packetId: PACKET });
        expect(body.result.isError).toBe(true);
        expect(JSON.parse(body.result.content[0].text)).toMatchObject({
          status: 409,
          code: 'not-new',
        });
      }
      // A job not new answers so, whatever packet was named (none looked at).
      const d = at(gated(allowed).d, 'rejected');
      await record(d, { jobId: JOB, packetId: PACKET });
      expect(d.readPacket).not.toHaveBeenCalled();
    });

    it('a job not found is a 404, recording nothing', async () => {
      const d = gated(allowed).d;
      d.jobs = vi.fn(async () => problem(404, 'Not found', { requestId: 'req-1' }));
      const { body } = await record(d);
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({ status: 404 });
      expect(d.setStage).not.toHaveBeenCalled();
    });

    it('without a packet store, a fault (never a 404 that blames the packet)', async () => {
      const d = at(gated(allowed).d, 'new');
      delete d.readPacket;
      const { res } = await record(d, { jobId: JOB, packetId: PACKET });
      // A fault of ours (a 500 the API's alarm counts), never the packet's 404.
      expect(res.statusCode).toBe(500);
      expect(d.setStage).not.toHaveBeenCalled();
    });

    it('passes on the company’s cooldown (0013) as the app answers it', async () => {
      const d = at(gated(allowed).d, 'new');
      vi.mocked(d.setStage).mockResolvedValueOnce(
        problem(409, 'Cooling down', { code: 'cooling-down', until: 'u', requestId: 'req-1' }),
      );
      const { body } = await record(d);
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code: 'cooling-down' });
    });

    it('records nothing without a grant', async () => {
      const { d } = deps();
      const { body } = await record(d);
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code: 'grant-needed' });
      expect(d.setStage).not.toHaveBeenCalled();
    });

    it('refuses a packet ID that is not one, reading and recording nothing', async () => {
      const { d } = gated(allowed);
      const { body } = await record(d, { jobId: JOB, packetId: 'not-a-ulid' });
      // The SDK's own input check: invalid params (-32602), as a tool error.
      expect(body.result.isError).toBe(true);
      expect(body.result.content[0].text).toMatch(/^MCP error -32602: .*Not a packet ID/);
      expect(d.readPacket).not.toHaveBeenCalled();
      expect(d.setStage).not.toHaveBeenCalled();
    });

    it('is idempotent and not destructive', async () => {
      const { body } = await rpc(deps().d, 'tools/list');
      const tool = (body.result.tools as { name: string; annotations: unknown }[]).find(
        (t) => t.name === 'record_application',
      );
      expect(tool?.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
    });
  });

  describe('automatic applications (#249, decision 0028)', () => {
    const PACKET = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2P';
    const AUTO = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2A';
    const issued = {
      userId: 'user-1',
      sk: `PACKET#${PACKET}`,
      type: 'agent_packet' as const,
      packetId: PACKET,
      jobId: JOB,
      grantId: 'G1',
      platform: 'claude',
      issuedAt: '2026-12-03T09:00:00.000Z',
      ttl: 1,
    };
    const reservation = (over: Record<string, unknown> = {}) =>
      ({
        userId: 'user-1',
        sk: `GRANT#G1#AUTO#RES#${AUTO}`,
        type: 'auto_apply_reservation',
        autoApplyId: AUTO,
        grantId: 'G1',
        platform: 'claude',
        jobId: JOB,
        packetId: PACKET,
        reservedAt: new Date(0).toISOString(),
        // The test clock is at 1 second: in time.
        expiresAt: new Date(3_600_000).toISOString(),
        state: 'reserved',
        ttl: 1,
        ...over,
      }) as never;
    const setup = () => {
      const d = gated(allowed).d;
      d.jobs = vi.fn(async () => ok({ jobId: JOB, status: 'new' }));
      d.readPacket = vi.fn(async () => issued);
      return d;
    };
    const record = (d: McpDeps, args: Record<string, unknown>) =>
      rpc(d, 'tools/call', { name: 'record_application', arguments: args });

    it('records an automatic application with its reservation, as auto', async () => {
      const d = setup();
      vi.mocked(d.autoApply?.reservation as never as () => unknown).mockResolvedValueOnce(
        reservation(),
      );
      vi.mocked(d.setStage).mockResolvedValueOnce(ok({ jobId: JOB, status: 'applied' }));
      const { body } = await record(d, { jobId: JOB, packetId: PACKET, autoApplyId: AUTO });
      expect(body.result.isError).toBeUndefined();
      expect(d.autoApply?.reservation).toHaveBeenCalledWith('user-1', 'G1', AUTO);
      expect(vi.mocked(d.setStage).mock.calls[0]?.[5]).toMatchObject({
        confirmedBy: 'auto',
        autoApplyId: AUTO,
      });
      expect(d.autoApply?.pause).not.toHaveBeenCalled();
    });

    it('a late record is still recorded, then auto-apply pauses', async () => {
      const d = setup();
      vi.mocked(d.autoApply?.reservation as never as () => unknown).mockResolvedValueOnce(
        reservation({ state: 'expired' }),
      );
      vi.mocked(d.setStage).mockResolvedValueOnce(ok({ jobId: JOB, status: 'applied' }));
      const { body } = await record(d, { jobId: JOB, packetId: PACKET, autoApplyId: AUTO });
      expect(body.result.isError).toBeUndefined();
      expect(JSON.parse(body.result.content[0].text).autoApplyPaused).toMatch(/paused/);
      expect(d.autoApply?.pause).toHaveBeenCalledWith(
        expect.objectContaining({ grantId: 'G1' }),
        'user-1',
        'late_record',
      );
    });

    it.each([
      ['unknown', undefined],
      ['another job’s', reservation({ jobId: 'b'.repeat(32) })],
      ['another packet’s', reservation({ packetId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2X' })],
      ['already used', reservation({ state: 'committed' })],
      ['reported failed', reservation({ state: 'failed' })],
    ])('an autoApplyId %s is refused, nothing recorded, and auto-apply pauses', async (_, r) => {
      const d = setup();
      vi.mocked(d.autoApply?.reservation as never as () => unknown).mockResolvedValueOnce(r);
      const { body } = await record(d, { jobId: JOB, packetId: PACKET, autoApplyId: AUTO });
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text).code).toBe('auto-apply-mismatch');
      expect(d.setStage).not.toHaveBeenCalled();
      expect(d.autoApply?.pause).toHaveBeenCalledWith(expect.anything(), 'user-1', 'auto_mismatch');
    });

    it('an autoApplyId needs its packetId', async () => {
      const d = setup();
      const { body } = await record(d, { jobId: JOB, autoApplyId: AUTO });
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text).code).toBe('packet-needed');
      expect(d.setStage).not.toHaveBeenCalled();
    });

    it('report_auto_apply_failure frees the slot and pauses; only an open one of yours', async () => {
      const d = setup();
      const store = d.autoApply as NonNullable<McpDeps['autoApply']>;
      vi.mocked(store.reservation as never as () => unknown).mockResolvedValueOnce(reservation());
      const { body } = await rpc(d, 'tools/call', {
        name: 'report_auto_apply_failure',
        arguments: { autoApplyId: AUTO },
      });
      expect(body.result.isError).toBeUndefined();
      expect(store.release).toHaveBeenCalledWith(
        expect.objectContaining({ autoApplyId: AUTO }),
        'failed',
      );
      expect(store.pause).toHaveBeenCalledWith(expect.anything(), 'user-1', 'agent_failure');

      vi.mocked(store.reservation as never as () => unknown).mockResolvedValueOnce(
        reservation({ state: 'committed' }),
      );
      const again = await rpc(d, 'tools/call', {
        name: 'report_auto_apply_failure',
        arguments: { autoApplyId: AUTO },
      });
      expect(again.body.result.isError).toBe(true);
      expect(JSON.parse(again.body.result.content[0].text).code).toBe('auto-apply-not-open');
      expect(store.release).toHaveBeenCalledTimes(1);
    });

    it('application_packet mode auto passes the grant and the questions; a refusal is confirm_required', async () => {
      const d = setup();
      d.applicationPacket = vi.fn(async () =>
        problem(409, 'Ask the person', {
          code: 'confirm_required',
          reasons: ['site_not_supported'],
          requestId: 'req-1',
        }),
      );
      const { body } = await rpc(d, 'tools/call', {
        name: 'application_packet',
        arguments: { jobId: JOB, mode: 'auto', questions: ['Why us?'] },
      });
      expect(vi.mocked(d.applicationPacket).mock.calls[0]?.[5]).toEqual({
        questions: ['Why us?'],
        grant: allowed.grant,
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent).toEqual({
        error: { code: 'confirm_required', reasons: ['site_not_supported'] },
      });
    });
  });

  describe('application_packet (#273)', () => {
    const scoped = (version: number, scopes: string[]) =>
      ({
        allow: true,
        grant: { ...allowed.grant, version, scopes: new Set(scopes) },
      }) as Decision;

    it('issues a packet for the job with the grant and its scopes, linking Matches', async () => {
      const { d } = gated(scoped(3, ['applications:write', 'documents:read']));
      const { body } = await rpc(d, 'tools/call', {
        name: 'application_packet',
        arguments: { jobId: JOB },
      });
      expect(body.result.isError).toBeUndefined();
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({ packetId: 'P1' });
      expect(d.applicationPacket).toHaveBeenCalledWith(
        'user-1',
        JOB,
        'req-1',
        expect.objectContaining({ grantId: 'G1', platform: 'claude' }),
        new Set(['applications:write', 'documents:read']),
      );
      expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/matches');
    });

    it('a guard that fails: checked fresh, issued once more with the fresh grant’s scopes', async () => {
      const { d, authorize } = gated(allowed);
      authorize
        .mockResolvedValueOnce(scoped(3, ['applications:write']))
        .mockResolvedValueOnce(scoped(4, ['applications:write', 'profile:read']));
      d.applicationPacket = vi
        .fn<NonNullable<McpDeps['applicationPacket']>>()
        .mockRejectedValueOnce(new GrantGuardError('changed'))
        .mockResolvedValueOnce(ok({ packetId: 'P2' }));
      const { body } = await rpc(d, 'tools/call', {
        name: 'application_packet',
        arguments: { jobId: JOB },
      });
      expect(body.result.isError).toBeUndefined();
      expect(authorize.mock.calls[1]?.[2]).toEqual({ fresh: true });
      const calls = vi.mocked(d.applicationPacket).mock.calls;
      expect(calls.map((c) => c[4])).toEqual([
        new Set(['applications:write']),
        new Set(['applications:write', 'profile:read']),
      ]);
    });

    it('a guard that fails on a revoked grant: consent asked again, nothing issued', async () => {
      const { d, authorize } = gated(allowed);
      authorize.mockResolvedValueOnce(scoped(3, ['applications:write'])).mockResolvedValueOnce({
        allow: false,
        refusal: { code: 'consent_required', missingScopes: ['applications:write'] },
      });
      d.applicationPacket = vi.fn(async () => {
        throw new GrantGuardError('changed');
      });
      const { body } = await rpc(d, 'tools/call', {
        name: 'application_packet',
        arguments: { jobId: JOB },
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent.error).toMatchObject({ code: 'consent_required' });
      expect(d.applicationPacket).toHaveBeenCalledTimes(1);
    });

    it('is a write the assistant can repeat only by issuing another packet', async () => {
      const { body } = await rpc(deps().d, 'tools/list');
      const tool = (body.result.tools as { name: string; annotations: unknown }[]).find(
        (t) => t.name === 'application_packet',
      );
      expect(tool?.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      });
    });

    it('passes on the app’s refusal of a job no longer new', async () => {
      const { d } = gated(allowed);
      d.applicationPacket = vi.fn(async () =>
        problem(409, 'Not a new job', { code: 'not-new', requestId: 'req-1' }),
      );
      const { body } = await rpc(d, 'tools/call', {
        name: 'application_packet',
        arguments: { jobId: JOB },
      });
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code: 'not-new' });
    });

    it('answers limit_reached when the day’s packets are used', async () => {
      const { d } = gated(allowed);
      d.applicationPacket = vi.fn(async () => {
        throw new AgentDayLimitError('packets_per_day', '2026-12-04T00:00:00.000Z');
      });
      const { body } = await rpc(d, 'tools/call', {
        name: 'application_packet',
        arguments: { jobId: JOB },
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent).toEqual({
        error: {
          code: 'limit_reached',
          limit: 'packets_per_day',
          resetAt: '2026-12-04T00:00:00.000Z',
        },
      });
    });

    it('refuses a job ID that is not one, issuing nothing', async () => {
      for (const jobId of ['', 'x'.repeat(33), '../other', 42]) {
        const { d } = gated(allowed);
        const { body } = await rpc(d, 'tools/call', {
          name: 'application_packet',
          arguments: { jobId },
        });
        expect(body.result?.isError ?? body.error).toBeTruthy();
        expect(d.applicationPacket).not.toHaveBeenCalled();
      }
    });

    it('issues nothing without a grant (packets are counted per assistant)', async () => {
      const { d } = deps();
      const { body } = await rpc(d, 'tools/call', {
        name: 'application_packet',
        arguments: { jobId: JOB },
      });
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code: 'grant-needed' });
      expect(d.applicationPacket).not.toHaveBeenCalled();
    });
  });

  describe('get_tailoring_packet (#273)', () => {
    const scoped = (scopes: string[]) =>
      ({ allow: true, grant: { ...allowed.grant, scopes: new Set(scopes) } }) as Decision;
    const read = (d: McpDeps, companyKey: unknown = 'greenhouse:acme') =>
      rpc(d, 'tools/call', { name: 'get_tailoring_packet', arguments: { companyKey } });

    it('reads the packet as the caller, with the grant’s scopes, linking Matches', async () => {
      const { d, authorize } = gated(scoped(['documents:read']));
      const { body } = await read(d);
      expect(authorize.mock.calls[0]?.[1]).toEqual({ scope: 'documents:read' });
      expect(body.result.isError).toBeUndefined();
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({
        companyKey: 'greenhouse:acme',
      });
      expect(d.tailoringPacket).toHaveBeenCalledWith(
        'user-1',
        'greenhouse:acme',
        'req-1',
        new Set(['documents:read']),
        'claude',
        undefined,
      );
      expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/matches');
    });

    it('passes one job on, for a cover letter', async () => {
      const { d } = gated(scoped(['documents:read']));
      await rpc(d, 'tools/call', {
        name: 'get_tailoring_packet',
        arguments: { companyKey: 'greenhouse:acme', jobId: JOB },
      });
      expect(d.tailoringPacket).toHaveBeenCalledWith(
        'user-1',
        'greenhouse:acme',
        'req-1',
        new Set(['documents:read']),
        'claude',
        JOB,
      );
    });

    it('without documents:read: consent asked for it, nothing read', async () => {
      const { d } = gated({
        allow: false,
        refusal: { code: 'consent_required', missingScopes: ['documents:read'] },
      });
      const { body } = await read(d);
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent.error).toEqual({
        code: 'consent_required',
        missingScopes: ['documents:read'],
      });
      expect(d.tailoringPacket).not.toHaveBeenCalled();
    });

    it('passes on not_structured and no_jobs as the tool’s error', async () => {
      for (const [status, code] of [
        [409, 'not_structured'],
        [404, 'no_jobs'],
      ] as const) {
        const { d } = gated(scoped(['documents:read']));
        d.tailoringPacket = vi.fn(async () => problem(status, 'x', { code, requestId: 'req-1' }));
        const { body } = await read(d);
        expect(body.result.isError).toBe(true);
        expect(JSON.parse(body.result.content[0].text)).toMatchObject({ code });
      }
    });

    it('is read-only, and refuses a company key that is not one', async () => {
      const { body } = await rpc(deps().d, 'tools/list');
      const tool = (body.result.tools as { name: string; annotations: unknown }[]).find(
        (t) => t.name === 'get_tailoring_packet',
      );
      expect(tool?.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      });
      for (const companyKey of ['', 42]) {
        const { d } = gated(allowed);
        const res = await read(d, companyKey);
        expect(res.body.result?.isError ?? res.body.error).toBeTruthy();
        expect(d.tailoringPacket).not.toHaveBeenCalled();
      }
    });
  });

  describe('get_interview_packet (#157)', () => {
    const scoped = (scopes: string[]) =>
      ({ allow: true, grant: { ...allowed.grant, scopes: new Set(scopes) } }) as Decision;
    const read = (d: McpDeps, jobId: unknown = JOB) =>
      rpc(d, 'tools/call', { name: 'get_interview_packet', arguments: { jobId } });
    const instructionsOf = async (d: McpDeps): Promise<string> =>
      (
        await rpc(d, 'initialize', {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'test', version: '1' },
        })
      ).body.result.instructions;

    it('reads the packet as the caller, with the scope the tailoring packet needs', async () => {
      const { d, authorize } = gated(scoped(['documents:read']));
      const { body } = await read(d);
      expect(authorize.mock.calls[0]?.[1]).toEqual({ scope: 'documents:read' });
      expect(MCP_TOOL_ACTIONS.get_interview_packet).toEqual(MCP_TOOL_ACTIONS.get_tailoring_packet);
      expect(body.result.isError).toBeUndefined();
      expect(d.interviewPacket).toHaveBeenCalledWith(
        'user-1',
        JOB,
        'req-1',
        new Set(['documents:read']),
        'claude',
      );
    });

    it('is listed as read-only, takes one job ID alone, and refuses one that is not one', async () => {
      const { body } = await rpc(deps().d, 'tools/list');
      const tool = (
        body.result.tools as {
          name: string;
          annotations: unknown;
          inputSchema: { properties: object; required: string[] };
        }[]
      ).find((t) => t.name === 'get_interview_packet');
      expect(tool?.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      });
      expect(Object.keys(tool?.inputSchema.properties ?? {})).toEqual(['jobId']);
      expect(tool?.inputSchema.required).toEqual(['jobId']);
      for (const jobId of ['', 'not-a-job', 42]) {
        const { d } = gated(allowed);
        const res = await read(d, jobId);
        expect(res.body.result?.isError ?? res.body.error).toBeTruthy();
        expect(d.interviewPacket).not.toHaveBeenCalled();
      }
    });

    it('where the stage has it off: not listed, not named in the instructions, refused', async () => {
      expect(await instructionsOf(deps().d)).toContain('get_interview_packet');
      const { d } = deps();
      delete d.interviewPacket;
      const list = await rpc(d, 'tools/list');
      expect(list.body.result.tools.map((t: { name: string }) => t.name)).not.toContain(
        'get_interview_packet',
      );
      expect(await instructionsOf(d)).not.toMatch(/interview_packet|practise/);
      const { body } = await read(d);
      expect(body.result?.isError ?? body.error).toBeTruthy();
    });

    it('notes the documents read, and the profile’s only where the grant allows it', async () => {
      let n = 0;
      const kinds = async (scopes: string[]) => {
        n += 1;
        const { d } = gated({
          allow: true,
          grant: { ...allowed.grant, grantId: `G-interview-${n}`, scopes: new Set(scopes) },
        } as Decision);
        const note = vi.fn(async () => true);
        d.grants = { ...(d.grants as NonNullable<McpDeps['grants']>), noteRead: note };
        await read(d);
        return note.mock.calls.map((c) => (c as unknown[])[2]);
      };
      expect(await kinds(['documents:read', 'profile:read'])).toEqual(['documents', 'profile']);
      expect(await kinds(['documents:read'])).toEqual(['documents']);
    });

    it('logs the call, never what the packet holds', async () => {
      const logged: string[] = [];
      const spies = [process.stdout, process.stderr].map((stream) =>
        vi.spyOn(stream, 'write').mockImplementation((chunk) => logged.push(String(chunk)) > 0),
      );
      const { d } = gated(scoped(['documents:read']));
      d.interviewPacket = vi.fn(async () => ok({ job: { description: 'SECRET-POSTING-TEXT' } }));
      await read(d);
      for (const spy of spies) spy.mockRestore();
      const lines = logged.join('');
      expect(lines).toContain('get_interview_packet');
      expect(lines).not.toContain('SECRET-POSTING-TEXT');
    });
  });

  it('#611: says a word-list score is a skills match, not the full match score', async () => {
    const { body } = await rpc(deps().d, 'tools/list');
    const described = (name: string) =>
      (body.result.tools as { name: string; description: string }[]).find((t) => t.name === name)
        ?.description;
    expect(described('get_tailoring_packet')).toContain('`word_list`');
    for (const name of ['get_tailoring', 'save_drafts']) {
      expect(described(name)).toContain('word_list');
      expect(described(name)).toContain('not the full match score');
    }
  });

  describe('save_drafts (#273)', () => {
    const DRAFT = {
      companyKey: 'greenhouse:acme',
      savedAt: '2026-12-01T00:00:00.000Z',
      summary: 'Backend engineer building APIs.',
      skills: [{ group: 'Languages', items: ['TypeScript'] }],
      experience: [{ id: 'e1', bullets: ['Built APIs in TypeScript.'] }],
      projects: [],
    };
    const save = (d: McpDeps, args: unknown = DRAFT) =>
      rpc(d, 'tools/call', { name: 'save_drafts', arguments: args });

    it('saves the draft with the grant and its scopes, answering the version and linking Matches', async () => {
      const scopes = new Set(['drafts:write', 'documents:read']);
      const { d, authorize } = gated({
        allow: true,
        grant: { ...allowed.grant, scopes },
      } as Decision);
      const { body } = await save(d);
      expect(authorize.mock.calls[0]?.[1]).toEqual({ scope: 'drafts:write' });
      expect(body.result.isError).toBeUndefined();
      // The grant's scopes: the confirmed skills are evidence only with profile:read.
      expect(d.saveResumeDraft).toHaveBeenCalledWith(
        'user-1',
        DRAFT,
        'req-1',
        expect.objectContaining({ grantId: 'G1', platform: 'claude' }),
        scopes,
      );
      expect(JSON.parse(body.result.content[0].text)).toEqual({
        documentId: 'D9',
        status: 'queued',
      });
      expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/matches');
    });

    it('passes a refused draft’s issues on as the tool’s error, so the assistant can fix them', async () => {
      const { d } = gated(allowed);
      d.saveResumeDraft = vi.fn(async () =>
        problem(422, 'Draft not saved', {
          code: 'draft_issues',
          issues: ['the number 40 is not in the résumé'],
          requestId: 'req-1',
        }),
      );
      const { body } = await save(d);
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({
        code: 'draft_issues',
        issues: ['the number 40 is not in the résumé'],
      });
    });

    it('answers limit_reached when the day’s drafts are used', async () => {
      const { d } = gated(allowed);
      d.saveResumeDraft = vi.fn(async () => {
        throw new AgentDayLimitError('drafts_per_day', '2026-12-04T00:00:00.000Z');
      });
      const { body } = await save(d);
      expect(body.result.structuredContent).toEqual({
        error: {
          code: 'limit_reached',
          limit: 'drafts_per_day',
          resetAt: '2026-12-04T00:00:00.000Z',
        },
      });
    });

    it('a guard that fails on a revoked grant: consent asked again', async () => {
      const { d, authorize } = gated(allowed);
      authorize.mockResolvedValueOnce(allowed).mockResolvedValueOnce({
        allow: false,
        refusal: { code: 'consent_required', missingScopes: ['drafts:write'] },
      });
      d.saveResumeDraft = vi.fn(async () => {
        throw new GrantGuardError('changed');
      });
      const { body } = await save(d);
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent.error).toMatchObject({ code: 'consent_required' });
      expect(d.saveResumeDraft).toHaveBeenCalledTimes(1);
    });

    it('is a write that is never idempotent, and refuses a draft not in the shape', async () => {
      const { body } = await rpc(deps().d, 'tools/list');
      const tool = (body.result.tools as { name: string; annotations: unknown }[]).find(
        (t) => t.name === 'save_drafts',
      );
      expect(tool?.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      });
      for (const args of [
        { ...DRAFT, savedAt: 'yesterday' },
        { ...DRAFT, summary: '' },
        { ...DRAFT, experience: [{ id: 'not an id', bullets: ['x'] }] },
        { ...DRAFT, skills: [{ group: 'Languages', items: [] }] },
      ]) {
        const { d } = gated(allowed);
        const res = await save(d, args);
        expect(res.body.result?.isError ?? res.body.error).toBeTruthy();
        expect(d.saveResumeDraft).not.toHaveBeenCalled();
      }
      // Only the parts: a whole résumé's other sections are never passed on.
      const { d } = gated(allowed);
      await save(d, { ...DRAFT, contact: { name: 'Someone Else' } });
      expect(d.saveResumeDraft).toHaveBeenCalledWith(
        'user-1',
        DRAFT,
        'req-1',
        expect.anything(),
        undefined,
      );
    });

    it('saves nothing without a grant (drafts are counted per assistant)', async () => {
      const { d } = deps();
      const { body } = await save(d);
      expect(body.result.isError).toBe(true);
      expect(d.saveResumeDraft).not.toHaveBeenCalled();
    });
  });

  describe('save_letter_draft (#273)', () => {
    const VERSION = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
    const LETTER = {
      jobId: JOB,
      savedAt: '2026-12-01T00:00:00.000Z',
      paragraphs: ['I build APIs in TypeScript at Acme.', 'I would like to do so for you.'],
    };
    const save = (d: McpDeps, args: unknown = LETTER) =>
      rpc(d, 'tools/call', { name: 'save_letter_draft', arguments: args });

    it('saves the letter with the grant and its scopes, answering the letter and linking Matches', async () => {
      const scopes = new Set(['drafts:write', 'documents:read']);
      const { d, authorize } = gated({
        allow: true,
        grant: { ...allowed.grant, scopes },
      } as Decision);
      const { body } = await save(d, { ...LETTER, resumeDocumentId: VERSION });
      expect(authorize.mock.calls[0]?.[1]).toEqual({ scope: 'drafts:write' });
      expect(body.result.isError).toBeUndefined();
      expect(d.saveLetterDraft).toHaveBeenCalledWith(
        'user-1',
        { ...LETTER, resumeDocumentId: VERSION },
        'req-1',
        expect.objectContaining({ grantId: 'G1', platform: 'claude' }),
        scopes,
      );
      expect(JSON.parse(body.result.content[0].text)).toEqual({
        documentId: 'L9',
        status: 'queued',
      });
      expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/matches');
    });

    it('passes a refused letter’s issues on as the tool’s error', async () => {
      const { d } = gated(allowed);
      d.saveLetterDraft = vi.fn(async () =>
        problem(422, 'Draft not saved', {
          code: 'draft_issues',
          issues: ['the number 40 is not in the résumé'],
          requestId: 'req-1',
        }),
      );
      const { body } = await save(d);
      expect(body.result.isError).toBe(true);
      expect(JSON.parse(body.result.content[0].text)).toMatchObject({
        code: 'draft_issues',
        issues: ['the number 40 is not in the résumé'],
      });
    });

    it('answers limit_reached when the day’s drafts are used', async () => {
      const { d } = gated(allowed);
      d.saveLetterDraft = vi.fn(async () => {
        throw new AgentDayLimitError('drafts_per_day', '2026-12-04T00:00:00.000Z');
      });
      const { body } = await save(d);
      expect(body.result.structuredContent).toEqual({
        error: {
          code: 'limit_reached',
          limit: 'drafts_per_day',
          resetAt: '2026-12-04T00:00:00.000Z',
        },
      });
    });

    it('a guard that fails on a revoked grant: consent asked again', async () => {
      const { d, authorize } = gated(allowed);
      authorize.mockResolvedValueOnce(allowed).mockResolvedValueOnce({
        allow: false,
        refusal: { code: 'consent_required', missingScopes: ['drafts:write'] },
      });
      d.saveLetterDraft = vi.fn(async () => {
        throw new GrantGuardError('changed');
      });
      const { body } = await save(d);
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent.error).toMatchObject({ code: 'consent_required' });
    });

    it('is a write that is never idempotent, and refuses a letter not in the shape', async () => {
      const { body } = await rpc(deps().d, 'tools/list');
      const tool = (body.result.tools as { name: string; annotations: unknown }[]).find(
        (t) => t.name === 'save_letter_draft',
      );
      expect(tool?.annotations).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      });
      for (const args of [
        { ...LETTER, savedAt: 'yesterday' },
        { ...LETTER, paragraphs: [] },
        { ...LETTER, paragraphs: ['x'.repeat(1_501)] },
        { ...LETTER, paragraphs: Array.from({ length: 7 }, () => 'A paragraph.') },
        { ...LETTER, jobId: 'not a job' },
        { ...LETTER, resumeDocumentId: 'not an id' },
      ]) {
        const { d } = gated(allowed);
        const res = await save(d, args);
        expect(res.body.result?.isError ?? res.body.error).toBeTruthy();
        expect(d.saveLetterDraft).not.toHaveBeenCalled();
      }
      // Only the body: a header of the assistant's own is never passed on.
      const { d } = gated(allowed);
      await save(d, { ...LETTER, contact: { name: 'Someone Else' } });
      expect(d.saveLetterDraft).toHaveBeenCalledWith(
        'user-1',
        LETTER,
        'req-1',
        expect.anything(),
        undefined,
      );
    });

    it('saves nothing without a grant (drafts are counted per assistant)', async () => {
      const { d } = deps();
      const { body } = await save(d);
      expect(body.result.isError).toBe(true);
      expect(d.saveLetterDraft).not.toHaveBeenCalled();
    });
  });

  describe('save_answers (#273)', () => {
    const ANSWERS = [
      { question: 'Why us?', answer: 'Your API work.' },
      { question: 'Notice period?', answer: 'Two weeks.' },
      { question: 'Salary?', answer: 'Open.' },
    ];

    it('saves the answers with the grant, saying what was saved, never the other answers', async () => {
      const { d } = gated(allowed);
      d.saveAnswers = vi.fn(async () =>
        ok({
          version: 3,
          // The person's other saved answers: never in the tool's answer.
          entries: [{ id: 'Q1', question: 'Private?', answer: 'Secret', savedAt: 'x' }],
          skipped: ['Notice period?'],
          full: [],
          invalid: ['Salary?'],
        }),
      );
      const { body } = await rpc(d, 'tools/call', {
        name: 'save_answers',
        arguments: { answers: ANSWERS },
      });
      expect(body.result.isError).toBeUndefined();
      expect(d.saveAnswers).toHaveBeenCalledWith(
        'user-1',
        ANSWERS,
        expect.any(String),
        expect.objectContaining({ grantId: 'G1', platform: 'claude' }),
      );
      expect(JSON.parse(body.result.content[0].text)).toEqual({
        saved: ['Why us?'],
        skipped: ['Notice period?'],
        full: [],
        invalid: ['Salary?'],
      });
      expect(JSON.stringify(body.result)).not.toContain('Secret');
      expect(body.result.content[1].text).toBe('Open in JobDeputy: https://app.example/profile');
    });

    it('answers limit_reached when the day’s answers are used', async () => {
      const { d } = gated(allowed);
      d.saveAnswers = vi.fn(async () => {
        throw new AgentDayLimitError('drafts_per_day', '2026-12-04T00:00:00.000Z');
      });
      const { body } = await rpc(d, 'tools/call', {
        name: 'save_answers',
        arguments: { answers: ANSWERS.slice(0, 1) },
      });
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent).toEqual({
        error: {
          code: 'limit_reached',
          limit: 'drafts_per_day',
          resetAt: '2026-12-04T00:00:00.000Z',
        },
      });
    });

    it('passes a refusal of the add through as it is (no profile change, no 200)', async () => {
      const { d } = gated(allowed);
      d.saveAnswers = vi.fn(async () =>
        problem(409, 'Try again', { detail: 'Busy', code: 'try-again', requestId: 'r' }),
      );
      const { body } = await rpc(d, 'tools/call', {
        name: 'save_answers',
        arguments: { answers: ANSWERS.slice(0, 1) },
      });
      expect(body.result.isError).toBe(true);
    });

    it('refuses more than 10, an empty answer, one too long or a question twice, saving nothing', async () => {
      for (const answers of [
        Array.from({ length: 11 }, (_, i) => ({ question: `Q${i}?`, answer: 'A' })),
        [{ question: 'Why us?', answer: '  ' }],
        [{ question: 'Why us?', answer: 'x'.repeat(1001) }],
        // The same question twice (as saves match them): the answer couldn't say which went in.
        [
          { question: 'Why us?', answer: 'A' },
          { question: 'why us', answer: 'B' },
        ],
      ]) {
        const { d } = gated(allowed);
        const { body } = await rpc(d, 'tools/call', {
          name: 'save_answers',
          arguments: { answers },
        });
        expect(body.result?.isError ?? body.error).toBeTruthy();
        expect(d.saveAnswers).not.toHaveBeenCalled();
      }
    });

    it('saves nothing without a grant (answers are counted per assistant)', async () => {
      const { d } = deps();
      const { body } = await rpc(d, 'tools/call', {
        name: 'save_answers',
        arguments: { answers: ANSWERS.slice(0, 1) },
      });
      expect(body.result.isError).toBe(true);
      expect(d.saveAnswers).not.toHaveBeenCalled();
    });
  });

  describe('agent reads in the audit log, once a day (#274)', () => {
    const noting = (outcome: boolean | Error = true) => {
      const { d } = gated(allowed);
      const noteRead = vi.fn(async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      });
      d.grants = { ...(d.grants as NonNullable<McpDeps['grants']>), noteRead };
      return { d, noteRead };
    };

    it('notes a profile read and a documents read, by kind, after the answer', async () => {
      const { d, noteRead } = noting();
      const profile = await rpc(d, 'tools/call', { name: 'get_profile', arguments: {} });
      expect(profile.body.result.isError).toBeFalsy();
      expect(noteRead).toHaveBeenLastCalledWith(
        'user-1',
        expect.objectContaining({ grantId: 'G1', platform: 'claude' }),
        'profile',
      );
      await rpc(d, 'tools/call', { name: 'list_resumes', arguments: {} });
      expect(noteRead).toHaveBeenLastCalledWith('user-1', expect.anything(), 'documents');
    });

    it('notes the tailoring packet’s profile read too, only where the grant allows it (#273)', async () => {
      // A grant of its own per call: each container remembers the day's notes by grant.
      let n = 0;
      const kinds = async (scopes: string[]) => {
        n += 1;
        const { d: g } = gated({
          allow: true,
          grant: { ...allowed.grant, grantId: `G-packet-${n}`, scopes: new Set(scopes) },
        } as Decision);
        const note = vi.fn(async () => true);
        g.grants = { ...(g.grants as NonNullable<McpDeps['grants']>), noteRead: note };
        await rpc(g, 'tools/call', {
          name: 'get_tailoring_packet',
          arguments: { companyKey: 'greenhouse:acme' },
        });
        return note.mock.calls.map((c) => (c as unknown[])[2]);
      };
      // With profile:read the confirmed skills were given, so the profile was read too.
      expect(await kinds(['documents:read', 'profile:read'])).toEqual(['documents', 'profile']);
      expect(await kinds(['documents:read'])).toEqual(['documents']);
    });

    it('search_jobs reads, uses and notes what is saved only with profile:read (#619)', async () => {
      let n = 0;
      /** One call under a grant of these scopes, for a person with (or without) things saved. */
      const searched = async (scopes: string[], args: object, saves = true) => {
        n += 1;
        const { d: g } = gated({
          allow: true,
          grant: { ...allowed.grant, grantId: `G-search-${n}`, scopes: new Set(scopes) },
        } as Decision);
        const note = vi.fn(async () => true);
        g.grants = { ...(g.grants as NonNullable<McpDeps['grants']>), noteRead: note };
        const read = vi.fn(async (event: { routeKey: string }) =>
          ok(
            event.routeKey === 'GET /me/roles'
              ? {
                  roles: saves
                    ? [
                        {
                          roleId: 'R1',
                          title: 'Zookeeper',
                          altTitles: [],
                          seniority: [],
                          exclude: [],
                          priority: 50,
                          active: true,
                        },
                      ]
                    : [],
                }
              : { version: 1, locations: saves ? [{ region: 'WA', country: 'US' }] : [] },
          ),
        );
        g.profile = read as never;
        const { body } = await rpc(g, 'tools/call', { name: 'search_jobs', arguments: args });
        return {
          isError: body.result.isError,
          answer: JSON.parse(body.result.content[0].text),
          reads: read.mock.calls.length,
          noted: note.mock.calls.map((c) => (c as unknown[])[2]),
          search: vi.mocked(g.searchCatalog as NonNullable<McpDeps['searchCatalog']>).mock.calls,
        };
      };

      // With the permission, the same person's settings are read, used, named and noted.
      const may = await searched(['jobs:read', 'profile:read'], { country: 'US' });
      expect(may.answer.savedFilters).toMatchObject({ roles: [{ title: 'Zookeeper' }] });
      expect([may.reads, may.noted]).toEqual([2, ['profile']]);

      // #1036: what a call leaves out reaches the search.
      const { search } = await searched(['jobs:read'], {
        country: 'US',
        excludeCompanies: ['Example Corp', 'example corp'],
        postedWithin: 'week',
        payStatedOnly: true,
      });
      expect(search[0]?.[0].wanted?.search).toMatchObject({
        excludeCompanies: ['Example Corp'],
        postedWithin: 'week',
        payStatedOnly: true,
      });

      const mayNot = await searched(['jobs:read'], { country: 'US' });
      expect(mayNot.isError).toBeFalsy();
      expect(mayNot.answer).not.toHaveProperty('savedFilters');
      expect(mayNot.search).toEqual([[{ country: 'US' }]]);
      expect([mayNot.reads, mayNot.noted]).toEqual([0, []]);

      // With no country, the refusal is word for word the one for a person with nothing saved.
      const refused = await searched(['jobs:read'], {});
      expect(refused.isError).toBe(true);
      expect(refused.answer).toMatchObject({ status: 400, title: 'No country to search in' });
      expect(refused.answer).toEqual(
        (await searched(['jobs:read', 'profile:read'], {}, false)).answer,
      );
      expect([refused.reads, refused.noted, refused.search]).toEqual([0, [], []]);
    });

    it('notes nothing for other reads, or for a read that failed', async () => {
      const { d, noteRead } = noting();
      await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(noteRead).not.toHaveBeenCalled();
      const failing: McpDeps = {
        ...d,
        profile: async () => ({
          statusCode: 404,
          headers: { 'content-type': 'application/problem+json' },
          body: JSON.stringify({ code: 'profile_not_found', title: 'No profile yet' }),
        }),
      };
      const { body } = await rpc(failing, 'tools/call', { name: 'get_profile', arguments: {} });
      expect(body.result.isError).toBe(true);
      expect(noteRead).not.toHaveBeenCalled();
    });

    it('notes a grant’s kind once per container per day: later reads skip the write', async () => {
      const { d, noteRead } = noting();
      const once = { ...allowed, grant: { ...allowed.grant, grantId: 'G-once' } };
      d.grants = {
        ...(d.grants as NonNullable<McpDeps['grants']>),
        authorize: vi.fn(async () => once),
      };
      await rpc(d, 'tools/call', { name: 'get_profile', arguments: {} });
      await rpc(d, 'tools/call', { name: 'get_profile', arguments: {} });
      expect(noteRead).toHaveBeenCalledTimes(1);
      await rpc(d, 'tools/call', { name: 'list_resumes', arguments: {} });
      expect(noteRead).toHaveBeenCalledTimes(2);
    });

    it('answers all the same when the note can’t be written, and tries again next read', async () => {
      const { d, noteRead } = noting(new Error('throttled'));
      const failing = { ...allowed, grant: { ...allowed.grant, grantId: 'G-fail' } };
      d.grants = {
        ...(d.grants as NonNullable<McpDeps['grants']>),
        authorize: vi.fn(async () => failing),
      };
      const { body } = await rpc(d, 'tools/call', { name: 'get_profile', arguments: {} });
      expect(body.result.isError).toBeFalsy();
      await rpc(d, 'tools/call', { name: 'get_profile', arguments: {} });
      expect(noteRead).toHaveBeenCalledTimes(2);
    });

    it('builds the day’s entry: who read what kind, never what it read', () => {
      const write = agentReadAudit(
        'Audit',
        { grantId: 'G1', platform: 'claude-code' },
        'documents',
      );
      expect(write).toMatchObject({
        table: 'Audit',
        entry: {
          name: 'agent.read',
          entity: { type: 'grant', id: 'claude-code' },
          actor: 'user',
          summary: 'Claude Code read your documents today',
          detail: { client: 'mcp', platform: 'claude-code', grantId: 'G1', kind: 'documents' },
        },
      });
    });
  });

  describe('per-grant call limits (#241)', () => {
    const counted = (result: import('@jobdeputy/db').CallCount | Error) => {
      const { d, authorize } = gated(allowed);
      const countCall = vi.fn(async () => {
        if (result instanceof Error) throw result;
        return result;
      });
      d.grants = { ...(d.grants as NonNullable<McpDeps['grants']>), countCall };
      return { d, authorize, countCall };
    };

    it('counts each allowed call against its grant, by the caller’s tier and platform', async () => {
      const { d, countCall } = counted({ ok: true });
      const premium = { ...d, verify: async () => ({ ...CLAIMS, 'cognito:groups': '[premium]' }) };
      const { body } = await rpc(premium, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(body.result.isError).toBeFalsy();
      expect(countCall).toHaveBeenCalledWith('user-1', 'G1', 'premium', 'claude');
    });

    it('a minute used up: rate_limited with when, and the tool never runs', async () => {
      const { d } = counted({ ok: false, limit: 'calls_per_minute', retryAfter: 18 });
      const { res, body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(res.statusCode).toBe(200);
      expect(body.result.structuredContent).toEqual({
        error: { code: 'rate_limited', retryAfter: 18 },
      });
      expect(body.result.content[0].text).toContain('Wait 18 seconds');
      expect(d.jobs).not.toHaveBeenCalled();
    });

    it('a day used up: limit_reached, naming the limit and when it resets', async () => {
      const resetAt = '2026-12-04T00:00:00.000Z';
      const { d } = counted({ ok: false, limit: 'calls_per_day', resetAt });
      const { body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(body.result.structuredContent).toEqual({
        error: { code: 'limit_reached', limit: 'calls_per_day', resetAt },
      });
      expect(d.jobs).not.toHaveBeenCalled();
    });

    it('a count that can’t be written is a 503, never a call let through uncounted', async () => {
      const { d } = counted(new Error('throttled'));
      const { res } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(res.statusCode).toBe(503);
      expect(d.jobs).not.toHaveBeenCalled();
    });

    it('a refused call isn’t counted', async () => {
      const { d } = gated({ allow: false, refusal: { code: 'web_only' } } as Decision);
      const countCall = vi.fn();
      d.grants = { ...(d.grants as NonNullable<McpDeps['grants']>), countCall };
      await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(countCall).not.toHaveBeenCalled();
    });
  });

  it('every tool the server lists has an action, and every action a tool', async () => {
    const { body } = await rpc(deps().d, 'tools/list');
    const listed = (body.result.tools as { name: string }[]).map((t) => t.name).sort();
    expect(listed).toEqual(Object.keys(MCP_TOOL_ACTIONS).sort());
  });

  // Valid arguments for each tool, so the SDK runs its handler (the check is inside it).
  const ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
  const ARGS: Record<string, Record<string, unknown>> = {
    get_search: { crawlId: ID },
    list_tailorings: { companyKey: 'greenhouse:acme' },
    get_tailoring: { documentId: ID },
    get_tailoring_packet: { companyKey: 'greenhouse:acme' },
    get_interview_packet: { jobId: JOB },
    get_cover_letter: { documentId: ID },
    save_letter_draft: {
      jobId: JOB,
      savedAt: '2026-12-01T00:00:00.000Z',
      paragraphs: ['I build APIs.'],
    },
    save_drafts: {
      companyKey: 'greenhouse:acme',
      savedAt: '2026-12-01T00:00:00.000Z',
      summary: 'Backend engineer.',
      skills: [],
      experience: [],
      projects: [],
    },
    set_application_stage: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    find_jobs: { url: 'https://boards.greenhouse.io/acme' },
    search_jobs: { country: 'US' },
    bring_job: {
      title: 'Backend Engineer',
      companyName: 'Acme',
      description: 'Build the robots that sort parcels, in TypeScript.',
    },
    save_answers: { answers: [{ question: 'Why us?', answer: 'Your API work.' }] },
    save_ratings: { ratings: [{ jobId: JOB, score: 80 }] },
    save_skills: { skills: ['Go'] },
    save_skill_answers: { answers: [{ skill: 'Rust', answer: 'learning' }] },
    save_search_settings: { sponsorsOnly: true },
    save_target_roles: { add: [{ title: 'Software Engineer' }] },
    application_packet: { jobId: JOB },
    record_application: { jobId: JOB },
    report_auto_apply_failure: { autoApplyId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2A' },
  };

  it.each(Object.keys(MCP_TOOL_ACTIONS))(
    '%s runs only after the check: refused, nothing runs',
    async (name) => {
      const refused: Decision = { allow: false, refusal: { code: 'service_paused' } };
      const { d, authorize } = gated(refused);
      const { body } = await rpc(d, 'tools/call', { name, arguments: ARGS[name] ?? {} });
      expect(authorize).toHaveBeenCalledWith(
        { kind: 'agent', userId: 'user-1', platform: 'claude' },
        MCP_TOOL_ACTIONS[name],
      );
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent).toEqual({ error: { code: 'service_paused' } });
      for (const dep of [
        d.profile,
        d.jobs,
        d.searchCatalog,
        d.documents,
        d.crawls,
        d.tailoring,
        d.setStage,
        d.startCrawl,
        d.bringJob,
        d.addSkill,
        d.saveSkillAnswers,
        d.skillContext,
        d.jobSkills,
        d.preferences?.saveSearch,
        d.preferences?.createRole,
        d.saveRatings,
        d.saveAnswers,
        d.applicationPacket,
        d.tailoringPacket,
        d.interviewPacket,
        d.saveResumeDraft,
        d.saveLetterDraft,
        d.readPacket,
        d.answerVersions,
        d.autoApply?.reservation,
        d.autoApply?.release,
        d.autoApply?.pause,
      ]) {
        expect(dep).not.toHaveBeenCalled();
      }
    },
  );

  it('asks before every tool, with the tool’s own action, as the token’s platform', async () => {
    const { d, authorize } = gated(allowed);
    await rpc(d, 'tools/call', { name: 'get_overview', arguments: {} });
    await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(authorize.mock.calls).toEqual([
      [{ kind: 'agent', userId: 'user-1', platform: 'claude' }, { scope: 'profile:read' }],
      [{ kind: 'agent', userId: 'user-1', platform: 'claude' }, { scope: 'jobs:read' }],
    ]);
  });

  it('a refusal is a tool error with its reason, and the route never runs', async () => {
    const refused: Decision = {
      allow: false,
      refusal: {
        code: 'consent_required',
        missingScopes: ['jobs:read'],
        consentUrl: 'https://app.example/connect?platform=claude&scopes=jobs%3Aread&acct=x',
      },
    };
    const { d } = gated(refused);
    const { res, body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    // Never a 401: the assistant would sign in again instead of showing the link.
    expect(res.statusCode).toBe(200);
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent).toEqual({ error: refused.refusal });
    expect(body.result.content[0].text).toContain(
      'https://app.example/connect?platform=claude&scopes=jobs%3Aread&acct=x',
    );
    expect(d.jobs).not.toHaveBeenCalled();
  });

  it('a grant that can’t be read is a 503 with Retry-After, not a tool error (#239)', async () => {
    const { d } = gated({
      allow: false,
      refusal: { code: 'grant_check_unavailable', retryAfter: 5 },
    } as Decision);
    const { res, body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(res.statusCode).toBe(503);
    expect(res.headers?.['retry-after']).toBe('5');
    expect(body).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      error: { data: { code: 'grant_check_unavailable', retryAfter: 5 } },
    });
    expect(body.error.message).toContain('Try again in 5 seconds');
    expect(d.jobs).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: 'web_only' }, 'Only the person can do this'],
    [{ code: 'service_paused' }, 'JobDeputy is paused right now'],
  ] as const)('says %o in words too', async (refusal, words) => {
    const { d } = gated({ allow: false, refusal } as Decision);
    const { body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(body.result.content[0].text).toContain(words);
  });

  it('an allowed write carries its grant’s guard and names the agent for the audit', async () => {
    const { d } = gated(allowed);
    await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    });
    expect(d.setStage).toHaveBeenCalledWith(
      'user-1',
      JOB,
      { stage: 'interviewing', from: 'applied' },
      'req-1',
      {
        platform: 'claude',
        grantId: 'G1',
        guard: expect.objectContaining({
          ConditionCheck: expect.objectContaining({
            TableName: 'Grants',
            Key: { userId: 'user-1', sk: 'GRANT#claude' },
          }),
        }),
      },
    );
    await rpc(d, 'tools/call', {
      name: 'find_jobs',
      arguments: { url: 'https://boards.greenhouse.io/acme' },
    });
    expect(d.startCrawl).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'req-1',
      expect.objectContaining({ grantId: 'G1' }),
    );
    // #386: a hand-over is written under the grant too.
    await rpc(d, 'tools/call', {
      name: 'bring_job',
      arguments: {
        title: 'Backend Engineer',
        companyName: 'Acme Robotics',
        description: 'Build the robots that sort parcels. Five years of TypeScript.',
      },
    });
    expect(d.bringJob).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'req-1',
      expect.objectContaining({ grantId: 'G1' }),
    );
  });

  it('a changed grant that still allows the write: checked fresh, written once more with its guard', async () => {
    const { d, authorize } = gated(allowed);
    const fresh = { ...allowed, grant: { ...allowed.grant, version: 4 } } as Decision;
    authorize.mockResolvedValueOnce(allowed).mockResolvedValueOnce(fresh);
    vi.mocked(d.setStage).mockRejectedValueOnce(new GrantGuardError('changed'));
    const { body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    });
    expect(body.result.isError).toBeUndefined();
    expect(authorize.mock.calls[1]?.[2]).toEqual({ fresh: true });
    const guards = vi.mocked(d.setStage).mock.calls.map(
      (c) =>
        (
          c[4] as {
            guard: { ConditionCheck: { ExpressionAttributeValues: Record<string, unknown> } };
          }
        ).guard,
    );
    expect(guards.map((g) => g.ConditionCheck.ExpressionAttributeValues[':version'])).toEqual([
      3, 4,
    ]);
  });

  it('a grant revoked before the write lands: nothing written, consent asked again, no fault', async () => {
    const { d, authorize } = gated(allowed);
    const gone: Decision = {
      allow: false,
      refusal: {
        code: 'consent_required',
        missingScopes: ['applications:write'],
        consentUrl:
          'https://app.example/connect?platform=claude&scopes=applications%3Awrite&acct=x',
      },
    };
    authorize.mockResolvedValueOnce(allowed).mockResolvedValueOnce(gone);
    vi.mocked(d.setStage).mockRejectedValueOnce(new GrantGuardError('changed'));
    const { res, body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    });
    expect(res.statusCode).toBe(200);
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent.error).toEqual(gone.refusal);
    expect(d.setStage).toHaveBeenCalledTimes(1);
  });

  it('a grant that can’t be read on the check after a failed guard is a 503 too (#239)', async () => {
    const { d, authorize } = gated(allowed);
    authorize.mockResolvedValueOnce(allowed).mockResolvedValueOnce({
      allow: false,
      refusal: { code: 'grant_check_unavailable', retryAfter: 5 },
    } as Decision);
    vi.mocked(d.setStage).mockRejectedValueOnce(new GrantGuardError('changed'));
    const { res } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.headers?.['retry-after']).toBe('5');
    expect(d.setStage).toHaveBeenCalledTimes(1);
  });

  it('a guard failing twice (changed again meanwhile) asks for consent, never loops', async () => {
    const { d } = gated(allowed);
    vi.mocked(d.setStage)
      .mockRejectedValueOnce(new GrantGuardError('changed'))
      .mockRejectedValueOnce(new GrantGuardError('changed'));
    const { body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    });
    expect(body.result.structuredContent.error).toMatchObject({
      code: 'consent_required',
      missingScopes: ['applications:write'],
    });
    expect(d.setStage).toHaveBeenCalledTimes(2);
  });

  it('get_overview reads only the parts the grant covers', async () => {
    const narrow = {
      allow: true as const,
      grant: { ...allowed.grant, scopes: new Set(['profile:read']) },
    } as Decision;
    const { d } = gated(narrow);
    const { body } = await rpc(d, 'tools/call', { name: 'get_overview', arguments: {} });
    expect(body.result.isError).toBeUndefined();
    expect(d.profile).toHaveBeenCalled();
    // Matches, applications (jobs), résumés and searches need scopes it wasn't given.
    expect(d.jobs).not.toHaveBeenCalled();
    expect(d.documents).not.toHaveBeenCalled();
    expect(d.crawls).not.toHaveBeenCalled();
  });

  it('a token from a client with no platform is a 401 when grants are enforced', async () => {
    const { d } = gated(allowed);
    d.verify = async () => ({ ...CLAIMS, client_id: 'someone-else' });
    const { res } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(res.statusCode).toBe(401);
  });

  it('not enforced (until people can grant, #238): every tool runs as before, no check', async () => {
    const { d, authorize } = gated(allowed, false);
    d.verify = async () => ({ ...CLAIMS, client_id: 'someone-else' });
    const { body } = await rpc(d, 'tools/call', {
      name: 'set_application_stage',
      arguments: { jobId: JOB, stage: 'interviewing', from: 'applied' },
    });
    expect(body.result.isError).toBeUndefined();
    expect(authorize).not.toHaveBeenCalled();
    expect(d.setStage).toHaveBeenCalledWith(
      'user-1',
      JOB,
      { stage: 'interviewing', from: 'applied' },
      'req-1',
    );
  });
});

describe('bridge links in find_jobs and list_matches (#498)', () => {
  /** Synthetic details only (never a real person's). */
  const sources = vi.fn(async () => ({
    profile: { version: 1, location: { city: 'Austin', region: 'TX', country: 'US' } },
    search: { version: 1, locations: [{ city: 'Seattle', region: 'WA', country: 'US' }] },
    roles: [{ roleId: 'R1', title: 'software engineer', priority: 50, active: true }],
  }));
  const SAMPLE = {
    site: 'Amazon',
    url: `https://atoz.amazon/en-us/jobs/search?q=software%20engineer&filters=${encodeURIComponent(
      JSON.stringify([
        { filterName: 'isManager', filterValues: ['0'] },
        { filterName: 'state', filterValues: ['Washington'] },
        { filterName: 'city', filterValues: ['Seattle'] },
      ]),
    )}`,
  };

  /** #636: the large employers' own searches, after Amazon's (their URLs: bridges.test.ts). */
  const LARGE = bridgesFor({ country: 'US', keywords: 'software engineer' })
    .slice(1)
    .map(({ site, url }) => ({ site, url }));
  const SITES = [SAMPLE, ...LARGE];

  it('adds `bridges` to list_matches and find_jobs, built from the person’s own filters', async () => {
    const { d } = deps({ bridgeSources: sources });
    const matches = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(JSON.parse(matches.body.result.content[0].text)).toEqual({
      companies: [],
      bridges: SITES,
    });
    // The page link stays.
    expect(matches.body.result.content[1].text).toBe(
      'Open in JobDeputy: https://app.example/matches',
    );
    expect(sources).toHaveBeenCalledWith('user-1');
    const found = await rpc(d, 'tools/call', {
      name: 'find_jobs',
      arguments: { url: 'https://boards.greenhouse.io/acme' },
    });
    expect(JSON.parse(found.body.result.content[0].text)).toEqual({
      crawlId: 'c',
      status: 'queued',
      bridges: SITES,
    });
  });

  it('tells assistants to bring a job from a bridges site directly', async () => {
    const { d } = deps();
    const { body } = await rpc(d, 'tools/list');
    const bring = body.result.tools.find((t: { name: string }) => t.name === 'bring_job');
    expect(bring.description).toContain(
      'only when JobDeputy doesn’t have it. For a job from a bridges site, use bring_job directly. Give the title',
    );
  });

  it('describes the field in the maintainer’s words', async () => {
    const { d } = deps();
    const { body } = await rpc(d, 'tools/list');
    const described = (name: string) =>
      body.result.tools.find((t: { name: string }) => t.name === name).description as string;
    for (const name of ['list_matches', 'find_jobs']) {
      // Named as given only with profile:read; the field's own words exactly as approved.
      expect(described(name)).toContain(
        '`bridges` [{site, company?, url}] (with profile:read): Job sites',
      );
      // #498 part 2: the maintainer's approved words (2026-12-12), exact.
      expect(described(name)).toContain(
        "Job sites JobDeputy may not read, and employers’ own career sites it may not read yet (those with `company`: a search of that one employer’s jobs). Give the person these links so they can search there themselves. When they pick or apply to a job there, save that one job to their list with bring_job; don't fetch the sites' search pages or APIs.",
      );
    }
  });

  describe('employers’ Workday career sites (#498 part 2)', () => {
    /** The person's own jobs, by route (synthetic employers). */
    const MATCHED = [
      {
        jobId: 'm1',
        companyName: 'Northwind',
        jobUrl: 'https://northwind.wd5.myworkdayjobs.com/en-US/NorthwindCareers/job/x/Dev_R1',
        origin: 'pasted',
        status: 'new',
        firstSeenAt: '2026-12-10T00:00:00.000Z',
      },
      { jobId: 'm2', companyName: 'Acme', jobUrl: 'https://boards.greenhouse.io/acme/jobs/1' },
    ];
    const APPLIED = [
      {
        jobId: 'a1',
        companyName: 'Contoso',
        jobUrl: 'https://wd3.myworkdaysite.com/recruiting/contoso/ContosoJobs/job/y/Dev_R2',
        status: 'applied',
        appliedAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    const NORTHWIND = {
      site: 'Workday',
      company: 'Northwind',
      url: 'https://northwind.wd5.myworkdayjobs.com/NorthwindCareers?q=software%20engineer',
    };
    const CONTOSO = {
      site: 'Workday',
      company: 'Contoso',
      url: 'https://wd3.myworkdaysite.com/recruiting/contoso/ContosoJobs?q=software%20engineer',
    };
    const jobsRoute = vi.fn(async (event: { routeKey: string }) =>
      ok(
        event.routeKey === 'GET /me/applications'
          ? { jobs: APPLIED }
          : event.routeKey === 'GET /me/matches'
            ? { jobs: MATCHED, truncated: false, adaptersOn: [] }
            : { companies: [] },
      ),
    );
    const grantWith = (scopes: string[], over: Partial<McpDeps> = {}, tag = '') => {
      const note = vi.fn(async () => true);
      const { d } = deps({
        bridgeSources: sources,
        jobs: jobsRoute as unknown as McpDeps['jobs'],
        grants: {
          enforce: true,
          platformFor: () => 'claude',
          authorize: vi.fn(async () => ({
            allow: true as const,
            grant: {
              userId: 'user-1',
              platform: 'claude',
              grantId: `G-employers-${scopes.join('-')}${tag}`,
              version: 1,
              scopes: new Set(scopes),
            } as unknown as import('@jobdeputy/db').Grant,
          })),
          table: 'Grants',
          noteRead: note,
        },
        ...over,
      });
      return { d, note };
    };
    const ALL = ['profile:read', 'jobs:read', 'applications:read', 'search:run'];

    it('gives them as {site, company, url}: applied first, after the job sites', async () => {
      const { d } = grantWith(ALL);
      const matches = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
      const answer = JSON.parse(matches.body.result.content[0].text);
      // list_matches' own answer stays as it was, with the links added.
      expect(answer.jobs).toEqual(MATCHED);
      expect(answer.bridges).toEqual([...SITES, CONTOSO, NORTHWIND]);
      const found = await rpc(d, 'tools/call', {
        name: 'find_jobs',
        arguments: { url: 'https://boards.greenhouse.io/acme' },
      });
      expect(JSON.parse(found.body.result.content[0].text).bridges).toEqual([
        ...SITES,
        CONTOSO,
        NORTHWIND,
      ]);
    });

    describe('the companies the latest list run skipped as held (#580)', () => {
      const TAILSPIN = {
        site: 'Workday',
        company: 'Tailspin',
        url: 'https://tailspin.wd5.myworkdayjobs.com/Jobs?q=software%20engineer',
      };
      const crawlsRoute = () =>
        vi.fn(async () =>
          ok({
            crawls: [
              { crawlId: 'C2' },
              {
                crawlId: 'C1',
                list: {
                  held: [
                    {
                      name: 'Northwind',
                      url: 'https://northwind.wd5.myworkdayjobs.com/NorthwindCareers',
                    },
                    { name: 'Tailspin', url: 'https://tailspin.wd5.myworkdayjobs.com/Jobs' },
                  ],
                },
              },
            ],
          }),
        );
      const matches = async (d: McpDeps) => {
        const { body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
        return JSON.parse(body.result.content[0].text);
      };

      it('come after the person’s own, never twice', async () => {
        const crawls = crawlsRoute();
        const { d } = grantWith(ALL, { crawls: crawls as unknown as McpDeps['crawls'] }, '-listed');
        expect((await matches(d)).bridges).toEqual([...SITES, CONTOSO, NORTHWIND, TAILSPIN]);
        expect(crawls).toHaveBeenCalledTimes(1);
        expect(crawls).toHaveBeenCalledWith(
          expect.objectContaining({ queryStringParameters: { limit: '10', held: 'true' } }),
        );
      });

      it('are not read without jobs:read, and a failed read leaves only them out', async () => {
        const crawls = crawlsRoute();
        const { d } = grantWith(
          ['profile:read', 'search:run'],
          { crawls: crawls as unknown as McpDeps['crawls'] },
          '-listed',
        );
        await rpc(d, 'tools/call', {
          name: 'find_jobs',
          arguments: { url: 'https://boards.greenhouse.io/acme' },
        });
        expect(crawls).not.toHaveBeenCalled();
        const failing = grantWith(
          ALL,
          { crawls: vi.fn(async () => Promise.reject(new Error('down'))) },
          '-listed-down',
        );
        expect((await matches(failing.d)).bridges).toEqual([...SITES, CONTOSO, NORTHWIND]);
      });
    });

    it('reads only the jobs the grant may read', async () => {
      const noApplications = grantWith(['profile:read', 'jobs:read']);
      const a = await rpc(noApplications.d, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(JSON.parse(a.body.result.content[0].text).bridges).toEqual([...SITES, NORTHWIND]);
      const searchOnly = grantWith(['profile:read', 'search:run']);
      jobsRoute.mockClear();
      const b = await rpc(searchOnly.d, 'tools/call', {
        name: 'find_jobs',
        arguments: { url: 'https://boards.greenhouse.io/acme' },
      });
      expect(JSON.parse(b.body.result.content[0].text).bridges).toEqual(SITES);
      expect(jobsRoute).not.toHaveBeenCalled();
    });

    it('leaves them out while the Workday adapter is on; shows them when its state is unknown', async () => {
      const on = grantWith(ALL, { adaptersOn: async () => ['workday'] });
      const a = await rpc(on.d, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(JSON.parse(a.body.result.content[0].text).bridges).toEqual(SITES);
      const others = grantWith(ALL, { adaptersOn: async () => ['greenhouse'] });
      const b = await rpc(others.d, 'tools/call', { name: 'list_matches', arguments: {} });
      expect(JSON.parse(b.body.result.content[0].text).bridges).toHaveLength(SITES.length + 2);
    });

    it('answers a held Workday link with the reason and that employer’s search first', async () => {
      const held = grantWith(
        ALL,
        {
          startCrawl: vi.fn(async () =>
            problem(422, 'This site is not read', {
              detail: CRAWL_ERRORS.never_read,
              code: 'never_read',
              requestId: 'r',
            }),
          ),
        },
        '-held',
      );
      const found = await rpc(held.d, 'tools/call', {
        name: 'find_jobs',
        arguments: { url: 'https://globex.wd1.myworkdayjobs.com/GlobexJobs/job/z/Dev_R9' },
      });
      expect(found.body.result.isError).toBe(true);
      const answer = JSON.parse(found.body.result.content[0].text);
      expect(answer).toMatchObject({ code: 'never_read', detail: CRAWL_ERRORS.never_read });
      expect(answer.bridges).toEqual([
        ...SITES,
        {
          site: 'Workday',
          company: 'Globex',
          url: 'https://globex.wd1.myworkdayjobs.com/GlobexJobs?q=software%20engineer',
        },
        CONTOSO,
        NORTHWIND,
      ]);
      // The profile read is noted, refusal or not.
      expect(held.note).toHaveBeenCalledWith('user-1', expect.anything(), 'profile');
      // A never-read site's refusal (Amazon's) gets none.
      const amazon = await rpc(held.d, 'tools/call', {
        name: 'find_jobs',
        arguments: { url: 'https://www.amazon.jobs/en/jobs/1' },
      });
      expect(amazon.body.result.content[0].text).not.toContain('bridges');
    });
  });

  describe('list_employer_links (#634)', () => {
    const PAGE = {
      employers: [
        { company: 'Fabrikam', url: 'https://fabrikam.wd5.myworkdayjobs.com/Careers' },
        { company: 'Northwind', url: 'https://northwind.wd5.myworkdayjobs.com/External' },
      ],
      nextOffset: 6,
    };
    const FABRIKAM = {
      company: 'Fabrikam',
      url: 'https://fabrikam.wd5.myworkdayjobs.com/Careers?q=software%20engineer',
    };
    const ask = async (over: Partial<McpDeps>, args: object = {}) => {
      const { d } = deps({ bridgeSources: sources, ...over });
      const { body } = await rpc(d, 'tools/call', {
        name: 'list_employer_links',
        arguments: args,
      });
      return body.result;
    };

    it('gives each employer’s own search for the person’s role, and where to go on', async () => {
      const employerLinks = vi.fn(async () => PAGE);
      const result = await ask({ employerLinks }, { offset: 12 });
      expect(JSON.parse(result.content[0].text)).toEqual({
        links: [
          FABRIKAM,
          {
            company: 'Northwind',
            url: 'https://northwind.wd5.myworkdayjobs.com/External?q=software%20engineer',
          },
        ],
        nextOffset: 6,
      });
      expect(employerLinks).toHaveBeenCalledWith(12, 'US');
    });

    it('leaves out an employer list_matches’ bridges already link', async () => {
      const own = [
        { jobUrl: 'https://northwind.wd5.myworkdayjobs.com/NorthwindCareers/job/x/Dev_R1' },
      ];
      const result = await ask({
        employerLinks: async () => PAGE,
        jobs: (async () => ok({ jobs: own })) as unknown as McpDeps['jobs'],
      });
      expect(JSON.parse(result.content[0].text).links).toEqual([FABRIKAM]);
    });

    it('leaves out an employer linked from the person’s latest list (#580)', async () => {
      const held = [{ name: 'Fabrikam', url: 'https://fabrikam.wd5.myworkdayjobs.com/Jobs' }];
      const result = await ask({
        employerLinks: async () => PAGE,
        crawls: (async () => ok({ crawls: [{ list: { held } }] })) as unknown as McpDeps['crawls'],
      });
      expect(
        JSON.parse(result.content[0].text).links.map((l: { company: string }) => l.company),
      ).toEqual(['Northwind']);
    });

    it('asks for the UK’s employers for a person who searches only in the UK (#558)', async () => {
      const employerLinks = vi.fn(async () => PAGE);
      const result = await ask({
        employerLinks,
        bridgeSources: async () => ({
          profile: { location: { country: 'US' } },
          search: { locations: [{ city: 'London', country: 'GB' }] },
        }),
      });
      expect(JSON.parse(result.content[0].text).links[0].company).toBe('Fabrikam');
      expect(employerLinks).toHaveBeenCalledWith(0, 'GB');
    });

    it('asks for the US’s employers for a person who searches in both countries (#558)', async () => {
      const employerLinks = vi.fn(async () => PAGE);
      await ask({
        employerLinks,
        bridgeSources: async () => ({
          search: {
            locations: [
              { city: 'London', country: 'GB' },
              { city: 'Seattle', region: 'WA', country: 'US' },
            ],
          },
        }),
      });
      expect(employerLinks).toHaveBeenCalledWith(0, 'US');
    });

    it('asks for India’s employers for a person who searches only in India (#559)', async () => {
      const employerLinks = vi.fn(async () => PAGE);
      await ask({
        employerLinks,
        bridgeSources: async () => ({
          profile: { location: { country: 'US' } },
          search: { locations: [{ city: 'Pune', country: 'IN' }] },
        }),
      });
      expect(employerLinks).toHaveBeenCalledWith(0, 'IN');
    });

    it('asks for the UK’s employers for a person who searches in the UK and India (#559)', async () => {
      const employerLinks = vi.fn(async () => PAGE);
      await ask({
        employerLinks,
        bridgeSources: async () => ({
          search: {
            locations: [
              { city: 'Pune', country: 'IN' },
              { city: 'London', country: 'GB' },
            ],
          },
        }),
      });
      expect(employerLinks).toHaveBeenCalledWith(0, 'GB');
    });

    it('gives none, and asks for none, for a person who searches in none of the countries', async () => {
      const employerLinks = vi.fn(async () => PAGE);
      const result = await ask({
        employerLinks,
        bridgeSources: async () => ({
          profile: { location: { country: 'US' } },
          search: { locations: [{ city: 'Paris', country: 'FR' }] },
        }),
      });
      expect(JSON.parse(result.content[0].text)).toEqual({ links: [] });
      expect(employerLinks).not.toHaveBeenCalled();
    });
  });

  it('gives an empty list where no site serves the person’s country', async () => {
    const { d } = deps({
      bridgeSources: async () => ({ profile: { location: { country: 'FR' } } }),
    });
    const { body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(JSON.parse(body.result.content[0].text).bridges).toEqual([]);
  });

  it('leaves them out where the grant can’t read the profile, and notes the read where it can', async () => {
    const grantWith = (scopes: string[]) => {
      const note = vi.fn(async () => true);
      const { d } = deps({
        bridgeSources: sources,
        grants: {
          enforce: true,
          platformFor: () => 'claude',
          authorize: vi.fn(async () => ({
            allow: true as const,
            grant: {
              userId: 'user-1',
              platform: 'claude',
              grantId: `G-bridge-${scopes.join('-')}`,
              version: 1,
              scopes: new Set(scopes),
            } as unknown as import('@jobdeputy/db').Grant,
          })),
          table: 'Grants',
          noteRead: note,
        },
      });
      return { d, note };
    };
    const without = grantWith(['jobs:read']);
    const a = await rpc(without.d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(JSON.parse(a.body.result.content[0].text)).toEqual({ companies: [] });
    expect(without.note).not.toHaveBeenCalled();

    const withProfile = grantWith(['jobs:read', 'profile:read']);
    const b = await rpc(withProfile.d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(JSON.parse(b.body.result.content[0].text).bridges).toEqual(SITES);
    expect(withProfile.note).toHaveBeenCalledWith('user-1', expect.anything(), 'profile');
  });

  it('answers without them when the filters can’t be read, and leaves errors as they were', async () => {
    const { d } = deps({
      bridgeSources: async () => {
        throw new Error('throttled');
      },
    });
    const { body } = await rpc(d, 'tools/call', { name: 'list_matches', arguments: {} });
    expect(body.result.isError).toBeUndefined();
    expect(JSON.parse(body.result.content[0].text)).toEqual({ companies: [] });

    const refused = deps({
      bridgeSources: sources,
      startCrawl: vi.fn(async () =>
        problem(429, 'Too many searches', { code: 'daily-limit', requestId: 'r' }),
      ),
    });
    const found = await rpc(refused.d, 'tools/call', {
      name: 'find_jobs',
      arguments: { url: 'https://boards.greenhouse.io/acme' },
    });
    expect(found.body.result.isError).toBe(true);
    expect(found.body.result.content[0].text).not.toContain('bridges');
  });
});
