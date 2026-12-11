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
import { LOST_VISIT_MS } from '../src/plan.js';
import { CLOSED_JOB_DAYS } from '../src/visit.js';

const NOW = new Date('2026-12-13T14:20:00.000Z');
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
  const written = new Map<string, string>();
  const order: string[] = [];
  return {
    table,
    written,
    order,
    deps: {
      store: {
        put: async (key: string, text: string, _version: undefined) => {
          if (written.has(key)) return false;
          order.push(key);
          written.set(key, text);
          return true;
        },
        write: async (key: string, text: string) => {
          order.push(key);
          written.set(key, text);
        },
      },
      getJobs: async (keys: readonly { jobId: string }[]) =>
        keys.flatMap(({ jobId }) => (table.has(jobId) ? [table.get(jobId)] : [])),
    },
    lines: (day: string) =>
      (written.get(expiringKey(day)) ?? '')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

const keysOf = (...jobs: CatalogJob[]) => jobs.map(({ boardKey, jobId }) => ({ boardKey, jobId }));

describe('the days a run archives ahead (#382)', () => {
  it('starts today on a first run and goes eleven days on', () => {
    const { days, late } = expiringDays(undefined, NOW);
    expect(days).toHaveLength(ARCHIVE_AHEAD_DAYS + 1);
    expect(days[0]).toBe('2026-12-13');
    expect(days.at(-1)).toBe('2026-12-24');
    expect(late).toBe(0);
  });

  it('goes on after the last day done: a week later, seven days', () => {
    const next = new Date('2026-12-20T14:20:00.000Z');
    expect(expiringDays('2026-12-24', next)).toEqual({
      days: [
        '2026-12-25',
        '2026-12-26',
        '2026-12-27',
        '2026-12-28',
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
      ],
      late: 0,
    });
    // Across a month and a year.
    expect(expiringDays('2026-12-31', new Date('2026-12-27T00:00:00.000Z')).days).toEqual([
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
    ]);
  });

  it('does nothing twice', () => {
    expect(expiringDays('2026-12-24', NOW)).toEqual({ days: [], late: 0 });
  });

  it('does the days a late run missed too, and counts them', () => {
    // Two Sundays without a run: the marker is two days behind today.
    const late = expiringDays('2026-12-10', NOW);
    expect(late.days[0]).toBe('2026-12-11');
    expect(late.days.at(-1)).toBe('2026-12-24');
    expect(late.late).toBe(2);
    // Not on time, but nothing missed yet: the marker is at today or later.
    expect(expiringDays('2026-12-12', NOW).late).toBe(0);
    // Months without a run: no further back than a closed job is kept.
    const long = expiringDays('2026-09-01', NOW);
    expect(long.days[0]).toBe('2026-11-29');
    expect(long.late).toBe(CLOSED_JOB_DAYS);
  });

  it('takes a marker later than any run can have written as none', () => {
    expect(expiringDays('2027-12-24', NOW)).toEqual(expiringDays(undefined, NOW));
    expect(expiringDays('2026-12-25', NOW).days).toHaveLength(ARCHIVE_AHEAD_DAYS + 1);
  });

  it('is three days short of the days a closed job is kept: room for a late run', () => {
    expect(ARCHIVE_AHEAD_DAYS).toBe(CLOSED_JOB_DAYS - 3);
    // And a visit's time is at most two days before its last write (`closedAt` is that time).
    expect(LOST_VISIT_MS).toBeLessThanOrEqual(2 * 86_400_000);
  });

  it('covers every closed job before it expires, with a run a week', () => {
    // A job closed at any hour is kept fourteen days. Whatever the hour of its closing, some
    // weekly run has its expiry day among its days while the job is still in the table.
    let through: string | undefined;
    const archivedOn = new Map<string, number>();
    for (let week = 0; week < 8; week += 1) {
      const at = NOW.getTime() + week * 7 * 86_400_000;
      const { days } = expiringDays(through, new Date(at));
      for (const day of days) archivedOn.set(day, at);
      through = days.at(-1) ?? through;
    }
    for (let hour = 0; hour < 24 * 28; hour += 1) {
      const closedAt = NOW.getTime() + 14 * 86_400_000 + hour * 3_600_000;
      const expires = closedAt + 14 * 86_400_000;
      const run = archivedOn.get(dayOf(expires));
      expect(run).toBeDefined();
      // Closed before that run, and not expired by it. The write that closed it may have
      // come up to `LOST_VISIT_MS` after `closedAt`: before the run all the same.
      expect(closedAt + LOST_VISIT_MS).toBeLessThan(run as number);
      expect(expires).toBeGreaterThan(run as number);
    }
    // Also for a run by hand at any hour of its day: a job whose day it does was written
    // before that day began.
    for (const hour of [0, 6, 23]) {
      const at = Date.parse('2026-12-13T00:00:00.000Z') + hour * 3_600_000;
      const last = expiringDays(undefined, new Date(at)).days.at(-1) as string;
      const latestClosedAt = Date.parse(last) + 86_400_000 - 1 - CLOSED_JOB_DAYS * 86_400_000;
      expect(latestClosedAt + LOST_VISIT_MS).toBeLessThan(Date.parse('2026-12-13T00:00:00.000Z'));
    }
  });

  it('reads the marker, and takes one it cannot read as none', () => {
    expect(readThrough('{"through":"2026-12-24"}\n')).toBe('2026-12-24');
    for (const text of [undefined, '', 'x', 'null', '{}', '{"through":7}', '{"through":"soon"}']) {
      expect(readThrough(text)).toBeUndefined();
    }
    expect(readThrough('{"through":"2026-13-45"}')).toBeUndefined();
  });

  it('names a day’s file beside the publisher’s files of that day', () => {
    expect(expiringKey('2026-12-24')).toBe('catalog/archive/2026-12/24/expiring.jsonl.gz');
    expect(() => expiringKey('2026-12')).toThrow('Not a day');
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
  it('writes one file a day, a line a job, and the marker after each day', async () => {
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
    expect(s.written.has(expiringKey('2026-12-15'))).toBe(false);
    expect(s.order).toEqual([
      expiringKey('2026-12-14'),
      EXPIRING_THROUGH_KEY,
      EXPIRING_THROUGH_KEY,
      expiringKey('2026-12-16'),
      EXPIRING_THROUGH_KEY,
    ]);
    expect(s.written.get(EXPIRING_THROUGH_KEY)).toBe('{"through":"2026-12-16"}\n');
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
    s.table.set('ats:greenhouse:acme:5', { jobId: 'ats:greenhouse:acme:5', title: 7 });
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

  it('writes a day’s file once: a later run of the day does not replace it', async () => {
    const a = closed('1', '2026-12-14T03:00:00.000Z');
    const b = closed('2', '2026-12-14T20:00:00.000Z');
    const s = setup(a, b);
    const days = new Map([['2026-12-14', keysOf(a, b)]]);
    await archiveExpiring(s.deps, ['2026-12-14'], days);
    // By the second run its time to live has deleted the first job.
    s.table.delete(a.jobId);
    const again = await archiveExpiring(s.deps, ['2026-12-14'], days);
    expect(again).toMatchObject({ archived: 0, through: '2026-12-14', left: 0 });
    expect(s.lines('2026-12-14').map((line) => line.jobId)).toEqual([a.jobId, b.jobId]);
  });

  it('stops when the run’s time is nearly up, and leaves the rest to the next run', async () => {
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
    expect(report).toEqual({ archived: 1, unreadable: 0, through: '2026-12-14', left: 2 });
    expect(s.written.has(expiringKey('2026-12-15'))).toBe(false);
    expect(s.written.get(EXPIRING_THROUGH_KEY)).toBe('{"through":"2026-12-14"}\n');
    // The next run goes on from there.
    expect(expiringDays('2026-12-14', NOW).days[0]).toBe('2026-12-15');
  });

  it('says what it did before a day failed, and does not move the marker past that day', async () => {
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
      failed: 'Catalog jobs not read',
    });
    expect(s.written.get(EXPIRING_THROUGH_KEY)).toBe('{"through":"2026-12-14"}\n');
    // A file that cannot be written: the same, with nothing done.
    const down = setup(a);
    down.deps.store.put = async () => {
      throw new Error('S3 is not answering');
    };
    expect(
      await archiveExpiring(down.deps, ['2026-12-14'], new Map([['2026-12-14', keysOf(a)]])),
    ).toEqual({ archived: 0, unreadable: 0, left: 1, failed: 'S3 is not answering' });
    expect(down.written.size).toBe(0);
  });
});
