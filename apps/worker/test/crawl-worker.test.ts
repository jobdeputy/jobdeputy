import { readFileSync } from 'node:fs';
import { boardResult, contentHash, type ExtractedJob } from '@jobdeputy/catalog';
import { FILTER_VERSION } from '@jobdeputy/catalog/filter';
import type {
  CatalogBoard,
  CatalogJob,
  Crawl,
  CrawlError,
  CrawlExtraction,
  CrawlResult,
  CrawlStats,
  FinishOutcome,
  JobPosting,
  SaveStats,
  ShownJobs,
  SourceUpdate,
} from '@jobdeputy/db';
import { ShownConflictError } from '@jobdeputy/db';
import { CATALOG_OFF, type CatalogSwitches, CRAWL_ERRORS, crawlKeys } from '@jobdeputy/shared';
import type { SQSRecord } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import {
  type CrawlWorkerDeps,
  crawlErrorFrom,
  ListHandOffError,
  listed,
  MAX_LISTED_JOB_IDS,
  MAX_RECEIVES,
  processRecord,
  RETRY_BACKOFF_SECONDS,
  RetryLaterError,
  refusedHost,
  withTextSponsorship,
} from '../src/crawl-worker.js';
import { FetchError, type FetchedPage, RefusedHostError } from '../src/fetch/fetcher.js';
import type { CrawlCatalogDeps } from '../src/jobs/catalog-answer.js';
import type { FetchFn } from '../src/jobs/crawl-jobs.js';
import { CRAWL_LIMITS } from '../src/jobs/crawl-jobs.js';
import { type FitInputs, SHOWN_ATTEMPTS } from '../src/relevance/fit.js';

const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CRAWL = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const URL_ = 'https://jobs.example.com/careers';
const NOW = new Date('2026-09-29T12:00:00Z');
/** T08c: hidden jobs expire 7 days after NOW (epoch seconds). */
const EXPIRES_AT = NOW.getTime() / 1000 + 7 * 86_400;

function record(receiveCount = 1, body: unknown = { userId: USER, crawlId: CRAWL }): SQSRecord {
  return {
    messageId: 'm1',
    receiptHandle: 'r1',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    attributes: { ApproximateReceiveCount: String(receiveCount) },
    eventSourceARN: 'arn:aws:sqs:us-east-1:000000000000:q',
  } as unknown as SQSRecord;
}

function page(over: Partial<FetchedPage> = {}): FetchedPage {
  return {
    url: URL_,
    status: 200,
    contentType: 'text/html',
    charset: 'utf-8',
    body: new TextEncoder().encode(
      '<html><body><h1>Jobs</h1><ul><li>Engineer, Pune</li></ul></body></html>',
    ),
    redirects: [],
    ...over,
  };
}

/** No roles: every job is a candidate (T08c); the filter itself is tested on its own. */
const NO_ROLES: FitInputs = {
  profile: { roles: [], skills: [] },
  companyLimit: 10,
  expiryDays: 7,
  relevanceMaxJobs: 50,
  relevanceMinScore: 30,
};

/** An in-memory crawl with the same transition rules as the DynamoDB repository. */
function setup(fetchImpl: FetchFn = async () => page(), fitInputs: FitInputs = NO_ROLES) {
  const state: {
    status: Crawl['status'];
    attempts: number;
    result?: CrawlResult;
    stats?: CrawlStats;
    extraction?: CrawlExtraction;
    source?: SourceUpdate;
    error?: CrawlError;
    lastError?: CrawlError;
    audit: string[];
    auditDetail?: unknown;
  } = { status: 'queued', attempts: 0, audit: [] };
  const crawl = (): Crawl =>
    ({ userId: USER, crawlId: CRAWL, sourceId: 'S1', url: URL_, ...state }) as unknown as Crawl;
  const fetch = vi.fn(fetchImpl);
  const shown = new Map<string, ShownJobs>();
  const deps = {
    repo: {
      start: vi.fn(async () => {
        if (state.status !== 'queued' && state.status !== 'running') return undefined;
        state.status = 'running';
        state.attempts += 1;
        return crawl();
      }),
      recordRetry: vi.fn(async (_u: string, _c: string, error: CrawlError) => {
        state.lastError = error;
      }),
      finish: vi.fn(async (_c: unknown, outcome: FinishOutcome, audit: { name: string }) => {
        if (state.status !== 'queued' && state.status !== 'running') return false;
        state.status = outcome.status;
        if (outcome.status === 'succeeded') {
          if (outcome.result) state.result = outcome.result;
          if (outcome.stats) state.stats = outcome.stats;
          if (outcome.extraction) state.extraction = outcome.extraction;
          if (outcome.source) state.source = outcome.source;
        } else state.error = outcome.error;
        delete state.lastError;
        state.audit.push(audit.name);
        state.auditDetail = (audit as { detail?: unknown }).detail;
        return true;
      }),
      getCrawl: vi.fn(async (): Promise<Crawl | undefined> => crawl()),
    },
    runList: vi.fn(async () => undefined),
    advanceList: vi.fn(async () => undefined),
    touchList: vi.fn(async () => undefined),
    isBeingDeleted: vi.fn(async () => false),
    newFetcher: vi.fn((): FetchFn => fetch),
    storePage: vi.fn(async () => undefined),
    saveJobs: vi.fn(
      async (_u: string, jobs: JobPosting[]): Promise<SaveStats> => ({
        found: jobs.length,
        created: jobs.length,
        updated: 0,
        madeHere: jobs.length,
      }),
    ),
    now: () => NOW,
    putAsideAmong: vi.fn(async (): Promise<Set<string>> => new Set()),
    sightings: vi.fn(
      async (_u: string, _ids: string[]) =>
        new Map<string, { readAt: string; closedAt?: string }>(),
    ),
    listedJobIds: vi.fn(async (): Promise<string[]> => []),
    closeJobs: vi.fn(async (_u: string, _s: string, ids: string[], _e: number) =>
      ids.map((jobId) => ({ jobId, companyKey: 'site:example.com' })),
    ),
    withDescription: vi.fn(async (_u: string, _ids: string[]) => new Set<string>()),
    closeGone: vi.fn(async (_u: string, ids: string[], _e: number) =>
      ids.map((jobId) => ({ jobId, companyKey: 'greenhouse:acme' })),
    ),
    fitInputs: vi.fn(async (): Promise<FitInputs> => fitInputs),
    shown: {
      get: vi.fn(async (_u: string, key: string) => shown.get(key) ?? { shown: {}, version: 0 }),
      put: vi.fn(async (_u: string, key: string, list: ShownJobs['shown'], version: number) => {
        shown.set(key, { shown: list, version: version + 1 });
      }),
      release: vi.fn(async () => undefined),
    },
    markOverLimit: vi.fn(async () => undefined),
    sleep: vi.fn(async () => undefined),
    delayRetry: vi.fn(async () => undefined),
    newId: () => '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E',
    // A crawl's time left, room for descriptions: each request counts as REQUEST_MS (#384).
    remainingMs: () => 90_000,
  } satisfies CrawlWorkerDeps;
  return { state, deps, fetch };
}

describe('crawl worker: success', () => {
  it('fetches the page, stores it under the crawl, and records success with an audit entry', async () => {
    const { state, deps, fetch } = setup();
    expect(await processRecord(record(), deps)).toBe('succeeded');
    const key = crawlKeys(USER, CRAWL).page;
    expect(fetch).toHaveBeenCalledWith(URL_, {});
    expect(deps.storePage).toHaveBeenCalledWith(key, expect.objectContaining({ status: 200 }));
    expect(state).toMatchObject({
      status: 'succeeded',
      attempts: 1,
      result: { finalUrl: URL_, httpStatus: 200, contentType: 'text/html', s3Key: key },
      audit: ['crawl.succeeded'],
    });
    expect(state.result?.bytes).toBeGreaterThan(0);
  });

  it('stores JSON data feeds as they are', async () => {
    const { state, deps } = setup(async () =>
      page({ contentType: 'application/json', body: new TextEncoder().encode('{}') }),
    );
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(state.result?.contentType).toBe('application/json');
  });

  it('does nothing for a duplicate delivery of a finished crawl', async () => {
    const { state, deps, fetch } = setup();
    await processRecord(record(), deps);
    expect(await processRecord(record(), deps)).toBe('skipped');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(state.audit).toEqual(['crawl.succeeded']);
  });

  it('writes nothing for an account being deleted', async () => {
    const { state, deps } = setup();
    deps.isBeingDeleted.mockResolvedValue(true);
    expect(await processRecord(record(), deps)).toBe('skipped');
    expect(deps.repo.start).not.toHaveBeenCalled();
    expect(deps.storePage).not.toHaveBeenCalled();
    expect(state.status).toBe('queued');
  });
});

describe('crawl worker: failures that end the crawl at once', () => {
  it.each([
    ['blocked_address'],
    ['blocked_by_robots'],
    ['login_required'],
    ['blocked'],
    ['not_found'],
    ['unsupported_content'],
    ['too_large'],
    ['tls_error'],
    ['too_many_redirects'],
    ['unsafe_redirect'],
  ] as const)('%s: failed with the reason, audited, not retried', async (code) => {
    const { state, deps } = setup(async () => {
      throw new FetchError(code, false);
    });
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(state).toMatchObject({
      status: 'failed',
      error: { code, message: CRAWL_ERRORS[code] },
      audit: ['crawl.failed'],
    });
    expect(deps.delayRetry).not.toHaveBeenCalled();
    expect(deps.storePage).not.toHaveBeenCalled();
  });

  it('fails a JavaScript shell as needs_browser without storing it', async () => {
    const shell =
      '<html><head><script src="/a.js"></script></head><body><div id="root"></div></body></html>';
    const { state, deps } = setup(async () => page({ body: new TextEncoder().encode(shell) }));
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(state.error?.code).toBe('needs_browser');
    expect(deps.storePage).not.toHaveBeenCalled();
  });

  it('keeps a safe technical detail in the message', () => {
    expect(crawlErrorFrom(new FetchError('http_error', true, 'HTTP 502'))).toEqual({
      code: 'http_error',
      message: `${CRAWL_ERRORS.http_error} (HTTP 502)`,
    });
    // #374: LinkedIn stays login_required (the fetcher's own check), other never-read hosts refused.
    expect(refusedHost('www.linkedin.com')).toBe(false);
    expect(refusedHost('lnkd.in')).toBe(false);
    expect(refusedHost('www.indeed.com')).toBe(true);
    expect(refusedHost('careers.acme.com')).toBe(false);
    // #374: a hop to a never-read site says so.
    expect(crawlErrorFrom(new RefusedHostError('www.indeed.com'))).toEqual({
      code: 'never_read',
      message: CRAWL_ERRORS.never_read,
    });
    expect(crawlErrorFrom(new FetchError('blocked', false))).toEqual({
      code: 'blocked',
      message: CRAWL_ERRORS.blocked,
    });
  });
});

describe('crawl worker: retries', () => {
  const flaky = () => {
    throw new FetchError('timeout', true);
  };

  it('retries a temporary failure after 30 s, then 120 s, noting the error meanwhile', async () => {
    const { state, deps } = setup(async () => flaky());
    await expect(processRecord(record(1), deps)).rejects.toBeInstanceOf(RetryLaterError);
    expect(deps.delayRetry).toHaveBeenLastCalledWith(expect.anything(), RETRY_BACKOFF_SECONDS[0]);
    expect(state).toMatchObject({ status: 'running', lastError: { code: 'timeout' } });

    await expect(processRecord(record(2), deps)).rejects.toBeInstanceOf(RetryLaterError);
    expect(deps.delayRetry).toHaveBeenLastCalledWith(expect.anything(), RETRY_BACKOFF_SECONDS[1]);
    expect(state.attempts).toBe(2);
  });

  it('ends as failed on the last attempt, without dead-lettering (an expected outcome)', async () => {
    const { state, deps } = setup(async () => flaky());
    for (let attempt = 1; attempt < MAX_RECEIVES; attempt += 1) {
      await expect(processRecord(record(attempt), deps)).rejects.toBeInstanceOf(RetryLaterError);
    }
    expect(await processRecord(record(MAX_RECEIVES), deps)).toBe('failed');
    expect(state).toMatchObject({
      status: 'failed',
      attempts: 3,
      error: { code: 'timeout' },
      audit: ['crawl.failed'],
    });
    expect(state.lastError).toBeUndefined();
  });

  it('succeeds on a later attempt', async () => {
    let calls = 0;
    const { state, deps } = setup(async () => {
      calls += 1;
      if (calls === 1) flaky();
      return page();
    });
    await expect(processRecord(record(1), deps)).rejects.toBeInstanceOf(RetryLaterError);
    expect(await processRecord(record(2), deps)).toBe('succeeded');
    expect(state).toMatchObject({ status: 'succeeded', attempts: 2, audit: ['crawl.succeeded'] });
  });

  it('waits for a longer Retry-After', async () => {
    const { deps } = setup(async () => {
      throw new FetchError('http_error', true, 'HTTP 503', 90);
    });
    await expect(processRecord(record(1), deps)).rejects.toBeInstanceOf(RetryLaterError);
    expect(deps.delayRetry).toHaveBeenLastCalledWith(expect.anything(), 90);
  });

  it('still retries if changing the delay fails', async () => {
    const { deps } = setup(async () => flaky());
    deps.delayRetry.mockRejectedValue(new Error('SQS down'));
    await expect(processRecord(record(1), deps)).rejects.toBeInstanceOf(RetryLaterError);
  });
});

describe('crawl worker: our own failures', () => {
  it('retries when storing fails, then ends as internal and dead-letters on the last attempt', async () => {
    const { state, deps } = setup();
    deps.storePage.mockRejectedValue(new Error('S3 unavailable'));
    await expect(processRecord(record(1), deps)).rejects.toThrow('S3 unavailable');
    expect(deps.delayRetry).toHaveBeenLastCalledWith(expect.anything(), RETRY_BACKOFF_SECONDS[0]);
    expect(state.status).toBe('running');

    await expect(processRecord(record(MAX_RECEIVES), deps)).rejects.toThrow('S3 unavailable');
    expect(state).toMatchObject({
      status: 'failed',
      error: { code: 'internal', message: CRAWL_ERRORS.internal },
    });
    // Visible at once, so SQS moves it to the dead-letter queue now and the alarm fires.
    expect(deps.delayRetry).toHaveBeenLastCalledWith(expect.anything(), 0);
  });

  it('stops before the Lambda time limit and treats it as our failure', async () => {
    const { deps } = setup(() => new Promise<FetchedPage>(() => undefined));
    deps.remainingMs = () => 5_050;
    await expect(processRecord(record(1), deps)).rejects.toThrow('time limit');
  });

  it('sends malformed messages to the dead-letter queue', async () => {
    const { deps } = setup();
    await expect(processRecord(record(1, 'not json'), deps)).rejects.toThrow('Malformed');
    await expect(processRecord(record(1, { userId: 'x', crawlId: CRAWL }), deps)).rejects.toThrow(
      'Malformed',
    );
    expect(deps.repo.start).not.toHaveBeenCalled();
  });
});

describe('crawl worker: jobs (T07b)', () => {
  const schemaOrgPage = () =>
    page({
      body: new TextEncoder().encode(
        '<html><head><script type="application/ld+json">[{"@type":"JobPosting","title":"Engineer","url":"/jobs/1"},{"@type":"JobPosting","title":"Designer","url":"/jobs/2"}]</script></head><body>Careers</body></html>',
      ),
    });

  it('saves the jobs read, and records the counts on the crawl, the source, and the audit entry', async () => {
    const { state, deps } = setup(async () => schemaOrgPage());
    deps.saveJobs.mockResolvedValueOnce({ found: 2, created: 1, updated: 1 });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(deps.saveJobs).toHaveBeenCalledWith(
      USER,
      [
        expect.objectContaining({
          title: 'Engineer',
          jobUrl: 'https://jobs.example.com/jobs/1',
          // No roles (T08c): kept, and within the company's limit.
          fit: {
            filter: expect.objectContaining({ state: 'candidate', reasons: ['no_target_roles'] }),
            limitState: 'counted',
          },
        }),
        expect.objectContaining({ title: 'Designer' }),
      ],
      { sourceId: 'S1', crawlId: CRAWL, expiresAt: EXPIRES_AT },
    );
    expect(state).toMatchObject({
      status: 'succeeded',
      stats: {
        jobsFound: 2,
        jobsNew: 1,
        jobsUpdated: 1,
        jobsClosed: 0,
        jobsRelevant: 2,
        jobsOverLimit: 0,
        pagesFetched: 1,
      },
      extraction: { outcome: 'read', method: 'schema_org', skipped: 0 },
      source: { kind: 'unknown', lastFound: 2 },
      audit: ['crawl.succeeded'],
      auditDetail: expect.objectContaining({ jobsFound: 2, jobsNew: 1 }),
    });
  });

  it('a page with nothing readable still succeeds, with 0 jobs and the note', async () => {
    const { state, deps } = setup();
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(deps.saveJobs).toHaveBeenCalledWith(USER, [], expect.anything());
    expect(state).toMatchObject({
      stats: { jobsFound: 0, jobsNew: 0, jobsUpdated: 0, jobsClosed: 0, pagesFetched: 1 },
      extraction: { outcome: 'no_readable_jobs', skipped: 0 },
    });
    // Nothing was read: what the page listed before is kept, and nothing is closed.
    expect(deps.listedJobIds).not.toHaveBeenCalled();
    expect(deps.closeJobs).not.toHaveBeenCalled();
    expect(state.source).not.toHaveProperty('listedJobIds');
  });

  it('a job board records its kind on the source', async () => {
    const api = 'https://api.lever.co/v0/postings/acme?mode=json&limit=50&skip=0';
    const { state, deps, fetch } = setup(async () =>
      page({ url: api, contentType: 'application/json', body: new TextEncoder().encode('[]') }),
    );
    const crawlOf = deps.repo.start.getMockImplementation();
    deps.repo.start.mockImplementation(async (...args) => {
      const crawl = await crawlOf?.(...args);
      return crawl && { ...crawl, url: 'https://jobs.lever.co/acme' };
    });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(fetch).toHaveBeenCalledWith(api, {});
    // A complete read of an empty board: it lists nothing now.
    expect(state.source).toEqual({
      kind: 'ats_board',
      ats: 'lever',
      lastFound: 0,
      listedJobIds: [],
    });
    expect(state.extraction).toMatchObject({ method: 'ats_feed', board: 'lever:acme' });
  });

  it('a failed save is our failure: retried, and saving again is safe', async () => {
    const { state, deps } = setup(async () => schemaOrgPage());
    deps.saveJobs.mockRejectedValueOnce(new Error('DynamoDB is down'));
    await expect(processRecord(record(1), deps)).rejects.toBeInstanceOf(RetryLaterError);
    expect(state.status).toBe('running');
    expect(await processRecord(record(2), deps)).toBe('succeeded');
    // The same jobs again: the repository updates the same items (idempotent).
    expect(deps.saveJobs).toHaveBeenCalledTimes(2);
    expect(deps.saveJobs.mock.calls[0]?.[1]).toEqual(deps.saveJobs.mock.calls[1]?.[1]);
  });
});

describe('crawl worker: relevance and the company limit (T08c)', () => {
  const twoJobs = () =>
    page({
      body: new TextEncoder().encode(
        '<html><head><script type="application/ld+json">[{"@type":"JobPosting","title":"Senior Engineer","url":"/jobs/1","datePosted":"2026-09-20"},{"@type":"JobPosting","title":"Designer","url":"/jobs/2","datePosted":"2026-09-21"},{"@type":"JobPosting","title":"Engineer","url":"/jobs/3","datePosted":"2026-09-22"}]</script></head><body>Careers</body></html>',
      ),
    });
  const role = {
    roleId: 'R1',
    title: 'Engineer',
    altTitles: [],
    seniority: [],
    exclude: [],
    priority: 50,
  };
  const saved = (deps: ReturnType<typeof setup>['deps']) =>
    Object.fromEntries((deps.saveJobs.mock.calls[0]?.[1] ?? []).map((j) => [j.title, j.fit]));

  it('marks each job kept or dropped, with why, and counts them', async () => {
    const inputs = {
      profile: { roles: [role], skills: [] },
      companyLimit: 10,
      expiryDays: 7,
      relevanceMaxJobs: 50,
      relevanceMinScore: 30,
    };
    const { state, deps } = setup(async () => twoJobs(), inputs);
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(saved(deps)).toEqual({
      'Senior Engineer': {
        filter: {
          state: 'candidate',
          roleIds: ['R1'],
          reasons: ['title_match'],
          priority: 50,
          version: FILTER_VERSION,
        },
        limitState: 'counted',
      },
      Designer: {
        filter: {
          state: 'not_relevant',
          roleIds: [],
          reasons: ['title_no_match'],
          priority: 50,
          version: FILTER_VERSION,
        },
      },
      Engineer: expect.objectContaining({ limitState: 'counted' }),
    });
    expect(state.stats).toMatchObject({ jobsFound: 3, jobsRelevant: 2, jobsOverLimit: 0 });
    expect(state.auditDetail).toMatchObject({ jobsRelevant: 2, jobsOverLimit: 0 });
  });

  it('shows at most the limit per company, newest first, and hides the rest', async () => {
    const inputs = {
      profile: { roles: [role], skills: [] },
      companyLimit: 1,
      expiryDays: 7,
      relevanceMaxJobs: 50,
      relevanceMinScore: 30,
    };
    const { state, deps } = setup(async () => twoJobs(), inputs);
    expect(await processRecord(record(), deps)).toBe('succeeded');
    const fit = saved(deps);
    expect(fit.Engineer?.limitState).toBe('counted');
    expect(fit['Senior Engineer']?.limitState).toBe('over_limit');
    expect(fit.Designer).not.toHaveProperty('limitState');
    expect(state.stats).toMatchObject({ jobsRelevant: 2, jobsOverLimit: 1 });
    // The company's list now holds the one shown job.
    const [, company, list, version] = deps.shown.put.mock.calls[0] ?? [];
    expect(company).toBe('site:jobs.example.com');
    expect(Object.values(list ?? {})).toEqual([{ p: 50, t: '2026-09-22T00:00:00.000Z' }]);
    expect(version).toBe(0);
  });

  it('T08d: hands the LLM the candidates, shown ones first, up to the admin cap (AI crawls only)', async () => {
    const inputs = {
      profile: { roles: [role], skills: [] },
      companyLimit: 1,
      expiryDays: 7,
      relevanceMaxJobs: 2,
      relevanceMinScore: 30,
    };
    const candidatesOf = async (aiSource: string | undefined, max = 2) => {
      const { deps } = setup(async () => twoJobs(), { ...inputs, relevanceMaxJobs: max });
      const start = deps.repo.start.getMockImplementation();
      deps.repo.start.mockImplementation(async (...args) => {
        const crawl = await start?.(...args);
        return crawl && aiSource ? ({ ...crawl, aiSource } as Crawl) : crawl;
      });
      await processRecord(record(), deps);
      const outcome = deps.repo.finish.mock.calls[0]?.[1];
      const titles = new Map(
        (deps.saveJobs.mock.calls[0]?.[1] ?? []).map((j) => [j.jobId, j.title]),
      );
      return outcome?.status === 'succeeded'
        ? outcome.candidates?.map((id) => titles.get(id))
        : 'failed';
    };
    // Engineer is shown (newest), Senior Engineer is over the limit; Designer was dropped.
    expect(await candidatesOf('platform')).toEqual(['Engineer', 'Senior Engineer']);
    expect(await candidatesOf('openai', 1)).toEqual(['Engineer']);
    expect(await candidatesOf('none')).toBeUndefined();
    expect(await candidatesOf(undefined)).toBeUndefined();
  });

  it("#50: a list's company crawl keeps its share for the list's AI run, and moves the list on", async () => {
    const inputs = {
      profile: { roles: [role], skills: [] },
      companyLimit: 1,
      expiryDays: 7,
      relevanceMaxJobs: 50,
      relevanceMinScore: 30,
    };
    const { deps } = setup(async () => twoJobs(), inputs);
    const start = deps.repo.start.getMockImplementation();
    deps.repo.start.mockImplementation(async (...args) => {
      const crawl = await start?.(...args);
      return (
        crawl && ({ ...crawl, aiSource: 'none', parentCrawlId: 'LIST', listShare: 1 } as Crawl)
      );
    });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    const outcome = deps.repo.finish.mock.calls[0]?.[1];
    expect(outcome?.status === 'succeeded' && outcome.candidates).toHaveLength(1);
    expect(deps.advanceList).toHaveBeenCalledWith(USER, 'LIST');
    // Moved on only after the crawl ended.
    expect(deps.repo.finish.mock.invocationCallOrder[0]).toBeLessThan(
      deps.advanceList.mock.invocationCallOrder[0] as number,
    );
  });

  it('a better job pushes out one another page listed', async () => {
    const inputs = {
      profile: { roles: [{ ...role, priority: 90 }], skills: [] },
      companyLimit: 2,
      expiryDays: 7,
      relevanceMaxJobs: 50,
      relevanceMinScore: 30,
    };
    const { deps } = setup(async () => twoJobs(), inputs);
    deps.shown.get.mockResolvedValueOnce({ shown: { elsewhere: { p: 50 } }, version: 4 });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(deps.markOverLimit).toHaveBeenCalledWith(USER, ['elsewhere'], EXPIRES_AT);
    expect(deps.shown.put).toHaveBeenCalledWith(
      USER,
      'site:jobs.example.com',
      expect.anything(),
      4,
    );
  });

  it('reads the list again when another crawl changed it meanwhile', async () => {
    const { deps } = setup(async () => twoJobs());
    deps.shown.put.mockRejectedValueOnce(new ShownConflictError('site:jobs.example.com'));
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(deps.shown.get).toHaveBeenCalledTimes(2);
    expect(deps.shown.put).toHaveBeenCalledTimes(2);
  });

  it('gives up after repeated conflicts, and the crawl retries', async () => {
    const { state, deps } = setup(async () => twoJobs());
    deps.shown.put.mockRejectedValue(new ShownConflictError('site:jobs.example.com'));
    await expect(processRecord(record(1), deps)).rejects.toThrow(RetryLaterError);
    expect(deps.shown.put).toHaveBeenCalledTimes(SHOWN_ATTEMPTS);
    expect(deps.saveJobs).not.toHaveBeenCalled();
    expect(state.status).toBe('running');
  });
});

describe('crawl worker: descriptions (T08d3)', () => {
  const fixture = (name: string) =>
    // The board feeds' recorded answers live with their readers, in @jobdeputy/catalog.
    readFileSync(
      new URL(`../../../packages/catalog/test/fixtures/${name}`, import.meta.url),
      'utf8',
    );
  const json = (url: string, body: string) =>
    page({ url, contentType: 'application/json', body: new TextEncoder().encode(body) });
  const LIST = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs';

  /** A Greenhouse board of two jobs: one posting reads, the other is gone. */
  function board(aiSource = 'platform') {
    const ctx = setup(async (url) => {
      if (url === LIST) return json(url, fixture('greenhouse-list.json'));
      if (url === `${LIST}/4001001`) return json(url, fixture('greenhouse-job.json'));
      if (url === `${LIST}/4001002`) throw new FetchError('not_found', false);
      throw new Error(`unexpected ${url}`);
    });
    const start = ctx.deps.repo.start.getMockImplementation();
    ctx.deps.repo.start.mockImplementation(async (...args) => {
      const crawl = await start?.(...args);
      return (
        crawl && ({ ...crawl, url: 'https://job-boards.greenhouse.io/acme', aiSource } as Crawl)
      );
    });
    const saved = () => ctx.deps.saveJobs.mock.calls[0]?.[1] ?? [];
    const idOf = (externalId: string) => saved().find((j) => j.externalId === externalId)?.jobId;
    return { ...ctx, saved, idOf };
  }

  it("reads each candidate's posting, saves its description, and closes a gone one", async () => {
    const { state, deps, fetch, saved, idOf } = board();
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(fetch).toHaveBeenCalledWith(`${LIST}/4001001`);
    expect(saved().find((j) => j.externalId === '4001001')?.description).toBeTruthy();
    expect(saved().find((j) => j.externalId === '4001002')?.description).toBeUndefined();
    const gone = idOf('4001002');
    expect(deps.closeGone).toHaveBeenCalledWith(USER, [gone], EXPIRES_AT);
    expect(deps.shown.release).toHaveBeenCalledWith(USER, 'greenhouse:acme', [gone]);
    expect(state.stats?.descriptions).toEqual({ fetched: 1, gone: 1, failed: 0, skipped: 0 });
    // A gone job is never scored.
    const outcome = deps.repo.finish.mock.calls[0]?.[1];
    const candidates = outcome?.status === 'succeeded' ? outcome.candidates : undefined;
    expect(candidates).toEqual([idOf('4001001')]);
  });

  it('skips jobs that already have a stored description, and crawls without AI read them too', async () => {
    const probe = board('none');
    await processRecord(record(), probe.deps);
    const stored = probe.idOf('4001001') as string;
    const { state, deps, fetch } = board('none');
    deps.withDescription.mockResolvedValue(new Set([stored]));
    await processRecord(record(), deps);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([LIST, `${LIST}/4001002`]);
    expect(state.stats?.descriptions).toEqual({ fetched: 0, gone: 1, failed: 0, skipped: 0 });
  });

  it('a page without a board reads nothing more', async () => {
    const { state, deps, fetch } = setup(async () =>
      page({
        body: new TextEncoder().encode(
          '<script type="application/ld+json">{"@type":"JobPosting","title":"Engineer","url":"/jobs/1"}</script>',
        ),
      }),
    );
    await processRecord(record(), deps);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(deps.withDescription).not.toHaveBeenCalled();
    expect(state.stats).toMatchObject({ jobsRelevant: 1 });
    expect(state.stats?.descriptions).toBeUndefined();
  });
});

describe('crawl worker: closed jobs (T07c)', () => {
  const posting = (i: number) => `{"@type":"JobPosting","title":"Role ${i}","url":"/jobs/${i}"}`;
  const pageWith = (...ids: number[]) =>
    page({
      body: new TextEncoder().encode(
        `<html><head><script type="application/ld+json">[${ids.map(posting).join(',')}]</script></head><body>Careers</body></html>`,
      ),
    });

  it('a complete crawl closes what the page no longer lists, and remembers what it lists now', async () => {
    const { state, deps } = setup(async () => pageWith(1, 2));
    const [one, two] = (
      await (async () => {
        const probe = setup(async () => pageWith(1, 2));
        await processRecord(record(), probe.deps);
        return probe.deps.saveJobs.mock.calls[0]?.[1] ?? [];
      })()
    ).map((j) => j.jobId);
    deps.listedJobIds.mockResolvedValue([one as string, 'gone-1', two as string, 'gone-2']);
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(deps.closeJobs).toHaveBeenCalledWith(USER, 'S1', ['gone-1', 'gone-2'], EXPIRES_AT);
    expect(state.stats).toMatchObject({ jobsClosed: 2 });
    // T08c: closed jobs free their places in their company's shown list.
    expect(deps.shown.release).toHaveBeenCalledWith(USER, 'site:example.com', ['gone-1', 'gone-2']);
    expect(state.source?.listedJobIds).toEqual([one, two]);
    expect(state.auditDetail).toMatchObject({ jobsClosed: 2 });
  });

  it('a partial crawl closes nothing, and adds what it read to what the page listed', async () => {
    const { state, deps } = setup(async () =>
      page({
        url: 'https://api.lever.co/v0/postings/acme?mode=json&limit=50&skip=0',
        contentType: 'application/json',
        body: new TextEncoder().encode(
          JSON.stringify(
            Array.from({ length: 50 }, (_, i) => ({
              id: `6ed76ce8-4156-4b60-b120-${String(i).padStart(12, '0')}`,
              text: `Role ${i}`,
              hostedUrl: `https://jobs.lever.co/acme/${i}`,
            })),
          ),
        ),
      }),
    );
    // The next page fails: partial.
    let calls = 0;
    const firstPage = deps.newFetcher();
    deps.newFetcher.mockReturnValue(async (url, options) => {
      calls += 1;
      if (calls > 1) throw new FetchError('http_error', true, 'HTTP 503');
      return firstPage(url, options);
    });
    const crawlOf = deps.repo.start.getMockImplementation();
    deps.repo.start.mockImplementation(async (...args) => {
      const crawl = await crawlOf?.(...args);
      return crawl && { ...crawl, url: 'https://jobs.lever.co/acme' };
    });
    deps.listedJobIds.mockResolvedValue(['earlier']);
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(state.extraction?.partial).toEqual({ reason: 'page_failed' });
    expect(deps.closeJobs).not.toHaveBeenCalled();
    expect(state.stats).toMatchObject({ jobsFound: 50, jobsClosed: 0, pagesFetched: 2 });
    expect(state.source?.listedJobIds).toHaveLength(51);
    expect(state.source?.listedJobIds).toContain('earlier');
  });

  it('what a page lists is bounded, newest first', () => {
    const previous = Array.from({ length: MAX_LISTED_JOB_IDS }, (_, i) => `old-${i}`);
    const merged = listed(['new-1', 'old-0'], previous);
    expect(merged).toHaveLength(MAX_LISTED_JOB_IDS);
    expect(merged.slice(0, 3)).toEqual(['new-1', 'old-0', 'old-1']);
  });
});

describe('crawl worker: list runs (#50)', () => {
  const asList = (deps: ReturnType<typeof setup>['deps'], over: Partial<Crawl>) => {
    const start = deps.repo.start.getMockImplementation();
    deps.repo.start.mockImplementation(async (...args) => {
      const crawl = await start?.(...args);
      return crawl && ({ ...crawl, ...over } as Crawl);
    });
  };

  it("runs a list's own step instead of crawling its link", async () => {
    const { deps, fetch, state } = setup();
    asList(deps, { kind: 'list' });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(deps.runList).toHaveBeenCalledWith(
      expect.objectContaining({ crawlId: CRAWL, kind: 'list' }),
    );
    expect(fetch).not.toHaveBeenCalled();
    // The list stays running: its last company crawl ends it.
    expect(state.status).toBe('running');
  });

  it('fails a list that is not a list, without retrying', async () => {
    const { deps, state } = setup();
    asList(deps, { kind: 'list' });
    deps.runList.mockRejectedValue(new FetchError('not_a_list', false));
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(state).toMatchObject({ status: 'failed', error: { code: 'not_a_list' } });
  });

  it('retries a list whose site is unreachable', async () => {
    const { deps } = setup();
    asList(deps, { kind: 'list' });
    deps.runList.mockRejectedValue(new FetchError('unreachable', true));
    await expect(processRecord(record(), deps)).rejects.toBeInstanceOf(RetryLaterError);
  });

  it('moves the list on when a company crawl fails', async () => {
    const { deps, state } = setup(async () => {
      throw new FetchError('blocked', false);
    });
    asList(deps, { parentCrawlId: 'LIST' });
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(state.status).toBe('failed');
    expect(deps.advanceList).toHaveBeenCalledWith(USER, 'LIST');
  });

  it('moves the list on when an ended company crawl is delivered again (its move was lost)', async () => {
    const { deps, state } = setup();
    state.status = 'succeeded';
    deps.repo.getCrawl.mockResolvedValue({ crawlId: CRAWL, parentCrawlId: 'LIST' } as Crawl);
    expect(await processRecord(record(), deps)).toBe('skipped');
    expect(deps.advanceList).toHaveBeenCalledWith(USER, 'LIST');
  });

  it('retries when moving the list on fails, so the next delivery does it; the crawl stays succeeded', async () => {
    const { deps, state } = setup();
    asList(deps, { parentCrawlId: 'LIST' });
    deps.advanceList.mockRejectedValueOnce(new Error('throttled'));
    await expect(processRecord(record(), deps)).rejects.toBeInstanceOf(ListHandOffError);
    expect(state).toMatchObject({ status: 'succeeded', audit: ['crawl.succeeded'] });
    expect(deps.delayRetry).toHaveBeenCalledWith(expect.anything(), RETRY_BACKOFF_SECONDS[0]);
  });

  it('dead-letters the message when the list cannot be moved on by the last attempt, never failing the crawl', async () => {
    const { deps, state } = setup();
    asList(deps, { parentCrawlId: 'LIST' });
    deps.advanceList.mockRejectedValue(new Error('throttled'));
    await expect(processRecord(record(MAX_RECEIVES), deps)).rejects.toBeInstanceOf(
      ListHandOffError,
    );
    expect(state).toMatchObject({ status: 'succeeded', audit: ['crawl.succeeded'] });
    expect(deps.repo.finish).toHaveBeenCalledTimes(1);
    // Dead-lettered at once, so the alarm is not late.
    expect(deps.delayRetry).toHaveBeenCalledWith(expect.anything(), 0);
  });

  it('retries the hand-off of an already ended crawl with the same waits', async () => {
    const { deps, state } = setup();
    state.status = 'succeeded';
    deps.repo.getCrawl.mockResolvedValue({ crawlId: CRAWL, parentCrawlId: 'LIST' } as Crawl);
    deps.advanceList.mockRejectedValue(new Error('throttled'));
    await expect(processRecord(record(2), deps)).rejects.toBeInstanceOf(ListHandOffError);
    expect(deps.delayRetry).toHaveBeenCalledWith(expect.anything(), RETRY_BACKOFF_SECONDS[1]);
  });

  it('marks its list as still moving on every attempt, and goes on if that fails', async () => {
    const { deps, state } = setup();
    asList(deps, { parentCrawlId: 'LIST' });
    deps.touchList.mockRejectedValue(new Error('throttled'));
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(deps.touchList).toHaveBeenCalledWith(USER, 'LIST');
    expect(state.status).toBe('succeeded');
  });

  it('never touches a list for a crawl of its own', async () => {
    const { deps } = setup();
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(deps.advanceList).not.toHaveBeenCalled();
    expect(deps.touchList).not.toHaveBeenCalled();
    expect(deps.runList).not.toHaveBeenCalled();
  });
});

describe('crawl worker: the catalog (#374)', () => {
  const BOARD_URL = 'https://job-boards.greenhouse.io/acme';
  const LIST = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs';
  const fixture = (name: string) =>
    readFileSync(
      new URL(`../../../packages/catalog/test/fixtures/${name}`, import.meta.url),
      'utf8',
    );
  const json = (url: string, body: string) =>
    page({ url, contentType: 'application/json', body: new TextEncoder().encode(body) });
  const ON: CatalogSwitches = {
    ...CATALOG_OFF,
    enabled: true,
    adapters: { greenhouse: { enabled: true } },
    answers: true,
    maxBoards: 100,
  };
  const row = (over: Partial<CatalogBoard> = {}) =>
    ({
      boardKey: 'greenhouse:acme',
      status: 'ok',
      visit: { state: 'idle', seq: 1 },
      ...over,
    }) as CatalogBoard;
  const catalogJob = (externalId: string, over: Partial<CatalogJob> = {}) =>
    ({
      boardKey: 'greenhouse:acme',
      jobId: `cat-${externalId}`,
      externalId,
      title: `Engineer ${externalId}`,
      jobUrl: `https://job-boards.greenhouse.io/acme/jobs/${externalId}`,
      locations: [{ text: 'Pune' }],
      contentHash: `h-${externalId}`,
      ...over,
    }) as CatalogJob;

  /** A crawl of `url` with a catalog whose board is `board` (undefined: none). */
  function withCatalog(
    url: string,
    board: CatalogBoard | undefined,
    options: { switches?: CatalogSwitches; answer?: Crawl['catalog']; parent?: string } = {},
  ) {
    const ctx = setup(async (u) => {
      if (u === LIST) return json(u, fixture('greenhouse-list.json'));
      if (u === URL_) return page({ url: BOARD_URL });
      throw new FetchError('not_found', false);
    });
    const catalog = {
      switches: vi.fn(async () => options.switches ?? ON),
      costMode: vi.fn(async () => 'normal' as const),
      // #462: a page's host is asked as a sitemap board (`sitemap:<host>`): only that row's own key.
      board: vi.fn(async (key: string) =>
        key.startsWith('sitemap:') && board?.boardKey !== key ? undefined : board,
      ),
      jobs: vi.fn(async (_b: string, jobId?: string) =>
        jobId ? [catalogJob('77')] : [catalogJob('77'), catalogJob('78', { closedAt: 'x' })],
      ),
      matchCandidates: vi.fn(async (_b: string) => ({ jobs: [], complete: true })),
      addBoard: vi.fn(
        async (_board: Parameters<CrawlCatalogDeps['addBoard']>[0], _max: number) =>
          'added' as const,
      ),
      countMissing: vi.fn(async (_site: string) => {}),
    };
    const deps = { ...ctx.deps, catalog, withDescription: vi.fn(async () => new Set<string>()) };
    const start = ctx.deps.repo.start.getMockImplementation();
    ctx.deps.repo.start.mockImplementation(async (...args) => {
      const crawl = await start?.(...args);
      return (
        crawl &&
        ({
          ...crawl,
          url,
          ...(options.answer ? { catalog: options.answer } : {}),
          ...(options.parent ? { parentCrawlId: options.parent } : {}),
        } as Crawl)
      );
    });
    const saved = () => ctx.deps.saveJobs.mock.calls[0]?.[1] ?? [];
    return { ...ctx, deps, catalog, saved };
  }

  it('answers from the catalog with no request: the same job IDs a crawl makes, and catalogRef', async () => {
    const answered = withCatalog(BOARD_URL, row(), { answer: { boardKey: 'greenhouse:acme' } });
    expect(await processRecord(record(), answered.deps)).toBe('succeeded');
    expect(answered.fetch).not.toHaveBeenCalled();
    expect(answered.deps.storePage).not.toHaveBeenCalled();
    expect(answered.deps.withDescription).not.toHaveBeenCalled();
    expect(answered.catalog.jobs).toHaveBeenCalledWith('greenhouse:acme', undefined);
    // The closed catalog job is left out.
    expect(answered.saved()).toHaveLength(1);
    expect(answered.saved()[0]).toMatchObject({
      externalId: '77',
      companyKey: 'greenhouse:acme',
      dedupeKey: 'ats:greenhouse:acme:77',
      origin: 'catalog',
      catalogRef: { boardKey: 'greenhouse:acme', jobId: 'cat-77' },
      extraction: { method: 'catalog' },
    });
    expect(answered.state.result).toBeUndefined();
    expect(answered.state.extraction).toMatchObject({
      outcome: 'read',
      method: 'catalog',
      skipped: 1,
    });
    expect(answered.state.stats).toMatchObject({ jobsFound: 1, pagesFetched: 0 });
    expect(answered.catalog.addBoard).not.toHaveBeenCalled();
    // A crawl of the same board makes the same job ID: one item, never a duplicate.
    const crawled = withCatalog(BOARD_URL, undefined, { switches: CATALOG_OFF });
    await processRecord(record(), crawled.deps);
    const id = (j: JobPosting) => `${j.externalId}:${j.jobId}:${j.dedupeKey}`;
    expect(crawled.saved().map(id)).not.toHaveLength(0);
    const fromCrawl = crawled.saved().map((j) => j.dedupeKey);
    expect(fromCrawl.every((k) => k.startsWith('ats:greenhouse:acme:'))).toBe(true);
    const same = withCatalog(BOARD_URL, row(), { answer: { boardKey: 'greenhouse:acme' } });
    same.catalog.jobs.mockResolvedValue([
      catalogJob((crawled.saved()[0] as JobPosting).externalId as string),
    ]);
    await processRecord(record(), same.deps);
    expect(same.saved()[0]?.jobId).toBe(crawled.saved()[0]?.jobId);
  });

  it('answers one job, and a held board, from the catalog', async () => {
    const one = withCatalog(`${BOARD_URL}/jobs/77`, row({ status: 'blocked' }), {
      answer: { boardKey: 'greenhouse:acme', jobId: 'cat-77', held: true, readAt: 'then' },
    });
    expect(await processRecord(record(), one.deps)).toBe('succeeded');
    expect(one.fetch).not.toHaveBeenCalled();
    expect(one.catalog.jobs).toHaveBeenCalledWith('greenhouse:acme', 'cat-77');
    expect(one.saved()).toHaveLength(1);
  });

  it.each([
    ['opted_out', row({ status: 'opted_out' }), CATALOG_OFF],
    ['paused', row({ status: 'paused' }), ON],
    ['adapter_off', row(), { ...ON, adapters: {} }],
  ] as const)(
    'never reads a board that is %s, by a link or a redirect',
    async (_why, board, switches) => {
      for (const url of [BOARD_URL, URL_]) {
        const ctx = withCatalog(url, board, { switches });
        expect(await processRecord(record(), ctx.deps)).toBe('failed');
        expect(ctx.state.error?.code).toBe('not_read');
        expect(ctx.fetch.mock.calls.map((c) => c[0])).not.toContain(LIST);
      }
    },
  );

  type Hook = (url: URL, hop: { pageRequested: boolean }) => Promise<void>;

  /** A fetcher that, as the real one, asks `beforeHop` before each hop: URL_ redirects to the board. */
  function hops(ctx: ReturnType<typeof withCatalog>, via: 'page' | 'robots' = 'page') {
    const requested: string[] = [];
    ctx.deps.newFetcher.mockImplementation((beforeHop?: Hook) => async (url: string) => {
      await beforeHop?.(new URL(url), { pageRequested: false });
      // The page's robots.txt redirects to the board: asked before the page is requested.
      if (via === 'robots' && url === URL_) {
        await beforeHop?.(new URL(BOARD_URL), { pageRequested: false });
      }
      requested.push(url);
      if (url === URL_) {
        // The 302's next hop, asked before it is requested.
        await beforeHop?.(new URL(BOARD_URL), { pageRequested: true });
        requested.push(BOARD_URL);
        return page({ url: BOARD_URL });
      }
      if (url === LIST) return json(url, fixture('greenhouse-list.json'));
      throw new FetchError('not_found', false);
    });
    return requested;
  }

  it.each([
    ['opted_out', 'not_read'],
    ['paused', 'not_read'],
  ] as const)('never requests the redirect hop to a board that is %s', async (status, code) => {
    const ctx = withCatalog(URL_, row({ status }));
    const requested = hops(ctx);
    expect(await processRecord(record(), ctx.deps)).toBe('failed');
    expect(ctx.state.error?.code).toBe(code);
    // The employer's own page only: the hop to the board is never requested.
    expect(requested).toEqual([URL_]);
  });

  it('answers the redirect hop to a blocked board from the catalog, requesting nothing of it', async () => {
    const ctx = withCatalog(URL_, row({ status: 'blocked', lastCompleteAt: 'then' }));
    const requested = hops(ctx);
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    expect(requested).toEqual([URL_]);
    expect(ctx.saved()[0]).toMatchObject({ origin: 'catalog' });
    const outcome = ctx.deps.repo.finish.mock.calls[0]?.[1];
    expect(outcome?.status === 'succeeded' && outcome.catalog).toMatchObject({ held: true });
    // The page that redirected there was requested, and counts.
    expect(ctx.state.stats?.pagesFetched).toBe(1);
  });

  it("counts no page when the page's robots.txt led to a held board before the page was asked", async () => {
    const ctx = withCatalog(URL_, row({ status: 'blocked', lastCompleteAt: 'then' }));
    const requested = hops(ctx, 'robots');
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    expect(requested).toEqual([]);
    expect(ctx.state.stats?.pagesFetched).toBe(0);
  });

  describe('a board only the catalog reads (Gem, #392)', () => {
    const GEM = 'https://jobs.gem.com/acme';
    const GEM_ON: CatalogSwitches = { ...ON, adapters: { gem: { enabled: true } } };
    const gemRow = (status: CatalogBoard['status']) => row({ boardKey: 'gem:acme', status });

    /** As the real fetcher: `beforeHop` before each hop; URL_ redirects to the Gem board. */
    function gemHops(ctx: ReturnType<typeof withCatalog>) {
      const requested: string[] = [];
      ctx.deps.newFetcher.mockImplementation((beforeHop?: Hook) => async (url: string) => {
        await beforeHop?.(new URL(url), { pageRequested: false });
        requested.push(url);
        if (url === URL_) {
          await beforeHop?.(new URL(GEM), { pageRequested: true });
          requested.push(GEM);
        }
        return page({ url: url === URL_ ? GEM : url });
      });
      return requested;
    }

    it.each(['ok', 'failing', 'blocked', 'new'] as const)(
      'reads a held %s board as a page, as before its adapter, with answers and the adapter on',
      async (status) => {
        for (const url of [GEM, URL_]) {
          const ctx = withCatalog(url, gemRow(status), { switches: GEM_ON });
          const requested = gemHops(ctx);
          expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
          expect(requested).toContain(GEM);
          // Never answered from the catalog, never added to it.
          expect(ctx.catalog.jobs).not.toHaveBeenCalled();
          expect(ctx.catalog.addBoard).not.toHaveBeenCalled();
          expect(ctx.catalog.board).toHaveBeenCalledWith('gem:acme');
        }
      },
    );

    it('reads it as a page with its adapter off, or a board the catalog does not hold', async () => {
      for (const board of [gemRow('ok'), undefined]) {
        const ctx = withCatalog(GEM, board, { switches: ON });
        const requested = gemHops(ctx);
        expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
        expect(requested).toEqual([GEM]);
      }
    });

    it.each(['opted_out', 'paused'] as const)(
      'never requests a %s board: by a link, a redirect hop, or a list run, whatever the switches',
      async (status) => {
        for (const [url, parent] of [
          [GEM, undefined],
          [URL_, undefined],
          [GEM, 'L1'],
        ] as const) {
          const ctx = withCatalog(url, gemRow(status), {
            switches: CATALOG_OFF,
            ...(parent ? { parent } : {}),
          });
          const requested = gemHops(ctx);
          expect(await processRecord(record(), ctx.deps)).toBe('failed');
          expect(ctx.state.error?.code).toBe('not_read');
          expect(requested).not.toContain(GEM);
        }
      },
    );
  });

  describe("a sitemap board's host (#462)", () => {
    const SITE = 'https://careers.acme.com/jobs/1234-engineer';
    const KEY = 'sitemap:careers.acme.com';
    const siteRow = (status: CatalogBoard['status']) =>
      row({ boardKey: KEY, adapter: 'sitemap', status } as Partial<CatalogBoard>);

    /** As the real fetcher: `beforeHop` before each hop; URL_ redirects to SITE, or its robots.txt does. */
    function siteHops(ctx: ReturnType<typeof withCatalog>, via: 'page' | 'robots' = 'page') {
      const requested: string[] = [];
      ctx.deps.newFetcher.mockImplementation((beforeHop?: Hook) => async (url: string) => {
        await beforeHop?.(new URL(url), { pageRequested: false });
        if (via === 'robots' && url === URL_) {
          await beforeHop?.(new URL('https://careers.acme.com/robots.txt'), {
            pageRequested: false,
          });
        }
        requested.push(url);
        if (url === URL_ && via === 'page') {
          await beforeHop?.(new URL(SITE), { pageRequested: true });
          requested.push(SITE);
        }
        // A second request to the site's host (as a posting's description would be).
        if (url === SITE || (url === URL_ && via === 'page')) {
          await beforeHop?.(new URL(`${SITE}?again`), { pageRequested: true });
        }
        return page({ url: url === URL_ && via === 'page' ? SITE : url });
      });
      return requested;
    }

    it.each(['opted_out', 'paused'] as const)(
      "never requests a page on a %s board's host: by a link, a redirect hop, a robots.txt hop or a list run, whatever the switches",
      async (status) => {
        for (const [url, via, parent] of [
          [SITE, 'page', undefined],
          [URL_, 'page', undefined],
          [URL_, 'robots', undefined],
          [SITE, 'page', 'L1'],
        ] as const) {
          for (const switches of [CATALOG_OFF, ON]) {
            const ctx = withCatalog(url, siteRow(status), {
              switches,
              ...(parent ? { parent } : {}),
            });
            const requested = siteHops(ctx, via);
            expect(await processRecord(record(), ctx.deps)).toBe('failed');
            expect(ctx.state.error?.code).toBe('not_read');
            expect(requested.filter((u) => u.startsWith('https://careers.acme.com/'))).toEqual([]);
            expect(ctx.catalog.board).toHaveBeenCalledWith(KEY);
          }
        }
      },
    );

    it('reads the host as before with any other row, or none: one read of its row per attempt', async () => {
      for (const board of [siteRow('ok'), siteRow('blocked'), undefined]) {
        for (const url of [SITE, URL_]) {
          const ctx = withCatalog(url, board, { switches: ON });
          const requested = siteHops(ctx);
          expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
          expect(requested).toContain(SITE);
          // Never answered from the catalog, never added to it.
          expect(ctx.catalog.jobs).not.toHaveBeenCalled();
          expect(ctx.catalog.addBoard).not.toHaveBeenCalled();
          const asked = ctx.catalog.board.mock.calls.map((c) => c[0]);
          expect(asked.filter((k) => k === KEY)).toHaveLength(1);
        }
      }
    });

    it('retries, and never requests the host, while its row cannot be read', async () => {
      const ctx = withCatalog(SITE, undefined);
      const requested = siteHops(ctx);
      ctx.catalog.board.mockRejectedValue(new Error('unreadable'));
      await expect(processRecord(record(1), ctx.deps)).rejects.toBeInstanceOf(RetryLaterError);
      expect(requested).toEqual([]);
    });
  });

  // #395: the same for Teamtailor and Pinpoint, whose every page on the company's host names
  // the board, the site's root included; #512: and Zoho Recruit, on its own host or on Zoho's
  // own career site, the one employer domain it accepts.
  describe.each([
    ['teamtailor', 'https://acme.teamtailor.com/', 'teamtailor:acme'],
    ['pinpoint', 'https://acme.pinpointhq.com/', 'pinpoint:acme'],
    ['zohorecruit', 'https://acme.zohorecruit.in/', 'zohorecruit:acme.zohorecruit.in'],
    ['zohorecruit', 'https://careers.zohocorp.com/', 'zohorecruit:careers.zohocorp.com'],
  ] as const)('a %s board, which only the catalog reads (#395, #512)', (id, site, key) => {
    const boardRow = (status: CatalogBoard['status']) => row({ boardKey: key, status });
    function siteHops(ctx: ReturnType<typeof withCatalog>) {
      const requested: string[] = [];
      ctx.deps.newFetcher.mockImplementation((beforeHop?: Hook) => async (url: string) => {
        await beforeHop?.(new URL(url), { pageRequested: false });
        requested.push(url);
        if (url === URL_) {
          await beforeHop?.(new URL(site), { pageRequested: true });
          requested.push(site);
        }
        return page({ url: url === URL_ ? site : url });
      });
      return requested;
    }

    it('reads a held board as a page with its adapter and answers on, never from the catalog', async () => {
      const ctx = withCatalog(site, boardRow('ok'), {
        switches: { ...ON, adapters: { [id]: { enabled: true } } },
      });
      const requested = siteHops(ctx);
      expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
      expect(requested).toContain(site);
      expect(ctx.catalog.jobs).not.toHaveBeenCalled();
      expect(ctx.catalog.addBoard).not.toHaveBeenCalled();
      expect(ctx.catalog.board).toHaveBeenCalledWith(key);
    });

    it.each(['opted_out', 'paused'] as const)(
      'never requests a %s board: by a link or a redirect hop, whatever the switches',
      async (status) => {
        for (const url of [site, URL_]) {
          const ctx = withCatalog(url, boardRow(status), { switches: CATALOG_OFF });
          const requested = siteHops(ctx);
          expect(await processRecord(record(), ctx.deps)).toBe('failed');
          expect(ctx.state.error?.code).toBe('not_read');
          expect(requested).not.toContain(site);
        }
      },
    );
  });

  it('asks the catalog once per board, however many requests the board takes', async () => {
    const ctx = withCatalog(URL_, undefined);
    const requested = hops(ctx);
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    // The page, the hop, the feed, then the postings' descriptions: one ask of the catalog.
    expect(requested.slice(0, 3)).toEqual([URL_, BOARD_URL, LIST]);
    expect(requested.length).toBeGreaterThan(3);
    // #462: and the employer's own page's host once, as a sitemap board.
    expect(ctx.catalog.board.mock.calls.map((c) => c[0])).toEqual([
      'sitemap:jobs.example.com',
      'greenhouse:acme',
    ]);
  });

  it("counts a posting that redirects into a held board as a description not read, the crawl's own jobs kept", async () => {
    const ctx = withCatalog(BOARD_URL, undefined);
    ctx.catalog.board.mockImplementation(async (key: string) =>
      key === 'greenhouse:other' ? row({ boardKey: key, status: 'blocked' }) : undefined,
    );
    ctx.deps.newFetcher.mockImplementation((beforeHop?: Hook) => async (url: string) => {
      await beforeHop?.(new URL(url), { pageRequested: false });
      if (url === LIST) return json(url, fixture('greenhouse-list.json'));
      // Each posting redirects to another employer's board, which the catalog holds as blocked.
      await beforeHop?.(new URL('https://job-boards.greenhouse.io/other'), {
        pageRequested: true,
      });
      throw new Error('requested a held board');
    });
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    expect(ctx.saved().length).toBeGreaterThan(0);
    expect(ctx.saved().every((j) => j.origin === undefined)).toBe(true);
    expect(ctx.state.stats?.descriptions?.failed).toBeGreaterThan(0);
  });

  it('answers a failing board it was redirected to from the catalog, never reading it', async () => {
    const ctx = withCatalog(URL_, row({ status: 'failing', lastCompleteAt: 'then' }));
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    expect(ctx.fetch.mock.calls.map((c) => c[0])).toEqual([URL_]);
    expect(ctx.catalog.jobs).toHaveBeenCalledWith('greenhouse:acme', undefined);
    expect(ctx.saved()[0]).toMatchObject({ origin: 'catalog' });
  });

  it('adds a board it read and found jobs on, once, only while the catalog is on', async () => {
    const added = withCatalog(BOARD_URL, undefined);
    expect(await processRecord(record(), added.deps)).toBe('succeeded');
    expect(added.catalog.addBoard).toHaveBeenCalledWith(
      {
        boardKey: 'greenhouse:acme',
        adapter: 'greenhouse',
        ref: { ats: 'greenhouse', slug: 'acme' },
        lane: expect.any(String),
        discoveredBy: 'user',
      },
      100,
    );
    // A list run's company crawl.
    const listed = withCatalog(BOARD_URL, undefined, { parent: 'L1' });
    await processRecord(record(), listed.deps);
    expect(listed.catalog.addBoard.mock.calls[0]?.[0]).toMatchObject({ discoveredBy: 'list' });
    // Known, or the catalog off: nothing is added.
    const known = withCatalog(BOARD_URL, row({ status: 'new' }));
    await processRecord(record(), known.deps);
    expect(known.catalog.addBoard).not.toHaveBeenCalled();
    const off = withCatalog(BOARD_URL, undefined, { switches: CATALOG_OFF });
    await processRecord(record(), off.deps);
    expect(off.catalog.addBoard).not.toHaveBeenCalled();
    // A failed add never fails the crawl.
    const failed = withCatalog(BOARD_URL, undefined);
    failed.catalog.addBoard.mockRejectedValue(new Error('throttled'));
    expect(await processRecord(record(), failed.deps)).toBe('succeeded');
  });

  it('saves no more than a read of the board would, and refuses a board opted out since', async () => {
    const big = withCatalog(BOARD_URL, row(), { answer: { boardKey: 'greenhouse:acme' } });
    big.catalog.jobs.mockResolvedValue(
      Array.from({ length: CRAWL_LIMITS.maxJobs + 3 }, (_, i) => catalogJob(String(1000 + i))),
    );
    expect(await processRecord(record(), big.deps)).toBe('succeeded');
    expect(big.saved()).toHaveLength(CRAWL_LIMITS.maxJobs);
    expect(big.state.extraction?.partial).toEqual({ reason: 'max_jobs' });
    const gone = withCatalog(BOARD_URL, row({ status: 'opted_out' }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    expect(await processRecord(record(), gone.deps)).toBe('failed');
    expect(gone.state.error?.code).toBe('not_read');
    expect(gone.deps.saveJobs).not.toHaveBeenCalled();
  });

  it('hashes a catalog job as a crawl does, places in the order stored', async () => {
    const places = [{ text: 'Pune' }, { text: 'Austin' }];
    const ctx = withCatalog(BOARD_URL, row(), { answer: { boardKey: 'greenhouse:acme' } });
    ctx.catalog.jobs.mockResolvedValue([catalogJob('77', { locations: places })]);
    await processRecord(record(), ctx.deps);
    const job = catalogJob('77', { locations: places });
    expect(ctx.saved()[0]?.contentHash).toBe(contentHash(job as unknown as ExtractedJob));
    expect(ctx.saved()[0]?.contentHash).not.toBe(job.contentHash);
  });

  it('asks for the text of a job a held board was not seen to list, as the API does', async () => {
    const ctx = withCatalog(`${BOARD_URL}/jobs/99`, row({ status: 'blocked' }));
    ctx.catalog.jobs.mockResolvedValue([]);
    expect(await processRecord(record(), ctx.deps)).toBe('failed');
    expect(ctx.state.error?.code).toBe('not_seen');
    expect(ctx.fetch).not.toHaveBeenCalled();
  });

  it('adds no board while the catalog is cost-paused or the adapter is off', async () => {
    const off = withCatalog(BOARD_URL, undefined, { switches: { ...ON, adapters: {} } });
    expect(await processRecord(record(), off.deps)).toBe('succeeded');
    expect(off.catalog.addBoard).not.toHaveBeenCalled();
    const paused = withCatalog(BOARD_URL, undefined);
    paused.catalog.costMode.mockResolvedValue('paused' as never);
    expect(await processRecord(record(), paused.deps)).toBe('succeeded');
    expect(paused.catalog.addBoard).not.toHaveBeenCalled();
  });

  it('keeps a held answer it found through a redirect, with the page that led there', async () => {
    const ctx = withCatalog(URL_, row({ status: 'blocked', lastCompleteAt: 'then' }));
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    const outcome = ctx.deps.repo.finish.mock.calls[0]?.[1];
    expect(outcome?.status === 'succeeded' && outcome.catalog).toEqual({
      boardKey: 'greenhouse:acme',
      held: true,
      readAt: 'then',
    });
    expect(ctx.deps.storePage).toHaveBeenCalledWith(
      crawlKeys(USER, CRAWL).page,
      expect.objectContaining({ url: BOARD_URL }),
    );
    expect(ctx.state.stats).toMatchObject({ pagesFetched: 1 });
    expect(ctx.state.result).toMatchObject({ finalUrl: BOARD_URL });
  });

  it('stores the refusal once, in the words of CRAWL_ERRORS', async () => {
    const ctx = withCatalog(BOARD_URL, row({ status: 'opted_out' }));
    await processRecord(record(), ctx.deps);
    expect(ctx.state.error).toEqual({ code: 'not_read', message: CRAWL_ERRORS.not_read });
  });

  it('hashes a salary read back with its keys in another order as a crawl does', async () => {
    const salary = { min: 100, max: 200, currency: 'USD', period: 'year' };
    const shuffled = { period: 'year', currency: 'USD', max: 200, min: 100 };
    const hashOf = async (s: CatalogJob['salary']) => {
      const ctx = withCatalog(BOARD_URL, row(), { answer: { boardKey: 'greenhouse:acme' } });
      ctx.catalog.jobs.mockResolvedValue([catalogJob('77', { salary: s as never })]);
      await processRecord(record(), ctx.deps);
      return ctx.saved()[0]?.contentHash;
    };
    const crawl = contentHash({ ...catalogJob('77'), salary } as unknown as ExtractedJob);
    expect(await hashOf(shuffled as never)).toBe(crawl);
  });

  it('leaves out a job the person closed after the catalog read it, and reopens one closed before', async () => {
    const read = '2026-09-29T10:00:00Z';
    const closedAt = (at: string) => async (_u: string, ids: string[]) =>
      new Map(ids.map((id) => [id, { readAt: '2026-09-28T00:00:00Z', closedAt: at }]));
    // Closed at 11:00, after the 10:00 read: no place among the shown or the candidates.
    const later = withCatalog(BOARD_URL, row({ lastCompleteAt: read }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    later.deps.sightings.mockImplementation(closedAt('2026-09-29T11:00:00Z'));
    expect(await processRecord(record(), later.deps)).toBe('succeeded');
    expect(later.saved()).toEqual([]);
    // Closed at 09:00, before it: the catalog's newer read opens it again, as of that read.
    const earlier = withCatalog(BOARD_URL, row({ lastCompleteAt: read }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    earlier.deps.sightings.mockImplementation(closedAt('2026-09-29T09:00:00Z'));
    await processRecord(record(), earlier.deps);
    expect(earlier.saved()).toHaveLength(1);
    expect((earlier.deps.saveJobs.mock.calls[0] as unknown[] | undefined)?.[2]).toMatchObject({
      asOf: { readAt: read },
    });
    // A held posting the catalog never read whole: nothing to weigh, a closed job stays closed.
    const held = withCatalog(`${BOARD_URL}/jobs/77`, row({ status: 'blocked' }), {
      answer: { boardKey: 'greenhouse:acme', jobId: 'cat-77', held: true },
    });
    held.deps.sightings.mockImplementation(closedAt('2026-09-01T00:00:00Z'));
    await processRecord(record(), held.deps);
    expect(held.saved()).toEqual([]);
  });

  it('reads a held board it was redirected to while the catalog does not answer (#374)', async () => {
    const ctx = withCatalog(URL_, row({ status: 'blocked', lastCompleteAt: 'then' }), {
      switches: { ...ON, answers: false },
    });
    const requested = hops(ctx);
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    expect(requested.slice(0, 3)).toEqual([URL_, BOARD_URL, LIST]);
    expect(ctx.saved().every((j) => j.origin === undefined)).toBe(true);
  });

  it.each(['opted_out', 'paused'] as const)(
    'still never reads a %s board while the catalog does not answer',
    async (status) => {
      const ctx = withCatalog(URL_, row({ status }), { switches: { ...ON, answers: false } });
      const requested = hops(ctx);
      expect(await processRecord(record(), ctx.deps)).toBe('failed');
      expect(ctx.state.error?.code).toBe('not_read');
      expect(requested).toEqual([URL_]);
    },
  );

  describe('with answers off (#374)', () => {
    const QUIET = { ...ON, answers: false };

    it.each(['failing', 'blocked'] as const)('reads a %s board linked directly', async (status) => {
      const ctx = withCatalog(BOARD_URL, row({ status, lastCompleteAt: 'then' }), {
        switches: QUIET,
      });
      expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
      expect(ctx.fetch).toHaveBeenCalledWith(LIST, expect.anything());
      expect(ctx.catalog.jobs).not.toHaveBeenCalled();
      expect(ctx.saved().every((j) => j.origin === undefined)).toBe(true);
    });

    it("still refuses a held board whose adapter is off, and a list run's company too", async () => {
      const off = { ...QUIET, adapters: { greenhouse: { enabled: false } } };
      const ctx = withCatalog(BOARD_URL, row({ status: 'blocked' }), { switches: off });
      expect(await processRecord(record(), ctx.deps)).toBe('failed');
      expect(ctx.state.error?.code).toBe('not_read');
      expect(ctx.fetch).not.toHaveBeenCalled();
      const listed = withCatalog(BOARD_URL, row({ status: 'opted_out' }), {
        switches: QUIET,
        parent: 'L1',
      });
      expect(await processRecord(record(), listed.deps)).toBe('failed');
      expect(listed.fetch).not.toHaveBeenCalled();
    });

    it("reads a held board for a list run's company, and still adds a board new to it", async () => {
      const held = withCatalog(BOARD_URL, row({ status: 'failing' }), {
        switches: QUIET,
        parent: 'L1',
      });
      expect(await processRecord(record(), held.deps)).toBe('succeeded');
      expect(held.fetch).toHaveBeenCalledWith(LIST, expect.anything());
      const fresh = withCatalog(BOARD_URL, undefined, { switches: QUIET });
      expect(await processRecord(record(), fresh.deps)).toBe('succeeded');
      expect(fresh.catalog.addBoard).toHaveBeenCalledTimes(1);
    });

    it('still answers a crawl the API answered from the catalog before answers went off', async () => {
      const ctx = withCatalog(BOARD_URL, row({ lastCompleteAt: 'then' }), {
        switches: QUIET,
        answer: { boardKey: 'greenhouse:acme' },
      });
      expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
      expect(ctx.fetch).not.toHaveBeenCalled();
      expect(ctx.saved()[0]).toMatchObject({ origin: 'catalog' });
    });

    it('reads a held board with answers on but the catalog off', async () => {
      const ctx = withCatalog(URL_, row({ status: 'blocked', lastCompleteAt: 'then' }), {
        switches: { ...ON, enabled: false, answers: true },
      });
      expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
      expect(ctx.fetch).toHaveBeenCalledWith(LIST, expect.anything());
    });
  });

  it('closes a job last read exactly at the catalog read it is missing from (#374)', async () => {
    const read = '2026-09-29T10:00:00Z';
    const ctx = withCatalog(BOARD_URL, row({ lastCompleteAt: read }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    // Saved by an earlier answer of this same read, which a later visit held back from closing.
    ctx.deps.listedJobIds.mockResolvedValue(['held-back']);
    ctx.deps.sightings.mockImplementation(
      async (_u: string, ids: string[]) => new Map(ids.map((id) => [id, { readAt: read }])),
    );
    await processRecord(record(), ctx.deps);
    expect(ctx.deps.closeJobs).toHaveBeenCalledWith(USER, 'S1', ['held-back'], EXPIRES_AT, read);
  });

  it('leaves a job the person read after the catalog out of ranking, still listed (#374)', async () => {
    const ctx = withCatalog(BOARD_URL, row({ lastCompleteAt: '2026-09-29T10:00:00Z' }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    ctx.deps.sightings.mockImplementation(
      async (_u: string, ids: string[]) =>
        new Map(ids.map((id) => [id, { readAt: '2026-09-29T11:00:00Z' }])),
    );
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    // Its shown place and its item are the newer read's: the older one neither ranks nor saves it.
    expect(ctx.saved()).toEqual([]);
    expect(ctx.state.source?.listedJobIds?.length).toBe(1);
  });

  it('opens again a job an answer of the same read closed, when that read lists it (#374)', async () => {
    const read = '2026-09-29T10:00:00Z';
    const ctx = withCatalog(BOARD_URL, row({ lastCompleteAt: read }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    ctx.deps.sightings.mockImplementation(
      async (_u: string, ids: string[]) =>
        new Map(ids.map((id) => [id, { readAt: '2026-09-28T00:00:00Z', closedAt: read }])),
    );
    await processRecord(record(), ctx.deps);
    expect(ctx.saved()).toHaveLength(1);
  });

  it('refuses a held board the catalog never read whole, by any path', async () => {
    const ctx = withCatalog(URL_, row({ status: 'blocked' }));
    const requested = hops(ctx);
    expect(await processRecord(record(), ctx.deps)).toBe('failed');
    expect(ctx.state.error?.code).toBe('not_read');
    expect(requested).toEqual([URL_]);
  });

  it("closes the person's jobs an ok board no longer holds open, and nothing from a held one", async () => {
    const read = '2026-09-29T10:00:00Z';
    const ok = withCatalog(BOARD_URL, row({ lastCompleteAt: read }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    // gone-1 was last read before the catalog's read; newer-1 after it, by a read of the site.
    ok.deps.listedJobIds.mockResolvedValue(['gone-1', 'newer-1']);
    ok.deps.sightings.mockImplementation(
      async (_u: string, ids: string[]) =>
        new Map(
          ids.map((id) => [
            id,
            { readAt: id === 'newer-1' ? '2026-09-29T11:00:00Z' : '2026-09-29T09:00:00Z' },
          ]),
        ),
    );
    await processRecord(record(), ok.deps);
    // Dated by the catalog's read, so a later answer of that same read can open it again.
    expect(ok.deps.closeJobs).toHaveBeenCalledWith(USER, 'S1', ['gone-1'], EXPIRES_AT, read);
    expect(ok.state.source?.listedJobIds).toContain('newer-1');
    expect(ok.state.source?.listedJobIds).not.toContain('gone-1');
    // An open catalog job left out (no external ID): the answer is not the whole board.
    const partial = withCatalog(BOARD_URL, row({ lastCompleteAt: read }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    partial.catalog.jobs.mockResolvedValue([
      catalogJob('77'),
      catalogJob('x', { externalId: undefined as never }),
    ]);
    partial.deps.listedJobIds.mockResolvedValue(['gone-1']);
    await processRecord(record(), partial.deps);
    expect(partial.deps.closeJobs).not.toHaveBeenCalled();
    const held = withCatalog(BOARD_URL, row({ status: 'blocked' }), {
      answer: { boardKey: 'greenhouse:acme', held: true },
    });
    held.deps.listedJobIds.mockResolvedValue(['gone-1']);
    await processRecord(record(), held.deps);
    expect(held.deps.closeJobs).not.toHaveBeenCalled();
    const one = withCatalog(`${BOARD_URL}/jobs/77`, row(), {
      answer: { boardKey: 'greenhouse:acme', jobId: 'cat-77' },
    });
    one.deps.listedJobIds.mockResolvedValue(['gone-1']);
    await processRecord(record(), one.deps);
    expect(one.deps.closeJobs).not.toHaveBeenCalled();
  });

  it('#380: never closes a job the catalog left unread: a board promoted with one has no whole read', async () => {
    // A person's crawl of a new board saved job X; the board's first visit could not read X
    // (one of three), so the catalog does not hold it.
    const ended = boardResult(
      { status: 'new', failures: 0, tier: 'daily' },
      {
        kind: 'read',
        unchanged: false,
        changed: true,
        open: 2,
        held: 0,
        unread: { jobs: 1, listed: 3 },
      },
      new Date('2026-09-29T10:00:00Z'),
    );
    expect(ended.status).toBe('ok');
    const { lastCompleteAt: _, ...board } = row({ status: 'ok' });
    const after = withCatalog(
      BOARD_URL,
      { ...board, ...(ended.lastCompleteAt ? { lastCompleteAt: ended.lastCompleteAt } : {}) },
      { answer: { boardKey: 'greenhouse:acme' } },
    );
    after.deps.listedJobIds.mockResolvedValue(['job-x']);
    await processRecord(record(), after.deps);
    expect(after.deps.closeJobs).not.toHaveBeenCalled();
    expect(after.state.source?.listedJobIds).toContain('job-x');
    // Read with nothing unread: whole, and X is closed.
    const whole = boardResult(
      { status: 'new', failures: 0, tier: 'daily' },
      { kind: 'read', unchanged: false, changed: true, open: 2, held: 0 },
      new Date('2026-09-29T10:00:00Z'),
    );
    const read = withCatalog(BOARD_URL, row({ lastCompleteAt: whole.lastCompleteAt as string }), {
      answer: { boardKey: 'greenhouse:acme' },
    });
    read.deps.listedJobIds.mockResolvedValue(['job-x']);
    await processRecord(record(), read.deps);
    expect(read.deps.closeJobs).toHaveBeenCalled();
  });

  it('reads the posting when the one job closed since the API answered, on a board that is read', async () => {
    const ok = withCatalog(`${BOARD_URL}/jobs/77`, row(), {
      answer: { boardKey: 'greenhouse:acme', jobId: 'cat-77' },
    });
    ok.catalog.jobs.mockResolvedValue([catalogJob('77', { closedAt: 'now' })]);
    // The site is asked (here it says the posting is gone).
    await processRecord(record(), ok.deps);
    expect(ok.fetch.mock.calls.map((c) => c[0])).toContain(`${LIST}/77`);
    expect(ok.state.error?.code).toBe('not_found');
    const held = withCatalog(`${BOARD_URL}/jobs/77`, row({ status: 'blocked' }), {
      answer: { boardKey: 'greenhouse:acme', jobId: 'cat-77', held: true },
    });
    held.catalog.jobs.mockResolvedValue([catalogJob('77', { closedAt: 'now' })]);
    expect(await processRecord(record(), held.deps)).toBe('failed');
    expect(held.state.error?.code).toBe('not_seen');
    expect(held.fetch).not.toHaveBeenCalled();
  });

  it('asks for the text of a job a held board holds only as closed', async () => {
    const ctx = withCatalog(`${BOARD_URL}/jobs/77`, row({ status: 'failing' }));
    ctx.catalog.jobs.mockResolvedValue([catalogJob('77', { closedAt: 'then' })]);
    expect(await processRecord(record(), ctx.deps)).toBe('failed');
    expect(ctx.state.error?.code).toBe('not_seen');
  });

  it('keeps the newest jobs when a board holds more than a crawl keeps', async () => {
    const ctx = withCatalog(BOARD_URL, row(), { answer: { boardKey: 'greenhouse:acme' } });
    const n = CRAWL_LIMITS.maxJobs + 1;
    ctx.catalog.jobs.mockResolvedValue(
      Array.from({ length: n }, (_, i) =>
        catalogJob(String(1000 + i), {
          postedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, '0')}Z${String(i).padStart(4, '0')}`,
        }),
      ),
    );
    await processRecord(record(), ctx.deps);
    const kept = new Set(ctx.saved().map((j) => j.externalId));
    expect(kept.has('1000')).toBe(false);
  });

  it('retries, and never reads the board, while the catalog cannot be read', async () => {
    const ctx = withCatalog(BOARD_URL, undefined);
    ctx.catalog.switches.mockRejectedValue(new Error('unreadable'));
    await expect(processRecord(record(1), ctx.deps)).rejects.toBeInstanceOf(RetryLaterError);
    expect(ctx.fetch).not.toHaveBeenCalled();
    // Our own failure, not the web's: ended `internal` with the fixed message (never the AWS
    // error's text), then dead-lettered so the alarm fires.
    const last = withCatalog(BOARD_URL, undefined);
    last.catalog.board.mockRejectedValue(new Error('AccessDenied for arn:aws:iam::123:role/x'));
    await expect(processRecord(record(MAX_RECEIVES), last.deps)).rejects.toThrow();
    expect(last.state.error).toEqual({ code: 'internal', message: CRAWL_ERRORS.internal });
    expect(last.deps.delayRetry).toHaveBeenCalledWith(expect.anything(), 0);
    expect(last.fetch).not.toHaveBeenCalled();
  });
});

describe('crawl worker: a job the person brought (#385)', () => {
  const JOB = 'a'.repeat(32);
  const LINK = 'https://www.linkedin.com/jobs/view/123/';
  const TEXT = 'Build the robots that sort parcels. Five years of TypeScript, some Rust.';
  const SWITCHES: CatalogSwitches = {
    ...CATALOG_OFF,
    enabled: true,
    answers: true,
    adapters: { greenhouse: { enabled: true } },
    maxBoards: 100,
  };
  const open = (jobId: string, over: Partial<CatalogJob> = {}) =>
    ({
      boardKey: 'greenhouse:acmerobotics',
      jobId,
      title: 'Backend Engineer',
      jobUrl: `https://job-boards.greenhouse.io/acmerobotics/jobs/${jobId}`,
      locations: [{ text: 'Pune, India', city: 'Pune' }],
      contentHash: 'h',
      ...over,
    }) as CatalogJob;

  function brought(
    paste: {
      [K in keyof NonNullable<Crawl['paste']>]?: NonNullable<Crawl['paste']>[K] | undefined;
    } = {},
    catalog: {
      board?: CatalogBoard;
      jobs?: CatalogJob[];
      switches?: CatalogSwitches;
      complete?: boolean;
    } = {},
  ) {
    const ctx = setup(async () => {
      throw new Error('A brought job reads no site');
    });
    const catalogDeps = {
      switches: vi.fn(async () => catalog.switches ?? SWITCHES),
      costMode: vi.fn(async () => 'normal' as const),
      board: vi.fn(async (key: string) =>
        catalog.board && key === catalog.board.boardKey ? catalog.board : undefined,
      ),
      jobs: vi.fn(async (_key: string, jobId?: string) =>
        (catalog.jobs ?? []).filter((j) => jobId === undefined || j.jobId === jobId),
      ),
      matchCandidates: vi.fn(async (_key: string) => ({
        jobs: (catalog.jobs ?? []).filter((j) => j.closedAt === undefined),
        complete: catalog.complete ?? true,
      })),
      addBoard: vi.fn(async () => 'added' as const),
      countMissing: vi.fn(async (_site: string) => {}),
    };
    const start = ctx.deps.repo.start.getMockImplementation();
    ctx.deps.repo.start.mockImplementation(async (...args) => {
      const crawl = await start?.(...args);
      return (
        crawl &&
        ({
          ...crawl,
          url: `paste:${JOB}`,
          kind: 'paste',
          aiSource: 'platform',
          paste: {
            jobId: JOB,
            origin: 'pasted',
            title: 'Backend Engineer',
            companyName: 'Acme Robotics',
            description: TEXT,
            location: 'Pune',
            link: LINK,
            ...paste,
          },
        } as Crawl)
      );
    });
    return { ...ctx, catalog: catalogDeps, deps: { ...ctx.deps, catalog: catalogDeps } };
  }
  const saved = (deps: { saveJobs: { mock: { calls: unknown[][] } } }) =>
    (deps.saveJobs.mock.calls[0]?.[1] as JobPosting[] | undefined)?.[0];

  it('never matches another employer’s board a link names, nor another job a link names (#497)', async () => {
    const globex = {
      boardKey: 'greenhouse:acmerobotics',
      adapter: 'greenhouse',
      status: 'ok',
      name: 'Globex',
    } as CatalogBoard;
    // A link to a board, no posting: the board's own name must be the employer's.
    const board = brought(
      { link: 'https://job-boards.greenhouse.io/acmerobotics' },
      { board: globex, jobs: [open('11')] },
    );
    expect(await processRecord(record(), board.deps)).toBe('succeeded');
    expect(saved(board.deps)?.catalogRef).toBeUndefined();
    // A link to a posting with another title, on another employer's board: no match.
    const posting = brought(
      { link: 'https://job-boards.greenhouse.io/acmerobotics/jobs/11' },
      { board: globex, jobs: [open('11', { title: 'Sales Director' })] },
    );
    // The link's posting, whatever its catalog ID.
    posting.catalog.jobs.mockImplementation(async (_k, id) => [
      open(id ?? '11', { title: 'Sales Director' }),
    ]);
    expect(await processRecord(record(), posting.deps)).toBe('succeeded');
    expect(saved(posting.deps)?.catalogRef).toBeUndefined();
    // The same posting with its own title still matches, whatever the board's name.
    const same = brought(
      { link: 'https://job-boards.greenhouse.io/acmerobotics/jobs/11' },
      { board: globex, jobs: [open('11')] },
    );
    same.catalog.jobs.mockImplementation(async (_k, id) => [open(id ?? '11')]);
    expect(await processRecord(record(), same.deps)).toBe('succeeded');
    expect(saved(same.deps)?.catalogRef).toEqual({
      boardKey: 'greenhouse:acmerobotics',
      jobId: same.catalog.jobs.mock.calls[0]?.[1],
    });
  });

  it('never matches a catalog job past its ttl (#497)', async () => {
    const acme = {
      boardKey: 'greenhouse:acmerobotics',
      adapter: 'greenhouse',
      status: 'ok',
      name: 'Acme Robotics',
    } as CatalogBoard;
    const { deps } = brought({ link: undefined }, { board: acme, jobs: [open('11', { ttl: 1 })] });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(saved(deps)?.catalogRef).toBeUndefined();
  });

  it('treats a board too large to read within its pages as unchecked', async () => {
    const acme = {
      boardKey: 'greenhouse:acmerobotics',
      adapter: 'greenhouse',
      status: 'ok',
      name: 'Acme Robotics',
    } as CatalogBoard;
    const { deps, catalog } = brought(
      { link: undefined },
      { board: acme, jobs: [open('11')], complete: false },
    );
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(saved(deps)?.catalogRef).toBeUndefined();
    expect(saved(deps)?.matchUnchecked).toBe(true);
    expect(catalog.countMissing).not.toHaveBeenCalled();
  });

  it('counts no missing site for a link to a board an adapter reads', async () => {
    const { deps, catalog } = brought({
      link: 'https://job-boards.greenhouse.io/acmerobotics/jobs/99',
    });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(catalog.countMissing).not.toHaveBeenCalled();
  });

  it('keeps the person’s own words as typed, never read as markup', async () => {
    const { deps } = brought({
      title: 'Engineer <Backend Platform>',
      companyName: 'R&amp;D   Labs',
      location: '<Remote>',
    });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(saved(deps)).toMatchObject({
      title: 'Engineer <Backend Platform>',
      companyName: 'R&amp;D Labs',
      locations: [{ text: '<Remote>' }],
    });
  });

  it('saves the pasted text as the person’s job, reads no site, and counts its site when nothing matches', async () => {
    const { state, deps, fetch, catalog } = brought();
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(fetch).not.toHaveBeenCalled();
    expect(deps.storePage).not.toHaveBeenCalled();
    const job = saved(deps);
    expect(job).toMatchObject({
      jobId: JOB,
      dedupeKey: 'brought:acme robotics|backend engineer|pune',
      title: 'Backend Engineer',
      jobUrl: LINK,
      companyKey: 'name:acme-robotics',
      companyName: 'Acme Robotics',
      locations: [{ text: 'Pune' }],
      description: TEXT,
      extraction: { method: 'pasted', version: 1 },
      origin: 'pasted',
      // Always shown: the person chose it.
      fit: { filter: { state: 'candidate', reasons: ['brought'] }, limitState: 'counted' },
    });
    expect(job?.catalogRef).toBeUndefined();
    expect(job?.applyUrl).toBeUndefined();
    expect(state).toMatchObject({
      status: 'succeeded',
      extraction: { outcome: 'read', method: 'pasted' },
      source: { kind: 'pasted', lastFound: 1 },
      audit: ['crawl.succeeded'],
    });
    // It is scored as a search's candidates are.
    expect(deps.repo.finish.mock.calls[0]?.[1]).toMatchObject({ candidates: [JOB] });
    // Looked on the slug platforms by the employer's name; LinkedIn is counted, not the person.
    expect(catalog.board).toHaveBeenCalledWith('greenhouse:acmerobotics', expect.anything());
    expect(catalog.countMissing).toHaveBeenCalledTimes(1);
    expect(catalog.countMissing).toHaveBeenCalledWith('linkedin.com');
  });

  it('matches the same job in the catalog by employer, title and place, and counts nothing', async () => {
    const board = {
      boardKey: 'greenhouse:acmerobotics',
      adapter: 'greenhouse',
      status: 'ok',
      name: 'Acme Robotics',
    };
    const { deps, catalog } = brought(
      {},
      {
        board: board as CatalogBoard,
        jobs: [
          open('11', { applyUrl: 'https://job-boards.greenhouse.io/acmerobotics/jobs/11/apply' }),
          open('12', { locations: [{ text: 'Austin, TX', city: 'Austin' }] }),
        ],
      },
    );
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(saved(deps)).toMatchObject({
      jobUrl: LINK,
      applyUrl: 'https://job-boards.greenhouse.io/acmerobotics/jobs/11/apply',
      catalogRef: { boardKey: 'greenhouse:acmerobotics', jobId: '11' },
      origin: 'pasted',
    });
    expect(catalog.countMissing).not.toHaveBeenCalled();
  });

  it('never matches a board found by name that is another employer’s', async () => {
    const board = {
      boardKey: 'greenhouse:acmerobotics',
      adapter: 'greenhouse',
      status: 'ok',
      name: 'Acme Foods',
    };
    const { deps, catalog } = brought({}, { board: board as CatalogBoard, jobs: [open('11')] });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(saved(deps)?.catalogRef).toBeUndefined();
    expect(catalog.jobs).not.toHaveBeenCalled();
    expect(catalog.countMissing).toHaveBeenCalledWith('linkedin.com');
  });

  it('counts a site once per job: bringing the same job again counts nothing', async () => {
    const { deps, catalog } = brought();
    deps.saveJobs.mockResolvedValue({ found: 1, created: 0, updated: 1 });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(catalog.countMissing).not.toHaveBeenCalled();
    // A retry of the crawl that made it still counts it (made here, not new now).
    const retried = brought();
    retried.deps.saveJobs.mockResolvedValue({ found: 1, created: 0, updated: 0, madeHere: 1 });
    expect(await processRecord(record(), retried.deps)).toBe('succeeded');
    expect(retried.catalog.countMissing).toHaveBeenCalledTimes(1);
  });

  it('keeps a text-only job with no link, and counts no site for it', async () => {
    const { deps, catalog } = brought({ link: undefined, location: undefined });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    const job = saved(deps);
    expect(job?.jobUrl).toBeUndefined();
    expect(job?.dedupeKey).toBe('brought:acme robotics|backend engineer|');
    expect(job?.locations).toEqual([]);
    expect(catalog.countMissing).not.toHaveBeenCalled();
  });

  it('gives nothing out while the catalog does not answer people or the adapter is off', async () => {
    const board = {
      boardKey: 'greenhouse:acmerobotics',
      adapter: 'greenhouse',
      status: 'ok',
      name: 'Acme Robotics',
    } as CatalogBoard;
    for (const switches of [
      { ...SWITCHES, answers: false },
      { ...SWITCHES, adapters: {} },
    ]) {
      const ctx = brought({}, { board, jobs: [open('11')], switches });
      expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
      expect(saved(ctx.deps)?.catalogRef).toBeUndefined();
    }
  });

  it('saves the job unmatched, and counts nothing, while the catalog is off or cannot be read', async () => {
    const off = brought({}, { switches: CATALOG_OFF });
    expect(await processRecord(record(), off.deps)).toBe('succeeded');
    expect(off.catalog.board).not.toHaveBeenCalled();
    expect(off.catalog.countMissing).not.toHaveBeenCalled();
    // Not looked: a match it already has is kept.
    expect(saved(off.deps)?.matchUnchecked).toBe(true);
    const down = brought();
    down.catalog.board.mockRejectedValue(new Error('throttled'));
    expect(await processRecord(record(), down.deps)).toBe('succeeded');
    expect(saved(down.deps)?.catalogRef).toBeUndefined();
    expect(down.catalog.countMissing).not.toHaveBeenCalled();
  });

  it('keeps an assistant’s hand-over as `agent` (#386)', async () => {
    const { deps, state } = brought({ origin: 'agent' });
    expect(await processRecord(record(), deps)).toBe('succeeded');
    expect(saved(deps)).toMatchObject({ origin: 'agent', extraction: { method: 'agent' } });
    expect(state.extraction).toMatchObject({ method: 'agent' });
  });
});

describe('withTextSponsorship (#399)', () => {
  const posting = (over: Record<string, unknown>) =>
    ({
      jobId: 'a'.repeat(32),
      dedupeKey: 'ats:greenhouse:acme:1',
      title: 'Backend Engineer',
      companyKey: 'greenhouse:acme',
      locations: [],
      contentHash: 'h',
      extraction: { method: 'ats_feed', version: 1 },
      ...over,
    }) as Parameters<typeof withTextSponsorship>[0][number];

  it('reads a crawled description’s word, and leaves a silent one as it was', () => {
    const [refuses, silent, none] = withTextSponsorship([
      posting({ description: 'We are not able to offer visa sponsorship for this role.' }),
      posting({ description: 'Build the robots.' }),
      posting({}),
    ]);
    expect(refuses).toMatchObject({ sponsorshipText: 'not_offered', sponsorshipTextRead: true });
    // Read and silent: a stored word goes (the save removes it).
    expect(silent).not.toHaveProperty('sponsorshipText');
    expect(silent?.sponsorshipTextRead).toBe(true);
    // No description: nothing read, a stored word stays.
    expect(none).not.toHaveProperty('sponsorshipTextRead');
  });

  it('on a cut description, keeps a word it says but never clears a stored one', () => {
    const silent = posting({ description: 'Build the robots.', descriptionTruncated: true });
    expect(withTextSponsorship([silent])[0]).not.toHaveProperty('sponsorshipTextRead');
    const says = posting({
      description: 'We are unable to sponsor visas. Build the robots.',
      descriptionTruncated: true,
    });
    expect(withTextSponsorship([says])[0]).toMatchObject({ sponsorshipText: 'not_offered' });
    expect(withTextSponsorship([says])[0]).not.toHaveProperty('sponsorshipTextRead');
  });

  it('never reads again a posting whose text was read (a catalog answer, a brought job)', () => {
    const answer = posting({
      description: 'Visa sponsorship is available.',
      sponsorshipTextRead: true,
    });
    expect(withTextSponsorship([answer])[0]).toBe(answer);
  });
});

describe('crawl worker: Workday held until its adapter is on (#498, #503)', () => {
  const WD_HOST = 'acme.wd5.myworkdayjobs.com';
  const WD_BOARD = `https://${WD_HOST}/External`;
  const WD_ON: CatalogSwitches = {
    ...CATALOG_OFF,
    enabled: true,
    adapters: { workday: { enabled: true } },
    maxBoards: 100,
  };
  const WD_OFF: CatalogSwitches = { ...WD_ON, adapters: {} };
  const workdayList = readFileSync(
    new URL('../../../packages/catalog/test/fixtures/workday-list.json', import.meta.url),
    'utf8',
  );
  type Hook = (url: URL, hop: { pageRequested: boolean }) => Promise<void>;
  type Switches = CatalogSwitches | 'unreadable' | 'no catalog';

  /**
   * A crawl of `url`. The fake fetcher asks `beforeHop` of every hop before it goes out, as the
   * real one does (fetcher.test.ts checks that), and records each request that went out.
   * `redirectTo`: URL_ redirects there. `embed`: URL_'s page embeds that board.
   */
  function crawlOf(
    url: string,
    switches: Switches,
    leads: { redirectTo?: string; embed?: string } = {},
  ) {
    const requested: string[] = [];
    const ctx = setup();
    ctx.deps.newFetcher.mockImplementation((beforeHop?: Hook) => async (u: string) => {
      await beforeHop?.(new URL(u), { pageRequested: false });
      requested.push(u);
      if (u === URL_ && leads.redirectTo !== undefined) {
        await beforeHop?.(new URL(leads.redirectTo), { pageRequested: true });
        requested.push(leads.redirectTo);
        return page({ url: leads.redirectTo });
      }
      if (u === URL_) {
        const html = `<html><body><iframe src="${leads.embed ?? ''}"></iframe></body></html>`;
        return page({ body: new TextEncoder().encode(html) });
      }
      if (new URL(u).hostname === WD_HOST) {
        return page({
          url: u,
          contentType: 'application/json',
          body: new TextEncoder().encode(workdayList),
        });
      }
      throw new FetchError('not_found', false);
    });
    const start = ctx.deps.repo.start.getMockImplementation();
    ctx.deps.repo.start.mockImplementation(async (...args) => {
      const crawl = await start?.(...args);
      return crawl && ({ ...crawl, url } as Crawl);
    });
    const read = vi.fn(async () => {
      if (switches === 'unreadable') throw new Error('SSM is not answering');
      return switches === 'no catalog' ? CATALOG_OFF : switches;
    });
    const catalog = {
      switches: read,
      costMode: vi.fn(async () => 'normal' as const),
      board: vi.fn(async (_key: string) => undefined),
      jobs: vi.fn(async (_key: string) => [] as CatalogJob[]),
      matchCandidates: vi.fn(async (_key: string) => ({ jobs: [], complete: true })),
      addBoard: vi.fn(async () => 'added' as const),
      countMissing: vi.fn(async (_site: string) => {}),
    } satisfies CrawlCatalogDeps;
    const deps = switches === 'no catalog' ? ctx.deps : { ...ctx.deps, catalog };
    const toWorkday = () =>
      requested.filter((u) => /myworkday(jobs|site)\.com$/.test(new URL(u).host));
    return { ...ctx, deps, requested, toWorkday, read };
  }

  const NEVER_READ = { code: 'never_read', message: CRAWL_ERRORS.never_read };
  const HELD = [
    ['off', WD_OFF],
    ['unreadable', 'unreadable'],
    ['missing (no catalog)', 'no catalog'],
  ] as const;

  it.each(HELD)(
    'refuses the redirect hop to a Workday host before it goes out (switches %s)',
    async (_why, switches) => {
      for (const target of [WD_BOARD, 'https://wd3.myworkdaysite.com/recruiting/acme/External']) {
        const ctx = crawlOf(URL_, switches, { redirectTo: target });
        expect(await processRecord(record(), ctx.deps)).toBe('failed');
        expect(ctx.state.error).toEqual(NEVER_READ);
        // The employer's own page only: no request to any Workday host.
        expect(ctx.requested).toEqual([URL_]);
      }
    },
  );

  it.each(HELD)(
    'never follows a Workday board a page embeds (switches %s)',
    async (_why, switches) => {
      const ctx = crawlOf(URL_, switches, { embed: `${WD_BOARD}/job/Pune/Engineer_JR1` });
      expect(await processRecord(record(), ctx.deps)).toBe('failed');
      expect(ctx.state.error).toEqual(NEVER_READ);
      expect(ctx.requested).toEqual([URL_]);
    },
  );

  it.each(HELD)(
    'never reads a Workday link that reached the worker (a list company, an older crawl; switches %s)',
    async (_why, switches) => {
      const ctx = crawlOf(WD_BOARD, switches);
      expect(await processRecord(record(), ctx.deps)).toBe('failed');
      expect(ctx.state.error).toEqual(NEVER_READ);
      expect(ctx.requested).toEqual([]);
    },
  );

  it('reads every path again once the Workday adapter is on, with no deploy', async () => {
    for (const ctx of [
      crawlOf(URL_, WD_ON, { redirectTo: WD_BOARD }),
      crawlOf(URL_, WD_ON, { embed: WD_BOARD }),
      crawlOf(WD_BOARD, WD_ON),
    ]) {
      expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
      expect(ctx.toWorkday().length).toBeGreaterThan(0);
      expect(ctx.deps.saveJobs.mock.calls[0]?.[1]).toHaveLength(3);
    }
  });

  it('reads no switch for a crawl that reaches no Workday host', async () => {
    const ctx = crawlOf(URL_, WD_ON);
    expect(await processRecord(record(), ctx.deps)).toBe('succeeded');
    expect(ctx.read).not.toHaveBeenCalled();
  });
});
