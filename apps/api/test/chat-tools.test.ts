import type { ChatTool } from '@jobdeputy/llm';
import type { HttpResponse } from '@jobdeputy/shared';
import { MCP_TOOL_ACTIONS } from '@jobdeputy/shared/grants';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { type ChatToolDeps, chatContext, chatTools } from '../src/chat-tools.js';
import { CHAT_READ_TOOLS, READ_ROUTES, type ReadRoute } from '../src/read-tools.js';

const USER = '11111111-1111-4111-8111-111111111111';
const SITE = 'https://site.example';
const caller = {
  requestId: 'req-1',
  claims: {
    sub: USER,
    username: 'u',
    client_id: 'web',
    scope: 'aws.cognito.signin.user.admin',
  },
};

const ok = (body: unknown): HttpResponse => ({
  statusCode: 200,
  headers: {},
  body: JSON.stringify(body),
});

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;

/** The app's APIs, each noting what it was asked; `answers`: what a route says. */
function fake(answers: Partial<Record<ReadRoute, HttpResponse>> = {}) {
  const events: Event[] = [];
  const api = async (event: Event) => {
    events.push(event);
    return answers[event.routeKey as ReadRoute] ?? ok({ version: 1, roles: [], locations: [] });
  };
  const info = vi.fn();
  const deps: ChatToolDeps = {
    apis: { profile: api, jobs: api, documents: api, crawls: api, tailoring: api },
    searchCatalog: async () => ({ jobs: [], total: 0, countries: ['US'] }),
    skillContext: vi.fn(async () => ({ answers: [], held: [] })),
    site: SITE,
    now: () => 1_000,
    logger: { info, warn: vi.fn() },
  };
  const tools = new Map(chatTools(caller, deps).map((tool) => [tool.name, tool]));
  const run = (name: (typeof CHAT_READ_TOOLS)[number], input: Record<string, unknown> = {}) =>
    (tools.get(name) as ChatTool).run(input as never);
  return { deps, events, info, tools: [...tools.values()], run };
}

const DOCUMENT = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

describe('what the chat’s model is told (#857)', () => {
  it('is the nine tools, and no other', () => {
    expect(fake().tools.map((t) => t.name)).toEqual([...CHAT_READ_TOOLS]);
  });

  it('names no tool that the chat doesn’t have', () => {
    const others = Object.keys(MCP_TOOL_ACTIONS).filter(
      (name) => !(CHAT_READ_TOOLS as readonly string[]).includes(name),
    );
    expect(others).toContain('find_jobs');
    const named = new RegExp(`\\b(${others.join('|')})\\b`);
    for (const { name, description, inputSchema } of fake().tools) {
      const words = `${description} ${JSON.stringify(z.toJSONSchema(z.strictObject(inputSchema)))}`;
      expect(named.exec(words)?.[0], name).toBeUndefined();
    }
  });

  it('promises no download', () => {
    const tool = fake().tools.find((t) => t.name === 'get_tailoring');
    expect(tool?.description).not.toMatch(/`downloads`|5 minutes/);
  });
});

describe('how the chat reads (#857)', () => {
  it('may read the four kinds and do nothing else', () => {
    const ctx = chatContext(caller, fake().deps);
    const scopes = Object.values(MCP_TOOL_ACTIONS).flatMap((action) =>
      'scope' in action && action.scope ? [action.scope] : [],
    );
    expect([...new Set(scopes)].filter((scope) => ctx.may(scope)).sort()).toEqual([
      'applications:read',
      'documents:read',
      'jobs:read',
      'profile:read',
    ]);
    expect(scopes.some((scope) => !ctx.may(scope))).toBe(true);
  });

  it('reaches the GET routes of READ_ROUTES and no other', async () => {
    const { deps, events } = fake();
    const ctx = chatContext(caller, deps);
    for (const route of Object.keys(READ_ROUTES)) await ctx.read(route as ReadRoute);
    expect(events.map((e) => e.routeKey)).toEqual(Object.keys(READ_ROUTES));
    events.length = 0;
    for (const route of [
      'POST /me/crawls',
      'PUT /me/profile',
      'DELETE /me',
      'GET /me/voluntary',
      'GET /me/ai-keys',
      'constructor',
    ]) {
      await expect(ctx.read(route as ReadRoute), route).rejects.toThrow('Not a route');
    }
    expect(events).toEqual([]);
  });

  it('reads as the person who sent the message, without the web app’s scope', async () => {
    const { events, run } = fake();
    await run('list_matches');
    expect(events[0]?.requestContext).toMatchObject({
      requestId: 'req-1',
      authorizer: { jwt: { claims: { sub: USER, username: 'u', scope: '' } } },
    });
  });

  it('refuses a sign-in that names no person', () => {
    expect(() => chatContext({ claims: {}, requestId: 'r' }, fake().deps)).toThrow();
  });
});

describe('what a lookup gives the model (#857)', () => {
  it('names the page first, so a cut answer keeps it', async () => {
    const { run } = fake({ 'GET /me/documents': ok({ documents: [] }) });
    expect(await run('list_resumes')).toBe(`Open in JobDeputy: ${SITE}/resumes\n{"documents":[]}`);
  });

  it('gives a tailored résumé without its download links', async () => {
    const link = 'https://bucket.example/resume.pdf?X-Amz-Signature=abc';
    const { events, run } = fake({
      'GET /me/tailorings/{documentId}': ok({
        documentId: DOCUMENT,
        resume: { name: 'Ada' },
        downloads: { pdf: link, docx: link },
      }),
    });
    const text = await run('get_tailoring', { documentId: DOCUMENT });
    expect(events[0]?.pathParameters).toEqual({ documentId: DOCUMENT });
    expect(text).toContain('"name":"Ada"');
    expect(text).toContain(`${SITE}/matches`);
    expect(text).not.toMatch(/downloads|X-Amz|bucket\.example/);
  });

  it('gives the app’s own words for a refusal, and for a catalog that is down', async () => {
    const refusal = { statusCode: 404, headers: {}, body: '{"title":"Not found"}' };
    const { deps, run } = fake({ 'GET /me/tailorings/{documentId}': refusal });
    expect(await run('get_tailoring', { documentId: DOCUMENT })).toBe(refusal.body);
    const { searchCatalog: _none, ...without } = deps;
    const search = chatTools(caller, without).find((t) => t.name === 'search_jobs') as ChatTool;
    expect(await search.run({ country: 'US' } as never)).toContain('catalog-unavailable');
  });

  it('fails on a fault of ours, without its words', async () => {
    const { run } = fake({
      'GET /me/documents': { statusCode: 500, headers: {}, body: '{"detail":"secret"}' },
    });
    await expect(run('list_resumes')).rejects.toThrow(/^list_resumes answered 500$/);
  });

  it('leaves one log line: the tool, how it went and how long, never who or what', async () => {
    const { info, run } = fake({ 'GET /me/profile': ok({ version: 1, firstName: 'Ada' }) });
    await run('get_profile');
    expect(info.mock.calls).toEqual([
      ['Chat lookup', { tool: 'get_profile', outcome: '200', ms: 0 }],
    ]);
  });
});
