import { describe, expect, it } from 'vitest';
import {
  DAILY_PICKS_OFF,
  dailyPicksSwitch,
  isRecentPicksDay,
  mayGetPicks,
  picksDay,
} from '../src/daily-picks.js';

describe('the picks day (#551)', () => {
  it('starts at 08:00 UTC, not at midnight', () => {
    expect(picksDay(new Date('2026-12-20T07:59:59.999Z'))).toBe('2026-12-19');
    expect(picksDay(new Date('2026-12-20T08:00:00.000Z'))).toBe('2026-12-20');
    expect(picksDay(new Date('2026-12-21T07:59:59.999Z'))).toBe('2026-12-20');
  });

  it('crosses a month and a year', () => {
    expect(picksDay(new Date('2027-01-01T03:00:00Z'))).toBe('2026-12-31');
    expect(picksDay(new Date('2028-03-01T00:00:00Z'))).toBe('2028-02-29');
  });

  it('keeps an evening in the US apart from the next morning’s run, summer and winter', () => {
    const run = (day: string) => picksDay(new Date(`${day}T08:35:00Z`));
    // 9 pm in New York and in Los Angeles; the run is the same UTC time all year.
    expect(picksDay(new Date('2026-07-01T21:00:00-04:00'))).not.toBe(run('2026-07-02'));
    expect(picksDay(new Date('2026-12-01T21:00:00-08:00'))).not.toBe(run('2026-12-02'));
    // 9 am in India is before that day's run too.
    expect(picksDay(new Date('2026-12-02T09:00:00+05:30'))).not.toBe(run('2026-12-02'));
  });
});

describe('the last 7 picks days (#551)', () => {
  it('are the 7 before today, over a month’s end, and not today', () => {
    const days = ['2027-01-02', '2027-01-01', '2026-12-26', '2026-12-25', '2027-01-03'];
    expect(days.map((day) => isRecentPicksDay(day, '2027-01-02'))).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('the switch (#551)', () => {
  it('is off, and for premium accounts only once on, unless it says otherwise (#551)', () => {
    expect(dailyPicksSwitch.parse({})).toEqual({ enabled: false, audience: 'premium' });
    expect(dailyPicksSwitch.parse({ enabled: true })).toEqual({
      enabled: true,
      audience: 'premium',
    });
    expect(DAILY_PICKS_OFF).toEqual(dailyPicksSwitch.parse({}));
  });

  it('refuses a misspelt key or audience', () => {
    expect(dailyPicksSwitch.safeParse({ enable: true }).success).toBe(false);
    expect(dailyPicksSwitch.safeParse({ enabled: true, audience: 'all' }).success).toBe(false);
  });
});

describe('who may get the picks (#551)', () => {
  it('premium: only the premium tier', () => {
    expect(mayGetPicks('premium', 'premium')).toBe(true);
    expect(mayGetPicks('premium', 'free')).toBe(false);
  });

  it('everyone: both tiers', () => {
    expect(mayGetPicks('everyone', 'premium')).toBe(true);
    expect(mayGetPicks('everyone', 'free')).toBe(true);
  });
});
