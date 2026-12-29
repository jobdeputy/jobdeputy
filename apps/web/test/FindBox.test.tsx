import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchPage } from '../src/components/jobs/search-page.tsx';
import { copy } from '../src/copy/index.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext, ApiError } from '../src/lib/api/index.ts';

afterEach(cleanup);

const text = copy.searchPage;
type FakeApi = ReturnType<typeof createFakeApi>;

async function open({ role = true, crawlMs = 0 } = {}): Promise<FakeApi> {
  const api = createFakeApi({ delay: 0, crawlMs });
  if (role) await api.request('POST', '/me/roles', { title: 'Backend engineer' });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ApiContext.Provider value={api}>
        <SearchPage checkEvery={20} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  return api;
}

const box = () => screen.getByRole('textbox', { name: text.box.label }) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const pressed = () =>
  within(screen.getByRole('group', { name: text.box.kinds.label }))
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.textContent);
const posts = (request: { mock: { calls: unknown[][] } }) =>
  request.mock.calls.filter(([method]) => method === 'POST');
const asks = (request: { mock: { calls: unknown[][] } }) =>
  request.mock.calls.map(([, path]) => String(path)).filter((p) => p.startsWith('/me/open-jobs'));

/** #919: the "Read as" line with these words, whose parts are elements of their own. */
const readAs = (words: string) =>
  screen.getByText((_, each) => each?.tagName === 'P' && each.textContent === words);

/** #875: what 23 open jobs of the fake's are headed. */
const TITLE = '23 open jobs for “site reliability engineer”';
const JOB = {
  title: 'Nurse',
  companyName: 'Tailspin Toys',
  jobUrl: 'https://jobs.lever.co/x/1',
  locations: ['Seattle, WA'],
};
const APPLIED = { title: 'Midwife', jobUrl: 'https://jobs.lever.co/x/3' };

/** A senior level saved, and these places. */
const saveLevel = (api: FakeApi, locations: object[] = []) =>
  api.request('PUT', '/me/preferences/search', {
    version: 0,
    locations,
    workplace: [],
    employmentTypes: [],
    seniority: ['senior'],
    excludeKeywords: [],
  });

/** "nurse" searched, the API giving `answer` (and the person having these jobs). */
async function answering(
  answer: () => object,
  { matches = [], applications = [] }: { matches?: object[]; applications?: object[] } = {},
) {
  const api = await open();
  const read = api.request.bind(api);
  const mine = (jobs: { jobUrl?: string; locations?: string[] }[]) =>
    jobs.map((job) => ({
      ...job,
      jobId: job.jobUrl,
      companyKey: 'x',
      locations: job.locations?.map((place) => ({ text: place })),
    }));
  vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
    if (path.startsWith('/me/open-jobs')) return answer() as never;
    if (path === '/me/matches' && matches.length > 0) return { jobs: mine(matches) } as never;
    if (path.startsWith('/me/applications') && applications.length > 0) {
      return { jobs: mine(applications) } as never;
    }
    return read(method, path, body);
  });
  type('nurse');
  press('Show open jobs');
}

describe('Find jobs’ one box (#851)', () => {
  it('says what it will do with each thing, in a live region, before anything is sent', async () => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    expect(screen.getByText(text.box.hint)).toBeTruthy();
    expect(screen.queryByRole('group', { name: text.box.kinds.label })).toBeNull();
    const cases = [
      ['boards.greenhouse.io/acme', text.box.will.page, 'a careers page', 'Find jobs'],
      ['github.com/acme/new-grad', text.box.will.list, 'a careers page', 'Find jobs'],
      ['linkedin.com/jobs/view/1', text.box.will.unreadable, 'a job’s text', 'Add the job'],
      ['One\nTwo\nThree\nFour', text.box.will.job, 'a job’s text', 'Add the job'],
      ['backend engineer', text.box.will.role, 'a role', 'Show open jobs'],
    ] as const;
    for (const [typed, line, kind, button] of cases) {
      type(typed);
      expect(screen.getByText(line).closest('[role="status"]')).toBeTruthy();
      expect(pressed()).toEqual([kind]);
      expect(screen.getByRole('button', { name: button })).toBeTruthy();
    }
    type('acme.com globex.com');
    expect(screen.getByText(text.box.unclear.links)).toBeTruthy();
    expect(pressed()).toEqual([]);
    expect(posts(request)).toEqual([]);
  });

  it('a wrong guess costs one tap, and what is typed next is looked at anew', async () => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    type('acme.com careers');
    expect(screen.getByText(text.box.unclear.unsure)).toBeTruthy();
    // Pressed anyway: the hint, beside the field, and nothing sent.
    press('Find jobs');
    expect(box().getAttribute('aria-invalid')).toBe('true');
    expect(posts(request)).toEqual([]);
    press('a careers page');
    expect(box().getAttribute('aria-invalid')).toBeNull();
    press('Find jobs');
    await waitFor(() =>
      expect(posts(request)).toEqual([['POST', '/me/crawls', { url: 'https://acme.com' }]]),
    );
    await waitFor(() => expect(box().value).toBe(''));
    type('nurse');
    expect(pressed()).toEqual(['a role']);
    press('a job’s text');
    expect(pressed()).toEqual(['a job’s text']);
    type('');
    type('nurse');
    expect(pressed()).toEqual(['a role']);
  });

  it('Enter sends a link or a role; in a job’s text it is a new line', async () => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    type('One\nTwo\nThree\nFour');
    expect(fireEvent.keyDown(box(), { key: 'Enter' })).toBe(true);
    type('boards.greenhouse.io/acme');
    expect(fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })).toBe(true);
    expect(posts(request)).toEqual([]);
    expect(fireEvent.keyDown(box(), { key: 'Enter' })).toBe(false);
    await waitFor(() => expect(posts(request)).toHaveLength(1));
  });

  it('a role: searches the open jobs by the words typed, each to keep', async () => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    type('  site   reliability engineer ');
    press('Show open jobs');
    const jobs = within(await screen.findByRole('region', { name: TITLE }));
    // Read out when it comes: how many, in the box's live region.
    expect(screen.getByRole('heading', { name: TITLE }).closest('[role="status"]')).toBeTruthy();
    expect(jobs.getAllByRole('listitem')).toHaveLength(20);
    // The words go to that one call and nowhere else.
    expect(request.mock.calls.filter((call) => JSON.stringify(call).includes('reliab'))).toEqual([
      ['GET', '/me/open-jobs?query=site+reliability+engineer'],
    ]);
    expect(request.mock.calls.some(([, path]) => path === '/me/first-jobs')).toBe(false);

    const keep = jobs.getByRole('button', {
      name: 'Keep this job: Site reliability engineer at Tailspin Toys',
    });
    keep.focus();
    fireEvent.click(keep);
    await waitFor(() =>
      expect(posts(request)).toEqual([
        [
          'POST',
          '/me/crawls',
          { url: 'https://jobs.lever.co/tailspin/0b1c2d3e-0000-4000-8000-000000000002' },
        ],
      ]),
    );
    // Its search shows under the box, as any search's; without the job in it, its row says so.
    expect(await screen.findByText(/^Done with jobs\.lever\.co/)).toBeTruthy();
    const row = keep.closest('li') as HTMLElement;
    expect(await within(row).findByText(/^Site reliability engineer wasn’t kept/)).toBeTruthy();
  });

  it('More follows the next page, the focus on its first job, then goes', async () => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    type('site reliability engineer');
    press('Show open jobs');
    const jobs = within(await screen.findByRole('region', { name: TITLE }));
    expect(jobs.getByText('20 of 23 shown').getAttribute('role')).toBe('status');
    press('More open jobs');
    expect(await jobs.findByText('23 of 23 shown')).toBeTruthy();
    const rows = jobs.getAllByRole('listitem');
    expect(rows).toHaveLength(23);
    expect(rows[20]?.contains(document.activeElement)).toBe(true);
    expect(screen.queryByRole('button', { name: 'More open jobs' })).toBeNull();
    expect(asks(request)).toEqual([
      '/me/open-jobs?query=site+reliability+engineer',
      '/me/open-jobs?query=site+reliability+engineer&offset=20',
    ]);
  });

  it('a More that fails keeps the jobs shown, and can be pressed again', async () => {
    const page = { jobs: [JOB], total: 2, nextOffset: 20 };
    let answer: () => object = () => page;
    await answering(() => answer());
    await screen.findByRole('region', { name: '2 open jobs for “nurse”' });
    answer = () => {
      throw new ApiError('server', { status: 503, code: 'catalog-unavailable' });
    };
    press('More open jobs');
    expect((await screen.findByText(text.role.moreFailed)).getAttribute('role')).toBe('alert');
    expect(screen.getAllByRole('button', { name: /^Keep this job/ })).toHaveLength(1);
    answer = () => {
      throw new ApiError('too-many', { status: 429, retryAfterSeconds: 40 });
    };
    press('More open jobs');
    expect(
      await screen.findByText('Too many searches for now. Try again in 40 seconds.'),
    ).toBeTruthy();
    // The same job in both pages (the jobs held changed meanwhile) shows once.
    answer = () => ({ jobs: [JOB, { ...JOB, jobUrl: `${JOB.jobUrl}9` }], total: 2 });
    press('More open jobs');
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /^Keep this job/ })).toHaveLength(2),
    );
  });

  it('names the saved filters used, and where they are changed', async () => {
    await answering(() => ({
      jobs: [JOB],
      total: 1,
      partial: true,
      savedFilters: { countries: ['US'], workplace: ['remote'], levels: ['senior'] },
      leftOut: { payStatedOnly: 12, excludeCompanies: 1, minPay: 0 },
    }));
    expect(await screen.findByRole('heading', { name: '1 open job for “nurse”' })).toBeTruthy();
    const line = screen.getByText(/^Using your saved filters: Remote, United States, senior\./);
    const way = within(line).getByRole('link', { name: 'Change them' });
    expect(way.getAttribute('href')).toBe('/profile#search');
    // #1036: how many each filter alone left out, with the count of jobs, so it is read out too.
    const left = screen.getByText(
      'Left out: 1 from a company you leave out, 12 with no stated pay.',
    );
    expect(left.closest('[role="status"]')).toBeTruthy();
    expect(screen.getByText(text.role.partial)).toBeTruthy();
    // One page: nothing more to say.
    expect(screen.queryByText(/ shown$/)).toBeNull();
  });

  it('says what was read out of the words, before the saved filters still used (#890)', async () => {
    const api = await open();
    await saveLevel(api);
    const request = vi.spyOn(api, 'request');
    type('remote data analyst');
    press('Show open jobs');
    // The count keeps the words as typed, and they are sent as typed.
    const count = await screen.findByRole('heading', {
      name: '23 open jobs for “remote data analyst”',
    });
    expect(asks(request)).toEqual(['/me/open-jobs?query=remote+data+analyst']);
    const read = readAs('Read as: Remote');
    const saved = screen.getByText(/^Using your saved filters: senior\./);
    expect(read.closest('[role="status"]')).toBeTruthy();
    for (const [a, b] of [
      [count, read],
      [read, saved],
    ] as const) {
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('a place typed replaces the saved ones: with nothing saved used, no line for it (#890)', async () => {
    const api = await open();
    await saveLevel(api, [{ city: 'Austin', region: 'TX', country: 'US' }]);
    type('data analyst');
    press('Show open jobs');
    expect(
      await screen.findByText(/^Using your saved filters: Austin \(TX\), senior\./),
    ).toBeTruthy();
    expect(screen.queryByText(/^Read as/)).toBeNull();
    type('data analyst in Seattle');
    press('Show open jobs');
    expect(await screen.findByText(/^Using your saved filters: senior\./)).toBeTruthy();
    expect(readAs('Read as: Seattle')).toBeTruthy();
    type('junior data analyst in Seattle');
    press('Show open jobs');
    await screen.findByRole('heading', {
      name: '23 open jobs for “junior data analyst in Seattle”',
    });
    // Each part keeps the dot after it (a space that never breaks), so no line starts with one.
    const line = readAs('Read as: Junior\u00a0· Seattle');
    expect([...line.children].map((part) => part.textContent)).toEqual([
      'Junior\u00a0·',
      'Seattle',
    ]);
    expect(screen.queryByText(/^Using your saved filters/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Change them' })).toBeNull();
  });

  it('says the spelling was put right, the box keeping the words typed (#919)', async () => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    type('sofware enginer');
    press('Show open jobs');
    const count = await screen.findByRole('heading', {
      name: '23 open jobs for “software engineer”',
    });
    const line = screen.getByText(
      'Showing jobs for “software engineer”. You typed “sofware enginer”.',
    );
    expect(line.closest('[role="status"]')).toBeTruthy();
    expect(count.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/^Read as/)).toBeNull();
    expect(box().value).toBe('sofware enginer');
    expect(asks(request)).toEqual(['/me/open-jobs?query=sofware+enginer']);
    // The next search, spelled right, says nothing of it.
    type('software engineer');
    press('Show open jobs');
    await waitFor(() => expect(screen.queryByText(/^Showing jobs for/)).toBeNull());
    expect(await screen.findByRole('heading', { name: '23 open jobs for “software engineer”' }));
  });

  it('the spelling put right, with other parts read out of the words (#919)', async () => {
    await open();
    type('remote sofware enginer in Seattle');
    press('Show open jobs');
    await screen.findByRole('heading', { name: '23 open jobs for “software engineer”' });
    expect(
      screen.getByText(
        'Showing jobs for “software engineer”. You typed “remote sofware enginer in Seattle”.',
      ),
    ).toBeTruthy();
    expect(readAs('Read as: Remote\u00a0· Seattle')).toBeTruthy();
  });

  it('shows the words searched and typed as text, never as HTML (#919)', async () => {
    await answering(() => ({ jobs: [JOB], total: 1, understood: { query: '<b>x</b> {words}' } }));
    expect(
      await screen.findByRole('heading', { name: '1 open job for “<b>x</b> {words}”' }),
    ).toBeTruthy();
    expect(
      screen.getByText('Showing jobs for “<b>x</b> {words}”. You typed “nurse”.'),
    ).toBeTruthy();
  });

  it('words that name no work: names the target roles searched, on their own line (#919)', async () => {
    const api = await open();
    const roles = () => screen.findByText(/^Searched for your target roles: /);
    type('remote jobs');
    press('Show open jobs');
    // Nothing else saved was used: this line has the way to change them.
    expect((await roles()).textContent).toBe(
      'Searched for your target roles: Backend engineer. Change them',
    );
    expect(screen.queryByText(/^Using your saved filters/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Change them' }).getAttribute('href')).toBe(
      '/profile#preferences-roles',
    );
    expect(screen.getByRole('heading', { name: '23 open jobs for “remote jobs”' })).toBeTruthy();
    for (const title of ['Data engineer', 'Platform engineer', 'Site reliability engineer']) {
      await api.request('POST', '/me/roles', { title });
    }
    await saveLevel(api);
    press('Show open jobs');
    const saved = await screen.findByText(/^Using your saved filters: senior\./);
    const line = await roles();
    expect(line.textContent).toBe(
      'Searched for your target roles: Backend engineer, Data engineer, Platform engineer and 1 more.',
    );
    // One way to change them, after the last of the lines, which keep their order.
    const change = screen.getByRole('link', { name: 'Change them' });
    expect(saved.contains(change)).toBe(true);
    const read = readAs('Read as: Remote');
    expect(read.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(saved) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Words that name the work take the roles' place.
    type('remote data analyst');
    press('Show open jobs');
    await screen.findByRole('heading', { name: '23 open jobs for “remote data analyst”' });
    expect(screen.queryByText(/^Searched for your target roles/)).toBeNull();
  });

  it('names pay once: the pay typed takes the place of the saved one (#921)', async () => {
    const api = await open();
    await api.request('PUT', '/me/preferences/search', {
      version: 0,
      locations: [],
      workplace: [],
      employmentTypes: [],
      seniority: ['senior'],
      excludeKeywords: [],
      minSalary: { amount: 120000, currency: 'USD', period: 'year' },
    });
    type('data analyst');
    press('Show open jobs');
    await screen.findByText(/^Using your saved filters: senior, pay from 120,000 USD a year\./);
    type('data analyst $150k in Seattle');
    press('Show open jobs');
    await screen.findByText(/^Using your saved filters: senior\./);
    expect(readAs('Read as: pay from 150,000 USD a year\u00a0· Seattle')).toBeTruthy();
    type('data analyst $45 an hour');
    press('Show open jobs');
    await screen.findByRole('heading', { name: '23 open jobs for “data analyst $45 an hour”' });
    expect(readAs('Read as: pay from 45 USD an hour')).toBeTruthy();
  });

  it('no line about filters when none was used', async () => {
    await answering(() => ({ jobs: [JOB], total: 1 }));
    await screen.findByRole('heading', { name: '1 open job for “nurse”' });
    expect(screen.queryByText(/^Using your saved filters/)).toBeNull();
  });

  it('nothing found: says so, with two ways on', async () => {
    await open();
    type('nurse');
    press('Show open jobs');
    const line = await screen.findByText(
      'No open jobs for “nurse” right now. Try other words, or paste a company’s careers page.',
    );
    expect(line.closest('[role="status"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Keep this job/ })).toBeNull();
  });

  it.each([
    ['a minute limit', 'Too many searches for now. Try again in 40 seconds.'],
    ['a daily limit', 'You’ve reached today’s limit for searching by role. It resets tomorrow.'],
    ['unavailable', 'That didn’t go through. Try again in a moment.'],
  ])('refused (%s): says why, and the same words can be sent again', async (words, line) => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    type(words);
    press('Show open jobs');
    expect((await screen.findByText(line)).getAttribute('role')).toBe('alert');
    // Never sent again by itself: each search counts.
    expect(asks(request)).toHaveLength(1);
    press('Show open jobs');
    await waitFor(() => expect(asks(request)).toHaveLength(2));
    expect(await screen.findByText(line)).toBeTruthy();
    // What was said goes once something else is typed.
    type('unavailable, daily limit');
    expect(screen.queryByText(line)).toBeNull();
  });

  it('offline: says it didn’t go through, rather than waiting without a word', async () => {
    await open();
    await screen.findByText(text.runs.emptyTitle);
    onlineManager.setOnline(false);
    try {
      type('unavailable');
      press('Show open jobs');
      expect(await screen.findByText(copy.jobsPage.find.errors.tryLater)).toBeTruthy();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('words the API would refuse: a long text said to be a role isn’t sent, a 400 is said', async () => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    type('a job posting '.repeat(20));
    press('a role');
    press('Show open jobs');
    expect(screen.getByText(text.role.errors.words)).toBeTruthy();
    expect(box().getAttribute('aria-invalid')).toBe('true');
    expect(asks(request)).toEqual([]);
    cleanup();
    await answering(() => {
      throw new ApiError('invalid', { status: 400 });
    });
    expect(await screen.findByText(text.role.errors.words)).toBeTruthy();
  });

  it('shows a posting’s words as text, never as HTML', async () => {
    const title = '<img src=x onerror=alert(1)> Nurse';
    await answering(() => ({ jobs: [{ ...JOB, title }], total: 1 }));
    expect(await screen.findByText(title)).toBeTruthy();
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });

  it('marks the jobs the person has, not one of the same title in another city', async () => {
    const other = (jobUrl: string, locations: string[]) => ({ ...JOB, jobUrl, locations });
    await answering(
      () => ({
        jobs: [JOB, other('https://jobs.lever.co/x/2', ['Austin, TX']), { ...JOB, ...APPLIED }],
        total: 3,
      }),
      {
        matches: [{ ...JOB, jobUrl: 'https://jobs.lever.co/x/another-way', status: 'new' }],
        applications: [{ ...JOB, ...APPLIED, status: 'applied' }],
      },
    );
    const kept = await screen.findByRole('button', { name: 'Kept: Nurse at Tailspin Toys' });
    expect(kept.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('button', { name: 'Applied: Midwife at Tailspin Toys' })).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: 'Keep this job: Nurse at Tailspin Toys' }),
    ).toHaveLength(1);
  });

  it('says a job is kept once Jobs for you has it, the focus still on its button', async () => {
    const api = await open();
    const read = api.request.bind(api);
    let has = false;
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await read<Record<string, unknown>>(method, path, body);
      if (method === 'POST') has = true;
      if (path !== '/me/matches' || !has) return answer as never;
      const mine = { title: 'Backend engineer', companyName: 'Tailspin Toys', companyKey: 'x' };
      return { ...answer, jobs: [{ ...mine, jobId: 'a', locations: [] }] } as never;
    });
    type('backend engineer');
    press('Show open jobs');
    const keep = await screen.findByRole('button', {
      name: 'Keep this job: Backend engineer at Tailspin Toys',
    });
    keep.focus();
    fireEvent.click(keep);
    const kept = await screen.findByRole('button', {
      name: 'Kept: Backend engineer at Tailspin Toys',
    });
    expect(kept).toBe(keep);
    expect(document.activeElement).toBe(kept);
    const row = within(keep.closest('li') as HTMLElement);
    expect(row.getByRole('alert').textContent).toBe('');
  });

  it('says in the job’s own row why it wasn’t kept', async () => {
    const api = await open();
    const read = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      if (method !== 'POST') return read(method, path, body);
      throw new ApiError('too-many', { status: 429, code: 'daily-limit-reached' });
    });
    type('backend engineer');
    press('Show open jobs');
    const keep = await screen.findByRole('button', {
      name: 'Keep this job: Backend engineer at Tailspin Toys',
    });
    fireEvent.click(keep);
    const row = within(keep.closest('li') as HTMLElement);
    const why = await row.findByText(copy.jobsPage.find.errors.daily);
    expect(why.getAttribute('role')).toBe('alert');
  });

  it('Earlier searches starts closed, under the box', async () => {
    await open();
    await screen.findByText(text.runs.emptyTitle);
    const details = screen
      .getAllByRole('heading', { level: 2 })
      .find((each) => each.textContent === text.runs.title)
      ?.closest('details');
    expect(details?.open).toBe(false);
    expect(
      box().compareDocumentPosition(details as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('a search made after a job was added is the one whose outcome shows', async () => {
    await open();
    type('Backend Engineer\nBuild the robots that sort parcels.\nPune\nFull time');
    fireEvent.change(screen.getByRole('textbox', { name: text.bring.companyLabel }), {
      target: { value: 'Acme' },
    });
    press('Add the job');
    expect(await screen.findByText(/^Saved “Backend Engineer”/)).toBeTruthy();
    type('boards.greenhouse.io/acme');
    press('Find jobs');
    expect(await screen.findByText(/^Done with boards\.greenhouse\.io/)).toBeTruthy();
    expect(screen.queryByText(/^Saved “Backend Engineer”/)).toBeNull();
  });
});
