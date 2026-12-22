import { onlineManager } from '@tanstack/react-query';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copy } from '../src/copy/index.ts';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { SET_UP_ANSWERS_KEY } from '../src/lib/set-up-answers.ts';
import { renderApp } from './render-app.tsx';

const pageLoad = vi.hoisted(() => vi.fn());
/** Whether the signed-in pages' file can be read. */
const file = vi.hoisted(() => ({ gone: true, slow: false }));
vi.mock('../src/lib/signed-in-code.ts', async (original) => {
  const real = await original<typeof import('../src/lib/signed-in-code.ts')>();
  const { useQuery } = await import('@tanstack/react-query');
  return {
    ...real,
    loadPageAgain: pageLoad,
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
  pageLoad.mockClear();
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

  it('loads the page again on Try again, never by itself', async () => {
    await renderApp(signedIn());
    await failed();
    expect(pageLoad).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: copy.profile.retry }));
    expect(pageLoad).toHaveBeenCalledTimes(1);
  });

  it('keeps the page on Try again while offline', async () => {
    await renderApp(signedIn());
    await failed();
    onlineManager.setOnline(false);
    try {
      fireEvent.click(screen.getByRole('button', { name: copy.profile.retry }));
      expect(pageLoad).not.toHaveBeenCalled();
      file.gone = false;
    } finally {
      onlineManager.setOnline(true);
    }
    await waitFor(() =>
      expect(screen.queryByRole('heading', { level: 1, name: copy.profile.failed })).toBeNull(),
    );
  });
});
