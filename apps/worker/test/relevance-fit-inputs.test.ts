import { describe, expect, it } from 'vitest';
import { fitInputsLoader } from '../src/relevance/fit.js';

/** Synthetic answers only (never a real person's). */
function loader(
  workAuthorization?: { country: string; authorized: boolean; needsSponsorship: boolean }[],
) {
  return fitInputsLoader({
    preferences: { listRoles: async () => [], getSearch: async () => undefined },
    profiles: { get: async () => undefined },
    applicants: {
      get: async () =>
        workAuthorization === undefined ? undefined : ({ version: 1, workAuthorization } as never),
    },
    crawlSettings: { get: async () => undefined },
    limits: async () =>
      ({
        companyJobsLimit: 5,
        jobExpiryDays: 30,
        relevanceMaxJobs: 10,
        relevanceMinScore: 50,
      }) as never,
  });
}

describe('fitInputsLoader: the right to work (#417)', () => {
  it('passes on the countries where the person needs sponsorship', async () => {
    const inputs = await loader([
      { country: 'US', authorized: false, needsSponsorship: true },
      { country: 'IN', authorized: true, needsSponsorship: false },
    ])('U1');
    expect(inputs.profile.needsSponsorshipIn).toEqual(['US']);
  });

  it('passes on none without answers', async () => {
    expect((await loader()('U1')).profile.needsSponsorshipIn).toEqual([]);
    expect((await loader([])('U1')).profile.needsSponsorshipIn).toEqual([]);
  });
});
