import { describe, expect, it } from 'vitest';
import {
  cooldownUntil,
  crawlLimitsConfig,
  DEFAULT_CRAWL_LIMITS,
  dayIn,
  followUpDate,
} from '../src/index.js';

const NOW = new Date('2026-10-10T12:00:00.000Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const plus30 = (iso: string) => new Date(Date.parse(iso) + 30 * 86_400_000).toISOString();

describe('cooldownUntil (#52 PR E, 0013)', () => {
  it('none below the limit; at the limit, until the oldest counted one is 30 days old', () => {
    expect(cooldownUntil([ago(1), ago(2)], NOW, 3, 30)).toBeUndefined();
    expect(cooldownUntil([ago(1), ago(20), ago(2)], NOW, 3, 30)).toBe(plus30(ago(20)));
  });

  it('past the limit (the admin lowered it): until enough age out to leave fewer', () => {
    // 4 counted, limit 3: one aging out still leaves 3, so the second oldest decides.
    expect(cooldownUntil([ago(25), ago(20), ago(5), ago(1)], NOW, 3, 30)).toBe(plus30(ago(20)));
    expect(cooldownUntil([ago(25), ago(20), ago(5), ago(1)], NOW, 1, 30)).toBe(plus30(ago(1)));
  });

  it('an application counts for exactly the window, and bad dates never count', () => {
    expect(cooldownUntil([ago(30), ago(1), ago(2)], NOW, 3, 30)).toBeUndefined();
    expect(cooldownUntil([ago(29.99), ago(1), ago(2)], NOW, 3, 30)).toBeDefined();
    expect(cooldownUntil(['not a date', ago(1), ago(2)], NOW, 3, 30)).toBeUndefined();
    expect(cooldownUntil([ago(1), ago(2), ago(3)], NOW, 3, 1)).toBeUndefined();
  });
});

describe('the cooldown rule in the admin limits', () => {
  it('a setting without it gets 3 applications in 30 days', () => {
    expect(crawlLimitsConfig.parse({ dailyDefault: 20, dailyMax: 50 })).toMatchObject({
      applyCompanyLimit: 3,
      applyCooldownDays: 30,
    });
  });

  it('validates the admin values', () => {
    const with_ = (over: object) =>
      crawlLimitsConfig.safeParse({ ...DEFAULT_CRAWL_LIMITS, ...over }).success;
    expect(with_({ applyCompanyLimit: 0 })).toBe(false);
    expect(with_({ applyCompanyLimit: 101 })).toBe(false);
    expect(with_({ applyCooldownDays: 0 })).toBe(false);
    expect(with_({ applyCooldownDays: 366 })).toBe(false);
    expect(with_({ applyCompanyLimit: 1, applyCooldownDays: 365 })).toBe(true);
  });
});

describe('followUpDate (#555)', () => {
  const job = { status: 'applied', appliedAt: '2026-10-28T23:30:00.000Z' } as const;

  it('7 days after applying, else the person’s own date, else none when turned off', () => {
    expect(followUpDate(job, 'UTC')).toBe('2026-11-04');
    expect(followUpDate({ ...job, followUp: {} }, 'UTC')).toBe('2026-11-04');
    expect(followUpDate({ ...job, followUp: { on: '2026-12-01' } }, 'UTC')).toBe('2026-12-01');
    expect(followUpDate({ ...job, followUp: { on: 'none' } }, 'UTC')).toBeUndefined();
  });

  it('counts from the day the person applied where they are, not the UTC day', () => {
    const at = (appliedAt: string, zone: string) => followUpDate({ ...job, appliedAt }, zone);
    // 28 October, 20:00 in California; 29 October, 04:00 in India.
    expect(at('2026-10-29T03:00:00.000Z', 'America/Los_Angeles')).toBe('2026-11-04');
    expect(at('2026-10-28T22:30:00.000Z', 'Asia/Kolkata')).toBe('2026-11-05');
    // Over the clocks going back (1 November), and into another year.
    expect(at('2026-10-31T06:30:00.000Z', 'America/Los_Angeles')).toBe('2026-11-06');
    expect(at('2026-12-28T12:00:00.000Z', 'UTC')).toBe('2027-01-04');
  });

  it('none for a job not waiting for a reply, or with no applied date', () => {
    for (const status of ['new', 'interviewing', 'offer', 'rejected', 'withdrawn'] as const) {
      expect(
        followUpDate({ ...job, status, followUp: { on: '2026-12-01' } }, 'UTC'),
      ).toBeUndefined();
    }
    expect(followUpDate({ status: 'applied' }, 'UTC')).toBeUndefined();
    expect(followUpDate({ status: 'applied', appliedAt: 'soon' }, 'UTC')).toBeUndefined();
  });
});

describe('dayIn (#555)', () => {
  it('the day where the person is, and days added to it; none for no moment', () => {
    expect(dayIn('2026-10-29T03:00:00.000Z', 'America/Los_Angeles')).toBe('2026-10-28');
    expect(dayIn(Date.parse('2026-12-31T20:00:00.000Z'), 'Asia/Kolkata', 7)).toBe('2027-01-08');
    expect(dayIn('soon', 'UTC')).toBeUndefined();
    // No zone named: where this runs.
    expect(dayIn(new Date(2026, 9, 28, 23, 30).getTime(), undefined, 1)).toBe('2026-10-29');
  });
});
