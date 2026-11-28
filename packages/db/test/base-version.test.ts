import { describe, expect, it } from 'vitest';
import { madeFromCurrentBase } from '../src/index.js';

describe('madeFromCurrentBase (#124)', () => {
  const version = {
    baseDocumentId: 'B',
    createdAt: '2026-11-28T10:00:00.000Z',
    tailoring: { calls: 3, attempts: 1, baseETag: 'e1' },
  };
  const base = { documentId: 'B', eTag: 'e1' };
  const structured = (createdAt: string, edited?: boolean) => ({
    s3Key: 'k',
    eTag: 'e1',
    promptVersion: 'p',
    coverage: 1,
    rejections: 0,
    createdAt,
    ...(edited ? { edited } : {}),
  });

  it('is the same upload and file, and after the user’s last edit of its structure', () => {
    expect(madeFromCurrentBase(version, base)).toBe(true);
    expect(madeFromCurrentBase(version, { ...base, eTag: 'e2' })).toBe(false);
    expect(madeFromCurrentBase(version, { ...base, documentId: 'X' })).toBe(false);
    expect(madeFromCurrentBase(version, undefined)).toBe(false);
    // Edited after the version was made: no longer the base it was made from.
    expect(
      madeFromCurrentBase(version, {
        ...base,
        structured: structured('2026-11-28T11:00:00.000Z', true),
      }),
    ).toBe(false);
    expect(
      madeFromCurrentBase(version, {
        ...base,
        structured: structured('2026-11-28T09:00:00.000Z', true),
      }),
    ).toBe(true);
    // The model's copy (not an edit): its time doesn't matter.
    expect(
      madeFromCurrentBase(version, { ...base, structured: structured('2026-11-28T11:00:00.000Z') }),
    ).toBe(true);
  });
});
