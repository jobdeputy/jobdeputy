import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { JobPreview } from '../src/components/jobs/job-preview.tsx';
import { Sheet, SheetContent } from '../src/components/ui/sheet.tsx';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';

afterEach(cleanup);

const summary = (relevance: JobSummary['relevance']): JobSummary => ({
  jobId: 'j'.repeat(32),
  title: 'Staff Software Engineer, Machine Learning',
  companyName: 'Example Chat',
  companyKey: 'greenhouse:example',
  locations: [{ text: 'San Francisco Bay Area' }],
  jobUrl: 'https://boards.greenhouse.io/example/jobs/1',
  firstSeenAt: '2026-11-29T03:05:13.689Z',
  hasDescription: false,
  ...(relevance ? { relevance } : {}),
});

function show(job: JobSummary) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ApiContext.Provider value={createFakeApi({ delay: 0 })}>
        {/* #121: the pane lives in its sheet (its title is the sheet's). */}
        <Sheet open>
          <SheetContent aria-labelledby="job-preview-title" aria-describedby={undefined}>
            <JobPreview summary={job} onClose={() => {}} />
          </SheetContent>
        </Sheet>
      </ApiContext.Provider>
    </QueryClientProvider>,
  );
}

describe('a job’s fit, capped by its ATS match (#170)', () => {
  it('says the AI’s score, what it was lowered to, and why', () => {
    show(summary({ score: 49, reasons: ['Same role'], cap: { from: 85, match: 4 } }));
    expect(screen.getByRole('heading', { name: 'Fit: stretch' })).toBeTruthy();
    expect(screen.getByText('49 of 100')).toBeTruthy();
    expect(
      screen.getByText(
        'Scored 85 of 100 against your roles, lowered to 49: your résumé has 4% of this job’s keywords.',
      ),
    ).toBeTruthy();
  });

  it('leads with the fit in words, its number a detail (#847), when nothing lowered it', () => {
    show(summary({ score: 85, reasons: [] }));
    expect(screen.getByRole('heading', { name: 'Fit: strong' })).toBeTruthy();
    expect(screen.getByText('85 of 100')).toBeTruthy();
    expect(screen.getByText('How well this job fits what you are looking for.')).toBeTruthy();
  });
});
