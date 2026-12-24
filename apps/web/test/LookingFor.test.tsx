import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LookingFor, lookingForFacts } from '../src/components/jobs/looking-for.tsx';
import { MatchesPage } from '../src/components/jobs/matches-page.tsx';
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

const card = () => within(screen.getByRole('region', { name: 'What you are looking for' }));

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

describe('What you are looking for (#548)', () => {
  it('shows the chosen job titles, level and country', async () => {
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
    renderWith(api, <LookingFor />);
    const titles = await card().findByRole('list', { name: 'Job titles' });
    expect(
      within(titles)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Backend engineer', 'Platform engineer']);
    expect(await card().findByText('Senior')).toBeTruthy();
    expect(card().getByText('United States')).toBeTruthy();
  });

  it('says when no job titles are added yet', async () => {
    renderWith(apiIn(), <LookingFor />);
    expect(
      await card().findByText('None yet. Add the job titles your deputy should look for.'),
    ).toBeTruthy();
    expect(await card().findByText('Any level')).toBeTruthy();
  });

  it('edits the job titles in place, and shows them saved', async () => {
    const api = apiIn('US');
    renderWith(api, <LookingFor />);
    fireEvent.click(await card().findByRole('button', { name: 'Edit Job titles' }));
    fireEvent.click(card().getByRole('checkbox', { name: 'Backend engineer' }));
    fireEvent.click(card().getByRole('button', { name: 'Save' }));
    const titles = await card().findByRole('list', { name: 'Job titles' });
    expect(within(titles).getByText('Backend engineer')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(card().getByRole('button', { name: 'Edit Job titles' })),
    );
    expect(await api.request('GET', '/me/roles')).toMatchObject({
      roles: [{ title: 'Backend engineer' }],
    });
  });
});

describe('Matches with and without jobs (#548)', () => {
  it('opens on the card while there are no matches, and drops it once there are', async () => {
    const api = apiIn('US');
    renderWith(api, <MatchesPage checkEvery={20} />);
    expect(await screen.findByRole('region', { name: 'What you are looking for' })).toBeTruthy();
    // The way matches come in today stays under it.
    expect(screen.getByText('No jobs yet')).toBeTruthy();
    cleanup();

    const found = apiIn('US');
    await found.request('POST', '/me/crawls', { url: 'https://boards.greenhouse.io/acme' });
    renderWith(found, <MatchesPage checkEvery={20} />);
    await screen.findByRole('button', { name: 'Senior Backend Engineer' });
    expect(screen.queryByRole('region', { name: 'What you are looking for' })).toBeNull();
  });
});
