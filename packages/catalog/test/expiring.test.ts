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
    const days = expiringDays(undefined, NOW);
    expect(days).toHaveLength(ARCHIVE_AHEAD_DAYS + 1);
    expect(days[0]).toBe('2026-12-13');
    expect(days.at(-1)).toBe('2026-12-24');
  });

  it('goes on after the last day done: a week later, seven days', () => {
    const next = new Date('2026-12-20T14:20:00.000Z');
    const days = expiringDays('2026-12-24', next);
    expect(days).toEqual([
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ]);
    // Across a month and a year.
    expect(expiringDays('2026-12-31', new Date('2026-12-27T00:00:00.000Z'))).toEqual([
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
    ]);
  });

  it('does nothing twice, and skips what expired while no run came', () => {
    expect(expiringDays('2026-12-24', NOW)).toEqual([]);
    expect(expiringDays('2027-03-01', NOW)).toEqual([]);
    // Five weeks without a run: from today, not from the day after the marker.
    const late = expiringDays('2026-11-10', NOW);
    expect(late[0]).toBe('2026-12-13');
    expect(late).toHaveLength(ARCHIVE_AHEAD_DAYS + 1);
  });

  it('covers every closed job before it expires, with a run a week', () => {
    // A job closed at any hour is kept fourteen days. Whatever the hour of its closing, some
    // weekly run has its expiry day among its days while the job is still in the table.
    let through: string | undefined;
    const archivedOn = new Map<string, number>();
    for (let week = 0; week < 8; week += 1) {
      const at = NOW.getTime() + week * 7 * 86_400_000;
      const days = expiringDays(through, new Date(at));
      for (const day of days) archivedOn.set(day, at);
      through = days.at(-1) ?? through;
    }
    for (let hour = 0; hour < 24 * 28; hour += 1) {
      const closedAt = NOW.getTime() + 14 * 86_400_000 + hour * 3_600_000;
      const expires = closedAt + 14 * 86_400_000;
      const run = archivedOn.get(dayOf(expires));
      expect(run).toBeDefined();
      // Closed before that run, and not expired by it.
      expect(closedAt).toBeLessThan(run as number);
      expect(expires).toBeGreaterThan(run as number);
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
    expect(report).toEqual({ archived: 3, through: '2026-12-16', left: 0 });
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
    expect(report).toEqual({ archived: 1, through: '2026-12-14', left: 2 });
    expect(s.written.has(expiringKey('2026-12-15'))).toBe(false);
    expect(s.written.get(EXPIRING_THROUGH_KEY)).toBe('{"through":"2026-12-14"}\n');
    // The next run goes on from there.
    expect(expiringDays('2026-12-14', NOW)[0]).toBe('2026-12-15');
  });

  it('does not move the marker past a day whose file could not be written', async () => {
    const a = closed('1', '2026-12-14T03:00:00.000Z');
    const s = setup(a);
    s.deps.store.write = async () => {
      throw new Error('S3 is not answering');
    };
    await expect(
      archiveExpiring(s.deps, ['2026-12-14'], new Map([['2026-12-14', keysOf(a)]])),
    ).rejects.toThrow('S3 is not answering');
    expect(s.written.size).toBe(0);
  });
});
