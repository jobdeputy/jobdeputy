import { hashId } from '@jobdeputy/catalog';
import {
  ActiveCrawlError,
  type CatalogBoard,
  ConcurrentUpdateError,
  type Crawl,
  type CrawlSettings,
  DailyLimitError,
  PlatformAllowanceError,
  type Source,
  sourceIdFor,
  TooManyActiveCrawlsError,
  VersionConflictError,
} from '@jobdeputy/db';
import {
  type AiKeyStatus,
  type AiSource,
  CATALOG_OFF,
  CRAWL_ERRORS,
  catalogSwitches,
  DEFAULT_CRAWL_LIMITS,
  DEFAULT_PREMIUM_LIMITS,
  STALE_LIST_MS,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2, APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { route as auditRoute } from '../src/audit.js';
import type { CatalogDeps } from '../src/catalog-first.js';
import {
  type CrawlsDeps,
  crawlView,
  listSourceOf,
  route,
  STALE_CRAWL_MS,
  startCrawl,
} from '../src/crawls.js';
import { concurrentUpdateProblem } from '../src/errors.js';
import { PAGES, handler as testSite } from '../src/test-site.js';

const NOW = Date.parse('2026-09-28T12:00:00.000Z');
const C1 = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const C0 = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C20';
const URL_ = 'https://jobs.example.com/careers';
const SOURCE = sourceIdFor(URL_);

function event(
  routeKey: string,
  extra: Record<string, unknown> = {},
  sub: string | null = 'user-a',
) {
  return {
    routeKey,
    requestContext: {
      requestId: 'req-1',
      ...(sub ? { authorizer: { jwt: { claims: { sub, username: `${sub}-n` } } } } : {}),
    },
    isBase64Encoded: false,
    ...extra,
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}
const post = (url: unknown) => event('POST /me/crawls', { body: JSON.stringify({ url }) });

const crawl = (over: Partial<Crawl> = {}): Crawl => ({
  userId: 'user-a',
  crawlId: C1,
  type: 'crawl',
  sourceId: SOURCE,
  url: URL_,
  trigger: 'user',
  status: 'queued',
  attempts: 0,
  ttl: 1,
  createdAt: new Date(NOW).toISOString(),
  updatedAt: new Date(NOW).toISOString(),
  schemaVersion: 1,
  ...over,
});

function deps(over: Partial<CrawlsDeps['repo']> = {}) {
  let n = 0;
  const repo = {
    request: vi.fn(async (input: Parameters<CrawlsDeps['repo']['request']>[0]) =>
      crawl({
        crawlId: input.crawlId,
        sourceId: input.sourceId,
        url: input.normalizedUrl,
        ...(input.aiSource ? { aiSource: input.aiSource } : {}),
      }),
    ),
    getSource: vi.fn(async (): Promise<Source | undefined> => undefined),
    getCrawl: vi.fn(async (): Promise<Crawl | undefined> => undefined),
    listCrawls: vi.fn(async () => ({ items: [crawl()] })),
    finish: vi.fn(async () => true),
    getActiveCrawlIds: vi.fn(async (): Promise<string[]> => []),
    releaseActive: vi.fn(async () => undefined),
    ...over,
  };
  const settings = {
    get: vi.fn(async (): Promise<CrawlSettings | undefined> => undefined),
    save: vi.fn(async () => ({}) as CrawlSettings),
  };
  const d: CrawlsDeps = {
    repo,
    settings,
    limits: vi.fn(async () => ({
      ...DEFAULT_CRAWL_LIMITS,
      dailyDefault: 20,
      dailyMax: 50,
      maxActive: 3,
      platformRunsPerWeek: 1,
      platformRunsPerMonth: 4,
      companyJobsDefault: 10,
      companyJobsMax: 10,
      jobExpiryDays: 7,
      relevanceMaxJobs: 50,
      relevanceMinScore: 30,
      listsPerDay: 2,
      listCompanies: 20,
    })),
    platformRunsUsed: vi.fn(async () => ({ week: 1, month: 1 })),
    auditTable: 'Audit',
    newId: () => `01J8ZQ4Y3N5W6X7Y8Z9A0B1C${String(10 + (n++ % 90))}`,
    now: () => NOW,
    isBeingDeleted: vi.fn(async () => false),
    aiDefault: vi.fn(async (): Promise<AiSource> => 'platform'),
    aiKeyStatus: vi.fn(async (): Promise<AiKeyStatus | undefined> => undefined),
    allowTestProvider: false,
    usageToday: vi.fn(async () => ({ crawls: 3, lists: 0 })),
  };
  return { d, repo, settings };
}
const body = (res: { body: string }) => JSON.parse(res.body);

describe('POST /me/crawls: the AI model source (T08b2)', () => {
  const postWith = (aiSource: unknown) =>
    event('POST /me/crawls', {
      body: JSON.stringify({ url: 'https://jobs.example.com/', aiSource }),
    });
  const sentSource = (repo: ReturnType<typeof deps>['repo']) =>
    vi.mocked(repo.request).mock.calls[0]?.[0].aiSource;

  it("uses the user's default when the crawl does not choose, stored as it is", async () => {
    const { d, repo } = deps();
    vi.mocked(d.aiDefault).mockResolvedValue('anthropic');
    expect((await route(post('https://jobs.example.com/'), d)).statusCode).toBe(202);
    expect(sentSource(repo)).toBe('anthropic');
    // Not checked here: T08d stops the AI work with a reason if the key no longer works.
    expect(d.aiKeyStatus).not.toHaveBeenCalled();
  });

  it('accepts the platform model, or a saved key that is valid or being checked', async () => {
    for (const [aiSource, status] of [
      ['platform', undefined],
      ['openai', 'valid'],
      ['anthropic', 'checking'],
    ] as const) {
      const { d, repo } = deps();
      vi.mocked(d.aiKeyStatus).mockResolvedValue(status);
      const res = await route(postWith(aiSource), d);
      expect(res.statusCode).toBe(202);
      expect(sentSource(repo)).toBe(aiSource);
      expect(body(res).aiSource).toBe(aiSource);
    }
  });

  it('refuses a key that is missing or invalid (422), and queues nothing', async () => {
    for (const status of [undefined, 'invalid'] as const) {
      const { d, repo } = deps();
      vi.mocked(d.aiKeyStatus).mockResolvedValue(status);
      const res = await route(postWith('openai'), d);
      expect(res.statusCode).toBe(422);
      expect(body(res).code).toBe('ai-key-not-usable');
      expect(repo.request).not.toHaveBeenCalled();
    }
  });

  it('counts a free platform run only for platform crawls (T08b3)', async () => {
    const platform = deps();
    await route(postWith('platform'), platform.d);
    expect(vi.mocked(platform.repo.request).mock.calls[0]?.[0].platformRuns).toEqual({
      perWeek: 1,
      perMonth: 4,
    });
    for (const [aiSource, status] of [
      ['none', undefined],
      ['openai', 'valid'],
    ] as const) {
      const { d, repo } = deps();
      vi.mocked(d.aiKeyStatus).mockResolvedValue(status);
      expect((await route(postWith(aiSource), d)).statusCode).toBe(202);
      expect(vi.mocked(repo.request).mock.calls[0]?.[0].platformRuns).toBeUndefined();
    }
  });

  it('refuses a platform crawl once the free runs are used up, saying when the next one comes', async () => {
    const { d, repo } = deps();
    vi.mocked(repo.request).mockRejectedValue(new PlatformAllowanceError());
    const res = await route(postWith('platform'), d);
    expect(res.statusCode).toBe(429);
    expect(body(res).code).toBe('platform-ai-limit-reached');
    // 2026-09-28 is a Monday: the week (1 used of 1) resets next Monday.
    expect(body(res).detail).toContain('2026-10-05T00:00:00.000Z');
    expect(body(res).detail).toContain('"none"');
    expect(res.headers['retry-after']).toBe(String(7 * 24 * 60 * 60 - 12 * 60 * 60));
  });

  it('returns the running crawl of the same page instead of the allowance error (a duplicate)', async () => {
    const { d, repo } = deps();
    vi.mocked(repo.request).mockRejectedValue(new PlatformAllowanceError());
    vi.mocked(repo.getSource).mockResolvedValue({ activeCrawlId: C1 } as Source);
    vi.mocked(repo.getCrawl).mockResolvedValue(
      crawl({ status: 'running', createdAt: new Date(NOW).toISOString() }),
    );
    expect((await route(postWith('platform'), d)).statusCode).toBe(200);
  });

  it('refuses unknown sources, and the test provider outside dev', async () => {
    for (const aiSource of ['gemini', 'stub', 42]) {
      const { d, repo } = deps();
      const res = await route(postWith(aiSource), d);
      expect(res.statusCode).toBe(400);
      expect(repo.request).not.toHaveBeenCalled();
    }
    const { d } = deps();
    d.allowTestProvider = true;
    vi.mocked(d.aiKeyStatus).mockResolvedValue('valid');
    expect((await route(postWith('stub'), d)).statusCode).toBe(202);
  });
});

describe('POST /me/crawls', () => {
  it('in low-cost mode, runs a search that only defaulted to the platform model as keywords (#275)', async () => {
    const { d, repo } = deps();
    d.limits = vi.fn(async () => ({
      ...DEFAULT_CRAWL_LIMITS,
      costMode: 'low-cost' as const,
      platformRunsPerWeek: 0,
      platformRunsPerMonth: 0,
    }));
    const res = await route(post('https://jobs.example.com/careers'), d);
    expect(res.statusCode).toBe(202);
    const input = vi.mocked(repo.request).mock.calls[0]?.[0];
    expect(input?.aiSource).toBe('none');
    expect(input?.platformRuns).toBeUndefined();
  });

  it('starts no search while the platform is paused (#275): 429 cost-paused, retry later', async () => {
    const { d, repo } = deps();
    d.limits = vi.fn(async () => ({ ...DEFAULT_CRAWL_LIMITS, costMode: 'paused' as const }));
    const res = await route(post('https://jobs.example.com/careers'), d);
    expect(res.statusCode).toBe(429);
    expect(body(res)).toMatchObject({ code: 'cost-paused' });
    expect(res.headers?.['retry-after']).toBe('3600');
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('queues a crawl and answers at once with its ID (202)', async () => {
    const { d, repo } = deps();
    const res = await route(post(' https://Jobs.Example.com/careers?utm_source=x#top '), d);
    expect(res.statusCode).toBe(202);
    expect(body(res)).toMatchObject({ status: 'queued', url: URL_, sourceId: SOURCE, attempts: 0 });
    const input = vi.mocked(repo.request).mock.calls[0]?.[0];
    expect(input).toMatchObject({
      userId: 'user-a',
      sourceId: SOURCE,
      normalizedUrl: URL_,
      url: 'https://Jobs.Example.com/careers?utm_source=x#top',
      audit: {
        name: 'crawl.requested',
        actor: 'user',
        summary: 'Crawl requested: jobs.example.com',
        entity: { type: 'crawl', id: input?.crawlId },
      },
    });
    expect(input?.replacing).toBeUndefined();
  });

  it('never shows storage keys', async () => {
    const { d } = deps({
      getCrawl: vi.fn(async () =>
        crawl({
          status: 'succeeded',
          result: {
            finalUrl: URL_,
            httpStatus: 200,
            contentType: 'text/html',
            bytes: 5,
            s3Key: 'derived/users/x',
          },
        }),
      ),
    });
    const res = await route(
      event('GET /me/crawls/{crawlId}', { pathParameters: { crawlId: C1 } }),
      d,
    );
    expect(res.body).not.toContain('s3Key');
    expect(res.body).not.toContain('derived/');
    expect(body(res).result).toEqual({
      finalUrl: URL_,
      httpStatus: 200,
      contentType: 'text/html',
      bytes: 5,
    });
  });

  it.each([
    ['a private address', 'http://169.254.169.254/latest/meta-data/', 'blocked_address'],
    ['loopback', 'http://127.0.0.1/', 'blocked_address'],
    ['localhost', 'http://localhost:80/', 'blocked_address'],
    ['LinkedIn', 'https://www.linkedin.com/jobs', 'login_required'],
    ['another scheme', 'file:///etc/passwd', 'invalid_url'],
  ])('refuses %s with a clear reason (400)', async (_, url, code) => {
    const { d, repo } = deps();
    const res = await route(post(url), d);
    expect(res.statusCode).toBe(400);
    expect(body(res)).toMatchObject({ code, title: 'This address cannot be crawled' });
    expect(repo.request).not.toHaveBeenCalled();
  });

  it.each([
    ['no URL', {}],
    ['extra fields', { url: URL_, userId: 'someone-else' }],
    ['a number', { url: 5 }],
  ])('rejects a body with %s', async (_, payload) => {
    const { d } = deps();
    const res = await route(event('POST /me/crawls', { body: JSON.stringify(payload) }), d);
    expect(res.statusCode).toBe(400);
  });

  it('rejects malformed JSON', async () => {
    const { d } = deps();
    expect((await route(event('POST /me/crawls', { body: '{' }), d)).statusCode).toBe(400);
  });

  it('returns the crawl already queued or running for the same page (200)', async () => {
    const running = crawl({ crawlId: C0, status: 'running', attempts: 1 });
    const { d, repo } = deps({
      request: vi.fn(async () => {
        throw new ActiveCrawlError();
      }),
      getSource: vi.fn(async () => ({ activeCrawlId: C0 }) as Source),
      getCrawl: vi.fn(async () => running),
    });
    const res = await route(post(URL_), d);
    expect(res.statusCode).toBe(200);
    expect(body(res)).toMatchObject({ crawlId: C0, status: 'running' });
    expect(repo.request).toHaveBeenCalledTimes(1);
    expect(repo.finish).not.toHaveBeenCalled();
  });

  it('replaces an active crawl that finished without freeing its page', async () => {
    let first = true;
    const { d, repo } = deps({
      request: vi.fn(async (input: Parameters<CrawlsDeps['repo']['request']>[0]) => {
        if (first) {
          first = false;
          throw new ActiveCrawlError();
        }
        return crawl({ crawlId: input.crawlId });
      }),
      getSource: vi.fn(async () => ({ activeCrawlId: C0 }) as Source),
      getCrawl: vi.fn(async () => crawl({ crawlId: C0, status: 'succeeded' })),
    });
    const res = await route(post(URL_), d);
    expect(res.statusCode).toBe(202);
    expect(vi.mocked(repo.request).mock.calls[1]?.[0].replacing).toBe(C0);
    expect(repo.finish).not.toHaveBeenCalled();
  });

  it('ends a stale active crawl clearly, then replaces it', async () => {
    let first = true;
    const stale = crawl({
      crawlId: C0,
      status: 'running',
      createdAt: new Date(NOW - STALE_CRAWL_MS - 1).toISOString(),
    });
    const { d, repo } = deps({
      request: vi.fn(async (input: Parameters<CrawlsDeps['repo']['request']>[0]) => {
        if (first) {
          first = false;
          throw new ActiveCrawlError();
        }
        return crawl({ crawlId: input.crawlId });
      }),
      getSource: vi.fn(async () => ({ activeCrawlId: C0 }) as Source),
      getCrawl: vi.fn(async () => stale),
    });
    const res = await route(post(URL_), d);
    expect(res.statusCode).toBe(202);
    expect(repo.finish).toHaveBeenCalledWith(
      stale,
      { status: 'failed', error: { code: 'internal', message: expect.any(String) } },
      expect.objectContaining({ name: 'crawl.failed', actor: 'system' }),
    );
    expect(vi.mocked(repo.request).mock.calls[1]?.[0].replacing).toBe(C0);
  });

  it('replaces an active crawl that no longer exists', async () => {
    let first = true;
    const { d, repo } = deps({
      request: vi.fn(async (input: Parameters<CrawlsDeps['repo']['request']>[0]) => {
        if (first) {
          first = false;
          throw new ActiveCrawlError();
        }
        return crawl({ crawlId: input.crawlId });
      }),
      getSource: vi.fn(async () => ({ activeCrawlId: C0 }) as Source),
    });
    expect((await route(post(URL_), d)).statusCode).toBe(202);
    expect(vi.mocked(repo.request).mock.calls[1]?.[0].replacing).toBe(C0);
  });

  it('gives up with 409 when another submit keeps winning the race', async () => {
    const { d, repo } = deps({
      request: vi.fn(async () => {
        throw new ActiveCrawlError();
      }),
      getSource: vi.fn(async () => ({ activeCrawlId: C0 }) as Source),
      getCrawl: vi.fn(async () => crawl({ crawlId: C0, status: 'failed' })),
    });
    expect((await route(post(URL_), d)).statusCode).toBe(409);
    // Bounded: at most 3 attempts per submit.
    expect(repo.request).toHaveBeenCalledTimes(3);
  });

  it('is refused while the account is being deleted (410)', async () => {
    const { d, repo } = deps();
    vi.mocked(d.isBeingDeleted).mockResolvedValue(true);
    const res = await route(post(URL_), d);
    expect(res.statusCode).toBe(410);
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('requires a signed-in caller', async () => {
    const { d } = deps();
    expect((await route(event('POST /me/crawls', { body: '{}' }, null), d)).statusCode).toBe(401);
  });
});

describe('daily crawl limit (T06c)', () => {
  it('passes the admin default when the user has no limit of their own', async () => {
    const { d, repo } = deps();
    await route(post(URL_), d);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0].dailyLimit).toBe(20);
  });

  it("uses the user's own limit, but never above the admin maximum", async () => {
    const { d, repo, settings } = deps();
    settings.get.mockResolvedValueOnce({ dailyLimit: 5 } as CrawlSettings);
    await route(post(URL_), d);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0].dailyLimit).toBe(5);

    // The admin lowered the maximum after the user chose 40.
    settings.get.mockResolvedValueOnce({ dailyLimit: 40 } as CrawlSettings);
    vi.mocked(d.limits).mockResolvedValueOnce({
      ...DEFAULT_CRAWL_LIMITS,
      dailyDefault: 10,
      dailyMax: 30,
      maxActive: 3,
      platformRunsPerWeek: 1,
      platformRunsPerMonth: 4,
      companyJobsDefault: 10,
      companyJobsMax: 10,
      jobExpiryDays: 7,
      relevanceMaxJobs: 50,
      relevanceMinScore: 30,
      listsPerDay: 2,
      listCompanies: 20,
    });
    await route(post(URL_), d);
    expect(vi.mocked(repo.request).mock.calls[1]?.[0].dailyLimit).toBe(30);
  });

  it('refuses with 429 and a clear message once the limit is used', async () => {
    const { d } = deps({
      request: vi.fn(async () => {
        throw new DailyLimitError();
      }),
    });
    vi.mocked(d.usageToday).mockResolvedValue({ crawls: 20, lists: 0 });
    const res = await route(post(URL_), d);
    expect(res.statusCode).toBe(429);
    expect(body(res)).toMatchObject({
      code: 'daily-limit-reached',
      detail: "You've used 20 of 20 crawls today. Resets at 00:00 UTC.",
    }); // #239: and when to try again (the next UTC midnight), which an assistant reads.
    const midnight = new Date(NOW);
    midnight.setUTCHours(24, 0, 0, 0);
    expect(Number(res.headers['retry-after'])).toBe(Math.ceil((midnight.getTime() - NOW) / 1000));
  });

  it('shows the limit, why it applies, and today’s use', async () => {
    const { d, settings } = deps();
    settings.get.mockResolvedValue({ dailyLimit: 5, version: 2 } as CrawlSettings);
    const res = await route(event('GET /me/crawl-settings'), d);
    expect(body(res)).toEqual({
      dailyLimit: 5,
      customLimit: 5,
      defaultLimit: 20,
      maxAllowed: 50,
      usedToday: 3,
      resetsAt: '2026-09-29T00:00:00.000Z',
      maxActive: 3,
      activeNow: 0,
      companyJobsLimit: 10,
      customCompanyJobsLimit: null,
      companyJobsDefault: 10,
      companyJobsMax: 10,
      version: 2,
    });
  });

  it('shows the default for a user who never chose a limit', async () => {
    const { d } = deps();
    const res = await route(event('GET /me/crawl-settings'), d);
    expect(body(res)).toMatchObject({ dailyLimit: 20, customLimit: null, version: 0 });
  });

  const put = (payload: unknown) =>
    event('PUT /me/crawl-settings', { body: JSON.stringify(payload) });

  it('saves a limit with an audit entry and answers with the new settings', async () => {
    const { d, settings } = deps();
    const res = await route(put({ version: 0, dailyLimit: 5 }), d);
    expect(res.statusCode).toBe(200);
    expect(settings.save).toHaveBeenCalledWith('user-a', { dailyLimit: 5 }, 0, {
      table: 'Audit',
      entry: expect.objectContaining({
        name: 'crawl_limit.changed',
        actor: 'user',
        summary: 'Daily crawl limit set to 5',
        detail: { from: 'default', to: 5 },
      }),
    });
  });

  it('goes back to the default with null', async () => {
    const { d, settings } = deps();
    settings.get.mockResolvedValue({ dailyLimit: 5, version: 1 } as CrawlSettings);
    await route(put({ version: 1, dailyLimit: null }), d);
    expect(settings.save).toHaveBeenCalledWith('user-a', {}, 1, {
      table: 'Audit',
      entry: expect.objectContaining({
        summary: 'Daily crawl limit set back to the default (20)',
        detail: { from: 5, to: 'default' },
      }),
    });
  });

  it('T08c: saves a jobs-per-company limit; leaving it out keeps the current one', async () => {
    const { d, settings } = deps();
    settings.get.mockResolvedValue({ companyJobsLimit: 3, version: 1 } as CrawlSettings);
    await route(put({ version: 1, dailyLimit: null }), d);
    expect(settings.save).toHaveBeenLastCalledWith(
      'user-a',
      { companyJobsLimit: 3 },
      1,
      expect.anything(),
    );

    await route(put({ version: 1, dailyLimit: 5, companyJobsLimit: 4 }), d);
    expect(settings.save).toHaveBeenLastCalledWith(
      'user-a',
      { dailyLimit: 5, companyJobsLimit: 4 },
      1,
      {
        table: 'Audit',
        entry: expect.objectContaining({
          detail: { from: 'default', to: 5, companyJobsFrom: 3, companyJobsTo: 4 },
        }),
      },
    );

    await route(put({ version: 1, dailyLimit: null, companyJobsLimit: null }), d);
    expect(settings.save).toHaveBeenLastCalledWith('user-a', {}, 1, expect.anything());
  });

  it('T08c: shows the jobs-per-company limit that applies', async () => {
    const { d, settings } = deps();
    settings.get.mockResolvedValue({ companyJobsLimit: 4, version: 1 } as CrawlSettings);
    const res = await route(event('GET /me/crawl-settings'), d);
    expect(body(res)).toMatchObject({ companyJobsLimit: 4, customCompanyJobsLimit: 4 });
  });

  it('T08c: refuses a jobs-per-company limit above the admin maximum (422)', async () => {
    const { d, settings } = deps();
    const res = await route(put({ version: 0, dailyLimit: null, companyJobsLimit: 11 }), d);
    expect(res.statusCode).toBe(422);
    expect(body(res)).toMatchObject({
      code: 'limit-above-maximum',
      detail: 'The most you can choose is 10 jobs per company.',
    });
    expect(settings.save).not.toHaveBeenCalled();
  });

  it('refuses a limit above the admin maximum (422)', async () => {
    const { d, settings } = deps();
    const res = await route(put({ version: 0, dailyLimit: 51 }), d);
    expect(res.statusCode).toBe(422);
    expect(body(res)).toMatchObject({
      code: 'limit-above-maximum',
      detail: 'The most you can choose is 50 crawls a day.',
    });
    expect(settings.save).not.toHaveBeenCalled();
  });

  it.each([
    ['no version', { dailyLimit: 5 }],
    ['zero', { version: 0, dailyLimit: 0 }],
    ['a fraction', { version: 0, dailyLimit: 2.5 }],
    ['text', { version: 0, dailyLimit: 'ten' }],
    ['extra fields', { version: 0, dailyLimit: 5, maxAllowed: 1000 }],
    ['a company limit of zero', { version: 0, dailyLimit: 5, companyJobsLimit: 0 }],
    ['a fractional company limit', { version: 0, dailyLimit: 5, companyJobsLimit: 1.5 }],
  ])('rejects %s', async (_, payload) => {
    const { d } = deps();
    expect((await route(put(payload), d)).statusCode).toBe(400);
  });

  it('answers 409 when the settings changed elsewhere', async () => {
    const { d, settings } = deps();
    settings.save.mockRejectedValue(new VersionConflictError(3));
    expect((await route(put({ version: 1, dailyLimit: 5 }), d)).statusCode).toBe(409);
  });

  it('refuses changes while the account is being deleted (410)', async () => {
    const { d, settings } = deps();
    vi.mocked(d.isBeingDeleted).mockResolvedValue(true);
    expect((await route(put({ version: 0, dailyLimit: 5 }), d)).statusCode).toBe(410);
    expect(settings.save).not.toHaveBeenCalled();
  });
});

describe('crawls in progress at once (fix after T06d)', () => {
  const full = () => {
    throw new TooManyActiveCrawlsError();
  };

  it.each([
    ['the active-crawl limit', () => new TooManyActiveCrawlsError()],
    ['the daily limit', () => new DailyLimitError()],
  ])("returns the page's running crawl (200) when a duplicate surfaces as %s", async (_, error) => {
    // Seen on real AWS: DynamoDB reported only the limit's failed condition, not the page's.
    const running = crawl({ crawlId: C0, status: 'running' });
    const { d, repo } = deps({
      request: vi.fn(async () => {
        throw error();
      }),
      getSource: vi.fn(async () => ({ activeCrawlId: C0 }) as Source),
      getCrawl: vi.fn(async () => running),
    });
    const res = await route(post(URL_), d);
    expect(res.statusCode).toBe(200);
    expect(body(res)).toMatchObject({ crawlId: C0, status: 'running' });
    expect(repo.getActiveCrawlIds).not.toHaveBeenCalled();
  });

  it('passes the admin maximum to the request', async () => {
    const { d, repo } = deps();
    await route(post(URL_), d);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0].maxActive).toBe(3);
  });

  it('refuses with 429 and Retry-After when the slots are held by crawls still running', async () => {
    const running = (id: string) => crawl({ crawlId: id, status: 'running' });
    const { d, repo } = deps({
      request: vi.fn(async () => full()),
      getActiveCrawlIds: vi.fn(async () => ['A', 'B', 'C']),
      getCrawl: vi.fn(async (_u: string, id: string) => running(id)),
    });
    const res = await route(post(URL_), d);
    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBe('30');
    expect(body(res)).toMatchObject({
      code: 'too-many-active-crawls',
      detail: 'You have 3 crawls in progress, the most at one time. Try again when one finishes.',
    });
    expect(repo.releaseActive).toHaveBeenCalledWith('user-a', []);
    expect(repo.finish).not.toHaveBeenCalled();
    expect(repo.request).toHaveBeenCalledTimes(1);
  });

  it('frees slots held by finished, missing, or stale crawls, then accepts (a user is never stuck)', async () => {
    let calls = 0;
    const stale = crawl({
      crawlId: 'S',
      status: 'queued',
      createdAt: new Date(NOW - STALE_CRAWL_MS - 1).toISOString(),
    });
    const { d, repo } = deps({
      request: vi.fn(async (input: Parameters<CrawlsDeps['repo']['request']>[0]) => {
        calls += 1;
        if (calls === 1) full();
        return crawl({ crawlId: input.crawlId });
      }),
      getActiveCrawlIds: vi.fn(async () => ['DONE', 'GONE', 'S']),
      getCrawl: vi.fn(async (_u: string, id: string) => {
        if (id === 'DONE') return crawl({ crawlId: 'DONE', status: 'succeeded' });
        if (id === 'S') return stale;
        return undefined;
      }),
    });
    const res = await route(post(URL_), d);
    expect(res.statusCode).toBe(202);
    expect(repo.releaseActive).toHaveBeenCalledWith('user-a', ['DONE', 'GONE']);
    // The stale one is ended clearly (which frees its slot too).
    expect(repo.finish).toHaveBeenCalledWith(
      stale,
      { status: 'failed', error: { code: 'internal', message: expect.any(String) } },
      expect.objectContaining({ name: 'crawl.failed', actor: 'system' }),
    );
  });

  it('cleans up only once per submit, then refuses', async () => {
    const { d, repo } = deps({
      request: vi.fn(async () => full()),
      getActiveCrawlIds: vi.fn(async () => ['GONE']),
    });
    expect((await route(post(URL_), d)).statusCode).toBe(429);
    expect(repo.request).toHaveBeenCalledTimes(2);
    expect(repo.getActiveCrawlIds).toHaveBeenCalledTimes(1);
  });

  it('shows the maximum and how many are in progress', async () => {
    const { d } = deps({ getActiveCrawlIds: vi.fn(async () => ['A', 'B']) });
    const res = await route(event('GET /me/crawl-settings'), d);
    expect(body(res)).toMatchObject({ maxActive: 3, activeNow: 2 });
  });
});

describe('concurrent updates after retries', () => {
  it('become 409 "try again", never 500', () => {
    const res = concurrentUpdateProblem(new ConcurrentUpdateError('x'), 'req-1');
    expect(res?.statusCode).toBe(409);
    expect(JSON.parse(res?.body ?? '{}')).toMatchObject({ code: 'try-again', requestId: 'req-1' });
    expect(concurrentUpdateProblem(new Error('other'), 'req-1')).toBeUndefined();
  });
});

describe('GET /me/crawls and /me/crawls/{crawlId}', () => {
  it('reads only the caller’s own crawl (404 otherwise)', async () => {
    const { d, repo } = deps();
    const res = await route(
      event('GET /me/crawls/{crawlId}', { pathParameters: { crawlId: C1 } }, 'user-b'),
      d,
    );
    expect(res.statusCode).toBe(404);
    expect(repo.getCrawl).toHaveBeenCalledWith('user-b', C1);
  });

  it('validates the crawl ID', async () => {
    const { d } = deps();
    const res = await route(
      event('GET /me/crawls/{crawlId}', { pathParameters: { crawlId: '../x' } }),
      d,
    );
    expect(res.statusCode).toBe(400);
  });

  it('lists newest first, a page at a time', async () => {
    const { d, repo } = deps({ listCrawls: vi.fn(async () => ({ items: [crawl()], next: C1 })) });
    const res = await route(
      event('GET /me/crawls', { queryStringParameters: { limit: '5', cursor: C0 } }),
      d,
    );
    expect(res.statusCode).toBe(200);
    expect(body(res)).toMatchObject({ crawls: [{ crawlId: C1 }], nextCursor: C1 });
    expect(repo.listCrawls).toHaveBeenCalledWith('user-a', 5, C0);
  });

  it.each([{ limit: '0' }, { limit: '51' }, { limit: 'x' }, { cursor: 'nope' }, { other: '1' }])(
    'rejects paging %o',
    async (query) => {
      const { d } = deps();
      expect(
        (await route(event('GET /me/crawls', { queryStringParameters: query }), d)).statusCode,
      ).toBe(400);
    },
  );

  it('uses 20 per page by default, and still reads while the account is being deleted', async () => {
    const { d, repo } = deps();
    vi.mocked(d.isBeingDeleted).mockResolvedValue(true);
    expect((await route(event('GET /me/crawls'), d)).statusCode).toBe(200);
    expect(repo.listCrawls).toHaveBeenCalledWith('user-a', 20, undefined);
  });
});

describe('GET /me/audit', () => {
  const entry = {
    userId: 'user-a',
    auditId: C1,
    type: 'audit' as const,
    name: 'crawl.requested',
    entity: { type: 'crawl', id: C0 },
    actor: 'user' as const,
    summary: 'Crawl requested: jobs.example.com',
    ttl: 1,
    createdAt: '2026-09-28T12:00:00.000Z',
    updatedAt: '2026-09-28T12:00:00.000Z',
    schemaVersion: 1 as const,
  };

  it('lists the caller’s entries newest first, without internal fields', async () => {
    const list = vi.fn(async () => ({ items: [entry], next: C1 }));
    const res = await auditRoute(
      event('GET /me/audit', { queryStringParameters: { limit: '10' } }),
      { repo: { list } },
    );
    expect(list).toHaveBeenCalledWith('user-a', 10, undefined);
    expect(body(res)).toEqual({
      entries: [
        {
          auditId: C1,
          name: 'crawl.requested',
          entity: { type: 'crawl', id: C0 },
          actor: 'user',
          summary: 'Crawl requested: jobs.example.com',
          at: '2026-09-28T12:00:00.000Z',
        },
      ],
      nextCursor: C1,
    });
  });

  it('requires a caller and valid paging', async () => {
    const list = vi.fn(async () => ({ items: [] }));
    expect(
      (await auditRoute(event('GET /me/audit', {}, null), { repo: { list } })).statusCode,
    ).toBe(401);
    expect(
      (
        await auditRoute(event('GET /me/audit', { queryStringParameters: { cursor: 'x' } }), {
          repo: { list },
        })
      ).statusCode,
    ).toBe(400);
    expect(list).not.toHaveBeenCalled();
  });
});

describe('dev test site', () => {
  const visit = (page: string) =>
    testSite({
      pathParameters: { page },
      requestContext: { domainName: 'abc123.execute-api.us-east-1.amazonaws.com' },
    } as unknown as APIGatewayProxyEventV2);

  it('serves each fixed page in dev', async () => {
    process.env.STAGE = 'dev';
    expect((await visit('jobs')).statusCode).toBe(200);
    expect((await visit('redirect-metadata')).headers.location).toBe(
      'http://169.254.169.254/latest/meta-data/',
    );
    expect((await visit('login')).body).toContain('type="password"');
    expect((await visit('shell')).body).toContain('id="root"');
    expect((await visit('blocked')).statusCode).toBe(403);
    expect((await visit('unavailable')).statusCode).toBe(503);
    // T07b: the JSON-LD block is valid JSON with two postings, and cannot end the script early.
    const schemaOrg = (await visit('jobs-schema-org')).body as string;
    const block = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(schemaOrg)?.[1];
    const postings = JSON.parse(block ?? 'null');
    expect(postings.map((p: { title: string }) => p.title)).toEqual([
      'Backend Engineer',
      'Data Engineer',
    ]);
    expect(block).not.toContain('</');
    // #50: the list links to this site's own pages, and the second company has one posting.
    const list = JSON.parse((await visit('list-simplify')).body as string);
    expect(list).toHaveLength(6);
    expect(list[0].url).toBe(
      'https://abc123.execute-api.us-east-1.amazonaws.com/test-site/jobs-schema-org',
    );
    const second = (await visit('jobs-second')).body as string;
    expect(second).toContain('Platform Engineer');
    expect(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(second)?.[1]).not.toContain(
      '</',
    );
    expect(Object.keys(PAGES).sort()).toEqual([
      'blocked',
      'jobs',
      'jobs-schema-org',
      'jobs-second',
      'list-load',
      'list-simplify',
      'login',
      'redirect-metadata',
      'shell',
      'unavailable',
    ]);
  });

  it('answers 404 for anything else, including object built-ins', async () => {
    process.env.STAGE = 'dev';
    for (const page of ['nope', 'constructor', '__proto__', 'toString']) {
      expect((await visit(page)).statusCode).toBe(404);
    }
  });

  it('serves nothing outside dev', async () => {
    process.env.STAGE = 'prod';
    expect((await visit('jobs')).statusCode).toBe(404);
    delete process.env.STAGE;
  });
});

describe('list runs (#50)', () => {
  const LIST_URL = 'https://github.com/SimplifyJobs/New-Grad-Positions/tree/dev';
  const TEST_LIST = 'https://abc123.execute-api.us-east-1.amazonaws.com/test-site/list-simplify';

  it('queues a GitHub list as a list run: one source per repository, counted against the lists', async () => {
    const { d, repo } = deps();
    const res = await route(post(LIST_URL), d);
    expect(res.statusCode).toBe(202);
    const input = vi.mocked(repo.request).mock.calls[0]?.[0];
    expect(input).toMatchObject({
      url: LIST_URL,
      normalizedUrl: 'https://github.com/simplifyjobs/new-grad-positions',
      list: {
        source: { kind: 'github', owner: 'SimplifyJobs', repo: 'New-Grad-Positions' },
        perDay: 2,
      },
      maxActive: 3,
    });
    expect(input?.audit.summary).toBe(
      'List run requested: https://github.com/simplifyjobs/new-grad-positions',
    );
    await route(post('https://github.com/simplifyjobs/new-grad-positions'), d);
    expect(vi.mocked(repo.request).mock.calls[1]?.[0].sourceId).toBe(input?.sourceId);
  });

  it('crawls any other link as before', async () => {
    const { d, repo } = deps();
    await route(post(URL_), d);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0].list).toBeUndefined();
  });

  it("says when the day's lists are used, apart from its crawls", async () => {
    const { d } = deps({
      request: vi.fn(async () => {
        throw new DailyLimitError();
      }),
    });
    vi.mocked(d.usageToday).mockResolvedValue({ crawls: 2, lists: 2 });
    const res = await route(post(LIST_URL), d);
    expect(res.statusCode).toBe(429);
    expect(body(res)).toMatchObject({
      code: 'daily-list-limit-reached',
      detail: "You've used 2 of 2 list runs today. Resets at 00:00 UTC.",
    });

    // Lists left, but no crawls left today.
    vi.mocked(d.usageToday).mockResolvedValue({ crawls: 20, lists: 1 });
    expect(body(await route(post(LIST_URL), d))).toMatchObject({
      code: 'daily-limit-reached',
      detail: "You've used 20 of 20 crawls today. Resets at 00:00 UTC.",
    });
  });

  it('refuses lists, without counting anything, when the admin turned them off', async () => {
    const { d, repo } = deps();
    vi.mocked(d.limits).mockResolvedValue({
      ...DEFAULT_CRAWL_LIMITS,
      maxActive: 3,
      listsPerDay: 0,
    });
    const res = await route(post(LIST_URL), d);
    // Not 403: the web app reads that as a closed account.
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('lists-turned-off');
    expect(repo.request).not.toHaveBeenCalled();
    expect((await route(post(URL_), d)).statusCode).toBe(202);

    // A list run already in progress is still returned.
    vi.mocked(repo.getSource).mockResolvedValue({ activeCrawlId: C1 } as Source);
    vi.mocked(repo.getCrawl).mockResolvedValue(crawl({ kind: 'list', status: 'running' }));
    const again = await route(post(LIST_URL), d);
    expect(again.statusCode).toBe(200);
    expect(body(again)).toMatchObject({ crawlId: C1, kind: 'list' });
  });

  it("treats only this stack's own test site's lists as lists (dev stacks)", () => {
    const host = 'abc123.execute-api.us-east-1.amazonaws.com';
    const url = new URL(TEST_LIST);
    expect(listSourceOf(url, host)).toEqual({ kind: 'test', url: TEST_LIST });
    expect(listSourceOf(url, undefined)).toBeUndefined();
    expect(listSourceOf(new URL(`https://${host}/test-site/jobs`), host)).toBeUndefined();
    // Another API Gateway endpoint is not this stack's test site.
    const other = 'https://other99.execute-api.us-east-1.amazonaws.com/test-site/list-x';
    expect(listSourceOf(new URL(other), host)).toBeUndefined();
  });

  it('keeps a list run active while it moves on, and ends it once it stops moving', async () => {
    const old = new Date(NOW - STALE_LIST_MS - 1).toISOString();
    // Started long ago, last moved on 30 minutes ago: longer than a crawl may take, still moving.
    const chosen = { rows: 1, matched: 1, companiesMatched: 1, companies: [], skipped: 0 };
    const moving = crawl({
      kind: 'list',
      status: 'running',
      list: chosen,
      childIds: ['K1'],
      createdAt: old,
      updatedAt: new Date(NOW - 2 * STALE_CRAWL_MS).toISOString(),
    });
    const { d, repo } = deps({
      request: vi.fn(async () => {
        throw new ActiveCrawlError();
      }),
    });
    vi.mocked(repo.getSource).mockResolvedValue({ activeCrawlId: C1 } as Source);
    vi.mocked(repo.getCrawl).mockResolvedValue(moving);
    const res = await route(post(LIST_URL), d);
    expect(res.statusCode).toBe(200);
    expect(repo.finish).not.toHaveBeenCalled();

    vi.mocked(repo.getCrawl).mockResolvedValue({ ...moving, updatedAt: old });
    await route(post(LIST_URL), d);
    expect(repo.finish).toHaveBeenCalledWith(
      expect.objectContaining({ crawlId: C1 }),
      expect.objectContaining({ status: 'failed' }),
      expect.anything(),
    );
  });

  it('gives a list run with no company crawl yet the time of a crawl', async () => {
    const quiet = new Date(NOW - 2 * STALE_CRAWL_MS).toISOString();
    // Chosen, but no company crawl queued yet (the worker stopped in between): nothing moves it on.
    const reading = crawl({
      kind: 'list',
      status: 'running',
      list: { rows: 1, matched: 1, companiesMatched: 1, companies: [], skipped: 0 },
      queuedCount: 0,
      createdAt: quiet,
      updatedAt: quiet,
    });
    const { d, repo } = deps({
      request: vi.fn(async () => {
        throw new ActiveCrawlError();
      }),
    });
    vi.mocked(repo.getSource).mockResolvedValue({ activeCrawlId: C1 } as Source);
    vi.mocked(repo.getCrawl).mockResolvedValue(reading);
    await route(post(LIST_URL), d);
    expect(repo.finish).toHaveBeenCalledWith(
      expect.objectContaining({ crawlId: C1 }),
      expect.objectContaining({ status: 'failed' }),
      expect.anything(),
    );
  });

  it("shows a list run's progress, and a company crawl's list", () => {
    const view = crawlView(
      crawl({
        kind: 'list',
        status: 'running',
        listSource: { kind: 'github', owner: 'a', repo: 'b' },
        list: {
          rows: 100,
          matched: 30,
          companiesMatched: 12,
          companies: [
            { name: 'Acme', url: 'https://jobs.lever.co/acme', matches: 3 },
            { name: 'Beta', url: 'https://jobs.ashbyhq.com/beta', matches: 2 },
            { name: 'Gamma', url: 'https://jobs.ashbyhq.com/gamma', matches: 1 },
          ],
          skipped: 4,
          held: [{ name: 'Delta', url: 'https://delta.wd5.myworkdayjobs.com/Jobs' }],
        },
        queuedCount: 2,
        runningIds: new Set(['K2']),
        childIds: ['K1', 'K2'],
        childrenEnded: 1,
      }),
    );
    expect(view).toMatchObject({
      kind: 'list',
      list: {
        rows: 100,
        matched: 30,
        companiesMatched: 12,
        companies: [
          { name: 'Acme', url: 'https://jobs.lever.co/acme' },
          { name: 'Beta', url: 'https://jobs.ashbyhq.com/beta' },
          { name: 'Gamma', url: 'https://jobs.ashbyhq.com/gamma' },
        ],
        skipped: 4,
        busy: 0,
        waiting: 1,
        running: 1,
        ended: 1,
        crawlIds: ['K1', 'K2'],
      },
    });
    expect(JSON.stringify(view)).not.toContain('listSource');
    // PR B: when it last moved on, for the page's stall check.
    expect(view.updatedAt).toBe(new Date(NOW).toISOString());
    expect(crawlView(crawl({ parentCrawlId: 'L1' }))).toMatchObject({ parentCrawlId: 'L1' });
    expect(crawlView(crawl())).not.toHaveProperty('list');
  });

  it('gives the newest list run’s held companies, never one opted out or paused since (#580)', async () => {
    const at = (name: string) => ({ name, url: `https://${name}.wd5.myworkdayjobs.com/Jobs` });
    const list = (...names: string[]) => ({
      rows: 9,
      matched: 9,
      companiesMatched: 9,
      companies: [],
      skipped: names.length,
      held: names.map(at),
    });
    const items = [
      crawl({ crawlId: 'page' }),
      crawl({ kind: 'list', list: list('open', 'gone', 'paused', 'unread', 'new') }),
      crawl({ kind: 'list', list: list('older') }),
    ];
    const { d } = deps({ listCrawls: vi.fn(async () => ({ items })) });
    const status: Record<string, string> = { open: 'active', gone: 'opted_out', paused: 'paused' };
    const board = vi.fn(async (key: string) => {
      if (key.includes('unread')) throw new Error('down');
      const name = Object.keys(status).find((each) => key.includes(each));
      return name ? { status: status[name] } : undefined;
    });
    const answer = async () =>
      JSON.parse(
        (await route(event('GET /me/crawls', { queryStringParameters: { held: 'true' } }), d)).body,
      ).crawls.map((c: { list?: { held?: { name: string }[] } }) =>
        c.list?.held?.map((h) => h.name),
      );
    expect(await answer()).toEqual([
      undefined,
      ['open', 'gone', 'paused', 'unread', 'new'],
      undefined,
    ]);
    d.catalog = { board } as unknown as NonNullable<CrawlsDeps['catalog']>;
    expect(await answer()).toEqual([undefined, ['open', 'new'], undefined]);
    // A progress poll doesn't ask for them, and checks no board.
    board.mockClear();
    const { body } = await route(event('GET /me/crawls'), d);
    expect(body).not.toContain('held');
    expect(board).not.toHaveBeenCalled();
  });
});

describe('crawlView: AI scoring (T08d)', () => {
  it('shows the run, why it stopped, and the tokens used; never the candidate list', () => {
    const stats = { candidates: 3, scored: 2, reused: 0, unscored: 1, hidden: 1, overLimit: 0 };
    const view = crawlView(
      crawl({
        candidates: ['j1', 'j2', 'j3'],
        relevance: {
          status: 'failed',
          startedAt: '2026-10-01T06:00:00.000Z',
          finishedAt: '2026-10-01T06:00:09.000Z',
          calls: 1,
          sent: ['j1', 'j2'],
          reason: 'model_unavailable',
          stats,
        },
        llm: {
          keySource: 'platform',
          provider: 'bedrock',
          model: 'mistral.ministral-3-14b-instruct',
          calls: 1,
          inputTokens: 1200,
          outputTokens: 300,
        },
      }),
    );
    expect(view.relevance).toEqual({
      status: 'failed',
      error: {
        code: 'model_unavailable',
        message: 'The AI model was unavailable, so some jobs were not scored. Crawl again later.',
      },
      stats,
      finishedAt: '2026-10-01T06:00:09.000Z',
    });
    expect(view.llm).toMatchObject({ calls: 1, inputTokens: 1200, outputTokens: 300 });
    expect(view).not.toHaveProperty('candidates');
  });
});

describe('premium tier (#74)', () => {
  /** HTTP API passes `cognito:groups` as one string, `[a b]`. */
  function withGroups(e: APIGatewayProxyEventV2WithJWTAuthorizer, groups: string) {
    const claims = e.requestContext.authorizer.jwt.claims as Record<string, unknown>;
    claims['cognito:groups'] = groups;
    return e;
  }
  const premium = (e: APIGatewayProxyEventV2WithJWTAuthorizer) =>
    withGroups(e, '[integration-tests premium]');
  const submit = (url: string, aiSource?: string) =>
    event('POST /me/crawls', { body: JSON.stringify({ url, ...(aiSource ? { aiSource } : {}) }) });
  const LIST = 'https://github.com/SimplifyJobs/New-Grad-Positions';

  it('checks a premium crawl, list run, and AI run against the premium limits', async () => {
    const { d, repo } = deps();
    await route(premium(submit(LIST, 'platform')), d);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0]).toMatchObject({
      dailyLimit: DEFAULT_PREMIUM_LIMITS.dailyDefault,
      list: { perDay: DEFAULT_PREMIUM_LIMITS.listsPerDay },
      platformRuns: {
        perWeek: DEFAULT_PREMIUM_LIMITS.platformRunsPerWeek,
        perMonth: DEFAULT_PREMIUM_LIMITS.platformRunsPerMonth,
      },
    });
  });

  it('gives the free limits to a token without the group, or with other groups only', async () => {
    for (const e of [
      submit(LIST, 'platform'),
      withGroups(submit(LIST, 'platform'), '[integration-tests]'),
    ]) {
      const { d, repo } = deps();
      await route(e, d);
      expect(vi.mocked(repo.request).mock.calls[0]?.[0]).toMatchObject({
        dailyLimit: 20,
        list: { perDay: 2 },
        platformRuns: { perWeek: 1, perMonth: 4 },
      });
    }
  });

  it("shows a premium user's limits, and lets them choose up to the premium maximum", async () => {
    const { d, settings } = deps();
    // The admin's own premium values win over the built-in ones.
    vi.mocked(d.limits).mockResolvedValue({
      ...DEFAULT_CRAWL_LIMITS,
      premium: { ...DEFAULT_PREMIUM_LIMITS, dailyDefault: 60, dailyMax: 80 },
    });
    const view = body(await route(premium(event('GET /me/crawl-settings')), d));
    expect(view).toMatchObject({ dailyLimit: 60, defaultLimit: 60, maxAllowed: 80 });

    const put = (dailyLimit: number) =>
      event('PUT /me/crawl-settings', { body: JSON.stringify({ version: 0, dailyLimit }) });
    expect((await route(premium(put(70)), d)).statusCode).toBe(200);
    expect(settings.save).toHaveBeenCalledTimes(1);
    // The same choice is above a free user's maximum.
    const free = await route(put(70), d);
    expect(free.statusCode).toBe(422);
    expect(body(free).detail).toBe(
      `The most you can choose is ${DEFAULT_CRAWL_LIMITS.dailyMax} crawls a day.`,
    );
  });

  it("says the premium numbers when a premium user's AI runs are used up", async () => {
    const { d, repo } = deps();
    vi.mocked(repo.request).mockRejectedValue(new PlatformAllowanceError());
    const res = await route(premium(submit('https://jobs.example.com/', 'platform')), d);
    expect(res.statusCode).toBe(429);
    expect(body(res).detail).toContain(
      `(${DEFAULT_PREMIUM_LIMITS.platformRunsPerWeek} a week, ${DEFAULT_PREMIUM_LIMITS.platformRunsPerMonth} a month)`,
    );
  });
});

describe('startCrawl from an MCP client (#122)', () => {
  const caller = { userId: 'user-a', tier: 'free' as const };
  it('starts a search as the route does, with the person’s AI setting, the audit naming mcp', async () => {
    const { d, repo } = deps();
    vi.mocked(d.aiDefault).mockResolvedValue('openai');
    const res = await startCrawl(caller, { url: URL_ }, 'mcp', d, 'req-1');
    // Their default is taken as it is, as in the app (0009): a key that stopped working stops
    // the AI work later with a reason, never a silent switch to the free model.
    expect(d.aiKeyStatus).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(202);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0]).toMatchObject({
      userId: 'user-a',
      aiSource: 'openai',
      audit: { name: 'crawl.requested', detail: { sourceId: SOURCE, client: 'mcp' } },
    });
    // Their own key: no free run is counted.
    expect(vi.mocked(repo.request).mock.calls[0]?.[0].platformRuns).toBeUndefined();
  });

  it('takes a key the person names only if it works (its status), refusing one that doesn’t', async () => {
    const { d, repo } = deps();
    vi.mocked(d.aiKeyStatus).mockResolvedValue('invalid');
    const res = await startCrawl(caller, { url: URL_, aiSource: 'openai' }, 'mcp', d, 'req-1');
    expect(d.aiKeyStatus).toHaveBeenCalledWith('user-a', 'openai');
    expect(res.statusCode).toBe(422);
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('#237: an agent’s search hands its grant guard to the write, and names it in the audit', async () => {
    const { d, repo } = deps();
    const guard = { ConditionCheck: { TableName: 'Grants' } } as never;
    await startCrawl(caller, { url: URL_ }, 'mcp', d, 'req-1', {
      guard,
      platform: 'claude',
      grantId: 'G1',
    });
    expect(vi.mocked(repo.request).mock.calls[0]?.[0]).toMatchObject({
      grantGuard: guard,
      audit: { detail: { client: 'mcp', platform: 'claude', grantId: 'G1' } },
    });
  });

  it('applies the caller’s tier itself (it doesn’t come through route())', async () => {
    const { d, repo } = deps();
    await startCrawl({ ...caller, tier: 'premium' }, { url: URL_ }, 'mcp', d, 'req-1');
    expect(vi.mocked(repo.request).mock.calls[0]?.[0]).toMatchObject({
      dailyLimit: DEFAULT_PREMIUM_LIMITS.dailyDefault,
    });
  });

  it('is refused while the account is being deleted (410), writing nothing', async () => {
    const { d, repo } = deps();
    vi.mocked(d.isBeingDeleted).mockResolvedValue(true);
    expect((await startCrawl(caller, { url: URL_ }, 'mcp', d, 'req-1')).statusCode).toBe(410);
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('records the web app as the client for the route’s own crawls', async () => {
    const { d, repo } = deps();
    await route(post(URL_), d);
    expect(vi.mocked(repo.request).mock.calls[0]?.[0].audit.detail).toEqual({
      sourceId: SOURCE,
      client: 'web',
    });
  });
});

describe('POST /me/crawls: a pasted link checks the catalog first (#374)', () => {
  const NOW_ISO = new Date(NOW).toISOString();
  const JOB = 'https://boards.greenhouse.io/acme/jobs/4012345';
  const ON = catalogSwitches.parse({
    enabled: true,
    adapters: { greenhouse: { enabled: true } },
    answers: true,
    maxBoards: 10,
  });
  const board = (over: Partial<CatalogBoard> = {}): CatalogBoard =>
    ({
      boardKey: 'greenhouse:acme',
      status: 'ok',
      visit: { state: 'idle', seq: 4 },
      lastVisitAt: NOW_ISO,
      lastCompleteAt: NOW_ISO,
      ...over,
    }) as CatalogBoard;
  function withCatalog(found: CatalogBoard | undefined, over: Partial<CatalogDeps> = {}) {
    const all = deps();
    const catalog: CatalogDeps = {
      switches: vi.fn(async () => ON),
      board: vi.fn(async () => found),
      hasJob: vi.fn(async () => true),
      tripped: vi.fn(async () => false),
      requestVisit: vi.fn(async () => ({})),
      ...over,
    };
    all.d.catalog = catalog;
    return { ...all, catalog };
  }
  const sent = (repo: ReturnType<typeof deps>['repo']) =>
    vi.mocked(repo.request).mock.calls[0]?.[0];

  it('refuses a never-read site with no request, even with the catalog off or absent', async () => {
    const { d, repo } = deps();
    const res = await route(post('https://www.indeed.com/viewjob?jk=abc'), d);
    expect(repo.getSource).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(422);
    expect(body(res).code).toBe('never_read');
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('refuses Amazon’s job sites, bridged instead (#498), from the app and from find_jobs', async () => {
    for (const link of [
      'https://atoz.amazon/en-us/jobs/search?q=software%20engineer',
      'https://www.amazon.jobs/en/jobs/1234567/software-engineer',
      'https://amazon.jobs/en/search?base_query=nurse',
    ]) {
      // The app's Find jobs (POST /me/crawls).
      const web = deps();
      const res = await route(post(link), web.d);
      expect(res.statusCode).toBe(422);
      expect(body(res).code).toBe('never_read');
      expect(web.repo.getSource).not.toHaveBeenCalled();
      expect(web.repo.request).not.toHaveBeenCalled();
      // The assistants' find_jobs (the MCP server calls startCrawl with client `mcp`).
      const mcp = deps();
      const answered = await startCrawl(
        { userId: 'user-a', tier: 'free' },
        { url: link, aiSource: 'none' },
        'mcp',
        mcp.d,
        'req-1',
      );
      expect(answered.statusCode).toBe(422);
      expect(body(answered).code).toBe('never_read');
      expect(mcp.repo.request).not.toHaveBeenCalled();
    }
  });

  describe('a Workday link, held until its adapter is on (#498 part 2, #503)', () => {
    const WORKDAY = [
      'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite',
      'https://acme.wd1.myworkdayjobs.com/en-US/External/job/Remote/Engineer_R-1',
      'https://wd3.myworkdaysite.com/recruiting/acme/External',
    ];
    const WORKDAY_ON = catalogSwitches.parse({
      enabled: true,
      adapters: { workday: { enabled: true } },
    });
    /** Both ways in: the app's Find jobs, and the assistants' find_jobs (`startCrawl`, `mcp`). */
    const both = async (link: string, d: CrawlsDeps) => [
      await route(post(link), d),
      await startCrawl(
        { userId: 'user-a', tier: 'free' },
        { url: link, aiSource: 'none' },
        'mcp',
        d,
        'req-1',
      ),
    ];

    it('is refused as never read, with no request, while the adapter is off', async () => {
      const adapters = [{}, { greenhouse: { enabled: true } }, { workday: { enabled: false } }];
      for (const link of WORKDAY) {
        for (const switches of [
          CATALOG_OFF,
          ...adapters.map((a) => catalogSwitches.parse({ enabled: true, adapters: a })),
          // The adapter's switch on, but the catalog itself off: not on in the stage.
          catalogSwitches.parse({ enabled: false, adapters: { workday: { enabled: true } } }),
        ]) {
          const { d, repo, catalog } = withCatalog(undefined, {
            switches: vi.fn(async () => switches),
          });
          for (const res of await both(link, d)) {
            expect(res.statusCode, link).toBe(422);
            expect(body(res)).toMatchObject({
              code: 'never_read',
              detail: CRAWL_ERRORS.never_read,
            });
          }
          // Refused before anything else: no crawl, no running one looked up, no board read.
          expect(repo.request).not.toHaveBeenCalled();
          expect(repo.getSource).not.toHaveBeenCalled();
          expect(catalog.board).not.toHaveBeenCalled();
          expect(catalog.requestVisit).not.toHaveBeenCalled();
          expect(d.limits).not.toHaveBeenCalled();
        }
      }
    });

    it('is refused when the switches cannot be read, or the stack has none', async () => {
      const { d, repo } = withCatalog(undefined, {
        switches: vi.fn(async () => {
          throw new Error('SSM down');
        }),
      });
      for (const res of await both(WORKDAY[0] as string, d)) {
        expect(res.statusCode).toBe(422);
        expect(body(res).code).toBe('never_read');
      }
      expect(repo.request).not.toHaveBeenCalled();
      const none = deps();
      for (const res of await both(WORKDAY[2] as string, none.d)) {
        expect(res.statusCode).toBe(422);
      }
      expect(none.repo.request).not.toHaveBeenCalled();
    });

    it('is read again once the Workday adapter is on (no deploy)', async () => {
      for (const link of WORKDAY) {
        const { d, repo } = withCatalog(undefined, { switches: vi.fn(async () => WORKDAY_ON) });
        expect((await route(post(link), d)).statusCode, link).toBe(202);
        expect(repo.request).toHaveBeenCalledTimes(1);
        const mcp = withCatalog(undefined, { switches: vi.fn(async () => WORKDAY_ON) });
        const answered = await startCrawl(
          { userId: 'user-a', tier: 'free' },
          { url: link, aiSource: 'none' },
          'mcp',
          mcp.d,
          'req-1',
        );
        expect(answered.statusCode, link).toBe(202);
      }
    });

    it('leaves every other platform’s link as it was (the switches not read for it)', async () => {
      const switches = vi.fn(async () => CATALOG_OFF);
      const { d } = withCatalog(undefined, { switches });
      expect((await route(post('https://jobs.example.com/careers'), d)).statusCode).toBe(202);
      expect(switches).not.toHaveBeenCalled();
    });
  });

  it('answers a job the catalog holds from the catalog, as a counted crawl', async () => {
    const { d, repo, catalog } = withCatalog(board());
    expect((await route(post(JOB), d)).statusCode).toBe(202);
    expect(sent(repo)?.catalog).toEqual({
      boardKey: 'greenhouse:acme',
      jobId: hashId('ats:greenhouse:acme:4012345'),
    });
    expect(sent(repo)?.dailyLimit).toBe(20);
    expect(catalog.requestVisit).not.toHaveBeenCalled();
  });

  it("queues a new board's first visit after the crawl is counted, never before", async () => {
    // Never visited (#380: one visited in the last 12 hours waits, as a refresh does).
    const { lastVisitAt: _, ...fresh } = board({ status: 'new' });
    const { d, repo, catalog } = withCatalog(fresh);
    expect((await route(post(JOB), d)).statusCode).toBe(202);
    expect(sent(repo)?.catalog).toBeUndefined();
    expect(catalog.requestVisit).toHaveBeenCalledWith('greenhouse:acme', 'first', 4);
    const { d: limited, repo: r2, catalog: c2 } = withCatalog(fresh);
    vi.mocked(r2.request).mockRejectedValue(new DailyLimitError());
    expect((await route(post(JOB), limited)).statusCode).toBe(429);
    expect(c2.requestVisit).not.toHaveBeenCalled();
  });

  it('refuses an opted-out board (409 not_read) and reads nothing', async () => {
    const { d, repo } = withCatalog(board({ status: 'opted_out' }));
    const res = await route(post(JOB), d);
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('not_read');
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('leaves the crawl unchanged while the catalog is off, reading only the board', async () => {
    const { d, repo, catalog } = withCatalog(board(), {
      switches: vi.fn(async () => CATALOG_OFF),
    });
    expect((await route(post(JOB), d)).statusCode).toBe(202);
    expect(sent(repo)?.catalog).toBeUndefined();
    expect(catalog.hasJob).not.toHaveBeenCalled();
    expect(catalog.tripped).not.toHaveBeenCalled();
  });

  it('crawls a board it holds while answers are off, still queueing a stale one and refusing an opt-out (#374)', async () => {
    const quiet = vi.fn(async () => ({ ...ON, answers: false }));
    for (const status of ['ok', 'blocked'] as const) {
      const { d, repo } = withCatalog(board({ status }), { switches: quiet });
      expect((await route(post(JOB), d)).statusCode).toBe(202);
      expect(sent(repo)?.catalog).toBeUndefined();
    }
    const stale = board({ lastVisitAt: '2026-01-01T00:00:00.000Z' });
    const { d, catalog } = withCatalog(stale, { switches: quiet });
    expect((await route(post(JOB), d)).statusCode).toBe(202);
    expect(catalog.requestVisit).toHaveBeenCalledWith('greenhouse:acme', 'refresh', 4);
    const { d: out } = withCatalog(board({ status: 'opted_out' }), { switches: quiet });
    expect((await route(post(JOB), out)).statusCode).toBe(409);
  });

  it("keeps an employer's opt-out while the catalog is off", async () => {
    const { d, repo } = withCatalog(board({ status: 'opted_out' }), {
      switches: vi.fn(async () => CATALOG_OFF),
    });
    expect((await route(post(JOB), d)).statusCode).toBe(409);
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('answers 503 when the switches cannot be read, never crawling on a guess', async () => {
    const { d, repo } = withCatalog(board({ status: 'blocked' }), {
      switches: vi.fn(async () => {
        throw new Error('The catalog switches could not be read');
      }),
    });
    const res = await route(post(JOB), d);
    expect(res.statusCode).toBe(503);
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('answers the running crawl of the page when the catalog cannot be read', async () => {
    const { d, repo } = withCatalog(board(), {
      board: vi.fn(async () => {
        throw new Error('throttled');
      }),
    });
    vi.mocked(repo.getSource).mockResolvedValue({ activeCrawlId: C1 } as Source);
    vi.mocked(repo.getCrawl).mockResolvedValue(crawl({ status: 'running' }));
    const res = await route(post(JOB), d);
    expect(res.statusCode).toBe(200);
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('#392: crawls a Gem link as before its adapter, even on a held board with answers on, refusing only an opt-out or a pause', async () => {
    const GEM = 'https://jobs.gem.com/acme/am9icG9zdDoT1vWK_HLHh0uQeFulPEmT';
    const gemBoard = (status: CatalogBoard['status']) => board({ boardKey: 'gem:acme', status });
    // The catalog on, answers on, Gem's adapter on or off, the board held: never answered from
    // the catalog, never refused for its switch, no visit queued.
    for (const adapters of [{ gem: { enabled: true } }, {}]) {
      const switches = vi.fn(async () => catalogSwitches.parse({ ...ON, adapters }));
      for (const status of ['ok', 'failing', 'blocked', 'new', 'removed'] as const) {
        const { d, repo, catalog } = withCatalog(gemBoard(status), { switches });
        expect((await route(post(GEM), d)).statusCode).toBe(202);
        expect(sent(repo)?.catalog).toBeUndefined();
        expect(catalog.board).toHaveBeenCalledWith('gem:acme');
        // Only the board's row is read: the switches never decide for a Gem link.
        expect(switches).not.toHaveBeenCalled();
        expect(catalog.hasJob).not.toHaveBeenCalled();
        expect(catalog.requestVisit).not.toHaveBeenCalled();
      }
    }
    // An employer's opt-out, or the maintainer's pause, holds.
    for (const status of ['opted_out', 'paused'] as const) {
      const { d, repo } = withCatalog(gemBoard(status));
      const res = await route(post(GEM), d);
      expect(res.statusCode).toBe(409);
      expect(body(res).code).toBe('not_read');
      expect(repo.request).not.toHaveBeenCalled();
    }
    // A board the catalog does not hold: crawled.
    const { d, repo } = withCatalog(undefined);
    expect((await route(post(GEM), d)).statusCode).toBe(202);
    expect(sent(repo)?.catalog).toBeUndefined();
    // The board cannot be read: 503, never a read on a guess (it may be opted out).
    const { d: down, repo: r2 } = withCatalog(undefined, {
      board: vi.fn(async () => {
        throw new Error('throttled');
      }),
    });
    expect((await route(post(GEM), down)).statusCode).toBe(503);
    expect(r2.request).not.toHaveBeenCalled();
  });

  it('#462: refuses a link on the host of an opted-out or paused sitemap board, whatever the switches say', async () => {
    const PAGE = 'https://Careers.Acme.com/jobs/1234-engineer';
    const siteBoard = (status: CatalogBoard['status']) =>
      board({ boardKey: 'sitemap:careers.acme.com', adapter: 'sitemap', status });
    for (const status of ['opted_out', 'paused'] as const) {
      for (const switches of [ON, CATALOG_OFF]) {
        const { d, repo, catalog } = withCatalog(siteBoard(status), {
          switches: vi.fn(async () => switches),
        });
        const res = await route(post(PAGE), d);
        expect(res.statusCode).toBe(409);
        expect(body(res).code).toBe('not_read');
        expect(repo.request).not.toHaveBeenCalled();
        // One read, of the board's row only.
        expect(catalog.board).toHaveBeenCalledTimes(1);
        expect(catalog.board).toHaveBeenCalledWith('sitemap:careers.acme.com');
        expect(catalog.switches).not.toHaveBeenCalled();
      }
    }
    // Any other status, or no row: today's crawl, never an answer from the catalog or a visit.
    for (const found of [siteBoard('ok'), siteBoard('blocked'), siteBoard('removed'), undefined]) {
      const { d, repo, catalog } = withCatalog(found);
      expect((await route(post(PAGE), d)).statusCode).toBe(202);
      expect(sent(repo)?.catalog).toBeUndefined();
      expect(catalog.requestVisit).not.toHaveBeenCalled();
    }
    // The row cannot be read: the paste goes on (202). The crawl worker asks the same row before
    // any request to the host, and fails closed there (retried, never a read on a guess).
    const { d: down, repo: r2 } = withCatalog(undefined, {
      board: vi.fn(async () => {
        throw new Error('throttled');
      }),
    });
    expect((await route(post(PAGE), down)).statusCode).toBe(202);
    expect(sent(r2)?.catalog).toBeUndefined();
    // A Gem link whose row cannot be read is still 503 (its own test above), and so is a board an
    // adapter names.
    const { d: gemDown } = withCatalog(undefined, {
      board: vi.fn(async () => {
        throw new Error('throttled');
      }),
    });
    expect((await route(post(JOB), gemDown)).statusCode).toBe(503);
    // A host no sitemap board can have (over 128 characters): no read at all.
    const long = `https://${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(10)}.com/jobs`;
    const { d: ip, catalog: c3 } = withCatalog(siteBoard('opted_out'));
    expect((await route(post(long), ip)).statusCode).toBe(202);
    expect(c3.board).not.toHaveBeenCalled();
  });

  it('asks no visit where the catalog may only be read (the MCP server)', async () => {
    const { d, catalog } = withCatalog(board({ status: 'new' }));
    const spy = catalog.requestVisit;
    delete catalog.requestVisit;
    expect((await route(post(JOB), d)).statusCode).toBe(202);
    expect(spy).not.toHaveBeenCalled();
  });

  it('answers 503 when the catalog cannot be read, rather than reading the site', async () => {
    const { d, repo } = withCatalog(board(), {
      board: vi.fn(async () => {
        throw new Error('throttled');
      }),
    });
    const res = await route(post(JOB), d);
    expect(res.statusCode).toBe(503);
    expect(repo.request).not.toHaveBeenCalled();
  });

  it('answers a blocked board from what the catalog last read, and refuses an unseen job', async () => {
    const readAt = new Date(NOW - 3 * 86_400_000).toISOString();
    const { d, repo } = withCatalog(board({ status: 'blocked', lastCompleteAt: readAt }));
    const held = await route(post(JOB), d);
    expect(held.statusCode).toBe(202);
    expect(repo.request).toHaveBeenCalledWith(
      expect.objectContaining({
        catalog: expect.objectContaining({ boardKey: 'greenhouse:acme', held: true, readAt }),
      }),
    );
    const { d: d2, repo: r2 } = withCatalog(board({ status: 'failing' }), {
      hasJob: vi.fn(async () => false),
    });
    const res = await route(post(JOB), d2);
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('not_seen');
    expect(r2.request).not.toHaveBeenCalled();
  });

  it("never asks a visit for the dev test route's boards", async () => {
    const { d, catalog } = withCatalog(board({ boardKey: 'greenhouse:jd-test-1', status: 'new' }));
    const res = await route(post('https://boards.greenhouse.io/jd-test-1'), d);
    expect(res.statusCode).toBe(202);
    expect(catalog.requestVisit).not.toHaveBeenCalled();
  });

  it('a failed visit request never fails the paste', async () => {
    const stale = new Date(NOW - 13 * 3_600_000).toISOString();
    const { d, catalog } = withCatalog(board({ lastVisitAt: stale }), {
      requestVisit: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    expect((await route(post(JOB), d)).statusCode).toBe(202);
    expect(catalog.requestVisit).toHaveBeenCalledWith('greenhouse:acme', 'refresh', 4);
  });
});
