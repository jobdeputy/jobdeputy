import { gunzipSync, gzipSync } from 'node:zlib';
import {
  DeleteObjectCommand,
  type GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { CatalogSnapshotStore, catalogJobFromImage, SNAPSHOT_DAMAGED } from '../src/index.js';

type Cmd = PutObjectCommand | GetObjectCommand | DeleteObjectCommand;

const failure = (name: string, code: number) =>
  Object.assign(new Error(name), { name, $metadata: { httpStatusCode: code } });

/** A bucket in memory that keeps S3's conditions: `If-Match` and `If-None-Match: *`. */
function bucket() {
  const stored = new Map<string, { body: Uint8Array; etag: string }>();
  let writes = 0;
  const send = vi.fn(async (cmd: Cmd) => {
    const key = cmd.input.Key as string;
    if (cmd instanceof PutObjectCommand) {
      const { IfMatch, IfNoneMatch, Body } = cmd.input;
      const now = stored.get(key);
      if (IfNoneMatch === '*' && now) throw failure('PreconditionFailed', 412);
      if (IfMatch !== undefined && !now) throw failure('NoSuchKey', 404);
      if (IfMatch !== undefined && now?.etag !== IfMatch) throw failure('PreconditionFailed', 412);
      writes += 1;
      stored.set(key, { body: Buffer.from(Body as string | Uint8Array), etag: `"e${writes}"` });
      return {};
    }
    if (cmd instanceof DeleteObjectCommand) {
      const now = stored.get(key);
      if (cmd.input.IfMatch !== undefined) {
        if (!now) throw failure('NoSuchKey', 404);
        if (now.etag !== cmd.input.IfMatch) throw failure('PreconditionFailed', 412);
      }
      stored.delete(key);
      return {};
    }
    const now = stored.get(key);
    if (!now) throw failure('NoSuchKey', 404);
    return { ETag: now.etag, Body: { transformToByteArray: async () => now.body } };
  });
  return { send, stored, store: new CatalogSnapshotStore({ send } as never, 'B') };
}

const FILE = 'catalog/snapshots/v1/us/it/software/1-0.jsonl.gz';
const MANIFEST = 'catalog/snapshots/v1/us/it/manifest.json';

describe('the snapshots’ store in S3 (#382)', () => {
  it('reads nothing where there is no object', async () => {
    expect(await bucket().store.get(FILE)).toBeUndefined();
  });

  it('stores a .gz key compressed and reads it back as text, with its version', async () => {
    const { store, stored, send } = bucket();
    const text = '{"v":1,"seq":1,"jobs":0}\n';
    expect(await store.put(FILE, text, undefined)).toBe(true);
    expect(gunzipSync(stored.get(FILE)?.body as Uint8Array).toString()).toBe(text);
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      Bucket: 'B',
      IfNoneMatch: '*',
      ContentType: 'application/gzip',
    });
    expect(await store.get(FILE)).toEqual({ text, version: '"e1"' });
  });

  it('stores the manifest as it is', async () => {
    const { store, stored } = bucket();
    await store.put(MANIFEST, '{"v":1}\n', undefined);
    expect(Buffer.from(stored.get(MANIFEST)?.body as Uint8Array).toString()).toBe('{"v":1}\n');
    expect((await store.get(MANIFEST))?.text).toBe('{"v":1}\n');
  });

  it('refuses a write when the object is not at the version read', async () => {
    const { store } = bucket();
    await store.put(MANIFEST, 'one', undefined);
    const first = await store.get(MANIFEST);
    // There is one by now.
    expect(await store.put(MANIFEST, 'again', undefined)).toBe(false);
    expect(await store.put(MANIFEST, 'two', first?.version)).toBe(true);
    // Another writer was there.
    expect(await store.put(MANIFEST, 'three', first?.version)).toBe(false);
    expect((await store.get(MANIFEST))?.text).toBe('two');
    // It was removed since.
    await store.remove(MANIFEST);
    expect(await store.put(MANIFEST, 'four', '"e2"')).toBe(false);
  });

  it('reads a conditional write that met another one as refused', async () => {
    const send = vi.fn(async () => {
      throw failure('ConditionalRequestConflict', 409);
    });
    const store = new CatalogSnapshotStore({ send } as never, 'B');
    expect(await store.put(MANIFEST, 'x', '"e1"')).toBe(false);
  });

  it('throws any other failure, of a read or a write', async () => {
    const send = vi.fn(async () => {
      throw failure('AccessDenied', 403);
    });
    const store = new CatalogSnapshotStore({ send } as never, 'B');
    await expect(store.get(MANIFEST)).rejects.toThrow('AccessDenied');
    await expect(store.put(MANIFEST, 'x', undefined)).rejects.toThrow('AccessDenied');
    // A missing object is no answer to a write that expects none.
    const gone = new CatalogSnapshotStore(
      {
        send: vi.fn(async () => {
          throw failure('NoSuchKey', 404);
        }),
      } as never,
      'B',
    );
    await expect(gone.put(MANIFEST, 'x', undefined)).rejects.toThrow('NoSuchKey');
  });

  it('reads "access denied" for a key a listing does not hold as no object', async () => {
    // The role lists the bucket only under a prefix: S3 then says 403 for a missing object.
    const denied = (listed: string[] | 'denied') =>
      new CatalogSnapshotStore(
        {
          send: vi.fn(async (cmd: unknown) => {
            if (cmd instanceof ListObjectsV2Command) {
              if (listed === 'denied') throw failure('AccessDenied', 403);
              expect(cmd.input).toMatchObject({ Prefix: MANIFEST, MaxKeys: 1 });
              return { Contents: listed.map((Key) => ({ Key })) };
            }
            throw failure('AccessDenied', 403);
          }),
        } as never,
        'B',
      );
    expect(await denied([]).get(MANIFEST)).toBeUndefined();
    // A longer key is not this one.
    expect(await denied([`${MANIFEST}.bak`]).get(MANIFEST)).toBeUndefined();
    // It is there: the refusal is real. And so is one the role may not even list.
    await expect(denied([MANIFEST]).get(MANIFEST)).rejects.toThrow('AccessDenied');
    await expect(denied('denied').get(MANIFEST)).rejects.toThrow('AccessDenied');
    // A conditional write of an object that has gone is refused, not thrown.
    expect(await denied([]).put(MANIFEST, 'x', '"e1"')).toBe(false);
    await expect(denied([]).put(MANIFEST, 'x', undefined)).rejects.toThrow('AccessDenied');
  });

  it('reads once more when the object appeared between the read and the listing', async () => {
    let reads = 0;
    const send = vi.fn(async (cmd: unknown) => {
      if (cmd instanceof ListObjectsV2Command) return { Contents: [{ Key: MANIFEST }] };
      reads += 1;
      if (reads === 1) throw failure('AccessDenied', 403);
      return { ETag: '"e1"', Body: { transformToByteArray: async () => Buffer.from('now') } };
    });
    const store = new CatalogSnapshotStore({ send } as never, 'B');
    expect(await store.get(MANIFEST)).toEqual({ text: 'now', version: '"e1"' });
  });

  it('reads bytes that are not gzip once more, then says the file is damaged', async () => {
    const good = gzipSync('ok\n');
    const serve = (bodies: Uint8Array[]) => {
      const send = vi.fn(async () => ({
        ETag: '"e1"',
        Body: { transformToByteArray: async () => bodies.shift() },
      }));
      return { send, store: new CatalogSnapshotStore({ send } as never, 'B') };
    };
    // A download cut short, then whole.
    const once = serve([good.subarray(0, 5), good]);
    expect(await once.store.get(FILE)).toEqual({ text: 'ok\n', version: '"e1"' });
    const twice = serve([Buffer.from('plain'), Buffer.from('plain')]);
    const error = await twice.store.get(FILE).catch((e) => e);
    expect(error.name).toBe(SNAPSHOT_DAMAGED);
    // With the version of what was read: the repair removes that object and no other.
    expect(error.version).toBe('"e1"');
    expect(error.message).toContain('Not a snapshot file');
    expect(twice.send).toHaveBeenCalledTimes(2);
  });

  it('reads the second read as it reads the first', async () => {
    // Refused, listed, then bytes that do not open: a damaged file, by its name.
    let reads = 0;
    const send = vi.fn(async (cmd: unknown) => {
      if (cmd instanceof ListObjectsV2Command) return { Contents: [{ Key: FILE }] };
      reads += 1;
      if (reads === 1) throw failure('AccessDenied', 403);
      return { ETag: '"e1"', Body: { transformToByteArray: async () => Buffer.from('plain') } };
    });
    const error = await new CatalogSnapshotStore({ send } as never, 'B').get(FILE).catch((e) => e);
    expect(error.name).toBe(SNAPSHOT_DAMAGED);
    // Bytes that do not open, then no object: none.
    const bodies: (Uint8Array | undefined)[] = [Buffer.from('plain'), undefined];
    const gone = vi.fn(async () => {
      const body = bodies.shift();
      if (body === undefined) throw failure('NoSuchKey', 404);
      return { ETag: '"e1"', Body: { transformToByteArray: async () => body } };
    });
    expect(await new CatalogSnapshotStore({ send: gone } as never, 'B').get(FILE)).toBeUndefined();
  });

  it('writes the archive whatever is there, and removes an object', async () => {
    const { store, stored, send } = bucket();
    const key = 'catalog/archive/2026-12/09/7001.jsonl.gz';
    await store.write(key, 'a\n');
    await store.write(key, 'b\n');
    expect(gunzipSync(stored.get(key)?.body as Uint8Array).toString()).toBe('b\n');
    expect(send.mock.calls[1]?.[0].input).not.toHaveProperty('IfMatch');
    await store.remove(key);
    await store.remove(key);
    expect(stored.size).toBe(0);
  });

  it('removes an object only while it is the one that was read', async () => {
    const { store, stored, send } = bucket();
    await store.put(FILE, 'a\n', undefined);
    const first = (await store.get(FILE))?.version as string;
    await store.put(FILE, 'b\n', first);
    // Another object by now: left.
    expect(await store.removeIf(FILE, first)).toBe(false);
    expect(stored.has(FILE)).toBe(true);
    const second = (await store.get(FILE))?.version as string;
    expect(await store.removeIf(FILE, second)).toBe(true);
    expect(send.mock.calls.at(-1)?.[0].input).toEqual({ Bucket: 'B', Key: FILE, IfMatch: second });
    expect(stored.has(FILE)).toBe(false);
    // Not there any more: no failure, and nothing removed.
    expect(await store.removeIf(FILE, second)).toBe(false);
    // A role that may list only under a prefix is refused for an object that is not there.
    const refused = vi.fn(async (cmd: Cmd) => {
      if (cmd instanceof DeleteObjectCommand) throw failure('AccessDenied', 403);
      return { Contents: [] };
    });
    expect(
      await new CatalogSnapshotStore({ send: refused } as never, 'B').removeIf(FILE, 'x'),
    ).toBe(false);
    // Any other failure is thrown.
    const down = vi.fn(async () => {
      throw failure('InternalError', 500);
    });
    await expect(
      new CatalogSnapshotStore({ send: down } as never, 'B').removeIf(FILE, 'x'),
    ).rejects.toThrow('InternalError');
  });
});

describe('listing the snapshots (#382, the weekly repair)', () => {
  it('gives every key under the prefix, page after page', async () => {
    const send = vi.fn(async (cmd: ListObjectsV2Command) =>
      cmd.input.ContinuationToken === undefined
        ? {
            Contents: [{ Key: 'catalog/snapshots/v1/us/it/manifest.json' }, {}],
            IsTruncated: true,
            NextContinuationToken: 'next',
          }
        : {
            Contents: [
              {
                Key: 'catalog/snapshots/v1/us/it/software/1-0.jsonl.gz',
                ETag: '"e1"',
                LastModified: new Date('2026-12-10T12:00:00.000Z'),
              },
            ],
          },
    );
    const store = new CatalogSnapshotStore({ send } as never, 'B');
    // Each with the version a conditional removal takes, and the time of its last write.
    await expect(store.list('catalog/snapshots/v1/')).resolves.toEqual([
      { key: 'catalog/snapshots/v1/us/it/manifest.json' },
      {
        key: 'catalog/snapshots/v1/us/it/software/1-0.jsonl.gz',
        version: '"e1"',
        modifiedAt: new Date('2026-12-10T12:00:00.000Z'),
      },
    ]);
    expect(send.mock.calls.map(([cmd]) => cmd.input)).toEqual([
      { Bucket: 'B', Prefix: 'catalog/snapshots/v1/' },
      { Bucket: 'B', Prefix: 'catalog/snapshots/v1/', ContinuationToken: 'next' },
    ]);
  });

  it('gives nothing where there is nothing, and throws a refusal', async () => {
    const empty = new CatalogSnapshotStore({ send: vi.fn(async () => ({})) } as never, 'B');
    await expect(empty.list('catalog/snapshots/v1/')).resolves.toEqual([]);
    const refused = new CatalogSnapshotStore(
      {
        send: vi.fn(async () => {
          throw failure('AccessDenied', 403);
        }),
      } as never,
      'B',
    );
    await expect(refused.list('catalog/')).rejects.toThrow('AccessDenied');
  });
});

describe('a job from a stream image (#382)', () => {
  it('reads sets as sorted lists and numbers as numbers', () => {
    const job = catalogJobFromImage({
      boardKey: { S: 'greenhouse:acme' },
      jobId: { S: 'ats:greenhouse:acme:1' },
      rev: { N: '3' },
      countries: { SS: ['US', 'GB'] },
      occ: { M: { confidence: { N: '0.9' }, method: { S: 'exact' } } },
      locations: { L: [{ M: { text: { S: 'Austin' } } }] },
    });
    expect(job).toMatchObject({
      boardKey: 'greenhouse:acme',
      rev: 3,
      countries: ['GB', 'US'],
      occ: { confidence: 0.9, method: 'exact' },
      locations: [{ text: 'Austin' }],
    });
    expect(job.remoteCountries).toBeUndefined();
  });
});
