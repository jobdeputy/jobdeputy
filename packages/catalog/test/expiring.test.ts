import type { CatalogJob } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_AHEAD_DAYS,
  archiveExpiring,
  dayOf,
  EXPIRING_THROUGH_KEY,
  expiringDays,
  expiringKey,
  expiryDay,
  readThrough,
} from '../src/expiring.js';
import { CLOSED_JOB_DAYS } from '../src/visit.js';

const NOW = new Date('2026-12-13T14:20:00.000Z');
const RUN_DAY = '2026-12-13';
const seconds = (iso: string) => Date.parse(iso) / 1000;

function closed(id: string, expires: string, over: Partial<CatalogJob> = {}): CatalogJob {
  const closedAt = new Date(Date.parse(expires) - 14 * 86_400_000).toISOString();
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
    dupKey: `d${id}`,
    firstSeenAt: '2026-11-01T00:00:00.000Z',
    lastSeenAt: closedAt,
    changedAt: closedAt,
    closedAt,
    closedReason: 'not_listed',
    ttl: seconds(expires),
    detail: { state: 'none' },
    rev: 2,
    ...over,
  } as CatalogJob;
}

function setup(...jobs: CatalogJob[]) {
  const table = new Map(jobs.map((job) => [job.jobId, job as unknown]));
  const objects = new Map<string, { text: string; version: string }>();
  const order: string[] = [];
  let writes = 0;
  return {
    table,
    objects,
    order,
    deps: {
      store: {
        get: async (key: string) => objects.get(key),
        put: async (key: string, text: string, version: string | undefined) => {
          if (objects.get(key)?.version !== version) return false;
          writes += 1;
          order.push(key);
          objects.set(key, { text, version: `v${writes}` });
          return true;
        },
      },
      getJobs: async (keys: readonly { jobId: string }[]) =>
        keys.flatMap(({ jobId }) => (table.has(jobId) ? [table.get(jobId)] : [])),
      now: () => NOW,
    },
    lines: (day: string, runDay = RUN_DAY) =>
      (objects.get(expiringKey(day, runDay))?.text ?? '')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
    through: () => objects.get(EXPIRING_THROUGH_KEY)?.text,
  };
}

const keysOf = (...jobs: CatalogJob[]) => jobs.map(({ boardKey, jobId }) => ({ boardKey, jobId }));

describe('the days a run archives ahead (#382)', () => {
  it('covers today and eleven days on, on a first run', () => {
    const { days, late } = expiringDays(undefined, NOW);
    expect(days).toHaveLength(ARCHIVE_AHEAD_DAYS + 1);
    expect(days[0]).toBe('2026-12-13');
    expect(days.at(-1)).toBe('2026-12-24');
    expect(late).toBe(0);
  });

  it('covers the same span every run, whatever an earlier run did', () => {
    // A week after a run that covered through the 24th: the 20th to the 31st, the days
    // from the 20th to the 24th a second time (a closing may have been written since).
    const next = new Date('2026-12-20T14:20:00.000Z');
    const { days, late } = expiringDays('2026-12-24', next);
    expect(days[0]).toBe('2026-12-20');
    expect(days.at(-1)).toBe('2026-12-31');
    expect(days).toHaveLength(ARCHIVE_AHEAD_DAYS + 1);
    expect(late).toBe(0);
    // The same day again, and across a year.
    expect(expiringDays('2026-12-24', NOW).days).toEqual(expiringDays(undefined, NOW).days);
    expect(expiringDays('2026-12-31', new Date('2026-12-27T00:00:00.000Z')).days.at(-1)).toBe(
      '2027-01-07',
    );
  });

  it('does the days no run covered too, and counts them with today', () => {
    // Up to four days late leaves no day uncovered: the marker is at today or later.
    expect(expiringDays('2026-12-13', NOW)).toMatchObject({ late: 0 });
    expect(expiringDays('2026-12-13', NOW).days[0]).toBe('2026-12-13');
    // One day more: today came uncovered (what expired since midnight may be gone).
    const one = expiringDays('2026-12-12', NOW);
    expect(one.days[0]).toBe('2026-12-13');
    expect(one.late).toBe(1);
    // Two Sundays without a run.
    const late = expiringDays('2026-12-10', NOW);
    expect(late.days[0]).toBe('2026-12-11');
    expect(late.days.at(-1)).toBe('2026-12-24');
    expect(late.late).toBe(3);
    // Months without a run: no further back than a closed job is kept, and every day
    // since the marker is counted.
    const long = expiringDays('2026-09-01', NOW);
    expect(long.days[0]).toBe('2026-11-29');
    expect(long.late).toBe(103);
  });

  it('does not believe a marker later than any run can have written', () => {
    expect(expiringDays('2027-12-24', NOW)).toEqual(expiringDays(undefined, NOW));
    expect(expiringDays('2026-12-25', NOW)).toEqual(expiringDays(undefined, NOW));
  });

  it('is three days short of the days a closed job is kept', () => {
    expect(ARCHIVE_AHEAD_DAYS).toBe(CLOSED_JOB_DAYS - 3);
  });

  it('has every closed job among a run’s days before it expires, with a run a week', () => {
    const WEEK = 7 * 86_400_000;
    const runs = Array.from({ length: 8 }, (_, week) => NOW.getTime() + week * WEEK);
    // A job whose closing was written at any hour, with the time it carries up to six days
    // before that write (a long visit closes with its first hour).
    for (let hour = 0; hour < 24 * 21; hour += 5) {
      for (const backdated of [0, 2, 4, 6]) {
        const written = NOW.getTime() + WEEK + hour * 3_600_000;
        const expires = written - backdated * 86_400_000 + CLOSED_JOB_DAYS * 86_400_000;
        // Some run after the write has the job's day among its days, and comes before the
        // job expires.
        const found = runs.some(
          (run) =>
            run > written &&
            run < expires &&
            expiringDays(undefined, new Date(run)).days.includes(dayOf(expires)),
        );
        expect(found, `written +${hour}h, backdated ${backdated}d`).toBe(true);
      }
    }
    // And with every second run four days late, no day goes uncovered.
    let through: string | undefined;
    for (let week = 0; week < 8; week += 1) {
      const at = new Date(NOW.getTime() + week * WEEK + (week % 2) * 4 * 86_400_000);
      const { days, late } = expiringDays(through, at);
      expect(late).toBe(0);
      through = days.at(-1);
    }
  });

  it('reads the marker, and takes one it cannot read as none', () => {
    expect(readThrough('{"through":"2026-12-24"}\n')).toBe('2026-12-24');
    for (const text of [undefined, '', 'x', 'null', '{}', '{"through":7}', '{"through":"soon"}']) {
      expect(readThrough(text)).toBeUndefined();
    }
    expect(readThrough('{"through":"2026-13-45"}')).toBeUndefined();
  });

  it('names a file by the day its jobs expire and the day of the run', () => {
    expect(expiringKey('2026-12-24', '2026-12-13')).toBe(
      'catalog/archive/2026-12/24/expiring-2026-12-13.jsonl.gz',
    );
    expect(() => expiringKey('2026-12', '2026-12-13')).toThrow('Not a day');
    expect(() => expiringKey('2026-12-24', 'today')).toThrow('Not a day');
    expect(EXPIRING_THROUGH_KEY).toBe('catalog/archive/expiring-through.json');
  });
});

describe('which jobs expire on a day', () => {
  it('takes a closed job by its time to live', () => {
    expect(expiryDay(closed('1', '2026-12-24T03:00:00.000Z'))).toBe('2026-12-24');
    expect(expiryDay(closed('1', '2026-12-24T23:59:59.000Z'))).toBe('2026-12-24');
  });

  it('takes no open job, no test board’s job and no job without a time', () => {
    const job = closed('1', '2026-12-24T03:00:00.000Z');
    const { closedAt: _c, ...open } = job;
    expect(expiryDay(open)).toBeUndefined();
    expect(expiryDay({ ...job, boardKey: 'greenhouse:jd-test-1' })).toBeUndefined();
    const { ttl: _t, ...kept } = job;
    expect(expiryDay(kept)).toBeUndefined();
    for (const ttl of ['1798000000', Number.NaN, -1, 0, 1.8e12]) {
      expect(expiryDay({ ...job, ttl })).toBeUndefined();
    }
  });
});

describe('archiving the jobs of a run’s days', () => {
  it('writes one file a day, a line a job, and then the marker', async () => {
    const a = closed('1', '2026-12-14T03:00:00.000Z');
    const b = closed('2', '2026-12-14T20:00:00.000Z');
    const c = closed('3', '2026-12-16T01:00:00.000Z');
    const s = setup(a, b, c);
    const report = await archiveExpiring(
      s.deps,
      ['2026-12-14', '2026-12-15', '2026-12-16'],
      new Map([
        ['2026-12-14', keysOf(b, a)],
        ['2026-12-16', keysOf(c)],
      ]),
    );
    expect(report).toEqual({ archived: 3, unreadable: 0, through: '2026-12-16', left: 0 });
    expect(s.lines('2026-12-14')).toMatchObject([
      { jobId: a.jobId, closedAt: a.closedAt, closedReason: 'not_listed' },
      { jobId: b.jobId, expiresAt: '2026-12-14T20:00:00.000Z' },
    ]);
    // A summary as the publisher's, and not a reader's line: no number, no delete.
    expect(s.lines('2026-12-14')[0]).not.toHaveProperty('seq');
    expect(s.lines('2026-12-14')[0]).not.toHaveProperty('deletedAt');
    // A day with no job gets no file, and is done all the same.
    expect(s.order).toEqual([
      expiringKey('2026-12-14', RUN_DAY),
      expiringKey('2026-12-16', RUN_DAY),
      EXPIRING_THROUGH_KEY,
    ]);
    expect(s.through()).toBe('{"through":"2026-12-16"}\n');
  });

  it('leaves out a job that is open again, gone, or closes on another day by now', async () => {
    const again = closed('1', '2026-12-14T03:00:00.000Z');
    const gone = closed('2', '2026-12-14T03:00:00.000Z');
    const later = closed('3', '2026-12-14T03:00:00.000Z');
    const stays = closed('4', '2026-12-14T03:00:00.000Z');
    const s = setup(again, gone, later, stays);
    const { closedAt: _c, closedReason: _r, ttl: _t, ...open } = again;
    s.table.set(again.jobId, { ...open, rev: 3 });
    s.table.delete(gone.jobId);
    s.table.set(later.jobId, closed('3', '2026-12-20T03:00:00.000Z', { rev: 4 }));
    const report = await archiveExpiring(
      s.deps,
      ['2026-12-14'],
      new Map([['2026-12-14', keysOf(again, gone, later, stays)]]),
    );
    expect(report.archived).toBe(1);
    expect(s.lines('2026-12-14').map((line) => line.jobId)).toEqual([stays.jobId]);
  });

  it('counts a job it cannot read, and leaves it out', async () => {
    const good = closed('1', '2026-12-14T03:00:00.000Z');
    const bad = closed('2', '2026-12-14T03:00:00.000Z');
    const s = setup(good, bad);
    const { detail: _detail, ...partial } = bad;
    s.table.set(bad.jobId, partial);
    const report = await archiveExpiring(
      s.deps,
      ['2026-12-14'],
      new Map([['2026-12-14', keysOf(good, bad)]]),
    );
    expect(report).toMatchObject({ archived: 1, unreadable: 1 });
  });

  it('writes a file once: a second run on the same day does not replace it', async () => {
    const a = closed('1', '2026-12-14T03:00:00.000Z');
    const b = closed('2', '2026-12-14T20:00:00.000Z');
    const s = setup(a, b);
    const days = new Map([['2026-12-14', keysOf(a, b)]]);
    await archiveExpiring(s.deps, ['2026-12-14'], days);
    // By the second run its time to live has deleted the first job.
    s.table.delete(a.jobId);
    const again = await archiveExpiring(s.deps, ['2026-12-14'], days);
    expect(again).toEqual({ archived: 0, unreadable: 0, through: '2026-12-14', left: 0 });
    expect(s.lines('2026-12-14').map((line) => line.jobId)).toEqual([a.jobId, b.jobId]);
  });

  it('writes a day again in a later run’s own file: a closing written since is in it', async () => {
    const a = closed('1', '2026-12-22T03:00:00.000Z');
    const s = setup(a);
    await archiveExpiring(s.deps, ['2026-12-22'], new Map([['2026-12-22', keysOf(a)]]));
    // A long visit's closing, written after that run with a time before it.
    const b = closed('2', '2026-12-22T09:00:00.000Z');
    s.table.set(b.jobId, b);
    const week = { ...s.deps, now: () => new Date(NOW.getTime() + 7 * 86_400_000) };
    const report = await archiveExpiring(
      week,
      ['2026-12-22'],
      new Map([['2026-12-22', keysOf(a, b)]]),
    );
    expect(report.archived).toBe(2);
    expect(s.lines('2026-12-22').map((line) => line.jobId)).toEqual([a.jobId]);
    expect(s.lines('2026-12-22', '2026-12-20').map((line) => line.jobId)).toEqual([
      a.jobId,
      b.jobId,
    ]);
  });

  it('stops when the run’s time is nearly up, and says which day is next', async () => {
    const a = closed('1', '2026-12-14T03:00:00.000Z');
    const b = closed('2', '2026-12-15T03:00:00.000Z');
    const s = setup(a, b);
    let asked = 0;
    const report = await archiveExpiring(
      { ...s.deps, outOfTime: () => ++asked > 1 },
      ['2026-12-14', '2026-12-15', '2026-12-16'],
      new Map([
        ['2026-12-14', keysOf(a)],
        ['2026-12-15', keysOf(b)],
      ]),
    );
    expect(report).toEqual({
      archived: 1,
      unreadable: 0,
      through: '2026-12-14',
      left: 2,
      next: '2026-12-15',
    });
    expect(s.objects.has(expiringKey('2026-12-15', RUN_DAY))).toBe(false);
    expect(s.through()).toBe('{"through":"2026-12-14"}\n');
  });

  it('says what it did before a day failed', async () => {
    const a = closed('1', '2026-12-14T03:00:00.000Z');
    const b = closed('2', '2026-12-15T03:00:00.000Z');
    const s = setup(a, b);
    const getJobs = s.deps.getJobs;
    s.deps.getJobs = async (keys) => {
      if (keys.some((key) => key.jobId === b.jobId)) throw new Error('Catalog jobs not read');
      return getJobs(keys);
    };
    const report = await archiveExpiring(
      s.deps,
      ['2026-12-14', '2026-12-15', '2026-12-16'],
      new Map([
        ['2026-12-14', keysOf(a)],
        ['2026-12-15', keysOf(b)],
      ]),
    );
    expect(report).toEqual({
      archived: 1,
      unreadable: 0,
      through: '2026-12-14',
      left: 2,
      next: '2026-12-15',
      failed: 'Catalog jobs not read',
    });
    expect(s.through()).toBe('{"through":"2026-12-14"}\n');
    // A file that cannot be written: the same, with nothing done and no marker.
    const down = setup(a);
    down.deps.store.put = async () => {
      throw new Error('S3 is not answering');
    };
    expect(
      await archiveExpiring(down.deps, ['2026-12-14'], new Map([['2026-12-14', keysOf(a)]])),
    ).toEqual({
      archived: 0,
      unreadable: 0,
      left: 1,
      next: '2026-12-14',
      failed: 'S3 is not answering',
    });
    expect(down.objects.size).toBe(0);
  });

  it('never moves the marker back, and counts what it wrote though the marker failed', async () => {
    const a = closed('1', '2026-12-14T03:00:00.000Z');
    const s = setup(a);
    // Another run has covered further.
    await s.deps.store.put(EXPIRING_THROUGH_KEY, '{"through":"2026-12-24"}\n', undefined);
    const report = await archiveExpiring(
      s.deps,
      ['2026-12-14'],
      new Map([['2026-12-14', keysOf(a)]]),
    );
    expect(report).toMatchObject({ archived: 1, through: '2026-12-14' });
    expect(s.through()).toBe('{"through":"2026-12-24"}\n');
    // One later than any run can have written is not believed, and replaced.
    const wrong = setup(a);
    await wrong.deps.store.put(EXPIRING_THROUGH_KEY, '{"through":"2027-12-24"}\n', undefined);
    await archiveExpiring(wrong.deps, ['2026-12-14'], new Map([['2026-12-14', keysOf(a)]]));
    expect(wrong.through()).toBe('{"through":"2026-12-14"}\n');
    // The marker changes under each write: the file is there, and counted.
    const busy = setup(a);
    const put = busy.deps.store.put;
    busy.deps.store.put = async (key, text, version) =>
      key === EXPIRING_THROUGH_KEY ? false : put(key, text, version);
    expect(
      await archiveExpiring(busy.deps, ['2026-12-14'], new Map([['2026-12-14', keysOf(a)]])),
    ).toEqual({
      archived: 1,
      unreadable: 0,
      through: '2026-12-14',
      left: 0,
      failed: 'The archive’s marker kept changing under the write',
    });
  });
});
