import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchPage } from '../src/components/jobs/search-page.tsx';
import { copy } from '../src/copy/index.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';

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

  it('a role: where roles are set, and the open jobs that fit them, each to keep', async () => {
    const api = await open();
    const request = vi.spyOn(api, 'request');
    type('site reliability engineer');
    press('Show open jobs');
    const way = screen.getByRole('link', { name: 'what you are looking for' });
    expect(way.getAttribute('href')).toBe('/profile#preferences');
    expect(way.closest('p')?.textContent).toBe('To search by role, set what you are looking for.');
    const jobs = within(await screen.findByRole('region', { name: 'Open jobs that fit' }));
    // Not passed off as an answer to the words typed.
    expect(jobs.getByText(text.role.jobsLine)).toBeTruthy();
    expect(jobs.getAllByRole('listitem')).toHaveLength(3);
    // The words stay in the browser.
    expect(JSON.stringify(request.mock.calls)).not.toContain('reliability');

    const keep = jobs.getByRole('button', {
      name: 'Keep this job: Backend engineer at Tailspin Toys',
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
    // Its search shows under the box, as any search's.
    expect(await screen.findByText(/^Done with jobs\.lever\.co/)).toBeTruthy();
  });

  it('says so when no open job fits, and asks for none without a job title', async () => {
    const api = await open();
    const read = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) =>
      path === '/me/first-jobs' ? { jobs: [] } : read(method, path, body),
    );
    type('nurse');
    press('Show open jobs');
    expect(await screen.findByText(text.role.none)).toBeTruthy();
    cleanup();
    const bare = await open({ role: false });
    const request = vi.spyOn(bare, 'request');
    type('nurse');
    press('Show open jobs');
    expect(screen.getByRole('link', { name: 'what you are looking for' })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(request.mock.calls.some(([, path]) => path === '/me/first-jobs')).toBe(false);
  });

  it('never offers a job already kept', async () => {
    const api = await open();
    const read = api.request.bind(api);
    vi.spyOn(api, 'request').mockImplementation(async (method, path, body) => {
      const answer = await read<Record<string, unknown>>(method, path, body);
      if (path !== '/me/matches') return answer as never;
      const mine = { title: 'Backend Engineer', companyName: 'Tailspin Toys', companyKey: 'x' };
      return { ...answer, jobs: [{ ...mine, jobId: 'a', locations: [] }] } as never;
    });
    type('nurse');
    press('Show open jobs');
    const jobs = within(await screen.findByRole('region', { name: 'Open jobs that fit' }));
    expect(jobs.getAllByRole('listitem')).toHaveLength(2);
    expect(jobs.queryByText('Tailspin Toys', { exact: false })).toBeNull();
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
    type('nurse');
    press('Show open jobs');
    const keep = await screen.findByRole('button', {
      name: /^Keep this job: .* at Tailspin Toys$/,
    });
    keep.focus();
    fireEvent.click(keep);
    const kept = await screen.findByRole('button', {
      name: 'Kept: Backend engineer at Tailspin Toys',
    });
    expect(kept).toBe(keep);
    expect(document.activeElement).toBe(kept);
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
