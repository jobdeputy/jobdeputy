import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JobPreview } from '../src/components/jobs/job-preview.tsx';
import { Sheet, SheetContent } from '../src/components/ui/sheet.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { type ApiClient, ApiContext, type ApiMethod } from '../src/lib/api/index.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Draws the posting taller than its 10 lines while it is cut (happy-dom draws nothing). */
function drawnTall() {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.className.includes('line-clamp-10') ? 600 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.className.includes('line-clamp-10') ? 200 : 0;
  });
  return vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
}

const job: JobSummary = {
  jobId: 'j'.repeat(32),
  title: 'Senior Backend Engineer',
  companyName: 'Acme',
  companyKey: 'greenhouse:acme',
  locations: [{ text: 'New York, NY' }],
  jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
  firstSeenAt: '2026-11-29T03:05:13.689Z',
  hasDescription: true,
  relevance: { score: 86, reasons: ['Matches your target role'] },
};

/** The pane in its sheet, the job's posting read as `description`. */
function show(description: string) {
  const fake = createFakeApi({ delay: 0 });
  const api: ApiClient = {
    ...fake,
    async request<T>(m: ApiMethod, p: `/${string}`, body?: unknown): Promise<T> {
      if (m === 'GET' && p === `/me/jobs/${job.jobId}`) return { ...job, description } as T;
      return fake.request<T>(m, p, body);
    },
  };
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={api}>
        <Sheet open>
          <SheetContent aria-labelledby="job-preview-title" aria-describedby={undefined}>
            <JobPreview summary={job} onClose={() => {}} footer={<p>The foot line</p>} />
          </SheetContent>
        </Sheet>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
}

describe('About the job (#121 slice 4)', () => {
  it('keeps the posting under its heading, after why it fits, then the foot', async () => {
    show('A short posting.');
    const about = within(screen.getByRole('region', { name: 'About the job' }));
    // #854: why it fits is under Why?, beside the fit.
    const why = screen.getByRole('heading', { level: 4, name: 'Why it fits' });
    expect(why.closest('details')?.querySelector('summary')?.textContent).toContain('Why?');
    expect(about.queryByRole('heading', { name: 'Why it fits' })).toBeNull();
    expect(about.getByRole('heading', { level: 4, name: 'What the posting says' })).toBeTruthy();
    expect(await about.findByText('A short posting.')).toBeTruthy();
    // Nothing hidden: no toggle.
    expect(about.queryByRole('button', { name: 'Show the whole posting' })).toBeNull();
    // The foot line comes after it.
    const foot = screen.getByText('The foot line');
    const region = screen.getByRole('region', { name: 'About the job' });
    expect(region.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows a posting that runs past 10 lines cut, until Show the whole posting', async () => {
    const scrolled = drawnTall();
    show('A posting drawn taller than ten lines.');
    const about = within(screen.getByRole('region', { name: 'About the job' }));
    const more = await about.findByRole('button', { name: 'Show the whole posting' });
    const text = document.getElementById(more.getAttribute('aria-controls') ?? '');
    expect(text?.className).toContain('line-clamp-10');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    // The same button, its words changed: the focus stays on it.
    expect(more.textContent).toBe('Show less');
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(text?.className).not.toContain('line-clamp-10');
    expect(scrolled).not.toHaveBeenCalled();
    // Show less cuts it again and brings its start back into view.
    fireEvent.click(more);
    expect(more.textContent).toBe('Show the whole posting');
    expect(text?.className).toContain('line-clamp-10');
    expect(scrolled).toHaveBeenCalledTimes(1);
  });
});
