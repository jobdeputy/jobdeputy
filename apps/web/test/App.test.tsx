import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { AuthError } from '../src/lib/auth/index.ts';
import { renderApp } from './render-app.tsx';

afterEach(cleanup);

describe('App (landing page)', () => {
  it('states the promise in the page heading', async () => {
    await renderApp();
    expect(
      screen.getByRole('heading', { level: 1, name: 'You set it up. Your deputy applies.' }),
    ).toBeTruthy();
  });

  it('leaves for managed login: Get started free to sign-up, Log in to sign-in (#408)', async () => {
    const auth = createFakeAuth({ delay: 0 });
    const signIn = vi.spyOn(auth, 'signIn').mockResolvedValue(undefined);
    await renderApp(auth);
    for (const button of screen.getAllByRole('button', { name: 'Get started free' })) {
      fireEvent.click(button);
      expect(signIn).toHaveBeenLastCalledWith('sign-up');
    }
    for (const button of screen.getAllByRole('button', { name: 'Log in' })) {
      fireEvent.click(button);
      expect(signIn).toHaveBeenLastCalledWith('sign-in');
    }
    // Plain buttons: nothing opens over the page.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getAllByRole('button', { name: 'Log in' })[0]?.getAttribute('aria-haspopup'),
    ).toBeNull();
  });

  it('says why when sign-in can’t start, with Try again and Dismiss (#408)', async () => {
    const auth = createFakeAuth({ delay: 0 });
    vi.spyOn(auth, 'signIn').mockRejectedValue(new AuthError('offline'));
    await renderApp(auth);
    fireEvent.click(screen.getAllByRole('button', { name: 'Log in' })[0] as HTMLElement);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Can’t reach JobDeputy. Check your connection and try again.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
