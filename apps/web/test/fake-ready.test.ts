import { afterEach, describe, expect, it } from 'vitest';
import { createFakeApi } from '../src/lib/api/fake.ts';
import type { Profile } from '../src/lib/api/profile.ts';

afterEach(() => sessionStorage.clear());

/** #1204: the local test build's `?ready`, for trying the app's pages by hand. */
describe('the test build’s ready start', () => {
  it('starts with the set-up done when switched on for the tab', async () => {
    sessionStorage.setItem('jobdeputy.fake-api.ready', '1');
    const api = createFakeApi({ delay: 0, user: async () => 'you@example.com' });
    const profile = await api.request<Profile>('GET', '/me/profile');
    expect(profile.version).toBe(1);
    expect(profile.firstName).toBe('Alex');
    // Saved again as any profile is, from its version.
    const saved = await api.request<Profile>('PUT', '/me/profile', {
      version: 1,
      firstName: 'Sam',
      lastName: 'Morgan',
    });
    expect(saved.version).toBe(2);
  });

  it('leaves a new account empty otherwise, so the set-up comes first', async () => {
    const api = createFakeApi({ delay: 0, user: async () => 'you@example.com' });
    expect((await api.request<Profile>('GET', '/me/profile')).version).toBe(0);
  });
});
