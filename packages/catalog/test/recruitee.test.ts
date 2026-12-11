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
  NeverReadError,
} from '../src/index.js';
import {
  parseRecruitee,
  RECRUITEE_HOST,
  recruitee,
  recruiteeBoardFromUrl,
  recruiteeRequest,
} from '../src/recruitee.js';

/**
 * #392: Recruitee's links, and what a careers site's offers list becomes. The fixture follows the
 * shape Recruitee documents (docs.recruitee.com/reference/offers, read 2026-12-11), with three
 * offers written for it under the name `acme`; no real answer was read. The contract suite
 * (adapters.contract.test.ts) checks the rest. Built, not registered: nothing that runs reaches
 * it.
 */

const NOW = new Date('2026-12-11T12:00:00Z');
const list = readFileSync(new URL('./fixtures/recruitee-offers.json', import.meta.url), 'utf8');
const read = (body: string, job?: string) =>
  parseRecruitee(
    { ats: 'recruitee', slug: 'acme', ...(job ? { job } : {}) },
    body,
    0,
    NOW,
    'recruitee:acme',
  );
const one = (fields: Record<string, unknown>) =>
  read(
    JSON.stringify({
      offers: [{ title: 'A job', careers_url: 'https://acme.recruitee.com/o/a-job', ...fields }],
    }),
  ).jobs[0];

describe("Recruitee's links", () => {
  it.each([
    ['https://acme.recruitee.com/', { ats: 'recruitee', slug: 'acme' }],
    ['https://ACME.recruitee.com', { ats: 'recruitee', slug: 'acme' }],
    ['https://acme.recruitee.com/api/offers/', { ats: 'recruitee', slug: 'acme' }],
    [
      'https://acme.recruitee.com/o/backend-engineer',
      { ats: 'recruitee', slug: 'acme', job: 'backend-engineer' },
    ],
    [
      'https://acme.recruitee.com/o/Backend-Engineer/c/new',
      { ats: 'recruitee', slug: 'acme', job: 'backend-engineer' },
    ],
    [
      'https://acme.recruitee.com/l/de/o/backend-engineer?lang=de',
      { ats: 'recruitee', slug: 'acme', job: 'backend-engineer' },
    ],
    ['https://acme.recruitee.com/o/', { ats: 'recruitee', slug: 'acme' }],
    ['https://acme.recruitee.com/o/-bad-', { ats: 'recruitee', slug: 'acme' }],
  ])('%s', (url, expected) => {
    expect(recruiteeBoardFromUrl(new URL(url))).toEqual(expected);
    expect(recruitee.boardFromUrl(new URL(url))).toEqual(expected);
  });

  it.each([
    'https://recruitee.com/',
    'https://www.recruitee.com/o/x',
    'https://app.recruitee.com/',
    'https://docs.recruitee.com/reference/offers',
    'https://a.b.recruitee.com/',
    'https://acme.recruitee.com.example.com/',
    'https://careers.acme.example/o/backend-engineer',
  ])('names no board: %s', (url) => {
    expect(recruiteeBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it('calls only the careers site on its own host, over HTTPS', async () => {
    expect(recruitee.host({ ats: 'recruitee', slug: 'acme' })).toBe('acme.recruitee.com');
    expect(recruiteeRequest({ ats: 'recruitee', slug: 'acme' }).url).toBe(
      'https://acme.recruitee.com/api/offers/',
    );
    expect(RECRUITEE_HOST.test('acme.recruitee.com')).toBe(true);
    for (const host of ['www.recruitee.com', 'recruitee.com', 'acme.recruitee.com.evil']) {
      expect(RECRUITEE_HOST.test(host)).toBe(false);
    }
    for (const slug of ['evil.example/x?', 'a.b', 'www', 'api', '']) {
      expect(() => recruiteeRequest({ ats: 'recruitee', slug })).toThrow(TypeError);
    }
    const fetch: AdapterFetch = async () => {
      throw new Error('no request may be made');
    };
    const checked = hostChecked(recruitee, fetch);
    await expect(checked('https://recruitee.com/careers_not_hosted')).rejects.toThrow(
      /may not call/,
    );
    await expect(checked('http://acme.recruitee.com/api/offers/')).rejects.toThrow(/may not call/);
  });

  it('is reached by nothing that runs: not the registry, not a person’s crawl', () => {
    const link = new URL('https://acme.recruitee.com/o/backend-engineer');
    expect(adapterForUrl(link)).toBeUndefined();
    expect(linkTarget(link)).toBeUndefined();
    expect(boardFromUrl(link)).toBeUndefined();
    expect(boardFromHtml(`<a href="${link}">Jobs</a>`)).toBeUndefined();
  });
});

describe("Recruitee's offers", () => {
  it('reads every offer: title, places, workplace, type, pay, description, link and time', () => {
    const { jobs, skipped } = read(list);
    expect(skipped).toBe(0);
    const [backend, designer, support] = jobs;
    expect(backend).toEqual({
      dedupeKey: 'ats:recruitee:acme:backend-engineer',
      jobId: expect.stringMatching(/^[0-9a-f]{32}$/),
      companyKey: 'recruitee:acme',
      companyName: 'Acme',
      ats: 'recruitee',
      externalId: 'backend-engineer',
      title: 'Backend Engineer',
      locations: [
        {
          text: 'Amsterdam, North Holland, Netherlands',
          city: 'Amsterdam',
          region: 'North Holland',
          country: 'NL',
        },
      ],
      workplace: 'hybrid',
      employmentType: 'full_time',
      salary: { min: 4500, max: 6000, currency: 'EUR', period: 'month' },
      description: expect.stringContaining('Build the services our customers rely on.'),
      jobUrl: 'https://acme.recruitee.com/o/backend-engineer',
      postedAt: '2026-12-01T09:30:00.000Z',
      method: 'ats_feed',
    });
    // The requirements follow the description.
    expect(backend?.description).toContain('Three years with TypeScript.');
    expect(backend?.description).not.toContain('<');
    expect(designer).toMatchObject({
      externalId: 'product-designer',
      locations: [{ text: 'Germany', country: 'DE' }],
      workplace: 'remote',
      employmentType: 'part_time',
      postedAt: '2026-12-04T08:15:00.000Z',
    });
    // Empty pay fields: no pay.
    expect(designer?.salary).toBeUndefined();
    // No flag set: not stated (never on site). A fixed term: temporary. A period of none of
    // ours (`fortnight`): no pay, never a year's.
    expect(support?.workplace).toBeUndefined();
    expect(support?.employmentType).toBe('temporary');
    expect(support?.salary).toBeUndefined();
    expect(support?.locations.map((l) => l.text)).toEqual([
      'Dublin, Leinster, Ireland',
      'Berlin, Germany',
    ]);
  });

  it('keeps no person, no address, no reply address and nothing the job has no field for', () => {
    const stored = JSON.stringify(read(list).jobs);
    for (const dropped of [
      'Jane Example',
      'job.ab1c2@acme.recruitee.com',
      '12 Example Street',
      'Acme HQ',
      '1000 AA',
      '1 Example Quay',
      'Why Acme?',
      'Example tag',
      'Remote-friendly team',
      '/c/new',
    ]) {
      expect(stored).not.toContain(dropped);
    }
  });

  it('reads the workplace only from exactly one flag', () => {
    expect(one({ remote: true })?.workplace).toBe('remote');
    expect(one({ on_site: true })?.workplace).toBe('onsite');
    expect(one({ hybrid: true, remote: false })?.workplace).toBe('hybrid');
    // Several flags, none, or flags that are not booleans: not stated.
    for (const flags of [
      { remote: true, on_site: true, hybrid: true },
      { remote: true, hybrid: true },
      {},
      { remote: 'true', on_site: 1 },
    ]) {
      expect(one(flags)?.workplace).toBeUndefined();
    }
  });

  it('reads the employment type codes it knows, and nothing from any other', () => {
    const cases: [unknown, string | undefined][] = [
      ['fulltime', 'full_time'],
      ['fulltime_permanent', 'full_time'],
      ['parttime_permanent', 'part_time'],
      ['parttime_fixed_term', 'temporary'],
      ['freelance', 'contract'],
      ['internship', 'internship'],
      ['traineeship', 'internship'],
      ['temporary', 'temporary'],
      ['volunteer', undefined],
      ['other', undefined],
      ['', undefined],
      [7, undefined],
    ];
    for (const [code, expected] of cases) {
      expect(one({ employment_type_code: code })?.employmentType).toBe(expected);
    }
  });

  it('keeps pay only with a period of ours and a currency', () => {
    const pay = (salary: unknown) => one({ salary })?.salary;
    expect(pay({ min: '30', max: '40', period: 'hour', currency: 'usd' })).toEqual({
      min: 30,
      max: 40,
      currency: 'USD',
      period: 'hour',
    });
    expect(pay({ min: '50000', max: '60000', period: 'Year', currency: 'GBP' })?.period).toBe(
      'year',
    );
    for (const salary of [
      { min: '50000', max: '60000', currency: 'GBP' },
      { min: '50000', max: '60000', period: 'quarter', currency: 'GBP' },
      { min: '50000', max: '60000', period: 'year' },
      { min: '', max: '', period: 'year', currency: 'GBP' },
      'GBP 50,000',
      null,
    ]) {
      expect(pay(salary)).toBeUndefined();
    }
  });

  it('keeps a place with only a country, none without city or country, and a code only when ISO-like', () => {
    expect(one({ locations: [{ country: 'India', country_code: 'IN' }] })?.locations).toEqual([
      { text: 'India', country: 'IN' },
    ]);
    // The street and the employer's label are never a place.
    expect(
      one({ locations: [{ name: 'HQ', street: '1 Example Road', state: 'Leinster' }] })?.locations,
    ).toEqual([]);
    // "City, CC" is never read out of text; a code that is not two letters is dropped, and the
    // country's name stays words for the country packs.
    expect(
      one({ locations: [{ city: 'Springfield', country: 'USA', country_code: 'USA' }] })?.locations,
    ).toEqual([{ text: 'Springfield, USA', city: 'Springfield' }]);
    expect(
      one({ locations: [{ city: 'Springfield', country: 'Atlantis', country_code: 'XYZ' }] })
        ?.locations,
    ).toEqual([{ text: 'Springfield, Atlantis', city: 'Springfield' }]);
    expect(one({ locations: 'Amsterdam' })?.locations).toEqual([]);
  });

  it('reads the publication time only in the documented form', () => {
    expect(one({ published_at: '2026-12-01 09:30:00 UTC' })?.postedAt).toBe(
      '2026-12-01T09:30:00.000Z',
    );
    for (const published_at of ['2026-12-01', 'yesterday', '2027-12-01 09:30:00 UTC', 5]) {
      expect(one({ published_at })?.postedAt).toBeUndefined();
    }
  });

  it('reads one offer a link names, and the same offer as the list gives it', () => {
    const { jobs } = read(list, 'product-designer');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toEqual(read(list).jobs[1]);
    expect(read(list, 'gone-offer').jobs).toEqual([]);
  });

  it('keeps only a link on the board’s own host, over HTTPS, that names an offer', () => {
    const page = read(
      JSON.stringify({
        offers: [
          { title: 'Own', careers_url: 'https://acme.recruitee.com/o/own' },
          { title: 'Elsewhere', careers_url: 'https://careers.acme.example/o/elsewhere' },
          { title: 'Another board', careers_url: 'https://globex.recruitee.com/o/theirs' },
          { title: 'Plain', careers_url: 'http://acme.recruitee.com/o/plain' },
          { title: 'Not an offer', careers_url: 'https://acme.recruitee.com/about' },
          { title: 'No link' },
          'not an offer',
        ],
      }),
    );
    expect(page.jobs.map((j) => j.jobUrl)).toEqual(['https://acme.recruitee.com/o/own']);
    expect(page.skipped).toBe(6);
  });

  it('leaves out an offer whose status is not published', () => {
    const page = read(
      JSON.stringify({
        offers: [
          { title: 'Open', status: 'published', careers_url: 'https://acme.recruitee.com/o/a' },
          { title: 'Closed', status: 'closed', careers_url: 'https://acme.recruitee.com/o/b' },
        ],
      }),
    );
    expect(page.jobs.map((j) => j.title)).toEqual(['Open']);
    expect(page.skipped).toBe(0);
  });

  it('refuses the board, not the adapter, when every offer links to another host', () => {
    const body = JSON.stringify({
      offers: [
        { title: 'A', careers_url: 'https://careers.acme.example/o/a' },
        { title: 'B', careers_url: 'https://careers.acme.example/o/b' },
      ],
    });
    expect(() => read(body)).toThrow(NeverReadError);
    expect(() => read(body)).not.toThrow(FeedFormatError);
  });

  it('refuses an answer over 10 MiB before parsing it, counted in bytes', () => {
    // 4 Mi characters of three bytes each: 12 MiB.
    const body = `{"offers":[{"title":"A","description":"${'€'.repeat(4 * 1024 * 1024)}"}]}`;
    expect(() => read(body)).toThrow(/over 10 MiB/);
  });

  it('fails as a whole on another shape', () => {
    for (const body of ['{"jobs":[]}', '[]', 'not json', '<html></html>', 'null']) {
      expect(() => read(body)).toThrow(FeedFormatError);
    }
    const many = JSON.stringify({ offers: Array.from({ length: 10_001 }, () => ({})) });
    expect(() => read(many)).toThrow(/Too many offers/);
  });
});

describe('a board answered from another host', () => {
  const ref = { ats: 'recruitee', slug: 'acme' } as const;
  const answered = (url: string, text = '{"offers":[]}'): AdapterFetch => {
    return async () => ({ url, text });
  };

  it.each([
    // A company on its own domain: its Recruitee subdomain redirects there.
    'https://careers.acme.example/api/offers/',
    // A board Recruitee no longer hosts.
    'https://recruitee.com/careers_not_hosted',
    'https://globex.recruitee.com/api/offers/',
  ])('refuses the board (never_read), not the adapter: %s', async (url) => {
    const result = recruitee.listJobs(ref, {}, { fetch: answered(url), now: NOW });
    await expect(result).rejects.toThrow(NeverReadError);
    await expect(
      recruitee.listJobs(ref, {}, { fetch: answered(url), now: NOW }),
    ).rejects.not.toThrow(FeedFormatError);
  });

  it('reads an answer from the board’s own host, whatever its body says', async () => {
    const result = await recruitee.listJobs(
      ref,
      {},
      { fetch: answered('https://ACME.recruitee.com/api/offers/'), now: NOW },
    );
    expect(result).toMatchObject({ jobs: [], complete: true });
  });

  it('gives a validator from the jobs, so an unchanged board answers "unchanged"', async () => {
    const url = 'https://acme.recruitee.com/api/offers/';
    const fetch = (text: string): AdapterFetch => answered(url, text);
    const first = await recruitee.listJobs(ref, {}, { fetch: fetch(list), now: NOW });
    if ('unchanged' in first) throw new Error('A first read is never unchanged');
    const validator = first.validator as string;
    // Only a field nothing keeps has moved (the offer's `updated_at`): unchanged.
    const touched = list.replace('2026-12-02 10:00:00 UTC', '2026-12-09 10:00:00 UTC');
    expect(touched).not.toBe(list);
    expect(
      await recruitee.listJobs(ref, { validator }, { fetch: fetch(touched), now: NOW }),
    ).toEqual({ unchanged: true });
    const edited = list.replace('Clear writing.', 'Clear writing, and patience.');
    expect(
      await recruitee.listJobs(ref, { validator }, { fetch: fetch(edited), now: NOW }),
    ).not.toEqual({ unchanged: true });
  });
});
