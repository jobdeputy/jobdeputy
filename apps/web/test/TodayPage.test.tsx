import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import type { Matches } from '../src/lib/api/jobs.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { renderApp, TODAY_TITLE } from './render-app.tsx';

/** #855: Today in the app: its three lists, each item's one button, and each part on its own. */

type FakeApi = ReturnType<typeof createFakeApi>;
const DAY = 86_400_000;
const BACKEND = 'Senior Backend Engineer';
const PLATFORM = 'Platform Engineer, Developer Experience';
const STAFF = 'Staff Software Engineer, Payments';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 404 })),
  );
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

/** A set-up account; each of `companies` read `days` ago, its work done. */
async function account(companies: string[] = [], { days = 0, role = true } = {}) {
  const clock = { now: Date.now() - days * DAY };
  const api = createFakeApi({
    delay: 0,
    checkMs: 0,
    crawlMs: 0,
    now: () => clock.now,
    user: async () => 'alex@example.com',
  });
  await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
  if (role) await api.request('POST', '/me/roles', { title: 'Backend engineer' });
  for (const company of companies) {
    await api.request('POST', '/me/crawls', { url: `https://boards.greenhouse.io/${company}` });
    await api.request('GET', '/me/crawls?limit=1');
  }
  const { jobs } = await api.request<Matches>('GET', '/me/matches');
  const id = (title: string, company = companies[0]) =>
    jobs.find((job) => job.title === title && job.companyKey.includes(company ?? ''))?.jobId;
  const apply = async (title: string, on?: string, company?: string) => {
    clock.now += 60_000;
    const path = `/me/jobs/${id(title, company)}` as const;
    await api.request('PUT', `${path}/stage`, { stage: 'applied', from: 'new' });
    if (on) await api.request('PUT', `${path}/follow-up`, { on, contact: null, savedAt: null });
  };
  return { api, clock, id, apply };
}

async function open(api: FakeApi) {
  const auth = createFakeAuth({ delay: 0, signedInAs: 'alex@example.com' });
  const view = await renderApp(auth, {}, api);
  await screen.findByRole('heading', { level: 1, name: TODAY_TITLE });
  return view;
}
const settled = () =>
  waitFor(() => expect(screen.queryByText('Checking what needs you…')).toBeNull());
const said = () =>
  [...(document.getElementById('today-title')?.nextElementSibling?.children ?? [])].map(
    (each) => each.textContent,
  );
/** A section's buttons, by their full names. */
const buttons = (section: string) => {
  const region = screen.queryByRole('region', { name: section });
  return region
    ? within(region)
        .queryAllByRole('button')
        .map((each) => each.getAttribute('aria-label') ?? each.textContent)
    : null;
};
/** The page's filled buttons (one at most). */
const filled = () =>
  [...document.querySelectorAll('main .bg-primary')].map((each) => each.textContent);

describe('Today', () => {
  it('right after the set-up: open jobs that fit, one clear next step, nothing empty', async () => {
    const { api } = await account();
    const { container } = await open(api);
    await settled();
    expect(said()).toEqual(['I found 3 jobs that fit you.']);
    expect(buttons('New jobs that fit')).toHaveLength(3);
    expect(buttons('New jobs that fit')?.[0]).toMatch(/^Keep this job: .+ at Fabrikam$/);
    expect(filled()).toEqual(['Keep this job']);
    expect(buttons('For you to review')).toBeNull();
    expect(buttons('Waiting')).toBeNull();
    expect(container.querySelector('table')).toBeNull();
  });

  it('says so when nothing needs the person, with one way on', async () => {
    const { api } = await account([], { role: false });
    await open(api);
    await settled();
    expect(said()).toEqual(['Nothing needs you today.']);
    expect(screen.queryAllByRole('region').length).toBe(0);
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Find jobs' }));
    await screen.findByRole('heading', { level: 1, name: 'Find your next job.' });
  });

  it('asks each source once: 7 reads, all ones Jobs for you and Applications make', async () => {
    const { api, apply } = await account(['acme']);
    await apply(BACKEND);
    const spy = vi.spyOn(api, 'request');
    await open(api);
    await settled();
    await act(() => new Promise((done) => setTimeout(done, 30)));
    const reads = spy.mock.calls.map(([, path]) => path as string);
    // The app's own frame reads the profile; the fake's first jobs read the roles once more.
    const today = [...new Set(reads)].sort();
    expect(today).toEqual([
      '/me/applications?limit=50',
      '/me/crawls?limit=1',
      '/me/first-jobs',
      '/me/matches',
      '/me/preferences/search',
      '/me/profile',
      '/me/roles',
    ]);
    expect(reads.length).toBe(today.length + 2);
  });

  it('one of each: every item has one button, the first is the filled one', async () => {
    const { api, apply, clock, id } = await account(['acme', 'globex', 'initech'], { days: 9 });
    await apply(BACKEND, undefined, 'acme');
    await apply(PLATFORM, '2099-01-15', 'acme');
    const { tailoring } = await api.request<{ tailoring: { documentId: string } }>(
      'POST',
      '/me/tailorings',
      {
        companyKey: (await jobsOf(api)).find((job) => job.jobId === id(BACKEND, 'globex'))
          ?.companyKey,
      },
    );
    clock.now = Date.now();
    await api.request('GET', `/me/tailorings/${tailoring.documentId}`);
    await open(api);
    await settled();
    expect(said()).toEqual([
      '1 application needs you: follow up with Acme today.',
      'A résumé is ready for you to review.',
      'I found 5 jobs that fit you.',
    ]);
    expect(buttons('For you to review')).toEqual([
      `Follow up today: ${BACKEND} at Acme`,
      `Review your résumé: ${BACKEND} at Globex`,
    ]);
    expect(buttons('Waiting')).toEqual([
      expect.stringMatching(new RegExp(`^Follow up on Jan 15, 2099: ${PLATFORM} at Acme$`)),
    ]);
    expect(filled()).toEqual(['Follow up today']);
    // Its button opens the job's pane, in Jobs for you, and Back comes back here.
    fireEvent.click(
      screen.getByRole('button', { name: `Review your résumé: ${BACKEND} at Globex` }),
    );
    expect(await screen.findByRole('dialog', { name: BACKEND })).toBeTruthy();
    expect(window.location.pathname).toBe(`/matches/${id(BACKEND, 'globex')}`);
    act(() => window.history.back());
    await screen.findByRole('heading', { level: 1, name: TODAY_TITLE });
  });

  it('a due follow-up opens at the application’s follow-up', async () => {
    const { api, apply, id } = await account(['acme'], { days: 9 });
    await apply(BACKEND);
    await open(api);
    fireEvent.click(
      await screen.findByRole('button', { name: `Follow up today: ${BACKEND} at Acme` }),
    );
    const pane = await screen.findByRole('dialog', { name: BACKEND });
    expect(window.location.pathname).toBe(`/applications/${id(BACKEND)}`);
    const followUp = await within(pane).findByRole('heading', { name: 'Follow-up and contact' });
    await waitFor(() => expect(document.activeElement).toBe(followUp));
  });

  it('shows a due follow-up on an application past the first 50 (#869)', async () => {
    const { api, apply } = await account(['acme'], { days: 9 });
    await apply(BACKEND);
    await apply(PLATFORM, '2099-01-15');
    await apply(STAFF, '2099-01-15');
    // The API's pages, one application each here: the due one is on the last.
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation((method, path, body) =>
      request(method, path.replace('limit=50', 'limit=1') as typeof path, body),
    );
    await open(api);
    await settled();
    expect(buttons('For you to review')).toEqual([`Follow up today: ${BACKEND} at Acme`]);
    expect(said()).toContain('1 application needs you: follow up with Acme today.');
    expect(said()).toContain('2 applications are waiting on the employer.');
  });

  it('shows at most five of a list, says how many there are, and leads to them all', async () => {
    const { api } = await account(['acme', 'globex', 'initech']);
    await open(api);
    await settled();
    expect(said()).toEqual(['I found 9 jobs that fit you.']);
    expect(buttons('New jobs that fit')).toHaveLength(5);
    expect(screen.getByText('Showing 5 of 9 jobs.')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'See all in Jobs for you' }));
    await screen.findByRole('heading', { level: 1, name: 'The best jobs at each company.' });
  });

  it.each([
    ['/me/applications', 'Your applications didn’t load.', 'New jobs that fit'],
    ['/me/matches', 'Your jobs didn’t load.', 'Waiting'],
    ['/me/first-jobs', 'Open jobs that fit didn’t load.', 'Waiting'],
  ])('%s failing leaves the rest, and Try again reads it', async (path, words, other) => {
    const { api, apply } = await account(['acme']);
    await apply(BACKEND);
    const request = api.request.bind(api);
    let down = true;
    vi.spyOn(api, 'request').mockImplementation(async (method, asked, body) => {
      if (down && asked.startsWith(path)) throw new ApiError('server', { status: 500 });
      return request(method, asked, body);
    });
    await open(api);
    const alert = await screen.findByText(words);
    await settled();
    expect(screen.getByRole('region', { name: other })).toBeTruthy();
    // It may not be all: said, and never "Nothing needs you".
    expect(said().at(-1)).toBe('Part of this page didn’t load, so there may be more.');
    expect(said()).not.toContain('Nothing needs you today.');
    down = false;
    const again = alert.parentElement as HTMLElement;
    fireEvent.click(within(again).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(words)).toBeNull());
    await settled();
    expect(said()).toEqual([
      expect.stringMatching(/^I found \d jobs that fit you\.$/),
      '1 application is waiting on the employer.',
    ]);
  });

  it('keeps an open job in place: read, then in Jobs for you, its button the next step', async () => {
    const { api } = await account();
    await open(api);
    const keep = await screen.findByRole('button', { name: /^Keep this job: .+ at Fabrikam$/ });
    const posted = vi.spyOn(api, 'request');
    keep.focus();
    fireEvent.click(keep);
    await screen.findAllByRole(
      'button',
      { name: /^Get my application ready: / },
      { timeout: 5000 },
    );
    // One search of that one job; no résumé is tailored from here.
    const posts = posted.mock.calls.filter(([method]) => method !== 'GET').map(([, path]) => path);
    expect(posts).toEqual(['/me/crawls']);
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });
});

async function jobsOf(api: FakeApi) {
  return (await api.request<Matches>('GET', '/me/matches')).jobs;
}
