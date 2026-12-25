import { payMeets } from '@jobdeputy/catalog/leave-out';
import { describe, expect, it } from 'vitest';
import {
  changeSettings,
  nextRound,
  type OfferJob,
  reasonLink,
  reasonOffer,
} from '../src/components/jobs/reason-offer.ts';

/** #1037: what a reason for putting a job aside may change in the search settings. */

const JOB: OfferJob = {
  title: 'Senior Backend Engineer',
  companyKey: 'greenhouse:acme',
  companyName: 'Acme',
  salary: { min: 150_000, max: 190_000, currency: 'USD', period: 'year' },
  workplace: 'hybrid',
  level: 'senior',
};
const NONE = {
  version: 3,
  locations: [],
  workplace: [],
  employmentTypes: [],
  seniority: [],
  excludeKeywords: [],
};
const usd = (amount: number, period = 'year', currency = 'USD') => ({ amount, currency, period });

describe('Not this company', () => {
  const offer = (job: Partial<OfferJob>, search = {}) =>
    reasonOffer('company', { ...JOB, ...job }, { ...NONE, ...search }, []);

  it('adds the company to the ones left out, after those there', () => {
    expect(offer({}, { excludeCompanies: ['Globex'] })).toEqual({
      kind: 'company',
      company: 'Acme',
      change: { key: 'excludeCompanies', value: ['Globex', 'Acme'] },
    });
  });

  it('names one with no name by its board, as the filter does', () => {
    expect(
      offer({ companyName: undefined, companyKey: 'greenhouse:acme-robotics' } as never),
    ).toMatchObject({ company: 'acme-robotics' });
    expect(
      offer({
        companyName: undefined,
        companyKey: 'workday:cadence.wd1.myworkdayjobs.com/site',
      } as never),
    ).toMatchObject({ company: 'Cadence' });
  });

  it.each([
    ['left out already, by any spelling', {}, { excludeCompanies: ['ACME, Inc.'] }],
    [
      'known only by a site’s address, which would match nothing',
      { companyName: undefined, companyKey: 'site:jobs.example.com' },
      {},
    ],
    [
      'a list that is full',
      {},
      { excludeCompanies: Array.from({ length: 50 }, (_, i) => `C${i}`) },
    ],
    ['a name too long to save', { companyName: 'a'.repeat(101) }, {}],
  ])('offers nothing: %s', (_why, job, search) => {
    expect(offer(job as never, search)).toBeUndefined();
  });
});

describe('Pay too low', () => {
  const offer = (salary: unknown, minSalary?: unknown) =>
    reasonOffer('pay', { ...JOB, salary } as OfferJob, { ...NONE, minSalary }, []);

  it.each([
    ['no lowest pay yet', undefined],
    ['one this job meets', usd(190_000)],
  ])('offers the next round number over its top pay: %s', (_why, least) => {
    expect(offer(JOB.salary, least)).toEqual({
      kind: 'pay',
      pay: usd(195_000),
      change: { key: 'minSalary', value: usd(195_000) },
    });
  });

  it('reads one stated amount as its top, in its own currency and period', () => {
    expect(offer({ min: 24.5, currency: 'GBP', period: 'hour' })).toMatchObject({
      pay: usd(25, 'hour', 'GBP'),
    });
  });

  it.each([
    ['no stated pay', undefined, undefined],
    ['pay with no amount', { currency: 'USD', period: 'year' }, undefined],
    ['another currency', JOB.salary, usd(100_000, 'year', 'GBP')],
    ['another period', JOB.salary, usd(40, 'hour')],
    ['a period the settings don’t have', { max: 900, currency: 'USD', period: 'week' }, undefined],
    ['a lowest pay that leaves it out already', JOB.salary, usd(200_000)],
    ['too little to be a year’s pay', { max: 330, currency: 'USD', period: 'year' }, undefined],
  ])('offers nothing: %s', (_why, salary, least) => {
    expect(offer(salary, least)).toBeUndefined();
  });

  it('is always just over the pay, and leaves the job out by the search’s own rule', () => {
    for (const pay of [15, 24.5, 95_000, 100_000, 180_000, 199_999, 200_000, 2_500_000]) {
      const next = nextRound(pay);
      expect(next).toBeGreaterThan(pay);
      expect(next - pay).toBeLessThanOrEqual(Math.max(pay / 20, 1));
      expect(Number.isInteger(next)).toBe(true);
      const salary = { max: pay, currency: 'USD', period: pay < 100 ? 'hour' : 'year' };
      expect(payMeets({ salary }, { ...salary, amount: next })).toBe(false);
    }
    expect([95_000, 180_000, 190_000, 2_500_000].map(nextRound)).toEqual([
      96_000, 185_000, 195_000, 2_600_000,
    ]);
  });
});

describe('Wrong level', () => {
  const offer = (job: Partial<OfferJob>, seniority: string[], roles: object[] = []) =>
    reasonOffer('level', { ...JOB, ...job }, { ...NONE, seniority }, roles as never);

  it('takes the job’s level off the levels looked for', () => {
    const roles = [{ seniority: [] }, { active: false, seniority: ['mid'] }];
    expect(offer({}, ['mid', 'senior'], roles)).toEqual({
      kind: 'level',
      level: 'senior',
      change: { key: 'seniority', value: ['mid'] },
    });
  });

  it.each<[string, Partial<OfferJob>, string[], object[]]>([
    ['the job says no level', { level: undefined }, ['mid', 'senior'], []],
    ['any level is looked for', {}, [], []],
    ['it is the only one, and none would mean any', {}, ['senior'], []],
    ['it is off already', {}, ['mid', 'lead'], []],
    ['a role has levels of its own', {}, ['mid', 'senior'], [{ seniority: ['senior'] }]],
    ['its title can mean several', { title: 'Staff Engineer' }, ['mid', 'senior'], []],
  ])('offers nothing: %s', (_why, job, seniority, roles) => {
    expect(offer(job, seniority, roles)).toBeUndefined();
  });
});

describe('the other reasons', () => {
  it('offer no change; two of them have a way to the settings', () => {
    for (const reason of ['place', 'kind', 'other', undefined] as const) {
      expect(reasonOffer(reason, JOB, NONE, [])).toBeUndefined();
    }
    expect(reasonLink('kind', JOB)).toBe('words');
    expect(reasonLink('place', JOB)).toBe('workplace');
    const { workplace: _, ...noWorkplace } = JOB;
    expect(reasonLink('place', noWorkplace)).toBeUndefined();
    for (const reason of ['other', 'company', 'pay', 'level', undefined] as const) {
      expect(reasonLink(reason, JOB)).toBeUndefined();
    }
  });
});

describe('changeSettings', () => {
  it('changes one setting, and puts back one that was never set', () => {
    const saved = { ...NONE, minSalary: usd(100_000), updatedAt: 'x' };
    const next = changeSettings(saved, { key: 'excludeCompanies', value: ['Acme'] });
    expect(next).toEqual({ ...NONE, minSalary: usd(100_000), excludeCompanies: ['Acme'] });
    expect(changeSettings(next ?? {}, { key: 'excludeCompanies', value: undefined })).toEqual({
      ...NONE,
      minSalary: usd(100_000),
    });
    expect(changeSettings(saved, { key: 'minSalary', value: undefined })).toEqual(NONE);
  });
});
