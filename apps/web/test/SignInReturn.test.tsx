import { SIGN_UP_REFUSALS } from '@jobdeputy/shared/auth';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAppPage } from '../src/components/app-shell.tsx';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { AuthError } from '../src/lib/auth/index.ts';
import { RETURN_TO_MS, takeReturnTo } from '../src/lib/auth/return-to.ts';
import type { ExtensionLink } from '../src/lib/extension.ts';
import { forgetQuietReturn } from '../src/lib/extension-sign-out.ts';
import { renderApp } from './render-app.tsx';

function fakeExtension() {
  return {
    check: vi.fn(async () => ({ state: 'unsupported' }) as const),
    autoApply: vi.fn(async () => ({ ok: false, reason: 'unreachable' }) as const),
    tell: vi.fn(async () => undefined),
  } satisfies ExtensionLink;
}

afterEach(() => {
  cleanup();
  forgetQuietReturn();
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
});

/** The app opened on the return address managed login sends people back to (#111). */
function returning(search: string) {
  window.history.replaceState(null, '', `/auth/callback${search}`);
}

describe('back from the secure sign-in page (#111)', () => {
  it('finishes the sign-in, signs the person in, and leaves the return address', async () => {
    returning('?code=fake&state=sign-up');
    const storage = new Map<string, string>([['jobdeputy.fake-auth.pending', 'sign-up']]);
    const auth = createFakeAuth({
      delay: 0,
      storage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => void storage.set(key, value),
        removeItem: (key) => void storage.delete(key),
      },
    });
    const extension = fakeExtension();
    await renderApp(auth, {}, undefined, { extension });
    expect(
      await screen.findByRole('heading', { level: 1, name: /begin with your résumé/ }),
    ).toBeTruthy();
    // #120: the extension hears it, and signs itself in (a trigger only).
    expect(extension.tell.mock.calls).toEqual([['site-signed-in']]);
    // Replaced, not pushed: Back never offers the one-time code again.
    expect(window.location.pathname).toBe('/');
    expect(window.location.search).toBe('');
  });

  it('says on the landing that the sign-in did not finish, with Try again (#408)', async () => {
    returning('?error=access_denied');
    await renderApp(createFakeAuth({ delay: 0 }), {}, undefined, { waitForPage: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Sign-in didn’t finish. Try again.'),
    );
    expect(window.location.pathname).toBe('/');
  });

  it('Try again goes back to sign-up when creating an account was cancelled (#408)', async () => {
    sessionStorage.setItem('jobdeputy.sign-in-mode', 'sign-up');
    returning('?error=access_denied');
    const auth = createFakeAuth({ delay: 0 });
    const signIn = vi.spyOn(auth, 'signIn').mockResolvedValue(undefined);
    await renderApp(auth, {}, undefined, { waitForPage: false });
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Sign-in didn’t finish. Try again.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(signIn).toHaveBeenCalledWith('sign-up');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says nothing when a sign-in without a page (following the extension) could not sign in (#152)', async () => {
    sessionStorage.setItem('jobdeputy.quietReturn', String(Date.now()));
    returning('?error=login_required&state=sign-in');
    await renderApp(createFakeAuth({ delay: 0 }), {}, undefined, { extension: fakeExtension() });
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says a failed sign-in of the person’s own after a quiet one (#152)', async () => {
    // The quiet way back was read once already.
    sessionStorage.setItem('jobdeputy.quietReturn', String(Date.now() - 3 * 60_000));
    returning('?error=access_denied');
    await renderApp(createFakeAuth({ delay: 0 }), {}, undefined, { waitForPage: false });
    await screen.findByRole('alert');
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Sign-in didn’t finish. Try again.'),
    );
  });

  it('says so when the sign-in could not be finished for a connection problem', async () => {
    returning('?code=abc&state=s');
    const auth = {
      ...createFakeAuth({ delay: 0 }),
      finishSignIn: vi.fn(async () => {
        throw new AuthError('offline');
      }),
    };
    await renderApp(auth, {}, undefined, { waitForPage: false });
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Can’t reach JobDeputy. Check your connection and try again.',
      ),
    );
  });

  it('keeps someone already signed in signed in when a return cannot be finished', async () => {
    returning('');
    const extension = fakeExtension();
    await renderApp(createFakeAuth({ delay: 0, signedInAs: 'you@example.com' }), {}, undefined, {
      extension,
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: /begin with your résumé/ }),
    ).toBeTruthy();
    expect(screen.queryByRole('alert', { name: /didn’t finish/ })).toBeNull();
    // No sign-in finished here: the extension isn't told one did (#120).
    expect(extension.tell).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/');
  });

  it('never finishes a sign-in anywhere but the return address', async () => {
    const auth = { ...createFakeAuth({ delay: 0 }), finishSignIn: vi.fn() };
    await renderApp(auth);
    expect(auth.finishSignIn).not.toHaveBeenCalled();
  });
});

describe('a first Google sign-in the sign-up check refused or linked (#31)', () => {
  const refused = (text: string) =>
    `?error_description=${encodeURIComponent(`PreSignUp failed with error ${text}.`)}&error=invalid_request`;

  it('says why, in our words, when Google did not verify the address', async () => {
    returning(refused(SIGN_UP_REFUSALS.unverified));
    await renderApp(createFakeAuth({ delay: 0 }), {}, undefined, { waitForPage: false });
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Google hasn’t verified this email address, so it can’t sign in here. Verify it with Google, or use your email and password.',
      ),
    );
  });

  it('never shows a description that is not one of ours', async () => {
    returning(refused('<b>Call 555-0100 to restore your account</b>'));
    await renderApp(createFakeAuth({ delay: 0 }), {}, undefined, { waitForPage: false });
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Sign-in didn’t finish. Try again.'),
    );
  });

  it('signs in with Google again by itself once an account was linked, only once', async () => {
    returning(refused(SIGN_UP_REFUSALS.linked));
    const auth = createFakeAuth({ delay: 0 });
    let leftFrom = '';
    const again = vi.spyOn(auth, 'signInWithGoogle').mockImplementation(async () => {
      leftFrom = window.location.pathname + window.location.search;
    });
    await renderApp(auth, {}, undefined, { waitForPage: false });
    await waitFor(() => expect(again).toHaveBeenCalledTimes(1));
    // Off the failed return's address first, so Amplify never takes it for the new sign-in's.
    expect(leftFrom).toBe('/');
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();
    // Linked again on the way back: said, never a loop.
    returning(refused(SIGN_UP_REFUSALS.linked));
    await renderApp(auth, {}, undefined, { waitForPage: false });
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Your Google sign-in is now part of your account. Sign in with Google once more.',
      ),
    );
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('tries again after a relink left long ago, and never fails on blocked storage', async () => {
    sessionStorage.setItem('jobdeputy.google-relink', String(Date.now() - 3 * 60_000));
    returning(refused(SIGN_UP_REFUSALS.linked));
    const auth = createFakeAuth({ delay: 0 });
    const again = vi.spyOn(auth, 'signInWithGoogle').mockResolvedValue(undefined);
    await renderApp(auth, {}, undefined, { waitForPage: false });
    await waitFor(() => expect(again).toHaveBeenCalledTimes(1));
    cleanup();
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    returning('?error=access_denied');
    await renderApp(createFakeAuth({ delay: 0 }), {}, undefined, { waitForPage: false });
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Sign-in didn’t finish. Try again.'),
    );
    blocked.mockRestore();
  });

  it('ends a relink on any other return, so a later link retries again', async () => {
    sessionStorage.setItem('jobdeputy.google-relink', String(Date.now()));
    returning('?error=access_denied');
    await renderApp(createFakeAuth({ delay: 0 }), {}, undefined, { waitForPage: false });
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(sessionStorage.getItem('jobdeputy.google-relink')).toBeNull();
  });
});

describe('the page asked for while signed out (#180)', () => {
  function fakeAuth(entries: [string, string][] = []) {
    const storage = new Map<string, string>(entries);
    return createFakeAuth({
      delay: 0,
      storage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => void storage.set(key, value),
        removeItem: (key) => void storage.delete(key),
      },
    });
  }

  it('keeps a job’s address opened signed out, and the sign-in lands there', async () => {
    window.history.replaceState(null, '', '/matches/job-1?from=email#about');
    await renderApp(fakeAuth(), {}, undefined, { extension: fakeExtension() });
    // The landing at its own address; the job's kept for the tab.
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(JSON.parse(sessionStorage.getItem('jobdeputy.return-to') ?? '{}').address).toBe(
      '/matches/job-1?from=email#about',
    );
    cleanup();
    returning('?code=fake&state=sign-in');
    await renderApp(fakeAuth([['jobdeputy.fake-auth.pending', 'sign-in']]), {}, undefined, {
      extension: fakeExtension(),
    });
    await waitFor(() => expect(window.location.pathname).toBe('/matches/job-1'));
    // Its query and fragment come back too; the sign-in's code does not.
    expect(window.location.search).toBe('?from=email');
    expect(window.location.hash).toBe('#about');
    // Once: the next sign-in lands on Matches.
    expect(sessionStorage.getItem('jobdeputy.return-to')).toBeNull();
  });

  it.each([
    ['another site', '//evil.example/x'],
    ['a full address', 'https://evil.example/'],
    ['a path that is no page', '/nowhere'],
    ['the callback itself', '/auth/callback'],
  ])('never lands on %s', async (_name, kept) => {
    sessionStorage.setItem(
      'jobdeputy.return-to',
      JSON.stringify({ address: kept, at: Date.now() }),
    );
    returning('?code=fake&state=sign-in');
    await renderApp(fakeAuth([['jobdeputy.fake-auth.pending', 'sign-in']]), {}, undefined, {
      extension: fakeExtension(),
    });
    await waitFor(() => expect(window.location.pathname).not.toBe('/auth/callback'));
    // Home (the landing's `/`, or Matches once a profile is read), never what was kept.
    expect(['/', '/matches']).toContain(window.location.pathname);
  });

  it('keeps what was kept through a reload of the landing (#180 round 2)', async () => {
    sessionStorage.setItem(
      'jobdeputy.return-to',
      JSON.stringify({ address: '/matches/job-1', at: Date.now() }),
    );
    window.history.replaceState(null, '', '/');
    await renderApp(fakeAuth(), {}, undefined, { extension: fakeExtension() });
    await screen.findByRole('heading', {
      level: 1,
      name: 'Job hunting is a full-time job. Let your deputy do it.',
    });
    expect(JSON.parse(sessionStorage.getItem('jobdeputy.return-to') ?? '{}').address).toBe(
      '/matches/job-1',
    );
  });

  it('forgets what was kept once signed in', async () => {
    sessionStorage.setItem(
      'jobdeputy.return-to',
      JSON.stringify({ address: '/matches/job-1', at: Date.now() }),
    );
    window.history.replaceState(null, '', '/');
    await renderApp(fakeAuth([['jobdeputy.fake-auth.user', 'you@example.com']]), {}, undefined, {
      extension: fakeExtension(),
    });
    await screen.findByRole('heading', { level: 1, name: /begin with your résumé/ });
    expect(sessionStorage.getItem('jobdeputy.return-to')).toBeNull();
  });

  it('keeps nothing for a page that isn’t the app’s, and forgets what was kept before', async () => {
    sessionStorage.setItem(
      'jobdeputy.return-to',
      JSON.stringify({ address: '/matches/job-1', at: Date.now() }),
    );
    window.history.replaceState(null, '', '/nowhere');
    await renderApp(fakeAuth(), {}, undefined, { extension: fakeExtension() });
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(sessionStorage.getItem('jobdeputy.return-to')).toBeNull();
  });
});

describe('takeReturnTo (#180)', () => {
  const keep = (address: string, at = Date.now()) =>
    sessionStorage.setItem('jobdeputy.return-to', JSON.stringify({ address, at }));

  it('gives back an app page, once', () => {
    keep('/applications/job-1?x=1#y');
    expect(takeReturnTo(isAppPage)).toBe('/applications/job-1?x=1#y');
    expect(takeReturnTo(isAppPage)).toBeNull();
  });

  it.each([
    '/nowhere',
    '//evil.example/matches',
    '/\\evil.example',
    'https://evil.example/matches',
    '/\t/evil.example',
  ])('never gives back %s', (address) => {
    keep(address);
    expect(takeReturnTo(isAppPage)).toBeNull();
  });

  it('forgets it after a while', () => {
    keep('/matches/job-1', Date.now() - RETURN_TO_MS - 1);
    expect(takeReturnTo(isAppPage)).toBeNull();
  });
});
