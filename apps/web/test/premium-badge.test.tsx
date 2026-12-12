import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { renderApp } from './render-app.tsx';

afterEach(cleanup);

describe('the premium badge (#153)', () => {
  it('shows Premium in the header, beside Sign out, for the premium tier', async () => {
    await renderApp(createFakeAuth({ delay: 0, signedInAs: 'paid@example.com', premium: true }));
    const banner = await screen.findByRole('banner');
    await within(banner).findAllByText('Premium');
    // One, beside Sign out on every screen size: the tagline keeps its place under the wordmark.
    expect(within(banner).getAllByText('Premium')).toHaveLength(1);
    expect(within(banner).getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('shows nothing for the free tier', async () => {
    const auth = createFakeAuth({ delay: 0, signedInAs: 'free@example.com' });
    const { queries } = await renderApp(auth);
    const banner = await screen.findByRole('banner');
    // Only once the tier has been read and shown (the badge comes after Sign out).
    await waitFor(() =>
      expect(queries.getQueryState(['tier', 'free@example.com'])?.data).toBe('free'),
    );
    await act(async () => {});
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

  it('keeps its premium option for its first account only', async () => {
    const auth = createFakeAuth({
      delay: 0,
      signedInAs: 'a@example.com',
      premium: true,
      go: () => {},
    });
    expect(await auth.tier()).toBe('premium');
    await auth.signOut();
    // Another account signs in through the same fake: its own (free) tier.
    window.history.replaceState(null, '', '/auth/callback?code=fake&state=sign-up');
    await auth.signIn('sign-up');
    await auth.finishSignIn();
    expect(await auth.currentUser()).not.toBeNull();
    expect(await auth.tier()).toBe('free');
    window.history.replaceState(null, '', '/');
  });
});
