import { describe, expect, it } from 'vitest';
import {
  type BoardCheck,
  firstTier,
  homeCountryOf,
  isTestPosting,
  jobCountries,
  judgeRead,
  newestPosting,
  rankBoards,
} from '../src/board-check.js';
import type { JobLocation } from '../src/job.js';

const NOW = new Date('2026-12-09T12:00:00Z');
const DAY = 24 * 3_600_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();
const job = (title: string, places: JobLocation[] = [], postedAt?: string) => ({
  title,
  locations: places,
  ...(postedAt !== undefined ? { postedAt } : {}),
});
const at = (text: string, country?: string): JobLocation => ({
  text,
  ...(country !== undefined ? { country } : {}),
});

describe('the verdict on one read of a board (#387)', () => {
  it('passes a board with real postings, with its size, home country and first tier', () => {
    const check = judgeRead(
      {
        jobs: [
          job('Software Engineer', [at('Austin, TX')], ago(3)),
          job('Data Analyst', [at('New York, NY')], ago(40)),
          job('Designer', [at('London, United Kingdom')]),
        ],
        skipped: 0,
        complete: true,
      },
      NOW,
    );
    expect(check).toEqual({
      verdict: 'pass',
      size: 3,
      newestPostedAt: ago(3),
      homeCountry: 'US',
      tier: 'hot',
    });
  });

  it('takes the feed’s total as the size of a paged board', () => {
    const check = judgeRead(
      { jobs: [job('Nurse', [], ago(10))], skipped: 0, complete: false, total: 240 },
      NOW,
    );
    expect(check).toMatchObject({ verdict: 'pass', size: 240, tier: 'daily' });
  });

  it('drops an empty board only when its whole list was read', () => {
    expect(judgeRead({ jobs: [], skipped: 0, complete: true }, NOW)).toEqual({
      verdict: 'empty',
      size: 0,
    });
    // Nothing readable on a page that says there is more, or only unreadable listings: the
    // format, never "empty".
    expect(judgeRead({ jobs: [], skipped: 0, complete: false }, NOW)).toEqual({
      verdict: 'failed',
      code: 'unreadable_feed',
    });
    expect(judgeRead({ jobs: [], skipped: 2, complete: true }, NOW).verdict).toBe('failed');
  });

  it('fails a read whose listings are mostly unreadable, as a visit does', () => {
    expect(
      judgeRead({ jobs: [job('Engineer'), job('Analyst')], skipped: 5, complete: true }, NOW),
    ).toEqual({ verdict: 'failed', code: 'unreadable_feed' });
    // A few odd postings are the board's own.
    expect(judgeRead({ jobs: [job('Engineer')], skipped: 4, complete: true }, NOW).verdict).toBe(
      'pass',
    );
  });

  it('drops a demo board: every posting is a test posting', () => {
    const check = judgeRead(
      {
        jobs: [job('Test Job'), job('DEMO'), job('Sample posting 2'), job('Please do not apply')],
        skipped: 0,
        complete: true,
      },
      NOW,
    );
    expect(check).toEqual({ verdict: 'demo', size: 4 });
    // One real posting among them: a real board.
    expect(
      judgeRead({ jobs: [job('Test Job'), job('Test Engineer')], skipped: 0, complete: true }, NOW)
        .verdict,
    ).toBe('pass');
  });
});

describe('test postings (#387)', () => {
  it.each([
    'Test',
    'test job',
    'Testing',
    'Demo Position',
    'Sample Job Posting',
    'Example role 3',
    'Dummy',
    'Placeholder',
    'This is a test',
    'A test posting',
    'Software Engineer (DO NOT APPLY)',
    "Don't apply - internal",
    'Lorem ipsum dolor',
    'Test requisition - ignore',
  ])('"%s" is one', (title) => {
    expect(isTestPosting(title)).toBe(true);
  });

  it.each([
    'Test Engineer',
    'QA Testing Specialist',
    'Demo Specialist',
    'Sample Coordinator',
    'Software Engineer',
    'Testing Lead',
    'Sales Demo Engineer',
    'Contest Manager',
  ])('"%s" is a real role', (title) => {
    expect(isTestPosting(title)).toBe(false);
  });
});

describe('the first tier (#387)', () => {
  it('follows the newest posting, as a visit’s tier follows the last change', () => {
    expect(firstTier(ago(1), NOW)).toBe('hot');
    expect(firstTier(ago(8), NOW)).toBe('daily');
    expect(firstTier(ago(31), NOW)).toBe('quiet');
    expect(firstTier(undefined, NOW)).toBe('daily');
  });

  it('takes the newest posting date, skipping missing or unreadable ones', () => {
    expect(
      newestPosting([{ postedAt: ago(9) }, {}, { postedAt: 'soon' }, { postedAt: ago(2) }]),
    ).toBe(ago(2));
    expect(newestPosting([{}, {}])).toBeUndefined();
  });
});

describe('a board’s home country (#387)', () => {
  it('reads the feed’s code first, then a few unambiguous words', () => {
    const countries = (text: string, code?: string) => [
      ...jobCountries({ locations: [at(text, code)] }),
    ];
    expect(countries('Berlin', 'DE')).toEqual(['DE']);
    expect(countries('Austin, TX')).toEqual(['US']);
    expect(countries('Austin, TX 78701')).toEqual(['US']);
    expect(countries('Remote - US')).toEqual(['US']);
    expect(countries('San Francisco, United States')).toEqual(['US']);
    expect(countries('London, UK')).toEqual(['GB']);
    expect(countries('Edinburgh, Scotland')).toEqual(['GB']);
    expect(countries('Bengaluru, Karnataka, India')).toEqual(['IN']);
    // Not a state, or not a country at all: unknown.
    expect(countries('Toronto, ON')).toEqual([]);
    expect(countries('Join us anywhere')).toEqual([]);
    expect(countries('Remote')).toEqual([]);
  });

  it('is the country of at least half the jobs whose country is known', () => {
    const us = job('a', [at('Austin, TX')]);
    const gb = job('b', [at('London, UK')]);
    const unknown = job('c', [at('Remote')]);
    expect(homeCountryOf([us, us, gb, unknown, unknown, unknown])).toBe('US');
    expect(homeCountryOf([us, gb])).toBeUndefined();
    expect(homeCountryOf([us, gb, job('d', [at('Berlin', 'DE')])])).toBeUndefined();
    expect(homeCountryOf([unknown])).toBeUndefined();
    // A job in two countries counts for each.
    const both = job('e', [at('Austin, TX'), at('Pune, India')]);
    expect(homeCountryOf([both, us])).toBe('US');
  });
});

describe('largest and most active first (#387)', () => {
  const board = (boardKey: string, check: Partial<BoardCheck>) => ({
    boardKey,
    check: { verdict: 'pass' as const, ...check },
  });

  it('puts active boards first, then the larger, then by key', () => {
    const ranked = rankBoards(
      [
        board('greenhouse:stale-big', { size: 900, newestPostedAt: ago(90) }),
        board('greenhouse:small', { size: 3, newestPostedAt: ago(2) }),
        board('lever:big', { size: 400, newestPostedAt: ago(20) }),
        board('ashby:undated', { size: 50 }),
        board('ashby:also-small', { size: 3, newestPostedAt: ago(1) }),
      ],
      NOW,
    );
    expect(ranked.map((b) => b.boardKey)).toEqual([
      'lever:big',
      'ashby:undated',
      'ashby:also-small',
      'greenhouse:small',
      'greenhouse:stale-big',
    ]);
  });
});
