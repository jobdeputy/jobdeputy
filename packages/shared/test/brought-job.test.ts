import { describe, expect, it } from 'vitest';
import {
  bringJobInput,
  broughtCompanyKey,
  broughtDedupeKey,
  broughtLink,
  broughtSourceUrl,
} from '../src/brought-job.js';

const TEXT = 'Build and run the robots that sort parcels. Five years of TypeScript.';

describe('bringJobInput (#385)', () => {
  it('takes a pasted job, trimmed, and leaves empty optional fields out', () => {
    const parsed = bringJobInput.parse({
      title: '  Backend Engineer ',
      companyName: 'Acme Robotics',
      description: `  ${TEXT}  `,
      location: '   ',
      link: '',
    });
    expect(parsed).toEqual({
      title: 'Backend Engineer',
      companyName: 'Acme Robotics',
      description: TEXT,
    });
  });

  it('refuses a job with no title, no company, a name with nothing in it, or too little text', () => {
    const base = { title: 'Engineer', companyName: 'Acme', description: TEXT };
    expect(bringJobInput.safeParse({ ...base, title: ' ' }).success).toBe(false);
    expect(bringJobInput.safeParse({ ...base, companyName: '—' }).success).toBe(false);
    expect(bringJobInput.safeParse({ ...base, description: 'Too short' }).success).toBe(false);
    expect(bringJobInput.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });
});

describe('broughtLink', () => {
  it('keeps an http(s) link without its fragment and tracking, LinkedIn too (never fetched)', () => {
    expect(broughtLink(' https://www.linkedin.com/jobs/view/123/?trk=abc&utm_source=x#top ')).toBe(
      'https://www.linkedin.com/jobs/view/123/',
    );
    expect(broughtLink('https://jobs.example.org/role?id=7')).toBe(
      'https://jobs.example.org/role?id=7',
    );
  });

  it('refuses anything else', () => {
    expect(broughtLink('ftp://example.org/job')).toBeUndefined();
    expect(broughtLink('https://user:pw@example.org/job')).toBeUndefined();
    expect(broughtLink('https://localhost/job')).toBeUndefined();
    expect(broughtLink('not a link')).toBeUndefined();
  });
});

describe('a brought job’s keys', () => {
  it('names the employer as its company, apart from any board', () => {
    expect(broughtCompanyKey('Acme  Robotics, Inc.')).toBe('name:acme-robotics-inc');
    // Never a `#` (the key sits inside `COMPANY#…` sort keys).
    expect(broughtCompanyKey('Acme #1 Robotics')).not.toContain('#');
    expect(broughtCompanyKey('C# Labs')).not.toBe(broughtCompanyKey('C Labs'));
  });

  it('keys it by employer, title and place, never by its link or as a crawl keys a job', () => {
    expect(
      broughtDedupeKey({ title: 'Backend  Engineer', companyName: 'ACME', location: 'Pune, IN' }),
    ).toBe('brought:acme|backend engineer|pune in');
    expect(broughtDedupeKey({ title: 'Engineer', companyName: 'Acme' })).toBe(
      'brought:acme|engineer|',
    );
    expect(broughtSourceUrl('ab'.repeat(16))).toBe(`paste:${'ab'.repeat(16)}`);
  });

  it('keeps a company key short whatever the name grows to', () => {
    expect(broughtCompanyKey('\uFDFA'.repeat(200)).length).toBeLessThanOrEqual(205);
    // Cut by UTF-16 length, never inside a pair: 300 is every schema's limit.
    const astral = broughtCompanyKey('\u{20000}'.repeat(150));
    expect(astral.length).toBeLessThanOrEqual(205);
    expect(astral).not.toMatch(/[\uD800-\uDBFF]$/);
  });
});
