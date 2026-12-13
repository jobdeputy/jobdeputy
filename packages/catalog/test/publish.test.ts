import type { CatalogJob } from '@jobdeputy/shared';
import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  adoptable,
  applyToFamily,
  archiveKey,
  archiveLine,
  descriptionKey,
  type FamilyChange,
  type GroupChanges,
  groupChanges,
  keptOut,
  type Manifest,
  manifestKey,
  PUBLISH_ATTEMPTS,
  PublishContendedError,
  placements,
  publishGroups,
  readLines,
  readManifest,
  readShard,
  type ShardFile,
  SnapshotDamagedError,
  type SnapshotLine,
  type SnapshotStore,
  type Stored,
  shardKey,
  shardName,
  shardOf,
  shardsTouched,
  shardText,
  unpublished,
} from '../src/publish.js';

const NOW = new Date('2026-12-10T12:00:00.000Z');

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

const US = { country: 'us', field: 'it', family: 'software' };

/** An in-memory store with versions, as S3's conditional writes behave. */
function memory() {
  const objects = new Map<string, Stored>();
  let writes = 0;
  const store: SnapshotStore = {
    get: async (key) => objects.get(key),
    put: async (key, text, version) => {
      if (objects.get(key)?.version !== version) return false;
      writes += 1;
      objects.set(key, { text, version: `v${writes}` });
      return true;
    },
  };
  const manifest = (country = 'us', field = 'it'): Manifest | undefined => {
    const stored = objects.get(manifestKey(country, field));
    return stored ? readManifest(stored.text) : undefined;
  };
  const shard = (name = '1-0', placement = US): ShardFile | undefined => {
    const stored = objects.get(shardKey(placement, name));
    return stored ? readShard(stored.text) : undefined;
  };
  return { store, objects, manifest, shard };
}

/** A file holding these jobs, as a first write makes it. */
const written = (...jobs: CatalogJob[]): ShardFile =>
  applyToFamily(
    undefined,
    new Map([['1-0', undefined]]),
    jobs.map((j) => ({ jobId: j.jobId, rev: j.rev, job: j, dupKeys: [j.dupKey] })),
    NOW,
  ).write[0]?.file as ShardFile;

const publish = (store: SnapshotStore, records: Parameters<typeof groupChanges>[0]) => {
  const groups = groupChanges(records);
  const byManifest = new Map<string, GroupChanges[]>();
  for (const group of groups) {
    const key = `${group.placement.country}/${group.placement.field}`;
    byManifest.set(key, [...(byManifest.get(key) ?? []), group]);
  }
  return Promise.all(
    [...byManifest.values()].map((list) => {
      const first = (list[0] as GroupChanges).placement;
      return publishGroups(store, first.country, first.field, list, NOW);
    }),
  );
};

describe('a damaged file', () => {
  it('is told apart from any other failure, whatever is wrong with it', () => {
    for (const text of ['', 'not json', '{"v":2}', '{"v":1,"seq":1,"jobs":1}\n']) {
      expect(() => readShard(text)).toThrow(SnapshotDamagedError);
    }
    for (const text of ['', 'not json', '{"v":1}', '{"v":1,"families":{"a":{}}}']) {
      expect(() => readManifest(text)).toThrow(SnapshotDamagedError);
    }
  });
});

describe('the archive and a description’s path', () => {
  it('names a batch’s archive file by the day and the stream’s ID of its first job’s record', () => {
    expect(archiveKey(new Date('2026-12-31T23:59:59.000Z'), '4b25f7e1c0d94a2e')).toBe(
      'catalog/archive/2026-12/31/4b25f7e1c0d94a2e.jsonl.gz',
    );
    // Never a path of someone's making.
    expect(() => archiveKey(NOW, '../x')).toThrow('Not a stream record ID');
  });

  it('archives what a reader’s line held, and how the job ended', () => {
    const line = archiveLine(
      job('1', { rev: 4, closedAt: '2026-12-02T00:00:00.000Z', closedReason: 'gone', ttl: 1 }),
    );
    expect(line).toMatchObject({ jobId: job('1').jobId, rev: 4, closedReason: 'gone' });
    expect(line).not.toHaveProperty('seq');
    expect(line).not.toHaveProperty('ttl');
    expect(archiveLine(job('2'))).not.toHaveProperty('closedAt');
  });

  it('publishes the employer’s sponsor record with the job, and none for a job without one (#399)', () => {
    const sponsor = {
      source: 'uscis_h1b' as const,
      matchedName: 'ACME INC',
      approvals: 5,
      fiscalYear: 2025,
      asOf: '2026-12-13',
    };
    expect(archiveLine(job('1', { sponsor }))).toMatchObject({ sponsor });
    expect(archiveLine(job('2'))).not.toHaveProperty('sponsor');
  });

  it('keeps a description under its board and job', () => {
    expect(descriptionKey('greenhouse:acme', 'ats:greenhouse:acme:1')).toBe(
      'catalog/descriptions/greenhouse:acme/ats:greenhouse:acme:1.txt.gz',
    );
  });

  it('publishes a test board only when told to', () => {
    const mine = job('1', { boardKey: `${TEST_BOARD_PREFIX}x`, countries: ['ZZ', 'IN'] });
    expect(placements(mine)).toEqual([]);
    // And then only under the code no country has, whatever places it names.
    expect(placements(mine, { testBoards: true })).toEqual([{ ...US, country: 'zz' }]);
    expect(groupChanges([{ new: mine }], { testBoards: true })).toHaveLength(1);
    const real = job('2', { boardKey: `${TEST_BOARD_PREFIX}x`, countries: ['IN', 'GB'] });
    expect(unpublished(real, { testBoards: true })).toBe('test');
    expect(placements(real, { testBoards: true })).toEqual([]);
  });
});

describe('where a job is published', () => {
  it('is in the file of every country it is in or open to', () => {
    expect(
      placements(job('1', { countries: ['US', 'GB'], remoteCountries: ['IN', 'US'] })),
    ).toEqual([
      { country: 'gb', field: 'it', family: 'software' },
      { country: 'in', field: 'it', family: 'software' },
      { country: 'us', field: 'it', family: 'software' },
    ]);
  });

  it('is in no file when closed, of a test board, or with no country', () => {
    expect(unpublished(job('1'))).toBeUndefined();
    expect(unpublished(job('1', { closedAt: '2026-12-02T00:00:00.000Z' }))).toBe('closed');
    expect(unpublished(job('1', { boardKey: `${TEST_BOARD_PREFIX}x` }))).toBe('test');
    const nowhere = job('1');
    delete nowhere.countries;
    expect(unpublished(nowhere)).toBe('no_country');
    expect(unpublished(job('1', { countries: ['USA', ''] }))).toBe('no_country');
    expect(placements(nowhere)).toEqual([]);
  });

  it('refuses a family that is no path part, and files an unclassified job under none', () => {
    expect(unpublished(job('1', { family: '../x' }))).toBe('bad_name');
    expect(unpublished(job('1', { family: 'Soft Ware' }))).toBe('bad_name');
    const plain = job('1', { field: 'unclassified' });
    delete plain.family;
    expect(placements(plain)).toEqual([{ country: 'us', field: 'unclassified', family: 'none' }]);
  });

  it('serves a text read again for a new field’s facts meanwhile (#381)', async () => {
    const { store, shard } = memory();
    const kept = job('1', { detail: { state: 'wanted', kept: true } });
    await publish(store, [{ new: kept }]);
    const line = shard()?.lines[0] as unknown as Record<string, unknown> | undefined;
    expect(line?.hasDescription).toBe(true);
  });

  it('serves the text a revised posting had while its new one is waited for (#517)', async () => {
    const { store, shard } = memory();
    const stale = job('1', { detail: { state: 'wanted', stale: true } });
    await publish(store, [{ new: stale }]);
    const line = shard()?.lines[0] as unknown as Record<string, unknown> | undefined;
    expect(line?.hasDescription).toBe(true);
  });

  it('gives a reader only the attributes a line is made of', async () => {
    // What a visit keeps for itself (the feed's own values, #380's `asListed`) is not for
    // readers: a new attribute reaches a line only when `lineOf` names it.
    const { store, shard } = memory();
    const kept = { ...job('1'), asListed: { locations: [{ text: 'as the feed gave it' }] } };
    await publish(store, [{ new: kept }]);
    const line = shard()?.lines[0] as unknown as Record<string, unknown>;
    expect(line.asListed).toBeUndefined();
    expect(Object.keys(line).sort()).toEqual(
      [
        'boardKey',
        'changedAt',
        'classifierVersion',
        'countries',
        'dupKey',
        'family',
        'field',
        'firstSeenAt',
        'hasDescription',
        'jobId',
        'jobUrl',
        'locations',
        'occ',
        'rev',
        'seq',
        'source',
        'title',
      ].sort(),
    );
  });

  it('names its keys', () => {
    expect(manifestKey('us', 'it')).toBe('catalog/snapshots/v1/us/it/manifest.json');
    expect(shardKey(US, shardName(2, 1))).toBe('catalog/snapshots/v1/us/it/software/2-1.jsonl.gz');
    expect(shardOf('a', 1)).toBe(0);
    expect(shardOf('acme|engineer|austin', 4)).toBe(shardOf('acme|engineer|austin', 4));
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k) => shardOf(k, 4))).size).toBe(
      4,
    );
  });
});

describe('a file', () => {
  it('reads back what it wrote, and refuses anything else', () => {
    const result = applyToFamily(
      undefined,
      new Map([['1-0', undefined]]),
      [{ jobId: job('1').jobId, rev: 1, job: job('1'), dupKeys: [job('1').dupKey] }],
      NOW,
    );
    const file = result.write[0]?.file as ShardFile;
    expect(readShard(shardText(file))).toEqual(file);
    expect(() => readShard('')).toThrow('no header');
    expect(() => readShard('{"v":2,"seq":1}\n')).toThrow('no header');
    expect(() => readShard('{"v":1,"seq":1}\n')).toThrow('no header');
    expect(() => readShard('{"v":1,"seq":1,"jobs":1}\n{"jobId":"x"}\n')).toThrow('not a job');
    expect(() => readShard('{"v":1,"seq":1,"jobs":1}\n')).toThrow('cut short');
    expect(() => readShard('{"v":1,"seq":1,"jobs":0}\n{"gone":1}\n')).toThrow('that left');
    const left = { seq: 2, lines: [], gone: [{ gone: 'j', rev: 3, at: NOW.toISOString() }] };
    expect(readShard(shardText(left))).toEqual(left);
    expect(() => readManifest('{"v":1}')).toThrow('Not a snapshot manifest');
    expect(() => readManifest('{"v":1,"families":{"a":{"seq":1,"shards":0,"files":{}}}}')).toThrow(
      'not readable',
    );
  });
});

describe('a batch of changes', () => {
  it('writes a new job, then its change with the same number, then removes it when it closes', async () => {
    const { store, manifest, shard } = memory();
    await publish(store, [{ new: job('1') }, { new: job('2') }]);
    expect(manifest()?.families.software).toMatchObject({
      seq: 1,
      shards: 1,
      jobs: 2,
      files: { '1-0': { seq: 1, jobs: 2 } },
    });
    expect(shard()?.lines.map((line) => [line.jobId, line.seq, line.rev])).toEqual([
      [job('1').jobId, 1, 1],
      [job('2').jobId, 1, 1],
    ]);

    await publish(store, [{ old: job('1'), new: job('1', { rev: 2, title: 'Changed' }) }]);
    expect(shard()?.lines[0]).toMatchObject({ title: 'Changed', rev: 2, seq: 1 });
    expect(manifest()?.families.software?.seq).toBe(2);

    await publish(store, [
      {
        old: job('1', { rev: 2 }),
        new: job('1', { rev: 3, closedAt: '2026-12-10T00:00:00.000Z' }),
      },
      { new: job('3') },
    ]);
    expect(shard()?.lines.map((line) => [line.jobId, line.seq])).toEqual([
      [job('2').jobId, 1],
      [job('3').jobId, 3],
    ]);
    expect(manifest()?.families.software).toMatchObject({ seq: 3, jobs: 2 });
  });

  it('skips a record that is replayed, and writes nothing for it', async () => {
    const { store, objects } = memory();
    await publish(store, [{ new: job('1', { rev: 2 }) }]);
    const before = new Map(objects);
    const [report] = await publish(store, [
      { new: job('1', { rev: 1 }) },
      { new: job('1', { rev: 2 }) },
    ]);
    expect(report).toEqual({ files: 0, retries: 0 });
    expect(objects).toEqual(before);
  });

  it('takes only the last record of a job, in every file an earlier one named', async () => {
    const { store, shard } = memory();
    const gb = { country: 'gb', field: 'it', family: 'software' };
    await publish(store, [{ new: job('1', { countries: ['US', 'GB'] }) }]);
    expect(shard('1-0', gb)?.lines).toHaveLength(1);
    // It leaves the UK and changes family in one batch.
    await publish(store, [
      { old: job('1', { countries: ['US', 'GB'] }), new: job('1', { rev: 2 }) },
      { old: job('1', { rev: 2 }), new: job('1', { rev: 3, family: 'data' }) },
    ]);
    expect(shard('1-0', gb)?.lines).toEqual([]);
    expect(shard('1-0')?.lines).toEqual([]);
    expect(shard('1-0', { ...US, family: 'data' })?.lines[0]).toMatchObject({ rev: 3, seq: 1 });
  });

  it('removes a deleted job only when the line is no newer', async () => {
    const { store, shard } = memory();
    await publish(store, [{ new: job('1', { rev: 5 }) }]);
    await publish(store, [{ old: job('1', { rev: 4 }) }]);
    expect(shard()?.lines).toHaveLength(1);
    await publish(store, [{ old: job('1', { rev: 5 }) }]);
    expect(shard()?.lines).toEqual([]);
  });

  it('does not put back a job that left, when an older record comes again', async () => {
    const { store, shard, objects } = memory();
    const gb = { country: 'gb', field: 'it', family: 'software' };
    const both = job('1', { countries: ['US', 'GB'] });
    await publish(store, [{ new: both }]);
    await publish(store, [{ old: both, new: job('1', { rev: 2 }) }]);
    await publish(store, [{ old: job('1', { rev: 2 }), new: job('1', { rev: 3, closedAt: 'x' }) }]);
    expect(shard()?.gone).toEqual([{ gone: job('1').jobId, rev: 3, at: NOW.toISOString() }]);
    const before = new Map(objects);
    await publish(store, [{ new: both }]);
    await publish(store, [{ old: both, new: job('1', { rev: 2 }) }]);
    expect(objects).toEqual(before);
    expect(shard('1-0', gb)?.lines).toEqual([]);
    // A close that comes before the record it follows leaves its mark all the same.
    await publish(store, [{ old: job('5'), new: job('5', { rev: 2, closedAt: 'x' }) }]);
    await publish(store, [{ new: job('5') }]);
    expect(shard()?.lines).toEqual([]);
    // Two days on a mark no longer holds, though nothing wrote the file since: the posting is
    // listed again after its closed item expired, and starts at `rev` 1.
    const later = new Date(NOW.getTime() + 49 * 3_600_000);
    const [back] = groupChanges([{ new: job('1') }]);
    await publishGroups(store, 'us', 'it', [back as GroupChanges], later);
    expect(shard()?.lines.map((line) => [line.jobId, line.rev])).toEqual([[job('1').jobId, 1]]);
    // And the marks go with the file's next write.
    const [first] = groupChanges([{ new: job('6') }]);
    await publishGroups(store, 'us', 'it', [first as GroupChanges], later);
    expect(shard()?.gone).toEqual([]);
  });

  it('takes a family of any name, and refuses groups that are not its own', async () => {
    const { store, manifest } = memory();
    await publish(store, [{ new: job('1', { family: 'constructor' }) }]);
    await publish(store, [{ new: job('2', { family: 'constructor' }) }]);
    expect(manifest()?.families.constructor).toMatchObject({ seq: 2, jobs: 2 });
    const [group] = groupChanges([{ new: job('3') }]);
    await expect(publishGroups(store, 'gb', 'it', [group as GroupChanges], NOW)).rejects.toThrow(
      'is not of gb/it',
    );
    await expect(
      publishGroups(store, 'us', 'it', [group as GroupChanges, group as GroupChanges], NOW),
    ).rejects.toThrow('Two groups');
  });

  it('gives a job that comes back a new number', async () => {
    const { store, shard } = memory();
    await publish(store, [{ new: job('1') }]);
    await publish(store, [{ old: job('1'), new: job('1', { rev: 2, closedAt: 'x' }) }]);
    await publish(store, [{ old: job('1', { rev: 2, closedAt: 'x' }), new: job('1', { rev: 3 }) }]);
    expect(shard()?.lines[0]).toMatchObject({ rev: 3, seq: 3 });
  });

  it('never publishes a test board or a job with no country', async () => {
    const { store, objects } = memory();
    const nowhere = job('2');
    delete nowhere.countries;
    await publish(store, [
      { new: job('1', { boardKey: `${TEST_BOARD_PREFIX}a` }) },
      { new: nowhere },
    ]);
    expect(objects.size).toBe(0);
  });
});

describe('duplicates', () => {
  const twin = (board: string, over: Partial<CatalogJob> = {}) =>
    job('1', {
      boardKey: `greenhouse:${board}`,
      jobId: `ats:greenhouse:${board}:1`,
      dupKey: 'acme|engineer|austin',
      descriptionHash: 'h',
      ...over,
    });

  it('collapse across boards with one key and one description, the first seen staying', async () => {
    const { store, shard, manifest } = memory();
    await publish(store, [
      { new: twin('acme-eu', { firstSeenAt: '2026-12-02T00:00:00.000Z' }) },
      { new: twin('acme') },
    ]);
    const lines = shard()?.lines ?? [];
    expect(lines.map((line) => [line.boardKey, line.dupOf])).toEqual([
      ['greenhouse:acme-eu', 'ats:greenhouse:acme:1'],
      ['greenhouse:acme', undefined],
    ]);
    expect(manifest()?.families.software?.jobs).toBe(1);
    expect(readLines(shard() as ShardFile, 1, 0).jobs).toHaveLength(1);

    // The first one closes: the other is the job now, and is not new again.
    await publish(store, [{ old: twin('acme'), new: twin('acme', { rev: 2, closedAt: 'x' }) }]);
    expect(shard()?.lines).toHaveLength(1);
    expect(shard()?.lines[0]).toMatchObject({ boardKey: 'greenhouse:acme-eu', seq: 1 });
    expect(shard()?.lines[0]?.dupOf).toBeUndefined();
  });

  it('pair a board with two such jobs against another board one by one', async () => {
    const { store, shard, manifest } = memory();
    await publish(store, [
      { new: twin('x') },
      { new: twin('y', { firstSeenAt: '2026-12-02T00:00:00.000Z' }) },
      {
        new: twin('y', { jobId: 'ats:greenhouse:y:2', firstSeenAt: '2026-12-03T00:00:00.000Z' }),
      },
      { new: twin('z', { firstSeenAt: '2026-12-04T00:00:00.000Z' }) },
      {
        new: twin('z', { jobId: 'ats:greenhouse:z:2', firstSeenAt: '2026-12-04T00:00:00.000Z' }),
      },
    ]);
    expect(
      Object.fromEntries((shard()?.lines ?? []).map((line) => [line.jobId, line.dupOf])),
    ).toEqual({
      'ats:greenhouse:x:1': undefined,
      'ats:greenhouse:y:1': 'ats:greenhouse:x:1',
      'ats:greenhouse:y:2': undefined,
      'ats:greenhouse:z:1': 'ats:greenhouse:x:1',
      'ats:greenhouse:z:2': 'ats:greenhouse:y:2',
    });
    expect(manifest()?.families.software?.jobs).toBe(2);
  });

  it('give a duplicate whose text comes apart a new number: no reader was shown it', async () => {
    const { store, shard } = memory();
    await publish(store, [{ new: twin('x') }, { new: twin('y') }]);
    await publish(store, [{ new: job('9') }]);
    await publish(store, [
      { old: twin('y'), new: twin('y', { rev: 2, descriptionHash: 'another' }) },
    ]);
    expect(shard()?.lines.find((line) => line.boardKey === 'greenhouse:y')).toMatchObject({
      rev: 2,
      seq: 3,
    });
    expect(shard()?.lines.every((line) => line.dupOf === undefined)).toBe(true);
  });

  it('keep the number of a job readers saw before it was hidden, when the two come apart', async () => {
    const { store, shard } = memory();
    const plain = (board: string, over: Partial<CatalogJob> = {}) => {
      const one = twin(board, over);
      if (over.descriptionHash === undefined) delete one.descriptionHash;
      return one;
    };
    // Both visible first (a list without descriptions), then the same text is stored on both.
    await publish(store, [{ new: plain('x') }, { new: plain('y') }]);
    await publish(store, [
      { old: plain('x'), new: twin('x', { rev: 2 }) },
      { old: plain('y'), new: twin('y', { rev: 2 }) },
    ]);
    const y = () => shard()?.lines.find((line) => line.boardKey === 'greenhouse:y');
    expect(y()).toMatchObject({ dupOf: 'ats:greenhouse:x:1', seq: 1 });
    expect(y()?.unseen).toBeUndefined();
    // The other's text changes: this one is a job of its own again, and not new.
    await publish(store, [{ old: twin('x', { rev: 2 }), new: plain('x', { rev: 3 }) }]);
    expect(y()).toMatchObject({ seq: 1 });
    expect(y()?.dupOf).toBeUndefined();
  });

  it('give a duplicate the place and the number of the job it named, when that job leaves', async () => {
    const { store, shard } = memory();
    await publish(store, [{ new: twin('x') }]);
    await publish(store, [{ new: job('8') }, { new: job('9') }]);
    await publish(store, [{ new: twin('y', { firstSeenAt: '2026-12-05T00:00:00.000Z' }) }]);
    expect(shard()?.lines.find((l) => l.boardKey === 'greenhouse:y')).toMatchObject({
      seq: 3,
      unseen: 'entered',
    });
    await publish(store, [{ old: twin('x'), new: twin('x', { rev: 2, closedAt: 'x' }) }]);
    const y = shard()?.lines.find((l) => l.boardKey === 'greenhouse:y');
    expect(y).toMatchObject({ seq: 1 });
    expect(y?.dupOf).toBeUndefined();
    expect(y?.unseen).toBeUndefined();
  });

  it("give the leaving job's number only to its twin, not to one whose text changed with it", async () => {
    const { store, shard } = memory();
    await publish(store, [{ new: twin('x') }]);
    await publish(store, [{ new: job('8') }]);
    await publish(store, [
      { new: twin('y', { firstSeenAt: '2026-12-05T00:00:00.000Z' }) },
      { new: twin('z', { firstSeenAt: '2026-12-06T00:00:00.000Z' }) },
    ]);
    // One batch closes x and changes z's text.
    await publish(store, [
      { old: twin('x'), new: twin('x', { rev: 2, closedAt: 'x' }) },
      {
        old: twin('z', { firstSeenAt: '2026-12-06T00:00:00.000Z' }),
        new: twin('z', { rev: 2, firstSeenAt: '2026-12-06T00:00:00.000Z', descriptionHash: 'o' }),
      },
    ]);
    const seqs = Object.fromEntries((shard()?.lines ?? []).map((l) => [l.boardKey, l.seq]));
    expect(seqs).toMatchObject({ 'greenhouse:y': 1, 'greenhouse:z': 4 });
    expect(shard()?.lines.every((l) => l.dupOf === undefined && l.unseen === undefined)).toBe(true);
  });

  it('count a job hidden before its own write was committed as never shown', () => {
    // A publisher wrote y and stopped before the manifest; the next one adds an older twin.
    const first = written(twin('y', { firstSeenAt: '2026-12-05T00:00:00.000Z' }));
    const entry = { seq: 0, shards: 1, files: {}, jobs: 0, updatedAt: '' };
    const x = twin('x');
    const hidden = applyToFamily(
      entry,
      new Map([['1-0', first]]),
      [{ jobId: x.jobId, rev: 1, job: x, dupKeys: [x.dupKey] }],
      NOW,
    );
    const y = hidden.write[0]?.file.lines.find((l) => l.boardKey === 'greenhouse:y');
    expect(y).toMatchObject({ dupOf: x.jobId, unseen: 'pending' });
    // The two come apart: y is new.
    const other = twin('x', { rev: 2, descriptionHash: 'o' });
    const apart = applyToFamily(
      hidden.family,
      new Map([['1-0', hidden.write[0]?.file]]),
      [{ jobId: x.jobId, rev: 2, job: other, dupKeys: [x.dupKey] }],
      NOW,
    );
    expect(apart.write[0]?.file.lines.find((l) => l.boardKey === 'greenhouse:y')).toMatchObject({
      seq: 3,
    });
  });

  it('keep that mark through a later attempt, whatever the manifest says by then', () => {
    // Nothing in the files tells a line hidden before its commit from one whose commit the
    // publisher had not seen: the mark stays, and at worst a job is told a second time.
    const y = twin('y', { firstSeenAt: '2026-12-05T00:00:00.000Z' });
    const x = twin('x');
    const stale = {
      seq: 1,
      shards: 1,
      files: { '1-0': { seq: 1, jobs: 0 } },
      jobs: 0,
      updatedAt: '',
    };
    const file = {
      seq: 2,
      gone: [],
      lines: [{ ...(written(y).lines[0] as SnapshotLine), seq: 2 }],
    };
    const add = [{ jobId: x.jobId, rev: 1, job: x, dupKeys: [x.dupKey] }];
    const first = applyToFamily(stale, new Map([['1-0', file]]), add, NOW);
    const current = { ...stale, seq: 2, files: { '1-0': { seq: 2, jobs: 1 } } };
    const second = applyToFamily(current, new Map([['1-0', first.write[0]?.file]]), add, NOW);
    expect(second.write).toEqual([]);
    expect(second.family).toMatchObject({ seq: 3, files: { '1-0': { seq: 3, jobs: 1 } } });
    expect(first.write[0]?.file.lines.find((l) => l.jobId === y.jobId)).toMatchObject({
      dupOf: x.jobId,
      unseen: 'pending',
    });
  });

  it('never leave a job readers saw below the number of the job that hid it', async () => {
    const { store, shard } = memory();
    const y = twin('y', { firstSeenAt: '2026-12-05T00:00:00.000Z' });
    await publish(store, [{ new: y }]);
    await publish(store, [{ new: job('8') }]);
    await publish(store, [{ new: twin('x') }]);
    const line = () => shard()?.lines.find((l) => l.jobId === y.jobId);
    expect(line()).toMatchObject({ dupOf: twin('x').jobId, seq: 1 });
    // One batch closes x and changes y's text: y is no twin of it, and takes x's number, which
    // a reader that read before x was committed does not hold.
    await publish(store, [
      { old: twin('x'), new: twin('x', { rev: 2, closedAt: 'x' }) },
      { old: y, new: { ...y, rev: 2, descriptionHash: 'o' } },
    ]);
    expect(line()).toMatchObject({ seq: 3 });
    expect(line()?.dupOf).toBeUndefined();
  });

  it('never collapse two jobs of one board, or jobs without the same description', async () => {
    const { store, shard } = memory();
    await publish(store, [
      { new: twin('acme') },
      { new: twin('acme', { jobId: 'ats:greenhouse:acme:2' }) },
      { new: twin('other', { descriptionHash: 'another' }) },
      {
        new: (() => {
          const none = twin('third');
          delete none.descriptionHash;
          return none;
        })(),
      },
    ]);
    expect(shard()?.lines.filter((line) => line.dupOf !== undefined)).toEqual([]);
  });
});

describe('shards', () => {
  const family = (shards: number) => ({ seq: 4, shards, files: {}, jobs: 0, updatedAt: '' });

  it('reads the shard of every key the job had', () => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const [one, other] = [keys[0] as string, keys.find((k) => shardOf(k, 2) !== shardOf('a', 2))];
    expect(
      shardsTouched(family(2), [{ jobId: 'j', rev: 2, dupKeys: [one, other as string] }]),
    ).toEqual(['2-0', '2-1']);
    expect(shardsTouched(undefined, [{ jobId: 'j', rev: 2, dupKeys: [one] }])).toEqual(['1-0']);
  });

  it('moves a job whose key changed to its new shard, as a job that left and one that came', () => {
    const other = ['b', 'c', 'd', 'e'].find((k) => shardOf(k, 2) !== shardOf('a', 2)) as string;
    const from = shardName(2, shardOf('a', 2));
    const to = shardName(2, shardOf(other, 2));
    const first = applyToFamily(
      family(2),
      new Map([[from, undefined]]),
      [{ jobId: job('1').jobId, rev: 1, job: job('1', { dupKey: 'a' }), dupKeys: ['a'] }],
      NOW,
    );
    expect(first.family.seq).toBe(5);
    const move = {
      jobId: job('1').jobId,
      rev: 2,
      job: job('1', { rev: 2, dupKey: other }),
      dupKeys: ['a', other],
    };
    const moved = applyToFamily(
      first.family,
      new Map([
        [from, first.write[0]?.file],
        [to, undefined],
      ]),
      [move],
      NOW,
    );
    const files = new Map(moved.write.map(({ name, file }) => [name, file]));
    // The mark says the job went to another shard: it keeps out an older record only.
    expect(files.get(from)).toMatchObject({
      lines: [],
      gone: [{ gone: job('1').jobId, rev: 2, moved: true }],
    });
    // A number no reader holds yet, whatever the shard's committed number was.
    expect(files.get(to)?.lines[0]).toMatchObject({ rev: 2, seq: 6 });
    expect(moved.family).toMatchObject({ seq: 6, jobs: 1 });

    // The write of the new shard held and the old shard's was lost: the next attempt finds
    // the job in its new shard already, and still takes it out of the old one.
    const again = applyToFamily(
      first.family,
      new Map([
        [from, first.write[0]?.file],
        [to, files.get(to)],
      ]),
      [move],
      NOW,
    );
    expect(again.write.map(({ name }) => name)).toEqual([from]);
    expect(again.write[0]?.file.lines).toEqual([]);
    expect(again.family).toMatchObject({ jobs: 1, files: { [to]: { seq: 6, jobs: 1 } } });
    expect(() =>
      applyToFamily(family(2), new Map(), [{ jobId: 'j', rev: 1, dupKeys: ['a'] }], NOW),
    ).toThrow('was not read');
  });

  it('keeps a job’s number when its key changes within one shard', async () => {
    const { store, shard, manifest } = memory();
    await publish(store, [{ new: job('1') }, { new: job('2') }]);
    const first = manifest()?.families.software?.seq as number;
    await publish(store, [
      { old: job('1'), new: job('1', { rev: 2, dupKey: 'acme|engineer one|austin' }) },
    ]);
    // Not new to a reader again: only a move to another shard is.
    expect(shard()?.lines.map((line) => [line.rev, line.dupKey, line.seq])).toEqual([
      [2, 'acme|engineer one|austin', first],
      [1, job('2').dupKey, first],
    ]);
    expect(shard()?.gone).toEqual([]);
  });

  it('gives a key that changes a new number in its own shard once the family’s count has changed', () => {
    const lines = written(job('1'), job('2'));
    const family = (shardsAt?: string) => ({
      seq: lines.seq,
      shards: 1,
      files: { '1-0': { seq: lines.seq, jobs: 2 } },
      jobs: 2,
      updatedAt: '',
      ...(shardsAt !== undefined ? { shardsAt } : {}),
    });
    const rekeyed = job('1', { rev: 2, dupKey: 'acme|engineer one|austin' });
    const change = [
      { jobId: rekeyed.jobId, rev: 2, job: rekeyed, dupKeys: [job('1').dupKey, rekeyed.dupKey] },
    ];
    const after = (shardsAt?: string) =>
      applyToFamily(family(shardsAt), new Map([['1-0', lines]]), change, NOW);
    const seqs = (shardsAt?: string) =>
      after(shardsAt).write[0]?.file.lines.map((line) => line.seq);
    // Never changed: the line keeps its number.
    expect(seqs()).toEqual([lines.seq, lines.seq]);
    // Changed, however long ago (a repair that mends the job may be late): as a job that
    // left and came. Told twice is accepted where never told is not.
    expect(seqs(NOW.toISOString())).toEqual([lines.seq + 1, lines.seq]);
    expect(seqs('2020-01-01T00:00:00.000Z')).toEqual([lines.seq + 1, lines.seq]);
    // The publisher's own writes keep what says so.
    expect(after('2020-01-01T00:00:00.000Z').family?.shardsAt).toBe('2020-01-01T00:00:00.000Z');
    // A change that leaves the key alone keeps the number then too.
    const retitled = job('1', { rev: 2, title: 'Engineer one' });
    const plain = applyToFamily(
      family(NOW.toISOString()),
      new Map([['1-0', lines]]),
      [{ jobId: retitled.jobId, rev: 2, job: retitled, dupKeys: [retitled.dupKey] }],
      NOW,
    );
    expect(plain.write[0]?.file.lines.map((line) => line.seq)).toEqual([lines.seq, lines.seq]);
  });

  it('lets a duplicate take the place of a job whose key changed in a family whose count has changed', async () => {
    const twin = (board: string, over: Partial<CatalogJob> = {}) =>
      job('1', {
        boardKey: `greenhouse:${board}`,
        jobId: `ats:greenhouse:${board}:1`,
        dupKey: 'acme|engineer|austin',
        descriptionHash: 'h',
        ...over,
      });
    const { store, objects, shard, manifest } = memory();
    await publish(store, [{ new: twin('acme') }]);
    const shown = manifest()?.families.software?.seq as number;
    await publish(store, [{ new: twin('acme-eu', { firstSeenAt: '2026-12-02T00:00:00.000Z' }) }]);
    // (The lines are in the order of their job IDs: `acme-eu` before `acme`.)
    expect(shard()?.lines.map((line) => line.dupOf)).toEqual([twin('acme').jobId, undefined]);
    const before = manifest() as Manifest;
    const software = { ...before.families.software, shardsAt: '2026-12-01T00:00:00.000Z' };
    objects.set(manifestKey('us', 'it'), {
      text: `${JSON.stringify({ ...before, families: { ...before.families, software } })}\n`,
      version: 'changed',
    });
    await publish(store, [
      { old: twin('acme'), new: twin('acme', { rev: 2, dupKey: 'acme|engineer ii|austin' }) },
    ]);
    const now = manifest()?.families.software?.seq as number;
    // The one readers were shown under that key stays shown, with its number; the job
    // with the new key is new.
    expect(shard()?.lines.map((line) => [line.jobId, line.dupOf, line.seq])).toEqual([
      [twin('acme-eu').jobId, undefined, shown],
      [twin('acme').jobId, undefined, now],
    ]);
  });

  it('keeps the mark of a file of a count the family is leaving, and does not take such a file up without a manifest', () => {
    const lines = written(job('1'), job('2'));
    const old: ShardFile = { ...lines, old: true };
    expect(readShard(shardText(old))).toEqual(old);
    expect(readShard(shardText(lines)).old).toBeUndefined();
    expect(JSON.parse(shardText(old).split('\n')[0] as string)).toEqual({
      v: 1,
      seq: lines.seq,
      jobs: 2,
      old: true,
    });
    const change = [{ jobId: job('3').jobId, rev: 1, job: job('3'), dupKeys: [job('3').dupKey] }];
    // The manifest names the family: the file is read and written as any other, and the
    // mark stays.
    const named = {
      seq: lines.seq,
      shards: 1,
      files: { '1-0': { seq: lines.seq, jobs: 2 } },
      jobs: 2,
      updatedAt: '',
    };
    const kept = applyToFamily(named, new Map([['1-0', old]]), change, NOW).write[0]?.file;
    expect(kept?.old).toBe(true);
    expect(kept?.lines).toHaveLength(3);
    expect(adoptable(named, old)).toBe(true);
    // No manifest: its lines are not the family's. The new file starts from the batch, with
    // a number above the old one's, and is not marked.
    expect(adoptable(undefined, old)).toBe(false);
    expect(adoptable(undefined, lines)).toBe(true);
    expect(adoptable(undefined, undefined)).toBe(false);
    const anew = applyToFamily(undefined, new Map([['1-0', old]]), change, NOW);
    expect(anew.write[0]?.file).toMatchObject({ seq: lines.seq + 1, gone: [] });
    expect(anew.write[0]?.file.old).toBeUndefined();
    expect(anew.write[0]?.file.lines.map((line) => line.jobId)).toEqual([job('3').jobId]);
    expect(anew.family).toMatchObject({ jobs: 1, seq: lines.seq + 1 });
    // A batch that changes nothing in it commits nothing of it.
    const none = applyToFamily(undefined, new Map([['1-0', old]]), [], NOW);
    expect(none).toMatchObject({ write: [], commit: false });
  });

  it('tells a job that went to another shard from one that left the family', () => {
    const other = ['b', 'c', 'd', 'e'].find((k) => shardOf(k, 2) !== shardOf('a', 2)) as string;
    const from = shardName(2, shardOf('a', 2));
    const to = shardName(2, shardOf(other, 2));
    const jobId = job('1').jobId;
    const there = applyToFamily(
      family(2),
      new Map([[from, undefined]]),
      [{ jobId, rev: 1, job: job('1', { dupKey: 'a' }), dupKeys: ['a'] }],
      NOW,
    );
    const one = (changes: FamilyChange[], files = new Map([[from, there.write[0]?.file]])) =>
      applyToFamily(there.family, files, changes, NOW).write.find(({ name }) => name === from)
        ?.file as ShardFile;
    // Closed: an older record, or that one again, is kept out.
    const closed = one([{ jobId, rev: 2, dupKeys: ['a'] }]);
    expect(closed.gone).toEqual([{ gone: jobId, rev: 2, at: NOW.toISOString() }]);
    expect(keptOut(closed.gone[0], 2)).toBe(true);
    expect(keptOut(closed.gone[0], 3)).toBe(false);
    // Gone to the other shard: the record that moved it is not kept out, an older one is.
    const move = { jobId, rev: 2, job: job('1', { rev: 2, dupKey: other }), dupKeys: ['a', other] };
    const left = applyToFamily(
      there.family,
      new Map([
        [from, there.write[0]?.file],
        [to, undefined],
      ]),
      [move],
      NOW,
    ).write.find(({ name }) => name === from)?.file as ShardFile;
    expect(left.gone).toEqual([{ gone: jobId, rev: 2, at: NOW.toISOString(), moved: true }]);
    expect(keptOut(left.gone[0], 1)).toBe(true);
    expect(keptOut(left.gone[0], 2)).toBe(false);
    expect(keptOut(undefined, 1)).toBe(false);
    // The move again over the mark of the job's closing at that `rev`: the mark stays as
    // it is, and keeps that record out.
    const again = applyToFamily(
      there.family,
      new Map<string, ShardFile | undefined>([
        [from, closed],
        [to, undefined],
      ]),
      [move],
      NOW,
    );
    expect(again.write.map(({ name }) => name)).toEqual([to]);
  });
});

describe('the sequence numbers', () => {
  it('finish a write whose publisher stopped before the commit', async () => {
    const { store, shard, manifest } = memory();
    await publish(store, [{ new: job('1') }]);
    // A publisher writes the file and stops: the manifest is never written.
    let stop = false;
    const stopping: SnapshotStore = {
      get: store.get,
      put: async (key, text, version) => {
        if (key.endsWith('manifest.json') && stop) throw new Error('stopped');
        return store.put(key, text, version);
      },
    };
    stop = true;
    await expect(publish(stopping, [{ new: job('2') }])).rejects.toThrow('stopped');
    expect(shard()?.seq).toBe(2);
    expect(manifest()?.families.software?.seq).toBe(1);
    // A reader now: job 2 is a job, but not new yet, and the marker stays 1.
    expect(readLines(shard() as ShardFile, 1, 1).fresh).toEqual([]);
    expect(readLines(shard() as ShardFile, 1, 1).jobs).toHaveLength(2);

    // The batch is tried again: its record is as new as the line, yet the line is committed.
    const [report] = await publish(store, [{ new: job('2') }]);
    expect(report?.files).toBe(0);
    expect(shard()?.lines.map((line) => line.seq)).toEqual([1, 2]);
    expect(manifest()?.families.software).toMatchObject({ seq: 2, files: { '1-0': { seq: 2 } } });
    expect(readLines(shard() as ShardFile, 2, 1).fresh.map((line) => line.jobId)).toEqual([
      job('2').jobId,
    ]);
  });

  it('commit a removal whose publisher stopped, though nothing is left to change', async () => {
    const { store, shard, manifest } = memory();
    await publish(store, [{ new: job('1') }, { new: job('2') }]);
    const stopping: SnapshotStore = {
      get: store.get,
      put: async (key, text, version) => {
        if (key.endsWith('manifest.json')) throw new Error('stopped');
        return store.put(key, text, version);
      },
    };
    const close = { old: job('1'), new: job('1', { rev: 2, closedAt: 'x' }) };
    await expect(publish(stopping, [close])).rejects.toThrow('stopped');
    const [report] = await publish(store, [close]);
    expect(report?.files).toBe(0);
    expect(manifest()?.families.software).toMatchObject({
      seq: 2,
      jobs: 1,
      files: { '1-0': { seq: 2, jobs: 1 } },
    });
    expect(shard()?.seq).toBe(2);
  });

  it('give up when the files keep changing', async () => {
    const { store } = memory();
    let n = 0;
    let tries = 0;
    const busy: SnapshotStore = {
      get: store.get,
      put: async (key, text, version) => {
        if (key.endsWith('manifest.json')) {
          tries += 1;
          return false;
        }
        n += 1;
        return store.put(key, text, version);
      },
    };
    await expect(publish(busy, [{ new: job('1') }])).rejects.toBeInstanceOf(PublishContendedError);
    // The file is written once: every later attempt finds its own line there.
    expect(n).toBe(1);
    expect(tries).toBe(PUBLISH_ATTEMPTS);
  });

  it('stamp a line again only when the family has passed its number', () => {
    const line = (seq: number) => ({
      ...(written(job('1')).lines[0] as ShardFile['lines'][0]),
      seq,
    });
    const file = { seq: 2, lines: [line(2)], gone: [] };
    const entry = (seq: number) => ({
      seq,
      shards: 1,
      files: { '1-0': { seq: 1, jobs: 0 } },
      jobs: 0,
      updatedAt: '',
    });
    // Written and not committed, by a publisher that may yet commit it: left as it is. (A
    // publisher holding an old manifest sees a committed line this way too.)
    const kept = applyToFamily(entry(1), new Map([['1-0', file]]), [], NOW);
    expect(kept.write).toEqual([]);
    expect(kept).toMatchObject({ commit: true, family: { seq: 2, files: { '1-0': { seq: 2 } } } });
    // Another shard was committed with that number meanwhile: a reader may hold it.
    const again = applyToFamily(entry(2), new Map([['1-0', file]]), [], NOW);
    expect(again.write[0]?.file).toMatchObject({ seq: 3, lines: [{ seq: 3 }] });
    expect(again.family).toMatchObject({ seq: 3, files: { '1-0': { seq: 3, jobs: 1 } } });
  });

  /**
   * Two publishers on one family, in every order of their steps, with a reader between any
   * two steps. Whatever the order: both jobs end in the file, committed; and a job a reader
   * had not seen is new to it at its next read (never committed with a number at or below
   * the marker the reader holds).
   */
  it.each([1, 2])(
    'hold for two publishers on one family of %i shards, in every order of their steps',
    async (shards) => {
      // With two shards the two publishers write different files of the family.
      const far = ['b', 'c', 'd', 'e'].find((k) => shardOf(k, 2) !== shardOf('a', 2)) as string;
      const keyed = (id: string) => job(id, { dupKey: id === '2' ? far : 'a' });
      const names = Array.from({ length: shards }, (_, i) => shardName(shards, i));
      // Eight steps: every way the two publishers' first attempts can cross. What is left of
      // an order runs as it comes.
      const STEPS = 8;
      let orders = 0;
      let contended = 0;
      for (let bits = 0; bits < 2 ** STEPS; bits += 1) {
        const order = Array.from({ length: STEPS }, (_, i) => ((bits >> i) & 1 ? 'b' : 'a'));
        const { store, shard, manifest } = memory();
        if (shards > 1) {
          const family = { seq: 0, shards, files: {}, jobs: 0, updatedAt: NOW.toISOString() };
          const seed = {
            v: 1,
            country: 'us',
            field: 'it',
            updatedAt: '',
            families: { software: family },
          };
          await store.put(manifestKey('us', 'it'), JSON.stringify(seed), undefined);
        }
        await publish(store, [{ new: keyed('0') }]);
        let retried = 0;

        // What a reader sees: the marker it takes, and the jobs it has been shown as new or old.
        const reads: { marker: number; seen: Set<string> }[] = [];
        const manifests: { marker: number; committed: Map<string, number> }[] = [];
        const read = () => {
          const family = manifest()?.families.software;
          if (family === undefined) return;
          // Every line of the family, with its shard's committed number.
          const rows = names.flatMap((name) => {
            const committed = family.files[name]?.seq ?? 0;
            return (shard(name)?.lines ?? []).map((line) => ({ line, name, committed }));
          });
          for (const earlier of reads) {
            for (const { line, name, committed } of rows) {
              // Committed now, and not shown to that reader before: it must be new to it.
              if (line.seq > committed || earlier.seen.has(line.jobId)) continue;
              const { fresh } = readLines(shard(name) as ShardFile, committed, earlier.marker);
              expect(
                fresh.some((other) => other.jobId === line.jobId),
                `order ${order.join('')}: ${line.jobId}`,
              ).toBe(true);
            }
          }
          // A reader reads the manifest first and the files some steps later: every manifest
          // read so far, with the files as they are now.
          manifests.push({
            marker: family.seq,
            committed: new Map(names.map((name) => [name, family.files[name]?.seq ?? 0])),
          });
          for (const earlier of manifests) {
            reads.push({
              marker: earlier.marker,
              seen: new Set(
                rows
                  .filter(({ line, name }) => line.seq <= (earlier.committed.get(name) ?? 0))
                  .map(({ line }) => line.jobId),
              ),
            });
          }
        };

        // Each store call of a publisher waits for its turn in the order; a reader reads before.
        let at = 0;
        const waiting = new Map<string, (() => void)[]>([
          ['a', []],
          ['b', []],
        ]);
        const done = new Set<string>();
        const next = () => {
          for (;;) {
            while (at < order.length && done.has(order[at] as string)) at += 1;
            const who = at < order.length ? (order[at] as string) : undefined;
            const queue = who ? waiting.get(who) : [...waiting.values()].find((q) => q.length > 0);
            const go = queue?.shift();
            if (go === undefined) return;
            if (who) at += 1;
            read();
            go();
          }
        };
        const turn = (who: string) =>
          new Promise<void>((resolve) => {
            waiting.get(who)?.push(resolve);
          });
        const gated = (who: string): SnapshotStore => ({
          get: async (key) => {
            const waited = turn(who);
            queueMicrotask(next);
            await waited;
            return store.get(key);
          },
          put: async (key, text, version) => {
            const waited = turn(who);
            queueMicrotask(next);
            await waited;
            return store.put(key, text, version);
          },
        });
        const run = async (who: string, id: string) => {
          const [report] = await publish(gated(who), [
            { new: keyed(id) },
            // With two shards, the second publisher also moves the first job to the other shard.
            ...(shards > 1 && id === '2'
              ? [{ old: keyed('0'), new: job('0', { rev: 2, dupKey: far }) }]
              : []),
          ]);
          retried += report?.retries ?? 0;
          done.add(who);
          queueMicrotask(next);
        };
        await Promise.all([run('a', '1'), run('b', '2')]);
        read();

        const family = manifest()?.families.software;
        const lines = names.flatMap((name) => shard(name)?.lines ?? []);
        expect(lines.map((line) => line.jobId).sort()).toEqual(
          ['0', '1', '2'].map((id) => job(id).jobId),
        );
        for (const name of names) {
          expect(family?.files[name]?.seq, `order ${order.join('')}`).toBe(shard(name)?.seq);
        }
        expect(lines.every((line) => line.seq <= (family?.seq ?? 0))).toBe(true);
        expect(family?.jobs).toBe(3);
        orders += 1;
        if (retried > 0) contended += 1;
      }
      expect(orders).toBe(2 ** STEPS);
      // The orders do cross: in many of them a publisher lost a write and started again.
      expect(contended).toBeGreaterThan(orders / 8);
    },
    60_000,
  );
});
