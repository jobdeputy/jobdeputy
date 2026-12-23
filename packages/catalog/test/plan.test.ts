import { CATALOG_OFF, type CatalogSwitches, catalogSwitches } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  boardTier,
  CLOSE_EVERY_MS,
  LAUNCH_VISITS_PER_PASS,
  LOST_VISIT_MS,
  nextVisitAt,
  nextWave,
  type PlanContext,
  type PlannerBoard,
  plannedVisit,
  planVisits,
  visitTimeZone,
} from '../src/plan.js';

const NOW = new Date('2026-12-08T20:05:00Z');
const ON: CatalogSwitches = catalogSwitches.parse({
  enabled: true,
  adapters: { greenhouse: { enabled: true } },
});
const ctx = (over: Partial<PlanContext> = {}): PlanContext => ({
  switches: ON,
  costMode: 'normal',
  tripped: new Set(),
  now: NOW,
  ...over,
});
const board = (over: Partial<PlannerBoard> = {}): PlannerBoard => ({
  adapter: 'greenhouse',
  lane: 'boards-api.greenhouse.io',
  discoveredBy: 'seed',
  status: 'ok',
  visit: { state: 'idle', seq: 3 },
  nextVisitAt: '2026-12-08T20:00:00.000Z',
  counts: { open: 4 },
  ...over,
});
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

describe('which boards the planner queues (#371)', () => {
  it('queues an idle board that is due, in every status it visits', () => {
    for (const status of ['new', 'ok', 'failing', 'blocked']) {
      expect(plannedVisit(board({ status }), ctx())).toEqual({ reason: 'schedule', lost: false });
    }
    // Due exactly now, and a time that cannot be read (the visit writes a good one).
    expect(plannedVisit(board({ nextVisitAt: NOW.toISOString() }), ctx())).toBeDefined();
    expect(plannedVisit(board({ nextVisitAt: 'soon' }), ctx())).toBeDefined();
  });

  it('leaves a board that is not due, paused, removed or opted out with no open jobs', () => {
    expect(plannedVisit(board({ nextVisitAt: '2026-12-09T07:00:00.000Z' }), ctx())).toBeUndefined();
    for (const status of ['paused', 'removed']) {
      expect(plannedVisit(board({ status }), ctx())).toBeUndefined();
    }
    expect(
      plannedVisit(board({ status: 'opted_out', counts: { open: 0 } }), ctx()),
    ).toBeUndefined();
  });

  it('never queues a waiting board again until its visit is lost (48 hours)', () => {
    for (const state of ['queued', 'running'] as const) {
      const waiting = (queuedAt?: string) =>
        board({ visit: { state, seq: 4, ...(queuedAt !== undefined ? { queuedAt } : {}) } });
      expect(plannedVisit(waiting(ago(LOST_VISIT_MS - 60_000)), ctx())).toBeUndefined();
      expect(plannedVisit(waiting(ago(LOST_VISIT_MS)), ctx())).toEqual({
        reason: 'schedule',
        lost: true,
      });
      // A waiting visit with no time would hold the board forever.
      expect(plannedVisit(waiting(undefined), ctx())?.lost).toBe(true);
    }
  });

  it('queues nothing when the catalog is off, the cost mode is paused, or the adapter is off or tripped', () => {
    expect(plannedVisit(board(), ctx({ switches: CATALOG_OFF }))).toBeUndefined();
    expect(plannedVisit(board(), ctx({ costMode: 'paused' }))).toBeUndefined();
    expect(plannedVisit(board({ adapter: 'lever' }), ctx())).toBeUndefined();
    // An adapter that does not exist is not "off": the row is reported (review round 14).
    expect(() => plannedVisit(board({ adapter: 'made-up' }), ctx())).toThrow(RangeError);
    expect(plannedVisit(board(), ctx({ tripped: new Set(['greenhouse']) }))).toBeUndefined();
    // Low-cost mode still visits; only paused stops.
    expect(plannedVisit(board(), ctx({ costMode: 'low-cost' }))).toBeDefined();
  });

  it('never queues a host on the never-read list', () => {
    expect(plannedVisit(board({ lane: 'www.linkedin.com' }), ctx())).toBeUndefined();
  });

  it("queues an opted-out board's closing visit even when the catalog is off or paused", () => {
    const optedOut = board({ status: 'opted_out', nextVisitAt: '2027-01-01T00:00:00.000Z' });
    for (const c of [ctx(), ctx({ switches: CATALOG_OFF }), ctx({ costMode: 'paused' })]) {
      expect(plannedVisit(optedOut, c)).toEqual({ reason: 'close', lost: false });
    }
  });

  it('queues a description visit at most once a day, only for a new or ok board', () => {
    const notDue = { nextVisitAt: '2026-12-09T07:00:00.000Z', detailsRequested: ['j1'] };
    expect(plannedVisit(board(notDue), ctx())).toEqual({ reason: 'details', lost: false });
    expect(
      plannedVisit(board({ ...notDue, detailsQueuedAt: ago(23 * 3600_000) }), ctx()),
    ).toBeUndefined();
    expect(
      plannedVisit(board({ ...notDue, detailsQueuedAt: ago(24 * 3600_000) }), ctx()),
    ).toBeDefined();
    expect(plannedVisit(board({ ...notDue, status: 'failing' }), ctx())).toBeUndefined();
    expect(plannedVisit(board({ ...notDue, detailsRequested: [] }), ctx())).toBeUndefined();
    // Not while the catalog is off.
    expect(plannedVisit(board(notDue), ctx({ switches: CATALOG_OFF }))).toBeUndefined();
  });

  it('queues a description visit for each launch, until the board is marked for it (#974)', () => {
    const launched = (countries: string[]) =>
      ctx({ switches: { ...ON, launched: { fields: ['it'], countries } } as CatalogSwitches });
    const notDue = { nextVisitAt: '2026-12-09T07:00:00.000Z' };
    const visit = { reason: 'details', lost: false, launch: true };
    expect(plannedVisit(board(notDue), launched(['US']))).toEqual(visit);
    // Marked for it, in whatever order the switches name the countries.
    expect(
      plannedVisit(board({ ...notDue, launchedFor: 'it:GB,US' }), launched(['US', 'GB'])),
    ).toBeUndefined();
    // Another country is another launch.
    expect(
      plannedVisit(board({ ...notDue, launchedFor: 'it:US' }), launched(['US', 'GB'])),
    ).toEqual(visit);
    // One that did not get to it is tried again, a day later.
    expect(
      plannedVisit(board({ ...notDue, detailsQueuedAt: ago(23 * 3600_000) }), launched(['US'])),
    ).toBeUndefined();
    // Nothing launched, no open jobs, or a board that fails: none.
    expect(plannedVisit(board(notDue), ctx())).toBeUndefined();
    expect(plannedVisit(board({ ...notDue, counts: { open: 0 } }), launched(['US']))).toBe(
      undefined,
    );
    expect(plannedVisit(board({ ...notDue, status: 'failing' }), launched(['US']))).toBe(undefined);
    // Its schedule comes first.
    expect(plannedVisit(board(), launched(['US']))).toEqual({ reason: 'schedule', lost: false });
  });
});

describe('visit times (#371, 0018 in local time)', () => {
  const iso = (d: Date) => d.toISOString();

  it('reads each country in its one time zone, US Eastern when unknown', () => {
    expect(visitTimeZone('US')).toBe('America/New_York');
    expect(visitTimeZone('GB')).toBe('Europe/London');
    expect(visitTimeZone('IN')).toBe('Asia/Kolkata');
    expect(visitTimeZone('DE')).toBe('America/New_York');
    expect(visitTimeZone(undefined)).toBe('America/New_York');
  });

  it('waves at 3 PM and 2 AM on weekdays, 2 AM at weekends', () => {
    // Tuesday 8 December 2026, 3:05 PM in New York (EST, UTC-5): next is 2 AM Wednesday.
    expect(iso(nextWave(NOW, 'US'))).toBe('2026-12-09T07:00:00.000Z');
    // Exactly on a wave: that wave.
    expect(iso(nextWave(new Date('2026-12-08T20:00:00Z'), 'US'))).toBe('2026-12-08T20:00:00.000Z');
    // Friday 3:05 PM: the next waves are 2 AM Saturday, 2 AM Sunday, then Monday's two.
    let t = new Date('2026-12-11T20:05:00Z');
    const waves: string[] = [];
    for (let i = 0; i < 4; i++) {
      t = nextWave(t, 'US');
      waves.push(iso(t));
      t = new Date(t.getTime() + 60_000);
    }
    expect(waves).toEqual([
      '2026-12-12T07:00:00.000Z',
      '2026-12-13T07:00:00.000Z',
      '2026-12-14T07:00:00.000Z',
      '2026-12-14T20:00:00.000Z',
    ]);
  });

  it('follows each zone, half-hour offsets and summer time included', () => {
    // India (UTC+5:30): 2 AM is 20:30 UTC the day before.
    expect(iso(nextWave(new Date('2026-12-08T16:00:00Z'), 'IN'))).toBe('2026-12-08T20:30:00.000Z');
    // London in summer (UTC+1): 3 PM is 14:00 UTC.
    expect(iso(nextWave(new Date('2026-07-07T10:00:00Z'), 'GB'))).toBe('2026-07-07T14:00:00.000Z');
    // New York in summer (UTC-4): 3 PM is 19:00 UTC.
    expect(iso(nextWave(new Date('2026-07-07T10:00:00Z'), 'US'))).toBe('2026-07-07T19:00:00.000Z');
  });

  it('moves the 2 AM wave a clock change removes to 3 AM, so every day has a night wave', () => {
    // Sunday 8 March 2026, New York springs forward at 2 AM: that night's wave is at 3 AM EDT.
    expect(iso(nextWave(new Date('2026-03-08T06:30:00Z'), 'US'))).toBe('2026-03-08T07:00:00.000Z');
    expect(iso(nextWave(new Date('2026-03-07T12:00:00Z'), 'US', 'night'))).toBe(
      '2026-03-08T07:00:00.000Z',
    );
    // 3 AM is a wave on no other night, nor in London, where the change skips 1 AM.
    expect(iso(nextWave(new Date('2026-03-09T06:30:00Z'), 'US'))).toBe('2026-03-09T19:00:00.000Z');
    expect(iso(nextWave(new Date('2026-03-29T00:30:00Z'), 'GB'))).toBe('2026-03-29T01:00:00.000Z');
    // The autumn night with two 1 AMs has one 2 AM wave.
    expect(iso(nextWave(new Date('2026-11-01T04:30:00Z'), 'US'))).toBe('2026-11-01T07:00:00.000Z');
  });

  it('spaces visits by tier, keeping the wave when a visit ends late', () => {
    // A visit of the Tuesday 3 PM wave that ended at 6:40 PM New York time.
    const ended = new Date('2026-12-08T23:40:00Z');
    expect(iso(nextVisitAt('hot', ended, 'US'))).toBe('2026-12-09T07:00:00.000Z');
    // Daily: the next 2 AM wave (Wednesday's), not 3 PM again.
    expect(iso(nextVisitAt('daily', ended, 'US'))).toBe('2026-12-09T07:00:00.000Z');
    expect(iso(nextVisitAt('quiet', ended, 'US'))).toBe('2026-12-15T20:00:00.000Z');
    expect(iso(nextVisitAt('failing', ended, 'US'))).toBe('2026-12-15T20:00:00.000Z');
    expect(iso(nextVisitAt('failing', ended, 'US', { monthly: true }))).toBe(
      '2027-01-07T20:00:00.000Z',
    );
  });
});

describe('tiers (#371, 0034)', () => {
  const day = 24 * 3600_000;
  it('follow how recently a board changed, and its failures', () => {
    const t = (over: { status?: string; failures?: number; lastChangeAt?: string }) =>
      boardTier({ status: 'ok', failures: 0, ...over }, NOW);
    expect(t({ lastChangeAt: ago(6 * day) })).toBe('hot');
    expect(t({ lastChangeAt: ago(7 * day) })).toBe('daily');
    expect(t({ lastChangeAt: ago(29 * day) })).toBe('daily');
    expect(t({ lastChangeAt: ago(30 * day) })).toBe('quiet');
    expect(t({})).toBe('quiet');
    expect(t({ lastChangeAt: ago(day), failures: 7 })).toBe('failing');
    expect(t({ lastChangeAt: ago(day), failures: 6 })).toBe('hot');
    expect(t({ lastChangeAt: ago(day), status: 'blocked' })).toBe('failing');
  });
});

describe('a planner pass (#371)', () => {
  const boards = [
    { ...board(), boardKey: 'greenhouse:due' },
    { ...board({ nextVisitAt: '2027-01-01T00:00:00.000Z' }), boardKey: 'greenhouse:later' },
    { ...board({ status: 'opted_out' }), boardKey: 'greenhouse:closing' },
    {
      ...board({ visit: { state: 'queued', seq: 9, queuedAt: ago(LOST_VISIT_MS + 1) } }),
      boardKey: 'greenhouse:lost',
    },
    { ...board(), boardKey: 'greenhouse:changed' },
  ];
  const deps = (over: Partial<Parameters<typeof planVisits>[0]> = {}) => ({
    switches: async () => ON,
    costMode: async () => 'normal' as const,
    scan: async () => ({ boards, tripped: new Set<string>() }),
    requestVisit: vi.fn(async (key: string) => (key === 'greenhouse:changed' ? undefined : {})),
    releaseVisit: vi.fn(async () => ({})),
    now: () => NOW,
    ...over,
  });

  it('queues each due board once with what it saw, and counts what happened', async () => {
    const d = deps();
    const log = vi.fn();
    await expect(planVisits(d, log)).resolves.toEqual({
      boards: 5,
      queued: { schedule: 2, details: 0, close: 1 },
      lost: 1,
      released: 0,
      changed: 1,
      unreadable: 0,
      failed: 0,
    });
    expect(
      vi
        .mocked(d.requestVisit)
        .mock.calls.map((c) => c[0])
        .sort(),
    ).toEqual(['greenhouse:changed', 'greenhouse:closing', 'greenhouse:due', 'greenhouse:lost']);
    expect(d.requestVisit).toHaveBeenCalledWith('greenhouse:lost', {
      reason: 'schedule',
      seen: boards[3]?.visit,
    });
    expect(log).toHaveBeenCalledWith(
      'info',
      'Took back a lost visit',
      expect.objectContaining({ boardKey: 'greenhouse:lost' }),
    );
  });

  it('queues the boards of a launch a few a pass, and the others all (#974)', async () => {
    const waiting = Array.from({ length: LAUNCH_VISITS_PER_PASS + 5 }, (_, i) => ({
      ...board({ nextVisitAt: '2027-01-01T00:00:00.000Z' }),
      boardKey: `greenhouse:waiting-${i}`,
    }));
    const d = deps({
      switches: async () =>
        ({ ...ON, launched: { fields: ['it'], countries: ['US'] } }) as CatalogSwitches,
      scan: async () => ({
        boards: [...waiting, { ...board(), boardKey: 'greenhouse:due' }],
        tripped: new Set<string>(),
      }),
    });
    expect((await planVisits(d)).queued).toEqual({
      schedule: 1,
      details: LAUNCH_VISITS_PER_PASS,
      close: 0,
    });
  });

  it('queues only closing visits when the catalog is off or paused', async () => {
    for (const over of [
      { switches: async () => CATALOG_OFF },
      { costMode: async () => 'paused' as const },
    ]) {
      const d = deps(over);
      const result = await planVisits(d);
      expect(result.queued).toEqual({ schedule: 0, details: 0, close: 1 });
      expect(vi.mocked(d.requestVisit).mock.calls.map((c) => c[0])).toEqual(['greenhouse:closing']);
    }
  });

  it('writes the rest when one write fails, then fails the run', async () => {
    const d = deps({
      requestVisit: vi.fn(async (key: string) => {
        if (key === 'greenhouse:due') throw new Error('throttled');
        return {};
      }),
    });
    await expect(planVisits(d)).rejects.toThrow('Could not write 1 of 4 visits');
    expect(d.requestVisit).toHaveBeenCalledTimes(4);
  });
});

describe('review round 1 (#371)', () => {
  it('times a running visit from when it started, not from when it was queued', () => {
    const queuedAt = ago(LOST_VISIT_MS + 3600_000);
    const running = (startedAt?: string) =>
      board({
        visit: { state: 'running', seq: 2, queuedAt, ...(startedAt ? { startedAt } : {}) },
      });
    // Waited 47 hours in its lane, started an hour ago: not lost.
    expect(plannedVisit(running(ago(3600_000)), ctx())).toBeUndefined();
    expect(plannedVisit(running(ago(LOST_VISIT_MS)), ctx())?.lost).toBe(true);
    // No start time (written before #372): its queue time counts.
    expect(plannedVisit(running(), ctx())?.lost).toBe(true);
  });

  it('never takes a time zone from an inherited property', () => {
    for (const odd of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(visitTimeZone(odd)).toBe('America/New_York');
      expect(nextWave(NOW, odd).toISOString()).toBe('2026-12-09T07:00:00.000Z');
    }
  });

  it('skips and reports a board row it cannot read, plans the rest, and succeeds', async () => {
    const broken = {
      boardKey: 'greenhouse:broken',
      adapter: 'greenhouse',
    } as unknown as PlannerBoard & {
      boardKey: string;
    };
    const requestVisit = vi.fn(async () => ({}));
    const log = vi.fn();
    const result = await planVisits(
      {
        switches: async () => ON,
        costMode: async () => 'normal',
        scan: async () => ({
          boards: [broken, { ...board(), boardKey: 'greenhouse:fine' }],
          tripped: new Set(),
        }),
        requestVisit,
        releaseVisit: vi.fn(async () => ({})),
        now: () => NOW,
      },
      log,
    );
    expect(result).toMatchObject({ unreadable: 1, failed: 0, queued: { schedule: 1 } });
    expect(requestVisit).toHaveBeenCalledWith('greenhouse:fine', expect.anything());
    expect(log).toHaveBeenCalledWith(
      'error',
      'Could not read a board',
      expect.objectContaining({ boardKey: 'greenhouse:broken' }),
    );
  });
});

describe('review round 3 (#371)', () => {
  it('refuses a board whose lane cannot be a message group, and the pass reports it', () => {
    for (const lane of ['', 'Upper.example.com', `${'a'.repeat(125)}.com`, 'a b', undefined]) {
      expect(() => plannedVisit(board({ lane: lane as string }), ctx())).toThrow(RangeError);
    }
    // Before anything else: an opted-out board's closing visit goes through the Pipe too.
    expect(() =>
      plannedVisit(board({ status: 'opted_out', lane: 'BAD' }), ctx({ switches: CATALOG_OFF })),
    ).toThrow(RangeError);
  });

  it('plans a hot board for the next wave even when its visit ended exactly on one', () => {
    const onWave = new Date('2026-12-08T20:00:00.000Z');
    expect(nextVisitAt('hot', onWave, 'US').toISOString()).toBe('2026-12-09T07:00:00.000Z');
  });
});

describe('review round 5 (#371)', () => {
  const lostVisit = { state: 'queued' as const, seq: 5, queuedAt: ago(LOST_VISIT_MS + 1) };

  it('releases a lost visit on a board that may no longer be visited, and only a lost one', () => {
    for (const over of [
      { status: 'paused' },
      { status: 'removed' },
      { status: 'opted_out', counts: { open: 0 } },
    ]) {
      expect(plannedVisit(board({ ...over, visit: lostVisit }), ctx()), over.status).toEqual({
        reason: 'release',
        lost: true,
      });
      expect(plannedVisit(board(over), ctx())).toBeUndefined();
    }
    const waiting = { ...lostVisit, queuedAt: ago(3600_000) };
    expect(plannedVisit(board({ status: 'removed', visit: waiting }), ctx())).toBeUndefined();
  });

  it('writes the release, counts it, and reports rows under keys no board may have', async () => {
    const releaseVisit = vi.fn(async () => ({}));
    const requestVisit = vi.fn(async () => ({}));
    const log = vi.fn();
    const removed = {
      ...board({ status: 'removed', visit: lostVisit }),
      boardKey: 'greenhouse:gone',
    };
    const result = await planVisits(
      {
        switches: async () => ON,
        costMode: async () => 'normal',
        scan: async () => ({
          boards: [removed],
          tripped: new Set(),
          unreadable: ['Greenhouse:Upper'],
        }),
        requestVisit,
        releaseVisit,
        now: () => NOW,
      },
      log,
    );
    expect(releaseVisit).toHaveBeenCalledWith('greenhouse:gone', lostVisit);
    expect(requestVisit).not.toHaveBeenCalled();
    expect(result).toMatchObject({ released: 1, unreadable: 1, failed: 0 });
    expect(log).toHaveBeenCalledWith('error', 'Could not read a board', {
      boardKey: 'Greenhouse:Upper',
    });
  });
});

describe('review round 6 (#371)', () => {
  const lostVisit = { state: 'running' as const, seq: 2, queuedAt: ago(LOST_VISIT_MS + 1) };

  it('releases a lost visit it cannot queue again now: blocked, or not due', () => {
    const release = { reason: 'release', lost: true };
    const lost = (over: Partial<PlannerBoard> = {}) => board({ ...over, visit: lostVisit });
    expect(plannedVisit(lost(), ctx({ switches: CATALOG_OFF }))).toEqual(release);
    expect(plannedVisit(lost(), ctx({ costMode: 'paused' }))).toEqual(release);
    expect(plannedVisit(lost(), ctx({ tripped: new Set(['greenhouse']) }))).toEqual(release);
    expect(plannedVisit(lost({ lane: 'www.linkedin.com' }), ctx())).toEqual(release);
    expect(plannedVisit(lost({ nextVisitAt: '2027-01-01T00:00:00.000Z' }), ctx())).toEqual(release);
    // Due and allowed: taken back as a new visit instead.
    expect(plannedVisit(lost(), ctx())).toEqual({ reason: 'schedule', lost: true });
  });
});

describe('review round 7 (#371)', () => {
  it('reports a row whose visit has no state or seq, never writes it', () => {
    for (const visit of [
      undefined,
      { state: 'idle' },
      { state: 'waiting', seq: 1 },
      { state: 'idle', seq: 1.5 },
    ]) {
      expect(() => plannedVisit(board({ visit: visit as PlannerBoard['visit'] }), ctx())).toThrow(
        RangeError,
      );
    }
  });

  it('releases a lost visit even when the board’s lane could never be queued', () => {
    const lost = { state: 'queued' as const, seq: 1, queuedAt: ago(LOST_VISIT_MS + 1) };
    expect(plannedVisit(board({ lane: 'Upper.Example.com', visit: lost }), ctx())).toEqual({
      reason: 'release',
      lost: true,
    });
    expect(() => plannedVisit(board({ lane: 'Upper.Example.com' }), ctx())).toThrow(RangeError);
  });
});

describe('review round 10 (#371)', () => {
  it('looks at the status first: a board that may not be visited is never reported for its lane or counts', () => {
    const lost = { state: 'queued' as const, seq: 1, queuedAt: ago(LOST_VISIT_MS + 1) };
    const noCounts = {
      status: 'opted_out',
      counts: undefined as unknown as PlannerBoard['counts'],
    };
    expect(
      plannedVisit(board({ status: 'removed', lane: 'Upper.Example.com' }), ctx()),
    ).toBeUndefined();
    expect(plannedVisit(board(noCounts), ctx())).toBeUndefined();
    expect(plannedVisit(board({ ...noCounts, visit: lost }), ctx())).toEqual({
      reason: 'release',
      lost: true,
    });
  });
});

describe('review round 11 (#371)', () => {
  const iso = (d: Date) => d.toISOString();

  it('keeps a daily board on the 2 AM wave every day, weekends included', () => {
    // From a Friday 3 PM visit (New York): Saturday, Sunday, Monday and Tuesday at 2 AM.
    let at = new Date('2026-12-11T20:10:00Z');
    const visits: string[] = [];
    for (let i = 0; i < 4; i++) {
      at = nextVisitAt('daily', at, 'US');
      visits.push(iso(at));
      // The visit ends twenty minutes into its wave.
      at = new Date(at.getTime() + 20 * 60_000);
    }
    expect(visits).toEqual([
      '2026-12-12T07:00:00.000Z',
      '2026-12-13T07:00:00.000Z',
      '2026-12-14T07:00:00.000Z',
      '2026-12-15T07:00:00.000Z',
    ]);
    // A visit that ended late in the evening still has the coming night's wave; one that ended
    // within the hour before a wave waits for the next night.
    expect(iso(nextVisitAt('daily', new Date('2026-12-12T03:30:00Z'), 'US'))).toBe(
      '2026-12-12T07:00:00.000Z',
    );
    expect(iso(nextVisitAt('daily', new Date('2026-12-12T06:30:00Z'), 'US'))).toBe(
      '2026-12-13T07:00:00.000Z',
    );
    // India's 2 AM is 20:30 UTC.
    expect(iso(nextVisitAt('daily', new Date('2026-12-11T10:00:00Z'), 'IN'))).toBe(
      '2026-12-11T20:30:00.000Z',
    );
  });

  it('reports a row whose status no board may have', () => {
    for (const status of ['OK', '', undefined]) {
      expect(() => plannedVisit(board({ status: status as string }), ctx())).toThrow(RangeError);
    }
  });

  it('names a release that could not be written', async () => {
    const lost = { state: 'queued' as const, seq: 1, queuedAt: ago(LOST_VISIT_MS + 1) };
    const log = vi.fn();
    await expect(
      planVisits(
        {
          switches: async () => ON,
          costMode: async () => 'normal',
          scan: async () => ({
            boards: [{ ...board({ status: 'removed', visit: lost }), boardKey: 'greenhouse:gone' }],
            tripped: new Set(),
          }),
          requestVisit: vi.fn(async () => ({})),
          releaseVisit: vi.fn(async () => {
            throw new Error('throttled');
          }),
          now: () => NOW,
        },
        log,
      ),
    ).rejects.toThrow('Could not write 1 of 1 visits');
    expect(log).toHaveBeenCalledWith('error', 'Could not release a lost visit', {
      boardKey: 'greenhouse:gone',
      error: expect.stringContaining('throttled'),
    });
  });
});

describe('review round 12 (#371)', () => {
  it('queues an opted-out board’s closing visit at most once a day', () => {
    const closing = (closeQueuedAt?: string) =>
      plannedVisit(
        board({ status: 'opted_out', ...(closeQueuedAt ? { closeQueuedAt } : {}) }),
        ctx({ switches: CATALOG_OFF }),
      );
    expect(closing()).toEqual({ reason: 'close', lost: false });
    expect(closing(ago(3600_000))).toBeUndefined();
    expect(closing(ago(CLOSE_EVERY_MS + 1))).toEqual({ reason: 'close', lost: false });
    // A time that cannot be read never holds the closing visit back.
    expect(closing('soon')).toEqual({ reason: 'close', lost: false });
  });
});

describe('review round 13 (#371)', () => {
  it('reports a board the visit Pipe would drop, and still releases its lost visit', () => {
    for (const discoveredBy of ['test', 'Seed', '', undefined]) {
      const dropped = board({ discoveredBy: discoveredBy as string });
      expect(() => plannedVisit(dropped, ctx()), String(discoveredBy)).toThrow(RangeError);
    }
    for (const discoveredBy of ['seed', 'list', 'user']) {
      expect(plannedVisit(board({ discoveredBy }), ctx())).toEqual({
        reason: 'schedule',
        lost: false,
      });
    }
    const lost = { state: 'queued' as const, seq: 1, queuedAt: ago(LOST_VISIT_MS + 1) };
    expect(plannedVisit(board({ discoveredBy: 'test', visit: lost }), ctx())).toEqual({
      reason: 'release',
      lost: true,
    });
    // Only the dev test route's own pass queues its boards.
    expect(plannedVisit(board({ discoveredBy: 'test' }), ctx({ testBoards: true }))).toEqual({
      reason: 'schedule',
      lost: false,
    });
    expect(() => plannedVisit(board({ discoveredBy: '' }), ctx({ testBoards: true }))).toThrow(
      RangeError,
    );
  });

  it('reads a country code as a seed list may write it', () => {
    expect(visitTimeZone('gb')).toBe('Europe/London');
    expect(visitTimeZone('UK')).toBe('Europe/London');
    expect(visitTimeZone(' in ')).toBe('Asia/Kolkata');
    expect(visitTimeZone('toString')).toBe('America/New_York');
  });
});

describe('review round 14 (#371)', () => {
  it('reports a board whose adapter does not exist, rather than reading it as switched off', () => {
    for (const adapter of ['Greenhouse', '', undefined]) {
      expect(() => plannedVisit(board({ adapter: adapter as string }), ctx())).toThrow(RangeError);
    }
    // A real adapter that is switched off is a choice: not queued, not reported.
    expect(plannedVisit(board({ adapter: 'lever' }), ctx())).toBeUndefined();
  });
});
