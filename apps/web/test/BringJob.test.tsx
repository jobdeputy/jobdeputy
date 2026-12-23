import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FindBox } from '../src/components/jobs/find-box.tsx';
import { JobPreview } from '../src/components/jobs/job-preview.tsx';
import { Sheet, SheetContent } from '../src/components/ui/sheet.tsx';
import { copy } from '../src/copy/index.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import { type JobSummary, matchesKey } from '../src/lib/api/jobs.ts';

afterEach(cleanup);

const text = copy.searchPage.bring;
const TEXT = 'Build the robots that sort parcels. Five years of TypeScript, some Rust.';

function held() {
  let t = Date.now();
  const api = createFakeApi({ delay: 0, crawlMs: 60_000, now: () => t });
  return Object.assign(api, {
    next() {
      t += 60_000;
    },
  });
}

function renderForm(api = held()) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <FindBox latest={null} listVersion="none" progress={null} checkEvery={20} />
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  return { api, queries };
}

const box = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const find = () => box(copy.searchPage.box.label);
function put(name: string, value: string) {
  fireEvent.change(box(name), { target: { value } });
}
/** The job pasted in the one box, then what the form still asks for. */
function paste(value: string, rest: { title?: string; company?: string; link?: string } = {}) {
  put(copy.searchPage.box.label, value);
  if (rest.title !== undefined) put(text.titleLabel, rest.title);
  if (rest.company !== undefined) put(text.companyLabel, rest.company);
  if (rest.link !== undefined) put(text.linkLabel, rest.link);
}
const add = () => fireEvent.click(screen.getByRole('button', { name: text.submit }));
const posted = (request: { mock: { calls: unknown[][] } }) =>
  request.mock.calls.filter(([method]) => method === 'POST');
const LINK = 'https://www.linkedin.com/jobs/view/1';
const POSTING = `${LINK}\nBackend Engineer\n${TEXT}`;

describe('a job’s text in the one box (#385, #851)', () => {
  it('fills in what it reads, asks for the rest, and sends nothing until it is there', async () => {
    const { api } = renderForm();
    const request = vi.spyOn(api, 'request');
    paste(POSTING);
    expect(screen.getByText(copy.searchPage.box.will.job)).toBeTruthy();
    expect(box(text.titleLabel).value).toBe('Backend Engineer');
    expect(box(text.linkLabel).value).toBe(LINK);
    expect(box(text.companyLabel).value).toBe('');
    // The box holds the text: it is not asked for again.
    expect(screen.queryByRole('textbox', { name: text.descriptionLabel })).toBeNull();
    add();
    expect(await screen.findByText(text.errors.company)).toBeTruthy();
    expect(screen.queryByText(text.errors.title)).toBeNull();
    expect(document.activeElement).toBe(box(text.companyLabel));
    expect(posted(request)).toEqual([]);

    put(text.companyLabel, 'Acme');
    add();
    await waitFor(() =>
      expect(posted(request)).toEqual([
        [
          'POST',
          '/me/jobs',
          {
            title: 'Backend Engineer',
            companyName: 'Acme',
            link: LINK,
            description: `Backend Engineer\n${TEXT}`,
          },
        ],
      ]),
    );
  });

  it('a LinkedIn link: never sent to be read; its text and the rest are asked for', async () => {
    const { api } = renderForm();
    const request = vi.spyOn(api, 'request');
    paste(LINK);
    expect(screen.getByText(copy.searchPage.box.will.unreadable)).toBeTruthy();
    expect(box(text.linkLabel).value).toBe(LINK);
    add();
    expect(await screen.findByText(text.errors.title)).toBeTruthy();
    expect(screen.getByText(text.errors.company)).toBeTruthy();
    expect(screen.getByText(text.errors.description)).toBeTruthy();
    expect(box(text.titleLabel).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box(text.titleLabel));
    put(text.linkLabel, 'not a link');
    add();
    expect(await screen.findByText(text.errors.link)).toBeTruthy();
    expect(posted(request)).toEqual([]);

    put(text.linkLabel, LINK);
    put(text.titleLabel, 'Backend Engineer');
    put(text.companyLabel, 'Acme');
    put(text.descriptionLabel, TEXT);
    add();
    await waitFor(() => expect(posted(request)).toHaveLength(1));
    expect(posted(request)[0]?.[1]).toBe('/me/jobs');
    expect(posted(request)[0]?.[2]).toMatchObject({ link: LINK, description: TEXT });
  });

  it('keeps the link and what was typed when the text is pasted over the link', () => {
    renderForm();
    paste(LINK, { company: 'Acme' });
    paste(`Backend Engineer\n${TEXT}\nPune\nFull time`);
    expect(box(text.linkLabel).value).toBe(LINK);
    expect(box(text.companyLabel).value).toBe('Acme');
    expect(box(text.titleLabel).value).toBe('Backend Engineer');
  });

  it('says nothing of one job about the next one pasted over it', () => {
    renderForm();
    paste(POSTING, { title: 'My title', company: 'Acme' });
    // An edit of it keeps them.
    paste(`${POSTING}\nApply by Friday`);
    expect(box(text.companyLabel).value).toBe('Acme');
    paste(`Data Analyst\n${'Count what matters, and say it plainly. '.repeat(8)}`);
    expect(box(text.titleLabel).value).toBe('Data Analyst');
    expect(box(text.companyLabel).value).toBe('');
  });

  it('shows markup in a paste as text, never as part of the page', () => {
    renderForm();
    const html = `<img src=x onerror="window.hit=1"><script>window.hit=1</script>\n${TEXT.repeat(4)}`;
    paste(html);
    expect(find().value).toBe(html);
    expect(document.querySelector('img, script')).toBeNull();
    expect('hit' in window).toBe(false);
  });

  it('adds the job, follows its saving, then links to it in Matches', async () => {
    const { api } = renderForm();
    paste(POSTING, { company: 'Acme' });
    add();
    expect(await screen.findByText(text.saving)).toBeTruthy();
    expect(find().value).toBe('');
    expect(document.activeElement).toBe(find());
    api.next();
    expect(await screen.findByText('Saved “Backend Engineer”. It’s in Jobs for you.')).toBeTruthy();
    const open = screen.getByRole('link', { name: text.open });
    expect(open.getAttribute('href')).toMatch(/^\/matches\/[0-9a-f]{32}$/);
  });

  it('reads Matches again once the job is scored, not only when it is saved', async () => {
    const { api, queries } = renderForm();
    const read = vi.spyOn(queries, 'invalidateQueries');
    const matchesReads = () =>
      read.mock.calls.filter(([filter]) => filter?.queryKey?.[0] === matchesKey[0]).length;
    paste(POSTING, { company: 'Acme' });
    add();
    expect(await screen.findByText(text.saving)).toBeTruthy();
    api.next();
    expect(await screen.findByText('Saved “Backend Engineer”. It’s in Jobs for you.')).toBeTruthy();
    await waitFor(() => expect(matchesReads()).toBe(1));
    api.next();
    await waitFor(() => expect(matchesReads()).toBe(2));
  });

  it('gives up on a run that stopped moving, and puts the box back as it was', async () => {
    // A run made 20 minutes ago that never left the queue.
    const stuck = Date.now() - 20 * 60_000;
    const api = createFakeApi({ delay: 0, crawlMs: 3_600_000, now: () => stuck });
    renderForm(Object.assign(api, { next() {} }));
    paste(POSTING, { title: 'Platform Engineer', company: 'Acme' });
    add();
    expect(await screen.findByText(text.failed)).toBeTruthy();
    // Put back just after the message shows.
    await waitFor(() => expect(find().value).toBe(POSTING));
    expect(box(text.titleLabel).value).toBe('Platform Engineer');
    expect(box(text.companyLabel).value).toBe('Acme');
    expect(screen.getByRole('button', { name: text.submit })).toBeTruthy();
  });

  it('says why the API turned it away, and keeps what was pasted', async () => {
    renderForm();
    paste(POSTING, { company: 'Daily limit' });
    add();
    expect(await screen.findByText(copy.jobsPage.find.errors.daily)).toBeTruthy();
    expect(find().value).toBe(POSTING);
  });
});

describe('a brought job’s match (#385)', () => {
  it('shows the posting it was matched to, and removes it on request', async () => {
    const api = held();
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const crawl = await api.request<{ paste: { jobId: string } }>('POST', '/me/jobs', {
      title: 'Backend Engineer',
      companyName: 'Acme',
      description: TEXT,
    });
    api.next();
    const summary = {
      jobId: crawl.paste.jobId,
      title: 'Backend Engineer',
      companyKey: 'name:acme',
      companyName: 'Acme',
      locations: [],
      firstSeenAt: new Date().toISOString(),
      hasDescription: true,
    } satisfies JobSummary;
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={api}>
          <Sheet open>
            <SheetContent aria-labelledby="job-preview-title" aria-describedby={undefined}>
              <JobPreview summary={summary} onClose={() => {}} />
            </SheetContent>
          </Sheet>
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    const p = copy.jobsPage.preview;
    expect(
      await screen.findByText(
        'Matched to “Backend Engineer” at Acme, a posting your deputy reads.',
      ),
    ).toBeTruthy();
    // No link of the person's own: nothing to open.
    expect(screen.getByText(p.broughtNoLink)).toBeTruthy();
    expect(screen.queryByRole('link', { name: new RegExp(p.openPosting) })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: p.removeMatch }));
    await waitFor(() => expect(screen.queryByRole('button', { name: p.removeMatch })).toBeNull());
    expect(screen.getByText(TEXT)).toBeTruthy();
  });
});
