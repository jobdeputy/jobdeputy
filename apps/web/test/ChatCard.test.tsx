import type { ChatChange } from '@jobdeputy/shared/chat';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ApiClient, ApiError } from '../src/lib/api/client.ts';
import { type JobSummary, type Matches, matchesKey } from '../src/lib/api/jobs.ts';
import { ask, KEPT, openChat, panel, wide, withKey } from './open-chat.tsx';

/** #857 (0036, Decision 4): a change the chat suggests: nothing is changed without the person's click. */

beforeEach(() => wide(false));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

const PLACES = [{ country: 'US' }];

/** Acme's jobs read, one of them applied to; two target roles; search settings. */
async function setUp(api: ApiClient) {
  await withKey(api);
  await api.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
  const { jobs } = await api.request<Matches>('GET', '/me/matches');
  await api.request('PUT', `/me/jobs/${jobs[0]?.jobId}/stage`, { stage: 'applied', from: 'new' });
  for (const title of ['Backend Engineer', 'Data Engineer']) {
    await api.request('POST', '/me/roles', { title });
  }
  await api.request('PUT', '/me/preferences/search', {
    ...{ version: 0, locations: PLACES, workplace: ['remote'], excludeKeywords: ['crypto'] },
  });
}

type Kind = 'stage' | 'roles' | 'search';
const NAMES: Record<Kind, RegExp> = {
  stage: /^Change the stage of .+ at Acme/,
  roles: /^Change your target roles\?$/,
  search: /^Change your search settings\?$/,
};

/** A suggestion of this kind, on the screen, and the writes sent from then on. */
async function suggest(kind: Kind) {
  const opened = await openChat({ setUp, answer: `card-${kind}` });
  const { api } = opened;
  const saved = {
    job: (await api.request<{ jobs: JobSummary[] }>('GET', '/me/applications?limit=50'))
      .jobs[0] as JobSummary,
    roles: (await api.request<{ roles: { roleId: string; title: string }[] }>('GET', '/me/roles'))
      .roles,
  };
  const real = api.request.bind(api);
  const request = vi.spyOn(api, 'request');
  await ask('Please change it');
  const card = await within(panel()).findByRole('group', { name: NAMES[kind] });
  await within(panel()).findByRole('button', { name: 'Send' });
  const writes = () =>
    request.mock.calls.filter(([method]) => method !== 'GET').map((call) => call.slice(0, 3));
  const press = (name: string) => {
    const button = within(card).getByRole('button', { name });
    button.focus();
    fireEvent.click(button);
  };
  return { ...opened, saved, card, real, request, writes, press };
}
const kept = () => JSON.parse(sessionStorage.getItem(KEPT) ?? '[]');

/** What each change is, on the card and as the page's own call. */
const EXPECTED: Record<
  Kind,
  {
    words: string[];
    page: string;
    writes: (saved: Awaited<ReturnType<typeof suggest>>['saved']) => unknown[];
  }
> = {
  stage: {
    words: ['Now', 'Applied', 'After', 'Interviewing'],
    page: '/applications',
    writes: ({ job }) => [
      ['PUT', `/me/jobs/${job.jobId}/stage`, { stage: 'interviewing', from: 'applied' }],
    ],
  },
  roles: {
    words: [
      'Backend Engineer',
      'Data Engineer',
      'Site Reliability Engineer',
      'Removed, with anything else saved for them: Data Engineer.',
    ],
    page: '/profile',
    writes: ({ roles }) => [
      ['DELETE', `/me/roles/${roles[1]?.roleId}`],
      ['POST', '/me/roles', { title: 'Site Reliability Engineer' }],
    ],
  },
  search: {
    words: ['Places', 'United States', 'Seattle, Washington', 'Lowest pay', '150,000 USD a year'],
    page: '/profile',
    writes: () => [
      [
        'PUT',
        '/me/preferences/search',
        {
          version: 1,
          locations: [{ city: 'Seattle', region: 'Washington', country: 'US' }],
          minSalary: { amount: 150_000, currency: 'USD', period: 'year' },
          // What the card doesn't name goes along as it is saved.
          workplace: ['remote'],
          excludeKeywords: ['crypto'],
          employmentTypes: [],
          seniority: [],
        },
      ],
    ],
  },
};
const KINDS = Object.keys(EXPECTED) as Kind[];

it('Jobs for you is read again once search settings change (#1036: they leave jobs out)', async () => {
  const { card, press } = await suggest('search');
  const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
  press('Make this change');
  await within(card).findByRole('link');
  expect(invalidate).toHaveBeenCalledWith({ queryKey: matchesKey });
});

describe.each(KINDS)('a card for %s', (kind) => {
  it('says what would change, and changes nothing by itself', async () => {
    const { card, writes } = await suggest(kind);
    for (const words of EXPECTED[kind].words) expect(card.textContent).toContain(words);
    const buttons = within(card).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['Make this change', 'Not now']);
    for (const button of buttons) {
      const describedBy = button.getAttribute('aria-describedby') ?? '';
      expect(document.getElementById(describedBy)?.textContent).toMatch(NAMES[kind]);
    }
    await waitFor(() =>
      expect(within(panel()).getByText(/1 change is waiting for you to choose/)).toBeTruthy(),
    );
    expect(writes()).toEqual([]);
  });

  it('makes exactly that change on the click, by the page’s own call, and once', async () => {
    const { card, writes, saved, press } = await suggest(kind);
    // Two presses before anything is drawn again.
    const confirm = within(card).getByRole('button', { name: 'Make this change' });
    act(() => {
      confirm.focus();
      confirm.click();
      confirm.click();
    });
    const link = await within(card).findByRole('link');
    expect(card.textContent).toContain('Done.');
    expect(link.getAttribute('href')).toBe(EXPECTED[kind].page);
    expect(writes()).toEqual(EXPECTED[kind].writes(saved));
    expect(within(card).queryByRole('button')).toBeNull();
    // The buttons are gone: the focus is on what the card says now, not lost.
    expect(document.activeElement).toBe(card);
    expect(kept()[0].cards[0].state).toBe('done');
    expect(() => press('Make this change')).toThrow();
  });

  it('is put away without a call', async () => {
    const { card, request, press } = await suggest(kind);
    const before = request.mock.calls.length;
    press('Not now');
    expect(card.textContent).toContain('Not changed.');
    expect(within(card).queryByRole('button')).toBeNull();
    expect(document.activeElement).toBe(card);
    expect(request.mock.calls.length).toBe(before);
    expect(kept()[0].cards[0].state).toBe('dismissed');
  });

  it('leaves it alone when it was changed since', async () => {
    const { api, card, writes, saved, press } = await suggest(kind);
    if (kind === 'stage') {
      const path = `/me/jobs/${saved.job.jobId}/stage` as const;
      await api.request('PUT', path, { stage: 'rejected', from: 'applied' });
    } else if (kind === 'roles') {
      await api.request('POST', '/me/roles', { title: 'Chef' });
    } else {
      await api.request('PUT', '/me/preferences/search', { version: 1, locations: [] });
    }
    const elsewhere = writes().length;
    press('Make this change');
    expect(await within(card).findByText(/^This changed after I suggested it/)).toBeTruthy();
    expect(writes()).toHaveLength(elsewhere);
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('says why in the app’s words when the save is refused, and can be tried again', async () => {
    const { card, real, request, press } = await suggest(kind);
    let down = true;
    request.mockImplementation((method, path, body) =>
      down && method !== 'GET' ? Promise.reject(new ApiError('offline')) : real(method, path, body),
    );
    press('Make this change');
    const words = kind === 'stage' ? /You’re offline/ : /That didn’t save\. Check your connection/;
    expect(await within(card).findByText(words)).toBeTruthy();
    expect(kept()[0].cards[0]).toMatchObject({ state: 'refused', problem: 'offline' });
    down = false;
    press('Make this change');
    expect(await within(card).findByText(/Done\./)).toBeTruthy();
  });
});

describe('a card', () => {
  it('whose save lost its answer is done once what is saved says so, never saved twice', async () => {
    const { card, real, request, writes, press } = await suggest('stage');
    request.mockImplementation(async (method, path, body) => {
      const answer = await real(method, path, body);
      if (method !== 'GET') throw new ApiError('unsure');
      return answer as never;
    });
    press('Make this change');
    expect(await within(card).findByText(/We couldn’t tell whether that saved/)).toBeTruthy();
    press('Make this change');
    expect(await within(card).findByText(/Done\./)).toBeTruthy();
    expect(writes()).toHaveLength(1);
  });

  it('says the page’s own reason where a company takes no more applications for now', async () => {
    const { card, real, request, press } = await suggest('stage');
    request.mockImplementation((method, path, body) =>
      method === 'GET'
        ? real(method, path, body)
        : Promise.reject(new ApiError('conflict', { status: 409, code: 'cooling-down' })),
    );
    press('Make this change');
    expect(await within(card).findByText(/you reached the limit of applications/)).toBeTruthy();
  });

  it('comes back from a reload as it was, and one altered meanwhile is gone', async () => {
    const first = await suggest('stage');
    const [exchange] = kept();
    const [{ change }] = exchange.cards;
    first.unmount();
    cleanup();
    const altered = { ...change, after: 'made-up' };
    sessionStorage.setItem(
      KEPT,
      JSON.stringify([
        { ...exchange, cards: [{ change: altered, state: 'open' }, exchange.cards[0]] },
      ]),
    );
    const { api } = await openChat({ setUp });
    const cards = await within(panel()).findAllByRole('group', { name: NAMES.stage });
    expect(cards).toHaveLength(1);
    const request = vi.spyOn(api, 'request');
    const confirm = within(cards[0] as HTMLElement).getByRole('button', {
      name: 'Make this change',
    });
    fireEvent.click(confirm);
    expect(await within(cards[0] as HTMLElement).findByText(/Done\./)).toBeTruthy();
    // Read again first, then saved.
    const calls = request.mock.calls.map(([method, path]) => `${method} ${path}`);
    expect(calls.filter((call) => call.includes(change.jobId)).slice(0, 2)).toEqual([
      `GET /me/jobs/${change.jobId}`,
      `PUT /me/jobs/${change.jobId}/stage`,
    ]);
  });

  it('chosen on while the next answer arrives stays chosen on, and both are kept', async () => {
    const { card, how, press } = await suggest('search');
    how.answer = 'slow';
    await ask('And now?');
    await within(panel()).findByRole('button', { name: 'Stop' });
    press('Make this change');
    expect(await within(card).findByText(/Done\./)).toBeTruthy();
    await within(panel()).findByText('Senior Backend Engineer');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Stop' }));
    expect(kept()[0].cards[0].state).toBe('done');
    expect(kept()[1]).toMatchObject({ message: 'And now?', state: 'stopped' });
  });

  it('being saved when a new conversation starts says nothing about the new one’s card', async () => {
    const { real, request, writes, press, how } = await suggest('stage');
    let release = () => {};
    request.mockImplementation(async (method, path, body) => {
      if (method !== 'GET') {
        await new Promise<void>((done) => {
          release = done;
        });
      }
      return real(method, path, body) as never;
    });
    press('Make this change');
    await waitFor(() => expect(writes()).toHaveLength(1));
    fireEvent.click(within(panel()).getByRole('button', { name: 'New conversation' }));
    how.answer = 'card-roles';
    await ask('And my roles?');
    const next = await within(panel()).findByRole('group', { name: NAMES.roles });
    release();
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(within(next).getByRole('button', { name: 'Make this change' })).toBeTruthy();
    expect(kept()[0].cards[0]).toMatchObject({ change: { kind: 'roles' }, state: 'open' });
  });

  it('is never kept again after a sign-out, and saves nothing then', async () => {
    const { auth, real, request, writes, press, unmount } = await suggest('stage');
    let release = () => {};
    request.mockImplementation(async (method, path, body) => {
      await new Promise<void>((done) => {
        release = done;
      });
      return real(method, path, body) as never;
    });
    press('Make this change');
    await waitFor(() => expect(kept()[0].cards[0].state).toBe('making'));
    await auth.signOut();
    unmount();
    sessionStorage.clear();
    release();
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(writes()).toEqual([]);
    expect(sessionStorage.getItem(KEPT)).toBeNull();
  });

  it('is an answer by itself, where the model says nothing', async () => {
    const change: ChatChange = {
      ...{ kind: 'stage', jobId: 'a'.repeat(32), title: 'Engineer', companyKey: 'lever:globex' },
      ...{ before: 'applied', after: 'new' },
    };
    const events = [
      { type: 'change', change },
      { type: 'done', usage: { inputTokens: 1, outputTokens: 0 } },
    ];
    const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
    const chat = {
      url: 'https://api.example/chat/messages',
      fetch: async () => new Response(body),
    };
    await openChat({ setUp, chat });
    await ask('Undo that');
    const card = await within(panel()).findByRole('group', { name: /Engineer at Globex/ });
    expect(card.textContent).toContain('Not applied');
    expect(card.textContent).toContain('This also clears the day you applied');
    expect(within(panel()).queryByText(/gave no answer/)).toBeNull();
    // Not this person's any more, or never was: nothing is sent.
    fireEvent.click(within(card).getByRole('button', { name: 'Make this change' }));
    expect(await within(card).findByText(/^This changed after/)).toBeTruthy();
  });
});
