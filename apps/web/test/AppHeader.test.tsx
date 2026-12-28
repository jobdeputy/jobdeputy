import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeChat } from '../src/lib/api/fake-chat.ts';
import type { ApiClient } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { chooseFromAccountMenu } from './account-menu.ts';
import { renderApp, TODAY_TITLE } from './render-app.tsx';

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

/** Someone set up, on Today; the chat on when `chat`. */
async function openToday({
  chat = false,
  premium = false,
  setUp,
}: {
  chat?: boolean;
  premium?: boolean;
  setUp?: (api: ApiClient) => Promise<unknown>;
} = {}) {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'alex@example.com', premium });
  const api = createFakeApi({ delay: 0, checkMs: 0 });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  await setUp?.(api);
  const request = vi.spyOn(api, 'request');
  window.history.replaceState(null, '', '/today');
  const endpoint = chat ? createFakeChat({ api, delay: 0 }) : null;
  await renderApp(auth, {}, api, { chat: async () => endpoint });
  await screen.findByRole('heading', { level: 1, name: TODAY_TITLE });
  return { api, auth, request, header: within(screen.getByRole('banner')) };
}

const accountButton = () => screen.getByRole('button', { name: /account menu$/ });
const searchBox = () => screen.getByRole('searchbox', { name: 'Search jobs' });

describe('the app header (#1204)', () => {
  it('shows search, the account button with initials, name and plan, and Ask your deputy', async () => {
    const { header } = await openToday({ chat: true });
    expect(header.getByRole('searchbox', { name: 'Search jobs' })).toBeTruthy();
    const account = header.getByRole('button', {
      name: /^Alex Morgan,? *, Free access,? *, account menu$|^Alex Morgan.*Free access.*account menu$/,
    });
    expect(account.textContent).toContain('AM');
    expect(account.textContent).toContain('Alex Morgan');
    expect(account.textContent).toContain('Free access');
    expect(await header.findByRole('button', { name: 'Ask your deputy' })).toBeTruthy();
    // Settings, Report a problem and Sign out are in the account menu, not beside it.
    expect(header.queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(header.queryByRole('button', { name: 'Report a problem' })).toBeNull();
    expect(header.queryByRole('button', { name: 'Sign out' })).toBeNull();
    // Nothing failed, so nothing is announced.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says Premium in the account button, with no badge beside it, for the premium tier', async () => {
    const { header } = await openToday({ premium: true });
    const account = accountButton();
    await waitFor(() => expect(account.textContent).toContain('Premium'));
    expect(header.getAllByText('Premium')).toHaveLength(1);
  });

  it('has the prototype’s account menu, in its order, with the AI in use first', async () => {
    await openToday();
    fireEvent.keyDown(accountButton(), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    expect(await within(menu).findByText('Using JobDeputy’s free AI runs')).toBeTruthy();
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Profile',
      'Settings',
      'AI & credits',
      'Help & support (opens in a new tab)',
      'Send feedback',
      'Night mode',
      'Sign out',
      // #1211: what the app's footer held, quiet under Sign out.
      'Privacy policy (opens in a new tab)',
      'Terms (opens in a new tab)',
    ]);
    const help = within(menu).getByRole('menuitem', { name: /^Help & support/ });
    expect(help.getAttribute('href')).toBe('/help');
    expect(help.getAttribute('target')).toBe('_blank');
    for (const [name, href] of [
      [/^Privacy policy/, '/privacy'],
      [/^Terms/, '/terms'],
    ] as const) {
      const link = within(menu).getByRole('menuitem', { name });
      expect(link.getAttribute('href')).toBe(href);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener');
    }
  });

  it('says which own key is in use, by its last 4 characters only', async () => {
    await openToday({
      setUp: async (api) => {
        await api.request('PUT', '/me/ai-keys/openai', {
          apiKey: `sk-test-${'x'.repeat(24)}1234`,
          modelId: 'gpt-6-luna',
          consent: true,
        });
        await api.request('PUT', '/me/ai-settings', { defaultSource: 'openai', version: 0 });
      },
    });
    fireEvent.keyDown(accountButton(), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    expect(await within(menu).findByText('Using your OpenAI key ending 1234')).toBeTruthy();
    expect(menu.textContent).not.toContain('xxxx');
  });

  it('reads the AI in use only once the menu opens, so no page loads it (#889)', async () => {
    const { request } = await openToday();
    const aiReads = () =>
      request.mock.calls.filter(([, path]) => String(path).startsWith('/me/ai-')).length;
    expect(aiReads()).toBe(0);
    fireEvent.keyDown(accountButton(), { key: 'Enter' });
    await screen.findByText('Using JobDeputy’s free AI runs');
    expect(aiReads()).toBeGreaterThan(0);
  });

  it('opens Profile and Settings from the menu', async () => {
    await openToday();
    await chooseFromAccountMenu('Settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(window.location.pathname).toBe('/settings');
    await chooseFromAccountMenu('Profile');
    await waitFor(() => expect(window.location.pathname).toBe('/profile'));
  });

  it('has no footer on an app page: its links are in the menu and Settings (#1211)', async () => {
    await openToday();
    expect(screen.queryByRole('contentinfo')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Help and privacy' })).toBeNull();
    await chooseFromAccountMenu('Settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByRole('contentinfo')).toBeNull();
    const legal = within(
      screen.getByRole('heading', { name: 'Help and legal' }).closest('section') as HTMLElement,
    );
    expect(
      legal
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('target')]),
    ).toEqual([
      ['Help (opens in a new tab)', '/help', '_blank'],
      ['Contact us', 'mailto:support@jobdeputy.com', null],
      ['Privacy policy (opens in a new tab)', '/privacy', '_blank'],
      ['Terms of Service (opens in a new tab)', '/terms', '_blank'],
    ]);
  });

  it('opens Report a problem from Send feedback', async () => {
    await openToday();
    await chooseFromAccountMenu('Send feedback');
    expect(await screen.findByRole('dialog', { name: 'Report a problem' })).toBeTruthy();
  });

  it('switches night on and off from the menu, and keeps the choice', async () => {
    await openToday();
    await chooseFromAccountMenu('Night mode');
    await waitFor(() => expect(localStorage.getItem('jd-landing-mode')).toBe('night'));
    // The menu stays open after the switch, so it can be switched back at once.
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Day mode' })).toBeTruthy();
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await chooseFromAccountMenu('Day mode');
    await waitFor(() => expect(localStorage.getItem('jd-landing-mode')).toBe('day'));
  });

  it('signs out from the menu', async () => {
    const { auth } = await openToday();
    const signOut = vi.spyOn(auth, 'signOut');
    await chooseFromAccountMenu('Sign out');
    await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  });

  it('searches from the header: Find jobs opens and searches for the words', async () => {
    await openToday();
    fireEvent.change(searchBox(), { target: { value: 'software engineer $150k' } });
    fireEvent.submit(searchBox().closest('form') as HTMLFormElement);
    await waitFor(() => expect(window.location.pathname).toBe('/search'));
    const box = await screen.findByRole('textbox', { name: /type a role/ });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe('software engineer $150k'));
    // Sent, as if typed in Find jobs' own box: its open jobs come.
    expect(await screen.findByText(/open jobs? for “software engineer \$150k”/)).toBeTruthy();
    // The header's box is emptied for the next search.
    expect((searchBox() as HTMLInputElement).value).toBe('');
  });

  it('sends nothing for an empty search, and stays on the page', async () => {
    await openToday();
    fireEvent.submit(searchBox().closest('form') as HTMLFormElement);
    expect(window.location.pathname).toBe('/today');
    expect(document.activeElement).toBe(searchBox());
  });

  it('goes to the search on /, but not while the person is typing elsewhere', async () => {
    await openToday();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(searchBox());
    searchBox().blur();
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    elsewhere.focus();
    fireEvent.keyDown(elsewhere, { key: '/' });
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('gives the focus back to Ask your deputy when the chat it opened closes', async () => {
    await openToday({ chat: true });
    const ask = await screen.findByRole('button', { name: 'Ask your deputy' });
    fireEvent.click(ask);
    const panel = await screen.findByRole('dialog', { name: 'Chat' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Close chat' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chat' })).toBeNull());
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(document.activeElement).toBe(ask);
  });
});
