import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SponsorHistory } from '../src/components/jobs/sponsor-history.tsx';
import {
  shownSponsorship,
  sponsorLong,
  sponsorNeeds,
  sponsorShort,
} from '../src/components/jobs/sponsor-text.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { ApiContext } from '../src/lib/api/index.ts';
import type { JobSummary } from '../src/lib/api/jobs.ts';

afterEach(cleanup);

type Sponsorship = NonNullable<JobSummary['sponsorship']>;

const h1b: Sponsorship = {
  value: 'sponsors',
  from: 'uscis_h1b',
  matchedName: 'ACME INC',
  approvals: 1240,
  fiscalYear: 2025,
  asOf: '2026-11-02',
};
const uk: Sponsorship = {
  value: 'sponsors',
  from: 'uk_sponsor_register',
  matchedName: 'Acme Ltd',
  asOf: '2026-12-01',
};

describe('who sees a job’s visa sponsorship (#554)', () => {
  it('reads the countries the person needs sponsorship in', () => {
    expect(
      sponsorNeeds({
        version: 1,
        workAuthorization: [
          { country: 'US', authorized: false, needsSponsorship: true },
          { country: 'GB', authorized: true, needsSponsorship: false },
        ],
      }),
    ).toEqual(new Set(['US']));
    expect(sponsorNeeds(undefined).size).toBe(0);
    expect(sponsorNeeds({ version: 0 }).size).toBe(0);
  });

  it('shows a record only where the person needs sponsorship in its country', () => {
    const us = new Set(['US']);
    expect(shownSponsorship({ sponsorship: h1b }, us)).toBe(h1b);
    expect(shownSponsorship({ sponsorship: uk }, us)).toBeUndefined();
    expect(shownSponsorship({ sponsorship: uk }, new Set(['GB']))).toBe(uk);
    // Nobody who needs it sees nothing, and nothing known shows nothing.
    expect(shownSponsorship({ sponsorship: h1b }, new Set())).toBeUndefined();
    expect(shownSponsorship({}, us)).toBeUndefined();
    // The posting's own word is the job's country's: shown to anyone who needs sponsorship.
    const text: Sponsorship = { value: 'wont_sponsor', from: 'job_text' };
    expect(shownSponsorship({ sponsorship: text }, new Set(['GB']))).toBe(text);
  });

  it('says a record with its count and year, never as a promise', () => {
    expect(sponsorShort(h1b)).toBe('H-1B: 1,240 approvals, FY2025');
    expect(sponsorLong(h1b)).toBe('H-1B: 1,240 approvals in fiscal year 2025 (USCIS)');
    expect(sponsorLong({ ...h1b, approvals: 1 })).toBe(
      'H-1B: 1 approval in fiscal year 2025 (USCIS)',
    );
    expect(sponsorShort(uk)).toBe('Licensed UK visa sponsor');
    expect(sponsorLong(uk)).toBe('Licensed UK visa sponsor (Home Office register)');
    expect(sponsorShort({ value: 'sponsors', from: 'job_text' })).toBe(
      'Posting offers sponsorship',
    );
  });
});

describe('SponsorHistory (#554)', () => {
  async function show(sponsorship: Sponsorship | undefined, needs: string[]) {
    const api = createFakeApi({ delay: 0 });
    await api.request('PUT', '/me/applicant', {
      version: 0,
      workAuthorization: needs.map((country) => ({
        country,
        authorized: false,
        needsSponsorship: true,
      })),
    });
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <ApiContext.Provider value={api}>
          <SponsorHistory job={sponsorship ? { sponsorship } : {}} />
        </ApiContext.Provider>
      </QueryClientProvider>,
    );
    // Once the person's answers are read, the section shows, or never does.
    await waitFor(() => expect(queries.getQueryState(['applicant'])?.status).toBe('success'));
  }

  it('gives a US record its employer, date, caveat and source', async () => {
    await show(h1b, ['US']);
    const section = within(screen.getByRole('region', { name: 'Visa sponsorship' }));
    section.getByText('H-1B: 1,240 approvals in fiscal year 2025 (USCIS)');
    section.getByText(/Matched to “ACME INC” in the record, as of Nov 2, 2026\./);
    section.getByText(/Past sponsorship doesn’t promise sponsorship for this job\./);
    expect(section.getByRole('link', { name: 'USCIS H-1B Employer Data Hub' })).toHaveProperty(
      'href',
      'https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub',
    );
    expect(section.queryByRole('link', { name: 'Open Government Licence v3.0' })).toBeNull();
  });

  it('credits the UK register under its licence', async () => {
    await show(uk, ['GB']);
    const section = within(screen.getByRole('region', { name: 'Visa sponsorship' }));
    section.getByText('Licensed UK visa sponsor (Home Office register)');
    section.getByRole('link', { name: 'Home Office, Register of licensed sponsors: workers' });
    section.getByRole('link', { name: 'Open Government Licence v3.0' });
    section.getByText(/Contains public sector information licensed under the/);
  });

  it('shows nothing to a person who doesn’t need sponsorship there, or with no record', async () => {
    await show(h1b, ['GB']);
    expect(screen.queryByRole('region', { name: 'Visa sponsorship' })).toBeNull();
    cleanup();
    await show(undefined, ['US']);
    expect(screen.queryByRole('region', { name: 'Visa sponsorship' })).toBeNull();
  });
});
