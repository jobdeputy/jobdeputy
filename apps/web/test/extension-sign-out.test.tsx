import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { AuthContext } from '../src/lib/auth/index.ts';
import { isSigningOut } from '../src/lib/auth/signing-out.ts';
import {
  ExtensionContext,
  type ExtensionLink,
  type ExtensionState,
  useExtension,
} from '../src/lib/extension.ts';
import {
  forgetSignedIn,
  forgetSignedInHere,
  markSignedIn,
  signedInAt,
  useFollowExtensionSignOut,
} from '../src/lib/extension-sign-out.ts';

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  forgetSignedInHere();
});

function Follow({ onSignedOut }: { onSignedOut: () => void }) {
  useFollowExtensionSignOut(onSignedOut);
  // What the follower saw, for a test to wait on.
  const { data } = useExtension();
  return <p>{data?.state ?? 'asking'}</p>;
}

function renderWith(state: ExtensionState, leave?: () => Promise<void>) {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'you@example.com' });
  const signOut = vi.spyOn(auth, 'signOut');
  if (leave) signOut.mockImplementation(leave);
  const onSignedOut = vi.fn();
  const link = {
    check: vi.fn(async () => state),
    autoApply: vi.fn(async () => ({ ok: true }) as const),
    tell: vi.fn(async () => undefined),
  } satisfies ExtensionLink;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={auth}>
        <ExtensionContext.Provider value={link}>
          <Follow onSignedOut={onSignedOut} />
        </ExtensionContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { signOut, onSignedOut, link };
}

describe('one sign-out for both: following the extension (#120)', () => {
  it('signs the site out when the person signed out in the extension after the site signed in', async () => {
    markSignedIn(1_000);
    const { signOut, onSignedOut } = renderWith({
      state: 'ready',
      version: '0.1.0',
      signedIn: false,
      signedOutAt: 2_000,
    });
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('counts as signing out while it does, so the page is never loaded again under it', async () => {
    markSignedIn(1_000);
    const during: boolean[] = [];
    const { onSignedOut } = renderWith(
      { state: 'ready', version: '0.1.0', signedIn: false, signedOutAt: 2_000 },
      async () => {
        during.push(isSigningOut());
      },
    );
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
    expect(during).toEqual([true]);
    expect(isSigningOut()).toBe(false);
  });

  it('stays signed in for a sign-out from before its own sign-in, or with the extension signed in', async () => {
    markSignedIn(3_000);
    const older = renderWith({
      state: 'ready',
      version: '0.1.0',
      signedIn: false,
      signedOutAt: 2_000,
    });
    // The answer reached the page (and so the effect) before anything is checked.
    await screen.findByText('ready');
    await act(async () => {});
    cleanup();
    const back = renderWith({
      state: 'ready',
      version: '0.1.0',
      signedIn: true,
      signedOutAt: 9_000,
    });
    await screen.findByText('ready');
    await act(async () => {});
    expect(older.signOut).not.toHaveBeenCalled();
    expect(back.signOut).not.toHaveBeenCalled();
  });

  it('stamps a session from before the time was kept as the page opens, so its first sign-out is followed', async () => {
    const before = Date.now();
    renderWith({ state: 'ready', version: '0.1.0', signedIn: true });
    await screen.findByText('ready');
    // Stamped before any sign-out in the extension could arrive.
    expect(Number(localStorage.getItem('jobdeputy.signedInAt'))).toBeGreaterThanOrEqual(before);
  });

  it('counts a session from before it was kept as signed in now, so older sign-outs pass', () => {
    const before = Date.now();
    const at = signedInAt();
    expect(at).toBeGreaterThanOrEqual(before);
    expect(signedInAt()).toBe(at);
  });

  it('forgets its sign-in time on sign-out, so an old one never signs a later session out (#120)', () => {
    markSignedIn(1_000);
    forgetSignedIn();
    expect(localStorage.getItem('jobdeputy.signedInAt')).toBeNull();
    expect(signedInAt()).toBeGreaterThan(1_000);
  });
});
