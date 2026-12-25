import type { SkillAnswers } from '@jobdeputy/shared/skill-answers';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchesList } from '../src/components/jobs/matches-list.tsx';
import { ResumeMatch, RunWatcher } from '../src/components/jobs/tailor-section.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { type ApiClient, ApiContext, type ApiMethod } from '../src/lib/api/index.ts';
import { PENDING_DELAY_MS } from '../src/lib/use-delayed-pending.ts';

/** Links pressed here never navigate (happy-dom would follow them); their addresses are kept. */
let pressed: string[] = [];
/** The names pressed links save their file as (`download`). */
let savedAs: string[] = [];
function stayHere(event: MouseEvent) {
  const link = (event.target as Element | null)?.closest?.('a');
  if (!link) return;
  pressed.push(link.getAttribute('href') ?? '');
  if (link.hasAttribute('download')) savedAs.push(link.getAttribute('download') ?? '');
  event.preventDefault();
}

beforeEach(() => {
  // #121: an open job is in the address; each test starts on Matches with none open.
  window.history.replaceState(null, '', '/matches');
  pressed = [];
  savedAs = [];
  document.addEventListener('click', stayHere, true);
  // Wide: the pane beside the table (Tailwind's xl).
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: query === '(min-width: 80rem)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
});

afterEach(() => {
  document.removeEventListener('click', stayHere, true);
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const BACKEND = 'Senior Backend Engineer';
const PLATFORM = 'Platform Engineer, Developer Experience';

/** Acme's three jobs read (each stage of the fake's work `crawlMs` long, on a held clock). */
async function setUp({
  crawlMs = 0,
  wrap,
  autoApplyStreak,
}: {
  crawlMs?: number;
  wrap?: (api: ApiClient) => ApiClient;
  /** #249: a Claude grant with this clean streak (10 unlocks auto-apply). */
  autoApplyStreak?: number;
} = {}) {
  const clock = { now: Date.parse('2026-11-25T15:00:00Z') };
  const fake = createFakeApi({
    delay: 0,
    crawlMs,
    now: () => clock.now,
    ...(autoApplyStreak !== undefined ? { autoApplyStreak } : {}),
  });
  if (autoApplyStreak !== undefined) {
    await fake.request('POST', '/me/grants', { platform: 'claude', scopes: ['jobs:read'] });
  }
  await fake.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
  clock.now += 10 * crawlMs;
  const api = wrap ? wrap(fake) : fake;
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (shown: boolean) => (
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>{shown && <MatchesList version="v1" />}</ApiContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree(true));
  await screen.findByRole('button', { name: BACKEND });
  /** Matches left (another tab), then opened again, with the same cache. */
  const remount = async () => {
    view.rerender(tree(false));
    // Matches opened anew (from another tab): at its own address, no job open (#121).
    window.history.replaceState(null, '', '/matches');
    view.rerender(tree(true));
    await screen.findByRole('button', { name: BACKEND });
  };
  return { fake, clock, remount };
}

/** The open job's pane, once its versions are read (#854: its next step says how a run goes). */
async function openSection(title: string) {
  fireEvent.click(screen.getByRole('button', { name: title }));
  const pane = within(screen.getByRole('region', { name: title }));
  const region = await pane.findByRole('region', { name: 'Your résumé for Acme' });
  await waitFor(() => expect(region.getAttribute('aria-busy')).toBeNull());
  return pane;
}

/** #121: the ⋯ menu of the résumé card (Edit, Re-tailor). */
const MORE = 'More for this résumé';

/** #121: picks `item` from one of the résumé card's menus (Download, or ⋯). */
async function choose(section: ReturnType<typeof within>, menu: string, item: string) {
  fireEvent.keyDown(await section.findByRole('button', { name: menu }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

/** How much of the job the résumé covers, under the fit (#847), once there is one (#854). */
async function match() {
  return within(
    await screen.findByRole('region', { name: /^Your résumé covers |^Résumé not scored/ }),
  );
}

/** The Matches table's cell for a job, in a column. */
function cell(title: string, column: number) {
  // The table may be under the job's sheet (#121), hidden from the reader but there.
  const row = screen.getByRole('button', { name: title, hidden: true }).closest('tr');
  // What is read out: not the marks hidden from screen readers (#121: the dash).
  const td = row?.querySelectorAll('td')[column]?.cloneNode(true) as HTMLElement | undefined;
  for (const hidden of td?.querySelectorAll('[aria-hidden="true"]') ?? []) hidden.remove();
  return td?.textContent;
}

/** An API that answers `method path` with `answer` (or throws it), else as the fake. */
function answering(method: string, path: string, answer: () => unknown) {
  return (api: ApiClient): ApiClient => ({
    ...api,
    async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
      if (m === method && p.startsWith(path)) return answer() as T;
      return api.request<T>(m, p, body);
    },
  });
}

/** `method path` answers only after `ms`: long enough for a button to show its wait. */
function slow(method: string, path: string, ms: number) {
  return (api: ApiClient): ApiClient => ({
    ...api,
    async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
      if (m === method && p.startsWith(path)) {
        await new Promise((resolve) => setTimeout(resolve, ms));
      }
      return api.request<T>(m, p, body);
    },
  });
}

/**
 * #1154: presses a button once it takes a press. A button ignores presses while its own work runs,
 * and after a slow wait it keeps its waiting name for a moment longer (useDelayedPending's
 * minimum), so its new name is not there to read as soon as the work has saved.
 */
async function pressOnceFree(section: ReturnType<typeof within>, name: string) {
  const button = await waitFor(() => {
    const found = section.getByRole('button', { name });
    expect(found.getAttribute('aria-disabled')).toBeNull();
    return found;
  });
  fireEvent.click(button);
}

describe('tailoring in the job pane (#51 PR C)', () => {
  it('starts a run, follows it, then shows this job’s score and updates the Score column', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    const scoreColumn = screen
      .getAllByRole('columnheader')
      .findIndex((h) => /Résumé covers/.test(h.textContent ?? ''));
    expect(cell(BACKEND, scoreColumn)).toBe('Résumé not tailored yet');
    const section = await openSection(BACKEND);
    // #121: said once, at the pane's foot.
    const pane = within(screen.getByRole('region', { name: BACKEND }));
    expect(pane.getByText(/10 free tailored résumés and letters left this month/)).toBeTruthy();
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    // Followed while it works: the button waits, and says why.
    expect(await section.findByText('Getting your résumé ready…')).toBeTruthy();
    const again = section.getByRole('button', { name: 'Tailor résumé' });
    expect(again.getAttribute('aria-disabled')).toBe('true');
    expect(await pane.findByText(/9 free tailored résumés and letters left/)).toBeTruthy();
    // The fake's run ends 2 stages later; the next check (5 s) finds it ready.
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(await (await match()).findByText(/covers 86%/)).toBeTruthy();
    expect((await match()).getByText('Base résumé 61%')).toBeTruthy();
    expect((await match()).getByText('Ready to apply: 80% or more.')).toBeTruthy();
    expect(section.queryByText('Getting your résumé ready…')).toBeNull();
    expect(section.getByRole('button', { name: MORE })).toBeTruthy();
    // Matches is read again: the column has the scores now.
    await waitFor(() => expect(cell(BACKEND, scoreColumn)).toBe('86%'));
    expect(cell(PLATFORM, scoreColumn)).toBe('72%');
  });

  it('below 80%: warns, lists what is missing, and I have this saves the skill for a Re-tailor', async () => {
    const { fake } = await setUp();
    const section = await openSection(PLATFORM);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    expect(await (await match()).findByText(/covers 72%/)).toBeTruthy();
    expect((await match()).getByText(/Below 80%\. You can still apply\./)).toBeTruthy();
    expect(section.getByText('GraphQL')).toBeTruthy();
    // No profile saved yet: the skill can't be added, and the way there is given.
    fireEvent.click(section.getByRole('button', { name: 'I have this: Kafka' }));
    expect(
      await section.findByText('Save your profile first, then add skills to it.'),
    ).toBeTruthy();
    expect(section.getByRole('link', { name: 'Go to Profile' }).getAttribute('href')).toBe(
      '/profile',
    );
    await fake.request('PUT', '/me/profile', { version: 0, firstName: 'Sam', lastName: 'Example' });
    fireEvent.click(section.getByRole('button', { name: 'I have this: Kafka' }));
    expect(
      await section.findByText('Kafka was added to your profile. Re-tailor to use it.'),
    ).toBeTruthy();
    expect(section.queryByRole('button', { name: 'I have this: Kafka' })).toBeNull();
    fireEvent.click(section.getByRole('button', { name: 'See all 2' }));
    expect(section.getByText('Added')).toBeTruthy();
    expect(section.queryByText('Save your profile first, then add skills to it.')).toBeNull();
    const profile = await fake.request<{ skills: string[] }>('GET', '/me/profile');
    expect(profile.skills).toEqual(['Kafka']);
    // Re-tailor uses it: the score rises, and Kafka is no longer missing.
    await choose(section, MORE, 'Re-tailor');
    expect(await (await match()).findByText(/covers 78%/)).toBeTruthy();
    expect(section.queryByRole('button', { name: 'I have this: Kafka' })).toBeNull();
    expect(section.getByRole('button', { name: 'I have this: Terraform' })).toBeTruthy();
  });

  it('I’ll learn it and Not for me are asked once, can be undone, and never touch the profile (#614)', async () => {
    const { fake } = await setUp();
    let section = await openSection(PLATFORM);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    fireEvent.click(await section.findByRole('button', { name: 'See all 2' }));
    fireEvent.click(await section.findByRole('button', { name: 'I’ll learn it: Kafka' }));
    const undo = await section.findByRole('button', { name: 'Undo: Kafka' });
    // The pressed button is gone: the focus goes to the one in its place.
    await waitFor(() => expect(document.activeElement).toBe(undo));
    expect(section.getByText('You’ll learn it')).toBeTruthy();
    fireEvent.click(section.getByRole('button', { name: 'Not for me: Terraform' }));
    await section.findByRole('button', { name: 'Undo: Terraform' });
    const kept = await fake.request<SkillAnswers>('GET', '/me/skill-answers');
    expect(kept.entries).toMatchObject([
      { skill: 'Kafka', answer: 'learning', jobIds: [expect.any(String)] },
      { skill: 'Terraform', answer: 'not_for_me' },
    ]);
    expect((await fake.request<{ skills: string[] }>('GET', '/me/profile')).skills).toEqual([]);
    // Opened again: the skill not for them is no longer listed; the learning one asks nothing.
    fireEvent.click(screen.getByRole('button', { name: /Back to Jobs for you/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    section = await openSection(PLATFORM);
    fireEvent.click(await section.findByRole('button', { name: 'See all 1' }));
    expect(await section.findByText('You’ll learn it')).toBeTruthy();
    expect(section.queryByText('Terraform')).toBeNull();
    expect(section.queryByRole('button', { name: /^I have this/ })).toBeNull();
    fireEvent.click(section.getByRole('button', { name: 'Undo: Kafka' }));
    expect(await section.findByRole('button', { name: 'I have this: Kafka' })).toBeTruthy();
  });

  it('downloads the PDF or DOCX from fresh links read on the click', async () => {
    const { fake } = await setUp();
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    const read = vi.spyOn(fake, 'request');
    await choose(section, 'Download the résumé', 'PDF');
    await waitFor(() => expect(pressed).toEqual([expect.stringMatching(/^data:application\/pdf/)]));
    await choose(section, 'Download the résumé', 'DOCX (Word)');
    await waitFor(() => expect(pressed).toHaveLength(2));
    expect(pressed[1]).toMatch(/^data:application\/vnd\.openxmlformats/);
    expect(savedAs).toEqual(['Sam Example – Acme.pdf', 'Sam Example – Acme.docx']);
    expect(
      read.mock.calls.filter(([m, p]) => m === 'GET' && /^\/me\/tailorings\/\d+$/.test(p)),
    ).toHaveLength(2);
  });

  it('names a pending Download by the words it shows, and what it saves (review, #121 slice 4)', async () => {
    let answer: (() => void) | undefined;
    const held = new Promise<void>((done) => {
      answer = done;
    });
    await setUp({
      wrap: answering('GET', '/me/tailorings/', async () => {
        await held;
        throw new ApiError('server', { status: 500 });
      }),
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    const trigger = await section.findByRole('button', { name: 'Download the résumé' });
    // Its name holds the words shown ("Download", then words read only).
    expect(trigger.getAttribute('aria-label')).toBeNull();
    await choose(section, 'Download the résumé', 'PDF');
    // While its link is read, the name is the "Preparing…" seen, still named apart (round 3).
    expect(await section.findByRole('button', { name: 'Preparing… the résumé' })).toBe(trigger);
    answer?.();
    await section.findByText('The download didn’t start. Try again.');
    expect(await section.findByRole('button', { name: 'Download the résumé' })).toBe(trigger);
  });

  it('says when a download could not start', async () => {
    await setUp({
      wrap: answering('GET', '/me/tailorings/', () => {
        throw new ApiError('server', { status: 500 });
      }),
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await choose(section, 'Download the résumé', 'PDF');
    expect(await section.findByText('The download didn’t start. Try again.')).toBeTruthy();
    expect(pressed).toEqual([]);
  });

  it.each([
    ['no_resume', 422, 'invalid', /Upload a résumé/, 'Go to Résumés'],
    ['tailoring_busy', 409, 'conflict', /is being made/, undefined],
    ['model_needed', 422, 'invalid', /needs an AI model/, 'Go to Your own AI key'],
    [
      'ai-key-not-usable',
      422,
      'invalid',
      /AI key is missing or doesn’t work/,
      'Go to Your own AI key',
    ],
    ['no_jobs', 422, 'invalid', /no jobs shown/, undefined],
    [
      'own_key_limit',
      429,
      'too-many',
      /this month’s 300 résumés and cover letters with your own AI key\. Make more from/,
      undefined,
    ],
    [
      'tailoring_allowance',
      429,
      'too-many',
      /You’ve used this month’s 10 free tailored/,
      undefined,
    ],
  ] as const)('a refused start (%s) says why', async (code, status, kind, words, link) => {
    await setUp({
      wrap: answering('POST', '/me/tailorings', () => {
        throw new ApiError(kind, { status, code });
      }),
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    const alert = await waitFor(() => {
      const found = section.getAllByRole('alert').find((a) => words.test(a.textContent ?? ''));
      if (!found) throw new Error('not said yet');
      return found;
    });
    if (link) {
      // Where it goes, not only what it says.
      expect(within(alert).getByRole('link', { name: link }).getAttribute('href')).toBe(
        link === 'Go to Your own AI key' ? '/settings/ai' : '/resumes',
      );
    } else expect(within(alert).queryByRole('link')).toBeNull();
  });

  it('a Tailor whose answer was lost says it may have started (D3 round 3)', async () => {
    await setUp({
      wrap: answering('POST', '/me/tailorings', () => {
        throw new ApiError('unsure');
      }),
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    expect(
      await section.findByText(
        'We couldn’t tell whether that started. If it did, it shows here in a moment.',
      ),
    ).toBeTruthy();
  });

  it('a failed run says why, and can be tried again', async () => {
    await setUp({
      wrap: answering('GET', '/me/tailorings?', () => ({
        tailorings: [
          {
            documentId: '1'.padStart(26, '0'),
            companyKey: 'greenhouse:acme',
            jobIds: [],
            status: 'failed',
            error: 'model_unavailable',
            message: 'The AI model was unavailable. Try again later.',
            createdAt: '2026-11-25T14:00:00.000Z',
          },
        ],
        allowance: { used: 1, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' },
      })),
    });
    const section = await openSection(BACKEND);
    expect(section.getByText('This tailoring didn’t finish.')).toBeTruthy();
    expect(section.getByText('The AI model was unavailable. Try again later.')).toBeTruthy();
    expect(
      section.getByRole('button', { name: 'Tailor résumé' }).getAttribute('aria-disabled'),
    ).toBeNull();
  });

  it('a version made before this job showed offers Re-tailor, and warns of a résumé partly read', async () => {
    const used = { used: 10, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' };
    // The letters' list has the same count (the foot line reads whichever was read last).
    const sameCount = (api: ApiClient): ApiClient => ({
      ...api,
      async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
        const answer = await api.request<T>(m, p, body);
        if (m === 'GET' && p.startsWith('/me/cover-letters?')) {
          return { ...(answer as object), allowance: used } as T;
        }
        return answer;
      },
    });
    const tailorings = answering('GET', '/me/tailorings?', () => ({
      tailorings: [
        {
          documentId: '1'.padStart(26, '0'),
          companyKey: 'greenhouse:acme',
          jobIds: ['other'],
          status: 'ready',
          result: 'ok',
          scores: [
            { jobId: 'other', base: 50, tailored: 90, missingProven: [], missingUnproven: [] },
          ],
          coverage: 0.6,
          createdAt: '2026-11-25T14:00:00.000Z',
          finishedAt: '2026-11-25T14:02:00.000Z',
        },
      ],
      allowance: used,
    }));
    await setUp({ wrap: (api) => tailorings(sameCount(api)) });
    const section = await openSection(BACKEND);
    expect(
      (await match()).getByText('Made before this job showed. Re-tailor to include it.'),
    ).toBeTruthy();
    expect(section.getByText(/Part of your résumé couldn’t be read/)).toBeTruthy();
    expect(section.getByRole('button', { name: MORE })).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: BACKEND })).getByText(
        /You’ve used this month’s 10 free tailored résumés and letters\. More from/,
      ),
    ).toBeTruthy();
  });

  it('says when the versions did not load, and reads them again on Try again', async () => {
    let fail = true;
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (fail && m === 'GET' && p.startsWith('/me/tailorings?')) {
            throw new ApiError('server', { status: 500 });
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: BACKEND }));
    const section = within(screen.getByRole('region', { name: BACKEND }));
    expect(await section.findByText('Your tailored résumés didn’t load.')).toBeTruthy();
    fail = false;
    fireEvent.click(section.getByRole('button', { name: 'Try again' }));
    expect(await section.findByRole('button', { name: 'Tailor résumé' })).toBeTruthy();
  });

  it('updates the Score column when a run ends after its pane was closed (review round 1)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    const scoreColumn = screen
      .getAllByRole('columnheader')
      .findIndex((h) => /Résumé covers/.test(h.textContent ?? ''));
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    expect(await section.findByText('Getting your résumé ready…')).toBeTruthy();
    // The job's sheet (#121): closed once its address is Matches' again.
    fireEvent.click(screen.getByRole('button', { name: /Back to Jobs for you/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('region', { name: 'Your résumé for Acme' })).toBeNull();
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() => expect(cell(BACKEND, scoreColumn)).toBe('86%'));
  });

  it('keeps a skill already on the profile marked added when the pane opens again', async () => {
    const { fake } = await setUp();
    await fake.request('PUT', '/me/profile', { version: 0, firstName: 'Sam', lastName: 'Example' });
    let section = await openSection(PLATFORM);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    fireEvent.click(await section.findByRole('button', { name: 'I have this: Kafka' }));
    expect(
      await section.findByText('Kafka was added to your profile. Re-tailor to use it.'),
    ).toBeTruthy();
    // The job's sheet (#121): closed once its address is Matches' again.
    fireEvent.click(screen.getByRole('button', { name: /Back to Jobs for you/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    section = await openSection(PLATFORM);
    await waitFor(() =>
      expect(section.queryByRole('button', { name: 'I have this: Kafka' })).toBeNull(),
    );
    // The next question; the one added is in See all.
    expect(await section.findByRole('button', { name: 'I have this: Terraform' })).toBeTruthy();
    fireEvent.click(section.getByRole('button', { name: 'See all 2' }));
    expect(section.getByText('Added')).toBeTruthy();
  });

  it('says a job tailored with no keyword to count has nothing to score, in the table and the pane', async () => {
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          const answer = await api.request<T>(m, p, body);
          if (m === 'GET' && p === '/me/matches') {
            const matches = answer as { jobs: { title: string; match?: unknown }[] };
            for (const job of matches.jobs) {
              if (job.title === BACKEND)
                job.match = { score: null, base: null, resumeDocumentId: 'x' };
            }
          }
          if (m === 'GET' && p.startsWith('/me/tailorings?')) {
            const list = answer as { tailorings: { scores?: { tailored: number | null }[] }[] };
            for (const t of list.tailorings)
              for (const score of t.scores ?? []) score.tailored = null;
          }
          return answer;
        },
      }),
    });
    const scoreColumn = screen
      .getAllByRole('columnheader')
      .findIndex((h) => /Résumé covers/.test(h.textContent ?? ''));
    expect(cell(BACKEND, scoreColumn)).toBe('Not scored');
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    expect(await (await match()).findByText('Résumé not scored for this job')).toBeTruthy();
    // #165: and why, with what still tells the fit.
    expect((await match()).getByText(/This version has no match score for this job/)).toBeTruthy();
    expect((await match()).queryByText(/Below 80%/)).toBeNull();
    expect((await match()).queryByText(/Ready to apply/)).toBeNull();
  });

  it('follows a run again when Matches opens anew mid-run (review round 2)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock, remount } = await setUp({ crawlMs: 1000 });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    expect(await section.findByText('Getting your résumé ready…')).toBeTruthy();
    await remount();
    const scoreColumn = screen
      .getAllByRole('columnheader')
      .findIndex((h) => /Résumé covers/.test(h.textContent ?? ''));
    expect(cell(BACKEND, scoreColumn)).toBe('Résumé not tailored yet');
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() => expect(cell(BACKEND, scoreColumn)).toBe('86%'));
  });

  it('says a run followed here ended ready, and a new version starts with nothing said', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { fake, clock } = await setUp({ crawlMs: 1000 });
    await fake.request('PUT', '/me/profile', { version: 0, firstName: 'Sam', lastName: 'Example' });
    const section = await openSection(PLATFORM);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await section.findByText('Getting your résumé ready…');
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    // #854: the next step's words, in its status region.
    const status = () =>
      section
        .getAllByRole('status')
        .find((s) => /Résumé ready to review/.test(s.textContent ?? ''));
    await waitFor(() => expect(status()).toBeTruthy());
    fireEvent.click(section.getByRole('button', { name: 'I have this: Kafka' }));
    await section.findByText('Kafka was added to your profile. Re-tailor to use it.');
    await choose(section, MORE, 'Re-tailor');
    await section.findByText('Getting your résumé ready…');
    expect(status()).toBeUndefined();
    // Being done now: "Re-tailor to use it" is no longer said.
    expect(section.queryByText('Kafka was added to your profile. Re-tailor to use it.')).toBeNull();
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(await (await match()).findByText(/covers 78%/)).toBeTruthy();
    // The new version: the line about the one before is gone.
    expect(section.queryByText('Kafka was added to your profile. Re-tailor to use it.')).toBeNull();
  });

  it('keeps a refused start said while the run it met works, and clears it once that run ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let busy = true;
    const { clock } = await setUp({
      crawlMs: 1000,
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (busy && m === 'POST' && p === '/me/tailorings') {
            // Another tab's run: started there, so this click is refused.
            await api.request(m, p, body);
            busy = false;
            throw new ApiError('conflict', { status: 409, code: 'tailoring_busy' });
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    const section = await openSection(BACKEND);
    const refusal = 'A résumé for this company is being made (perhaps an assistant’s draft).';
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    // The list read after the refusal shows the other tab's run: the refusal stays said.
    expect(await section.findByText('Getting your résumé ready…')).toBeTruthy();
    expect(section.getByText(refusal)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(section.getByText('Getting your résumé ready…')).toBeTruthy();
    expect(section.getByText(refusal)).toBeTruthy();
    // That run ends: the refusal no longer holds.
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(await (await match()).findByText(/covers 86%/)).toBeTruthy();
    expect(section.queryByText(refusal)).toBeNull();
  });

  it('a watcher whose first read fails stops following (review round 3)', async () => {
    const offline: ApiClient = {
      ...createFakeApi({ delay: 0 }),
      async request() {
        throw new ApiError('offline');
      },
    };
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onDone = vi.fn();
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={offline}>
          <RunWatcher companyKey="greenhouse:acme" onDone={onDone} />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    // Offline is tried once more (after about 1 s) before the read fails.
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('greenhouse:acme'), {
      timeout: 5000,
    });
  });

  it('previews the résumé in a dialog, laid out as its files, with the downloads under it (C2)', async () => {
    const { fake } = await setUp();
    await fake.request('PUT', '/me/profile', {
      version: 0,
      firstName: 'Sam',
      lastName: 'Example',
      skills: ['Kafka'],
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    const open = await section.findByRole('button', { name: 'Preview' });
    fireEvent.click(open);
    const dialog = within(await screen.findByRole('dialog', { name: 'Your résumé for Acme' }));
    const page = within(await dialog.findByRole('article', { name: 'Résumé preview' }));
    expect(page.getByRole('heading', { level: 3, name: 'Sam Example' })).toBeTruthy();
    expect(page.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Summary',
      'Skills',
      'Experience',
      'Education',
      'Certifications',
    ]);
    expect(page.getByText(/ready to bring payments and platform experience to Acme/)).toBeTruthy();
    // A skill the profile added (I have this) is in the tailored skills.
    expect(page.getByText(/AWS Lambda, DynamoDB, GraphQL, Kafka/)).toBeTruthy();
    expect(page.getByText('Senior Software Engineer, Example Logistics')).toBeTruthy();
    expect(page.getByText('New York, NY | Mar 2021 – Present')).toBeTruthy();
    expect(page.getAllByRole('listitem').map((li) => li.textContent)).toContain(
      'Led the move of 12 services to AWS Lambda, cutting hosting costs by 40%.',
    );
    expect(page.getByText('BSc in Computer Science, State University')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(pressed).toEqual([expect.stringMatching(/^data:application\/pdf/)]));
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    // Only the job's own sheet (#121) is left open.
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it('edits a ready version in a section form and follows the new version (#124)', async () => {
    const { fake } = await setUp();
    const spy = vi.spyOn(fake, 'request');
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await choose(section, MORE, 'Edit');
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit your résumé for Acme' }));
    const summary = (await dialog.findByRole('textbox', {
      name: 'Summary',
    })) as HTMLTextAreaElement;
    expect(summary.value).toMatch(/Acme/);
    fireEvent.change(summary, { target: { value: 'My own summary, in my words.' } });
    // A point added and one removed on the first entry.
    const entry = 'Senior Software Engineer, Example Logistics';
    fireEvent.click(dialog.getByRole('button', { name: `Add a point to ${entry}` }));
    const points = dialog.getAllByRole('textbox', {
      name: new RegExp(`^Point \\d+ for ${entry}$`),
    });
    fireEvent.change(points[points.length - 1] as HTMLElement, {
      target: { value: 'Wrote this point myself.' },
    });
    fireEvent.click(dialog.getByRole('button', { name: `Remove point 1 from ${entry}` }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save as a new version' }));
    // The editor closes; the job's own sheet (#121) stays.
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    const posted = spy.mock.calls.find(([m, p]) => m === 'POST' && String(p).endsWith('/edits'));
    expect(posted).toBeDefined();
    const sent = (
      (posted as unknown[])[2] as {
        resume: { summary: string; experience: { bullets: string[] }[] };
      }
    ).resume;
    expect(sent.summary).toBe('My own summary, in my words.');
    expect(sent.experience[0]?.bullets.at(-1)).toBe('Wrote this point myself.');
    expect(sent.experience[0]?.bullets).not.toContain(
      'Led the move of 12 services to AWS Lambda, cutting hosting costs by 40%.',
    );
    // The pane follows the edit like a run: its Preview is now the edited version.
    fireEvent.click(await section.findByRole('button', { name: 'Preview' }));
    const preview = within(await screen.findByRole('dialog', { name: 'Your résumé for Acme' }));
    await preview.findByText('My own summary, in my words.');
  });

  it('keeps what was typed when the editor closes unsaved; Enter or no change never saves (#124)', async () => {
    const { fake } = await setUp();
    const spy = vi.spyOn(fake, 'request');
    const posts = () =>
      spy.mock.calls.filter(([m, p]) => m === 'POST' && String(p).endsWith('/edits')).length;
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await choose(section, MORE, 'Edit');
    let dialog = within(await screen.findByRole('dialog', { name: 'Edit your résumé for Acme' }));
    // Unchanged: Save says so, sends nothing, and stays open.
    await dialog.findByRole('textbox', { name: 'Summary' });
    fireEvent.click(dialog.getByRole('button', { name: 'Save as a new version' }));
    await dialog.findByText('Nothing changed, so there’s nothing to save.');
    expect(posts()).toBe(0);
    const group = await dialog.findByRole('textbox', { name: 'Group 1' });
    fireEvent.change(group, { target: { value: 'Coding languages' } });
    // Enter in a one-line field doesn't save.
    fireEvent.keyDown(group, { key: 'Enter' });
    expect(posts()).toBe(0);
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    // Only the job's own sheet (#121) is left open.
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    // Reopened: what was typed is still there.
    await choose(section, MORE, 'Edit');
    dialog = within(await screen.findByRole('dialog', { name: 'Edit your résumé for Acme' }));
    expect(
      ((await dialog.findByRole('textbox', { name: 'Group 1' })) as HTMLInputElement).value,
    ).toBe('Coding languages');
  });

  it('says what to fix in the editor before sending: a skills group with no name (#124)', async () => {
    const { fake } = await setUp();
    const spy = vi.spyOn(fake, 'request');
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await choose(section, MORE, 'Edit');
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit your résumé for Acme' }));
    await dialog.findByRole('textbox', { name: 'Summary' });
    fireEvent.click(dialog.getByRole('button', { name: 'Add a group' }));
    const items = dialog.getAllByRole('textbox', { name: /^Skills in group \d+$/ });
    fireEvent.change(items[items.length - 1] as HTMLElement, { target: { value: 'Rust' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save as a new version' }));
    await dialog.findByText('Name each skills group, or remove it.');
    expect(spy.mock.calls.some(([m, p]) => m === 'POST' && String(p).endsWith('/edits'))).toBe(
      false,
    );
  });

  it('shows the skills being learned apart in the editor, and removes them (#635)', async () => {
    const { fake } = await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          const got = await api.request<T>(m, p, body);
          const resume = (got as { resume?: object } | undefined)?.resume;
          return m === 'GET' && resume
            ? { ...got, resume: { ...resume, learning: ['Rust', 'Kafka'] } }
            : got;
        },
      }),
    });
    const spy = vi.spyOn(fake, 'request');
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await choose(section, MORE, 'Edit');
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit your résumé for Acme' }));
    await dialog.findByText('Currently learning: Rust, Kafka');
    fireEvent.click(dialog.getByRole('button', { name: 'Remove currently learning' }));
    expect(dialog.queryByText(/Currently learning/)).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Save as a new version' }));
    const edit = () =>
      spy.mock.calls.find(([m, p]) => m === 'POST' && String(p).endsWith('/edits'));
    await waitFor(() => expect(edit()).toBeDefined());
    expect((edit() as unknown[])[2]).not.toHaveProperty('resume.learning');
  });

  it('says when the preview did not load, and reads it again on Try again (C2)', async () => {
    let fail = true;
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (fail && m === 'GET' && /^\/me\/tailorings\/\d+$/.test(p)) {
            throw new ApiError('server', { status: 500 });
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    fireEvent.click(await section.findByRole('button', { name: 'Preview' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Your résumé for Acme' }));
    expect(await dialog.findByText('Your résumé didn’t load.')).toBeTruthy();
    fail = false;
    fireEvent.click(dialog.getByRole('button', { name: 'Try again' }));
    expect(await dialog.findByRole('article', { name: 'Résumé preview' })).toBeTruthy();
  });

  it('keeps an open preview open when a re-tailor ends, showing the new version (C2 round 1)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { fake, clock } = await setUp({ crawlMs: 1000 });
    await fake.request('PUT', '/me/profile', { version: 0, firstName: 'Sam', lastName: 'Example' });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await section.findByText('Getting your résumé ready…');
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await (await match()).findByText(/covers 86%/);
    await fake.request('POST', '/me/profile/skills', { skill: 'Kafka' });
    await choose(section, MORE, 'Re-tailor');
    await section.findByText('Getting your résumé ready…');
    fireEvent.click(section.getByRole('button', { name: 'Preview' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Your résumé for Acme' }));
    expect(await dialog.findByText(/AWS Lambda, DynamoDB, GraphQL$/)).toBeTruthy();
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    // Still open: the new version's résumé (with Kafka) replaces the one before, and says so.
    expect(await dialog.findByText(/AWS Lambda, DynamoDB, GraphQL, Kafka/)).toBeTruthy();
    expect(
      dialog
        .getAllByRole('status')
        .some(
          (s) => s.textContent === 'Your re-tailored résumé is ready. This preview switches to it.',
        ),
    ).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Your résumé for Acme' })).toBeTruthy();
  });

  it('says a ready version without its résumé is unavailable, with no retry (C2 round 1)', async () => {
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          const answer = await api.request<T>(m, p, body);
          if (m === 'GET' && /^\/me\/tailorings\/\d+$/.test(p)) {
            const { resume: _gone, ...rest } = answer as { resume?: unknown };
            return rest as T;
          }
          return answer;
        },
      }),
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    fireEvent.click(await section.findByRole('button', { name: 'Preview' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Your résumé for Acme' }));
    expect(await dialog.findByText(/isn’t available\. Re-tailor to make a new one\./)).toBeTruthy();
    expect(dialog.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('says a download asked for in the preview failed, in the pane once the dialog closes (C2 round 2)', async () => {
    let fail = false;
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (fail && m === 'GET' && /^\/me\/tailorings\/\d+$/.test(p)) {
            throw new ApiError('offline');
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    fireEvent.click(await section.findByRole('button', { name: 'Preview' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Your résumé for Acme' }));
    await dialog.findByRole('article', { name: 'Résumé preview' });
    fail = true;
    fireEvent.click(dialog.getByRole('button', { name: 'Download PDF' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    // Only the job's own sheet (#121) is left open.
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    expect(await section.findByText('The download didn’t start. Try again.')).toBeTruthy();
    expect(pressed).toEqual([]);
  });

  it('hands the focus to the notice when the job leaves Matches with its preview open (C2 round 2)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { fake, clock } = await setUp({ crawlMs: 1000 });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await section.findByText('Getting your résumé ready…');
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await (await match()).findByText(/covers 86%/);
    await choose(section, MORE, 'Re-tailor');
    await section.findByText('Getting your résumé ready…');
    fireEvent.click(section.getByRole('button', { name: 'Preview' }));
    await screen.findByRole('dialog', { name: 'Your résumé for Acme' });
    // Applied in another tab meanwhile: the list read when the run ends leaves it out.
    const { jobs } = await fake.request<{ jobs: { jobId: string; title: string }[] }>(
      'GET',
      '/me/matches',
    );
    const jobId = jobs.find((j) => j.title === BACKEND)?.jobId;
    await fake.request('PUT', `/me/jobs/${jobId}/stage`, { stage: 'applied', from: 'new' });
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const notice = await screen.findByText(/is no longer in Jobs for you/);
    await waitFor(() => expect(document.activeElement).toBe(notice));
  });

  it('saves a file asked for just as a re-tailor ends (C2 round 3)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let release: (() => void) | undefined;
    const { clock, fake } = await setUp({
      crawlMs: 1000,
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (release === undefined && m === 'GET' && /^\/me\/tailorings\/\d+$/.test(p)) {
            // The download's links come back only after the re-tailor has ended.
            await new Promise<void>((resolve) => {
              release = resolve;
            });
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    void fake;
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await section.findByText('Getting your résumé ready…');
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await (await match()).findByText(/covers 86%/);
    await choose(section, MORE, 'Re-tailor');
    await section.findByText('Getting your résumé ready…');
    await choose(section, 'Download the résumé', 'PDF');
    await waitFor(() => expect(release).toBeDefined());
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() => expect(section.queryByText('Getting your résumé ready…')).toBeNull());
    release?.();
    await waitFor(() => expect(savedAs).toEqual(['Sam Example – Acme.pdf']));
  });
});

/** Acme's newest ready version, scored for the Backend job with these keywords missing. */
function readyWith(missingProven: string[], missingUnproven: string[]) {
  return (api: ApiClient): ApiClient =>
    answering('GET', '/me/tailorings?', async () => {
      const { jobs } = await api.request<{ jobs: { jobId: string; title: string }[] }>(
        'GET',
        '/me/matches',
      );
      const jobId = jobs.find((job) => job.title === BACKEND)?.jobId ?? '';
      return {
        tailorings: [
          {
            documentId: '1'.padStart(26, '0'),
            companyKey: 'greenhouse:acme',
            jobIds: [jobId],
            status: 'ready',
            result: 'ok',
            scores: [{ jobId, base: 40, tailored: 52, missingProven, missingUnproven }],
            createdAt: '2026-11-25T14:00:00.000Z',
            finishedAt: '2026-11-25T14:02:00.000Z',
          },
        ],
        allowance: { used: 0, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' },
      };
    })(api);
}

describe('the résumé card (#121 slice 3)', () => {
  it('shows the fit, then how much of the job the résumé covers once tailored (#847)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    const section = await openSection(BACKEND);
    const pane = within(screen.getByRole('region', { name: BACKEND }));
    // Where it stands, then one number: the fit. No résumé yet, so no line of its own (#854).
    const boxes = pane.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(boxes.slice(0, 2)).toEqual(['Fits you: a strong fit', 'Fit: strong']);
    expect(pane.queryByRole('region', { name: /^Your résumé covers/ })).toBeNull();
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    expect(await section.findByText('Getting your résumé ready…')).toBeTruthy();
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(await (await match()).findByText(/covers 86%/)).toBeTruthy();
    expect((await match()).getByText('Base résumé 61%')).toBeTruthy();
    // The score isn't said twice: the card has its actions, not a second score.
    expect(section.getAllByText(/^Your résumé covers/)).toHaveLength(1);
  });

  it('keeps the skills to check under a closed Why?, all of them one press away (#854)', async () => {
    const unproven = Array.from({ length: 10 }, (_, i) => `Skill ${i + 1}`);
    await setUp({ wrap: readyWith(['GraphQL'], unproven) });
    const section = await openSection(BACKEND);
    const summary = (await section.findByText('10 skills to check')).closest('summary');
    expect(summary?.textContent).toContain('Why?');
    expect(summary?.closest('details')?.open).toBe(false);
    fireEvent.click(summary as HTMLElement);
    expect(section.getByText('GraphQL')).toBeTruthy();
    const have = () => section.getAllByRole('button', { name: /^I have this: / });
    expect(have()).toHaveLength(1);
    const more = section.getByRole('button', { name: 'See all 10' });
    more.focus();
    fireEvent.click(more);
    expect(have()).toHaveLength(10);
    // The same button, its words changed: the focus stays on it.
    expect(more.textContent).toBe('One at a time');
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(more);
    fireEvent.click(more);
    expect(have()).toHaveLength(1);
  });

  it('says one skill to check, and asks nothing when nothing is missing', async () => {
    await setUp({ wrap: readyWith([], ['Kafka']) });
    const section = await openSection(BACKEND);
    expect(await section.findByText('1 skill to check')).toBeTruthy();
    cleanup();
    window.history.replaceState(null, '', '/matches');
    await setUp({ wrap: readyWith([], []) });
    const none = await openSection(BACKEND);
    await none.findByText(/^Your résumé covers/);
    expect(none.queryByText(/to check$/)).toBeNull();
    expect(none.queryByText('Raise your score')).toBeNull();
  });

  it('downloads from the Download menu, and Edit hands the focus back to ⋯ when it closes', async () => {
    await setUp();
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await (await match()).findByText(/covers 86%/);
    // Two choices under Download; no separate PDF and DOCX buttons in the card.
    expect(section.queryByRole('button', { name: 'Download PDF' })).toBeNull();
    await choose(section, MORE, 'Edit');
    const dialog = within(await screen.findByRole('dialog', { name: 'Edit your résumé for Acme' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(section.getByRole('button', { name: MORE })),
    );
  });

  it('keeps Edit and Re-tailor waiting while a run is at work, and says it started', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await section.findByText('Getting your résumé ready…');
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await (await match()).findByText(/covers 86%/);
    await choose(section, MORE, 'Re-tailor');
    expect(await section.findByText('Getting your résumé ready…')).toBeTruthy();
    // The old version's score stays while the new one is made.
    expect((await match()).getByText(/covers 86%/)).toBeTruthy();
    fireEvent.keyDown(section.getByRole('button', { name: MORE }), { key: 'Enter' });
    const status = section
      .getByText('Getting your résumé ready…')
      .closest('[role="status"]') as HTMLElement;
    for (const name of ['Edit', 'Re-tailor']) {
      const item = await screen.findByRole('menuitem', { name });
      expect(item.getAttribute('aria-disabled')).toBe('true');
      // Why it waits: the status line. Not `disabled`, so the arrow keys still reach it.
      expect(item.getAttribute('aria-describedby')).toBe(status.id);
      expect(item.hasAttribute('data-disabled')).toBe(false);
    }
    // Chosen anyway: nothing opens, and the menu stays.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(screen.queryByRole('dialog', { name: 'Edit your résumé for Acme' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Re-tailor' })).toBeTruthy();
  });
});

describe('the skill gaps, collapsed (#121 slice 3, review round 1)', () => {
  it('says what an I have this did outside the folded gaps, so it is seen', async () => {
    const { fake } = await setUp({ wrap: readyWith([], ['Kafka']) });
    await fake.request('PUT', '/me/profile', { version: 0, firstName: 'Sam', lastName: 'Example' });
    const section = await openSection(BACKEND);
    const summary = await section.findByText('1 skill to check');
    const details = summary.closest('details') as HTMLDetailsElement;
    fireEvent.click(summary);
    await waitFor(() => expect(details.open).toBe(true));
    fireEvent.click(section.getByRole('button', { name: 'I have this: Kafka' }));
    // Closed while the add is on its way.
    fireEvent.click(summary);
    await waitFor(() => expect(details.open).toBe(false));
    const said = await section.findByText('Kafka was added to your profile. Re-tailor to use it.');
    expect(details.contains(said)).toBe(false);
    expect(details.open).toBe(false);
  });
});

describe('the résumé box under the fit (#121 slice 3, review round 1)', () => {
  it('keeps the match’s place while the résumé is read, for a job scored before (#905)', () => {
    const job = {
      jobId: 'j1',
      title: BACKEND,
      companyKey: 'acme',
      locations: [],
      firstSeenAt: '2026-11-25T15:00:00.000Z',
    };
    const box = (match?: { score: number; base: number; resumeDocumentId: string }) =>
      render(
        <QueryClientProvider client={new QueryClient()}>
          <ApiContext.Provider
            value={{ ...createFakeApi({ delay: 0 }), request: () => new Promise<never>(() => {}) }}
          >
            <ResumeMatch job={{ ...job, ...(match && { match }) }} />
          </ApiContext.Provider>
        </QueryClientProvider>,
      ).container;
    const held = box({ score: 86, base: 61, resumeDocumentId: 'd1' });
    expect(held.querySelector('[data-slot="skeleton"]')).toBeTruthy();
    const words = [...held.querySelectorAll('[data-words]')].map((el) =>
      el.getAttribute('data-words'),
    );
    expect(words).toEqual([
      'Your résumé covers 86% of what this job asks for',
      'Ready to apply: 80% or more.',
      'Base résumé 61%',
    ]);
    expect(held.textContent).toBe('');
    // Never tailored: nothing is coming, so no place is kept.
    expect(box().childElementCount).toBe(0);
  });

  it('says no free runs are left, not to tailor, when none are', async () => {
    await setUp({
      wrap: answering('GET', '/me/tailorings?', () => ({
        tailorings: [],
        allowance: { used: 10, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' },
      })),
    });
    const section = await openSection(BACKEND);
    expect(await section.findByText('No free résumés left this month')).toBeTruthy();
    expect(section.getByRole('link', { name: 'Use your own AI key' })).toBeTruthy();
    expect(section.queryByRole('button', { name: 'Get my application ready' })).toBeNull();
  });

  it('says the last free one left in the singular (#847)', async () => {
    await setUp({
      wrap: (api) => {
        const allowance = { used: 9, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' };
        const letters = answering('GET', '/me/cover-letters?', () => ({
          coverLetters: [],
          allowance,
        }));
        return letters(
          answering('GET', '/me/tailorings?', () => ({ tailorings: [], allowance }))(api),
        );
      },
    });
    await openSection(BACKEND);
    const pane = within(screen.getByRole('region', { name: BACKEND }));
    expect(pane.getByText(/^1 free tailored résumé or letter left this month\./)).toBeTruthy();
  });

  it('says a re-tailor is at work, not to re-tailor, for a job the ready version missed', async () => {
    await setUp({
      wrap: answering('GET', '/me/tailorings?', () => ({
        tailorings: [
          {
            documentId: '2'.padStart(26, '0'),
            companyKey: 'greenhouse:acme',
            jobIds: [],
            status: 'processing',
            createdAt: '2026-11-25T14:30:00.000Z',
          },
          {
            documentId: '1'.padStart(26, '0'),
            companyKey: 'greenhouse:acme',
            jobIds: ['other'],
            status: 'ready',
            result: 'ok',
            scores: [
              { jobId: 'other', base: 50, tailored: 90, missingProven: [], missingUnproven: [] },
            ],
            createdAt: '2026-11-25T14:00:00.000Z',
            finishedAt: '2026-11-25T14:02:00.000Z',
          },
        ],
        allowance: { used: 1, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' },
      })),
    });
    const section = await openSection(BACKEND);
    expect(section.getByText('Getting your résumé ready…')).toBeTruthy();
    expect(section.queryByText(/Re-tailor to include it/)).toBeNull();
  });
});

describe('Re-tailor from ⋯, said (#121 slice 3, review round 3)', () => {
  it('says the start in place of an earlier failure while the request is on its way', async () => {
    let release: (() => void) | undefined;
    await setUp({
      wrap: (api) => {
        const listed = answering('GET', '/me/tailorings?', () => ({
          tailorings: [
            {
              documentId: '2'.padStart(26, '0'),
              companyKey: 'greenhouse:acme',
              jobIds: [],
              status: 'failed',
              message: 'The model stopped early.',
              createdAt: '2026-11-25T14:30:00.000Z',
            },
            {
              documentId: '1'.padStart(26, '0'),
              companyKey: 'greenhouse:acme',
              jobIds: ['other'],
              status: 'ready',
              result: 'ok',
              scores: [],
              createdAt: '2026-11-25T14:00:00.000Z',
              finishedAt: '2026-11-25T14:02:00.000Z',
            },
          ],
          allowance: { used: 1, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' },
        }))(api);
        return {
          ...listed,
          async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
            if (m === 'POST' && p === '/me/tailorings') {
              // Held until the test lets it go (slow network), then refused.
              await new Promise<void>((done) => {
                release = done;
              });
              throw new ApiError('conflict', { status: 409, code: 'tailoring_busy' });
            }
            return listed.request<T>(m, p, body);
          },
        };
      },
    });
    const section = await openSection(BACKEND);
    expect(section.getByText('This tailoring didn’t finish.')).toBeTruthy();
    await choose(section, MORE, 'Re-tailor');
    expect(await section.findByText('Starting a new version…')).toBeTruthy();
    expect(section.queryByText('This tailoring didn’t finish.')).toBeNull();
    release?.();
    // Refused: the alert says why, and the start is no longer said.
    expect(
      await section.findByText(
        'A résumé for this company is being made (perhaps an assistant’s draft).',
      ),
    ).toBeTruthy();
    await waitFor(() => expect(section.queryByText('Starting a new version…')).toBeNull());
  });

  it('a refused re-tailor never says an earlier run’s "ready" again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let refuse = false;
    const { clock } = await setUp({
      crawlMs: 1000,
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (refuse && m === 'POST' && p === '/me/tailorings') {
            throw new ApiError('conflict', { status: 409, code: 'tailoring_busy' });
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    const section = await openSection(BACKEND);
    fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
    await section.findByText('Getting your résumé ready…');
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    const statuses = () =>
      section
        .getAllByRole('status')
        .map((s) => s.textContent)
        .join(' | ');
    await waitFor(() => expect(statuses()).toContain('Résumé ready to review'));
    refuse = true;
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    await choose(section, MORE, 'Re-tailor');
    expect(
      await section.findByText(
        'A résumé for this company is being made (perhaps an assistant’s draft).',
      ),
    ).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(statuses()).not.toContain('is ready:');
    // Why is said in the next step, above: brought into view (#854).
    expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
  });

  describe('approving the résumé for auto-apply (#249)', () => {
    it('is not offered until an assistant’s auto-apply is unlocked', async () => {
      await setUp({ autoApplyStreak: 3 });
      const section = await openSection(BACKEND);
      fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
      await section.findByRole('button', { name: MORE });
      expect(section.queryByRole('button', { name: 'Approve for auto-apply' })).toBeNull();
    });

    it('approves the ready version, says so, and takes it back', async () => {
      const { fake } = await setUp({ autoApplyStreak: 10 });
      const section = await openSection(BACKEND);
      fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
      fireEvent.click(await section.findByRole('button', { name: 'Approve for auto-apply' }));
      expect(await section.findByText('Approved for auto-apply')).toBeTruthy();
      // Said in a status line (read out, not shown).
      expect(section.getByText('Approved for auto-apply.').getAttribute('role')).toBe('status');
      const listed = await fake.request<{ tailorings: { approvedAt?: string }[] }>(
        'GET',
        '/me/tailorings?companyKey=greenhouse:acme',
      );
      expect(listed.tailorings[0]?.approvedAt).toBeTruthy();
      await pressOnceFree(section, 'Remove approval');
      expect(await section.findByRole('button', { name: 'Approve for auto-apply' })).toBeTruthy();
      expect(section.queryByText('Approved for auto-apply')).toBeNull();
    });

    it('takes a slow approval back once the button takes a press (#1154)', async () => {
      // Slower than the shared delay: the button shows its wait, then keeps it for its minimum.
      await setUp({
        autoApplyStreak: 10,
        wrap: slow('PUT', '/me/tailorings/', PENDING_DELAY_MS + 100),
      });
      const section = await openSection(BACKEND);
      fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
      fireEvent.click(await section.findByRole('button', { name: 'Approve for auto-apply' }));
      expect(await section.findByRole('button', { name: 'Approving' })).toBeTruthy();
      // The list is read again while the button still says it is waiting.
      expect(await section.findByText('Approved for auto-apply')).toBeTruthy();
      await pressOnceFree(section, 'Remove approval');
      expect(await section.findByRole('button', { name: 'Approve for auto-apply' })).toBeTruthy();
      expect(section.queryByText('Approved for auto-apply')).toBeNull();
    });

    it('says when the approval didn’t save', async () => {
      await setUp({
        autoApplyStreak: 10,
        wrap: answering('PUT', '/me/tailorings/', () => {
          throw new ApiError('server', { status: 500 });
        }),
      });
      const section = await openSection(BACKEND);
      fireEvent.click(section.getByRole('button', { name: 'Tailor résumé' }));
      fireEvent.click(await section.findByRole('button', { name: 'Approve for auto-apply' }));
      expect(await section.findByText('That didn’t save. Try again.')).toBeTruthy();
    });
  });
});
