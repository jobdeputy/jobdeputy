import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchesPage } from '../src/components/jobs/matches-page.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext, ApiError } from '../src/lib/api/index.ts';

afterEach(() => {
  cleanup();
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

function open(api: FakeApi) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
const ADD = 'Add to Matches: Backend engineer at Tailspin Toys';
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
    expect(
      jobs.getByText('Tailspin Toys · United States · Remote · Posted Dec 16, 2026'),
    ).toBeTruthy();
  });

  it('adds one with a search of that job alone, and gives way to Matches', async () => {
    const api = await person();
    open(api);
    expect(posts(api)).toHaveLength(0);
    fireEvent.click((await section()).getByRole('button', { name: ADD }));
    await screen.findByRole('button', { name: 'Senior Backend Engineer' });
    expect(posts(api).map(([, , body]) => body)).toEqual([{ url: URL }]);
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
    for (const button of jobs.getAllByRole('button')) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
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
    expect((jobs.getByRole('button', { name: ADD }) as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([
    [
      'succeeded',
      'Backend engineer wasn’t added: it may have closed, or it doesn’t fit your settings. You can still open its posting.',
    ],
    ['failed', 'Backend engineer couldn’t be read just now. You can still open its posting.'],
  ])('says so when its search %s without a match', async (status, words) => {
    const crawl = {
      crawlId: 'c1',
      url: URL,
      status,
      aiSource: 'none',
      createdAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      ...(status === 'succeeded' ? { stats: { jobsFound: 1, jobsRelevant: 0 } } : {}),
    };
    const api = await person((method, path) =>
      method === 'POST' && path === '/me/crawls' ? crawl : undefined,
    );
    open(api);
    const jobs = await section();
    fireEvent.click(jobs.getByRole('button', { name: ADD }));
    expect(await jobs.findByText(words)).toBeTruthy();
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
    await screen.findByText('No matches yet');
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
