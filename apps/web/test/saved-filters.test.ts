import { describe, expect, it } from 'vitest';
import {
  leftOutText,
  savedFiltersText,
  savedRolesText,
  understoodParts,
} from '../src/components/jobs/saved-filters.ts';
import { perPeriod } from '../src/copy/index.ts';
import type { LeftOut, SavedFilters, Understood } from '../src/lib/api/open-jobs.ts';

describe('how many jobs each filter left out, in words (#1036)', () => {
  it.each<[string, LeftOut | undefined, string | undefined]>([
    ['no count given', undefined, undefined],
    ['none left out', {}, undefined],
    ['a count of none', { excludeCompanies: 0 }, undefined],
    ['one company’s job', { excludeCompanies: 1 }, 'Left out: 1 from a company you leave out.'],
    [
      'two, in the page’s order',
      { payStatedOnly: 12, excludeCompanies: 4 },
      'Left out: 4 from companies you leave out, 12 with no stated pay.',
    ],
    [
      'one of each',
      { excludeCompanies: 1, excludeWords: 1, postedWithin: 1, payStatedOnly: 1, minPay: 1 },
      'Left out: 1 from a company you leave out, 1 with a word you leave out, 1 posted earlier, 1 with no stated pay, 1 that pays less than you want.',
    ],
    [
      'several of the rest',
      { excludeWords: 2, postedWithin: 3, minPay: 5 },
      'Left out: 2 with words you leave out, 3 posted earlier, 5 that pay less than you want.',
    ],
    ['a filter newer than this page', { newer: 3 } as LeftOut, undefined],
  ])('%s', (_, leftOut, words) => {
    expect(leftOutText(leftOut)).toBe(words);
  });

  it('in another sentence, and still nothing for none', () => {
    const line = 'By your filters: {list}.';
    expect(leftOutText({ excludeCompanies: 1 }, line)).toBe(
      'By your filters: 1 from a company you leave out.',
    );
    expect(leftOutText({}, line)).toBeUndefined();
  });
});

describe('the saved filters a search used, in words (#875)', () => {
  it.each<[string, SavedFilters | undefined, string | undefined]>([
    ['none given', undefined, undefined],
    ['nothing in it', {}, undefined],
    [
      'the usual three',
      { countries: ['US'], workplace: ['remote'], levels: ['senior'] },
      'Remote, United States, senior',
    ],
    [
      'target roles, which have a line of their own (#919)',
      { roles: [{ title: 'Nurse' }] },
      undefined,
    ],
    ['a country saved as a place, once', { countries: ['US'], places: ['US'] }, 'United States'],
    [
      'cities, without the country they narrow',
      { countries: ['US', 'GB'], places: ['Austin, TX, US', 'London, GB'] },
      'Austin (TX), London',
    ],
    [
      'a city, and the whole of another country',
      { countries: ['GB', 'IN'], places: ['London, GB', 'IN'] },
      'London, India',
    ],
    [
      'many places: the first three, the rest counted',
      { places: ['Pune, IN', 'Delhi, IN', 'Kochi, IN', 'Goa, IN', 'Surat, IN'] },
      'Pune, Delhi, Kochi, 2 more places',
    ],
    ['one more place', { places: ['A, IN', 'B, IN', 'C, IN', 'D, IN'] }, 'A, B, C, 1 more place'],
    [
      'where and how',
      { workplace: ['hybrid', 'onsite'], employmentTypes: ['full_time', 'contract'] },
      'Hybrid, On-site, full-time, contract',
    ],
    ['levels', { levels: ['mid', 'lead'] }, 'mid-level, lead'],
    [
      'the lowest pay',
      { minPay: { amount: 120000, currency: 'USD', period: 'year' } },
      'pay from 120,000 USD a year',
    ],
    ['sponsors only', { sponsorsOnly: true }, 'sponsors visas'],
    ['one company left out (#1036)', { excludeCompanies: ['Contoso'] }, 'leaving out 1 company'],
    ['companies left out', { excludeCompanies: ['Contoso', 'Litware'] }, 'leaving out 2 companies'],
    ['no company left out', { excludeCompanies: [] }, undefined],
    ['the last day', { postedWithin: 'day' }, 'posted in the last day'],
    ['the last 3 days', { postedWithin: 'three_days' }, 'posted in the last 3 days'],
    ['the last week', { postedWithin: 'week' }, 'posted in the last week'],
    ['the last month', { postedWithin: 'month' }, 'posted in the last month'],
    ['only stated pay', { payStatedOnly: true }, 'only jobs that state pay'],
    [
      'the three beside others',
      {
        workplace: ['remote'],
        excludeCompanies: ['Contoso', 'Litware'],
        postedWithin: 'week',
        payStatedOnly: true,
        excludeWords: ['crypto'],
      },
      'Remote, only jobs that state pay, posted in the last week, without “crypto”, leaving out 2 companies',
    ],
    [
      'words left out',
      { excludeWords: ['crypto', 'sales', 'casino', 'night', 'intern'] },
      'without “crypto”, without “sales”, without “casino”, 2 more words left out',
    ],
    [
      'a value newer than this page, as it is',
      { countries: ['??'], workplace: ['orbit'], levels: ['wizard'] },
      'orbit, ??, wizard',
    ],
  ])('%s', (_, saved, words) => {
    expect(savedFiltersText(saved)).toBe(words);
  });

  it('a field newer than this page changes nothing', () => {
    const newer = { levels: ['senior'], newerField: 'week' };
    expect(savedFiltersText(newer)).toBe('senior');
    expect(savedFiltersText({ newerField: 'week' } as SavedFilters)).toBeUndefined();
  });
});

describe('the target roles a search was for, in words (#919)', () => {
  const titled = (...titles: string[]) => ({ roles: titles.map((title) => ({ title })) });

  it.each<[string, SavedFilters | undefined, string | undefined]>([
    ['none given', undefined, undefined],
    ['other filters alone', { levels: ['senior'] }, undefined],
    ['an empty list', { roles: [] }, undefined],
    ['one', titled('Data Engineer'), 'Data Engineer'],
    ['three', titled('A', 'B', 'C'), 'A, B, C'],
    ['four: the first three, the rest counted', titled('A', 'B', 'C', 'D'), 'A, B, C and 1 more'],
    ['five', titled('A', 'B', 'C', 'D', 'E'), 'A, B, C and 2 more'],
    ['one title saved twice, once', titled('A', 'A'), 'A'],
  ])('%s', (_, saved, words) => {
    expect(savedRolesText(saved)).toBe(words);
  });

  it('reads the title alone; a field newer than this page changes nothing', () => {
    const role = { title: 'Nurse', altTitles: ['RN'], levels: ['senior'], shift: 'night' };
    expect(savedRolesText({ roles: [role] })).toBe('Nurse');
  });
});

describe('what was read out of the words typed, in words (#890)', () => {
  it.each<[string, Understood | undefined, string | undefined]>([
    ['none given', undefined, undefined],
    ['nothing in it', {}, undefined],
    ['remote', { remote: true }, 'Remote'],
    ['hybrid', { workplace: 'hybrid' }, 'Hybrid'],
    ['on site', { workplace: 'onsite' }, 'On-site'],
    ['remote or hybrid (#1014)', { workplace: 'remote_or_hybrid' }, 'Remote or hybrid'],
    ['a level', { level: 'junior' }, 'Junior'],
    ['the middle level', { level: 'mid' }, 'Mid-level'],
    ['full time', { employmentType: 'full_time' }, 'Full-time'],
    ['part time', { employmentType: 'part_time' }, 'Part-time'],
    ['a contract', { employmentType: 'contract' }, 'Contract'],
    [
      'the lowest pay a year (#921)',
      { minPay: { amount: 150000, currency: 'USD', period: 'year' } },
      'pay from 150,000 USD a year',
    ],
    [
      'the lowest pay an hour, between the kind of job and the place',
      {
        place: 'Leeds',
        employmentType: 'contract',
        minPay: { amount: 45.5, currency: 'GBP', period: 'hour' },
      },
      'Contract · pay from 45.5 GBP an hour · Leeds',
    ],
    [
      'the lowest pay a month',
      { minPay: { amount: 80000, currency: 'INR', period: 'month' } },
      'pay from 80,000 INR a month',
    ],
    [
      'a period newer than this page, as it is',
      { minPay: { amount: 900, currency: 'USD', period: 'week' } },
      'pay from 900 USD a week',
    ],
    ['a place, as given', { place: 'Bay Area' }, 'Bay Area'],
    ['sponsorship', { sponsor: 'sponsors' }, 'Sponsors visas'],
    [
      'all, always in one order',
      { sponsor: 'sponsors', place: 'Seattle', level: 'junior', remote: true },
      'Remote · Junior · Seattle · Sponsors visas',
    ],
    [
      'the same with the newer parts (#900)',
      {
        sponsor: 'sponsors',
        place: 'Seattle',
        employmentType: 'contract',
        level: 'mid',
        workplace: 'hybrid',
      },
      'Hybrid · Mid-level · Contract · Seattle · Sponsors visas',
    ],
    [
      'more than one level (#1035)',
      { level: ['senior', 'lead', 'wizard'], place: 'Seattle' },
      'Senior · Lead · Seattle',
    ],
    [
      'values newer than this page, left out',
      { workplace: 'orbit', level: 'wizard', employmentType: 'gig', sponsor: 'not_wont' },
      undefined,
    ],
  ])('%s', (_, read, words) => {
    expect(understoodParts(read).join(' · ') || undefined).toBe(words);
  });

  it('a field newer than this page changes nothing', () => {
    const newer = { query: 'data analyst', posted: 'week' };
    expect(understoodParts({ ...newer, level: 'mid', place: 'Seattle' })).toEqual([
      'Mid-level',
      'Seattle',
    ]);
    expect(understoodParts(newer as Understood)).toEqual([]);
  });
});

describe('what a pay is for, in words (#919)', () => {
  it.each([
    ['year', 'a year'],
    ['month', 'a month'],
    ['hour', 'an hour'],
    ['week', 'a week'],
  ])('%s: %s', (period, words) => {
    expect(perPeriod(period)).toBe(words);
    expect(savedFiltersText({ minPay: { amount: 45, currency: 'USD', period } })).toBe(
      `pay from 45 USD ${words}`,
    );
  });
});
