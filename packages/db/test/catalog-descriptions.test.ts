import { gunzipSync } from 'node:zlib';
import { type GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import {
  CatalogDescriptions,
  DESCRIPTION_MAX_CHARS,
  DescriptionKeyError,
  descriptionKey,
} from '../src/index.js';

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

  // #517: the visit worker may list the prefix only under a condition on it, so S3 answers
  // "access denied" for a file that is not there.
  describe('a role answered “access denied” for a missing file (#517)', () => {
    const denied = (listing: 'empty' | 'other' | 'denied' | 'failed') => {
      const send = vi.fn(async (cmd: { constructor: { name: string } }) => {
        if (cmd.constructor.name === 'GetObjectCommand') {
          throw Object.assign(new Error('Access Denied'), { name: 'AccessDenied' });
        }
        if (listing === 'denied') {
          throw Object.assign(new Error('Access Denied'), { name: 'AccessDenied' });
        }
        if (listing === 'failed') throw Object.assign(new Error('Slow down'), { name: 'SlowDown' });
        return listing === 'other'
          ? { Contents: [{ Key: `catalog/descriptions/${BOARD}/${JOB}.txt.gz` }] }
          : { Contents: [] };
      });
      return new CatalogDescriptions({ send } as never, 'B');
    };

    it('reads none when a listing of its own key does not have it', async () => {
      await expect(denied('empty').read(BOARD, JOB)).resolves.toBeUndefined();
    });

    it('throws when the file is there, or the listing is refused or fails', async () => {
      await expect(denied('other').read(BOARD, JOB)).rejects.toMatchObject({
        name: 'AccessDenied',
      });
      await expect(denied('denied').read(BOARD, JOB)).rejects.toMatchObject({
        name: 'AccessDenied',
      });
      await expect(denied('failed').read(BOARD, JOB)).rejects.toMatchObject({ name: 'SlowDown' });
    });
  });

  it('refuses a key that is not a board’s and a job’s, and a text that is too long', async () => {
    expect(() => descriptionKey('LANE#host', JOB)).toThrow(RangeError);
    expect(() => descriptionKey(BOARD, '../other')).toThrow(RangeError);
    expect(() => descriptionKey(BOARD, `${JOB}0`)).toThrow(RangeError);
    // #517: its own kind, so a reader tells our bug from the storage's failure.
    expect(() => descriptionKey(BOARD, `${JOB}0`)).toThrow(DescriptionKeyError);
    await expect(bucket().texts.read(BOARD, '../other')).rejects.toThrow(DescriptionKeyError);
    await expect(
      bucket().texts.save(BOARD, JOB, 'x'.repeat(DESCRIPTION_MAX_CHARS + 1)),
    ).rejects.toThrow(RangeError);
  });
});
