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
  NeverReadError,
  parsePinpoint,
  pinpoint,
  pinpointBoardFromUrl,
  pinpointRequest,
  resolveLink,
} from '../src/index.js';

/**
 * #395: Pinpoint's links, and what a career site's postings JSON becomes. The fixture keeps the
 * shape of a real answer and of Pinpoint's documented example (2026-12-10), with three postings
 * written for it under the name `acme`; the contract suite (adapters.contract.test.ts) checks the
 * rest.
 */

const NOW = new Date('2026-12-10T12:00:00Z');
const postings = readFileSync(
  new URL('./fixtures/pinpoint-postings.json', import.meta.url),
  'utf8',
);
const POSTING = '6fc547ee-7139-41eb-92c8-add28d890001';
const read = (body: string, job?: string) =>
  parsePinpoint(
    { ats: 'pinpoint', slug: 'acme', ...(job ? { job } : {}) },
    body,
    0,
    NOW,
    'pinpoint:acme',
  );

describe("Pinpoint's links", () => {
  it.each([
    ['https://acme.pinpointhq.com/', { ats: 'pinpoint', slug: 'acme' }],
    ['https://acme.pinpointhq.com/postings.json', { ats: 'pinpoint', slug: 'acme' }],
    ['https://ACME.pinpointhq.com/en', { ats: 'pinpoint', slug: 'acme' }],
    [
      `https://acme.pinpointhq.com/en/postings/${POSTING}`,
      { ats: 'pinpoint', slug: 'acme', job: POSTING },
    ],
    [
      `https://acme.pinpointhq.com/postings/${POSTING.toUpperCase()}/applications/new`,
      { ats: 'pinpoint', slug: 'acme', job: POSTING },
    ],
    // A posting part that is not an ID names the career site.
    ['https://acme.pinpointhq.com/en/postings/not-an-id', { ats: 'pinpoint', slug: 'acme' }],
  ])('%s', (url, expected) => {
    expect(pinpointBoardFromUrl(new URL(url))).toEqual(expected);
    expect(pinpoint.boardFromUrl(new URL(url))).toEqual(expected);
  });

  it.each([
    'https://www.pinpointhq.com/',
    'https://developers.pinpointhq.com/docs/jobs-json-endpoint',
    'https://app.pinpointhq.com/',
    'https://pinpointhq.com/',
    'https://a.b.pinpointhq.com/',
    'https://acme.pinpointhq.com.example.com/',
  ])('names no board: %s', (url) => {
    expect(pinpointBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it('calls only a career site on its own host, over HTTPS', () => {
    expect(pinpoint.host({ ats: 'pinpoint', slug: 'acme' })).toBe('acme.pinpointhq.com');
    const hosts = (host: string) => pinpoint.hosts.some((pattern) => pattern.test(host));
    expect(hosts('acme.pinpointhq.com')).toBe(true);
    for (const other of ['www.pinpointhq.com', 'developers.pinpointhq.com', 'pinpointhq.com']) {
      expect(hosts(other)).toBe(false);
    }
    for (const slug of ['evil.example/x?', 'a.b', 'www', '']) {
      expect(() => pinpointRequest({ ats: 'pinpoint', slug })).toThrow(TypeError);
    }
  });

  it("is not the per-person crawl's: its links and embeds stay pages there", () => {
    expect(boardFromUrl(new URL('https://acme.pinpointhq.com/'))).toBeUndefined();
    expect(boardFromHtml('<a href="https://acme.pinpointhq.com/">Jobs</a>')).toBeUndefined();
  });

  it("gives the catalog's key, and the ID a visit gives the posting", async () => {
    const target = linkTarget(new URL(`https://Acme.pinpointhq.com/en/postings/${POSTING}`));
    if (target === undefined || target === 'never_read') throw new Error('No target');
    expect(target.boardKey).toBe('pinpoint:acme');
    const fetch: AdapterFetch = async (url) => ({ url, text: postings });
    const listed = await pinpoint.listJobs(
      { ats: 'pinpoint', slug: 'acme' },
      {},
      { fetch, now: NOW },
    );
    if ('unchanged' in listed) throw new Error('A first read is never unchanged');
    // A job is keyed by the UUID its link and a link to it both name.
    const job = listed.jobs.find((j) => j.externalId === POSTING);
    expect(target.jobId).toBe(job?.jobId);
    expect(catalogJobId('pinpoint:acme', { ats: 'pinpoint', slug: 'acme', job: POSTING })).toBe(
      job?.jobId,
    );
  });
});

describe('a Pinpoint link and the catalog (only an opt-out or a pause refuses it)', () => {
  const target = linkTarget(new URL(`https://acme.pinpointhq.com/en/postings/${POSTING}`));
  if (target === undefined || target === 'never_read') throw new Error('No target');
  const ON = catalogSwitches.parse({
    enabled: true,
    adapters: { pinpoint: { enabled: true } },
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
    }
  });

  it('is refused for an opt-out or a pause, whatever the switches', () => {
    for (const switches of [ON, CATALOG_OFF]) {
      for (const status of ['opted_out', 'paused'] as const) {
        expect(resolve(row(status), switches)).toEqual({ kind: 'not_read', why: status });
      }
    }
  });
});

describe("Pinpoint's postings", () => {
  it('reads every posting: title, place, workplace, type, shown pay, description and link', () => {
    const { jobs, skipped } = read(postings);
    expect(skipped).toBe(0);
    const [remote, onsite, hybrid] = jobs;
    expect(remote).toMatchObject({
      ats: 'pinpoint',
      externalId: POSTING,
      dedupeKey: `ats:pinpoint:acme:${POSTING}`,
      title: 'Senior Integrations Engineer',
      // The city once, though it is also the region.
      locations: [{ text: 'London', city: 'London', region: 'London' }],
      workplace: 'remote',
      employmentType: 'full_time',
      salary: { min: 55000, max: 65000, currency: 'GBP', period: 'year' },
      jobUrl: `https://acme.pinpointhq.com/en/postings/${POSTING}`,
      method: 'ats_feed',
    });
    // Each section under its heading, as text.
    for (const part of [
      'Build the integrations',
      "What you'll do",
      'Debug integrations',
      'What we offer',
    ]) {
      expect(remote?.description).toContain(part);
    }
    expect(remote?.description).not.toContain('<');
    // Pay the employer does not show is not kept.
    expect(onsite).toMatchObject({
      workplace: 'onsite',
      employmentType: 'part_time',
      locations: [{ text: 'Manchester, Greater Manchester' }],
    });
    expect(onsite?.salary).toBeUndefined();
    // No city: the place's name. A day rate is a day rate.
    expect(hybrid).toMatchObject({
      workplace: 'hybrid',
      employmentType: 'contract',
      locations: [{ text: 'United Kingdom' }],
      salary: { min: 500, max: 600, currency: 'GBP', period: 'day' },
    });
    // The feed has no posting date and no company name.
    for (const job of jobs) {
      expect(job.postedAt).toBeUndefined();
      expect(job.companyName).toBeUndefined();
    }
  });

  it('keeps no person the feed names: not who the role reports to, not a recruiter', () => {
    const stored = JSON.stringify(read(postings).jobs);
    for (const dropped of ['Jane Example', 'jane.example@acme.example', 'ACME-0415']) {
      expect(stored).not.toContain(dropped);
    }
  });

  it('keeps no pay paid every two weeks (no period of ours), nor pay without a currency', () => {
    const { data } = JSON.parse(postings);
    const two = { ...data[0], compensation_frequency: 'two_weeks' };
    const none = { ...data[1], compensation_visible: true, compensation_currency: null };
    const jobs = read(JSON.stringify({ data: [two, none] })).jobs;
    expect(jobs).toHaveLength(2);
    expect(jobs.map((j) => j.salary)).toEqual([undefined, undefined]);
  });

  it('keeps pay only for a period it knows: hour, day, week, month or year', () => {
    const { data } = JSON.parse(postings);
    const per = (frequency: unknown) =>
      read(JSON.stringify({ data: [{ ...data[0], compensation_frequency: frequency }] })).jobs[0]
        ?.salary?.period;
    for (const period of ['hour', 'day', 'week', 'month', 'year'] as const) {
      expect(per(period)).toBe(period);
    }
    // Before #395's review, an unknown period read as a year.
    for (const unknown of ['quarter', 'two_weeks', 'per_shift', '', null, undefined]) {
      expect(per(unknown)).toBeUndefined();
    }
  });

  it('reads `onsite` and `on_site` as on site', () => {
    const { data } = JSON.parse(postings);
    for (const spelling of ['onsite', 'on_site', 'on-site']) {
      const [job] = read(JSON.stringify({ data: [{ ...data[1], workplace_type: spelling }] })).jobs;
      expect(job?.workplace).toBe('onsite');
    }
  });

  it('skips a posting whose link is not on the career site’s own host, and takes no ID from it', () => {
    const { data } = JSON.parse(postings);
    const page = read(
      JSON.stringify({
        data: [
          { ...data[0], url: `https://evil.example/en/postings/${POSTING}` },
          { ...data[1], url: data[1].url.replace('acme.', 'other.') },
          { ...data[2], url: data[2].url.replace('https:', 'http:') },
          data[0],
        ],
      }),
    );
    expect(page.skipped).toBe(3);
    expect(page.jobs.map((j) => j.externalId)).toEqual([POSTING]);
    // A link to one posting finds nothing through a link on another host.
    expect(
      read(
        JSON.stringify({
          data: [{ ...data[0], url: `https://evil.example/en/postings/${POSTING}` }, data[1]],
        }),
        POSTING,
      ).jobs,
    ).toEqual([]);
  });

  it('refuses the board, not the feed, when every posting links to another host', async () => {
    const { data } = JSON.parse(postings);
    const body = JSON.stringify({
      data: data.map((p: { url: string }) => ({
        ...p,
        url: p.url.replace('acme.pinpointhq.com', 'careers.acme.example'),
      })),
    });
    // The visit ends the board `blocked` (never_read), never counted against the adapter.
    expect(() => read(body)).toThrow(NeverReadError);
    const fetch: AdapterFetch = async (url) => ({ url, text: body });
    await expect(
      pinpoint.listJobs({ ats: 'pinpoint', slug: 'acme' }, {}, { fetch, now: NOW }),
    ).rejects.toBeInstanceOf(NeverReadError);
    expect(read('{"data":[]}').jobs).toEqual([]);
  });

  it('refuses an answer over 10 MiB before parsing it, counted in bytes', () => {
    const big = `{"data":[],"pad":"${'x'.repeat(10 * 1024 * 1024)}"}`;
    expect(() => read(big)).toThrow(FeedFormatError);
    // 6 Mi characters, 12 MiB in UTF-8.
    const wide = `{"data":[],"pad":"${'é'.repeat(6 * 1024 * 1024)}"}`;
    expect(() => read(wide)).toThrow(FeedFormatError);
    expect(read(`{"data":[],"pad":"${'é'.repeat(1024)}"}`).jobs).toEqual([]);
  });

  it('reads one posting a link names, and the same job as the list gives it', () => {
    const { jobs } = read(postings, '6fc547ee-7139-41eb-92c8-add28d890002');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toEqual(read(postings).jobs[1]);
    expect(read(postings, '00000000-0000-0000-0000-000000000000').jobs).toEqual([]);
  });

  it('keys a posting whose link names no UUID by its own ID', () => {
    const { data } = JSON.parse(postings);
    const odd = { ...data[0], url: 'https://acme.pinpointhq.com/en/postings/odd' };
    expect(read(JSON.stringify({ data: [odd] })).jobs[0]?.externalId).toBe('610925');
  });

  it('skips a posting without a title or a link', () => {
    const { data } = JSON.parse(postings);
    const page = read(
      JSON.stringify({ data: [{ ...data[0], title: '' }, { ...data[1], url: null }, data[2]] }),
    );
    expect(page.skipped).toBe(2);
    expect(page.jobs.map((j) => j.externalId)).toEqual(['6fc547ee-7139-41eb-92c8-add28d890003']);
  });

  it('fails as a whole on another shape', () => {
    expect(() => read('[]')).toThrow(FeedFormatError);
    expect(() => read('{"data":{}}')).toThrow(FeedFormatError);
    expect(() => read('<html></html>')).toThrow(FeedFormatError);
  });
});
