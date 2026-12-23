import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const LARGE = ['Google', 'Apple', 'Microsoft', 'Meta', 'Tesla', 'Cognizant', 'Infosys'].map(
  (name) => `Search on ${name}`,
);

describe('More places to look (#498)', () => {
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
    expect(screen.getByRole('heading', { level: 2, name: 'More places to look' })).toBeTruthy();
    expect(screen.getByText(copy.searchPage.bridges.line)).toBeTruthy();
    // #851: closed until the person opens it.
    expect(screen.getByText('More places to look').closest('details')?.open).toBe(false);
    // #636: then the large employers' own searches, in one list.
    const block = screen.getByRole('region', { name: 'More places to look' });
    expect([...block.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Search on Amazon',
      ...LARGE,
    ]);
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
    expect(screen.queryByRole('heading', { name: 'More places to look' })).toBeNull();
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
      title: 'More places to look',
      line: 'JobDeputy doesn’t read these sites. Each opens its own job search, with your filters where the site takes them. JobDeputy doesn’t see what you find there.',
      link: 'Search on {site}',
      hint: 'Opens {host} in a new tab',
      employers: {
        title: 'Employers you’ve saved or applied to',
        listed: 'Employers on your GitHub list',
        link: 'Search jobs at {company}',
      },
      large: {
        title: {
          US: 'Large US employers',
          GB: 'Large UK employers',
          IN: 'Large employers in India',
        },
        more: 'More employers',
        loadingMore: 'Loading more employers',
        moreFailed: 'More employers didn’t load. Press More employers to try again.',
      },
    });
  });
});

describe('More places to look: employers (#498 part 2)', () => {
  /** Synthetic employers only. */
  const MATCHES = {
    jobs: [
      {
        jobId: 'm1',
        title: 'Platform Engineer',
        companyName: 'Northwind Traders',
        companyKey: 'name:northwind',
        locations: [],
        jobUrl: 'https://northwind.wd5.myworkdayjobs.com/en-US/NorthwindCareers/job/x/Dev_R1',
        origin: 'pasted',
        firstSeenAt: '2026-12-10T00:00:00.000Z',
      },
      {
        jobId: 'm2',
        title: 'Engineer',
        companyName: 'Acme',
        companyKey: 'greenhouse:acme',
        locations: [],
        jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        firstSeenAt: '2026-12-11T00:00:00.000Z',
      },
    ],
    truncated: false,
    adaptersOn: [],
  };
  const APPLIED = {
    jobs: [
      {
        jobId: 'a1',
        title: 'Data Engineer',
        companyName: 'Contoso Health',
        companyKey: 'workday:contoso',
        locations: [],
        jobUrl: 'https://wd3.myworkdaysite.com/recruiting/contoso/ContosoJobs/job/y/Dev_R2',
        status: 'applied',
        appliedAt: '2026-12-01T00:00:00.000Z',
        firstSeenAt: '2026-11-20T00:00:00.000Z',
      },
    ],
  };
  const JOBS = {
    ...ALL,
    '/me/matches': MATCHES,
    '/me/applications?limit=50': APPLIED,
    '/me/crawls?limit=10&held=true': { crawls: [] },
    '/me/employer-links?offset=0': { employers: [] },
  };
  const GROUP = 'Employers you’ve saved or applied to';

  function renderWith(api: ApiClient) {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={api}>
          <BridgeLinks listVersion="v1" />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
  }

  it('links each Workday employer’s own search, applied first, under Amazon’s link', async () => {
    renderWith(stubApi(JOBS));
    const group = await screen.findByRole('region', { name: GROUP });
    expect(screen.getByRole('heading', { level: 3, name: GROUP })).toBeTruthy();
    const links = [...group.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual([
      'Search jobs at Contoso Health',
      'Search jobs at Northwind Traders',
    ]);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://wd3.myworkdaysite.com/recruiting/contoso/ContosoJobs?q=software%20engineer',
      'https://northwind.wd5.myworkdayjobs.com/NorthwindCareers?q=software%20engineer',
    ]);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    const hint = document.getElementById(links[1]?.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe('Opens northwind.wd5.myworkdayjobs.com in a new tab');
    // Amazon's link stays first, in its own list; one block for both.
    const block = screen.getByRole('region', { name: 'More places to look' });
    expect([...block.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Search on Amazon',
      ...LARGE,
      'Search jobs at Contoso Health',
      'Search jobs at Northwind Traders',
    ]);
  });

  it('hides the group while the Workday adapter is on', async () => {
    const api = stubApi({ ...JOBS, '/me/matches': { ...MATCHES, adaptersOn: ['workday'] } });
    renderWith(api);
    await screen.findByRole('link', { name: 'Search on Amazon' });
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(7));
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByRole('region', { name: GROUP })).toBeNull();
    expect(screen.queryByRole('link', { name: /^Search jobs at/ })).toBeNull();
  });

  it('hides the group when the person has no Workday job', async () => {
    const api = stubApi({
      ...JOBS,
      '/me/matches': { ...MATCHES, jobs: [MATCHES.jobs[1]] },
      '/me/applications?limit=50': { jobs: [] },
    });
    renderWith(api);
    await screen.findByRole('link', { name: 'Search on Amazon' });
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(7));
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('shows the employers alone where no site serves the person’s country', async () => {
    renderWith(
      stubApi({
        ...JOBS,
        '/me/profile': { version: 1, location: { country: 'FR' } },
        '/me/preferences/search': { version: 1, locations: [], workplace: [] },
      }),
    );
    await screen.findByRole('link', { name: 'Search jobs at Contoso Health' });
    const block = screen.getByRole('region', { name: 'More places to look' });
    expect(screen.queryByRole('link', { name: 'Search on Amazon' })).toBeNull();
    expect(block.querySelectorAll('a')).toHaveLength(2);
  });

  it('still links Matches’ employers when the applications can’t be read', async () => {
    renderWith(
      stubApi({ ...JOBS, '/me/applications?limit=50': new ApiError('server', { status: 500 }) }),
    );
    await screen.findByRole('link', { name: 'Search jobs at Northwind Traders' });
    expect(screen.queryByRole('link', { name: 'Search jobs at Contoso Health' })).toBeNull();
  });

  it('reads no jobs without the list’s version (none given: no employers)', async () => {
    const api = stubApi(JOBS);
    renderLinks(api);
    await screen.findByRole('link', { name: 'Search on Amazon' });
    await new Promise((done) => setTimeout(done, 20));
    expect(api.request.mock.calls.map((call) => call[1]).sort()).toEqual([
      '/me/preferences/search',
      '/me/profile',
      '/me/roles',
    ]);
  });

  describe('companies the latest list run skipped as held (#580)', () => {
    const LISTED = 'Employers on your GitHub list';
    const run = (...names: string[]) => ({
      crawlId: names.join('-'),
      list: {
        held: names.map((name) => ({
          name,
          url: `https://${name.toLowerCase()}.wd5.myworkdayjobs.com/NorthwindCareers`,
        })),
      },
    });
    const withRuns = (...crawls: object[]) =>
      stubApi({ ...JOBS, '/me/crawls?limit=10&held=true': { crawls } });
    const names = (group: HTMLElement) =>
      [...group.querySelectorAll('a')].map((a) => a.textContent);

    it('links them under their own heading, never one the person’s own jobs link', async () => {
      // A page read since, then the latest list, then an older one that counts no more.
      renderWith(withRuns({ crawlId: 'page' }, run('Northwind', 'Tailspin'), run('Oldco')));
      const listed = await screen.findByRole('region', { name: LISTED });
      expect(names(listed)).toEqual(['Search jobs at Tailspin']);
      expect(listed.querySelector('a')?.getAttribute('href')).toBe(
        'https://tailspin.wd5.myworkdayjobs.com/NorthwindCareers?q=software%20engineer',
      );
      expect(names(screen.getByRole('region', { name: GROUP }))).toEqual([
        'Search jobs at Contoso Health',
        'Search jobs at Northwind Traders',
      ]);
    });

    it('keeps the limit of five over both groups', async () => {
      renderWith(withRuns(run('Aco', 'Bco', 'Cco', 'Dco', 'Eco')));
      expect(names(await screen.findByRole('region', { name: LISTED }))).toHaveLength(3);
    });

    it('shows a newer list’s companies though its run fails (the version stays)', async () => {
      const answers = { ...JOBS, '/me/crawls?limit=10&held=true': { crawls: [run('Oldco')] } };
      const api = stubApi(answers);
      const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const page = (listRun?: string) => (
        <QueryClientProvider client={queries}>
          <ApiContext.Provider value={api}>
            <BridgeLinks listVersion="v1" listRun={listRun} />
          </ApiContext.Provider>
        </QueryClientProvider>
      );
      const { rerender } = render(page());
      await screen.findByRole('link', { name: 'Search jobs at Oldco' });
      answers['/me/crawls?limit=10&held=true'] = { crawls: [run('Newco'), run('Oldco')] };
      rerender(page('Newco'));
      await screen.findByRole('link', { name: 'Search jobs at Newco' });
      expect(screen.queryByRole('link', { name: 'Search jobs at Oldco' })).toBeNull();
    });

    it('still links the person’s own when the runs can’t be read', async () => {
      renderWith(
        stubApi({
          ...JOBS,
          '/me/crawls?limit=10&held=true': new ApiError('server', { status: 500 }),
        }),
      );
      await screen.findByRole('region', { name: GROUP });
      expect(screen.queryByRole('region', { name: LISTED })).toBeNull();
    });
  });

  describe('large US employers (#634)', () => {
    const LARGE = 'Large US employers';
    const FIRST = {
      employers: [
        { company: 'Fabrikam', url: 'https://fabrikam.wd5.myworkdayjobs.com/Careers' },
        // An employer the person already has a job at, on another of its sites.
        { company: 'Northwind Traders', url: 'https://northwind.wd5.myworkdayjobs.com/External' },
      ],
      nextOffset: 6,
    };
    const NEXT = {
      employers: [{ company: 'Litware', url: 'https://litware.wd1.myworkdayjobs.com/Jobs' }],
    };
    const WITH = {
      ...JOBS,
      '/me/employer-links?offset=0': FIRST,
      '/me/employer-links?offset=6': NEXT,
    };
    const asked = (api: ReturnType<typeof stubApi>) =>
      api.request.mock.calls.map((call) => call[1]).filter((p) => p.includes('employer-links'));

    it('links them last, searched for the person’s role, never one linked above', async () => {
      renderWith(stubApi(WITH));
      const group = await screen.findByRole('region', { name: LARGE });
      expect([...group.querySelectorAll('a')].map((a) => [a.textContent, a.href])).toEqual([
        [
          'Search jobs at Fabrikam',
          'https://fabrikam.wd5.myworkdayjobs.com/Careers?q=software%20engineer',
        ],
      ]);
      expect(
        screen.getAllByRole('link', { name: 'Search jobs at Northwind Traders' }),
      ).toHaveLength(1);
    });

    it('shows the next few on More employers, and moves the focus to the first', async () => {
      renderWith(stubApi(WITH));
      fireEvent.click(await screen.findByRole('button', { name: 'More employers' }));
      const added = await screen.findByRole('link', { name: 'Search jobs at Litware' });
      await waitFor(() => expect(document.activeElement).toBe(added));
      expect(screen.queryByRole('button', { name: 'More employers' })).toBeNull();
    });

    it('says when the next few didn’t load, and keeps what is shown', async () => {
      renderWith(
        stubApi({
          ...WITH,
          '/me/employer-links?offset=6': new ApiError('server', { status: 500 }),
        }),
      );
      fireEvent.click(await screen.findByRole('button', { name: 'More employers' }));
      await screen.findByText(copy.searchPage.bridges.large.moreFailed);
      expect(screen.getByRole('link', { name: 'Search jobs at Fabrikam' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'More employers' })).toBeTruthy();
    });

    it('shows them to a person with no Workday job of their own', async () => {
      renderWith(
        stubApi({
          ...WITH,
          '/me/matches': { ...MATCHES, jobs: [] },
          '/me/applications?limit=50': { jobs: [] },
        }),
      );
      await screen.findByRole('link', { name: 'Search jobs at Northwind Traders' });
      expect(screen.queryByRole('region', { name: GROUP })).toBeNull();
    });

    it('asks for the UK’s for a person who searches only in the UK, under its own heading (#558)', async () => {
      const api = stubApi({
        ...WITH,
        '/me/preferences/search': { ...SEARCH, locations: [{ city: 'London', country: 'GB' }] },
        '/me/employer-links?offset=0&country=GB': {
          employers: [
            { company: 'Barclays', url: 'https://barclays.wd3.myworkdayjobs.com/External' },
          ],
        },
      });
      renderWith(api);
      const group = await screen.findByRole('region', { name: 'Large UK employers' });
      expect(group.querySelector('a')?.href).toBe(
        'https://barclays.wd3.myworkdayjobs.com/External?q=software%20engineer',
      );
      expect(screen.queryByRole('region', { name: LARGE })).toBeNull();
      expect(asked(api)).toEqual(['/me/employer-links?offset=0&country=GB']);
    });

    it('asks for India’s for a person who searches only in India, under its own heading (#559)', async () => {
      const api = stubApi({
        ...WITH,
        '/me/preferences/search': { ...SEARCH, locations: [{ city: 'Pune', country: 'IN' }] },
        '/me/employer-links?offset=0&country=IN': {
          employers: [
            {
              company: 'Accenture',
              url: 'https://accenture.wd103.myworkdayjobs.com/AccentureCareers',
            },
            { company: 'Genpact', url: 'https://genpact.wd108.myworkdayjobs.com/External_Careers' },
          ],
        },
      });
      renderWith(api);
      const group = await screen.findByRole('region', { name: 'Large employers in India' });
      expect([...group.querySelectorAll('a')].map((a) => a.href)).toEqual([
        'https://accenture.wd103.myworkdayjobs.com/AccentureCareers?q=software%20engineer',
        'https://genpact.wd108.myworkdayjobs.com/External_Careers?q=software%20engineer',
      ]);
      expect(screen.queryByRole('region', { name: LARGE })).toBeNull();
      expect(asked(api)).toEqual(['/me/employer-links?offset=0&country=IN']);
    });

    it('asks for none for a person who searches only outside the US, the UK and India', async () => {
      const api = stubApi({
        ...WITH,
        '/me/preferences/search': { ...SEARCH, locations: [{ city: 'Paris', country: 'FR' }] },
      });
      renderWith(api);
      await screen.findByRole('region', { name: GROUP });
      await new Promise((done) => setTimeout(done, 20));
      expect(screen.queryByRole('region', { name: LARGE })).toBeNull();
      expect(asked(api)).toEqual([]);
    });

    it('leaves the rest of the block when they can’t be read', async () => {
      const api = stubApi({
        ...WITH,
        '/me/employer-links?offset=0': new ApiError('server', { status: 500 }),
      });
      renderWith(api);
      await screen.findByRole('region', { name: GROUP });
      await waitFor(() => expect(asked(api)).toHaveLength(1));
      await new Promise((done) => setTimeout(done, 20));
      expect(screen.queryByRole('region', { name: LARGE })).toBeNull();
    });
  });

  it('keeps the maintainer’s words for the group', () => {
    expect(copy.searchPage.bridges.employers).toEqual({
      title: 'Employers you’ve saved or applied to',
      // #580: Claude's words, for the companies that are only on a list.
      listed: 'Employers on your GitHub list',
      link: 'Search jobs at {company}',
    });
  });
});
