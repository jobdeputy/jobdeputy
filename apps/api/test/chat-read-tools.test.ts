import type { HttpResponse } from '@jobdeputy/shared';
import { MCP_TOOL_ACTIONS, ROUTE_ACTIONS } from '@jobdeputy/shared/grants';
import { describe, expect, it, vi } from 'vitest';
import * as mcp from '../src/mcp.js';
import {
  CHAT_READ_TOOLS,
  READ_ROUTES,
  READ_TOOLS,
  type ReadTool,
  type ReadToolContext,
} from '../src/read-tools.js';

const READ_SCOPES = ['applications:read', 'documents:read', 'jobs:read', 'profile:read'];

const ok = (body: unknown): HttpResponse => ({
  statusCode: 200,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

/** A caller whose reads are recorded; `may`: the scopes they hold. */
function caller(may: readonly string[] = READ_SCOPES) {
  const read = vi.fn<ReadToolContext['read']>(async (routeKey) =>
    ok(
      routeKey === 'GET /me/roles'
        ? { roles: [] }
        : routeKey === 'GET /me/preferences/search'
          ? { locations: [{ country: 'US' }] }
          : { version: 1 },
    ),
  );
  const warn = vi.fn();
  const ctx: ReadToolContext = {
    tier: 'free',
    requestId: 'req-1',
    now: () => 1_000,
    logger: { warn },
    may: (scope) => may.includes(scope),
    noteProfileRead: vi.fn(),
    read,
    searchCatalog: vi.fn(async () => ({ jobs: [], total: 0, countries: ['US'] })),
    skillContext: vi.fn(async () => ({ answers: [], held: [] })),
  };
  return { ctx, read, warn };
}

const tools = CHAT_READ_TOOLS.map((name): ReadTool => READ_TOOLS[name]);

describe('the in-app chat’s tools (#857, decision 0036)', () => {
  it('are exactly these nine: another one needs a decision', () => {
    expect([...CHAT_READ_TOOLS].sort()).toEqual([
      'get_overview',
      'get_profile',
      'get_search_settings',
      'get_tailoring',
      'list_applications',
      'list_matches',
      'list_resumes',
      'list_tailorings',
      'search_jobs',
    ]);
  });

  it('each have a read scope, the one the MCP server asks for', () => {
    for (const tool of tools) {
      expect(READ_SCOPES, tool.name).toContain(tool.scope);
      expect(MCP_TOOL_ACTIONS[tool.name], tool.name).toEqual({ scope: tool.scope });
    }
  });

  it('can reach only GET routes that a read scope allows', () => {
    for (const routeKey of Object.keys(READ_ROUTES)) {
      expect(routeKey).toMatch(/^GET /);
      const needs = ROUTE_ACTIONS[routeKey];
      expect(READ_SCOPES, routeKey).toContain(needs && 'scope' in needs ? needs.scope : needs);
    }
  });

  it('read, and only read, when they run', async () => {
    const inputs: Record<string, Record<string, unknown>> = {
      list_tailorings: { companyKey: 'greenhouse:acme' },
      get_tailoring: { documentId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' },
    };
    for (const tool of tools) {
      const { ctx, read } = caller();
      const res = await tool.run(inputs[tool.name] ?? {}, ctx);
      expect(res.statusCode, tool.name).toBe(200);
      expect(read, tool.name).toHaveBeenCalled();
      for (const [routeKey] of read.mock.calls) {
        expect(Object.keys(READ_ROUTES), tool.name).toContain(routeKey);
      }
    }
  });

  it('never come from the MCP server’s own registration, which checks no grant without a platform', () => {
    expect(Object.keys(mcp)).not.toContain('toolsFor');
  });
});

describe('the shared read tools (#857)', () => {
  it('are named as they are listed', () => {
    for (const [name, tool] of Object.entries(READ_TOOLS)) expect(tool.name).toBe(name);
  });

  it('promise no bridge links: only the MCP server adds those, with their description', () => {
    expect(READ_TOOLS.list_matches.description).not.toContain('bridges');
  });

  it('leave out what the caller may not read, and say so', async () => {
    const { ctx, read } = caller(['profile:read']);
    const res = await READ_TOOLS.get_overview.run({}, ctx);
    expect(read.mock.calls.map(([routeKey]) => routeKey)).toEqual(['GET /me/profile']);
    expect(res.unread).toEqual([
      'GET /me/matches not granted',
      'GET /me/applications not granted',
      'GET /me/documents not granted',
      'GET /me/crawls not granted',
    ]);
    expect(JSON.parse(res.body)).toMatchObject({ matches: 'unread', resumes: 'unread' });
  });

  it('search without the saved settings for a caller who may not read the profile', async () => {
    const { ctx, read } = caller(['jobs:read']);
    const res = await READ_TOOLS.search_jobs.run({ country: 'US' }, ctx);
    expect(res.statusCode).toBe(200);
    expect(read).not.toHaveBeenCalled();
    expect(ctx.noteProfileRead).not.toHaveBeenCalled();
  });

  it('say the search is unavailable where there is no catalog', async () => {
    const { searchCatalog: _none, ...ctx } = caller().ctx;
    const res = await READ_TOOLS.search_jobs.run({ country: 'US' }, ctx);
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'catalog-unavailable' });
  });

  it('give the profile as it was when the skill answers can’t be read', async () => {
    const { ctx, warn } = caller();
    const down = { ...ctx, skillContext: () => Promise.reject(new Error('down')) };
    const res = await READ_TOOLS.get_profile.run({}, down);
    expect(JSON.parse(res.body)).toEqual({ version: 1 });
    expect(warn).toHaveBeenCalledOnce();
  });

  it('pass a refused read on as it is', async () => {
    const { ctx } = caller();
    const refused = { statusCode: 400, headers: {}, body: '{"status":400}' };
    const res = await READ_TOOLS.get_profile.run({}, { ...ctx, read: async () => refused });
    expect(res).toEqual(refused);
    expect(ctx.skillContext).not.toHaveBeenCalled();
  });
});
