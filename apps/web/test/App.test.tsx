import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp } from './render-app.tsx';

afterEach(cleanup);

describe('App (landing page)', () => {
  it('states the promise in the page heading', async () => {
    await renderApp();
    expect(
      screen.getByRole('heading', { level: 1, name: 'You set it up. Your deputy applies.' }),
    ).toBeTruthy();
  });

  it('opens the Get started questions from either "Get started free" button (#408)', async () => {
    await renderApp();
    for (const button of screen.getAllByRole('button', { name: 'Get started free' })) {
      fireEvent.click(button);
      expect(screen.getByRole('dialog', { name: 'Where are you in your search?' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).toBeNull();
    }
  });

  it('returns focus to the button that opened the questions, even if the click did not focus it', async () => {
    await renderApp();
    // The hero's button, not the header's. No focus() first: Safari and Firefox do not focus a
    // button on click.
    const heroStart = screen.getAllByRole('button', { name: 'Get started free' }).at(-1);
    if (!heroStart) throw new Error('No "Get started free" button.');
    fireEvent.click(heroStart);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.activeElement).toBe(heroStart));
  });

  it('tells assistive technology which dialog Get started opens; Sign in opens none (#408)', async () => {
    await renderApp();
    const [headerStart] = screen.getAllByRole('button', { name: 'Get started free' });
    if (!headerStart) throw new Error('No "Get started free" button.');
    expect(headerStart.getAttribute('aria-haspopup')).toBe('dialog');
    expect(headerStart.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(headerStart);
    const dialog = screen.getByRole('dialog', { name: 'Where are you in your search?' });
    expect(headerStart.getAttribute('aria-expanded')).toBe('true');
    expect(headerStart.getAttribute('aria-controls')).toBe(dialog.id);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    // Sign in leaves for managed login: a plain button.
    const [headerSignIn] = screen.getAllByRole('button', { name: 'Sign in' });
    expect(headerSignIn?.getAttribute('aria-haspopup')).toBeNull();
  });
});
