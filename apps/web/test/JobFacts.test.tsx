import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { JobFacts, JobSkills } from '../src/components/jobs/job-facts.tsx';
import { payText, postedAgo, whereText } from '../src/components/jobs/job-text.ts';
import { readOut } from './facts-read.ts';

afterEach(cleanup);

type Salary = NonNullable<Parameters<typeof payText>[0]['salary']>;
const pay = (salary: Partial<Salary>) =>
  payText({ salary: { currency: 'USD', period: 'year', ...salary } })?.pay;

describe('a job’s pay in words (#1020)', () => {
  it.each<[Partial<Salary>, string]>([
    [{ min: 150_000, max: 190_000 }, '$150,000–$190,000 a year'],
    [{ min: 150_000 }, 'From $150,000 a year'],
    [{ max: 190_000 }, 'Up to $190,000 a year'],
    [{ min: 60, max: 60, period: 'hour' }, '$60 an hour'],
    [{ min: 45.5, period: 'hour' }, 'From $45.50 an hour'],
    [{ min: 500, max: 600, currency: 'GBP', period: 'day' }, '£500–£600 a day'],
    [{ min: 2_500_000, currency: 'INR' }, 'From ₹25,00,000 a year'],
    [
      { min: 2_500_000, max: 3_500_000, currency: 'INR', basis: 'ctc' },
      '₹25,00,000–₹35,00,000 a year, cost to the company (CTC)',
    ],
  ])('%o is %s', (salary, words) => {
    expect(pay(salary)).toBe(words);
  });

  it('is nothing without an amount, or in a currency with no approved note', () => {
    expect(payText({})).toBeNull();
    expect(pay({})).toBeUndefined();
    expect(pay({ min: 90_000, currency: 'EUR' })).toBeUndefined();
    expect(pay({ min: 90_000, currency: 'dollars' })).toBeUndefined();
  });
});

describe('where a job is worked, in words (#1092)', () => {
  it.each<[string[], string | undefined, string]>([
    // Said once when the place says it, in any case, however it is written.
    [['Remote, United States'], 'remote', 'Remote, United States'],
    [['Remote - US'], 'remote', 'Remote - US'],
    [['REMOTE'], 'remote', 'REMOTE'],
    [['United States (remote)'], 'remote', 'United States (remote)'],
    [['US_Remote'], 'remote', 'US_Remote'],
    [['New York, NY', 'Remote, United States'], 'remote', 'New York, NY · Remote, United States'],
    [['Hybrid - London'], 'hybrid', 'Hybrid - London'],
    [['On-site, Austin, TX'], 'onsite', 'On-site, Austin, TX'],
    [['Austin, TX (Onsite)'], 'onsite', 'Austin, TX (Onsite)'],
    [['On Site - Austin'], 'onsite', 'On Site - Austin'],
    // Said when the place does not.
    [['New York, NY'], 'hybrid', 'New York, NY · Hybrid'],
    [['San Francisco, CA'], 'onsite', 'San Francisco, CA · On-site'],
    [['United States'], 'remote', 'United States · Remote'],
    [[], 'remote', 'Remote'],
    [[''], 'remote', 'Remote'],
    // The place says another way, alone or too: both show.
    [['Remote, United States'], 'hybrid', 'Remote, United States · Hybrid'],
    [['Remote, United States'], 'onsite', 'Remote, United States · On-site'],
    [['Remote or hybrid, London'], 'hybrid', 'Remote or hybrid, London · Hybrid'],
    [['Remote, US', 'Hybrid, London'], 'remote', 'Remote, US · Hybrid, London · Remote'],
    // A whole word only, and not one the place says it isn't.
    [['Remoteville, OH'], 'remote', 'Remoteville, OH · Remote'],
    [['Londonsite'], 'onsite', 'Londonsite · On-site'],
    [['Austin, TX (non-remote)'], 'remote', 'Austin, TX (non-remote) · Remote'],
    [['Remote, not hybrid'], 'remote', 'Remote, not hybrid'],
    // Nothing to add.
    [['Remote, United States'], undefined, 'Remote, United States'],
    [['Austin, TX'], 'somewhere', 'Austin, TX'],
  ])('%j, %s: %s', (places, workplace, words) => {
    const locations = places.map((text) => ({ text }));
    expect(whereText({ locations, ...(workplace ? { workplace } : {}) })).toBe(words);
  });
});

describe('when a job was posted (#1020)', () => {
  // The tests run in New York (vite.config.ts): 10 am there.
  const now = new Date('2026-11-25T15:00:00.000Z');
  it.each([
    ['2026-11-25T14:59:50.000Z', '1 minute ago'],
    ['2026-11-25T14:20:00.000Z', '40 minutes ago'],
    ['2026-11-25T12:00:00.000Z', '3 hours ago'],
    ['2026-11-24T15:00:00.000Z', '1 day ago'],
    ['2026-11-23T10:00:00.000Z', '2 days ago'],
    ['2026-11-18T15:00:01.000Z', '6 days ago'],
    ['2026-11-18T15:00:00.000Z', 'Nov 18, 2026'],
    // A day only (midnight UTC): days, never hours.
    ['2026-11-25T00:00:00.000Z', 'today'],
    ['2026-11-24T00:00:00.000Z', 'yesterday'],
    ['2026-11-19T00:00:00.000Z', '6 days ago'],
    ['2026-11-18T00:00:00.000Z', 'Nov 18, 2026'],
    // Still to come.
    ['2026-11-25T16:00:00.000Z', 'Nov 25, 2026'],
    ['2026-11-26T00:00:00.000Z', 'Nov 26, 2026'],
  ])('%s is %s', (postedAt, words) => {
    expect(postedAgo({ postedAt }, now)).toBe(words);
  });

  it('is nothing when the board didn’t say', () => {
    expect(postedAgo({}, now)).toBeNull();
    expect(postedAgo({ postedAt: 'soon' }, now)).toBeNull();
  });
});

describe('a job’s facts (#1020)', () => {
  it('are on one line, the pay with its country’s note', () => {
    const { container } = render(
      <JobFacts
        job={{
          locations: [{ text: 'Austin, TX' }],
          salary: { min: 150_000, max: 190_000, currency: 'USD', period: 'year' },
          employmentType: 'full_time',
          level: 'mid',
          workplace: 'onsite',
        }}
      />,
    );
    expect(readOut(container.querySelector('p'))).toBe(
      '$150,000–$190,000 a year, Full-time, Mid-level, On-site',
    );
    expect(screen.getByText(/^Pay is shown as the employer posted it, in US dollars/)).toBeTruthy();
  });

  it('leave out what we don’t hold, or have no words for, and the note without pay', () => {
    const { container } = render(
      <JobFacts job={{ locations: [], employmentType: 'gig', level: 'senior' }} />,
    );
    expect(container.textContent).toBe('Senior');
  });

  it('do not say Remote again when the place above says it (#1092)', () => {
    const facts = (text: string, workplace: string) => {
      const job = { locations: [{ text }], level: 'senior', workplace };
      const { container } = render(<JobFacts job={job} />);
      return readOut(container);
    };
    expect(facts('Remote, United States', 'remote')).toBe('Senior');
    expect(facts('United States', 'remote')).toBe('Senior, Remote');
    expect(facts('Remote, United States', 'hybrid')).toBe('Senior, Hybrid');
  });

  it('are nothing at all for a job with none', () => {
    const { container } = render(
      <>
        <JobFacts job={{ locations: [] }} />
        <JobSkills skills={undefined} />
        <JobSkills skills={[]} />
      </>,
    );
    expect(container.innerHTML).toBe('');
  });

  it('list the skills under their heading', () => {
    render(<JobSkills skills={['Java', 'AWS']} />);
    const skills = within(screen.getByRole('region', { name: 'Skills in the posting' }));
    expect(skills.getAllByRole('listitem').map((each) => each.textContent)).toEqual([
      'Java',
      'AWS',
    ]);
  });
});
