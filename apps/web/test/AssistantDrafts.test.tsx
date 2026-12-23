import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchesList } from '../src/components/jobs/matches-list.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { type ApiClient, ApiContext, type ApiMethod } from '../src/lib/api/index.ts';

// #287: an assistant's résumé and letter drafts in the job pane, and Use this draft.

beforeEach(() => {
  window.history.replaceState(null, '', '/matches');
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
  cleanup();
  vi.unstubAllGlobals();
});

const BACKEND = 'Senior Backend Engineer';

/** Every request the app sent, as `METHOD path`. */
let sent: string[] = [];

/** A board's jobs read (the fake's "drafted" board has Claude's drafts), Matches shown. */
async function setUp(board: string, wrap?: (api: ApiClient) => ApiClient) {
  sent = [];
  const fake = createFakeApi({ delay: 0, crawlMs: 0 });
  await fake.request('POST', '/me/crawls', { url: `https://boards.greenhouse.io/${board}` });
  const base = wrap ? wrap(fake) : fake;
  const api: ApiClient = {
    ...base,
    request<T>(method: ApiMethod, path: `/${string}`, body?: unknown): Promise<T> {
      sent.push(`${method} ${path}`);
      return base.request<T>(method, path, body);
    },
  };
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <MatchesList version="v1" />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: BACKEND });
  return { fake };
}

/** The open job's résumé and letter sections, once read. */
async function openJob(company: string) {
  fireEvent.click(screen.getByRole('button', { name: BACKEND }));
  const pane = within(screen.getByRole('region', { name: BACKEND }));
  const resume = await pane.findByRole('region', { name: `Your résumé for ${company}` });
  const letter = await pane.findByRole('region', { name: 'Cover letter' });
  await waitFor(() => expect(resume.getAttribute('aria-busy')).toBeNull());
  await waitFor(() => expect(letter.getAttribute('aria-busy')).toBeNull());
  return { resume: within(resume), letter: within(letter) };
}

/** An API that answers `method path…` with `answer` (or throws it), else as `api`. */
function answering(method: string, path: string, answer: () => unknown) {
  return (api: ApiClient): ApiClient => ({
    ...api,
    async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
      if (m === method && p.startsWith(path)) return answer() as T;
      return api.request<T>(m, p, body);
    },
  });
}

/** The résumé changed: Use is refused, and the lists read again say no draft is usable. */
function baseChanged(api: ApiClient): ApiClient {
  let changed = false;
  const unusable = <V extends { usable?: boolean }>(list: V[] | undefined) =>
    list?.map((v) => (v.usable ? { ...v, usable: false } : v));
  return {
    ...api,
    async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
      if (m === 'POST' && p.startsWith('/me/drafts/')) {
        changed = true;
        throw new ApiError('conflict', { status: 409, code: 'base_changed' });
      }
      const answer = await api.request<T>(m, p, body);
      if (!changed || !p.includes('drafts=include')) return answer;
      const read = answer as {
        tailorings?: { usable?: boolean }[];
        coverLetters?: { usable?: boolean }[];
      };
      return {
        ...read,
        ...(read.tailorings ? { tailorings: unusable(read.tailorings) } : {}),
        ...(read.coverLetters ? { coverLetters: unusable(read.coverLetters) } : {}),
      } as T;
    },
  };
}

describe('an assistant’s drafts in the job pane (#287)', () => {
  it('offers Claude’s usable résumé draft in its own card, the person’s list read apart', async () => {
    await setUp('drafted');
    const { resume } = await openJob('Drafted');
    const card = await resume.findByRole('article', {
      name: 'Claude drafted a résumé for this company',
    });
    const draft = within(card);
    expect(draft.getByText(/^Drafted .*only you know it’s all true/)).toBeTruthy();
    expect(draft.getByText('It covers 91% of what this job asks for.')).toBeTruthy();
    expect(draft.getByRole('button', { name: 'Preview Claude’s draft résumé' })).toBeTruthy();
    expect(draft.getByRole('button', { name: 'Download Claude’s draft résumé' })).toBeTruthy();
    expect(draft.getByRole('button', { name: 'Use this draft (Claude’s résumé)' })).toBeTruthy();
    // The person's own list is unchanged: nothing of theirs yet, so Tailor résumé, no score.
    expect(resume.getByRole('button', { name: 'Tailor résumé' })).toBeTruthy();
    expect(sent.some((r) => r.includes('/me/tailorings?') && r.includes('drafts=include'))).toBe(
      true,
    );
    expect(sent.some((r) => r.includes('/me/tailorings?') && !r.includes('drafts='))).toBe(true);
    // The box under the fit points at it: a way to a number.
    const match = within(
      screen.getByRole('region', { name: /^Your résumé( covers .*)?$|^Résumé not/ }),
    );
    expect(
      match.getByText(
        'Use the draft below, or tailor your résumé, to see how much of this job it covers.',
      ),
    ).toBeTruthy();
  });

  it("#611: labels a draft's skills score as skills only, in its card and once used", async () => {
    // Every score the API answers made from the skills found in code (no AI read the job).
    const skillsOnly = (api: ApiClient): ApiClient => ({
      ...api,
      async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
        const answer = await api.request<T>(m, p, body);
        const mark = (v: unknown) => {
          const scores = (v as { scores?: Record<string, unknown>[] } | undefined)?.scores;
          for (const s of scores ?? []) s.keywordSource = 'word_list';
        };
        const read = answer as { tailorings?: unknown[]; tailoring?: unknown } | undefined;
        read?.tailorings?.forEach(mark);
        mark(read?.tailoring);
        mark(read);
        return answer;
      },
    });
    await setUp('drafted', skillsOnly);
    const { resume } = await openJob('Drafted');
    const card = await resume.findByRole('article', {
      name: 'Claude drafted a résumé for this company',
    });
    expect(
      within(card).getByText(
        'Skills match for this job: 91%. Skills only, not everything the job asks for.',
      ),
    ).toBeTruthy();
    expect(within(card).queryByText('It covers 91% of what this job asks for.')).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: /^Use this draft/ }));
    // Once used, the match box names it a skills match, never held to the 80% line.
    const match = within(await screen.findByRole('region', { name: /^Skills match/ }));
    expect(await match.findByText(/ 91%/)).toBeTruthy();
    expect(match.getByText(/^Skills only: no AI has read this job yet/)).toBeTruthy();
    expect(match.queryByText('Ready to apply: 80% or more.')).toBeNull();
    expect(
      screen.queryByRole('region', { name: /^Your résumé( covers .*)?$|^Résumé not/ }),
    ).toBeNull();
  });

  it('never offers a draft older than the person’s own version, ready or being made', async () => {
    await setUp('drafted');
    const { resume } = await openJob('Drafted');
    await resume.findByRole('article', { name: /drafted a résumé/ });
    // The person tailors: their run, newer than the draft, is current; the draft is not offered.
    fireEvent.click(resume.getByRole('button', { name: 'Tailor résumé' }));
    await waitFor(() =>
      expect(resume.queryByRole('article', { name: /drafted a résumé/ })).toBeNull(),
    );
    expect(await resume.findByRole('button', { name: 'More for this résumé' })).toBeTruthy();
  });

  it('Use this draft calls the route, then the section shows it as the current résumé', async () => {
    await setUp('drafted');
    const { resume } = await openJob('Drafted');
    const card = await resume.findByRole('article', {
      name: 'Claude drafted a résumé for this company',
    });
    fireEvent.click(within(card).getByRole('button', { name: /^Use this draft/ }));
    await waitFor(() =>
      expect(resume.queryByRole('article', { name: /drafted a résumé/ })).toBeNull(),
    );
    expect(sent.filter((r) => /^POST \/me\/drafts\/\w+\/use$/.test(r))).toHaveLength(1);
    // Said once (its card has gone), and shown as theirs: its line, its actions, its score.
    expect(
      await resume.findByText('You’re using Claude’s draft. It’s your résumé for Drafted now.'),
    ).toBeTruthy();
    expect(await resume.findByText(/^Drafted by Claude .*You chose it\.$/)).toBeTruthy();
    expect(resume.getByRole('button', { name: 'More for this résumé' })).toBeTruthy();
    expect(resume.queryByRole('button', { name: 'Tailor résumé' })).toBeNull();
    const match = within(
      screen.getByRole('region', { name: /^Your résumé( covers .*)?$|^Résumé not/ }),
    );
    expect(await match.findByText(/ 91%/)).toBeTruthy();
    // Its button has gone: focus is on the section's heading, not lost to the page.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        resume.getByRole('heading', { name: 'Your résumé for Drafted' }),
      ),
    );
  });

  it('shows Claude’s letter draft, and Use this draft makes it the job’s letter', async () => {
    await setUp('drafted');
    const { letter } = await openJob('Drafted');
    const card = await letter.findByRole('article', {
      name: 'Claude drafted a cover letter for this job',
    });
    const draft = within(card);
    expect(draft.getByRole('button', { name: 'Preview Claude’s draft cover letter' })).toBeTruthy();
    // Copy text is the person's letter's, in the pane: a draft's is in its preview.
    expect(draft.queryByRole('button', { name: 'Copy text' })).toBeNull();
    expect(letter.getByRole('button', { name: 'Write cover letter' })).toBeTruthy();
    fireEvent.click(draft.getByRole('button', { name: 'Use this draft (Claude’s cover letter)' }));
    expect(
      await letter.findByText(
        'You’re using Claude’s draft. It’s your cover letter for this job now.',
      ),
    ).toBeTruthy();
    expect(await letter.findByText(/^Drafted by Claude .*You chose it\.$/)).toBeTruthy();
    expect(letter.getByRole('button', { name: 'Copy text' })).toBeTruthy();
    expect(letter.getByRole('button', { name: 'Rewrite' })).toBeTruthy();
    expect(letter.queryByRole('article')).toBeNull();
  });

  it('never shows a failed draft as the person’s failure, nor offers it', async () => {
    await setUp('draft-fails');
    const { resume } = await openJob('Draft fails');
    // Read, and nothing said of it: the person's section is as if no run was made.
    await waitFor(() =>
      expect(sent.some((r) => r.includes('/me/tailorings?') && r.includes('drafts=include'))).toBe(
        true,
      ),
    );
    expect(resume.getByRole('button', { name: 'Tailor résumé' })).toBeTruthy();
    expect(resume.queryByText('This tailoring didn’t finish.')).toBeNull();
    expect(resume.queryByText(/Tailoring your résumé/)).toBeNull();
    expect(resume.queryByRole('article')).toBeNull();
  });

  it('says a draft being made quietly, never as the person’s run', async () => {
    const drafting = {
      tailorings: [
        {
          documentId: '01J8ZQ4Y3N5W6X7Y8Z9A0B1C9Z',
          companyKey: 'greenhouse:acme',
          companyName: 'Acme',
          jobIds: [],
          status: 'processing',
          draftedBy: 'claude',
          createdAt: new Date().toISOString(),
        },
      ],
      allowance: { used: 0, perMonth: 10, nextAt: '2027-01-01T00:00:00.000Z' },
    };
    await setUp('acme', (api) => ({
      ...api,
      async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
        if (m === 'GET' && p.startsWith('/me/tailorings?') && p.includes('drafts=include')) {
          return drafting as T;
        }
        return api.request<T>(m, p, body);
      },
    }));
    const { resume } = await openJob('Acme');
    expect(await resume.findByText('Claude is drafting a résumé for this company.')).toBeTruthy();
    expect(resume.queryByText(/Tailoring your résumé/)).toBeNull();
    expect(resume.getByRole('button', { name: 'Tailor résumé' })).toBeTruthy();
  });

  it('says why a draft wasn’t used in the section, after its card has gone', async () => {
    await setUp('drafted', baseChanged);
    const { resume } = await openJob('Drafted');
    const card = await resume.findByRole('article', { name: /drafted a résumé/ });
    const use = within(card).getByRole('button', { name: /^Use this draft/ });
    use.focus();
    fireEvent.click(use);
    await waitFor(() => expect(resume.queryByRole('article')).toBeNull());
    const alert = resume
      .getAllByRole('alert')
      .find((a) => /^Your résumé changed after this draft was made/.test(a.textContent ?? ''));
    expect(alert).toBeTruthy();
    expect(resume.getByRole('button', { name: 'Tailor résumé' })).toBeTruthy();
    // The card held the focus (its Use button): the section's heading has it now.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        resume.getByRole('heading', { name: 'Your résumé for Drafted' }),
      ),
    );
  });

  it('keeps the focus in the letter section when a refused letter draft’s card goes', async () => {
    await setUp('drafted', baseChanged);
    const { letter } = await openJob('Drafted');
    const card = await letter.findByRole('article', { name: /drafted a cover letter/ });
    const use = within(card).getByRole('button', { name: /^Use this draft/ });
    use.focus();
    fireEvent.click(use);
    await waitFor(() => expect(letter.queryByRole('article')).toBeNull());
    expect(
      await letter.findByText(/^Your résumé changed after this letter was drafted/),
    ).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(letter.getByRole('heading', { name: 'Cover letter' })),
    );
  });

  it('says a letter draft’s closed job as a letter’s', async () => {
    await setUp(
      'drafted',
      answering('POST', '/me/drafts/', () => {
        throw new ApiError('invalid', { status: 422, code: 'no_jobs' });
      }),
    );
    const { letter } = await openJob('Drafted');
    const card = await letter.findByRole('article', { name: /drafted a cover letter/ });
    fireEvent.click(within(card).getByRole('button', { name: /^Use this draft/ }));
    expect(
      await letter.findByText('This job has closed or is hidden, so the draft wasn’t used.'),
    ).toBeTruthy();
  });
});
