import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BringJob } from '../src/components/jobs/bring-job.tsx';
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
        <section aria-labelledby="bring-job-title">
          <h2 id="bring-job-title">{text.title}</h2>
          <BringJob checkEvery={20} />
        </section>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
  return { api, queries };
}

const box = (name: string) => screen.getByRole('textbox', { name });
function fill(values: Partial<Record<'title' | 'company' | 'text' | 'link', string>>) {
  if (values.title !== undefined)
    fireEvent.change(box(text.titleLabel), { target: { value: values.title } });
  if (values.company !== undefined)
    fireEvent.change(box(text.companyLabel), { target: { value: values.company } });
  if (values.text !== undefined)
    fireEvent.change(box(text.descriptionLabel), { target: { value: values.text } });
  if (values.link !== undefined)
    fireEvent.change(box(text.linkLabel), { target: { value: values.link } });
}
const add = () => fireEvent.click(screen.getByRole('button', { name: text.submit }));

describe('Add a job you found (#385)', () => {
  it('says what is missing beside each field, and sends nothing', async () => {
    const { api } = renderForm();
    fill({ link: 'not a link' });
    add();
    expect(await screen.findByText(text.errors.title)).toBeTruthy();
    expect(screen.getByText(text.errors.company)).toBeTruthy();
    expect(screen.getByText(text.errors.description)).toBeTruthy();
    expect(screen.getByText(text.errors.link)).toBeTruthy();
    expect(box(text.titleLabel).getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(box(text.titleLabel));
    expect(await api.request('GET', '/me/matches')).toMatchObject({ jobs: [] });
  });

  it('adds the job, follows its saving, then links to it in Matches', async () => {
    const { api } = renderForm();
    fill({ title: 'Backend Engineer', company: 'Acme', text: TEXT, link: 'linkedin.com/jobs/1' });
    add();
    expect(await screen.findByText(text.saving)).toBeTruthy();
    expect(box(text.titleLabel)).toHaveProperty('value', '');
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
    fill({ title: 'Backend Engineer', company: 'Acme', text: TEXT });
    add();
    expect(await screen.findByText(text.saving)).toBeTruthy();
    api.next();
    expect(await screen.findByText('Saved “Backend Engineer”. It’s in Jobs for you.')).toBeTruthy();
    await waitFor(() => expect(matchesReads()).toBe(1));
    api.next();
    await waitFor(() => expect(matchesReads()).toBe(2));
  });

  it('gives up on a run that stopped moving, and puts the text back', async () => {
    // A run made 20 minutes ago that never left the queue.
    const stuck = Date.now() - 20 * 60_000;
    const api = createFakeApi({ delay: 0, crawlMs: 3_600_000, now: () => stuck });
    renderForm(Object.assign(api, { next() {} }));
    fill({ title: 'Backend Engineer', company: 'Acme', text: TEXT });
    add();
    expect(await screen.findByText(text.failed)).toBeTruthy();
    // Put back just after the message shows.
    await waitFor(() => expect(box(text.titleLabel)).toHaveProperty('value', 'Backend Engineer'));
    expect(screen.getByRole('button', { name: text.submit })).toBeTruthy();
  });

  it('says why the API turned it away', async () => {
    renderForm();
    fill({ title: 'Engineer', company: 'Daily limit', text: TEXT });
    add();
    expect(await screen.findByText(copy.jobsPage.find.errors.daily)).toBeTruthy();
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
