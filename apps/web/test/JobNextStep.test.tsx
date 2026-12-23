import type { SkillAnswers } from '@jobdeputy/shared/skill-answers';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchPane } from '../src/components/jobs/match-pane.tsx';
import { MatchesList } from '../src/components/jobs/matches-list.tsx';
import { Sheet } from '../src/components/ui/sheet.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { type ApiClient, ApiContext, type ApiMethod } from '../src/lib/api/index.ts';

const BACKEND = 'Senior Backend Engineer';
const PLATFORM = 'Platform Engineer, Developer Experience';

/** Links pressed here never navigate (happy-dom would follow them). */
const stayHere = (event: MouseEvent) => {
  if ((event.target as Element | null)?.closest?.('a')) event.preventDefault();
};

beforeEach(() => {
  window.history.replaceState(null, '', '/matches');
  document.addEventListener('click', stayHere, true);
});

afterEach(() => {
  document.removeEventListener('click', stayHere, true);
  cleanup();
  vi.useRealTimers();
});

/** Matches with the jobs of the fake's `board` (its name picks what happens there), or a job the
 * person added themselves. `sent`: what the page asked the API to do. */
async function setUp({
  board = 'acme',
  brought,
  crawlMs = 0,
  wrap = (api) => api,
}: {
  board?: string;
  brought?: string;
  crawlMs?: number;
  wrap?: (api: ApiClient) => ApiClient;
} = {}) {
  // Now, as the pane has it: a cooldown is held against the real clock.
  const clock = { now: Date.now() };
  const fake = createFakeApi({ delay: 0, crawlMs, now: () => clock.now });
  if (brought) {
    await fake.request('POST', '/me/jobs', {
      title: brought,
      // The fake finds Acme's posting for a job there (closed, when its title says so).
      companyName: /closed/i.test(brought) ? 'Acme' : 'Example Robotics',
      description: 'Build the robots that sort parcels.',
    });
  } else {
    await fake.request('POST', '/me/crawls', { url: `https://boards.greenhouse.io/${board}` });
  }
  clock.now += 10 * crawlMs;
  const sent: string[] = [];
  const inner = wrap(fake);
  const api: ApiClient = {
    ...inner,
    request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
      if (m !== 'GET') sent.push(`${m} ${p}`);
      return inner.request<T>(m, p, body);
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
  return { fake, clock, sent };
}

async function openJob(title = BACKEND) {
  fireEvent.click(await screen.findByRole('button', { name: title }));
  return within(screen.getByRole('region', { name: title }));
}
type Pane = Awaited<ReturnType<typeof openJob>>;

/** The buttons and links drawn as a main button (the primary style), by their words. */
function mainButtons(title = BACKEND) {
  const pane = screen.getByRole('region', { name: title });
  return Array.from(pane.querySelectorAll<HTMLElement>('button, a'))
    .filter((el) => el.classList.contains('bg-primary'))
    .map((el) => el.textContent?.replace(/\s*(↗|\(.*\))\s*/g, '').trim());
}

const at = (stage: string) =>
  waitFor(() =>
    expect(document.querySelector('[data-stage]')?.getAttribute('data-stage')).toBe(stage),
  );

const getReady = (pane: Pane) => {
  fireEvent.click(pane.getByRole('button', { name: 'Get my application ready' }));
};

/** The main button's Preview opened, the résumé read, and closed. */
async function readIt(pane: Pane, button = 'Review your résumé') {
  fireEvent.click(await pane.findByRole('button', { name: button }));
  const dialog = within(await screen.findByRole('dialog', { name: /résumé for/ }));
  await dialog.findByRole('article');
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
}

const failing =
  (method: ApiMethod, path: string, error: () => Error) =>
  (api: ApiClient): ApiClient => ({
    ...api,
    async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
      if (m === method && p.startsWith(path)) throw error();
      return api.request<T>(m, p, body);
    },
  });

/** Each stage reached as a person would, what it says, and its one main button (none: null). */
const STAGES: {
  stage: string;
  says: string;
  main: string | null;
  title?: string;
  options?: Parameters<typeof setUp>[0];
  steps?: (pane: Pane) => Promise<void> | void;
}[] = [
  { stage: 'new', says: 'Fits you: a strong fit', main: 'Get my application ready' },
  {
    stage: 'tailoring',
    says: 'Getting your résumé ready…',
    main: 'Tailoring…',
    options: { crawlMs: 60_000 },
    steps: getReady,
  },
  {
    stage: 'review',
    says: 'Résumé ready to review',
    main: 'Review your résumé',
    steps: getReady,
  },
  {
    stage: 'review',
    says: 'Résumé ready to review',
    main: 'Review your résumé',
    title: PLATFORM,
    // Read, but below 80%.
    steps: async (pane) => {
      getReady(pane);
      await readIt(pane);
      await pane.findByText(/72%.*still apply/);
    },
  },
  {
    stage: 'ready',
    says: 'Ready to apply',
    main: 'Apply on the employer’s site',
    steps: async (pane) => {
      getReady(pane);
      await readIt(pane);
    },
  },
  {
    stage: 'cooling',
    says: 'Ready, but you can’t apply here yet',
    main: 'Apply on the employer’s site',
    options: { board: 'cooling' },
    steps: async (pane) => {
      getReady(pane);
      await readIt(pane);
    },
  },
  {
    stage: 'asking',
    says: 'Did you apply?',
    main: 'I applied',
    steps: (pane) => {
      fireEvent.click(pane.getByRole('link', { name: /^Apply without tailoring/ }));
    },
  },
  {
    stage: 'no-link',
    says: 'Ready to apply',
    main: 'I applied',
    title: 'Backend Engineer',
    options: { brought: 'Backend Engineer' },
    steps: async (pane) => {
      getReady(pane);
      await readIt(pane);
    },
  },
  {
    stage: 'closed',
    says: 'This job has closed',
    main: 'See your other jobs',
    title: 'Closed Backend Engineer',
    options: { brought: 'Closed Backend Engineer' },
  },
  {
    stage: 'failed',
    says: 'This tailoring didn’t finish.',
    main: 'Try again',
    options: { board: 'run-fails' },
    steps: getReady,
  },
  {
    stage: 'no-allowance',
    says: 'No free résumés left this month',
    main: 'Use your own AI key',
    options: { board: 'none-left' },
  },
  {
    stage: 'draft',
    says: 'Claude drafted your résumé',
    main: 'Review the draft',
    options: { board: 'drafted' },
  },
  {
    stage: 'draft-read',
    says: 'Claude drafted your résumé',
    main: 'Use this draft',
    options: { board: 'drafted' },
    steps: async (pane) => {
      await readIt(pane, 'Review the draft');
    },
  },
  {
    stage: 'unread',
    says: 'Your tailored résumés didn’t load.',
    main: 'Try again',
    options: {
      wrap: failing('GET', '/me/tailorings?', () => new ApiError('server', { status: 500 })),
    },
  },
];

describe('one next step for each stage (#854)', () => {
  it.each(STAGES)(
    '$stage: “$says”, and only $main',
    async ({ stage, says, main, title, options, steps }) => {
      await setUp(options);
      const pane = await openJob(title);
      if (stage !== 'unread') await pane.findAllByText(/^(Not made yet|Claude drafted one)$/);
      await steps?.(pane);
      await at(stage);
      // The question names its group; the other stages are a heading.
      expect(
        stage === 'asking'
          ? pane.getByRole('group', { name: says })
          : pane.getByRole('heading', { level: 3, name: says }),
      ).toBeTruthy();
      expect(mainButtons(title)).toEqual(main === null ? [] : [main]);
    },
  );

  it('starts nothing by itself: a résumé is made on the click only, once', async () => {
    const { sent } = await setUp();
    const pane = await openJob();
    await at('new');
    expect(sent).toEqual([]);
    getReady(pane);
    await at('review');
    expect(sent).toEqual(['POST /me/tailorings']);
    // Looked at, and the site opened: still nothing recorded until they say so.
    await readIt(pane);
    fireEvent.click(await pane.findByRole('link', { name: /^Apply on the employer’s site/ }));
    await at('asking');
    fireEvent.click(pane.getByRole('button', { name: 'Not yet' }));
    await at('ready');
    expect(sent).toEqual(['POST /me/tailorings']);
  });

  it('gives the focus to what comes next, never dropping it', async () => {
    await setUp();
    const pane = await openJob();
    await at('new');
    const start = pane.getByRole('button', { name: 'Get my application ready' });
    start.focus();
    fireEvent.click(start);
    await at('review');
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    await readIt(pane);
    // The Preview closes onto the next step's button.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        pane.getByRole('link', { name: /^Apply on the employer’s site/ }),
      ),
    );
  });
});

describe('the next step keeps its place (#905)', () => {
  const next = () => document.querySelector('[data-stage]') as HTMLElement;
  /** The words in the main button's place while there is none, unread: the heading says it. */
  const waiting = (words: string) => {
    const said = within(next()).getByText(words);
    expect(said.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(said.closest('[role="status"]')).toBeNull();
    // The button's own box, so as tall as the button.
    expect(said.classList.contains('min-h-12')).toBe(true);
    expect(mainButtons()).toEqual([]);
  };

  it('says it is reading, then making the résumé, where the main button is', async () => {
    let answer = () => {};
    const read = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { clock, sent } = await setUp({
      crawlMs: 60_000,
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (m === 'GET' && p.startsWith('/me/tailorings?companyKey')) await read;
          return api.request<T>(m, p, body);
        },
      }),
    });
    const pane = await openJob();
    await at('loading');
    waiting('Loading…');
    answer();
    await at('new');
    const start = pane.getByRole('button', { name: 'Get my application ready' });
    start.focus();
    fireEvent.click(start);
    await at('tailoring');
    // The same button, at work: it keeps the focus and takes no press.
    expect(start.isConnected).toBe(true);
    expect(mainButtons()).toEqual(['Tailoring…']);
    expect(start.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(start);
    fireEvent.click(start);
    expect(sent).toEqual(['POST /me/tailorings']);
    // Its name is outside the status region, which says the stage once.
    expect(start.closest('[role="status"]')).toBeNull();
    expect(within(next()).getByRole('status').textContent).toBe(
      'Getting your résumé ready…This takes a minute or two. You can keep browsing.',
    );
    // Made: still that button, still with the focus, now to review it.
    clock.now += 1_000_000;
    await waitFor(() => expect(start.textContent).toBe('Review your résumé'), { timeout: 10_000 });
    expect(start.isConnected).toBe(true);
    expect(document.activeElement).toBe(start);
    expect(start.getAttribute('aria-disabled')).toBeNull();
    // The run is asked about every 5 s.
  }, 20_000);

  /** A pane whose company's résumés are `tailorings`. */
  const withRuns = (tailorings: unknown[]) =>
    setUp({
      wrap: (api) => ({
        ...api,
        async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
          if (m === 'GET' && p.startsWith('/me/tailorings?companyKey')) {
            const allowance = { used: 1, perMonth: 10, nextAt: '2026-12-01T00:00:00.000Z' };
            return { tailorings, allowance } as T;
          }
          return api.request<T>(m, p, body);
        },
      }),
    });

  it('says an edit is being saved in the same button', async () => {
    const run = { documentId: 'd2', status: 'queued', editedFrom: 'd1', jobs: [] };
    await withRuns([{ ...run, createdAt: '2026-11-25T15:00:00.000Z' }]);
    await openJob();
    await at('tailoring');
    expect(mainButtons()).toEqual(['Saving…']);
  });

  it('keeps no place for a button on a job applied to, which has none', async () => {
    const job = {
      jobId: 'j1',
      title: BACKEND,
      companyKey: 'acme',
      locations: [],
      firstSeenAt: '2026-11-25T15:00:00.000Z',
      status: 'applied' as const,
      hasDescription: false,
    };
    const nothing = () => {};
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ApiContext.Provider value={createFakeApi({ delay: 0 })}>
          <Sheet open>
            <MatchPane
              job={job}
              onClose={nothing}
              onWorking={nothing}
              onWritingLetter={nothing}
              onApplied={nothing}
              onGone={nothing}
              onFailed={nothing}
            />
          </Sheet>
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    await at('applied');
    expect(mainButtons()).toEqual([]);
    expect(within(next()).queryByText(/^(Tailoring|Loading)…$/)).toBeNull();
    expect(next().querySelector('[data-label]')?.parentElement?.className).toMatch(/\bhidden\b/);
  });

  it('keeps the place with words no one finds or hears twice', async () => {
    await setUp();
    const pane = await openJob();
    await at('new');
    expect(pane.getAllByText(/^Your deputy tailors your résumé/)).toHaveLength(1);
    expect(within(next()).queryByText('Résumé ready to review')).toBeNull();
    const holds = next().querySelectorAll('[data-line], [data-label]');
    expect(holds.length).toBeGreaterThan(0);
    for (const hold of holds) {
      expect(hold.getAttribute('aria-hidden')).toBe('true');
      expect(hold.closest('[role="status"]')).toBeNull();
    }
  });
});

describe('what the pane could do before is still there (#854)', () => {
  const menuItems = async (pane: Pane, menu: string) => {
    fireEvent.keyDown(pane.getByRole('button', { name: menu }), { key: 'Enter' });
    const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    return items;
  };

  it('before a résumé: applying, the form filled, tailoring, the letter, the posting', async () => {
    await setUp();
    const pane = await openJob();
    await pane.findByText('Not made yet');
    expect(pane.getByRole('link', { name: /^Apply without tailoring/ })).toBeTruthy();
    for (const name of [/^Fill the form for me/, 'Tailor résumé', 'Write cover letter', /Close/]) {
      expect(pane.getByRole('button', { name }), String(name)).toBeTruthy();
    }
    expect(await pane.findByRole('link', { name: /^Open the posting/ })).toBeTruthy();
  });

  it('with a résumé and a letter: each one’s Preview, Download, Edit and new version', async () => {
    await setUp();
    const pane = await openJob(PLATFORM);
    await pane.findByText('Not made yet');
    getReady(pane);
    await at('review');
    fireEvent.click(pane.getByRole('button', { name: 'Write cover letter' }));
    const letter = within(pane.getByRole('region', { name: 'Cover letter' }));
    await letter.findByRole('button', { name: /^Preview/ });
    const resume = within(pane.getByRole('region', { name: 'Your résumé for Acme' }));
    expect(resume.getByRole('button', { name: 'Preview' })).toBeTruthy();
    expect(await menuItems(pane, 'Download the résumé')).toEqual(['PDF', 'DOCX (Word)']);
    expect(await menuItems(pane, 'More for this résumé')).toEqual(['Edit', 'Re-tailor']);
    // Quieter, beside the next step.
    const next = within(document.querySelector('[data-stage]') as HTMLElement);
    expect(next.getByRole('link', { name: /^Apply on the employer’s site/ })).toBeTruthy();
    expect(next.getByRole('button', { name: /^Download/ })).toBeTruthy();
    expect(next.getByRole('button', { name: /^Fill the form for me/ })).toBeTruthy();
    // Under Why?: why it fits, and the skills.
    const why = within(pane.getByText('Why?').closest('details') as HTMLElement);
    expect(why.getByRole('heading', { name: 'Why it fits' })).toBeTruthy();
    expect(why.getByRole('button', { name: 'I have this: Kafka' })).toBeTruthy();
  });
});

describe('the skill questions, one at a time (#854)', () => {
  async function asked() {
    const { fake, sent } = await setUp();
    await fake.request('PUT', '/me/profile', { version: 0, firstName: 'Sam', lastName: 'Example' });
    const pane = await openJob(PLATFORM);
    await pane.findByText('Not made yet');
    getReady(pane);
    await pane.findByText('This job asks for Kafka. Do you have it?');
    sent.length = 0;
    return { fake, sent, pane };
  }

  it('asks one, counts them, and saves the same answers as before', async () => {
    const { fake, sent, pane } = await asked();
    expect(pane.getByText('1 of 2')).toBeTruthy();
    expect(pane.queryByText(/Terraform/)).toBeNull();
    fireEvent.click(pane.getByRole('button', { name: 'I have this: Kafka' }));
    // The next question takes the answered one's place, and the focus.
    const next = await pane.findByText('This job asks for Terraform. Do you have it?');
    expect(pane.getByText('2 of 2')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(next));
    fireEvent.click(pane.getByRole('button', { name: 'I’ll learn it: Terraform' }));
    await waitFor(() => expect(pane.queryByText(/^This job asks for/)).toBeNull());
    expect(sent).toEqual(['POST /me/profile/skills', 'PUT /me/skill-answers']);
    expect((await fake.request<{ skills: string[] }>('GET', '/me/profile')).skills).toEqual([
      'Kafka',
    ]);
    expect((await fake.request<SkillAnswers>('GET', '/me/skill-answers')).entries).toMatchObject([
      { skill: 'Terraform', answer: 'learning', jobIds: [expect.any(String)] },
    ]);
    // Taken back: asked again.
    fireEvent.click(pane.getByRole('button', { name: 'Undo: Terraform' }));
    expect(await pane.findByText('This job asks for Terraform. Do you have it?')).toBeTruthy();
    await act(async () => {});
    expect((await fake.request<SkillAnswers>('GET', '/me/skill-answers')).entries).toEqual([]);
  });

  it('shows them all when asked, each with its three answers', async () => {
    const { pane } = await asked();
    fireEvent.click(pane.getByRole('button', { name: 'See all 2' }));
    for (const skill of ['Kafka', 'Terraform']) {
      for (const answer of ['I have this', 'I’ll learn it', 'Not for me']) {
        expect(pane.getByRole('button', { name: `${answer}: ${skill}` })).toBeTruthy();
      }
    }
    fireEvent.click(pane.getByRole('button', { name: 'One at a time' }));
    expect(pane.queryByRole('button', { name: 'I have this: Terraform' })).toBeNull();
  });
});
