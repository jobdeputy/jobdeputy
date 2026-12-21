import { describe, expect, it } from 'vitest';
import {
  EmployersOut,
  employerNames,
  type PoolJob,
  pickPay,
  poolJob,
  rankPool,
} from '../src/daily-picks.js';
import type { FilterProfile, FilterRole, FilterSearch } from '../src/job-filter.js';
import type { SnapshotLine } from '../src/publish.js';

/** Synthetic people, employers and postings only. */
const NOW = new Date('2026-12-20T08:35:00Z');
const line = (id: string, over: Partial<SnapshotLine> = {}): SnapshotLine => ({
  boardKey: 'greenhouse:acme',
  jobId: id,
  title: 'Backend Engineer',
  jobUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
  companyName: 'Acme',
  locations: [{ text: 'Seattle, WA', city: 'Seattle', region: 'WA', country: 'US' }],
  countries: ['US'],
  field: 'it',
  family: 'software',
  occ: { method: 'rule', confidence: 1 },
  classifierVersion: 5,
  firstSeenAt: '2026-12-10T00:00:00.000Z',
  changedAt: '2026-12-10T00:00:00.000Z',
  rev: 1,
  dupKey: 'acme|backend engineer|seattle',
  hasDescription: false,
  source: { adapter: 'greenhouse' },
  seq: 1,
  ...over,
});
const job = (id: string, over: Partial<SnapshotLine> = {}) => poolJob(line(id, over)) as PoolJob;
const role = (over: Partial<FilterRole> = {}): FilterRole => ({
  roleId: 'R1',
  title: 'Backend Engineer',
  altTitles: [],
  seniority: [],
  exclude: [],
  priority: 50,
  ...over,
});
const search = (over: Partial<FilterSearch> = {}): FilterSearch => ({
  locations: [{ country: 'US' }],
  workplace: [],
  employmentTypes: [],
  seniority: [],
  excludeKeywords: [],
  ...over,
});
const profile = (over: Partial<FilterProfile> = {}): FilterProfile => ({
  roles: [role()],
  search: search(),
  skills: [],
  ...over,
});
const H1B = {
  source: 'uscis_h1b',
  matchedName: 'ACME INC',
  approvals: 9,
  asOf: '2026-11-01',
} as const;
const pay = (min: number, max: number, currency = 'USD') => ({
  min,
  max,
  currency,
  period: 'year',
});
const ranked = (
  pool: PoolJob[],
  who: FilterProfile = profile(),
  adapters: string[] = ['greenhouse'],
  now = NOW,
) => rankPool(pool, who, { now, adapters: new Set(adapters) }).map((j) => j.jobId);

describe('poolJob (#551)', () => {
  it('leaves out a line without a web address, a title or a readable date', () => {
    expect(poolJob(line('a', { jobUrl: 'javascript:alert(1)' }))).toBeUndefined();
    expect(poolJob(line('a', { title: undefined as unknown as string }))).toBeUndefined();
    expect(poolJob(line('a', { firstSeenAt: 'soon' }))).toBeUndefined();
  });
});

describe('employerNames (#551, #528)', () => {
  const same = (a: string[], b: string[]) => {
    const out = new EmployersOut();
    out.add(a);
    return out.has(b);
  };
  it('knows one employer on two boards by its name, whatever its legal suffix', () => {
    expect(
      same(employerNames('greenhouse:acme', 'Acme, Inc.'), employerNames('lever:acmehq', 'ACME')),
    ).toBe(true);
  });
  it('knows it by its government record when the names differ', () => {
    expect(
      same(
        employerNames('greenhouse:acme', 'Acme', H1B),
        employerNames('lever:x', 'Rocket Skates', H1B),
      ),
    ).toBe(true);
  });
  it('keeps two employers apart, and says nothing of brands with no record in common', () => {
    expect(same(employerNames('greenhouse:acme', 'Acme'), employerNames('lever:b', 'Beta'))).toBe(
      false,
    );
  });
  it('makes no name of an empty one', () => {
    expect(employerNames('lever:a', '')).toEqual(['board:lever:a']);
    expect(employerNames('lever:a', undefined)).toEqual(['board:lever:a']);
  });
});

describe('rankPool (#551)', () => {
  it('ranks by role priority, then stated pay, then a known sponsor, then the newest', () => {
    const who = profile({
      roles: [role({ priority: 90 }), role({ roleId: 'R2', title: 'Data Engineer', priority: 40 })],
      search: search({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } }),
    });
    const pool = [
      job('data-all', { title: 'Data Engineer', salary: pay(200_000, 250_000), sponsor: H1B }),
      job('new', { postedAt: '2026-12-19' }),
      job('old', { postedAt: '2026-12-01' }),
      job('sponsor', { sponsor: H1B, postedAt: '2026-11-30' }),
      job('paid', { salary: pay(140_000, 160_000), postedAt: '2026-11-25' }),
    ];
    const order = ['paid', 'sponsor', 'new', 'old', 'data-all'];
    expect(ranked(pool, who)).toEqual(order);
    expect(ranked([...pool].reverse(), who)).toEqual(order);
  });

  it('settles a full tie by the job’s ID, then its board', () => {
    const a = job('a');
    const b = job('b');
    const other = job('a', { boardKey: 'greenhouse:zeta' });
    expect(ranked([b, a])).toEqual(['a', 'b']);
    const keys = (pool: PoolJob[]) =>
      rankPool(pool, profile(), { now: NOW, adapters: new Set(['greenhouse']) }).map(
        (j) => j.boardKey,
      );
    expect(keys([other, a])).toEqual(['greenhouse:acme', 'greenhouse:zeta']);
    expect(keys([a, other])).toEqual(['greenhouse:acme', 'greenhouse:zeta']);
  });

  it('does not let a posting dated ahead go before today’s', () => {
    expect(
      ranked([
        job('b', { postedAt: '2027-06-01' }),
        job('a', { postedAt: '2026-12-20T08:35:00Z' }),
      ]),
    ).toEqual(['a', 'b']);
  });

  it('gives a job published for two countries once', () => {
    expect(ranked([job('a'), job('a')])).toEqual(['a']);
  });

  it('keeps every open job of the last 30 days, not only today’s', () => {
    const edge = new Date(NOW.getTime() - 30 * 86_400_000).toISOString();
    const past = new Date(NOW.getTime() - 30 * 86_400_000 - 1).toISOString();
    expect(
      ranked([job('edge', { firstSeenAt: edge }), job('past', { firstSeenAt: past })]),
    ).toEqual(['edge']);
  });

  it('leaves out a source whose adapter is off', () => {
    expect(ranked([job('a')], profile(), ['lever'])).toEqual([]);
  });

  it('never gives a job that does not fit: title, pay below the minimum, place', () => {
    const who = profile({
      search: search({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } }),
    });
    expect(
      ranked(
        [
          job('title', { title: 'Account Executive' }),
          job('pay', { salary: pay(90_000, 120_000) }),
          job('place', { locations: [{ text: 'London', city: 'London', country: 'GB' }] }),
        ],
        who,
      ),
    ).toEqual([]);
  });

  it('leaves out a job whose text refuses sponsorship where the person needs it, and only there', () => {
    const refusing = job('a', { facets: { sponsorship: 'not_offered' }, sponsor: H1B });
    expect(ranked([refusing], profile({ needsSponsorshipIn: ['US'] }))).toEqual([]);
    expect(ranked([refusing], profile({ needsSponsorshipIn: ['GB'] }))).toEqual(['a']);
    expect(ranked([refusing])).toEqual(['a']);
    const remote = job('b', {
      locations: [{ text: 'Remote' }],
      workplace: 'remote',
      remoteCountries: ['US'],
      facets: { sponsorship: 'not_offered' },
    });
    expect(ranked([remote], profile({ needsSponsorshipIn: ['US'] }))).toEqual([]);
  });

  it('keeps only known sponsors when the person asked for them', () => {
    const who = profile({ search: search({ sponsorsOnly: true }) });
    expect(ranked([job('a'), job('b', { sponsor: H1B })], who)).toEqual(['b']);
  });
});

describe('pickPay (#551)', () => {
  const min = profile({
    search: search({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } }),
  });
  it('says what the job’s pay tells of the minimum', () => {
    expect(pickPay({ salary: pay(140_000, 160_000) }, min)).toBe('meets');
    expect(pickPay({}, min)).toBe('not_stated');
    expect(pickPay({ salary: pay(100_000, 120_000, 'GBP') }, min)).toBe('not_compared');
  });
  it('says nothing without a minimum', () => {
    expect(pickPay({ salary: pay(1, 2) }, profile())).toBeUndefined();
  });
});
