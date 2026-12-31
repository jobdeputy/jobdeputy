import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationsPage } from '../src/components/jobs/applications-page.tsx';
import { dayShort } from '../src/components/jobs/job-text.ts';
import { ApiError, type ApiMethod } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { Matches } from '../src/lib/api/jobs.ts';
import { ApplicationNotesContext } from '../src/lib/application-notes.ts';
import { ChatContext } from '../src/lib/chat/service.ts';
import { navigate } from '../src/lib/router.ts';
import { readOut } from './facts-read.ts';

/** #1213: the site has no chat, so no interview practice, as in prod. */
const noChat = async () => null;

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

/** Holds each read past the first page until `release`; `reads` counts them. */
function holdPages(api: FakeApi) {
  const request = api.request.bind(api);
  let release = () => {};
  let reads = 0;
  vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
    if (String(path).includes('cursor=')) {
      reads += 1;
      await new Promise<void>((done) => (release = done));
    }
    return request(method, path, body);
  });
  return { release: () => release(), reads: () => reads };
}

function renderPage(api: FakeApi, pageSize?: number) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <ChatContext.Provider value={noChat}>
          <ApplicationNotesContext.Provider value={false}>
            <ApplicationsPage pageSize={pageSize} />
          </ApplicationNotesContext.Provider>
        </ChatContext.Provider>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  return queries;
}

const said = () => document.getElementById('applications-said')?.textContent;
const failure = () => document.getElementById('applications-failure')?.textContent;
const list = () => within(screen.getByRole('region', { name: 'Your applications' }));
const card = (title: string) => within(screen.getByRole('article', { name: title }));
const NAMES = {
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
} as const;
type Stage = keyof typeof NAMES;
/** The button that sets a job's stage, by its own full name. */
const step = (title: string, stage: Stage) =>
  screen.getByRole('button', { name: `${NAMES[stage]}: stage for ${title} at Acme` });
/** The stage marked as the current one (exactly one is). */
const stageOf = (title: string) => {
  const steps = within(screen.getByRole('group', { name: `Stage for ${title} at Acme` }));
  const current = steps
    .getAllByRole('button')
    .filter((each) => each.getAttribute('aria-current') === 'step');
  expect(current).toHaveLength(1);
  return (Object.keys(NAMES) as Stage[]).find((stage) => current[0] === step(title, stage));
};
const choose = (title: string, stage: Stage) => fireEvent.click(step(title, stage));
const undoButton = (title: string) =>
  screen.queryByRole('button', { name: `Undo: ${title} at Acme` });
const titles = () =>
  screen
    .queryAllByRole('article')
    .map((each) => within(each).getAllByRole('button')[0]?.textContent);
/** The groups shown, each heading with its count, and the titles under it. */
const groups = () => {
  const found: Record<string, (string | null | undefined)[]> = {};
  let at = '';
  for (const each of document.querySelectorAll('h3, article')) {
    if (each.tagName === 'H3') {
      at = each.textContent ?? '';
      found[at] = [];
    } else found[at]?.push(each.querySelector('h4')?.textContent);
  }
  return found;
};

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
    expect(titles()).toEqual([PLATFORM, BACKEND]);
    // #121: the title opens the job over the table (the posting is in its pane).
    const link = list().getByRole('button', { name: BACKEND });
    expect(link.getAttribute('aria-haspopup')).toBe('dialog');
    const row = card(BACKEND);
    // #1095: the dot between them isn't read out; a pause is.
    const line = screen.getByRole('article', { name: BACKEND }).querySelector('p');
    expect(readOut(line)).toBe('Acme, Applied Nov 25, 2026');
    expect(row.getByText('Nov 25, 2026').getAttribute('dateTime')).toBe('2026-11-25T15:01:00.000Z');
    expect(stageOf(BACKEND)).toBe('applied');
    // Every stage is one press away, each named with its job (#850).
    const steps = within(row.getByRole('group', { name: `Stage for ${BACKEND} at Acme` }));
    expect(steps.getAllByRole('button').map((each) => each.getAttribute('aria-label'))).toEqual(
      Object.values(NAMES).map((name) => `${name}: stage for ${BACKEND} at Acme`),
    );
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
    const resume = await list().findByRole('button', {
      name: `Résumé sent to Acme for ${BACKEND} (PDF)`,
    });
    expect(resume.textContent).toBe('Résumé');
    const letter = list().getByRole('button', {
      name: `Cover letter sent to Acme for ${BACKEND} (PDF)`,
    });
    const platform = card(PLATFORM);
    // The company's résumé covered its top jobs; the letter was written for Backend only.
    const files = platform.getAllByRole('button', { name: / sent to Acme for |what you sent/ });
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
      await list().findByRole('button', { name: `Change what you sent to Acme for ${BACKEND}` }),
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
    await waitFor(() => expect(list().getByText('Résumé sent: not saved')).toBeTruthy());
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
      list().getByRole('button', { name: `Change what you sent to Acme for ${BACKEND}` }),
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
      list().getByRole('button', { name: `Change what you sent to Acme for ${BACKEND}` }),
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
      await list().findByRole('button', { name: `Résumé sent to Acme for ${BACKEND} (PDF)` }),
    );
    await waitFor(() =>
      expect(failure()).toBe(`The résumé for ${BACKEND} at Acme didn’t download. Try again.`),
    );
    // Read the next time: the file is saved and the alert is over.
    const resume = () =>
      list().getByRole('button', { name: `Résumé sent to Acme for ${BACKEND} (PDF)` });
    fireEvent.click(resume());
    await waitFor(() => expect(saved).toHaveBeenCalledWith('blob:x', 'x.pdf'));
    expect(failure()).toBe('');
    await waitFor(() => expect(said()).toBe(`The résumé for ${BACKEND} at Acme downloaded.`));
    // Gone for good (deleted before applications kept their versions): said so, no Try again.
    fireEvent.click(
      list().getByRole('button', { name: `Résumé sent to Acme for ${BACKEND} (PDF)` }),
    );
    await waitFor(() =>
      expect(failure()).toBe(`The résumé for ${BACKEND} at Acme is no longer available.`),
    );
  });

  it('says so for an application with no tailored résumé or letter then (#125)', async () => {
    const { api } = await setUp([BACKEND]);
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    expect(list().getByText('Résumé sent: not saved')).toBeTruthy();
  });

  it('saves a stage chosen, says so, and keeps the card in its place', async () => {
    const { api } = await setUp([BACKEND, PLATFORM]);
    const put = vi.spyOn(api, 'request');
    renderPage(api);
    await screen.findByRole('button', { name: /^Senior Backend Engineer/ });
    step(BACKEND, 'interviewing').focus();
    choose(BACKEND, 'interviewing');
    // The choice shows while it saves.
    expect(stageOf(BACKEND)).toBe('interviewing');
    await waitFor(() => expect(said()).toBe('Senior Backend Engineer at Acme: Interviewing.'));
    expect(put).toHaveBeenCalledWith('PUT', expect.stringMatching(/\/stage$/), {
      stage: 'interviewing',
      from: 'applied',
    });
    expect(stageOf(BACKEND)).toBe('interviewing');
    expect(document.activeElement).toBe(step(BACKEND, 'interviewing'));
    expect(titles()).toEqual([PLATFORM, BACKEND]);
    // The next change starts from the stage saved.
    choose(BACKEND, 'offer');
    await waitFor(() => expect(said()).toBe('Senior Backend Engineer at Acme: Offer.'));
    expect(put).toHaveBeenLastCalledWith('PUT', expect.stringMatching(/\/stage$/), {
      stage: 'offer',
      from: 'interviewing',
    });
  });

  it('saves choices made while one saves after it, only the newest (quick presses)', async () => {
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
    choose(BACKEND, 'interviewing');
    choose(BACKEND, 'offer');
    choose(BACKEND, 'rejected');
    // The newest shows; only the first is on its way.
    expect(stageOf(BACKEND)).toBe('rejected');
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
    expect(stageOf(BACKEND)).toBe('rejected');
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
    expect(stageOf(BACKEND)).toBe('applied');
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
    await waitFor(() => expect(stageOf(BACKEND)).toBe('offer'));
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
    await waitFor(() => expect(stageOf(BACKEND)).toBe('rejected'));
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
    expect(stageOf(BACKEND)).toBe('offer');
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
          <ChatContext.Provider value={noChat}>
            <ApplicationNotesContext.Provider value={false}>
              <ApplicationsPage />
            </ApplicationNotesContext.Provider>
          </ChatContext.Provider>
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    expect(stageOf(BACKEND)).toBe('offer');
  });

  it('reads the list again after a change found elsewhere, even with the next page on its way', async () => {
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
      expect(stageOf(PLATFORM)).toBe('withdrawn');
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
    step(BACKEND, 'interviewing').focus();
    choose(BACKEND, 'interviewing');
    await waitFor(() => expect(titles()).toEqual([PLATFORM]));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 2, name: 'Your applications' }),
      ),
    );
  });

  it('reads the rest by itself, a page at a time, and never moves the focus (#869)', async () => {
    const { api } = await setUp([BACKEND, PLATFORM, STAFF]);
    const { release, reads } = holdPages(api);
    renderPage(api, 1);
    const first = await screen.findByRole('button', { name: STAFF });
    expect(titles()).toEqual([STAFF]);
    expect(await screen.findByText('Loading the rest…')).toBeTruthy();
    first.focus();
    await waitFor(() => expect(reads()).toBe(1));
    release();
    await waitFor(() => expect(titles()).toEqual([STAFF, PLATFORM]));
    // The next page only once this one is here.
    await waitFor(() => expect(reads()).toBe(2));
    release();
    await waitFor(() => expect(titles()).toEqual([STAFF, PLATFORM, BACKEND]));
    expect(screen.queryByText('Loading the rest…')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More applications' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: STAFF }));
    expect(reads()).toBe(2);
  });

  it('downloads the list as a file made here, and says so (#1038)', async () => {
    const { api } = await setUp([BACKEND, PLATFORM]);
    const saved = vi.fn();
    vi.spyOn(await import('../src/lib/save-file.ts'), 'saveBlob').mockImplementation(saved);
    renderPage(api);
    await screen.findByRole('article', { name: BACKEND });
    // Late on the 24th in UTC's next day: the file has the day it is here (New York).
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-25T03:00:00Z'));
    // A stage set here is in the file.
    choose(BACKEND, 'interviewing');
    await waitFor(() => expect(said()).toBe(`${BACKEND} at Acme: Interviewing.`));
    const request = vi.spyOn(api, 'request');
    fireEvent.click(screen.getByRole('button', { name: 'Download my applications' }));
    expect(request).not.toHaveBeenCalled();
    expect(saved).toHaveBeenCalledOnce();
    const [file, name] = saved.mock.calls[0] as [Blob, string];
    expect(name).toBe('jobdeputy-applications-2026-12-24.csv');
    const rows = (await file.text()).split('\r\n');
    expect(rows).toHaveLength(4);
    expect(rows[1]).toContain(`Acme,"${PLATFORM}",`);
    expect(rows[2]).toContain(`Acme,${BACKEND},`);
    expect(rows[2]).toContain(',Interviewing,2026-11-25,');
    await waitFor(() => expect(said()).toBe('Your download has started.'));
  });

  it('has no download with no applications (#1038)', async () => {
    const { api } = await setUp([]);
    renderPage(api);
    await screen.findByText('No applications yet');
    expect(screen.queryByRole('button', { name: 'Download my applications' })).toBeNull();
  });

  it('waits for every application before a download, and says why (#1038)', async () => {
    const { api } = await setUp([BACKEND, PLATFORM, STAFF]);
    const { release, reads } = holdPages(api);
    const saved = vi.fn();
    vi.spyOn(await import('../src/lib/save-file.ts'), 'saveBlob').mockImplementation(saved);
    renderPage(api, 2);
    const button = await screen.findByRole('button', { name: 'Download my applications' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const why = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent).toBe('You can download once the rest have loaded.');
    fireEvent.click(button);
    expect(saved).not.toHaveBeenCalled();
    await waitFor(() => expect(reads()).toBe(1));
    release();
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBeNull());
    expect(button.getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(button);
    const [file] = saved.mock.calls[0] as [Blob];
    // The heading row, three applications, and the end of the last line.
    expect((await file.text()).split('\r\n')).toHaveLength(5);
  });

  it('keeps what loaded when a later page fails, and Try again reads the rest (#869)', async () => {
    const { api } = await setUp([BACKEND, PLATFORM, STAFF]);
    const request = api.request.bind(api);
    let down = true;
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (down && String(path).includes('cursor=')) throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    renderPage(api, 2);
    expect(await screen.findByText('The rest of your applications didn’t load.')).toBeTruthy();
    expect(titles()).toEqual([STAFF, PLATFORM]);
    expect(groups()).toEqual({ 'Needs you 2+': [STAFF, PLATFORM] });
    // It waits for Try again: a failing page is not asked for over and over.
    const asked = spy.mock.calls.length;
    await new Promise((done) => setTimeout(done, 50));
    expect(spy.mock.calls.length).toBe(asked);
    down = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(groups()).toEqual({ 'Needs you 3': [STAFF, PLATFORM, BACKEND] }));
    expect(screen.queryByText('The rest of your applications didn’t load.')).toBeNull();
  });

  it('stops at a cursor that leads back to the same page', async () => {
    const { api } = await setUp([BACKEND, PLATFORM]);
    const request = api.request.bind(api);
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await request<object>(method, path, body);
      return (
        String(path).includes('/me/applications') ? { ...answer, nextCursor: 'same' } : answer
      ) as never;
    });
    renderPage(api, 1);
    await screen.findByRole('button', { name: /^Platform Engineer/ });
    await waitFor(() => expect(screen.queryByText('Loading the rest…')).toBeNull());
    expect(spy.mock.calls.length).toBe(2);
  });
});

describe('what is next for each application (#850)', () => {
  const DAY = 86_400_000;
  /** Applied `days` ago (the page itself is on the real clock). */
  const ago = (days: number) => ({ now: Date.now() - days * DAY });
  const followUp = (api: FakeApi, jobId: string | undefined, on: string) =>
    api.request('PUT', `/me/jobs/${jobId}/follow-up`, { on, contact: null, savedAt: null });
  const move = (api: FakeApi, jobId: string | undefined, stage: Stage) =>
    api.request('PUT', `/me/jobs/${jobId}/stage`, { stage, from: 'applied' });

  it('groups them: Needs you, Waiting, Closed, each with its count', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM, STAFF], ago(8));
    await followUp(api, byTitle.get(PLATFORM)?.jobId, '2099-01-15');
    await move(api, byTitle.get(STAFF)?.jobId, 'rejected');
    renderPage(api);
    await screen.findByRole('article', { name: BACKEND });
    expect(groups()).toEqual({
      'Needs you 1': [BACKEND],
      'Waiting 1': [PLATFORM],
      'Closed 1': [STAFF],
    });
  });

  it('leaves out an empty group, and says a count is not all while more is read', async () => {
    const { api } = await setUp([BACKEND, PLATFORM, STAFF], ago(1));
    const { release } = holdPages(api);
    renderPage(api, 2);
    await screen.findByRole('article', { name: STAFF });
    expect(groups()).toEqual({ 'Waiting 2+': [STAFF, PLATFORM] });
    await waitFor(() => {
      release();
      expect(groups()).toEqual({ 'Waiting 3': [STAFF, PLATFORM, BACKEND] });
    });
  });

  it('shows a due follow-up on an old application, past the first page, without a press (#869)', async () => {
    const clock = ago(8);
    const { api, byTitle } = await setUp([BACKEND, PLATFORM, STAFF], clock);
    // The two newest can wait; the oldest, on the last page, is due.
    await followUp(api, byTitle.get(STAFF)?.jobId, '2099-01-15');
    await followUp(api, byTitle.get(PLATFORM)?.jobId, '2099-01-15');
    renderPage(api, 1);
    await waitFor(() =>
      expect(groups()).toEqual({ 'Needs you 1': [BACKEND], 'Waiting 2': [STAFF, PLATFORM] }),
    );
  });

  it('a follow-up due: Follow up today opens the job at its follow-up, and Close comes back', async () => {
    const { api } = await setUp([BACKEND], ago(8));
    renderPage(api);
    const next = await screen.findByRole('button', {
      name: `Follow up today: ${BACKEND} at Acme`,
    });
    expect(next.textContent).toBe('Follow up today');
    fireEvent.click(next);
    const pane = within(await screen.findByRole('dialog', { name: BACKEND }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        pane.getByRole('heading', { name: 'Follow-up and contact' }),
      ),
    );
    fireEvent.click(pane.getByRole('button', { name: /Close/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(next));
  });

  it('a follow-up ahead: its day, with the year only when it is another one', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM], ago(0));
    await followUp(api, byTitle.get(PLATFORM)?.jobId, '2099-01-15');
    renderPage(api);
    await screen.findByRole('article', { name: BACKEND });
    expect(card(BACKEND).getByText(/^Follow up on [A-Z][a-z]{2} \d{1,2}(, \d{4})?$/)).toBeTruthy();
    expect(card(PLATFORM).getByText('Follow up on Jan 15, 2099')).toBeTruthy();
    expect(dayShort(`${new Date().getFullYear()}-12-02`)).toBe('Dec 2');
  });

  it('no reminder, interviewing, an offer, closed: each its own words, or none', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM, STAFF], ago(8));
    await followUp(api, byTitle.get(BACKEND)?.jobId, 'none');
    await move(api, byTitle.get(PLATFORM)?.jobId, 'interviewing');
    await move(api, byTitle.get(STAFF)?.jobId, 'offer');
    renderPage(api);
    await screen.findByRole('article', { name: BACKEND });
    const heard = 'Heard back? Update the stage';
    const offer = 'Reply to the offer when you’re ready';
    expect(card(BACKEND).getByText(heard)).toBeTruthy();
    expect(card(PLATFORM).getByText(heard)).toBeTruthy();
    expect(card(STAFF).getByText(offer)).toBeTruthy();
    for (const stage of ['rejected', 'withdrawn'] as const) {
      choose(STAFF, stage);
      await waitFor(() => expect(groups()).toHaveProperty('Closed 1', [STAFF]));
      expect(card(STAFF).queryByText(/Follow up|Heard back|offer when/)).toBeNull();
      await waitFor(() => expect(said()).toBe(`${STAFF} at Acme: ${NAMES[stage]}.`));
    }
  });

  it('a stage pressed moves its card, the focus with it; Undo puts it back', async () => {
    const { api } = await setUp([BACKEND, PLATFORM], ago(8));
    const put = vi.spyOn(api, 'request');
    renderPage(api);
    await screen.findByRole('article', { name: BACKEND });
    // The first in the list, so its own node is what has to move.
    step(PLATFORM, 'rejected').focus();
    choose(PLATFORM, 'rejected');
    await waitFor(() =>
      expect(groups()).toEqual({ 'Needs you 1': [BACKEND], 'Closed 1': [PLATFORM] }),
    );
    expect(document.activeElement).toBe(step(PLATFORM, 'rejected'));
    const undo = await screen.findByRole('button', { name: `Undo: ${PLATFORM} at Acme` });
    undo.focus();
    fireEvent.click(undo);
    await waitFor(() => expect(groups()).toEqual({ 'Needs you 2': [PLATFORM, BACKEND] }));
    expect(put).toHaveBeenLastCalledWith('PUT', expect.stringMatching(/\/stage$/), {
      stage: 'applied',
      from: 'rejected',
    });
    expect(undoButton(PLATFORM)).toBeNull();
    // Undo is gone: the card it was about has the focus.
    await waitFor(() => expect(document.activeElement).toBe(step(PLATFORM, 'applied')));
    await waitFor(() => expect(said()).toBe(`${PLATFORM} at Acme: Applied.`));
  });

  it('an Undo that didn’t save can be tried again; one changed elsewhere goes', async () => {
    const clock = { now: Date.parse('2026-11-25T15:00:00Z') };
    const { api, byTitle } = await setUp([BACKEND], clock);
    const request = api.request.bind(api);
    renderPage(api);
    await screen.findByRole('article', { name: BACKEND });
    choose(BACKEND, 'offer');
    await screen.findByRole('button', { name: `Undo: ${BACKEND} at Acme` });
    const spy = vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('server', { status: 500 });
      return request(method, path, body);
    });
    fireEvent.click(undoButton(BACKEND) as HTMLElement);
    await waitFor(() =>
      expect(failure()).toBe(`The stage for ${BACKEND} at Acme didn’t save. Try again.`),
    );
    expect(stageOf(BACKEND)).toBe('offer');
    spy.mockImplementation(request);
    // Another tab moves it on meanwhile: Undo is refused, never over it.
    clock.now += 60_000;
    await request('PUT', `/me/jobs/${byTitle.get(BACKEND)?.jobId}/stage`, {
      stage: 'withdrawn',
      from: 'offer',
    });
    await waitFor(() =>
      expect(undoButton(BACKEND)?.getAttribute('aria-disabled')).not.toBe('true'),
    );
    fireEvent.click(undoButton(BACKEND) as HTMLElement);
    await waitFor(() => expect(failure()).toMatch(/was changed elsewhere/));
    expect(undoButton(BACKEND)).toBeNull();
    await waitFor(() => expect(stageOf(BACKEND)).toBe('withdrawn'));
  });

  it('the line with Undo, and an alert, can be closed', async () => {
    const { api } = await setUp([BACKEND]);
    const request = api.request.bind(api);
    renderPage(api);
    await screen.findByRole('article', { name: BACKEND });
    choose(BACKEND, 'offer');
    await screen.findByRole('button', { name: `Undo: ${BACKEND} at Acme` });
    fireEvent.click(screen.getByRole('button', { name: 'Close this message' }));
    expect(undoButton(BACKEND)).toBeNull();
    expect(stageOf(BACKEND)).toBe('offer');
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'PUT') throw new ApiError('offline');
      return request(method, path, body);
    });
    choose(BACKEND, 'applied');
    await waitFor(() => expect(failure()).toMatch(/offline/));
    fireEvent.click(screen.getByRole('button', { name: 'Close this message' }));
    expect(failure()).toBe('');
  });
});

describe('Applications’ header (#121 slice 6)', () => {
  it('is compact: its title and one line, no eyebrow (the tab names it)', () => {
    renderPage(createFakeApi({ delay: 0 }));
    const title = screen.getByRole('heading', { level: 1, name: 'Every job you’ve applied to.' });
    expect(title.previousElementSibling).toBeNull();
  });
});

describe('a card opens its job (#121 slice 7)', () => {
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
    // Nothing left to do first: no main button (#854).
    expect(document.querySelectorAll('[role="dialog"] .bg-primary')).toHaveLength(0);
    // The same pane as in Matches: the score block, the résumé and letter, the posting.
    expect(pane.getByRole('heading', { level: 3, name: 'Fit: strong' })).toBeTruthy();
    // Its stage beside the date (#854).
    expect(pane.getByText('Applied', { exact: true })).toBeTruthy();
    expect(await pane.findByRole('region', { name: 'Your résumé for Acme' })).toBeTruthy();
    expect(pane.getByRole('region', { name: 'Cover letter' })).toBeTruthy();
    expect(pane.getByText('Back to Applications')).toBeTruthy();
    // The posting, from its pane (the card no longer links to it).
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
          <ChatContext.Provider value={noChat}>
            <ApplicationNotesContext.Provider value={false}>
              <ApplicationsPage />
            </ApplicationNotesContext.Provider>
          </ChatContext.Provider>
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
    // Not left naming it: a later read never opens it unasked.
    await waitFor(() => expect(window.location.pathname).toBe('/applications'));
  });

  it('shows one stage at a time from its tab, and All brings them all back (#1219)', async () => {
    const { api, byTitle } = await setUp([BACKEND, PLATFORM]);
    await api.request('PUT', `/me/jobs/${byTitle.get(BACKEND)?.jobId}/stage`, {
      stage: 'interviewing',
      from: 'applied',
    });
    window.history.replaceState(null, '', '/applications?stage=interviewing');
    renderPage(api);
    const tabs = within(await screen.findByRole('navigation', { name: 'Applications by stage' }));
    await waitFor(() => expect(titles()).toEqual([BACKEND]));
    expect(tabs.getByRole('link', { current: 'page' }).textContent).toBe('Interviewing1');
    // A press here never navigates (stayHere): go where the tab points, as it would.
    const go = (name: RegExp) =>
      act(() => navigate(tabs.getByRole('link', { name }).getAttribute('href') ?? ''));
    go(/^Awaiting a reply/);
    await waitFor(() => expect(titles()).toEqual([PLATFORM]));
    expect(window.location.search).toBe('?stage=awaiting');
    // A stage with none: said so, not as if there were no applications at all.
    go(/^Offers/);
    expect(await screen.findByText('No applications at this stage.')).toBeTruthy();
    expect(screen.queryByText('No applications yet')).toBeNull();
    expect(screen.getByRole('button', { name: 'Download my applications' })).toBeTruthy();
    go(/^All/);
    await waitFor(() => expect(titles()).toEqual([PLATFORM, BACKEND]));
    expect(window.location.search).toBe('');
  });
});
