import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationsPage } from '../src/components/jobs/applications-page.tsx';
import { ApiError, type ApiMethod } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { Matches } from '../src/lib/api/jobs.ts';

/** A link pressed here never navigates (happy-dom would open the employer's real page). */
function stayHere(event: MouseEvent) {
  if ((event.target as Element | null)?.closest?.('a')) event.preventDefault();
}

beforeEach(() => {
  // #121: an open job is in the address; each test starts on Applications with none open.
  window.history.replaceState(null, '', '/applications');
  document.addEventListener('click', stayHere, true);
});

afterEach(() => {
  document.removeEventListener('click', stayHere, true);
  cleanup();
  vi.restoreAllMocks();
});

type FakeApi = ReturnType<typeof createFakeApi>;

const BACKEND = 'Senior Backend Engineer';
const STAFF = 'Staff Software Engineer, Payments';
const PLATFORM = 'Platform Engineer, Developer Experience';

/** Acme's three jobs read, and `applied` (by title) marked applied, in that order. */
async function setUp(applied: string[], clock = { now: Date.parse('2026-11-25T15:00:00Z') }) {
  const api = createFakeApi({ delay: 0, crawlMs: 0, now: () => clock.now });
  await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
  const { jobs } = await api.request<Matches>('GET', '/me/matches');
  const byTitle = new Map(jobs.map((job) => [job.title, job]));
  for (const title of applied) {
    clock.now += 60_000;
    await api.request('PUT', `/me/jobs/${byTitle.get(title)?.jobId}/stage`, {
      stage: 'applied',
      from: 'new',
    });
  }
  return { api, byTitle };
}

function renderPage(api: FakeApi, pageSize?: number) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <ApplicationsPage pageSize={pageSize} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  return queries;
}

const said = () => document.getElementById('applications-said')?.textContent;
const failure = () => document.getElementById('applications-failure')?.textContent;
const table = () => within(screen.getByRole('table', { name: 'Your applications' }));
const stageOf = (title: string) =>
  screen.getByRole('combobox', { name: `Stage for ${title} at Acme` }) as HTMLSelectElement;
const choose = (title: string, stage: string) =>
  fireEvent.change(stageOf(title), { target: { value: stage } });
const rowTitles = () =>
  table()
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('button')[0]?.textContent);

describe('Applications (#52 PR D)', () => {
  it('points to Matches when nothing is applied to yet', async () => {
    const { api } = await setUp([]);
    renderPage(api);
    expect(await screen.findByText('No applications yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Jobs for you' }).getAttribute('href')).toBe(
      '/matches',
    );
  });

  it('lists the jobs applied to, newest first: the posting, company, day applied, and stage', async () => {
    const { api } = await setUp([BACKEND, PLATFORM]);
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    expect(rowTitles()).toEqual([PLATFORM, BACKEND]);
    // #121: the title opens the job over the table (the posting is in its pane).
    const link = table().getByRole('button', { name: BACKEND });
    expect(link.getAttribute('aria-haspopup')).toBe('dialog');
    const row = within(link.closest('tr') as HTMLElement);
    expect(row.getByText('Acme')).toBeTruthy();
    expect(row.getByText('Nov 25, 2026').getAttribute('dateTime')).toBe('2026-11-25T15:01:00.000Z');
    expect(stageOf(BACKEND).value).toBe('applied');
    expect([...stageOf(BACKEND).options].map((option) => option.text)).toEqual([
      'Applied',
      'Interviewing',
      'Offer',
      'Rejected',
      'Withdrawn',
    ]);
    // The server's order: no header sorts a page.
    for (const header of table().getAllByRole('columnheader')) {
      expect(within(header).queryAllByRole('button')).toEqual([]);
    }
  });

  it('says what each application was sent with, and downloads it (#125)', async () => {
    const clock = { now: Date.parse('2026-11-25T15:00:00Z') };
    const api = createFakeApi({ delay: 0, crawlMs: 0, now: () => clock.now });
    await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
    const { jobs } = await api.request<Matches>('GET', '/me/matches');
    const backend = jobs.find((job) => job.title === BACKEND);
    await api.request('POST', '/me/tailorings', { companyKey: backend?.companyKey });
    await api.request('POST', '/me/cover-letters', { jobId: backend?.jobId });
    clock.now += 10 * 60_000;
    for (const job of [backend, jobs.find((each) => each.title === PLATFORM)]) {
      await api.request('PUT', `/me/jobs/${job?.jobId}/stage`, { stage: 'applied', from: 'new' });
    }
    const saved = vi.fn();
    vi.spyOn(await import('../src/lib/save-file.ts'), 'saveFile').mockImplementation(saved);
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    const resume = await table().findByRole('button', {
      name: `Résumé sent to Acme for ${BACKEND} (PDF)`,
    });
    expect(resume.textContent).toBe('Résumé');
    const letter = table().getByRole('button', {
      name: `Cover letter sent to Acme for ${BACKEND} (PDF)`,
    });
    const platform = within(
      table().getByRole('button', { name: PLATFORM }).closest('tr') as HTMLElement,
    );
    // The company's résumé covered its top jobs; the letter was written for Backend only.
    // Its files (the title, which opens the job, aside).
    const files = platform.getAllByRole('button').filter((b) => !b.hasAttribute('data-job-id'));
    expect(files.map((b) => b.getAttribute('aria-label'))).toEqual([
      `Résumé sent to Acme for ${PLATFORM} (PDF)`,
      `Change what you sent to Acme for ${PLATFORM}`,
    ]);

    fireEvent.click(resume);
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    expect(saved.mock.calls[0]?.[1]).toMatch(/\.pdf$/);
    fireEvent.click(letter);
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
  });

  it('changes what an application was sent with in its sheet, and says so (#125)', async () => {
    const clock = { now: Date.parse('2026-11-25T15:00:00Z') };
    const api = createFakeApi({ delay: 0, crawlMs: 0, now: () => clock.now });
    await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
    const { jobs } = await api.request<Matches>('GET', '/me/matches');
    const backend = jobs.find((job) => job.title === BACKEND);
    await api.request('POST', '/me/tailorings', { companyKey: backend?.companyKey });
    clock.now += 10 * 60_000;
    await api.request('PUT', `/me/jobs/${backend?.jobId}/stage`, { stage: 'applied', from: 'new' });
    const spy = vi.spyOn(api, 'request');
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    fireEvent.click(
      await table().findByRole('button', { name: `Change what you sent to Acme for ${BACKEND}` }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'What did you send?' });
    // The company's ready résumé, recorded; no letter for this job yet.
    const resumes = within(await within(sheet).findByRole('group', { name: 'Résumé' }));
    const recorded = await resumes.findByRole('radio', { name: /^Tailored .* Recorded$/ });
    expect((recorded as HTMLInputElement).checked).toBe(true);
    expect(within(sheet).getByText('No cover letter for this job is ready.')).toBeTruthy();
    // Sent another résumé, not this one: None of these.
    fireEvent.click(resumes.getByRole('radio', { name: 'None of these' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(said()).toBe(`Saved what you sent to Acme for ${BACKEND}.`));
    expect(spy).toHaveBeenCalledWith('PUT', `/me/jobs/${backend?.jobId}/sent`, {
      resumeDocumentId: null,
    });
    // Only what changed was sent; the row is read again and says so.
    await waitFor(() => expect(table().getByText('Not saved')).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a sheet whose lists didn’t load can still be closed (#125)', async () => {
    const { api } = await setUp([BACKEND]);
    const real = api.request.bind(api);
    renderPage({
      ...api,
      request: (async (method: ApiMethod, path: `/${string}`, body?: unknown) => {
        if (path.startsWith('/me/cover-letters?')) throw new ApiError('offline');
        return real(method, path, body);
      }) as FakeApi['request'],
    });
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    fireEvent.click(
      table().getByRole('button', { name: `Change what you sent to Acme for ${BACKEND}` }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'What did you send?' });
    await within(sheet).findByText(
      'Your résumés and cover letters didn’t load. Close this and try again.',
    );
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a save that meets a change elsewhere says so and reads Applications again (#125)', async () => {
    const clock = { now: Date.parse('2026-11-25T15:00:00Z') };
    const api = createFakeApi({ delay: 0, crawlMs: 0, now: () => clock.now });
    await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
    const { jobs } = await api.request<Matches>('GET', '/me/matches');
    const backend = jobs.find((job) => job.title === BACKEND);
    await api.request('POST', '/me/tailorings', { companyKey: backend?.companyKey });
    clock.now += 10 * 60_000;
    await api.request('PUT', `/me/jobs/${backend?.jobId}/stage`, { stage: 'applied', from: 'new' });
    const real = api.request.bind(api);
    const request = vi.fn((async (method: ApiMethod, path: `/${string}`, body?: unknown) => {
      if (path.endsWith('/sent')) {
        throw new ApiError('conflict', { status: 409, code: 'sent-changed' });
      }
      return real(method, path, body);
    }) as FakeApi['request']);
    renderPage({ ...api, request: request as unknown as FakeApi['request'] });
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    const reads = () =>
      request.mock.calls.filter(
        ([method, path]) => method === 'GET' && String(path).startsWith('/me/applications'),
      ).length;
    const before = reads();
    fireEvent.click(
      table().getByRole('button', { name: `Change what you sent to Acme for ${BACKEND}` }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'What did you send?' });
    const resumes = within(await within(sheet).findByRole('group', { name: 'Résumé' }));
    fireEvent.click(resumes.getByRole('radio', { name: 'None of these' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await within(sheet).findByText(
      'This was changed elsewhere. Close this to see it as it is now.',
    );
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    // Save again: only the file chosen here is sent, never the other one as first read.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(request.mock.calls.filter(([, path]) => String(path).endsWith('/sent'))).toHaveLength(
        2,
      ),
    );
    for (const [, , body] of request.mock.calls.filter(([, path]) =>
      String(path).endsWith('/sent'),
    )) {
      expect(body).toEqual({ resumeDocumentId: null });
    }
  });

  it('says when a file didn’t download, and when it is gone for good (#125)', async () => {
    const { api } = await setUp([BACKEND]);
    const answers = ['offline', 'ok', 'gone'];
    const saved = vi.fn();
    vi.spyOn(await import('../src/lib/save-file.ts'), 'saveFile').mockImplementation(saved);
    const real = api.request.bind(api);
    renderPage({
      ...api,
      request: (async (method: ApiMethod, path: `/${string}`, body?: unknown) => {
        if (path.startsWith('/me/applications')) {
          const page = await real<{ jobs: Matches['jobs'] }>(method, path, body);
          return { ...page, jobs: page.jobs.map((job) => ({ ...job, appliedResumeId: 'gone' })) };
        }
        if (path === '/me/tailorings/gone') {
          // Offline, then read, then gone for good.
          const now = answers.shift();
          if (now === 'ok')
            return { downloads: { pdf: 'blob:x', docx: 'blob:y' }, fileName: 'x.pdf' };
          throw now === 'offline'
            ? new ApiError('offline')
            : new ApiError('not-found', { status: 404 });
        }
        return real(method, path, body);
      }) as FakeApi['request'],
    });
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    fireEvent.click(
      await table().findByRole('button', { name: `Résumé sent to Acme for ${BACKEND} (PDF)` }),
    );
    await waitFor(() =>
      expect(failure()).toBe(`The résumé for ${BACKEND} at Acme didn’t download. Try again.`),
    );
    // Read the next time: the file is saved and the alert is over.
    const resume = () =>
      table().getByRole('button', { name: `Résumé sent to Acme for ${BACKEND} (PDF)` });
    fireEvent.click(resume());
    await waitFor(() => expect(saved).toHaveBeenCalledWith('blob:x', 'x.pdf'));
    expect(failure()).toBe('');
    await waitFor(() => expect(said()).toBe(`The résumé for ${BACKEND} at Acme downloaded.`));
    // Gone for good (deleted before applications kept their versions): said so, no Try again.
    fireEvent.click(
      table().getByRole('button', { name: `Résumé sent to Acme for ${BACKEND} (PDF)` }),
    );
    await waitFor(() =>
      expect(failure()).toBe(`The résumé for ${BACKEND} at Acme is no longer available.`),
    );
  });

  it('says Not recorded for an application with no tailored résumé or letter then (#125)', async () => {
    const { api } = await setUp([BACKEND]);
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    expect(table().getByText('Not saved')).toBeTruthy();
  });

  it('saves a stage chosen, says so, and keeps the row in its place', async () => {
    const { api } = await setUp([BACKEND, PLATFORM]);
    const put = vi.spyOn(api, 'request');
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    stageOf(BACKEND).focus();
    choose(BACKEND, 'interviewing');
    // The choice shows while it saves.
    expect(stageOf(BACKEND).value).toBe('interviewing');
    await waitFor(() => expect(said()).toBe('Senior Backend Engineer at Acme: Interviewing.'));
    expect(put).toHaveBeenCalledWith('PUT', expect.stringMatching(/\/stage$/), {
      stage: 'interviewing',
      from: 'applied',
    });
    expect(stageOf(BACKEND).value).toBe('interviewing');
    expect(document.activeElement).toBe(stageOf(BACKEND));
    expect(rowTitles()).toEqual([PLATFORM, BACKEND]);
    // The next change starts from the stage saved.
    choose(BACKEND, 'offer');
    await waitFor(() => expect(said()).toBe('Senior Backend Engineer at Acme: Offer.'));
    expect(put).toHaveBeenLastCalledWith('PUT', expect.stringMatching(/\/stage$/), {
      stage: 'offer',
      from: 'interviewing',
    });
  });

  it('saves choices made while one saves after it, only the newest (arrow keys on a closed select)', async () => {
    const { api } = await setUp([BACKEND]);
    const request = api.request.bind(api);
    let release = () => {};
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') await new Promise<void>((done) => (release = done));
      return request(method, path, body);
    });
    const puts = () => spy.mock.calls.filter(([method]) => method === 'PUT').map((call) => call[2]);
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    // Down, down, down: each step is a change.
    choose(BACKEND, 'interviewing');
    choose(BACKEND, 'offer');
    choose(BACKEND, 'rejected');
    // The newest shows; only the first is on its way.
    expect(stageOf(BACKEND).value).toBe('rejected');
    expect(puts()).toEqual([{ stage: 'interviewing', from: 'applied' }]);
    release();
    // Then the newest, from the stage just saved.
    await waitFor(() =>
      expect(puts()).toEqual([
        { stage: 'interviewing', from: 'applied' },
        { stage: 'rejected', from: 'interviewing' },
      ]),
    );
    release();
    await waitFor(() => expect(said()).toBe('Senior Backend Engineer at Acme: Rejected.'));
    expect(stageOf(BACKEND).value).toBe('rejected');
    expect(puts()).toHaveLength(2);
  });

  it('says when a stage didn’t save, and shows the stage as it was', async () => {
    const { api } = await setUp([BACKEND]);
    const request = api.request.bind(api);
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('offline');
      return request(method, path, body);
    });
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    choose(BACKEND, 'offer');
    await waitFor(() =>
      expect(failure()).toBe(
        'You’re offline, so the stage for Senior Backend Engineer at Acme didn’t save. Try again once you’re back online.',
      ),
    );
    expect(stageOf(BACKEND).value).toBe('applied');
    spy.mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    choose(BACKEND, 'offer');
    await waitFor(() =>
      expect(failure()).toBe(
        'The stage for Senior Backend Engineer at Acme didn’t save. Try again.',
      ),
    );
    // Tried again, it saves, and the failure goes.
    spy.mockImplementation(request);
    choose(BACKEND, 'offer');
    await waitFor(() => expect(stageOf(BACKEND).value).toBe('offer'));
    await waitFor(() => expect(failure()).toBe(''));
  });

  it('shows a job changed elsewhere as it is now, never overwriting it', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM]);
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    // Another tab moved it on meanwhile.
    await api.request('PUT', `/me/jobs/${byTitle.get(BACKEND)?.jobId}/stage`, {
      stage: 'rejected',
      from: 'applied',
    });
    choose(BACKEND, 'interviewing');
    await waitFor(() =>
      expect(failure()).toBe(
        'Senior Backend Engineer at Acme was changed elsewhere. It shows as it is now.',
      ),
    );
    await waitFor(() => expect(stageOf(BACKEND).value).toBe('rejected'));
  });

  it('never lets a read that was on its way undo a stage saved here', async () => {
    const { api } = await setUp([BACKEND]);
    const request = api.request.bind(api);
    const queries = renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    // A read of the list starts before the save, and ends after it with the list as it was.
    const before = await request('GET', '/me/applications?limit=50');
    let release = () => {};
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'GET') {
        await new Promise<void>((done) => (release = done));
        return before;
      }
      return request(method, path, body);
    });
    const reading = queries.refetchQueries();
    choose(BACKEND, 'offer');
    await waitFor(() => expect(said()).toBe('Senior Backend Engineer at Acme: Offer.'));
    release();
    await reading;
    expect(stageOf(BACKEND).value).toBe('offer');
  });

  it('says a choice again even in the same words as the last one', async () => {
    const { api } = await setUp([BACKEND]);
    const request = api.request.bind(api);
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    choose(BACKEND, 'offer');
    await waitFor(() => expect(said()).toBe('Senior Backend Engineer at Acme: Offer.'));
    // What the status line holds from here on.
    const line = document.getElementById('applications-said') as HTMLElement;
    const seen: (string | null)[] = [];
    const watch = new MutationObserver(() => seen.push(line.textContent));
    watch.observe(line, { childList: true, characterData: true, subtree: true });
    // Up and back down again while the first step saves: it ends on the same words.
    let release = () => {};
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') await new Promise<void>((done) => (release = done));
      return request(method, path, body);
    });
    choose(BACKEND, 'interviewing');
    choose(BACKEND, 'offer');
    // Each save let through as it comes (two: interviewing, then offer); the line empties, then
    // says the same words again, so they are read out.
    await waitFor(() => {
      release();
      expect(seen).toEqual(['', 'Senior Backend Engineer at Acme: Offer.']);
    });
    watch.disconnect();
  });

  it('shows a stage saved here on coming back to the tab, before the list is read again', async () => {
    const { api } = await setUp([BACKEND]);
    const queries = renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    choose(BACKEND, 'offer');
    await waitFor(() => expect(said()).toBe('Senior Backend Engineer at Acme: Offer.'));
    cleanup();
    // Back on the tab: its read again is held; the cached list already has the stage saved.
    vi.spyOn(api, 'request').mockImplementation(() => new Promise(() => {}));
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={api}>
          <ApplicationsPage />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    expect(stageOf(BACKEND).value).toBe('offer');
  });

  it('reads the list again after a change found elsewhere, even with More applications on its way', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM]);
    const request = api.request.bind(api);
    let releaseMore = () => {};
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (String(path).includes('cursor=')) {
        await new Promise<void>((done) => (releaseMore = done));
      }
      return request(method, path, body);
    });
    renderPage(api, 1);
    await screen.findByRole('button', { name: /^Platform Engineer/ });
    fireEvent.click(screen.getByRole('button', { name: 'More applications' }));
    // Another tab moves Platform on meanwhile; this one then tries to.
    await request('PUT', `/me/jobs/${byTitle.get(PLATFORM)?.jobId}/stage`, {
      stage: 'withdrawn',
      from: 'applied',
    });
    const reads = () => spy.mock.calls.filter(([method]) => method === 'GET').length;
    choose(PLATFORM, 'interviewing');
    await waitFor(() =>
      expect(failure()).toBe(
        'Platform Engineer, Developer Experience at Acme was changed elsewhere. It shows as it is now.',
      ),
    );
    const before = reads();
    // The next page comes; then the list is read again, as it is now.
    await waitFor(() => {
      releaseMore();
      expect(reads()).toBeGreaterThan(before);
    });
    await waitFor(() => {
      releaseMore();
      expect(stageOf(PLATFORM).value).toBe('withdrawn');
    });
  });

  it('hands the focus to the heading when a job read again has left (undone elsewhere)', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM]);
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    await api.request('PUT', `/me/jobs/${byTitle.get(BACKEND)?.jobId}/stage`, {
      stage: 'new',
      from: 'applied',
    });
    stageOf(BACKEND).focus();
    choose(BACKEND, 'interviewing');
    await waitFor(() => expect(rowTitles()).toEqual([PLATFORM]));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 2, name: 'Your applications' }),
      ),
    );
  });

  it('reads more a page at a time, moving the focus to the first new job', async () => {
    const { api } = await setUp([BACKEND, PLATFORM, STAFF]);
    renderPage(api, 2);
    await screen.findByRole('button', { name: /^Platform Engineer/ });
    expect(rowTitles()).toEqual([STAFF, PLATFORM]);
    const more = screen.getByRole('button', { name: 'More applications' });
    more.focus();
    fireEvent.click(more);
    await waitFor(() => expect(rowTitles()).toEqual([STAFF, PLATFORM, BACKEND]));
    await waitFor(() =>
      expect(document.activeElement).toBe(table().getByRole('button', { name: BACKEND })),
    );
    expect(screen.queryByRole('button', { name: 'More applications' })).toBeNull();
  });

  it('says when more didn’t load', async () => {
    const { api } = await setUp([BACKEND, PLATFORM, STAFF]);
    const request = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (String(path).includes('cursor=')) throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    renderPage(api, 2);
    fireEvent.click(await screen.findByRole('button', { name: 'More applications' }));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('alert')
          .some(
            (alert) =>
              alert.textContent ===
              'More applications didn’t load. Press More applications to try again.',
          ),
      ).toBe(true),
    );
    expect(rowTitles()).toEqual([STAFF, PLATFORM]);
  });
});

describe('Applications’ header (#121 slice 6)', () => {
  it('is compact: its title and one line, no eyebrow (the tab names it)', () => {
    renderPage(createFakeApi({ delay: 0 }));
    const title = screen.getByRole('heading', { level: 1, name: 'Every job you’ve applied to.' });
    expect(title.previousElementSibling).toBeNull();
  });
});

describe('a row opens its job (#121 slice 7)', () => {
  it('opens the job over the table at its own address, and Close hands the focus back', async () => {
    const { api } = await setUp([BACKEND, PLATFORM]);
    renderPage(api);
    const title = await screen.findByRole('button', { name: BACKEND });
    title.focus();
    fireEvent.click(title);
    const pane = within(await screen.findByRole('dialog', { name: BACKEND }));
    expect(window.location.pathname).toMatch(/^\/applications\/[^/]+$/);
    expect(title.getAttribute('aria-expanded')).toBe('true');
    // Applied already: its header says when, in place of applying.
    expect(pane.getByText('You applied on Nov 25, 2026.')).toBeTruthy();
    expect(pane.queryByRole('link', { name: 'Apply on the employer’s site' })).toBeNull();
    // The same pane as in Matches: the score block, the résumé and letter, the posting.
    expect(
      pane.getByRole('region', { name: /^Your résumé( covers .*)?$|^Résumé not/ }),
    ).toBeTruthy();
    expect(await pane.findByRole('region', { name: 'Your résumé for Acme' })).toBeTruthy();
    expect(pane.getByRole('region', { name: 'Cover letter' })).toBeTruthy();
    expect(pane.getByText('Back to Applications')).toBeTruthy();
    // The posting, from its pane (the row no longer links to it).
    const posting = await pane.findByRole('link', { name: /^Open the posting/ });
    expect(posting.getAttribute('href')).toBe('https://boards.greenhouse.io/acme/jobs/1');
    expect(posting.getAttribute('target')).toBe('_blank');
    expect(posting.getAttribute('rel')).toBe('noopener noreferrer');
    fireEvent.click(pane.getByRole('button', { name: /Close/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname).toBe('/applications');
    await waitFor(() => expect(document.activeElement).toBe(title));
  });

  it('opens a job from a link to its address', async () => {
    const { api, byTitle } = await setUp([BACKEND]);
    window.history.replaceState(null, '', `/applications/${byTitle.get(BACKEND)?.jobId}`);
    renderPage(api);
    expect(await screen.findByRole('dialog', { name: BACKEND })).toBeTruthy();
  });

  it('opens a job older than the pages read, from a link (read on its own)', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM]);
    // Backend was applied to first: with one job a page, it isn't among the rows read.
    window.history.replaceState(null, '', `/applications/${byTitle.get(BACKEND)?.jobId}`);
    renderPage(api, 1);
    await screen.findByRole('button', { name: PLATFORM });
    expect(screen.queryByRole('button', { name: BACKEND })).toBeNull();
    const pane = within(await screen.findByRole('dialog', { name: BACKEND }));
    expect(pane.getByText('You applied on Nov 25, 2026.')).toBeTruthy();
  });

  it('a link to a job applied to since Applications was read waits for the fresh list (round 2)', async () => {
    const { api, byTitle } = await setUp([PLATFORM]);
    const queries = renderPage(api);
    await screen.findByRole('button', { name: PLATFORM });
    cleanup();
    // Applied to meanwhile (in Matches); the list kept from before doesn't have it.
    const id = byTitle.get(BACKEND)?.jobId;
    await api.request('PUT', `/me/jobs/${id}/stage`, { stage: 'applied', from: 'new' });
    window.history.replaceState(null, '', `/applications/${id}`);
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={api}>
          <ApplicationsPage />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('dialog', { name: BACKEND })).toBeTruthy();
    expect(window.location.pathname).toBe(`/applications/${id}`);
  });

  it('keeps a job read on its own open while Applications is read again (round 3)', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM]);
    window.history.replaceState(null, '', `/applications/${byTitle.get(BACKEND)?.jobId}`);
    const queries = renderPage(api, 1);
    await screen.findByRole('dialog', { name: BACKEND });
    // The list read again, held: the job stays open all the while.
    let answer: (() => void) | undefined;
    const held = new Promise<void>((done) => {
      answer = done;
    });
    const read = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'GET' && path.startsWith('/me/applications')) await held;
      return read(method, path, body);
    });
    void queries.refetchQueries({ queryKey: ['applications'] });
    await waitFor(() => expect(queries.isFetching({ queryKey: ['applications'] })).toBe(1));
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.queryByRole('dialog', { name: BACKEND })).not.toBeNull();
    await act(async () => answer?.());
    expect(screen.getByRole('dialog', { name: BACKEND })).toBeTruthy();
  });

  it('keeps the address and says so when a linked job’s own read fails (round 3)', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM]);
    const id = byTitle.get(BACKEND)?.jobId;
    const read = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'GET' && path === `/me/jobs/${id}`) {
        throw new ApiError('server', { status: 503 });
      }
      return read(method, path, body);
    });
    window.history.replaceState(null, '', `/applications/${id}`);
    renderPage(api, 1);
    expect(await screen.findByText('That application didn’t load.')).toBeTruthy();
    expect(window.location.pathname).toBe(`/applications/${id}`);
  });

  it('just shows Applications for a link to a job not among them, at its own address', async () => {
    const { api } = await setUp([BACKEND]);
    window.history.replaceState(null, '', '/applications/not-one-of-them');
    renderPage(api);
    await screen.findByRole('button', { name: BACKEND });
    expect(screen.queryByRole('dialog')).toBeNull();
    // Not left naming it: a later read (More applications) never opens it unasked.
    await waitFor(() => expect(window.location.pathname).toBe('/applications'));
  });
});
