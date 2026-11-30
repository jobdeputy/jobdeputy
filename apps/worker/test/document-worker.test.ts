import type { AuditWrite, Document } from '@jobdeputy/db';
import { documentKeys } from '@jobdeputy/shared';
import { makeDocx, makePdf } from '@jobdeputy/test-fixtures';
import type { SQSRecord } from 'aws-lambda';
import { strToU8 } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import {
  type DocumentDeps,
  handleScanResult,
  MESSAGES,
  processRecord,
  s3Storage,
  systemAudit,
} from '../src/document-worker.js';
import { extractDocumentText } from '../src/extract.js';

const USER = '14e85498-1111-2222-3333-444455556666';
const DOC = '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2D';
const KEY = `users/${USER}/documents/${DOC}/original`;
const TEXT_KEY = documentKeys(USER, DOC).text;

function scan(status: string, over: { key?: string; eTag?: string } = {}) {
  return {
    'detail-type': 'GuardDuty Malware Protection Object Scan Result',
    detail: {
      scanStatus: 'COMPLETED',
      s3ObjectDetails: { bucketName: 'b', objectKey: over.key ?? KEY, eTag: over.eTag ?? 'e1' },
      scanResultDetails: { scanResultStatus: status },
    },
  };
}

/** In-memory storage and a repository with the real transition rules. */
function world(
  file: Uint8Array | undefined,
  format: Document['format'] = 'pdf',
  initial?: Partial<Document>,
) {
  const objects = new Map<string, { bytes: Uint8Array | string; eTag: string }>();
  if (file) objects.set(KEY, { bytes: file, eTag: 'e1' });
  let doc: Partial<Document> | undefined = {
    userId: USER,
    documentId: DOC,
    status: 'pending',
    format,
    ...initial,
  };
  /** Audit entries written with each change, like the real transactions (T06d). */
  const audits: { name: string; id: string; actor: string }[] = [];
  const record = (write: AuditWrite) =>
    audits.push({ name: write.entry.name, id: write.entry.entity.id, actor: write.entry.actor });
  const deps: DocumentDeps = {
    remainingMs: () => 60_000,
    audit: systemAudit('Audit', () => '01J8ZQ4Y3N5W6X7Y8Z9A0B1C2E'),
    extract: extractDocumentText,
    storage: {
      get: async (key, eTag) => {
        const o = objects.get(key);
        return o && o.eTag === eTag && typeof o.bytes !== 'string' ? o.bytes : undefined;
      },
      putText: async (key, text) => {
        objects.set(key, { bytes: text, eTag: 't' });
      },
      delete: vi.fn(async (keys: string[]) => {
        for (const k of keys) objects.delete(k);
      }),
    },
    repo: {
      get: async () => (doc ? (structuredClone(doc) as Document) : undefined),
      startProcessing: async (_u, _d, eTag, size) => {
        if (!doc || !(doc.status === 'pending' || doc.eTag !== eTag)) return undefined;
        doc = { ...doc, status: 'processing', eTag, sizeBytes: size };
        return doc as Document;
      },
      markReady: async (_u, _d, eTag, parsed, audit) => {
        if (!doc || doc.eTag !== eTag) return undefined;
        doc = { ...doc, status: 'ready', parsed };
        record(audit);
        return doc as Document;
      },
      markFailed: async (_u, _d, reason, audit, eTag) => {
        if (!doc || (eTag && doc.eTag !== eTag)) return undefined;
        doc = { ...doc, status: 'failed', error: reason };
        record(audit);
        return doc as Document;
      },
      markRejected: async (_u, _d, reason, audit) => {
        if (!doc) return undefined;
        doc = { ...doc, status: 'rejected', error: reason };
        record(audit);
        return doc as Document;
      },
    },
  };
  return { deps, objects, audits, doc: () => doc, remove: () => (doc = undefined) };
}

describe('document worker', () => {
  it('stores the text outside the scanned prefix, so it is never scanned again', () => {
    expect(KEY.startsWith('users/')).toBe(true);
    expect(TEXT_KEY).toBe(`derived/users/${USER}/documents/${DOC}/text.txt`);
    expect(TEXT_KEY.startsWith('users/')).toBe(false);
  });

  it('extracts a clean PDF and stores its text', async () => {
    const w = world(makePdf([['Ada Lovelace', 'Engineer']]));
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), w.deps)).resolves.toBe('ready');
    expect(w.doc()).toMatchObject({
      status: 'ready',
      eTag: 'e1',
      parsed: { pageCount: 1, noText: false },
    });
    expect(String(w.objects.get(TEXT_KEY)?.bytes)).toContain('Ada Lovelace');
    expect(w.audits).toEqual([{ name: 'document.ready', id: DOC, actor: 'system' }]);
  });

  it('extracts a clean DOCX', async () => {
    const w = world(makeDocx(['TypeScript']), 'docx');
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), w.deps)).resolves.toBe('ready');
    expect(String(w.objects.get(TEXT_KEY)?.bytes)).toContain('TypeScript');
  });

  it('deletes infected files and rejects the document, even if it was ready', async () => {
    const w = world(makePdf([['x']]), 'pdf', { status: 'ready', eTag: 'old' });
    await expect(handleScanResult(scan('THREATS_FOUND'), w.deps)).resolves.toBe('rejected');
    expect(w.doc()).toMatchObject({ status: 'rejected', error: MESSAGES.threat });
    expect(w.objects.size).toBe(0);
    expect(w.audits.map((a) => a.name)).toEqual(['document.rejected']);
  });

  it.each([
    ['UNSUPPORTED', MESSAGES.unscannable],
    ['ACCESS_DENIED', MESSAGES.unscannable],
    ['FAILED', MESSAGES.scanFailed],
  ])('never keeps a file whose scan result is %s', async (status, message) => {
    const w = world(makePdf([['x']]));
    await expect(handleScanResult(scan(status), w.deps)).resolves.toBe('failed');
    expect(w.doc()).toMatchObject({ status: 'failed', error: message });
    expect(w.objects.size).toBe(0);
    expect(w.audits.map((a) => a.name)).toEqual(['document.failed']);
  });

  it('fails a file whose content does not match its type, and deletes it', async () => {
    const w = world(strToU8('not a pdf'));
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), w.deps)).resolves.toBe('failed');
    expect(w.doc()?.error).toContain('not a valid PDF');
    expect(w.objects.has(KEY)).toBe(false);
  });

  it('skips duplicate scan events for the same file', async () => {
    const w = world(makePdf([['x']]));
    await handleScanResult(scan('NO_THREATS_FOUND'), w.deps);
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), w.deps)).resolves.toBe('duplicate');
    // A duplicate event records nothing more.
    expect(w.audits.map((a) => a.name)).toEqual(['document.ready']);
  });

  it('reprocesses a re-upload (new ETag) of a ready document', async () => {
    const w = world(makeDocx(['Second version']), 'docx', { status: 'ready', eTag: 'old' });
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), w.deps)).resolves.toBe('ready');
    expect(w.doc()?.eTag).toBe('e1');
  });

  it('ignores events for a file that changed since the scan', async () => {
    const w = world(makePdf([['x']]));
    await expect(
      handleScanResult(scan('NO_THREATS_FOUND', { eTag: 'stale' }), w.deps),
    ).resolves.toBe('stale');
    expect(w.doc()?.status).toBe('pending');
  });

  it('removes files that have no document', async () => {
    const w = world(makePdf([['x']]));
    w.remove();
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), w.deps)).resolves.toBe('orphan');
    expect(w.objects.size).toBe(0);
  });

  it.each([
    'users/x/documents/y/text.txt',
    `derived/users/${USER}/documents/${DOC}/text.txt`,
    'malware-protection-resource-validation-object',
    `users/${USER}/documents/${DOC}/text.txt`,
    `users/../documents/${DOC}/original`,
  ])('ignores other objects: %s', async (key) => {
    const w = world(makePdf([['x']]));
    await expect(handleScanResult(scan('THREATS_FOUND', { key }), w.deps)).resolves.toBe('ignored');
    expect(w.objects.size).toBe(1);
  });

  it('retries transient errors and marks the document failed on the last attempt', async () => {
    const w = world(makePdf([['x']]));
    w.deps.storage.get = vi.fn(async () => {
      throw new Error('S3 unavailable');
    });
    const record = (n: number) =>
      ({
        body: JSON.stringify(scan('NO_THREATS_FOUND')),
        attributes: { ApproximateReceiveCount: String(n) },
      }) as unknown as SQSRecord;
    await expect(processRecord(record(1), w.deps)).rejects.toThrow('S3 unavailable');
    expect(w.doc()?.status).toBe('pending');
    await expect(processRecord(record(3), w.deps)).rejects.toThrow('S3 unavailable');
    expect(w.doc()).toMatchObject({ status: 'failed', error: MESSAGES.processing });
  });

  it('treats AccessDenied as gone only when the document is gone too (#227)', async () => {
    const denied = () => {
      throw Object.assign(new Error('AccessDenied'), { name: 'AccessDenied' });
    };
    // Still there: a real denial, retried (then the dead-letter alarm).
    const kept = world(makePdf([['x']]));
    kept.deps.storage.get = vi.fn(async () => denied());
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), kept.deps)).rejects.toThrow(
      'AccessDenied',
    );
    expect(kept.doc()?.status).toBe('pending');
    // Deleted after the first read: the upload went with it.
    const gone = world(makePdf([['x']]));
    const doc = gone.doc();
    gone.deps.repo.get = vi.fn().mockResolvedValueOnce(doc).mockResolvedValue(undefined);
    gone.deps.storage.get = vi.fn(async () => denied());
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), gone.deps)).resolves.toBe('stale');
    // A repeat of the scan event after the worker itself removed the file and failed the
    // document (for example too large): nothing to do, no retries into the dead-letter queue.
    const failed = world(makePdf([['x']]));
    const before = failed.doc();
    failed.deps.repo.get = vi
      .fn()
      .mockResolvedValueOnce(before)
      .mockResolvedValue({ ...before, status: 'failed' });
    failed.deps.storage.get = vi.fn(async () => denied());
    await expect(handleScanResult(scan('NO_THREATS_FOUND'), failed.deps)).resolves.toBe('stale');
  });

  it('rejects malformed messages', async () => {
    const w = world(undefined);
    await expect(handleScanResult({ hello: 1 }, w.deps)).rejects.toThrow('Malformed');
  });
});

describe('s3Storage.get (#227)', () => {
  const failing = (name: string) =>
    s3Storage('bucket', {
      send: vi.fn(async () => {
        throw Object.assign(new Error(name), { name });
      }),
    } as never);

  it.each(['PreconditionFailed', 'NoSuchKey'])(
    'treats %s as an upload that is gone',
    async (name) => {
      await expect(failing(name).get('users/u/documents/d/original', '"e"')).resolves.toBe(
        undefined,
      );
    },
  );

  it.each(['AccessDenied', 'SlowDown'])(
    'throws %s, for the caller to judge or retry',
    async (name) => {
      await expect(failing(name).get('users/u/documents/d/original', '"e"')).rejects.toThrow(name);
    },
  );
});
