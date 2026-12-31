import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardPage } from '../src/components/dashboard/dashboard-page.tsx';
import { useKeepJob } from '../src/components/jobs/first-jobs.tsx';
import { MatchesPage } from '../src/components/jobs/matches-page.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import type { FirstJob, FirstJobsReply } from '../src/lib/api/first-jobs.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { JobSummary, Matches } from '../src/lib/api/jobs.ts';
import type { Profile } from '../src/lib/api/profile.ts';
import { PutAsideContext } from '../src/lib/put-aside.ts';

/** #1037: "Not for me" on a job in Jobs for you: put aside, why, undo, the list, bring back. */

beforeEach(() => window.history.replaceState(null, '', '/matches'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type FakeApi = ReturnType<typeof createFakeApi>;
type Answer = (method: string, path: string, body: unknown) => unknown;

const SENIOR = 'Senior Backend Engineer';
const STAFF = 'Staff Software Engineer, Payments';
const PLATFORM = 'Platform Engineer, Developer Experience';

/** What the app gives its pages. */
function Provided({
  api,
  on = true,
  children,
}: {
  api: FakeApi;
  on?: boolean;
  children: ReactNode;
}) {
  const [queries] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <PutAsideContext.Provider value={on}>{children}</PutAsideContext.Provider>
      </ApiContext.Provider>
    </QueryClientProvider>
  );
}

/** Jobs for you with Acme's three jobs; `answer` may answer a call itself (undefined: the fake). */
async function open({
  on = true,
  crawled = true,
  answer = () => undefined,
}: {
  on?: boolean;
  crawled?: boolean;
  answer?: Answer;
} = {}) {
  const api: FakeApi = createFakeApi({ delay: 0, crawlMs: 0 });
  await api.request('POST', '/me/roles', { title: 'Backend engineer' });
  if (crawled) {
    await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
  }
  const request = api.request.bind(api);
  vi.spyOn(api, 'request').mockImplementation(
    async (method, path, body) =>
      ((await answer(method, path, body)) ?? (await request(method, path, body))) as never,
  );
  const show = (page = <MatchesPage checkEvery={10} />) =>
    render(
      <Provided api={api} on={on}>
        {page}
      </Provided>,
    );
  show();
  if (crawled) await screen.findByRole('button', { name: SENIOR });
  return { api, request, show };
}

const notForMe = (title: string) => `Not for me: ${title} at Acme`;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const titles = () =>
  [...document.querySelectorAll('[data-job-id]')].map((button) => button.textContent);
const DONE = `Put aside: ${SENIOR} at Acme.`;
/** What the page asked to be saved about jobs. */
const saves = (api: FakeApi) =>
  vi
    .mocked(api.request)
    .mock.calls.filter(([method, path]) => method === 'PUT' && String(path).endsWith('/follow-up'))
    .map(([, , body]) => body);
const listed = async (api: FakeApi) =>
  (await api.request<Matches>('GET', '/me/matches')).jobs.map((job) => job.title);
const aside = async (api: FakeApi) =>
  (await api.request<{ jobs: JobSummary[] }>('GET', '/me/jobs?view=put_aside&limit=50')).jobs;

describe('Not for me, on a job’s row (#1037)', () => {
  it('puts it aside at one press: a line in its place, with the focus, Undo and the reasons', async () => {
    const { api } = await open();
    const before = titles();
    press(notForMe(SENIOR));
    const line = await screen.findByText(DONE);
    await waitFor(() => expect(document.activeElement).toBe(line));
    expect(titles()).toEqual(before.filter((title) => title !== SENIOR));
    // In the job's own place among the rows (the header row first).
    const at = screen.getAllByRole('row').indexOf(line.closest('tr') as HTMLElement);
    expect(at - 1).toBe(before.indexOf(SENIOR));
    const why = within(screen.getByRole('group', { name: 'Want to say why?' }));
    expect(why.getAllByRole('button').map((each) => each.textContent)).toEqual([
      'Wrong level',
      'Wrong place',
      'Pay too low',
      'Wrong kind of work',
      'Not this company',
      'Something else',
    ]);
    expect(saves(api)).toEqual([{ putAside: {} }]);
    expect(await listed(api)).not.toContain(SENIOR);
    // Read again, the list keeps the line, and never lists the job.
    await waitFor(() => expect(titles()).not.toContain(SENIOR));
    expect(screen.getByText(DONE)).toBeTruthy();
  });

  it('saves a reason at one press, another in its place, none at a second press; asks nothing', async () => {
    const { api } = await open();
    press(notForMe(SENIOR));
    await screen.findByText(DONE);
    const buttons = screen.getAllByRole('button').length;
    const pressed = (name: string) =>
      screen.getByRole('button', { name }).getAttribute('aria-pressed');
    press('Pay too low');
    expect(pressed('Pay too low')).toBe('true');
    await waitFor(async () => expect((await aside(api))[0]?.putAside?.reason).toBe('pay'));
    expect(screen.getAllByRole('button')).toHaveLength(buttons);
    expect(screen.queryByRole('dialog')).toBeNull();
    // Two quick presses: the last one is the one kept.
    press('Wrong place');
    press('Not this company');
    await waitFor(async () => expect((await aside(api))[0]?.putAside?.reason).toBe('company'));
    expect([pressed('Pay too low'), pressed('Wrong place'), pressed('Not this company')]).toEqual([
      'false',
      'false',
      'true',
    ]);
    press('Not this company');
    await waitFor(async () => expect((await aside(api))[0]?.putAside).not.toHaveProperty('reason'));
    // The company's other jobs stay: the reason does nothing more.
    expect(titles()).toHaveLength(2);
  });

  it('Undo brings it back to its place, says so, and gives its row the focus', async () => {
    const { api } = await open();
    const before = titles();
    press(notForMe(SENIOR));
    await screen.findByText(DONE);
    press('Wrong level');
    press('Undo');
    await waitFor(() => expect(titles()).toEqual(before));
    expect(screen.queryByText(DONE)).toBeNull();
    expect(screen.getByText(`${SENIOR} at Acme is back in Jobs for you.`)).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: SENIOR })),
    );
    // Undone after the reason's save, never before it (that would put it aside again).
    expect(saves(api)).toEqual([
      { putAside: {} },
      { putAside: { reason: 'level' } },
      { putAside: null },
    ]);
    expect(await aside(api)).toEqual([]);
  });

  it('one line at a time: the next job put aside takes it, both stay put aside', async () => {
    const { api } = await open();
    press(notForMe(SENIOR));
    await screen.findByText(DONE);
    press(notForMe(STAFF));
    await screen.findByText(`Put aside: ${STAFF} at Acme.`);
    expect(screen.queryByText(DONE)).toBeNull();
    expect(titles()).toEqual([PLATFORM]);
    expect(await aside(api)).toHaveLength(2);
  });

  it('a press that didn’t save says so under the job, which stays; a reason and Undo too', async () => {
    let failing = true;
    const { api } = await open({
      answer: (method, path) => {
        if (failing && method === 'PUT' && path.endsWith('/follow-up')) {
          throw new ApiError('server', { status: 500 });
        }
      },
    });
    press(notForMe(SENIOR));
    const said = await screen.findByText('That didn’t save. Try again.');
    expect(said.getAttribute('role')).toBe('alert');
    expect(said.closest('tr')?.textContent).toContain(SENIOR);
    expect(titles()).toContain(SENIOR);
    failing = false;
    press(notForMe(SENIOR));
    await screen.findByText(DONE);
    failing = true;
    press('Pay too low');
    expect(await screen.findByText('That reason didn’t save. Try again.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pay too low' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
    press('Undo');
    expect(await screen.findByText('Couldn’t undo that. Try again.')).toBeTruthy();
    expect(screen.getByText(DONE)).toBeTruthy();
    failing = false;
    expect(await aside(api)).toHaveLength(1);
  });

  it('a job applied to in another tab can’t be put aside: it leaves the list, which says why', async () => {
    const { api, request } = await open();
    const { jobs } = await request<Matches>('GET', '/me/matches');
    const { jobId } = jobs.find((job) => job.title === SENIOR) as JobSummary;
    await request('PUT', `/me/jobs/${jobId}/stage`, { stage: 'applied', from: 'new' });
    press(notForMe(SENIOR));
    expect(
      await screen.findByText(
        `${SENIOR} at Acme is no longer in Jobs for you: it was put aside or marked as applied elsewhere, or its posting closed.`,
      ),
    ).toBeTruthy();
    expect(titles()).not.toContain(SENIOR);
    expect(await aside(api)).toEqual([]);
  });
});

describe('Not for me, in a job’s pane (#1037)', () => {
  it('closes the pane, and the line in the job’s place takes the focus', async () => {
    await open();
    press(SENIOR);
    const pane = within(screen.getByRole('region', { name: SENIOR }));
    // Quiet, after the one next step.
    const button = pane.getByRole('button', { name: notForMe(SENIOR) });
    const next = await pane.findByRole('button', { name: 'Get my application ready' });
    expect(next.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname).toBe('/matches');
    const line = await screen.findByText(DONE);
    await waitFor(() => expect(document.activeElement).toBe(line));
    expect(titles()).not.toContain(SENIOR);
  });
});

describe('Jobs you put aside (#1037)', () => {
  const toView = async () => {
    press('Jobs you put aside');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Jobs you put aside' }),
      ),
    );
  };

  it('lists them with why, the last first, in the list’s own place, and back', async () => {
    await open();
    press(notForMe(SENIOR));
    await screen.findByText(DONE);
    press('Pay too low');
    press(notForMe(STAFF));
    await screen.findByText(`Put aside: ${STAFF} at Acme.`);
    await toView();
    const list = within(await screen.findByRole('list', { name: 'Jobs you put aside' }));
    const items = list.getAllByRole('listitem').map((item) => item.textContent);
    expect(items).toHaveLength(2);
    expect(items.find((item) => item?.includes(SENIOR))).toMatch(
      /Acme.*Put aside [^.]+\. You said: pay too low\./,
    );
    expect(screen.queryByRole('table')).toBeNull();
    press('Back to your jobs');
    expect(await screen.findByRole('table', { name: 'Jobs for you' })).toBeTruthy();
    expect(titles()).toEqual([PLATFORM]);
  });

  it('brings one back: said in its place with the focus, and it is in Jobs for you', async () => {
    const { api } = await open();
    press(notForMe(SENIOR));
    await screen.findByText(DONE);
    await toView();
    const button = await screen.findByRole('button', { name: `Bring back: ${SENIOR} at Acme` });
    fireEvent.click(button);
    const said = await screen.findByText(`${SENIOR} at Acme is back in Jobs for you.`);
    await waitFor(() => expect(document.activeElement).toBe(said));
    expect(await aside(api)).toEqual([]);
    press('Back to your jobs');
    await waitFor(() => expect(titles()).toContain(SENIOR));
  });

  it('says so when a filter or the company’s other jobs leave it out all the same', async () => {
    let full = false;
    await open({
      answer: (method, path) =>
        full && method === 'GET' && path === '/me/matches'
          ? { jobs: [], truncated: false }
          : undefined,
    });
    press(notForMe(SENIOR));
    await screen.findByText(DONE);
    await toView();
    full = true;
    fireEvent.click(await screen.findByRole('button', { name: /^Bring back/ }));
    expect(
      await screen.findByText(/no longer put aside, but it isn’t in Jobs for you right now/),
    ).toBeTruthy();
  });

  it('one whose posting closed can’t be brought back, and says it closed', async () => {
    await open({
      answer: (_method, path) =>
        path.startsWith('/me/jobs?view=put_aside')
          ? {
              jobs: [
                {
                  jobId: 'c'.repeat(32),
                  title: 'Closed Job',
                  companyKey: 'greenhouse:acme',
                  locations: [],
                  firstSeenAt: '2026-12-01T00:00:00.000Z',
                  putAside: { at: '2026-12-20T12:00:00.000Z' },
                  closedAt: '2026-12-22T12:00:00.000Z',
                },
              ],
            }
          : undefined,
    });
    await toView();
    expect(await screen.findByText('Its posting has closed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Bring back/ })).toBeNull();
  });

  it('says when there are none, and when they didn’t load', async () => {
    let failing = false;
    await open({
      answer: (_method, path) => {
        if (failing && path.startsWith('/me/jobs?')) throw new ApiError('server', { status: 500 });
      },
    });
    await toView();
    expect(await screen.findByText('Nothing put aside')).toBeTruthy();
    press('Back to your jobs');
    failing = true;
    await toView();
    expect(await screen.findByText('The jobs you put aside didn’t load.')).toBeTruthy();
    failing = false;
    press('Try again');
    expect(await screen.findByText('Nothing put aside')).toBeTruthy();
  });

  it('every page of a long list is read', async () => {
    const { api } = await open();
    for (const title of [SENIOR, STAFF, PLATFORM]) {
      press(notForMe(title));
      await screen.findByText(`Put aside: ${title} at Acme.`);
    }
    const request = vi.mocked(api.request).getMockImplementation() as FakeApi['request'];
    vi.mocked(api.request).mockImplementation(((method, path, body) =>
      request(
        method,
        path.replace('limit=50', 'limit=1') as typeof path,
        body,
      )) as FakeApi['request']);
    // With no job left, the way to them still shows.
    await toView();
    expect(await screen.findAllByRole('button', { name: /^Bring back/ })).toHaveLength(3);
  });
});

describe('a job put aside is never offered again (#1037)', () => {
  const OPEN_JOB = 'https://jobs.lever.co/tailspin/0b1c2d3e-0000-4000-8000-000000000002';
  const held = {
    jobId: 'd'.repeat(32),
    title: 'Backend engineer',
    companyName: 'Tailspin Toys',
    companyKey: 'lever:tailspin',
    jobUrl: OPEN_JOB,
    locations: [{ text: 'United States' }],
    firstSeenAt: '2026-12-01T00:00:00.000Z',
    putAside: { at: '2026-12-20T12:00:00.000Z' },
  };

  it('not among the open jobs of an empty Jobs for you', async () => {
    const { request } = await open({
      crawled: false,
      answer: (_method, path) =>
        path.startsWith('/me/jobs?view=put_aside') ? { jobs: [held] } : undefined,
    });
    const { jobs } = await request<FirstJobsReply>('GET', '/me/first-jobs');
    const region = within(await screen.findByRole('region', { name: 'Open jobs that fit' }));
    expect(jobs.map((job) => job.jobUrl)).toContain(OPEN_JOB);
    expect(region.getAllByRole('listitem')).toHaveLength(jobs.length - 1);
    expect(region.queryByText(/Tailspin Toys/)).toBeNull();
  });

  it('not on the Dashboard either, nor before it is known which jobs those are', async () => {
    let failing = true;
    const { api, show } = await open({
      crawled: false,
      answer: (_method, path) => {
        if (!path.startsWith('/me/jobs?view=put_aside')) return undefined;
        if (failing) throw new ApiError('server', { status: 500 });
        return { jobs: [held] };
      },
    });
    cleanup();
    show(<DashboardPage profile={{ version: 1 } as Profile} checkEvery={10} />);
    const button = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText('Tailspin Toys')).toBeNull();
    failing = false;
    fireEvent.click(button);
    await screen.findByText(/Fabrikam/);
    expect(screen.queryByText(/Tailspin Toys/)).toBeNull();
    expect(saves(api)).toEqual([]);
  });

  it('Keep this job, in Find jobs, brings it back and starts no search', async () => {
    const { api } = await open({
      crawled: false,
      answer: (method, path, body) => {
        if (path.startsWith('/me/jobs?view=put_aside')) return { jobs: [held] };
        if (method === 'PUT' && path === `/me/jobs/${held.jobId}/follow-up`) return { body };
      },
    });
    cleanup();
    const job: FirstJob = {
      title: held.title,
      companyName: held.companyName,
      jobUrl: OPEN_JOB,
      locations: [],
    };
    const { result } = renderHook(() => useKeepJob(null, true), {
      wrapper: ({ children }) => <Provided api={api}>{children}</Provided>,
    });
    await act(() => result.current.keep(job));
    expect(saves(api)).toEqual([{ putAside: null }]);
    const searches = () =>
      vi
        .mocked(api.request)
        .mock.calls.filter(([method, path]) => method === 'POST' && path === '/me/crawls');
    expect(searches()).toEqual([]);
    // Any other job: a search, as ever.
    await act(() => result.current.keep({ ...job, jobUrl: `${OPEN_JOB}9` }));
    expect(searches()).toHaveLength(1);
  });
});

describe('switched off (#1037)', () => {
  it('shows no Not for me and no put-aside list, and asks for none', async () => {
    const { api } = await open({ on: false });
    expect(screen.queryByText('Not for me')).toBeNull();
    expect(screen.queryByText('Jobs you put aside')).toBeNull();
    press(SENIOR);
    const pane = within(screen.getByRole('region', { name: SENIOR }));
    expect(pane.queryByText('Not for me')).toBeNull();
    expect(
      vi.mocked(api.request).mock.calls.filter(([, path]) => String(path).includes('put_aside')),
    ).toEqual([]);
  });
});
