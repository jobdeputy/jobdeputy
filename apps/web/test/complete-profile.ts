import type { createFakeApi } from '../src/lib/api/fake.ts';

type FakeApi = ReturnType<typeof createFakeApi>;

/**
 * #1241: a profile with every detail the Profile page counts, so the Dashboard's To-do has no
 * profile tasks (tests about jobs stay about jobs). Synthetic data only.
 */
export const COMPLETE_PROFILE = {
  firstName: 'Alex',
  lastName: 'Morgan',
  preferredName: 'Alex',
  headline: 'Staff software engineer',
  phone: { countryCode: '+1', number: '2065550100' },
  location: { city: 'Seattle', country: 'US' },
  yearsExperience: 9,
  links: { linkedin: 'https://www.linkedin.com/in/alex-morgan-example' },
  skills: ['TypeScript'],
};

/** Saves the application answers and search settings a complete profile has. */
export async function completeAnswers(api: FakeApi) {
  await api.request('PUT', '/me/applicant', {
    version: 0,
    workAuthorization: [{ country: 'US', authorized: true, needsSponsorship: false }],
    workSetups: ['remote'],
    expectedSalary: { min: 150000, max: 180000, currency: 'USD', period: 'year' },
    noticePeriodDays: 14,
  });
  await api.request('PUT', '/me/preferences/search', {
    version: 0,
    locations: [],
    workplace: ['remote'],
    employmentTypes: [],
    seniority: ['senior'],
    excludeKeywords: [],
    minSalary: { amount: 150000, currency: 'USD', period: 'year' },
  });
}
