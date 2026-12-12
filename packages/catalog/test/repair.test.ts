import type { CatalogJob } from '@jobdeputy/shared';
import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import { ARCHIVE_AHEAD_DAYS, EXPIRING_THROUGH_KEY, expiringKey } from '../src/expiring.js';
import {
  applyToFamily,
  descriptionKey,
  type FamilyChange,
  groupChanges,
  type Manifest,
  manifestKey,
  publishGroups,
  readLines,
  readManifest,
  readShard,
  type ShardFile,
  SnapshotDamagedError,
  type Stored,
  shardKey,
  shardName,
  shardNames,
  shardOf,
  shardsTouched,
  shardText,
} from '../src/publish.js';
import {
  type Candidate,
  familyCandidates,
  ORPHAN_KEPT_MS,
  type RepairDeps,
  type RepairStore,
  repairChanges,
  repairSnapshots,
  type SeenJob,
  TableView,
} from '../src/repair.js';
import { DESCRIPTION_CHECK_MS, DESCRIPTIONS_REMOVED_PER_RUN } from '../src/repair-descriptions.js';
import { reshardFamily, reshardLockKey } from '../src/reshard.js';

/** The days a run archives ahead: each asks whether the run's time is nearly up. */
const ARCHIVE_DAYS = ARCHIVE_AHEAD_DAYS + 1;
const NOW = new Date('2026-12-13T04:00:00.000Z');
const OLD = '2026-12-01T00:00:00.000Z';
const RECENT = '2026-12-13T03:30:00.000Z';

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
    firstSeenAt: OLD,
    changedAt: OLD,
    rev: 1,
    dupKey: `acme|engineer ${id}|austin`,
    detail: { state: 'not_needed' },
    source: { adapter: 'greenhouse' },
    schemaVersion: 1,
    ...over,
  };
}

const closed = (id: string, over: Partial<CatalogJob> = {}) =>
  job(id, { closedAt: OLD, ttl: Date.parse(OLD) / 1000 + 14 * 86_400, rev: 2, ...over });

const US = { country: 'us', field: 'it', family: 'software' };
const id = (n: string) => job(n).jobId;

/** An in-memory store with versions, as S3's conditional writes behave. */
function memory() {
  const objects = new Map<string, Stored>();
  /** When each object was last written: `clock` at that time. */
  const modified = new Map<string, Date>();
  let clock = NOW;
  let writes = 0;
  const removed: string[] = [];
  /** The locks of changes of the shard count that were given back. */
  const locks: string[] = [];
  /** Run once, before the next conditional write: another writer gets in first. */
  let before: (() => Promise<void>) | undefined;
  let plain = 0;
  /** The same, before the next removal. */
  let beforeRemove: (() => Promise<void>) | undefined;
  const store: RepairStore = {
    get: async (key) => objects.get(key),
    put: async (key, text, version) => {
      // The archive's files are not the snapshots', nor is the lock of a change of the shard
      // count: `writes` and the interruptions are about the snapshots.
      if (key.startsWith('catalog/archive/') || key.endsWith('/reshard.lock')) {
        if (objects.get(key)?.version !== version) return false;
        plain += 1;
        objects.set(key, { text, version: `w${plain}` });
        return true;
      }
      const first = before;
      before = undefined;
      await first?.();
      if (objects.get(key)?.version !== version) return false;
      writes += 1;
      objects.set(key, { text, version: `v${writes}` });
      modified.set(key, clock);
      return true;
    },
    removeIf: async (key, version) => {
      const first = beforeRemove;
      beforeRemove = undefined;
      await first?.();
      if (objects.get(key)?.version !== version) return false;
      if (key.endsWith('/reshard.lock')) locks.push(key);
      else removed.push(key);
      return objects.delete(key);
    },
    list: async (prefix) =>
      [...objects]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, { version }]) => {
          const modifiedAt = modified.get(key);
          return { key, version, ...(modifiedAt ? { modifiedAt } : {}) };
        }),
  };
  return {
    store,
    objects,
    removed,
    locks,
    /** Later writes are of this time. */
    at: (time: Date) => {
      clock = time;
    },
    writes: () => writes,
    interrupt: (run: () => Promise<void>) => {
      before = run;
    },
    interruptRemove: (run: () => Promise<void>) => {
      beforeRemove = run;
    },
    manifest: (country = 'us', field = 'it'): Manifest | undefined => {
      const stored = objects.get(manifestKey(country, field));
      return stored ? readManifest(stored.text) : undefined;
    },
    shard: (name = '1-0', placement = US): ShardFile | undefined => {
      const stored = objects.get(shardKey(placement, name));
      return stored ? readShard(stored.text) : undefined;
    },
    /** Puts an object there as it is, whatever was. */
    set: (key: string, text: string) => {
      writes += 1;
      objects.set(key, { text, version: `v${writes}` });
      modified.set(key, clock);
    },
  };
}

/** The table: what the pass sees, and what a read of a job gives now. */
function table(...jobs: CatalogJob[]) {
  const now = new Map(jobs.map((j) => [j.jobId, j as unknown]));
  let pass: unknown[] | undefined;
  let reads = 0;
  const jobsDeps: RepairDeps['jobs'] = {
    scan: async function* () {
      const all = pass ?? [...now.values()];
      // Two pages, so a pass is more than one.
      yield all.slice(0, 1);
      yield all.slice(1);
    },
    getJobs: async (keys) => {
      reads += keys.length;
      return keys.flatMap(({ jobId }) => (now.has(jobId) ? [now.get(jobId)] : []));
    },
  };
  return {
    jobs: jobsDeps,
    reads: () => reads,
    /** The pass sees these; reads see the table as it is. */
    passSaw: (...seen: unknown[]) => {
      pass = seen;
    },
    put: (j: CatalogJob) => now.set(j.jobId, j),
    putRaw: (jobId: string, item: unknown) => now.set(jobId, item),
    remove: (jobId: string) => now.delete(jobId),
  };
}

/** What the stream's publisher does with a change of the table. */
async function streamed(
  store: RepairStore,
  records: { old?: CatalogJob; new?: CatalogJob }[],
  at = NOW,
) {
  for (const group of groupChanges(records)) {
    await publishGroups(store, group.placement.country, group.placement.field, [group], at);
  }
}

/** A family keeps its shard count, whatever its size: the tests of the count say otherwise. */
const kept = (_jobs: number, shards: number) => shards;

const run = (m: ReturnType<typeof memory>, t: ReturnType<typeof table>, over = {}) =>
  repairSnapshots({ store: m.store, jobs: t.jobs, now: () => NOW, shardsFor: kept, ...over });

const lineIds = (file: ShardFile | undefined) => file?.lines.map((line) => line.jobId) ?? [];

describe('the pass over the table', () => {
  it('keeps each open job under every file group it is in', () => {
    const view = new TableView();
    view.add(job('1'));
    view.add(job('2', { countries: ['US'], remoteCountries: ['GB'] }));
    view.add(closed('3'));
    view.add(job('4', { countries: [] }));
    const { family: _family, ...noFamily } = job('5');
    view.add(noFamily);
    expect([...view.groups.keys()].sort()).toEqual(['gb/it', 'us/it']);
    expect([...(view.groups.get('us/it')?.keys() ?? [])].sort()).toEqual(['none', 'software']);
    expect(view.groups.get('us/it')?.get('software')?.get(id('2'))).toEqual({
      boardKey: 'greenhouse:acme',
      rev: 1,
      dupKey: job('2').dupKey,
    });
    expect(view.groups.get('gb/it')?.get('software')?.has(id('2'))).toBe(true);
    expect(view).toMatchObject({ scanned: 5, open: 4, published: 3, unreadable: 0 });
  });

  it('keeps only the countries and fields a run that starts part-way compares, and counts all', () => {
    const view = new TableView({}, new Set(), 'in/unclassified');
    view.add(job('1', { countries: ['GB'] }));
    view.add(job('2', { countries: ['IN'] }));
    view.add(job('3', { countries: ['US'], remoteCountries: ['GB'] }));
    view.add(job('4', { countries: ['IN'], field: 'unclassified' }));
    // `gb/it` and `in/it` sort before it.
    expect([...view.groups.keys()].sort()).toEqual(['in/unclassified', 'us/it']);
    expect(view).toMatchObject({ scanned: 4, open: 4, published: 4 });
  });

  it('counts an item that is no job and goes on', () => {
    const view = new TableView();
    view.add({ boardKey: 'greenhouse:acme', jobId: 'x', rev: 1.5, dupKey: 'd', field: 'it' });
    view.add({ boardKey: 'greenhouse:acme', jobId: 'y', rev: 1, field: 'it' });
    view.add({ ...job('1'), countries: 'US' });
    view.add(null);
    view.add(job('2'));
    expect(view).toMatchObject({ scanned: 5, unreadable: 4, published: 1 });
  });

  it('leaves a test board out, and has it only under the test country where a test reads it', () => {
    const test = job('1', { boardKey: `${TEST_BOARD_PREFIX}a`, countries: ['US', 'ZZ'] });
    const off = new TableView();
    off.add(test);
    expect(off.groups.size).toBe(0);
    const on = new TableView({ testBoards: true });
    on.add(test);
    expect([...on.groups.keys()]).toEqual(['zz/it']);
  });
});

describe('a family’s files against the pass', () => {
  const seen = (...jobs: CatalogJob[]) =>
    new Map<string, SeenJob>(
      jobs.map((j) => [j.jobId, { boardKey: j.boardKey, rev: j.rev, dupKey: j.dupKey }]),
    );
  const file = (...jobs: CatalogJob[]): ShardFile =>
    applyToFamily(
      undefined,
      new Map([['1-0', undefined]]),
      jobs.map((j) => ({ jobId: j.jobId, rev: j.rev, job: j, dupKeys: [j.dupKey] })),
      NOW,
    ).write[0]?.file as ShardFile;
  const entry = (seq: number, shards = 1) => ({
    seq,
    shards,
    files: { [`${shards}-0`]: { seq, jobs: 0 } },
    jobs: 0,
    updatedAt: '',
  });

  it('finds nothing when every job has a line as the pass saw the job', () => {
    const files = new Map([['1-0', file(job('1'), job('2', { rev: 5 }))]]);
    expect(familyCandidates(entry(1), files, seen(job('1'), job('2', { rev: 5 })), NOW)).toEqual({
      candidates: [],
      uncommitted: [],
    });
  });

  it('names a job whose line is above the pass: a change since, or an earlier life', () => {
    const files = new Map([['1-0', file(job('1', { rev: 5 }))]]);
    const { candidates } = familyCandidates(entry(1), files, seen(job('1', { rev: 3 })), NOW);
    expect(candidates.map((c) => c.lines)).toEqual([
      [{ shard: '1-0', rev: 5, dupKey: job('1').dupKey }],
    ]);
  });

  it('names a job without a line, one with an older line, and a line without a job', () => {
    const files = new Map([['1-0', file(job('2'), job('3'))]]);
    const { candidates } = familyCandidates(
      entry(1),
      files,
      seen(job('1'), job('2', { rev: 4 })),
      NOW,
    );
    expect(candidates).toEqual([
      { jobId: id('1'), boardKey: 'greenhouse:acme', lines: [] },
      {
        jobId: id('2'),
        boardKey: 'greenhouse:acme',
        lines: [{ shard: '1-0', rev: 1, dupKey: job('2').dupKey }],
      },
      {
        jobId: id('3'),
        boardKey: 'greenhouse:acme',
        lines: [{ shard: '1-0', rev: 1, dupKey: job('3').dupKey }],
      },
    ]);
  });

  it('takes a job with no file at all as one without a line', () => {
    const { candidates } = familyCandidates(
      undefined,
      new Map([['1-0', undefined]]),
      seen(job('1')),
      NOW,
    );
    expect(candidates.map((c) => c.jobId)).toEqual([id('1')]);
  });

  it('leaves a job that left the file at that rev or later, while the mark counts', () => {
    const gone = (rev: number, at: string): ShardFile => ({
      seq: 3,
      lines: [],
      gone: [{ gone: id('1'), rev, at }],
    });
    const at = (file: ShardFile, rev: number) =>
      familyCandidates(entry(3), new Map([['1-0', file]]), seen(job('1', { rev })), NOW).candidates
        .length;
    expect(at(gone(2, '2026-12-12T10:00:00.000Z'), 2)).toBe(0);
    expect(at(gone(2, '2026-12-12T10:00:00.000Z'), 3)).toBe(1);
    // Two days and more: the mark is no longer one.
    expect(at(gone(2, '2026-12-11T03:59:00.000Z'), 2)).toBe(1);
  });

  it('names a job whose line is in a shard its key no longer names', () => {
    const keys = ['a', 'b', 'c', 'd', 'e'];
    const other = keys.find((k) => shardOf(k, 2) !== shardOf('a', 2)) as string;
    const [from, to] = [shardName(2, shardOf('a', 2)), shardName(2, shardOf(other, 2))];
    const old: ShardFile = { ...file(job('1', { dupKey: 'a' })), seq: 1 };
    const files = new Map<string, ShardFile | undefined>([
      [from, old],
      [to, undefined],
    ]);
    const { candidates } = familyCandidates(
      { seq: 1, shards: 2, files: { [from]: { seq: 1, jobs: 1 } }, jobs: 1, updatedAt: '' },
      files,
      seen(job('1', { dupKey: other })),
      NOW,
    );
    expect(candidates).toEqual([
      {
        jobId: id('1'),
        boardKey: 'greenhouse:acme',
        lines: [{ shard: from, rev: 1, dupKey: 'a' }],
      },
    ]);
  });

  it('names the files that were written and never committed', () => {
    const files = new Map([['1-0', { ...file(job('1')), seq: 4 }]]);
    expect(familyCandidates(entry(3), files, seen(job('1')), NOW).uncommitted).toEqual(['1-0']);
    expect(familyCandidates(entry(4), files, seen(job('1')), NOW).uncommitted).toEqual([]);
    // No entry in the manifest at all: the file's first write was never committed.
    expect(familyCandidates(undefined, files, seen(job('1')), NOW).uncommitted).toEqual(['1-0']);
  });
});

describe('what a candidate becomes', () => {
  const candidate = (n: string, ...revs: number[]): Candidate => ({
    jobId: id(n),
    boardKey: 'greenhouse:acme',
    lines: revs.map((rev) => ({ shard: '1-0', rev, dupKey: job(n).dupKey })),
  });
  const of = (candidates: Candidate[], ...fresh: CatalogJob[]) =>
    repairChanges(US, 1, candidates, new Map(fresh.map((j) => [j.jobId, j])), NOW);

  it('adds a job that has no line, and a job whose line is older', () => {
    const fresh = [job('1'), job('2', { rev: 3, changedAt: RECENT })];
    expect(of([candidate('1'), candidate('2', 1)], ...fresh)).toEqual({
      changes: [
        { jobId: id('1'), rev: 1, job: fresh[0], dupKeys: [job('1').dupKey] },
        { jobId: id('2'), rev: 3, job: fresh[1], dupKeys: [job('2').dupKey] },
      ],
      differences: [
        { jobId: id('1'), kind: 'missing', real: true },
        // Changed half an hour ago: the stream may still bring it.
        { jobId: id('2'), kind: 'behind', real: false },
      ],
    });
  });

  it('counts a change exactly an hour old as one still on its way', () => {
    const at = (changedAt: string) =>
      of([candidate('1')], job('1', { changedAt })).differences[0]?.real;
    expect(at('2026-12-13T03:00:00.000Z')).toBe(false);
    expect(at('2026-12-13T02:59:59.000Z')).toBe(true);
    expect(at('not a time')).toBe(true);
  });

  it('does nothing for a job the stream has brought since the files were read', () => {
    expect(of([candidate('1', 4)], job('1', { rev: 4 }))).toEqual({ changes: [], differences: [] });
  });

  it('does nothing for a job the pass saw that is closed by now and has no line', () => {
    expect(of([candidate('1')], closed('1'))).toEqual({ changes: [], differences: [] });
    expect(of([candidate('1')])).toEqual({ changes: [], differences: [] });
  });

  it('takes out the line of a job that is closed or in other files now, with its rev', () => {
    const moved = job('2', { rev: 5, family: 'data', changedAt: RECENT });
    expect(of([candidate('1', 1), candidate('2', 4)], closed('1'), moved)).toEqual({
      changes: [
        { jobId: id('1'), rev: 2, dupKeys: [job('1').dupKey] },
        { jobId: id('2'), rev: 5, dupKeys: [job('2').dupKey] },
      ],
      differences: [
        { jobId: id('1'), kind: 'left', real: true },
        { jobId: id('2'), kind: 'left', real: false },
      ],
    });
  });

  it('takes out the line of a job that is gone, as it is', () => {
    expect(of([candidate('1', 6)])).toEqual({
      changes: [{ jobId: id('1'), rev: 6, dupKeys: [job('1').dupKey], asIs: { revs: [6] } }],
      differences: [{ jobId: id('1'), kind: 'left', real: true }],
    });
  });

  it('replaces a line of an earlier life of the item, as it is', () => {
    // The posting was listed again from rev 1 after its closed item expired.
    const again = job('1', { rev: 1, changedAt: RECENT });
    expect(of([candidate('1', 6)], again)).toEqual({
      changes: [
        { jobId: id('1'), rev: 1, job: again, dupKeys: [again.dupKey], asIs: { revs: [6] } },
      ],
      differences: [{ jobId: id('1'), kind: 'other_life', real: true }],
    });
    // And one that is closed in its new life: the line goes, with no mark.
    const shut = closed('1', { rev: 2 });
    expect(of([candidate('1', 6)], shut).changes).toEqual([
      { jobId: id('1'), rev: 6, dupKeys: [job('1').dupKey], asIs: { revs: [6] } },
    ]);
  });

  it('moves a line to the shard the job’s key names now', () => {
    const other = ['b', 'c', 'd', 'e'].find((k) => shardOf(k, 2) !== shardOf('a', 2)) as string;
    const from = shardName(2, shardOf('a', 2));
    const fresh = job('1', { dupKey: other });
    const moved = repairChanges(
      US,
      2,
      [
        {
          jobId: id('1'),
          boardKey: 'greenhouse:acme',
          lines: [{ shard: from, rev: 1, dupKey: 'a' }],
        },
      ],
      new Map([[fresh.jobId, fresh]]),
      NOW,
    );
    expect(moved.changes).toEqual([{ jobId: id('1'), rev: 1, job: fresh, dupKeys: [other, 'a'] }]);
    expect(moved.differences).toEqual([{ jobId: id('1'), kind: 'misplaced', real: true }]);
  });

  it('names the shard of a line that is where its own key does not put it', () => {
    const wrong = shardName(2, 1 - shardOf('a', 2));
    const right = shardName(2, shardOf('a', 2));
    const fresh = job('1', { dupKey: 'a' });
    const lines = [{ shard: wrong, rev: 1, dupKey: 'a' }];
    const candidates = [{ jobId: id('1'), boardKey: 'greenhouse:acme', lines }];
    // The job belongs in the other shard: it is put there, and taken out of this one.
    expect(repairChanges(US, 2, candidates, new Map([[fresh.jobId, fresh]]), NOW)).toEqual({
      changes: [{ jobId: id('1'), rev: 1, job: fresh, dupKeys: ['a'], lineIn: [wrong] }],
      differences: [{ jobId: id('1'), kind: 'misplaced', real: true }],
    });
    // The job is closed: its line goes from where it is.
    const shut = closed('1', { dupKey: 'a' });
    expect(repairChanges(US, 2, candidates, new Map([[shut.jobId, shut]]), NOW).changes).toEqual([
      { jobId: id('1'), rev: 2, dupKeys: ['a'], lineIn: [wrong] },
    ]);
    // A line where its key puts it needs no such name.
    const placed = [{ ...candidates[0], lines: [{ shard: right, rev: 1, dupKey: 'a' }] }];
    expect(
      repairChanges(US, 2, placed as Candidate[], new Map([[shut.jobId, shut]]), NOW).changes,
    ).toEqual([{ jobId: id('1'), rev: 2, dupKeys: ['a'] }]);
  });

  it('leaves a test board’s job out unless the stack publishes them', () => {
    const test = job('1', { boardKey: `${TEST_BOARD_PREFIX}a`, countries: ['ZZ'] });
    const zz = { ...US, country: 'zz' };
    const candidates = [{ jobId: test.jobId, boardKey: test.boardKey, lines: [] }];
    const fresh = new Map([[test.jobId, test]]);
    expect(repairChanges(zz, 1, candidates, fresh, NOW).changes).toEqual([]);
    expect(repairChanges(zz, 1, candidates, fresh, NOW, { testBoards: true }).changes).toHaveLength(
      1,
    );
  });
});

describe('a change applied as it is', () => {
  const first = (...jobs: CatalogJob[]) =>
    applyToFamily(
      undefined,
      new Map([['1-0', undefined]]),
      jobs.map((j) => ({ jobId: j.jobId, rev: j.rev, job: j, dupKeys: [j.dupKey] })),
      NOW,
    );
  const next = (from: ReturnType<typeof first>, changes: FamilyChange[]) =>
    applyToFamily(from.family, new Map([['1-0', from.write[0]?.file]]), changes, NOW);

  it('replaces a line with a job of a lower rev, and the line keeps its number', () => {
    const before = first(job('1', { rev: 6 }));
    const again = job('1', { rev: 1, title: 'Listed again' });
    const change = { jobId: again.jobId, rev: 1, job: again, dupKeys: [again.dupKey] };
    // By the stream's rule it is an older record, and nothing.
    expect(next(before, [change]).write).toEqual([]);
    const after = next(before, [{ ...change, asIs: { revs: [6] } }]);
    expect(after.write[0]?.file.lines).toMatchObject([{ rev: 1, title: 'Listed again', seq: 1 }]);
    expect(after.family.seq).toBe(2);
  });

  it('leaves a job of a lower rev out while a mark stands, as the stream’s rule has it', () => {
    const before = first(job('1', { rev: 6 }));
    const left = next(before, [{ jobId: id('1'), rev: 7, dupKeys: [job('1').dupKey] }]);
    expect(left.write[0]?.file.gone).toMatchObject([{ gone: id('1'), rev: 7 }]);
    const again = job('1', { rev: 1 });
    const back = applyToFamily(
      left.family,
      new Map([['1-0', left.write[0]?.file]]),
      [{ jobId: again.jobId, rev: 1, job: again, dupKeys: [again.dupKey] }],
      NOW,
    );
    // By the stream's rule the mark keeps it out for two days.
    expect(back.write).toEqual([]);
  });

  it('touches only the line that was judged: one written since is left', () => {
    // The repair judged a line at rev 6; the stream has replaced it with rev 2 of a new life.
    const before = first(job('1', { rev: 2, title: 'Listed again' }));
    const stale = job('1', { rev: 1 });
    expect(
      next(before, [
        { jobId: id('1'), rev: 1, job: stale, dupKeys: [stale.dupKey], asIs: { revs: [6] } },
      ]).write,
    ).toEqual([]);
    expect(
      next(before, [{ jobId: id('1'), rev: 6, dupKeys: [stale.dupKey], asIs: { revs: [6] } }])
        .write,
    ).toEqual([]);
  });

  it('takes a line out of a shard that only its name reaches', () => {
    const wrong = shardName(2, 1 - shardOf('a', 2));
    const right = shardName(2, shardOf('a', 2));
    const family = {
      seq: 5,
      shards: 2,
      files: { [wrong]: { seq: 5, jobs: 1 } },
      jobs: 1,
      updatedAt: '',
    };
    const line = first(job('1', { dupKey: 'a' })).write[0]?.file
      .lines[0] as ShardFile['lines'][number];
    const files = new Map<string, ShardFile | undefined>([
      [wrong, { seq: 5, lines: [{ ...line, seq: 5 }], gone: [] }],
      [right, undefined],
    ]);
    const change = { jobId: id('1'), rev: 1, job: job('1', { dupKey: 'a' }), dupKeys: ['a'] };
    // Without the name the wrong shard is not even read.
    expect(shardsTouched(family, [change])).toEqual([right]);
    expect(shardsTouched(family, [{ ...change, lineIn: [wrong, '3-0'] }])).toEqual(
      [right, wrong].sort(),
    );
    const moved = applyToFamily(family, files, [{ ...change, lineIn: [wrong] }], NOW);
    const written = new Map(moved.write.map(({ name, file }) => [name, file]));
    expect(written.get(wrong)).toMatchObject({ lines: [], gone: [{ gone: id('1'), rev: 1 }] });
    expect(written.get(right)).toMatchObject({ lines: [{ jobId: id('1'), seq: 6 }] });
    expect(moved.family).toMatchObject({ seq: 6, jobs: 1 });
  });

  it('takes a line out whatever its rev and leaves no mark', () => {
    const before = first(job('1', { rev: 6 }), job('2'));
    const after = next(before, [
      { jobId: id('1'), rev: 0, dupKeys: [job('1').dupKey], asIs: { revs: [6] } },
    ]);
    expect(after.write[0]?.file).toMatchObject({ lines: [{ jobId: id('2') }], gone: [] });
    // The posting listed again comes in by the stream's own rule.
    const again = job('1', { rev: 1 });
    const back = applyToFamily(
      after.family,
      new Map([['1-0', after.write[0]?.file]]),
      [{ jobId: again.jobId, rev: 1, job: again, dupKeys: [again.dupKey] }],
      NOW,
    );
    expect(lineIds(back.write[0]?.file)).toEqual([id('1'), id('2')]);
  });

  it('writes nothing for a line that is not there', () => {
    const before = first(job('2'));
    expect(
      next(before, [{ jobId: id('1'), rev: 3, dupKeys: [job('1').dupKey], asIs: { revs: [3] } }])
        .write,
    ).toEqual([]);
  });
});

describe('a run of the repair', () => {
  it('changes nothing when the files are what the table says', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }]);
    const writes = m.writes();
    const report = await run(m, table(job('1'), job('2'), closed('3')));
    expect(m.writes()).toBe(writes);
    expect(report).toMatchObject({
      scanned: 3,
      open: 2,
      published: 2,
      manifests: 1,
      families: 1,
      files: 1,
      reads: 0,
      real: 0,
      written: 0,
      failed: [],
    });
    expect(report.partial).toBeUndefined();
  });

  it('puts in a job the stream never brought, as a job new to every reader', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const marker = m.manifest()?.families.software?.seq as number;
    const report = await run(m, table(job('1'), job('2'), job('3', { changedAt: RECENT })));
    expect(lineIds(m.shard())).toEqual([id('1'), id('2'), id('3')]);
    expect(report).toMatchObject({
      reads: 2,
      real: 1,
      written: 1,
      examples: [`missing ${id('2')}`],
    });
    expect(report.mended).toMatchObject({ missing: 2 });
    const family = m.manifest()?.families.software;
    const { fresh } = readLines(
      m.shard() as ShardFile,
      family?.files['1-0']?.seq as number,
      marker,
    );
    expect(fresh.map((line) => line.jobId)).toEqual([id('2'), id('3')]);
    expect(family).toMatchObject({ seq: marker + 1, jobs: 3 });
  });

  it('builds a country and field that has no file yet', async () => {
    const m = memory();
    const report = await run(m, table(job('1'), job('2', { countries: ['GB'], family: 'data' })));
    expect(lineIds(m.shard())).toEqual([id('1')]);
    expect(lineIds(m.shard('1-0', { country: 'gb', field: 'it', family: 'data' }))).toEqual([
      id('2'),
    ]);
    expect(report).toMatchObject({ manifests: 2, families: 2, files: 0, real: 2, written: 2 });
  });

  it('brings a line up to the table’s job', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const report = await run(m, table(job('1', { rev: 4, title: 'Staff Engineer' })));
    expect(m.shard()?.lines).toMatchObject([{ rev: 4, title: 'Staff Engineer', seq: 1 }]);
    expect(report.mended).toMatchObject({ behind: 1 });
  });

  it('takes out the line of a job that closed, and of one that is gone', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    const report = await run(m, table(job('1'), closed('2')));
    expect(lineIds(m.shard())).toEqual([id('1')]);
    // The closed job leaves a mark, as the stream's own record would; the gone one none.
    expect(m.shard()?.gone).toMatchObject([{ gone: id('2'), rev: 2 }]);
    expect(report.mended).toMatchObject({ left: 2 });
    expect(report.real).toBe(2);
    expect(m.manifest()?.families.software?.jobs).toBe(1);

    // The posting that was gone is listed again: the stream brings it from rev 1.
    await streamed(m.store, [{ new: job('3') }]);
    expect(lineIds(m.shard())).toEqual([id('1'), id('3')]);
  });

  it('empties the files of a country and field whose jobs are all gone from the table', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1', { countries: ['GB'] }) }, { new: job('2') }]);
    const gb = { ...US, country: 'gb' };
    const report = await run(m, table(job('2')));
    expect(lineIds(m.shard('1-0', gb))).toEqual([]);
    expect(m.manifest('gb')?.families.software?.jobs).toBe(0);
    expect(report).toMatchObject({ manifests: 2, real: 1 });
  });

  it('replaces a line of an earlier life with the posting as it is listed now', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1', { rev: 6 }) }]);
    const report = await run(m, table(job('1', { rev: 1, title: 'Listed again' })));
    expect(m.shard()?.lines).toMatchObject([{ rev: 1, title: 'Listed again', seq: 1 }]);
    expect(report.mended).toMatchObject({ other_life: 1 });
    expect(report.real).toBe(1);
  });

  it('acts on the table as it is now, not as the pass saw it', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('4') }]);
    const t = table(job('1'), closed('2'), job('3', { rev: 2 }), job('4'));
    // The pass saw 2 open and 3 at rev 1, and did not see 4 (it came during the pass).
    t.passSaw(job('1'), job('2'), job('3'));
    const report = await run(m, t);
    expect(lineIds(m.shard())).toEqual([id('1'), id('3'), id('4')]);
    expect(m.shard()?.lines.find((line) => line.jobId === id('3'))?.rev).toBe(2);
    expect(report).toMatchObject({ reads: 3, written: 1 });
    expect(report.mended).toMatchObject({ missing: 1, left: 0 });
  });

  it('leaves a job the stream has brought since the files were read', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const t = table(job('1'), job('2'));
    // The publisher writes job 2 just before the repair's own write: the repair starts again
    // from the manifest and finds nothing left to do.
    m.interrupt(() => streamed(m.store, [{ new: job('2') }]));
    const report = await run(m, t);
    expect(lineIds(m.shard())).toEqual([id('1'), id('2')]);
    expect(report).toMatchObject({ retries: 1, written: 0 });
    expect(m.shard()?.lines.map((line) => line.seq)).toEqual([1, 2]);
  });

  it('gives way to a newer change the stream writes between its read and its write', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    // The publisher missed rev 2 and 3. While the repair is about to write rev 3, rev 4
    // comes by the stream.
    const three = job('1', { rev: 3, title: 'Third' });
    const four = job('1', { rev: 4, title: 'Fourth' });
    const t = table(three);
    m.interrupt(async () => {
      t.put(four);
      await streamed(m.store, [{ old: three, new: four }]);
    });
    const report = await run(m, t);
    expect(m.shard()?.lines).toMatchObject([{ jobId: id('1'), rev: 4, title: 'Fourth' }]);
    expect(report).toMatchObject({ retries: 1, written: 0 });
  });

  it('leaves a job out that the stream closes between its read and its write', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const three = job('1', { rev: 3, title: 'Third' });
    const shut = closed('1', { rev: 4 });
    const t = table(three);
    m.interrupt(async () => {
      t.put(shut);
      await streamed(m.store, [{ old: three, new: shut }]);
    });
    await run(m, t);
    expect(m.shard()).toMatchObject({ lines: [], gone: [{ gone: id('1'), rev: 4 }] });
    expect(m.manifest()?.families.software).toMatchObject({ jobs: 0 });
  });

  it('reads a job of an earlier life again after its write: listed again meanwhile', async () => {
    const m = memory();
    // A line of a life whose item its time to live deleted.
    await streamed(m.store, [{ new: job('1', { rev: 6 }) }]);
    const t = table();
    const again = job('1', { rev: 1, title: 'Listed again' });
    // Between the repair's read and its write the posting is listed again; the stream
    // leaves the old line, whose rev is higher.
    m.interrupt(async () => {
      t.put(again);
      await streamed(m.store, [{ new: again }]);
      expect(m.shard()?.lines).toMatchObject([{ rev: 6 }]);
    });
    const report = await run(m, t);
    expect(m.shard()?.lines).toMatchObject([{ jobId: id('1'), rev: 1, title: 'Listed again' }]);
    expect(report.reads).toBe(2);
  });

  it('reads a job of an earlier life again after its write: closed meanwhile', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1', { rev: 6 }) }]);
    // Listed again at rev 1, which the stream left out against the old line.
    const again = job('1', { rev: 1, title: 'Listed again' });
    const shut = closed('1', { rev: 2 });
    const t = table(again);
    m.interrupt(async () => {
      t.put(shut);
      await streamed(m.store, [{ old: again, new: shut }]);
      expect(m.shard()?.lines).toMatchObject([{ rev: 6 }]);
    });
    await run(m, t);
    // Not left published as open until the next run.
    expect(m.shard()).toMatchObject({ lines: [], gone: [{ gone: id('1'), rev: 2 }] });
    // Nothing changed meanwhile: the second read finds the same, and nothing more is written.
    const calm = memory();
    await streamed(calm.store, [{ new: job('1', { rev: 6 }) }]);
    const report = await run(calm, table(again));
    expect(calm.shard()?.lines).toMatchObject([{ rev: 1 }]);
    expect(report).toMatchObject({ reads: 2, written: 1 });
  });

  it('takes no more than half of a family’s lines out unasked', async () => {
    const all = Array.from({ length: 60 }, (_, i) => job(String(i + 1)));
    const published = async () => {
      const m = memory();
      await streamed(
        m.store,
        all.map((j) => ({ new: j })),
      );
      return m;
    };
    // A table that is not the one the files were built from: every job reads as gone.
    const m = await published();
    const before = m.writes();
    const report = await run(m, table());
    expect(report.failed).toEqual([
      'us/it: 60 of the 60 lines of software would be taken out: more than a run removes unasked',
    ]);
    expect(m.writes()).toBe(before);
    expect(m.shard()?.lines).toHaveLength(60);
    // A person looked, and it is right: a run by hand does it.
    const asked = await run(m, table(), { massRemovals: true });
    expect(asked.failed).toEqual([]);
    expect(m.shard()?.lines).toHaveLength(0);
    // Jobs whose closing is still on its way through the stream are not counted: the
    // table changed minutes ago, and the publisher is not behind.
    const fresh = await published();
    const justNow = new Date(NOW.getTime() - 60_000).toISOString();
    const moving = await run(
      fresh,
      table(...all.map((j) => closed(j.jobId.split(':').at(-1) as string, { changedAt: justNow }))),
    );
    expect(moving.failed).toEqual([]);
    expect(fresh.shard()?.lines).toHaveLength(0);
    // A family cut short by the limit on reads is judged by the lines that were read.
    const cut = await published();
    const short = await run(cut, table(), { maxReads: 55 });
    expect(short.failed).toEqual([
      'us/it: 55 of the 55 lines of software would be taken out: more than a run removes unasked',
    ]);
    expect(cut.shard()?.lines).toHaveLength(60);
    // Under half is the repair's ordinary work.
    const some = await published();
    const part = await run(some, table(...all.slice(0, 35)));
    expect(part.failed).toEqual([]);
    expect(some.shard()?.lines).toHaveLength(35);
    expect(part.mended.left).toBe(25);
  });

  it('commits a file that was written and never committed', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    // A publisher wrote job 2 into the file and stopped before the manifest.
    const half = applyToFamily(
      m.manifest()?.families.software,
      new Map([['1-0', m.shard()]]),
      [{ jobId: id('2'), rev: 1, job: job('2'), dupKeys: [job('2').dupKey] }],
      NOW,
    );
    m.set(shardKey(US, '1-0'), shardText(half.write[0]?.file as ShardFile));
    expect(m.manifest()?.families.software).toMatchObject({ seq: 1, jobs: 1 });

    const report = await run(m, table(job('1'), job('2')));
    expect(report).toMatchObject({ reads: 0, real: 0, written: 0 });
    expect(m.manifest()?.families.software).toMatchObject({
      seq: 2,
      jobs: 2,
      files: { '1-0': { seq: 2, jobs: 2 } },
    });
    const { fresh } = readLines(m.shard() as ShardFile, 2, 1);
    expect(fresh.map((line) => line.jobId)).toEqual([id('2')]);
  });

  it('writes a removed file again, empty, when no job is left for it', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    const report = await run(m, table(closed('1')));
    expect(report.rebuilt).toEqual([shardKey(US, '1-0')]);
    expect(m.shard()).toEqual({ seq: 2, lines: [], gone: [] });
    expect(m.manifest()?.families.software).toMatchObject({
      seq: 2,
      jobs: 0,
      files: { '1-0': { seq: 2, jobs: 0 } },
    });
  });

  it('removes a file that cannot be read and builds it again above every number given', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    await streamed(m.store, [{ new: job('2') }]);
    expect(m.manifest()?.families.software?.seq).toBe(2);
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    const report = await run(m, table(job('1'), job('2')));
    expect(m.removed).toEqual([shardKey(US, '1-0')]);
    expect(report.rebuilt).toEqual([shardKey(US, '1-0')]);
    // Its jobs were not missed by the publisher: counted apart, and no difference.
    expect(report).toMatchObject({ rebuiltJobs: 2, real: 0, examples: [] });
    expect(report.mended.missing).toBe(0);
    expect(m.shard()).toMatchObject({
      seq: 3,
      lines: [
        { jobId: id('1'), seq: 3 },
        { jobId: id('2'), seq: 3 },
      ],
    });
    expect(m.manifest()?.families.software).toMatchObject({ seq: 3, jobs: 2 });
  });

  it('builds a file again when the store itself cannot open it', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const get = m.store.get;
    let broken = true;
    m.store.get = async (key) => {
      if (broken && key === shardKey(US, '1-0')) {
        // As the store throws it: by its name, with the version of the object it read.
        throw Object.assign(new Error('Not a snapshot file: it is not gzip'), {
          name: 'SnapshotDamagedError',
          version: m.objects.get(key)?.version,
        });
      }
      return get(key);
    };
    const removeIf = m.store.removeIf;
    m.store.removeIf = async (key, version) => {
      broken = false;
      return removeIf(key, version);
    };
    const report = await run(m, table(job('1')));
    expect(report.rebuilt).toEqual([shardKey(US, '1-0')]);
    expect(lineIds(m.shard())).toEqual([id('1')]);
    // A damaged file whose version is not known is not removed: the run says it failed there.
    const blind = memory();
    await streamed(blind.store, [{ new: job('1') }]);
    blind.store.get = async (key) => {
      if (key === shardKey(US, '1-0')) throw new SnapshotDamagedError('Not a snapshot file');
      return blind.objects.get(key);
    };
    const failed = await run(blind, table(job('1')));
    expect(failed.failed).toEqual(['us/it: Not a snapshot file']);
    expect(blind.removed).toEqual([]);
  });

  it('moves a line that is in the wrong shard, and keeps the file’s other lines', async () => {
    const m = memory();
    const keys = ['a', 'b', 'c', 'd', 'e'];
    const other = keys.find((k) => shardOf(k, 2) !== shardOf('a', 2)) as string;
    const [from, to] = [shardName(2, shardOf('a', 2)), shardName(2, shardOf(other, 2))];
    // A family of two shards whose one file holds a job of the other's.
    const wrong: ShardFile = {
      seq: 5,
      lines: [
        {
          ...(applyToFamily(
            undefined,
            new Map([['1-0', undefined]]),
            [{ jobId: id('1'), rev: 1, job: job('1', { dupKey: 'a' }), dupKeys: ['a'] }],
            NOW,
          ).write[0]?.file.lines[0] as ShardFile['lines'][number]),
          seq: 5,
        },
      ],
      gone: [],
    };
    m.set(shardKey(US, to), shardText(wrong));
    m.set(
      manifestKey('us', 'it'),
      JSON.stringify({
        v: 1,
        country: 'us',
        field: 'it',
        updatedAt: OLD,
        families: {
          software: {
            seq: 5,
            shards: 2,
            files: { [to]: { seq: 5, jobs: 1 } },
            jobs: 1,
            updatedAt: OLD,
          },
        },
      }),
    );
    const report = await run(m, table(job('1', { dupKey: 'a' })));
    expect(report.rebuilt).toEqual([]);
    expect(m.removed).toEqual([]);
    expect(report.mended).toMatchObject({ misplaced: 1 });
    expect(m.shard(to)).toMatchObject({ seq: 6, lines: [], gone: [{ gone: id('1'), rev: 1 }] });
    expect(m.shard(from)).toMatchObject({ seq: 6, lines: [{ jobId: id('1'), seq: 6 }] });
    expect(m.manifest()?.families.software).toMatchObject({
      seq: 6,
      shards: 2,
      jobs: 1,
      files: { [to]: { seq: 6, jobs: 0 }, [from]: { seq: 6, jobs: 1 } },
    });
  });

  it('leaves a file that cannot be read where it is when its jobs cannot be read either', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    const t = table(job('1'));
    t.jobs.getJobs = async () => {
      throw new Error('Catalog jobs not read after retries');
    };
    const report = await run(m, t);
    expect(report.failed).toEqual(['us/it: Catalog jobs not read after retries']);
    expect(m.removed).toEqual([]);
    expect(report.rebuilt).toEqual([]);
  });

  it('writes again a file the manifest lists that an earlier run removed and could not write', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    const put = m.store.put;
    m.store.put = async (key, text, version) => {
      if (key.startsWith('catalog/archive/')) return put(key, text, version);
      throw new Error('S3 is not answering');
    };
    const first = await run(m, table(job('1')));
    expect(first.failed).toEqual(['us/it: S3 is not answering']);
    expect(m.objects.has(shardKey(US, '1-0'))).toBe(false);
    // Said as it is: removed and not built again.
    expect(first).toMatchObject({ rebuilt: [], rebuiltJobs: 0, unbuilt: [shardKey(US, '1-0')] });
    // The next run finds the manifest naming a file that is not there, and writes it. Its
    // jobs were not missed by the publisher either.
    m.store.put = put;
    const second = await run(m, table(job('1')));
    expect(second).toMatchObject({
      failed: [],
      rebuilt: [shardKey(US, '1-0')],
      rebuiltJobs: 1,
      unbuilt: [],
      real: 0,
      written: 1,
    });
    expect(second.mended.missing).toBe(0);
    expect(lineIds(m.shard())).toEqual([id('1')]);
    // Also when no job is left for it.
    const empty = memory();
    await streamed(empty.store, [{ new: job('1') }]);
    empty.objects.delete(shardKey(US, '1-0'));
    await run(empty, table(closed('1')));
    expect(empty.shard()).toEqual({ seq: 2, lines: [], gone: [] });
  });

  it('starts where an earlier run stopped, and says where it stops', async () => {
    const m = memory();
    const t = table(
      job('1', { countries: ['GB'] }),
      job('2', { countries: ['IN'] }),
      job('3', { countries: ['US'] }),
    );
    const first = await run(m, t, { maxReads: 1 });
    expect(first).toMatchObject({
      partial: 'reads',
      stoppedAt: 'in/it',
      stoppedFamily: 'software',
      manifests: 2,
    });
    expect(m.objects.has(manifestKey('gb', 'it'))).toBe(true);
    expect(m.objects.has(manifestKey('in', 'it'))).toBe(false);
    // From there to the end: in and us. What sorts before is not compared again.
    const second = await run(m, t, { from: 'in/it' });
    expect(second.partial).toBeUndefined();
    expect(second).toMatchObject({ manifests: 2, reads: 2 });
    expect(m.objects.has(manifestKey('us', 'it'))).toBe(true);
    // A place between two: from the next. One after every country and field: nothing.
    expect((await run(m, t, { from: 'in/zz' })).manifests).toBe(1);
    expect((await run(m, t, { from: 'zz/none' })).manifests).toBe(0);
  });

  it('says the family the read limit cut short, not the next one the loop came to', async () => {
    const m = memory();
    // Two jobs of `analytics`, in step already in their file, and one of `data`.
    const a = [job('1', { family: 'analytics' }), job('2', { family: 'analytics' })];
    await streamed(
      m.store,
      a.map((j) => ({ new: j })),
    );
    // The pass saw both of `analytics` changed (rev 2), but a read now finds them as their
    // lines are (rev 1): candidates that make no change.
    const t = table(...a, job('3', { family: 'data' }));
    const seen = [...a.map((j) => ({ ...j, rev: 2 })), job('3', { family: 'data' })];
    t.passSaw(...seen);
    const cut = await run(m, t, { maxReads: 0 });
    expect(cut).toMatchObject({ partial: 'reads', stoppedAt: 'us/it', stoppedFamily: 'analytics' });
    // One read left: `analytics` is cut short after one, makes no change, and the run
    // stops there, not at `data`.
    t.passSaw(...seen);
    const one = await run(m, t, { maxReads: 1 });
    expect(one).toMatchObject({ partial: 'reads', stoppedFamily: 'analytics', reads: 1 });
  });

  it('goes on at the family where an earlier run stopped, not at the country’s first', async () => {
    const m = memory();
    const inFamily = (n: string, family: string) => job(n, { family });
    const t = table(inFamily('1', 'analytics'), inFamily('2', 'data'), inFamily('3', 'software'));
    // One read: the first family's job. The second family is where it stops.
    const first = await run(m, t, { maxReads: 1 });
    expect(first).toMatchObject({
      partial: 'reads',
      stoppedAt: 'us/it',
      stoppedFamily: 'data',
      families: 1,
    });
    expect(Object.keys(m.manifest()?.families ?? {})).toEqual(['analytics']);
    // From that family on: the first is not compared again, though it differs by now.
    t.put(inFamily('4', 'analytics'));
    const second = await run(m, t, { from: 'us/it', fromFamily: 'data' });
    expect(second).toMatchObject({ families: 2, reads: 2 });
    expect(second.partial).toBeUndefined();
    expect(second.stoppedFamily).toBeUndefined();
    expect(Object.keys(m.manifest()?.families ?? {}).sort()).toEqual([
      'analytics',
      'data',
      'software',
    ]);
    expect(m.manifest()?.families.analytics?.jobs).toBe(1);
    // The family named counts only in the country and field named: another is whole.
    t.put(inFamily('5', 'analytics'));
    t.put(job('6', { countries: ['ZA'], family: 'analytics' }));
    const other = await run(m, t, { from: 'us/unclassified', fromFamily: 'data' });
    expect(other).toMatchObject({ manifests: 1, families: 1 });
    expect(m.manifest('za')?.families.analytics?.jobs).toBe(1);
    // A run from the country and field alone compares all of it (and za/it after it).
    const whole = await run(m, t, { from: 'us/it' });
    expect(whole.families).toBe(4);
    expect(m.manifest()?.families.analytics?.jobs).toBe(3);
  });

  it('looks at the shard count of every family of a country and field gone on at part-way', async () => {
    const small = (jobs: number) => (jobs >= 3 ? 2 : 1);
    const m = memory();
    const inFamily = (n: string, family: string) => job(n, { family });
    const jobs = ['1', '2', '3'].flatMap((n) => [
      inFamily(`a${n}`, 'analytics'),
      inFamily(`s${n}`, 'software'),
    ]);
    await streamed(
      m.store,
      jobs.map((j) => ({ new: j })),
    );
    const part = await run(m, table(...jobs), {
      shardsFor: small,
      from: 'us/it',
      fromFamily: 'software',
    });
    // The run before compared `analytics` and stopped before this step: it is done here.
    expect(part.resharded).toEqual(['us/it/analytics: 1 to 2', 'us/it/software: 1 to 2']);
    expect(part.families).toBe(1);
  });

  it('does not archive again in a later leg of a run', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const soon = closed('2', {
      closedAt: '2026-12-01T10:00:00.000Z',
      ttl: Date.parse('2026-12-15T10:00:00.000Z') / 1000,
    });
    const t = table(job('1'), soon);
    let asked = 0;
    const later = await run(m, t, {
      from: 'us/it',
      continued: true,
      // After the pass's two pages only the family asks: no day of the archive does.
      outOfTime: () => {
        asked += 1;
        return false;
      },
    });
    expect(later).toMatchObject({ archived: 0, archiveLate: 0, archiveLeft: 0, manifests: 1 });
    expect(later.archivedThrough).toBeUndefined();
    expect([...m.objects.keys()].filter((key) => key.startsWith('catalog/archive/'))).toEqual([]);
    expect(asked).toBeLessThan(ARCHIVE_DAYS);
    // The first leg, or a run by hand from a place, does.
    const first = await run(m, t, { from: 'us/it' });
    expect(first).toMatchObject({ archived: 1, archivedThrough: '2026-12-24' });
  });

  it('leaves a file another run built again since it was read as damaged', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }]);
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    const t = table(job('1'), job('2'));
    // Before this run's removal another run builds the file again, and the stream adds a job.
    m.interruptRemove(async () => {
      const other = await run(m, t);
      expect(other).toMatchObject({ rebuilt: [shardKey(US, '1-0')], rebuiltJobs: 2 });
      await streamed(m.store, [{ new: job('3') }]);
    });
    const report = await run(m, t);
    expect(m.removed).toEqual([shardKey(US, '1-0')]);
    expect(lineIds(m.shard()).sort()).toEqual([id('1'), id('2'), id('3')]);
    // Nothing of that file is this run's doing, and nothing of it is counted.
    expect(report).toMatchObject({ rebuilt: [], rebuiltJobs: 0, unbuilt: [], real: 0, failed: [] });
    expect(report.mended.missing).toBe(0);
    expect(m.manifest()?.families.software).toMatchObject({ jobs: 3 });
  });

  it('writes a file again whose removal was refused because it is not there', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    // The removal went through and its answer was lost: asked again, it is refused.
    m.interruptRemove(async () => {
      m.objects.delete(shardKey(US, '1-0'));
    });
    const report = await run(m, table(job('1')));
    expect(report).toMatchObject({
      rebuilt: [shardKey(US, '1-0')],
      rebuiltJobs: 1,
      unbuilt: [],
      failed: [],
    });
    expect(lineIds(m.shard())).toEqual([id('1')]);
  });

  it('does not remove a file with the run’s time nearly up', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    let asked = 0;
    // Asked after the pass's two pages, before each of the archive's days, before the
    // family, and before the removal.
    const report = await run(m, table(job('1')), {
      outOfTime: () => ++asked > 3 + ARCHIVE_DAYS,
    });
    expect(report).toMatchObject({ partial: 'time', stoppedAt: 'us/it', rebuilt: [], unbuilt: [] });
    expect(m.removed).toEqual([]);
  });

  it('reads every job of a file it builds again, past the limit on reads', async () => {
    const m = memory();
    const all = ['1', '2', '3', '4', '5'].map((n) => job(n));
    await streamed(
      m.store,
      all.map((j) => ({ new: j })),
    );
    m.set(shardKey(US, '1-0'), 'not a snapshot file\n');
    const report = await run(m, table(...all), { maxReads: 2 });
    expect(lineIds(m.shard()).sort()).toEqual(all.map((j) => j.jobId).sort());
    expect(m.manifest()?.families.software).toMatchObject({ jobs: 5 });
    expect(report).toMatchObject({ reads: 5, rebuiltJobs: 5 });
    expect(report.partial).toBeUndefined();
  });

  it('archives the closed jobs that expire in the next eleven days, every run anew', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const expires = (iso: string) => ({
      closedAt: new Date(Date.parse(iso) - 14 * 86_400_000).toISOString(),
      ttl: Date.parse(iso) / 1000,
    });
    const soon = closed('2', expires('2026-12-15T10:00:00.000Z'));
    const last = closed('3', expires('2026-12-24T23:00:00.000Z'));
    const later = closed('4', expires('2026-12-25T00:30:00.000Z'));
    const test = closed('5', {
      ...expires('2026-12-15T10:00:00.000Z'),
      boardKey: 'greenhouse:jd-test-1',
    });
    const t = table(job('1'), soon, last, later, test);
    const first = await run(m, t);
    expect(first).toMatchObject({
      archived: 2,
      archivedThrough: '2026-12-24',
      archiveLate: 0,
      archiveLeft: 0,
      failed: [],
    });
    const lines = (day: string, runDay = '2026-12-13') =>
      (m.objects.get(expiringKey(day, runDay))?.text ?? '')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { jobId: string; expiresAt: string });
    expect(lines('2026-12-15')).toMatchObject([
      { jobId: soon.jobId, expiresAt: '2026-12-15T10:00:00.000Z' },
    ]);
    expect(lines('2026-12-24').map((line) => line.jobId)).toEqual([last.jobId]);
    expect([...m.objects.keys()].filter((key) => key.startsWith('catalog/archive/'))).toEqual([
      expiringKey('2026-12-15', '2026-12-13'),
      expiringKey('2026-12-24', '2026-12-13'),
      EXPIRING_THROUGH_KEY,
    ]);
    expect(m.objects.get(EXPIRING_THROUGH_KEY)?.text).toBe('{"through":"2026-12-24"}\n');
    // The files are as they were: the archive is beside the repair, not part of it.
    expect(lineIds(m.shard())).toEqual([id('1')]);
    // The same day again: the days are done, and nothing more is written.
    const again = await run(m, t);
    expect(again).toMatchObject({ archived: 0, archivedThrough: '2026-12-24', archiveLate: 0 });
    // A week later: the 20th to the 31st, in that run's own files. A job closed since the
    // first run with a time before it (a long visit) is among them.
    const since = closed('6', expires('2026-12-23T08:00:00.000Z'));
    t.put(since);
    const next = await repairSnapshots({
      store: m.store,
      jobs: t.jobs,
      now: () => new Date(NOW.getTime() + 7 * 86_400_000),
    });
    expect(next).toMatchObject({ archived: 3, archivedThrough: '2026-12-31', archiveLate: 0 });
    expect(lines('2026-12-23', '2026-12-20').map((line) => line.jobId)).toEqual([since.jobId]);
    expect(lines('2026-12-24', '2026-12-20').map((line) => line.jobId)).toEqual([last.jobId]);
    expect(lines('2026-12-25', '2026-12-20').map((line) => line.jobId)).toEqual([later.jobId]);
    // Three weeks with no run: the days no run covered are done too, and counted.
    const late = await repairSnapshots({
      store: m.store,
      jobs: t.jobs,
      now: () => new Date(NOW.getTime() + 28 * 86_400_000),
    });
    // The 1st of January to the 10th, the run's own day.
    expect(late).toMatchObject({ archiveLate: 10, archivedThrough: '2027-01-21' });
  });

  it('repairs the files when the archive fails, and says so', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const put = m.store.put;
    m.store.put = async (key, text, version) => {
      if (key.startsWith('catalog/archive/')) throw new Error('S3 is not answering');
      return put(key, text, version);
    };
    const soon = closed('3', { closedAt: '2026-12-01T10:00:00.000Z', ttl: 1_797_328_800 });
    const report = await run(m, table(job('1'), job('2'), soon));
    expect(report.failed).toEqual(['archive: S3 is not answering']);
    expect(report).toMatchObject({
      archived: 0,
      archiveLeft: ARCHIVE_DAYS - 2,
      archiveNext: '2026-12-15',
      written: 1,
    });
    expect(lineIds(m.shard())).toEqual([id('1'), id('2')]);
    // A marker that cannot be read at all: the same.
    const blind = memory();
    const get = blind.store.get;
    blind.store.get = async (key) => {
      if (key === EXPIRING_THROUGH_KEY) throw new Error('Access Denied');
      return get(key);
    };
    const other = await run(blind, table(job('1'), soon));
    expect(other.failed).toEqual(['archive: Access Denied']);
    expect(lineIds(blind.shard())).toEqual([id('1')]);
    expect(blind.objects.has(EXPIRING_THROUGH_KEY)).toBe(false);
    // The run's own days are done all the same: the marker only says what came before.
    expect(other).toMatchObject({ archived: 1, archiveLate: 0, archiveLeft: 0 });
    expect(blind.objects.has(expiringKey('2026-12-15', '2026-12-13'))).toBe(true);
  });

  it('throws when the pass over the table does not finish in time', async () => {
    const m = memory();
    await expect(run(m, table(job('1'), job('2')), { outOfTime: () => true })).rejects.toThrow(
      'The pass over the table did not finish in time',
    );
    expect(m.writes()).toBe(0);
  });

  it('reports a manifest that cannot be read, leaves it, and repairs the others', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    m.set(manifestKey('gb', 'it'), '{"v":2}');
    const report = await run(m, table(job('1'), job('2'), job('3', { countries: ['GB'] })));
    expect(report.failed).toEqual(['gb/it: Not a snapshot manifest']);
    expect(m.objects.get(manifestKey('gb', 'it'))?.text).toBe('{"v":2}');
    expect(lineIds(m.shard())).toEqual([id('1'), id('2')]);
    expect(m.removed).toEqual([]);
  });

  it('goes on with the other countries when one cannot be written', async () => {
    const m = memory();
    const put = m.store.put;
    m.store.put = async (key, text, version) => {
      if (key.includes('/gb/')) throw new Error('S3 is not answering');
      return put(key, text, version);
    };
    const report = await run(m, table(job('1'), job('2', { countries: ['GB'] })));
    expect(report.failed).toEqual(['gb/it: S3 is not answering']);
    expect(lineIds(m.shard())).toEqual([id('1')]);
    // What failed is not counted as put right.
    expect(report).toMatchObject({ real: 1, written: 1 });
  });

  it('leaves a job that is there and cannot be read as its file has it', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }]);
    const t = table(job('1', { rev: 2 }), job('2'));
    t.putRaw(id('1'), { ...job('1', { rev: 3 }), locations: 'Austin' });
    const report = await run(m, t);
    expect(m.shard()?.lines.map((line) => line.rev)).toEqual([1, 1]);
    expect(report).toMatchObject({ unreadable: 1, reads: 1, written: 0, real: 0 });
  });

  it('stops at its most reads and says so; the next run goes on', async () => {
    const m = memory();
    const t = table(job('1'), job('2'), job('3'), job('4', { family: 'data' }));
    // The family `data` first (one read), then one of `software`'s three.
    const first = await run(m, t, { maxReads: 2 });
    expect(first).toMatchObject({ partial: 'reads', reads: 2, families: 2 });
    expect(lineIds(m.shard())).toHaveLength(1);
    const second = await run(m, t, { maxReads: 2 });
    expect(second.reads).toBe(2);
    const third = await run(m, t, { maxReads: 2 });
    expect(third.partial).toBeUndefined();
    expect(third.reads).toBe(0);
    expect(lineIds(m.shard())).toEqual([id('1'), id('2'), id('3')]);
    expect(lineIds(m.shard('1-0', { ...US, family: 'data' }))).toEqual([id('4')]);
  });

  it('stops before a family when its time is up', async () => {
    const m = memory();
    let asked = 0;
    const report = await run(m, table(job('1'), job('2', { family: 'data' })), {
      // Asked after each of the pass's two pages, before each of the archive's days, then
      // before each family.
      outOfTime: () => {
        asked += 1;
        return asked > 3 + ARCHIVE_DAYS;
      },
    });
    expect(report).toMatchObject({
      partial: 'time',
      stoppedAt: 'us/it',
      families: 1,
      written: 1,
    });
  });

  it('publishes a test board only where the stack does, under the test country', async () => {
    const test = job('1', { boardKey: `${TEST_BOARD_PREFIX}a`, countries: ['US', 'ZZ'] });
    const off = memory();
    expect(await run(off, table(test, job('2')))).toMatchObject({ published: 1, manifests: 1 });
    expect(off.objects.has(manifestKey('zz', 'it'))).toBe(false);
    const on = memory();
    await run(on, table(test, job('2')), { testBoards: true });
    expect(lineIds(on.shard('1-0', { ...US, country: 'zz' }))).toEqual([test.jobId]);
    expect(lineIds(on.shard())).toEqual([id('2')]);
  });

  it('is nothing the second time', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('9') }]);
    const t = table(job('1', { rev: 2 }), job('2'), closed('3'));
    await run(m, t);
    const writes = m.writes();
    const again = await run(m, t);
    expect(m.writes()).toBe(writes);
    expect(again).toMatchObject({ reads: 0, real: 0, written: 0 });
  });
});

describe('the publisher reading shards no change names', () => {
  it('leaves out a name of another shard count', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const writes = m.writes();
    const done = await publishGroups(
      m.store,
      'us',
      'it',
      [{ placement: US, changes: [], shards: ['2-0', '2-1', 'x'] }],
      NOW,
    );
    expect(done).toEqual({ files: 0, retries: 0 });
    expect(m.writes()).toBe(writes);
  });
});

describe('the shard count and the files no manifest names (#382)', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  /** Two shards from three jobs on, one below. */
  const small = (jobs: number) => (jobs >= 3 ? 2 : 1);
  const keys = (m: ReturnType<typeof memory>) =>
    [...m.objects.keys()]
      .filter((key) => key.startsWith('catalog/snapshots/') && key.endsWith('.jsonl.gz'))
      .map((key) => key.slice('catalog/snapshots/v1/'.length))
      .sort();
  const lines = (m: ReturnType<typeof memory>, ...names: string[]) =>
    names.flatMap((name) => lineIds(m.shard(name))).sort();

  it('gives a family the count its size asks for, once its files are repaired', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }]);
    // The third job is one the publisher missed: with it the family is past the limit.
    const t = table(job('1'), job('2'), job('3'));
    const report = await run(m, t, { shardsFor: small });
    expect(report).toMatchObject({
      resharded: ['us/it/software: 1 to 2'],
      orphans: 0,
      real: 1,
      // The repair's own write, the old file's mark, and the two new files.
      written: 4,
      failed: [],
    });
    expect(m.manifest()?.families.software).toMatchObject({
      shards: 2,
      jobs: 3,
      shardsAt: NOW.toISOString(),
    });
    expect(lines(m, '2-0', '2-1')).toEqual([id('1'), id('2'), id('3')]);
    // The file of the count before stays, for a reader that holds the manifest before.
    expect(keys(m)).toEqual([
      'us/it/software/1-0.jsonl.gz',
      'us/it/software/2-0.jsonl.gz',
      'us/it/software/2-1.jsonl.gz',
    ]);
    // A second run changes nothing: the count is right, and the old file is not old yet.
    const writes = m.writes();
    const again = await run(m, t, { shardsFor: small });
    expect(again).toMatchObject({ resharded: [], orphans: 0, written: 0, real: 0 });
    expect(m.writes()).toBe(writes);
    expect(m.removed).toEqual([]);
  });

  it('removes the files of the count before two days after the change, not sooner', async () => {
    const m = memory();
    // Written a week ago, and not since.
    m.at(new Date(NOW.getTime() - 7 * DAY));
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    m.at(NOW);
    const t = table(job('1'), job('2'), job('3'));
    expect(await run(m, t, { shardsFor: small })).toMatchObject({
      resharded: ['us/it/software: 1 to 2'],
      orphans: 0,
    });
    // An hour later, by hand: the old file is a week old, the change is not.
    const soon = await run(m, t, { shardsFor: small, now: () => new Date(NOW.getTime() + HOUR) });
    expect(soon).toMatchObject({ resharded: [], orphans: 0 });
    expect(m.removed).toEqual([]);
    // The next weekly run.
    const next = await run(m, t, {
      shardsFor: small,
      now: () => new Date(NOW.getTime() + 7 * DAY),
    });
    expect(next).toMatchObject({ resharded: [], orphans: 1, failed: [] });
    expect(m.removed).toEqual([shardKey(US, '1-0')]);
    expect(keys(m)).toEqual(['us/it/software/2-0.jsonl.gz', 'us/it/software/2-1.jsonl.gz']);
    expect(lines(m, '2-0', '2-1')).toEqual([id('1'), id('2'), id('3')]);
  });

  it('goes on past a shrink the time cut short: a leg in the shard step would not make it', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    await run(m, table(job('1'), job('2'), job('3')), { shardsFor: small });
    const week = new Date(NOW.getTime() + 7 * DAY);
    m.at(week);
    await streamed(
      m.store,
      [
        { old: job('2'), new: closed('2') },
        { old: job('3'), new: closed('3') },
      ],
      week,
    );
    const changing = () => m.objects.has(reshardLockKey(US));
    const put = m.store.put;
    m.store.put = async (key, text, version) => {
      if (changing() && key === manifestKey('us', 'it')) {
        m.store.put = put;
        return false;
      }
      return put(key, text, version);
    };
    const report = await run(m, table(job('1'), closed('2'), closed('3')), {
      shardsFor: small,
      now: () => week,
      outOfTime: changing,
    });
    // Left for next week's run, as before: no stop here for a next leg that would skip it.
    expect(report).toMatchObject({ reshardLeft: ['us/it/software: time'] });
    expect(report.stoppedIn).toBeUndefined();
  });

  it('shrinks a family, and compares the new files the week after', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    const all = table(job('1'), job('2'), job('3'));
    await run(m, all, { shardsFor: small });
    // Two jobs closed, and the publisher said so.
    const week = new Date(NOW.getTime() + 7 * DAY);
    m.at(week);
    await streamed(
      m.store,
      [
        { old: job('2'), new: closed('2') },
        { old: job('3'), new: closed('3') },
      ],
      week,
    );
    const t = table(job('1'), closed('2'), closed('3'));
    const report = await run(m, t, { shardsFor: small, now: () => week });
    expect(report).toMatchObject({ resharded: ['us/it/software: 2 to 1'], real: 0 });
    expect(m.manifest()?.families.software).toMatchObject({ shards: 1, jobs: 1 });
    expect(lines(m, '1-0')).toEqual([id('1')]);
    // The `1-0` of the first count was old, and written over by the change: it is the
    // family's file now, and stays. The two-shard files go two days later.
    expect(m.removed).toEqual([]);
    const later = await run(m, t, {
      shardsFor: small,
      now: () => new Date(week.getTime() + 3 * DAY),
    });
    expect(later).toMatchObject({ orphans: 2, real: 0, written: 0 });
    expect(keys(m)).toEqual(['us/it/software/1-0.jsonl.gz']);
  });

  it('removes old files no manifest names, and nothing else', async () => {
    const m = memory();
    const old = new Date(NOW.getTime() - 3 * DAY);
    m.at(old);
    await streamed(m.store, [{ new: job('1') }]);
    const file = m.objects.get(shardKey(US, '1-0'))?.text as string;
    // An attempt at another count that never committed; a family the manifest does not
    // name; and objects that are no shard files.
    m.set(shardKey(US, '2-0'), file);
    m.set(shardKey({ ...US, family: 'data' }, '1-0'), file);
    m.set('catalog/snapshots/v1/us/it/software/notes.txt', 'kept');
    m.set('catalog/snapshots/v1/us/it/software/1-0.jsonl.gz.bak', 'kept');
    // A file of a country and field that has no manifest: not this step's to judge.
    const gb = shardKey({ country: 'gb', field: 'it', family: 'software' }, '1-0');
    m.set(gb, file);
    // The same, written today: an attempt that may still be at work.
    m.at(NOW);
    m.set(shardKey(US, '3-0'), file);
    m.set(shardKey({ ...US, family: 'sales' }, '1-0'), file);
    const report = await run(m, table(job('1')));
    expect(report).toMatchObject({ orphans: 2, failed: [], real: 0, written: 0, manifests: 1 });
    expect(m.removed.sort()).toEqual([
      shardKey({ ...US, family: 'data' }, '1-0'),
      shardKey(US, '2-0'),
    ]);
    // The family's own file is as old, and stays.
    expect(lineIds(m.shard())).toEqual([id('1')]);
    expect(m.objects.has('catalog/snapshots/v1/us/it/software/notes.txt')).toBe(true);
    expect(m.objects.has('catalog/snapshots/v1/us/it/software/1-0.jsonl.gz.bak')).toBe(true);
    expect(m.objects.has(shardKey(US, '3-0'))).toBe(true);
    expect(m.objects.has(shardKey({ ...US, family: 'sales' }, '1-0'))).toBe(true);
    // Not counted as a country and field that was compared, either (`manifests: 1` above).
    expect(m.objects.has(gb)).toBe(true);
  });

  it('removes nothing where the manifest was not there', async () => {
    const m = memory();
    m.at(new Date(NOW.getTime() - 3 * DAY));
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    await run(m, table(job('1'), job('2'), job('3')), { shardsFor: small });
    expect(m.manifest()?.families.software?.shards).toBe(2);
    // Removed by hand: the files of both counts are all that is left of it.
    m.objects.delete(manifestKey('us', 'it'));
    const before = keys(m);
    expect(before).toHaveLength(3);
    m.at(NOW);
    const old = new Map(before.map((key) => [key, m.objects.get(`catalog/snapshots/v1/${key}`)]));
    // The family is built as one of one shard (and said, as differences): its marked `1-0`
    // is built anew from the table. No file goes, the files of two shards are left as they
    // were, and the count, which its size would change, is left too.
    const report = await run(m, table(job('1'), job('2'), job('3')), { shardsFor: small });
    expect(report).toMatchObject({ orphans: 0, resharded: [], reshardLeft: [], failed: [] });
    expect(m.removed).toEqual([]);
    // (One lock was given back before, by the change to two shards.)
    expect(m.locks).toHaveLength(1);
    expect(keys(m)).toEqual(before);
    expect(m.manifest()?.families.software?.shards).toBe(1);
    // The file of the count before the change was marked: not taken up, but built anew
    // from the table, and the family's own now.
    expect(lineIds(m.shard('1-0')).sort()).toEqual([id('1'), id('2'), id('3')]);
    expect(m.shard('1-0')?.old).toBeUndefined();
    expect(report.mended.missing).toBe(3);
    for (const key of ['us/it/software/2-0.jsonl.gz', 'us/it/software/2-1.jsonl.gz']) {
      expect(m.objects.get(`catalog/snapshots/v1/${key}`)).toBe(old.get(key));
    }
  });

  it('removes nothing where the manifest went, or was replaced, during the run', async () => {
    const data = (n: string) => job(n, { family: 'data', jobId: `ats:greenhouse:acme:d${n}` });
    const all = [job('1'), data('1')];
    const start = async () => {
      const m = memory();
      m.at(new Date(NOW.getTime() - 5 * DAY));
      await streamed(
        m.store,
        all.map((j) => ({ new: j })),
      );
      // Old, and named by no manifest: this one may go, when the manifests can be trusted.
      m.set(shardKey(US, '2-0'), 'left behind\n');
      m.at(NOW);
      return m;
    };
    const plain = await start();
    expect(await run(plain, table(...all))).toMatchObject({ orphans: 1, failed: [] });

    // Gone by the time the families are compared.
    const gone = await start();
    const get = gone.store.get;
    let reads = 0;
    gone.store.get = async (key) => {
      if (key === manifestKey('us', 'it') && ++reads === 2) gone.objects.delete(key);
      return get(key);
    };
    expect(await run(gone, table(...all))).toMatchObject({ orphans: 0, failed: [] });
    expect(gone.removed).toEqual([]);
    expect(keys(gone)).toHaveLength(3);

    // Replaced: a publisher found none and wrote one with the family of its batch alone.
    const replaced = await start();
    const read = replaced.store.get;
    let count = 0;
    replaced.store.get = async (key) => {
      if (key === manifestKey('us', 'it') && ++count === 2) {
        const whole = replaced.manifest() as Manifest;
        const { data: _data, ...rest } = whole.families;
        replaced.set(key, JSON.stringify({ ...whole, families: rest }));
      }
      return read(key);
    };
    const report = await run(replaced, table(...all));
    // The file no manifest ever named goes; the family's file the first manifest named stays.
    expect(report).toMatchObject({ orphans: 1, failed: [] });
    expect(replaced.removed).toEqual([shardKey(US, '2-0')]);
    expect(replaced.objects.has(shardKey({ ...US, family: 'data' }, '1-0'))).toBe(true);
  });

  it('gives up a change that lost a write with the run’s time nearly up, and counts its work', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    const changing = () => m.objects.has(reshardLockKey(US));
    const put = m.store.put;
    let refused = 0;
    m.store.put = async (key, text, version) => {
      if (changing() && key === manifestKey('us', 'it')) {
        refused += 1;
        return false;
      }
      return put(key, text, version);
    };
    const report = await run(m, table(job('1'), job('2'), job('3')), {
      shardsFor: small,
      // The time is nearly up once the change is at work: asked before its second attempt.
      outOfTime: changing,
    });
    // One attempt, not eight; its files (the old one's mark, the two new ones, and the
    // mark's removal) are counted, and the leg stops at this family, in the shard-count step.
    expect(refused).toBe(1);
    expect(report).toMatchObject({
      reshardLeft: ['us/it/software: time'],
      resharded: [],
      written: 4,
      retries: 0,
      failed: [],
    });
    // Stopped there, in this step: the next leg goes on at this family, not past it.
    expect(report).toMatchObject({
      partial: 'time',
      stoppedAt: 'us/it',
      stoppedFamily: 'software',
      stoppedIn: 'shards',
    });
    expect(m.manifest()?.families.software?.shards).toBe(1);
    expect(m.locks).toEqual([reshardLockKey(US)]);
  });

  it('goes on at a change the time cut short, not at the next family to change', async () => {
    const m = memory();
    const data = (n: string) => job(n, { family: 'data' });
    const all = [data('d1'), data('d2'), data('d3'), job('1'), job('2'), job('3')];
    await streamed(
      m.store,
      all.map((j) => ({ new: j })),
    );
    const DATA = { ...US, family: 'data' };
    const changingData = () => m.objects.has(reshardLockKey(DATA));
    const put = m.store.put;
    m.store.put = async (key, text, version) => {
      // Data's change loses its write once, with the time up: cut short.
      if (changingData() && key === manifestKey('us', 'it')) {
        m.store.put = put;
        return false;
      }
      return put(key, text, version);
    };
    const report = await run(m, table(...all), { shardsFor: small, outOfTime: changingData });
    expect(report).toMatchObject({
      reshardLeft: ['us/it/data: time'],
      stoppedFamily: 'data',
      stoppedIn: 'shards',
    });
    // Software was not reached: its change is the next leg's, after data's.
    expect(m.manifest()?.families.software?.shards).toBe(1);
    // A leg handed data in this step, cut short there again: not a second stop there (the
    // run would get nowhere); it goes on, and stops at the next change.
    const again = memory();
    await streamed(
      again.store,
      all.map((j) => ({ new: j })),
    );
    const againPut = again.store.put;
    again.store.put = async (key, text, version) => {
      if (again.objects.has(reshardLockKey(DATA)) && key === manifestKey('us', 'it')) {
        again.store.put = againPut;
        return false;
      }
      return againPut(key, text, version);
    };
    const second = await run(again, table(...all), {
      shardsFor: small,
      from: 'us/it',
      fromFamily: 'data',
      shardsOnly: true,
      outOfTime: () => again.objects.has(reshardLockKey(DATA)) || again.locks.length > 0,
    });
    expect(second).toMatchObject({ reshardLeft: ['us/it/data: time'], stoppedFamily: 'software' });
    // The same when the family it was handed is gone: data, the first it began at, is its own.
    const gone = memory();
    await streamed(
      gone.store,
      all.map((j) => ({ new: j })),
    );
    const gonePut = gone.store.put;
    gone.store.put = async (key, text, version) => {
      if (gone.objects.has(reshardLockKey(DATA)) && key === manifestKey('us', 'it')) {
        gone.store.put = gonePut;
        return false;
      }
      return gonePut(key, text, version);
    };
    const third = await run(gone, table(...all), {
      shardsFor: small,
      from: 'us/it',
      fromFamily: 'banking',
      shardsOnly: true,
      outOfTime: () => gone.objects.has(reshardLockKey(DATA)) || gone.locks.length > 0,
    });
    expect(third).toMatchObject({ reshardLeft: ['us/it/data: time'], stoppedFamily: 'software' });
    const next = await run(m, table(...all), {
      shardsFor: small,
      from: 'us/it',
      fromFamily: 'data',
      shardsOnly: true,
    });
    expect(next.resharded.map((line) => line.split(':')[0])).toEqual([
      'us/it/data',
      'us/it/software',
    ]);
  });

  it('counts the duplicates too: a file’s size goes by its lines', async () => {
    const m = memory();
    const twin = (board: string) =>
      job('1', {
        boardKey: `greenhouse:${board}`,
        jobId: `ats:greenhouse:${board}:1`,
        dupKey: 'acme|engineer|austin',
        descriptionHash: 'h',
      });
    const all = [twin('acme'), twin('acme-eu'), job('2')];
    await streamed(
      m.store,
      all.map((j) => ({ new: j })),
    );
    expect(m.manifest()?.families.software?.jobs).toBe(2);
    const report = await run(m, table(...all), { shardsFor: small });
    expect(report).toMatchObject({ resharded: ['us/it/software: 1 to 2'], real: 0 });
    expect(m.manifest()?.families.software).toMatchObject({ shards: 2, jobs: 2 });
  });

  it('says a count it could not change for the publisher’s writes, and goes on', async () => {
    const m = memory();
    m.at(new Date(NOW.getTime() - 3 * DAY));
    const data = (n: string) => job(n, { family: 'data', jobId: `ats:greenhouse:acme:d${n}` });
    const all = [job('1'), job('2'), job('3'), data('1'), data('2'), data('3')];
    await streamed(
      m.store,
      all.map((j) => ({ new: j })),
    );
    const leftover = shardKey({ ...US, family: 'sales' }, '1-0');
    m.set(leftover, 'left behind\n');
    m.at(NOW);
    // While the change of `data` is at work, another writer always has the manifest first.
    const put = m.store.put;
    m.store.put = async (key, text, version) => {
      const busy = m.objects.has(reshardLockKey({ ...US, family: 'data' }));
      if (busy && key === manifestKey('us', 'it')) return false;
      return put(key, text, version);
    };
    const report = await run(m, table(...all), { shardsFor: small });
    expect(report).toMatchObject({
      reshardLeft: ['us/it/data: contended'],
      resharded: ['us/it/software: 1 to 2'],
      failed: [],
      orphans: 1,
    });
    // What the change that gave up wrote and how often it started again are counted:
    // for `data` the old file's mark, eight attempts of two files and the mark's removal,
    // for `software` the mark and its two files.
    expect(report).toMatchObject({ retries: 7, written: 21 });
    expect(m.shard('1-0', { ...US, family: 'data' })?.old).toBeUndefined();
    expect(m.shard('1-0')?.old).toBe(true);
    expect(m.manifest()?.families.data?.shards).toBe(1);
    expect(m.manifest()?.families.software?.shards).toBe(2);
    expect(m.removed).toEqual([leftover]);
    // Both locks were given back.
    expect(m.locks.sort()).toEqual([reshardLockKey({ ...US, family: 'data' }), reshardLockKey(US)]);
  });

  it('leaves a count alone while another run is changing it', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    const lock = reshardLockKey(US);
    const text = `${JSON.stringify({ until: new Date(NOW.getTime() + 60_000).toISOString() })}\n`;
    m.objects.set(lock, { text, version: 'theirs' });
    const report = await run(m, table(job('1'), job('2'), job('3')), { shardsFor: small });
    // Said as left: the log does not read as if the count were right.
    expect(report).toMatchObject({
      resharded: [],
      reshardLeft: ['us/it/software: busy'],
      markedLeft: [],
      failed: [],
      written: 0,
    });
    expect(m.manifest()?.families.software?.shards).toBe(1);
    expect(m.objects.get(lock)).toEqual({ text, version: 'theirs' });
  });

  it('says a one-shard family whose file stays marked, apart from the counts left', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const file = m.shard() as ShardFile;
    m.set(shardKey(US, '1-0'), shardText({ ...file, old: true }));
    const lock = reshardLockKey(US);
    const text = `${JSON.stringify({ until: new Date(NOW.getTime() + 60_000).toISOString() })}\n`;
    m.objects.set(lock, { text, version: 'theirs' });
    // The count is right: nothing is left of the counts, and the mark is said.
    const report = await run(m, table(job('1')));
    expect(report).toMatchObject({
      resharded: [],
      reshardLeft: [],
      markedLeft: ['us/it/software'],
      failed: [],
      written: 0,
    });
    expect(m.shard()?.old).toBe(true);
    // Without the lock the next run takes it off, and says nothing.
    m.objects.delete(lock);
    expect(await run(m, table(job('1')))).toMatchObject({ markedLeft: [], written: 1 });
    expect(m.shard()).toEqual(file);
  });

  it('takes the mark off a one-shard family’s file that a run left there when it died', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const file = m.shard() as ShardFile;
    m.set(shardKey(US, '1-0'), shardText({ ...file, old: true }));
    // The count is right (the tests' default keeps it), and the file is the family's.
    const report = await run(m, table(job('1')));
    expect(report).toMatchObject({
      resharded: [],
      reshardLeft: [],
      markedLeft: [],
      written: 1,
      real: 0,
      failed: [],
    });
    expect(m.shard()).toEqual(file);
    expect(m.locks).toEqual([reshardLockKey(US)]);
    // Nothing the second time.
    expect(await run(m, table(job('1')))).toMatchObject({ written: 0 });
    expect(m.locks).toHaveLength(1);
  });

  it('puts back a job that a change of its key left in no file', async () => {
    const m = memory();
    const far = ['b', 'c', 'd', 'e', 'f', 'g'].find(
      (k) => shardOf(k, 2) !== shardOf(job('1').dupKey, 2),
    ) as string;
    const family = { seq: 0, shards: 2, files: {}, jobs: 0, updatedAt: '' };
    m.set(
      manifestKey('us', 'it'),
      JSON.stringify({
        v: 1,
        country: 'us',
        field: 'it',
        updatedAt: '',
        families: { software: family },
      }),
    );
    await streamed(m.store, [{ new: job('1') }]);
    // The publisher took the job out of the one shard and stopped before the other.
    const moved = job('1', { rev: 2, dupKey: far, changedAt: RECENT });
    const from = shardName(2, shardOf(job('1').dupKey, 2));
    const group = groupChanges([{ old: job('1'), new: moved }])[0];
    if (group === undefined) throw new Error('no group');
    const half = applyToFamily(
      m.manifest()?.families.software,
      new Map(shardNames(2).map((name) => [name, m.shard(name)])),
      group.changes,
      NOW,
    );
    const left = half.write.find(({ name }) => name === from)?.file as ShardFile;
    expect(left.gone).toEqual([{ gone: id('1'), rev: 2, at: NOW.toISOString(), moved: true }]);
    // The count changed since: the mark is in every shard, the one the job belongs in too.
    m.set(shardKey(US, from), shardText(left));
    await reshardFamily(m.store, US, NOW, () => 3);
    expect(lines(m, '3-0', '3-1', '3-2')).toEqual([]);
    const report = await run(m, table(moved));
    expect(report).toMatchObject({ mended: { missing: 1 }, failed: [] });
    expect(lines(m, '3-0', '3-1', '3-2')).toEqual([id('1')]);
  });

  it('commits a first file its writer left, instead of removing it', async () => {
    const m = memory();
    m.at(new Date(NOW.getTime() - 3 * DAY));
    // Written, and its publisher stopped before the manifest: no manifest names it.
    const first = applyToFamily(
      undefined,
      new Map([['1-0', undefined]]),
      [{ jobId: id('1'), rev: 1, job: job('1'), dupKeys: [job('1').dupKey] }],
      NOW,
    ).write[0]?.file as ShardFile;
    m.set(shardKey(US, '1-0'), shardText(first));
    const report = await run(m, table(job('1')));
    expect(report).toMatchObject({ orphans: 0, failed: [] });
    expect(m.removed).toEqual([]);
    expect(m.manifest()?.families.software).toMatchObject({ shards: 1, jobs: 1 });
  });

  it('leaves a file that was written since it was listed', async () => {
    const m = memory();
    m.at(new Date(NOW.getTime() - 3 * DAY));
    await streamed(m.store, [{ new: job('1') }]);
    m.set(shardKey(US, '2-0'), 'left behind\n');
    m.interruptRemove(async () => m.set(shardKey(US, '2-0'), 'written again\n'));
    const report = await run(m, table(job('1')));
    expect(report).toMatchObject({ orphans: 0, failed: [] });
    expect(m.objects.get(shardKey(US, '2-0'))?.text).toBe('written again\n');
  });

  it('does not judge a file whose listing has no version or time', async () => {
    const m = memory();
    m.at(new Date(NOW.getTime() - 3 * DAY));
    await streamed(m.store, [{ new: job('1') }]);
    m.set(shardKey(US, '2-0'), 'left behind\n');
    const list = m.store.list;
    // Every other one without its version, the rest without their time.
    m.store.list = async (prefix) =>
      (await list(prefix)).map(({ key, version }, i) =>
        i % 2 === 0 || version === undefined ? { key } : { key, version },
      );
    expect(await run(m, table(job('1')))).toMatchObject({ orphans: 0 });
    expect(m.removed).toEqual([]);
  });

  it('does not change a count with the run’s time nearly up, and says where it stopped', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    let asked = 0;
    // Asked after the pass's two pages, before each of the archive's days, before the
    // family, and before the change of its count.
    const report = await run(m, table(job('1'), job('2'), job('3')), {
      shardsFor: small,
      outOfTime: () => ++asked > 3 + ARCHIVE_DAYS,
    });
    expect(report).toMatchObject({
      partial: 'time',
      stoppedAt: 'us/it',
      stoppedFamily: 'software',
      resharded: [],
    });
    expect(m.manifest()?.families.software?.shards).toBe(1);
    // The run by hand from there does it.
    const next = await run(m, table(job('1'), job('2'), job('3')), {
      shardsFor: small,
      from: 'us/it',
    });
    expect(next.resharded).toEqual(['us/it/software: 1 to 2']);
    expect(next.partial).toBeUndefined();
  });

  it('says it stopped in the shard-count step, where; the next run counts from there', async () => {
    const small = (jobs: number) => (jobs >= 3 ? 2 : 1);
    const m = memory();
    const jobs = ['1', '2', '3'].flatMap((n) => [
      job(`a${n}`, { family: 'analytics' }),
      job(`s${n}`, { family: 'software' }),
    ]);
    await streamed(
      m.store,
      jobs.map((j) => ({ new: j })),
    );
    // Out of time in the shard-count step, at `analytics`, before `software` where it began.
    // Its time is up once it has read `software`'s file to compare it: the next ask is the
    // shard-count step's, at `analytics`.
    let counting = false;
    const get = m.store.get;
    m.store.get = async (key) => {
      if (key.includes('/software/')) counting = true;
      return get(key);
    };
    const report = await run(m, table(...jobs), {
      shardsFor: small,
      from: 'us/it',
      fromFamily: 'software',
      outOfTime: () => counting,
    });
    expect(report).toMatchObject({
      partial: 'time',
      stoppedAt: 'us/it',
      stoppedFamily: 'analytics',
      stoppedIn: 'shards',
      families: 1,
      markerRead: true,
      resharded: [],
    });
    // Gone on there: nothing compared again, the counts changed from the family it names on.
    const later = await run(m, table(...jobs), {
      shardsFor: small,
      from: 'us/it',
      fromFamily: 'software',
      shardsOnly: true,
    });
    expect(later.resharded).toEqual(['us/it/software: 1 to 2']);
    const next = await run(m, table(...jobs), {
      shardsFor: small,
      from: 'us/it',
      fromFamily: 'analytics',
      shardsOnly: true,
    });
    expect(next).toMatchObject({ families: 0, startedAt: 'us/it', startedFamily: 'analytics' });
    expect(next.resharded).toEqual(['us/it/analytics: 1 to 2']);
    expect(next.partial).toBeUndefined();
  });

  it('makes no family it did not compare smaller: its duplicates were not counted', async () => {
    const m = memory();
    const jobs = ['1', '2', '3'].map((n) => job(`a${n}`, { family: 'analytics' }));
    await streamed(
      m.store,
      jobs.map((j) => ({ new: j })),
    );
    // Two shards first (a rule that wants them at 3 jobs).
    await run(m, table(...jobs), { shardsFor: (n: number) => (n >= 3 ? 2 : 1) });
    // A rule that wants one: a run that compared it makes it smaller, one that did not leaves it.
    const one = () => 1;
    const skipped = await run(m, table(...jobs), {
      shardsFor: one,
      from: 'us/it',
      fromFamily: 'b',
    });
    expect(skipped.resharded).toEqual([]);
    // It began nowhere: no family at or after the one it was handed.
    expect(skipped.startedAt).toBeUndefined();
    const compared = await run(m, table(...jobs), { shardsFor: one });
    expect(compared.resharded).toEqual(['us/it/analytics: 2 to 1']);
  });

  it('changes no count of a country whose repair failed or was cut short', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }, { new: job('2') }, { new: job('3') }]);
    // Cut short by its reads: the family is not compared whole.
    const cut = await run(m, table(job('1'), job('2'), job('3'), job('4'), job('5')), {
      shardsFor: small,
      maxReads: 1,
    });
    expect(cut).toMatchObject({ partial: 'reads', resharded: [] });
    expect(m.manifest()?.families.software?.shards).toBe(1);
    // A manifest that cannot be read: reported, and its files are not touched.
    const broken = memory();
    broken.at(new Date(NOW.getTime() - 3 * DAY));
    broken.set(shardKey(US, '2-0'), 'left behind\n');
    broken.set(manifestKey('us', 'it'), '{"v":2}');
    const report = await run(broken, table(job('1')), { shardsFor: small });
    expect(report.failed).toEqual(['us/it: Not a snapshot manifest']);
    expect(report).toMatchObject({ resharded: [], orphans: 0 });
    expect(broken.removed).toEqual([]);
  });

  it('goes by the rule for the real size when none is given', async () => {
    const m = memory();
    await streamed(m.store, [{ new: job('1') }]);
    const report = await repairSnapshots({
      store: m.store,
      jobs: table(job('1')).jobs,
      now: () => NOW,
    });
    expect(report).toMatchObject({ resharded: [], orphans: 0 });
    expect(m.manifest()?.families.software?.shards).toBe(1);
  });
});

describe('the description files (#382)', () => {
  const LONG_AGO = new Date(NOW.getTime() - ORPHAN_KEPT_MS - 1);
  const fetched = (n: string, over: Partial<CatalogJob> = {}) =>
    job(n, { detail: { state: 'fetched' }, ...over });
  const file = (n: string, boardKey = 'greenhouse:acme') => descriptionKey(boardKey, id(n));

  it('counts and names a job that serves its text with no file; checks only when asked', async () => {
    const m = memory();
    m.at(LONG_AGO);
    m.set(file('1'), 'text');
    m.at(NOW);
    const t = table(
      fetched('1'),
      fetched('2'),
      // Served while the new one is waited for, or kept for a new field's facts.
      job('3', { detail: { state: 'wanted', stale: true } }),
      job('4', { detail: { state: 'wanted', kept: true } }),
      // Not serving: no file wanted.
      job('5', { detail: { state: 'wanted' } }),
      job('6'),
    );
    const report = await run(m, t, { checkDescriptions: true });
    expect(report.descriptions).toEqual({
      files: 1,
      missing: 3,
      examples: [
        `greenhouse:acme/${id('2')}`,
        `greenhouse:acme/${id('3')}`,
        `greenhouse:acme/${id('4')}`,
      ],
      orphans: 0,
      removed: 0,
      kept: 0,
      left: 0,
      // The three missing, read again.
      reads: 3,
    });
    expect(report.failed).toEqual([]);
    // Not asked (a later leg): no check, no listing of the files.
    expect((await run(m, t)).descriptions).toBeUndefined();
  });

  it('removes an old file no job owns, if it is still the file listed', async () => {
    const m = memory();
    m.at(LONG_AGO);
    // A board key may hold a slash: the job ID is the last part.
    for (const n of ['1', '2', '3', '4']) m.set(file(n), 'text');
    m.set(file('5', 'workday:acme/careers'), 'text');
    m.at(new Date(NOW.getTime() - 3_600_000));
    // Written an hour ago: a visit stores the text just before its item.
    m.set(file('6'), 'text');
    m.at(NOW);
    // 1 open, 2 closed (its item is still there): both owned.
    const t = table(fetched('1'), closed('2', { detail: { state: 'fetched' } }), fetched('7'));
    // Before the removals, 4 is written again (a visit stored its text anew).
    m.interruptRemove(async () => {
      m.set(file('4'), 'new text');
    });
    const report = await run(m, t, { checkDescriptions: true, massDescriptionRemovals: true });
    expect(report.descriptions).toMatchObject({
      files: 6,
      orphans: 3,
      removed: 2,
      kept: 1,
      left: 0,
    });
    expect(m.objects.has(file('1'))).toBe(true);
    expect(m.objects.has(file('2'))).toBe(true);
    expect(m.objects.has(file('3'))).toBe(false);
    expect(m.objects.get(file('4'))?.text).toBe('new text');
    expect(m.objects.has(file('5', 'workday:acme/careers'))).toBe(false);
    expect(m.objects.has(file('6'))).toBe(true);
    expect(report.descriptions?.missing).toBe(1);
    // A job of a board whose key holds a slash owns its file: kept, and not missing.
    const slashed = job('8', { boardKey: 'workday:acme/careers', detail: { state: 'fetched' } });
    m.at(LONG_AGO);
    m.set(descriptionKey(slashed.boardKey, slashed.jobId), 'text');
    m.at(NOW);
    const again = await run(m, table(slashed), {
      checkDescriptions: true,
      massDescriptionRemovals: true,
    });
    expect(again.descriptions).toMatchObject({ missing: 0 });
    expect(m.objects.has(descriptionKey(slashed.boardKey, slashed.jobId))).toBe(true);
  });

  it('counts a missing file only for an open job still there when read again', async () => {
    const m = memory();
    // 1: deleted since the pass (its file removed by the publisher); 2: closed; 3: missing.
    const t = table(fetched('1'), closed('2', { detail: { state: 'fetched' } }), fetched('3'));
    const getJobs = t.jobs.getJobs;
    t.jobs.getJobs = async (keys) =>
      (await getJobs(keys)).filter((item) => (item as CatalogJob).jobId !== id('1'));
    const report = await run(m, t, { checkDescriptions: true });
    expect(report.descriptions).toMatchObject({
      missing: 1,
      examples: [`greenhouse:acme/${id('3')}`],
      // Both read again, counted in the run's reads.
      reads: 2,
    });
    // On top of what the rest of the run read (the same run, on a store as it was).
    expect(report.reads - (await run(memory(), t)).reads).toBe(2);
    // Not read again (the table not answering): counted as the pass saw them, and said.
    t.jobs.getJobs = async () => {
      throw new Error('throttled');
    };
    const unread = await run(m, t, { checkDescriptions: true });
    // Not read again: not counted as missing, said apart, and no failure of the run for it.
    expect(unread.descriptions).toMatchObject({ missing: 0, unconfirmed: 2 });
    expect(unread.failed.filter((why) => why.startsWith('descriptions'))).toEqual([]);
    // And orphans not read again: not removed, each counted.
    m.at(LONG_AGO);
    for (const n of ['o1', 'o2', 'o3']) m.set(file(n), 'text');
    m.at(NOW);
    const held = await run(m, t, { checkDescriptions: true, massDescriptionRemovals: true });
    expect(held.failed).toContain(
      'descriptions: 3 description file(s) not removed (1 error(s)): throttled',
    );
    expect(held.descriptions).toMatchObject({ orphans: 3, removed: 0, left: 3 });
  });

  it('holds no more orphans than a run removes, and counts them all', async () => {
    const m = memory();
    m.at(LONG_AGO);
    for (let i = 0; i < DESCRIPTIONS_REMOVED_PER_RUN + 3; i += 1) m.set(file(`o${i}`), 'text');
    m.at(NOW);
    const report = await run(m, table(job('1')), {
      checkDescriptions: true,
      massDescriptionRemovals: true,
    });
    expect(report.descriptions).toMatchObject({
      orphans: DESCRIPTIONS_REMOVED_PER_RUN + 3,
      removed: DESCRIPTIONS_REMOVED_PER_RUN,
      left: 3,
    });
  });

  it('keeps to its own time within the leg, before the files are compared', async () => {
    const m = memory();
    m.at(LONG_AGO);
    for (const n of ['o1', 'o2']) m.set(file(n), 'text');
    m.at(NOW);
    // The clock moves past the check's own time once the files are listed.
    let clock = NOW.getTime();
    const list = m.store.list;
    m.store.list = async (prefix) => {
      const all = await list(prefix);
      if (prefix === 'catalog/descriptions/') clock += DESCRIPTION_CHECK_MS;
      return all;
    };
    const t = table(fetched('1'), job('2'));
    const report = await run(m, t, {
      checkDescriptions: true,
      massDescriptionRemovals: true,
      now: () => new Date(clock),
    });
    // Listed whole (one page), then no time for the rest: the missing one unconfirmed,
    // nothing removed, and the files still compared.
    expect(report.descriptions).toMatchObject({ files: 2, unconfirmed: 1, removed: 0, left: 2 });
    expect(report.families).toBeGreaterThan(0);
  });

  it('names the first 20 jobs whose file is missing, and counts all', async () => {
    const many = Array.from({ length: 25 }, (_, i) => fetched(`m${i}`));
    const report = await run(memory(), table(...many), { checkDescriptions: true });
    expect(report.descriptions?.missing).toBe(25);
    expect(report.descriptions?.examples).toHaveLength(20);
  });

  it('removes none when most files have no job: a person looks first', async () => {
    const m = memory();
    m.at(LONG_AGO);
    const many = Array.from({ length: 60 }, (_, i) => `o${i}`);
    for (const n of many) m.set(file(n), 'text');
    m.set(file('1'), 'text');
    m.at(NOW);
    const t = table(fetched('1'));
    const report = await run(m, t, { checkDescriptions: true });
    expect(report.descriptions).toMatchObject({ files: 61, orphans: 60, removed: 0, left: 60 });
    expect(report.failed).toEqual([
      'descriptions: 60 of the 61 description files would be removed: more than a run removes unasked (a person who has looked starts a run with massDescriptionRemovals)',
    ]);
    expect(m.objects.has(file('o0'))).toBe(true);
    // More than a tenth of the files is held back too.
    const n = memory();
    n.at(LONG_AGO);
    for (let i = 0; i < 60; i += 1) n.set(file(`p${i}`), 'text');
    const owned = Array.from({ length: 400 }, (_, i) => job(`k${i}`));
    for (const j of owned) n.set(descriptionKey(j.boardKey, j.jobId), 'text');
    n.at(NOW);
    const tenth = await run(n, table(...owned), { checkDescriptions: true });
    expect(tenth.descriptions).toMatchObject({ files: 460, orphans: 60, removed: 0 });
    // The family files' flag does not lift it: its own does.
    const familyFlag = await run(m, t, { checkDescriptions: true, massRemovals: true });
    expect(familyFlag.descriptions).toMatchObject({ removed: 0, left: 60 });
    // Asked by a person: removed.
    const asked = await run(m, t, { checkDescriptions: true, massDescriptionRemovals: true });
    expect(asked.descriptions).toMatchObject({ removed: 60, left: 0 });
  });

  it('removes at most so many a run, and none once its time is up', async () => {
    const m = memory();
    m.at(LONG_AGO);
    const many = Array.from({ length: DESCRIPTIONS_REMOVED_PER_RUN + 5 }, (_, i) => `o${i}`);
    for (const n of many) m.set(file(n), 'text');
    m.at(NOW);
    const t = table(job('1'));
    const report = await run(m, t, { checkDescriptions: true, massDescriptionRemovals: true });
    expect(report.descriptions).toMatchObject({
      orphans: DESCRIPTIONS_REMOVED_PER_RUN + 5,
      removed: DESCRIPTIONS_REMOVED_PER_RUN,
      left: 5,
    });
    // Out of time after a first batch: the rest left.
    m.set(file('p1'), 'text');
    const removedBefore = m.removed.length;
    for (const n of Array.from({ length: 30 }, (_, i) => `q${i}`)) {
      m.at(LONG_AGO);
      m.set(file(n), 'text');
    }
    m.at(NOW);
    const late = await run(m, t, {
      checkDescriptions: true,
      massDescriptionRemovals: true,
      outOfTime: () => m.removed.length > removedBefore,
    });
    expect(late.descriptions).toMatchObject({ orphans: 35, removed: 20, left: 15 });
  });

  it('counts and removes nothing when the time is up while it lists', async () => {
    const m = memory();
    m.at(LONG_AGO);
    for (const n of ['o1', 'o2', 'o3']) m.set(file(n), 'text');
    m.at(NOW);
    // A page at a time: out of time after the first.
    let pages = 0;
    let listedAll = false;
    const list = m.store.list;
    m.store.list = async (prefix) => {
      const all = await list(prefix);
      if (prefix === 'catalog/descriptions/') listedAll = true;
      return all;
    };
    m.store.listPages = async function* (prefix) {
      const all = await m.store.list(prefix);
      for (let i = 0; i < all.length; i += 1) {
        pages += 1;
        yield all.slice(i, i + 1);
      }
    };
    const report = await run(m, table(fetched('1')), {
      checkDescriptions: true,
      massDescriptionRemovals: true,
      outOfTime: () => pages > 0,
    });
    expect(report.descriptions).toEqual({
      files: 1,
      missing: 0,
      examples: [],
      orphans: 0,
      removed: 0,
      kept: 0,
      left: 0,
      unlisted: true,
      reads: 0,
    });
    // Asked before the second page: it was not used.
    expect(pages).toBe(2);
    expect(m.objects.has(file('o1'))).toBe(true);
    // A listing whole in one page is used though the time is up just after it.
    delete m.store.listPages;
    listedAll = false;
    const whole = await run(m, table(fetched('1')), {
      checkDescriptions: true,
      massDescriptionRemovals: true,
      outOfTime: () => listedAll,
    });
    expect(whole.descriptions).toMatchObject({ files: 3, orphans: 3 });
  });

  it('keeps the file of an item the pass cannot read, and of a job written since the pass', async () => {
    const m = memory();
    m.at(LONG_AGO);
    for (const n of ['1', '2', '3']) m.set(file(n), 'text');
    m.at(NOW);
    const { dupKey: _dupKey, ...unreadable } = fetched('1');
    const t = table(job('9'));
    // The pass sees an item it cannot read (no `dupKey`), and not job 2 (written after it).
    const scan = t.jobs.scan;
    t.jobs.scan = async function* () {
      yield [unreadable];
      yield* scan();
    };
    const getJobs = t.jobs.getJobs;
    t.jobs.getJobs = async (keys) => [
      ...(await getJobs(keys)),
      ...keys.filter((key) => key.jobId === id('2')).map((key) => ({ ...fetched('2'), ...key })),
    ];
    const report = await run(m, t, { checkDescriptions: true, massDescriptionRemovals: true });
    expect(report.unreadable).toBe(1);
    expect(m.objects.has(file('1'))).toBe(true);
    expect(m.objects.has(file('2'))).toBe(true);
    expect(m.objects.has(file('3'))).toBe(false);
    expect(report.descriptions).toMatchObject({ orphans: 2, removed: 1, kept: 1, left: 0 });
    // A job that serves no text owns its file all the same (no read of the table needed).
    const n = memory();
    n.at(LONG_AGO);
    n.set(file('5'), 'text');
    n.at(NOW);
    const closedJob = closed('5', { detail: { state: 'not_needed' } });
    const owned = await run(n, table(closedJob), {
      checkDescriptions: true,
      massDescriptionRemovals: true,
    });
    expect(owned.descriptions).toMatchObject({ files: 1, orphans: 0, removed: 0 });
    expect(n.objects.has(file('5'))).toBe(true);
  });

  it('removes no file when the pass over the table does not finish', async () => {
    for (const how of ['throws', 'time'] as const) {
      const m = memory();
      m.at(LONG_AGO);
      for (const n of ['o1', 'o2', '1']) m.set(file(n), 'text');
      m.at(NOW);
      const t = table(fetched('1'), job('2'));
      const scan = t.jobs.scan;
      let half = false;
      t.jobs.scan = async function* () {
        for await (const page of scan()) {
          yield page.slice(0, 1);
          half = true;
          if (how === 'throws') throw new Error('scan failed');
          yield page.slice(1);
        }
      };
      await expect(
        run(m, t, {
          checkDescriptions: true,
          massDescriptionRemovals: true,
          outOfTime: () => how === 'time' && half,
        }),
      ).rejects.toThrow();
      for (const n of ['o1', 'o2', '1']) expect(m.objects.has(file(n))).toBe(true);
    }
  });

  it('leaves the check to next week when the time is up before it', async () => {
    const m = memory();
    const t = table(fetched('1'));
    // Once the pass is over.
    let passed = false;
    const scan = t.jobs.scan;
    t.jobs.scan = async function* () {
      yield* scan();
      passed = true;
    };
    const report = await run(m, t, { checkDescriptions: true, outOfTime: () => passed });
    expect(report.descriptionsUnchecked).toBe(true);
    expect(report.descriptions).toBeUndefined();
  });

  it('says a failed removal, and goes on with the files', async () => {
    const m = memory();
    m.at(LONG_AGO);
    m.set(file('3'), 'text');
    m.at(NOW);
    const removeIf = m.store.removeIf;
    m.store.removeIf = async (key, version) => {
      if (key.startsWith('catalog/descriptions/')) throw new Error('S3 is not answering');
      return removeIf(key, version);
    };
    const report = await run(m, table(job('1')), {
      checkDescriptions: true,
      massDescriptionRemovals: true,
    });
    expect(report.failed).toEqual([
      'descriptions: 1 description file(s) not removed (1 error(s)): S3 is not answering',
    ]);
    // Not removed: still there, said as left.
    expect(report.descriptions).toMatchObject({ removed: 0, left: 1 });
    // The files were repaired all the same.
    expect(report.written).toBeGreaterThan(0);
  });
});
