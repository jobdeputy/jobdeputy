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
  forgetQuietReturn,
  forgetSignedIn,
  signedOutAt,
  takeQuietReturn,
  useFollowExtensionSignIn,
} from '../src/lib/extension-sign-out.ts';

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

function Follow({ paused = false }: { paused?: boolean }) {
  useFollowExtensionSignIn(paused);
  const { data } = useExtension();
  return <p>{data?.state ?? 'asking'}</p>;
}

function renderWith(state: ExtensionState, paused = false) {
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
          <Follow paused={paused} />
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
  const settle = async () => {
    await screen.findByText('ready');
    await act(async () => {});
    await act(async () => {});
  };

  it('signs the site in without a page when the extension signed in after the site signed out', async () => {
    forgetSignedIn(1_000);
    const { quietly } = renderWith(ready(2_000));
    await settle();
    expect(quietly).toHaveBeenCalledTimes(1);
    // The way back is said as quiet, and the mark is used up.
    forgetQuietReturn();
    expect(takeQuietReturn()).toBe(true);
    expect(sessionStorage.getItem('jobdeputy.quietReturn')).toBeNull();
  });

  it('follows each extension sign-in once only, in any tab', async () => {
    forgetSignedIn(1_000);
    const first = renderWith(ready(2_000));
    await settle();
    expect(first.quietly).toHaveBeenCalledTimes(1);
    cleanup();
    // Came back unable to sign in: the same extension sign-in is never tried again.
    const again = renderWith(ready(2_000));
    await settle();
    expect(again.quietly).not.toHaveBeenCalled();
    cleanup();
    // A newer one is.
    const newer = renderWith(ready(3_000));
    await settle();
    expect(newer.quietly).toHaveBeenCalledTimes(1);
  });

  it('never follows a sign-in from before the site signed out, nor while the drawer is in use', async () => {
    forgetSignedIn(3_000);
    const older = renderWith(ready(2_000));
    await settle();
    expect(older.quietly).not.toHaveBeenCalled();
    cleanup();
    forgetSignedIn(1_000);
    const paused = renderWith(ready(2_000), true);
    await settle();
    expect(paused.quietly).not.toHaveBeenCalled();
  });

  it('undoes a try that never left the page, so a later look tries again', async () => {
    forgetSignedIn(1_000);
    const failing = renderWith(ready(2_000));
    failing.quietly.mockRejectedValueOnce(new Error('offline'));
    await settle();
    expect(failing.quietly).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('jobdeputy.followedSignIn')).toBeNull();
    expect(sessionStorage.getItem('jobdeputy.quietReturn')).toBeNull();
  });

  it('does nothing while the extension is signed out', async () => {
    const { quietly } = renderWith(ready());
    await settle();
    expect(quietly).not.toHaveBeenCalled();
  });

  it('remembers when the site signed out itself, even when storage refuses it', () => {
    forgetSignedIn(5_000);
    expect(signedOutAt()).toBe(5_000);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    forgetSignedIn(9_000);
    setItem.mockRestore();
    expect(signedOutAt()).toBe(9_000);
  });
});
