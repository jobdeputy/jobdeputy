import {
  ActiveCrawlError,
  type Crawl,
  type CrawlSettings,
  DailyLimitError,
  PlatformAllowanceError,
  type Source,
  sourceIdFor,
} from '@jobdeputy/db';
import {
  type AiKeyStatus,
  type AiSource,
  broughtDedupeKey,
  DEFAULT_CRAWL_LIMITS,
} from '@jobdeputy/shared';
import { jobIdOf } from '@jobdeputy/shared/job-id';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { bringJob } from '../src/brought-jobs.js';
import { type CrawlsDeps, route } from '../src/crawls.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const C1 = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const TEXT = 'Build the robots that sort parcels. Five years of TypeScript, some Rust.';
const JOB = {
  title: 'Backend Engineer',
  companyName: 'Acme Robotics',
  description: TEXT,
  location: 'Pune',
  link: 'https://www.linkedin.com/jobs/view/123/?trk=x',
};
const LINK = 'https://www.linkedin.com/jobs/view/123/';

function event(body: unknown) {
  return {
    routeKey: 'POST /me/jobs',
    requestContext: {
      requestId: 'req-1',
      authorizer: { jwt: { claims: { sub: 'user-a', username: 'user-a-n' } } },
    },
    isBase64Encoded: false,
    body: JSON.stringify(body),
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const crawl = (over: Partial<Crawl> = {}): Crawl => ({
  userId: 'user-a',
  crawlId: C1,
  type: 'crawl',
  sourceId: 's',
  url: 'paste:x',
  trigger: 'user',
  status: 'queued',
  attempts: 0,
  ttl: 1,
  createdAt: new Date(NOW).toISOString(),
  updatedAt: new Date(NOW).toISOString(),
  schemaVersion: 1,
  ...over,
});

function deps(over: Partial<CrawlsDeps['repo']> = {}, costMode: 'normal' | 'paused' = 'normal') {
  let n = 0;
  const repo = {
    request: vi.fn(async (input: Parameters<CrawlsDeps['repo']['request']>[0]) =>
      crawl({
        crawlId: input.crawlId,
        sourceId: input.sourceId,
        url: input.normalizedUrl,
        ...(input.paste ? { kind: 'paste' as const, paste: input.paste } : {}),
        ...(input.aiSource ? { aiSource: input.aiSource } : {}),
      }),
    ),
    getSource: vi.fn(async (): Promise<Source | undefined> => undefined),
    getCrawl: vi.fn(async (): Promise<Crawl | undefined> => undefined),
    listCrawls: vi.fn(async () => ({ items: [] })),
    finish: vi.fn(async () => true),
    getActiveCrawlIds: vi.fn(async (): Promise<string[]> => []),
    releaseActive: vi.fn(async () => undefined),
    ...over,
  };
  const d: CrawlsDeps = {
    repo,
    settings: {
      get: vi.fn(async (): Promise<CrawlSettings | undefined> => undefined),
      save: vi.fn(async () => ({}) as CrawlSettings),
    },
    limits: vi.fn(async () => ({
      ...DEFAULT_CRAWL_LIMITS,
      dailyDefault: 20,
      dailyMax: 50,
      maxActive: 3,
      platformRunsPerWeek: 1,
      platformRunsPerMonth: 4,
      costMode,
    })),
    platformRunsUsed: vi.fn(async () => ({ week: 1, month: 1 })),
    auditTable: 'Audit',
    newId: () => `01J8ZQ4Y3N5W6X7Y8Z9A0B1C${String(10 + (n++ % 90))}`,
    now: () => NOW,
    isBeingDeleted: vi.fn(async () => false),
    aiDefault: vi.fn(async (): Promise<AiSource> => 'platform'),
    aiKeyStatus: vi.fn(async (): Promise<AiKeyStatus | undefined> => undefined),
    allowTestProvider: false,
    usageToday: vi.fn(async () => ({ crawls: 20, lists: 0 })),
  };
  return { d, repo };
}
const body = (res: { body: string }) => JSON.parse(res.body);

describe('POST /me/jobs: a job the person brings (#385)', () => {
  it('queues a crawl of kind paste holding the text, counted as a search, and answers its job ID', async () => {
    const { d, repo } = deps();
    const res = await route(event(JOB), d);
    expect(res.statusCode).toBe(202);
    const jobId = await jobIdOf(broughtDedupeKey(JOB));
    const input = vi.mocked(repo.request).mock.calls[0]?.[0];
    expect(input).toMatchObject({
      userId: 'user-a',
      url: `paste:${jobId}`,
      normalizedUrl: `paste:${jobId}`,
      sourceId: sourceIdFor(`paste:${jobId}`),
      dailyLimit: 20,
      maxActive: 3,
      aiSource: 'platform',
      platformRuns: { perWeek: 1, perMonth: 4 },
      paste: { jobId, origin: 'pasted', ...JOB, link: LINK },
      audit: {
        name: 'job.brought',
        actor: 'user',
        detail: { jobId, origin: 'pasted', client: 'web' },
      },
    });
    // The answer names the job, never its text.
    expect(body(res)).toMatchObject({ kind: 'paste', paste: { jobId }, status: 'queued' });
    expect(res.body).not.toContain('robots');
  });

  it('refuses a job without its text, or with a link that is not one', async () => {
    const { d, repo } = deps();
    const short = await route(event({ ...JOB, description: 'Too short' }), d);
    expect(short.statusCode).toBe(400);
    const link = await route(event({ ...JOB, link: 'ftp://example.org/job' }), d);
    expect(link.statusCode).toBe(400);
    expect(body(link).errors).toEqual([{ path: 'link', message: expect.any(String) }]);
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('keeps the job with keyword matching only when no free AI run is left', async () => {
    const request = vi
      .fn<CrawlsDeps['repo']['request']>()
      .mockRejectedValueOnce(new PlatformAllowanceError())
      .mockImplementation(async (input) =>
        crawl({ crawlId: input.crawlId, ...(input.aiSource ? { aiSource: input.aiSource } : {}) }),
      );
    const { d } = deps({ request });
    const res = await route(event(JOB), d);
    expect(res.statusCode).toBe(202);
    expect(request.mock.calls[1]?.[0].aiSource).toBe('none');
    expect(request.mock.calls[1]?.[0].platformRuns).toBeUndefined();
  });

  it('refuses past the day’s searches, and while the platform is paused', async () => {
    const full = deps({ request: vi.fn().mockRejectedValue(new DailyLimitError()) });
    const res = await route(event(JOB), full.d);
    expect(res.statusCode).toBe(429);
    expect(body(res).code).toBe('daily-limit-reached');
    expect(res.headers?.['retry-after']).toBeDefined();
    const paused = deps({}, 'paused');
    const stopped = await route(event(JOB), paused.d);
    expect(stopped.statusCode).toBe(429);
    expect(body(stopped).code).toBe('cost-paused');
    expect(paused.repo.request).not.toHaveBeenCalled();
  });

  it('answers the crawl already making the same job, never counting it twice', async () => {
    // The text the crawl carries, as the API keeps it.
    const first = deps();
    await route(event(JOB), first.d);
    const paste = vi.mocked(first.repo.request).mock.calls[0]?.[0].paste;
    const running = crawl({ crawlId: 'RUNNING', status: 'running', paste } as Partial<Crawl>);
    const { d } = deps({
      request: vi.fn().mockRejectedValue(new DailyLimitError()),
      getSource: vi.fn(async () => ({ activeCrawlId: 'RUNNING' }) as Source),
      getCrawl: vi.fn(async () => running),
    });
    const res = await route(event(JOB), d);
    expect(res.statusCode).toBe(200);
    expect(body(res).crawlId).toBe('RUNNING');
    // The same job with other text: never saved on the earlier text without a word. At the
    // day's limit, that limit is the answer; otherwise, wait for the run on its way.
    const changed = { ...JOB, description: `${JOB.description} More.` };
    const limited = await route(event(changed), d);
    expect(limited.statusCode).toBe(429);
    vi.mocked(d.repo.request).mockRejectedValue(new ActiveCrawlError());
    const edited = await route(event(changed), d);
    expect(edited.statusCode).toBe(409);
    expect(body(edited).code).toBe('job-being-saved');
  });

  it('an assistant’s hand-over is checked for a deletion and carries its grant (#386)', async () => {
    const { d, repo } = deps();
    const guard = { ConditionCheck: { TableName: 'Grants' } } as never;
    const input = { ...JOB, link: undefined, location: undefined };
    const res = await bringJob(
      { userId: 'user-a', tier: 'free' as const },
      input,
      'mcp',
      d,
      'req',
      'agent',
      {
        guard,
        platform: 'claude',
        grantId: 'g1',
      },
    );
    expect(res.statusCode).toBe(202);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0]).toMatchObject({
      grantGuard: guard,
      // #240: an assistant's hand-over uses no AI, whatever the person's own choice.
      aiSource: 'none',
      paste: { origin: 'agent' },
      audit: { detail: { origin: 'agent', client: 'mcp', platform: 'claude', grantId: 'g1' } },
    });
    // Its AI choice is never read.
    expect(d.aiDefault).not.toHaveBeenCalled();
    vi.mocked(d.isBeingDeleted).mockResolvedValue(true);
    const gone = await bringJob(
      { userId: 'user-a', tier: 'free' as const },
      input,
      'mcp',
      d,
      'req',
      'agent',
    );
    expect(gone.statusCode).toBe(410);
  });

  it('anything over MCP uses no AI, whatever its origin (#386)', async () => {
    const { d, repo } = deps();
    const res = await bringJob(
      { userId: 'user-a', tier: 'free' as const },
      { ...JOB, link: undefined, location: undefined },
      'mcp',
      d,
      'req',
      'pasted',
    );
    expect(res.statusCode).toBe(202);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0]).toMatchObject({ aiSource: 'none' });
    expect(d.aiDefault).not.toHaveBeenCalled();
  });
});
