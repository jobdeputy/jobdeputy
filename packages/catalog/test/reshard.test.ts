import type { CatalogJob } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  applyToFamily,
  type GroupChanges,
  groupChanges,
  type Manifest,
  type ManifestFamily,
  manifestKey,
  PublishContendedError,
  publishGroups,
  readLines,
  readManifest,
  readShard,
  reshardFamily,
  SHARD_JOBS,
  type ShardFile,
  type SnapshotStore,
  type Stored,
  shardKey,
  shardName,
  shardNames,
  shardOf,
  shardsFor,
  shardText,
  splitFamily,
} from '../src/publish.js';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const LATER = new Date('2026-12-13T14:20:00.000Z');
/** Within the two days a mark is kept. */
const SOON = new Date('2026-12-10T13:00:00.000Z');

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
const id = (n: string) => job(n).jobId;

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
  const manifest = (): Manifest | undefined => {
    const stored = objects.get(manifestKey('us', 'it'));
    return stored ? readManifest(stored.text) : undefined;
  };
  const shard = (name: string): ShardFile | undefined => {
    const stored = objects.get(shardKey(US, name));
    return stored ? readShard(stored.text) : undefined;
  };
  const set = (key: string, text: string) => {
    writes += 1;
    objects.set(key, { text, version: `v${writes}` });
  };
  return { store, objects, manifest, shard, set };
}

const publish = async (
  store: SnapshotStore,
  records: Parameters<typeof groupChanges>[0],
  at = NOW,
) => {
  // The files of the United States only: a job that moves to another country leaves them.
  const groups = groupChanges(records).filter((group) => group.placement.country === 'us');
  let retries = 0;
  if (groups.length > 0) {
    retries = (await publishGroups(store, 'us', 'it', groups as GroupChanges[], at)).retries;
  }
  return retries;
};

/** Every line of the family, in the files its manifest names. */
const allLines = (m: ReturnType<typeof memory>) => {
  const family = m.manifest()?.families.software as ManifestFamily;
  return shardNames(family.shards).flatMap((name) => m.shard(name)?.lines ?? []);
};

describe('how many shards a family has (#382)', () => {
  it('stays at one until a shard holds more than it should', () => {
    expect(shardsFor(0, 1)).toBe(1);
    expect(shardsFor(SHARD_JOBS, 1)).toBe(1);
    expect(shardsFor(SHARD_JOBS + 1, 1)).toBe(2);
    expect(shardsFor(3 * SHARD_JOBS, 1)).toBe(5);
  });

  it('grows and shrinks to two thirds full, and only past the limits', () => {
    // Two shards: from a quarter full to full, they stay.
    expect(shardsFor(SHARD_JOBS / 2, 2)).toBe(2);
    expect(shardsFor(2 * SHARD_JOBS, 2)).toBe(2);
    expect(shardsFor(2 * SHARD_JOBS + 1, 2)).toBe(4);
    expect(shardsFor(SHARD_JOBS / 2 - 1, 2)).toBe(1);
    expect(shardsFor(0, 3)).toBe(1);
  });

  it('does not change again right after a change', () => {
    for (let shards = 1; shards <= 12; shards += 1) {
      for (let jobs = 0; jobs <= 14 * SHARD_JOBS; jobs += 4_999) {
        const to = shardsFor(jobs, shards);
        expect(to).toBeGreaterThanOrEqual(1);
        // The new count is one that stays, also for a tenth more or fewer jobs.
        expect(shardsFor(jobs, to), `${jobs} in ${shards}`).toBe(to);
        if (to !== shards) {
          expect(shardsFor(Math.ceil(jobs * 1.1), to), `${jobs} in ${shards}`).toBe(to);
          expect(shardsFor(Math.floor(jobs * 0.9), to), `${jobs} in ${shards}`).toBe(to);
          // It grows when too full and shrinks when too empty, never the other way.
          expect(to > shards).toBe(jobs / shards > SHARD_JOBS);
        }
      }
    }
  });
});

describe('a family’s files under another shard count', () => {
  const twin = (board: string, over: Partial<CatalogJob> = {}) =>
    job('1', {
      boardKey: `greenhouse:${board}`,
      jobId: `ats:greenhouse:${board}:1`,
      dupKey: 'acme|engineer|austin',
      descriptionHash: 'h',
      ...over,
    });

  it('keeps every line and its number, each in the shard of its key', async () => {
    const m = memory();
    const jobs = ['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => job(n));
    // In three writes, so the lines have three numbers.
    await publish(
      m.store,
      jobs.slice(0, 3).map((j) => ({ new: j })),
    );
    await publish(
      m.store,
      jobs.slice(3, 6).map((j) => ({ new: j })),
    );
    await publish(
      m.store,
      jobs.slice(6).map((j) => ({ new: j })),
    );
    const family = m.manifest()?.families.software as ManifestFamily;
    const before = m.shard('1-0') as ShardFile;
    const result = splitFamily(family, new Map([['1-0', before]]), 3, [], LATER);

    expect(result.write.map(({ name }) => name)).toEqual(['3-0', '3-1', '3-2']);
    const lines = result.write.flatMap(({ name, file }) =>
      file.lines.map((line) => ({ name, line })),
    );
    expect(lines).toHaveLength(8);
    for (const { name, line } of lines) {
      expect(name).toBe(shardName(3, shardOf(line.dupKey, 3)));
      expect(line).toEqual(before.lines.find((other) => other.jobId === line.jobId));
    }
    // More than one shard has lines: the keys do spread.
    expect(new Set(lines.map(({ name }) => name)).size).toBeGreaterThan(1);
    // Every file has the new number, and the manifest names only the new files.
    expect(result.write.every(({ file }) => file.seq === 4)).toBe(true);
    expect(result).toMatchObject({
      commit: true,
      family: { seq: 4, shards: 3, jobs: 8, shardsAt: LATER.toISOString() },
    });
    expect(Object.keys(result.family.files).sort()).toEqual(['3-0', '3-1', '3-2']);
    expect(Object.values(result.family.files).every((file) => file.seq === 4)).toBe(true);
    // No reader that has read is told of a job again; a first reader gets all.
    for (const { name, file } of result.write) {
      const committed = result.family.files[name]?.seq as number;
      expect(readLines(file, committed, 3).fresh).toEqual([]);
      expect(readLines(file, committed, 0).fresh).toHaveLength(file.lines.length);
      // One that read before the last write is told of that write's jobs only.
      expect(readLines(file, committed, 2).fresh.every((line) => line.seq === 3)).toBe(true);
    }
  });

  it('writes an empty file for a shard that has no job', () => {
    const family = { seq: 0, shards: 1, files: {}, jobs: 0, updatedAt: '' };
    const result = splitFamily(family, new Map([['1-0', undefined]]), 2, [], NOW);
    expect(result.write).toEqual([
      { name: '2-0', file: { seq: 1, lines: [], gone: [] } },
      { name: '2-1', file: { seq: 1, lines: [], gone: [] } },
    ]);
    expect(result.family).toMatchObject({ seq: 1, shards: 2, jobs: 0 });
  });

  it('keeps duplicates together, hidden as they were', async () => {
    const m = memory();
    await publish(m.store, [
      { new: twin('acme') },
      { new: twin('acme-eu', { firstSeenAt: '2026-12-02T00:00:00.000Z' }) },
      { new: job('2') },
      { new: job('3') },
    ]);
    const family = m.manifest()?.families.software as ManifestFamily;
    const before = m.shard('1-0') as ShardFile;
    const result = splitFamily(family, new Map([['1-0', before]]), 4, [], LATER);
    const home = result.write.find(({ file }) =>
      file.lines.some((line) => line.jobId === 'ats:greenhouse:acme:1'),
    );
    expect(home?.file.lines.filter((line) => line.dupKey === 'acme|engineer|austin')).toEqual(
      before.lines.filter((line) => line.dupKey === 'acme|engineer|austin'),
    );
    expect(result.family.jobs).toBe(3);
    // And back into one file: as it was, but for the number of the file.
    const files = new Map(result.write.map(({ name, file }) => [name, file]));
    const back = splitFamily(result.family, files, 1, [before.seq], LATER);
    expect(back.write[0]?.file.lines).toEqual(before.lines);
    expect(back.family).toMatchObject({ shards: 1, jobs: 3, files: { '1-0': { jobs: 3 } } });
  });

  it('carries a line that was not committed as one that is not', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const family = m.manifest()?.families.software as ManifestFamily;
    // A publisher wrote a second job and stopped before its commit.
    const open = applyToFamily(
      family,
      new Map([['1-0', m.shard('1-0')]]),
      [{ jobId: id('2'), rev: 1, job: job('2'), dupKeys: [job('2').dupKey] }],
      NOW,
    ).write[0]?.file as ShardFile;
    expect(open.lines.find((line) => line.jobId === id('2'))?.seq).toBe(2);
    const result = splitFamily(family, new Map([['1-0', open]]), 2, [], LATER);
    const line = result.write
      .flatMap(({ file }) => file.lines)
      .find((other) => other.jobId === id('2'));
    // Its number is above the family's: it keeps it, and is new to every reader.
    expect(line?.seq).toBe(2);
    expect(result.family.seq).toBe(3);
    // Another shard was committed with that number meanwhile: it is stamped again.
    const reached = splitFamily({ ...family, seq: 2 }, new Map([['1-0', open]]), 2, [], LATER);
    expect(
      reached.write.flatMap(({ file }) => file.lines).find((other) => other.jobId === id('2'))?.seq,
    ).toBe(3);
  });

  it('marks a duplicate that was hidden before its write was committed', async () => {
    const m = memory();
    await publish(m.store, [{ new: twin('acme') }]);
    const family = m.manifest()?.families.software as ManifestFamily;
    const committed = m.shard('1-0') as ShardFile;
    // The twin's line as a writer that stopped before its commit left it: hidden, and
    // with no word yet on whether a reader was shown it.
    const other = twin('acme-eu', { firstSeenAt: '2026-12-02T00:00:00.000Z' });
    const open = applyToFamily(
      family,
      new Map([['1-0', committed]]),
      [{ jobId: other.jobId, rev: 1, job: other, dupKeys: [other.dupKey] }],
      NOW,
    ).write[0]?.file as ShardFile;
    const bare: ShardFile = {
      ...open,
      lines: open.lines.map(({ unseen: _unseen, ...line }) => line),
    };
    const result = splitFamily(family, new Map([['1-0', bare]]), 2, [], LATER);
    const lines = result.write.flatMap(({ file }) => file.lines);
    expect(lines.find((line) => line.jobId === other.jobId)).toMatchObject({
      dupOf: 'ats:greenhouse:acme:1',
      unseen: 'pending',
    });
    // The committed line of the same file is not marked.
    expect(lines.find((line) => line.jobId === 'ats:greenhouse:acme:1')?.unseen).toBeUndefined();
  });

  it('puts the mark of a job that left into every shard, but not beside a newer line', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    // Job 2 closes; job 3 leaves and comes back with a higher `rev`.
    const gone = job('3', { rev: 2, countries: ['GB'] });
    await publish(m.store, [{ old: job('2'), new: job('2', { rev: 2, closedAt: 'x' }) }], NOW);
    await publish(m.store, [{ old: job('3'), new: gone }], NOW);
    const family = m.manifest()?.families.software as ManifestFamily;
    const before = m.shard('1-0') as ShardFile;
    expect(before.gone.map((mark) => mark.gone).sort()).toEqual([id('2'), id('3')]);
    const back = job('3', { rev: 3 });
    const withBack: ShardFile = {
      ...before,
      lines: [
        ...before.lines,
        { ...(before.lines[0] as ShardFile['lines'][number]), ...lineFields(back) },
      ],
    };
    const result = splitFamily(family, new Map([['1-0', withBack]]), 2, [], SOON);
    for (const { file } of result.write) {
      const marks = file.gone.map((mark) => mark.gone);
      expect(marks).toContain(id('2'));
      // Job 3's mark is in the shard that has no line of it.
      expect(marks.includes(id('3'))).toBe(!file.lines.some((line) => line.jobId === id('3')));
    }
    // A record of the closed job that comes again is kept out of whichever shard it names.
    const files = new Map(result.write.map(({ name, file }) => [name, file]));
    const replay = applyToFamily(
      result.family,
      files,
      [{ jobId: id('2'), rev: 1, job: job('2'), dupKeys: [job('2').dupKey] }],
      SOON,
    );
    expect(replay.write).toEqual([]);
    // A mark older than two days is not carried.
    const late = new Date(NOW.getTime() + 49 * 3_600_000);
    const aged = splitFamily(family, new Map([['1-0', before]]), 2, [], late);
    expect(aged.write.flatMap(({ file }) => file.gone)).toEqual([]);
  });

  it('keeps the newer line of a job that two of the files hold', () => {
    const far = ['b', 'c', 'd', 'e'].find((k) => shardOf(k, 2) !== shardOf('a', 2)) as string;
    const family: ManifestFamily = {
      seq: 2,
      shards: 2,
      files: { '2-0': { seq: 2, jobs: 1 }, '2-1': { seq: 2, jobs: 1 } },
      jobs: 2,
      updatedAt: '',
    };
    const line = (rev: number, dupKey: string) => ({
      ...lineFields(job('1', { rev, dupKey })),
      seq: rev,
    });
    const files = new Map<string, ShardFile>([
      [shardName(2, shardOf('a', 2)), { seq: 2, lines: [line(1, 'a')], gone: [] }],
      [shardName(2, shardOf(far, 2)), { seq: 2, lines: [line(2, far)], gone: [] }],
    ]);
    const result = splitFamily(family, files, 1, [], LATER);
    expect(result.write[0]?.file.lines).toMatchObject([{ jobId: id('1'), rev: 2, dupKey: far }]);
    // Whatever the order the files come in.
    const turned = splitFamily(family, new Map([...files].reverse()), 1, [], LATER);
    expect(turned.write[0]?.file.lines).toMatchObject([{ rev: 2 }]);
  });

  it('takes a number above every file it reads or writes over', () => {
    const family = {
      seq: 3,
      shards: 1,
      files: { '1-0': { seq: 3, jobs: 0 } },
      jobs: 0,
      updatedAt: '',
    };
    const file: ShardFile = { seq: 5, lines: [], gone: [] };
    expect(splitFamily(family, new Map([['1-0', file]]), 2, [], NOW).family.seq).toBe(6);
    expect(splitFamily(family, new Map([['1-0', file]]), 2, [9, 2], NOW).family.seq).toBe(10);
  });
});

/** A line's fields of a job, as a file has them (without its number). */
function lineFields(j: CatalogJob) {
  const file = applyToFamily(
    undefined,
    new Map([['1-0', undefined]]),
    [{ jobId: j.jobId, rev: j.rev, job: j, dupKeys: [j.dupKey] }],
    NOW,
  ).write[0]?.file as ShardFile;
  const { seq: _seq, ...fields } = file.lines[0] as ShardFile['lines'][number];
  return fields;
}

describe('changing a family’s shard count in the store', () => {
  const to = (count: number) => () => count;

  it('writes the new files, then names them, and leaves the old ones', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    const old = m.objects.get(shardKey(US, '1-0'));
    const report = await reshardFamily(m.store, US, LATER, to(2));
    expect(report).toEqual({ from: 1, to: 2, files: 2, retries: 0 });
    expect(m.manifest()?.families.software).toMatchObject({
      shards: 2,
      jobs: 3,
      seq: 2,
      shardsAt: LATER.toISOString(),
    });
    expect(
      allLines(m)
        .map((line) => line.jobId)
        .sort(),
    ).toEqual(['1', '2', '3'].map(id));
    // For a reader that holds the manifest before.
    expect(m.objects.get(shardKey(US, '1-0'))).toBe(old);
    // The publisher goes on in the new files, and keeps the time of the change.
    await publish(m.store, [{ new: job('4') }], LATER);
    expect(allLines(m)).toHaveLength(4);
    expect(m.manifest()?.families.software).toMatchObject({
      shards: 2,
      jobs: 4,
      shardsAt: LATER.toISOString(),
    });
    expect(m.objects.get(shardKey(US, '1-0'))).toBe(old);
  });

  it('does nothing when the count is right, or there is no such family', async () => {
    const m = memory();
    expect(await reshardFamily(m.store, US, NOW, to(2))).toBeUndefined();
    await publish(m.store, [{ new: job('1') }]);
    const before = new Map(m.objects);
    expect(await reshardFamily(m.store, US, NOW)).toBeUndefined();
    expect(await reshardFamily(m.store, US, NOW, to(1))).toBeUndefined();
    expect(await reshardFamily(m.store, { ...US, family: 'data' }, NOW, to(2))).toBeUndefined();
    expect(await reshardFamily(m.store, US, NOW, to(0))).toBeUndefined();
    expect(await reshardFamily(m.store, US, NOW, to(1.5))).toBeUndefined();
    expect(new Map(m.objects)).toEqual(before);
  });

  it('counts by the jobs the manifest has', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }, { new: job('2') }]);
    const asked: [number, number][] = [];
    await reshardFamily(m.store, US, NOW, (jobs, shards) => {
      asked.push([jobs, shards]);
      return shards;
    });
    expect(asked).toEqual([[2, 1]]);
  });

  it('waits when a file of the family is missing or cannot be read', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const file = m.objects.get(shardKey(US, '1-0')) as Stored;
    m.objects.delete(shardKey(US, '1-0'));
    expect(await reshardFamily(m.store, US, NOW, to(2))).toBeUndefined();
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    expect(await reshardFamily(m.store, US, NOW, to(2))).toBeUndefined();
    expect(m.objects.has(shardKey(US, '2-0'))).toBe(false);
    expect(m.manifest()?.families.software?.shards).toBe(1);
    m.set(shardKey(US, '1-0'), file.text);
    expect(await reshardFamily(m.store, US, NOW, to(2))).toMatchObject({ from: 1, to: 2 });
  });

  it('writes over what is under the new names already, damaged or not', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }, { new: job('2') }]);
    // What an earlier attempt left, with a high number, and a file that is none.
    m.set(shardKey(US, '2-0'), shardText({ seq: 40, lines: [], gone: [] }));
    m.set(shardKey(US, '2-1'), 'not a snapshot file\n');
    const report = await reshardFamily(m.store, US, LATER, to(2));
    expect(report).toMatchObject({ from: 1, to: 2, files: 2 });
    expect(m.manifest()?.families.software).toMatchObject({ seq: 41, shards: 2, jobs: 2 });
    expect(m.shard('2-0')?.seq).toBe(41);
    expect(m.shard('2-1')?.seq).toBe(41);
    expect(allLines(m)).toHaveLength(2);
  });

  it('starts again when a new file changed between its read and its write', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }, { new: job('2') }]);
    // Another writer leaves something under a new name just before this one writes it.
    let first = true;
    const crossed: SnapshotStore = {
      get: m.store.get,
      put: async (key, text, version) => {
        if (first && key === shardKey(US, '2-0')) {
          first = false;
          m.set(key, shardText({ seq: 40, lines: [], gone: [] }));
        }
        return m.store.put(key, text, version);
      },
    };
    const report = await reshardFamily(crossed, US, LATER, to(2));
    expect(report).toMatchObject({ from: 1, to: 2, retries: 1 });
    // The manifest names what this change wrote, not what the other left.
    const family = m.manifest()?.families.software as ManifestFamily;
    expect(family).toMatchObject({ seq: 41, shards: 2, jobs: 2 });
    for (const name of ['2-0', '2-1']) expect(m.shard(name)?.seq).toBe(family.files[name]?.seq);
    expect(
      allLines(m)
        .map((line) => line.jobId)
        .sort(),
    ).toEqual([id('1'), id('2')]);
  });

  it('starts again when the manifest changed under it, and gives up after its tries', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    // A publisher commits a job between the read of the manifest and its write.
    let first = true;
    const crossed: SnapshotStore = {
      get: m.store.get,
      put: async (key, text, version) => {
        if (first && key === manifestKey('us', 'it')) {
          first = false;
          await publish(m.store, [{ new: job('2') }]);
        }
        return m.store.put(key, text, version);
      },
    };
    const report = await reshardFamily(crossed, US, LATER, to(2));
    expect(report).toMatchObject({ from: 1, to: 2, retries: 1 });
    expect(
      allLines(m)
        .map((line) => line.jobId)
        .sort(),
    ).toEqual([id('1'), id('2')]);
    expect(m.manifest()?.families.software?.jobs).toBe(2);

    const never: SnapshotStore = {
      get: m.store.get,
      put: async (key, text, version) =>
        key === manifestKey('us', 'it') ? false : m.store.put(key, text, version),
    };
    await expect(reshardFamily(never, US, LATER, to(3))).rejects.toThrow(PublishContendedError);
    expect(m.manifest()?.families.software?.shards).toBe(2);
  });

  /**
   * A publisher and a change of the shard count on one family, in every order of their
   * steps, with a reader between any two. Whatever the order: every job ends in the files
   * of the new count, once, committed; a job a reader had not seen is new to it at its next
   * read; and a job it had seen is not new to it again.
   */
  it.each([
    [1, 2],
    [2, 1],
    [2, 3],
  ])(
    'holds against a publisher, from %i to %i shards, in every order of their steps',
    async (from, count) => {
      const STEPS = 10;
      let orders = 0;
      let contended = 0;
      for (let bits = 0; bits < 2 ** STEPS; bits += 1) {
        const order = Array.from({ length: STEPS }, (_, i) => ((bits >> i) & 1 ? 'b' : 'a'));
        const m = memory();
        if (from > 1) {
          const family = { seq: 0, shards: from, files: {}, jobs: 0, updatedAt: '' };
          const seed = {
            v: 1,
            country: 'us',
            field: 'it',
            updatedAt: '',
            families: { software: family },
          };
          await m.store.put(manifestKey('us', 'it'), JSON.stringify(seed), undefined);
        }
        await publish(m.store, [{ new: job('0') }, { new: job('1') }]);
        let retried = 0;

        // Readers: each read of a manifest, with the files it names as they are at any
        // later step (a reader reads the manifest first and the files some steps later).
        const manifests: { marker: number; shards: number; committed: Map<string, number> }[] = [];
        const reads: { marker: number; seen: Set<string> }[] = [];
        const read = () => {
          const family = m.manifest()?.families.software;
          if (family === undefined) return;
          const names = shardNames(family.shards);
          const rows = names.flatMap((name) => {
            const committed = family.files[name]?.seq ?? 0;
            return (m.shard(name)?.lines ?? []).map((line) => ({ line, name, committed }));
          });
          for (const earlier of reads) {
            for (const { line, name, committed } of rows) {
              if (line.seq > committed) continue;
              const { fresh } = readLines(m.shard(name) as ShardFile, committed, earlier.marker);
              const isNew = fresh.some((other) => other.jobId === line.jobId);
              expect(isNew, `order ${order.join('')}: ${line.jobId}`).toBe(
                !earlier.seen.has(line.jobId),
              );
            }
          }
          manifests.push({
            marker: family.seq,
            shards: family.shards,
            committed: new Map(names.map((name) => [name, family.files[name]?.seq ?? 0])),
          });
          for (const earlier of manifests) {
            const seen = new Set<string>();
            for (const name of shardNames(earlier.shards)) {
              for (const line of m.shard(name)?.lines ?? []) {
                if (line.seq <= (earlier.committed.get(name) ?? 0)) seen.add(line.jobId);
              }
            }
            reads.push({ marker: earlier.marker, seen });
          }
        };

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
            return m.store.get(key);
          },
          put: async (key, text, version) => {
            const waited = turn(who);
            queueMicrotask(next);
            await waited;
            return m.store.put(key, text, version);
          },
        });
        const publisher = async () => {
          // A new job, and a change of one that is there (its line keeps its number).
          retried += await publish(gated('a'), [
            { new: job('2') },
            { old: job('0'), new: job('0', { rev: 2, title: 'Engineer zero' }) },
          ]);
          done.add('a');
          queueMicrotask(next);
        };
        const change = async () => {
          const report = await reshardFamily(gated('b'), US, NOW, () => count);
          expect(report, `order ${order.join('')}`).toMatchObject({ from, to: count });
          retried += report?.retries ?? 0;
          done.add('b');
          queueMicrotask(next);
        };
        await Promise.all([publisher(), change()]);
        read();

        const family = m.manifest()?.families.software as ManifestFamily;
        expect(family.shards, `order ${order.join('')}`).toBe(count);
        const lines = allLines(m);
        expect(lines.map((line) => [line.jobId, line.rev]).sort()).toEqual([
          [id('0'), 2],
          [id('1'), 1],
          [id('2'), 1],
        ]);
        for (const name of shardNames(count)) {
          expect(family.files[name]?.seq, `order ${order.join('')}`).toBe(m.shard(name)?.seq);
          for (const line of m.shard(name)?.lines ?? []) {
            expect(name).toBe(shardName(count, shardOf(line.dupKey, count)));
          }
        }
        expect(Object.keys(family.files).sort()).toEqual(shardNames(count));
        expect(lines.every((line) => line.seq <= family.seq)).toBe(true);
        expect(family.jobs).toBe(3);
        orders += 1;
        if (retried > 0) contended += 1;
      }
      expect(orders).toBe(2 ** STEPS);
      // The orders do cross: in many of them one of the two lost a write and started again.
      expect(contended).toBeGreaterThan(orders / 8);
    },
    120_000,
  );
});
