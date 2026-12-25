import type { AppliedCursor, FollowUpResult, Job, StageResult } from '@jobdeputy/db';
import type { ChatTool } from '@jobdeputy/llm';
import { APPLICATION_NOTE_MAX, CATALOG_OFF, DEFAULT_CRAWL_LIMITS } from '@jobdeputy/shared';
import { WEB_SCOPE } from '@jobdeputy/shared/extension';
import type { APIGatewayProxyEventV2, APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, type Mock, vi } from 'vitest';
import { type ChatToolDeps, chatTools } from '../src/chat-tools.js';
import { changeStage, type JobsDeps, route } from '../src/jobs.js';
import { type McpDeps, route as mcpRoute } from '../src/mcp.js';

/**
 * #1021: the person's note on an application: the web app writes and reads it, and nothing else
 * ever has it. The job held here has the note's text and a contact, each easy to find anywhere.
 */

const J1 = 'a'.repeat(32);
const NOTE = 'PRIVATE-NOTE-1021 two more rounds';
const LEAK = /PRIVATE-NOTE|"note"|robin/i;
const SAVED = '2026-12-24T12:00:00.000Z';
const NOW = new Date('2026-12-24T13:00:00.000Z');
/** What the extension's token holds (decision 0020). */
const EXTENSION_SCOPE = 'openid email';

const held = (over: Partial<Job> = {}): Job => ({
  userId: 'user-a',
  jobId: J1,
  type: 'job',
  dedupeKey: 'ats:greenhouse:acme:1',
  title: 'Backend Engineer',
  jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/1',
  companyKey: 'greenhouse:acme',
  companyName: 'Acme',
  locations: [{ text: 'Dublin' }],
  contentHash: 'h',
  extraction: { method: 'ats', version: 1 },
  description: 'Build APIs.',
  firstCrawlId: 'C1',
  lastCrawlId: 'C1',
  firstSeenAt: SAVED,
  lastSeenAt: SAVED,
  status: 'applied',
  appliedAt: SAVED,
  starred: false,
  createdAt: SAVED,
  updatedAt: SAVED,
  schemaVersion: 1,
  followUp: { contact: { name: 'Robin Recruiter' }, savedAt: SAVED },
  note: { text: NOTE, savedAt: SAVED },
  ...over,
});

function deps(over: Partial<JobsDeps> = {}, job = held()) {
  const saved = async (): Promise<FollowUpResult> => ({ kind: 'ok', job });
  const repo = {
    list: vi.fn(async () => ({ items: [job] })),
    get: vi.fn(async () => job),
    // Matches lists new jobs only: a note on one (never kept there) must not show either.
    getSummaries: vi.fn(async () => [{ ...job, status: 'new' as const }]),
    setStage: vi.fn(async (): Promise<StageResult> => ({ kind: 'ok', job })),
    setSentWith: vi.fn(async () => ({ kind: 'ok' as const, job })),
    setFollowUp: vi.fn(saved),
    setNote: vi.fn(saved),
    listApplied: vi.fn(
      async (): Promise<{ items: Job[]; next?: AppliedCursor }> => ({
        items: [job],
      }),
    ),
    dropMatchedApply: vi.fn(async () => true),
    setPutAside: vi.fn(async () => ({ kind: 'not-found' as const })),
    bringBack: vi.fn(async () => ({ kind: 'not-found' as const })),
    listPutAside: vi.fn(async () => ({ items: [] })),
    removeCatalogRef: vi.fn(async () => ({ kind: 'ok' as const, job })),
  };
  const none = vi.fn(async () => undefined);
  const d: JobsDeps = {
    repo,
    companies: {
      setPlace: vi.fn(async () => undefined),
      listShown: vi.fn(async () => [
        { companyKey: 'greenhouse:acme', shown: { [J1]: { p: 90 } } } as never,
      ]),
    },
    applicants: { get: none },
    fitReads: {
      profiles: { get: none },
      skillAnswers: { get: none },
      preferences: { getSearch: none, getRole: none },
    },
    dailyPicks: { latest: none },
    applications: {
      list: vi.fn(async () => new Map()),
      guard: vi.fn(() => ({ check: async () => ({}) })),
      release: vi.fn(async () => []),
    },
    catalogSwitches: async () => CATALOG_OFF,
    limits: async () => ({ ...DEFAULT_CRAWL_LIMITS }),
    settings: { get: none },
    isBeingDeleted: async () => false,
    audit: (name, entity, summary, detail) => ({
      table: 'audit',
      entry: { auditId: 'A1', name, entity, actor: 'user', summary, ...(detail ? { detail } : {}) },
    }),
    now: () => NOW,
    applicationNotes: true,
    ...over,
  };
  return { d, repo };
}

const event = (routeKey: string, scope: string, body?: unknown) =>
  ({
    routeKey,
    requestContext: {
      requestId: 'req-1',
      authorizer: { jwt: { claims: { sub: 'user-a', username: 'a', scope } } },
    },
    isBase64Encoded: false,
    pathParameters: { jobId: J1 },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

const put = (body: unknown, d: JobsDeps, scope = WEB_SCOPE) =>
  route(event('PUT /me/jobs/{jobId}/follow-up', scope, body), d);

describe('a note on an application, saved (#1021)', () => {
  it('is saved on the follow-up’s route, trimmed, audited without its text', async () => {
    const { d, repo } = deps();
    const res = await put({ note: `  ${NOTE}\n`, savedAt: null }, d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ note: { text: NOTE, savedAt: SAVED } });
    expect(repo.setNote).toHaveBeenCalledWith(
      'user-a',
      J1,
      { note: NOTE, savedAt: null },
      expect.anything(),
    );
    // The follow-up and its contact are not touched.
    expect(repo.setFollowUp).not.toHaveBeenCalled();
    const audit = (repo.setNote as Mock).mock.calls[0]?.[3];
    expect(audit.entry).toEqual({
      auditId: 'A1',
      name: 'job.note_changed',
      entity: { type: 'job', id: J1 },
      actor: 'user',
      summary: 'Note changed',
    });
  });

  it('takes 2,000 characters and an empty one (cleared), and nothing longer or besides', async () => {
    const { d, repo } = deps();
    for (const note of ['x'.repeat(APPLICATION_NOTE_MAX), '', '   ']) {
      expect((await put({ note, savedAt: SAVED }, d)).statusCode).toBe(200);
    }
    repo.setNote.mockClear();
    for (const bad of [
      { note: 'x'.repeat(APPLICATION_NOTE_MAX + 1), savedAt: null },
      { note: null, savedAt: null },
      { note: 'x' },
      { note: 'x', savedAt: 'yesterday' },
      { note: 'x', on: null, contact: null, savedAt: null },
    ]) {
      expect((await put(bad, d)).statusCode, JSON.stringify(bad).slice(0, 80)).toBe(400);
    }
    expect(repo.setNote).not.toHaveBeenCalled();
    expect(repo.setFollowUp).not.toHaveBeenCalled();
  });

  it('says why a change is refused', async () => {
    for (const [answer, status, code] of [
      [{ kind: 'not-found' }, 404, undefined],
      [{ kind: 'not-applied', job: held({ status: 'new' }) }, 409, 'not-applied'],
      [{ kind: 'conflict', job: held() }, 409, 'note-changed'],
    ] as [FollowUpResult, number, string | undefined][]) {
      const { d, repo } = deps();
      repo.setNote.mockResolvedValueOnce(answer);
      const res = await put({ note: 'x', savedAt: null }, d);
      expect(res.statusCode).toBe(status);
      expect(JSON.parse(res.body).code).toBe(code);
    }
  });

  it('switched off: a note is refused, never said saved; a follow-up is saved as ever', async () => {
    for (const applicationNotes of [false, undefined]) {
      const { d, repo } = deps();
      if (applicationNotes === undefined) delete d.applicationNotes;
      else d.applicationNotes = applicationNotes;
      const followUp = { on: null, contact: null, savedAt: null };
      for (const body of [
        { note: NOTE, savedAt: null },
        { ...followUp, note: NOTE },
      ]) {
        const res = await put(body, d);
        expect(res.statusCode).toBe(400);
        expect(res.body).not.toContain('PRIVATE-NOTE');
      }
      expect(repo.setNote).not.toHaveBeenCalled();
      expect(repo.setFollowUp).not.toHaveBeenCalled();
      expect((await put(followUp, d)).statusCode).toBe(200);
      expect(repo.setFollowUp).toHaveBeenCalledOnce();
    }
  });
});

describe('a note on an application goes nowhere but the web app (#1021)', () => {
  const READS = [
    'GET /me/jobs',
    'GET /me/jobs/{jobId}',
    'GET /me/companies',
    'GET /me/matches',
    'GET /me/applications',
  ];

  it('no route gives it to the extension or an assistant, and neither can write it', async () => {
    const { d, repo } = deps();
    for (const scope of [EXTENSION_SCOPE, '']) {
      for (const routeKey of READS) {
        const res = await route(event(routeKey, scope), d);
        expect(res.statusCode, routeKey).toBe(200);
        expect(res.body, `${routeKey} "${scope}"`).toContain('Backend Engineer');
        expect(res.body, `${routeKey} "${scope}"`).not.toMatch(LEAK);
      }
      expect((await put({ note: 'x', savedAt: SAVED }, d, scope)).statusCode).toBe(403);
    }
    expect(repo.setNote).not.toHaveBeenCalled();
    // The web app's own reads of an application do have it, so the checks above can fail.
    for (const routeKey of ['GET /me/jobs/{jobId}', 'GET /me/applications']) {
      expect((await route(event(routeKey, WEB_SCOPE), d)).body).toContain(NOTE);
    }
  });

  it('a stage changed by an assistant or the extension answers without it', async () => {
    const { d } = deps();
    for (const client of ['mcp', 'extension'] as const) {
      const change = { stage: 'interviewing', from: 'applied' } as const;
      const res = await changeStage('user-a', J1, change, client, d, 'req-1');
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('Backend Engineer');
      expect(res.body).not.toMatch(LEAK);
    }
  });

  it('the MCP server’s tools that read jobs never have it', async () => {
    const { d } = deps();
    const empty = async () => ({ statusCode: 200, headers: {}, body: '{}' });
    const mcp: McpDeps = {
      verify: async () => ({ sub: 'user-a', username: 'a', client_id: 'mcp-client' }),
      issuer: () => 'https://issuer',
      resource: 'https://abc.example/mcp',
      profile: empty,
      jobs: (e) => route(e, d),
      documents: empty,
      crawls: empty,
      tailoring: empty,
      setStage: (userId, jobId, change, requestId) =>
        changeStage(userId, jobId, change, 'mcp', d, requestId),
      startCrawl: empty,
      bringJob: empty,
      now: () => 0,
    };
    const call = async (name: string, args: object = {}) =>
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
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name, arguments: args },
            }),
            isBase64Encoded: false,
            requestContext: { domainName: 'abc.example', requestId: 'r' },
          } as unknown as APIGatewayProxyEventV2,
          mcp,
        )
      ).body;
    for (const [name, args] of [
      ['list_applications', {}],
      ['list_matches', {}],
      ['set_application_stage', { jobId: J1, stage: 'interviewing', from: 'applied' }],
    ] as const) {
      const body = await call(name, args);
      expect(body, name).toContain('Backend Engineer');
      expect(body, name).not.toMatch(LEAK);
    }
    expect(await call('get_overview')).not.toMatch(LEAK);
  });

  it('the in-app chat’s tools never have it, so its model is never sent it', async () => {
    const { d } = deps();
    const empty = async () => ({
      statusCode: 200,
      headers: {},
      body: '{"version":1,"roles":[],"locations":[]}',
    });
    const chat: ChatToolDeps = {
      apis: {
        profile: empty,
        jobs: (e) => route(e, d),
        documents: empty,
        crawls: empty,
        tailoring: empty,
      },
      searchCatalog: async () => ({ jobs: [], total: 0, countries: ['US'] }),
      skillContext: async () => ({ answers: [], held: [] }),
      site: 'https://site.example',
      now: () => 1_000,
      logger: { info: vi.fn(), warn: vi.fn() },
    };
    const told: unknown[] = [];
    // The person's own web sign-in: the chat drops its scope before it reads.
    const claims = { sub: 'user-a', username: 'a', client_id: 'web', scope: WEB_SCOPE };
    const tools = chatTools({ requestId: 'req-1', claims }, chat, (e) => told.push(e));
    const run = (name: string) => (tools.find((t) => t.name === name) as ChatTool).run({} as never);
    for (const name of ['list_applications', 'list_matches']) {
      const text = await run(name);
      expect(text, name).toContain('Backend Engineer');
      expect(text, name).not.toMatch(LEAK);
    }
    expect(await run('get_overview')).not.toMatch(LEAK);
    expect(JSON.stringify(told)).not.toMatch(LEAK);
  });

  it('is in no log line: saved, refused, or failed', async () => {
    const logged: string[] = [];
    const spies = [process.stdout, process.stderr].map((stream) =>
      vi.spyOn(stream, 'write').mockImplementation((chunk) => logged.push(String(chunk)) > 0),
    );
    const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => {
        logged.push(args.map(String).join(' '));
      }),
    );
    const { d, repo } = deps();
    const body = { note: NOTE, savedAt: null };
    const bodies: string[] = [];
    try {
      await put(body, d);
      repo.setNote.mockResolvedValueOnce({ kind: 'not-found' });
      bodies.push((await put(body, d)).body);
      bodies.push((await put({ ...body, savedAt: 'no' }, d)).body);
      bodies.push((await put({ ...body, note: NOTE.repeat(100) }, d)).body);
      repo.setNote.mockRejectedValueOnce(new Error('throttled'));
      await expect(put(body, d)).rejects.toThrow(/^throttled$/);
    } finally {
      for (const spy of [...spies, ...consoles]) spy.mockRestore();
    }
    expect(logged.join('')).not.toContain('PRIVATE-NOTE');
    // Nor does a refusal say it back.
    expect(bodies.join('')).not.toContain('PRIVATE-NOTE');
  });
});
