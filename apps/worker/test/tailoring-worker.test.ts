import {
  type Document,
  type GeneratedDocument,
  type Job,
  TailoringConflictError,
} from '@jobdeputy/db';
import {
  coverLetterTask,
  jobKeywordsTask,
  promptVersion,
  stubKeywords,
  stubStructure,
  stubTailoringSource,
} from '@jobdeputy/llm';
import { stubSource } from '@jobdeputy/llm/testing';
import {
  COVER_LETTER_VERSIONS_KEPT,
  coverLetterKeys,
  LETTER_GREETING,
  MATCH_SCORE_VERSION,
  structuredKey,
  TAILORING_AGENT_DRAFTS_KEPT,
  TAILORING_STALE_MS,
  TAILORING_VERSIONS_KEPT,
  tailoringKeys,
} from '@jobdeputy/shared';
import type { SQSRecord } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { logger } from '../src/tailoring/run.js';
import {
  processRecord,
  RETRY_DELAY_SECONDS,
  TAILORING_MAX_CALLS,
  type TailoringWorkerDeps,
  versionFileName,
} from '../src/tailoring-worker.js';

const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const DOC = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const BASE = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E';
const NOW = new Date('2026-11-22T06:00:00.000Z');

const RESUME_TEXT = [
  'Sam Example',
  'Backend developer',
  'Software Engineer, Example Logistics',
  '• Built REST APIs in TypeScript.',
  'Skills: TypeScript, Node.js',
  'Education: University of Example',
].join('\n');

const record = (body: unknown = { userId: USER, documentId: DOC }, receiveCount = 1) =>
  ({
    messageId: 'm1',
    body: JSON.stringify(body),
    attributes: { ApproximateReceiveCount: String(receiveCount) },
  }) as unknown as SQSRecord;

function version(over: Partial<GeneratedDocument> = {}): GeneratedDocument {
  return {
    userId: USER,
    documentId: DOC,
    type: 'document',
    kind: 'resume',
    origin: 'generated',
    status: 'processing',
    title: 'Résumé for Example Test Co',
    companyKey: 'schema:example-test-co',
    companyName: 'Example Test Co',
    jobIds: ['job-1'],
    baseDocumentId: BASE,
    aiSource: 'stub',
    platformRun: false,
    tailoring: { calls: 0, attempts: 1 },
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    schemaVersion: 1,
    ...over,
  };
}

function base(over: Partial<Document> = {}): Document {
  return {
    userId: USER,
    documentId: BASE,
    type: 'document',
    kind: 'resume',
    origin: 'uploaded',
    title: 'CV',
    fileName: 'cv.pdf',
    mimeType: 'application/pdf',
    format: 'pdf',
    s3Key: 'users/x/original',
    status: 'ready',
    isDefault: true,
    version: 1,
    eTag: 'etag-1',
    parsed: { textS3Key: 'text-key', charCount: 100, noText: false, truncated: false },
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    schemaVersion: 1,
    ...over,
  };
}

function job(over: Partial<Job> = {}): Job {
  return {
    userId: USER,
    jobId: 'job-1',
    type: 'job',
    dedupeKey: 'job-1',
    title: 'Backend Engineer',
    description: 'Build the APIs of Example Test Co.\nTypeScript\nAWS',
    descriptionHash: 'dh-1',
    jobUrl: 'https://example.com/job-1',
    companyKey: 'schema:example-test-co',
    companyName: 'Example Test Co',
    locations: [],
    contentHash: 'c1',
    extraction: { method: 'schema_org', version: 1 },
    firstCrawlId: 'c',
    lastCrawlId: 'c',
    firstSeenAt: NOW.toISOString(),
    lastSeenAt: NOW.toISOString(),
    status: 'new',
    starred: false,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    schemaVersion: 1,
    ...over,
  };
}

function setup(
  over: Partial<Omit<TailoringWorkerDeps, 'jobs'>> & {
    jobs?: Partial<TailoringWorkerDeps['jobs']>;
  } = {},
  doc = version(),
) {
  const files = new Map<string, unknown>([['text-key', RESUME_TEXT]]);
  const runs = {
    claim: vi.fn(async () => doc),
    get: vi.fn(async (): Promise<GeneratedDocument | undefined> => undefined),
    saveCall: vi.fn(async () => {}),
    saveDraft: vi.fn(async () => true),
    saveLetterDraft: vi.fn(async () => true),
    finish: vi.fn(async () => true),
    saveKeywords: vi.fn(async () => {}),
    saveMatches: vi.fn(async () => {}),
    saveCoverLetter: vi.fn(async () => {}),
    list: vi.fn(async (): Promise<GeneratedDocument[]> => []),
    listLetters: vi.fn(async (): Promise<GeneratedDocument[]> => []),
    deleteVersions: vi.fn(async (_userId: string, ids: string[]) => ids),
    claimForPruning: vi.fn(async () => true),
  };
  const documents = {
    get: vi.fn(async (): Promise<Document | undefined> => base()),
    saveStructured: vi.fn(async () => true),
  };
  const answers = {
    save: vi.fn(async () => true),
    end: vi.fn(async () => true),
  };
  const deps: TailoringWorkerDeps = {
    isBeingDeleted: async () => false,
    runs,
    answers,
    documents,
    profile: async () => ({ name: 'Profile Name', skills: [] }),
    ownWords: async () => [],
    model: vi.fn(async () => stubTailoringSource('stub-model')),
    files: {
      readText: vi.fn(async (key: string) => files.get(key) as string),
      readJson: vi.fn(async (key: string) => JSON.parse(files.get(key) as string)),
      put: vi.fn(async (key: string, body: Uint8Array | string) => {
        files.set(key, body);
      }),
      remove: vi.fn(async () => {}),
    },
    render: {
      pdf: vi.fn(async () => Buffer.from('%PDF-fake')),
      docx: vi.fn(async () => Buffer.from('PK-fake')),
      letterPdf: vi.fn(async () => Buffer.from('%PDF-letter')),
      letterDocx: vi.fn(async () => Buffer.from('PK-letter')),
    },
    delayRetry: vi.fn(async () => {}),
    recordMetrics: vi.fn(),
    auditTable: 'audit',
    newId: () => 'audit-1',
    now: () => NOW,
    remainingMs: () => 600_000,
    ...over,
    // A test's own jobs read; pruning's summaries read unless the test gives one.
    jobs: {
      getMany: vi.fn(async () => [job()]),
      getSummaries: vi.fn(async () => []),
      ...over.jobs,
    },
  };
  return { deps, runs, documents, files, answers };
}

/** #1021: a job with the person's note and contact on it, and all that its run sends a model. */
async function sentToModel(doc: GeneratedDocument) {
  const savedAt = NOW.toISOString();
  const noted = job({
    note: { text: 'PRIVATE-NOTE', savedAt },
    followUp: { contact: { name: 'Robin Recruiter' }, savedAt },
  });
  const source = stubTailoringSource('stub-model');
  const sent: unknown[] = [];
  const { deps } = setup(
    {
      jobs: { getMany: vi.fn(async () => [noted]) },
      model: vi.fn(async () => ({
        ...source,
        create: (...args: Parameters<typeof source.create>) => {
          const model = source.create(...args);
          const stream = model.stream.bind(model);
          model.stream = (...call) => {
            sent.push(structuredClone(call[0]));
            return stream(...call);
          };
          return model;
        },
      })),
    },
    doc,
  );
  const outcome = await processRecord(record({ userId: USER, documentId: doc.documentId }), deps);
  return { outcome, sent: JSON.stringify(sent) };
}

const finished = (runs: ReturnType<typeof setup>['runs']) =>
  // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
  (runs.finish.mock.calls[0] as any[] | undefined)?.[0];

describe('tailoring worker', () => {
  it.each(['resume', 'cover_letter', 'answers'] as const)(
    'never sends a model the person’s note on the job, nor their contact there (#1021): %s',
    async (kind) => {
      const questions = [{ id: 'question_1', question: 'Why do you want to work here?' }];
      const { outcome, sent } = await sentToModel(
        version({ kind, ...(kind === 'answers' ? { questions } : {}) }),
      );
      expect(outcome).toBe('ready');
      expect(sent).toContain('Build the APIs of Example Test Co.');
      expect(sent).not.toMatch(/PRIVATE-NOTE|Robin/);
    },
  );

  it('structures, lists keywords, tailors, renders, and ends ready (3 calls, each stored)', async () => {
    const { deps, runs, documents, files } = setup();
    const info = vi.spyOn(logger, 'info');
    try {
      expect(await processRecord(record(), deps)).toBe('ready');
      // #165: every job scored.
      expect(info.mock.calls.find(([m]) => m === 'Run ended')?.[1]).toMatchObject({
        jobsUnscored: 0,
      });
    } finally {
      info.mockRestore();
    }
    expect(
      runs.saveCall.mock.calls.map(
        (c) => (c as unknown as [{ callsBefore: number }])[0].callsBefore,
      ),
    ).toEqual([0, 1, 2]);
    expect(
      runs.saveCall.mock.calls.map(
        (c) => (c as unknown as [{ usage: { task: string; runs: number } }])[0].usage,
      ),
    ).toEqual([
      expect.objectContaining({ task: 'structure-resume', runs: 1 }),
      expect.objectContaining({ task: 'job-keywords', runs: 0 }),
      expect.objectContaining({ task: 'tailor-resume', runs: 0 }),
    ]);
    // The structured copy is cached beside the uploaded file, for its ETag.
    expect(documents.saveStructured).toHaveBeenCalledWith(
      USER,
      BASE,
      expect.objectContaining({ eTag: 'etag-1', s3Key: structuredKey(USER, BASE, 'etag-1') }),
    );
    expect(runs.saveKeywords).toHaveBeenCalledWith(USER, 'job-1', {
      descriptionHash: 'dh-1',
      promptVersion: promptVersion(jobKeywordsTask),
      terms: expect.arrayContaining([expect.objectContaining({ term: 'TypeScript' })]),
    });
    const keys = tailoringKeys(USER, DOC);
    for (const key of [keys.json, keys.pdf, keys.docx]) expect(files.has(key)).toBe(true);
    expect(finished(runs)).toMatchObject({
      lock: 'TAILOR#schema:example-test-co',
      outcome: {
        status: 'ready',
        s3Key: keys.pdf,
        fileName: 'Sam Example – Example Test Co.pdf',
        tailoring: {
          result: 'partial',
          scores: [{ jobId: 'job-1', base: 55, tailored: 55, missingProven: [] }],
          scoreVersion: MATCH_SCORE_VERSION,
        },
      },
    });
    expect(runs.saveMatches).toHaveBeenCalledWith(
      USER,
      DOC,
      expect.any(Array),
      MATCH_SCORE_VERSION,
    );
  });

  it('gives the model the person’s own words for a job the résumé has (#1267)', async () => {
    const prompts: string[] = [];
    const ownWords = vi.fn(async () => {
      const job = { id: 'w', at: 'then', title: 'Engineer', employer: 'No Such Co' };
      return [{ ...job, did: 'Words for a job this résumé lacks.' }, await wrote()];
    });
    /** Words for the résumé's first job, as the stub structures it. */
    async function wrote() {
      const json = files.get(structuredKey(USER, BASE, 'etag-1')) as string;
      const { title, employer } = JSON.parse(json).experience[0];
      return { id: 'v', at: 'then', title, employer, did: 'I ran the month-end reports.' };
    }
    const { deps, files } = setup({
      ownWords,
      model: vi.fn(async () => {
        const source = stubTailoringSource('stub-model');
        return {
          ...source,
          create: (options: Parameters<typeof source.create>[0]) => {
            const model = source.create(options);
            const stream = model.stream.bind(model);
            model.stream = (messages, more) => {
              prompts.push(JSON.stringify(messages));
              return stream(messages, more);
            };
            return model;
          },
        };
      }),
    });
    expect(await processRecord(record(), deps)).toBe('ready');
    expect(ownWords).toHaveBeenCalledWith(USER, 'stub');
    const tailoring = prompts.filter((p) => p.includes('Tailor the résumé for these'));
    expect(tailoring).toHaveLength(1);
    expect(tailoring[0]).toContain('e1: I ran the month-end reports.');
    expect(tailoring[0]).not.toContain('Words for a job this résumé lacks.');
  });

  it('reuses the cached structure and keywords: one call, the tailoring draft', async () => {
    const first = setup();
    await processRecord(record(), first.deps);
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const cache = (first.documents.saveStructured.mock.calls[0] as any[])[2];
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const terms = (first.runs.saveKeywords.mock.calls[0] as any[])[2];
    const { deps, runs, files } = setup({
      documents: { get: async () => base({ structured: cache }), saveStructured: vi.fn() },
      jobs: { getMany: async () => [job({ keywords: terms })] },
    });
    files.set(cache.s3Key, first.files.get(cache.s3Key));
    expect(await processRecord(record(), deps)).toBe('ready');
    expect(runs.saveCall).toHaveBeenCalledTimes(1);
  });

  it('keeps using the user’s own edit of the structure, whatever the prompt’s version (#124)', async () => {
    const first = setup();
    await processRecord(record(), first.deps);
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const cache = (first.documents.saveStructured.mock.calls[0] as any[])[2];
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const terms = (first.runs.saveKeywords.mock.calls[0] as any[])[2];
    const edited = { ...cache, promptVersion: 'structure-resume@v0', edited: true };
    const { deps, runs, files } = setup({
      documents: { get: async () => base({ structured: edited }), saveStructured: vi.fn() },
      jobs: { getMany: async () => [job({ keywords: terms })] },
    });
    files.set(cache.s3Key, first.files.get(cache.s3Key));
    expect(await processRecord(record(), deps)).toBe('ready');
    // Only the tailoring call: the edited structure was used, never made again.
    expect(runs.saveCall).toHaveBeenCalledTimes(1);
  });

  it('never structures again over an edit that may still be read: a passing failure is thrown (#124)', async () => {
    const first = setup();
    await processRecord(record(), first.deps);
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const cache = (first.documents.saveStructured.mock.calls[0] as any[])[2];
    const edited = { ...cache, s3Key: 'edited.json', edited: true };
    const { deps, runs, documents, files } = setup({
      documents: { get: async () => base({ structured: edited }), saveStructured: vi.fn() },
    });
    deps.files.readJson = vi.fn(async () => {
      throw Object.assign(new Error('slow down'), { name: 'SlowDown' });
    });
    await expect(processRecord(record(), deps)).rejects.toThrow('slow down');
    expect(documents.saveStructured).not.toHaveBeenCalled();
    expect(runs.saveCall).not.toHaveBeenCalled();
    expect(files.size).toBeGreaterThan(0);
  });

  it.each(['NoSuchKey', 'AccessDenied', 'SyntaxError'])(
    'replaces an edit gone for good (%s) with a new structure (#124)',
    async (name) => {
      const first = setup();
      await processRecord(record(), first.deps);
      // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
      const cache = (first.documents.saveStructured.mock.calls[0] as any[])[2];
      const edited = { ...cache, s3Key: 'gone-edited.json', edited: true };
      const saveStructured = vi.fn(async () => true);
      const { deps } = setup({
        documents: { get: async () => base({ structured: edited }), saveStructured },
      });
      const read = deps.files.readJson;
      deps.files.readJson = vi.fn(async (key: string) => {
        if (key === 'gone-edited.json') {
          throw Object.assign(new Error('gone'), { name });
        }
        return read(key);
      });
      expect(await processRecord(record(), deps)).toBe('ready');
      expect(saveStructured).toHaveBeenCalledWith(
        USER,
        BASE,
        expect.anything(),
        'gone-edited.json',
      );
      // The draft records the copy it was made from (its time), so a later base edit is seen.
      const draft = (deps.runs.saveDraft as ReturnType<typeof vi.fn>).mock.calls[0]?.[2] as {
        baseAt?: string;
      };
      expect(draft.baseAt).toBe(
        (saveStructured.mock.calls[0] as unknown as [string, string, { createdAt: string }])[2]
          .createdAt,
      );
    },
  );

  it('structures again when the file changed (another ETag)', async () => {
    const first = setup();
    await processRecord(record(), first.deps);
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const cache = (first.documents.saveStructured.mock.calls[0] as any[])[2];
    const { deps, runs } = setup({
      documents: {
        get: async () => base({ eTag: 'etag-2', structured: cache }),
        saveStructured: vi.fn(async () => true),
      },
    });
    await processRecord(record(), deps);
    expect(runs.saveCall).toHaveBeenCalledTimes(3);
  });

  it.each([
    [
      'no ready base résumé',
      { documents: { get: async () => undefined, saveStructured: vi.fn() } },
      'no_resume',
    ],
    [
      'a base résumé without text',
      {
        documents: {
          get: async () =>
            base({ parsed: { textS3Key: 'k', charCount: 0, noText: true, truncated: false } }),
          saveStructured: vi.fn(),
        },
      },
      'no_resume',
    ],
    [
      'no open job',
      { jobs: { getMany: async () => [job({ closedAt: NOW.toISOString() })] } },
      'no_jobs',
    ],
    ['a deleted key', { model: async () => 'key_missing' as const }, 'key_missing'],
  ] as [string, Partial<TailoringWorkerDeps>, string][])(
    'fails with nothing to call for %s, giving the free run back',
    async (_, over, error) => {
      const { deps, runs } = setup(over, version({ aiSource: 'platform', platformRun: true }));
      expect(await processRecord(record(), deps)).toBe('failed');
      expect(finished(runs).outcome).toEqual({ status: 'failed', error, giveBack: true });
      expect(runs.saveCall).not.toHaveBeenCalled();
    },
  );

  it('stops a run that used its calls', async () => {
    const { deps, runs } = setup(
      {},
      version({ tailoring: { calls: TAILORING_MAX_CALLS, attempts: 3 } }),
    );
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(finished(runs).outcome).toEqual({ status: 'failed', error: 'stopped', giveBack: false });
  });

  it('gives an own-key run that made no call back too, never an edit (#212)', async () => {
    const noJobs = { jobs: { getMany: async () => [] } };
    const own = setup(noJobs);
    await processRecord(record(), own.deps);
    expect(finished(own.runs).outcome).toMatchObject({ error: 'no_jobs', giveBack: true });
    const edit = setup(
      noJobs,
      version({ tailoring: { calls: 0, attempts: 0, edit: { fromDocumentId: 'D0' } } }),
    );
    await processRecord(record(), edit.deps);
    expect(finished(edit.runs).outcome).toMatchObject({ status: 'failed', giveBack: false });
  });

  it('starts no call without the time to finish it', async () => {
    const { deps, runs } = setup({ remainingMs: () => 20_000 });
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(finished(runs).outcome).toEqual({ status: 'failed', error: 'stopped', giveBack: true });
  });

  it('fails a résumé with no entries left after grounding (no tailoring call)', async () => {
    const { deps, runs, files } = setup();
    files.set('text-key', 'Sam Example\nNothing else here.');
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(finished(runs).outcome).toEqual({
      status: 'failed',
      error: 'resume_unreadable',
      giveBack: false,
    });
    expect(runs.saveCall).toHaveBeenCalledTimes(1);
  });

  it('sends a provider error back to the queue, and fails it on the last try', async () => {
    const failing = stubSource(() => {
      throw Object.assign(new Error('Throttled'), { status: 429 });
    });
    const first = setup({ model: async () => failing });
    await expect(processRecord(record(), first.deps)).rejects.toThrow('Throttled');
    expect(first.runs.finish).not.toHaveBeenCalled();
    // Soon, not after the queue's 48-minute visibility timeout.
    expect(first.deps.delayRetry).toHaveBeenCalledWith(expect.anything(), RETRY_DELAY_SECONDS[0]);
    const second = setup({ model: async () => failing });
    await expect(processRecord(record(undefined, 2), second.deps)).rejects.toThrow('Throttled');
    expect(second.deps.delayRetry).toHaveBeenCalledWith(expect.anything(), RETRY_DELAY_SECONDS[1]);
    const last = setup(
      { model: async () => failing },
      version({ aiSource: 'platform', platformRun: true }),
    );
    expect(await processRecord(record(undefined, 3), last.deps)).toBe('failed');
    expect(finished(last.runs).outcome).toEqual({
      status: 'failed',
      error: 'model_unavailable',
      giveBack: true,
    });
  });

  it('ends a run whose model hangs at the call’s own timeout, with no other call (#550)', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const asked: number[] = [];
    const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      asked.push(ms);
      return timeout(50);
    });
    try {
      const hanging = stubSource(() => ({ hangMs: 30_000 }));
      const { deps, runs } = setup({ model: async () => hanging });
      expect(await processRecord(record(), deps)).toBe('failed');
      expect(finished(runs).outcome.error).toBe('model_unavailable');
      expect(asked).toEqual([120_000]);
      expect(hanging.model.calls).toBe(1);
      expect(deps.delayRetry).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('says the résumé could not be read, not that the model was unavailable, when its replies are invalid (#550)', async () => {
    const invalid = stubSource(() => ({
      tool: { contact: {}, experience: [{ employer: 'Example Co', title: '' }] },
    }));
    const { deps, runs } = setup({ model: async () => invalid });
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(finished(runs).outcome.error).toBe('resume_unreadable');
    // One task call: at most 3 model calls, none repeated by a retry.
    expect(invalid.model.calls).toBe(3);
    expect(runs.saveCall).toHaveBeenCalledTimes(1);
    expect(deps.recordMetrics).toHaveBeenCalledWith(
      expect.objectContaining({ rejectedFields: ['experience[].title: too_small'] }),
      expect.anything(),
    );
  });

  it('keeps "try again" when the model wrote plain text instead of the résumé’s fields (#550)', async () => {
    const { deps, runs } = setup({ model: async () => stubSource(() => ({ text: 'Sorry.' })) });
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(finished(runs).outcome.error).toBe('model_unavailable');
  });

  it('fails at once when the provider rejects the user’s own key', async () => {
    const rejected = {
      ...stubSource(() => {
        throw Object.assign(new Error('Unauthorized'), { status: 401 });
      }),
      keySource: 'own' as const,
    };
    const { deps, runs } = setup({ model: async () => rejected });
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(finished(runs).outcome.error).toBe('key_rejected');
  });

  it('ends the run on the last try whatever failed, so it never stays processing', async () => {
    const { deps, runs } = setup({
      documents: {
        get: async () => {
          throw new Error('Throttled');
        },
        saveStructured: vi.fn(),
      },
    });
    expect(await processRecord(record(undefined, 3), deps)).toBe('failed');
    // Before any model call: our failure, not the model's.
    expect(finished(runs).outcome.error).toBe('stopped');
  });

  it('keeps the draft before rendering: a retry renders it with no model call', async () => {
    const first = setup({
      render: {
        pdf: vi.fn(async () => {
          throw new Error('S3 blip');
        }),
        docx: vi.fn(async () => Buffer.from('PK')),
        letterPdf: vi.fn(async () => Buffer.from('%PDF')),
        letterDocx: vi.fn(async () => Buffer.from('PK')),
      },
    });
    await expect(processRecord(record(), first.deps)).rejects.toThrow('S3 blip');
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's arguments.
    const [, , draft, draftResume, company] = first.runs.saveDraft.mock.calls[0] as any[];
    expect(company).toBe('Example Test Co');
    expect(draft).toMatchObject({
      // The file the draft was made from: a cover letter checks it (PR D).
      baseETag: 'etag-1',
      result: 'partial',
      scores: [expect.objectContaining({ jobId: 'job-1' })],
    });
    const keys = tailoringKeys(USER, DOC);
    const retry = setup(
      { model: vi.fn(async () => stubTailoringSource('stub-model')) },
      version({ tailoring: { calls: 3, attempts: 2, drafted: true, draftResume, ...draft } }),
    );
    expect(await processRecord(record(undefined, 2), retry.deps)).toBe('ready');
    expect(retry.deps.model).not.toHaveBeenCalled();
    expect(retry.runs.saveCall).not.toHaveBeenCalled();
    expect(finished(retry.runs).outcome.tailoring).toMatchObject(draft);
    expect(JSON.parse(retry.files.get(keys.json) as string)).toEqual(draftResume);

    // #117: a draft kept by older score code links its scores as that version, never as today's.
    const older = setup(
      { model: vi.fn(async () => stubTailoringSource('stub-model')) },
      version({
        tailoring: { calls: 3, attempts: 2, drafted: true, draftResume, ...draft, scoreVersion: 1 },
      }),
    );
    expect(await processRecord(record(undefined, 2), older.deps)).toBe('ready');
    expect(older.runs.saveMatches).toHaveBeenCalledWith(USER, DOC, draft.scores, 1);
  });

  it('prunes only when this delivery ended the run', async () => {
    const { deps, runs } = setup();
    runs.finish.mockResolvedValueOnce(false);
    expect(await processRecord(record(), deps)).toBe('skipped');
    // Linked before the end (idempotent; read only once ready), but nothing pruned after it.
    expect(runs.list).not.toHaveBeenCalled();
  });

  it('says the model was unavailable when no draft came back, not that drafts were dishonest', async () => {
    const first = setup();
    await processRecord(record(), first.deps);
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const cache = (first.documents.saveStructured.mock.calls[0] as any[])[2];
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const terms = (first.runs.saveKeywords.mock.calls[0] as any[])[2];
    const { deps, runs, files } = setup({
      documents: { get: async () => base({ structured: cache }), saveStructured: vi.fn() },
      jobs: { getMany: async () => [job({ keywords: terms })] },
      model: async () => stubSource(() => ({ text: 'no tool call' })),
    });
    files.set(cache.s3Key, first.files.get(cache.s3Key));
    expect(await processRecord(record(), deps)).toBe('failed');
    expect(finished(runs).outcome.error).toBe('model_unavailable');
  });

  it('logs why no draft was kept: the reason and the issue kinds of each draft, no résumé text (#117)', async () => {
    const first = setup();
    await processRecord(record(), first.deps);
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const cache = (first.documents.saveStructured.mock.calls[0] as any[])[2];
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const terms = (first.runs.saveKeywords.mock.calls[0] as any[])[2];
    // Every draft invents a number.
    const { deps, runs, files } = setup({
      documents: { get: async () => base({ structured: cache }), saveStructured: vi.fn() },
      jobs: { getMany: async () => [job({ keywords: terms })] },
      model: async () =>
        stubSource(() => ({
          tool: { summary: 'Built 900 services.', skills: [], experience: [], projects: [] },
        })),
    });
    files.set(cache.s3Key, first.files.get(cache.s3Key));
    const info = vi.spyOn(logger, 'info');
    try {
      expect(await processRecord(record(), deps)).toBe('failed');
      expect(finished(runs).outcome.error).toBe('no_honest_draft');
      const ended = info.mock.calls.find(([message]) => message === 'Run ended');
      expect(ended?.[1]).toMatchObject({
        status: 'failed',
        error: 'no_honest_draft',
        issueKinds: [{ number: 1 }, { number: 1 }, { number: 1 }],
      });
      expect(JSON.stringify(ended?.[1])).not.toContain('900');
    } finally {
      info.mockRestore();
    }
  });

  it('removes a structured copy made for a résumé replaced or deleted meanwhile', async () => {
    const { deps } = setup({
      documents: { get: async () => base(), saveStructured: vi.fn(async () => false) },
    });
    await processRecord(record(), deps);
    expect(deps.files.remove).toHaveBeenCalledWith([structuredKey(USER, BASE, 'etag-1')]);
  });

  it('ends a run back after it went stale, with no model call', async () => {
    const { deps, runs } = setup(
      { model: vi.fn(async () => stubTailoringSource('stub-model')) },
      version({ createdAt: new Date(NOW.getTime() - TAILORING_STALE_MS - 1).toISOString() }),
    );
    expect(await processRecord(record(undefined, 2), deps)).toBe('failed');
    expect(finished(runs).outcome.error).toBe('stopped');
    expect(deps.model).not.toHaveBeenCalled();
  });

  it('never ends a run another delivery is working on, even on its last try', async () => {
    const conflict = setup();
    conflict.runs.saveCall.mockRejectedValueOnce(new TailoringConflictError());
    // The message is kept (thrown), so the other delivery never loses its retry.
    await expect(processRecord(record(undefined, 3), conflict.deps)).rejects.toBeInstanceOf(
      TailoringConflictError,
    );
    expect(conflict.runs.finish).not.toHaveBeenCalled();
    const ended = setup();
    ended.runs.saveDraft.mockResolvedValueOnce(false);
    expect(await processRecord(record(), ended.deps)).toBe('skipped');
    expect(ended.runs.finish).not.toHaveBeenCalled();
  });

  it('says stopped, not model unavailable, when its files fail on the last try', async () => {
    const { deps, runs } = setup({
      render: {
        pdf: vi.fn(async () => {
          throw new Error('font');
        }),
        docx: vi.fn(async () => Buffer.from('PK')),
        letterPdf: vi.fn(async () => Buffer.from('%PDF')),
        letterDocx: vi.fn(async () => Buffer.from('PK')),
      },
    });
    expect(await processRecord(record(undefined, 3), deps)).toBe('failed');
    expect(finished(runs).outcome.error).toBe('stopped');
  });

  it('links the jobs before ending the run, so a failure there is retried', async () => {
    const { deps, runs } = setup();
    runs.saveMatches.mockRejectedValueOnce(new Error('Throttled'));
    await expect(processRecord(record(), deps)).rejects.toThrow('Throttled');
    expect(runs.finish).not.toHaveBeenCalled();
    expect(deps.delayRetry).toHaveBeenCalled();
  });

  it('stays ready when pruning old versions fails afterwards (logged)', async () => {
    const { deps, runs } = setup();
    runs.list.mockRejectedValueOnce(new Error('Throttled'));
    expect(await processRecord(record(), deps)).toBe('ready');
  });

  it('says stopped when our storage fails on the last try, not that the model did', async () => {
    const { deps, runs, files } = setup();
    files.delete('text-key');
    deps.files.readText = vi.fn(async () => {
      throw new Error('NoSuchKey');
    });
    expect(await processRecord(record(undefined, 3), deps)).toBe('failed');
    expect(finished(runs).outcome.error).toBe('stopped');
  });

  it('deletes the copy of an earlier upload once a new one is recorded', async () => {
    const old = {
      s3Key: structuredKey(USER, BASE, 'etag-0'),
      eTag: 'etag-0',
      promptVersion: 'p',
      coverage: 1,
      rejections: 0,
      createdAt: NOW.toISOString(),
    };
    const { deps } = setup({
      documents: {
        get: async () => base({ structured: old }),
        saveStructured: vi.fn(async () => true),
      },
    });
    await processRecord(record(), deps);
    expect(deps.files.remove).toHaveBeenCalledWith([old.s3Key]);
  });

  it('makes the structure again when its cached copy cannot be read', async () => {
    const first = setup();
    await processRecord(record(), first.deps);
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    const cache = (first.documents.saveStructured.mock.calls[0] as any[])[2];
    const { deps, runs } = setup({
      documents: {
        get: async () => base({ structured: cache }),
        saveStructured: vi.fn(async () => true),
      },
    });
    // The copy's file is missing: reading it throws.
    expect(await processRecord(record(), deps)).toBe('ready');
    expect(runs.saveCall).toHaveBeenCalledTimes(3);
  });

  it('names the company from its jobs when the version has no name', async () => {
    const { companyName: _, ...unnamed } = version();
    const { deps, runs } = setup({}, unnamed as GeneratedDocument);
    await processRecord(record(), deps);
    expect(finished(runs).outcome.fileName).toBe('Sam Example – Example Test Co.pdf');
  });

  it('names the company by its board when no job has a name (#1173)', async () => {
    const { companyName: _, ...unnamed } = version({ companyKey: 'ashby:openai' });
    const { companyName: _job, ...unnamedJob } = job();
    const { deps, runs } = setup(
      { jobs: { getMany: vi.fn(async () => [unnamedJob as Job]) } },
      unnamed as GeneratedDocument,
    );
    await processRecord(record(), deps);
    expect(finished(runs).outcome.fileName).toBe('Sam Example – OpenAI.pdf');
  });

  it('lets an error while storing a call go to the queue', async () => {
    const { deps, runs } = setup();
    runs.saveCall.mockRejectedValueOnce(new Error('TransactionConflict'));
    await expect(processRecord(record(), deps)).rejects.toThrow('TransactionConflict');
    expect(runs.finish).not.toHaveBeenCalled();
  });

  it('skips a malformed message (thrown), a deleted account, and an ended run', async () => {
    await expect(processRecord(record({ nope: 1 }), setup().deps)).rejects.toThrow('Malformed');
    expect(await processRecord(record(), setup({ isBeingDeleted: async () => true }).deps)).toBe(
      'skipped',
    );
    const ended = setup();
    ended.runs.claim.mockResolvedValueOnce(undefined as unknown as GeneratedDocument);
    expect(await processRecord(record(), ended.deps)).toBe('skipped');
  });

  it('keeps the newest 10 ended versions of the company, deleting the rest and their files', async () => {
    const { deps, runs, files } = setup();
    const versions = Array.from({ length: 13 }, (_, i) =>
      version({
        documentId: `V${String(20 - i).padStart(25, '0')}`,
        status: i === 0 ? 'processing' : 'ready',
      }),
    );
    runs.list.mockResolvedValueOnce(versions);
    await processRecord(record(), deps);
    const old = versions.slice(11).map((v) => v.documentId);
    // Each one claimed, then its files, then its item (#125).
    expect(runs.claimForPruning.mock.calls).toEqual(
      old.map((id) => [USER, id, { unusedDraft: false }]),
    );
    expect(runs.deleteVersions.mock.calls).toEqual(old.map((id) => [USER, [id]]));
    expect(vi.mocked(deps.files.remove).mock.calls).toEqual(
      old.map((id) => {
        const keys = tailoringKeys(USER, id);
        return [[keys.json, keys.pdf, keys.docx]];
      }),
    );
    expect(files.size).toBeGreaterThan(0);
  });
  it('never deletes a version applied with, nor counts it; removes files only of deleted ones (#125)', async () => {
    const { deps, runs } = setup();
    const versions = Array.from({ length: 15 }, (_, i) =>
      version({
        documentId: `V${String(20 - i).padStart(25, '0')}`,
        status: i === 0 ? 'processing' : 'ready',
        jobIds: ['job-1'],
        ...(i === 2 || i === 14 ? { appliedJobIds: new Set(['job-1']) } : {}),
      }),
    );
    runs.list.mockResolvedValueOnce(versions);
    // 14 ended, 2 marked (one the oldest): the newest 10 unmarked are kept, leaving 2 candidates.
    const [first, second] = [versions[12]?.documentId, versions[13]?.documentId] as string[];
    // The older candidate is recorded on its job (applied with before versions were marked).
    deps.jobs.getSummaries = vi.fn(async () => [{ ...job(), appliedResumeId: second as string }]);
    // The other was applied with between the list and its claim: the claim is refused.
    runs.claimForPruning.mockResolvedValueOnce(false);
    await processRecord(record(), deps);
    expect(runs.claimForPruning.mock.calls).toEqual([[USER, first, { unusedDraft: false }]]);
    expect(runs.deleteVersions).not.toHaveBeenCalled();
    expect(deps.files.remove).not.toHaveBeenCalled();
  });

  it('a version whose files could not be removed keeps its claimed item for the next prune (#125)', async () => {
    const { deps, runs } = setup();
    const versions = Array.from({ length: 12 }, (_, i) =>
      version({ documentId: `V${String(20 - i).padStart(25, '0')}`, status: 'ready' }),
    );
    runs.list.mockResolvedValueOnce(versions);
    vi.mocked(deps.files.remove).mockRejectedValueOnce(new Error('S3 down'));
    // Pruning is best effort: the version is still ready.
    expect(await processRecord(record(), deps)).toBe('ready');
    expect(runs.claimForPruning).toHaveBeenCalledTimes(1);
    expect(runs.deleteVersions).not.toHaveBeenCalled();
  });
});

describe('versionFileName', () => {
  it('is the name and company, safe as a download name', () => {
    expect(versionFileName('Sam Example', 'Acme')).toBe('Sam Example – Acme.pdf');
    expect(versionFileName('Sam "x"/y', 'A\u0001B')).toBe('Sam _x__y – A_B.pdf');
    expect(versionFileName('n'.repeat(300), 'c').length).toBeLessThanOrEqual(194);
  });
});

describe('tailoring worker: a kept draft that no longer reads', () => {
  it('ends the run stopped, with no model call', async () => {
    const { deps, runs } = setup(
      {},
      version({
        tailoring: { calls: 3, attempts: 2, drafted: true, draftResume: { bad: 1 } as never },
      }),
    );
    expect(await processRecord(record(undefined, 2), deps)).toBe('failed');
    expect(deps.model).not.toHaveBeenCalled();
    expect(finished(runs).outcome.error).toBe('stopped');
  });
});

describe('tailoring worker: an edited version (#124)', () => {
  const edited = {
    contact: { name: 'Sam Edited', email: 'sam@example.com', links: [] },
    summary: 'Backend developer who ships TypeScript services.',
    skills: [{ group: 'Skills', items: ['TypeScript', 'Node.js'] }],
    experience: [
      {
        id: 'e1',
        title: 'Software Engineer',
        employer: 'Example Logistics',
        bullets: ['Built REST APIs in TypeScript.'],
      },
    ],
    education: [],
    certifications: [],
    projects: [],
  };
  const FROM = '01J8ZQ4Y3N5W6X7Y8Z9A0B1FRM';
  const cached = (descriptionHash = 'dh-1') => ({
    descriptionHash,
    promptVersion: promptVersion(jobKeywordsTask),
    terms: [
      { term: 'TypeScript', kind: 'hard_skill' as const, required: true },
      { term: 'Kubernetes', kind: 'hard_skill' as const, required: true },
    ],
  });
  const editedVersion = () =>
    version({
      status: 'queued',
      tailoring: {
        calls: 0,
        attempts: 0,
        edit: { fromDocumentId: FROM },
        draftResume: edited as never,
        baseETag: 'etag-1',
      },
    });

  it('scores it against the cached keywords, keeps it, and renders it, with no model call', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => [job({ keywords: cached() })]) } },
      editedVersion(),
    );
    ctx.runs.get.mockResolvedValue(
      version({
        documentId: FROM,
        status: 'ready',
        tailoring: {
          calls: 3,
          attempts: 1,
          scoreVersion: MATCH_SCORE_VERSION,
          scores: [
            { jobId: 'job-1', base: 40, tailored: 60, missingProven: [], missingUnproven: [] },
          ],
        },
      }),
    );
    expect(await processRecord(record(), ctx.deps)).toBe('ready');
    expect(ctx.deps.model).not.toHaveBeenCalled();
    const [, , draft, resume] = ctx.runs.saveDraft.mock.calls[0] as unknown as [
      string,
      string,
      {
        scores: {
          jobId: string;
          base: number | null;
          tailored: number | null;
          missingUnproven: string[];
        }[];
        promptVersion: string;
        baseETag?: string;
      },
      unknown,
    ];
    expect(resume).toEqual(edited);
    // TypeScript is there, Kubernetes isn't (and nothing shows it). The base's structured copy
    // isn't cached for this file here, so no base score (never one carried from other keywords).
    expect(draft).toMatchObject({ promptVersion: 'user-edit', baseETag: 'etag-1' });
    expect(draft.scores).toEqual([
      expect.objectContaining({ jobId: 'job-1', base: null, missingUnproven: ['Kubernetes'] }),
    ]);
    expect(draft.scores[0]?.tailored).toBeGreaterThan(0);
    // Its files from the edited résumé, named for it.
    expect(finished(ctx.runs).outcome).toMatchObject({ status: 'ready' });
    expect(ctx.deps.render.pdf).toHaveBeenCalledWith(
      expect.objectContaining({ contact: expect.objectContaining({ name: 'Sam Edited' }) }),
    );
  });

  it('counts unscored jobs only from the delivery that ended the run (#165)', async () => {
    // A tailored run (not an edit, which is never counted), ended first by another delivery.
    const ctx = setup();
    ctx.runs.finish.mockResolvedValue(false);
    const info = vi.spyOn(logger, 'info');
    try {
      expect(await processRecord(record(), ctx.deps)).toBe('skipped');
      const ended = info.mock.calls.find(([message]) => message === 'Run ended');
      expect(ended?.[1]).toMatchObject({ ended: false });
      expect(ended?.[1]).not.toHaveProperty('jobsUnscored');
    } finally {
      info.mockRestore();
    }
  });

  it('a job whose keywords are no longer cached gets no score for the edit, never a model call', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => [job({ keywords: cached('old-hash') })]) } },
      editedVersion(),
    );
    const info = vi.spyOn(logger, 'info');
    try {
      expect(await processRecord(record(), ctx.deps)).toBe('ready');
      // #165: an edit's unscored job isn't a posting with nothing to score: not counted.
      const ended = info.mock.calls.find(([message]) => message === 'Run ended');
      expect(ended?.[1]).toMatchObject({ status: 'ready' });
      expect(ended?.[1]).not.toHaveProperty('jobsUnscored');
    } finally {
      info.mockRestore();
    }
    expect(ctx.deps.model).not.toHaveBeenCalled();
    const draft = (ctx.runs.saveDraft.mock.calls[0] as unknown as unknown[])[2] as {
      result: string;
      scores: { jobId: string; base: number | null; tailored: number | null }[];
    };
    // Still the job's version (its match and materials name it), with no score; never `ok`.
    expect(draft.scores).toEqual([
      expect.objectContaining({ jobId: 'job-1', base: null, tailored: null }),
    ]);
    expect(draft.result).toBe('partial');
    expect(ctx.runs.saveMatches).toHaveBeenCalledWith(USER, DOC, draft.scores, MATCH_SCORE_VERSION);
  });

  it('with no open job left, the edit is still rendered (unscored), never lost', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => [job({ closedAt: NOW.toISOString() })]) } },
      editedVersion(),
    );
    expect(await processRecord(record(), ctx.deps)).toBe('ready');
    expect(ctx.deps.render.pdf).toHaveBeenCalled();
    expect(ctx.runs.saveMatches).toHaveBeenCalledWith(USER, DOC, [], MATCH_SCORE_VERSION);
  });

  /** As the MCP server puts one: no aiSource, no platformRun (its role can't set them). */
  const agentDraft = (over: Partial<GeneratedDocument> = {}) => {
    const {
      aiSource: _a,
      platformRun: _p,
      ...stored
    } = version({
      status: 'queued',
      tailoring: {
        calls: 0,
        attempts: 0,
        agent: { grantId: 'G1', platform: 'claude' },
        draftResume: edited as never,
        baseETag: 'etag-1',
        baseAt: NOW.toISOString(),
      },
      ...over,
    });
    return stored as GeneratedDocument;
  };

  it('an assistant’s draft (#273) takes the same path: cached keywords, rendered, no model call', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => [job({ keywords: cached() })]) } },
      agentDraft(),
    );
    const info = vi.spyOn(logger, 'info');
    try {
      expect(await processRecord(record(), ctx.deps)).toBe('ready');
      // Not a posting with nothing to score (#165): never counted, as an edit isn't.
      const ended = info.mock.calls.find(([message]) => message === 'Run ended');
      expect(ended?.[1]).not.toHaveProperty('jobsUnscored');
    } finally {
      info.mockRestore();
    }
    expect(ctx.deps.model).not.toHaveBeenCalled();
    expect(ctx.runs.saveCall).not.toHaveBeenCalled();
    const [, , draft, resume] = ctx.runs.saveDraft.mock.calls[0] as unknown as [
      string,
      string,
      { scores: { jobId: string; missingUnproven: string[] }[]; promptVersion: string },
      unknown,
    ];
    expect(resume).toEqual(edited);
    expect(draft.promptVersion).toBe('agent-draft');
    expect(draft.scores).toEqual([
      expect.objectContaining({
        jobId: 'job-1',
        missingUnproven: ['Kubernetes'],
        keywordSource: 'ai',
      }),
    ]);
    expect(ctx.deps.render.pdf).toHaveBeenCalledWith(
      expect.objectContaining({ contact: expect.objectContaining({ name: 'Sam Edited' }) }),
    );
    expect(finished(ctx.runs).outcome).toMatchObject({ status: 'ready' });
    expect(finished(ctx.runs).audit.entry.summary).toBe('Drafted résumé ready for Example Test Co');
    // Its scores are the version's own (get_tailoring shows them); the jobs' match and current
    // résumé (materials, which applying hands out) are never set by a draft.
    expect(finished(ctx.runs).outcome.tailoring.scores).toEqual(draft.scores);
    expect(ctx.runs.saveMatches).not.toHaveBeenCalled();
  });

  /** #611: a posting no AI run has read, with enough skills for the IT word list. */
  const unread = (over: Partial<Job> = {}) =>
    job({
      description: 'Build the APIs of Example Test Co in TypeScript on Kubernetes, AWS and Kafka.',
      ...over,
    });

  it("#611: scores an assistant's draft against the word list's skills when no AI run read the job", async () => {
    const ctx = setup({ jobs: { getMany: vi.fn(async () => [unread()]) } }, agentDraft());
    expect(await processRecord(record(), ctx.deps)).toBe('ready');
    expect(ctx.deps.model).not.toHaveBeenCalled();
    const draft = (ctx.runs.saveDraft.mock.calls[0] as unknown as unknown[])[2] as {
      result: string;
      scores: {
        jobId: string;
        tailored: number | null;
        missingUnproven: string[];
        keywordSource?: string;
      }[];
    };
    // TypeScript of four skills: a skills score, said as one, with the skills it lacks.
    expect(draft.scores).toEqual([
      expect.objectContaining({
        jobId: 'job-1',
        tailored: 25,
        missingUnproven: ['Kafka', 'AWS', 'Kubernetes'],
        keywordSource: 'word_list',
      }),
    ]);
    expect(draft.result).toBe('partial');
    // On the version only: never the job's match (nor its cached keywords).
    expect(ctx.runs.saveMatches).not.toHaveBeenCalled();
    expect(ctx.runs.saveKeywords).not.toHaveBeenCalled();
  });

  it('#611: a skills score never makes a draft `ok`, however high', async () => {
    const all = 'TypeScript, Node.js and REST on Kubernetes.';
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => [unread({ description: all })]) } },
      agentDraft({
        tailoring: {
          calls: 0,
          attempts: 0,
          agent: { grantId: 'G1', platform: 'claude' },
          draftResume: {
            ...edited,
            skills: [{ group: 'Skills', items: ['TypeScript', 'Node.js', 'Kubernetes'] }],
          } as never,
          baseETag: 'etag-1',
          baseAt: NOW.toISOString(),
        },
      }),
    );
    expect(await processRecord(record(), ctx.deps)).toBe('ready');
    const draft = (ctx.runs.saveDraft.mock.calls[0] as unknown as unknown[])[2] as {
      result: string;
      scores: { tailored: number | null; keywordSource?: string }[];
    };
    expect(draft.scores[0]).toMatchObject({ tailored: 100, keywordSource: 'word_list' });
    expect(draft.result).toBe('partial');
  });

  it("#611: a user's edit stays on the AI's keywords: no word-list score on the jobs' match", async () => {
    const ctx = setup({ jobs: { getMany: vi.fn(async () => [unread()]) } }, editedVersion());
    expect(await processRecord(record(), ctx.deps)).toBe('ready');
    const draft = (ctx.runs.saveDraft.mock.calls[0] as unknown as unknown[])[2] as {
      scores: { tailored: number | null; keywordSource?: string }[];
    };
    expect(draft.scores).toEqual([expect.objectContaining({ base: null, tailored: null })]);
    expect(draft.scores[0]).not.toHaveProperty('keywordSource');
  });

  it('prunes an assistant’s drafts only among themselves, never the person’s versions (#273)', async () => {
    const id = (prefix: string, n: number) => `${prefix}${String(n).padStart(25, '0')}`;
    const mine = Array.from({ length: 12 }, (_, i) =>
      version({ documentId: id('P', 40 - i), status: 'ready' }),
    );
    const drafts = Array.from({ length: 7 }, (_, i) =>
      agentDraft({ documentId: id('A', 40 - i), status: 'ready' }),
    );
    // A draft ends: the newest TAILORING_AGENT_DRAFTS_KEPT drafts stay; the person's 12 (two past
    // their own window) are left alone.
    const ctx = setup({}, agentDraft({ documentId: drafts[0]?.documentId as string }));
    ctx.runs.list.mockResolvedValueOnce([...drafts.slice(0, 3), ...mine, ...drafts.slice(3)]);
    expect(await processRecord(record(), ctx.deps)).toBe('ready');
    const pruned = drafts
      .slice(TAILORING_AGENT_DRAFTS_KEPT)
      .map((v) => [USER, v.documentId, { unusedDraft: true }]);
    expect(ctx.runs.claimForPruning.mock.calls).toEqual(pruned);
    // The person's run ends: their newest 10 stay, the drafts neither count nor go.
    const person = setup();
    person.runs.list.mockResolvedValueOnce([...drafts, ...mine]);
    await processRecord(record(), person.deps);
    expect(person.runs.claimForPruning.mock.calls).toEqual(
      mine.slice(TAILORING_VERSIONS_KEPT).map((v) => [USER, v.documentId, { unusedDraft: false }]),
    );
  });

  it('keeps a draft the person used in their own window, never pruned as a draft (#287)', async () => {
    const id = (prefix: string, n: number) => `${prefix}${String(n).padStart(25, '0')}`;
    const used = agentDraft({ documentId: id('U', 50), status: 'ready' });
    used.tailoring = {
      ...used.tailoring,
      agent: { grantId: 'G1', platform: 'claude', usedAt: '2026-11-30T00:00:00.000Z' },
    };
    // Older than seven newer drafts: as a draft it would be past the window.
    const drafts = Array.from({ length: 7 }, (_, i) =>
      agentDraft({ documentId: id('A', 60 - i), status: 'ready' }),
    );
    const ctx = setup({}, agentDraft({ documentId: drafts[0]?.documentId as string }));
    ctx.runs.list.mockResolvedValueOnce([...drafts, used]);
    expect(await processRecord(record(), ctx.deps)).toBe('ready');
    const claimed = ctx.runs.claimForPruning.mock.calls.map((c) => (c as unknown as string[])[1]);
    expect(claimed).not.toContain(used.documentId);
    expect(claimed).toHaveLength(7 - TAILORING_AGENT_DRAFTS_KEPT);
  });

  it('never starts a model run for a version with no aiSource (#273: whatever else it carries)', async () => {
    const { aiSource: _a, ...stored } = version({ status: 'queued' });
    const ctx = setup({}, stored as GeneratedDocument);
    expect(await processRecord(record(), ctx.deps)).toBe('failed');
    expect(ctx.deps.model).not.toHaveBeenCalled();
    expect(ctx.runs.saveCall).not.toHaveBeenCalled();
    expect(finished(ctx.runs).outcome.error).toBe('stopped');
  });

  it('an edit that no longer reads ends stopped, with no model call', async () => {
    const ctx = setup(
      {},
      version({
        status: 'queued',
        tailoring: {
          calls: 0,
          attempts: 0,
          edit: { fromDocumentId: FROM },
          draftResume: { bad: 1 } as never,
        },
      }),
    );
    expect(await processRecord(record(), ctx.deps)).toBe('failed');
    expect(ctx.deps.model).not.toHaveBeenCalled();
    expect(finished(ctx.runs).outcome.error).toBe('stopped');
  });
});

describe('tailoring worker: cover letters (#51 PR D)', () => {
  const LETTER = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3A';
  const TAILORED = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C3B';
  const letterDoc = (over: Partial<GeneratedDocument> = {}) =>
    version({
      documentId: LETTER,
      kind: 'cover_letter',
      title: 'Cover letter for Backend Engineer at Example Test Co',
      ...over,
    });
  const tailoredResume = {
    contact: { name: 'Sam Tailored', email: 'sam@example.com', links: [] },
    summary: 'Backend developer.',
    skills: [{ group: 'Skills', items: ['TypeScript', 'Node.js'] }],
    experience: [
      {
        id: 'e1',
        title: 'Software Engineer',
        employer: 'Example Logistics',
        bullets: ['Built REST APIs in TypeScript.'],
      },
    ],
    education: [],
    certifications: [],
    projects: [],
  };
  /** Without a company name (exactOptionalPropertyTypes: the key is left out, not undefined). */
  const nameless = <T extends { companyName?: string }>(item: T): T => {
    const { companyName: _, ...rest } = item;
    return rest as T;
  };
  const unnamedJob = (over: Partial<Job> = {}) => nameless(job(over));
  const tailoredVersion = (baseETag = 'etag-1') =>
    version({
      documentId: TAILORED,
      status: 'ready',
      tailoring: { calls: 3, attempts: 1, baseETag },
    });
  const calls = (runs: ReturnType<typeof setup>['runs']) =>
    runs.saveCall.mock.calls.map(
      (c) => (c as unknown as [{ usage: { task: string } }])[0].usage.task,
    );

  it('writes from the company’s tailored résumé: keywords, the letter, its files, the job linked', async () => {
    const ctx = setup({}, letterDoc({ resumeDocumentId: TAILORED }));
    ctx.runs.get.mockResolvedValue(tailoredVersion());
    await ctx.deps.files.put(
      tailoringKeys(USER, TAILORED).json,
      JSON.stringify(tailoredResume),
      'application/json',
    );
    expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
      'ready',
    );
    // No structuring: the tailored résumé is already structured.
    expect(calls(ctx.runs)).toEqual(['job-keywords', 'cover-letter']);
    // The base is read only to check the version was made from its file as it is now.
    expect(ctx.documents.get).toHaveBeenCalledTimes(1);
    const kept = (ctx.runs.saveLetterDraft.mock.calls[0] as unknown[])[2] as Record<
      string,
      unknown
    >;
    expect(kept).toMatchObject({
      from: 'tailored',
      company: 'Example Test Co',
      jobTitle: 'Backend Engineer',
      contact: { name: 'Sam Tailored', email: 'sam@example.com' },
      promptVersion: promptVersion(coverLetterTask),
    });
    const keys = coverLetterKeys(USER, LETTER);
    for (const key of [keys.json, keys.pdf, keys.docx]) expect(ctx.files.has(key)).toBe(true);
    expect(JSON.parse(ctx.files.get(keys.json) as string).paragraphs[0]).toContain(
      'Backend Engineer role at Example Test Co',
    );
    expect(ctx.runs.saveCoverLetter).toHaveBeenCalledWith(USER, 'job-1', LETTER);
    expect(ctx.runs.saveMatches).not.toHaveBeenCalled();
    expect(finished(ctx.runs)).toMatchObject({
      lock: 'LETTER#job-1',
      outcome: {
        status: 'ready',
        s3Key: keys.pdf,
        fileName: 'Sam Tailored – Cover letter – Example Test Co.pdf',
      },
      audit: { entry: { name: 'cover_letter.ready', detail: { jobId: 'job-1', calls: 2 } } },
    });
    expect(finished(ctx.runs).outcome.tailoring).toBeUndefined();
  });

  it('writes from the base résumé when there is no tailored one (or it has gone)', async () => {
    const ctx = setup({}, letterDoc({ resumeDocumentId: TAILORED }));
    // The tailored version was pruned meanwhile: get finds nothing.
    expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
      'ready',
    );
    expect(calls(ctx.runs)).toEqual(['structure-resume', 'job-keywords', 'cover-letter']);
    const kept = (ctx.runs.saveLetterDraft.mock.calls[0] as unknown[])[2] as Record<
      string,
      unknown
    >;
    expect(kept).toMatchObject({ from: 'base', contact: { name: 'Sam Example' } });
  });

  it('renders a kept letter on a retry, with no model call', async () => {
    const letter = {
      contact: { name: 'Sam Example', links: [] },
      company: 'Example Test Co',
      jobTitle: 'Backend Engineer',
      paragraphs: ['A kept paragraph.'],
    };
    const ctx = setup(
      {},
      letterDoc({
        tailoring: {
          calls: 3,
          attempts: 2,
          drafted: true,
          draftLetter: { ...letter, from: 'base' },
        },
      }),
    );
    expect(await processRecord(record({ userId: USER, documentId: LETTER }, 2), ctx.deps)).toBe(
      'ready',
    );
    expect(ctx.deps.model).not.toHaveBeenCalled();
    expect(ctx.runs.saveCall).not.toHaveBeenCalled();
    expect(ctx.deps.render.letterPdf).toHaveBeenCalledWith(letter);
  });

  it('fails for a closed job, giving a free run back when no call was made', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => [job({ closedAt: NOW.toISOString() })]) } },
      letterDoc({ aiSource: 'platform', platformRun: true }),
    );
    expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
      'failed',
    );
    expect(finished(ctx.runs)).toMatchObject({
      lock: 'LETTER#job-1',
      outcome: { status: 'failed', error: 'no_jobs', giveBack: true },
      audit: { entry: { name: 'cover_letter.failed' } },
    });
  });

  it('keeps no letter when every draft fails its checks (3 letter calls at most)', async () => {
    const ctx = setup({}, letterDoc({ resumeDocumentId: TAILORED }));
    ctx.runs.get.mockResolvedValue(tailoredVersion());
    await ctx.deps.files.put(
      tailoringKeys(USER, TAILORED).json,
      JSON.stringify(tailoredResume),
      'application/json',
    );
    // Keywords cached, so only letter calls are made; every draft invents a number.
    ctx.deps.jobs.getMany = vi.fn(async () => [
      job({
        keywords: {
          descriptionHash: 'dh-1',
          promptVersion: promptVersion(jobKeywordsTask),
          terms: [],
        },
      }),
    ]);
    ctx.deps.model = vi.fn(async () =>
      stubSource(() => ({
        tool: {
          paragraphs: [
            `I am applying to Example Test Co. I built 900 services. ${'I work with care. '.repeat(70)}`,
          ],
        },
      })),
    );
    const info = vi.spyOn(logger, 'info');
    try {
      expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
        'failed',
      );
      const ended = info.mock.calls.find(([message]) => message === 'Run ended');
      // #117: why, from the log alone; the kinds only, not the letter's words.
      expect(ended?.[1]).toMatchObject({
        error: 'no_honest_draft',
        issueKinds: [expect.any(Object), expect.any(Object), expect.any(Object)],
      });
      expect(JSON.stringify(ended?.[1])).not.toContain('900');
    } finally {
      info.mockRestore();
    }
    expect(calls(ctx.runs)).toEqual(['cover-letter', 'cover-letter', 'cover-letter']);
    expect(ctx.runs.saveLetterDraft).not.toHaveBeenCalled();
    expect(finished(ctx.runs).outcome).toMatchObject({ error: 'no_honest_draft', giveBack: false });
  });

  it('keeps a letter applied with, marked or recorded on its job, and does not count a marked one (#125)', async () => {
    const ctx = setup({}, letterDoc());
    const ids = ['01E', '01D', '01C', '01B', '01A'];
    ctx.runs.listLetters.mockResolvedValue([
      version({ documentId: '01F', status: 'processing', kind: 'cover_letter' }),
      ...ids.map((documentId) =>
        version({
          documentId,
          status: 'ready',
          kind: 'cover_letter',
          jobIds: ['job-1'],
          ...(documentId === '01D' ? { appliedJobIds: new Set(['job-1']) } : {}),
        }),
      ),
    ]);
    // 01A was applied with before versions were marked: only its job records it.
    ctx.deps.jobs.getSummaries = vi.fn(async () => [{ ...job(), appliedCoverLetterId: '01A' }]);
    expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
      'ready',
    );
    // 4 unmarked ended letters (01E 01C 01B 01A): the newest 3 kept, 01A recorded: none deleted.
    expect(ctx.runs.deleteVersions).not.toHaveBeenCalled();
    expect(ctx.deps.jobs.getSummaries).toHaveBeenLastCalledWith(USER, ['job-1']);
  });

  it(`keeps the newest ${COVER_LETTER_VERSIONS_KEPT} ended letters of the job`, async () => {
    const ctx = setup({}, letterDoc());
    const ids = ['01E', '01D', '01C', '01B', '01A'];
    ctx.runs.listLetters.mockResolvedValue([
      version({ documentId: '01F', status: 'processing', kind: 'cover_letter' }),
      ...ids.map((documentId) => version({ documentId, status: 'ready', kind: 'cover_letter' })),
    ]);
    expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
      'ready',
    );
    expect(ctx.runs.listLetters).toHaveBeenCalledWith(USER, 'job-1', { includePruning: true });
    expect(ctx.runs.deleteVersions.mock.calls).toEqual([
      [USER, ['01B']],
      [USER, ['01A']],
    ]);
    expect(ctx.deps.files.remove).toHaveBeenCalledWith(
      expect.arrayContaining([coverLetterKeys(USER, '01A').docx]),
    );
    expect(ctx.runs.list).not.toHaveBeenCalled();
  });

  it('starts with the letter greeting only in the files, never in the kept body', async () => {
    const ctx = setup({}, letterDoc());
    await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps);
    const kept = (ctx.runs.saveLetterDraft.mock.calls[0] as unknown[])[2] as {
      paragraphs: string[];
    };
    expect(kept.paragraphs.join(' ')).not.toContain(LETTER_GREETING);
  });
  it('writes from the base when the tailored version was made from an earlier upload', async () => {
    const ctx = setup({}, letterDoc({ resumeDocumentId: TAILORED }));
    ctx.runs.get.mockResolvedValue(tailoredVersion('etag-old'));
    await ctx.deps.files.put(
      tailoringKeys(USER, TAILORED).json,
      JSON.stringify(tailoredResume),
      'application/json',
    );
    expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
      'ready',
    );
    expect(calls(ctx.runs)[0]).toBe('structure-resume');
    const kept = (ctx.runs.saveLetterDraft.mock.calls[0] as unknown[])[2] as Record<
      string,
      unknown
    >;
    expect(kept).toMatchObject({ from: 'base', contact: { name: 'Sam Example' } });
  });

  it('ends a run whose kept letter no longer reads, with no model call', async () => {
    const ctx = setup(
      {},
      letterDoc({
        tailoring: {
          calls: 3,
          attempts: 2,
          drafted: true,
          draftLetter: {
            contact: { name: 'Sam', links: [] },
            company: 'Acme',
            jobTitle: 'Engineer',
            paragraphs: [],
            from: 'base',
          },
        },
      }),
    );
    expect(await processRecord(record({ userId: USER, documentId: LETTER }, 2), ctx.deps)).toBe(
      'failed',
    );
    expect(ctx.deps.model).not.toHaveBeenCalled();
    expect(finished(ctx.runs).outcome.error).toBe('stopped');
  });

  it('never names a company by its key: no name, no letter (and no call)', async () => {
    for (const over of [{}, { companyName: '  ' }]) {
      const ctx = setup(
        { jobs: { getMany: vi.fn(async () => [unnamedJob(over)]) } },
        nameless(letterDoc()),
      );
      expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
        'failed',
      );
      expect(ctx.deps.model).not.toHaveBeenCalled();
      expect(finished(ctx.runs).outcome).toMatchObject({ error: 'no_company' });
    }
  });

  it('writes by the board’s checked name when neither has a name (#1175)', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => [unnamedJob({ companyKey: 'ashby:openai' })]) } },
      nameless(letterDoc({ resumeDocumentId: TAILORED })),
    );
    ctx.runs.get.mockResolvedValue(tailoredVersion());
    await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps);
    expect(ctx.deps.model).toHaveBeenCalled();
    expect(finished(ctx.runs).outcome.error).not.toBe('no_company');
  });

  it('cuts a long company name to fit the header, before any call', async () => {
    const longName = `Example ${'Very Long '.repeat(30)}Company`;
    const prompts: string[] = [];
    const long = setup(
      {
        jobs: {
          // Keywords cached: the first call is the letter's.
          getMany: vi.fn(async () => [
            job({
              companyName: longName,
              keywords: {
                descriptionHash: 'dh-1',
                promptVersion: promptVersion(jobKeywordsTask),
                terms: [],
              },
            }),
          ]),
        },
        model: vi.fn(async () =>
          stubSource((_, messages) => {
            const first = messages[0]?.content[0];
            prompts.push(first && 'text' in first ? String(first.text) : '');
            return { text: 'no tool call' };
          }),
        ),
      },
      nameless(letterDoc({ resumeDocumentId: TAILORED })),
    );
    long.runs.get.mockResolvedValue(tailoredVersion());
    await long.deps.files.put(
      tailoringKeys(USER, TAILORED).json,
      JSON.stringify(tailoredResume),
      'application/json',
    );
    await processRecord(record({ userId: USER, documentId: LETTER }), long.deps);
    const letterPrompt = prompts.find((p) => p.includes('Write the cover letter body')) ?? '';
    const company = /<data name="company">\n([\s\S]*?)\n<\/data>/.exec(letterPrompt)?.[1] ?? '';
    expect(company.startsWith('Example Very Long')).toBe(true);
    expect(company.length).toBeLessThanOrEqual(200);
  });

  it('writes no letter for a job hidden, or (#1037) put aside, since the request', async () => {
    for (const over of [
      { limitState: 'over_limit' as const },
      { putAside: { at: '2026-12-24T12:00:00.000Z' } },
    ]) {
      const ctx = setup({ jobs: { getMany: vi.fn(async () => [job(over)]) } }, letterDoc());
      expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
        'failed',
      );
      expect(finished(ctx.runs).outcome).toMatchObject({ error: 'no_jobs' });
    }
  });
  it('links the job to the letter only once this delivery ended it ready', async () => {
    const ctx = setup({}, letterDoc());
    ctx.runs.finish.mockResolvedValueOnce(false);
    expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
      'skipped',
    );
    expect(ctx.runs.saveCoverLetter).not.toHaveBeenCalled();
    // A failed link after the end is logged, not retried: the letter stays ready.
    const linked = setup({}, letterDoc());
    linked.runs.saveCoverLetter.mockRejectedValueOnce(new Error('throttled'));
    expect(await processRecord(record({ userId: USER, documentId: LETTER }), linked.deps)).toBe(
      'ready',
    );
  });

  describe('an assistant’s letter draft (#273, save_letter_draft)', () => {
    const written = {
      contact: { name: 'Sam Example', links: [] },
      company: 'Example Test Co',
      jobTitle: 'Backend Engineer',
      paragraphs: ['A paragraph the assistant wrote.'],
    };
    /** As the MCP server puts it: no aiSource, no platformRun, its letter on the request. */
    const agentLetter = (over: Partial<GeneratedDocument> = {}) => {
      const {
        aiSource: _source,
        platformRun: _run,
        ...doc
      } = letterDoc({
        tailoring: {
          calls: 0,
          attempts: 0,
          agent: { grantId: 'G1', platform: 'claude' },
          draftLetter: { ...written, from: 'base' },
        },
        ...over,
      });
      return doc as GeneratedDocument;
    };

    it('renders the letter as written, with no model call, never as the job’s letter', async () => {
      const ctx = setup({}, agentLetter());
      expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
        'ready',
      );
      expect(ctx.deps.model).not.toHaveBeenCalled();
      expect(ctx.runs.saveCall).not.toHaveBeenCalled();
      expect(ctx.runs.saveLetterDraft).not.toHaveBeenCalled();
      expect(ctx.deps.render.letterPdf).toHaveBeenCalledWith(written);
      const keys = coverLetterKeys(USER, LETTER);
      expect(JSON.parse(ctx.files.get(keys.json) as string)).toEqual(written);
      expect(finished(ctx.runs)).toMatchObject({
        lock: 'LETTER#job-1',
        outcome: { status: 'ready', s3Key: keys.pdf },
        audit: {
          entry: {
            name: 'cover_letter.ready',
            summary: 'Drafted cover letter ready for Backend Engineer at Example Test Co',
          },
        },
      });
      // The person's to review: the job's letter (which applying hands out) is unchanged.
      expect(ctx.runs.saveCoverLetter).not.toHaveBeenCalled();
    });

    it('prunes an assistant’s letters only among themselves, never the person’s', async () => {
      const ctx = setup({}, agentLetter());
      const agent = { grantId: 'G1', platform: 'claude' };
      const own = ['01E', '01D', '01C', '01B'].map((documentId) =>
        version({ documentId, status: 'ready', kind: 'cover_letter' }),
      );
      const drafts = ['02E', '02D', '02C', '02B'].map((documentId) =>
        version({
          documentId,
          status: 'ready',
          kind: 'cover_letter',
          tailoring: { calls: 0, attempts: 0, agent },
        }),
      );
      ctx.runs.listLetters.mockResolvedValue([...drafts, ...own]);
      await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps);
      expect(ctx.runs.deleteVersions.mock.calls).toEqual([[USER, ['02B']]]);
    });

    it('a person’s letter never prunes an assistant’s drafts', async () => {
      const ctx = setup({}, letterDoc());
      const agent = { grantId: 'G1', platform: 'claude' };
      ctx.runs.listLetters.mockResolvedValue(
        ['02E', '02D', '02C', '02B', '02A'].map((documentId) =>
          version({
            documentId,
            status: 'ready',
            kind: 'cover_letter',
            tailoring: { calls: 0, attempts: 0, agent },
          }),
        ),
      );
      await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps);
      expect(ctx.runs.deleteVersions).not.toHaveBeenCalled();
    });

    it('writes no letter for a job closed or hidden since, and ends one that no longer reads', async () => {
      const closed = setup(
        { jobs: { getMany: vi.fn(async () => [job({ closedAt: NOW.toISOString() })]) } },
        agentLetter(),
      );
      expect(await processRecord(record({ userId: USER, documentId: LETTER }), closed.deps)).toBe(
        'failed',
      );
      // No free run to give back: it never had one.
      expect(finished(closed.runs).outcome).toMatchObject({ error: 'no_jobs', giveBack: false });
      const broken = setup(
        {},
        agentLetter({
          tailoring: {
            calls: 0,
            attempts: 0,
            agent: { grantId: 'G1', platform: 'claude' },
            draftLetter: { ...written, paragraphs: [], from: 'base' },
          },
        }),
      );
      expect(await processRecord(record({ userId: USER, documentId: LETTER }), broken.deps)).toBe(
        'failed',
      );
      expect(finished(broken.runs).outcome).toMatchObject({ error: 'stopped' });
      expect(broken.deps.model).not.toHaveBeenCalled();
    });

    it('never starts a model for a letter with no aiSource, even without its letter', async () => {
      const { aiSource: _s, platformRun: _r, ...bare } = letterDoc();
      const ctx = setup({}, bare as GeneratedDocument);
      expect(await processRecord(record({ userId: USER, documentId: LETTER }), ctx.deps)).toBe(
        'failed',
      );
      expect(ctx.deps.model).not.toHaveBeenCalled();
      expect(finished(ctx.runs).outcome).toMatchObject({ error: 'stopped' });
    });
  });
});

describe('tailoring worker: answer drafts (#160)', () => {
  const ANSWERS = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C4A';
  const questions = [
    { id: 'question_1', question: 'Why do you want to work here?' },
    { id: 'question_2', question: 'Anything else?', maxChars: 100 },
  ];
  const answersDoc = (over: Partial<GeneratedDocument> = {}) =>
    version({
      documentId: ANSWERS,
      kind: 'answers',
      jobIds: ['job-1'],
      title: 'Answers for Backend Engineer at Example Test Co',
      questions,
      ...over,
    });
  const ended = (answers: ReturnType<typeof setup>['answers']) =>
    // biome-ignore lint/suspicious/noExplicitAny: reading the mock's argument.
    (answers.end.mock.calls[0] as any[] | undefined)?.[0];
  const tasks = (runs: ReturnType<typeof setup>['runs']) =>
    runs.saveCall.mock.calls.map(
      (c) => (c as unknown as [{ usage: { task: string } }])[0].usage.task,
    );

  it('drafts a listed job’s questions from the base résumé and the job’s keywords', async () => {
    const ctx = setup({}, answersDoc());
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), ctx.deps)).toBe(
      'ready',
    );
    expect(tasks(ctx.runs)).toEqual(['structure-resume', 'job-keywords', 'answer-drafts']);
    const end = ended(ctx.answers);
    expect(end).toMatchObject({
      documentId: ANSWERS,
      jobId: 'job-1',
      outcome: { status: 'ready' },
    });
    expect(end.audit.entry.name).toBe('answers.ready');
    const [, , answers, result] = ctx.answers.save.mock.calls[0] as unknown as [
      string,
      string,
      Record<string, string>,
      string,
    ];
    expect(answers.question_1).toContain('Example Test Co');
    expect(answers.question_2?.length).toBeLessThanOrEqual(100);
    expect(result).toBe('ok');
    expect(ctx.runs.finish).not.toHaveBeenCalled();
  });

  it('drafts a posting not in the list from the page’s text, without a keywords call', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => []) } },
      answersDoc({ posting: { title: 'Data Engineer', description: 'Pipelines in Python.' } }),
    );
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), ctx.deps)).toBe(
      'ready',
    );
    expect(tasks(ctx.runs)).toEqual(['structure-resume', 'answer-drafts']);
  });

  it('drafts a listed job without a description from the page’s text, without a keywords call', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => [job({ description: undefined as never })]) } },
      answersDoc({ posting: { title: 'Backend Engineer', description: 'APIs in TypeScript.' } }),
    );
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), ctx.deps)).toBe(
      'ready',
    );
    expect(tasks(ctx.runs)).toEqual(['structure-resume', 'answer-drafts']);
  });

  it('fails as no honest draft when no answer was kept', async () => {
    // The stub's replies, but every answer null (as when each draft failed its checks).
    const nulls = stubSource((_, messages) => {
      const text = (messages[0]?.content ?? [])
        .map((b) => ('text' in b && typeof b.text === 'string' ? b.text : ''))
        .join('\n');
      if (text.includes('Draft the answers to these questions')) {
        return { tool: { answers: questions.map((q) => ({ id: q.id, answer: null })) } };
      }
      if (text.includes('List the keywords of all')) return { tool: stubKeywords(text) };
      return { tool: stubStructure(text) };
    });
    const ctx = setup({ model: async () => nulls }, answersDoc());
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), ctx.deps)).toBe(
      'failed',
    );
    expect(ended(ctx.answers).outcome).toMatchObject({
      status: 'failed',
      error: 'no_honest_draft',
    });
    expect(ctx.answers.save).not.toHaveBeenCalled();
  });

  it('ends ready on the last attempt when the answers were kept before it failed', async () => {
    const ctx = setup({}, answersDoc());
    ctx.answers.end.mockRejectedValueOnce(new Error('ThrottlingException'));
    const last = record({ userId: USER, documentId: ANSWERS }, 3);
    expect(await processRecord(last, ctx.deps)).toBe('ready');
    expect((ctx.answers.end.mock.calls[1] as unknown[] | undefined)?.[0]).toMatchObject({
      outcome: { status: 'ready' },
    });
  });

  it('fails a listed job that has gone, giving the free AI run back (no model call made)', async () => {
    const ctx = setup(
      { jobs: { getMany: vi.fn(async () => []) } },
      answersDoc({ aiSource: 'platform', platformRun: true }),
    );
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), ctx.deps)).toBe(
      'failed',
    );
    expect(ended(ctx.answers).outcome).toEqual({
      status: 'failed',
      error: 'no_jobs',
      giveBack: true,
    });
    expect(ctx.runs.saveCall).not.toHaveBeenCalled();
  });

  it('ends a retry whose answers were kept with them, without a model call', async () => {
    const ctx = setup({}, answersDoc({ answers: { question_1: 'Kept.' }, answersResult: 'ok' }));
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), ctx.deps)).toBe(
      'ready',
    );
    expect(ctx.runs.saveCall).not.toHaveBeenCalled();
    expect(ctx.answers.save).not.toHaveBeenCalled();
    expect(ended(ctx.answers).outcome).toEqual({ status: 'ready' });
  });

  it('ends the run with the first delivery’s answers when this one’s come second', async () => {
    const ctx = setup({}, answersDoc());
    ctx.answers.save.mockResolvedValueOnce(false);
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), ctx.deps)).toBe(
      'ready',
    );
    expect(ended(ctx.answers).outcome).toEqual({ status: 'ready' });
    // The first had ended it already: this delivery is skipped.
    const late = setup({}, answersDoc());
    late.answers.save.mockResolvedValueOnce(false);
    late.answers.end.mockResolvedValueOnce(false);
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), late.deps)).toBe(
      'skipped',
    );
  });

  it('ends a run that went stale without a model call', async () => {
    const ctx = setup(
      {},
      answersDoc({ createdAt: new Date(NOW.getTime() - TAILORING_STALE_MS - 1).toISOString() }),
    );
    expect(await processRecord(record({ userId: USER, documentId: ANSWERS }), ctx.deps)).toBe(
      'failed',
    );
    expect(ended(ctx.answers).outcome.error).toBe('stopped');
    expect(ctx.runs.saveCall).not.toHaveBeenCalled();
  });
});
