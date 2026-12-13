import { describe, expect, it } from 'vitest';
import {
  type EmployerSponsor,
  jobSponsorship,
  jobsPageQuery,
  matchesQuery,
  passesSponsorFilter,
} from '../src/index.js';

const uscis: EmployerSponsor = {
  source: 'uscis_h1b',
  matchedName: 'STRIPE INC',
  approvals: 55,
  fiscalYear: 2023,
  asOf: '2026-12-11',
};

describe('jobSponsorship (#399)', () => {
  it('takes the text’s word first, over any employer record', () => {
    expect(jobSponsorship('not_offered', uscis)).toEqual({
      value: 'wont_sponsor',
      from: 'job_text',
    });
    expect(jobSponsorship('offered', undefined)).toEqual({ value: 'sponsors', from: 'job_text' });
  });

  it('takes the employer’s record when the text says nothing', () => {
    expect(jobSponsorship(undefined, uscis)).toEqual({
      value: 'sponsors',
      from: 'uscis_h1b',
      matchedName: 'STRIPE INC',
      approvals: 55,
      fiscalYear: 2023,
      asOf: '2026-12-11',
    });
  });

  it('knows nothing from nothing: no value, never "won’t"', () => {
    expect(jobSponsorship(undefined, undefined)).toBeUndefined();
  });
});

describe('the sponsor filter (#399)', () => {
  const sponsors = jobSponsorship(undefined, uscis);
  const wont = jobSponsorship('not_offered', undefined);

  it('keeps known sponsors only with "sponsors"', () => {
    expect(passesSponsorFilter(sponsors, 'sponsors')).toBe(true);
    expect(passesSponsorFilter(undefined, 'sponsors')).toBe(false);
    expect(passesSponsorFilter(wont, 'sponsors')).toBe(false);
  });

  it('hides only a refusal with "not_wont"', () => {
    expect(passesSponsorFilter(wont, 'not_wont')).toBe(false);
    expect(passesSponsorFilter(undefined, 'not_wont')).toBe(true);
    expect(passesSponsorFilter(sponsors, 'not_wont')).toBe(true);
  });

  it('hides nothing when left out', () => {
    expect(passesSponsorFilter(wont, undefined)).toBe(true);
  });

  it('is read from the jobs and matches queries, and refuses any other value', () => {
    expect(jobsPageQuery.parse({ sponsor: 'sponsors' }).sponsor).toBe('sponsors');
    expect(matchesQuery.parse({ sponsor: 'not_wont' }).sponsor).toBe('not_wont');
    expect(matchesQuery.parse({})).toEqual({});
    expect(matchesQuery.safeParse({ sponsor: 'maybe' }).success).toBe(false);
    expect(matchesQuery.safeParse({ other: '1' }).success).toBe(false);
  });
});
