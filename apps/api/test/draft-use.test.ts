import {
  type Document,
  DraftJobChangedError,
  DraftNotUsableError,
  type GeneratedDocument,
  type JobSummaryItem,
} from '@jobdeputy/db';
import { DEFAULT_CRAWL_LIMITS } from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { route, type TailoringDeps } from '../src/tailoring.js';

// #287: POST /me/drafts/{documentId}/use, the person uses an assistant's draft.

const NOW = new Date('2026-12-03T06:00:00.000Z');
const DRAFT = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C9Z';
const MINE = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const BASE = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E';
const BASE_AT = '2026-12-01T00:00:00.000Z';
const job = (n: number) => `${String(n).repeat(32)}`.slice(0, 32);
const AGENT = { grantId: 'G1', platform: 'claude' };
const USE = 'POST /me/drafts/{documentId}/use';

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
const use = (id = DRAFT) => event(USE, { pathParameters: { documentId: id } });

const score = (jobId: string, tailored = 84) => ({
  jobId,
  base: 50,
  tailored,
  missingProven: [],
  missingUnproven: ['Kubernetes'],
});

function draft(over: Partial<GeneratedDocument> = {}): GeneratedDocument {
  return {
    userId: 'user-a',
    documentId: DRAFT,
    type: 'document',
    kind: 'resume',
    origin: 'generated',
    status: 'ready',
    title: 'Résumé for Acme (drafted by Claude)',
    fileName: 'Sam – Acme.pdf',
    companyKey: 'greenhouse:acme',
    companyName: 'Acme',
    jobIds: [job(1), job(2), job(3)],
    baseDocumentId: BASE,
    tailoring: {
      calls: 0,
      attempts: 0,
      agent: AGENT,
      baseETag: 'etag-now',
      baseAt: BASE_AT,
      scores: [score(job(1)), score(job(2), 70), score(job(3))],
      scoreVersion: 3,
    },
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:01:00.000Z',
    schemaVersion: 1,
    ...over,
  };
}

const mine = (over: Partial<GeneratedDocument> = {}) =>
  draft({
    documentId: MINE,
    aiSource: 'platform',
    platformRun: true,
    tailoring: { calls: 1, attempts: 1, baseETag: 'etag-now', baseAt: BASE_AT },
    createdAt: '2026-12-01T10:00:00.000Z',
    ...over,
  });

const uploaded = (over: Partial<Document> = {}) =>
  ({
    documentId: BASE,
    isDefault: true,
    status: 'ready',
    eTag: 'etag-now',
    parsed: { textS3Key: 'k', charCount: 10, noText: false, truncated: false },
    structured: { createdAt: BASE_AT, edited: false },
    ...over,
  }) as Document;

const summary = (id: string, over: Partial<JobSummaryItem> = {}) =>
  ({
    jobId: id,
    title: 'Backend Engineer',
    companyName: 'Acme',
    companyKey: 'greenhouse:acme',
    ...over,
  }) as JobSummaryItem;

function setup(stored: GeneratedDocument | null = draft(), over: Partial<TailoringDeps> = {}) {
  const runs = {
    request: vi.fn(),
    list: vi.fn(async (): Promise<GeneratedDocument[]> => (stored ? [stored, mine()] : [])),
    listLetters: vi.fn(async (): Promise<GeneratedDocument[]> => (stored ? [stored] : [])),
    get: vi.fn(async () => stored ?? undefined),
    platformRunsUsed: vi.fn(async () => 0),
    useDraft: vi.fn(async (_: Parameters<TailoringDeps['runs']['useDraft']>[0]) =>
      NOW.toISOString(),
    ),
    setApproval: vi.fn(async (..._: Parameters<TailoringDeps['runs']['setApproval']>) => true),
  };
  const deps: TailoringDeps = {
    runs,
    answers: { request: vi.fn() },
    documents: { list: vi.fn(async () => [uploaded()]) },
    shown: { get: vi.fn() },
    limits: vi.fn(async () => DEFAULT_CRAWL_LIMITS),
    companyJobsLimit: vi.fn(async () => 10),
    unlisted: vi.fn(async () => () => []),
    jobs: {
      getSummaries: vi.fn(async (_: string, ids: string[]) =>
        ids.map((id) =>
          // Job 1 has a materials map already; job 3 has closed since.
          id === job(1)
            ? summary(id, { materials: { coverLetterDocumentId: 'L1' } })
            : id === job(3)
              ? summary(id, { closedAt: '2026-12-02T12:00:00.000Z' })
              : summary(id),
        ),
      ),
    },
    keys: { status: vi.fn(), getSettings: vi.fn() },
    readFile: vi.fn(),
    presignDownload: vi.fn(),
    allowTestProvider: true,
    newId: () => 'new',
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

describe('POST /me/drafts/{documentId}/use (#287)', () => {
  it('makes a résumé draft the current version of its open, shown jobs, with their scores', async () => {
    const { deps, runs } = setup();
    const res = await route(use(), deps);
    expect(res.statusCode).toBe(200);
    expect(body(res).tailoring).toMatchObject({
      documentId: DRAFT,
      draftedBy: 'claude',
      usedAt: NOW.toISOString(),
      status: 'ready',
    });
    expect(runs.useDraft).toHaveBeenCalledTimes(1);
    const input = runs.useDraft.mock.calls[0]?.[0];
    if (!input) throw new Error('not used');
    expect(input).toMatchObject({ userId: 'user-a', documentId: DRAFT, kind: 'resume' });
    expect(input.scoreVersion).toBe(3);
    // The closed job is left alone; the others take the draft's own scores.
    expect(input.jobs).toEqual([
      { jobId: job(1), hasMaterials: true, score: score(job(1)) },
      { jobId: job(2), hasMaterials: false, score: score(job(2), 70) },
    ]);
    expect(input.audit.entry).toMatchObject({
      name: 'tailoring.draft_used',
      summary: 'Used Claude’s draft résumé for Acme',
      entity: { type: 'document', id: DRAFT },
      detail: {
        client: 'web',
        platform: 'claude',
        grantId: 'G1',
        companyKey: 'greenhouse:acme',
        jobs: 2,
      },
    });
  });

  it("#611: gives a job no match from a skills score: it stays the draft's own", async () => {
    const skills = { ...score(job(1), 90), keywordSource: 'word_list' as const };
    const { deps, runs } = setup(
      draft({
        tailoring: {
          ...draft().tailoring,
          scores: [skills, { ...score(job(2), 70), keywordSource: 'ai' as const }],
        },
      }),
    );
    const res = await route(use(), deps);
    expect(res.statusCode).toBe(200);
    expect(runs.useDraft.mock.calls[0]?.[0].jobs).toEqual([
      // As a draft scored against no keywords: no number to cap the job's fit or to apply by.
      {
        jobId: job(1),
        hasMaterials: true,
        score: {
          jobId: job(1),
          base: null,
          tailored: null,
          missingProven: [],
          missingUnproven: [],
        },
      },
      {
        jobId: job(2),
        hasMaterials: false,
        score: { ...score(job(2), 70), keywordSource: 'ai' },
      },
    ]);
    // The draft's view still says its skills score, and what it was made from.
    expect(body(res).tailoring.scores[0]).toMatchObject({
      tailored: 90,
      keywordSource: 'word_list',
    });
  });

  it('makes a letter draft the job’s letter', async () => {
    const letter = draft({
      kind: 'cover_letter',
      jobIds: [job(2)],
      title: 'Cover letter (drafted by Claude)',
      tailoring: { calls: 0, attempts: 0, agent: AGENT, baseETag: 'etag-now', baseAt: BASE_AT },
    });
    const { deps, runs } = setup(letter);
    const res = await route(use(), deps);
    expect(res.statusCode).toBe(200);
    expect(body(res).coverLetter).toMatchObject({ documentId: DRAFT, usedAt: NOW.toISOString() });
    expect(runs.listLetters).toHaveBeenCalledWith('user-a', job(2));
    const input = runs.useDraft.mock.calls[0]?.[0];
    if (!input) throw new Error('not used');
    expect(input.kind).toBe('cover_letter');
    expect(input.jobs).toEqual([{ jobId: job(2), hasMaterials: false }]);
    expect(input.audit.entry).toMatchObject({
      name: 'cover_letter.draft_used',
      summary: 'Used Claude’s draft cover letter for Backend Engineer at Acme',
    });
  });

  it('is 404 for anything but an assistant’s draft of the caller’s own, 400 for a bad ID', async () => {
    for (const stored of [null, mine(), draft({ kind: 'answers' })]) {
      const { deps, runs } = setup(stored);
      expect((await route(use(), deps)).statusCode).toBe(404);
      expect(runs.useDraft).not.toHaveBeenCalled();
    }
    const { deps } = setup();
    expect((await route(use('../x'), deps)).statusCode).toBe(400);
  });

  it('refuses a draft not ready with not_ready', async () => {
    for (const stored of [draft({ status: 'processing' }), draft({ status: 'failed' })]) {
      const { deps, runs } = setup(stored);
      const res = await route(use(), deps);
      expect(res.statusCode).toBe(409);
      expect(body(res).code).toBe('not_ready');
      expect(runs.useDraft).not.toHaveBeenCalled();
    }
  });

  it('is 404 for a draft being pruned: get leaves it out, as the repository does', async () => {
    // The repository's get returns nothing for a version with pruningAt.
    const { deps, runs } = setup(null);
    expect((await route(use(), deps)).statusCode).toBe(404);
    expect(runs.useDraft).not.toHaveBeenCalled();
  });

  it('is used once only: a draft already used answers 200 as it is, writing nothing', async () => {
    const used = draft({
      tailoring: { ...draft().tailoring, agent: { ...AGENT, usedAt: 'then' } },
    });
    const { deps, runs } = setup(used);
    const res = await route(use(), deps);
    expect(res.statusCode).toBe(200);
    expect(body(res).tailoring).toMatchObject({ documentId: DRAFT, usedAt: 'then' });
    expect(runs.useDraft).not.toHaveBeenCalled();
  });

  it('answers a use that lost a race with another the same 200 (read again)', async () => {
    const { deps, runs } = setup();
    runs.useDraft.mockRejectedValueOnce(new DraftNotUsableError());
    runs.get
      .mockResolvedValueOnce(draft())
      .mockResolvedValueOnce(
        draft({ tailoring: { ...draft().tailoring, agent: { ...AGENT, usedAt: 'first' } } }),
      );
    const res = await route(use(), deps);
    expect(res.statusCode).toBe(200);
    expect(body(res).tailoring).toMatchObject({ documentId: DRAFT, usedAt: 'first' });
    expect(runs.useDraft).toHaveBeenCalledTimes(1);
  });

  it('refuses a draft made from a résumé that has changed since (409 base_changed)', async () => {
    for (const base of [
      uploaded({ eTag: 'etag-new' }),
      uploaded({ structured: { createdAt: '2026-12-02T23:00:00.000Z', edited: true } as never }),
      uploaded({ documentId: 'OTHER' }),
    ]) {
      const { deps, runs } = setup(draft(), { documents: { list: vi.fn(async () => [base]) } });
      const res = await route(use(), deps);
      expect(res.statusCode).toBe(409);
      expect(body(res).code).toBe('base_changed');
      expect(runs.useDraft).not.toHaveBeenCalled();
    }
  });

  it('refuses a draft older than one of the person’s own (ready or at work): 409 superseded', async () => {
    const { deps, runs } = setup();
    runs.list.mockResolvedValueOnce([
      mine({ createdAt: '2026-12-03T05:59:00.000Z', status: 'processing' }),
      draft(),
    ]);
    const res = await route(use(), deps);
    expect(res.statusCode).toBe(409);
    expect(body(res).code).toBe('superseded');
    // A newer draft of the assistant's, or a failed run of the person's, doesn't count.
    const again = setup();
    again.runs.list.mockResolvedValueOnce([
      draft({ documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1CAA', createdAt: '2026-12-03T05:00:00.000Z' }),
      mine({ createdAt: '2026-12-03T05:30:00.000Z', status: 'failed' }),
      draft(),
    ]);
    expect((await route(use(), again.deps)).statusCode).toBe(200);
  });

  it('refuses when none of its jobs is open and shown (422 no_jobs)', async () => {
    const { deps, runs } = setup(draft(), {
      jobs: {
        getSummaries: vi.fn(async (_: string, ids: string[]) =>
          ids.map((id) => summary(id, { filter: { state: 'not_relevant' } as never })),
        ),
      },
    });
    const res = await route(use(), deps);
    expect(res.statusCode).toBe(422);
    expect(body(res).code).toBe('no_jobs');
    expect(runs.useDraft).not.toHaveBeenCalled();
  });

  it('answers 409 when the draft (not used meanwhile) or a job changed in the same moment', async () => {
    const gone = setup();
    gone.runs.useDraft.mockRejectedValueOnce(new DraftNotUsableError());
    const a = await route(use(), gone.deps);
    expect([a.statusCode, body(a).code]).toEqual([409, 'not_ready']);
    const changed = setup();
    changed.runs.useDraft.mockRejectedValueOnce(new DraftJobChangedError());
    const b = await route(use(), changed.deps);
    expect([b.statusCode, body(b).code]).toEqual([409, 'try-again']);
  });

  it('is refused while the account is being deleted (410)', async () => {
    const { deps, runs } = setup(draft(), { isBeingDeleted: async () => true });
    expect((await route(use(), deps)).statusCode).toBe(410);
    expect(runs.get).not.toHaveBeenCalled();
  });
});

describe('a draft the person used is theirs (#287)', () => {
  const used = draft({ tailoring: { ...draft().tailoring, agent: { ...AGENT, usedAt: 'x' } } });

  it('is in the app’s list of versions, still marked as drafted, with when it was used', async () => {
    const { deps, runs } = setup();
    runs.list.mockResolvedValueOnce([draft({ documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1CAA' }), used]);
    const res = await route(
      event('GET /me/tailorings', { queryStringParameters: { companyKey: 'greenhouse:acme' } }),
      deps,
    );
    expect(body(res).tailorings).toEqual([
      expect.objectContaining({ documentId: DRAFT, draftedBy: 'claude', usedAt: 'x' }),
    ]);
  });

  it('is listed with drafts=include without a usable flag; an unused draft says whether it is usable', async () => {
    const { deps, runs } = setup();
    const old = draft({
      documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1CAB',
      tailoring: { ...draft().tailoring, baseETag: 'etag-old' },
    });
    const legacy = draft({
      documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1CAC',
      tailoring: { calls: 0, attempts: 0, agent: AGENT },
    });
    runs.list.mockResolvedValueOnce([
      draft({ documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1CAA' }),
      old,
      legacy,
      used,
    ]);
    const res = await route(
      event('GET /me/tailorings', {
        queryStringParameters: { companyKey: 'greenhouse:acme', drafts: 'include' },
      }),
      deps,
    );
    const usable = body(res).tailorings.map((t: { usable?: boolean }) => t.usable);
    // Made from the résumé as it is; from an older file; saved without the file's ETag; used.
    expect(usable).toEqual([true, false, false, undefined]);
  });

  it('is what a new cover letter is written from', async () => {
    const { deps, runs } = setup(null, {
      keys: {
        status: vi.fn(async () => undefined),
        getSettings: vi.fn(async () => ({ aiSource: 'platform' }) as never),
      },
    });
    runs.list.mockResolvedValueOnce([used]);
    runs.request.mockImplementationOnce(async (doc) => ({ ...draft(), ...doc, status: 'queued' }));
    const res = await route(
      event('POST /me/cover-letters', { body: JSON.stringify({ jobId: job(2) }) }),
      deps,
    );
    expect(res.statusCode).toBe(202);
    expect(runs.request.mock.calls[0]?.[0]).toMatchObject({ resumeDocumentId: DRAFT });
  });
});
