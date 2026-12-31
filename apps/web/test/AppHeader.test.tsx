import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeChat } from '../src/lib/api/fake-chat.ts';
import { type ApiClient, ApiError } from '../src/lib/api/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { chooseFromAccountMenu, windowWidth } from './account-menu.ts';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';

afterEach(() => {
  cleanup();
  windowWidth(1024);
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

/** Someone set up, on the Dashboard; the chat on when `chat`. */
async function openDashboard({
  chat = false,
  premium = false,
  setUp,
  waiting,
  path = '/dashboard',
  title = DASHBOARD_TITLE,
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
    const { header } = await openDashboard({ chat: true });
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
    // The logo opens the Dashboard, with no tagline beside the name.
    expect(header.getByRole('link', { name: 'JobDeputy' }).getAttribute('href')).toBe('/dashboard');
    expect(header.queryByText('Your job search partner')).toBeNull();
    // The chat opens from the menu, not from here.
    expect(await screen.findAllByRole('link', { name: 'Ask deputy' })).not.toHaveLength(0);
    expect(header.queryByRole('button', { name: /deputy/ })).toBeNull();
    // Settings, Report a problem and Sign out are in the account menu, not beside it.
    expect(header.queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(header.queryByRole('button', { name: 'Report a problem' })).toBeNull();
    expect(header.queryByRole('button', { name: 'Sign out' })).toBeNull();
    // Nothing failed, so nothing is announced.
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says Premium in the account button, with no badge beside it, for the premium tier', async () => {
    const { header } = await openDashboard({ premium: true });
    const account = accountButton();
    await waitFor(() => expect(account.textContent).toContain('Premium'));
    expect(header.getAllByText('Premium')).toHaveLength(1);
  });

  it('puts the app on one background: the three soft colours across the top, fading down (#1233)', async () => {
    const { header } = await openDashboard();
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
    await openDashboard();
    const banner = screen.getByRole('banner');
    expect(banner.className).toContain('sticky');
    expect(banner.className).not.toContain('backdrop-blur');
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(300);
    fireEvent.scroll(window);
    await waitFor(() => expect(banner.className).toContain('backdrop-blur'));
    scrollY.mockRestore();
  });

  const menuItems = (menu: HTMLElement) =>
    within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent);

  it('beside the side menu, the account menu has only what is about the person (#1216)', async () => {
    await openDashboard();
    fireEvent.keyDown(accountButton(), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    await within(menu).findByText('Using JobDeputy’s free AI runs');
    // Who is signed in comes first; the button beside it says the plan.
    expect(within(menu).getByText('Alex Morgan')).toBeTruthy();
    expect(within(menu).getByText('alex@example.com')).toBeTruthy();
    expect(within(menu).queryByText('Free access')).toBeNull();
    expect(menuItems(menu)).toEqual([
      'Your own AI keyUsing JobDeputy’s free AI runs',
      'Settings',
      'Sign out',
      // #1211: what the app's footer held, quiet under Sign out.
      'Privacy policy (opens in a new tab)',
      'Terms (opens in a new tab)',
    ]);
    // Nothing is in both menus.
    const side = screen.getByRole('navigation', { name: 'Primary', hidden: true });
    const places = [...side.querySelectorAll('a, button')].map((each) => each.textContent);
    expect(menuItems(menu).filter((item) => places.includes(item))).toEqual([]);
  });

  it('between a phone and the side menu, leaves night to the header’s switch (#1216)', async () => {
    windowWidth(700);
    await openDashboard();
    fireEvent.keyDown(accountButton(), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    expect(menuItems(menu)).not.toContain('Night mode');
    expect(menuItems(menu)).toContain('Report a problem');
  });

  it('on a phone, the account menu also has what the bottom bar has no room for (#1216)', async () => {
    windowWidth(390);
    // #1213: Interview prep, where the site has the chat.
    await openDashboard({ chat: true });
    fireEvent.keyDown(accountButton(), { key: 'Enter' });
    const menu = await screen.findByRole('menu');
    await within(menu).findByText('Using JobDeputy’s free AI runs');
    expect(within(menu).getByText('Free access')).toBeTruthy();
    // The mark for missing details, which the side menu has on a wider screen.
    await within(menu).findByText('required details to add');
    expect(menuItems(menu)).toEqual([
      'Profile! required details to add',
      'Interview prep',
      'Your own AI keyUsing JobDeputy’s free AI runs',
      'Settings',
      'Help (opens in a new tab)',
      'Report a problem',
      'Night mode',
      'Sign out',
      'Privacy policy (opens in a new tab)',
      'Terms (opens in a new tab)',
    ]);
    const help = within(menu).getByRole('menuitem', { name: /^Help/ });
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
    await openDashboard({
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
    const { request } = await openDashboard();
    const aiReads = () =>
      request.mock.calls.filter(([, path]) => String(path).startsWith('/me/ai-')).length;
    expect(aiReads()).toBe(0);
    fireEvent.keyDown(accountButton(), { key: 'Enter' });
    await screen.findByText('Using JobDeputy’s free AI runs');
    expect(aiReads()).toBeGreaterThan(0);
  });

  it('opens Settings from the menu, and on a phone Profile', async () => {
    windowWidth(390);
    await openDashboard();
    await chooseFromAccountMenu('Settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(window.location.pathname).toBe('/settings');
    await chooseFromAccountMenu(/^Profile/);
    await waitFor(() => expect(window.location.pathname).toBe('/profile'));
  });

  it('opens Settings from its top, on Settings already too, with its heading focused (#1216)', async () => {
    await openDashboard();
    const page = document.documentElement;
    page.scrollTop = 900;
    await chooseFromAccountMenu('Settings');
    const title = await screen.findByRole('heading', { level: 1, name: 'Settings' });
    await waitFor(() => expect(page.scrollTop).toBe(0));
    page.scrollTop = 900;
    title.blur();
    await chooseFromAccountMenu('Settings');
    await waitFor(() => expect(page.scrollTop).toBe(0));
    await waitFor(() => expect(document.activeElement).toBe(title));
  });

  it('has no footer on an app page: its links are in the account menu (#1211, #1219)', async () => {
    await openDashboard();
    expect(screen.queryByRole('contentinfo')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Help and privacy' })).toBeNull();
    await chooseFromAccountMenu('Settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByRole('contentinfo')).toBeNull();
    // #1219 (the app walk): Help and the legal pages are in the account menu, not said again here.
    expect(screen.queryByRole('heading', { name: 'Help and legal' })).toBeNull();
    expect(within(screen.getByRole('main')).queryByRole('link', { name: /^Help/ })).toBeNull();
  });

  it('gives the focus to the page opened from the account menu, not back to its button', async () => {
    await openDashboard();
    await chooseFromAccountMenu('Settings');
    const title = await screen.findByRole('heading', { level: 1, name: 'Settings' });
    await waitFor(() => expect(document.activeElement).toBe(title));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(title);
  });

  it('opens Report a problem from the account menu on a phone', async () => {
    windowWidth(390);
    await openDashboard();
    await chooseFromAccountMenu('Report a problem');
    expect(await screen.findByRole('dialog', { name: 'Report a problem' })).toBeTruthy();
  });

  it('is dark at night, and so is the bell’s menu, though drawn outside the page (#1216)', async () => {
    localStorage.setItem('jd-landing-mode', 'night');
    const { header } = await openDashboard();
    fireEvent.keyDown(accountButton(), { key: 'Enter' });
    const account = await screen.findByRole('menu');
    expect(account.getAttribute('data-mode')).toBe('night');
    fireEvent.keyDown(account, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.keyDown(header.getByRole('button', { name: /^Notifications/ }), { key: 'Enter' });
    expect((await screen.findByRole('menu')).getAttribute('data-mode')).toBe('night');
  });

  it('switches night on and off from a phone’s menu, and keeps the choice', async () => {
    windowWidth(390);
    await openDashboard();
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
    const { auth } = await openDashboard();
    const signOut = vi.spyOn(auth, 'signOut');
    await chooseFromAccountMenu('Sign out');
    await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  });

  it('hands words that name nothing here to Find jobs, which opens and searches for them', async () => {
    await openDashboard();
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
    await openDashboard();
    fireEvent.submit(searchBox().closest('form') as HTMLFormElement);
    expect(window.location.pathname).toBe('/dashboard');
    expect(document.activeElement).toBe(searchBox());
  });

  it('goes to the search on /, but not while the person is typing elsewhere', async () => {
    await openDashboard();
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
    await openDashboard();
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
    await openDashboard();
    fireEvent.change(searchBox(), { target: { value: words } });
    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    fireEvent.submit(searchBox().closest('form') as HTMLFormElement);
    await waitFor(() => expect(window.location.pathname + window.location.hash).toBe(address));
  });

  it('finds the person’s own jobs', async () => {
    await openDashboard({ path: '/settings', title: 'Settings', setUp: search });
    fireEvent.change(searchBox(), { target: { value: 'acme' } });
    const mine = await screen.findByRole('group', { name: 'Your jobs' });
    const first = within(mine).getAllByRole('option')[0] as HTMLElement;
    expect(first.textContent).toContain('Acme');
    fireEvent.click(first);
    await waitFor(() => expect(window.location.pathname).toMatch(/^\/matches\/.+/));
  });

  it('says so when the person’s jobs can’t be read, and still finds the rest', async () => {
    await openDashboard({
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
    await openDashboard();
    fireEvent.change(searchBox(), { target: { value: 'boards.greenhouse.io/acme' } });
    expect(names()).toEqual(['Look for jobs at this link']);
  });

  it('moves through the results with the arrows, and Escape puts them away', async () => {
    await openDashboard();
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
    expect(window.location.pathname).toBe('/dashboard');
  });

  it('says on the bell how many things need the person, and opens where to do them', async () => {
    await openDashboard({ path: '/settings', title: 'Settings', waiting: 3 });
    const bell = await screen.findByRole('button', { name: 'Notifications, 3 new' });
    fireEvent.keyDown(bell, { key: 'Enter' });
    fireEvent.click(
      await screen.findByRole('menuitem', { name: '3 résumés are ready for you to review' }),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  });

  it('says on the bell when nothing needs the person', async () => {
    await openDashboard();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Notifications' }), { key: 'Enter' });
    expect(await screen.findByText('You’re all caught up.')).toBeTruthy();
  });

  it('the side menu closes to its icons, and the choice is kept (#1219)', async () => {
    await openDashboard();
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
