import { gunzipSync, gzipSync } from 'node:zlib';
import { type GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { CatalogSponsorFiles, SponsorFileError, sponsorFileKey } from '../src/index.js';

/** A bucket in memory; `denyMissing`: a missing key answers "access denied", as a role that may list the prefix only under a condition is answered. */
function bucket(denyMissing = false) {
  const stored = new Map<string, Uint8Array>();
  const send = vi.fn(async (cmd: PutObjectCommand | GetObjectCommand | ListObjectsV2Command) => {
    if (cmd instanceof PutObjectCommand) {
      stored.set(cmd.input.Key as string, cmd.input.Body as Uint8Array);
      return {};
    }
    if (cmd instanceof ListObjectsV2Command) {
      const prefix = cmd.input.Prefix as string;
      return {
        Contents: [...stored.keys()].filter((k) => k.startsWith(prefix)).map((Key) => ({ Key })),
      };
    }
    const body = stored.get(cmd.input.Key as string);
    if (body === undefined) {
      const e = new Error('missing');
      e.name = denyMissing ? 'AccessDenied' : 'NoSuchKey';
      throw e;
    }
    return { Body: { transformToByteArray: async () => body } };
  });
  return { send, stored, files: new CatalogSponsorFiles({ send } as never, 'B') };
}

describe('the sponsor files in S3 (#399)', () => {
  it('stores a source’s map gzipped under catalog/sponsors/, and reads it back', async () => {
    const { files, stored, send } = bucket();
    const map = { source: 'uscis_h1b', country: 'US', asOf: '2026-12-13', employers: {} };
    await files.save('uscis_h1b', map);
    expect(sponsorFileKey('uscis_h1b')).toBe('catalog/sponsors/uscis_h1b.json.gz');
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      Bucket: 'B',
      Key: 'catalog/sponsors/uscis_h1b.json.gz',
      ContentType: 'application/gzip',
    });
    const body = stored.get('catalog/sponsors/uscis_h1b.json.gz') as Uint8Array;
    expect(JSON.parse(gunzipSync(body).toString('utf8'))).toEqual(map);
    await expect(files.read('uscis_h1b')).resolves.toEqual(map);
  });

  it('reads none for a missing file, "access denied" by a role that lists only under a condition included', async () => {
    await expect(bucket().files.read('uk_sponsor_register')).resolves.toBeUndefined();
    await expect(bucket(true).files.read('uk_sponsor_register')).resolves.toBeUndefined();
  });

  it('throws SponsorFileError for a file that is not gzipped JSON', async () => {
    const { files, stored } = bucket();
    stored.set(sponsorFileKey('uscis_h1b'), Buffer.from('not gzip'));
    await expect(files.read('uscis_h1b')).rejects.toBeInstanceOf(SponsorFileError);
    stored.set(sponsorFileKey('uscis_h1b'), gzipSync(Buffer.from('{not json')));
    await expect(files.read('uscis_h1b')).rejects.toBeInstanceOf(SponsorFileError);
  });

  it('throws any other failure as it is (the bucket not answering)', async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error('slow down'), { name: 'SlowDown' });
    });
    const files = new CatalogSponsorFiles({ send } as never, 'B');
    await expect(files.read('uscis_h1b')).rejects.toThrow('slow down');
  });
});
