import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FetchError, type FetchedPage } from '../src/fetch/fetcher.js';
import { type Board, boardFromUrl, boardKey, feedRequest } from '../src/jobs/boards.js';
import {
  CRAWL_LIMITS,
  crawlSearch,
  type FetchFn,
  readJobs,
  searches,
} from '../src/jobs/crawl-jobs.js';
import { postingBoard } from '../src/jobs/descriptions.js';
import { amazonPostedAt, FeedFormatError, parseFeed } from '../src/jobs/feeds.js';
import { boardUrl } from '../src/lists/pick-companies.js';
import type { FilterProfile, FilterRole } from '../src/relevance/code-filter.js';

/** #64: amazon.jobs, read through its public search. */

const NOW = new Date('2026-11-30T12:00:00Z');
const FIXTURE = readFileSync(
  new URL('./fixtures/jobs/amazon-search.json', import.meta.url),
  'utf8',
);
const SEARCH = 'https://www.amazon.jobs/en/search.json';

function json(url: string, body: string): FetchedPage {
  return {
    url,
    status: 200,
    contentType: 'application/json',
    charset: 'utf-8',
    body: new TextEncoder().encode(body),
    redirects: [],
  };
}

/** A search answer with `count` made-up jobs numbered from `from`. */
function results(from: number, count: number, hits: number): string {
  const jobs = Array.from({ length: count }, (_, i) => ({
    id_icims: String(from + i),
    title: `Software Development Engineer ${from + i}`,
    job_path: `/en/jobs/${from + i}/software-development-engineer`,
    url_next_step: `https://account.amazon.jobs/jobs/${from + i}/apply`,
    company_name: 'Amazon.com Services LLC',
    location: 'US, WA, Seattle',
    locations: [],
    city: 'Seattle',
    state: 'WA',
    posted_date: 'November 27, 2026',
    job_schedule_type: 'full-time',
    description: 'Build things.',
  }));
  return JSON.stringify({ error: null, hits, jobs });
}

const search = (params: Record<string, string>) => `${SEARCH}?${new URLSearchParams(params)}`;

function role(title: string, priority: number, country?: string): FilterRole {
  return {
    roleId: title,
    title,
    altTitles: [],
    seniority: [],
    exclude: [],
    priority,
    ...(country ? { locations: [{ country }] } : {}),
  };
}

describe('Amazon links', () => {
  it.each<[string, Board | undefined]>([
    ['https://www.amazon.jobs/', { ats: 'amazon' }],
    ['https://www.amazon.jobs/en', { ats: 'amazon' }],
    [
      'https://www.amazon.jobs/en/search?base_query=software+engineer&loc_query=Seattle&country=usa',
      { ats: 'amazon', query: 'software engineer', place: 'Seattle', country: 'USA' },
    ],
    [
      'https://amazon.jobs/en-gb/search.json?base_query=%20data%20%20scientist%20',
      { ats: 'amazon', query: 'data scientist' },
    ],
    [
      'https://www.amazon.jobs/en/jobs/10615996/software-development-engineer',
      { ats: 'amazon', job: '10615996' },
    ],
    ['https://www.amazon.jobs/jobs/10615996', { ats: 'amazon', job: '10615996' }],
    // Not a country code, not a posting, not a search: read as pages, or not at all.
    ['https://www.amazon.jobs/en/search?country=United+States', { ats: 'amazon' }],
    // The site's own filter links.
    [
      'https://www.amazon.jobs/en/search?country%5B%5D=IND&country=&base_query=sde',
      { ats: 'amazon', query: 'sde', country: 'IND' },
    ],
    [
      'https://www.amazon.jobs/en/search?normalized_country_code%5B%5D=gbr',
      { ats: 'amazon', country: 'GBR' },
    ],
    ['https://www.amazon.jobs/en/jobs/abc', undefined],
    ['https://www.amazon.jobs/en/teams/aws', undefined],
    ['https://www.amazon.jobs/en/internal/jobs', undefined],
    ['https://jobs.amazon.example/en/jobs/1', undefined],
  ])('%s', (link, board) => {
    expect(boardFromUrl(new URL(link))).toEqual(board);
  });

  it('a search keeps at most 100 characters of its words', () => {
    const board = boardFromUrl(new URL(`${SEARCH}?base_query=${'a'.repeat(300)}`));
    expect(board).toEqual({ ats: 'amazon', query: 'a'.repeat(100) });
  });

  it('every search of the site is one company', () => {
    expect(boardKey({ ats: 'amazon' })).toBe('amazon:amazon.jobs');
    expect(boardKey({ ats: 'amazon', query: 'x', country: 'GBR', job: '1' })).toBe(
      'amazon:amazon.jobs',
    );
  });

  it("a list's company crawl searches the whole site (for the user's roles)", () => {
    const link = boardUrl({ ats: 'amazon' });
    expect(boardFromUrl(new URL(link))).toEqual({ ats: 'amazon' });
  });

  it('descriptions come with the list: no posting endpoint is used', () => {
    expect(postingBoard({ ats: 'amazon' }, { externalId: '1' } as never)).toBeUndefined();
  });
});

describe('Amazon requests', () => {
  it('a search: its words, the country (US by default), newest first, 100 per page', () => {
    expect(feedRequest({ ats: 'amazon', query: 'software engineer' }, 200)).toEqual({
      url: search({
        base_query: 'software engineer',
        country: 'USA',
        sort: 'recent',
        result_limit: '100',
        offset: '200',
      }),
    });
    expect(feedRequest({ ats: 'amazon', country: 'GBR' })).toEqual({
      url: search({ country: 'GBR', sort: 'recent', result_limit: '100', offset: '0' }),
    });
  });

  it("a link's place is searched too", () => {
    expect(feedRequest({ ats: 'amazon', query: 'sde', place: 'Seattle, WA' })).toEqual({
      url: search({
        base_query: 'sde',
        loc_query: 'Seattle, WA',
        country: 'USA',
        sort: 'recent',
        result_limit: '100',
        offset: '0',
      }),
    });
  });

  it('one posting: found by its number', () => {
    expect(feedRequest({ ats: 'amazon', job: '10507104' })).toEqual({
      url: search({ base_query: '10507104', result_limit: '10' }),
    });
  });
});

describe('Amazon results', () => {
  it('reads each job: places, remote, links, date, and the qualifications under headings', () => {
    const page = parseFeed({ ats: 'amazon' }, FIXTURE, 0, NOW);
    expect(page.skipped).toBe(0);
    expect(page.total).toBe(559);
    // Three jobs of 559: paging follows the search's count, even on a short page.
    expect(page.nextOffset).toBe(3);
    const [onsite, two, virtual] = page.jobs;
    expect(onsite).toMatchObject({
      ats: 'amazon',
      externalId: '10507104',
      // The row says "Amazon.com Services LLC": one company to the user.
      companyName: 'Amazon',
      title: 'Flight Monitor, Amazon - Prime Air',
      locations: [{ text: 'Katy, Texas, USA', city: 'Katy', region: 'TX', country: 'US' }],
      employmentType: 'full_time',
      jobUrl: 'https://www.amazon.jobs/en/jobs/10507104/flight-monitor-amazon-prime-air',
      applyUrl: 'https://account.amazon.jobs/jobs/10507104/apply',
      postedAt: '2026-08-19T00:00:00.000Z',
    });
    expect(onsite).not.toHaveProperty('workplace');
    expect(onsite?.description).toMatch(/Basic qualifications\n/);
    expect(onsite?.description).toMatch(/Preferred qualifications\n/);
    expect(two?.locations).toHaveLength(2);
    expect(virtual).toMatchObject({
      workplace: 'remote',
      locations: [{ country: 'US' }],
      // "October  9, 2026": two spaces before a one-digit day.
      postedAt: '2026-10-09T00:00:00.000Z',
    });
    expect(virtual?.locations[0]).not.toHaveProperty('city');
  });

  it('a full page goes on to the next, until the search has no more', () => {
    const full = parseFeed({ ats: 'amazon', query: 'sde' }, results(1, 100, 250), 0, NOW);
    expect(full.nextOffset).toBe(100);
    const last = parseFeed({ ats: 'amazon', query: 'sde' }, results(201, 100, 300), 200, NOW);
    expect(last.nextOffset).toBeUndefined();
  });

  it('one posting: only the job with that number, even when the search finds others', () => {
    const page = parseFeed({ ats: 'amazon', job: '10601360' }, FIXTURE, 0, NOW);
    expect(page.jobs.map((j) => j.externalId)).toEqual(['10601360']);
    expect(page.nextOffset).toBeUndefined();
  });

  it('an office job that also lists "Virtual" is not remote; a bad place is skipped', () => {
    const body = JSON.stringify({
      error: null,
      hits: 1,
      jobs: [
        {
          id_icims: '1',
          title: 'Engineer',
          job_path: '/en/jobs/1/engineer',
          location: 'US, WA, Seattle',
          locations: [
            '{"type":"ONSITE","city":"Seattle","region":"WA","countryIso2a":"US"}',
            '{"type":"VIRTUAL","city":"Virtual","countryIso2a":"US"}',
            '{not json',
          ],
          posted_date: 'Smarch 3, 2026',
          is_intern: true,
        },
      ],
    });
    const [job] = parseFeed({ ats: 'amazon' }, body, 0, NOW).jobs;
    expect(job).not.toHaveProperty('workplace');
    expect(job?.locations).toHaveLength(2);
    expect(job).toMatchObject({ companyName: 'Amazon', employmentType: 'internship' });
    expect(job).not.toHaveProperty('postedAt');
  });

  it("a row whose places don't read keeps its country", () => {
    const body = JSON.stringify({
      error: null,
      hits: 1,
      jobs: [
        {
          id_icims: '2',
          title: 'Engineer',
          job_path: '/en/jobs/2/engineer',
          location: 'IN, KA, Bangalore',
          locations: ['{bad'],
          city: 'Bangalore',
          state: 'KA',
          country_code: 'IND',
        },
      ],
    });
    expect(parseFeed({ ats: 'amazon' }, body, 0, NOW).jobs[0]?.locations).toEqual([
      { text: 'IN, KA, Bangalore', city: 'Bangalore', region: 'KA', country: 'IN' },
    ]);
  });

  it('a changed format, or a failed search, fails the crawl', () => {
    expect(() => parseFeed({ ats: 'amazon' }, '{"results":[]}', 0, NOW)).toThrow(FeedFormatError);
    expect(() => parseFeed({ ats: 'amazon' }, '{"error":"Bad request","jobs":[]}', 0, NOW)).toThrow(
      FeedFormatError,
    );
  });

  it.each([
    ['November 27, 2026', '2026-11-27T00:00:00.000Z'],
    ['december 5, 2026', undefined], // in the future: not a posting date
    ['2026-11-01', undefined],
    ['February 30, 2026', undefined], // no such day
    [42, undefined],
  ])('posted %s', (value, expected) => {
    expect(amazonPostedAt(value, NOW)).toBe(expected);
  });
});

describe("Amazon searches for the user's roles", () => {
  const profile = (
    roles: FilterRole[],
    options: { headline?: string; home?: string } = {},
  ): FilterProfile => ({
    roles,
    skills: [],
    ...(options.headline ? { headline: options.headline } : {}),
    ...(options.home
      ? {
          search: {
            locations: [{ country: options.home }],
            workplace: [],
            employmentTypes: [],
            seniority: [],
            excludeKeywords: [],
          },
        }
      : {}),
  });

  it('the highest-priority roles first (blank ones left out), each in its own country', () => {
    const roles = [role('Data Engineer', 10), role('Software Engineer', 90, 'gb'), role(' ', 50)];
    // The user's country: their search's first place…
    expect(crawlSearch(profile(roles, { home: 'US' }))).toEqual({
      terms: [
        { words: 'Software Engineer', country: 'GBR' },
        { words: 'Data Engineer', country: 'USA' },
      ],
      country: 'USA',
    });
    // …else their top role's.
    expect(crawlSearch(profile(roles))).toEqual({
      terms: [
        { words: 'Software Engineer', country: 'GBR' },
        { words: 'Data Engineer', country: 'GBR' },
      ],
      country: 'GBR',
    });
    // A country Amazon's codes here don't cover: the search's default.
    expect(crawlSearch(profile([role('Nurse', 1, 'FR')]))).toEqual({ terms: [{ words: 'Nurse' }] });
  });

  it('without roles: the job the headline names, as the keyword filter reads it', () => {
    expect(crawlSearch(profile([], { headline: 'Backend developer | Kafka, AWS, Go' }))).toEqual({
      terms: [{ words: 'Backend developer' }],
    });
    expect(crawlSearch(profile([]))).toEqual({ terms: [] });
  });

  it('one search per role (at most three, no repeats), in its country unless the link names one', () => {
    const terms: { words: string; country?: string }[] = [
      'SDE',
      'sde',
      'Data Engineer',
      'PM',
      'Designer',
    ].map((words) => ({ words }));
    terms[2] = { words: 'Data Engineer', country: 'GBR' };
    expect(searches({ ats: 'amazon' }, { terms, country: 'IND' })).toEqual([
      { ats: 'amazon', query: 'SDE', country: 'IND' },
      { ats: 'amazon', query: 'Data Engineer', country: 'GBR' },
      { ats: 'amazon', query: 'PM', country: 'IND' },
    ]);
    expect(searches({ ats: 'amazon', country: 'USA' }, { terms, country: 'IND' })).toEqual([
      { ats: 'amazon', query: 'SDE', country: 'USA' },
      { ats: 'amazon', query: 'Data Engineer', country: 'USA' },
      { ats: 'amazon', query: 'PM', country: 'USA' },
    ]);
  });

  it("a link's place goes with the link's country, else the user's, never a role's", () => {
    const terms = [{ words: 'SDE', country: 'GBR' }];
    expect(searches({ ats: 'amazon', place: 'Seattle, WA' }, { terms, country: 'USA' })).toEqual([
      { ats: 'amazon', place: 'Seattle, WA', query: 'SDE', country: 'USA' },
    ]);
  });

  it("a link's own words are searched as given, in the user's country unless it names one", () => {
    const terms = [{ words: 'SDE' }];
    expect(searches({ ats: 'amazon', query: 'robotics' }, { terms, country: 'IND' })).toEqual([
      { ats: 'amazon', query: 'robotics', country: 'IND' },
    ]);
    const own: Board = { ats: 'amazon', query: 'robotics', country: 'USA' };
    expect(searches(own, { terms, country: 'IND' })).toEqual([own]);
    expect(searches({ ats: 'amazon', job: '1' }, { terms })).toEqual([{ ats: 'amazon', job: '1' }]);
    expect(searches({ ats: 'amazon' }, { terms: [] })).toEqual([{ ats: 'amazon' }]);
    const other: Board = { ats: 'ashby', slug: 'acme' };
    expect(searches(other, { terms })).toEqual([other]);
  });
});

describe('reading Amazon', () => {
  const page = (query: string, offset: number) =>
    search({
      base_query: query,
      country: 'USA',
      sort: 'recent',
      result_limit: '100',
      offset: String(offset),
    });
  const terms = (...words: string[]) => ({ terms: words.map((w) => ({ words: w })) });
  const serving = (pages: Record<string, string>) =>
    vi.fn<FetchFn>(async (url) => {
      const body = pages[url];
      if (body === undefined) throw new FetchError('not_found', false, url);
      return json(url, body);
    });
  const options = (search: ReturnType<typeof terms>) => ({
    now: NOW,
    sleep: async () => {},
    search,
  });

  it('each role gets its share of the crawl; a job found twice is one job; never complete', async () => {
    const fetch = serving({
      [page('SDE', 0)]: results(1, 100, 1000),
      [page('SDE', 100)]: results(101, 100, 1000),
      [page('SDE', 200)]: results(201, 100, 1000),
      // The second role finds 50 of the first's jobs again.
      [page('Data Engineer', 0)]: results(251, 100, 120),
      [page('Data Engineer', 100)]: results(351, 20, 120),
    });
    const reading = await readJobs(
      'https://www.amazon.jobs/en/',
      fetch,
      options(terms('SDE', 'Data Engineer')),
    );
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      page('SDE', 0),
      page('SDE', 100),
      page('SDE', 200),
      page('Data Engineer', 0),
      page('Data Engineer', 100),
    ]);
    // SDE stops at its half (300 read ≥ 250); Data Engineer adds 70 new jobs (351–370 and
    // 301–350; 251–300 were already read).
    expect(reading.jobs).toHaveLength(370);
    expect(reading.extraction).toEqual({
      outcome: 'read',
      method: 'ats_feed',
      board: 'amazon:amazon.jobs',
      skipped: 0,
    });
    // A search never lists the whole site: no job is closed for not being found.
    expect(reading).toMatchObject({ requests: 5, complete: false, board: { ats: 'amazon' } });
  });

  it('a search that finds few leaves its share to the next', async () => {
    const fetch = serving({
      [page('SDE', 0)]: results(1, 20, 20),
      [page('PM', 0)]: results(1001, 100, 400),
      [page('PM', 100)]: results(1101, 100, 400),
      [page('PM', 200)]: results(1201, 100, 400),
      [page('PM', 300)]: results(1301, 100, 400),
    });
    const reading = await readJobs('https://www.amazon.jobs/', fetch, options(terms('SDE', 'PM')));
    // PM may fill all 480 places left, not only its half (250).
    expect(reading.jobs).toHaveLength(420);
    expect(reading.extraction).not.toHaveProperty('partial');
  });

  it("the first search's failure fails the crawl; a later one makes it partial", async () => {
    const first = vi.fn<FetchFn>(async (url) => {
      throw new FetchError('blocked', false, url);
    });
    await expect(
      readJobs('https://www.amazon.jobs/', first, options(terms('SDE', 'PM'))),
    ).rejects.toThrow(FetchError);

    const later = serving({ [page('SDE', 0)]: results(1, 3, 3) });
    const reading = await readJobs('https://www.amazon.jobs/', later, options(terms('SDE', 'PM')));
    expect(reading.jobs).toHaveLength(3);
    expect(reading.extraction).toMatchObject({ partial: { reason: 'page_failed' } });
    expect(reading.complete).toBe(false);
  });

  it("a failed page of one search doesn't skip the other roles", async () => {
    // SDE's second page fails (not served); PM is still searched.
    const fetch = serving({
      [page('SDE', 0)]: results(1, 100, 1000),
      [page('PM', 0)]: results(2001, 3, 3),
    });
    const reading = await readJobs('https://www.amazon.jobs/', fetch, options(terms('SDE', 'PM')));
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      page('SDE', 0),
      page('SDE', 100),
      page('PM', 0),
    ]);
    expect(reading.jobs).toHaveLength(103);
    expect(reading.extraction).toMatchObject({ partial: { reason: 'page_failed' } });
  });

  it("a search that repeats another's jobs stops at its share, leaving the next role room", async () => {
    const pages: Record<string, string> = {
      [page('SDE', 0)]: results(1, 100, 1000),
      [page('SDE', 100)]: results(101, 100, 1000),
      [page('ML', 0)]: results(2001, 3, 3),
    };
    // "Software Engineer" finds SDE's jobs again, on every page.
    for (let offset = 0; offset < 1000; offset += 100) {
      pages[page('Software Engineer', offset)] = results(1 + (offset % 200), 100, 1000);
    }
    const fetch = serving(pages);
    const reading = await readJobs(
      'https://www.amazon.jobs/',
      fetch,
      options(terms('SDE', 'Software Engineer', 'ML')),
    );
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      page('SDE', 0),
      page('SDE', 100),
      page('Software Engineer', 0),
      page('Software Engineer', 100),
      page('ML', 0),
    ]);
    expect(reading.jobs).toHaveLength(203);
    expect(reading.extraction).not.toHaveProperty('partial');
  });

  it('a site that refuses us (403, 429) is asked nothing more in this crawl', async () => {
    const fetch = vi.fn<FetchFn>(async (url) => {
      if (url === page('SDE', 0)) return json(url, results(1, 100, 1000));
      throw new FetchError('blocked', false, url);
    });
    const reading = await readJobs(
      'https://www.amazon.jobs/',
      fetch,
      options(terms('SDE', 'PM', 'ML')),
    );
    // SDE's second page is refused: PM and ML are not searched.
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([page('SDE', 0), page('SDE', 100)]);
    expect(reading.extraction).toMatchObject({ partial: { reason: 'page_failed' } });
  });

  it('one board of another site is not cut at 500 rows read (skipped rows still page on)', async () => {
    const lever = (skip: number) =>
      `https://api.lever.co/v0/postings/acme?mode=json&limit=50&skip=${skip}`;
    const fetch = vi.fn<FetchFn>(async (url) => {
      const skip = Number(new URL(url).searchParams.get('skip'));
      const rows = Array.from({ length: 50 }, (_, i) => ({
        id: `00000000-0000-4000-8000-${String(skip + i).padStart(12, '0')}`,
        // One row without a title: skipped.
        ...(skip + i === 7 ? {} : { text: `Engineer ${skip + i}` }),
        hostedUrl: `https://jobs.lever.co/acme/${skip + i}`,
        categories: {},
      }));
      return json(url, JSON.stringify(skip < 600 ? rows : []));
    });
    const reading = await readJobs('https://jobs.lever.co/acme', fetch, {
      now: NOW,
      sleep: async () => {},
    });
    // 600 open jobs: the crawl reads 500 and is partial, so none of the rest is closed.
    expect(fetch).toHaveBeenCalledWith(lever(500), {});
    expect(reading.complete).toBe(false);
    expect(reading.jobs).toHaveLength(CRAWL_LIMITS.maxJobs);
  });

  it("a posting the search can't find is gone (a failed crawl, nothing closed)", async () => {
    const url = search({ base_query: '999', result_limit: '10' });
    const fetch = vi.fn<FetchFn>(async () => json(url, FIXTURE));
    await expect(
      readJobs('https://www.amazon.jobs/en/jobs/999/gone', fetch, { now: NOW }),
    ).rejects.toMatchObject({ code: 'not_found' });
    // Found, but not readable as a job (no title): the format changed. The crawl fails as
    // unreadable, and nothing is closed.
    const untitled = JSON.stringify({ error: null, hits: 1, jobs: [{ id_icims: '999' }] });
    const found = vi.fn<FetchFn>(async () => json(url, untitled));
    await expect(
      readJobs('https://www.amazon.jobs/en/jobs/999/gone', found, { now: NOW }),
    ).rejects.toMatchObject({ code: 'unreadable_feed' });
  });

  it('a link to one posting reads that posting, and is complete', async () => {
    const url = search({ base_query: '10507104', result_limit: '10' });
    const fetch = vi.fn<FetchFn>(async () => json(url, FIXTURE));
    const reading = await readJobs(
      'https://www.amazon.jobs/en/jobs/10507104/flight-monitor-amazon-prime-air',
      fetch,
      { now: NOW, search: { terms: [{ words: 'SDE' }] } },
    );
    expect(fetch).toHaveBeenCalledWith(url, {});
    expect(reading.jobs.map((j) => j.externalId)).toEqual(['10507104']);
    expect(reading.complete).toBe(true);
  });
});
