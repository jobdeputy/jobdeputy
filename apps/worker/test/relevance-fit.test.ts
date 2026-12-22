import type { JobPosting } from '@jobdeputy/db';
import { describe, expect, it, vi } from 'vitest';
import { type FitInputs, fitJobs, type ShownStore } from '../src/relevance/fit.js';

const RECORD = {
  source: 'uscis_h1b' as const,
  matchedName: 'ACME ROBOTICS INC',
  approvals: 42,
  fiscalYear: 2026,
  asOf: '2026-12-01',
};

const posting = (jobId: string, postedAt: string, over: Partial<JobPosting> = {}) =>
  ({
    jobId,
    companyKey: 'acme.example',
    companyName: 'Acme',
    title: 'Backend Engineer',
    jobUrl: `https://acme.example/jobs/${jobId}`,
    locations: [{ text: 'Austin, TX', country: 'US' }],
    postedAt,
    ...over,
  }) as JobPosting;

const inputs = (needsSponsorshipIn: string[]): FitInputs => ({
  profile: {
    roles: [
      {
        roleId: 'r1',
        title: 'Backend engineer',
        altTitles: [],
        seniority: [],
        exclude: [],
        priority: 50,
      },
    ],
    skills: [],
    needsSponsorshipIn,
  },
  companyLimit: 1,
  expiryDays: 14,
  relevanceMaxJobs: 50,
  relevanceMinScore: 30,
});

function store() {
  const put = vi.fn<ShownStore['put']>(async () => {});
  return { get: async () => ({ shown: {}, version: 0 }), put } satisfies ShownStore;
}

describe('the crawl’s ranking and visa sponsorship (#554)', () => {
  const silent = posting('silent', '2026-12-20');
  const sponsor = posting('sponsor', '2026-12-01', { employerSponsor: RECORD });

  it('shows a known sponsor before a newer job that says nothing, for someone who needs one', async () => {
    const shown = store();
    const result = await fitJobs('u1', [silent, sponsor], inputs(['US']), shown);
    expect(result.ranked).toEqual(['sponsor', 'silent']);
    expect(shown.put.mock.calls[0]?.[2]).toEqual({ sponsor: { p: 50, t: '2026-12-01', v: 1 } });
    // Neither is hidden for what is not known.
    expect(result.relevant).toBe(2);
  });

  it('changes nothing for anyone else: the newest first', async () => {
    for (const needs of [[], ['GB']]) {
      const shown = store();
      const result = await fitJobs('u1', [silent, sponsor], inputs(needs), shown);
      expect(result.ranked).toEqual(['silent', 'sponsor']);
      expect(shown.put.mock.calls[0]?.[2]).toEqual({ silent: { p: 50, t: '2026-12-20' } });
    }
  });
});
