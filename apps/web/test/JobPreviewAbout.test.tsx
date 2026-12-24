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

// Made up, as every posting here is.
const IN_SECTIONS = [
  'Senior Backend Engineer',
  '',
  'About Example Maps',
  'We draw walking maps.',
  '',
  'Benefits',
  '- 25 days off',
  '',
  'Requirements',
  '- SQL <b>and</b> https://example.com/x',
  '',
  'Your first ninety days',
  '1. Walk a route',
  '2. Ship a fix',
  '',
  "What you'll do",
  'You will own the map service. You will work with surveyors.',
  ...Array.from({ length: 9 }, (_, n) => `- Duty ${n + 1}`),
  '',
  'Example Maps is an equal opportunity employer and welcomes everyone who applies.',
].join('\n');

describe('the posting in sections (#1024)', () => {
  const about = () => within(screen.getByRole('region', { name: 'About the job' }));
  const heads = () =>
    Array.from(document.querySelectorAll('details h5'), (head) => [
      head.textContent,
      head.closest('details')?.open,
    ]);
  const fold = (name: string) =>
    about().getByText(name, { selector: 'h5' }).closest('details') as HTMLDetailsElement;

  it('opens the work and what they look for first, and puts the company and legal text last', async () => {
    show(IN_SECTIONS);
    await about().findByText('Requirements');
    expect(heads()).toEqual([
      ['Requirements', true],
      ["What you'll do", true],
      ['Benefits', false],
      ['Your first ninety days', false],
      ['About Example Maps', false],
      ['Equal opportunity statement', false],
    ]);
  });

  it('draws lists as lists and everything as text, with no link', async () => {
    show(IN_SECTIONS);
    await about().findByText('Requirements');
    const asks = fold('Requirements');
    expect(asks.querySelector('ul li')?.textContent).toBe('SQL <b>and</b> https://example.com/x');
    expect(asks.querySelector('a, b')).toBeNull();
    const steps = fold('Your first ninety days').querySelectorAll('ol li');
    expect(Array.from(steps, (step) => step.textContent)).toEqual(['Walk a route', 'Ship a fix']);
  });

  it('cuts a long section, with its own Show more', async () => {
    show(IN_SECTIONS);
    const more = await about().findByRole('button', { name: "Show more of “What you'll do”" });
    expect(about().queryByText('Duty 9')).toBeNull();
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(about().getByText('Duty 9')).toBeTruthy();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(more);
    expect(about().queryByText('Duty 9')).toBeNull();
    // The short ones have none.
    expect(about().getAllByRole('button', { name: /^Show more/ })).toHaveLength(1);
  });

  it('cuts one very long paragraph by its height', async () => {
    show(`The role\n${'We draw maps. '.repeat(60)}\n\nRequirements\n- SQL`);
    const more = await about().findByRole('button', { name: 'Show more of “The role”' });
    const words = document.getElementById(more.getAttribute('aria-controls') ?? '');
    expect(words?.querySelector('p')?.className).toContain('line-clamp-6');
    fireEvent.click(more);
    expect(words?.querySelector('p')?.className).not.toContain('line-clamp-6');
  });

  it('shows the whole posting as written, and goes back to its sections', async () => {
    show(IN_SECTIONS);
    const whole = await about().findByRole('button', { name: 'Show the whole posting' });
    fireEvent.click(whole);
    expect(document.getElementById(whole.getAttribute('aria-controls') ?? '')?.textContent).toBe(
      IN_SECTIONS,
    );
    expect(heads()).toEqual([]);
    fireEvent.click(about().getByRole('button', { name: 'Show less' }));
    expect(heads()).toHaveLength(6);
  });

  it('names text under no heading once, and keeps a start that says more than the title', async () => {
    show(
      'Senior Backend Engineer\nLeeds\n\nThe role\n- Draw\n\nWe reply within a week.\n\nRequirements\n- SQL\n\nWe read every application.',
    );
    await about().findByText('Requirements');
    expect(heads().map(([name]) => name)).toEqual([
      'The role',
      'Requirements',
      'How the posting starts',
      'More from the posting',
    ]);
    expect(fold('More from the posting').textContent).toContain(
      'We reply within a week.We read every application.',
    );
  });

  it.each([
    ['one known heading', 'Requirements\n- SQL\n\nYour first ninety days\n- Walk'],
    ['only the company’s story', 'About us\nWe draw maps.\n\nOur mission\nMaps for all.'],
  ])('shows a posting with %s as it is, cut to 10 lines', async (_, description) => {
    drawnTall();
    show(description);
    const more = await about().findByRole('button', { name: 'Show the whole posting' });
    const words = document.getElementById(more.getAttribute('aria-controls') ?? '');
    expect(words?.textContent).toBe(description);
    expect(words?.className).toContain('line-clamp-10');
    expect(heads()).toEqual([]);
  });
});
