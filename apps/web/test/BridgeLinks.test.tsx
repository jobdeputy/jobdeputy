import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BridgeLinks } from '../src/components/jobs/bridge-links.tsx';
import { copy } from '../src/copy/index.ts';
import { ApiError } from '../src/lib/api/client.ts';
import { type ApiClient, ApiContext } from '../src/lib/api/index.ts';

afterEach(cleanup);

/** Synthetic details only (never a real person's). */
const PROFILE = {
  version: 1,
  location: { city: 'Austin', region: 'TX', country: 'US' },
  yearsExperience: 5,
};
const SEARCH = {
  version: 1,
  locations: [{ city: 'Seattle', region: 'WA', country: 'US' }],
  workplace: [],
  employmentTypes: ['full_time'],
};
const ROLES = { roles: [{ roleId: 'R1', title: 'software engineer', version: 1 }] };

function stubApi(answers: Record<string, unknown | Error>) {
  const request = vi.fn(async (_method: string, path: string) => {
    const answer = answers[path];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) throw new Error(`unexpected ${path}`);
    return answer;
  });
  return { request, upload: vi.fn() } as unknown as ApiClient & { request: typeof request };
}

function renderLinks(api: ApiClient) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <BridgeLinks />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
}

const ALL = { '/me/profile': PROFILE, '/me/preferences/search': SEARCH, '/me/roles': ROLES };

describe('Also search here (#498)', () => {
  it('links to Amazon’s own search with the person’s filters, in a new tab', async () => {
    renderLinks(stubApi(ALL));
    const link = await screen.findByRole('link', { name: 'Search on Amazon' });
    const href = new URL(link.getAttribute('href') ?? '');
    expect(href.origin + href.pathname).toBe('https://atoz.amazon/en-us/jobs/search');
    expect(href.searchParams.get('q')).toBe('software engineer');
    expect(JSON.parse(href.searchParams.get('filters') ?? '[]')).toEqual([
      { filterName: 'isManager', filterValues: ['0'] },
      { filterName: 'state', filterValues: ['Washington'] },
      { filterName: 'city', filterValues: ['Seattle'] },
      { filterName: 'scheduleTypeGroup', filterValues: ['Full Time'] },
      { filterName: 'industryExperience', filterValues: ['four_to_six_years'] },
    ]);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // The hint is read with the link.
    expect(link.getAttribute('aria-describedby')).toBeTruthy();
    const hint = document.getElementById(link.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe('Opens atoz.amazon in a new tab');
    expect(screen.getByRole('heading', { level: 2, name: 'Also search here' })).toBeTruthy();
    expect(screen.getByText(copy.searchPage.bridges.line)).toBeTruthy();
    expect(
      screen.getByRole('region', { name: 'Also search here' }).querySelectorAll('a'),
    ).toHaveLength(1);
  });

  it('opens the plain search page when the person has no target role', async () => {
    renderLinks(stubApi({ ...ALL, '/me/roles': { roles: [] } }));
    const link = await screen.findByRole('link', { name: 'Search on Amazon' });
    expect(link.getAttribute('href')).toBe('https://atoz.amazon/en-us/jobs/search');
  });

  it('shows nothing where no site serves the person’s country', async () => {
    const api = stubApi({
      ...ALL,
      '/me/profile': { version: 1, location: { country: 'FR' } },
      '/me/preferences/search': { version: 1, locations: [], workplace: [] },
    });
    renderLinks(api);
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(3));
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByRole('heading', { name: 'Also search here' })).toBeNull();
  });

  it('shows nothing when a read fails (the block is extra, never an error)', async () => {
    const api = stubApi({ ...ALL, '/me/roles': new ApiError('server', { status: 500 }) });
    renderLinks(api);
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(3));
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('keeps the maintainer’s words', () => {
    expect(copy.searchPage.bridges).toEqual({
      title: 'Also search here',
      line: 'These sites don’t let JobDeputy read their jobs yet. Their own search opens with your filters; JobDeputy doesn’t see what you find there.',
      link: 'Search on {site}',
      hint: 'Opens {host} in a new tab',
    });
  });
});
