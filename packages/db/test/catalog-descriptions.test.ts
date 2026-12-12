import { gunzipSync } from 'node:zlib';
import { type GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { CatalogDescriptions, DESCRIPTION_MAX_CHARS, descriptionKey } from '../src/index.js';

const BOARD = 'workday:acme.wd5.myworkdayjobs.com/careers';
const JOB = '0123456789abcdef0123456789abcdef';

/** A bucket in memory. */
function bucket() {
  const stored = new Map<string, Uint8Array>();
  const send = vi.fn(async (cmd: PutObjectCommand | GetObjectCommand) => {
    const key = cmd.input.Key as string;
    if (cmd instanceof PutObjectCommand) {
      stored.set(key, cmd.input.Body as Uint8Array);
      return {};
    }
    const body = stored.get(key);
    if (body === undefined) {
      const e = new Error('The specified key does not exist.');
      e.name = 'NoSuchKey';
      throw e;
    }
    return { Body: { transformToByteArray: async () => body } };
  });
  return { send, stored, texts: new CatalogDescriptions({ send } as never, 'B') };
}

describe('a catalog job’s description in S3 (#381)', () => {
  it('is gzipped plain text under the board and the job', async () => {
    const { texts, send, stored } = bucket();
    await texts.save(BOARD, JOB, 'Build services.\nRemote, UK.');
    const key = `catalog/descriptions/${BOARD}/${JOB}.txt.gz`;
    expect([...stored.keys()]).toEqual([key]);
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      Bucket: 'B',
      Key: key,
      ContentType: 'application/gzip',
    });
    expect(gunzipSync(stored.get(key) as Uint8Array).toString('utf8')).toBe(
      'Build services.\nRemote, UK.',
    );
    await expect(texts.read(BOARD, JOB)).resolves.toBe('Build services.\nRemote, UK.');
    // Written again (a message delivered twice): the same file.
    await texts.save(BOARD, JOB, 'Build services.\nRemote, UK.');
    expect(stored.size).toBe(1);
  });

  it('reads none for a job without one', async () => {
    await expect(bucket().texts.read(BOARD, JOB)).resolves.toBeUndefined();
  });

  it('refuses a key that is not a board’s and a job’s, and a text that is too long', async () => {
    expect(() => descriptionKey('LANE#host', JOB)).toThrow(RangeError);
    expect(() => descriptionKey(BOARD, '../other')).toThrow(RangeError);
    expect(() => descriptionKey(BOARD, `${JOB}0`)).toThrow(RangeError);
    await expect(
      bucket().texts.save(BOARD, JOB, 'x'.repeat(DESCRIPTION_MAX_CHARS + 1)),
    ).rejects.toThrow(RangeError);
  });
});
