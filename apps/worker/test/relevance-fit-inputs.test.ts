import { describe, expect, it } from 'vitest';
import { fitInputsLoader } from '../src/relevance/fit.js';

/** Synthetic answers only (never a real person's). */
function loader(
  workAuthorization?: { country: string; authorized: boolean; needsSponsorship: boolean }[],
  profile?: Record<string, unknown>,
) {
  return fitInputsLoader({
    preferences: { listRoles: async () => [], getSearch: async () => undefined },
    profiles: { get: async () => profile as never },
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

describe('fitInputsLoader: how actively the person is looking (#549)', () => {
  it('passes on the saved answer', async () => {
    const inputs = await loader(undefined, { version: 1, skills: [], searchStatus: 'not_looking' })(
      'U1',
    );
    expect(inputs.searchStatus).toBe('not_looking');
  });

  it('passes on none without one', async () => {
    expect(await loader(undefined, { version: 1, skills: [] })('U1')).not.toHaveProperty(
      'searchStatus',
    );
    expect(await loader()('U1')).not.toHaveProperty('searchStatus');
  });
});

describe('fitInputsLoader: the country the person lives in', () => {
  it('passes on the Profile’s country, and none without one', async () => {
    const lives = { version: 1, skills: [], location: { city: 'Leeds', country: 'GB' } };
    expect((await loader(undefined, lives)('U1')).homeCountry).toBe('GB');
    expect(await loader(undefined, { version: 1, skills: [] })('U1')).not.toHaveProperty(
      'homeCountry',
    );
  });
});
