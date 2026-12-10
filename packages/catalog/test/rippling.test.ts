import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type AdapterFetch,
  boardFromHtml,
  boardFromUrl,
  catalogJobId,
  FeedFormatError,
  linkTarget,
} from '../src/index.js';
import { parseRippling, rippling, ripplingBoardFromUrl } from '../src/rippling.js';

/**
 * #392: Rippling's links, and what its board feed's rows and one job become. The answers are
 * recorded from a real board (2026-12-10), trimmed to three jobs and renamed `acme`; the
 * contract suite (adapters.contract.test.ts) checks the rest. Built, not registered: nothing
 * that runs reaches it until the maintainer has reviewed Rippling's terms.
 */

const NOW = new Date('2026-12-10T12:00:00Z');
const JOB = 'b175beaa-c416-40c0-a1bb-6008d63a318a';
const list = fixture('rippling-list.json');
const one = fixture('rippling-job.json');
function fixture(name: string) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}
const read = (body: string, job?: string) =>
  parseRippling(
    { ats: 'rippling', slug: 'acme', ...(job ? { job } : {}) },
    body,
    0,
    NOW,
    'rippling:acme',
  );

describe("Rippling's links", () => {
  it.each([
    ['https://ats.rippling.com/acme/jobs', { ats: 'rippling', slug: 'acme' }],
    ['https://ats.rippling.com/acme/jobs/', { ats: 'rippling', slug: 'acme' }],
    ['https://ats.rippling.com/en-GB/acme/jobs', { ats: 'rippling', slug: 'acme' }],
    ['https://ats.rippling.com/acme/jobs/' + JOB, { ats: 'rippling', slug: 'acme', job: JOB }],
    [
      `https://ats.rippling.com/acme/jobs/${JOB.toUpperCase()}/apply?step=1`,
      { ats: 'rippling', slug: 'acme', job: JOB },
    ],
    [
      'https://api.rippling.com/platform/api/ats/v1/board/acme/jobs',
      { ats: 'rippling', slug: 'acme' },
    ],
    [
      `https://api.rippling.com/platform/api/ats/v1/board/acme/jobs/${JOB}`,
      { ats: 'rippling', slug: 'acme', job: JOB },
    ],
    // A two-letter board is a board, not a locale.
    ['https://ats.rippling.com/ab/jobs', { ats: 'rippling', slug: 'ab' }],
    // A link whose job part is not an ID names the board.
    ['https://ats.rippling.com/acme/jobs/not-an-id', { ats: 'rippling', slug: 'acme' }],
  ])('%s', (url, expected) => {
    expect(ripplingBoardFromUrl(new URL(url))).toEqual(expected);
    expect(rippling.boardFromUrl(new URL(url))).toEqual(expected);
  });

  it.each([
    'https://ats.rippling.com/',
    'https://ats.rippling.com/acme',
    'https://ats.rippling.com/internal/acme/jobs',
    'https://api.rippling.com/platform/api/ats/v2/board/acme/jobs',
    'https://app.rippling.com/acme/jobs',
    'https://ats.rippling.com.evil.example/acme/jobs',
  ])('names no board: %s', (url) => {
    expect(ripplingBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it("is not the per-person crawl's: its links and embeds stay pages there", () => {
    expect(boardFromUrl(new URL('https://ats.rippling.com/acme/jobs'))).toBeUndefined();
    expect(boardFromHtml('<a href="https://ats.rippling.com/acme/jobs">Jobs</a>')).toBeUndefined();
  });

  it('is reached by nothing that runs: not registered, so a link to it names no target', () => {
    expect(linkTarget(new URL(`https://ats.rippling.com/acme/jobs/${JOB}`))).toBeUndefined();
  });

  it("gives the catalog's key, and the ID a visit gives the job", async () => {
    const ref = ripplingBoardFromUrl(new URL(`https://ats.rippling.com/Acme/jobs/${JOB}`));
    if (ref === undefined) throw new Error('No board');
    const key = rippling.boardKey(ref);
    expect(key).toBe('rippling:acme');
    const fetch: AdapterFetch = async (url) => ({ url, text: list });
    const listed = await rippling.listJobs(
      { ats: 'rippling', slug: 'acme' },
      {},
      { fetch, now: NOW },
    );
    if ('unchanged' in listed) throw new Error('A first read is never unchanged');
    expect(catalogJobId(key, ref)).toBe(listed.jobs.find((j) => j.externalId === JOB)?.jobId);
  });
});

describe("Rippling's jobs", () => {
  it('reads the list: one job per ID with every place, in the order listed', () => {
    const { jobs, skipped } = read(list);
    expect(skipped).toBe(0);
    expect(jobs.map((j) => [j.title, j.locations.map((l) => l.text)])).toEqual([
      ['Account Executive, Partner Channel (East Coast)', ['New York, NY', 'Washington, DC', 'VA']],
      ['Analytics Engineer, Payments Data', ['San Francisco, CA', 'New York, NY']],
      ['Support Specialist', ['Remote (United States)']],
    ]);
    expect(jobs[1]).toMatchObject({
      ats: 'rippling',
      externalId: JOB,
      dedupeKey: `ats:rippling:acme:${JOB}`,
      jobUrl: `https://ats.rippling.com/acme/jobs/${JOB}`,
      method: 'ats_feed',
    });
    // Places that say so make the workplace; mixed or silent ones make none.
    expect(jobs[2]?.workplace).toBe('remote');
    expect(jobs[1]?.workplace).toBeUndefined();
    // The list has no description, date, pay or type.
    for (const job of jobs) {
      expect(job.description).toBeUndefined();
      expect(job.postedAt).toBeUndefined();
      expect(job.salary).toBeUndefined();
      expect(job.employmentType).toBeUndefined();
    }
  });

  it('reads one job: description, places, type, pay, company and creation time', () => {
    const { jobs } = read(one, JOB);
    expect(jobs).toHaveLength(1);
    const [job] = jobs;
    expect(job).toMatchObject({
      externalId: JOB,
      companyName: 'Acme',
      title: 'Analytics Engineer, Payments Data',
      locations: [{ text: 'San Francisco, CA' }, { text: 'New York, NY' }],
      employmentType: 'full_time',
      salary: { min: 130000, max: 160000, currency: 'USD', period: 'year' },
      jobUrl: `https://ats.rippling.com/acme/jobs/${JOB}`,
      postedAt: '2026-12-09T18:24:55.955Z',
    });
    // The company's part, then the role's, as text.
    expect(job?.description).toMatch(/About Acme[\s\S]*About the role[\s\S]*SQL and dbt/);
    expect(job?.description).not.toContain('<');
    // The same job ID as the list's row.
    expect(job?.jobId).toBe(read(list).jobs[1]?.jobId);
  });

  it('leaves out pay it cannot read, and reads a remote job as remote', () => {
    const data = JSON.parse(one);
    const job = (over: object) => read(JSON.stringify({ ...data, ...over }), JOB).jobs[0];
    expect(job({ payRangeDetails: [] })?.salary).toBeUndefined();
    expect(job({ payRangeDetails: [{ rangeStart: 50, rangeEnd: 60 }] })?.salary).toBeUndefined();
    expect(
      job({ payRangeDetails: [{ currency: 'USD', frequency: 'HOUR', rangeStart: 40 }] })?.salary,
    ).toEqual({ min: 40, currency: 'USD', period: 'hour' });
    expect(job({ workLocations: ['Remote (United States)'] })?.workplace).toBe('remote');
    expect(job({ employmentType: { id: 'Contractor', label: 'CONTRACTOR' } })?.employmentType).toBe(
      'contract',
    );
  });

  it('skips a row without a title or a link, and keeps a row without an ID as its own job', () => {
    const rows = JSON.parse(list);
    const page = read(
      JSON.stringify([
        { ...rows[0], name: '' },
        { ...rows[3], url: null },
        { ...rows[5], uuid: undefined },
      ]),
    );
    expect(page.skipped).toBe(2);
    expect(page.jobs).toHaveLength(1);
    // Without an ID the link is the key (0008).
    expect(page.jobs[0]?.dedupeKey).toBe(`url:${rows[5].url}`);
  });

  it('fails as a whole on another shape', () => {
    expect(() => read('{"jobs":[]}')).toThrow(FeedFormatError);
    expect(() => read('[]', JOB)).toThrow(FeedFormatError);
    expect(() => read('{"detail":"Not found."}', JOB)).toThrow(FeedFormatError);
  });
});
