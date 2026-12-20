import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { AuthError } from '../src/lib/auth/index.ts';
import { renderApp } from './render-app.tsx';

afterEach(cleanup);

describe('App (landing page)', () => {
  it('states the promise in the page heading', async () => {
    await renderApp();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Job hunting is a full-time job. Let your deputy do it.',
      }),
    ).toBeTruthy();
  });

  it('says what JobDeputy is: label, one clear message, the two ways in, the trust line (#563)', async () => {
    await renderApp();
    const hero = screen.getByRole('region', {
      name: 'Job hunting is a full-time job. Let your deputy do it.',
    });
    for (const text of [
      'AI job search partner',
      'It finds the jobs that fit you, tailors your résumé for each one and fills in the forms. You just click Submit.',
      'You approve everything',
    ]) {
      expect(within(hero).getByText(text)).toBeTruthy();
    }
    // One message, no list: the film's chapter buttons show the steps.
    expect(within(hero).queryByText('You always click Submit.')).toBeNull();
    expect(within(hero).queryByText(/Free to start/)).toBeNull();
    expect(within(hero).queryByText(/dream job/)).toBeNull();
  });

  it('leaves for managed login: Get started free to sign-up, Sign in to sign-in (#408)', async () => {
    const auth = createFakeAuth({ delay: 0 });
    const signIn = vi.spyOn(auth, 'signIn').mockResolvedValue(undefined);
    await renderApp(auth);
    const count = {
      'Get started free': screen.getAllByRole('button', { name: 'Get started free' }).length,
      'Sign in': screen.getAllByRole('button', { name: 'Sign in' }).length,
    };
    cleanup();
    // One click a page: after it, the handoff (#434) takes no more.
    for (const [name, mode] of [
      ['Get started free', 'sign-up'],
      ['Sign in', 'sign-in'],
    ] as const) {
      for (let index = 0; index < count[name]; index += 1) {
        await renderApp(auth);
        fireEvent.click(screen.getAllByRole('button', { name })[index] as HTMLElement);
        expect(signIn).toHaveBeenLastCalledWith(mode);
        cleanup();
      }
    }
    await renderApp(auth);
    // Plain buttons: nothing opens over the page.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getAllByRole('button', { name: 'Sign in' })[0]?.getAttribute('aria-haspopup'),
    ).toBeNull();
  });

  it('says why when sign-in can’t start, with Try again and Dismiss (#408)', async () => {
    const auth = createFakeAuth({ delay: 0 });
    vi.spyOn(auth, 'signIn').mockRejectedValue(new AuthError('offline'));
    await renderApp(auth);
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0] as HTMLElement);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Can’t reach JobDeputy. Check your connection and try again.',
    );
    // #434: the handoff gives way to the reason.
    expect(screen.queryByText('Taking you to sign in…')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('the sign-in handoff (#434)', () => {
  /** A sign-in that is on its way: managed login never loads in a unit test. */
  const leaving = () => {
    const auth = createFakeAuth({ delay: 0 });
    const signIn = vi.spyOn(auth, 'signIn').mockReturnValue(new Promise(() => undefined));
    return { auth, signIn };
  };

  it('covers the page the moment Sign in is clicked, and takes no second click', async () => {
    const { auth, signIn } = leaving();
    await renderApp(auth);
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0] as HTMLElement);
    expect(screen.getByRole('status').textContent).toBe('Taking you to sign in…');
    // The page under it holds still.
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0] as HTMLElement);
    fireEvent.click(screen.getAllByRole('button', { name: 'Get started free' })[0] as HTMLElement);
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('says sign up for Get started free', async () => {
    const { auth } = leaving();
    await renderApp(auth);
    fireEvent.click(screen.getAllByRole('button', { name: 'Get started free' })[0] as HTMLElement);
    expect(screen.getByRole('status').textContent).toBe('Taking you to sign up…');
  });

  it('is gone when the page comes back from the back/forward cache', async () => {
    const { auth, signIn } = leaving();
    await renderApp(auth);
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0] as HTMLElement);
    const shown = new Event('pageshow') as PageTransitionEvent;
    Object.defineProperty(shown, 'persisted', { value: true });
    fireEvent(window, shown);
    await waitFor(() => expect(screen.queryByText('Taking you to sign in…')).toBeNull());
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false);
    // And Sign in works again.
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0] as HTMLElement);
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('fetches the sign-in code while the landing is idle', async () => {
    const auth = createFakeAuth({ delay: 0 });
    const prepare = vi.spyOn(auth, 'prepare');
    await renderApp(auth);
    await waitFor(() => expect(prepare).toHaveBeenCalled(), { timeout: 5000 });
  });
});
