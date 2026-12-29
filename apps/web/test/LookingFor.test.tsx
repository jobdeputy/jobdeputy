import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LookingForLine, lookingForFacts } from '../src/components/jobs/looking-for.tsx';
import { MatchesPage } from '../src/components/jobs/matches-page.tsx';
import { ApiError } from '../src/lib/api/client.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type FakeApi = ReturnType<typeof createFakeApi>;

/** A fake API whose profile is in `country` (as the set-up saves it). */
function apiIn(country?: string): FakeApi {
  const api = createFakeApi({ delay: 0, crawlMs: 0 });
  const request = api.request.bind(api);
  vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
    const answer = await request(method, path, body);
    if (method === 'GET' && path === '/me/profile' && country) {
      return { ...(answer as object), location: { country } } as never;
    }
    return answer as never;
  });
  return api;
}

function renderWith(api: FakeApi, children: React.ReactNode) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>{children}</ApiContext.Provider>
    </QueryClientProvider>,
  );
}

/** The walk's fix: on an empty Jobs for you, what the deputy looks for, in one line. */
const line = () => screen.getByRole('region', { name: 'What your deputy looks for' });

describe('the level and country (#548)', () => {
  it('names the set-up’s level and the profile’s country', () => {
    expect(
      lookingForFacts(
        { version: 1, location: { country: 'GB' } },
        { version: 1, seniority: ['senior'] },
      ),
    ).toEqual([
      ['Level', 'Senior'],
      ['Country', 'United Kingdom'],
    ]);
  });

  it('names the leave-out settings that are on (#1036)', () => {
    const search = { excludeCompanies: ['Contoso'], postedWithin: 'day', payStatedOnly: true };
    expect(lookingForFacts({ version: 0 }, { version: 1, ...search })).toEqual([
      ['Level', 'Any level'],
      ['Country', undefined],
      ['Leave out companies', 'Contoso'],
      ['Posted', 'In the last day'],
      ['Stated pay', 'Only jobs that state pay'],
    ]);
  });

  it('says Any level with none chosen, and leaves out what it cannot name', () => {
    expect(lookingForFacts({ version: 0 }, { version: 0, seniority: [] })).toEqual([
      ['Level', 'Any level'],
      ['Country', undefined],
    ]);
    expect(
      lookingForFacts(
        { version: 1, location: { country: 'FR' } },
        { version: 1, seniority: ['executive', 'lead', 7] },
      ),
    ).toEqual([
      ['Level', 'Lead'],
      ['Country', undefined],
    ]);
  });
});

describe('What your deputy looks for, in one line (the app walk)', () => {
  it('says the job titles, level and country, and leads to Profile to change them', async () => {
    const api = apiIn('US');
    await api.request('POST', '/me/roles', { title: 'Backend engineer' });
    await api.request('POST', '/me/roles', { title: 'Platform engineer' });
    await api.request('PUT', '/me/preferences/search', {
      version: 0,
      locations: [],
      workplace: [],
      employmentTypes: [],
      seniority: ['senior'],
      excludeKeywords: [],
    });
    renderWith(api, <LookingForLine />);
    await waitFor(() =>
      expect(line().textContent).toBe(
        'Backend engineer, Platform engineer · Senior · United StatesChange in Profile',
      ),
    );
    // Changed in one place: Profile's job titles, not a second copy of them here.
    const change = within(line()).getByRole('link', { name: 'Change in Profile' });
    expect(change.getAttribute('href')).toBe('/profile#preferences-roles');
    expect(within(line()).queryByRole('button')).toBeNull();
  });

  it('says when no job titles are added yet', async () => {
    renderWith(apiIn(), <LookingForLine />);
    await waitFor(() => expect(line().textContent).toContain('No job titles yet · Any level'));
  });

  it('never says No job titles yet before they are read, nor when they failed (the review)', async () => {
    // Not apiIn: one spy on the request, so its own answer is the fake's.
    const api = createFakeApi({ delay: 0, crawlMs: 0 });
    await api.request('POST', '/me/roles', { title: 'Backend engineer' });
    const request = api.request.bind(api);
    let answer: () => Promise<unknown> = () => new Promise(() => {});
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method === 'GET' && path === '/me/roles') return answer() as never;
      return request(method, path, body);
    });
    renderWith(api, <LookingForLine />);
    // Still reading: said as loading, with no titles claimed.
    expect(await within(line()).findByText('Loading what your deputy looks for')).toBeTruthy();
    expect(line().getAttribute('aria-busy')).toBe('true');
    expect(line().textContent).not.toContain('No job titles yet');
    cleanup();
    let calls = 0;
    answer = async () => {
      calls += 1;
      if (calls === 1) throw new ApiError('server', { status: 503 });
      return request('GET', '/me/roles');
    };
    renderWith(api, <LookingForLine />);
    expect(await within(line()).findByText('What your deputy looks for didn’t load.')).toBeTruthy();
    expect(line().textContent).not.toContain('No job titles yet');
    fireEvent.click(within(line()).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(line().textContent).toContain('Backend engineer · Any level'));
  });

  it('opens Profile’s job titles in the app, with no page reload (the review)', async () => {
    renderWith(apiIn(), <LookingForLine />);
    const change = await within(line()).findByRole('link', { name: 'Change in Profile' });
    // Handled in the app: the browser's own navigation is stopped.
    expect(fireEvent.click(change)).toBe(false);
    expect(window.location.pathname + window.location.hash).toBe('/profile#preferences-roles');
  });
});

describe('Matches with and without jobs (#548)', () => {
  it('opens on the card while there are no matches, and drops it once there are', async () => {
    const api = apiIn('US');
    renderWith(api, <MatchesPage checkEvery={20} />);
    expect(await screen.findByRole('region', { name: 'What your deputy looks for' })).toBeTruthy();
    // The way matches come in today stays under it.
    expect(screen.getByText('No jobs yet')).toBeTruthy();
    cleanup();

    const found = apiIn('US');
    await found.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
    renderWith(found, <MatchesPage checkEvery={20} />);
    await screen.findByRole('button', { name: 'Senior Backend Engineer' });
    expect(screen.queryByRole('region', { name: 'What your deputy looks for' })).toBeNull();
  });
});
