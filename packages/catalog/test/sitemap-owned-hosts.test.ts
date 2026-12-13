import { describe, expect, it, vi } from 'vitest';
import { candidateOf } from '../src/board-list.js';
import {
  ADAPTERS,
  type AdapterFetch,
  type BoardRef,
  ForeignHostError,
  hostChecked,
  ownedByOtherAdapter,
  type SitemapBoard,
  sitemap,
  sitemapAdapter,
  sitemapHostKey,
  sitemapRef,
} from '../src/index.js';
import { OWNING_ADAPTERS } from '../src/owned-hosts.js';

/**
 * The sitemap adapter reads any public host, but never one another adapter owns: a `sitemap:`
 * board there would read that platform while its own adapter is off (Workday, waiting on #503).
 * No request is made in these tests: every fetcher is a fake that fails the test if called.
 */

const NOW = new Date('2026-12-12T12:00:00Z');
/** Every platform reviewed, so only the host check can stop a read. */
const REVIEWED = {
  icims: { reviewedOn: '2026-12-10' },
  jazzhr: { reviewedOn: '2026-12-10' },
  phenom: { reviewedOn: '2026-12-10' },
  site: { reviewedOn: '2026-12-10' },
};
const adapter = sitemapAdapter(REVIEWED);
const own = { reviewedOn: '2026-12-10', termsUrl: 'https://example.test/terms' };

/** A fetcher that must never be called. */
const noRequest = () =>
  vi.fn<AdapterFetch>(async (url) => {
    throw new Error(`Unexpected request: ${url}`);
  });

/** The four hosts named in the gap, and the link hosts of the adapters' platforms. */
const OWNED = [
  'acme.wd5.myworkdayjobs.com',
  'wd3.myworkdaysite.com',
  'boards.greenhouse.io',
  'job-boards.greenhouse.io',
  'jobs.lever.co',
  'jobs.eu.lever.co',
  'jobs.ashbyhq.com',
  'jobs.gem.com',
  'ats.rippling.com',
];

/** A stored row for the host, as each platform the sitemap adapter has would write it. */
const rows = (host: string): SitemapBoard[] => [
  { ats: 'sitemap', host, platform: 'phenom', ...own },
  { ats: 'sitemap', host, platform: 'site', jobPath: '/careers/', ...own },
];

describe('the sitemap adapter and hosts another adapter owns', () => {
  it.each(OWNED)('refuses %s as a board row, its key and its lane', (host) => {
    expect(ownedByOtherAdapter(host)).toBe(true);
    // Any case, and with the root's dot.
    expect(ownedByOtherAdapter(`${host.toUpperCase()}.`)).toBe(true);
    for (const row of rows(host)) {
      expect(sitemapRef(row)).toBeUndefined();
      expect(() => adapter.boardKey(row)).toThrow(TypeError);
      expect(() => adapter.host(row)).toThrow(TypeError);
    }
  });

  it.each(OWNED)('makes no request for a stored board on %s', async (host) => {
    for (const row of rows(host)) {
      const fetch = noRequest();
      await expect(adapter.listJobs(row, {}, { fetch, now: NOW })).rejects.toThrow(TypeError);
      // One posting of it too.
      await expect(
        adapter.listJobs({ ...row, job: '/careers/1' }, {}, { fetch, now: NOW }),
      ).rejects.toThrow(TypeError);
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it.each(OWNED)('refuses a request to %s, as it refuses a host we never read', async (host) => {
    expect(adapter.hosts.some((pattern) => pattern.test(host))).toBe(false);
    const fetch = noRequest();
    await expect(hostChecked(adapter, fetch)(`https://${host}/sitemap.xml`)).rejects.toThrow(
      ForeignHostError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(OWNED)('names no sitemap board for a link on %s', (host) => {
    const url = new URL(`https://${host}/acme/jobs/123`);
    expect(sitemap.boardFromUrl(url)).toBeUndefined();
    // #462's look-up of a host's sitemap row: none is read.
    expect(sitemapHostKey(url)).toBeUndefined();
    // The import and the seed take boards from links only: never a sitemap board here.
    const found = candidateOf(url.href);
    if (typeof found !== 'string') expect(found.adapter).not.toBe('sitemap');
  });

  it('still reads an ordinary site, an iCIMS one and a JazzHR one', async () => {
    for (const host of ['careers.acme.example', 'jobs.acme-corp.example', 'www.acme.example']) {
      expect(ownedByOtherAdapter(host)).toBe(false);
      expect(adapter.hosts.some((pattern) => pattern.test(host))).toBe(true);
      expect(sitemapHostKey(new URL(`https://${host}/careers/1`))).toBe(`sitemap:${host}`);
      for (const row of rows(host)) {
        expect(sitemapRef(row)).toEqual(row);
        expect(adapter.boardKey(row)).toBe(`sitemap:${host}`);
      }
    }
    const icims: SitemapBoard = {
      ats: 'sitemap',
      host: 'careers-acme.icims.com',
      platform: 'icims',
    };
    const jazzhr: SitemapBoard = {
      ats: 'sitemap',
      host: 'acme.applytojob.com',
      platform: 'jazzhr',
    };
    for (const row of [icims, jazzhr]) {
      expect(sitemapRef(row)).toEqual(row);
      expect(adapter.hosts.some((pattern) => pattern.test(row.host))).toBe(true);
    }
    // The read goes on to the site: its robots.txt is the first request.
    const fetch = vi.fn<AdapterFetch>(async (url) => {
      throw Object.assign(new Error(`HTTP 503 ${url}`), { code: 'blocked', http: { status: 503 } });
    });
    await expect(adapter.listJobs(icims, {}, { fetch, now: NOW })).rejects.toThrow();
    expect(fetch.mock.calls[0]?.[0]).toBe('https://careers-acme.icims.com/robots.txt');
  });
});

/** A host each adapter's patterns match, one for each pattern (the guard below checks it). */
const SAMPLES = [
  'boards-api.greenhouse.io',
  'api.lever.co',
  'api.eu.lever.co',
  'api.ashbyhq.com',
  'apply.workable.com',
  'acme.wd5.myworkdayjobs.com',
  'wd3.myworkdaysite.com',
  'api.gem.com',
  'acme.teamtailor.com',
  'acme.pinpointhq.com',
  'acme.zohorecruit.com',
  'careers.zohocorp.com',
  'api.rippling.com',
  'acme.jobs.personio.de',
  'acme.keka.com',
  'acme.fa.us2.oraclecloud.com',
];

describe('guard: every adapter’s hosts are refused by the sitemap adapter', () => {
  it('knows every registered adapter but the sitemap one', () => {
    const owning = new Set(OWNING_ADAPTERS.map((a) => a.id));
    for (const registered of ADAPTERS) {
      if (registered.id === 'sitemap') continue;
      expect(owning.has(registered.id), registered.id).toBe(true);
    }
    expect(owning.has('sitemap')).toBe(false);
  });

  it.each(OWNING_ADAPTERS.flatMap((a) => a.hosts.map((pattern) => ({ id: a.id, pattern }))))(
    '$id: $pattern',
    async ({ pattern }) => {
      const host = SAMPLES.find((sample) => pattern.test(sample));
      expect(host, `no sample host for ${pattern}`).toBeDefined();
      const name = host as string;
      expect(adapter.hosts.some((own) => own.test(name))).toBe(false);
      expect(sitemap.hosts.some((own) => own.test(name))).toBe(false);
      for (const row of rows(name)) expect(sitemapRef(row)).toBeUndefined();
      expect(sitemapHostKey(new URL(`https://${name}/`))).toBeUndefined();
      const fetch = noRequest();
      const ref = rows(name)[0] as BoardRef;
      await expect(adapter.listJobs(ref, {}, { fetch, now: NOW })).rejects.toThrow(TypeError);
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});
