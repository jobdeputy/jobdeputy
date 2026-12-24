import {
  AiRunAllowanceError,
  AnswerDraftsDailyError,
  type Document,
  type GeneratedDocument,
  type JobSummaryItem,
  TailoringBusyError,
} from '@jobdeputy/db';
import { DEFAULT_CRAWL_LIMITS, TAILORING_STALE_MS } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { route, type TailoringDeps } from '../src/tailoring.js';

const NOW = new Date('2026-11-29T06:00:00.000Z');
const DOC = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const BASE = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E';
const JOB = 'a'.repeat(32);

function event(routeKey: string, extra: Record<string, unknown> = {}) {
  return {
    routeKey,
    requestContext: {
      requestId: 'req-1',
      authorizer: { jwt: { claims: { sub: 'user-a', username: 'user-a-n' } } },
    },
    isBase64Encoded: false,
    ...extra,
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}
const post = (body: unknown) => event('POST /me/answer-drafts', { body: JSON.stringify(body) });
const get = (id: string) =>
  event('GET /me/answer-drafts/{documentId}', { pathParameters: { documentId: id } });

const BODY = {
  jobId: JOB,
  posting: {
    companyKey: 'greenhouse:discord',
    companyName: 'Discord',
    title: 'Staff Software Engineer',
    description: 'Build ranking and recommendations at scale.',
  },
  questions: [
    { id: 'question_1', question: 'Why do you want to work at Discord?' },
    { id: 'question_2', question: 'Tell us about ML you shipped.', maxChars: 1000 },
  ],
  aiSource: 'platform',
};

function draft(over: Partial<GeneratedDocument> = {}): GeneratedDocument {
  return {
    userId: 'user-a',
    documentId: DOC,
    type: 'document',
    kind: 'answers',
    origin: 'generated',
    status: 'queued',
    title: 'Answers for Staff Software Engineer at Discord',
    companyKey: 'greenhouse:discord',
    companyName: 'Discord',
    jobIds: [JOB],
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

function setup(over: Partial<TailoringDeps> = {}) {
  const runs = {
    request: vi.fn(),
    list: vi.fn(async (): Promise<GeneratedDocument[]> => []),
    listLetters: vi.fn(async (): Promise<GeneratedDocument[]> => []),
    get: vi.fn(async (): Promise<GeneratedDocument | undefined> => undefined),
    platformRunsUsed: vi.fn(async () => 0),
  };
  const answers = {
    request: vi.fn(async (...[doc]: Parameters<TailoringDeps['answers']['request']>) =>
      draft({ ...doc }),
    ),
  };
  const deps = {
    runs,
    answers,
    documents: {
      list: vi.fn(async () => [
        {
          documentId: BASE,
          isDefault: true,
          status: 'ready',
          eTag: 'e',
          parsed: { textS3Key: 'k', charCount: 10, noText: false, truncated: false },
        } as Document,
      ]),
    },
    shown: { get: vi.fn(async () => undefined) },
    limits: vi.fn(async () => DEFAULT_CRAWL_LIMITS),
    companyJobsLimit: vi.fn(async () => 10),
    unlisted: vi.fn(async () => () => []),
    jobs: { getSummaries: vi.fn(async (): Promise<JobSummaryItem[]> => []) },
    keys: { status: vi.fn(async () => undefined), getSettings: vi.fn(async () => undefined) },
    readFile: vi.fn(),
    presignDownload: vi.fn(),
    allowTestProvider: true,
    newId: () => DOC,
    now: () => NOW,
    isBeingDeleted: async () => false,
    audit: (name: string, entity: unknown, summaryText: string) => ({ name, entity, summaryText }),
    ...over,
  } as unknown as TailoringDeps;
  return { deps, runs, answers };
}

describe('POST /me/answer-drafts (#160)', () => {
  it('asks for drafts of a posting not in the list, as one free AI run, with the posting kept', async () => {
    const { deps, answers } = setup();
    const res = await route(post(BODY), deps);
    expect(res.statusCode).toBe(202);
    const [doc, , limits] = answers.request.mock.calls[0] ?? [];
    expect(doc).toMatchObject({
      kind: 'answers',
      jobIds: [JOB],
      companyKey: 'greenhouse:discord',
      companyName: 'Discord',
      platformRun: true,
      posting: { title: 'Staff Software Engineer', description: BODY.posting.description },
      questions: BODY.questions,
    });
    expect(limits).toEqual({
      perDay: 50,
      perWeek: DEFAULT_CRAWL_LIMITS.platformRunsPerWeek,
      perMonth: DEFAULT_CRAWL_LIMITS.platformRunsPerMonth,
      staleMs: TAILORING_STALE_MS,
    });
    expect(JSON.parse(res.body).answerDrafts).toMatchObject({ documentId: DOC, status: 'queued' });
  });

  it('uses what JobDeputy holds for a job in the list, and its company’s tailored résumé', async () => {
    const tailored = draft({
      documentId: 'T'.repeat(26),
      kind: 'resume',
      status: 'ready',
      baseDocumentId: BASE,
      tailoring: { calls: 1, attempts: 1, baseETag: 'e' },
    });
    const { deps, runs, answers } = setup({
      jobs: {
        getSummaries: vi.fn(async () => [
          {
            jobId: JOB,
            title: 'ML Engineer',
            companyName: 'Discord Inc',
            companyKey: 'greenhouse:dis',
          } as JobSummaryItem,
        ]),
      },
    });
    runs.list.mockResolvedValueOnce([tailored]);
    await route(post(BODY), deps);
    const [doc] = answers.request.mock.calls[0] ?? [];
    expect(doc).toMatchObject({
      companyKey: 'greenhouse:dis',
      title: 'Answers for ML Engineer at Discord Inc',
    });
    // The page's text is kept too: the list's job may have no description yet.
    expect(doc?.posting).toEqual({ title: 'ML Engineer', description: BODY.posting.description });
  });

  it('drafts nothing while the platform is paused (#275)', async () => {
    const paused = setup();
    vi.mocked(paused.deps.limits).mockResolvedValueOnce({
      ...DEFAULT_CRAWL_LIMITS,
      costMode: 'paused',
    });
    const res = await route(post(BODY), paused.deps);
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body)).toMatchObject({ code: 'cost-paused' });
    expect(paused.answers.request).not.toHaveBeenCalled();
  });

  it('says when the free AI runs are used, a run is under way, or there is no résumé', async () => {
    const week = setup();
    week.answers.request.mockRejectedValueOnce(new AiRunAllowanceError('week'));
    const used = await route(post(BODY), week.deps);
    expect(used.statusCode).toBe(429);
    expect(JSON.parse(used.body)).toMatchObject({ code: 'ai_runs', period: 'week' });
    // 2026-11-29 is a Sunday: the next ISO week starts at midnight, 18 hours on.
    expect(used.headers?.['retry-after']).toBe(String(18 * 60 * 60));

    const day = setup();
    day.answers.request.mockRejectedValueOnce(new AnswerDraftsDailyError());
    const today = await route(post(BODY), day.deps);
    expect(today.statusCode).toBe(429);
    expect(JSON.parse(today.body).code).toBe('answer_drafts_daily');
    expect(today.headers?.['retry-after']).toBe(String(18 * 60 * 60));

    const busy = setup();
    busy.answers.request.mockRejectedValueOnce(new TailoringBusyError(DOC));
    expect(JSON.parse((await route(post(BODY), busy.deps)).body)).toMatchObject({
      code: 'answers_busy',
      documentId: DOC,
    });

    const none = setup({ documents: { list: vi.fn(async () => []) } } as Partial<TailoringDeps>);
    const res = await route(post(BODY), none.deps);
    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.body).code).toBe('no_resume');
  });

  it('keeps only as much of the posting as the task reads, and field IDs as the page has them', async () => {
    const { deps, answers } = setup();
    const long = { ...BODY.posting, description: 'x'.repeat(20_000) };
    const questions = [{ id: ' question_7', question: 'Why?' }];
    expect((await route(post({ ...BODY, posting: long, questions }), deps)).statusCode).toBe(202);
    const [doc] = answers.request.mock.calls[0] ?? [];
    expect(doc?.posting?.description).toHaveLength(6_000);
    // Never half an emoji at the cut.
    answers.request.mockClear();
    const emoji = { ...BODY.posting, description: `${'x'.repeat(5_999)}😀 more` };
    await route(post({ ...BODY, posting: emoji }), deps);
    const [cut] = answers.request.mock.calls[0] ?? [];
    expect(cut?.posting?.description).toBe('x'.repeat(5_999));
    expect(doc?.questions?.[0]?.id).toBe(' question_7');
  });

  it('refuses a question asked twice, and more than 20', async () => {
    const { deps } = setup();
    const twice = { ...BODY, questions: [BODY.questions[0], BODY.questions[0]] };
    expect((await route(post(twice), deps)).statusCode).toBe(400);
    const many = {
      ...BODY,
      questions: Array.from({ length: 21 }, (_, i) => ({ id: `q${i}`, question: `Q${i}?` })),
    };
    expect((await route(post(many), deps)).statusCode).toBe(400);
  });
});

describe('GET /me/answer-drafts/{documentId} (#160)', () => {
  it('gives the drafts once ready, and only for a drafting run', async () => {
    const { deps, runs } = setup();
    runs.get.mockResolvedValueOnce(
      draft({
        status: 'ready',
        answers: { question_1: 'Because…', question_2: null },
        answersResult: 'ok',
      }),
    );
    const res = await route(get(DOC), deps);
    expect(JSON.parse(res.body).answerDrafts).toMatchObject({
      status: 'ready',
      answers: { question_1: 'Because…', question_2: null },
      result: 'ok',
    });
    runs.get.mockResolvedValueOnce(draft({ kind: 'cover_letter' }));
    expect((await route(get(DOC), deps)).statusCode).toBe(404);
  });

  it('shows a run whose answers were kept as ready, even past the stale window', async () => {
    const { deps, runs } = setup();
    runs.get.mockResolvedValueOnce(
      draft({
        status: 'processing',
        answers: { question_1: 'Kept.' },
        answersResult: 'ok',
        createdAt: new Date(NOW.getTime() - TAILORING_STALE_MS - 1).toISOString(),
      }),
    );
    expect(JSON.parse((await route(get(DOC), deps)).body).answerDrafts).toMatchObject({
      status: 'ready',
      answers: { question_1: 'Kept.' },
    });
  });

  it('says a run that went quiet has stopped', async () => {
    const { deps, runs } = setup();
    runs.get.mockResolvedValueOnce(
      draft({
        status: 'processing',
        createdAt: new Date(NOW.getTime() - TAILORING_STALE_MS - 1).toISOString(),
      }),
    );
    expect(JSON.parse((await route(get(DOC), deps)).body).answerDrafts).toMatchObject({
      status: 'failed',
      error: 'stopped',
    });
  });
});
