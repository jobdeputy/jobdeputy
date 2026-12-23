import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchesList } from '../src/components/jobs/matches-list.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { type ApiClient, ApiContext, type ApiMethod } from '../src/lib/api/index.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';

/** Links pressed here never navigate (happy-dom would follow them); their addresses are kept. */
let pressed: string[] = [];
let savedAs: string[] = [];
function stayHere(event: MouseEvent) {
  const link = (event.target as Element | null)?.closest?.('a');
  if (!link) return;
  pressed.push(link.getAttribute('href') ?? '');
  if (link.hasAttribute('download')) savedAs.push(link.getAttribute('download') ?? '');
  event.preventDefault();
}

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // #121: an open job is in the address; each test starts on Matches with none open.
  window.history.replaceState(null, '', '/matches');
  pressed = [];
  savedAs = [];
  document.addEventListener('click', stayHere, true);
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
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
const LETTER_TEXT = [
  'Dear Hiring Manager,',
  'I am applying for the Senior Backend Engineer role at Acme.',
].join('\n\n');

/** Acme's three jobs read (each stage of the fake's work `crawlMs` long, on a held clock). */
async function setUp({
  crawlMs = 0,
  wrap,
}: {
  crawlMs?: number;
  wrap?: (api: ApiClient) => ApiClient;
} = {}) {
  const clock = { now: Date.parse('2026-11-25T15:00:00Z') };
  const fake = createFakeApi({ delay: 0, crawlMs, now: () => clock.now });
  await fake.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
  clock.now += 10 * crawlMs;
  const api = wrap ? wrap(fake) : fake;
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <MatchesList version="v1" />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: BACKEND });
  return { fake, clock };
}

/** The open job's letter section, once its letters are read. */
async function openSection(title = BACKEND) {
  fireEvent.click(screen.getByRole('button', { name: title }));
  const pane = within(screen.getByRole('region', { name: title }));
  const region = await pane.findByRole('region', { name: 'Cover letter' });
  await waitFor(() => expect(region.getAttribute('aria-busy')).toBeNull());
  return within(region);
}

/** The pane's résumé section (it counts the same free runs). */
function resumeSection() {
  return within(screen.getByRole('region', { name: 'Your résumé for Acme' }));
}

/** #121: the open job's pane (the free runs left are said once, at its foot). */
function pane() {
  return within(screen.getByRole('region', { name: BACKEND }));
}

/** #121: picks `item` from the letter's Download menu. */
async function download(section: ReturnType<typeof within>, item: string) {
  fireEvent.keyDown(await section.findByRole('button', { name: 'Download the cover letter' }), {
    key: 'Enter',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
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

describe('cover letters in the job pane (#51 PR D3)', () => {
  it('writes a letter, follows it, then offers its files; the résumé section counts the run', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    const section = await openSection();
    // #121: one line until written; the free runs are said once, at the pane's foot.
    expect(section.getByText('Optional. Not written yet.')).toBeTruthy();
    expect(pane().getByText(/10 free tailored résumés and letters left this month/)).toBeTruthy();
    // Outline: Apply on the employer’s site stays the pane's one main action.
    const write = section.getByRole('button', { name: 'Write cover letter' });
    write.focus();
    fireEvent.click(write);
    expect(await section.findByText('Writing your cover letter…')).toBeTruthy();
    expect(
      section.getByRole('button', { name: 'Write cover letter' }).getAttribute('aria-disabled'),
    ).toBe('true');
    expect(
      await pane().findByText(/9 free tailored résumés and letters left this month/),
    ).toBeTruthy();
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    const rewrite = await section.findByRole('button', { name: 'Rewrite' });
    // Write had the focus: Rewrite, a new button in the letter's actions, takes it (round 3).
    await waitFor(() => expect(document.activeElement).toBe(rewrite));
    expect(section.queryByText('Writing your cover letter…')).toBeNull();
    expect(section.getByText(/^Written .+, from your base résumé\.$/)).toBeTruthy();
    // Said once ready (the letter shows outside the status region).
    expect(section.getAllByRole('status').map((s) => s.textContent)).toContain(
      'Your cover letter is ready.',
    );
    // Named apart from the résumé's Preview and downloads in the same pane.
    for (const name of [
      'Preview the cover letter',
      'Copy text',
      'Download the cover letter',
      'Rewrite',
    ]) {
      expect(section.getByRole('button', { name })).toBeTruthy();
    }
    // The intro is for a job with no letter yet.
    expect(section.queryByText(/Your deputy writes a letter/)).toBeNull();
  });

  it('says in Matches that the job’s letter is ready once its run ends ready (#188)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    // No letter yet: the row says nothing of one.
    expect(screen.queryAllByText('Cover letter ready')).toHaveLength(0);
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    expect(await section.findByText('Writing your cover letter…')).toBeTruthy();
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await section.findByRole('button', { name: 'Rewrite' });
    // Matches is read again: the job's row (its cell and its phone line) says so, in words.
    await waitFor(() =>
      expect(screen.getAllByText('Cover letter ready').length).toBeGreaterThan(0),
    );
    const row = screen
      .getAllByText('Cover letter ready')
      .map((el) => el.closest('tr'))
      .find(Boolean);
    // The row of this job (behind the open pane, so hidden from the accessibility tree).
    expect(row && within(row).getByRole('button', { name: BACKEND, hidden: true })).toBeTruthy();
  });

  it('says the letter is ready in Matches even when its pane closed while it was written (#188)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    expect(await section.findByText('Writing your cover letter…')).toBeTruthy();
    // The pane closes while the letter is written: Matches follows it anyway.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() =>
      expect(screen.getAllByText('Cover letter ready').length).toBeGreaterThan(0),
    );
  });

  it('follows the letter even when the pane closed before Write was answered (#188)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Write is answered only after the pane has closed.
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const slow = (api: ApiClient): ApiClient => ({
      ...api,
      async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
        if (m === 'POST' && p === '/me/cover-letters') await held;
        return api.request<T>(m, p, body);
      },
    });
    const { clock } = await setUp({ crawlMs: 1000, wrap: slow });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => answer());
    // Write answered: Matches follows the letter, and its next look finds it ended.
    await act(() => vi.advanceTimersByTimeAsync(100));
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() =>
      expect(screen.getAllByText('Cover letter ready').length).toBeGreaterThan(0),
    );
  });

  it('reads Matches again when the job’s link to its letter came after the letter ended (#188)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // The first read of Matches that has the letter answers without it (the worker links the
    // job just after the letter ends).
    let lagging = true;
    const lag = (api: ApiClient): ApiClient => ({
      ...api,
      async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
        const answer = await api.request<T>(m, p, body);
        if (m !== 'GET' || p !== '/me/matches') return answer;
        const jobs = (answer as { jobs: JobSummary[] }).jobs;
        if (!lagging || !jobs.some((j) => j.materials)) return answer;
        lagging = false;
        return { ...answer, jobs: jobs.map(({ materials: _m, ...j }) => j) } as T;
      },
    });
    const { clock } = await setUp({ crawlMs: 1000, wrap: lag });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    expect(await section.findByText('Writing your cover letter…')).toBeTruthy();
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await section.findByRole('button', { name: 'Rewrite' });
    // Matches was read once without the link; the row says nothing yet.
    await waitFor(() => expect(lagging).toBe(false));
    expect(screen.queryAllByText('Cover letter ready')).toHaveLength(0);
    // 2 s later it is read again, and the row says so.
    await act(() => vi.advanceTimersByTimeAsync(2500));
    await waitFor(() =>
      expect(screen.getAllByText('Cover letter ready').length).toBeGreaterThan(0),
    );
  });

  it('says a letter written after tailoring was written from the tailored résumé', async () => {
    await setUp();
    await openSection();
    fireEvent.click(resumeSection().getByRole('button', { name: 'Tailor résumé' }));
    // The score is in the box under the job's fit.
    await within(
      screen.getByRole('region', { name: /^Your résumé( covers .*)?$|^Résumé not/ }),
    ).findByText(/covers 86%/);
    const section = await openSectionAgain();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    expect(
      await section.findByText(/^Written .+, from your résumé tailored for Acme\.$/),
    ).toBeTruthy();
    // The two runs counted, in both sections.
    expect(await pane().findByText(/8 free tailored résumés and letters left/)).toBeTruthy();
  });

  it('copies the letter’s text (no contact lines) in the click, and says so', async () => {
    const gate = heldLetterRead();
    await setUp({ wrap: gate.wrap });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    const copyButton = await section.findByRole('button', { name: 'Copy text' });
    // Pressed before the text is read: said, and nothing copied.
    fireEvent.click(copyButton);
    expect(
      await section.findByText('The letter is still loading. Try again in a moment.'),
    ).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
    // Pressed again: a new alert, read out again.
    const first = section
      .getAllByRole('alert')
      .find((a) => /still loading/.test(a.textContent ?? ''));
    fireEvent.click(copyButton);
    await waitFor(() =>
      expect(
        section.getAllByRole('alert').find((a) => /still loading/.test(a.textContent ?? '')),
      ).not.toBe(first),
    );
    // Once read (when the letter shows), the click writes it at once.
    await act(() => gate.release());
    fireEvent.click(copyButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = String(writeText.mock.calls[0]?.[0]);
    expect(copied.startsWith(LETTER_TEXT)).toBe(true);
    expect(copied.endsWith('Sincerely,\nSam Example')).toBe(true);
    expect(copied).not.toContain('sam@example.com');
    expect(
      await section.findByText('Copied. Paste it into the application’s cover letter box.'),
    ).toBeTruthy();
  });

  it('says when the browser refused to copy', async () => {
    writeText.mockRejectedValueOnce(new Error('NotAllowedError'));
    const gate = heldLetterRead();
    await setUp({ wrap: gate.wrap });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    const copyButton = await section.findByRole('button', { name: 'Copy text' });
    await act(() => gate.release());
    fireEvent.click(copyButton);
    expect(
      await section.findByText(
        'Your browser didn’t allow copying. Select the letter’s text in Preview and copy it.',
      ),
    ).toBeTruthy();
    expect(section.queryByText(/^Copied\./)).toBeNull();
  });

  it('says when the letter’s text did not load, and reads it again for the next press', async () => {
    let fail = true;
    const reads = letterReads(async (read) => {
      if (fail) throw new ApiError('server', { status: 500 });
      return read();
    });
    await setUp({ wrap: reads.wrap });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    const copyButton = await section.findByRole('button', { name: 'Copy text' });
    await act(() => reads.settled(1));
    // The read works again from now: the press says it failed, and reads it again.
    fail = false;
    fireEvent.click(copyButton);
    expect(
      await section.findByText('The letter didn’t load, so it wasn’t copied. Try again.'),
    ).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
    // So the next press copies it.
    await act(() => reads.settled(2));
    fireEvent.click(copyButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  });

  it('says a ready letter read without its text is unavailable, not loading (round 2)', async () => {
    const reads = letterReads(async (read) => {
      const { text: _text, letter: _letter, ...view } = (await read()) as Record<string, unknown>;
      return view;
    });
    await setUp({ wrap: reads.wrap });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    const copyButton = await section.findByRole('button', { name: 'Copy text' });
    await act(() => reads.settled(1));
    fireEvent.click(copyButton);
    expect(
      await section.findByText('This letter isn’t available. Rewrite to make a new one.'),
    ).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('says a letter asked for while the résumé is tailored won’t use it (round 2)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    const section = await openSection();
    fireEvent.click(resumeSection().getByRole('button', { name: 'Tailor résumé' }));
    const note = await section.findByText(
      'Your résumé for Acme is being tailored. Wait for it to finish if you want this letter written from it.',
    );
    // Not refused: the button still works, and points to the note.
    const write = section.getByRole('button', { name: 'Write cover letter' });
    expect(write.getAttribute('aria-disabled')).toBeNull();
    expect(write.getAttribute('aria-describedby')).toBe(note.id);
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() => expect(section.queryByText(/is being tailored\./)).toBeNull());
  });

  it('a letter that ended while its pane was closed is not said as just ready', async () => {
    const { clock } = await setUp({ crawlMs: 1000 });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    await section.findByText('Writing your cover letter…');
    // Closed mid-run (Back to Matches), and opened again once the run has ended.
    fireEvent.click(screen.getByRole('button', { name: /Back to Jobs for you/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    clock.now += 2000;
    const again = await openSection();
    await again.findByRole('button', { name: 'Rewrite' });
    expect(again.getAllByRole('status').map((s) => s.textContent)).not.toContain(
      'Your cover letter is ready.',
    );
  });

  it('a run that ends failed reads the shared count again in the résumé section', async () => {
    let used = 1;
    let status = 'processing';
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          const answer = await api.request<T>(m, p, body);
          // The server's count: the run counted while it works, given back when it fails.
          const allowance = { used, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' };
          if (m === 'GET' && p.startsWith('/me/tailorings?')) return { ...answer, allowance };
          if (m === 'GET' && p.startsWith('/me/cover-letters?')) {
            return {
              coverLetters: [
                {
                  documentId: '1'.padStart(26, '0'),
                  jobId: 'x',
                  companyKey: 'greenhouse:acme',
                  status,
                  ...(status === 'failed'
                    ? { error: 'no_resume', message: 'Upload a résumé.' }
                    : {}),
                  createdAt: '2026-11-25T14:59:00.000Z',
                },
              ],
              allowance,
            } as T;
          }
          return answer;
        },
      }),
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const section = await openSection();
    expect(await section.findByText('Writing your cover letter…')).toBeTruthy();
    expect(await pane().findByText(/9 free tailored résumés and letters left/)).toBeTruthy();
    used = 0;
    status = 'failed';
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(await section.findByText('This cover letter wasn’t written.')).toBeTruthy();
    expect(await pane().findByText(/10 free tailored résumés and letters left/)).toBeTruthy();
  });

  it('downloads the PDF or DOCX from fresh links read on the click', async () => {
    const { fake } = await setUp();
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    const read = vi.spyOn(fake, 'request');
    await download(section, 'PDF');
    await waitFor(() => expect(pressed).toEqual([expect.stringMatching(/^data:application\/pdf/)]));
    await download(section, 'DOCX (Word)');
    await waitFor(() => expect(pressed).toHaveLength(2));
    expect(savedAs).toEqual([
      'Sam Example – Cover letter – Acme.pdf',
      'Sam Example – Cover letter – Acme.docx',
    ]);
    // Each click reads its own links (the read for Copy text is not reused: links expire).
    expect(
      read.mock.calls.filter(([m, p]) => m === 'GET' && /^\/me\/cover-letters\/\d+$/.test(p))
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('previews the letter in a dialog, laid out as its files, with Copy and the downloads', async () => {
    await setUp();
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    const open = await section.findByRole('button', { name: 'Preview the cover letter' });
    fireEvent.click(open);
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Your cover letter for Acme' }),
    );
    const page = within(await dialog.findByRole('article', { name: 'Cover letter preview' }));
    expect(page.getByRole('heading', { level: 3, name: 'Sam Example' })).toBeTruthy();
    expect(
      page.getByText('sam@example.com | New York, NY | https://github.com/sam-example'),
    ).toBeTruthy();
    expect(page.getByText('Dear Hiring Manager,')).toBeTruthy();
    expect(
      page.getByText(/^I am applying for the Senior Backend Engineer role at Acme\./),
    ).toBeTruthy();
    expect(page.getByText('Sincerely,')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Copy text' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    fireEvent.click(dialog.getByRole('button', { name: 'Download PDF of the cover letter' }));
    await waitFor(() => expect(pressed).toEqual([expect.stringMatching(/^data:application\/pdf/)]));
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    // Only the job's own sheet (#121) is left open.
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it.each([
    ['no_resume', 422, 'invalid', /Upload a résumé/, 'Go to Résumés'],
    ['cover_letter_busy', 409, 'conflict', /already being written/, undefined],
    ['model_needed', 422, 'invalid', /Cover letters need an AI model/, 'Go to Your own AI key'],
    [
      'ai-key-not-usable',
      422,
      'invalid',
      /AI key is missing or doesn’t work/,
      'Go to Your own AI key',
    ],
    ['no_jobs', 422, 'invalid', /This job has closed or is no longer shown/, undefined],
    ['no_company', 422, 'invalid', /couldn’t find this company’s name/, undefined],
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
      /You’ve used this month’s 10 free tailored résumés and letters/,
      undefined,
    ],
  ] as const)('a refused start (%s) says why', async (code, status, kind, words, link) => {
    await setUp({
      wrap: answering('POST', '/me/cover-letters', () => {
        throw new ApiError(kind, { status, code });
      }),
    });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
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

  it('a Write whose answer was lost says it may have started, and shows the run if it did (round 3)', async () => {
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (m === 'POST' && p === '/me/cover-letters') {
            // Taken, but its answer lost on the way back.
            await api.request<T>(m, p, body);
            throw new ApiError('unsure');
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    expect(
      await section.findByText(
        'We couldn’t tell whether that started. If it did, it shows here in a moment.',
      ),
    ).toBeTruthy();
    // The list read again shows the run that did start.
    expect(await section.findByRole('button', { name: 'Rewrite' })).toBeTruthy();
  });

  it('a failed run says why, and can be tried again', async () => {
    await setUp({
      wrap: answering('GET', '/me/cover-letters?', () => ({
        coverLetters: [
          {
            documentId: '1'.padStart(26, '0'),
            jobId: 'x',
            companyKey: 'greenhouse:acme',
            status: 'failed',
            error: 'no_honest_draft',
            message: 'Every draft said something your résumé does not show, so none was kept.',
            createdAt: '2026-11-25T14:00:00.000Z',
          },
        ],
        allowance: { used: 10, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' },
      })),
    });
    const section = await openSection();
    expect(section.getByText('This cover letter wasn’t written.')).toBeTruthy();
    expect(section.getByText(/Every draft said something your résumé does not show/)).toBeTruthy();
    const write = section.getByRole('button', { name: 'Write cover letter' });
    expect(write.getAttribute('aria-disabled')).toBeNull();
    // The month's runs are used: said by Write, which still starts a run on the user's own key.
    const noRuns = section.getByText(
      'Optional. No free tailored résumés and letters left this month, unless you use your own AI key.',
    );
    expect(write.getAttribute('aria-describedby')).toBe(noRuns.id);
  });

  it('says by Rewrite when no free runs are left, and both notes by Write (review round 2)', async () => {
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          const answer = await api.request<T>(m, p, body);
          if (m === 'GET' && p.startsWith('/me/cover-letters?')) {
            const used = { used: 10, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' };
            return { ...(answer as object), allowance: used } as T;
          }
          return answer;
        },
      }),
    });
    let section = await openSection();
    // No letter yet: the line by Write says so.
    expect(
      section.getByRole('button', { name: 'Write cover letter' }).getAttribute('aria-describedby'),
    ).toBe(section.getByText(/^Optional\. No free tailored résumés and letters left/).id);
    // A written letter: the line under it, by Rewrite.
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    section = within(await screen.findByRole('region', { name: 'Cover letter' }));
    const rewrite = await section.findByRole('button', { name: 'Rewrite' }, { timeout: 5000 });
    const line = section.getByText(
      'No free tailored résumés and letters left this month for a rewrite, unless you use your own AI key.',
    );
    expect(rewrite.getAttribute('aria-describedby')).toBe(line.id);
  });

  it('a failed run with runs left drops "Not written yet" (review round 1, #121 slice 4)', async () => {
    await setUp({
      wrap: answering('GET', '/me/cover-letters?', () => ({
        coverLetters: [
          {
            documentId: '1'.padStart(26, '0'),
            jobId: 'x',
            companyKey: 'greenhouse:acme',
            status: 'failed',
            error: 'no_honest_draft',
            createdAt: '2026-11-25T14:00:00.000Z',
          },
        ],
        allowance: { used: 1, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' },
      })),
    });
    const section = await openSection();
    expect(section.getByText('This cover letter wasn’t written.')).toBeTruthy();
    expect(section.queryByText('Optional. Not written yet.')).toBeNull();
    expect(
      section.getByRole('button', { name: 'Write cover letter' }).getAttribute('aria-describedby'),
    ).toBeNull();
  });

  it('says when the letters did not load, and reads them again on Try again', async () => {
    let fail = true;
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (fail && m === 'GET' && p.startsWith('/me/cover-letters?')) {
            throw new ApiError('server', { status: 500 });
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: BACKEND }));
    const pane = within(screen.getByRole('region', { name: BACKEND }));
    const region = within(await pane.findByRole('region', { name: 'Cover letter' }));
    expect(await region.findByText('Your cover letters didn’t load.')).toBeTruthy();
    fail = false;
    fireEvent.click(region.getByRole('button', { name: 'Try again' }));
    expect(await region.findByRole('button', { name: 'Write cover letter' })).toBeTruthy();
  });

  it('keeps the ready letter shown while a rewrite works, then shows the new one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { clock } = await setUp({ crawlMs: 1000 });
    const section = await openSection();
    fireEvent.click(section.getByRole('button', { name: 'Write cover letter' }));
    await section.findByText('Writing your cover letter…');
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    fireEvent.click(await section.findByRole('button', { name: 'Rewrite' }));
    expect(await section.findByText('Writing your cover letter…')).toBeTruthy();
    // The letter already there stays usable meanwhile.
    expect(section.getByRole('button', { name: 'Download the cover letter' })).toBeTruthy();
    clock.now += 2000;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await waitFor(() => expect(section.queryByText('Writing your cover letter…')).toBeNull());
    expect(await pane().findByText(/8 free tailored résumés and letters left/)).toBeTruthy();
  });

  it('says the free runs left from the letters when the résumés didn’t load (#121 slice 4)', async () => {
    await setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (m === 'GET' && p.startsWith('/me/tailorings?')) {
            throw new ApiError('server', { status: 500 });
          }
          return api.request<T>(m, p, body);
        },
      }),
    });
    await openSection();
    expect(
      await pane().findByText(/10 free tailored résumés and letters left this month/),
    ).toBeTruthy();
  });
});

/**
 * Holds the reads of a ready letter's text (`GET /me/cover-letters/{id}`) until `release`, which
 * resolves once the first read has been answered (whenever it was asked for).
 */
function heldLetterRead() {
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  const reads = letterReads(async (read) => {
    await opened;
    return read();
  });
  return {
    wrap: reads.wrap,
    async release() {
      open();
      await reads.settled(1);
    },
  };
}

/**
 * Answers each read of a ready letter (`GET /me/cover-letters/{id}`) through `answer`;
 * `settled(n)` resolves once the n-th read has been answered (and the page has drawn it).
 */
function letterReads(answer: (read: () => Promise<unknown>) => Promise<unknown>) {
  const ended: Array<() => void> = [];
  const done: Promise<void>[] = [];
  const nth = (n: number) => {
    while (done.length < n) {
      done.push(new Promise((resolve) => ended.push(resolve)));
    }
    return done[n - 1] as Promise<void>;
  };
  let count = 0;
  return {
    wrap: (api: ApiClient): ApiClient => ({
      ...api,
      async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
        if (!(m === 'GET' && /^\/me\/cover-letters\/\d+$/.test(p))) {
          return api.request<T>(m, p, body);
        }
        count += 1;
        nth(count);
        const finish = ended[count - 1] as () => void;
        try {
          return (await answer(() => api.request<T>(m, p, body))) as T;
        } finally {
          // Two timer turns: TanStack Query hands the answer to the page on a timer of its own,
          // queued after this one is (timers of the same delay run in the order queued).
          setTimeout(() => setTimeout(finish, 0), 0);
        }
      },
    }),
    settled: (n: number) => nth(n),
  };
}

/** The letter section after the résumé section changed (the pane stays open). */
async function openSectionAgain() {
  const pane = within(screen.getByRole('region', { name: BACKEND }));
  return within(await pane.findByRole('region', { name: 'Cover letter' }));
}
