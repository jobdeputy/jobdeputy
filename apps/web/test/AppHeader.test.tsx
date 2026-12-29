import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeChat } from '../src/lib/api/fake-chat.ts';
import { type ApiClient, ApiError } from '../src/lib/api/index.ts';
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
  waiting,
  path = '/today',
  title = TODAY_TITLE,
}: {
  chat?: boolean;
  premium?: boolean;
  setUp?: (api: ApiClient) => Promise<unknown>;
  /** How many résumés the API says wait for a review. */
  waiting?: number;
  path?: string;
  title?: string | RegExp;
} = {}) {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'alex@example.com', premium });
  const api = createFakeApi({ delay: 0, checkMs: 0, crawlMs: 0 });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  await setUp?.(api);
  if (waiting !== undefined) {
    const real = api.request.bind(api);
    api.request = ((method: never, to: `/${string}`, body: never) =>
      to === '/me/tailorings?waiting=review'
        ? Promise.resolve({ tailorings: [], total: waiting })
        : real(method, to, body)) as typeof api.request;
  }
  const request = vi.spyOn(api, 'request');
  window.history.replaceState(null, '', path);
  const endpoint = chat ? createFakeChat({ api, delay: 0 }) : null;
  await renderApp(auth, {}, api, { chat: async () => endpoint });
  await screen.findByRole('heading', { level: 1, name: title });
  return { api, auth, request, header: within(screen.getByRole('banner')) };
}

/** The results listed, by name (a job's company left out). */
const names = () => screen.getAllByRole('option').map((option) => option.firstChild?.textContent);
const startSearch = (api: ApiClient) =>
  api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
/** Acme's jobs, found: the search's stages pass as it is asked about. */
async function search(api: ApiClient) {
  await startSearch(api);
  await waitFor(async () => {
    const { jobs } = await api.request<{ jobs: unknown[] }>('GET', '/me/matches');
    expect(jobs.length).toBeGreaterThan(0);
  });
}
const accountButton = () => screen.getByRole('button', { name: /account menu$/ });
const searchBox = () => screen.getByRole('combobox', { name: 'Search jobs' });

describe('the app header (#1204)', () => {
  it('shows the logo, search, the bell and the account button', async () => {
    const { header } = await openToday({ chat: true });
    expect(header.getByRole('combobox', { name: 'Search jobs' })).toBeTruthy();
    // The prototype's account button: the name and the plan.
    const account = header.getByRole('button', {
      name: /^Alex Morgan.*Free access.*account menu$/,
    });
    // Their own initials, not one picture for everyone.
    expect(within(account).getByText('AM')).toBeTruthy();
    expect(account.querySelector('img')).toBeNull();
    expect(within(account).getByText('Alex Morgan')).toBeTruthy();
    expect(within(account).getByText('Free access')).toBeTruthy();
    // #1233: one background behind the header, the menu and the page: no colour patches of their own.
    expect(screen.queryAllByTestId('frame-fields')).toHaveLength(0);
    // The logo opens Today, with no tagline beside the name.
    expect(header.getByRole('link', { name: 'JobDeputy' }).getAttribute('href')).toBe('/today');
    expect(header.queryByText('Your job search partner')).toBeNull();
    // The chat opens from the menu, not from here.
    expect(await screen.findByRole('button', { name: 'Ask deputy' })).toBeTruthy();
    expect(header.queryByRole('button', { name: /deputy/ })).toBeNull();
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

  it('puts the app on one background: the three soft colours across the top, fading down (#1233)', async () => {
    const { header } = await openToday();
    // The page's frame, which holds the header, the menu and the page.
    const frame = screen.getByRole('banner').parentElement as HTMLElement;
    // Green, blue, orange from left to right, as the public header; token colours only.
    expect(frame.className).toContain(
      'linear-gradient(to_right,var(--color-green-soft),var(--color-blue-soft)_50%,var(--color-orange-soft))',
    );
    // Faded with paper down the window, but never to plain paper: a tint stays at the foot.
    expect(frame.className).toContain(
      'color-mix(in_oklab,var(--color-paper)_86%,transparent)_100%',
    );
    expect(frame.className).not.toContain('var(--color-paper)_100%');
    // The header and the menu are clear over it: no colour patches of their own.
    expect(header.queryByTestId('frame-fields')).toBeNull();
    const menu = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(menu).queryByTestId('frame-fields')).toBeNull();
  });

  it('is clear at the top, and frosted once the page scrolls under it', async () => {
    await openToday();
    const banner = screen.getByRole('banner');
    expect(banner.className).toContain('sticky');
    expect(banner.className).not.toContain('backdrop-blur');
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300);
    fireEvent.scroll(window);
    await waitFor(() => expect(banner.className).toContain('backdrop-blur'));
    scrollY.mockRestore();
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

  it('gives the focus to the page opened from the account menu, not back to its button', async () => {
    await openToday();
    await chooseFromAccountMenu('Profile');
    const title = await screen.findByRole('heading', { level: 1, name: /knows about you/ });
    await waitFor(() => expect(document.activeElement).toBe(title));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(title);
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

  it('hands words that name nothing here to Find jobs, which opens and searches for them', async () => {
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

  it('finds the app’s pages by their names and other words, and opens the one chosen', async () => {
    await openToday();
    const type = (value: string) => fireEvent.change(searchBox(), { target: { value } });
    type('api key');
    expect(names()).toEqual(['Your own AI key', 'Find new jobs for “api key”']);
    // Without the accents, as people type it.
    type('resume');
    expect(names()[0]).toBe('Résumés');
    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    fireEvent.submit(searchBox().closest('form') as HTMLFormElement);
    await waitFor(() => expect(window.location.pathname).toBe('/resumes'));
    expect((searchBox() as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  // #1241: Delete account moved to Settings, and the target roles into What you're looking for.
  it.each([
    ['delete account', '/settings#delete-account'],
    ['target roles', '/profile#preferences-roles'],
  ])('finds “%s” where it is now', async (words, address) => {
    await openToday();
    fireEvent.change(searchBox(), { target: { value: words } });
    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    fireEvent.submit(searchBox().closest('form') as HTMLFormElement);
    await waitFor(() => expect(window.location.pathname + window.location.hash).toBe(address));
  });

  it('finds the person’s own jobs', async () => {
    await openToday({ path: '/settings', title: 'Settings', setUp: search });
    fireEvent.change(searchBox(), { target: { value: 'acme' } });
    const mine = await screen.findByRole('group', { name: 'Your jobs' });
    const first = within(mine).getAllByRole('option')[0] as HTMLElement;
    expect(first.textContent).toContain('Acme');
    fireEvent.click(first);
    await waitFor(() => expect(window.location.pathname).toMatch(/^\/matches\/.+/));
  });

  it('says so when the person’s jobs can’t be read, and still finds the rest', async () => {
    await openToday({
      path: '/settings',
      title: 'Settings',
      setUp: async (api) => {
        const real = api.request.bind(api);
        api.request = ((method: never, path: `/${string}`, body: never) =>
          path === '/me/matches'
            ? Promise.reject(new ApiError('server', { status: 500 }))
            : real(method, path, body)) as typeof api.request;
      },
    });
    fireEvent.change(searchBox(), { target: { value: 'settings' } });
    expect(await screen.findByText(/^Your jobs and applications didn’t load/)).toBeTruthy();
    expect(names()[0]).toBe('Settings');
  });

  it('takes a link straight to Find jobs', async () => {
    await openToday();
    fireEvent.change(searchBox(), { target: { value: 'boards.greenhouse.io/acme' } });
    expect(names()).toEqual(['Look for jobs at this link']);
  });

  it('moves through the results with the arrows, and Escape puts them away', async () => {
    await openToday();
    fireEvent.change(searchBox(), { target: { value: 'settings' } });
    const chosen = () => screen.getByRole('option', { selected: true }).textContent;
    expect(chosen()).toBe('Settings');
    fireEvent.keyDown(searchBox(), { key: 'ArrowDown' });
    expect(chosen()).toBe('Find new jobs for “settings”');
    expect(searchBox().getAttribute('aria-activedescendant')).toBe(
      screen.getByRole('option', { selected: true }).id,
    );
    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(window.location.pathname).toBe('/today');
  });

  it('says on the bell how many things need the person, and opens where to do them', async () => {
    await openToday({ path: '/settings', title: 'Settings', waiting: 3 });
    const bell = await screen.findByRole('button', { name: 'Notifications, 3 new' });
    fireEvent.keyDown(bell, { key: 'Enter' });
    fireEvent.click(
      await screen.findByRole('menuitem', { name: '3 résumés are ready for you to review' }),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/today'));
  });

  it('says on the bell when nothing needs the person', async () => {
    await openToday();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Notifications' }), { key: 'Enter' });
    expect(await screen.findByText('You’re all caught up.')).toBeTruthy();
  });

  it('gives the focus back to Ask deputy when the chat it opened closes', async () => {
    await openToday({ chat: true });
    const ask = await screen.findByRole('button', { name: 'Ask deputy' });
    fireEvent.click(ask);
    const panel = await screen.findByRole('dialog', { name: 'Chat' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Close chat' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chat' })).toBeNull());
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(document.activeElement).toBe(ask);
  });

  it('the side menu closes to its icons, and the choice is kept (#1219)', async () => {
    await openToday();
    const menu = within(screen.getByRole('navigation', { name: 'Primary' }));
    // #1241: open, its Close is in the header beside the logo, so the menu starts right under it.
    expect(menu.queryByRole('button', { name: 'Close sidebar' })).toBeNull();
    fireEvent.click(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Close sidebar' }),
    );
    expect(localStorage.getItem('jobdeputy.menu.closed')).toBe('1');
    // Each page still has its name, for screen readers and as a tooltip.
    const dashboard = menu.getByRole('link', { name: 'Dashboard' });
    expect(dashboard.getAttribute('title')).toBe('Dashboard');
    const open = menu.getByRole('button', { name: 'Open sidebar' });
    expect(open.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(open);
    expect(localStorage.getItem('jobdeputy.menu.closed')).toBeNull();
    expect(
      within(screen.getByRole('banner'))
        .getByRole('button', { name: 'Close sidebar' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
  });
});
