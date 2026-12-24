import { searchCountsSchema } from '@jobdeputy/shared/search-counts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchesPage } from '../src/components/jobs/matches-page.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import type { FirstJobsReply } from '../src/lib/api/first-jobs.ts';
import { ApiContext, ApiError } from '../src/lib/api/index.ts';
import { readOut } from './facts-read.ts';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

type FakeApi = ReturnType<typeof createFakeApi>;
type Answer = (method: string, path: string, body: unknown) => unknown;

/** A person with a job title; `answer` may answer a call itself (undefined: the fake does). */
async function person(answer: Answer = () => undefined, crawlMs = 0): Promise<FakeApi> {
  const api = createFakeApi({ delay: 0, crawlMs });
  await api.request('POST', '/me/roles', { title: 'Backend engineer' });
  const request = api.request.bind(api);
  vi.spyOn(api, 'request').mockImplementation(
    async (method, path, body) =>
      ((await answer(method, path, body)) ?? (await request(method, path, body))) as never,
  );
  return api;
}

const memory = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

function open(api: FakeApi, queries = memory()) {
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <MatchesPage checkEvery={10} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
}

const TITLE = 'Open jobs that fit';
const section = async () => within(await screen.findByRole('region', { name: TITLE }));
/** Each job's line of facts, as read out. */
const facts = (jobs: Awaited<ReturnType<typeof section>>) =>
  jobs.getAllByRole('listitem').map((job) => readOut(job.querySelector('p')));
const ADD = 'Keep this job: Backend engineer at Tailspin Toys';
const URL = 'https://jobs.lever.co/tailspin/0b1c2d3e-0000-4000-8000-000000000002';
const posts = (api: FakeApi) =>
  vi.mocked(api.request).mock.calls.filter(([m, path]) => m === 'POST' && path === '/me/crawls');

describe('Open jobs that fit, on an empty Matches (#548)', () => {
  it('lists each job with its employer, place and day, linked to its own posting', async () => {
    open(await person());
    const jobs = await section();
    expect(jobs.getAllByRole('listitem')).toHaveLength(3);
    const link = jobs.getByRole('link', { name: /^Backend engineer \(opens in a new tab\)$/ });
    expect(link.getAttribute('href')).toBe(URL);
    expect(link.getAttribute('target')).toBe('_blank');
    // #1095: the dots between the facts aren't read out; a pause is.
    expect(facts(jobs)).toContain('Tailspin Toys, United States, Remote, Posted Dec 16, 2026');
  });

  it('says Remote once for a job whose place says it (#1092)', async () => {
    const reply = await (await person()).request<FirstJobsReply>('GET', '/me/first-jobs');
    const jobs = reply.jobs.map((job) => ({ ...job, locations: ['Remote - US'] }));
    open(
      await person((_method, path) => (path === '/me/first-jobs' ? { ...reply, jobs } : undefined)),
    );
    expect(facts(await section())).toContain('Tailspin Toys, Remote - US, Posted Dec 16, 2026');
  });

  it('comes with the counts of the saved search in the test build, when switched on (#1025)', async () => {
    sessionStorage.setItem('jobdeputy.fake-api.counts', 'on');
    const api = createFakeApi({ delay: 0 });
    expect(await api.request('GET', '/me/first-jobs')).toEqual({ jobs: [] });
    await api.request('POST', '/me/roles', { title: 'Backend engineer' });
    const { jobs, counts } = await api.request<FirstJobsReply>('GET', '/me/first-jobs');
    const { matching, addable } = searchCountsSchema.parse(counts);
    expect(addable.total).toBeGreaterThanOrEqual(jobs.length);
    expect(matching.total).toBeGreaterThan(addable.total);
    sessionStorage.clear();
    expect(await api.request('GET', '/me/first-jobs')).toEqual({ jobs });
  });

  it('adds one with a search of that job alone, and gives way to Matches', async () => {
    const api = await person();
    open(api);
    expect(posts(api)).toHaveLength(0);
    const button = (await section()).getByRole('button', { name: ADD });
    button.focus();
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'Senior Backend Engineer' });
    expect(posts(api).map(([, , body]) => body)).toEqual([{ url: URL }]);
    // The button is gone: the keyboard's place is the page's title.
    await waitFor(() => expect(document.activeElement?.id).toBe('matches-title'));
    expect(screen.queryByRole('region', { name: TITLE })).toBeNull();
  });

  it('says it is reading, and takes no second job meanwhile', async () => {
    const api = await person(undefined, 60_000);
    open(api);
    const jobs = await section();
    fireEvent.click(jobs.getByRole('button', { name: ADD }));
    expect(
      await jobs.findByText('Your deputy is reading Backend engineer. It lands here in a moment.'),
    ).toBeTruthy();
    const pressed = jobs.getByRole('button', { name: ADD });
    pressed.focus();
    for (const button of jobs.getAllByRole('button')) {
      // Not `disabled`: the pressed one keeps the keyboard's place.
      expect(button.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(button);
    }
    expect(document.activeElement).toBe(pressed);
    expect(posts(api)).toHaveLength(1);
  });

  it('adds it without a fit score when the free AI runs are used up', async () => {
    const api = await person((method, path, body) => {
      if (method !== 'POST' || path !== '/me/crawls') return undefined;
      if ((body as { aiSource?: string }).aiSource === 'none') return undefined;
      throw new ApiError('too-many', { status: 429, code: 'platform-ai-limit-reached' });
    });
    open(api);
    fireEvent.click((await section()).getByRole('button', { name: ADD }));
    await screen.findByRole('button', { name: 'Senior Backend Engineer' });
    expect(posts(api).map(([, , body]) => body)).toEqual([
      { url: URL },
      { url: URL, aiSource: 'none' },
    ]);
  });

  it('says why when the day’s searches are used, and can be tried again', async () => {
    const api = await person((method, path) => {
      if (method !== 'POST' || path !== '/me/crawls') return undefined;
      throw new ApiError('too-many', { status: 429, code: 'daily-limit-reached' });
    });
    open(api);
    const jobs = await section();
    fireEvent.click(jobs.getByRole('button', { name: ADD }));
    expect(
      await jobs.findByText('You’ve used today’s links. More from midnight UTC.'),
    ).toBeTruthy();
    expect(jobs.getByRole('button', { name: ADD }).getAttribute('aria-disabled')).toBeNull();
  });

  const CLOSED =
    'Backend engineer wasn’t kept: it may have closed, or it doesn’t fit your settings. Its posting says more.';
  const UNREAD = 'Backend engineer couldn’t be read just now. You can still open its posting.';
  const crawl = (over: object) => ({
    crawlId: 'c1',
    url: URL,
    status: 'succeeded',
    aiSource: 'none',
    createdAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    stats: { jobsFound: 1, jobsRelevant: 0 },
    ...over,
  });
  const LONG_AGO = new Date(Date.now() - 60 * 60_000).toISOString();

  it.each([
    ['found it doesn’t fit', {}, CLOSED],
    ['failed', { status: 'failed', error: { code: 'timeout', message: 'Too slow' } }, UNREAD],
    [
      'found the posting gone',
      { status: 'failed', error: { code: 'not_found', message: 'Not found' } },
      CLOSED,
    ],
    ['could not read the page', { extraction: { outcome: 'no_readable_jobs' } }, UNREAD],
    ['stalled', { status: 'queued', createdAt: LONG_AGO, finishedAt: undefined }, UNREAD],
  ])('says so when its search %s', async (_, over, words) => {
    const api = await person((method, path) =>
      method === 'POST' && path === '/me/crawls' ? crawl(over) : undefined,
    );
    open(api);
    const jobs = await section();
    fireEvent.click(jobs.getByRole('button', { name: ADD }));
    expect(await jobs.findByText(words)).toBeTruthy();
  });

  it('never says a job wasn’t added while Matches is still being read', async () => {
    let read = () => {};
    let matchesReads = 0;
    const api = await person(async (method, path) => {
      if (method === 'POST' && path === '/me/crawls') return crawl({});
      if (path !== '/me/matches') return undefined;
      matchesReads += 1;
      if (matchesReads > 1) await new Promise<void>((done) => (read = done));
      return undefined;
    });
    open(api);
    const jobs = await section();
    fireEvent.click(jobs.getByRole('button', { name: ADD }));
    await waitFor(() => expect(matchesReads).toBe(2));
    expect(jobs.queryByText(CLOSED)).toBeNull();
    read();
    expect(await jobs.findByText(CLOSED)).toBeTruthy();
  });

  it('is not for someone who has applied: they may be the same jobs', async () => {
    const api = await person((method, path) =>
      method === 'GET' && path.startsWith('/me/applications?')
        ? { jobs: [{ jobId: 'j1', title: 'Backend engineer', companyKey: 'x', locations: [] }] }
        : undefined,
    );
    open(api);
    await screen.findByText('No jobs yet');
    const asked = (start: string) =>
      vi.mocked(api.request).mock.calls.some(([, path]) => path.startsWith(start));
    await waitFor(() => expect(asked('/me/applications?')).toBe(true));
    await screen.findByRole('list', { name: 'Job titles' });
    expect(asked('/me/first-jobs')).toBe(false);
  });

  it('goes once they apply to the job just added, whatever was read before', async () => {
    let applied: object[] = [];
    const api = await person((method, path) =>
      method === 'GET' && path.startsWith('/me/applications?') ? { jobs: applied } : undefined,
    );
    const queries = memory();
    open(api, queries);
    await section();
    cleanup();
    applied = [{ jobId: 'j1', title: 'Backend engineer', companyKey: 'x', locations: [] }];
    open(api, queries);
    expect(screen.queryByRole('region', { name: TITLE })).toBeNull();
    await waitFor(() =>
      expect(queries.getQueriesData({ queryKey: ['applications'] })[0]?.[1]).toMatchObject({
        pages: [{ jobs: applied }],
      }),
    );
    await screen.findByText('No jobs yet');
    expect(screen.queryByRole('region', { name: TITLE })).toBeNull();
  });

  it('never shows the list of the settings before', async () => {
    let title = 'Before';
    const api = await person((method, path) =>
      method === 'GET' && path === '/me/first-jobs'
        ? { jobs: [{ title, companyName: 'Acme', jobUrl: URL, locations: [] }] }
        : undefined,
    );
    // One app: Matches, then Profile (the settings saved there), then Matches again.
    const queries = memory();
    open(api, queries);
    await screen.findByRole('link', { name: /^Before/ });
    cleanup();
    title = 'After';
    queries.setQueryData(['search-preferences'], (was: object) => ({ ...was, version: 9 }));
    open(api, queries);
    expect(screen.queryByRole('link', { name: /^Before/ })).toBeNull();
    await screen.findByRole('link', { name: /^After/ });
  });

  it.each([
    ['there are none', () => ({ jobs: [] })],
    [
      'they can’t be read',
      () => {
        throw new ApiError('server', { status: 503 });
      },
    ],
  ])('leaves the page as it was when %s', async (_, answer) => {
    const api = await person((method, path) =>
      method === 'GET' && path === '/me/first-jobs' ? answer() : undefined,
    );
    open(api);
    await screen.findByText('No jobs yet');
    await waitFor(() =>
      expect(vi.mocked(api.request).mock.calls.some(([, p]) => p === '/me/first-jobs')).toBe(true),
    );
    expect(screen.queryByRole('region', { name: TITLE })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks for none without a job title', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const request = vi.spyOn(api, 'request');
    open(api);
    await screen.findByText('None yet. Add the job titles your deputy should look for.');
    expect(request.mock.calls.some(([, path]) => path === '/me/first-jobs')).toBe(false);
  });
});
