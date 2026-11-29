import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { renderApp } from './render-app.tsx';

afterEach(cleanup);

describe('the premium badge (#153)', () => {
  it('shows Premium in the header, beside Sign out, for the premium tier', async () => {
    await renderApp(createFakeAuth({ delay: 0, signedInAs: 'paid@example.com', premium: true }));
    const banner = await screen.findByRole('banner');
    await within(banner).findAllByText('Premium');
    // One for phones (under the wordmark), one beside Sign out from `md` up; CSS shows one.
    expect(within(banner).getAllByText('Premium')).toHaveLength(2);
    expect(within(banner).getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('shows nothing for the free tier', async () => {
    const auth = createFakeAuth({ delay: 0, signedInAs: 'free@example.com' });
    const tier = vi.spyOn(auth, 'tier');
    await renderApp(auth);
    const banner = await screen.findByRole('banner');
    // Only once the tier has been read (the badge comes after Sign out).
    await waitFor(() => expect(tier).toHaveBeenCalled());
    await act(async () => {
      await tier.mock.results[0]?.value;
    });
    expect(within(banner).queryByText('Premium')).toBeNull();
  });
});

describe('the fake tier', () => {
  it('is free while signed out, even for a premium account', async () => {
    const auth = createFakeAuth({ delay: 0, premium: true });
    expect(await auth.tier()).toBe('free');
  });

  it('is turned on in the test build by its storage', async () => {
    const storage = new Map<string, string>();
    const auth = createFakeAuth({
      delay: 0,
      signedInAs: 'e2e@example.com',
      storage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => void storage.set(key, value),
        removeItem: (key) => void storage.delete(key),
      },
    });
    expect(await auth.tier()).toBe('free');
    storage.set('jobdeputy.fake-auth.premium', '1');
    expect(await auth.tier()).toBe('premium');
    // Signing out turns it off: the next account is its own.
    await auth.signOut();
    expect(storage.has('jobdeputy.fake-auth.premium')).toBe(false);
  });
});
