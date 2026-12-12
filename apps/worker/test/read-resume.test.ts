import type { Document } from '@jobdeputy/db';
import { stubTailoringSource } from '@jobdeputy/llm';
import { structuredKey } from '@jobdeputy/shared';
import type { SQSRecord } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { isReadingRecord, isTestAccount, readResume } from '../src/tailoring/read-resume.js';
import type { TailoringWorkerDeps } from '../src/tailoring/run.js';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const USER = 'user-a';
const DOC = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';

const RESUME_TEXT = [
  'Sam Example',
  'Backend developer',
  'Software Engineer, Example Logistics',
  '• Built REST APIs in TypeScript.',
  'Skills: TypeScript, Node.js',
  'Education: University of Example',
].join('\n');

const QUEUE = 'arn:aws:sqs:us-east-1:111111111111:jobdeputy-dev-iad';

const record = (body: unknown = { userId: USER, documentId: DOC }, queue = '-resume-reading') =>
  ({
    messageId: 'm1',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    attributes: { ApproximateReceiveCount: '1' },
    eventSourceARN: `${QUEUE}${queue}`,
  }) as unknown as SQSRecord;

function upload(over: Partial<Document> = {}): Document {
  return {
    userId: USER,
    documentId: DOC,
    type: 'document',
    kind: 'resume',
    origin: 'uploaded',
    title: 'CV',
    fileName: 'cv.pdf',
    mimeType: 'application/pdf',
    format: 'pdf',
    s3Key: `users/${USER}/documents/${DOC}/original`,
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

/** `null`: no document (a default parameter would turn `undefined` into the upload). */
function setup(doc: Document | null = upload(), over: Partial<TailoringWorkerDeps> = {}) {
  const files = new Map<string, unknown>([['text-key', RESUME_TEXT]]);
  const documents = {
    get: vi.fn(async () => doc ?? undefined),
    saveStructured: vi.fn(async () => true),
  };
  const deps = {
    isBeingDeleted: vi.fn(async () => false),
    documents,
    profile: async () => ({ name: 'Sam Example', skills: [] }),
    // No stub key (as in prod): the platform model.
    model: vi.fn(async (_userId: string, source: string) =>
      source === 'stub' ? ('key_missing' as const) : stubTailoringSource('stub-model'),
    ),
    files: {
      readText: vi.fn(async (key: string) => files.get(key) as string),
      readJson: vi.fn(async (key: string) => JSON.parse(files.get(key) as string)),
      put: vi.fn(async (key: string, body: Uint8Array | string) => {
        files.set(key, body);
      }),
      remove: vi.fn(async () => {}),
    },
    recordMetrics: vi.fn(),
    now: () => NOW,
    remainingMs: () => 600_000,
    ...over,
  } as unknown as TailoringWorkerDeps;
  return { deps, documents, files };
}

describe('isReadingRecord (#479)', () => {
  it('tells the résumé-reading queue from the tailoring queue', () => {
    expect(isReadingRecord(record())).toBe(true);
    expect(isReadingRecord(record(undefined, '-tailoring'))).toBe(false);
  });
});

describe('readResume (#479)', () => {
  it('reads a just-ready upload once, with the platform model, and stores its copy', async () => {
    const { deps, documents, files } = setup();
    expect(await readResume(record(), deps)).toBe('read');
    expect(deps.model).toHaveBeenLastCalledWith(USER, 'platform');
    // One model call.
    expect(deps.recordMetrics).toHaveBeenCalledTimes(1);
    const key = structuredKey(USER, DOC, 'etag-1');
    expect(files.has(key)).toBe(true);
    expect(documents.saveStructured).toHaveBeenCalledWith(
      USER,
      DOC,
      expect.objectContaining({ s3Key: key, eTag: 'etag-1' }),
    );
  });

  it('never reads a test account’s upload with the paid model on a test stack (#479 cost)', async () => {
    const { deps, documents } = setup(upload(), {
      allowTestProvider: true,
      profile: async () => ({ name: 'Sam Example', skills: [], email: 'it-123@example.com' }),
    });
    expect(await readResume(record(), deps)).toBe('skipped');
    expect(deps.model).not.toHaveBeenCalledWith(USER, 'platform');
    expect(deps.recordMetrics).not.toHaveBeenCalled();
    expect(documents.saveStructured).not.toHaveBeenCalled();
  });

  it('reads a real person’s upload on a test stack, and any account in prod', async () => {
    const real = setup(upload(), {
      allowTestProvider: true,
      profile: async () => ({ name: 'Sam Example', skills: [], email: 'sam@gmail.com' }),
    });
    expect(await readResume(record(), real.deps)).toBe('read');
    expect(real.deps.model).toHaveBeenLastCalledWith(USER, 'platform');
    // Prod never allows the stub: the rule doesn't apply there.
    const prod = setup(upload(), {
      allowTestProvider: false,
      profile: async () => ({ name: 'Sam Example', skills: [], email: 'it-123@example.com' }),
    });
    expect(await readResume(record(), prod.deps)).toBe('read');
  });

  it('knows a test account by its example.com address', () => {
    expect(isTestAccount('it-abc@example.com')).toBe(true);
    expect(isTestAccount(' Fixed-Main@Example.COM ')).toBe(true);
    expect(isTestAccount('sam@example.co')).toBe(false);
    expect(isTestAccount('sam@notexample.com')).toBe(false);
    expect(isTestAccount(undefined)).toBe(false);
  });

  it('reads with the test key when the account has one, never the paid model (test stacks)', async () => {
    const { deps } = setup(upload(), {
      model: vi.fn(async () => stubTailoringSource('stub-model')),
    });
    expect(await readResume(record(), deps)).toBe('read');
    expect(deps.model).toHaveBeenCalledTimes(1);
    expect(deps.model).toHaveBeenCalledWith(USER, 'stub');
    expect(deps.model).not.toHaveBeenCalledWith(USER, 'platform');
  });

  it('calls nothing for a file already read (a second message)', async () => {
    const read = upload({
      structured: {
        s3Key: structuredKey(USER, DOC, 'etag-1'),
        eTag: 'etag-1',
        promptVersion: 'structure-resume@v1',
        coverage: 1,
        rejections: 0,
        createdAt: NOW.toISOString(),
      },
    });
    const { deps } = setup(read);
    expect(await readResume(record(), deps)).toBe('skipped');
    expect(deps.model).not.toHaveBeenCalled();
  });

  it.each([
    ['gone', null],
    ['not ready', upload({ status: 'processing' })],
    [
      'without text',
      upload({ parsed: { textS3Key: 'k', charCount: 0, noText: true, truncated: false } }),
    ],
    ['a generated version', upload({ origin: 'generated' as Document['origin'] })],
  ])('skips a résumé %s, calling nothing', async (_, doc) => {
    const { deps } = setup(doc);
    expect(await readResume(record(), deps)).toBe('skipped');
    expect(deps.model).not.toHaveBeenCalled();
  });

  it('skips an account being deleted', async () => {
    const { deps } = setup(upload(), { isBeingDeleted: vi.fn(async () => true) });
    expect(await readResume(record(), deps)).toBe('skipped');
    expect(deps.model).not.toHaveBeenCalled();
  });

  it('ends failed, without throwing, when there is no model', async () => {
    const { deps } = setup(upload(), { model: vi.fn(async () => 'key_missing' as const) });
    expect(await readResume(record(), deps)).toBe('failed');
  });

  it('ends failed, never thrown back to the queue (so no second call), when the read throws', async () => {
    const { deps } = setup();
    vi.mocked(deps.files.readText).mockRejectedValueOnce(new Error('S3 down'));
    await expect(readResume(record(), deps)).resolves.toBe('failed');
    expect(deps.recordMetrics).not.toHaveBeenCalled();
  });

  it('ends failed on a broken message', async () => {
    const { deps } = setup();
    expect(await readResume(record('not json'), deps)).toBe('failed');
    expect(await readResume(record({ userId: USER }), deps)).toBe('failed');
    expect(deps.documents.get).not.toHaveBeenCalled();
  });

  it('makes no call when too little time is left for one', async () => {
    const { deps } = setup(upload(), { remainingMs: () => 1_000 });
    expect(await readResume(record(), deps)).toBe('failed');
    expect(deps.recordMetrics).not.toHaveBeenCalled();
  });
});
