import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type AdapterFetch,
  adapterForUrl,
  boardFromHtml,
  boardFromUrl,
  FeedFormatError,
  hostChecked,
  linkTarget,
} from '../src/index.js';
import { KEKA_HOST, keka, kekaBoardFromUrl, kekaRequest, parseKeka } from '../src/keka.js';

/**
 * #397: Keka's links, and what a career page's JSON list becomes. The fixture keeps the shape of
 * a real answer (2026-12-10), with three jobs written for it under the name `acme`; the contract
 * suite (adapters.contract.test.ts) checks the rest. Built, not registered: nothing that runs
 * reaches it while it waits on a permission request (the maintainer's decision, 2026-12-11).
 */

const NOW = new Date('2026-12-10T12:00:00Z');
const list = readFileSync(new URL('./fixtures/keka-jobs.json', import.meta.url), 'utf8');
const read = (body: string, job?: string) =>
  parseKeka({ ats: 'keka', slug: 'acme', ...(job ? { job } : {}) }, body, 0, NOW, 'keka:acme');
const one = (fields: Record<string, unknown>) =>
  read(JSON.stringify([{ id: 1, title: 'A job', ...fields }])).jobs[0];

describe("Keka's links", () => {
  it.each([
    ['https://acme.keka.com/careers', { ats: 'keka', slug: 'acme' }],
    ['https://ACME.keka.com/careers/', { ats: 'keka', slug: 'acme' }],
    ['https://acme.keka.com/careers/api/jobs/default/active', { ats: 'keka', slug: 'acme' }],
    [
      'https://acme.keka.com/careers/jobdetails/900101',
      { ats: 'keka', slug: 'acme', job: '900101' },
    ],
    ['https://acme.keka.com/careers/jobdetails/abc', { ats: 'keka', slug: 'acme' }],
  ])('%s', (url, expected) => {
    expect(kekaBoardFromUrl(new URL(url))).toEqual(expected);
    expect(keka.boardFromUrl(new URL(url))).toEqual(expected);
  });

  it.each([
    // The rest of a company's subdomain is its staff's sign-in, not a career page.
    'https://acme.keka.com/',
    'https://acme.keka.com/#/home/dashboard',
    'https://www.keka.com/careers',
    'https://help.keka.com/careers',
    'https://keka.com/careers',
    'https://a.b.keka.com/careers',
    'https://acme.keka.com.example.com/careers',
  ])('names no board: %s', (url) => {
    expect(kekaBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it('calls only the career page on its own host, over HTTPS', async () => {
    expect(keka.host({ ats: 'keka', slug: 'acme' })).toBe('acme.keka.com');
    expect(kekaRequest({ ats: 'keka', slug: 'acme' }).url).toBe(
      'https://acme.keka.com/careers/api/jobs/default/active',
    );
    expect(KEKA_HOST.test('acme.keka.com')).toBe(true);
    for (const host of ['www.keka.com', 'keka.com', 'acme.keka.com.evil', 'a.b.keka.com']) {
      expect(KEKA_HOST.test(host)).toBe(false);
    }
    for (const slug of ['evil.example/x?', 'a.b', 'www', '']) {
      expect(() => kekaRequest({ ats: 'keka', slug })).toThrow(TypeError);
    }
    const fetch: AdapterFetch = async () => {
      throw new Error('no request may be made');
    };
    const checked = hostChecked(keka, fetch);
    await expect(checked('https://www.keka.com/careers')).rejects.toThrow(/may not call/);
    await expect(checked('http://acme.keka.com/careers/')).rejects.toThrow(/may not call/);
  });

  it('is reached by nothing that runs: not the registry, not a person’s crawl', () => {
    const link = new URL('https://acme.keka.com/careers/jobdetails/900101');
    expect(adapterForUrl(link)).toBeUndefined();
    expect(linkTarget(link)).toBeUndefined();
    expect(boardFromUrl(link)).toBeUndefined();
    expect(boardFromHtml(`<a href="${link}">Jobs</a>`)).toBeUndefined();
  });
});

describe("Keka's list", () => {
  it('reads every job: title, places, type, description, link and time', () => {
    const { jobs, skipped } = read(list);
    expect(skipped).toBe(0);
    const [backend, abroad, nowhere] = jobs;
    expect(backend).toMatchObject({
      ats: 'keka',
      externalId: '900101',
      dedupeKey: 'ats:keka:acme:900101',
      title: 'Backend Engineer',
      locations: [
        { text: 'Bengaluru, India', city: 'Bengaluru', region: 'KA', country: 'IN' },
        { text: 'Hyderabad, India', city: 'Hyderabad', region: 'TG', country: 'IN' },
      ],
      employmentType: 'full_time',
      // Built from the ID: the list gives no link.
      jobUrl: 'https://acme.keka.com/careers/jobdetails/900101',
      postedAt: '2026-12-03T05:14:19.903Z',
      method: 'ats_feed',
    });
    expect(backend?.description).toContain('Build the services our customers rely on.');
    expect(backend?.description).not.toContain('<');
    // `RP` is not ISO 3166 (it is the Philippines): the country is read from its name, and a name
    // we do not know is kept as words only.
    expect(abroad?.locations).toEqual([
      { text: 'Manila, Philippines', city: 'Manila', region: 'MM' },
    ]);
    expect(nowhere?.locations).toEqual([]);
    for (const job of jobs) {
      // No workplace in the list; no pay (its period is a number Keka does not document).
      expect(job.workplace).toBeUndefined();
      expect(job.salary).toBeUndefined();
    }
  });

  it('keeps no person, no address and nothing the job has no field for', () => {
    const stored = JSON.stringify(read(list).jobs);
    for (const dropped of [
      'Jane Example',
      'jane.example@acme.example',
      '12 Example Road',
      'ACME/101',
      'Engineering',
      '12,00,000',
      'TypeScript',
    ]) {
      expect(stored).not.toContain(dropped);
    }
  });

  it('keeps no pay, whatever the range, while its period is undocumented', () => {
    expect(
      one({ salaryRange: { minimum: 500000, maximum: 550000, currency: 'INR', salaryPeriod: 0 } })
        ?.salary,
    ).toBeUndefined();
  });

  it('reads only the employment type seen on a job page', () => {
    expect(one({ jobType: 2 })?.employmentType).toBe('full_time');
    for (const jobType of [0, 1, 3, '2', 'Full-Time', null]) {
      expect(one({ jobType })?.employmentType).toBeUndefined();
    }
  });

  it('keeps a place with only a country, and none with neither city nor country', () => {
    expect(one({ jobLocations: [{ countryName: 'India' }] })?.locations).toEqual([
      { text: 'India', country: 'IN' },
    ]);
    expect(
      one({ jobLocations: [{ name: 'Remote', city: '', state: 'KA', countryName: ' ' }] })
        ?.locations,
    ).toEqual([]);
    expect(one({ jobLocations: 'Bengaluru' })?.locations).toEqual([]);
  });

  it('reads one job a link names, and the same job as the list gives it', () => {
    const { jobs } = read(list, '900102');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toEqual(read(list).jobs[1]);
  });

  it('skips a job without a whole-number ID or a title, and counts an entry that is no job', () => {
    const page = read(
      JSON.stringify([
        { id: '7', title: 'A text ID' },
        { id: 1.5, title: 'Not whole' },
        { id: 8 },
        { id: 9, title: 'Kept' },
        'not a job',
        null,
      ]),
    );
    expect(page.jobs.map((j) => j.externalId)).toEqual(['9']);
    // #397 review: an entry that is not an object is counted too.
    expect(page.skipped).toBe(5);
  });

  it('refuses an answer over 10 MiB before parsing it, counted in bytes', () => {
    // 4 Mi characters of three bytes each: 12 MiB.
    const body = `[{"id":1,"title":"A","description":"${'€'.repeat(4 * 1024 * 1024)}"}]`;
    expect(() => read(body)).toThrow(/over 10 MiB/);
  });

  it('fails as a whole on another shape', async () => {
    for (const body of ['{"jobs":[]}', 'not json', '<html></html>', 'null']) {
      expect(() => read(body)).toThrow(FeedFormatError);
    }
    const fetch: AdapterFetch = async (url) => ({ url, text: '<html></html>' });
    await expect(
      keka.listJobs({ ats: 'keka', slug: 'acme' }, {}, { fetch, now: NOW }),
    ).rejects.toThrow(FeedFormatError);
  });
});
