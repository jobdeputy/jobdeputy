import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchesPage } from '../src/components/jobs/matches-page.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { PutAsideContext } from '../src/lib/put-aside.ts';

/** #1037: a reason for putting a job aside, and the change to the search settings it offers. */

beforeEach(() => window.history.replaceState(null, '', '/matches'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Answer = (method: string, path: string, body: unknown) => unknown;
type Settings = Record<string, unknown> & { version: number };

const SENIOR = 'Senior Backend Engineer';
const SEARCH = '/me/preferences/search';
const NONE = {
  locations: [],
  workplace: [],
  employmentTypes: [],
  seniority: [],
  excludeKeywords: [],
};

/** Jobs for you with one board's three jobs, the first put aside. */
async function open({
  board = 'acme',
  company = 'Acme',
  settings,
  answer = () => undefined,
}: {
  board?: string;
  company?: string;
  settings?: object;
  answer?: Answer;
} = {}) {
  const api = createFakeApi({ delay: 0, crawlMs: 0 });
  await api.request('POST', '/me/roles', { title: 'Backend engineer' });
  await api.request('POST', '/me/crawls', { url: `https://boards.greenhouse.io/${board}` });
  if (settings) await api.request('PUT', SEARCH, { ...NONE, version: 0, ...settings });
  const request = api.request.bind(api);
  const spy = vi
    .spyOn(api, 'request')
    .mockImplementation(
      async (method, path, body) =>
        ((await answer(method, path, body)) ?? (await request(method, path, body))) as never,
    );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ApiContext.Provider value={api}>
        <PutAsideContext.Provider value>
          <MatchesPage checkEvery={10} />
        </PutAsideContext.Provider>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  fireEvent.click(
    await screen.findByRole('button', { name: `Not for me: ${SENIOR} at ${company}` }),
  );
  await screen.findByText(`Put aside: ${SENIOR} at ${company}.`);
  const saved = () => request<Settings>('GET', SEARCH);
  return {
    saved,
    /** Saved in another tab. */
    elsewhere: async (change: object) => request('PUT', SEARCH, { ...(await saved()), ...change }),
    saves: () => spy.mock.calls.filter(([method, path]) => method === 'PUT' && path === SEARCH),
  };
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pressSoon = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const titles = () =>
  [...document.querySelectorAll('[data-job-id]')].map((button) => button.textContent);
const UNDO = 'Undo the change to your search settings';
const LEFT_OUT = 'Acme is left out of your jobs now.';

describe('Not this company (#1037)', () => {
  it('asks first; on yes its other jobs leave the list, and Undo brings them back', async () => {
    const { saved, saves } = await open();
    press('Not this company');
    const ask = await screen.findByText('Leave out Acme from now on?');
    expect(ask.getAttribute('role')).toBe('status');
    // Nothing without a yes.
    expect(saves()).toEqual([]);
    expect(titles()).toHaveLength(2);
    press('Leave out Acme');
    const line = await screen.findByText(LEFT_OUT);
    await waitFor(() => expect(document.activeElement).toBe(line));
    expect((await saved()).excludeCompanies).toEqual(['Acme']);
    await waitFor(() => expect(titles()).toEqual([]));
    expect(
      screen.getByText(/^Left out by your filters: 2 from companies you leave out/),
    ).toBeTruthy();
    // Those are left out by the setting alone, not put aside.
    press(UNDO);
    const undone = await screen.findByText('Undone. Your search settings are as they were.');
    await waitFor(() => expect(document.activeElement).toBe(undone));
    await waitFor(() => expect(titles()).toHaveLength(2));
    expect(await saved()).not.toHaveProperty('excludeCompanies');
    expect(screen.queryByText(/^Left out by your filters/)).toBeNull();
  });

  it('ignored, or another reason given, changes nothing', async () => {
    const { saves } = await open();
    press('Not this company');
    await screen.findByText('Leave out Acme from now on?');
    press('Something else');
    expect(screen.queryByText('Leave out Acme from now on?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Not for me: Staff Software Engineer/ }));
    await screen.findByText(/^Put aside: Staff/);
    expect(saves()).toEqual([]);
  });

  it('once made, the job’s own Undo says that the job is still left out', async () => {
    const { saved } = await open();
    press('Not this company');
    await pressSoon('Leave out Acme');
    await screen.findByText(LEFT_OUT);
    press('Undo');
    const line = await screen.findByText(/no longer put aside, but it isn’t in Jobs for you/);
    await waitFor(() => expect(document.activeElement).toBe(line));
    expect(titles()).toEqual([]);
    expect((await saved()).excludeCompanies).toEqual(['Acme']);
  });

  it('settings changed elsewhere: not saved over, offered again from what is there now', async () => {
    const { saved, elsewhere } = await open();
    press('Not this company');
    await screen.findByText('Leave out Acme from now on?');
    await elsewhere({ excludeCompanies: ['Globex'], minSalary: undefined });
    press('Leave out Acme');
    expect(
      await screen.findByText('Your search settings changed somewhere else, so this didn’t save.'),
    ).toBeTruthy();
    expect((await saved()).excludeCompanies).toEqual(['Globex']);
    press('Leave out Acme');
    await screen.findByText(LEFT_OUT);
    expect((await saved()).excludeCompanies).toEqual(['Globex', 'Acme']);
  });

  it('settings changed elsewhere to have it already: no more offer', async () => {
    const { elsewhere, saved } = await open();
    press('Not this company');
    await screen.findByText('Leave out Acme from now on?');
    await elsewhere({ excludeCompanies: ['ACME Inc'] });
    press('Leave out Acme');
    await screen.findByText(/changed somewhere else, so this didn’t save/);
    expect(screen.queryByRole('button', { name: 'Leave out Acme' })).toBeNull();
    expect((await saved()).excludeCompanies).toEqual(['ACME Inc']);
  });

  it('Undo leaves alone a setting changed elsewhere since, and keeps the others', async () => {
    const { elsewhere, saved } = await open();
    press('Not this company');
    await pressSoon('Leave out Acme');
    await screen.findByText(LEFT_OUT);
    await elsewhere({ excludeCompanies: ['Acme', 'Globex'] });
    press(UNDO);
    expect(
      await screen.findByText(
        'You changed this setting somewhere else since, so it stays as it is now.',
      ),
    ).toBeTruthy();
    expect((await saved()).excludeCompanies).toEqual(['Acme', 'Globex']);
    expect(screen.queryByRole('button', { name: UNDO })).toBeNull();
  });

  it('Undo keeps another setting saved elsewhere since, even between its read and its save', async () => {
    let meanwhile: (() => Promise<unknown>) | undefined;
    const { elsewhere, saved } = await open({
      answer: async (method, path) => {
        if (method !== 'PUT' || path !== SEARCH) return undefined;
        const change = meanwhile;
        meanwhile = undefined;
        await change?.();
        return undefined;
      },
    });
    press('Not this company');
    await pressSoon('Leave out Acme');
    await screen.findByText(LEFT_OUT);
    meanwhile = () => elsewhere({ workplace: ['remote'] });
    press(UNDO);
    await screen.findByText('Undone. Your search settings are as they were.');
    const now = await saved();
    expect(now.workplace).toEqual(['remote']);
    expect(now).not.toHaveProperty('excludeCompanies');
  });

  it('a save that failed says so and can be tried again; one whose answer was lost is seen', async () => {
    let fail: 'server' | 'unsure' | undefined = 'server';
    const { saved } = await open({
      answer: async (method, path) => {
        if (method === 'PUT' && path === SEARCH && fail === 'server') {
          throw new ApiError('server', { status: 500 });
        }
      },
    });
    press('Not this company');
    await pressSoon('Leave out Acme');
    const said = await screen.findByText('That didn’t save. Try again.');
    expect(said.getAttribute('role')).toBe('alert');
    expect(await saved()).not.toHaveProperty('excludeCompanies');
    fail = undefined;
    press('Leave out Acme');
    expect(await screen.findByText(LEFT_OUT)).toBeTruthy();
    expect(screen.queryByText('That didn’t save. Try again.')).toBeNull();
  });

  it('a save whose answer was lost is read again, and said as done when it went through', async () => {
    const lost: { save?: (body: unknown) => Promise<unknown> } = {};
    const { saved, elsewhere } = await open({
      answer: async (method, path, body) => {
        if (method !== 'PUT' || path !== SEARCH) return undefined;
        await lost.save?.(body);
        throw new ApiError('unsure');
      },
    });
    lost.save = (body) => elsewhere({ ...(body as object) });
    press('Not this company');
    await pressSoon('Leave out Acme');
    expect(await screen.findByText(LEFT_OUT)).toBeTruthy();
    expect((await saved()).excludeCompanies).toEqual(['Acme']);
  });

  it('no offer when the settings didn’t load, once that is known', async () => {
    let failed = 0;
    await open({
      answer: (method, path) => {
        if (method !== 'GET' || path !== SEARCH) return undefined;
        failed += 1;
        throw new ApiError('server', { status: 500 });
      },
    });
    press('Not this company');
    await waitFor(() => expect(failed).toBeGreaterThan(0));
    await screen.findByRole('button', { name: 'Not this company', pressed: true });
    await act(async () => undefined);
    expect(screen.queryByText(/from now on/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Leave out Acme' })).toBeNull();
  });

  it('once made, no other offer beside it, whatever the reason', async () => {
    const { saves } = await open({ settings: { excludeCompanies: ['Globex'] } });
    press('Not this company');
    await pressSoon('Leave out Acme');
    await screen.findByText(LEFT_OUT);
    // Another reason keeps what was made, and offers nothing beside it.
    press('Pay too low');
    expect(screen.getByText(LEFT_OUT)).toBeTruthy();
    press('Not this company');
    expect(screen.queryByRole('button', { name: 'Leave out Acme' })).toBeNull();
    expect(saves()).toHaveLength(1);
  });
});

describe('Pay too low, Wrong level (#1037)', () => {
  const job = { board: 'job-facts', company: 'Job facts' };

  it('sets the lowest pay just over the job’s, says from when, and puts back what was there', async () => {
    const before = { amount: 120_000, currency: 'USD', period: 'year' };
    const { saved } = await open({ ...job, settings: { minSalary: before } });
    press('Pay too low');
    await screen.findByText('Set your lowest pay to 195,000 USD a year, just above this job’s?');
    press('Set it to 195,000 USD a year');
    await screen.findByText(
      'Your lowest pay is now 195,000 USD a year. It counts from your next search.',
    );
    expect((await saved()).minSalary).toEqual({ ...before, amount: 195_000 });
    // As it says: the jobs already listed stay.
    expect(titles()).toHaveLength(2);
    // Another reason doesn't take its Undo away.
    press('Something else');
    press(UNDO);
    await screen.findByText('Undone. Your search settings are as they were.');
    expect((await saved()).minSalary).toEqual(before);
  });

  it('takes the job’s level off the levels looked for', async () => {
    const { saved } = await open({ ...job, settings: { seniority: ['mid', 'senior'] } });
    press('Wrong level');
    await screen.findByText('Take Senior off the levels you look for?');
    press('Take Senior off');
    await screen.findByText(
      'Senior is off the levels you look for. It counts from your next search.',
    );
    expect((await saved()).seniority).toEqual(['mid']);
  });
});

describe('the other reasons (#1037)', () => {
  it('lead to the settings themselves, or to nothing', async () => {
    const { saves } = await open();
    press('Wrong kind of work');
    expect(
      screen.getByRole('link', { name: 'Change the titles you leave out' }).getAttribute('href'),
    ).toBe('/profile#search-more');
    press('Wrong place');
    expect(
      screen.getByRole('link', { name: 'Change remote, hybrid or on-site' }).getAttribute('href'),
    ).toBe('/profile#search-kind');
    press('Something else');
    expect(screen.queryByRole('link', { name: /^Change/ })).toBeNull();
    expect(saves()).toEqual([]);
  });

  it('on a phone the other choices make room for the offer, and come back with the reason off', async () => {
    await open();
    const other = () => screen.getByRole('button', { name: 'Wrong level' }).className;
    expect(screen.getByText('Want to say why?').className).toContain('max-sm:basis-full');
    expect(other()).not.toContain('max-sm:hidden');
    press('Wrong kind of work');
    expect(other()).toContain('max-sm:hidden');
    press('Wrong kind of work');
    expect(other()).not.toContain('max-sm:hidden');
  });
});
