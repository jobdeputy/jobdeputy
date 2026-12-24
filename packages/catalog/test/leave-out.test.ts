import { describe, expect, it } from 'vitest';
import { leaveOut, type OwnJob, onlyFilter, unlisted } from '../src/leave-out.js';

/** #1036: whether a job the person has is listed for them now. Synthetic employers only. */
const NOW = Date.parse('2026-12-20T18:30:00Z');
const PAY = { min: 100_000 };
const JOB: OwnJob = {
  status: 'new',
  companyName: 'Example Corp',
  companyKey: 'greenhouse:example',
  postedAt: '2026-12-01',
};
const ALL = {
  excludeCompanies: ['Example'],
  postedWithin: 'week',
  payStatedOnly: true,
} as const;

describe('each setting', () => {
  it.each<[string, Parameters<typeof unlisted>[0], Partial<OwnJob>, string[]]>([
    ['no settings', undefined, {}, []],
    ['none set', {}, {}, []],
    ['an empty list and an empty name', { excludeCompanies: ['', '  '] }, {}, []],
    ['a company', { excludeCompanies: ['Example'] }, {}, ['company_left_out']],
    [
      'a company written another way',
      { excludeCompanies: ['EXAMPLE, Inc.'] },
      {},
      ['company_left_out'],
    ],
    [
      'a company named by its board',
      { excludeCompanies: ['Example'] },
      { companyName: undefined },
      ['company_left_out'],
    ],
    ['another company', { excludeCompanies: ['Exam'] }, {}, []],
    [
      'a company nobody names',
      { excludeCompanies: ['Example'] },
      { companyName: undefined, companyKey: 'jobs.example.com/careers' },
      [],
    ],
    ['posted earlier', { postedWithin: 'week' }, {}, ['posted_too_early']],
    ['posted in time', { postedWithin: 'month' }, {}, []],
    ['no posted date', { postedWithin: 'day' }, { postedAt: undefined }, []],
    ['no pay', { payStatedOnly: true }, {}, ['no_stated_pay']],
    ['pay without an amount', { payStatedOnly: true }, { salary: {} }, ['no_stated_pay']],
    ['stated pay', { payStatedOnly: true }, { salary: PAY }, []],
    ['pay not asked for', { payStatedOnly: false }, {}, []],
    ['all three', ALL, {}, ['company_left_out', 'posted_too_early', 'no_stated_pay']],
  ])('%s', (_, settings, over, reasons) => {
    expect(unlisted(settings, NOW)({ ...JOB, ...over })).toEqual(reasons);
  });

  it('a job goes stale by itself: in the last week today, and not in two days', () => {
    const job = { ...JOB, postedAt: '2026-12-14' };
    expect(unlisted({ postedWithin: 'week' }, NOW)(job)).toEqual([]);
    expect(unlisted({ postedWithin: 'week' }, NOW + 2 * 86_400_000)(job)).toEqual([
      'posted_too_early',
    ]);
  });
});

describe('always listed, whatever the settings', () => {
  it.each<[string, Partial<OwnJob>]>([
    ['applied to', { status: 'applied' }],
    ['at a later stage', { status: 'interviewing' }],
    ['pasted by the person', { origin: 'pasted' }],
    ['handed over by their assistant', { origin: 'agent' }],
    ['with a tailored résumé', { materials: { resumeDocumentId: 'R1' } }],
    ['with a cover letter', { materials: { coverLetterDocumentId: 'L1' } }],
  ])('%s', (_, over) => {
    const job = { ...JOB, ...over };
    expect(unlisted(ALL, NOW)(job)).toEqual([]);
    // Only the rule for a person's own jobs says so: a crawl judges by the settings.
    expect(leaveOut(ALL, NOW)(job)).toHaveLength(3);
  });

  it('not a job found another way, or with nothing made for it', () => {
    expect(unlisted(ALL, NOW)({ ...JOB, origin: 'catalog', materials: {} })).toHaveLength(3);
  });
});

it('counts a job for a filter only when that one alone left it out', () => {
  expect(onlyFilter(['company_left_out'])).toBe('excludeCompanies');
  expect(onlyFilter(['posted_too_early'])).toBe('postedWithin');
  expect(onlyFilter(['no_stated_pay'])).toBe('payStatedOnly');
  expect(onlyFilter(['salary_below'])).toBe('minPay');
  expect(onlyFilter(['excluded_word:crypto'])).toBe('excludeWords');
  for (const none of [[], ['place'], ['company_left_out', 'no_stated_pay']]) {
    expect(onlyFilter(none)).toBeUndefined();
  }
});
