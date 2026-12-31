import {
  type Document,
  type GeneratedDocument,
  type JobSummaryItem,
  type Search,
  TailoringAllowanceError,
  TailoringBusyError,
} from '@jobdeputy/db';
import {
  COVER_LETTER_ERRORS,
  coverLetterKeys,
  DEFAULT_CRAWL_LIMITS,
  DEFAULT_PREMIUM_LIMITS,
  type StructuredResume,
  TAILORING_EDITS_PER_MONTH,
  TAILORING_OWN_KEY_RUNS_PER_MONTH,
  TAILORING_STALE_MS,
  tailoringKeys,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { coverLetterView } from '../src/cover-letters.js';
import { unlistedNow } from '../src/listed-jobs.js';
import {
  route,
  TAILORING_JOBS,
  type TailoringDeps,
  tailoringView,
  waitingForReview,
} from '../src/tailoring.js';

const NOW = new Date('2026-11-22T06:00:00.000Z');
const DOC = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const BASE = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E';
const job = (n: number) => `${String(n).repeat(32)}`.slice(0, 32);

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

const post = (body: unknown) => event('POST /me/tailorings', { body: JSON.stringify(body) });

/** #74: the same request from a premium user (HTTP API passes the groups as one string). */
function asPremium(e: APIGatewayProxyEventV2WithJWTAuthorizer) {
  const claims = e.requestContext.authorizer.jwt.claims as Record<string, unknown>;
  claims['cognito:groups'] = '[integration-tests premium]';
  return e;
}

function version(over: Partial<GeneratedDocument> = {}): GeneratedDocument {
  return {
    userId: 'user-a',
    documentId: DOC,
    type: 'document',
    kind: 'resume',
    origin: 'generated',
    status: 'queued',
    title: 'Résumé for Acme',
    companyKey: 'greenhouse:acme',
    companyName: 'Acme',
    jobIds: [job(1)],
    baseDocumentId: BASE,
    aiSource: 'platform',
    platformRun: true,
    tailoring: { calls: 0, attempts: 0 },
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    schemaVersion: 1,
    ...over,
  };
}

const uploaded = (over: Partial<Document> = {}) =>
  ({
    documentId: BASE,
    isDefault: true,
    status: 'ready',
    eTag: 'etag-now',
    parsed: { textS3Key: 'k', charCount: 10, noText: false, truncated: false },
    ...over,
  }) as Document;

const summary = (id: string, over: Partial<JobSummaryItem> = {}) =>
  ({
    jobId: id,
    title: 'Engineer',
    companyName: 'Acme',
    companyKey: 'greenhouse:acme',
    status: 'new',
    ...over,
  }) as JobSummaryItem;

const RESUME: StructuredResume = {
  contact: { name: 'Sam Example', links: [] },
  skills: [],
  experience: [{ id: 'e1', employer: 'Acme', title: 'Dev', bullets: [] }],
  education: [],
  certifications: [],
  projects: [],
};

function setup(over: Partial<TailoringDeps> = {}) {
  const runs = {
    request: vi.fn(async (doc: Parameters<TailoringDeps['runs']['request']>[0]) =>
      version({ ...doc, status: 'queued' }),
    ),
    list: vi.fn(async (): Promise<GeneratedDocument[]> => []),
    listLetters: vi.fn(async (): Promise<GeneratedDocument[]> => []),
    get: vi.fn(async (): Promise<GeneratedDocument | undefined> => undefined),
    platformRunsUsed: vi.fn(async () => 2),
    useDraft: vi.fn(async () => NOW.toISOString()),
    setApproval: vi.fn(async (..._: Parameters<TailoringDeps['runs']['setApproval']>) => true),
  };
  const deps: TailoringDeps = {
    runs,
    answers: { request: vi.fn() },
    documents: { list: vi.fn(async () => [uploaded()]) },
    shown: {
      get: vi.fn(async () => ({
        version: 1,
        shown: { [job(2)]: { p: 50, s: 60 }, [job(1)]: { p: 50, s: 90 }, [job(3)]: { p: 50 } },
      })),
    },
    limits: vi.fn(async () => DEFAULT_CRAWL_LIMITS),
    companyJobsLimit: vi.fn(async () => 10),
    unlisted: vi.fn(async () => () => []),
    jobs: {
      getSummaries: vi.fn(async (_: string, ids: string[]) => ids.map((id) => summary(id))),
    },
    keys: { status: vi.fn(async () => undefined), getSettings: vi.fn(async () => undefined) },
    readFile: vi.fn(async () => JSON.stringify(RESUME)),
    presignDownload: vi.fn(async (key: string, name: string) => `https://s3/${key}?name=${name}`),
    allowTestProvider: true,
    newId: () => DOC,
    now: () => NOW,
    isBeingDeleted: async () => false,
    audit: (name, entity, summaryText, detail) => ({
      table: 'audit',
      entry: {
        auditId: 'a1',
        name,
        entity,
        actor: 'user',
        summary: summaryText,
        ...(detail ? { detail } : {}),
      },
    }),
    ...over,
  };
  return { deps, runs };
}

const body = (res: { body: string }) => JSON.parse(res.body);

describe('POST /me/tailorings', () => {
  it('queues a version for the company’s best shown jobs on the default résumé (202)', async () => {
    const { deps, runs } = setup();
    const res = await route(post({ companyKey: 'greenhouse:acme' }), deps);
    expect(res.statusCode).toBe(202);
    expect(runs.request).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-a',
        documentId: DOC,
        companyKey: 'greenhouse:acme',
        companyName: 'Acme',
        // Scored first, best score first.
        jobIds: [job(1), job(2), job(3)],
        baseDocumentId: BASE,
        aiSource: 'platform',
        platformRun: true,
      }),
      expect.objectContaining({ entry: expect.objectContaining({ name: 'tailoring.requested' }) }),
      {
        perMonth: DEFAULT_CRAWL_LIMITS.platformTailoringsPerMonth,
        staleMs: TAILORING_STALE_MS,
        ownPerMonth: TAILORING_OWN_KEY_RUNS_PER_MONTH,
      },
    );
    expect(body(res).tailoring).toMatchObject({ documentId: DOC, status: 'queued' });
  });

  it('titles a version by its board when its jobs name no company (#1173)', async () => {
    const { deps, runs } = setup({
      jobs: {
        getSummaries: async (_, ids) =>
          ids.map((id) => {
            const { companyName: _name, ...unnamed } = summary(id);
            return { ...unnamed, companyKey: 'ashby:openai' };
          }),
      },
    });
    const res = await route(post({ companyKey: 'ashby:openai' }), deps);
    expect(res.statusCode).toBe(202);
    const asked = runs.request.mock.calls[0]?.[0];
    expect(asked).toMatchObject({ title: 'Résumé for OpenAI', companyKey: 'ashby:openai' });
    // Stored as the listing gives it: none.
    expect(asked).not.toHaveProperty('companyName');
  });

  it(`takes at most ${TAILORING_JOBS} jobs, leaving out closed and hidden ones`, async () => {
    const shown = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((n) => [job(n), { p: 100 - n }]));
    const { deps, runs } = setup({
      shown: { get: async () => ({ version: 1, shown }) },
      jobs: {
        getSummaries: async (_, ids) =>
          ids.map((id) =>
            summary(id, {
              ...(id === job(1) ? { closedAt: NOW.toISOString() } : {}),
              ...(id === job(2)
                ? {
                    filter: {
                      state: 'not_relevant',
                      roleIds: [],
                      reasons: [],
                      priority: 0,
                      version: 1,
                    },
                  }
                : {}),
              ...(id === job(3) ? { limitState: 'over_limit' } : {}),
              // #1037: the best one, put aside by the person.
              ...(id === job(0) ? { putAside: { at: NOW.toISOString() } } : {}),
            }),
          ),
      },
    });
    await route(post({ companyKey: 'greenhouse:acme' }), deps);
    expect(runs.request.mock.calls[0]?.[0].jobIds).toEqual([job(4), job(5), job(6)]);
  });

  it('takes only the jobs Matches lists: none the settings leave out now (#1036)', async () => {
    const getSearch = vi.fn(async () => ({ payStatedOnly: true }) as Search);
    const pay = { salary: { min: 90_000, currency: 'USD', period: 'year' as const } };
    const { deps, runs } = setup({
      companyJobsLimit: async () => 1,
      unlisted: unlistedNow({ preferences: { getSearch }, now: () => NOW }),
      jobs: {
        getSummaries: async (_, ids) => ids.map((id) => summary(id, id === job(1) ? {} : pay)),
      },
    });
    await route(post({ companyKey: 'greenhouse:acme' }), deps);
    expect(getSearch).toHaveBeenCalledWith('user-a');
    // The best (job 1) states no pay: the next one has its place.
    expect(runs.request.mock.calls[0]?.[0].jobIds).toEqual([job(2)]);

    const none = setup({
      unlisted: unlistedNow({
        preferences: { getSearch: async () => ({ excludeCompanies: ['ACME Inc'] }) as Search },
        now: () => NOW,
      }),
    });
    const res = await route(post({ companyKey: 'greenhouse:acme' }), none.deps);
    expect([res.statusCode, body(res).code]).toEqual([422, 'no_jobs']);
  });

  it('never takes more jobs than the user sees per company', async () => {
    const { deps, runs } = setup({ companyJobsLimit: async () => 1 });
    await route(post({ companyKey: 'greenhouse:acme' }), deps);
    expect(runs.request.mock.calls[0]?.[0].jobIds).toEqual([job(1)]);
  });

  it('uses the user’s default AI source, and refuses none or a key that does not work', async () => {
    const own = setup({
      keys: {
        status: async () => 'valid' as const,
        getSettings: async () => ({ defaultSource: 'stub' }) as never,
      },
    });
    await route(post({ companyKey: 'greenhouse:acme' }), own.deps);
    expect(own.runs.request.mock.calls[0]?.[0]).toMatchObject({
      aiSource: 'stub',
      platformRun: false,
    });

    const none = await route(
      post({ companyKey: 'greenhouse:acme', aiSource: 'none' }),
      setup().deps,
    );
    expect(none.statusCode).toBe(422);
    expect(body(none).code).toBe('model_needed');

    const broken = setup({
      keys: {
        status: async () => 'invalid' as const,
        getSettings: async () => undefined,
      },
    });
    const invalid = await route(
      post({ companyKey: 'greenhouse:acme', aiSource: 'stub' }),
      broken.deps,
    );
    expect(invalid.statusCode).toBe(422);
    // A code the app links to the AI model page by, as the searches API's.
    expect(body(invalid).code).toBe('ai-key-not-usable');
    const missing = await route(
      post({ companyKey: 'greenhouse:acme', aiSource: 'stub' }),
      setup().deps,
    );
    expect(missing.statusCode).toBe(422);
    expect(body(missing).code).toBe('ai-key-not-usable');
  });

  it('refuses without a usable default résumé, or without shown jobs (422, with a code)', async () => {
    for (const docs of [
      [],
      [uploaded({ isDefault: false })],
      [uploaded({ status: 'processing' })],
      [uploaded({ parsed: { textS3Key: 'k', charCount: 0, noText: true, truncated: false } })],
    ]) {
      const res = await route(
        post({ companyKey: 'x' }),
        setup({ documents: { list: async () => docs } }).deps,
      );
      expect(res.statusCode).toBe(422);
      expect(body(res).code).toBe('no_resume');
    }
    const empty = setup({ shown: { get: async () => ({ version: 0, shown: {} }) } });
    const res = await route(post({ companyKey: 'x' }), empty.deps);
    expect(body(res).code).toBe('no_jobs');
    expect(empty.runs.request).not.toHaveBeenCalled();
  });

  it('starts no tailoring while the platform is paused (#275)', async () => {
    const paused = setup();
    vi.mocked(paused.deps.limits).mockResolvedValueOnce({
      ...DEFAULT_CRAWL_LIMITS,
      costMode: 'paused',
    });
    const res = await route(post({ companyKey: 'greenhouse:acme' }), paused.deps);
    expect(res.statusCode).toBe(429);
    expect(body(res).code).toBe('cost-paused');
    expect(paused.runs.request).not.toHaveBeenCalled();
  });

  it('answers 429 with retry-after when the free allowance is used up, 409 while one runs', async () => {
    const used = setup();
    used.runs.request.mockRejectedValueOnce(new TailoringAllowanceError());
    const res = await route(post({ companyKey: 'greenhouse:acme' }), used.deps);
    expect(res.statusCode).toBe(429);
    expect(body(res).code).toBe('tailoring_allowance');
    // 2026-12-01T00:00Z is 8 days and 18 hours after NOW.
    expect(res.headers['retry-after']).toBe(String(8 * 86_400 + 18 * 3_600));

    const busy = setup();
    busy.runs.request.mockRejectedValueOnce(new TailoringBusyError(DOC));
    const conflict = await route(post({ companyKey: 'greenhouse:acme' }), busy.deps);
    expect(conflict.statusCode).toBe(409);
    expect(body(conflict).code).toBe('tailoring_busy');
  });

  it.each([
    ['a résumé', () => post({ companyKey: 'greenhouse:acme', aiSource: 'openai' })],
    [
      'a letter',
      () =>
        event('POST /me/cover-letters', {
          body: JSON.stringify({ jobId: job(1), aiSource: 'openai' }),
        }),
    ],
  ])(
    'refuses %s past the month’s own-key runs, and says when more come (#212)',
    async (_, asked) => {
      const { deps, runs } = setup();
      vi.mocked(deps.keys.status).mockResolvedValue('valid');
      runs.request.mockRejectedValueOnce(new TailoringAllowanceError());
      const res = await route(asked(), deps);
      expect(runs.request).toHaveBeenCalledWith(
        expect.objectContaining({ aiSource: 'openai', platformRun: false }),
        expect.anything(),
        expect.objectContaining({ ownPerMonth: TAILORING_OWN_KEY_RUNS_PER_MONTH }),
      );
      expect(res.statusCode).toBe(429);
      expect(body(res)).toMatchObject({
        code: 'own_key_limit',
        detail: `You can make ${TAILORING_OWN_KEY_RUNS_PER_MONTH} résumés and cover letters a month with your own AI key. You can make more from 2026-12-01T00:00:00.000Z.`,
      });
      expect(res.headers['retry-after']).toBe(String(8 * 86_400 + 18 * 3_600));
    },
  );

  it('gives a premium user the premium allowance, and says the number in the refusal', async () => {
    const { deps, runs } = setup();
    await route(asPremium(post({ companyKey: 'greenhouse:acme' })), deps);
    expect(runs.request).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      perMonth: DEFAULT_PREMIUM_LIMITS.platformTailoringsPerMonth,
      staleMs: TAILORING_STALE_MS,
      ownPerMonth: TAILORING_OWN_KEY_RUNS_PER_MONTH,
    });

    // The admin's own premium value wins over the built-in one.
    vi.mocked(deps.limits).mockResolvedValueOnce({
      ...DEFAULT_CRAWL_LIMITS,
      premium: { ...DEFAULT_PREMIUM_LIMITS, platformTailoringsPerMonth: 40 },
    });
    runs.request.mockRejectedValueOnce(new TailoringAllowanceError());
    const res = await route(asPremium(post({ companyKey: 'greenhouse:acme' })), deps);
    expect(res.statusCode).toBe(429);
    expect(body(res).detail).toContain('(40 a month)');
  });

  it('validates the body', async () => {
    const { deps } = setup();
    expect((await route(post({}), deps)).statusCode).toBe(400);
    expect((await route(post({ companyKey: 'a', extra: 1 }), deps)).statusCode).toBe(400);
    expect((await route(event('POST /me/tailorings', { body: 'not json' }), deps)).statusCode).toBe(
      400,
    );
  });

  it('refuses writes while the account is being deleted, and callers without a token', async () => {
    const { deps } = setup({ isBeingDeleted: async () => true });
    expect((await route(post({ companyKey: 'a' }), deps)).statusCode).toBe(410);
    expect((await route(event('GET /me/tailorings', {}, null), deps)).statusCode).toBe(401);
  });
});

describe('GET /me/tailorings', () => {
  it('lists a company’s versions with the free allowance', async () => {
    const { deps, runs } = setup();
    runs.list.mockResolvedValueOnce([version()]);
    const res = await route(
      event('GET /me/tailorings', { queryStringParameters: { companyKey: 'greenhouse:acme' } }),
      deps,
    );
    expect(res.statusCode).toBe(200);
    expect(runs.list).toHaveBeenCalledWith('user-a', 'greenhouse:acme');
    expect(body(res)).toEqual({
      tailorings: [expect.objectContaining({ documentId: DOC, status: 'queued' })],
      allowance: {
        used: 2,
        perMonth: DEFAULT_CRAWL_LIMITS.platformTailoringsPerMonth,
        nextAt: '2026-12-01T00:00:00.000Z',
      },
    });
    expect((await route(event('GET /me/tailorings'), deps)).statusCode).toBe(400);
  });

  it('leaves an assistant’s drafts out unless asked for, the allowance unchanged (#273)', async () => {
    const DRAFT_ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C9Z';
    const versions = () => [
      version({
        documentId: DRAFT_ID,
        status: 'ready',
        tailoring: { calls: 0, attempts: 0, agent: { grantId: 'G1', platform: 'claude' } },
      }),
      version({ status: 'ready' }),
    ];
    const list = async (query: Record<string, string>) => {
      const { deps, runs } = setup();
      runs.list.mockResolvedValueOnce(versions());
      return body(await route(event('GET /me/tailorings', { queryStringParameters: query }), deps));
    };
    const ids = (b: { tailorings: { documentId: string }[] }) =>
      b.tailorings.map((t) => t.documentId);
    // By default (the web app, the extension): the newest ready one is the person's own.
    const plain = await list({ companyKey: 'greenhouse:acme' });
    expect(ids(plain)).toEqual([DOC]);
    const withDrafts = await list({ companyKey: 'greenhouse:acme', drafts: 'include' });
    expect(ids(withDrafts)).toEqual([DRAFT_ID, DOC]);
    expect(withDrafts.tailorings[0]).toMatchObject({ draftedBy: 'claude' });
    expect(withDrafts.allowance).toEqual(plain.allowance);
    // Only the one value.
    const { deps } = setup();
    const bad = await route(
      event('GET /me/tailorings', {
        queryStringParameters: { companyKey: 'greenhouse:acme', drafts: 'yes' },
      }),
      deps,
    );
    expect(bad.statusCode).toBe(400);
  });

  it('shows a premium user the premium allowance', async () => {
    const { deps } = setup();
    const res = await route(
      asPremium(
        event('GET /me/tailorings', { queryStringParameters: { companyKey: 'greenhouse:acme' } }),
      ),
      deps,
    );
    expect(body(res).allowance.perMonth).toBe(DEFAULT_PREMIUM_LIMITS.platformTailoringsPerMonth);
  });
});

describe('GET /me/tailorings/{documentId}', () => {
  const get = () =>
    event('GET /me/tailorings/{documentId}', { pathParameters: { documentId: DOC } });

  it('shows a ready version with its résumé and both downloads, no storage keys', async () => {
    const { deps, runs } = setup();
    runs.get.mockResolvedValueOnce(
      version({
        status: 'ready',
        s3Key: tailoringKeys('user-a', DOC).pdf,
        fileName: 'Sam Example – Acme.pdf',
        sizeBytes: 1000,
        tailoring: {
          calls: 3,
          attempts: 1,
          result: 'partial',
          coverage: 0.95,
          scores: [
            { jobId: job(1), base: 55, tailored: 70, missingProven: [], missingUnproven: ['AWS'] },
          ],
          finishedAt: NOW.toISOString(),
        },
      }),
    );
    const res = await route(get(), deps);
    const view = body(res);
    expect(view).toMatchObject({
      status: 'ready',
      result: 'partial',
      coverage: 0.95,
      fileName: 'Sam Example – Acme.pdf',
      resume: RESUME,
      downloads: {
        pdf: `https://s3/${tailoringKeys('user-a', DOC).pdf}?name=Sam Example – Acme.pdf`,
        docx: `https://s3/${tailoringKeys('user-a', DOC).docx}?name=Sam Example – Acme.docx`,
      },
    });
    // Storage keys appear only inside the signed links.
    const { downloads: _, ...rest } = view;
    expect(JSON.stringify(rest)).not.toContain('derived/');
  });

  it('is 404 for a missing version, 400 for a bad ID', async () => {
    const { deps } = setup();
    expect((await route(get(), deps)).statusCode).toBe(404);
    expect(
      (
        await route(
          event('GET /me/tailorings/{documentId}', { pathParameters: { documentId: 'x' } }),
          deps,
        )
      ).statusCode,
    ).toBe(400);
  });
});

describe('POST /me/tailorings/{documentId}/edits (#124)', () => {
  const FROM = '01J8ZQ4Y3N5W6X7Y8Z9A0B1FRM';
  const post = (payload: unknown) =>
    event('POST /me/tailorings/{documentId}/edits', {
      pathParameters: { documentId: FROM },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    });
  const ready = () =>
    version({
      documentId: FROM,
      status: 'ready',
      aiSource: 'platform',
      platformRun: true,
      tailoring: { calls: 3, attempts: 1, baseETag: 'etag-1' },
    });
  const edited = { ...RESUME, summary: 'My own words.' };

  it('makes a new version of the company’s from the edit, not counted, taking the lock', async () => {
    const { deps, runs } = setup();
    runs.get.mockResolvedValueOnce(ready());
    const res = await route(post({ resume: edited }), deps);
    expect(res.statusCode).toBe(202);
    expect(body(res).tailoring).toMatchObject({ documentId: DOC, status: 'queued' });
    const [doc, audit, limits, start] = runs.request.mock.calls[0] as unknown as [
      Record<string, unknown>,
      { entry: { name: string } },
      unknown,
      Record<string, unknown>,
    ];
    expect(doc).toMatchObject({
      documentId: DOC,
      kind: 'resume',
      companyKey: ready().companyKey,
      jobIds: ready().jobIds,
      baseDocumentId: ready().baseDocumentId,
      aiSource: 'platform',
      // Never counted: no model call is made.
      platformRun: false,
    });
    expect(audit.entry.name).toBe('tailoring.edited');
    // Never a free run, always its own cap.
    expect(limits).toEqual({
      perMonth: 0,
      staleMs: expect.any(Number),
      editsPerMonth: TAILORING_EDITS_PER_MONTH,
    });
    expect(start).toEqual({
      edit: { fromDocumentId: FROM },
      draftResume: edited,
      baseETag: 'etag-1',
      // #124: the base content it came from is its source's.
      baseAt: ready().createdAt,
    });
  });

  it('refuses a body that isn’t a résumé, a missing version, and one not ready', async () => {
    const bad = setup();
    for (const payload of ['nope', {}, { resume: { summary: 1 } }, { resume: edited, x: 1 }]) {
      expect((await route(post(payload), bad.deps)).statusCode).toBe(400);
    }
    expect(bad.runs.request).not.toHaveBeenCalled();
    const missing = setup();
    expect((await route(post({ resume: edited }), missing.deps)).statusCode).toBe(404);
    const letter = setup();
    letter.runs.get.mockResolvedValueOnce(version({ kind: 'cover_letter', status: 'ready' }));
    expect((await route(post({ resume: edited }), letter.deps)).statusCode).toBe(404);
    const running = setup();
    running.runs.get.mockResolvedValueOnce(version({ status: 'processing' }));
    const res = await route(post({ resume: edited }), running.deps);
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('not_ready');
  });

  it('429 past the month’s edits', async () => {
    const full = setup();
    full.runs.get.mockResolvedValueOnce(ready());
    full.runs.request.mockRejectedValueOnce(new TailoringAllowanceError());
    const res = await route(post({ resume: edited }), full.deps);
    expect(res.statusCode).toBe(429);
    expect(body(res).code).toBe('edit_limit');
  });

  it('409 while a run for the company holds its lock', async () => {
    const busy = setup();
    busy.runs.get.mockResolvedValueOnce(ready());
    busy.runs.request.mockRejectedValueOnce(new TailoringBusyError(DOC));
    const res = await route(post({ resume: edited }), busy.deps);
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('tailoring_busy');
  });
});

describe('tailoringView', () => {
  it('shows an assistant’s draft (no aiSource stored) as none, naming who drafted it (#273)', () => {
    const {
      aiSource: _a,
      platformRun: _p,
      ...stored
    } = version({
      status: 'ready',
      tailoring: { calls: 0, attempts: 0, agent: { grantId: 'G1', platform: 'claude' } },
    });
    expect(tailoringView(stored as GeneratedDocument, NOW)).toMatchObject({
      aiSource: 'none',
      draftedBy: 'claude',
    });
  });

  it('shows scores only once a version is ready (a kept draft has them earlier)', () => {
    const drafted = version({
      status: 'processing',
      tailoring: { calls: 3, attempts: 1, drafted: true, result: 'ok', scores: [], coverage: 1 },
    });
    expect(tailoringView(drafted, NOW)).not.toHaveProperty('scores');
    expect(tailoringView(drafted, NOW)).not.toHaveProperty('result');
    expect(
      tailoringView({ ...drafted, status: 'failed', error: 'stopped' }, NOW),
    ).not.toHaveProperty('scores');
  });

  it("#611: says each score's keywords: as stored, a score before #611 the AI's, none unscored", () => {
    const score = (jobId: string, tailored: number | null) => ({
      jobId,
      base: tailored,
      tailored,
      missingProven: [],
      missingUnproven: [],
    });
    const ready = version({
      status: 'ready',
      tailoring: {
        calls: 0,
        attempts: 0,
        scores: [
          { ...score('j1', 60), keywordSource: 'word_list' },
          score('j2', 70),
          score('j3', null),
        ],
      },
    });
    expect(tailoringView(ready, NOW).scores?.map((s) => s.keywordSource)).toEqual([
      'word_list',
      'ai',
      undefined,
    ]);
  });

  it('shows a run past its time as stopped, and a failure with its message', () => {
    const old = version({
      createdAt: new Date(NOW.getTime() - TAILORING_STALE_MS - 1).toISOString(),
    });
    expect(tailoringView(old, NOW)).toMatchObject({ status: 'failed', error: 'stopped' });
    expect(tailoringView(version({ status: 'failed', error: 'no_jobs' }), NOW)).toMatchObject({
      error: 'no_jobs',
      message: expect.stringContaining('no jobs'),
    });
  });
});

describe('cover letters (#51 PR D)', () => {
  const LETTER = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3A';
  const TAILORED = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3B';
  const ask = (b: unknown) => event('POST /me/cover-letters', { body: JSON.stringify(b) });
  const letter = (over: Partial<GeneratedDocument> = {}) =>
    version({
      documentId: LETTER,
      kind: 'cover_letter',
      title: 'Cover letter for Engineer at Acme',
      ...over,
    });
  const LETTER_JSON = {
    contact: { name: 'Sam Example', email: 'sam@example.com', links: [] },
    company: 'Acme',
    jobTitle: 'Engineer',
    paragraphs: ['First paragraph.', 'Second paragraph.'],
  };

  it('writes no letter while the platform is paused (#275)', async () => {
    const { deps, runs } = setup({ newId: () => LETTER });
    vi.mocked(deps.limits).mockResolvedValueOnce({ ...DEFAULT_CRAWL_LIMITS, costMode: 'paused' });
    const res = await route(ask({ jobId: job(1) }), deps);
    expect(res.statusCode).toBe(429);
    expect(body(res).code).toBe('cost-paused');
    expect(runs.request).not.toHaveBeenCalled();
  });

  it('names the company by its checked name when the board gives none (#1175)', async () => {
    const { companyName: _name, ...unnamed } = summary(job(1));
    const { deps, runs } = setup({
      newId: () => LETTER,
      jobs: { getSummaries: vi.fn(async () => [{ ...unnamed, companyKey: 'ashby:openai' }]) },
    });
    expect((await route(ask({ jobId: job(1) }), deps)).statusCode).toBe(202);
    const asked = runs.request.mock.calls[0]?.[0];
    expect(asked).toMatchObject({ kind: 'cover_letter', companyName: 'OpenAI' });
    expect(asked?.title).toMatch(/ at OpenAI$/);
  });

  it('queues a letter for one job, from the company’s newest tailored résumé of the default', async () => {
    const { deps, runs } = setup({ newId: () => LETTER });
    const made = (baseETag: string) => ({ calls: 3, attempts: 1, baseETag });
    runs.list.mockResolvedValueOnce([
      version({ documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3C', status: 'processing' }),
      // Made from the same document's earlier upload (a re-upload keeps the ID): not used.
      version({
        documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3E',
        status: 'ready',
        tailoring: made('etag-old'),
      }),
      // Made before versions recorded their file: not used either.
      version({ documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3F', status: 'ready' }),
      // #273: an assistant's draft, newer but the person's to review: never written from.
      version({
        documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3G',
        status: 'ready',
        tailoring: { ...made('etag-now'), agent: { grantId: 'G1', platform: 'claude' } },
      }),
      version({ documentId: TAILORED, status: 'ready', tailoring: made('etag-now') }),
      version({
        documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3D',
        status: 'ready',
        tailoring: made('etag-now'),
      }),
    ]);
    const res = await route(ask({ jobId: job(1) }), deps);
    expect(res.statusCode).toBe(202);
    expect(runs.list).toHaveBeenCalledWith('user-a', 'greenhouse:acme');
    expect(runs.request).toHaveBeenCalledWith(
      {
        userId: 'user-a',
        documentId: LETTER,
        kind: 'cover_letter',
        title: 'Cover letter for Engineer at Acme',
        companyKey: 'greenhouse:acme',
        companyName: 'Acme',
        jobIds: [job(1)],
        baseDocumentId: BASE,
        resumeDocumentId: TAILORED,
        aiSource: 'platform',
        platformRun: true,
      },
      expect.objectContaining({
        entry: expect.objectContaining({ name: 'cover_letter.requested' }),
      }),
      {
        perMonth: DEFAULT_CRAWL_LIMITS.platformTailoringsPerMonth,
        staleMs: TAILORING_STALE_MS,
        ownPerMonth: TAILORING_OWN_KEY_RUNS_PER_MONTH,
      },
    );
    expect(body(res).coverLetter).toMatchObject({
      documentId: LETTER,
      jobId: job(1),
      status: 'queued',
      resumeDocumentId: TAILORED,
    });
  });

  it('writes from the base résumé when no ready version was made from the default', async () => {
    const { deps, runs } = setup();
    runs.list.mockResolvedValueOnce([
      version({
        status: 'ready',
        baseDocumentId: 'OTHER',
        tailoring: { calls: 3, attempts: 1, baseETag: 'etag-now' },
      }),
    ]);
    await route(ask({ jobId: job(1) }), deps);
    expect(runs.request.mock.calls[0]?.[0]).not.toHaveProperty('resumeDocumentId');
  });

  it('refuses a missing job (404), a closed or hidden one, and no résumé (422)', async () => {
    const missing = setup({ jobs: { getSummaries: vi.fn(async () => []) } });
    expect((await route(ask({ jobId: job(1) }), missing.deps)).statusCode).toBe(404);
    for (const over of [
      { closedAt: NOW.toISOString() },
      { limitState: 'over_limit' as const },
      { putAside: { at: NOW.toISOString() } },
      { filter: { state: 'not_relevant' } },
    ]) {
      const { deps, runs } = setup({
        jobs: {
          getSummaries: vi.fn(async () => [summary(job(1), over as Partial<JobSummaryItem>)]),
        },
      });
      const res = await route(ask({ jobId: job(1) }), deps);
      expect(res.statusCode).toBe(422);
      expect(body(res)).toMatchObject({ code: 'no_jobs', detail: COVER_LETTER_ERRORS.no_jobs });
      expect(runs.request).not.toHaveBeenCalled();
    }
    // A letter names the company: never by its key.
    for (const companyName of [undefined, ' ']) {
      const { deps, runs } = setup({
        jobs: {
          getSummaries: vi.fn(async () => [
            {
              ...summary(job(1)),
              ...(companyName === undefined ? { companyName: '' } : { companyName }),
            },
          ]),
        },
      });
      const res = await route(ask({ jobId: job(1) }), deps);
      expect(res.statusCode).toBe(422);
      expect(body(res)).toMatchObject({
        code: 'no_company',
        detail: COVER_LETTER_ERRORS.no_company,
      });
      expect(runs.request).not.toHaveBeenCalled();
    }
    const noResume = setup({ documents: { list: vi.fn(async () => []) } });
    const res = await route(ask({ jobId: job(1) }), noResume.deps);
    expect(res.statusCode).toBe(422);
    expect(body(res).code).toBe('no_resume');
  });

  it('shares the tailoring allowance (429), one letter per job at a time (409), needs a model', async () => {
    const used = setup();
    used.runs.request.mockRejectedValueOnce(new TailoringAllowanceError());
    const full = await route(ask({ jobId: job(1) }), used.deps);
    expect(full.statusCode).toBe(429);
    expect(body(full).code).toBe('tailoring_allowance');
    expect(full.headers['retry-after']).toBe(String(8 * 86_400 + 18 * 3_600));
    const busy = setup();
    busy.runs.request.mockRejectedValueOnce(new TailoringBusyError(DOC));
    const conflict = await route(ask({ jobId: job(1) }), busy.deps);
    expect(conflict.statusCode).toBe(409);
    expect(body(conflict).code).toBe('cover_letter_busy');
    const none = await route(ask({ jobId: job(1), aiSource: 'none' }), setup().deps);
    expect(none.statusCode).toBe(422);
    expect(body(none).code).toBe('model_needed');
  });

  it('validates the body', async () => {
    const { deps } = setup();
    expect((await route(ask({}), deps)).statusCode).toBe(400);
    expect((await route(ask({ jobId: 'nope' }), deps)).statusCode).toBe(400);
    expect((await route(ask({ jobId: job(1), extra: 1 }), deps)).statusCode).toBe(400);
  });

  it('lists a job’s letters with the shared allowance', async () => {
    const { deps, runs } = setup();
    runs.listLetters.mockResolvedValueOnce([letter()]);
    const res = await route(
      event('GET /me/cover-letters', { queryStringParameters: { jobId: job(1) } }),
      deps,
    );
    expect(res.statusCode).toBe(200);
    expect(runs.listLetters).toHaveBeenCalledWith('user-a', job(1));
    expect(body(res)).toMatchObject({
      coverLetters: [{ documentId: LETTER, jobId: job(1), status: 'queued' }],
      allowance: { used: 2, perMonth: DEFAULT_CRAWL_LIMITS.platformTailoringsPerMonth },
    });
  });

  it('leaves an assistant’s letter drafts out unless asked for (#273)', async () => {
    const DRAFT_ID = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C9Z';
    const list = async (query: Record<string, string>) => {
      const { deps, runs } = setup();
      runs.listLetters.mockResolvedValueOnce([
        letter({
          documentId: DRAFT_ID,
          status: 'ready',
          tailoring: { calls: 0, attempts: 0, agent: { grantId: 'G1', platform: 'claude' } },
        }),
        letter({ status: 'ready' }),
      ]);
      return route(event('GET /me/cover-letters', { queryStringParameters: query }), deps);
    };
    const ids = (res: { body: string }) =>
      (body(res).coverLetters as { documentId: string }[]).map((l) => l.documentId);
    // By default (the web app, the extension): the newest ready one is the person's own.
    const plain = await list({ jobId: job(1) });
    expect(ids(plain)).toEqual([LETTER]);
    const withDrafts = await list({ jobId: job(1), drafts: 'include' });
    expect(ids(withDrafts)).toEqual([DRAFT_ID, LETTER]);
    // Marked as the assistant's.
    expect(body(withDrafts).coverLetters[0]).toMatchObject({ draftedBy: 'claude' });
    expect(body(withDrafts).coverLetters[1]).not.toHaveProperty('draftedBy');
    expect(body(withDrafts).allowance).toEqual(body(plain).allowance);
    expect((await list({ jobId: job(1), drafts: 'yes' })).statusCode).toBe(400);
  });

  it('shows a ready letter with its text, the résumé it came from, and both downloads', async () => {
    const { deps, runs } = setup({ readFile: vi.fn(async () => JSON.stringify(LETTER_JSON)) });
    runs.get.mockResolvedValueOnce(
      letter({
        status: 'ready',
        fileName: 'Sam Example – Cover letter – Acme.pdf',
        tailoring: {
          calls: 2,
          attempts: 1,
          drafted: true,
          draftLetter: { ...LETTER_JSON, from: 'tailored' },
        },
      }),
    );
    const res = await route(
      event('GET /me/cover-letters/{documentId}', { pathParameters: { documentId: LETTER } }),
      deps,
    );
    const view = body(res);
    const keys = coverLetterKeys('user-a', LETTER);
    expect(view).toMatchObject({
      status: 'ready',
      from: 'tailored',
      letter: LETTER_JSON,
      text: 'Dear Hiring Manager,\n\nFirst paragraph.\n\nSecond paragraph.\n\nSincerely,\nSam Example',
      downloads: {
        pdf: `https://s3/${keys.pdf}?name=Sam Example – Cover letter – Acme.pdf`,
        docx: `https://s3/${keys.docx}?name=Sam Example – Cover letter – Acme.docx`,
      },
    });
    expect(deps.readFile).toHaveBeenCalledWith(keys.json);
    const { downloads: _, ...rest } = view;
    expect(JSON.stringify(rest)).not.toContain('derived/');
  });

  it('keeps résumés and letters apart: each route is 404 for the other kind', async () => {
    const { deps, runs } = setup();
    runs.get.mockResolvedValueOnce(letter());
    const asResume = event('GET /me/tailorings/{documentId}', {
      pathParameters: { documentId: LETTER },
    });
    expect((await route(asResume, deps)).statusCode).toBe(404);
    runs.get.mockResolvedValueOnce(version());
    const res = await route(
      event('GET /me/cover-letters/{documentId}', { pathParameters: { documentId: DOC } }),
      deps,
    );
    expect(res.statusCode).toBe(404);
  });

  it('shows a letter past its time as stopped, with the letter’s own message', async () => {
    const { deps, runs } = setup({ now: () => new Date(NOW.getTime() + TAILORING_STALE_MS + 1) });
    runs.listLetters.mockResolvedValueOnce([letter({ status: 'processing' })]);
    const res = await route(
      event('GET /me/cover-letters', { queryStringParameters: { jobId: job(1) } }),
      deps,
    );
    expect(body(res).coverLetters[0]).toMatchObject({
      status: 'failed',
      error: 'stopped',
      message: COVER_LETTER_ERRORS.stopped,
    });
  });
  it('says which résumé a kept letter came from: no tailored ID once it used the base', () => {
    const chosen = letter({ resumeDocumentId: TAILORED });
    expect(coverLetterView(chosen, NOW).resumeDocumentId).toBe(TAILORED);
    const usedBase = letter({
      resumeDocumentId: TAILORED,
      status: 'ready',
      tailoring: {
        calls: 3,
        attempts: 1,
        drafted: true,
        draftLetter: { ...LETTER_JSON, from: 'base' },
      },
    });
    expect(coverLetterView(usedBase, NOW)).not.toHaveProperty('resumeDocumentId');
  });

  it('refuses a job without a title', async () => {
    const { deps, runs } = setup({
      jobs: { getSummaries: vi.fn(async () => [summary(job(1), { title: '  ' })]) },
    });
    const res = await route(ask({ jobId: job(1) }), deps);
    expect(res.statusCode).toBe(422);
    expect(runs.request).not.toHaveBeenCalled();
  });
});

describe('PUT /me/tailorings/{documentId}/approval (#249, decision 0028)', () => {
  const put = (payload: unknown, documentId = DOC) =>
    event('PUT /me/tailorings/{documentId}/approval', {
      pathParameters: { documentId },
      body: JSON.stringify(payload),
    });

  it('marks a ready résumé approved, audited, and answers with the mark', async () => {
    const { deps, runs } = setup();
    runs.get
      .mockResolvedValueOnce(version({ status: 'ready' }))
      .mockResolvedValueOnce(version({ status: 'ready', approvedAt: NOW.toISOString() }));
    const res = await route(put({ approved: true }), deps);
    expect(res.statusCode).toBe(200);
    expect(body(res).approvedAt).toBe(NOW.toISOString());
    const [user, id, approved, audit] = runs.setApproval.mock.calls[0] as unknown as [
      string,
      string,
      boolean,
      { entry: { name: string } },
    ];
    expect([user, id, approved]).toEqual(['user-a', DOC, true]);
    expect(audit.entry.name).toBe('tailoring.approved');
  });

  it('takes it back; one that can’t be approved is a 409; none, a 404', async () => {
    const { deps, runs } = setup();
    runs.get.mockResolvedValue(version({ status: 'ready' }));
    expect((await route(put({ approved: false }), deps)).statusCode).toBe(200);
    expect(runs.setApproval.mock.calls[0]?.[2]).toBe(false);

    runs.setApproval.mockResolvedValueOnce(false);
    const refused = await route(put({ approved: true }), deps);
    expect(refused.statusCode).toBe(409);
    expect(body(refused).code).toBe('not-approvable');

    runs.get.mockResolvedValue(undefined);
    expect((await route(put({ approved: true }), deps)).statusCode).toBe(404);
  });

  it('validates the body', async () => {
    const { deps, runs } = setup();
    expect((await route(put({ approved: 'yes' }), deps)).statusCode).toBe(400);
    expect(runs.setApproval).not.toHaveBeenCalled();
  });
});

describe('GET /me/tailorings?latest=company (#1267)', () => {
  const id = (n: number) => `01J8ZQ4Y3N5W6X7Y8Z9A0B1${String(n).padStart(3, '0')}`;
  const at = (n: number, over: Partial<GeneratedDocument> = {}) =>
    version({ documentId: id(n), status: 'ready', ...over });
  const read = (deps: Parameters<typeof route>[1], latest: Record<string, string>) =>
    route(event('GET /me/tailorings', { queryStringParameters: latest }), deps);

  it('gives each company’s newest ready version, newest first, applied with or not', async () => {
    const { deps, runs } = setup();
    const agent = { grantId: 'G1', platform: 'claude' };
    runs.list.mockResolvedValueOnce([
      at(1),
      at(2, { appliedJobIds: new Set([job(1)]) }),
      // Newer, and not their résumé: being made, failed, and an assistant's draft not chosen.
      at(3, { status: 'processing', createdAt: deps.now().toISOString() }),
      at(4, { status: 'failed', error: 'model_unavailable' }),
      at(5, { tailoring: { calls: 0, attempts: 0, agent } }),
      at(6, { companyKey: 'greenhouse:beta' }),
      at(7, { companyKey: 'greenhouse:none', status: 'failed', error: 'model_unavailable' }),
    ]);
    const res = await read(deps, { latest: 'company' });
    expect(res.statusCode).toBe(200);
    expect(runs.list).toHaveBeenCalledWith('user-a');
    const b = body(res);
    expect(b.tailorings.map((v: { documentId: string }) => v.documentId)).toEqual([id(6), id(2)]);
    expect(b.total).toBe(2);
    expect(b.allowance).toBeUndefined();
  });

  it('gives 100 companies at most, and counts them all', async () => {
    const { deps, runs } = setup();
    runs.list.mockResolvedValueOnce(
      Array.from({ length: 103 }, (_, n) => at(n, { companyKey: `greenhouse:c${n}` })),
    );
    const b = body(await read(deps, { latest: 'company' }));
    expect([b.tailorings.length, b.total]).toEqual([100, 103]);
  });

  it('refuses another value, or a company with it', async () => {
    const { deps, runs } = setup();
    expect((await read(deps, { latest: 'all' })).statusCode).toBe(400);
    const both = { latest: 'company', companyKey: 'greenhouse:acme' };
    expect((await read(deps, both)).statusCode).toBe(400);
    expect(runs.list).not.toHaveBeenCalled();
  });
});

describe('GET /me/tailorings?waiting=review (#889)', () => {
  // ULIDs sort by time: a later letter is a newer version.
  const id = (c: string) => `01J8ZQ4Y3N5W6X7Y8Z9A0B1C${c}`;
  const agent = { grantId: 'G1', platform: 'claude' };
  const at = (c: string, over: Partial<GeneratedDocument> = {}) =>
    version({ documentId: id(c), status: 'ready', ...over });
  const ids = (vs: { documentId: string }[]) => vs.map((v) => v.documentId);

  it('lists an assistant’s unused draft of any company, and the newest untouched résumé', () => {
    const versions = [
      // Acme: an older résumé and a newer one, untouched: only the newer waits.
      at('A1'),
      at('A2'),
      // Beta: an assistant's draft waits; the person's own (older) résumé too.
      at('B1', { companyKey: 'greenhouse:beta' }),
      at('B2', { companyKey: 'greenhouse:beta', tailoring: { calls: 0, attempts: 0, agent } }),
    ];
    expect(ids(waitingForReview(versions, NOW))).toEqual([id('B2'), id('B1'), id('A2')]);
  });

  it('leaves out what is being made, failed, stopped, approved, edited, applied with or used', () => {
    const old = new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const leftOut = [
      at('C1', { companyKey: 'c:queued', status: 'queued' }),
      at('C2', { companyKey: 'c:failed', status: 'failed', error: 'model_unavailable' }),
      // Stopped: still `processing`, long past its time, so read as failed.
      at('C3', { companyKey: 'c:stopped', status: 'processing', createdAt: old }),
      at('C4', { companyKey: 'c:approved', approvedAt: NOW.toISOString() }),
      at('C5', { companyKey: 'c:applied', appliedJobIds: new Set([job(1)]) }),
      // Edited: the source and the person's own edit both are reviewed.
      at('C6', { companyKey: 'c:edited' }),
      at('C7', {
        companyKey: 'c:edited',
        tailoring: { calls: 0, attempts: 0, edit: { fromDocumentId: id('C6') } },
      }),
      // A draft the person chose (Use this draft): theirs now, and hides the older résumé.
      at('C8', { companyKey: 'c:used' }),
      at('C9', {
        companyKey: 'c:used',
        tailoring: { calls: 0, attempts: 0, agent: { ...agent, usedAt: NOW.toISOString() } },
      }),
      // A draft still being made.
      at('D1', {
        companyKey: 'c:draft',
        status: 'processing',
        tailoring: { calls: 0, attempts: 0, agent },
      }),
    ];
    expect(waitingForReview(leftOut, NOW)).toEqual([]);
  });

  it('answers with the first page and the full count, from one query of the person’s own', async () => {
    const { deps, runs } = setup();
    const many = Array.from({ length: 25 }, (_, n) =>
      at(String(n).padStart(2, '0'), {
        companyKey: `greenhouse:c${n}`,
        tailoring: { calls: 0, attempts: 0, agent },
      }),
    );
    runs.list.mockResolvedValueOnce(many);
    const res = await route(
      event('GET /me/tailorings', { queryStringParameters: { waiting: 'review' } }),
      deps,
    );
    expect(res.statusCode).toBe(200);
    expect(runs.list).toHaveBeenCalledWith('user-a');
    const b = body(res);
    expect(b.total).toBe(25);
    expect(b.tailorings).toHaveLength(20);
    expect(b.tailorings[0]).toMatchObject({
      documentId: id('24'),
      companyKey: 'greenhouse:c24',
      draftedBy: 'claude',
      usable: expect.any(Boolean),
    });
    expect(b.allowance).toBeUndefined();
  });

  it('refuses another value, or a company with it, as the other lists do', async () => {
    const { deps, runs } = setup();
    for (const queryStringParameters of [
      { waiting: 'all' },
      { waiting: 'review', companyKey: 'greenhouse:acme' },
    ]) {
      const res = await route(event('GET /me/tailorings', { queryStringParameters }), deps);
      expect(res.statusCode).toBe(400);
    }
    expect(runs.list).not.toHaveBeenCalled();
    expect((await route(event('GET /me/tailorings', {}, null), deps)).statusCode).toBe(401);
  });
});
