import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import type { Matches } from '../src/lib/api/jobs.ts';
import { tailoringsKey } from '../src/lib/api/tailorings.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { COMPLETE_PROFILE, completeAnswers } from './complete-profile.ts';
import { readOut } from './facts-read.ts';
import { renderApp, TODAY_TITLE } from './render-app.tsx';

/**
 * #855, #1219: the dashboard: the To-do (Today and Upcoming), what's new, new jobs that fit, each
 * item's one button, and each part on its own.
 */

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
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

/** A set-up account; each of `companies` read `days` ago, its work done. */
async function account(
  companies: string[] = [],
  { days = 0, role = true, complete = true, title = 'Backend engineer' } = {},
) {
  const clock = { now: Date.now() - days * DAY };
  const api = createFakeApi({
    delay: 0,
    checkMs: 0,
    crawlMs: 0,
    now: () => clock.now,
    user: async () => 'alex@example.com',
  });
  // #1241: a complete profile, unless the test is about the profile's own To-do items.
  await api.request(
    'PUT',
    '/me/profile',
    complete
      ? { version: 0, ...COMPLETE_PROFILE }
      : { version: 0, firstName: 'Alex', lastName: 'Morgan' },
  );
  if (complete) await completeAnswers(api);
  if (role) await api.request('POST', '/me/roles', { title });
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
/** A section's buttons, by their full names (the To-do's: its rows', not its tabs'). */
const buttons = (section: string) => {
  const region = screen.queryByRole('region', { name: section });
  const within_ = region?.querySelector<HTMLElement>('[role="tabpanel"]') ?? region;
  return within_
    ? within(within_)
        .queryAllByRole('button')
        .map((each) => each.getAttribute('aria-label') ?? each.textContent)
    : null;
};
/** The To-do's rows now, then what waits (its Upcoming tab), as they were in two lists. */
const todo = () => {
  const rows = buttons('To-do');
  return rows && rows.length > 0 ? rows : null;
};
const upcoming = () => {
  fireEvent.click(screen.getByRole('tab', { name: /^Upcoming/ }));
  const rows = todo();
  fireEvent.click(screen.getByRole('tab', { name: /^Today/ }));
  return rows;
};
/** What's new, as it says it. */
const news = () =>
  [
    ...(screen.queryByRole('region', { name: 'What’s new' })?.querySelectorAll('li button, li p') ??
      []),
  ].map((each) => each.textContent);
/** The page's filled buttons (one at most). */
const filled = () =>
  [...document.querySelectorAll('main .bg-primary')].map((each) => each.textContent);

describe('Today', () => {
  it('right after the set-up: open jobs that fit, one clear next step, nothing empty', async () => {
    const { api } = await account();
    const { container } = await open(api);
    await settled();
    // Nothing sent yet: no week to compare, and no numbers.
    expect(said()).toEqual([]);
    expect(screen.queryByRole('link', { name: /: see them$/ })).toBeNull();
    expect(news()).toEqual(['3 new jobs fit your profile']);
    expect(buttons('New jobs that fit')).toHaveLength(3);
    expect(buttons('New jobs that fit')?.[0]).toMatch(/^Keep this job: .+ at Fabrikam$/);
    expect(filled()).toEqual(['Keep this job']);
    expect(todo()).toBeNull();
    expect(upcoming()).toBeNull();
    expect(container.querySelector('table')).toBeNull();
  });

  it('says Remote once for a job whose place says it (#1092)', async () => {
    const { api } = await account(['acme']);
    await open(api);
    await settled();
    const region = screen.getByRole('region', { name: 'New jobs that fit' });
    // #1095: the dots between the facts aren't read out; a pause is.
    expect([...region.querySelectorAll('li p')].map(readOut)).toContain(
      'Acme, Remote, United States, Posted Nov 12, 2026',
    );
  });

  it('says so when nothing needs the person, with one way on', async () => {
    // A title no job is found for, and a complete profile: nothing is waiting.
    const { api } = await account([], { title: 'Lighthouse keeper' });
    await open(api);
    await settled();
    expect(said()).toEqual(['Nothing needs you today.']);
    expect(todo()).toBeNull();
    expect(screen.queryByRole('region', { name: 'New jobs that fit' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Recent activity' })).toBeNull();
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Find jobs' }));
    await screen.findByRole('heading', { level: 1, name: 'Find your next job.' });
  });

  it('asks each source once: 8 reads, one of them what waits for a review (#889)', async () => {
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
      // #1241: what the profile still misses (its To-do items) needs the application answers.
      '/me/applicant',
      '/me/applications?limit=50',
      '/me/crawls?limit=1',
      '/me/first-jobs',
      '/me/matches',
      '/me/preferences/search',
      '/me/profile',
      '/me/roles',
      '/me/tailorings?waiting=review',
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
    expect(news()).toEqual([
      '5 new jobs fit your profile',
      'Your résumé for Globex is ready to review',
    ]);
    expect(todo()).toEqual([
      `Follow up today: ${BACKEND} at Acme`,
      `Review your résumé: ${BACKEND} at Globex`,
    ]);
    expect(upcoming()).toEqual([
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

  it('a draft saved while the app was closed shows on the first load, and is counted', async () => {
    const { api, id } = await account(['drafted', 'acme'], { days: 1 });
    const spy = vi.spyOn(api, 'request');
    await open(api);
    await settled();
    expect(todo()).toEqual([`Review the draft: ${BACKEND} at Drafted`]);
    expect([...document.querySelectorAll('main li p')].map(readOut)).toContain(
      'Drafted, Claude drafted your résumé',
    );
    expect(screen.getByRole('tab', { name: /^Today/ }).textContent).toBe('Today 1');
    // No company was opened for it, and no run was started.
    expect(spy.mock.calls.some(([, path]) => path.includes('companyKey='))).toBe(false);
    expect(spy.mock.calls.every(([method]) => method === 'GET')).toBe(true);
    fireEvent.click(
      screen.getByRole('button', { name: `Review the draft: ${BACKEND} at Drafted` }),
    );
    expect(await screen.findByRole('dialog', { name: BACKEND })).toBeTruthy();
    expect(window.location.pathname).toBe(`/matches/${id(BACKEND, 'drafted')}`);
  });

  it('two drafts are counted as two; a failed one isn’t', async () => {
    const { api } = await account(['drafted', 'skills-drafted', 'draft-fails'], { days: 1 });
    await open(api);
    await settled();
    expect(news().filter((each) => each?.startsWith('Your résumé for'))).toHaveLength(2);
    expect(todo()).toHaveLength(2);
  });

  it('a list cut at its most says how many there are', async () => {
    const { api } = await account(['drafted'], { days: 1 });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request(method, path, body);
      return (path.includes('waiting=') ? { ...(answer as object), total: 21 } : answer) as never;
    });
    await open(api);
    await settled();
    expect(screen.getByText('Showing 1 of 21 résumés to review.')).toBeTruthy();
    expect(todo()).toHaveLength(1);
  });

  it('a résumé approved before is one to apply with, not to review', async () => {
    const { api, clock, id } = await account(['acme'], { days: 1 });
    const companyKey = (await jobsOf(api)).find((job) => job.jobId === id(BACKEND))?.companyKey;
    const { tailoring } = await api.request<{ tailoring: { documentId: string } }>(
      'POST',
      '/me/tailorings',
      { companyKey },
    );
    clock.now = Date.now();
    await api.request('PUT', `/me/tailorings/${tailoring.documentId}/approval`, { approved: true });
    await open(api);
    await settled();
    expect(news()).not.toContain('Your résumé for Acme is ready to review');
    expect(todo()?.[0]).toBe(`Apply: ${BACKEND} at Acme`);
  });

  it('a run it follows ends: what waits for a review is read again', async () => {
    const { api, clock, id } = await account(['acme'], { days: 1 });
    const companyKey = (await jobsOf(api)).find((job) => job.jobId === id(BACKEND))?.companyKey;
    await api.request('POST', '/me/tailorings', { companyKey });
    clock.now = Date.now();
    window.history.replaceState(null, '', '/applications');
    const { queries } = await renderApp(
      createFakeAuth({ delay: 0, signedInAs: 'alex@example.com' }),
      {},
      api,
    );
    // Last seen at work, in the pane; it has ended since.
    queries.setQueryData(tailoringsKey(companyKey ?? ''), {
      tailorings: [
        { documentId: 'r', companyKey, jobIds: [], status: 'processing', createdAt: '' },
      ],
    });
    const spy = vi.spyOn(api, 'request');
    const menu = screen.getByRole('navigation', { name: 'Primary' });
    fireEvent.click(within(menu).getByRole('link', { name: 'Dashboard' }));
    await screen.findByRole('button', { name: `Review your résumé: ${BACKEND} at Acme` });
    const reads = () => spy.mock.calls.filter(([, path]) => path.includes('waiting=')).length;
    await waitFor(() => expect(reads()).toBe(2));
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
    expect(todo()).toEqual([`Follow up today: ${BACKEND} at Acme`]);
    expect(screen.getByRole('tab', { name: /^Upcoming/ }).textContent).toBe('Upcoming 2');
  });

  it('shows at most five of a list, says how many there are, and leads to them all', async () => {
    const { api } = await account(['acme', 'globex', 'initech']);
    await open(api);
    await settled();
    expect(news()).toEqual(['9 new jobs fit your profile']);
    expect(buttons('New jobs that fit')).toHaveLength(5);
    expect(screen.getByText('Showing 5 of 9 jobs.')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'See all in Jobs for you' }));
    await screen.findByRole('heading', { level: 1, name: 'The best jobs at each company.' });
  });

  it.each([
    ['/me/applications', 'Your applications didn’t load.', 'New jobs that fit'],
    ['/me/matches', 'Your jobs didn’t load.', 'Recent activity'],
    ['/me/first-jobs', 'Open jobs that fit didn’t load.', 'Recent activity'],
    [
      '/me/tailorings?waiting=review',
      'What is ready for you to review didn’t load.',
      'New jobs that fit',
    ],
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
    // Said on the To-do's first tab (not only Upcoming), and never as if nothing needed the person.
    if (path === '/me/applications')
      expect(
        screen.queryByText('Nothing needs you right now. Your deputy adds anything that does.'),
      ).toBeNull();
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
    // All of it now: one line on the week, and nothing said to be missing.
    expect(said()).toHaveLength(1);
    expect(said()).not.toContain('Part of this page didn’t load, so there may be more.');
  });

  it('ends with how many open jobs the search finds, when the API says (#1025)', async () => {
    sessionStorage.setItem('jobdeputy.fake-api.counts', 'on');
    const { api } = await account();
    await open(api);
    const card = await screen.findByRole('region', { name: 'What’s out there' });
    expect(screen.getAllByRole('region').at(-1)).toBe(card);
    // What's new counts the few listed, and the filled button stays the first job's.
    expect(news()).toEqual(['3 new jobs fit your profile']);
    expect(filled()).toEqual(['Keep this job']);
    fireEvent.click(within(card).getByRole('link', { name: 'Find jobs' }));
    await screen.findByRole('heading', { level: 1, name: 'Find your next job.' });
  });

  it('counts them for a full list too, in one read the page never waits for (#1025)', async () => {
    sessionStorage.setItem('jobdeputy.fake-api.counts', 'on');
    const { api } = await account(['acme', 'globex', 'initech']);
    const request = api.request.bind(api);
    let answer = () => {};
    const held = new Promise<void>((done) => (answer = done));
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (path === '/me/first-jobs') await held;
      return request(method, path, body);
    });
    await open(api);
    await settled();
    expect(news()).toEqual(['9 new jobs fit your profile']);
    expect(screen.queryByRole('region', { name: 'What’s out there' })).toBeNull();
    answer();
    await screen.findByRole('region', { name: 'What’s out there' });
    expect(buttons('New jobs that fit')).toHaveLength(5);
    expect(spy.mock.calls.filter(([, path]) => path === '/me/first-jobs')).toHaveLength(1);
  });

  it('a full list says nothing when that read fails: only the counts are missing (#1025)', async () => {
    const { api } = await account(['acme', 'globex', 'initech']);
    const request = api.request.bind(api);
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (path === '/me/first-jobs') throw new ApiError('server', { status: 503 });
      return request(method, path, body);
    });
    await open(api);
    await settled();
    await waitFor(() =>
      expect(spy.mock.calls.some(([, path]) => path === '/me/first-jobs')).toBe(true),
    );
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(news()).toEqual(['9 new jobs fit your profile']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('region', { name: 'What’s out there' })).toBeNull();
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

  it.each([
    [
      'turned away',
      () => {
        throw new ApiError('too-many', { status: 429, code: 'daily-limit-reached' });
      },
      'You’ve used today’s links. More from midnight UTC.',
    ],
    [
      'not brought by its search',
      () => ({
        crawlId: 'c1',
        url: 'https://boards.greenhouse.io/fabrikam/jobs/4100001',
        status: 'succeeded',
        aiSource: 'none',
        createdAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        stats: { jobsFound: 1, jobsRelevant: 0 },
      }),
      /^Backend engineer, Platform wasn’t kept: /,
    ],
  ])('an open job %s: said in its own row (#875)', async (_, answer, words) => {
    const { api } = await account();
    await open(api);
    const keep = await screen.findByRole('button', { name: /^Keep this job: .+ at Fabrikam$/ });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      method === 'POST' && path === '/me/crawls'
        ? (answer() as never)
        : request(method, path, body),
    );
    fireEvent.click(keep);
    const said = await within(keep.closest('li') as HTMLElement).findByText(words);
    expect(said.getAttribute('role')).toBe('alert');
  });
});

async function jobsOf(api: FakeApi) {
  return (await api.request<Matches>('GET', '/me/matches')).jobs;
}

/** #1241: what the profile still misses is on the To-do, and opens the form that fills it in. */
describe('Today: the profile’s To-do items', () => {
  it('lists the required details first, then two that help, and says how many more', async () => {
    const { api } = await account([], { complete: false, title: 'Lighthouse keeper' });
    await open(api);
    await settled();
    const rows = within(screen.getByRole('tabpanel')).getAllByRole('heading', { level: 3 });
    expect(rows.map((each) => each.textContent)).toEqual([
      'Add a phone number',
      'Add your city',
      'Add where you can work',
      'Add expected pay',
      'Add the levels you want',
      'Add remote, hybrid or on-site',
    ]);
    expect(screen.getAllByText(/Needed to apply/)).toHaveLength(4);
    expect(screen.getAllByText(/Finds better jobs/)).toHaveLength(2);
    expect(screen.getByText('7 more details you can add.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open your Profile' }).getAttribute('href')).toBe(
      '/profile',
    );
    // The welcome line says the profile needs them, not that nothing does.
    expect(said()).toEqual(['Your profile needs 6 details before your deputy can do its best.']);
    // The first is the To-do's filled button.
    expect(filled()).toContain('Add it');
  });

  it('opens the detail’s own form on the Profile page', async () => {
    const { api } = await account([], { complete: false, title: 'Lighthouse keeper' });
    await open(api);
    await settled();
    const phone = screen.getByRole('heading', { level: 3, name: 'Add a phone number' });
    const row = phone.closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: /^Add it/ }));
    await screen.findByRole('heading', { level: 1, name: 'What your deputy knows about you.' });
    expect(window.location.pathname + window.location.hash).toBe('/profile#about-contact');
    expect(await screen.findByLabelText('Phone number')).toBeTruthy();
  });

  it('has none when the profile is complete', async () => {
    const { api } = await account([]);
    await open(api);
    await settled();
    expect(screen.queryByText(/Needed to apply|Finds better jobs/)).toBeNull();
    expect(screen.queryByText(/Your profile needs/)).toBeNull();
  });
});
