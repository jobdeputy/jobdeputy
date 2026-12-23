import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignOutButton } from '../src/components/auth/sign-out-button.tsx';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { AuthContext, AuthError } from '../src/lib/auth/index.ts';
import { ExtensionContext, type ExtensionLink } from '../src/lib/extension.ts';

afterEach(cleanup);

function renderSignOut(signOut?: () => Promise<void>, compact = false) {
  const auth = createFakeAuth({ delay: 0 });
  const onSignedOut = vi.fn();
  const order: string[] = [];
  const real = auth.signOut.bind(auth);
  vi.spyOn(auth, 'signOut').mockImplementation(async () => {
    order.push('signOut');
    await (signOut ? signOut() : real());
  });
  const extension = {
    check: vi.fn(async () => ({ state: 'unsupported' }) as const),
    autoApply: vi.fn(async () => ({ ok: false, reason: 'unreachable' }) as const),
    tell: vi.fn(async (event: string) => void order.push(event)),
  } satisfies ExtensionLink;
  render(
    <AuthContext.Provider value={auth}>
      <ExtensionContext.Provider value={extension}>
        <SignOutButton onSignedOut={onSignedOut} compact={compact} />
      </ExtensionContext.Provider>
    </AuthContext.Provider>,
  );
  return { onSignedOut, order };
}

describe('SignOutButton', () => {
  it('signs out, keeping focus while it works', async () => {
    const { onSignedOut, order } = renderSignOut();
    const button = screen.getByRole('button', { name: 'Sign out' });
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
    await waitFor(() => expect(onSignedOut).toHaveBeenCalled());
    // #120: the extension hears it first, before the page leaves for /logout.
    expect(order).toEqual(['site-signed-out', 'signOut']);
  });

  it('keeps its name, and its wait’s, where a phone shows only its icon (#846)', async () => {
    renderSignOut(() => new Promise(() => {}), true);
    const button = screen.getByRole('button', { name: 'Sign out' });
    expect(button.querySelector('svg')).toBeTruthy();
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'Signing out…' })).toBe(button);
  });

  it('stays signed in, and says why, when signing out fails', async () => {
    const { onSignedOut } = renderSignOut(async () => {
      throw new AuthError('offline');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Can’t reach JobDeputy. Check your connection and try again.',
      ),
    );
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});
