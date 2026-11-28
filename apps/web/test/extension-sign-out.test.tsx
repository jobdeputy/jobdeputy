import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { AuthContext } from '../src/lib/auth/index.ts';
import { ExtensionContext, type ExtensionLink, type ExtensionState } from '../src/lib/extension.ts';
import {
  markSignedIn,
  signedInAt,
  useFollowExtensionSignOut,
} from '../src/lib/extension-sign-out.ts';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

function Follow({ onSignedOut }: { onSignedOut: () => void }) {
  useFollowExtensionSignOut(onSignedOut);
  return null;
}

function renderWith(state: ExtensionState) {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'you@example.com' });
  const signOut = vi.spyOn(auth, 'signOut');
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

  it('stays signed in for a sign-out from before its own sign-in, or with the extension signed in', async () => {
    markSignedIn(3_000);
    const older = renderWith({
      state: 'ready',
      version: '0.1.0',
      signedIn: false,
      signedOutAt: 2_000,
    });
    await waitFor(() => expect(older.link.check).toHaveBeenCalled());
    // The answer reaches the effect before anything is checked.
    await act(async () => {});
    cleanup();
    const back = renderWith({
      state: 'ready',
      version: '0.1.0',
      signedIn: true,
      signedOutAt: 9_000,
    });
    await waitFor(() => expect(back.link.check).toHaveBeenCalled());
    await act(async () => {});
    expect(older.signOut).not.toHaveBeenCalled();
    expect(back.signOut).not.toHaveBeenCalled();
  });

  it('counts a session from before it was kept as signed in now, so older sign-outs pass', () => {
    const before = Date.now();
    const at = signedInAt();
    expect(at).toBeGreaterThanOrEqual(before);
    expect(signedInAt()).toBe(at);
  });
});
