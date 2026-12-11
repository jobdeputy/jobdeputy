import { readFileSync } from 'node:fs';
import { CATALOG_OFF, catalogSwitches } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  type AdapterFetch,
  boardFromHtml,
  boardFromUrl,
  boardRefusal,
  catalogJobId,
  FeedFormatError,
  linkTarget,
  parseTeamtailor,
  resolveLink,
  teamtailor,
  teamtailorBoardFromUrl,
  teamtailorRequest,
} from '../src/index.js';

/**
 * #395: Teamtailor's links, and what a career site's RSS feed becomes. The fixture keeps the
 * shape of a real feed (2026-12-10), with three items written for it under the name `acme`; the
 * contract suite (adapters.contract.test.ts) checks the rest.
 */

const NOW = new Date('2026-12-10T12:00:00Z');
const page = readFileSync(new URL('./fixtures/teamtailor-page.xml', import.meta.url), 'utf8');
const read = (body: string, job?: string, offset = 0) =>
  parseTeamtailor(
    { ats: 'teamtailor', slug: 'acme', ...(job ? { job } : {}) },
    body,
    offset,
    NOW,
    'teamtailor:acme',
  );
const rss = (items: string) =>
  `<?xml version="1.0"?><rss version="2.0" xmlns:tt="https://teamtailor.com/locations"><channel><title>Acme</title>${items}</channel></rss>`;

describe("Teamtailor's links", () => {
  it.each([
    ['https://acme.teamtailor.com/', { ats: 'teamtailor', slug: 'acme' }],
    ['https://acme.teamtailor.com/jobs', { ats: 'teamtailor', slug: 'acme' }],
    ['https://ACME.teamtailor.com/jobs.rss?offset=100', { ats: 'teamtailor', slug: 'acme' }],
    ['https://acme.teamtailor.com/departments/engineering', { ats: 'teamtailor', slug: 'acme' }],
    [
      'https://acme.teamtailor.com/jobs/8848061-senior-backend-engineer',
      { ats: 'teamtailor', slug: 'acme', job: '8848061' },
    ],
    [
      'https://acme.teamtailor.com/sv/jobs/8848061-senior-backend-engineer/applications/new',
      { ats: 'teamtailor', slug: 'acme', job: '8848061' },
    ],
    [
      'https://acme.teamtailor.com/jobs/8848061',
      { ats: 'teamtailor', slug: 'acme', job: '8848061' },
    ],
    // A job part that is not an ID names the career site.
    ['https://acme.teamtailor.com/jobs/senior-engineer', { ats: 'teamtailor', slug: 'acme' }],
  ])('%s', (url, expected) => {
    expect(teamtailorBoardFromUrl(new URL(url))).toEqual(expected);
    expect(teamtailor.boardFromUrl(new URL(url))).toEqual(expected);
  });

  it.each([
    // Teamtailor's own sites, and its product.
    'https://www.teamtailor.com/en/',
    'https://app.teamtailor.com/companies/x',
    'https://api.teamtailor.com/v1/jobs',
    'https://support.teamtailor.com/en/articles/1',
    'https://teamtailor.com/jobs',
    // Two labels deep, another domain, and a career site on the company's own domain.
    'https://a.b.teamtailor.com/jobs',
    'https://acme.teamtailor.com.example.com/jobs',
    'https://careers.acme.example/jobs',
  ])('names no board: %s', (url) => {
    expect(teamtailorBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it('calls only a career site on its own host, over HTTPS', () => {
    expect(teamtailor.host({ ats: 'teamtailor', slug: 'acme' })).toBe('acme.teamtailor.com');
    const hosts = (host: string) => teamtailor.hosts.some((pattern) => pattern.test(host));
    expect(hosts('acme.teamtailor.com')).toBe(true);
    for (const other of ['www.teamtailor.com', 'api.teamtailor.com', 'teamtailor.com']) {
      expect(hosts(other)).toBe(false);
    }
    // A board row is data: a slug that is not one label never becomes a request.
    for (const slug of ['evil.example/x?', 'a.b', 'www', '']) {
      expect(() => teamtailorRequest({ ats: 'teamtailor', slug })).toThrow(TypeError);
    }
    expect(teamtailorRequest({ ats: 'teamtailor', slug: 'acme' }, 200).url).toBe(
      'https://acme.teamtailor.com/jobs.rss?offset=200&per_page=100',
    );
  });

  it("is not the per-person crawl's: its links and embeds stay pages there", () => {
    expect(boardFromUrl(new URL('https://acme.teamtailor.com/jobs'))).toBeUndefined();
    expect(boardFromHtml('<a href="https://acme.teamtailor.com/jobs">Jobs</a>')).toBeUndefined();
  });

  it("gives the catalog's key, and the ID a visit gives the job", async () => {
    const target = linkTarget(new URL('https://Acme.teamtailor.com/jobs/8848061-senior'));
    if (target === undefined || target === 'never_read') throw new Error('No target');
    expect(target.boardKey).toBe('teamtailor:acme');
    const fetch: AdapterFetch = async (url) => ({ url, text: page });
    const listed = await teamtailor.listJobs(
      { ats: 'teamtailor', slug: 'acme' },
      {},
      { fetch, now: NOW },
    );
    if ('unchanged' in listed) throw new Error('A first read is never unchanged');
    const job = listed.jobs.find((j) => j.externalId === '8848061');
    expect(target.jobId).toBe(job?.jobId);
    expect(
      catalogJobId('teamtailor:acme', { ats: 'teamtailor', slug: 'acme', job: '8848061' }),
    ).toBe(job?.jobId);
  });
});

describe('a Teamtailor link and the catalog (only an opt-out or a pause refuses it)', () => {
  const target = linkTarget(new URL('https://acme.teamtailor.com/jobs/8848061'));
  if (target === undefined || target === 'never_read') throw new Error('No target');
  const ON = catalogSwitches.parse({
    enabled: true,
    adapters: { teamtailor: { enabled: true } },
    answers: true,
    maxBoards: 10,
  });
  const row = (
    status: 'new' | 'ok' | 'failing' | 'blocked' | 'opted_out' | 'paused' | 'removed',
  ) => ({
    status,
    visit: { state: 'idle' as const },
    lastVisitAt: '2026-01-01T00:00:00.000Z',
    lastCompleteAt: '2026-01-01T00:00:00.000Z',
  });
  const resolve = (board: ReturnType<typeof row> | undefined, switches = ON) =>
    resolveLink({
      target,
      board,
      jobKnown: true,
      switches,
      costMode: 'normal',
      tripped: false,
      now: NOW,
    });

  it('is crawled as before its adapter: never answered from the catalog, never refused for its switch', () => {
    for (const switches of [ON, { ...ON, adapters: {} }, CATALOG_OFF]) {
      for (const status of ['new', 'ok', 'failing', 'blocked', 'removed'] as const) {
        expect(resolve(row(status), switches)).toEqual({ kind: 'crawl' });
        expect(
          boardRefusal({
            target,
            board: row(status),
            switches,
            costMode: 'normal',
            tripped: false,
          }),
        ).toBeUndefined();
      }
      expect(resolve(undefined, switches)).toEqual({ kind: 'crawl' });
    }
  });

  it('is refused for an opt-out or a pause, whatever the switches', () => {
    for (const switches of [ON, CATALOG_OFF]) {
      for (const status of ['opted_out', 'paused'] as const) {
        expect(resolve(row(status), switches)).toEqual({ kind: 'not_read', why: status });
        expect(
          boardRefusal({ target, board: row(status), switches, costMode: 'paused', tripped: true }),
        ).toBe(status);
      }
    }
  });
});

describe("Teamtailor's feed", () => {
  it('reads every item: title, places, workplace, description, link and date', () => {
    const { jobs, skipped, nextOffset } = read(page);
    expect(skipped).toBe(0);
    // Three items, fewer than a page: the end of the list.
    expect(nextOffset).toBeUndefined();
    const [hybrid, remote, onsite] = jobs;
    expect(hybrid).toMatchObject({
      ats: 'teamtailor',
      externalId: '8848061',
      dedupeKey: 'ats:teamtailor:acme:8848061',
      title: 'Senior Backend Engineer',
      locations: [
        { text: 'Stockholm, Sweden', city: 'Stockholm' },
        { text: 'London, United Kingdom', city: 'London', country: 'GB' },
      ],
      workplace: 'hybrid',
      jobUrl: 'https://acme.teamtailor.com/jobs/8848061-senior-backend-engineer',
      postedAt: '2026-12-07T10:31:06.000Z',
      method: 'ats_feed',
    });
    // The HTML, escaped once for the XML, as text: no markup, its own escapes undone once.
    expect(hybrid?.description).toContain('About the role');
    expect(hybrid?.description).toContain('Python & Go.');
    expect(hybrid?.description).not.toContain('<');
    // A place with no city is its name; `fully` is remote, `none` on site.
    expect(remote).toMatchObject({ workplace: 'remote', locations: [{ text: 'Remote, Europe' }] });
    expect(onsite).toMatchObject({ workplace: 'onsite' });
    // The feed has no pay, no employment type and no company name.
    for (const job of jobs) {
      expect(job.salary).toBeUndefined();
      expect(job.employmentType).toBeUndefined();
      expect(job.companyName).toBeUndefined();
    }
  });

  it('keeps no street, postcode or person the feed names', () => {
    const stored = JSON.stringify(read(page).jobs);
    for (const dropped of ['Examplegatan', 'EC1A', 'Jane Example', 'jane.example@acme.example']) {
      expect(stored).not.toContain(dropped);
    }
  });

  it('reads one job a link names from the first page, and the same job as the list gives it', () => {
    const { jobs } = read(page, '8840002');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toEqual(read(page).jobs[1]);
    expect(read(page, '1').jobs).toEqual([]);
  });

  it('gives no validator for the last page of a longer list: it is not the whole list', async () => {
    const fetch: AdapterFetch = async (url) => ({ url, text: page });
    const ref = { ats: 'teamtailor', slug: 'acme' } as const;
    const last = await teamtailor.listJobs(ref, { cursor: '100' }, { fetch, now: NOW });
    if ('unchanged' in last) throw new Error('A later page is never unchanged');
    expect(last.complete).toBe(true);
    expect(last.validator).toBeUndefined();
    // Even sent the hash of that very page, a later page is read, never "unchanged".
    const first = await teamtailor.listJobs(ref, {}, { fetch, now: NOW });
    if ('unchanged' in first || first.validator === undefined) throw new Error('No validator');
    const again = await teamtailor.listJobs(
      ref,
      { cursor: '100', validator: first.validator },
      { fetch, now: NOW },
    );
    expect('unchanged' in again).toBe(false);
  });

  it('pages: a full page has a next offset, a short or overfull one is the end', () => {
    const item = /<item>[\s\S]*?<\/item>/.exec(page)?.[0] ?? '';
    const items = (n: number) =>
      Array.from({ length: n }, (_, i) => item.replace('/jobs/8848061-', `/jobs/${7000 + i}-`));
    expect(read(rss(items(100).join('')), undefined, 200).nextOffset).toBe(300);
    expect(read(rss(items(99).join('')), undefined, 200).nextOffset).toBeUndefined();
    // A page that ignored `per_page` and sent more is the whole list: no offset that repeats.
    expect(read(rss(items(150).join(''))).nextOffset).toBeUndefined();
  });

  it('skips an item without a title or a link, and keys an item without an ID in its link by its own', () => {
    const items = [
      '<item><title></title><link>https://acme.teamtailor.com/jobs/1-a</link></item>',
      '<item><title>No link</title></item>',
      '<item><title>Odd link</title><link>https://acme.teamtailor.com/jobs/odd</link><guid>g-1</guid></item>',
    ];
    const result = read(rss(items.join('')));
    expect(result.skipped).toBe(2);
    expect(result.jobs.map((j) => j.externalId)).toEqual(['g-1']);
  });

  it('counts the listings it could not read, for the visit to judge the list', () => {
    const bad = '<item><title></title></item>';
    const good = /<item>[\s\S]*?<\/item>/.exec(page)?.[0] ?? '';
    const result = read(rss([bad, bad, bad, bad, bad, good].join('')));
    expect(result.skipped).toBe(5);
    expect(result.jobs).toHaveLength(1);
  });

  it('fails as a whole on another shape, and refuses what a scan must not expand', () => {
    expect(() => read('{"jobs":[]}')).toThrow(FeedFormatError);
    expect(() => read('<feed><entry/></feed>')).toThrow(FeedFormatError);
    // Cut short: no end of the channel.
    expect(() => read('<rss><channel><item><title>A</title>')).toThrow(FeedFormatError);
    expect(() =>
      read('<!DOCTYPE rss [<!ENTITY x "y">]><rss><channel><title>&x;</title></channel></rss>'),
    ).toThrow(FeedFormatError);
    expect(() => read('<rss><channel><!-- open </channel></rss>')).toThrow(FeedFormatError);
    // A description with an entity of its own is not read; the item still is.
    const odd = read(
      rss(
        '<item><title>A</title><link>https://acme.teamtailor.com/jobs/5-a</link><description>&custom;</description></item>',
      ),
    );
    expect(odd.jobs[0]?.description).toBeUndefined();
  });
});
