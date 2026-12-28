import { makeEicar } from '@jobdeputy/test-fixtures';
import { describe, expect, it, vi } from 'vitest';
import { handleScanResult } from '../src/document-worker.js';
import { scan } from '../src/scan-stand-in.js';

const key =
  'users/11111111-1111-4111-8111-111111111111/documents/01ARZ3NDEKTSV4RRFFQ69G5FAV/original';
const event = {
  Records: [
    { s3: { bucket: { name: 'b' }, object: { key: encodeURIComponent(key), eTag: 'e1' } } },
  ],
};

async function run(bytes: Uint8Array | undefined) {
  const order: string[] = [];
  const tag = vi.fn(async () => void order.push('tag'));
  const report = vi.fn(async (_event: unknown) => void order.push('report'));
  await scan(event, { read: async () => bytes, tag, report });
  return { order, tag, report };
}

describe('the scan stand-in (#1228)', () => {
  it('tags a clean file, then reports it', async () => {
    const { order, tag, report } = await run(new TextEncoder().encode('%PDF-1.7 a résumé'));
    expect(order).toEqual(['tag', 'report']);
    expect(tag).toHaveBeenCalledWith('b', key, 'NO_THREATS_FOUND');
    expect(report.mock.calls[0]?.[0]).toMatchObject({
      detail: { s3ObjectDetails: { bucketName: 'b', objectKey: key, eTag: 'e1' } },
    });
  });

  it('finds the EICAR test file, in a report the document worker acts on', async () => {
    const { tag, report } = await run(makeEicar());
    expect(tag).toHaveBeenCalledWith('b', key, 'THREATS_FOUND');
    const markRejected = vi.fn();
    const outcome = await handleScanResult(report.mock.calls[0]?.[0], {
      repo: { get: async () => ({}), markRejected } as never,
      storage: { get: vi.fn(), putText: vi.fn(), delete: vi.fn() },
      extract: vi.fn(),
      remainingMs: () => 60_000,
      audit: () => ({}) as never,
    });
    expect(outcome).toBe('rejected');
    expect(markRejected).toHaveBeenCalledOnce();
  });

  it('reports nothing for a file that is already gone', async () => {
    const { order } = await run(undefined);
    expect(order).toEqual([]);
  });
});
