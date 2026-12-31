import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGES, PLACES } from '../src/components/app-shell.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { AuthError } from '../src/lib/auth/index.ts';
import { navigate } from '../src/lib/router.ts';
import { chooseFromAccountMenu } from './account-menu.ts';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';

beforeEach(() => {
  // No site config here (as on a stack without one): never a real request from a unit test.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 404 })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

/** The app of someone set up, opened at `address` (a bookmark, an email, an assistant's link). */
async function openAt(address: string, { admin = false } = {}) {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'alex@example.com', admin });
  const api = createFakeApi({ delay: 0, checkMs: 0 });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  window.history.replaceState(null, '', address);
  await renderApp(auth, {}, api);
  const nav = await screen.findByRole('navigation', { name: 'Primary' });
  return { auth, api, nav: within(nav) };
}

const marked = (list: { getAllByRole: (role: 'link') => HTMLElement[] }) =>
  list
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent);

const MATCHES = 'The best jobs at each company.';
const APPLICATIONS = 'Every job you’ve applied to.';
const PROFILE = 'What your deputy knows about you.';

/** Every address of the signed-in app: its page's title, its place, its tab, the browser's tab. */
const ADDRESSES: [
  address: string,
  heading: string | RegExp,
  place: string | null,
  tab: string | null,
  title: string,
][] = [
  ['/dashboard', DASHBOARD_TITLE, 'Dashboard', null, 'Dashboard'],
  ['/matches', MATCHES, 'Jobs', 'Jobs for you', 'Jobs for you'],
  ['/matches/some-job', MATCHES, 'Jobs', 'Jobs for you', 'Jobs for you'],
  ['/search', 'Find your next job.', 'Jobs', 'Find jobs', 'Find jobs'],
  ['/applications', APPLICATIONS, 'Applications', null, 'Applications'],
  ['/applications/some-job', APPLICATIONS, 'Applications', null, 'Applications'],
  // #1213: practising an interview, for one of the applications.
  ['/practice', 'Practise an interview', 'Interview prep', null, 'Interview prep'],
  // #1241: Profile is in the menu, marked while required details are missing.
  ['/profile', PROFILE, 'Profile! required details to add', null, 'Profile'],
  ['/profile#search', PROFILE, 'Profile! required details to add', null, 'Profile'],
  ['/resumes', 'The résumés your deputy tailors from.', 'Résumés', null, 'Résumés'],
  // #1216: Settings is in the account menu only, so nothing in this one is marked.
  ['/settings', 'Settings', null, null, 'Settings'],
  ['/settings/connect', 'Your AI assistants.', null, null, 'AI assistants'],
  ['/settings/ai', 'Your own AI key', null, null, 'Your own AI key'],
  ['/admin', 'Private beta invites', null, null, 'Admin'],
  // The consent page has no place in the menu.
  ['/connect', 'This link isn’t complete.', null, null, 'AI assistants'],
  // The landing's, an old address (#49), and one that is no page: where the app opens (#855).
  ['/', DASHBOARD_TITLE, 'Dashboard', null, 'Dashboard'],
  ['/jobs', DASHBOARD_TITLE, 'Dashboard', null, 'Dashboard'],
  // #1245: the Dashboard's address before.
  ['/today', DASHBOARD_TITLE, 'Dashboard', null, 'Dashboard'],
  ['/no-such-page', DASHBOARD_TITLE, 'Dashboard', null, 'Dashboard'],
];

describe('every signed-in address (#853)', () => {
  it('Report a problem is in the side menu, and opens its form (#1204)', async () => {
    const { nav } = await openAt('/dashboard');
    fireEvent.click(await nav.findByRole('button', { name: 'Report a problem' }));
    expect(await screen.findByRole('dialog', { name: 'Report a problem' })).toBeTruthy();
  });

  it.each(ADDRESSES)(
    '%s opens its page, in its place',
    async (address, heading, place, tab, title) => {
      const { nav } = await openAt(address, { admin: true });
      expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeTruthy();
      expect(marked(nav)).toEqual(place ? [place] : []);
      const tabs = place && screen.queryByRole('navigation', { name: place });
      expect(tabs ? marked(within(tabs)) : []).toEqual(tab ? [tab] : []);
      expect(document.title).toBe(`${title} · JobDeputy`);
      const [path] = address.split('#');
      expect(window.location.pathname).toBe(
        ['/', '/jobs', '/today', '/no-such-page'].includes(address) ? '/dashboard' : path,
      );
    },
  );

  it('/today goes on to /dashboard from inside the app too, with what follows it (#1245)', async () => {
    await openAt('/matches');
    await screen.findByRole('heading', { level: 1, name: MATCHES });
    act(() => navigate('/today?from=chat#top'));
    expect(await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE })).toBeTruthy();
    const { pathname, search, hash } = window.location;
    expect(pathname + search + hash).toBe('/dashboard?from=chat#top');
  });

  // #849: a new sign-in for auto-apply comes back to this address.
  it('an assistant’s auto-apply opens its sheet, in Settings', async () => {
    const auth = createFakeAuth({ delay: 0, signedInAs: 'alex@example.com' });
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    await api.request('POST', '/me/grants', { platform: 'claude', scopes: ['jobs:read'] });
    window.history.replaceState(null, '', '/settings/connect?auto-apply=claude');
    await renderApp(auth, {}, api);
    expect(await screen.findByRole('dialog', { name: 'Auto-apply for Claude.' })).toBeTruthy();
    // The page behind an open sheet is hidden from the accessibility tree.
    expect(
      screen.getByRole('heading', { level: 1, name: 'Your AI assistants.', hidden: true }),
    ).toBeTruthy();
  });

  it('are all listed above', () => {
    // Ask deputy only opens where the site has the chat: Chat.test.tsx.
    const listed = [...ADDRESSES.map(([address]) => address), '/ask'];
    expect(PAGES.map((page) => page.path).filter((path) => !listed.includes(path))).toEqual([]);
  });
});

describe('the menu (#853)', () => {
  it('is its places, Dashboard first, then the deputy, and Help at its foot, the same for everyone (#1204, #1216)', async () => {
    const { nav } = await openAt('/matches', { admin: true });
    const links = nav.getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Dashboard', '/dashboard'],
      ['Jobs', '/matches'],
      ['Applications', '/applications'],
      ['Interview prep', '/practice'],
      ['Résumés', '/resumes'],
      // #1241: the profile finds the jobs and fills the forms, so it is one click away.
      ['Profile! required details to add', '/profile'],
      // The app walk: no panda card at the foot (the Dashboard's deputy says what he is doing).
      ['Help (opens in a new tab)', '/help'],
    ]);
    // Each place opens on its first page.
    for (const place of PLACES) expect(place.pages[0]?.path).toBe(place.path);
  });

  it.each([
    ['/settings/connect', 'Your AI assistants.'],
    ['/settings/ai', 'Your own AI key'],
    ['/admin', 'Private beta invites'],
  ])('%s says it is in Settings, and goes back there (#1216)', async (address, heading) => {
    await openAt(address, { admin: true });
    await screen.findByRole('heading', { level: 1, name: heading });
    const back = within(screen.getByRole('main')).getByRole('link', { name: 'Settings' });
    fireEvent.click(back);
    const title = await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(window.location.pathname).toBe('/settings');
    await waitFor(() => expect(document.activeElement).toBe(title));
  });

  it('has Settings in the header’s account menu, and no Sign out beside it (#1204)', async () => {
    await openAt('/settings/ai');
    const header = within(screen.getByRole('banner'));
    expect(header.queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(header.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(header.queryByRole('button', { name: 'Report a problem' })).toBeNull();
    await chooseFromAccountMenu('Settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(window.location.pathname).toBe('/settings');
  });

  it('opens a page from its top, and leaves a new tab’s click alone', async () => {
    const { nav } = await openAt('/matches');
    const page = document.documentElement;
    page.scrollTop = 900;
    fireEvent.click(nav.getByRole('link', { name: 'Résumés' }));
    expect(page.scrollTop).toBe(0);
    await screen.findByRole('heading', { level: 1, name: /résumés your deputy/ });
    // Not handled here (its default is not prevented): the browser opens it.
    page.scrollTop = 900;
    expect(fireEvent.click(nav.getByRole('link', { name: 'Jobs' }), { metaKey: true })).toBe(true);
    expect(page.scrollTop).toBe(900);
  });

  it('has no panda at its foot: the Dashboard’s deputy is the one who talks (the app walk)', async () => {
    const { nav } = await openAt('/settings');
    expect(nav.queryByRole('img')).toBeNull();
    expect(nav.queryByText(/Ready when you are|Finding jobs|new today/)).toBeNull();
  });
});

describe('Settings (#853)', () => {
  it('opens the assistants and the AI key pages; Admin for admins only', async () => {
    await openAt('/settings');
    const main = within(screen.getByRole('main'));
    const row = (name: RegExp) => main.getByRole('link', { name });
    expect(row(/^AI assistants/).getAttribute('href')).toBe('/settings/connect');
    expect(main.queryByRole('link', { name: /^Admin/ })).toBeNull();
    fireEvent.click(row(/^Your own AI key/));
    const title = await screen.findByRole('heading', { level: 1, name: 'Your own AI key' });
    await waitFor(() => expect(document.activeElement).toBe(title));
    cleanup();
    await openAt('/settings', { admin: true });
    expect(await screen.findByRole('link', { name: /^Admin/ })).toBeTruthy();
  });

  it('says who is signed in, and signs out', async () => {
    await openAt('/settings');
    const account = within(screen.getByRole('region', { name: 'Account' }));
    expect(account.getByText('Signed in as alex@example.com')).toBeTruthy();
    fireEvent.click(account.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('heading', { level: 1, name: /full-time job/ });
    expect(window.location.pathname).toBe('/');
  });

  it('stays, and says why, when signing out fails', async () => {
    const { auth } = await openAt('/settings');
    vi.spyOn(auth, 'signOut').mockRejectedValue(new AuthError('offline'));
    const account = within(screen.getByRole('region', { name: 'Account' }));
    fireEvent.click(account.getByRole('button', { name: 'Sign out' }));
    expect(await account.findByText(/Can’t reach JobDeputy/)).toBeTruthy();
    expect(window.location.pathname).toBe('/settings');
  });

  it('leads to Delete account, at the end of Settings (#1241: moved from Profile)', async () => {
    await openAt('/settings');
    // Said once, as its own section (the app walk: no second link to it in Account).
    expect(await screen.findByRole('region', { name: 'Delete account' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Delete your account' })).toBeNull();
    // Profile no longer has it: one line there leads here.
    act(() => navigate('/profile'));
    await screen.findByRole('heading', { level: 1, name: PROFILE });
    expect(screen.queryByRole('region', { name: 'Delete account' })).toBeNull();
    const link = screen.getByRole('link', { name: 'To delete your account, go to Settings.' });
    expect(link.getAttribute('href')).toBe('/settings#delete-account');
    fireEvent.click(link);
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Delete account' })),
    );
    // Any other way in, the page's own title has it.
    act(() => navigate('/settings'));
    act(() => navigate('/profile'));
    const title = await screen.findByRole('heading', { level: 1, name: PROFILE });
    await waitFor(() => expect(document.activeElement).toBe(title));
  });
});
