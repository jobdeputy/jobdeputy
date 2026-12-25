import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { momentHere } from '../src/components/jobs/cooldown.ts';
import { MatchesList } from '../src/components/jobs/matches-list.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { companyName, fitOf, matchesKey } from '../src/lib/api/jobs.ts';
import { readOut } from './facts-read.ts';

/**
 * A link pressed here never navigates: happy-dom would open the employer's real page (a request
 * to the internet). The app's own handlers still run (React listens after this capture).
 */
function stayHere(event: MouseEvent) {
  if ((event.target as Element | null)?.closest?.('a')) event.preventDefault();
}

beforeEach(() => {
  // #121: an open job is in the address; each test starts on Matches with none open.
  window.history.replaceState(null, '', '/matches');
  document.addEventListener('click', stayHere, true);
  document.addEventListener('auxclick', stayHere, true);
});

/** Applying, by its words before and after there is a tailored résumé (#854). */
const APPLY = /^Apply (on the employer’s site|without tailoring)/;

afterEach(() => {
  document.removeEventListener('click', stayHere, true);
  document.removeEventListener('auxclick', stayHere, true);
  cleanup();
  vi.unstubAllGlobals();
});

type FakeApi = ReturnType<typeof createFakeApi>;

/** Matches after one finished crawl of `url` (Acme's board: its three jobs). */
async function renderList(
  api: FakeApi = createFakeApi({ delay: 0, crawlMs: 0 }),
  url = 'https://boards.greenhouse.io/acme',
) {
  await api.request('POST', '/me/crawls', { url });
  renderMatches(api);
  await screen.findByRole('button', { name: 'Staff Software Engineer, Payments' });
  return api;
}

/** The query client of the last render: a test can read Matches again through it. */
let lastQueries: QueryClient | undefined;

/** Matches as `api` has it, at the address the test set. */
function renderMatches(api: FakeApi) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lastQueries = queries;
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <MatchesList version="v1" />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
}

const openJob = (title: string) => fireEvent.click(screen.getByRole('button', { name: title }));
/** Closes the open job's sheet (#121: its address goes Back to Matches'), once it's gone. */
async function closeJob() {
  fireEvent.click(preview().getByRole('button', { name: /Close/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}
const preview = () => within(screen.getByRole('region', { name: 'Senior Backend Engineer' }));
/** What the open pane's alerts say: each part has its region, empty until it says something. */
const alertsSaid = () =>
  preview()
    .getAllByRole('alert')
    .filter((alert) => alert.textContent);
/** The one alert saying something. */
function applyAlert() {
  const alerts = alertsSaid();
  expect(alerts).toHaveLength(1);
  return alerts[0] as HTMLElement;
}

describe('a job’s pane (#49 PR D, in Matches since #52 PR C)', () => {
  it('opens in a sheet at its own address: the job, its fit and score, why, and the posting', async () => {
    await renderList();
    const row = screen.getByRole('button', { name: 'Senior Backend Engineer' });
    openJob('Senior Backend Engineer');
    // #121: over the table, named by the job, at the job's own address.
    expect(screen.getByRole('dialog', { name: 'Senior Backend Engineer' })).toBeTruthy();
    expect(window.location.pathname).toMatch(/^\/matches\/[^/]+$/);
    const pane = preview();
    // Its title takes the focus, so the change is read out.
    expect(document.activeElement).toBe(
      pane.getByRole('heading', { level: 2, name: 'Senior Backend Engineer' }),
    );
    expect(readOut(document.querySelector('#job-preview header p'))).toBe(
      'Acme, New York, NY, Posted Nov 20, 2026',
    );
    // #1020: the facts held, on their own line.
    expect(pane.getByText('Hybrid')).toBeTruthy();
    expect(pane.getByRole('heading', { level: 3, name: 'Fit: strong' })).toBeTruthy();
    expect(pane.getByText('How well this job fits what you are looking for.')).toBeTruthy();
    // #121: how to apply comes first, in the header, before its fit and the résumé.
    const apply = pane.getByRole('link', { name: APPLY });
    const fitBox = pane.getByRole('region', { name: 'Fit: strong' });
    expect(apply.closest('header')).toBeTruthy();
    expect(apply.compareDocumentPosition(fitBox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(fitBox).getByText(/^\d+ of 100$/)).toBeTruthy();
    expect(
      within(pane.getByRole('list'))
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Matches your target role Backend engineer', 'Asks for TypeScript and AWS']);
    // The posting's text, read when the job opens, as text with its lines.
    expect(await pane.findByText(/Design and run TypeScript services on AWS/)).toBeTruthy();
    const link = pane.getByRole('link', { name: 'Open the posting (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://boards.greenhouse.io/acme/jobs/1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // The table stays under it (hidden from the reader while the sheet is open), its row marked.
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(row.closest('tr')?.hasAttribute('data-open')).toBe(true);
    // Close: the sheet goes, Back to Matches' address, and the focus goes back to its row.
    await closeJob();
    expect(window.location.pathname).toBe('/matches');
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(row.getAttribute('aria-expanded')).toBe('false');
  });

  it('has a way back to the list (the sheet fills a phone), and the table is not read meanwhile', async () => {
    await renderList();
    openJob('Senior Backend Engineer');
    // The table waits behind it, hidden from the reader.
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(preview().getByRole('button', { name: /Back to Jobs for you/ }));
    expect(await screen.findByRole('table', { name: 'Jobs for you' })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Senior Backend Engineer' }),
      ),
    );
  });

  it('says when the board shared no text, and when the AI gave no reasons', async () => {
    await renderList(undefined, 'https://no-ai.example.com/careers');
    openJob('Staff Software Engineer, Payments');
    const pane = within(screen.getByRole('region', { name: 'Staff Software Engineer, Payments' }));
    expect(
      await pane.findByText(
        'The job board didn’t share this posting’s text. Open it on their site.',
      ),
    ).toBeTruthy();
    expect(pane.getByText('Fit: not scored yet')).toBeTruthy();
    expect(
      pane.getByText('Your deputy ranked this one by keywords only: it has no AI reasons yet.'),
    ).toBeTruthy();
  });

  it('says when the posting did not load, and reads it again', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (String(path).startsWith('/me/jobs/')) throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    expect(await preview().findByText('The posting didn’t load.')).toBeTruthy();
    spy.mockImplementation(request);
    fireEvent.click(preview().getByRole('button', { name: 'Try again' }));
    expect(await preview().findByText(/Design and run TypeScript services on AWS/)).toBeTruthy();
  });

  it('closes on Escape, and on the browser’s Back (#121)', async () => {
    await renderList();
    const row = screen.getByRole('button', { name: 'Senior Backend Engineer' });
    openJob('Senior Backend Engineer');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname).toBe('/matches');
    expect(row.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(document.activeElement).toBe(row));
    openJob('Senior Backend Engineer');
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname).toBe('/matches');
  });

  it('does not read a posting the board shared no text for', async () => {
    const api = await renderList();
    const request = vi.spyOn(api, 'request');
    openJob('Staff Software Engineer, Payments');
    expect(
      screen.getByText('The job board didn’t share this posting’s text. Open it on their site.'),
    ).toBeTruthy();
    expect(request.mock.calls.filter(([, path]) => String(path).startsWith('/me/jobs/'))).toEqual(
      [],
    );
  });

  it('keeps the list’s copy of the job (read again when a crawl ends); the read adds the text', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = (await request(method, path, body)) as Record<string, unknown>;
      return (
        String(path).startsWith('/me/jobs/')
          ? { ...answer, relevance: { score: 12, reasons: ['An older score'] } }
          : answer
      ) as never;
    });
    openJob('Senior Backend Engineer');
    expect(await preview().findByText(/Design and run TypeScript services on AWS/)).toBeTruthy();
    expect(preview().getByText('How well this job fits what you are looking for.')).toBeTruthy();
    expect(preview().queryByText('An older score')).toBeNull();
  });

  /** A fake whose list says something else about every job. */
  function listWith(change: (job: Record<string, unknown>) => void) {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = (await request(method, path, body)) as { jobs?: Record<string, unknown>[] };
      if (path === '/me/matches') answer.jobs?.forEach(change);
      return answer as never;
    });
    return api;
  }

  it('reads a posting time where the reader is (8 pm in New York is that day there)', async () => {
    // The tests run in New York (vite.config.ts): 01:00 UTC on the 4th is 8 pm on the 3rd.
    await renderList(
      listWith((job) => {
        job.postedAt = '2026-11-04T01:00:00.000Z';
      }),
    );
    openJob('Senior Backend Engineer');
    expect(preview().getByText('Posted Nov 3, 2026')).toBeTruthy();
  });

  it('says when the AI scored a job without giving its reasons', async () => {
    await renderList(
      listWith((job) => {
        job.relevance = { score: 82, reasons: [] };
      }),
    );
    openJob('Senior Backend Engineer');
    expect(preview().getByText('The AI scored it without giving its reasons.')).toBeTruthy();
    expect(preview().queryByText(/by keywords only/)).toBeNull();
  });

  it('reads a date-only posting date as the day it was posted, wherever the reader is', async () => {
    await renderList(
      listWith((job) => {
        job.postedAt = '2026-11-03T00:00:00.000Z';
      }),
    );
    openJob('Senior Backend Engineer');
    expect(preview().getByText('Posted Nov 3, 2026')).toBeTruthy();
  });

  it('says a job taken down since is gone, with nothing to try again', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (String(path).startsWith('/me/jobs/')) throw new ApiError('not-found', { status: 404 });
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    expect(await preview().findByText('This job isn’t on its board any more.')).toBeTruthy();
    expect(preview().queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('shows another job when its row is pressed, its title taking the focus', async () => {
    await renderList();
    openJob('Senior Backend Engineer');
    await closeJob();
    openJob('Platform Engineer, Developer Experience');
    expect(screen.queryByRole('region', { name: 'Senior Backend Engineer' })).toBeNull();
    const pane = within(
      screen.getByRole('region', { name: 'Platform Engineer, Developer Experience' }),
    );
    expect(document.activeElement).toBe(pane.getByRole('heading', { level: 2 }));
    expect(pane.getByText('Fit: good')).toBeTruthy();
  });

  it('goes Back once however many times it is closed before Back lands (#121 review)', async () => {
    await renderList();
    openJob('Senior Backend Engineer');
    // A browser's Back lands later (popstate); here it doesn't land at all.
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    fireEvent.click(preview().getByRole('button', { name: /Close/ }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.click(preview().getByRole('button', { name: /Close/ }));
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });

  it('closes a job reopened by Forward after it left, keeping the line and its Undo (#121 review)', async () => {
    await renderList();
    const row = screen.getByRole('button', { name: 'Senior Backend Engineer' });
    const path = `/matches/${row.getAttribute('data-job-id')}`;
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await screen.findByText(/^Marked as applied: Senior Backend Engineer/);
    await waitFor(() => expect(window.location.pathname).toBe('/matches'));
    // Forward to the job's address: it is no longer in Jobs for you.
    act(() => {
      window.history.pushState(null, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(window.location.pathname).toBe('/matches'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/^Marked as applied: Senior Backend Engineer/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(screen.queryByText(/is no longer in Jobs for you/)).toBeNull();
  });

  it('says a job left even after its Undo, once reopened by Forward (#121 review round 3)', async () => {
    const api = await renderList();
    const row = screen.getByRole('button', { name: 'Senior Backend Engineer' });
    const jobId = row.getAttribute('data-job-id');
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await screen.findByText(/^Marked as applied: Senior Backend Engineer/);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText(/is back in Jobs for you\.$/);
    // Forward to it: open again, and the line about it put away.
    act(() => {
      window.history.pushState(null, '', `/matches/${jobId}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByRole('dialog', { name: 'Senior Backend Engineer' });
    expect(screen.queryByText(/is back in Jobs for you\.$/)).toBeNull();
    // Applied in another tab; this tab's I applied fails (500), so Matches is read again
    // without it: it leaves, saying why.
    await api.request('PUT', `/me/jobs/${jobId}/stage`, { stage: 'applied', from: 'new' });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    expect(await screen.findByText(/is no longer in Jobs for you/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the job a link names (#121); a link to a job not in Matches shows Matches', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    await renderList(api);
    const row = screen.getByRole('button', { name: 'Senior Backend Engineer' });
    const jobId = row.getAttribute('data-job-id');
    cleanup();
    window.history.replaceState(null, '', `/matches/${jobId}`);
    renderMatches(api);
    expect(await screen.findByRole('dialog', { name: 'Senior Backend Engineer' })).toBeTruthy();
    // Arrived by the link: closing replaces the address (Back would leave the app).
    await closeJob();
    expect(window.location.pathname).toBe('/matches');
    cleanup();
    window.history.replaceState(null, '', '/matches/no-such-job');
    renderMatches(api);
    await waitFor(() => expect(window.location.pathname).toBe('/matches'));
    expect(screen.queryByRole('dialog')).toBeNull();
    // Nothing to say: it never was open here.
    expect(screen.queryByText(/is no longer in Jobs for you/)).toBeNull();
  });
});

describe('Matches’ table (#52 PR C)', () => {
  /** The rows' cells, top to bottom, as text. */
  const rowTexts = () =>
    within(screen.getByRole('table', { name: 'Jobs for you' }))
      .getAllByRole('row')
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole('cell')
          // The title cell's own words (#121: its phone line and chevron aside).
          .map((cell) => {
            const button = within(cell).queryByRole('button');
            if (button) return button.textContent;
            // What is read out: not the marks hidden from screen readers (#121: the dash).
            const read = cell.cloneNode(true) as HTMLElement;
            for (const hidden of read.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
            return read.textContent;
          }),
      );

  it('lists each job: title, company, where, fit, résumé score and posted, best fit first', async () => {
    await renderList();
    expect(rowTexts()).toEqual([
      [
        'Senior Backend Engineer',
        'Acme',
        'New York, NY, Hybrid',
        'Strong fit',
        'Résumé not tailored yet',
        'Nov 20, 2026',
      ],
      [
        'Platform Engineer, Developer Experience',
        'Acme',
        'Remote, United States',
        'Good fit',
        'Résumé not tailored yet',
        'Nov 12, 2026',
      ],
      [
        'Staff Software Engineer, Payments',
        'Acme',
        'San Francisco, CA, On-site',
        'Stretch',
        'Résumé not tailored yet',
        'Not given',
      ],
    ]);
    const fit = screen.getByRole('columnheader', { name: /^Fit/ });
    expect(fit.getAttribute('aria-sort')).toBe('descending');
  });

  it('says a row’s columns in one line under its title, for phones (#121 slice 5)', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request(method, path, body);
      if (path !== '/me/matches') return answer;
      const jobs = (answer as { jobs: object[] }).jobs;
      const scored = [{ score: 86 }, { score: null }, undefined];
      return {
        ...(answer as object),
        jobs: jobs.map((job, i) => ({
          ...job,
          ...(i === 0 ? { coolingDownUntil: soon } : {}),
          ...(scored[i] ? { match: { ...scored[i], base: 50, documentId: 'd' } } : {}),
        })),
      } as never;
    });
    await renderList(api);
    /** A row's line: its facts, as read out (the dots between them are not). */
    const line = (title: string) => {
      const row = screen.getByRole('button', { name: title }).closest('td') as HTMLElement;
      const read = row.cloneNode(true) as HTMLElement;
      for (const hidden of read.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
      // Each fact with the pause read out after it, but the last.
      return [...read.querySelectorAll('div [data-fact]')].map((part) => part.textContent);
    };
    expect(line('Senior Backend Engineer')).toEqual([
      'Strong fit, ',
      'Acme, ',
      `Cooling down until ${momentHere(soon)}, `,
      'New York, NY, ',
      'Hybrid, ',
      'Résumé covers 86%, ',
      'Posted Nov 20, 2026',
    ]);
    expect(line('Platform Engineer, Developer Experience')).toContain('Résumé not scored, ');
    // #1092: its place says Remote, so it isn't said again.
    expect(line('Platform Engineer, Developer Experience')).toEqual([
      'Good fit, ',
      'Acme, ',
      'Remote, United States, ',
      'Résumé not scored, ',
      'Posted Nov 12, 2026',
    ]);
    // The last, with no date after it.
    expect(line('Staff Software Engineer, Payments')).toContain('Résumé not tailored yet');
  });

  it('marks a daily pick with its day, in the table and on a phone’s line (#551)', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request(method, path, body);
      if (path !== '/me/matches') return answer;
      const jobs = (answer as { jobs: object[] }).jobs;
      return {
        ...(answer as object),
        jobs: jobs.map((job, i) => (i === 0 ? { ...job, pickedOn: '2026-12-20' } : job)),
      } as never;
    });
    await renderList(api);
    // The first job alone: once under when it was posted, once in the phone's line.
    const row = screen
      .getByRole('button', { name: 'Senior Backend Engineer' })
      .closest('tr') as HTMLElement;
    expect(within(row).getAllByText('Daily pick, Dec 20')).toHaveLength(2);
    expect(screen.getAllByText(/Daily pick/)).toHaveLength(2);
  });

  it('sorts by when a job was posted, newest first, a job with no date last', async () => {
    await renderList();
    fireEvent.click(screen.getByRole('button', { name: /^Posted/ }));
    expect(rowTexts().map((cells) => cells[5])).toEqual([
      'Nov 20, 2026',
      'Nov 12, 2026',
      'Not given',
    ]);
    fireEvent.click(screen.getByRole('button', { name: /^Posted/ }));
    expect(rowTexts().map((cells) => cells[5])).toEqual([
      'Nov 12, 2026',
      'Nov 20, 2026',
      'Not given',
    ]);
  });

  it('points to Search when there are no matches', async () => {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={createFakeApi({ delay: 0, crawlMs: 0 })}>
          <MatchesList version="v1" />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('No jobs yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Find jobs' }).getAttribute('href')).toBe(
      '/search',
    );
  });

  it('says a job is not scored yet when the AI has not scored it', async () => {
    await renderList(undefined, 'https://no-ai.example.com/careers');
    // In the Fit column, and in each row's phone line (#121).
    expect(screen.getAllByText('Not scored yet')).toHaveLength(6);
  });

  it('says when Matches could not be read, and reads it again', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const request = api.request.bind(api);
    const spy = vi.spyOn(api, 'request').mockRejectedValueOnce(new ApiError('server'));
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={api}>
          <MatchesList version="v1" />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Your jobs didn’t load.')).toBeTruthy();
    spy.mockImplementation(request);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No jobs yet')).toBeTruthy();
  });

  it('reads the fit from the score: Strong 70+, Good 50–69, Stretch below', () => {
    const scored = (score?: number) =>
      score === undefined ? {} : { relevance: { score, reasons: [] } };
    expect([100, 70, 69, 50, 49, 30, 0].map((s) => fitOf(scored(s)))).toEqual([
      'strong',
      'strong',
      'good',
      'good',
      'stretch',
      'stretch',
      'stretch',
    ]);
    expect(fitOf(scored())).toBe('unscored');
  });

  it("names a company by its own name, else its board's slug", () => {
    expect(companyName({ companyKey: 'greenhouse:acme', companyName: 'Acme Inc.' })).toBe(
      'Acme Inc.',
    );
    expect(companyName({ companyKey: 'greenhouse:acme' })).toBe('Acme');
    expect(companyName({ companyKey: 'ashby:openai' })).toBe('OpenAI');
  });

  it('names a Workday company with no name by its tenant, a name it has winning (#576)', () => {
    expect(
      companyName({ companyKey: 'workday:cadence.wd1.myworkdayjobs.com/university_talent_ncg' }),
    ).toBe('Cadence');
    expect(
      companyName({ companyKey: 'workday:wd3.myworkdaysite.com/recruiting/globex/jobs' }),
    ).toBe('Globex');
    expect(companyName({ companyKey: 'workday:wd3.myworkdaysite.com/globex/jobs' })).toBe('Globex');
    expect(
      companyName({
        companyKey: 'workday:cadence.wd1.myworkdayjobs.com/university_talent_ncg',
        companyName: 'Cadence Design Systems',
      }),
    ).toBe('Cadence Design Systems');
    expect(companyName({ companyKey: 'lever:eu:acme' })).toBe('Acme');
  });

  it('says when it shows only the best of more matches than it can', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request(method, path, body);
      return (
        path === '/me/matches' ? { ...(answer as object), truncated: true } : answer
      ) as never;
    });
    await renderList(api);
    expect(screen.getByText('Showing your best 3 jobs.')).toBeTruthy();
  });
});

describe('the person’s own filters (#1036)', () => {
  const PLATFORM = 'Platform Engineer, Developer Experience';
  const SEARCH = '/me/preferences/search';
  const NOTHING = {
    locations: [],
    workplace: [],
    employmentTypes: [],
    seniority: [],
    excludeKeywords: [],
  };
  const line = () => screen.queryByText(/^Left out by your filters:/);
  /** Acme's three jobs and Globex's, with these filters saved. */
  async function withFilters(filters: object) {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    await api.request('PUT', SEARCH, { version: 0, ...NOTHING, ...filters });
    for (const name of ['acme', 'globex']) {
      await api.request('POST', '/me/crawls', { url: `https://boards.greenhouse.io/${name}` });
    }
    renderMatches(api);
    await screen.findByRole('table', { name: 'Jobs for you' });
    return api;
  }

  it('says nothing while none leaves a job out', async () => {
    await withFilters({ excludeCompanies: ['Initech'] });
    await screen.findAllByRole('button', { name: PLATFORM });
    expect(line()).toBeNull();
    expect(screen.queryByRole('link', { name: 'Change them' })).toBeNull();
  });

  it('leaves out a company however its name is written, says how many, and where to change it', async () => {
    const api = await withFilters({ excludeCompanies: ['GLOBEX, Inc.'] });
    expect(await screen.findAllByRole('button', { name: PLATFORM })).toHaveLength(1);
    expect(line()?.textContent).toBe(
      'Left out by your filters: 3 from companies you leave out. Change them',
    );
    expect(screen.getByRole('link', { name: 'Change them' }).getAttribute('href')).toBe(
      '/profile#search',
    );
    // Taken off, they are all back at the next read.
    await api.request('PUT', SEARCH, { version: 1, ...NOTHING });
    void lastQueries?.invalidateQueries({ queryKey: matchesKey });
    await waitFor(() => expect(line()).toBeNull());
    expect(screen.getAllByRole('button', { name: PLATFORM })).toHaveLength(2);
  });

  it('counts each filter apart, and says so when they leave out every job', async () => {
    await withFilters({ excludeCompanies: ['Globex'], postedWithin: 'three_days' });
    // Globex's second job was posted earlier too: in neither count.
    await waitFor(() =>
      expect(line()?.textContent).toMatch(
        /: 2 from companies you leave out, 1 posted earlier\. Change them$/,
      ),
    );
    cleanup();
    await withFilters({ excludeCompanies: ['Globex', 'Acme'] });
    expect(await screen.findByText('No jobs yet')).toBeTruthy();
    expect(line()?.textContent).toMatch(/: 6 from companies you leave out\./);
  });
});

describe('applying from the job’s pane (#52 PR C)', () => {
  const stageCalls = (request: { mock: { calls: unknown[][] } }) =>
    request.mock.calls.filter(([method]) => method === 'PUT');

  it('opens the apply page, asks if you applied, and Not yet puts the question away', async () => {
    await renderList();
    openJob('Senior Backend Engineer');
    const manual = preview().getByRole('link', { name: APPLY });
    // The board's own application page, when it has one, in a new tab.
    expect(manual.getAttribute('href')).toBe('https://boards.greenhouse.io/acme/jobs/1/apply');
    expect(manual.getAttribute('target')).toBe('_blank');
    expect(manual.getAttribute('rel')).toBe('noopener noreferrer');
    expect(preview().queryByRole('group', { name: 'Did you apply?' })).toBeNull();
    fireEvent.click(manual);
    const question = preview().getByRole('group', { name: 'Did you apply?' });
    // The first thing met on coming back.
    expect(document.activeElement).toBe(question);
    fireEvent.click(within(question).getByRole('button', { name: 'Not yet' }));
    expect(preview().queryByRole('group', { name: 'Did you apply?' })).toBeNull();
    expect(document.activeElement).toBe(manual);
  });

  it('opens the posting itself when the board has no apply page', async () => {
    await renderList();
    openJob('Platform Engineer, Developer Experience');
    const pane = within(
      screen.getByRole('region', { name: 'Platform Engineer, Developer Experience' }),
    );
    expect(pane.getByRole('link', { name: APPLY }).getAttribute('href')).toBe(
      'https://boards.greenhouse.io/acme/jobs/2',
    );
  });

  it('shows Auto apply as unavailable for now, saying why', async () => {
    await renderList();
    openJob('Senior Backend Engineer');
    // This site has no extension to hand jobs to (the unit tests' default).
    await preview().findByText('Soon');
    const auto = preview().getByRole('button', { name: /^Fill the form for me/ });
    expect(auto.getAttribute('aria-disabled')).toBe('true');
    expect(auto.textContent).toContain('Soon');
    const hint = document.getElementById(auto.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toMatch(/browser extension/);
  });

  it('I applied: marks it applied, it leaves Matches, and Undo brings it back', async () => {
    // Search before Matches in the history: closing goes Back once, to Matches, not past it.
    window.history.replaceState(null, '', '/search');
    window.history.pushState(null, '', '/matches');
    const api = await renderList();
    const request = vi.spyOn(api, 'request');
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    const said = await screen.findByText(
      'Marked as applied: Senior Backend Engineer at Acme. It’s in Applications now.',
    );
    expect(stageCalls(request)).toEqual([
      ['PUT', '/me/jobs/00aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/stage', { stage: 'applied', from: 'new' }],
    ]);
    // Out of the table and the pane closed; the line saying so has the focus.
    expect(screen.queryByRole('region', { name: 'Senior Backend Engineer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Senior Backend Engineer' })).toBeNull();
    expect(document.activeElement).toBe(said);
    await waitFor(() => expect(window.location.pathname).toBe('/matches'));
    // Still out once the list is read again (the API has it applied).
    await waitFor(() =>
      expect(request.mock.calls.filter(([, path]) => path === '/me/matches').length).toBe(1),
    );
    expect(screen.queryByRole('button', { name: 'Senior Backend Engineer' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    const back = await screen.findByText(
      'Senior Backend Engineer at Acme is back in Jobs for you.',
    );
    expect(stageCalls(request)[1]?.[2]).toEqual({ stage: 'new', from: 'applied' });
    expect(screen.getByRole('button', { name: 'Senior Backend Engineer' })).toBeTruthy();
    expect(document.activeElement).toBe(back);
  });

  it('takes the job out at once, before the list is read again', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    // Once it is saved, the list's next read never answers.
    let saved = false;
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (saved && path === '/me/matches') return new Promise(() => {});
      const answer = await request(method, path, body);
      if (method === 'PUT') saved = true;
      return answer;
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await screen.findByText(/^Marked as applied/);
    expect(screen.queryByRole('button', { name: 'Senior Backend Engineer' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Platform Engineer, Developer Experience' }),
    ).toBeTruthy();
  });

  it('says when it did not save, keeping the question to try again', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('offline');
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await waitFor(() =>
      expect(applyAlert().textContent).toBe(
        'You’re offline, so that didn’t save. Try again once you’re back online.',
      ),
    );
    spy.mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await waitFor(() => expect(applyAlert().textContent).toBe('That didn’t save. Try again.'));
    spy.mockImplementation(request);
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    expect(await screen.findByText(/^Marked as applied: Senior Backend Engineer/)).toBeTruthy();
  });

  it('closes, saying why, when the job was applied to elsewhere meanwhile', async () => {
    const api = await renderList();
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    // Another tab marks it applied first: this one is refused (409), and the list is read again.
    await api.request('PUT', '/me/jobs/00aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/stage', {
      stage: 'applied',
      from: 'new',
    });
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    const said = await screen.findByText(
      'Senior Backend Engineer at Acme is no longer in Jobs for you: it was marked as applied elsewhere, or its posting closed.',
    );
    expect(screen.queryByRole('region', { name: 'Senior Backend Engineer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(document.activeElement).toBe(said);
  });

  it('says when Undo did not work, keeping it to try again', async () => {
    const api = await renderList();
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await screen.findByText(/^Marked as applied/);
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Couldn’t undo that. Try again.'),
    );
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('asks too when Apply on the employer’s site is middle-clicked (a tab behind)', async () => {
    await renderList();
    openJob('Senior Backend Engineer');
    fireEvent(
      preview().getByRole('link', { name: APPLY }),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    );
    expect(preview().getByRole('group', { name: 'Did you apply?' })).toBeTruthy();
  });

  it('leaves another job opened meanwhile open, and its focus where it is', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    let release = () => {};
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') await new Promise<void>((resolve) => (release = resolve));
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    // Another job opened while the save is on its way.
    await closeJob();
    openJob('Platform Engineer, Developer Experience');
    const other = screen.getByRole('region', { name: 'Platform Engineer, Developer Experience' });
    const title = within(other).getByRole('heading', { level: 2 });
    expect(document.activeElement).toBe(title);
    release();
    expect(await screen.findByText(/^Marked as applied: Senior Backend Engineer/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Platform Engineer, Developer Experience' })).toBe(
      other,
    );
    expect(document.activeElement).toBe(title);
    expect(screen.queryByRole('button', { name: 'Senior Backend Engineer' })).toBeNull();
  });

  it('drops Undo when the job was changed elsewhere meanwhile, saying so', async () => {
    const api = await renderList();
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    const said = await screen.findByText(/^Marked as applied/);
    // Another tab moves it on (as Applications will): Undo here is refused (409).
    await api.request('PUT', '/me/jobs/00aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/stage', {
      stage: 'interviewing',
      from: 'applied',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Couldn’t undo: this job was changed elsewhere.',
      ),
    );
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(document.activeElement).toBe(said);
  });

  it('names its section by its own heading', async () => {
    await renderList();
    expect(screen.getByRole('region', { name: 'Jobs for you' })).toBeTruthy();
  });

  it('keeps the job and the question after a write that collided (409 try-again)', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('conflict', { status: 409, code: 'try-again' });
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await waitFor(() => expect(applyAlert().textContent).toBe('That didn’t save. Try again.'));
    expect(screen.queryByText(/is no longer in Jobs for you/)).toBeNull();
  });

  it('leaves the focus where it went when the pane was closed before the save ended', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    let release = () => {};
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') await new Promise<void>((resolve) => (release = resolve));
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await closeJob();
    const elsewhere = screen.getByRole('button', { name: /^Posted/ });
    elsewhere.focus();
    release();
    expect(await screen.findByText(/^Marked as applied: Senior Backend Engineer/)).toBeTruthy();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('says it on the line when the pane was closed before the save ended, and the focus went back to the row', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    let release = () => {};
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') await new Promise<void>((resolve) => (release = resolve));
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await closeJob();
    const row = screen.getByRole('button', { name: 'Senior Backend Engineer' });
    await waitFor(() => expect(document.activeElement).toBe(row));
    release();
    const said = await screen.findByText(/^Marked as applied: Senior Backend Engineer/);
    await waitFor(() => expect(document.activeElement).toBe(said));
  });

  it('puts the job back at once on Undo, before the list is read again', async () => {
    const api = await renderList();
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await screen.findByText(/^Marked as applied/);
    const request = api.request.bind(api);
    // From now on the list's reads never answer.
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path === '/me/matches' ? new Promise(() => {}) : request(method, path, body),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Senior Backend Engineer at Acme is back in Jobs for you.');
    expect(screen.getByRole('button', { name: 'Senior Backend Engineer' })).toBeTruthy();
  });
});

describe('the company cooldown (#52 PR E)', () => {
  const COOLING = 'https://boards.greenhouse.io/cooling-co';
  /** A cooldown ending in 10 days. */
  const SOON = new Date(Date.now() + 10 * 86_400_000).toISOString();
  /** Matches as the fake gives it, with each job's `coolingDownUntil` set to `until`. */
  function coolingAll(api: FakeApi, until: () => string | undefined) {
    const request = api.request.bind(api);
    return vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request(method, path, body);
      const at = until();
      return path === '/me/matches' && at
        ? ({
            ...(answer as object),
            jobs: (answer as { jobs: object[] }).jobs.map((job) => ({
              ...job,
              coolingDownUntil: at,
            })),
          } as never)
        : answer;
    });
  }
  /**
   * #295: when the fake says Cooling co's cooldown ends, as the app shows it: the end the list was
   * last given. The fake works it out from the clock on each read, so asking again could land in
   * the next minute.
   */
  function shownUntil(api: FakeApi) {
    let until: string | undefined;
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request(method, path, body);
      if (method === 'GET' && path === '/me/matches') {
        until = (answer as { jobs: { coolingDownUntil?: string }[] }).jobs[0]?.coolingDownUntil;
      }
      return answer;
    });
    return () => {
      expect(until).toBeDefined();
      return momentHere(until as string);
    };
  }

  it('says under the company until when, and Apply on the employer’s site is unavailable, saying why', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const shown = shownUntil(api);
    await renderList(api, COOLING);
    const day = shown();
    expect(day).toBeTruthy();
    // Every job of the company says it, in the Company column (and, #121, in its phone line).
    const said = screen.getAllByText(`Cooling down until ${day}`);
    expect(said.filter((s) => !s.closest('td')?.querySelector('button'))).toHaveLength(3);
    expect(said).toHaveLength(6);
    openJob('Senior Backend Engineer');
    // Unavailable: nothing to open (no address), and no "opens in a new tab".
    const manual = preview().getByRole('link', { name: APPLY });
    expect(manual.getAttribute('aria-disabled')).toBe('true');
    expect(manual.getAttribute('href')).toBeNull();
    expect(manual.getAttribute('tabindex')).toBe('0');
    expect(manual.getAttribute('aria-describedby')).toBeTruthy();
    expect(
      document.getElementById(manual.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe(
      `You reached the limit of 3 applications to Cooling co in 30 days. You can apply here again from ${day}.`,
    );
    // Pressing it neither opens anything nor asks.
    fireEvent.click(manual);
    expect(preview().queryByRole('group', { name: 'Did you apply?' })).toBeNull();
  });

  it('#539: cooling down only for another job’s packet says the deputy is applying, not the limit', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const shown = shownUntil(api);
    // Packet co: two applications, and another job's automatic packet still out (the fake).
    await renderList(api, 'https://boards.greenhouse.io/packet-co');
    const day = shown();
    expect(day).toBeTruthy();
    // The Company column says it as for the limit.
    expect(screen.getAllByText(`Cooling down until ${day}`).length).toBeGreaterThan(0);
    openJob('Senior Backend Engineer');
    const manual = preview().getByRole('link', { name: APPLY });
    expect(manual.getAttribute('aria-disabled')).toBe('true');
    expect(
      document.getElementById(manual.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe(`Your deputy is applying to Packet co now. You can apply here again from ${day}.`);
    expect(screen.queryByText(/You reached the limit/)).toBeNull();
  });

  it('#539: the limit as the reason keeps the limit sentence', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request(method, path, body);
      return path === '/me/matches'
        ? ({
            ...(answer as object),
            jobs: (answer as { jobs: object[] }).jobs.map((job) => ({
              ...job,
              coolingDownUntil: SOON,
              coolingDownReason: 'limit',
            })),
          } as never)
        : answer;
    });
    await renderList(api);
    openJob('Senior Backend Engineer');
    const manual = preview().getByRole('link', { name: APPLY });
    expect(
      document.getElementById(manual.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe(
      `You reached the limit of 3 applications to Acme in 30 days. You can apply here again from ${momentHere(SOON)}.`,
    );
    expect(screen.queryByText(/Your deputy is applying/)).toBeNull();
  });

  it('a company not cooling down says nothing of it', async () => {
    await renderList();
    expect(screen.queryByText(/^Cooling down until/)).toBeNull();
    openJob('Senior Backend Engineer');
    expect(preview().getByRole('link', { name: APPLY })).toBeTruthy();
  });

  it('I applied refused (the list was out of date): says why, and Apply on the employer’s site turns off', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    let cooling = false;
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') {
        cooling = true;
        throw new ApiError('conflict', { status: 409, code: 'cooling-down' });
      }
      const answer = await request(method, path, body);
      // Read again after the refusal: Acme cools down now.
      return path === '/me/matches' && cooling
        ? ({
            ...(answer as object),
            jobs: (answer as { jobs: object[] }).jobs.map((job) => ({
              ...job,
              coolingDownUntil: SOON,
            })),
          } as never)
        : answer;
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    // The question goes; the focus it had moves to Apply on the employer’s site, which says until when.
    const manual = await waitFor(() => preview().getByRole('link', { name: APPLY }));
    await waitFor(() => expect(document.activeElement).toBe(manual));
    expect(preview().queryByRole('group', { name: 'Did you apply?' })).toBeNull();
    expect(
      document.getElementById(manual.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toContain(`You can apply here again from ${momentHere(SOON)}.`);
    // The refusal stays said after the question went.
    expect(applyAlert().textContent).toBe(
      'That wasn’t saved: you reached the limit of applications to this company for now.',
    );
    expect(screen.queryByText(/is no longer in Jobs for you/)).toBeNull();
  });

  it('#531: keeps the question while the person is away, even if a cooldown starts meanwhile', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    let cooling = false;
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request(method, path, body);
      // An assistant's automatic packet reserved meanwhile: Acme cools down on the next read.
      return path === '/me/matches' && cooling
        ? ({
            ...(answer as object),
            jobs: (answer as { jobs: object[] }).jobs.map((job) => ({
              ...job,
              coolingDownUntil: SOON,
            })),
          } as never)
        : answer;
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    expect(preview().getByRole('group', { name: 'Did you apply?' })).toBeTruthy();
    // Matches read again while the person is on the employer's site (a crawl or a run ended):
    // it now says Acme cools down.
    cooling = true;
    await act(() => lastQueries?.invalidateQueries());
    await waitFor(() =>
      expect(preview().getByRole('link', { name: APPLY }).getAttribute('aria-disabled')).toBe(
        'true',
      ),
    );
    // The question is still there, and I applied still records it.
    expect(preview().getByRole('group', { name: 'Did you apply?' })).toBeTruthy();
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await screen.findByText(/^Marked as applied: Senior Backend Engineer at Acme/);
  });

  it('says the refusal in the question while the list has not caught up', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('conflict', { status: 409, code: 'cooling-down' });
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await waitFor(() =>
      expect(applyAlert().textContent).toBe(
        'That wasn’t saved: you reached the limit of applications to this company for now.',
      ),
    );
  });

  it('a cooldown already over says nothing, and applying is open', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    coolingAll(api, () => new Date(Date.now() - 1000).toISOString());
    await renderList(api);
    expect(screen.queryByText(/^Cooling down until/)).toBeNull();
    openJob('Senior Backend Engineer');
    expect(preview().getByRole('link', { name: APPLY })).toBeTruthy();
  });

  it('turns applying back on when the cooldown ends, the focus staying on it', async () => {
    // The page's clock, moved on by hand; real time still runs for everything else.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = createFakeApi({ delay: 0, crawlMs: 0 });
      const ends = Date.now() + 60 * 60_000;
      coolingAll(api, () => new Date(ends).toISOString());
      await renderList(api);
      openJob('Senior Backend Engineer');
      const manual = preview().getByRole('link', { name: APPLY });
      expect(manual.getAttribute('aria-disabled')).toBe('true');
      manual.focus();
      // Nothing is read again: the cooldown's own time turns it back on.
      act(() => {
        vi.advanceTimersByTime(60 * 60_000 + 10);
      });
      await waitFor(() => expect(manual.getAttribute('aria-disabled')).toBeNull());
      expect(manual.getAttribute('href')).toBe('https://boards.greenhouse.io/acme/jobs/1/apply');
      expect(screen.queryByText(/^Cooling down until/)).toBeNull();
      // The same element: the focus never moved.
      expect(document.activeElement).toBe(manual);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failure stays said until Apply on the employer’s site is pressed again', async () => {
    const api = await renderList();
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('conflict', { status: 409, code: 'cooling-down' });
      return request(method, path, body);
    });
    openJob('Senior Backend Engineer');
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
    await waitFor(() => expect(applyAlert().textContent).not.toBe(''));
    fireEvent.click(preview().getByRole('link', { name: APPLY }));
    expect(alertsSaid()).toHaveLength(0);
  });

  it('the refusal goes once the cooldown it was about has ended', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = await renderList();
      const request = api.request.bind(api);
      let ends: number | undefined;
      vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
        if (method === 'PUT') {
          ends = Date.now() + 60 * 60_000;
          throw new ApiError('conflict', { status: 409, code: 'cooling-down' });
        }
        const answer = await request(method, path, body);
        return path === '/me/matches' && ends
          ? ({
              ...(answer as object),
              jobs: (answer as { jobs: object[] }).jobs.map((job) => ({
                ...job,
                coolingDownUntil: new Date(ends as number).toISOString(),
              })),
            } as never)
          : answer;
      });
      openJob('Senior Backend Engineer');
      fireEvent.click(preview().getByRole('link', { name: APPLY }));
      fireEvent.click(preview().getByRole('button', { name: 'I applied' }));
      await waitFor(() =>
        expect(preview().getByRole('link', { name: APPLY }).getAttribute('aria-disabled')).toBe(
          'true',
        ),
      );
      expect(applyAlert().textContent).not.toBe('');
      act(() => {
        vi.advanceTimersByTime(60 * 60_000 + 10);
      });
      await waitFor(() => expect(alertsSaid()).toHaveLength(0));
    } finally {
      vi.useRealTimers();
    }
  });

  it('the fake refuses a fourth application to one company in 30 days, as the API', async () => {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    await api.request('POST', '/me/crawls', { url: COOLING });
    const { jobs } = await api.request<{ jobs: { jobId: string }[] }>('GET', '/me/matches');
    await expect(
      api.request('PUT', `/me/jobs/${jobs[0]?.jobId}/stage`, { stage: 'applied', from: 'new' }),
    ).rejects.toMatchObject({ kind: 'conflict', code: 'cooling-down' });
  });
});

describe('visa sponsorship on Matches (#554)', () => {
  /** Matches after a board whose jobs say something of sponsorship (the fake's "sponsors"). */
  async function renderSponsors(needs: boolean) {
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    if (needs) {
      await api.request('PUT', '/me/applicant', {
        version: 0,
        workAuthorization: [{ country: 'US', authorized: false, needsSponsorship: true }],
      });
    }
    await renderList(api, 'https://boards.greenhouse.io/sponsors');
    await waitFor(() => expect(lastQueries?.getQueryState(['applicant'])?.status).toBe('success'));
  }

  it('says it under the company, and in full in the pane, for a person who needs it', async () => {
    await renderSponsors(true);
    const table = within(screen.getByRole('table', { name: 'Jobs for you' }));
    expect(table.getAllByText('H-1B: 24 approvals, FY2025').length).toBeGreaterThan(0);
    expect(table.getAllByText('Posting offers sponsorship').length).toBeGreaterThan(0);
    openJob('Senior Backend Engineer');
    const pane = within(await screen.findByRole('region', { name: 'Visa sponsorship' }));
    pane.getByText('H-1B: 24 approvals in fiscal year 2025 (USCIS)');
    pane.getByText(/Matched to “SPONSORS INC” in the record/);
  });

  it('shows none of it to a person who hasn’t said they need sponsorship', async () => {
    await renderSponsors(false);
    expect(screen.queryByText('H-1B: 24 approvals, FY2025')).toBeNull();
    expect(screen.queryByText('Posting offers sponsorship')).toBeNull();
    openJob('Senior Backend Engineer');
    await screen.findByRole('region', { name: 'Senior Backend Engineer' });
    expect(screen.queryByRole('region', { name: 'Visa sponsorship' })).toBeNull();
  });
});
