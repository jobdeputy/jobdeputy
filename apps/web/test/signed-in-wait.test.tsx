import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copy } from '../src/copy/index.ts';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { isSigningOut } from '../src/lib/auth/signing-out.ts';
import { SET_UP_ANSWERS_KEY } from '../src/lib/set-up-answers.ts';
import { renderApp } from './render-app.tsx';

/** Whether the signed-in pages' file can be read. */
const file = vi.hoisted(() => ({ gone: true, slow: false }));
vi.mock('../src/lib/signed-in-code.ts', async (original) => {
  const real = await original<typeof import('../src/lib/signed-in-code.ts')>();
  const { useQuery } = await import('@tanstack/react-query');
  return {
    ...real,
    useSignedInCode: () =>
      useQuery({
        queryKey: ['signed-in-code'],
        queryFn: async () => {
          if (file.slow) await new Promise(() => {});
          if (file.gone) throw new TypeError('Importing a module script failed.');
          return import('../src/components/signed-in-pages.tsx');
        },
        retry: false,
      }),
  };
});

beforeEach(() => {
  file.gone = true;
  file.slow = false;
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

const signedIn = () => createFakeAuth({ delay: 0, signedInAs: 'new@example.com' });

const failed = () => screen.findByRole('heading', { level: 1, name: copy.profile.failed });

describe('the signed-in app while its pages’ code has failed', () => {
  it('signs out, and forgets the set-up’s answers', async () => {
    sessionStorage.setItem(SET_UP_ANSWERS_KEY, JSON.stringify({ account: 'new@example.com' }));
    await renderApp(signedIn());
    await failed();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(sessionStorage.getItem(SET_UP_ANSWERS_KEY)).toBeNull());
  });

  it('counts as signing out from the press until it ends, so no reload cuts it off', async () => {
    const auth = signedIn();
    const signOut = auth.signOut.bind(auth);
    const during: boolean[] = [];
    vi.spyOn(auth, 'signOut').mockImplementation(async () => {
      during.push(isSigningOut());
      await signOut();
    });
    await renderApp(auth);
    await failed();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(during).toEqual([true]));
    await waitFor(() => expect(isSigningOut()).toBe(false));
  });

  it('offers no set-up Help, which opens in that code', async () => {
    const { queries } = await renderApp(signedIn());
    await failed();
    await waitFor(() => expect(queries.getQueryState(['profile'])?.status).toBe('success'));
    expect(screen.queryByRole('button', { name: copy.footer.help })).toBeNull();
  });

  it('says at once that the profile failed, while the code is still on its way', async () => {
    file.slow = true;
    const api = createFakeApi({ delay: 0 });
    vi.spyOn(api, 'request').mockRejectedValue(new ApiError('server', { status: 500 }));
    await renderApp(signedIn(), {}, api);
    expect(await failed()).toBeTruthy();
  });

  it('opens on one Try again when the profile had failed too', async () => {
    const api = createFakeApi({ delay: 0 });
    const request = api.request.bind(api);
    let down = true;
    vi.spyOn(api, 'request').mockImplementation((method, path, ...rest) =>
      down
        ? Promise.reject(new ApiError('server', { status: 500 }))
        : request(method, path, ...rest),
    );
    const { queries } = await renderApp(signedIn(), {}, api);
    await failed();
    await waitFor(() => expect(queries.getQueryState(['profile'])?.status).toBe('error'));
    down = false;
    file.gone = false;
    fireEvent.click(screen.getByRole('button', { name: copy.profile.retry }));
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 1, name: copy.profile.failed })).toBeNull(),
    );
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(queries.getQueryState(['profile'])?.status).toBe('success');
  });
});
