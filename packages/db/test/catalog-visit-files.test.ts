import {
  DeleteObjectCommand,
  type GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import {
  CATALOG_CARRIED_MAX_CHARS,
  CATALOG_PAGES_MAX_CHARS,
  CatalogVisitFiles,
  pagesKey,
  pendingCloseKey,
  visitPlaceKey,
} from '../src/index.js';

const BOARD = 'workday:acme.wd5.myworkdayjobs.com/careers';
const VISIT = '3f2b8c1e-0d4a-4b7e-9a51-6c2d8e9f0a1b';
const AT = '2026-12-08T04:30:00.000Z';

type Cmd = PutObjectCommand | GetObjectCommand | DeleteObjectCommand;
/** A bucket in memory: what was put is what is read. */
function bucket(stored = new Map<string, string>()) {
  const send = vi.fn(async (cmd: Cmd) => {
    const key = cmd.input.Key as string;
    if (cmd instanceof PutObjectCommand) {
      stored.set(key, cmd.input.Body as string);
      return {};
    }
    if (cmd instanceof DeleteObjectCommand) {
      stored.delete(key);
      return {};
    }
    const body = stored.get(key);
    if (body === undefined) {
      const e = new Error('The specified key does not exist.');
      e.name = 'NoSuchKey';
      throw e;
    }
    return { Body: { transformToString: async () => body } };
  });
  return { send, stored, files: new CatalogVisitFiles({ send } as never, 'B') };
}

describe('a visit’s files in S3 (#372)', () => {
  it('keeps a long visit’s place under the board and the visit', async () => {
    const { files, send, stored } = bucket();
    const place = { at: AT, seen: ['a', 'b'], changed: true };
    await files.savePlace(BOARD, VISIT, place);
    const key = `catalog/visits/${BOARD}/${VISIT}.json`;
    expect([...stored.keys()]).toEqual([key]);
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      Bucket: 'B',
      Key: key,
      ContentType: 'application/json',
    });
    await expect(files.readPlace(BOARD, VISIT)).resolves.toEqual(place);
    await files.deletePlace(BOARD, VISIT);
    expect(stored.size).toBe(0);
  });

  it('keeps a pending close’s held-back jobs under the board', async () => {
    const { files, stored } = bucket();
    const pending = { visitId: VISIT, at: AT, jobIds: ['a', 'b', 'c'] };
    await files.savePending(BOARD, pending);
    expect([...stored.keys()]).toEqual([`catalog/pending/${BOARD}.json`]);
    await expect(files.readPending(BOARD)).resolves.toEqual(pending);
    await files.deletePending(BOARD);
    await expect(files.readPending(BOARD)).resolves.toBeUndefined();
  });

  it('answers nothing for a file that is gone, never an empty list', async () => {
    const { files } = bucket();
    await expect(files.readPlace(BOARD, VISIT)).resolves.toBeUndefined();
    await expect(files.readPending(BOARD)).resolves.toBeUndefined();
  });

  it('answers nothing for a file it cannot read as what it should be', async () => {
    const bad = [
      'not json',
      'null',
      '[]',
      JSON.stringify({ at: AT, seen: 'a', changed: false }),
      JSON.stringify({ at: AT, seen: ['a', 7], changed: false }),
      JSON.stringify({ at: 'soon', seen: [], changed: false }),
      JSON.stringify({ at: AT, seen: [] }),
    ];
    for (const body of bad) {
      const { files } = bucket(new Map([[visitPlaceKey(BOARD, VISIT), body]]));
      await expect(files.readPlace(BOARD, VISIT)).resolves.toBeUndefined();
    }
    for (const body of ['{}', JSON.stringify({ visitId: VISIT, at: AT, jobIds: [''] })]) {
      const { files } = bucket(new Map([[pendingCloseKey(BOARD), body]]));
      await expect(files.readPending(BOARD)).resolves.toBeUndefined();
    }
  });

  it('#380: keeps the earlier runs’ unread and listed jobs, and whether one left was not held open', async () => {
    for (const [extra, kept] of [
      [
        { unread: 4, listed: 10, lostUnread: true },
        { unread: 4, listed: 10, lostUnread: true },
      ],
      [{ unread: -1, listed: 1.5, lostUnread: 'yes' }, {}],
      [{ lostUnread: false }, {}],
    ] as const) {
      const body = JSON.stringify({ at: AT, seen: ['a'], changed: false, ...extra });
      const { files } = bucket(new Map([[visitPlaceKey(BOARD, VISIT), body]]));
      await expect(files.readPlace(BOARD, VISIT)).resolves.toEqual({
        at: AT,
        seen: ['a'],
        changed: false,
        ...kept,
      });
    }
  });

  it('#380: keeps the readers’ version the earlier runs read with, only a whole number', async () => {
    for (const [readers, kept] of [
      [3, { readers: 3 }],
      ['3', {}],
      [1.5, {}],
    ] as const) {
      const body = JSON.stringify({ at: AT, seen: ['a'], changed: false, readers });
      const { files } = bucket(new Map([[visitPlaceKey(BOARD, VISIT), body]]));
      await expect(files.readPlace(BOARD, VISIT)).resolves.toEqual({
        at: AT,
        seen: ['a'],
        changed: false,
        ...kept,
      });
    }
  });

  it('#463: keeps what the adapter carried to the visit’s next run, only text within its limit', async () => {
    for (const [carried, kept] of [
      ['{"v":1}', { carried: '{"v":1}' }],
      [7, {}],
      ['x'.repeat(CATALOG_CARRIED_MAX_CHARS + 1), {}],
    ] as const) {
      const body = JSON.stringify({ at: AT, seen: ['a'], changed: false, carried });
      const { files } = bucket(new Map([[visitPlaceKey(BOARD, VISIT), body]]));
      await expect(files.readPlace(BOARD, VISIT)).resolves.toEqual({
        at: AT,
        seen: ['a'],
        changed: false,
        ...kept,
      });
    }
  });

  it('#444: keeps when the read a place continues began, only a time', async () => {
    for (const [from, kept] of [
      ['2026-12-07T04:30:00.000Z', { from: '2026-12-07T04:30:00.000Z' }],
      ['yesterday', {}],
    ] as const) {
      const body = JSON.stringify({ at: AT, seen: ['a'], changed: false, from });
      const { files } = bucket(new Map([[visitPlaceKey(BOARD, VISIT), body]]));
      await expect(files.readPlace(BOARD, VISIT)).resolves.toEqual({
        at: AT,
        seen: ['a'],
        changed: false,
        ...kept,
      });
    }
  });

  it('#463: keeps a board’s page memory under the board, as the adapter wrote it', async () => {
    const { files, send, stored } = bucket();
    const text = '{"v":1,"pages":{}}';
    await files.savePages(BOARD, text);
    expect([...stored.keys()]).toEqual([`catalog/pages/${BOARD}.json`]);
    expect(pagesKey(BOARD)).toBe(`catalog/pages/${BOARD}.json`);
    expect(send.mock.calls[0]?.[0].input).toMatchObject({ ContentType: 'application/json' });
    await expect(files.readPages(BOARD)).resolves.toBe(text);
    // Gone, or larger than any the adapter writes: none.
    const { files: none } = bucket();
    await expect(none.readPages(BOARD)).resolves.toBeUndefined();
    const big = bucket(new Map([[pagesKey(BOARD), 'x'.repeat(CATALOG_PAGES_MAX_CHARS + 1)]]));
    await expect(big.files.readPages(BOARD)).resolves.toBeUndefined();
    await expect(files.savePages(BOARD, 'x'.repeat(CATALOG_PAGES_MAX_CHARS + 1))).rejects.toThrow(
      RangeError,
    );
    expect(() => pagesKey('bad key')).toThrow(RangeError);
  });

  it('drops anything else a file holds', async () => {
    const body = JSON.stringify({ at: AT, seen: ['a'], changed: false, userId: 'u' });
    const { files } = bucket(new Map([[visitPlaceKey(BOARD, VISIT), body]]));
    await expect(files.readPlace(BOARD, VISIT)).resolves.toEqual({
      at: AT,
      seen: ['a'],
      changed: false,
    });
  });

  describe('a role that may list these prefixes only (S3 then says "access denied" for a missing file)', () => {
    const denied = () => {
      const e = new Error('Access Denied');
      e.name = 'AccessDenied';
      return e;
    };
    /** `listed`: what a listing of the file's own key answers, or an error. */
    function narrow(listed: { Key: string }[] | Error) {
      const send = vi.fn(async (cmd: GetObjectCommand | ListObjectsV2Command) => {
        if (cmd instanceof ListObjectsV2Command) {
          if (listed instanceof Error) throw listed;
          return { Contents: listed };
        }
        throw denied();
      });
      return { send, files: new CatalogVisitFiles({ send } as never, 'B') };
    }

    it('reads a file as gone when a listing of its own key does not have it', async () => {
      const { files, send } = narrow([]);
      await expect(files.readPlace(BOARD, VISIT)).resolves.toBeUndefined();
      const list = send.mock.calls[1]?.[0] as ListObjectsV2Command;
      expect(list.input).toEqual({ Bucket: 'B', Prefix: visitPlaceKey(BOARD, VISIT), MaxKeys: 1 });
      // Another file that only starts with the same key is not this file.
      const other = narrow([{ Key: `${pendingCloseKey(BOARD)}.bak` }]);
      await expect(other.files.readPending(BOARD)).resolves.toBeUndefined();
    });

    it('throws when the file is there but may not be read, or nothing may be listed', async () => {
      const there = narrow([{ Key: visitPlaceKey(BOARD, VISIT) }]);
      await expect(there.files.readPlace(BOARD, VISIT)).rejects.toThrow('Access Denied');
      const blind = narrow(denied());
      await expect(blind.files.readPending(BOARD)).rejects.toThrow('Access Denied');
    });

    it('throws a listing’s own failure, so a busy S3 never reads as a missing permission', async () => {
      const slow = new Error('Slow down');
      slow.name = 'SlowDown';
      await expect(narrow(slow).files.readPlace(BOARD, VISIT)).rejects.toThrow('Slow down');
    });
  });

  it('throws any other failure: a file that cannot be reached is not a file that is gone', async () => {
    const failed = new Error('Slow down');
    failed.name = 'SlowDown';
    const send = vi.fn().mockRejectedValue(failed);
    const files = new CatalogVisitFiles({ send } as never, 'B');
    await expect(files.readPlace(BOARD, VISIT)).rejects.toThrow('Slow down');
    await expect(files.readPending(BOARD)).rejects.toThrow('Slow down');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('refuses a key that is not a board’s or a visit’s, before any request', async () => {
    const { files, send } = bucket();
    expect(() => visitPlaceKey('LANE#x', VISIT)).toThrow(RangeError);
    expect(() => visitPlaceKey(BOARD, '../other')).toThrow(RangeError);
    expect(() => pendingCloseKey('Greenhouse:Upper')).toThrow(RangeError);
    // S3 takes a key of at most 1,024 bytes: the longest board key (500 bytes) fits, and a
    // longer one is no board key.
    const longest = `workday:${'語'.repeat(164)}`;
    expect(Buffer.byteLength(longest)).toBe(500);
    expect(Buffer.byteLength(visitPlaceKey(longest, VISIT))).toBeLessThan(1024);
    expect(Buffer.byteLength(pendingCloseKey(longest))).toBeLessThan(1024);
    expect(() => pendingCloseKey(`${longest}é`)).toThrow(RangeError);
    // Every method fails the same way: a rejection, never a throw before there is a promise.
    await expect(files.savePlace(BOARD, 'x', { at: AT, seen: [], changed: false })).rejects.toThrow(
      RangeError,
    );
    await expect(files.deletePlace(BOARD, 'x')).rejects.toThrow(RangeError);
    await expect(files.readPlace(BOARD, 'x')).rejects.toThrow(RangeError);
    await expect(files.deletePending('LANE#x')).rejects.toThrow(RangeError);
    expect(send).not.toHaveBeenCalled();
  });
});
