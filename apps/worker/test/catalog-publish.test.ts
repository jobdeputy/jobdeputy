import {
  archiveKey,
  descriptionKey,
  manifestKey,
  readManifest,
  readShard,
  shardKey,
} from '@jobdeputy/catalog';
import type { CatalogJob } from '@jobdeputy/db';
import { CATALOG_PUBLISH_LOGGED, TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import type { DynamoDBRecord, DynamoDBStreamEvent } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PublishBatchError,
  type PublishStore,
  publishBatch,
  type StreamChange,
} from '../src/catalog-publish.js';
import { changeOf, FAILED_BATCH_WAIT_MS, lagMs, runBatch } from '../src/catalog-publish-worker.js';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const AT = new Date('2026-12-09T23:59:58.000Z');

function job(id: string, over: Partial<CatalogJob> = {}): CatalogJob {
  return {
    boardKey: 'greenhouse:acme',
    jobId: `ats:greenhouse:acme:${id}`,
    title: `Engineer ${id}`,
    jobUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
    contentHash: 'c',
    locations: [{ text: 'Austin, TX', city: 'Austin', country: 'US' }],
    countries: ['US'],
    field: 'it',
    family: 'software',
    occ: { method: 'exact', confidence: 0.9 },
    classifierVersion: 1,
    firstSeenAt: '2026-12-01T00:00:00.000Z',
    changedAt: '2026-12-01T00:00:00.000Z',
    rev: 1,
    dupKey: `acme|engineer ${id}|austin`,
    detail: { state: 'not_needed' },
    source: { adapter: 'greenhouse' },
    schemaVersion: 1,
    ...over,
  };
}

let sequence = 100;
const change = (old: CatalogJob | undefined, next: CatalogJob | undefined): StreamChange => {
  sequence += 1;
  return {
    ...(old ? { old } : {}),
    ...(next ? { new: next } : {}),
    id: `e${sequence}`,
    at: AT,
  };
};

/** An in-memory store with versions, as S3's conditional writes behave. */
function memory() {
  const objects = new Map<string, { text: string; version: string }>();
  const removed: string[] = [];
  let writes = 0;
  const fail = new Set<string>();
  const store: PublishStore = {
    get: async (key) => {
      if ([...fail].some((part) => key.includes(part))) throw new Error(`S3 is down for ${key}`);
      return objects.get(key);
    },
    put: async (key, text, version) => {
      if (objects.get(key)?.version !== version) return false;
      writes += 1;
      objects.set(key, { text, version: `v${writes}` });
      return true;
    },
    write: async (key, text) => {
      if ([...fail].some((part) => key.includes(part))) throw new Error(`S3 is down for ${key}`);
      writes += 1;
      objects.set(key, { text, version: `v${writes}` });
    },
    remove: async (key) => {
      if ([...fail].some((part) => key.includes(part))) throw new Error(`S3 is down for ${key}`);
      removed.push(key);
      objects.delete(key);
    },
  };
  const lines = (country: string, field = 'it', family = 'software') => {
    const stored = objects.get(shardKey({ country, field, family }, '1-0'));
    return stored ? readShard(stored.text).lines.map((l) => l.jobId) : undefined;
  };
  return { store, objects, removed, fail, lines };
}

const deps = (m: ReturnType<typeof memory>, table: CatalogJob[] = []) => ({
  store: m.store,
  jobs: {
    getJob: vi.fn(async (boardKey: string, jobId: string) =>
      table.find((j) => j.boardKey === boardKey && j.jobId === jobId),
    ),
  },
  now: () => NOW,
});

describe('a batch of the jobs’ stream (#382)', () => {
  it('puts each job in the files of its countries and commits each manifest', async () => {
    const m = memory();
    const a = job('1', { countries: ['US', 'GB'] });
    const { family: _, ...b } = job('2', { field: 'unclassified' });
    const report = await publishBatch(deps(m), [change(undefined, a), change(undefined, b)]);
    expect(report).toMatchObject({ records: 2, jobs: 2, manifests: 3, files: 3, failed: [] });
    expect(m.lines('us')).toEqual([a.jobId]);
    expect(m.lines('gb')).toEqual([a.jobId]);
    expect(m.lines('us', 'unclassified', 'none')).toEqual([b.jobId]);
    const manifest = readManifest(m.objects.get(manifestKey('us', 'it'))?.text ?? '');
    expect(manifest.families.software).toMatchObject({ seq: 1, jobs: 1 });
  });

  it('counts the open jobs that are in no file, and not the closed or the test ones', async () => {
    const m = memory();
    const report = await publishBatch(deps(m), [
      change(undefined, job('1', { countries: [] })),
      change(undefined, job('2', { family: 'Not A Folder' })),
      change(undefined, job('3', { countries: [], closedAt: '2026-12-09T00:00:00.000Z' })),
      change(undefined, job('4', { boardKey: `${TEST_BOARD_PREFIX}x`, countries: [] })),
    ]);
    expect(report).toMatchObject({ jobs: 4, manifests: 0, files: 0, noCountry: 1, badName: 1 });
    expect(m.objects.size).toBe(0);
  });

  it('publishes a test board’s jobs only where it is told to', async () => {
    const m = memory();
    const mine = job('1', { boardKey: `${TEST_BOARD_PREFIX}x`, countries: ['ZZ'] });
    await publishBatch(deps(m), [change(undefined, mine)]);
    expect(m.objects.size).toBe(0);
    const report = await publishBatch({ ...deps(m), testBoards: true }, [change(undefined, mine)]);
    expect(report).toMatchObject({ manifests: 1, files: 1 });
    expect(m.lines('zz')).toEqual([mine.jobId]);
  });

  it('takes a closed job out of its file, and a replay of the batch changes nothing', async () => {
    const m = memory();
    const open = job('1');
    const closed = job('1', { rev: 2, closedAt: '2026-12-09T00:00:00.000Z' });
    await publishBatch(deps(m), [change(undefined, open), change(undefined, job('2'))]);
    const batch = [change(open, closed)];
    await publishBatch(deps(m), batch);
    expect(m.lines('us')).toEqual([job('2').jobId]);
    const before = m.objects.get(
      shardKey({ country: 'us', field: 'it', family: 'software' }, '1-0'),
    );
    expect(await publishBatch(deps(m), batch)).toMatchObject({ files: 0, failed: [] });
    // And the first batch again, as a stream replays from an older place.
    await publishBatch(deps(m), [change(undefined, open)]);
    expect(m.objects.get(shardKey({ country: 'us', field: 'it', family: 'software' }, '1-0'))).toBe(
      before,
    );
  });

  it('archives the jobs a batch deleted in one file, named by the first of them', async () => {
    const m = memory();
    const gone = job('1', { rev: 3, closedAt: '2026-11-25T00:00:00.000Z', closedReason: 'gone' });
    const test = job('2', {
      boardKey: `${TEST_BOARD_PREFIX}x`,
      closedAt: '2026-11-25T00:00:00.000Z',
    });
    const first = change(gone, undefined);
    const report = await publishBatch(deps(m), [
      first,
      change(test, undefined),
      change(job('3', { closedAt: '2026-11-25T00:00:00.000Z' }), undefined),
    ]);
    expect(report).toMatchObject({ archived: 2, descriptionsRemoved: 0, manifests: 0 });
    const key = archiveKey(AT, first.id);
    expect(key).toBe(`catalog/archive/2026-12/09/${first.id}.jsonl.gz`);
    const lines = (m.objects.get(key)?.text ?? '')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      jobId: gone.jobId,
      rev: 3,
      closedAt: '2026-11-25T00:00:00.000Z',
      closedReason: 'gone',
      deletedAt: AT.toISOString(),
    });
    expect(lines[0]).not.toHaveProperty('seq');
  });

  it('does not archive a job that was deleted and written again in the batch', async () => {
    const m = memory();
    const old = job('1', { closedAt: '2026-11-25T00:00:00.000Z' });
    const report = await publishBatch(deps(m), [
      change(old, undefined),
      change(undefined, job('1', { rev: 1 })),
    ]);
    expect(report).toMatchObject({ archived: 0, files: 1 });
    expect(m.lines('us')).toEqual([old.jobId]);
  });

  it('removes a deleted job’s description only when the table holds no such job', async () => {
    const m = memory();
    const stored = { state: 'fetched' } as const;
    const gone = job('1', { detail: stored, closedAt: '2026-11-25T00:00:00.000Z' });
    const back = job('2', { detail: stored, closedAt: '2026-11-25T00:00:00.000Z' });
    const never = job('3', { closedAt: '2026-11-25T00:00:00.000Z' });
    const test = job('4', { boardKey: `${TEST_BOARD_PREFIX}x`, detail: stored });
    // #381: a file may be left by a job its posting was found gone for after its text.
    const found = job('5', {
      detail: { state: 'not_needed', goneAt: '2026-11-24T00:00:00.000Z' },
      closedAt: '2026-11-25T00:00:00.000Z',
    });
    // Or by one given up after its tries.
    const given = job('6', {
      detail: { state: 'not_needed', triedAt: '2026-11-24T00:00:00.000Z', tries: 3 },
      closedAt: '2026-11-25T00:00:00.000Z',
    });
    const d = deps(m, [job('2', { rev: 1 })]);
    const report = await publishBatch(d, [
      change(gone, undefined),
      change(back, undefined),
      change(never, undefined),
      change(test, undefined),
      change(found, undefined),
      change(given, undefined),
    ]);
    expect(report).toMatchObject({ archived: 5, descriptionsRemoved: 4 });
    expect(m.removed.sort()).toEqual(
      [
        descriptionKey(gone.boardKey, gone.jobId),
        descriptionKey(test.boardKey, test.jobId),
        descriptionKey(found.boardKey, found.jobId),
        descriptionKey(given.boardKey, given.jobId),
      ].sort(),
    );
    // Only the jobs that may have a stored description are asked of the table.
    expect(d.jobs.getJob).toHaveBeenCalledTimes(5);
  });

  it('does the rest when one country fails, then throws so the batch comes again', async () => {
    const m = memory();
    m.fail.add('/gb/');
    const a = job('1', { countries: ['US', 'GB'] });
    const gone = job('2', { closedAt: '2026-11-25T00:00:00.000Z' });
    const batch = [change(undefined, a), change(gone, undefined)];
    const error = await publishBatch(deps(m), batch).catch((e) => e);
    expect(error).toBeInstanceOf(PublishBatchError);
    expect(error.report).toMatchObject({ failed: ['gb/it'], files: 1, archived: 1 });
    expect(m.lines('us')).toEqual([a.jobId]);
    m.fail.clear();
    expect(await publishBatch(deps(m), batch)).toMatchObject({ failed: [], files: 1, archived: 1 });
    expect(m.lines('gb')).toEqual([a.jobId]);
    expect(m.lines('us')).toEqual([a.jobId]);
  });

  it('says so when the archive or a description cannot be written', async () => {
    const m = memory();
    m.fail.add('catalog/archive/');
    m.fail.add('catalog/descriptions/');
    const gone = job('1', { detail: { state: 'fetched' }, closedAt: '2026-11-25T00:00:00.000Z' });
    const error = await publishBatch(deps(m), [change(gone, undefined)]).catch((e) => e);
    expect(error).toBeInstanceOf(PublishBatchError);
    expect(error.report.failed).toEqual(['archive', 'descriptions']);
    expect(error.causes).toHaveLength(2);
  });
});

const S = (value: string) => ({ S: value });
const N = (value: number) => ({ N: String(value) });
const image = (j: CatalogJob) => ({
  boardKey: S(j.boardKey),
  jobId: S(j.jobId),
  title: S(j.title),
  jobUrl: S(j.jobUrl),
  contentHash: S(j.contentHash),
  locations: {
    L: j.locations.map((l) => ({ M: { text: S(l.text), country: S(l.country ?? '') } })),
  },
  ...(j.countries?.length ? { countries: { SS: j.countries } } : {}),
  field: S(j.field),
  ...(j.family ? { family: S(j.family) } : {}),
  occ: { M: { method: S(j.occ.method), confidence: N(j.occ.confidence) } },
  classifierVersion: N(j.classifierVersion),
  firstSeenAt: S(j.firstSeenAt),
  changedAt: S(j.changedAt),
  rev: N(j.rev),
  dupKey: S(j.dupKey),
  detail: { M: { state: S(j.detail.state) } },
  source: { M: { adapter: S(j.source.adapter) } },
  schemaVersion: N(1),
});
const record = (old: CatalogJob | undefined, next: CatalogJob | undefined, seq = '7001') =>
  ({
    eventID: `ab${seq}`,
    eventName: next ? (old ? 'MODIFY' : 'INSERT') : 'REMOVE',
    dynamodb: {
      SequenceNumber: seq,
      ApproximateCreationDateTime: AT.getTime() / 1000,
      ...(old ? { OldImage: image(old) } : {}),
      ...(next ? { NewImage: image(next) } : {}),
    },
  }) as unknown as DynamoDBRecord;

describe('the publisher’s handler (#382)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const logLines = () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    return () =>
      [...out.mock.calls, ...err.mock.calls, ...logged.mock.calls]
        .map(([chunk]) => String(chunk))
        .filter((line) => line.includes(`"message":"${CATALOG_PUBLISH_LOGGED}"`))
        .map((line) => JSON.parse(line) as Record<string, unknown>);
  };

  it('reads a stream record’s images as jobs: sets sorted, numbers as numbers', () => {
    const read = changeOf(record(undefined, job('1', { countries: ['US', 'GB'], rev: 4 })));
    expect(read).toMatchObject({ id: 'ab7001', at: AT });
    expect(read.old).toBeUndefined();
    expect(read.new).toMatchObject({ countries: ['GB', 'US'], rev: 4, occ: { confidence: 0.9 } });
  });

  it('refuses an image that is no whole job', () => {
    const bad = record(undefined, job('1'));
    delete (bad.dynamodb as { NewImage: Record<string, unknown> }).NewImage.dupKey;
    expect(() => changeOf(bad)).toThrow('is not whole');
    expect(() => changeOf({ dynamodb: {} } as DynamoDBRecord)).toThrow('no sequence number');
    expect(() => changeOf({ dynamodb: { SequenceNumber: '1' } } as DynamoDBRecord)).toThrow(
      'has no ID',
    );
    // Anything the rules read: a field, and countries that are a list of strings.
    const noField = record(undefined, job('1'));
    delete (noField.dynamodb as { NewImage: Record<string, unknown> }).NewImage.field;
    expect(() => changeOf(noField)).toThrow('is not whole');
    const oddCountries = record(undefined, job('1'));
    (oddCountries.dynamodb as { NewImage: Record<string, unknown> }).NewImage.countries = {
      N: '1',
    };
    expect(() => changeOf(oddCountries)).toThrow('is not whole');
    // A `rev` no file's line can hold, and a number past what JSON can.
    const half = record(undefined, job('1'));
    (half.dynamodb as { NewImage: Record<string, unknown> }).NewImage.rev = { N: '1.5' };
    expect(() => changeOf(half)).toThrow('is not whole');
    const huge = record(undefined, job('1'));
    (huge.dynamodb as { NewImage: Record<string, unknown> }).NewImage.salary = {
      M: { max: { N: '12345678901234567890' }, currency: { S: 'USD' }, period: { S: 'year' } },
    };
    expect(() => changeOf(huge)).toThrow('is not whole');
    // A delete of something that never was a job.
    const gone = record(job('1'), undefined);
    delete (gone.dynamodb as { OldImage: Record<string, unknown> }).OldImage.detail;
    expect(() => changeOf(gone)).toThrow('holds no whole job');
  });

  it('still reads the new state of a job whose old image is not whole', () => {
    const changed = record(job('1'), job('1', { rev: 2 }));
    delete (changed.dynamodb as { OldImage: Record<string, unknown> }).OldImage.dupKey;
    const read = changeOf(changed);
    expect(read.old).toBeUndefined();
    expect(read.new).toMatchObject({ rev: 2 });
    // Nor one that cannot be read at all.
    const odd = record(job('1'), job('1', { rev: 2 }));
    (odd.dynamodb as { OldImage: Record<string, unknown> }).OldImage.rev = { N: '1.5E+30' };
    expect(changeOf(odd)).toMatchObject({ new: { rev: 2 } });
    expect(changeOf(odd).old).toBeUndefined();
  });

  it('publishes a batch and logs one line with what it did', async () => {
    const lines = logLines();
    const m = memory();
    const wait = vi.fn(async () => {});
    const event: DynamoDBStreamEvent = {
      Records: [record(undefined, job('1')), record(undefined, job('2'), '7002')],
    };
    await runBatch(event, deps(m), wait);
    expect(m.lines('us')).toHaveLength(2);
    expect(wait).not.toHaveBeenCalled();
    // With the snapshot's age: how long the batch's oldest record had waited.
    expect(lines()).toEqual([
      expect.objectContaining({
        level: 'INFO',
        records: 2,
        jobs: 2,
        files: 1,
        failed: [],
        lagMs: NOW.getTime() - AT.getTime(),
      }),
    ]);
  });

  it('measures a batch’s age from its oldest record, and says none when no record has a time', () => {
    const at = (ms: number) => ({ ...changeOf(record(undefined, job('1'))), at: new Date(ms) });
    const now = new Date(10_000);
    expect(lagMs([at(4_000), at(1_000), at(7_000)], now)).toBe(9_000);
    // A record without its time (read as 0) is left out; a clock that is behind gives 0.
    expect(lagMs([at(0), at(6_000)], now)).toBe(4_000);
    expect(lagMs([at(12_000)], now)).toBe(0);
    expect(lagMs([at(0)], now)).toBeUndefined();
    expect(lagMs([], now)).toBeUndefined();
  });

  it('waits, then throws a batch that failed, with what it did in the line', async () => {
    const lines = logLines();
    const m = memory();
    m.fail.add('/us/');
    const wait = vi.fn(async () => {});
    const event: DynamoDBStreamEvent = { Records: [record(undefined, job('1'))] };
    await expect(runBatch(event, deps(m), wait)).rejects.toBeInstanceOf(PublishBatchError);
    expect(wait).toHaveBeenCalledWith(FAILED_BATCH_WAIT_MS);
    expect(lines()).toEqual([
      expect.objectContaining({
        level: 'ERROR',
        failed: ['us/it'],
        lagMs: NOW.getTime() - AT.getTime(),
        error: [expect.stringContaining('S3 is down')],
      }),
    ]);
  });

  it('leaves out a record that is no job, says so, and publishes the rest', async () => {
    const lines = logLines();
    const m = memory();
    const bad = record(undefined, job('9'), '7003');
    delete (bad.dynamodb as { NewImage: Record<string, unknown> }).NewImage.dupKey;
    const event = { Records: [record(undefined, job('1')), bad] };
    await runBatch(event, deps(m), async () => {});
    expect(m.lines('us')).toEqual([job('1').jobId]);
    expect(lines()).toEqual([
      expect.objectContaining({ level: 'INFO', records: 2, unreadable: 1, jobs: 1 }),
    ]);
  });

  it('does not wait before it throws a batch that only a damaged file failed', async () => {
    logLines();
    const m = memory();
    m.objects.set(manifestKey('us', 'it'), { text: 'not a manifest', version: 'v0' });
    const wait = vi.fn(async () => {});
    const event = { Records: [record(undefined, job('1'))] };
    const error = await runBatch(event, deps(m), wait).catch((e) => e);
    expect(error).toBeInstanceOf(PublishBatchError);
    expect(error.retryable).toBe(false);
    expect(wait).not.toHaveBeenCalled();
    // The store's own error for bytes that are not gzip counts the same, by its name.
    const notGzip = Object.assign(new Error('Not a snapshot file: x is not gzip'), {
      name: 'SnapshotDamagedError',
    });
    expect(new PublishBatchError(error.report, [notGzip]).retryable).toBe(false);
    // With another fault beside it, the wait is worth it.
    m.fail.add('/gb/');
    const both = { Records: [record(undefined, job('2', { countries: ['US', 'GB'] }), '7005')] };
    await expect(runBatch(both, deps(m), wait)).rejects.toMatchObject({ retryable: true });
    expect(wait).toHaveBeenCalledTimes(1);
  });
});
