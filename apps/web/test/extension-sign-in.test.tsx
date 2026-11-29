import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { AuthContext } from '../src/lib/auth/index.ts';
import {
  ExtensionContext,
  type ExtensionLink,
  type ExtensionState,
  useExtension,
} from '../src/lib/extension.ts';
import {
  forgetSignedIn,
  signedOutAt,
  useFollowExtensionSignIn,
  wasQuietTry,
} from '../src/lib/extension-sign-out.ts';

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

function Follow() {
  useFollowExtensionSignIn();
  const { data } = useExtension();
  return <p>{data?.state ?? 'asking'}</p>;
}

function renderWith(state: ExtensionState) {
  const auth = createFakeAuth({ delay: 0 });
  const quietly = vi.spyOn(auth, 'signInQuietly').mockResolvedValue(undefined);
  const link = {
    check: vi.fn(async () => state),
    autoApply: vi.fn(async () => ({ ok: true }) as const),
    tell: vi.fn(async () => undefined),
  } satisfies ExtensionLink;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={auth}>
        <ExtensionContext.Provider value={link}>
          <Follow />
        </ExtensionContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { quietly };
}

const ready = (signedInAt?: number): ExtensionState => ({
  state: 'ready',
  version: '0.1.0',
  signedIn: signedInAt !== undefined,
  ...(signedInAt !== undefined ? { signedInAt } : {}),
});

describe('one sign-in for both, both ways: following the extension (#152)', () => {
  it('signs the site in without a page when the extension signed in after the site signed out', async () => {
    forgetSignedIn(1_000);
    const { quietly } = renderWith(ready(2_000));
    await screen.findByText('ready');
    await act(async () => {});
    expect(quietly).toHaveBeenCalledTimes(1);
    // Said as a quiet try: a return that can't sign in says nothing.
    expect(wasQuietTry()).toBe(true);
  });

  it('never follows a sign-in from before the site signed out, nor tries twice in a few minutes', async () => {
    forgetSignedIn(3_000);
    const older = renderWith(ready(2_000));
    await screen.findByText('ready');
    await act(async () => {});
    expect(older.quietly).not.toHaveBeenCalled();
    cleanup();
    forgetSignedIn(1_000);
    sessionStorage.setItem('jobdeputy.quietSignIn', String(Date.now()));
    const again = renderWith(ready(2_000));
    await screen.findByText('ready');
    await act(async () => {});
    expect(again.quietly).not.toHaveBeenCalled();
  });

  it('does nothing while the extension is signed out', async () => {
    const { quietly } = renderWith(ready());
    await screen.findByText('ready');
    await act(async () => {});
    expect(quietly).not.toHaveBeenCalled();
  });

  it('remembers when the site signed out itself', () => {
    expect(signedOutAt()).toBe(0);
    forgetSignedIn(5_000);
    expect(signedOutAt()).toBe(5_000);
  });
});
