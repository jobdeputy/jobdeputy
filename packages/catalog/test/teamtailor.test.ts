import { readFileSync } from 'node:fs';
import { CATALOG_OFF, catalogSwitches } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  type AdapterFetch,
  BoardMovedError,
  boardFromHtml,
  boardFromUrl,
  boardRefusal,
  catalogJobId,
  closePlan,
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
const ITEM = /<item>[\s\S]*?<\/item>/.exec(page)?.[0] ?? '';
const items = (n: number, from = 7000) =>
  Array.from({ length: n }, (_, i) => ITEM.replace('/jobs/8848061-', `/jobs/${from + i}-`));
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
    'https://cdn.teamtailor.com/x.js',
    'https://assets.teamtailor.com/x.css',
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
    // A place with neither city nor country is none (its name is free text); `fully` is
    // remote. `none` is not stated (most likely the default nobody set), so no workplace.
    expect(remote).toMatchObject({ workplace: 'remote', locations: [] });
    expect(onsite?.workplace).toBeUndefined();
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

  it('pages: a full page has a next offset, a short one is the end', () => {
    expect(read(rss(items(100).join('')), undefined, 200).nextOffset).toBe(300);
    expect(read(rss(items(99).join('')), undefined, 200).nextOffset).toBeUndefined();
    // #395 review: a page that sent more than it was asked for may still have more after it:
    // read on from where it ended (a feed that repeats is the visit's "does not move on").
    expect(read(rss(items(150).join(''))).nextOffset).toBe(150);
  });

  it('stops at 50 pages (5,000 jobs): the rest is over the cap, and the read is unsure', async () => {
    const full = rss(items(100).join(''));
    const last = read(full, undefined, 4_900);
    expect(last.nextOffset).toBeUndefined();
    expect(last.unsure).toBe(true);
    expect(last.overCap).toBeGreaterThan(0);
    // One page before the cap reads on as usual.
    expect(read(full, undefined, 4_800).nextOffset).toBe(4_900);
    // Through the adapter: the end of what it reads, never "unchanged", nothing it may close.
    const fetch: AdapterFetch = async (url) => ({ url, text: full });
    const result = await teamtailor.listJobs(
      { ats: 'teamtailor', slug: 'acme' },
      { cursor: '4900' },
      { fetch, now: NOW },
    );
    if ('unchanged' in result) throw new Error('Never unchanged');
    expect(result).toMatchObject({ complete: true, unsure: true });
    expect(result.next).toBeUndefined();
    expect(result.overCap).toBeGreaterThan(0);
    expect(result.validator).toBeUndefined();
  });

  it('at the cap, a job past it closes after two visits miss it (documented, not prevented)', () => {
    // The capped read is complete and unsure: the first visit holds the job back; the second
    // capped read misses it again, and the held-back close settles (closePlan is unchanged).
    const seen = new Set(['job-1']);
    const first = closePlan(['job-1', 'job-5001'], seen, undefined, true);
    expect(first).toEqual({ close: [], hold: ['job-5001'] });
    expect(closePlan(['job-1', 'job-5001'], seen, new Set(first.hold), true).close).toEqual([
      'job-5001',
    ]);
  });

  it('read over several pages, as a visit reads it, holds back what it misses and closes nothing', async () => {
    const one = rss(items(100).join(''));
    const two = rss(items(3, 500).join(''));
    const fetch: AdapterFetch = async (url) => ({
      url,
      text: url.includes('offset=100') ? two : one,
    });
    const ref = { ats: 'teamtailor', slug: 'acme' } as const;
    const seen = new Set<string>();
    let cursor: string | undefined;
    let requests = 0;
    for (;;) {
      const page = await teamtailor.listJobs(ref, cursor ? { cursor } : {}, { fetch, now: NOW });
      requests += 1;
      if ('unchanged' in page) throw new Error('Never unchanged');
      for (const job of page.jobs) seen.add(job.jobId);
      if (page.complete) break;
      cursor = page.next;
    }
    expect(requests).toBe(2);
    // A job the catalog holds that neither page named: the visit's rule for a read over more
    // than one request (catalog-visit.ts sets it unsure) holds it back; nothing closes.
    const open = [...seen].slice(0, 10).concat(['job-missing']);
    expect(closePlan(open, seen, undefined, requests > 1)).toEqual({
      close: [],
      hold: ['job-missing'],
    });
  });

  it('skips an item whose link is not on the career site’s own host, unless it is a job page', () => {
    const result = read(
      rss(
        [
          '<item><title>Elsewhere</title><link>https://evil.example/about</link></item>',
          '<item><title>Other site</title><link>https://other.teamtailor.com/people/2</link></item>',
          '<item><title>Plain</title><link>http://acme.teamtailor.com/jobs/3-a</link></item>',
          '<item><title>Ours</title><link>https://acme.teamtailor.com/jobs/4-a</link></item>',
        ].join(''),
      ),
    );
    expect(result.skipped).toBe(3);
    expect(result.jobs.map((j) => j.externalId)).toEqual(['4']);
  });

  it('keeps a job whose link is on the employer’s own domain, linked on the career site’s host', () => {
    const result = read(
      rss(
        [
          '<item><title>A</title><link>https://careers.acme.example/jobs/101-engineer?utm=x#top</link></item>',
          '<item><title>B</title><link>https://careers.acme.example/en/jobs/102-designer</link></item>',
          '<item><title>C</title><link>https://careers.acme.example/jobs/103</link></item>',
        ].join(''),
      ),
    );
    expect(result.skipped).toBe(0);
    expect(result.jobs.map((j) => [j.externalId, j.jobUrl])).toEqual([
      ['101', 'https://acme.teamtailor.com/jobs/101-engineer'],
      ['102', 'https://acme.teamtailor.com/en/jobs/102-designer'],
      ['103', 'https://acme.teamtailor.com/jobs/103'],
    ]);
    // Never the off-host link, nor its query: a link to the job names the same ID.
    expect(result.jobs[0]?.jobId).toBe(read(rss(items(1, 101).join(''))).jobs[0]?.jobId);
  });

  it('refuses the board, not the feed, when every item links to another host', async () => {
    const off = (n: number) =>
      `<item><title>Job ${n}</title><link>https://careers.acme.example/about/${n}</link></item>`;
    const body = rss([1, 2, 3, 4, 5].map(off).join(''));
    // BoardMovedError: the visit ends the board `blocked` (`moved`), never counted against
    // the adapter (a FeedFormatError would be, and five such boards switch Teamtailor off).
    expect(() => read(body)).toThrow(BoardMovedError);
    const fetch: AdapterFetch = async (url) => ({ url, text: body });
    await expect(
      teamtailor.listJobs({ ats: 'teamtailor', slug: 'acme' }, {}, { fetch, now: NOW }),
    ).rejects.toBeInstanceOf(BoardMovedError);
    // One off-host item among readable ones is only skipped; an empty page is no refusal.
    expect(read(rss(off(1) + items(1).join(''))).skipped).toBe(1);
    expect(read(rss('')).jobs).toEqual([]);
  });

  it('reads a title, link and guid wrapped in CDATA, decoded once', () => {
    const result = read(
      rss(
        [
          '<item><title><![CDATA[Engineer & Co]]></title><link><![CDATA[https://acme.teamtailor.com/jobs/4-a]]></link></item>',
          '<item><title><![CDATA[Odd]]></title><link><![CDATA[https://acme.teamtailor.com/jobs/odd]]></link><guid><![CDATA[g-7]]></guid></item>',
        ].join(''),
      ),
    );
    expect(result.skipped).toBe(0);
    expect(result.jobs.map((j) => [j.externalId, j.title, j.jobUrl])).toEqual([
      ['4', 'Engineer & Co', 'https://acme.teamtailor.com/jobs/4-a'],
      ['g-7', 'Odd', 'https://acme.teamtailor.com/jobs/odd'],
    ]);
  });

  it('finds the items around a CDATA description that holds `<item>` or `</item>`', () => {
    const result = read(
      rss(
        '<item><title>A</title><link>https://acme.teamtailor.com/jobs/1-a</link><description><![CDATA[<ul><item>one</item><item>two</ul>]]></description></item><item><title>B</title><link>https://acme.teamtailor.com/jobs/2-b</link></item>',
      ),
    );
    expect(result.skipped).toBe(0);
    expect(result.jobs.map((j) => j.externalId)).toEqual(['1', '2']);
    expect(result.jobs[0]?.description).toContain('one');
    // An opening tag alone, as the review found it.
    const open = read(
      rss(
        '<item><title>A</title><link>https://acme.teamtailor.com/jobs/1-a</link><description><![CDATA[<item> list]]></description></item>',
      ),
    );
    expect(open.jobs.map((j) => j.externalId)).toEqual(['1']);
  });

  it('reads no field but the description from a CDATA section: it cannot take over the link or the place', () => {
    const result = read(
      rss(
        '<item><title>Engineer</title><description><![CDATA[<p>Hi</p><link>https://evil.example/jobs/9-x</link><tt:location><tt:city>Nowhere</tt:city></tt:location><pubDate>Mon, 01 Jan 2024 00:00:00 +0000</pubDate>]]></description><link>https://acme.teamtailor.com/jobs/4-a</link><pubDate>Mon, 07 Dec 2026 11:31:06 +0100</pubDate><tt:locations><tt:location><tt:city>London</tt:city></tt:location></tt:locations></item>',
      ),
    );
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      externalId: '4',
      jobUrl: 'https://acme.teamtailor.com/jobs/4-a',
      locations: [{ text: 'London', city: 'London' }],
      postedAt: '2026-12-07T10:31:06.000Z',
    });
    expect(result.jobs[0]?.description).toContain('Hi');
  });

  it('refuses a page with an item that never closes', () => {
    expect(() =>
      read(
        '<rss><channel><item><title>A</title><link>https://acme.teamtailor.com/jobs/1-a</link></channel></rss>',
      ),
    ).toThrow(FeedFormatError);
  });

  it('keeps no place from a location’s free-text name: only its city and country', () => {
    const result = read(
      rss(
        '<item><title>A</title><link>https://acme.teamtailor.com/jobs/1-a</link><tt:locations><tt:location><tt:name>12 Example Road, Flat 3</tt:name></tt:location><tt:location><tt:name>HQ</tt:name><tt:country>Sweden</tt:country></tt:location></tt:locations></item>',
      ),
    );
    expect(result.jobs[0]?.locations).toEqual([{ text: 'Sweden' }]);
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
