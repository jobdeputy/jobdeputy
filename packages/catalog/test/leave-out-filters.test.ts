import { describe, expect, it } from 'vitest';
import { type PoolJob, poolJob, rankPool } from '../src/daily-picks.js';
import { employerKey, jobEmployerKeys } from '../src/employer-name.js';
import {
  type FilterJob,
  type FilterProfile,
  type FilterSearch,
  filterJob,
  isPostedWithin,
} from '../src/job-filter.js';
import type { SnapshotLine } from '../src/publish.js';

/** #1036: companies left out, posted within, only stated pay. Synthetic employers and jobs only. */
const NOW = Date.parse('2026-12-20T18:30:00Z');
const PAY = { min: 100_000, currency: 'USD', period: 'year' };
const wants = (over: Partial<FilterSearch>, roles = true): FilterProfile => ({
  roles: roles
    ? [
        {
          roleId: 'R1',
          title: 'Backend Engineer',
          altTitles: [],
          seniority: [],
          exclude: [],
          priority: 50,
        },
      ]
    : [],
  skills: [],
  search: {
    locations: [],
    workplace: [],
    employmentTypes: [],
    seniority: [],
    excludeKeywords: [],
    ...over,
  },
});
const verdict = (job: Partial<FilterJob>, search: Partial<FilterSearch>, roles = true) => {
  const { state, reasons } = filterJob(
    { title: 'Backend Engineer', locations: [], ...job },
    wants(search, roles),
    NOW,
  );
  return [state, ...reasons].join(' ');
};
const KEPT = 'candidate title_match';

describe('one company, however its name is written', () => {
  it.each(['Example Corp', 'example corp.', 'EXAMPLE, Inc.', 'The Example Company', 'Éxample LLC'])(
    '%s is Example',
    (name) => expect(employerKey(name)).toBe('example'),
  );

  it('reads a name without its spaces, and one in other letters as written', () => {
    expect(employerKey('Core Sample')).toBe(employerKey('CoreSample'));
    expect(employerKey('サンプル 会社')).toBe('サンプル会社');
    expect(employerKey('--')).toBe('');
  });

  it('reads the board where the listing names none', () => {
    expect(jobEmployerKeys({ companyKey: 'greenhouse:sample-labs' })).toEqual(['samplelabs']);
    expect(jobEmployerKeys({ companyKey: 'workday:sample.wd5.myworkdayjobs.com/Jobs' })).toEqual([
      'sample',
    ]);
    // The listing's own name comes first: the board may be a parent's, or a namesake's.
    expect(jobEmployerKeys({ companyName: 'Other Co', companyKey: 'lever:sample' })).toEqual([
      'other',
    ]);
    // #1173: as its address and as it is shown.
    expect(jobEmployerKeys({ companyKey: 'ashby:applied' })).toEqual([
      'applied',
      'appliedintuition',
    ]);
    expect(jobEmployerKeys({ companyKey: 'lever:eu:sample' })).toEqual(['sample']);
    expect(jobEmployerKeys({ companyKey: 'site:sample.example' })).toEqual([]);
    expect(jobEmployerKeys({})).toEqual([]);
  });
});

describe('companies left out', () => {
  const excludeCompanies = ['Example Corp', 'Sample Labs'];

  it('hides their jobs, by the listing’s name or the board’s', () => {
    for (const job of [
      { companyName: 'example corp.' },
      { companyName: 'Example' },
      { companyKey: 'ashby:sample-labs' },
    ]) {
      expect(verdict(job, { excludeCompanies })).toBe('not_relevant company_left_out');
      expect(verdict(job, { excludeCompanies }, false)).toBe('not_relevant company_left_out');
    }
  });

  it('keeps every other company, a longer name, and a job that names none', () => {
    for (const job of [
      { companyName: 'Example Holdings' },
      { companyName: 'Exam' },
      { companyKey: 'site:example.com' },
      {},
    ]) {
      expect(verdict(job, { excludeCompanies })).toBe(KEPT);
    }
    // A name that says nothing leaves nobody out.
    expect(verdict({ companyName: '-' }, { excludeCompanies: ['--'] })).toBe(KEPT);
    expect(verdict({ companyName: 'Example' }, { excludeCompanies: [] })).toBe(KEPT);
  });
});

describe('posted within', () => {
  it.each([
    ['day', '2026-12-19T00:00:00Z', '2026-12-18T23:59:59Z'],
    ['three_days', '2026-12-17T00:00:00Z', '2026-12-16T23:59:59Z'],
    ['week', '2026-12-13T00:00:00Z', '2026-12-12T23:59:59Z'],
    ['month', '2026-11-20T00:00:00Z', '2026-11-19T23:59:59Z'],
  ] as const)('%s goes back whole UTC days: %s is in, %s is not', (postedWithin, kept, old) => {
    expect(verdict({ postedAt: kept }, { postedWithin })).toBe(KEPT);
    expect(verdict({ postedAt: old }, { postedWithin })).toBe('not_relevant posted_too_early');
  });

  it('keeps a job that states no date, or none that can be read, and says so', () => {
    for (const job of [{}, { postedAt: 'soon' }]) {
      expect(verdict(job, { postedWithin: 'day' })).toBe(`${KEPT} posted_not_stated`);
      expect(isPostedWithin(job, 'day', NOW)).toBeUndefined();
      expect(verdict(job, {})).toBe(KEPT);
    }
  });

  it('keeps a job dated ahead', () => {
    expect(verdict({ postedAt: '2026-12-25T00:00:00Z' }, { postedWithin: 'day' })).toBe(KEPT);
  });
});

describe('only jobs that state pay', () => {
  it('hides a job with no pay, or pay with no amount; off, hides nothing', () => {
    expect(verdict({ salary: PAY }, { payStatedOnly: true })).toBe(KEPT);
    for (const job of [{}, { salary: { currency: 'USD', period: 'year' } }]) {
      expect(verdict(job, { payStatedOnly: true })).toBe('not_relevant no_stated_pay');
      expect(verdict(job, { payStatedOnly: false })).toBe(KEPT);
    }
  });

  it('beside a minimum pay, keeps stated pay that can’t be compared', () => {
    const search = {
      payStatedOnly: true,
      minSalary: { amount: 90_000, currency: 'USD', period: 'year' },
    };
    expect(verdict({ salary: PAY }, search)).toBe(KEPT);
    expect(verdict({ salary: { ...PAY, currency: 'EUR' } }, search)).toBe(KEPT);
    expect(verdict({}, search)).toBe('not_relevant no_stated_pay');
  });
});

describe('all three together', () => {
  const all: Partial<FilterSearch> = {
    excludeCompanies: ['Example Corp'],
    postedWithin: 'week',
    payStatedOnly: true,
  };

  it('names every one that hides a job', () => {
    const old = { companyName: 'Example', postedAt: '2026-10-01T00:00:00Z' };
    expect(verdict(old, all)).toBe('not_relevant company_left_out posted_too_early no_stated_pay');
    const good = { companyName: 'Sample', postedAt: '2026-12-18T00:00:00Z', salary: PAY };
    expect(verdict(good, all)).toBe(KEPT);
  });

  it('decides the daily picks too', () => {
    const line = (jobId: string, over: Partial<SnapshotLine> = {}): PoolJob =>
      poolJob({
        boardKey: 'greenhouse:sample',
        jobId,
        title: 'Backend Engineer',
        jobUrl: `https://boards.greenhouse.io/sample/jobs/${jobId}`,
        locations: [],
        field: 'it',
        occ: { method: 'rule', confidence: 1 },
        classifierVersion: 5,
        firstSeenAt: '2026-12-10T00:00:00.000Z',
        changedAt: '2026-12-10T00:00:00.000Z',
        rev: 1,
        dupKey: 'sample|backend engineer|',
        hasDescription: false,
        source: { adapter: 'greenhouse' },
        seq: 1,
        salary: PAY as SnapshotLine['salary'] & object,
        postedAt: '2026-12-18T00:00:00.000Z',
        ...over,
      }) as PoolJob;
    const { salary: _, ...noPay } = line('no-pay').facts;
    const pool = [
      line('fits'),
      line('company', { companyName: 'Example, Inc.' }),
      line('board', { boardKey: 'greenhouse:example' }),
      line('old', { postedAt: '2026-12-01T00:00:00.000Z' }),
      { ...line('no-pay'), facts: noPay },
    ];
    const options = { now: new Date(NOW), adapters: new Set(['greenhouse']) };
    expect(rankPool(pool, wants(all), options).map((job) => job.jobId)).toEqual(['fits']);
    expect(rankPool(pool, wants({}), options)).toHaveLength(5);
  });
});
