import type { CatalogJob } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  applyToFamily,
  type GroupChanges,
  groupChanges,
  type Manifest,
  type ManifestFamily,
  manifestKey,
  publishGroups,
  readLines,
  readManifest,
  readShard,
  SHARD_JOBS,
  type ShardFile,
  type SnapshotStore,
  type Stored,
  shardKey,
  shardName,
  shardNames,
  shardOf,
  shardText,
} from '../src/publish.js';
import {
  RESHARD_LOCK_MS,
  type ReshardStore,
  reshardFamily,
  reshardLockKey,
  shardsFor,
  splitFamily,
} from '../src/reshard.js';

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
  const store: ReshardStore = {
    get: async (key) => objects.get(key),
    put: async (key, text, version) => {
      if (objects.get(key)?.version !== version) return false;
      writes += 1;
      objects.set(key, { text, version: `v${writes}` });
      return true;
    },
    removeIf: async (key, version) => objects.get(key)?.version === version && objects.delete(key),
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
    // Exactly two thirds full: no shard more for a division that does not come out even.
    expect(shardsFor(2 * SHARD_JOBS, 1)).toBe(3);
    expect(shardsFor(4 * SHARD_JOBS, 1)).toBe(6);
    expect(shardsFor(6 * SHARD_JOBS, 1)).toBe(9);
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

  it('carries the mark that keeps more out, of two of a job', () => {
    const family: ManifestFamily = {
      seq: 3,
      shards: 2,
      files: { '2-0': { seq: 3, jobs: 0 }, '2-1': { seq: 3, jobs: 0 } },
      jobs: 0,
      updatedAt: '',
    };
    const at = NOW.toISOString();
    const went = { gone: id('1'), rev: 2, at, moved: true as const };
    const left = { gone: id('1'), rev: 2, at };
    const carried = (marks: Record<string, ShardFile['gone']>) =>
      splitFamily(
        family,
        new Map(Object.entries(marks).map(([name, gone]) => [name, { seq: 3, lines: [], gone }])),
        3,
        [],
        SOON,
      ).write.map(({ file }) => file.gone);
    // It went to the other shard and left the family from there at the same `rev`.
    expect(carried({ '2-0': [went], '2-1': [left] })).toEqual([[left], [left], [left]]);
    expect(carried({ '2-0': [left], '2-1': [went] })).toEqual([[left], [left], [left]]);
    // Only the move: carried as one, so the record that moved the job can still come.
    expect(carried({ '2-0': [went], '2-1': [] })).toEqual([[went], [went], [went]]);
    // The higher `rev`, whichever kind.
    const newer = { ...went, rev: 3 };
    expect(carried({ '2-0': [left], '2-1': [newer] })).toEqual([[newer], [newer], [newer]]);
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
    const old = m.shard('1-0') as ShardFile;
    const report = await reshardFamily(m.store, US, LATER, to(2));
    // The old file's mark, and the two new files.
    expect(report).toEqual({ done: true, from: 1, to: 2, files: 3, retries: 0, marked: false });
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
    // For a reader that holds the manifest before: as it was, but for its mark.
    expect(m.shard('1-0')).toEqual({ ...old, old: true });
    // The publisher goes on in the new files, and keeps the time of the change.
    await publish(m.store, [{ new: job('4') }], LATER);
    expect(allLines(m)).toHaveLength(4);
    expect(m.manifest()?.families.software).toMatchObject({
      shards: 2,
      jobs: 4,
      shardsAt: LATER.toISOString(),
    });
    // The old file is not written again by a publisher that has the new manifest.
    expect(m.shard('1-0')).toEqual({ ...old, old: true });
  });

  it('marks the only file of a one-shard family before it writes a new one', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }, { new: job('2') }]);
    const marked: (boolean | undefined)[] = [];
    const watching: ReshardStore = {
      ...m.store,
      put: async (key, text, version) => {
        if (key === shardKey(US, '2-0') || key === manifestKey('us', 'it')) {
          marked.push(m.shard('1-0')?.old);
        }
        return m.store.put(key, text, version);
      },
    };
    await reshardFamily(watching, US, NOW, to(2));
    expect(marked).toEqual([true, true]);
    // The files of a count of more than one are never taken for a family's without a
    // manifest, and are left as they are.
    const two = [m.objects.get(shardKey(US, '2-0')), m.objects.get(shardKey(US, '2-1'))];
    expect(await reshardFamily(m.store, US, NOW, to(3))).toMatchObject({ from: 2, files: 3 });
    expect([m.objects.get(shardKey(US, '2-0')), m.objects.get(shardKey(US, '2-1'))]).toEqual(two);
    // Back to one shard: the file is written marked until the manifest names it, and is
    // the family's own once it does (two writes).
    const seen: (boolean | undefined)[] = [];
    const back: ReshardStore = {
      ...m.store,
      put: async (key, text, version) => {
        const done = await m.store.put(key, text, version);
        if (key !== reshardLockKey(US)) seen.push(m.shard('1-0')?.old);
        return done;
      },
    };
    expect(await reshardFamily(back, US, NOW, to(1))).toMatchObject({ from: 3, files: 2 });
    // After the file's write, after the manifest's, after the mark's removal.
    expect(seen).toEqual([true, true, undefined]);
    expect(m.shard('1-0')?.old).toBeUndefined();
    expect(m.shard('1-0')?.lines).toHaveLength(2);
    // And marked again at the next change, once.
    expect(await reshardFamily(m.store, US, NOW, to(2))).toMatchObject({ files: 3 });
    expect(m.shard('1-0')?.old).toBe(true);
  });

  it('starts again when a publisher wrote the old file before it was marked', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    let first = true;
    const crossed: ReshardStore = {
      ...m.store,
      put: async (key, text, version) => {
        if (first && key === shardKey(US, '1-0')) {
          first = false;
          await publish(m.store, [{ new: job('2') }]);
        }
        return m.store.put(key, text, version);
      },
    };
    const report = await reshardFamily(crossed, US, NOW, to(2));
    expect(report).toMatchObject({ from: 1, to: 2, retries: 1, files: 3 });
    expect(
      allLines(m)
        .map((line) => line.jobId)
        .sort(),
    ).toEqual([id('1'), id('2')]);
  });

  it('keeps a publisher that finds no manifest from publishing the old file', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    await reshardFamily(m.store, US, NOW, to(2));
    // Job 2 closes, and leaves the new files; the old file still has its line.
    await publish(m.store, [{ old: job('2'), new: job('2', { rev: 2, closedAt: 'x' }) }]);
    expect(allLines(m).map((line) => line.jobId)).not.toContain(id('2'));
    expect(m.shard('1-0')?.lines.map((line) => line.jobId)).toContain(id('2'));
    const header = m.shard('1-0')?.seq as number;
    // The manifest is lost, and the next batch finds none: the family is one of one shard
    // to it. It does not take the old file up: the closed job is not published as open.
    m.objects.delete(manifestKey('us', 'it'));
    await publish(m.store, [{ old: job('1'), new: job('1', { rev: 2, title: 'Engineer one' }) }]);
    expect(m.manifest()?.families.software).toMatchObject({ shards: 1, jobs: 1 });
    expect(m.shard('1-0')?.lines.map((line) => [line.jobId, line.rev])).toEqual([[id('1'), 2]]);
    expect(m.shard('1-0')?.old).toBeUndefined();
    // Its numbers go on above the old file's.
    expect(m.shard('1-0')?.seq).toBeGreaterThan(header);
    // While the manifest names the family, a publisher writes a marked file as any other,
    // and keeps the mark: here between the change's mark and its commit.
    const again = memory();
    await publish(again.store, [{ new: job('1') }]);
    let first = true;
    let between: ShardFile | undefined;
    const crossed: ReshardStore = {
      ...again.store,
      put: async (key, text, version) => {
        if (first && key === shardKey(US, '2-0')) {
          first = false;
          await publish(again.store, [{ new: job('2') }]);
          between = again.shard('1-0');
        }
        return again.store.put(key, text, version);
      },
    };
    expect(await reshardFamily(crossed, US, NOW, to(2))).toMatchObject({ done: true, retries: 1 });
    expect(between).toMatchObject({ old: true });
    expect(between?.lines).toHaveLength(2);
    expect(allLines(again)).toHaveLength(2);
  });

  it('does nothing when the count is right, or there is no such family', async () => {
    const m = memory();
    const left = (why: string) => ({ done: false, why, files: 0, retries: 0, marked: false });
    expect(await reshardFamily(m.store, US, NOW, to(2))).toEqual(left('unreadable'));
    await publish(m.store, [{ new: job('1') }]);
    const before = new Map(m.objects);
    expect(await reshardFamily(m.store, US, NOW)).toEqual(left('right'));
    expect(await reshardFamily(m.store, US, NOW, to(1))).toEqual(left('right'));
    expect(await reshardFamily(m.store, { ...US, family: 'data' }, NOW, to(2))).toEqual(
      left('unreadable'),
    );
    expect(await reshardFamily(m.store, US, NOW, to(0))).toEqual(left('invalid'));
    expect(await reshardFamily(m.store, US, NOW, to(1.5))).toEqual(left('invalid'));
    expect(await reshardFamily(m.store, US, NOW, to(Number.NaN))).toEqual(left('invalid'));
    expect(new Map(m.objects)).toEqual(before);
  });

  it('counts by the lines the files hold, duplicates too', async () => {
    const m = memory();
    const twin = (board: string) =>
      job('1', {
        boardKey: `greenhouse:${board}`,
        jobId: `ats:greenhouse:${board}:1`,
        dupKey: 'acme|engineer|austin',
        descriptionHash: 'h',
      });
    await publish(m.store, [{ new: twin('acme') }, { new: twin('acme-eu') }, { new: job('2') }]);
    expect(m.manifest()?.families.software?.jobs).toBe(2);
    const asked: [number, number][] = [];
    await reshardFamily(m.store, US, NOW, (lines, shards) => {
      asked.push([lines, shards]);
      return shards;
    });
    expect(asked).toEqual([[3, 1]]);
  });

  it('holds the family’s lock while it works, and removes it', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const lock = reshardLockKey(US);
    expect(lock).toBe('catalog/snapshots/v1/us/it/software/reshard.lock');
    let seen: string | undefined;
    const watching: ReshardStore = {
      ...m.store,
      put: async (key, text, version) => {
        if (key === manifestKey('us', 'it')) seen = m.objects.get(lock)?.text;
        return m.store.put(key, text, version);
      },
    };
    await reshardFamily(watching, US, NOW, to(2));
    expect(JSON.parse(seen as string)).toEqual({
      until: new Date(NOW.getTime() + RESHARD_LOCK_MS).toISOString(),
    });
    expect(m.objects.has(lock)).toBe(false);
    // Also when the change gives up, or the count is right.
    const never: ReshardStore = {
      ...m.store,
      put: async (key, text, version) =>
        key === manifestKey('us', 'it') ? false : m.store.put(key, text, version),
    };
    expect(await reshardFamily(never, US, NOW, to(3))).toMatchObject({ why: 'contended' });
    expect(m.objects.has(lock)).toBe(false);
    expect(await reshardFamily(m.store, US, NOW, to(2))).toMatchObject({ why: 'right' });
    expect(m.objects.has(lock)).toBe(false);
  });

  it('does nothing while another change of the family holds the lock', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const lock = reshardLockKey(US);
    const until = new Date(NOW.getTime() + 60_000).toISOString();
    m.set(lock, `${JSON.stringify({ until })}\n`);
    const before = new Map(m.objects);
    expect(await reshardFamily(m.store, US, NOW, to(2))).toEqual({
      done: false,
      why: 'busy',
      files: 0,
      retries: 0,
      marked: false,
    });
    expect(new Map(m.objects)).toEqual(before);
    // A mark on the family's file is not this call's to take off, and is said.
    const file = m.shard('1-0') as ShardFile;
    m.set(shardKey(US, '1-0'), shardText({ ...file, old: true }));
    const marked = new Map(m.objects);
    expect(await reshardFamily(m.store, US, NOW, to(2))).toEqual({
      done: false,
      why: 'busy',
      files: 0,
      retries: 0,
      marked: true,
    });
    expect(new Map(m.objects)).toEqual(marked);
    m.set(shardKey(US, '1-0'), shardText(file));
    // Another family's lock is not this one's.
    expect(await reshardFamily(m.store, { ...US, family: 'data' }, NOW, to(2))).toMatchObject({
      why: 'unreadable',
    });
    // Once it has run out (its run is dead), it is taken over; so is one that says nothing.
    const later = new Date(NOW.getTime() + 60_000);
    expect(await reshardFamily(m.store, US, later, to(2))).toMatchObject({ from: 1, to: 2 });
    expect(m.objects.has(lock)).toBe(false);
    m.set(lock, 'left by something else\n');
    expect(await reshardFamily(m.store, US, later, to(1))).toMatchObject({ from: 2, to: 1 });
    expect(m.objects.has(lock)).toBe(false);
  });

  it('gives way when another change takes the lock first', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const lock = reshardLockKey(US);
    let first = true;
    const beaten: ReshardStore = {
      ...m.store,
      put: async (key, text, version) => {
        if (first && key === lock) {
          first = false;
          m.set(lock, `${JSON.stringify({ until: '2026-12-10T12:20:00.000Z' })}\n`);
        }
        return m.store.put(key, text, version);
      },
    };
    expect(await reshardFamily(beaten, US, NOW, to(2))).toMatchObject({ why: 'busy' });
    expect(m.manifest()?.families.software?.shards).toBe(1);
    // The other's lock is not removed.
    expect(m.objects.has(lock)).toBe(true);
  });

  it('waits when a file of the family is missing or cannot be read', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const file = m.objects.get(shardKey(US, '1-0')) as Stored;
    m.objects.delete(shardKey(US, '1-0'));
    expect(await reshardFamily(m.store, US, NOW, to(2))).toMatchObject({ why: 'unreadable' });
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    expect(await reshardFamily(m.store, US, NOW, to(2))).toMatchObject({ why: 'unreadable' });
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
    expect(report).toMatchObject({ from: 1, to: 2, files: 3 });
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
    const crossed: ReshardStore = {
      ...m.store,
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
    const crossed: ReshardStore = {
      ...m.store,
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

    const never: ReshardStore = {
      ...m.store,
      put: async (key, text, version) =>
        key === manifestKey('us', 'it') ? false : m.store.put(key, text, version),
    };
    expect(await reshardFamily(never, US, LATER, to(3))).toMatchObject({
      done: false,
      why: 'contended',
      retries: 7,
      files: 24,
    });
    expect(m.manifest()?.families.software?.shards).toBe(2);
  });

  it('says a mark it could not take off the family’s own file, and takes it off the next time', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    // A publisher that writes throughout: the manifest's writes are lost, and so are the
    // writes that would take the mark off again.
    let marked = false;
    const never: ReshardStore = {
      ...m.store,
      put: async (key, text, version) => {
        if (key === manifestKey('us', 'it')) return false;
        if (key === shardKey(US, '1-0')) {
          if (marked) return false;
          marked = true;
        }
        return m.store.put(key, text, version);
      },
    };
    // The mark, and the two new files at each of eight attempts.
    expect(await reshardFamily(never, US, NOW, to(2))).toEqual({
      done: false,
      why: 'contended',
      files: 17,
      retries: 7,
      marked: true,
    });
    expect(m.shard('1-0')?.old).toBe(true);
    expect(await reshardFamily(m.store, US, NOW)).toEqual({
      done: false,
      why: 'right',
      files: 1,
      retries: 0,
      marked: false,
    });
    expect(m.shard('1-0')?.old).toBeUndefined();
  });

  it.each([
    ['is gone', false],
    ['no longer names the family', true],
  ])('takes its own mark off when the manifest %s before it could commit', async (_, named) => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const file = m.shard('1-0');
    const key = manifestKey('us', 'it');
    const lost: ReshardStore = {
      ...m.store,
      put: async (at, text, version) => {
        if (at !== key) return m.store.put(at, text, version);
        if (named) m.set(key, `${JSON.stringify({ ...m.manifest(), families: {} })}\n`);
        else m.objects.delete(key);
        return false;
      },
    };
    // The mark, the two new files, and the mark's removal.
    expect(await reshardFamily(lost, US, NOW, to(2))).toEqual({
      done: false,
      why: 'unreadable',
      files: 4,
      retries: 1,
      marked: false,
    });
    // The family's file as it was: a publisher that finds no entry takes it up.
    expect(m.shard('1-0')).toEqual(file);
    await publish(m.store, [{ new: job('2') }]);
    expect(m.shard('1-0')?.lines).toHaveLength(2);
  });

  it('knows its own mark when the answer to its write was lost', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const file = m.shard('1-0');
    const key = manifestKey('us', 'it');
    let first = true;
    const lossy: ReshardStore = {
      ...m.store,
      put: async (at, text, version) => {
        if (at === key) {
          m.objects.delete(key);
          return false;
        }
        const done = await m.store.put(at, text, version);
        if (at !== shardKey(US, '1-0') || !first) return done;
        // Written, and said as refused: the answer was lost and the retry lost to itself.
        first = false;
        return false;
      },
    };
    // Counted: the two new files and the mark's removal (not the write said as refused).
    expect(await reshardFamily(lossy, US, NOW, to(2))).toEqual({
      done: false,
      why: 'unreadable',
      files: 3,
      retries: 2,
      marked: false,
    });
    expect(m.shard('1-0')).toEqual(file);
  });

  it('does not say a mark for a family of several shards when the store fails', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    await reshardFamily(m.store, US, NOW, to(2));
    const key = manifestKey('us', 'it');
    let refused = false;
    const broken: ReshardStore = {
      ...m.store,
      put: async (at, text, version) => {
        if (at !== key) return m.store.put(at, text, version);
        refused = true;
        return false;
      },
      get: async (at) => {
        if (refused && at === key) throw new Error('the store is down');
        return m.store.get(at);
      },
    };
    // The change of two shards to three stops at the second attempt's read: thrown, as
    // any failure of the store.
    await expect(reshardFamily(broken, US, LATER, to(3))).rejects.toThrow('the store is down');
    // With its time up instead, it ends as left, and the mark cannot be looked at: none is
    // said, because the family has two shards.
    refused = false;
    expect(await reshardFamily(broken, US, LATER, to(3), () => true)).toEqual({
      done: false,
      why: 'time',
      files: 3,
      retries: 0,
      marked: false,
    });
  });

  it('takes off a mark it found on the family’s own file when the manifest is gone before it could commit', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const file = m.shard('1-0') as ShardFile;
    // Left by a change that died.
    m.set(shardKey(US, '1-0'), shardText({ ...file, old: true }));
    const key = manifestKey('us', 'it');
    const lost: ReshardStore = {
      ...m.store,
      put: async (at, text, version) => {
        if (at !== key) return m.store.put(at, text, version);
        m.objects.delete(key);
        return false;
      },
    };
    expect(await reshardFamily(lost, US, NOW, to(2))).toEqual({
      done: false,
      why: 'unreadable',
      files: 3,
      retries: 1,
      marked: false,
    });
    expect(m.shard('1-0')).toEqual(file);
  });

  it('leaves a mark that is not its own when no manifest names the family', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const file = m.shard('1-0') as ShardFile;
    m.set(shardKey(US, '1-0'), shardText({ ...file, old: true }));
    m.objects.delete(manifestKey('us', 'it'));
    // Not known to be the family's own: a file of a count before says the same.
    expect(await reshardFamily(m.store, US, NOW, to(2))).toEqual({
      done: false,
      why: 'unreadable',
      files: 0,
      retries: 0,
      marked: false,
    });
    expect(m.shard('1-0')?.old).toBe(true);
  });

  it('leaves the mark on the old file when the manifest is lost right after the commit', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const key = manifestKey('us', 'it');
    const lost: ReshardStore = {
      ...m.store,
      put: async (at, text, version) => {
        const done = await m.store.put(at, text, version);
        if (at === key && done) m.objects.delete(key);
        return done;
      },
    };
    expect(await reshardFamily(lost, US, NOW, to(2))).toMatchObject({ done: true, files: 3 });
    // The file is one of a count the family has left: it stays what it says.
    expect(m.shard('1-0')?.old).toBe(true);
  });

  it('says a change that committed when the mark cannot be looked at after it', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const key = manifestKey('us', 'it');
    let committed = false;
    const broken: ReshardStore = {
      ...m.store,
      put: async (at, text, version) => {
        const done = await m.store.put(at, text, version);
        if (at === key && done) committed = true;
        return done;
      },
      get: async (at) => {
        if (committed && at === key) throw new Error('the store is down');
        return m.store.get(at);
      },
    };
    expect(await reshardFamily(broken, US, NOW, to(2))).toEqual({
      done: true,
      from: 1,
      to: 2,
      files: 3,
      retries: 0,
      marked: false,
    });
    expect(m.objects.has(reshardLockKey(US))).toBe(false);
    // To one shard: the new file's mark stays, and is said; the next call takes it off.
    committed = false;
    expect(await reshardFamily(broken, US, LATER, to(1))).toEqual({
      done: true,
      from: 2,
      to: 1,
      files: 1,
      retries: 0,
      marked: true,
    });
    expect(m.shard('1-0')?.old).toBe(true);
    expect(await reshardFamily(m.store, US, LATER)).toMatchObject({ files: 1, marked: false });
    expect(m.shard('1-0')?.old).toBeUndefined();
  });

  it('gives up between two attempts when the run’s time is nearly up, and says its work', async () => {
    const m = memory();
    await publish(m.store, [{ new: job('1') }]);
    const never: ReshardStore = {
      ...m.store,
      put: async (key, text, version) =>
        key === manifestKey('us', 'it') ? false : m.store.put(key, text, version),
    };
    let asked = 0;
    const cut = await reshardFamily(never, US, NOW, to(2), () => ++asked >= 3);
    // Asked before the second, third and fourth attempt; the fourth is not made. Written:
    // the old file's mark, the two new files at each of three attempts, and the mark's
    // removal at the end.
    expect(asked).toBe(3);
    expect(cut).toEqual({ done: false, why: 'time', files: 8, retries: 2, marked: false });
    // The family's only file is its file still, and says nothing else.
    expect(m.shard('1-0')?.old).toBeUndefined();
    expect(m.shard('1-0')?.lines).toHaveLength(1);
    const all = await reshardFamily(never, US, NOW, to(2));
    expect(all).toEqual({ done: false, why: 'contended', files: 18, retries: 7, marked: false });
    expect(m.shard('1-0')?.old).toBeUndefined();
    expect(m.manifest()?.families.software?.shards).toBe(1);
  });

  /**
   * A publisher and one or two changes of the shard count on one family, each store call
   * of theirs in a given order, with readers between any two. Whatever the order: every
   * job ends in the files of the new count, once, at its last `rev`, committed; and every
   * reader is told of every job, and of none twice (but for a job whose key changes, which
   * is new again by the rules).
   *
   * The readers: one may start at any time (marker 0), reads the manifest, and reads the
   * files of that manifest then or at any later step; what was new to it it has been told,
   * and its marker is that manifest's number. Every such reader is followed, through every
   * manifest and every later state of the files, each distinct one once.
   *
   * `order`: who takes each next step; what is left of the actors when it ends runs as it
   * comes. `move`: the publisher also changes a job's key, so that it changes shard.
   */
  async function race(
    from: number,
    count: number,
    order: readonly string[],
    options: { move?: boolean; second?: boolean } = {},
  ): Promise<{ retried: number }> {
    const label = `${from} to ${count}${options.move ? ', a move' : ''}: ${order.join('')}`;
    const far = ['b', 'c', 'd', 'e', 'f', 'g'].find(
      (k) =>
        shardOf(k, 2) !== shardOf(job('0').dupKey, 2) &&
        shardOf(k, 3) !== shardOf(job('0').dupKey, 3),
    ) as string;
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

    // Readers: each read of a manifest, with the files it names as they are at any later
    // step (a reader reads the manifest first and the files some steps later).
    interface Reader {
      marker: number;
      told: Set<string>;
    }
    interface Held {
      reader: Reader;
      marker: number;
      shards: number;
      committed: Map<string, number>;
    }
    const keyOf = (reader: Reader) => `${reader.marker}|${[...reader.told].sort().join()}`;
    const readers = new Map<string, Reader>([['0|', { marker: 0, told: new Set() }]]);
    const held = new Map<string, Held>();
    const again = (jobId: string) => options.move === true && jobId === id('0');
    /** What a reader that holds a manifest is after reading its files as they are now. */
    const after = (read: Held, file: (name: string) => ShardFile | undefined): Reader => {
      const told = new Set(read.reader.told);
      for (const name of shardNames(read.shards)) {
        const stored = file(name);
        if (stored === undefined) continue;
        const committed = read.committed.get(name) ?? 0;
        for (const line of readLines(stored, committed, read.reader.marker).fresh) {
          if (read.reader.told.has(line.jobId) && !again(line.jobId)) {
            throw new Error(`${label}: a reader was told of ${line.jobId} twice`);
          }
          told.add(line.jobId);
        }
      }
      return { marker: read.marker, told };
    };
    const files = () => {
      const cache = new Map<string, ShardFile | undefined>();
      return (name: string) => {
        if (!cache.has(name)) cache.set(name, m.shard(name));
        return cache.get(name);
      };
    };
    const holding = (family: ManifestFamily) => {
      const committed = new Map(
        shardNames(family.shards).map((name) => [name, family.files[name]?.seq ?? 0]),
      );
      const text = JSON.stringify([family.seq, family.shards, [...committed]]);
      return { text, marker: family.seq, shards: family.shards, committed };
    };
    // The store is looked at only after a write. What a reader found wrong is kept and
    // thrown at the end: thrown between two steps it would stop the order, and the test
    // would hang instead of failing.
    let dirty = true;
    let wrong: unknown;
    const read = () => {
      if (!dirty) return;
      dirty = false;
      try {
        look();
      } catch (error) {
        wrong ??= error;
      }
    };
    const look = () => {
      const family = m.manifest()?.families.software;
      if (family === undefined) return;
      const file = files();
      const now = holding(family);
      // Until no reader is new: one may read twice with nothing written in between.
      for (let before = -1; before !== readers.size; ) {
        before = readers.size;
        for (const [key, reader] of readers) {
          const both = `${key}#${now.text}`;
          if (!held.has(both)) held.set(both, { reader, ...now });
        }
        for (const one of [...held.values()]) {
          const next = after(one, file);
          if (!readers.has(keyOf(next))) readers.set(keyOf(next), next);
        }
      }
    };
    /** At the end: every reader there ever was reads once more, and has been told of all. */
    const everyReaderWasTold = (jobIds: string[]) => {
      const family = m.manifest()?.families.software as ManifestFamily;
      const file = files();
      for (const reader of readers.values()) {
        const { told } = after({ reader, ...holding(family) }, file);
        expect([...told].sort(), `${label}: a reader at ${keyOf(reader)}`).toEqual(jobIds);
      }
    };

    let at = 0;
    const actors = options.second ? ['a', 'b', 'c'] : ['a', 'b'];
    const waiting = new Map<string, (() => void)[]>(actors.map((who) => [who, []]));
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
    const gated = (who: string): ReshardStore => {
      const step = async <T>(call: () => Promise<T>): Promise<T> => {
        const waited = turn(who);
        queueMicrotask(next);
        await waited;
        dirty = true;
        return call();
      };
      return {
        get: (key) => step(() => m.store.get(key)),
        put: (key, text, version) => step(() => m.store.put(key, text, version)),
        removeIf: (key, version) => step(() => m.store.removeIf(key, version)),
      };
    };
    const last = job('0', {
      rev: 2,
      title: 'Engineer zero',
      ...(options.move ? { dupKey: far } : {}),
    });
    const publisher = async () => {
      // A new job, and a change of one that is there (its line keeps its number, unless it
      // moves to another shard).
      retried += await publish(gated('a'), [{ new: job('2') }, { old: job('0'), new: last }]);
      done.add('a');
      queueMicrotask(next);
    };
    const changes: Awaited<ReturnType<typeof reshardFamily>>[] = [];
    const change = async (who: string) => {
      const report = await reshardFamily(gated(who), US, NOW, () => count);
      changes.push(report);
      retried += report.retries;
      done.add(who);
      queueMicrotask(next);
    };
    await Promise.all([publisher(), change('b'), ...(options.second ? [change('c')] : [])]);
    dirty = true;
    read();
    if (wrong !== undefined) throw wrong;
    everyReaderWasTold([id('0'), id('1'), id('2')]);

    // One change did it; a second one gave way, or found the count right.
    expect(
      changes.filter((report) => report.done),
      label,
    ).toHaveLength(1);
    expect(
      changes.find((report) => report.done),
      label,
    ).toMatchObject({
      from,
      to: count,
    });
    const family = m.manifest()?.families.software as ManifestFamily;
    expect(family.shards, label).toBe(count);
    const lines = allLines(m);
    expect(lines.map((line) => [line.jobId, line.rev]).sort(), label).toEqual([
      [id('0'), 2],
      [id('1'), 1],
      [id('2'), 1],
    ]);
    for (const name of shardNames(count)) {
      expect(family.files[name]?.seq, label).toBe(m.shard(name)?.seq);
      for (const line of m.shard(name)?.lines ?? []) {
        expect(name, label).toBe(shardName(count, shardOf(line.dupKey, count)));
      }
    }
    expect(Object.keys(family.files).sort()).toEqual(shardNames(count));
    expect(lines.every((line) => line.seq <= family.seq)).toBe(true);
    expect(family.jobs, label).toBe(3);
    expect(m.objects.has(reshardLockKey(US))).toBe(false);
    // The only file of a family of one shard is its own, and says nothing else.
    if (count === 1) expect(m.shard('1-0')?.old, label).toBeUndefined();
    return { retried };
  }

  /** Orders of any length, the same at every run. */
  function* randomOrders(seed: number, howMany: number, length: number, actors: string[]) {
    let state = seed;
    const random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
    for (let n = 0; n < howMany; n += 1) {
      // Runs of one actor of differing lengths, so both tight and loose crossings come up.
      const run = 1 + Math.floor(random() * 4);
      const order: string[] = [];
      while (order.length < length) {
        const who = actors[Math.floor(random() * actors.length)] as string;
        const steps = 1 + Math.floor(random() * run);
        for (let i = 0; i < steps; i += 1) order.push(who);
      }
      yield order;
    }
  }

  const COUNTS: [number, number][] = [
    [1, 2],
    [2, 1],
    [2, 3],
  ];

  it.each(COUNTS)(
    'holds against a publisher, from %i to %i shards, in every order of their first steps',
    async (from, count) => {
      const STEPS = 10;
      let contended = 0;
      for (let bits = 0; bits < 2 ** STEPS; bits += 1) {
        const order = Array.from({ length: STEPS }, (_, i) => ((bits >> i) & 1 ? 'b' : 'a'));
        if ((await race(from, count, order)).retried > 0) contended += 1;
      }
      // The orders do cross: in many of them one of the two lost a write and started again.
      expect(contended).toBeGreaterThan(2 ** STEPS / 8);
    },
    120_000,
  );

  it.each(COUNTS)(
    'holds from %i to %i shards in long orders, to the last step of both',
    async (from, count) => {
      let contended = 0;
      for (const order of randomOrders(382 + from * 10 + count, 1_500, 60, ['a', 'b'])) {
        if ((await race(from, count, order)).retried > 0) contended += 1;
      }
      expect(contended).toBeGreaterThan(150);
    },
    120_000,
  );

  it.each(COUNTS)(
    'holds from %i to %i shards while a job moves to another shard',
    async (from, count) => {
      // The order the first review found: the publisher has taken the job out of the one
      // file, the change reads and commits, the publisher goes on to the other file.
      await race(from, count, [...'aaaa', ...'b'.repeat(40)], { move: true });
      for (let bits = 0; bits < 2 ** 10; bits += 1) {
        const order = Array.from({ length: 10 }, (_, i) => ((bits >> i) & 1 ? 'b' : 'a'));
        await race(from, count, order, { move: true });
      }
      for (const order of randomOrders(7 + from * 10 + count, 1_000, 60, ['a', 'b'])) {
        await race(from, count, order, { move: true });
      }
    },
    120_000,
  );

  it.each(COUNTS)(
    'holds from %i to %i shards with two changes at once and a publisher',
    async (from, count) => {
      for (const move of [false, true]) {
        for (const order of randomOrders(99 + from * 10 + count, 1_500, 80, ['a', 'b', 'c'])) {
          await race(from, count, order, { move, second: true });
        }
      }
    },
    120_000,
  );
});
