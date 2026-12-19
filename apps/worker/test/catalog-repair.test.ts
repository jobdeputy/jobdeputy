import type { RepairDeps, RepairReport, RepairStore } from '@jobdeputy/catalog';
import type { CatalogJob } from '@jobdeputy/db';
import { CATALOG_OFF, CATALOG_REPAIR_LOGGED } from '@jobdeputy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  atTheFiles,
  EMAIL_LISTED,
  goOnOf,
  handOverOf,
  legClaim,
  legOf,
  massDescriptionRemovalsOf,
  massRemovalsOf,
  type NextLeg,
  onceALeg,
  REPAIR_LEG_ALREADY_RUN,
  REPAIR_LEG_UNCLAIMED,
  REPAIR_LEGS,
  REPAIR_LEGS_CLAIMED,
  REPAIR_SCAN_SEGMENTS,
  RepairFailedError,
  repairEmail,
  runRepair,
  skippedLegEmail,
  skippedLegLine,
  startOf,
  whileSwitchedOn,
} from '../src/catalog-repair.js';

const NOW = new Date('2026-12-13T14:20:00.000Z');

const report = (over: Partial<RepairReport> = {}): RepairReport => ({
  scanned: 120,
  open: 100,
  published: 90,
  unreadable: 0,
  manifests: 3,
  families: 12,
  files: 12,
  reads: 0,
  mended: { missing: 0, behind: 0, misplaced: 0, left: 0, other_life: 0 },
  real: 0,
  examples: [],
  rebuilt: [],
  rebuiltJobs: 0,
  unbuilt: [],
  resharded: [],
  reshardLeft: [],
  markedLeft: [],
  orphans: 0,
  archived: 0,
  archiveLate: 0,
  archiveLeft: 0,
  written: 0,
  retries: 0,
  failed: [],
  ...over,
});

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

/** A table and a bucket in memory. */
function deps(jobs: CatalogJob[], over: Partial<RepairStore> = {}): RepairDeps {
  const objects = new Map<string, { text: string; version: string }>();
  let writes = 0;
  return {
    store: {
      get: async (key) => objects.get(key),
      put: async (key, text, version) => {
        if (objects.get(key)?.version !== version) return false;
        writes += 1;
        objects.set(key, { text, version: `v${writes}` });
        return true;
      },
      removeIf: async (key, version) =>
        objects.get(key)?.version === version && objects.delete(key),
      list: async (prefix) =>
        [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })),
      ...over,
    },
    jobs: {
      scan: async function* () {
        yield jobs;
      },
      getJobs: async (keys) => jobs.filter((j) => keys.some((key) => key.jobId === j.jobId)),
    },
    now: () => NOW,
  };
}

/** What the run logged, as parsed lines. */
function logLines() {
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  return () =>
    [...out.mock.calls, ...err.mock.calls, ...logged.mock.calls, ...info.mock.calls]
      .map(([line]) => {
        try {
          return JSON.parse(String(line)) as Record<string, unknown>;
        } catch {
          return {};
        }
      })
      .filter((line) => line.message === CATALOG_REPAIR_LOGGED);
}

afterEach(() => vi.restoreAllMocks());

describe('the weekly repair’s email (#382)', () => {
  it('says nothing when the files were what the table says', () => {
    expect(repairEmail('jobdeputy-dev-iad', report())).toBeUndefined();
    // What was put right for changes still on their way is no news either.
    expect(
      repairEmail(
        'jobdeputy-dev-iad',
        report({ mended: { ...report().mended, behind: 4 }, written: 2 }),
      ),
    ).toBeUndefined();
  });

  it('tells real differences, by kind, with the first of them', () => {
    const email = repairEmail(
      'jobdeputy-prod-iad',
      report({
        real: 3,
        mended: { missing: 2, behind: 0, misplaced: 0, left: 5, other_life: 0 },
        examples: ['missing ats:greenhouse:acme:1', 'left ats:greenhouse:acme:2'],
      }),
    );
    expect(email?.subject).toBe(
      '[jobdeputy-prod-iad] Catalog repair: 3 jobs were not in step with the table',
    );
    expect(email?.text).toContain('- 2 open jobs that were in no file');
    expect(email?.text).toContain('- 5 lines of jobs that are closed, moved or gone');
    expect(email?.text).not.toContain('older than the job');
    expect(email?.text).toContain('- missing ats:greenhouse:acme:1');
    expect(email?.text).toContain('3 countries and fields, 12 families, 12 files');
    expect(email?.text).toContain('docs/runbooks/alarms.md');
  });

  it('tells a file that was built again, a run that stopped early, and what failed', () => {
    const rebuilt = repairEmail(
      's',
      report({ rebuilt: ['catalog/snapshots/v1/us/it/software/1-0.jsonl.gz'], rebuiltJobs: 40 }),
    );
    expect(rebuilt?.subject).toBe('[s] Catalog repair: 1 files were built again');
    expect(rebuilt?.text).toContain('- catalog/snapshots/v1/us/it/software/1-0.jsonl.gz');
    expect(rebuilt?.text).toContain('40 jobs were put back');
    const early = repairEmail('s', report({ partial: 'time', stoppedAt: 'us/it' }));
    expect(early).toMatchObject({
      subject: '[s] Catalog repair: the run stopped early',
      text: expect.stringContaining('its time was up'),
    });
    expect(early?.text).toContain('{"from":"us/it"}');
    expect(repairEmail('s', report({ partial: 'reads' }))?.text).toContain(
      'as many jobs one by one as a run may',
    );
    const failed = repairEmail(
      's',
      report({ real: 2, failed: ['gb/it: Not a snapshot manifest'] }),
    );
    expect(failed?.subject).toBe('[s] Catalog repair: 1 could not be repaired');
    expect(failed?.text).toContain('- gb/it: Not a snapshot manifest');
    expect(failed?.text).not.toContain('were removed');
    // A file removed and not written again is said as that, not as built again.
    const key = 'catalog/snapshots/v1/us/it/software/1-0.jsonl.gz';
    const unbuilt = repairEmail(
      's',
      report({ failed: ['us/it: S3 is not answering'], unbuilt: [key] }),
    );
    expect(unbuilt?.text).toContain('the new file could not be written');
    expect(unbuilt?.text).toContain(`- ${key}`);
    expect(unbuilt?.text).not.toContain('built again from the table');
  });

  it('says when the archive of closed jobs came late, or has days left', () => {
    const late = repairEmail('s', report({ archiveLate: 2 }));
    expect(late?.subject).toBe('[s] Catalog repair: the archive of closed jobs came 2 day(s) late');
    expect(late?.text).toContain('came late: 2 day(s) began before any run had covered them');
    const left = repairEmail('s', report({ partial: 'time', stoppedAt: 'ae/it', archiveLeft: 5 }));
    expect(left?.subject).toBe('[s] Catalog repair: the run stopped early');
    expect(left?.text).toContain('has 5 day(s) left to do.');
    // A failed archive step: the failure, and which days are left.
    const failed = repairEmail(
      's',
      report({
        failed: ['archive: S3 is not answering'],
        archiveLeft: 5,
        archiveNext: '2026-12-20',
      }),
    );
    expect(failed?.subject).toBe('[s] Catalog repair: 1 could not be repaired');
    expect(failed?.text).toContain('- archive: S3 is not answering');
    expect(failed?.text).toContain('has 5 day(s) left to do, from 2026-12-20.');
    // Days left with nothing else to say (no family was left to compare) are still said.
    expect(repairEmail('s', report({ archiveLeft: 3 }))?.subject).toBe(
      '[s] Catalog repair: the archive of closed jobs has days left to do',
    );
    // An archive that only did its days is nothing to tell.
    expect(repairEmail('s', report({ archived: 40 }))).toBeUndefined();
  });

  it('lists only the first of very many files or failures', () => {
    const many = Array.from(
      { length: EMAIL_LISTED + 12 },
      (_, i) => `gb/f${i}: ${'x'.repeat(900)}`,
    );
    const email = repairEmail('s', report({ failed: many, rebuilt: many, unbuilt: many }));
    expect(email?.text.match(/^- and 12 more$/gm)).toHaveLength(3);
    expect(email?.text.match(/^- gb\/f/gm)).toHaveLength(3 * EMAIL_LISTED);
    // Far under what a topic takes (256 KB).
    expect(email?.text.length).toBeLessThan(40_000);
  });

  it('keeps the subject within what an email topic takes', () => {
    const email = repairEmail('x'.repeat(120), report({ partial: 'time' }));
    expect(email?.subject).toHaveLength(100);
  });
});

describe('where a run by hand starts', () => {
  it('reads a country and field from the event, and nothing else', () => {
    expect(startOf({ from: 'us/it' })).toBe('us/it');
    expect(startOf({ from: 'zz/unclassified' })).toBe('zz/unclassified');
    // The schedule's own event names no place.
    for (const event of [undefined, null, {}, { source: 'aws.events' }]) {
      expect(startOf(event)).toBeUndefined();
    }
    // A mistyped place is not taken for none.
    for (const event of [{ from: 7 }, { from: 'us' }, { from: 'US/it' }, { from: '../x/y' }]) {
      expect(() => startOf(event)).toThrow('no country and field');
    }
  });
});

describe('the catalog’s switch (shared stacks)', () => {
  it('does nothing while the catalog is off, and says so in the log', async () => {
    const lines = logLines();
    const run = vi.fn(async () => 'ran');
    expect(await whileSwitchedOn(async () => CATALOG_OFF, run)).toEqual({
      skipped: 'switched_off',
    });
    expect(run).not.toHaveBeenCalled();
    expect(lines()).toMatchObject([{ message: CATALOG_REPAIR_LOGGED, skipped: 'switched_off' }]);
  });

  it('runs while it is on, and where there is no switch to read', async () => {
    const run = vi.fn(async () => 'ran');
    expect(await whileSwitchedOn(async () => ({ ...CATALOG_OFF, enabled: true }), run)).toBe('ran');
    expect(await whileSwitchedOn(undefined, run)).toBe('ran');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('fails, and does not run, when the switches cannot be read', async () => {
    const run = vi.fn(async () => 'ran');
    const unreadable = async () => {
      throw new Error('The catalog switches could not be read');
    };
    await expect(whileSwitchedOn(unreadable, run)).rejects.toThrow('could not be read');
    expect(run).not.toHaveBeenCalled();
  });

  it('says a last leg stopped in the shard step left a count to change, not files uncompared', () => {
    const shards = report({
      partial: 'time',
      stoppedAt: 'us/it',
      stoppedFamily: 'software',
      stoppedIn: 'shards',
    });
    const email = repairEmail('s', shards, { run: '2026-12-13T14:20:00.000Z', leg: REPAIR_LEGS });
    expect(email?.text).toContain(
      'The run stopped before it had changed every shard count its families need (their files were compared): its time was up, and this was the last of the',
    );
    expect(email?.text).toContain('"shards":true');
  });

  it('takes mass removals only from an event that says so', () => {
    expect(massRemovalsOf({ massRemovals: true })).toBe(true);
    for (const event of [undefined, null, {}, { massRemovals: 'true' }, { massRemovals: 1 }]) {
      expect(massRemovalsOf(event)).toBe(false);
    }
  });

  it('takes mass removals of description files only from their own flag', () => {
    expect(massDescriptionRemovalsOf({ massDescriptionRemovals: true })).toBe(true);
    for (const event of [undefined, {}, { massRemovals: true }, { massDescriptionRemovals: 1 }]) {
      expect(massDescriptionRemovalsOf(event)).toBe(false);
    }
  });
});

describe('a run of the weekly repair (#382)', () => {
  it('logs one line with its report and emails nothing when nothing was wrong', async () => {
    const lines = logLines();
    const send = vi.fn(async () => {});
    const done = await runRepair(deps([]), 'jobdeputy-dev-iad', send);
    expect(done).toMatchObject({ scanned: 0, real: 0, failed: [] });
    expect(send).not.toHaveBeenCalled();
    expect(lines()).toMatchObject([{ level: 'INFO', scanned: 0, manifests: 0 }]);
  });

  it('puts right what differs and emails the differences that are real', async () => {
    const lines = logLines();
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    const done = await runRepair(deps([job('1'), job('2')]), 'jobdeputy-dev-iad', send);
    expect(done).toMatchObject({ real: 2, written: 1, mended: { missing: 2 } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].subject).toBe(
      '[jobdeputy-dev-iad] Catalog repair: 2 jobs were not in step with the table',
    );
    const [line] = lines();
    expect(line).toMatchObject({ level: 'INFO', real: 2, published: 2, written: 1 });
    // The counts the daily report reads come before the report's lists: Logs Insights reads
    // only a line's first 200 fields.
    const keys = Object.keys(line ?? {});
    expect(line).toMatchObject({ rebuiltFiles: 0, unbuiltFiles: 0 });
    for (const count of ['real', 'written', 'rebuiltFiles', 'unbuiltFiles']) {
      for (const list of ['examples', 'rebuilt', 'unbuilt', 'failed']) {
        expect(keys.indexOf(count), `${count} before ${list}`).toBeLessThan(keys.indexOf(list));
        expect(keys.indexOf(count)).toBeGreaterThan(-1);
      }
    }
  });

  it('sends no email where there is no topic, and still repairs', async () => {
    logLines();
    const done = await runRepair(deps([job('1')]), 'jobdeputy-dev-pr1-iad', undefined);
    expect(done).toMatchObject({ real: 1, written: 1 });
  });

  it('logs an error, emails and throws when a country and field could not be repaired', async () => {
    const lines = logLines();
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    const broken = deps([job('1')], {
      put: async () => {
        throw new Error('S3 is not answering');
      },
    });
    const run = runRepair(broken, 'jobdeputy-dev-iad', send);
    await expect(run).rejects.toThrow(RepairFailedError);
    await expect(run).rejects.toThrow('us/it: S3 is not answering');
    // With S3 down the archive of closed jobs fails too, and is named with the rest.
    expect(send.mock.calls[0]?.[0].subject).toContain('2 could not be repaired');
    expect(lines()).toMatchObject([
      {
        level: 'ERROR',
        failed: ['archive: S3 is not answering', 'us/it: S3 is not answering'],
      },
    ]);
  });

  it('throws when only the archive of closed jobs failed: the files are repaired', async () => {
    logLines();
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    const fine = deps([job('1')]);
    const put = fine.store.put;
    fine.store.put = async (key, text, version) => {
      if (key.startsWith('catalog/archive/')) throw new Error('Access Denied');
      return put(key, text, version);
    };
    const run = runRepair(fine, 'jobdeputy-dev-iad', send);
    await expect(run).rejects.toThrow('archive: Access Denied');
    expect(send.mock.calls[0]?.[0].subject).toContain('1 could not be repaired');
    expect(send.mock.calls[0]?.[0].text).toContain('- archive: Access Denied');
  });

  it('throws what the pass over the table throws, with nothing logged as a report', async () => {
    const lines = logLines();
    const broken = deps([]);
    broken.jobs.scan = () => {
      throw new Error('throttled');
    };
    await expect(runRepair(broken, 's', undefined)).rejects.toThrow('throttled');
    expect(lines()).toEqual([]);
  });
});

describe('the legs of a run (#382)', () => {
  const RUN = '2026-12-13T14:20:00.000Z';
  const closedSoon = job('9', {
    closedAt: '2026-12-01T10:00:00.000Z',
    ttl: Date.parse('2026-12-15T10:00:00.000Z') / 1000,
    rev: 2,
  });
  /** A run whose time is up once it comes to the files: after the pass and the archive. */
  function outOfTimeAtTheFiles(jobs: CatalogJob[], over: Partial<RepairDeps> = {}) {
    const d = deps(jobs);
    const archive = () => d.store.list('catalog/archive/');
    const files = atTheFiles(d.store);
    return { d: { ...d, store: files.store, outOfTime: files.reached, ...over }, archive };
  }
  const TWO = [job('1', { countries: ['GB'] }), job('2')];
  /** A later leg from `gb/it` that compares it, and whose time is up when it comes to `us/it`. */
  function outOfTimeAtUs(jobs: CatalogJob[], over: Partial<RepairDeps> = {}) {
    const d = deps(jobs);
    const archive = () => d.store.list('catalog/archive/');
    let atUs = false;
    const get = d.store.get;
    d.store.get = async (key) => {
      if (key.includes('/us/')) atUs = true;
      return get(key);
    };
    return { d: { ...d, from: 'gb/it', outOfTime: () => atUs, ...over }, archive };
  }

  it('lets the deployed test hand its files to a second leg, only when its event says so', async () => {
    expect(handOverOf({ from: 'zz/unclassified', handOver: true })).toBe(true);
    for (const event of [undefined, null, {}, { handOver: 'true' }, { handOver: 1 }, 'x']) {
      expect(handOverOf(event)).toBe(false);
    }
    // The store is the same store; it only says when the files' listing was asked for.
    const d = deps([]);
    await d.store.put('catalog/snapshots/v1/a', 'text', undefined);
    const files = atTheFiles(d.store);
    expect(await files.store.get('catalog/snapshots/v1/a')).toMatchObject({ text: 'text' });
    expect(await files.store.put('catalog/snapshots/v1/b', 'more', undefined)).toBe(true);
    expect(await files.store.removeIf('catalog/snapshots/v1/b', 'v2')).toBe(true);
    expect(files.reached()).toBe(false);
    expect(await files.store.list('catalog/snapshots/v1/')).toEqual([
      { key: 'catalog/snapshots/v1/a' },
    ]);
    expect(files.reached()).toBe(true);
  });

  it('reads the table in four parts, and takes at most four legs', () => {
    expect(REPAIR_SCAN_SEGMENTS).toBe(4);
    expect(REPAIR_LEGS).toBe(4);
  });

  it('starts a run from the schedule’s or a person’s event, and a later leg only from the function’s own', () => {
    for (const event of [undefined, null, {}, { from: 'us/it' }, { massRemovals: true }, 'x']) {
      expect(legOf(event, NOW)).toEqual({ run: RUN, leg: 1 });
    }
    // A person may name the family to go on at, with the place.
    expect(legOf({ from: 'us/it', family: 'data-ml' }, NOW)).toEqual({
      run: RUN,
      leg: 1,
      family: 'data-ml',
    });
    const later = { from: 'us/it', run: RUN, leg: 2, reads: 0 };
    expect(legOf(later, new Date(0))).toEqual({ run: RUN, leg: 2, reads: 0 });
    // Gone on in the shard-count step: only with a family, and only `true`.
    expect(legOf({ ...later, family: 'data-ml', shards: true }, NOW)).toMatchObject({
      family: 'data-ml',
      shards: true,
    });
    expect(() => legOf({ ...later, shards: true }, NOW)).toThrow('"shards"');
    expect(() => legOf({ ...later, family: 'data-ml', shards: 'yes' }, NOW)).toThrow('"shards"');
    expect(
      legOf({ ...later, family: 'software', reads: 120, archived: true }, new Date(0)),
    ).toEqual({ run: RUN, leg: 2, family: 'software', reads: 120, archived: true });
    expect(legOf({ ...later, leg: REPAIR_LEGS }, NOW).leg).toBe(REPAIR_LEGS);
    for (const event of [
      { ...later, leg: 1 },
      { ...later, leg: REPAIR_LEGS + 1 },
      { ...later, leg: 2.5 },
      { ...later, leg: '2' },
      { from: 'us/it', leg: 2, reads: 0 },
      { ...later, run: 'yesterday' },
      { from: 'us/it', run: RUN, reads: 0 },
      { run: RUN, leg: 2, reads: 0 },
      { from: 'us/it', run: RUN, leg: 2 },
      { ...later, reads: -1 },
      { ...later, reads: 1.5 },
      { ...later, reads: '3' },
      { ...later, archived: false },
      { ...later, archived: 'yes' },
      { ...later, totals: { real: -1, written: 0, rebuilt: 0, unbuilt: 0, failed: 0 } },
      { ...later, totals: { real: 1.5 } },
      { ...later, totals: [1, 2] },
      { ...later, totals: 'all' },
      { ...later, lateTold: false },
    ]) {
      expect(() => legOf(event, NOW), JSON.stringify(event)).toThrow('no later leg of a run');
    }
    // Totals a deploy between two legs changed: a count missing is none, one unknown is let be.
    expect(legOf({ ...later, totals: { real: 1, orphans: 4 } }, NOW).totals).toEqual({
      real: 1,
      written: 0,
      rebuilt: 0,
      unbuilt: 0,
      failed: 0,
    });
    expect(legOf({ ...later, lateTold: true }, NOW).lateTold).toBe(true);
    for (const event of [
      { family: 'software' },
      { from: 'us/it', family: 'Software' },
      { from: 'us/it', family: '' },
      { from: 'us/it', family: '../x' },
      { from: 'us/it', family: 3 },
      { ...later, family: 'a'.repeat(61) },
    ]) {
      expect(() => legOf(event, NOW), JSON.stringify(event)).toThrow('"family" is no family');
    }
  });

  it('starts the next leg itself when its time is up, and emails nothing for that alone', async () => {
    const lines = logLines();
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    const next = vi.fn(async (_event: NextLeg) => {});
    const { d } = outOfTimeAtTheFiles(TWO);
    const done = await runRepair(d, 'jobdeputy-dev-iad', send, undefined, next);
    expect(done).toMatchObject({ partial: 'time', stoppedAt: 'gb/it', failed: [] });
    // The family it stopped at, the reads so far, and the archive done.
    expect(next.mock.calls).toEqual([
      [
        {
          from: 'gb/it',
          family: 'software',
          run: RUN,
          leg: 2,
          reads: 0,
          archived: true,
          lateTold: true,
          totals: { real: 0, written: 0, rebuilt: 0, unbuilt: 0, failed: 0 },
        },
      ],
    ]);
    expect(send).not.toHaveBeenCalled();
    expect(lines()).toMatchObject([
      { level: 'INFO', run: RUN, leg: 1, goesOn: true, partial: 'time', stoppedAt: 'gb/it' },
    ]);
  });

  it('goes on as a later leg: the run’s name and what a person allowed it are kept, the archive is not done again', async () => {
    const lines = logLines();
    const next = vi.fn(async (_event: NextLeg) => {});
    const { d, archive } = outOfTimeAtUs([...TWO, closedSoon], { massRemovals: true });
    await runRepair(
      d,
      's',
      undefined,
      { run: RUN, leg: 2, family: 'analytics', reads: 7, archived: true },
      next,
    );
    expect(next.mock.calls).toEqual([
      [
        {
          from: 'us/it',
          family: 'software',
          run: RUN,
          leg: 3,
          // It compared gb/it: one job read, and its file written.
          reads: 8,
          archived: true,
          totals: { real: 1, written: 1, rebuilt: 0, unbuilt: 0, failed: 0 },
          massRemovals: true,
        },
      ],
    ]);
    expect(await archive()).toEqual([]);
    expect(lines()).toMatchObject([{ run: RUN, leg: 2, goesOn: true, archived: 0 }]);
    // The first leg does archive.
    const first = outOfTimeAtTheFiles([...TWO, closedSoon]);
    await runRepair(first.d, 's', undefined, { run: RUN, leg: 1 }, next);
    expect(await first.archive()).not.toEqual([]);
    // A later leg handed an archive not done does it, and hands it on as done.
    next.mockClear();
    const owed = outOfTimeAtTheFiles([...TWO, closedSoon], { from: 'gb/it' });
    await runRepair(owed.d, 's', undefined, { run: RUN, leg: 2, reads: 0 }, next);
    expect(await owed.archive()).not.toEqual([]);
    expect(next.mock.calls[0]?.[0]).toMatchObject({ leg: 3, archived: true });
  });

  it('hands a failed archive on as done for the run, told once', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    // The archive's days fail to be written: the leg goes on, and the next one archives.
    const d = deps(TWO, {
      put: async (key, text, version) => {
        if (key.startsWith('catalog/archive/')) throw new Error('S3 is not answering');
        return deps(TWO).store.put(key, text, version);
      },
    });
    let atFiles = false;
    const list = d.store.list;
    d.store.list = async (prefix) => {
      atFiles = true;
      return list(prefix);
    };
    const closing = deps([...TWO, closedSoon]);
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    await expect(
      runRepair({ ...d, jobs: closing.jobs, outOfTime: () => atFiles }, 's', send, undefined, next),
    ).rejects.toThrow(RepairFailedError);
    // Its email promises no next leg will do the archive's days, and asks a person.
    const text = send.mock.calls[0]?.[0].text ?? '';
    expect(text).not.toContain('which also does');
    expect(text).toContain('run it again by hand soon');
    // A failed archive is told by this leg, and not tried again by every leg after it.
    expect(next.mock.calls[0]?.[0]).toMatchObject({ leg: 2, from: 'gb/it', archived: true });
    // Its marker was read, so how late the archive was is told: not by the next leg again.
    expect(next.mock.calls[0]?.[0]).toMatchObject({ lateTold: true });
  });

  it('hands on an archive whose time ran out; one whose marker could not be read is done', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    // Out of time before the archive's first day: nothing done, so no next leg.
    let none = 0;
    await runRepair(
      { ...deps([...TWO, closedSoon]), outOfTime: () => ++none > 1 },
      's',
      undefined,
      undefined,
      next,
    );
    expect(next).not.toHaveBeenCalled();
    // Out of time after the archive's first day, with no failure: days are left.
    let asked = 0;
    const late = await runRepair(
      { ...deps([...TWO, closedSoon]), outOfTime: () => ++asked > 2 },
      's',
      undefined,
      undefined,
      next,
    );
    expect(late).toMatchObject({ partial: 'time', failed: [] });
    expect(late.archiveLeft).toBeGreaterThan(0);
    expect(next.mock.calls[0]?.[0]).not.toHaveProperty('archived');
    // The marker could not be read: the days were done, and the next leg reads it again.
    next.mockClear();
    const d = deps([...TWO, closedSoon]);
    const get = d.store.get;
    d.store.get = async (key) => {
      if (key === 'catalog/archive/expiring-through.json') throw new Error('S3 is not answering');
      return get(key);
    };
    let atFiles = false;
    const list = d.store.list;
    d.store.list = async (prefix) => {
      atFiles = true;
      return list(prefix);
    };
    const unread = runRepair({ ...d, outOfTime: () => atFiles }, 's', undefined, undefined, next);
    await expect(unread).rejects.toThrow('archive: S3 is not answering');
    expect(next.mock.calls[0]?.[0]).toMatchObject({ leg: 2, archived: true });
    expect(next.mock.calls[0]?.[0]).not.toHaveProperty('lateTold');
  });

  it('goes on at the family it is handed, in the place it is handed', async () => {
    const lines = logLines();
    const three = [
      job('1', { family: 'analytics' }),
      job('2', { family: 'data' }),
      job('3', { family: 'software' }),
    ];
    const done = await runRepair({ ...deps(three), from: 'us/it' }, 's', undefined, {
      run: RUN,
      leg: 2,
      family: 'data',
      reads: 0,
      archived: true,
    });
    expect(done).toMatchObject({ families: 2, reads: 2 });
    expect(lines()).toMatchObject([{ leg: 2, families: 2 }]);
    // Without a place, a family named alone is nothing to go on at.
    const all = await runRepair(deps(three), 's', undefined, {
      run: RUN,
      leg: 2,
      family: 'data',
      reads: 0,
      archived: true,
    });
    expect(all.families).toBe(3);
  });

  it('logs the run’s totals over its legs, and hands them on', async () => {
    const lines = logLines();
    const next = vi.fn(async (_event: NextLeg) => {});
    const so = { real: 3, written: 2, rebuilt: 1, unbuilt: 1, failed: 1 };
    const { d } = outOfTimeAtUs(TWO);
    const done = await runRepair(
      d,
      's',
      undefined,
      { run: RUN, leg: 2, reads: 0, archived: true, totals: so },
      next,
    );
    const own = { real: done.real, written: done.written };
    expect(lines()[0]).toMatchObject({
      runReal: 3 + own.real,
      runWritten: 2 + own.written,
      runRebuilt: 1 + done.rebuilt.length,
      runUnbuilt: 1 + done.unbuilt.length,
      runFailed: 1,
    });
    expect(next.mock.calls[0]?.[0].totals).toEqual({
      real: 3 + own.real,
      written: 2 + own.written,
      rebuilt: 1 + done.rebuilt.length,
      unbuilt: 1 + done.unbuilt.length,
      failed: 1,
    });
    // A first leg starts from nothing.
    await runRepair(deps(TWO), 's', undefined);
    expect(lines()[1]).toMatchObject({ runReal: 2, runFailed: 0 });
  });

  it('gives the event to go on by hand with what a person allowed the run', async () => {
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    const { d } = outOfTimeAtTheFiles(TWO, { from: 'gb/it', massRemovals: true });
    await runRepair(d, 's', send, { run: RUN, leg: REPAIR_LEGS, reads: 0, archived: true });
    expect(send.mock.calls[0]?.[0].text).toContain(
      'with the event {"from":"gb/it","family":"software","massRemovals":true}',
    );
  });

  it('starts no next leg when this one got nowhere, and asks a person', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    // Handed `gb/it` at `software`, and out of time there again, with the archive done.
    const { d } = outOfTimeAtTheFiles(TWO, { from: 'gb/it' });
    const done = await runRepair(
      d,
      's',
      send,
      { run: RUN, leg: 2, family: 'software', reads: 0, archived: true },
      next,
    );
    expect(done).toMatchObject({ partial: 'time', stoppedAt: 'gb/it', stoppedFamily: 'software' });
    expect(next).not.toHaveBeenCalled();
    // Handed a done archive: the email does not say none of it was done.
    expect(send.mock.calls[0]?.[0].text).toContain(
      'this leg stopped where it began: the next would do the same',
    );
    // Stopped in the shard-count step: the event to go on by hand says so.
    const counting = report({
      partial: 'time',
      stoppedAt: 'gb/it',
      stoppedFamily: 'analytics',
      stoppedIn: 'shards',
    });
    expect(repairEmail('s', counting, { run: RUN, leg: REPAIR_LEGS })?.text).toContain(
      'with the event {"from":"gb/it","family":"analytics","shards":true}',
    );
    // A leg that had the archive to do says it did none of it; one with none to do does not.
    expect(
      repairEmail('s', report({ partial: 'time', stoppedAt: 'gb/it' }), {
        run: RUN,
        leg: 1,
        stoppedFor: 'nowhere',
      })?.text,
    ).not.toContain('no day of the archive');
    const stuck = report({ partial: 'time', stoppedAt: 'gb/it', archiveLeft: 2 });
    expect(repairEmail('s', stuck, { run: RUN, leg: 1, stoppedFor: 'nowhere' })?.text).toContain(
      'this leg stopped where it began, with no day of the archive done: the next',
    );
    expect(send.mock.calls[0]?.[0].text).toContain('Run it again by hand');
  });

  it('goes on with the archive at the first day the leg before did not get to', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    // One closed job expires today, the run's first day of the archive.
    const closedToday = job('8', {
      closedAt: '2026-12-01T10:00:00.000Z',
      ttl: Date.parse('2026-12-13T20:00:00.000Z') / 1000,
      rev: 2,
    });
    // The first leg: out of time after the archive's first day.
    let asked = 0;
    const first = await runRepair(
      { ...deps([...TWO, closedToday, closedSoon]), outOfTime: () => ++asked > 2 },
      's',
      undefined,
      undefined,
      next,
    );
    expect(first.archiveLeft).toBeGreaterThan(0);
    const handed = next.mock.calls[0]?.[0];
    expect(handed?.archiveFrom).toBe(first.archiveNext);
    expect((handed?.archiveFrom ?? '') > '2026-12-13').toBe(true);
    expect(legOf(handed, NOW).archiveFrom).toBe(first.archiveNext);
    // The next leg reads no day before it.
    const d = deps([...TWO, closedToday, closedSoon]);
    const days: string[] = [];
    const put = d.store.put;
    d.store.put = async (key, text, version) => {
      if (key.startsWith('catalog/archive/') && key.includes('/expiring-')) days.push(key);
      return put(key, text, version);
    };
    const second = await runRepair(d, 's', undefined, {
      run: RUN,
      leg: 2,
      reads: 0,
      ...(handed?.archiveFrom !== undefined ? { archiveFrom: handed.archiveFrom } : {}),
    });
    expect(second.archiveLeft).toBe(0);
    const dayOf = (key: string) => key.split('/').slice(2, 4).join('-');
    expect(days.filter((key) => dayOf(key) < (handed?.archiveFrom ?? ''))).toEqual([]);
    expect(days.length).toBeGreaterThan(0);
    expect(() =>
      legOf({ from: 'us/it', run: RUN, leg: 2, reads: 0, archiveFrom: 'May 1' }, NOW),
    ).toThrow('no later leg of a run');
  });

  it('goes on in the shard-count step where a leg stopped in it, comparing nothing again', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    // gb/it: `analytics` needs a second shard, `software` is where this leg began.
    const gb = (n: string, family: string) => job(n, { countries: ['GB'], family });
    const jobs = [gb('a1', 'analytics'), gb('a2', 'analytics'), gb('a3', 'analytics')];
    const d = deps([...jobs, gb('s1', 'software')]);
    // The files first, each family in one shard.
    await runRepair(d, 's', undefined);
    // Its time is up once it has compared `software`: the shard-count step, at `analytics`,
    // stops it, and puts it back to `software`.
    let compared = false;
    const get = d.store.get;
    d.store.get = async (key) => {
      if (key.includes('/gb/it/software')) compared = true;
      return get(key);
    };
    const done = await runRepair(
      {
        ...d,
        from: 'gb/it',
        shardsFor: (n: number) => (n >= 3 ? 2 : 1),
        outOfTime: () => compared,
      },
      's',
      undefined,
      { run: RUN, leg: 2, family: 'software', reads: 0, archived: true },
      next,
    );
    expect(done).toMatchObject({
      partial: 'time',
      stoppedAt: 'gb/it',
      stoppedFamily: 'analytics',
      stoppedIn: 'shards',
    });
    expect(next.mock.calls[0]?.[0]).toMatchObject({
      from: 'gb/it',
      family: 'analytics',
      shards: true,
      leg: 3,
    });
    // The next leg compares nothing again, and changes the count.
    const event = next.mock.calls[0]?.[0] as NextLeg;
    const after = await runRepair(
      {
        ...d,
        from: event.from,
        outOfTime: () => false,
        shardsFor: (n: number) => (n >= 3 ? 2 : 1),
      },
      's',
      undefined,
      legOf(event, NOW),
    );
    expect(after.families).toBe(0);
    expect(after.resharded).toEqual(['gb/it/analytics: 1 to 2']);
  });

  it('starts no next leg after one stopped inside the family it began at', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    const d = deps(TWO);
    await runRepair(d, 's', undefined);
    // gb/it's file damaged: the leg reads it, and its time is up before it removes it.
    const shard = (await d.store.list('catalog/snapshots/v1/gb/it/'))
      .map((object) => object.key)
      .find((key) => key.endsWith('.jsonl.gz'));
    const was = await d.store.get(String(shard));
    await d.store.put(String(shard), 'not a snapshot file\n', was?.version);
    let read = false;
    const get = d.store.get;
    d.store.get = async (key) => {
      if (key === shard) read = true;
      return get(key);
    };
    const done = await runRepair(
      { ...d, from: 'gb/it', outOfTime: () => read },
      's',
      undefined,
      { run: RUN, leg: 2, family: 'software', reads: 0, archived: true },
      next,
    );
    expect(done).toMatchObject({ partial: 'time', stoppedAt: 'gb/it', stoppedFamily: 'software' });
    expect(done.families).toBe(1);
    expect(next).not.toHaveBeenCalled();
  });

  it('goes on after one that compared the family it began at and stopped counting it', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    // gb/it: `software` alone, which needs a second shard once its three jobs are counted.
    const gb = (n: string) => job(n, { countries: ['GB'], family: 'software' });
    const d = deps([gb('s1'), gb('s2'), gb('s3')]);
    await runRepair(d, 's', undefined);
    let compared = false;
    const get = d.store.get;
    d.store.get = async (key) => {
      if (key.includes('/gb/it/software')) compared = true;
      return get(key);
    };
    const done = await runRepair(
      {
        ...d,
        from: 'gb/it',
        shardsFor: (n: number) => (n >= 3 ? 2 : 1),
        outOfTime: () => compared,
      },
      's',
      undefined,
      { run: RUN, leg: 2, family: 'software', reads: 0, archived: true },
      next,
    );
    // Where it began, but in the shard-count step: the next leg counts, and compares nothing.
    expect(done).toMatchObject({ stoppedFamily: 'software', stoppedIn: 'shards', families: 1 });
    expect(next.mock.calls[0]?.[0]).toMatchObject({ family: 'software', shards: true, leg: 3 });
  });

  it('asks again for a claim refused while another write of it was in flight', async () => {
    logLines();
    const store = deps([]).store;
    // Refused twice with nothing to read back (the other write failed), then taken.
    let refused = 0;
    const put = store.put;
    const busy = {
      ...store,
      put: async (key: string, text: string, version: string | undefined) =>
        ++refused <= 2 ? false : put(key, text, version),
    };
    const run = vi.fn(async () => 'ran');
    expect(await onceALeg(busy, 'run-x/leg-2', { run: RUN, leg: 2 }, run, 'a')).toBe('ran');
    // Never taken, never read back, for the whole wait (about 6 s): an error line with the
    // event to go on with, and nothing run; not thrown (another copy may be running it).
    const never = { ...store, put: async () => false, get: async () => undefined };
    vi.useFakeTimers();
    try {
      const unclaimed = onceALeg(never, 'run-x/leg-3', { run: RUN, leg: 3, goOn: '{}' }, run, 'a');
      await vi.runAllTimersAsync();
      // Told apart from a copy that found another's claim.
      expect(await unclaimed).toEqual({ skipped: 'unclaimed' });
    } finally {
      vi.useRealTimers();
    }
    const errors = [
      ...vi.mocked(process.stdout.write).mock.calls,
      ...vi.mocked(process.stderr.write).mock.calls,
    ]
      .map(([line]) => String(line))
      .filter((line) => line.includes('could not take its claim'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(errors).toMatchObject([
      { level: 'ERROR', message: REPAIR_LEG_UNCLAIMED, leg: 3, claim: 'run-x/leg-3', goOn: '{}' },
    ]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('starts no next leg after a first leg that stopped at the first family it came to', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    // The archive is done (a later leg's), and its time is up at the first family.
    const done = await runRepair(
      outOfTimeAtTheFiles(TWO).d,
      's',
      undefined,
      { run: RUN, leg: 2, reads: 0, archived: true },
      next,
    );
    expect(done).toMatchObject({
      partial: 'time',
      startedAt: done.stoppedAt,
      startedFamily: done.stoppedFamily,
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('starts no next leg once the run’s reads are spent', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    const { d } = outOfTimeAtTheFiles(TWO, { from: 'gb/it' });
    // Out of time, but the reads it was handed are the run's all.
    const done = await runRepair(
      { ...d, maxReads: 3 },
      's',
      send,
      { run: RUN, leg: 2, reads: 3, archived: true },
      next,
    );
    expect(done.partial).toBe('time');
    expect(next).not.toHaveBeenCalled();
    expect(send.mock.calls[0]?.[0].text).toContain(
      'it had read as many jobs one by one over its legs as a run may (3)',
    );
    expect(send.mock.calls[0]?.[0].text).toContain('Run it again by hand');
  });

  it('tells a late archive once: in the first leg that could read its marker', async () => {
    const late = () => {
      const d = deps(TWO);
      // The last day any run covered: three days before the run.
      return d.store
        .put('catalog/archive/expiring-through.json', '{"through":"2026-12-10"}', undefined)
        .then(() => d);
    };
    const first = await runRepair(await late(), 's', undefined, { run: RUN, leg: 1 });
    expect(first.archiveLate).toBe(3);
    // A later leg told it already: not again.
    const told = await runRepair(await late(), 's', undefined, {
      run: RUN,
      leg: 2,
      reads: 0,
      lateTold: true,
    });
    expect(told.archiveLate).toBe(0);
    // A later leg whose leg before could not read the marker: it tells it.
    const untold = await runRepair(await late(), 's', undefined, { run: RUN, leg: 2, reads: 0 });
    expect(untold.archiveLate).toBe(3);
    // And a leg that could not read it hands on no `lateTold`.
    const next = vi.fn(async (_event: NextLeg) => {});
    const d = await late();
    const get = d.store.get;
    d.store.get = async (key) => {
      if (key === 'catalog/archive/expiring-through.json') throw new Error('S3 is not answering');
      return get(key);
    };
    let atFiles = false;
    const list = d.store.list;
    d.store.list = async (prefix) => {
      atFiles = true;
      return list(prefix);
    };
    await expect(
      runRepair({ ...d, outOfTime: () => atFiles }, 's', undefined, undefined, next),
    ).rejects.toThrow(RepairFailedError);
    expect(next.mock.calls[0]?.[0]).not.toHaveProperty('lateTold');
  });

  it('counts the jobs read one by one over the whole run, not each leg', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    // The run has read all it may: the leg stops for a person at once.
    const spent = await runRepair(
      { ...deps(TWO), maxReads: 5, from: 'gb/it' },
      's',
      send,
      { run: RUN, leg: 2, reads: 5, archived: true },
      next,
    );
    expect(spent).toMatchObject({ partial: 'reads', stoppedAt: 'gb/it', reads: 0 });
    expect(next).not.toHaveBeenCalled();
    expect(send.mock.calls[0]?.[0].text).toContain('as many jobs one by one as a run may');
    // What is left of it is this leg's.
    const left = await runRepair(
      { ...deps(TWO), maxReads: 5, from: 'gb/it' },
      's',
      undefined,
      { run: RUN, leg: 2, reads: 4, archived: true },
      next,
    );
    expect(left).toMatchObject({ partial: 'reads', reads: 1 });
    // And the next leg is told the run's reads so far.
    const goes = outOfTimeAtTheFiles(TWO, { from: 'gb/it' });
    const outOfTime = goes.d.outOfTime;
    let families = 0;
    await runRepair(
      { ...goes.d, outOfTime: () => outOfTime?.() === true && families++ > 0 },
      's',
      undefined,
      { run: RUN, leg: 2, reads: 4, archived: true },
      next,
    );
    expect(next.mock.calls[0]?.[0]).toMatchObject({ leg: 3, reads: 5 });
  });

  it('asks a person after the last leg, and when a run read too many jobs one by one', async () => {
    const lines = logLines();
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    const next = vi.fn(async (_event: NextLeg) => {});
    const { d } = outOfTimeAtTheFiles(TWO, { from: 'gb/it' });
    await runRepair(d, 's', send, { run: RUN, leg: REPAIR_LEGS }, next);
    expect(next).not.toHaveBeenCalled();
    expect(send.mock.calls[0]?.[0].subject).toBe('[s] Catalog repair: the run stopped early');
    const text = send.mock.calls[0]?.[0].text ?? '';
    expect(text).toContain(`This is leg 4 of the run that began ${RUN}`);
    expect(text).toContain(
      'its time was up, and this was the last of the 4 legs a run takes by itself.',
    );
    expect(text).toContain('with the event {"from":"gb/it","family":"software"}');
    expect(lines()[0]).not.toHaveProperty('goesOn');
    // Too many reads: a guard for a person, whatever the leg.
    const reads = vi.fn(async (_email: { subject: string; text: string }) => {});
    const cut = await runRepair({ ...deps(TWO), maxReads: 1 }, 's', reads, undefined, next);
    expect(cut.partial).toBe('reads');
    expect(next).not.toHaveBeenCalled();
    expect(reads.mock.calls[0]?.[0].text).toContain('Run it again by hand');
    // And a run without a way to start a leg is as it was before there were legs.
    const alone = vi.fn(async (_email: { subject: string; text: string }) => {});
    await runRepair(outOfTimeAtTheFiles(TWO).d, 's', alone);
    expect(alone.mock.calls[0]?.[0].text).toContain('Run it again by hand');
  });

  it('hands the dev test’s files to a second leg though it stopped where it began', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    // No archive to do (as on a stack whose marker is up to date), out of time at the files.
    // A later leg (no check of the description files): it got nowhere, so no next.
    const later = { run: RUN, leg: 2, archived: true as const };
    await runRepair(outOfTimeAtTheFiles(TWO).d, 's', undefined, later, next);
    expect(next).not.toHaveBeenCalled();
    await runRepair(outOfTimeAtTheFiles(TWO).d, 's', undefined, later, next, true);
    expect(next.mock.calls[0]?.[0]).toMatchObject({ leg: 3, from: 'gb/it' });
    // A first leg checked the description files (the snapshot's listing, not theirs, is where
    // the dev test's time is up): that is a step, and the next leg does not check them again.
    next.mockClear();
    const first = outOfTimeAtTheFiles(TWO);
    const report = await runRepair(first.d, 's', undefined, { ...later, leg: 1 }, next);
    expect(report.descriptions).toMatchObject({ files: 0, missing: 0 });
    expect(next.mock.calls[0]?.[0]).toMatchObject({ leg: 2, from: 'gb/it' });
  });

  it('goes on from a leg handed a family gone since, stopped in the shard step before it', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    const d = deps(TWO);
    // Files as the run before wrote them, then this leg: handed `zz-gone` (no such family
    // now, none after it), its time up once the pass is over, a shard change wanted.
    await runRepair(d, 's', undefined);
    let passed = false;
    const scan = d.jobs.scan;
    d.jobs.scan = async function* () {
      yield* scan();
      passed = true;
    };
    await runRepair(
      {
        ...d,
        from: 'us/it',
        outOfTime: () => passed,
        shardsFor: () => 2,
      },
      's',
      undefined,
      // As the handler has it: the family is the leg's.
      { run: RUN, leg: 2, family: 'zz-gone', archived: true },
      next,
    );
    // It stopped at `software`, in the shard step: a place of its own, so the run goes on.
    expect(next.mock.calls[0]?.[0]).toMatchObject({
      leg: 3,
      from: 'us/it',
      family: 'software',
      shards: true,
    });
  });

  it('starts no next leg its own leg would refuse: tells, and fails', async () => {
    const lines = logLines();
    const next = vi.fn(async (_event: NextLeg) => {});
    // A manifest naming a family no event may name (written by hand, say): the next leg
    // would throw on it.
    const d = deps(TWO);
    await d.store.put(
      'catalog/snapshots/v1/gb/it/manifest.json',
      JSON.stringify({
        v: 1,
        country: 'GB',
        field: 'it',
        updatedAt: NOW.toISOString(),
        families: { 'Bad Family': { seq: 1, shards: 1, jobs: 0, files: {} } },
      }),
      undefined,
    );
    let asked = 0;
    const run = runRepair(
      // Past the pass over the table: out of time at the first family.
      { ...d, outOfTime: () => ++asked > 1 },
      's',
      undefined,
      { run: RUN, leg: 1, archived: true },
      next,
      true,
    );
    await expect(run).rejects.toThrow('the next leg could not be started');
    expect(next).not.toHaveBeenCalled();
    expect(lines().at(-1)).not.toHaveProperty('goesOn');
  });

  it('goes on after passing the place it was handed, its families there all gone', async () => {
    const next = vi.fn(async (_event: NextLeg) => {});
    // Handed gb/it at a family it no longer has: out of time at the next place's first family.
    const { d } = outOfTimeAtUs(TWO);
    await runRepair(
      d,
      's',
      undefined,
      { run: RUN, leg: 2, family: 'zzz', reads: 0, archived: true },
      next,
    );
    expect(next.mock.calls[0]?.[0]).toMatchObject({ from: 'us/it', leg: 3 });
  });

  it('runs a leg once when it is started twice', async () => {
    logLines();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = deps([]).store;
    const run = vi.fn(async () => 'ran');
    const leg = { run: RUN, leg: 2, reads: 0 };
    expect(await onceALeg(store, 'run-x/leg-2', leg, run, 'a')).toBe('ran');
    // Another copy of the same leg: nothing runs, and so no next leg either.
    expect(await onceALeg(store, 'run-x/leg-2', leg, run, 'b')).toEqual({
      skipped: 'delivered_twice',
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(await store.get(`${REPAIR_LEGS_CLAIMED}run-x/leg-2.json`)).toBeDefined();
    // Said as a warning, with what a person does instead: a redriven raw event reads the same.
    const warned = [
      ...vi.mocked(process.stdout.write).mock.calls,
      ...vi.mocked(process.stderr.write).mock.calls,
      ...warn.mock.calls,
    ]
      .map(([line]) => {
        try {
          return JSON.parse(String(line)) as Record<string, unknown>;
        } catch {
          return {};
        }
      })
      .filter((line) => line.message === REPAIR_LEG_ALREADY_RUN);
    expect(warned).toMatchObject([
      { level: 'WARN', message: REPAIR_LEG_ALREADY_RUN, run: RUN, leg: 2, claim: 'run-x/leg-2' },
    ]);
    // With the event to start instead, when it is given one.
    const goOn = goOnOf('us/it', { family: 'software', shards: true }, true);
    await onceALeg(store, 'run-x/leg-2', { ...leg, goOn }, run, 'c');
    const last = [
      ...vi.mocked(process.stdout.write).mock.calls,
      ...vi.mocked(process.stderr.write).mock.calls,
      ...warn.mock.calls,
    ]
      .map(([line]) => String(line))
      .filter((line) => line.includes('already claimed'))
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .at(-1);
    expect(last).toMatchObject({ goOn });
    // Another leg is another claim.
    expect(await onceALeg(store, 'run-x/leg-3', leg, run, 'a')).toBe('ran');
  });

  it('gives the event to go on by hand from where a leg was to begin', () => {
    expect(goOnOf(undefined, {}, false)).toBe('{}');
    expect(goOnOf('us/it', { family: 'software' }, false)).toBe(
      '{"from":"us/it","family":"software"}',
    );
    expect(goOnOf('us/it', { family: 'data-ml', shards: true }, true)).toBe(
      '{"from":"us/it","family":"data-ml","shards":true,"massRemovals":true}',
    );
  });

  it('runs a leg whose claim S3 took though its answer was lost', async () => {
    logLines();
    const store = deps([]).store;
    // The write lands, but the retried write is refused: the claim read back is its own.
    const put = store.put;
    const lost = {
      ...store,
      put: async (key: string, text: string, version: string | undefined) => {
        await put(key, text, version);
        return false;
      },
    };
    const run = vi.fn(async () => 'ran');
    expect(await onceALeg(lost, 'run-x/leg-2', { run: RUN, leg: 2 }, run, 'a')).toBe('ran');
    // Another copy's claim read back: nothing runs.
    expect(await onceALeg(lost, 'run-x/leg-2', { run: RUN, leg: 2 }, run, 'b')).toEqual({
      skipped: 'delivered_twice',
    });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('names a leg so its copies claim the same file', () => {
    // A later leg by its run and number, whatever its request.
    expect(legClaim({}, { run: RUN, leg: 3 }, 'req-1')).toBe(`run-${RUN}/leg-3`);
    expect(legClaim({}, { run: RUN, leg: 3 }, 'req-2')).toBe(`run-${RUN}/leg-3`);
    // The weekly event by EventBridge's ID: the same in a twice-delivered event.
    const weekly = { source: 'aws.events', id: '7bf73129-1428-4cd3-a780-95db273d1602' };
    expect(legClaim(weekly, { run: RUN, leg: 1 }, 'req-1')).toBe(
      'event-7bf73129-1428-4cd3-a780-95db273d1602',
    );
    // Anything else by its request ID; an ID that is no ID is not used.
    expect(legClaim({ from: 'us/it' }, { run: RUN, leg: 1 }, 'req-1')).toBe('request-req-1');
    expect(legClaim({ source: 'aws.events', id: '../x' }, { run: RUN, leg: 1 }, 'r')).toBe(
      'request-r',
    );
  });

  it('logs its line, saying it goes on, before it starts the next leg', async () => {
    const lines = logLines();
    const seen: unknown[] = [];
    const next = vi.fn(async (_event: NextLeg) => {
      seen.push(...lines());
    });
    await runRepair(outOfTimeAtTheFiles(TWO).d, 's', undefined, undefined, next);
    expect(seen).toMatchObject([{ leg: 1, goesOn: true }]);
    expect(lines()).toHaveLength(1);
  });

  it('tells, and fails, when the next leg could not be started', async () => {
    const lines = logLines();
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    // The clock is the test's, so the gap between the two lines is the code's wait alone, never
    // the machine's speed (#584: on a real clock a 5 ms timer can show as 4 ms).
    vi.useFakeTimers();
    const next = vi.fn(async (_event: NextLeg) => {
      throw new Error('not allowed to start it');
    });
    const run = runRepair(outOfTimeAtTheFiles(TWO).d, 's', send, undefined, next);
    run.catch(() => {});
    try {
      await vi.runAllTimersAsync();
    } finally {
      vi.useRealTimers();
    }
    await expect(run).rejects.toThrow(RepairFailedError);
    await expect(run).rejects.toThrow('the next leg could not be started: not allowed to start it');
    const text = send.mock.calls[0]?.[0].text ?? '';
    expect(text).toContain('- the next leg could not be started: not allowed to start it');
    expect(text).toContain('with the event {"from":"gb/it","family":"software"}');
    // Its line said it goes on, before the next was asked for; the line after says it does not.
    expect(lines()).toMatchObject([
      { level: 'INFO', leg: 1, goesOn: true },
      { level: 'ERROR', leg: 1 },
    ]);
    expect(lines()[1]).not.toHaveProperty('goesOn');
    // The run's totals count it as failed: the daily report reads them.
    expect(lines()[1]).toMatchObject({ runFailed: 1 });
    // Its second line is stamped after its first, never at the same millisecond: the report
    // reads the newest.
    const [first, second] = lines().map((line) => Date.parse(String(line.timestamp)));
    expect(second).toBeGreaterThan(first ?? Number.NaN);
    // A person is told to look for the next leg first: a start may fail on its answer alone.
    expect(text).toContain(`First look in the log for a line of leg 2 of run `);
  });

  it('emails when a later leg is not started because the catalog was switched off', async () => {
    const run = vi.fn(async () => report());
    const skipped = vi.fn(async () => {});
    logLines();
    await expect(whileSwitchedOn(async () => ({ ...CATALOG_OFF }), run, skipped)).resolves.toEqual({
      skipped: 'switched_off',
    });
    expect(skipped).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    await whileSwitchedOn(async () => ({ ...CATALOG_OFF, enabled: true }), run, skipped);
    expect(skipped).toHaveBeenCalledTimes(1);
    const email = skippedLegEmail('s', { run: RUN, leg: 3, family: 'software', reads: 2 }, 'in/it');
    expect(email.subject).toBe('[s] Catalog repair: the run stopped early');
    expect(email.text).toContain(`the run that began ${RUN}, stopped at leg 3`);
    expect(email.text).toContain(
      'start it by hand with the event {"from":"in/it","family":"software"}',
    );
    expect(skippedLegEmail('s', { run: RUN, leg: 2 }, 'in/it').text).toContain(
      'with the event {"from":"in/it"},',
    );
    // What a person allowed the run goes on in the event; the earlier legs' emails are not denied.
    const allowed = skippedLegEmail('s', { run: RUN, leg: 2 }, 'in/it', true).text;
    expect(allowed).toContain('with the event {"from":"in/it","massRemovals":true},');
    expect(allowed).toContain('each with its own email if it had anything to tell');
    expect(allowed).toContain('nor the archive of closed jobs ahead of their expiry done');
    // Handed the shard-count step: the event to go on by hand, and the line, keep it.
    const shardsLeg = {
      run: RUN,
      leg: 2,
      family: 'data-ml',
      shards: true as const,
      archived: true as const,
    };
    expect(skippedLegEmail('s', shardsLeg, 'in/it').text).toContain(
      '{"from":"in/it","family":"data-ml","shards":true}',
    );
    expect(skippedLegLine(shardsLeg, 'in/it')).toMatchObject({ stoppedIn: 'shards' });
    const owed = skippedLegEmail(
      's',
      { run: RUN, leg: 2, archiveFrom: '2026-12-14' },
      'in/it',
    ).text;
    expect(owed).toContain(
      'nor the archive of closed jobs ahead of their expiry done from 2026-12-14',
    );
    expect(skippedLegEmail('s', { run: RUN, leg: 2, archived: true }, 'in/it').text).not.toContain(
      'nor the archive',
    );
  });

  it('checks the description files in a run’s first leg only, and carries what it found', async () => {
    const lines = logLines();
    const next = vi.fn(async (_event: NextLeg) => {});
    const send = vi.fn(async (_email: { subject: string; text: string }) => {});
    // A job serving its text with no file: out of time at the files, so the run goes on.
    const served = [job('1', { countries: ['GB'], detail: { state: 'fetched' } }), job('2')];
    const first = outOfTimeAtTheFiles(served);
    const done = await runRepair(first.d, 's', send, undefined, next);
    expect(done.descriptions).toMatchObject({ files: 0, missing: 1, removed: 0 });
    expect(next.mock.calls[0]?.[0].totals).toMatchObject({ missing: 1 });
    expect(lines()[0]).toMatchObject({
      runDescriptionsMissing: 1,
      runDescriptionsRemoved: 0,
      runDescriptionsUnchecked: 0,
    });
    // Told though the leg goes on: a person sees what is missing.
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      subject: '[s] Catalog repair: 1 description file(s) are missing',
    });
    expect(send.mock.calls[0]?.[0].text).toContain(
      '1 job(s) serve their description, but its file is not there',
    );
    expect(send.mock.calls[0]?.[0].text).toContain(`- greenhouse:acme/${job('1').jobId}`);
    // The next leg does not check them again, and its line keeps the run's count.
    const event = next.mock.calls[0]?.[0] as NextLeg;
    const later = await runRepair(
      { ...deps(served), from: event.from },
      's',
      undefined,
      legOf(event, NOW),
    );
    expect(later.descriptions).toBeUndefined();
    expect(lines().at(-1)).toMatchObject({ runDescriptionsMissing: 1 });
    // A first leg whose time was up before the check: said on its line, and carried on.
    const short = deps(served);
    let passed = false;
    const scan = short.jobs.scan;
    short.jobs.scan = async function* () {
      yield* scan();
      passed = true;
    };
    next.mockClear();
    await runRepair({ ...short, outOfTime: () => passed }, 's', undefined, undefined, next);
    expect(lines().at(-1)).toMatchObject({ runDescriptionsUnchecked: 1 });
    // A first leg a person starts to go on (`from`): its run's first leg checked them.
    const resumed = await runRepair({ ...deps(served), from: 'gb/it' }, 's', undefined);
    expect(resumed.descriptions).toBeUndefined();
    expect(resumed.descriptionsUnchecked).toBeUndefined();
  });

  it('says in the email how many description files no job owned it removed', () => {
    const checked = report({
      real: 1,
      descriptions: {
        files: 40,
        missing: 0,
        examples: [],
        orphans: 3,
        removed: 2,
        kept: 0,
        left: 1,
        reads: 0,
      },
    });
    expect(repairEmail('s', checked)?.text).toContain(
      'Description files: 40, of them 2 no job owned removed (1 left for the next run).',
    );
    // Not checked, or not all listed: emailed on its own, under its own subject.
    expect(repairEmail('s', report({ descriptionsUnchecked: true }))?.subject).toBe(
      '[s] Catalog repair: the description files were not checked',
    );
    // Not read again: said, not counted as missing.
    expect(
      repairEmail(
        's',
        report({
          real: 1,
          descriptions: {
            files: 9,
            missing: 0,
            examples: [],
            orphans: 0,
            removed: 0,
            kept: 0,
            left: 0,
            reads: 0,
            unconfirmed: 4,
          },
        }),
      )?.text,
    ).toContain('4 job(s) with no description file could not be read again');
    expect(
      repairEmail(
        's',
        report({
          descriptions: {
            files: 9,
            missing: 0,
            examples: [],
            orphans: 0,
            removed: 0,
            kept: 0,
            left: 0,
            reads: 0,
            unlisted: true,
          },
        }),
      )?.text,
    ).toContain('The description files were not all listed');
    expect(repairEmail('s', report({ real: 1, descriptionsUnchecked: true }))?.text).toContain(
      'The description files were not checked: the time was up first',
    );
    // Nothing missing, nothing else: no email for files removed alone.
    expect(
      repairEmail(
        's',
        report({
          descriptions: {
            files: 40,
            missing: 0,
            examples: [],
            orphans: 2,
            removed: 2,
            kept: 0,
            left: 0,
            reads: 0,
          },
        }),
      ),
    ).toBeUndefined();
  });

  it('logs a skipped later leg as its run’s last line, stopped where it was to start', async () => {
    const lines = logLines();
    const line = skippedLegLine(
      {
        run: RUN,
        leg: 3,
        family: 'software',
        reads: 2,
        totals: { real: 4, written: 2, rebuilt: 1, unbuilt: 1, failed: 1, missing: 3 },
      },
      'in/it',
    );
    expect(line).toEqual({
      runReal: 4,
      runWritten: 2,
      runRebuilt: 1,
      runUnbuilt: 1,
      runFailed: 1,
      // The description files, as the run's first leg found them.
      runDescriptionsMissing: 3,
      runDescriptionsRemoved: 0,
      runDescriptionsUnchecked: 0,
      run: RUN,
      leg: 3,
      real: 0,
      written: 0,
      partial: 'switched_off',
      stoppedAt: 'in/it',
      stoppedFamily: 'software',
    });
    expect(skippedLegLine({ run: RUN, leg: 2 }, 'in/it')).not.toHaveProperty('stoppedFamily');
    await whileSwitchedOn(async () => ({ ...CATALOG_OFF }), vi.fn(), undefined, line);
    expect(lines()).toEqual([
      expect.objectContaining({
        skipped: 'switched_off',
        real: 0,
        leg: 3,
        partial: 'switched_off',
      }),
    ]);
  });

  it('leaves the archive’s days a leg hands on out of its email', () => {
    const left = report({
      partial: 'time',
      stoppedAt: 'us/it',
      archiveLeft: 4,
      archiveNext: '2026-12-20',
    });
    const handed = { run: RUN, leg: 1, goesOn: true, archiveHandedOn: true };
    expect(repairEmail('s', left, handed)).toBeUndefined();
    const found = repairEmail('s', { ...left, real: 1 }, handed);
    expect(found?.text).toContain(
      'from us/it, which also does the 4 day(s) of the archive of closed jobs left to do, and sends its own email',
    );
    expect(found?.text).not.toContain('run it again by hand soon');
    // An archive not handed on (it failed): the leg going on still asks, and promises nothing.
    const kept = repairEmail('s', left, { run: RUN, leg: 1, goesOn: true });
    expect(kept?.text).toContain('run it again by hand soon');
    expect(kept?.text).not.toContain('which also does');
    // A leg that does not go on still asks.
    expect(repairEmail('s', left, { run: RUN, leg: 4 })?.text).toContain(
      'run it again by hand soon',
    );
  });

  it('emails what a leg found though it goes on, and says that it does', () => {
    const found = repairEmail('s', report({ partial: 'time', stoppedAt: 'us/it', real: 2 }), {
      run: RUN,
      leg: 1,
      goesOn: true,
    });
    expect(found?.subject).toBe('[s] Catalog repair: 2 jobs were not in step with the table');
    expect(found?.text).toContain(
      'Its time was up before every file was compared. It goes on by itself in another leg, from us/it',
    );
    expect(found?.text).not.toContain('by hand');
    expect(found?.text).not.toContain('This is leg');
    // The subject is not "stopped early" for a leg that goes on.
    const late = repairEmail('s', report({ partial: 'time', stoppedAt: 'us/it', archiveLate: 2 }), {
      run: RUN,
      leg: 2,
      goesOn: true,
    });
    expect(late?.subject).toBe('[s] Catalog repair: the archive of closed jobs came 2 day(s) late');
    expect(late?.text).toContain(`This is leg 2 of the run that began ${RUN}`);
    // Out of time and going on, with nothing else to tell: no email.
    expect(
      repairEmail('s', report({ partial: 'time', stoppedAt: 'us/it' }), {
        run: RUN,
        leg: 1,
        goesOn: true,
      }),
    ).toBeUndefined();
  });
});
