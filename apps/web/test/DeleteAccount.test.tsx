import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeleteAccount, SIGN_OUT_WAIT_MS } from '../src/components/profile/delete-account.tsx';
import { accountJustDeleted } from '../src/lib/account-deleted.ts';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { type Auth, AuthContext } from '../src/lib/auth/index.ts';
import { keepDeletion } from '../src/lib/delete-account-return.ts';

afterEach(cleanup);

function setup({ api = createFakeApi({ delay: 0 }), auth = createFakeAuth(), press = true } = {}) {
  const onSignedOut = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthContext.Provider value={auth as Auth}>
        <ApiContext.Provider value={api}>
          <DeleteAccount onSignedOut={onSignedOut} />
        </ApiContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  if (press) fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
  return { api, auth, onSignedOut };
}

const confirmButton = () => screen.getByRole('button', { name: 'Delete my account' });
const typeIt = (words: string) =>
  fireEvent.change(screen.getByLabelText('Type “delete my account” to confirm'), {
    target: { value: words },
  });

describe('DeleteAccount (#535)', () => {
  it('asks first, and waits for the words typed exactly', async () => {
    const { api } = setup();
    const request = vi.spyOn(api, 'request');
    expect(await screen.findByRole('alertdialog', { name: 'Delete your account?' })).toBeTruthy();
    expect(screen.getByText('Your résumés and tailored versions')).toBeTruthy();
    expect(screen.getByText(/backups are gone within 35 days/)).toBeTruthy();
    expect(confirmButton().getAttribute('aria-disabled')).toBe('true');
    typeIt('delete my acount');
    fireEvent.click(confirmButton());
    expect(request).not.toHaveBeenCalled();
    typeIt('Delete my account');
    expect(confirmButton().getAttribute('aria-disabled')).toBeNull();
  });

  // #1249: on dev the page stayed signed in behind a "being deleted" sheet, the erased data still
  // on every page, until a second button was pressed and managed login's /logout came back.
  it('once deleted, signs out for real, then clears the app, with nothing more to press', async () => {
    sessionStorage.clear();
    const auth = createFakeAuth({ go: () => undefined });
    const signOut = vi.spyOn(auth, 'signOut');
    const forget = vi.spyOn(auth, 'forgetSession');
    const { api, onSignedOut } = setup({ auth });
    const request = vi.spyOn(api, 'request');
    typeIt('delete my account');
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledWith('DELETE', '/me', { confirm: 'delete my account' });
    // The session gone before the app is cleared: home can't sign the deleted account back in.
    expect(signOut).toHaveBeenCalledOnce();
    expect(signOut.mock.invocationCallOrder[0] ?? 0).toBeLessThan(
      onSignedOut.mock.invocationCallOrder[0] ?? 0,
    );
    expect(forget).not.toHaveBeenCalled();
    expect(accountJustDeleted()).toBe(true);
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    sessionStorage.clear();
  });

  it('never waits on /logout longer than SIGN_OUT_WAIT_MS: forgets the session and clears the app', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const auth = createFakeAuth({ go: () => undefined });
      vi.spyOn(auth, 'signOut').mockReturnValue(new Promise(() => undefined));
      const forget = vi.spyOn(auth, 'forgetSession');
      const { onSignedOut } = setup({ auth });
      typeIt('delete my account');
      fireEvent.click(confirmButton());
      await waitFor(() =>
        expect(
          screen.getByRole('alertdialog', { name: 'Your account is being deleted' }),
        ).toBeTruthy(),
      );
      expect(onSignedOut).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS);
      await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
      expect(forget).toHaveBeenCalledOnce();
      expect(forget.mock.invocationCallOrder[0] ?? 0).toBeLessThan(
        onSignedOut.mock.invocationCallOrder[0] ?? 0,
      );
    } finally {
      vi.useRealTimers();
      sessionStorage.clear();
    }
  });

  it('still forgets the session here when /logout fails', async () => {
    const auth = createFakeAuth({ go: () => undefined });
    vi.spyOn(auth, 'signOut').mockRejectedValue(new Error('offline'));
    const forget = vi.spyOn(auth, 'forgetSession');
    const { onSignedOut } = setup({ auth });
    typeIt('delete my account');
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
    expect(forget).toHaveBeenCalledOnce();
    sessionStorage.clear();
  });

  it('keeps the session when the deletion fails', async () => {
    const auth = createFakeAuth();
    const forget = vi.spyOn(auth, 'forgetSession');
    const api = createFakeApi({ delay: 0 });
    vi.spyOn(api, 'request').mockRejectedValue(new ApiError('server', { status: 500 }));
    setup({ api, auth });
    typeIt('delete my account');
    fireEvent.click(confirmButton());
    await screen.findByText('Your account couldn’t be deleted. Try again in a moment.');
    expect(forget).not.toHaveBeenCalled();
    expect(accountJustDeleted()).toBe(false);
  });

  it('asks for a new sign-in when the last one is too old', async () => {
    const auth = createFakeAuth();
    const signInAgain = vi.spyOn(auth, 'signInAgain').mockResolvedValue();
    const { onSignedOut } = setup({
      api: createFakeApi({ delay: 0, reauthRequired: () => true }),
      auth,
    });
    typeIt('delete my account');
    fireEvent.click(confirmButton());
    // In the same window: before, it closed, and left a line on Settings to find.
    expect(await screen.findByRole('alertdialog', { name: 'Check it’s you' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    await waitFor(() => expect(signInAgain).toHaveBeenCalledOnce());
    expect(onSignedOut).not.toHaveBeenCalled();
    sessionStorage.clear();
  });

  it('opens at its last step once signed in again, with nothing to type', async () => {
    keepDeletion({ userId: 'fake-id-a@example.com', signedInAt: 100 });
    const auth = createFakeAuth({ go: () => undefined, signedInAs: 'a@example.com' });
    vi.spyOn(auth, 'signedInAt').mockResolvedValue(200);
    const { api, onSignedOut } = setup({ auth, press: false });
    const request = vi.spyOn(api, 'request');
    expect(
      await screen.findByRole('alertdialog', { name: 'Delete your account now?' }),
    ).toBeTruthy();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledWith('DELETE', '/me', { confirm: 'delete my account' });
    sessionStorage.clear();
  });

  it('comes back to the last step after a first try to sign in failed', async () => {
    const auth = createFakeAuth({ signedInAs: 'a@example.com' });
    // As the real one: the session here is forgotten first, whether the page then opens or not.
    vi.spyOn(auth, 'signInAgain')
      .mockImplementationOnce(async () => {
        auth.forgetSession();
        throw new Error('offline');
      })
      .mockResolvedValue();
    setup({ api: createFakeApi({ delay: 0, reauthRequired: () => true }), auth });
    typeIt('delete my account');
    fireEvent.click(confirmButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));
    await screen.findByText('The sign-in page didn’t open. Try again in a moment.');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    await waitFor(() =>
      expect(sessionStorage.getItem('jobdeputy.delete-account-confirmed')).toContain(
        'fake-id-a@example.com',
      ),
    );
    sessionStorage.clear();
  });

  it('works again when Back shows the page as it was left, and forgets the confirmation', async () => {
    const auth = createFakeAuth({ signedInAs: 'a@example.com' });
    const signInAgain = vi.spyOn(auth, 'signInAgain').mockResolvedValue();
    setup({ api: createFakeApi({ delay: 0, reauthRequired: () => true }), auth });
    typeIt('delete my account');
    fireEvent.click(confirmButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));
    await waitFor(() => expect(signInAgain).toHaveBeenCalledOnce());
    const back = new Event('pageshow');
    Object.defineProperty(back, 'persisted', { value: true });
    fireEvent(window, back);
    expect(sessionStorage.getItem('jobdeputy.delete-account-confirmed')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    sessionStorage.clear();
  });

  it('says when the sign-in page can’t be opened, and forgets the confirmation', async () => {
    const auth = createFakeAuth({ signedInAs: 'a@example.com' });
    vi.spyOn(auth, 'signInAgain').mockRejectedValue(new Error('offline'));
    setup({ api: createFakeApi({ delay: 0, reauthRequired: () => true }), auth });
    typeIt('delete my account');
    fireEvent.click(confirmButton());
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }));
    expect(
      await screen.findByText('The sign-in page didn’t open. Try again in a moment.'),
    ).toBeTruthy();
    expect(sessionStorage.getItem('jobdeputy.delete-account-confirmed')).toBeNull();
    sessionStorage.clear();
  });

  it('says when it failed, and keeps the account', async () => {
    const api = createFakeApi({ delay: 0 });
    vi.spyOn(api, 'request').mockRejectedValue(new ApiError('server', { status: 500 }));
    const { onSignedOut } = setup({ api });
    typeIt('delete my account');
    fireEvent.click(confirmButton());
    expect(
      await screen.findByText('Your account couldn’t be deleted. Try again in a moment.'),
    ).toBeTruthy();
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});
