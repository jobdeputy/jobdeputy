import type { CompanyShown, Job, PutAsideResult } from '@jobdeputy/db';
import type { ChatTool } from '@jobdeputy/llm';
import { CATALOG_OFF, DEFAULT_CRAWL_LIMITS, picksDay } from '@jobdeputy/shared';
import { PUT_ASIDE_REASONS, type PutAside } from '@jobdeputy/shared/applications';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import type { APIGatewayProxyEventV2, APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { type ChatToolDeps, chatTools } from '../src/chat-tools.js';
import { type JobsDeps, route } from '../src/jobs.js';
import { type McpDeps, route as mcpRoute } from '../src/mcp.js';

/**
 * #1037: a job the person put aside ("Not for me"): the web app writes, lists and undoes it; every
 * list anyone reads leaves the job out. `ASIDE` is that job here, `LISTED` one beside it.
 */

const ASIDE = 'a'.repeat(32);
const LISTED = 'b'.repeat(32);
const AT = '2026-12-24T12:00:00.000Z';
const NOW = new Date('2026-12-24T13:00:00.000Z');
/** What the extension's token holds (decision 0020). */
const EXTENSION_SCOPE = 'openid email';
const LEAK = /Put Aside Engineer|putAside|"pay"/;

const job = (over: Partial<Job> = {}): Job => ({
  userId: 'user-a',
  jobId: LISTED,
  type: 'job',
  dedupeKey: 'ats:greenhouse:acme:1',
  title: 'Listed Engineer',
  jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/1',
  companyKey: 'greenhouse:acme',
  companyName: 'Acme',
  locations: [{ text: 'Dublin' }],
  contentHash: 'h',
  extraction: { method: 'ats_feed', version: 1 },
  description: 'Build APIs.',
  firstCrawlId: 'C1',
  lastCrawlId: 'C1',
  firstSeenAt: AT,
  lastSeenAt: AT,
  postedAt: '2026-12-20',
  filter: { state: 'candidate', roleIds: [], reasons: [], priority: 50, version: 1 },
  relevance: {
    score: 88,
    reasons: [],
    model: 'm',
    promptVersion: 'p',
    inputsHash: 'i',
    scoredAt: AT,
  },
  status: 'new',
  starred: false,
  createdAt: AT,
  updatedAt: AT,
  schemaVersion: 1,
  ...over,
});
const aside = (over: Partial<Job> = {}, putAside: PutAside = { reason: 'pay', at: AT }) =>
  job({ jobId: ASIDE, title: 'Put Aside Engineer', putAside, ...over });

function deps(over: Partial<JobsDeps> = {}) {
  const { putAside: _, ...back } = aside();
  const held = [aside(), job()];
  const shown: CompanyShown[] = [
    // Its place not given up yet (a crawl ranked it at the same moment).
    {
      companyKey: 'greenhouse:acme',
      shown: { [ASIDE]: { p: 90, s: 95 }, [LISTED]: { p: 50, s: 60 } },
    },
  ];
  const repo = {
    list: vi.fn(async () => ({ items: held })),
    get: vi.fn(async () => aside()),
    getSummaries: vi.fn(async (_u: string, ids: string[]) =>
      held.filter((j) => ids.includes(j.jobId)),
    ),
    listApplied: vi.fn(async () => ({ items: [] })),
    setFollowUp: vi.fn(async () => ({ kind: 'ok' as const, job: job() })),
    setPutAside: vi.fn(async (): Promise<PutAsideResult> => ({ kind: 'ok', job: aside() })),
    bringBack: vi.fn(async (): Promise<PutAsideResult> => ({ kind: 'ok', job: back as Job })),
    listPutAside: vi.fn(
      async (): Promise<{ items: Job[]; next?: string }> => ({ items: [aside()] }),
    ),
  };
  const setPlace = vi.fn(async () => undefined);
  const none = vi.fn(async () => undefined);
  const d = {
    repo,
    companies: { listShown: vi.fn(async () => shown), setPlace },
    applicants: { get: none },
    fitReads: {
      profiles: { get: none },
      skillAnswers: { get: none },
      preferences: { getSearch: none, getRole: none },
    },
    dailyPicks: {
      latest: vi.fn(async () => ({
        day: picksDay(NOW),
        jobs: [{ jobId: ASIDE }, { jobId: LISTED }],
      })),
    },
    applications: {
      list: vi.fn(async () => new Map()),
      guard: vi.fn(() => ({ check: async () => ({}) })),
      release: vi.fn(async () => []),
    },
    catalogSwitches: async () => CATALOG_OFF,
    limits: async () => ({ ...DEFAULT_CRAWL_LIMITS }),
    settings: { get: none },
    isBeingDeleted: async () => false,
    audit: ((name, entity, summary, detail) => ({
      table: 'audit',
      entry: { auditId: 'A1', name, entity, actor: 'user', summary, ...(detail ? { detail } : {}) },
    })) satisfies JobsDeps['audit'],
    now: () => NOW,
    putAside: true,
    ...over,
  } as unknown as JobsDeps;
  return { d, repo, setPlace };
}

const event = (routeKey: string, scope: string, extra: object = {}) =>
  ({
    routeKey,
    requestContext: {
      requestId: 'req-1',
      authorizer: { jwt: { claims: { sub: 'user-a', username: 'a', scope } } },
    },
    isBase64Encoded: false,
    pathParameters: { jobId: ASIDE },
    ...extra,
  }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

const put = (body: unknown, d: JobsDeps, scope = WEB_SCOPE) =>
  route(event('PUT /me/jobs/{jobId}/follow-up', scope, { body: JSON.stringify(body) }), d);
const read = (routeKey: string, d: JobsDeps, scope = WEB_SCOPE, query?: Record<string, string>) =>
  route(event(routeKey, scope, query ? { queryStringParameters: query } : {}), d);

describe('PUT /me/jobs/{jobId}/follow-up with putAside (#1037)', () => {
  it('puts a job aside and frees its place at once, with a reason or none; never why in the audit', async () => {
    for (const reason of [undefined, ...PUT_ASIDE_REASONS]) {
      const { d, repo, setPlace } = deps();
      const res = await put({ putAside: reason ? { reason } : {} }, d);
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({
        jobId: ASIDE,
        hidden: true,
        putAside: { at: AT },
      });
      const [user, id, change, audit] = repo.setPutAside.mock.calls[0] as unknown as unknown[];
      expect([user, id, change]).toEqual(['user-a', ASIDE, reason ? { reason } : {}]);
      expect(audit).toEqual({
        table: 'audit',
        entry: {
          auditId: 'A1',
          name: 'job.put_aside',
          entity: { type: 'job', id: ASIDE },
          actor: 'user',
          summary: 'Put aside',
        },
      });
      expect(setPlace).toHaveBeenCalledExactlyOnceWith(
        'user-a',
        'greenhouse:acme',
        ASIDE,
        undefined,
      );
    }
  });

  it('is put aside even when its place can’t be freed now; a place not given back is an error', async () => {
    const { d, setPlace } = deps();
    setPlace.mockRejectedValue(new Error('throttled'));
    expect((await put({ putAside: {} }, d)).statusCode).toBe(200);
    // Trying again gives it back; said done, the job would be in no list.
    await expect(put({ putAside: null }, d)).rejects.toThrow('throttled');
  });

  it('brings it back to the place it was ranked for, unless it is closed or hidden by now', async () => {
    const { d, repo, setPlace } = deps();
    const res = await put({ putAside: null }, d);
    expect(JSON.parse(res.body)).toMatchObject({ jobId: ASIDE, hidden: false });
    expect(JSON.parse(res.body)).not.toHaveProperty('putAside');
    const [, , audit, expires] = repo.bringBack.mock.calls[0] as unknown as [
      string,
      string,
      { entry: { name: string } },
      () => Promise<number>,
    ];
    expect(audit.entry).toMatchObject({ name: 'job.brought_back', summary: 'Brought back' });
    expect(await expires()).toBe(NOW.getTime() / 1000 + 7 * 86_400);
    expect(setPlace).toHaveBeenCalledExactlyOnceWith('user-a', 'greenhouse:acme', ASIDE, {
      p: 50,
      t: '2026-12-20',
      s: 88,
    });
    for (const over of [{ closedAt: AT }, { limitState: 'over_limit' as const }]) {
      const gone = deps();
      gone.repo.bringBack.mockResolvedValue({ kind: 'ok', job: job(over) });
      expect((await put({ putAside: null }, gone.d)).statusCode).toBe(200);
      expect(gone.setPlace).not.toHaveBeenCalled();
    }
  });

  it('refuses another reason, words of one’s own, or a follow-up in the same change', async () => {
    const { d, repo } = deps();
    for (const putAside of [{ reason: 'boring' }, { note: 'x' }, { reason: null }, true, 'pay']) {
      expect((await put({ putAside }, d)).statusCode, JSON.stringify(putAside)).toBe(400);
    }
    const both = { putAside: {}, on: null, contact: null, savedAt: null };
    expect((await put(both, d)).statusCode).toBe(400);
    expect(repo.setPutAside).not.toHaveBeenCalled();
    expect(repo.setFollowUp).not.toHaveBeenCalled();
  });

  it('says why it can’t: gone, or applied to', async () => {
    for (const putAside of [{}, null]) {
      const { d, repo, setPlace } = deps();
      const change = putAside ? repo.setPutAside : repo.bringBack;
      change.mockResolvedValueOnce({ kind: 'not-found' });
      expect((await put({ putAside }, d)).statusCode).toBe(404);
      change.mockResolvedValueOnce({ kind: 'applied', job: job({ status: 'applied' }) });
      const res = await put({ putAside }, d);
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body)).toMatchObject({ code: 'already-applied' });
      expect(setPlace).not.toHaveBeenCalled();
    }
  });

  it('switched off: refused, never said done; a follow-up is saved as ever, and a mark still holds', async () => {
    for (const off of [false, undefined]) {
      const { d, repo } = deps({ putAside: off } as Partial<JobsDeps>);
      for (const putAside of [{}, { reason: 'pay' }, null]) {
        expect((await put({ putAside }, d)).statusCode).toBe(400);
      }
      expect(repo.setPutAside).not.toHaveBeenCalled();
      expect(repo.bringBack).not.toHaveBeenCalled();
      expect((await read('GET /me/jobs', d, WEB_SCOPE, { view: 'put_aside' })).statusCode).toBe(
        400,
      );
      expect(repo.listPutAside).not.toHaveBeenCalled();
      expect((await put({ on: null, contact: null, savedAt: null }, d)).statusCode).toBe(200);
      expect((await read('GET /me/matches', d)).body).not.toMatch(LEAK);
    }
  });
});

describe('GET /me/jobs?view=put_aside (#1037)', () => {
  it('gives the web app the jobs put aside, with when and why, a page at a time', async () => {
    const { d, repo } = deps();
    repo.listPutAside.mockResolvedValueOnce({ items: [aside()], next: ASIDE });
    const res = await read('GET /me/jobs', d, WEB_SCOPE, { view: 'put_aside', limit: '50' });
    const body = JSON.parse(res.body);
    expect(body).toMatchObject({
      jobs: [{ jobId: ASIDE, putAside: { reason: 'pay', at: AT } }],
      nextCursor: ASIDE,
    });
    expect(body.jobs[0]).not.toHaveProperty('description');
    await read('GET /me/jobs', d, WEB_SCOPE, { view: 'put_aside', cursor: ASIDE });
    expect(repo.listPutAside).toHaveBeenLastCalledWith('user-a', 20, ASIDE);
  });
});

describe('a job put aside is in no other list, whoever reads it (#1037)', () => {
  const LISTS: [string, Record<string, string>?][] = [
    ['GET /me/matches'],
    // Today's picks, and an assistant's list_matches with picks.
    ['GET /me/matches', { picks: 'latest' }],
    ['GET /me/companies'],
    ['GET /me/jobs'],
    ['GET /me/jobs', { view: 'all' }],
  ];

  it('the web app, the extension and an assistant all read the lists without it', async () => {
    const { d } = deps();
    for (const scope of [WEB_SCOPE, EXTENSION_SCOPE, '']) {
      for (const [routeKey, query] of LISTS) {
        const { body } = await read(routeKey, d, scope, query);
        expect(body, `${routeKey} ${JSON.stringify(query)} "${scope}"`).toContain(
          'Listed Engineer',
        );
        expect(body, `${routeKey} ${JSON.stringify(query)} "${scope}"`).not.toMatch(LEAK);
      }
    }
  });

  it('only the web app puts one aside, brings it back, lists them, or reads why', async () => {
    const { d, repo } = deps();
    for (const scope of [EXTENSION_SCOPE, '']) {
      for (const putAside of [{}, null]) {
        expect((await put({ putAside }, d, scope)).statusCode).toBe(403);
      }
      expect((await read('GET /me/jobs', d, scope, { view: 'put_aside' })).statusCode).toBe(403);
      expect((await read('GET /me/jobs/{jobId}', d, scope)).body).not.toMatch(/putAside|"pay"/);
    }
    expect(repo.setPutAside).not.toHaveBeenCalled();
    expect(repo.bringBack).not.toHaveBeenCalled();
    expect(repo.listPutAside).not.toHaveBeenCalled();
    expect(JSON.parse((await read('GET /me/jobs/{jobId}', d)).body)).toMatchObject({
      putAside: { reason: 'pay' },
    });
  });

  it('the MCP server’s and the in-app chat’s tools leave it out, and have none to change it', async () => {
    const { d, repo } = deps();
    const empty = async () => ({ statusCode: 200, headers: {}, body: '{}' });
    const apis = {
      profile: empty,
      jobs: (e: APIGatewayProxyEventV2WithJWTAuthorizer) => route(e, d),
      documents: empty,
      crawls: empty,
      tailoring: empty,
    };
    const mcp: McpDeps = {
      ...apis,
      verify: async () => ({ sub: 'user-a', username: 'a', client_id: 'mcp-client' }),
      issuer: () => 'https://issuer',
      resource: 'https://abc.example/mcp',
      setStage: empty,
      startCrawl: empty,
      bringJob: empty,
      now: () => 0,
    };
    const ask = async (method: string, params: object) =>
      (
        await mcpRoute(
          {
            routeKey: 'POST /mcp',
            rawPath: '/mcp',
            headers: {
              authorization: 'Bearer t',
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
            isBase64Encoded: false,
            requestContext: { domainName: 'abc.example', requestId: 'r' },
          } as unknown as APIGatewayProxyEventV2,
          mcp,
        )
      ).body as string;
    for (const args of [{}, { picks: 'latest' }]) {
      const body = await ask('tools/call', { name: 'list_matches', arguments: args });
      expect(body).toContain('Listed Engineer');
      expect(body).not.toMatch(LEAK);
    }
    expect(await ask('tools/call', { name: 'get_overview', arguments: {} })).not.toMatch(LEAK);
    expect(await ask('tools/list', {})).not.toMatch(/put[ _-]?(it[ _-])?aside|bring[ _-]?back/i);

    const chat: ChatToolDeps = {
      apis: {
        ...apis,
        profile: async () => ({
          statusCode: 200,
          headers: {},
          body: '{"version":1,"roles":[],"locations":[]}',
        }),
      },
      searchCatalog: async () => ({ jobs: [], total: 0, countries: ['US'] }),
      skillContext: async () => ({ answers: [], held: [] }),
      site: 'https://site.example',
      now: () => 1_000,
      logger: { info: vi.fn(), warn: vi.fn() },
    };
    const claims = { sub: 'user-a', username: 'a', client_id: 'web', scope: WEB_SCOPE };
    const tools = chatTools({ requestId: 'req-1', claims }, chat, () => undefined);
    const matches = await (tools.find((t) => t.name === 'list_matches') as ChatTool).run(
      {} as never,
    );
    expect(matches).toContain('Listed Engineer');
    expect(matches).not.toMatch(LEAK);
    expect(JSON.stringify(tools)).not.toMatch(/put[ _-]?(it[ _-])?aside|bring[ _-]?back/i);
    expect(repo.setPutAside).not.toHaveBeenCalled();
  });
});
