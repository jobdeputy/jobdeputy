import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  ADAPTERS,
  type AdapterContext,
  type AdapterFetch,
  BlockedByRobotsError,
  type BoardRef,
  FeedFormatError,
  ForeignHostError,
  forgetSitemapReads,
  hashId,
  jobPageId,
  NEVER_READ,
  NeverReadError,
  NotReviewedError,
  OffHostSitemapError,
  parseSitemap,
  robotsSitemaps,
  SITEMAP_ADAPTER_LIMITS,
  SITEMAP_LIMITS,
  SITEMAP_PLATFORMS,
  type SitemapBoard,
  sitemap,
  sitemapAdapter,
  sitemapDate,
  sitemapRef,
  sitemapReviewed,
} from '../src/index.js';
import { expectSameDiffs } from './diff-parity.js';

/**
 * #391: the sitemap adapter's contract, on hand-written fixtures in the shapes of iCIMS, JazzHR
 * and Phenom career sites (no real site was read for them, and no real person is in them), and
 * the sitemap reader's limits on hostile XML.
 */

const NOW = new Date('2026-12-08T12:00:00Z');
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

/** What the site answers: a body, a body from another address (a redirect), or a failure. */
type Answer = string | Error | { url: string; text: string };

/** The worker's `FetchError` as the adapter sees it: a code, and the status the site sent. */
const httpFail = (
  status: number,
  code = status === 404 || status === 410 ? 'not_found' : 'blocked',
) => Object.assign(new Error(`HTTP ${status}`), { code, http: { status } });
const fetchFail = (code: string) => Object.assign(new Error(code), { code });

function serve(answers: Record<string, Answer>) {
  return vi.fn<AdapterFetch>(async (url) => {
    const answer = answers[url];
    if (answer === undefined) throw new Error(`Unexpected request: ${url}`);
    if (answer instanceof Error) throw answer;
    return typeof answer === 'string' ? { url, text: answer } : answer;
  });
}
const urls = (fetch: ReturnType<typeof serve>) => fetch.mock.calls.map(([url]) => url);

const ctx = (fetch: AdapterFetch, over: Partial<AdapterContext> = {}): AdapterContext => ({
  fetch,
  now: NOW,
  ...over,
});
/** The catalog holds these jobs open. */
const holding =
  (ids: Iterable<string>) =>
  async (asked: readonly string[]): Promise<ReadonlySet<string>> => {
    const open = new Set(ids);
    return new Set(asked.filter((id) => open.has(id)));
  };

/** Every platform reviewed, for the tests: the registry's adapter reads none yet. */
const REVIEWED = {
  icims: { reviewedOn: '2026-12-10' },
  jazzhr: { reviewedOn: '2026-12-10' },
  phenom: { reviewedOn: '2026-12-10' },
  site: { reviewedOn: '2026-12-10' },
};
/** And no page read again in its turn, but where a test asks for it (`rereading`). */
const adapter = sitemapAdapter(REVIEWED, { rereadMs: Number.POSITIVE_INFINITY });
const rereading = sitemapAdapter(REVIEWED);

/** Where to read from; a value a test does not have is left out. */
type From = { cursor?: string | undefined; validator?: string | undefined };
const fromOf = ({ cursor, validator }: From) => ({
  ...(cursor !== undefined ? { cursor } : {}),
  ...(validator !== undefined ? { validator } : {}),
});
const read = async (ref: SitemapBoard, from: From, context: AdapterContext) => {
  const result = await adapter.listJobs(ref, fromOf(from), context);
  if ('unchanged' in result) throw new Error('Not a read');
  return result;
};

const noPosting = '<!doctype html><html><head><title>Careers</title></head><body></body></html>';

// ---------------------------------------------------------------------------------------------
// The three platforms
// ---------------------------------------------------------------------------------------------

const ICIMS_HOST = 'careers-acme.icims.com';
const icims: SitemapBoard = { ats: 'sitemap', host: ICIMS_HOST, platform: 'icims' };
const ICIMS_1001 = `https://${ICIMS_HOST}/jobs/1001/site-reliability-engineer/job`;
const ICIMS_1002 = `https://${ICIMS_HOST}/jobs/1002/data-analyst/job?mode=job&iis=Job+Board`;
const ICIMS_APPLY = `https://${ICIMS_HOST}/jobs/1002/data-analyst/job?mode=apply`;
/** Written `http:` in the sitemap: read over HTTPS. */
const ICIMS_1003 = `https://${ICIMS_HOST}/jobs/1003/plain-http/job`;
const icimsRobots = [
  'User-agent: *',
  'Disallow: /jobs/*?mode=apply',
  `Sitemap: https://${ICIMS_HOST}/sitemap.xml`,
].join('\n');
const icimsSite = (over: Record<string, Answer> = {}) => ({
  [`https://${ICIMS_HOST}/robots.txt`]: icimsRobots,
  [`https://${ICIMS_HOST}/sitemap.xml`]: fixture('sitemap-icims.xml'),
  [ICIMS_1001]: fixture('sitemap-icims-job.html'),
  [ICIMS_1002]: noPosting,
  [ICIMS_1003]: httpFail(404),
  ...over,
});

const JAZZ_HOST = 'acme.applytojob.com';
const jazzhr: SitemapBoard = {
  ats: 'sitemap',
  host: JAZZ_HOST,
  platform: 'jazzhr',
  sitemap: '/sitemap_index.xml',
};
const JAZZ_WRITER = `https://${JAZZ_HOST}/apply/Xb7kP2qR9s/Remote-Technical-Writer`;
const JAZZ_WAREHOUSE = `https://${JAZZ_HOST}/apply/Mn3vT8wQ1z/Warehouse-Associate`;
const jazzSite = (over: Record<string, Answer> = {}) => ({
  [`https://${JAZZ_HOST}/robots.txt`]: httpFail(404),
  [`https://${JAZZ_HOST}/sitemap_index.xml`]: fixture('sitemap-jazzhr-index.xml'),
  [`https://${JAZZ_HOST}/sitemap-jobs.xml`]: fixture('sitemap-jazzhr.xml'),
  [JAZZ_WRITER]: fixture('sitemap-jazzhr-job.html'),
  [JAZZ_WAREHOUSE]: httpFail(410),
  ...over,
});

const PHENOM_HOST = 'careers.acme.example';
const phenom: SitemapBoard = { ats: 'sitemap', host: PHENOM_HOST, platform: 'phenom' };
const PHENOM_ML = `https://${PHENOM_HOST}/gb/en/job/R-20431/Machine-Learning-Engineer`;
const PHENOM_NURSE = `https://${PHENOM_HOST}/us/en/job/R-20500/Nurse-Practitioner`;
const phenomSite = (over: Record<string, Answer> = {}) => ({
  [`https://${PHENOM_HOST}/robots.txt`]: `Sitemap: https://${PHENOM_HOST}/sitemap.xml\n`,
  [`https://${PHENOM_HOST}/sitemap.xml`]: fixture('sitemap-phenom.xml'),
  [PHENOM_ML]: fixture('sitemap-phenom-job.html'),
  [PHENOM_NURSE]: noPosting,
  ...over,
});

const CASES = [
  {
    name: 'iCIMS',
    ref: icims,
    site: icimsSite,
    key: `sitemap:${ICIMS_HOST}`,
    // Oldest change first (a page with no date before any).
    pages: [ICIMS_1003, ICIMS_1001, ICIMS_1002],
    jobs: ['1001'],
    skipped: 1,
  },
  {
    name: 'JazzHR',
    ref: jazzhr,
    site: jazzSite,
    key: `sitemap:${JAZZ_HOST}`,
    pages: [JAZZ_WRITER, JAZZ_WAREHOUSE],
    jobs: ['Xb7kP2qR9s'],
    skipped: 0,
  },
  {
    name: 'Phenom',
    ref: phenom,
    site: phenomSite,
    key: `sitemap:${PHENOM_HOST}`,
    pages: [PHENOM_ML, PHENOM_NURSE],
    jobs: ['R-20431'],
    skipped: 1,
  },
];

describe('the registry (#391)', () => {
  it('has the sitemap adapter, which reads no platform until its review is recorded', async () => {
    expect(ADAPTERS).toContain(sitemap);
    for (const policy of Object.values(SITEMAP_PLATFORMS))
      expect(policy.reviewedOn).toBeUndefined();
    // The platform table is the gate: the adapter has no review of its own.
    expect(sitemap.policy.reviewedOn).toBeUndefined();
    expect(sitemap.policy.termsUrl).toBeUndefined();
    for (const ref of [icims, jazzhr, phenom]) expect(sitemap.reviewed?.(ref)).toBe(false);
    const fetch = serve({});
    await expect(sitemap.listJobs(icims, {}, ctx(fetch))).rejects.toThrow(NotReviewedError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reviews Phenom and an employer’s own site board by board, on the board’s row', () => {
    const own = { reviewedOn: '2026-12-10', termsUrl: `https://${PHENOM_HOST}/terms` };
    expect(SITEMAP_PLATFORMS.phenom.byBoard).toBe(true);
    expect(SITEMAP_PLATFORMS.site.byBoard).toBe(true);
    expect(sitemap.reviewed?.({ ...phenom, ...own })).toBe(true);
    expect(sitemap.reviewed?.({ ...phenom, reviewedOn: own.reviewedOn })).toBe(false);
    const site: SitemapBoard = { ...phenom, platform: 'site', jobPath: '/careers/' };
    expect(sitemap.reviewed?.(site)).toBe(false);
    expect(sitemap.reviewed?.({ ...site, ...own })).toBe(true);
    // A platform reviewed as a whole is not reviewed by a board's row.
    // (#463: terms on its own site, or the row would name no board at all.)
    const icimsOwn = { ...own, termsUrl: `https://${ICIMS_HOST}/terms` };
    expect(sitemap.reviewed?.({ ...icims, ...icimsOwn })).toBe(false);
    // A row that is not a sitemap board is the visit's row check's to refuse.
    expect(sitemap.reviewed?.({ ats: 'greenhouse', slug: 'acme' })).toBe(true);
  });
});

describe.each(CASES)('$name, through its sitemap', (c) => {
  it('declares its family, a longer gap, and is found by no link', () => {
    expect(adapter.family).toBe('sitemap');
    expect(adapter.policy.minGapMs).toBeGreaterThanOrEqual(2_000);
    expect(adapter.supports.descriptionInList).toBe(true);
    expect(adapter.boardKey(c.ref)).toBe(c.key);
    expect(adapter.host(c.ref)).toBe(c.ref.host);
    expect(adapter.hosts.some((h) => h.test(c.ref.host))).toBe(true);
    // A person's link goes on to today's crawl: the catalog's board rows name these sites.
    expect(adapter.boardFromUrl(new URL(c.pages[0] as string))).toBeUndefined();
    expect(() => adapter.boardKey({ ats: 'greenhouse', slug: 'acme' })).toThrow(TypeError);
  });

  it('reads robots.txt first, then its sitemaps, then each job page, one at a time', async () => {
    const fetch = serve(c.site());
    const result = await read(c.ref, {}, ctx(fetch));
    expect(urls(fetch)[0]).toBe(`https://${c.ref.host}/robots.txt`);
    expect(urls(fetch).slice(-c.pages.length)).toEqual(c.pages);
    // Never another host, nor a page robots.txt disallows.
    for (const url of urls(fetch)) expect(new URL(url).hostname).toBe(c.ref.host);
    expect(urls(fetch)).not.toContain(ICIMS_APPLY);
    expect(result.jobs.map((j) => j.externalId)).toEqual(c.jobs);
    expect(result.skipped).toBe(c.skipped);
    expect(result.complete).toBe(true);
    expect(result.next).toBeUndefined();
    expect(result.validator).toMatch(/^sitemap:[0-9a-f]{32}:\d+:\d+:\d+$/);
    for (const job of result.jobs) {
      expect(job.method).toBe('schema_org');
      expect(job.dedupeKey).toBe(`ats:${c.key}:${job.externalId}`);
      expect(job.jobId).toBe(hashId(job.dedupeKey));
      expect(job.description).toBeTruthy();
    }
  });

  it('answers "unchanged" for the same list, without reading a page', async () => {
    const first = await read(c.ref, {}, ctx(serve(c.site())));
    const fetch = serve(c.site());
    const again = await adapter.listJobs(c.ref, fromOf({ validator: first.validator }), ctx(fetch));
    expect(again).toEqual({ unchanged: true });
    for (const page of c.pages) expect(urls(fetch)).not.toContain(page);
  });

  it("builds job IDs from the caller's key when it gives one", async () => {
    const result = await read(c.ref, {}, ctx(serve(c.site()), { companyKey: 'legacy:key' }));
    for (const job of result.jobs) expect(job.dedupeKey.startsWith('ats:legacy:key:')).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// A JobPosting, as a job
// ---------------------------------------------------------------------------------------------

describe('a job page’s JobPosting (#391)', () => {
  it('maps title, places, pay, dates, type, the stable ID and the apply page', async () => {
    const [job] = (await read(icims, {}, ctx(serve(icimsSite())))).jobs;
    expect(job).toMatchObject({
      title: 'Site Reliability Engineer',
      companyName: 'Acme Health',
      ats: 'sitemap',
      // The page's address names the posting: the JobPosting's `identifier` is the employer's.
      externalId: '1001',
      locations: [
        { text: 'Austin, TX, US', city: 'Austin', region: 'TX', country: 'US' },
        { text: 'Denver, CO, USA', city: 'Denver', region: 'CO', country: 'US' },
      ],
      employmentType: 'full_time',
      salary: { min: 120_000, max: 150_000, currency: 'USD', period: 'year' },
      postedAt: '2026-11-28T00:00:00.000Z',
      jobUrl: ICIMS_1001,
      applyUrl: `https://${ICIMS_HOST}/jobs/1001/site-reliability-engineer/login`,
    });
    expect(job?.description).toContain("Keep Acme's systems up.");
  });

  it('reads a remote posting: its workplace, the country it takes people from, hourly pay', async () => {
    const [job] = (await read(jazzhr, {}, ctx(serve(jazzSite())))).jobs;
    expect(job).toMatchObject({
      title: 'Remote Technical Writer',
      workplace: 'remote',
      locations: [{ text: 'USA', country: 'US' }],
      employmentType: 'part_time',
      salary: { min: 38, currency: 'USD', period: 'hour' },
      postedAt: '2026-12-02T00:00:00.000Z',
      jobUrl: JAZZ_WRITER,
    });
    // No posting address of its own: the page is where it is applied for.
    expect(job?.applyUrl).toBeUndefined();
  });

  it('takes, of several postings on a page, the one whose address is the page', async () => {
    const result = await read(phenom, {}, ctx(serve(phenomSite())));
    expect(result.jobs).toHaveLength(1);
    expect(result.jobs[0]).toMatchObject({
      title: 'Machine Learning Engineer',
      externalId: 'R-20431',
      locations: [{ city: 'London', country: 'GB' }],
      jobUrl: PHENOM_ML,
    });
    // An escaped description is read as HTML.
    expect(result.jobs[0]?.description).toBe("Build Acme's models.");
  });

  it('skips a page with no posting, or several its address does not tell apart', async () => {
    const two = fixture('sitemap-phenom-job.html').replaceAll(
      '"url": "https://careers.acme.example/gb/en/job/R-20431/Machine-Learning-Engineer"',
      '"url": "https://careers.acme.example/elsewhere"',
    );
    const result = await read(phenom, {}, ctx(serve(phenomSite({ [PHENOM_ML]: two }))));
    expect(result.jobs).toEqual([]);
    expect(result.skipped).toBe(2);
  });

  it('names no job for a posting past its validThrough: a complete read closes it', async () => {
    const expired = fixture('sitemap-icims-job.html').replace('2027-02-28T23:59', '2026-12-01');
    const result = await read(icims, {}, ctx(serve(icimsSite({ [ICIMS_1001]: expired }))));
    expect(result.jobs).toEqual([]);
    // Not unreadable: the page says the job is over. (The one skipped is 1002's page.)
    expect(result.skipped).toBe(1);
    expect(result.complete).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Closing
// ---------------------------------------------------------------------------------------------

describe('what closes (#391)', () => {
  it('names no job for a page that answers 404 or 410, and does not count it unreadable', async () => {
    for (const status of [404, 410]) {
      const result = await read(
        jazzhr,
        {},
        ctx(serve(jazzSite({ [JAZZ_WAREHOUSE]: httpFail(status) }))),
      );
      expect(result.jobs.map((j) => j.externalId)).toEqual(['Xb7kP2qR9s']);
      expect(result.skipped).toBe(0);
      expect(result.complete).toBe(true);
    }
  });

  it('names no job for a page that left the sitemap, and makes no request for it', async () => {
    const shorter = fixture('sitemap-jazzhr.xml').replace(/<url><loc>[^<]*Warehouse[^\n]*\n/, '');
    const fetch = serve(jazzSite({ [`https://${JAZZ_HOST}/sitemap-jobs.xml`]: shorter }));
    const result = await read(
      jazzhr,
      {},
      ctx(fetch, { heldOpen: holding([hashId(`ats:sitemap:${JAZZ_HOST}:Mn3vT8wQ1z`)]) }),
    );
    expect(urls(fetch)).not.toContain(JAZZ_WAREHOUSE);
    expect(result.kept ?? []).toEqual([]);
    expect(result.complete).toBe(true);
  });

  it('lets a refusal, a "not now" or a timeout of a page end the read, closing nothing', async () => {
    for (const error of [httpFail(403), httpFail(429), httpFail(503), fetchFail('timeout')]) {
      const fetch = serve(icimsSite({ [ICIMS_1001]: error }));
      await expect(adapter.listJobs(icims, {}, ctx(fetch))).rejects.toBe(error);
    }
  });

  it('keeps a held job whose page fails for a moment, unsure; a site that keeps failing stops', async () => {
    const once = serve(icimsSite({ [ICIMS_1001]: httpFail(500, 'http_error') }));
    const result = await read(icims, {}, ctx(once, { heldOpen: holding([ID_1001]) }));
    expect(result.kept).toEqual([ID_1001]);
    expect(result.unsure).toBe(true);
    // 1002's page has no posting; 1001's failure is not counted unreadable.
    expect(result.skipped).toBe(1);
    // Not taken as read: the next visit reads it again, though its lastmod has not moved.
    expect(result.validator).toMatch(/^sitemap:x:/);
    const last = httpFail(504, 'http_error');
    const failing = serve(
      icimsSite({ [ICIMS_1003]: httpFail(502), [ICIMS_1001]: httpFail(500), [ICIMS_1002]: last }),
    );
    await expect(adapter.listJobs(icims, {}, ctx(failing))).rejects.toBe(last);
  });

  it('skips a page that is not a page (a PDF, too large, a sign-in) or that another host answered', async () => {
    for (const answer of [
      fetchFail('unsupported_content'),
      fetchFail('too_large'),
      // (#463: a page robots.txt refuses on the way, a redirect's hop or the visit's cached
      // rules, is not read and not counted: its own test, below.)
      { url: 'https://login.other.example/', text: fixture('sitemap-icims-job.html') },
      'x'.repeat(SITEMAP_ADAPTER_LIMITS.maxPageChars + 1),
    ]) {
      const result = await read(icims, {}, ctx(serve(icimsSite({ [ICIMS_1001]: answer }))));
      expect(result.jobs).toEqual([]);
      expect(result.skipped).toBe(2);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// lastmod: read only what changed
// ---------------------------------------------------------------------------------------------

const ID_1001 = hashId(`ats:sitemap:${ICIMS_HOST}:1001`);
const ID_1002 = hashId(`ats:sitemap:${ICIMS_HOST}:1002`);

describe('reading only new or changed pages (#391)', () => {
  it('keeps a held page whose lastmod has not moved, and reads one whose lastmod has', async () => {
    const first = await read(icims, {}, ctx(serve(icimsSite())));
    const moved = fixture('sitemap-icims.xml').replace(
      '2026-12-03T10:30:00+00:00</lastmod>',
      '2026-12-07T10:30:00+00:00</lastmod>',
    );
    const fetch = serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: moved }));
    const result = await read(
      icims,
      { validator: first.validator },
      ctx(fetch, { heldOpen: holding([ID_1001, ID_1002]) }),
    );
    expect(urls(fetch)).not.toContain(ICIMS_1001);
    expect(urls(fetch)).toContain(ICIMS_1002);
    expect(result.kept).toEqual([ID_1001]);
  });

  it('does not ask again for a page that named no job until its lastmod moves', async () => {
    const first = await read(icims, {}, ctx(serve(icimsSite())));
    const fetch = serve(icimsSite());
    // A new list (another validator), so no "unchanged". 1001 is not held: read before the mark,
    // it named no job then.
    const result = await read(
      icims,
      { validator: first.validator?.replace(/:[0-9a-f]{32}:/, `:${'0'.repeat(32)}:`) },
      ctx(fetch, { heldOpen: holding([ID_1002]) }),
    );
    expect(urls(fetch)).not.toContain(ICIMS_1001);
    expect(result.jobs).toEqual([]);
    const moved = fixture('sitemap-icims.xml').replace(
      '2026-12-01T09:00:00+00:00',
      '2026-12-07T09:00:00+00:00',
    );
    const again = serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: moved }));
    const after = await read(icims, { validator: first.validator }, ctx(again));
    expect(urls(again)).toContain(ICIMS_1001);
    expect(after.jobs.map((j) => j.externalId)).toEqual(['1001']);
    // With no saved validator, only the last complete read's time: what that read could not
    // read is not known, so a page the catalog does not hold is read.
    const unsaved = serve(icimsSite());
    await read(icims, {}, ctx(unsaved, { since: new Date('2026-12-07T00:00Z') }));
    expect(urls(unsaved)).toContain(ICIMS_1001);
  });

  it('reads first what is new or changed, and the held pages it reads again last', async () => {
    const first = await read(icims, {}, ctx(serve(icimsSite())));
    const moved = fixture('sitemap-icims.xml').replace(
      '2026-12-03T10:30:00+00:00</lastmod>',
      '2026-12-07T10:30:00+00:00</lastmod>',
    );
    const fetch = serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: moved }));
    // A whole round since the last complete read: every held page is due.
    const result = await rereading.listJobs(
      icims,
      // The round last moved a whole round ago (the validator's time taken off: `since` then).
      { validator: (first.validator as string).replace(/:\d+$/, '') },
      ctx(fetch, {
        heldOpen: holding([ID_1001, ID_1002]),
        since: new Date(NOW.getTime() - SITEMAP_ADAPTER_LIMITS.rereadMs),
      }),
    );
    const pages = urls(fetch).filter((u) => u.includes('/jobs/'));
    expect(pages).toEqual([ICIMS_1003, ICIMS_1002, ICIMS_1001]);
    expect(result).toMatchObject({ complete: true });
    expect('kept' in result ? result.kept : undefined).toBeUndefined();
  });

  it('reads every held page again within its round, though no lastmod moves', async () => {
    const undated = fixture('sitemap-icims.xml').replace(/<lastmod>[^<]*<\/lastmod>/g, '');
    const site = icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: undated });
    const days = SITEMAP_ADAPTER_LIMITS.rereadMs / 86_400_000;
    let reads = 0;
    let validator: string | undefined;
    for (let day = 1; day <= days; day++) {
      const fetch = serve(site);
      const now = new Date(NOW.getTime() + day * 86_400_000);
      const result = await rereading.listJobs(
        icims,
        fromOf({ validator }),
        ctx(fetch, {
          now,
          heldOpen: holding([ID_1001]),
          since: new Date(now.getTime() - 86_400_000),
        }),
      );
      if ('unchanged' in result) continue;
      validator = result.validator;
      reads += urls(fetch).filter((u) => u === ICIMS_1001).length;
    }
    // Once in the round: not at every visit, and never forgotten.
    expect(reads).toBe(1);
  });

  it('without a validator, takes the last complete read less a day as the mark', async () => {
    const fetch = serve(icimsSite());
    const result = await read(
      icims,
      {},
      // 1001 changed on 2026-12-01 09:00, 1002 on 2026-12-03 10:30.
      ctx(fetch, { heldOpen: holding([ID_1001, ID_1002]), since: new Date('2026-12-03T00:00Z') }),
    );
    expect(urls(fetch)).not.toContain(ICIMS_1001);
    expect(urls(fetch)).toContain(ICIMS_1002);
    expect(result.kept).toEqual([ID_1001]);
  });

  it('reads no held page with no lastmod again before its turn', async () => {
    const undated = fixture('sitemap-icims.xml').replace(/<lastmod>[^<]*<\/lastmod>/g, '');
    const fetch = serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: undated }));
    const result = await read(icims, {}, ctx(fetch, { heldOpen: holding([ID_1001, ID_1002]) }));
    expect(urls(fetch)).not.toContain(ICIMS_1001);
    expect(urls(fetch)).not.toContain(ICIMS_1002);
    expect(result.kept?.sort()).toEqual([ID_1001, ID_1002].sort());
  });

  it('does not trust a sitemap that dates every page alike', async () => {
    const alike = fixture('sitemap-icims.xml').replace(
      /<lastmod>[^<]*<\/lastmod>/g,
      '<lastmod>2026-12-08T11:59:00Z</lastmod>',
    );
    const fetch = serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: alike }));
    await read(icims, {}, ctx(fetch, { heldOpen: holding([ID_1001, ID_1002]) }));
    expect(urls(fetch)).not.toContain(ICIMS_1001);
    expect(urls(fetch)).not.toContain(ICIMS_1002);
  });
});

// ---------------------------------------------------------------------------------------------
// The caps
// ---------------------------------------------------------------------------------------------

/** An iCIMS sitemap of `n` job pages, dated a minute apart, and a page for each. */
function bigSite(n: number) {
  const loc = (i: number) => `https://${ICIMS_HOST}/jobs/${5000 + i}/job-${i}/job`;
  const xml = `<urlset>${Array.from(
    { length: n },
    (_, i) =>
      `<url><loc>${loc(i)}</loc><lastmod>${new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString()}</lastmod></url>`,
  ).join('')}</urlset>`;
  const page = (i: number) =>
    `<script type="application/ld+json">{"@type":"JobPosting","title":"Job ${i}","description":"Work ${i}."}</script>`;
  const answers: Record<string, Answer> = {
    [`https://${ICIMS_HOST}/robots.txt`]: '',
    [`https://${ICIMS_HOST}/sitemap.xml`]: xml,
  };
  for (let i = 0; i < n; i++) answers[loc(i)] = page(i);
  return { answers, loc, id: (i: number) => hashId(`ats:sitemap:${ICIMS_HOST}:${5000 + i}`) };
}
const icimsNamed: SitemapBoard = { ...icims, sitemap: '/sitemap.xml' };

describe('the caps (#391)', () => {
  it('reads a call’s pages, then gives a cursor; the run reads its sitemap once', async () => {
    const site = bigSite(25);
    const fetch = serve(site.answers);
    const context = ctx(fetch);
    const first = await read(icimsNamed, {}, context);
    expect(first.jobs).toHaveLength(SITEMAP_ADAPTER_LIMITS.pagesPerCall);
    expect(first.complete).toBe(false);
    expect(first.next).toMatch(/^10\.10\.\.\.0\.[0-9a-f]{8}\.0\.\.0\.$/);
    const second = await read(icimsNamed, { cursor: first.next }, context);
    const third = await read(icimsNamed, { cursor: second.next }, context);
    expect(third.complete).toBe(true);
    expect([...first.jobs, ...second.jobs, ...third.jobs]).toHaveLength(25);
    expect(urls(fetch).filter((u) => u.endsWith('sitemap.xml'))).toHaveLength(1);
    await expect(adapter.listJobs(icimsNamed, { cursor: 'x' }, context)).rejects.toThrow(
      RangeError,
    );
  });

  it('reads at most its pages a visit, keeps the held ones it left, and reads them next time', async () => {
    const n = SITEMAP_ADAPTER_LIMITS.maxPagesPerVisit + 5;
    const site = bigSite(n);
    const all = Array.from({ length: n }, (_, i) => site.id(i));
    const fetch = serve(site.answers);
    const context = ctx(fetch, { heldOpen: holding(all) });
    let result = await read(icimsNamed, {}, context);
    let cursor = result.next;
    while (!result.complete) {
      result = await read(icimsNamed, { cursor }, context);
      cursor = result.next;
    }
    const pages = urls(fetch).filter((u) => u.includes('/jobs/'));
    expect(pages).toHaveLength(SITEMAP_ADAPTER_LIMITS.maxPagesPerVisit);
    // The newest five were left, and stay open.
    expect(result.kept).toEqual(all.slice(-5));
    // Held jobs whose changed page was not read: open, and the read unsure.
    expect(result.unsure).toBe(true);
    // No "unchanged" next time, and the mark is the oldest page left.
    expect(result.validator).toBe(
      `sitemap:x:${Date.UTC(2026, 10, 1, 0, SITEMAP_ADAPTER_LIMITS.maxPagesPerVisit)}:0:${NOW.getTime()}`,
    );
    const next = serve(site.answers);
    const after = await read(
      icimsNamed,
      { validator: result.validator },
      ctx(next, { heldOpen: holding(all) }),
    );
    expect(urls(next).filter((u) => u.includes('/jobs/'))).toEqual(
      Array.from({ length: 5 }, (_, i) => site.loc(n - 5 + i)),
    );
    expect(after.complete).toBe(true);
  });

  it('keeps at most its job pages for a board, the held ones first, and is unsure of the rest', async () => {
    const n = SITEMAP_ADAPTER_LIMITS.maxUrls + 3;
    const site = bigSite(n);
    // The last three addresses are held: a list past the cap never drops them.
    const held = [n - 3, n - 2, n - 1].map((i) => site.id(i));
    const fetch = serve(site.answers);
    const context = ctx(fetch, { heldOpen: holding(held) });
    const newest = Date.UTC(2026, 10, 1, 0, n);
    let result = await read(
      icimsNamed,
      { validator: `sitemap:${'0'.repeat(32)}:${newest}:0` },
      context,
    );
    // A known limit, not a doubt.
    expect(result.unsure).toBeUndefined();
    expect(result.overCap).toBe(3);
    const kept = [...(result.kept ?? [])];
    while (!result.complete) {
      result = await read(icimsNamed, { cursor: result.next }, context);
      kept.push(...(result.kept ?? []));
    }
    expect(result.total).toBe(SITEMAP_ADAPTER_LIMITS.maxUrls);
    expect(kept.sort()).toEqual([...held].sort());
  });

  it('reads a board over its cap visit after visit: sure, its held jobs past the cap named', async () => {
    const n = SITEMAP_ADAPTER_LIMITS.maxUrls + 3;
    const site = bigSite(n);
    const xml = site.answers[`https://${ICIMS_HOST}/sitemap.xml`] as string;
    // The catalog holds every one: more than the adapter keeps.
    const held = new Set(Array.from({ length: n }, (_, i) => site.id(i)));
    let validator = `sitemap:${'0'.repeat(32)}:${Date.UTC(2026, 10, 1, 0, n - 1)}:0:${NOW.getTime()}`;
    let list = xml;
    for (let visit = 0; visit < 3; visit++) {
      // One job really gone at each visit: its page leaves the sitemap.
      // (Cut as text: an address is no pattern.)
      const from = list.indexOf(`<url><loc>${site.loc(visit)}</loc>`);
      list = list.slice(0, from) + list.slice(list.indexOf('</url>', from) + '</url>'.length);
      const context = ctx(serve({ ...site.answers, [`https://${ICIMS_HOST}/sitemap.xml`]: list }), {
        heldOpen: holding(held),
      });
      let result = await read(icimsNamed, { validator }, context);
      const named = new Set([...(result.kept ?? []), ...result.jobs.map((j) => j.jobId)]);
      expect(result.overCap ?? 0).toBe(n - 1 - visit - SITEMAP_ADAPTER_LIMITS.maxUrls);
      while (!result.complete) {
        expect(result.unsure).toBeUndefined();
        result = await read(icimsNamed, { cursor: result.next }, context);
        for (const id of [...(result.kept ?? []), ...result.jobs.map((j) => j.jobId)])
          named.add(id);
      }
      expect(result.unsure).toBeUndefined();
      // Saved: a sure, whole read.
      expect(result.validator).toMatch(/^sitemap:[0-9a-f]{32}:/);
      validator = result.validator as string;
      // The gone job is not named, so it closes by the normal rule; every other held job is.
      const gone = site.id(visit);
      expect(named.has(gone)).toBe(false);
      held.delete(gone);
      for (const id of held) expect(named.has(id)).toBe(true);
    }
  });

  it('keeps the round of re-reads moving on a quiet board answering "unchanged"', async () => {
    const site = bigSite(20);
    const held = Array.from({ length: 20 }, (_, i) => site.id(i));
    const first = await rereading.listJobs(icimsNamed, {}, ctx(serve(site.answers)));
    if ('unchanged' in first) throw new Error('Not a read');
    let validator = first.validator as string;
    const read = new Set<string>();
    const hours = SITEMAP_ADAPTER_LIMITS.rereadMs / 3_600_000;
    for (let hour = 1; hour <= hours; hour++) {
      const now = new Date(NOW.getTime() + hour * 3_600_000);
      const fetch = serve(site.answers);
      const result = await rereading.listJobs(
        icimsNamed,
        { validator },
        // The board's last complete read moves on at every visit, "unchanged" ones too.
        ctx(fetch, { now, heldOpen: holding(held), since: new Date(now.getTime() - 3_600_000) }),
      );
      for (const url of urls(fetch)) if (url.includes('/jobs/')) read.add(url);
      // An "unchanged" visit keeps the validator as it is.
      if (!('unchanged' in result)) validator = result.validator as string;
    }
    expect(read.size).toBe(20);
  });

  it('reads at most its sitemap files, and fails rather than read part of a list', async () => {
    const children = Array.from(
      { length: SITEMAP_ADAPTER_LIMITS.maxFiles },
      (_, i) => `<sitemap><loc>https://${ICIMS_HOST}/s${i}.xml</loc></sitemap>`,
    ).join('');
    const answers: Record<string, Answer> = {
      [`https://${ICIMS_HOST}/robots.txt`]: '',
      [`https://${ICIMS_HOST}/sitemap.xml`]: `<sitemapindex>${children}</sitemapindex>`,
    };
    for (let i = 0; i < SITEMAP_ADAPTER_LIMITS.maxFiles; i++) {
      answers[`https://${ICIMS_HOST}/s${i}.xml`] = '<urlset></urlset>';
    }
    const fetch = serve(answers);
    await expect(adapter.listJobs(icimsNamed, {}, ctx(fetch))).rejects.toThrow(FeedFormatError);
    expect(urls(fetch)).toHaveLength(1 + SITEMAP_ADAPTER_LIMITS.maxFiles);
  });

  it('follows one level of index; an index inside an index fails the visit, closing nothing', async () => {
    const fetch = serve({
      [`https://${ICIMS_HOST}/robots.txt`]: '',
      [`https://${ICIMS_HOST}/sitemap.xml`]: `<sitemapindex><sitemap><loc>https://${ICIMS_HOST}/inner.xml</loc></sitemap></sitemapindex>`,
      [`https://${ICIMS_HOST}/inner.xml`]: `<sitemapindex><sitemap><loc>https://${ICIMS_HOST}/deep.xml</loc></sitemap></sitemapindex>`,
    });
    await expect(adapter.listJobs(icimsNamed, {}, ctx(fetch))).rejects.toThrow(FeedFormatError);
    expect(urls(fetch)).not.toContain(`https://${ICIMS_HOST}/deep.xml`);
  });

  it('fails, rather than read part of a list, on an index sitemap it may not read', async () => {
    const index = (loc: string) =>
      `<sitemapindex><sitemap><loc>https://${JAZZ_HOST}/sitemap-jobs.xml</loc></sitemap><sitemap><loc>${loc}</loc></sitemap></sitemapindex>`;
    for (const loc of [
      `https://${JAZZ_HOST}/sitemap-more.xml.gz`,
      'https://elsewhere.example/sitemap.xml',
      `https://${JAZZ_HOST}/private/sitemap.xml`,
    ]) {
      const fetch = serve(
        jazzSite({
          [`https://${JAZZ_HOST}/robots.txt`]: 'User-agent: *\nDisallow: /private/',
          [`https://${JAZZ_HOST}/sitemap_index.xml`]: index(loc),
        }),
      );
      await expect(adapter.listJobs(jazzhr, {}, ctx(fetch)), loc).rejects.toThrow(FeedFormatError);
      expect(urls(fetch)).not.toContain(loc);
      expect(urls(fetch).some((u) => u.includes('/apply/'))).toBe(false);
    }
    // An index of compressed sitemaps only, too.
    const gz = serve(
      jazzSite({
        [`https://${JAZZ_HOST}/sitemap_index.xml`]: `<sitemapindex><sitemap><loc>https://${JAZZ_HOST}/a.xml.gz</loc></sitemap></sitemapindex>`,
      }),
    );
    await expect(adapter.listJobs(jazzhr, {}, ctx(gz))).rejects.toThrow(FeedFormatError);
  });

  it('reads an http address on its own host over https', async () => {
    const fetch = serve(icimsSite());
    await read(icims, {}, ctx(fetch));
    expect(urls(fetch)).toContain(ICIMS_1003);
    expect(urls(fetch).some((u) => u.startsWith('http:'))).toBe(false);
  });

  it('fails on a sitemap with entries but no job page, and on one mostly unreadable', async () => {
    const none = serve(
      icimsSite({
        [`https://${ICIMS_HOST}/sitemap.xml`]: `<urlset><url><loc>https://${ICIMS_HOST}/about</loc></url></urlset>`,
      }),
    );
    await expect(adapter.listJobs(icims, {}, ctx(none))).rejects.toThrow(FeedFormatError);
    const broken = `<urlset>${'<url><loc>https://x/&bogus;</loc></url>'.repeat(5)}<url><loc>${ICIMS_1001}</loc></url></urlset>`;
    const mostly = serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: broken }));
    await expect(adapter.listJobs(icims, {}, ctx(mostly))).rejects.toThrow(FeedFormatError);
    // A few: the read goes on, unsure.
    const few = `<urlset><url><loc>https://x/&bogus;</loc></url><url><loc>${ICIMS_1001}</loc></url></urlset>`;
    const result = await read(
      icims,
      {},
      ctx(serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: few }))),
    );
    expect(result).toMatchObject({ unsure: true, complete: true });
    // An empty list is a list: its jobs close, through the visit's guard.
    const empty = await read(
      icims,
      {},
      ctx(serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: '<urlset></urlset>' }))),
    );
    expect(empty).toMatchObject({ jobs: [], complete: true });
  });

  it('is blocked when robots.txt disallows every sitemap or every job page, before any', async () => {
    const sitemaps = serve(
      icimsSite({
        [`https://${ICIMS_HOST}/robots.txt`]: `User-agent: *\nDisallow: /sitemap\nSitemap: https://${ICIMS_HOST}/sitemap.xml`,
      }),
    );
    await expect(adapter.listJobs(icims, {}, ctx(sitemaps))).rejects.toThrow(BlockedByRobotsError);
    expect(urls(sitemaps)).toEqual([`https://${ICIMS_HOST}/robots.txt`]);
    const pages = serve(
      icimsSite({
        [`https://${ICIMS_HOST}/robots.txt`]: `User-agent: *\nDisallow: /jobs/\nSitemap: https://${ICIMS_HOST}/sitemap.xml`,
      }),
    );
    await expect(adapter.listJobs(icims, {}, ctx(pages))).rejects.toThrow(BlockedByRobotsError);
    expect(urls(pages).some((u) => u.includes('/jobs/'))).toBe(false);
  });

  it('counts every page read: a call ends at its pages, though they named no job', async () => {
    const site = bigSite(25);
    for (let i = 0; i < 25; i++) site.answers[site.loc(i)] = httpFail(404);
    const fetch = serve(site.answers);
    const first = await read(icimsNamed, {}, ctx(fetch));
    expect(first).toMatchObject({ jobs: [], skipped: 0, complete: false });
    expect(first.pagesRead).toBe(SITEMAP_ADAPTER_LIMITS.pagesPerCall);
    expect(urls(fetch).filter((u) => u.includes('/jobs/'))).toHaveLength(
      SITEMAP_ADAPTER_LIMITS.pagesPerCall,
    );
  });

  it('starts the list again when it changed between two runs of a visit', async () => {
    const site = bigSite(25);
    const first = await read(icimsNamed, {}, ctx(serve(site.answers)));
    const shorter = bigSite(20);
    // The next run (a new context) finds another list.
    const fetch = serve(shorter.answers);
    const next = await read(icimsNamed, { cursor: first.next }, ctx(fetch));
    expect(urls(fetch).filter((u) => u.includes('/jobs/'))[0]).toBe(shorter.loc(0));
    expect(next.next).toMatch(/^10\.20\./);
  });

  it('takes sitemaps only from the board or robots.txt, and fails with neither', async () => {
    const fetch = serve({ [`https://${PHENOM_HOST}/robots.txt`]: 'User-agent: *\nAllow: /\n' });
    await expect(adapter.listJobs(phenom, {}, ctx(fetch))).rejects.toThrow(FeedFormatError);
    expect(urls(fetch)).toEqual([`https://${PHENOM_HOST}/robots.txt`]);
    // robots.txt's sitemaps on another host are not ours either, and one of them leaves the
    // list in part: the board's row names the sitemap to read instead.
    for (const lines of [
      'Sitemap: https://cdn.other.example/sitemap.xml',
      `Sitemap: https://${PHENOM_HOST}/sitemap.xml\nSitemap: https://cdn.other.example/jobs.xml`,
      `Sitemap: https://${PHENOM_HOST}/sitemap.xml.gz`,
    ]) {
      const elsewhere = serve({ [`https://${PHENOM_HOST}/robots.txt`]: lines });
      await expect(adapter.listJobs(phenom, {}, ctx(elsewhere))).rejects.toThrow(FeedFormatError);
      expect(urls(elsewhere)).toEqual([`https://${PHENOM_HOST}/robots.txt`]);
    }
    // One sitemap of two that robots.txt disallows: part of a list.
    const disallowed = serve({
      [`https://${PHENOM_HOST}/robots.txt`]: `User-agent: *\nDisallow: /old.xml\nSitemap: https://${PHENOM_HOST}/sitemap.xml\nSitemap: https://${PHENOM_HOST}/old.xml`,
    });
    await expect(adapter.listJobs(phenom, {}, ctx(disallowed))).rejects.toThrow(FeedFormatError);
    expect(urls(disallowed)).toEqual([`https://${PHENOM_HOST}/robots.txt`]);
  });

  it('fails the row, loudly and not against the adapter, when every page is on another host (review round 1)', async () => {
    // The sitemap is served on the board's host but lists another host's pages (a `www.` row
    // for a bare host, a vanity domain): a row to fix, never a board that refuses us.
    const elsewhere = `<urlset><url><loc>https://jobs.acme.example/jobs/1001/sre/job</loc></url><url><loc>https://jobs.acme.example/jobs/1002/analyst/job</loc></url></urlset>`;
    const fetch = serve(icimsSite({ [`https://${ICIMS_HOST}/sitemap.xml`]: elsewhere }));
    const error = await adapter.listJobs(icims, {}, ctx(fetch)).catch((e: unknown) => e);
    // The visit maps a ForeignHostError that is not NeverReadError to `failed` (`invalid_url`),
    // logs it as an error naming the board, and counts nothing against the adapter.
    expect(error).toBeInstanceOf(OffHostSitemapError);
    expect(error).toBeInstanceOf(ForeignHostError);
    expect(error).not.toBeInstanceOf(NeverReadError);
    expect((error as Error).message).toContain('jobs.acme.example');
    expect((error as Error).message).toContain(ICIMS_HOST);
  });

  it('fails on a sitemap that moved to another host, or that is not there, closing nothing', async () => {
    const moved = serve(
      phenomSite({
        [`https://${PHENOM_HOST}/sitemap.xml`]: {
          url: 'https://other.example/sitemap.xml',
          text: fixture('sitemap-phenom.xml'),
        },
      }),
    );
    await expect(adapter.listJobs(phenom, {}, ctx(moved))).rejects.toThrow(FeedFormatError);
    const gone = httpFail(404);
    const missing = serve(phenomSite({ [`https://${PHENOM_HOST}/sitemap.xml`]: gone }));
    await expect(adapter.listJobs(phenom, {}, ctx(missing))).rejects.toBe(gone);
  });

  it('lets a robots.txt that says "not now" end the read', async () => {
    const busy = httpFail(429);
    const fetch = serve(phenomSite({ [`https://${PHENOM_HOST}/robots.txt`]: busy }));
    await expect(adapter.listJobs(phenom, {}, ctx(fetch))).rejects.toBe(busy);
  });
});

// ---------------------------------------------------------------------------------------------
// #463: each page's own memory, and the list read once a visit
// ---------------------------------------------------------------------------------------------

/** The board's page memory, as the visit keeps it from one visit to the next (#463). */
function memory(text?: string) {
  const kept = { text };
  return {
    pages: async () => kept.text,
    /** What a complete read gives the visit to save. */
    save(result: Awaited<ReturnType<SitemapAdapterRead>>) {
      if ('pages' in result && result.pages !== undefined) kept.text = result.pages;
    },
    get text() {
      return kept.text;
    },
  };
}
type SitemapAdapterRead = typeof adapter.listJobs;
const sitemapAt = `https://${ICIMS_HOST}/sitemap.xml`;
const jobPages = (fetch: ReturnType<typeof serve>) =>
  urls(fetch).filter((u) => u.includes('/jobs/1'));
/** A new list (another validator's hash), so no read answers "unchanged". */
const otherList = (validator: string | undefined) =>
  validator?.replace(/:[0-9a-f]{32}:/, `:${'0'.repeat(32)}:`);
const movedTo = (from: string, to: string) => fixture('sitemap-icims.xml').replace(from, to);

describe('each page’s own lastmod and read time (#463)', () => {
  it('gives a complete read’s page memory, and judges each page by its own date after it', async () => {
    const mem = memory();
    const first = await read(icims, {}, ctx(serve(icimsSite()), { pages: mem.pages }));
    mem.save(first);
    expect(mem.text).toBeDefined();
    // No validator at all (a close held back removes it) and no `since`: with no memory every
    // page would be read; with it, none whose lastmod has not moved.
    const fetch = serve(icimsSite());
    const result = await read(
      icims,
      {},
      ctx(fetch, { pages: mem.pages, heldOpen: holding([ID_1001]) }),
    );
    expect(jobPages(fetch)).toEqual([]);
    expect(result.kept).toEqual([ID_1001]);
    expect(result.unsure).toBeUndefined();
    // 1002's page moves: it alone is read.
    const moved = serve(
      icimsSite({
        [sitemapAt]: movedTo(
          '2026-12-03T10:30:00+00:00</lastmod>',
          '2026-12-07T10:30:00+00:00</lastmod>',
        ),
      }),
    );
    await read(icims, {}, ctx(moved, { pages: mem.pages, heldOpen: holding([ID_1001]) }));
    expect(jobPages(moved)).toEqual([ICIMS_1002]);
  });

  it('judges a page by its own date, not by a board-wide mark a later page set', async () => {
    const mem = memory();
    mem.save(await read(icims, {}, ctx(serve(icimsSite()), { pages: mem.pages })));
    // 1001's page goes back in time (a site's clock fixed): before any mark, yet not the date
    // read last time, so it is read.
    const back = serve(icimsSite({ [sitemapAt]: movedTo('2026-12-01T09:00', '2026-11-20T09:00') }));
    await read(icims, {}, ctx(back, { pages: mem.pages, heldOpen: holding([ID_1001]) }));
    expect(jobPages(back)).toEqual([ICIMS_1001]);
  });

  it('gives its page memory only with a complete read', async () => {
    const site = bigSite(25);
    const first = await read(icimsNamed, {}, ctx(serve(site.answers), { pages: memory().pages }));
    expect(first.complete).toBe(false);
    expect(first).not.toHaveProperty('pages');
  });

  it('reads with no memory as before when the file is not one it wrote', async () => {
    for (const text of ['not json', '{"v":2}', '{"v":1,"pages":{"x":["a"]}}', '[]']) {
      const fetch = serve(icimsSite());
      await read(icims, {}, ctx(fetch, { pages: memory(text).pages }));
      expect(jobPages(fetch)).toEqual([ICIMS_1003, ICIMS_1001, ICIMS_1002]);
    }
  });

  it('forgets the pages that left the list', async () => {
    const mem = memory();
    mem.save(await read(icims, {}, ctx(serve(icimsSite()), { pages: mem.pages })));
    const shorter = fixture('sitemap-icims.xml').replace(
      /<url>\s*<loc>[^<]*1001[\s\S]*?<\/url>/,
      '',
    );
    mem.save(
      await read(icims, {}, ctx(serve(icimsSite({ [sitemapAt]: shorter })), { pages: mem.pages })),
    );
    expect(mem.text).not.toContain(ID_1001);
    expect(mem.text).toContain(ID_1002);
  });
});

describe('pages that named no job (#463)', () => {
  const undated = fixture('sitemap-icims.xml').replace(/<lastmod>[^<]*<\/lastmod>/g, '');

  it('does not read again a page with no lastmod that named no job, until its turn', async () => {
    const mem = memory();
    const site = icimsSite({ [sitemapAt]: undated });
    const start = new Date(NOW.getTime() - SITEMAP_ADAPTER_LIMITS.rereadMs);
    const first = await rereading.listJobs(
      icims,
      {},
      ctx(serve(site), { now: start, pages: mem.pages }),
    );
    if ('unchanged' in first) throw new Error('Not a read');
    mem.save(first);
    // A day later: nothing to read (1001 is held and kept, the others named no job).
    const dayAfter = new Date(start.getTime() + 86_400_000);
    const next = serve(site);
    const result = await rereading.listJobs(
      icims,
      fromOf({ validator: otherList(first.validator) }),
      ctx(next, { now: dayAfter, pages: mem.pages, heldOpen: holding([ID_1001]), since: start }),
    );
    expect(jobPages(next)).toEqual([]);
    expect(result).toMatchObject({ kept: [ID_1001] });
    // A whole round later, every one is read again (the periodic check).
    const later = serve(site);
    await rereading.listJobs(
      icims,
      fromOf({ validator: otherList(first.validator) }),
      ctx(later, { pages: mem.pages, heldOpen: holding([ID_1001]), since: start }),
    );
    expect(jobPages(later).sort()).toEqual([ICIMS_1001, ICIMS_1002, ICIMS_1003].sort());
  });

  it('reads again in its turn the page of a job the catalog closed, though its lastmod has not moved', async () => {
    const mem = memory();
    const first = await rereading.listJobs(
      icims,
      {},
      ctx(serve(icimsSite()), { pages: mem.pages }),
    );
    if ('unchanged' in first) throw new Error('Not a read');
    mem.save(first);
    // 1001 was closed since (it is not held): its page is not asked for while its lastmod
    // stays, but it is read again in the round.
    const soon = serve(icimsSite());
    await rereading.listJobs(
      icims,
      fromOf({ validator: otherList(first.validator) }),
      ctx(soon, { now: new Date(NOW.getTime() + 3_600_000), pages: mem.pages, since: NOW }),
    );
    expect(jobPages(soon)).toEqual([]);
    const fetch = serve(icimsSite());
    const result = await rereading.listJobs(
      icims,
      fromOf({ validator: otherList(first.validator) }),
      ctx(fetch, {
        now: new Date(NOW.getTime() + SITEMAP_ADAPTER_LIMITS.rereadMs),
        pages: mem.pages,
        since: NOW,
      }),
    );
    expect(jobPages(fetch)).toContain(ICIMS_1001);
    expect('jobs' in result && result.jobs.map((j) => j.externalId)).toEqual(['1001']);
  });

  it('reads more than a visit’s pages of junk with no lastmod over a few visits, then none', async () => {
    const n = SITEMAP_ADAPTER_LIMITS.maxPagesPerVisit + 30;
    const loc = (i: number) => `https://${ICIMS_HOST}/jobs/${7000 + i}/junk-${i}/job`;
    const answers: Record<string, Answer> = {
      [`https://${ICIMS_HOST}/robots.txt`]: '',
      [sitemapAt]: `<urlset>${Array.from({ length: n }, (_, i) => `<url><loc>${loc(i)}</loc></url>`).join('')}</urlset>`,
    };
    for (let i = 0; i < n; i++) answers[loc(i)] = noPosting;
    const mem = memory();
    const reads: number[] = [];
    let validator: string | undefined;
    for (let visit = 0; visit < 3; visit++) {
      const fetch = serve(answers);
      const context = ctx(fetch, { pages: mem.pages });
      let result = await adapter.listJobs(icimsNamed, fromOf({ validator }), context);
      while (!('unchanged' in result) && !result.complete) {
        result = await adapter.listJobs(icimsNamed, fromOf({ cursor: result.next }), context);
      }
      if (!('unchanged' in result)) {
        mem.save(result);
        validator = result.validator;
      }
      reads.push(urls(fetch).filter((u) => u.includes('/junk-')).length);
    }
    expect(reads).toEqual([SITEMAP_ADAPTER_LIMITS.maxPagesPerVisit, 30, 0]);
  });
});

describe('a posting’s validThrough (#463)', () => {
  it('closes a held job whose remembered validThrough passed, without a request', async () => {
    const mem = memory();
    const first = await read(icims, {}, ctx(serve(icimsSite()), { pages: mem.pages }));
    mem.save(first);
    // The fixture's posting is valid through 2027-02-28: a visit after it, on the same list.
    const fetch = serve(icimsSite());
    const result = await adapter.listJobs(
      icims,
      fromOf({ validator: first.validator }),
      ctx(fetch, {
        now: new Date('2027-03-02T00:00Z'),
        pages: mem.pages,
        heldOpen: holding([ID_1001]),
      }),
    );
    // Not "unchanged": a held job is over.
    if ('unchanged' in result) throw new Error('Not a read');
    expect(jobPages(fetch)).toEqual([]);
    expect(result.kept ?? []).not.toContain(ID_1001);
    expect(result.jobs).toEqual([]);
    expect(result.complete).toBe(true);
    // Before that date, it is kept.
    const before = await read(
      icims,
      { validator: otherList(first.validator) },
      ctx(serve(icimsSite()), { pages: mem.pages, heldOpen: holding([ID_1001]) }),
    );
    expect(before.kept).toEqual([ID_1001]);
  });

  it('asks once for a held page past its validThrough when the sitemap gives it no lastmod', async () => {
    const undated = fixture('sitemap-icims.xml').replace(/<lastmod>[^<]*<\/lastmod>/g, '');
    const site = icimsSite({ [sitemapAt]: undated });
    const mem = memory();
    mem.save(await read(icims, {}, ctx(serve(site), { pages: mem.pages })));
    const fetch = serve(site);
    const result = await read(
      icims,
      {},
      ctx(fetch, {
        now: new Date('2027-03-02T00:00Z'),
        pages: mem.pages,
        heldOpen: holding([ID_1001]),
      }),
    );
    // Nothing says the page is the one read then: it is asked for (here it now says the job is
    // over, by its own date).
    expect(jobPages(fetch)).toEqual([ICIMS_1001]);
    expect(result.kept ?? []).not.toContain(ID_1001);
  });
});

describe('a close the guard held back (#463)', () => {
  it('asks again at the next visit for a held job whose page said 404, so one burst never closes it', async () => {
    const mem = memory();
    const site = icimsSite({ [ICIMS_1001]: httpFail(404) });
    const first = await read(
      icims,
      {},
      ctx(serve(site), { pages: mem.pages, heldOpen: holding([ID_1001]) }),
    );
    mem.save(first);
    // Not named: the visit closes it, or its guard holds the close back (the job stays open, and
    // the validator is removed).
    expect(first.kept ?? []).not.toContain(ID_1001);
    // Still held at the next visit (held back): its page is asked for again, though its lastmod
    // has not moved. Back, it is named; a second 404 confirms it.
    const later = { now: new Date(NOW.getTime() + 3_600_000), pages: mem.pages };
    const back = serve(icimsSite());
    const named = await read(icims, {}, ctx(back, { ...later, heldOpen: holding([ID_1001]) }));
    expect(jobPages(back)).toEqual([ICIMS_1001]);
    expect(named.jobs.map((j) => j.externalId)).toEqual(['1001']);
    const again = serve(site);
    const gone = await read(icims, {}, ctx(again, { ...later, heldOpen: holding([ID_1001]) }));
    expect(jobPages(again)).toEqual([ICIMS_1001]);
    expect(gone.kept ?? []).not.toContain(ID_1001);
    expect(gone.jobs).toEqual([]);
  });

  it('asks again for a held job whose posting had expired, too', async () => {
    const mem = memory();
    const expired = fixture('sitemap-icims-job.html').replace('2027-02-28T23:59', '2026-12-01');
    const site = icimsSite({ [ICIMS_1001]: expired });
    mem.save(
      await read(icims, {}, ctx(serve(site), { pages: mem.pages, heldOpen: holding([ID_1001]) })),
    );
    const fetch = serve(site);
    await read(icims, {}, ctx(fetch, { pages: mem.pages, heldOpen: holding([ID_1001]) }));
    expect(jobPages(fetch)).toEqual([ICIMS_1001]);
  });
});

describe('a page robots.txt keeps refusing (#463)', () => {
  it('keeps its held job once; refused again at the next visit, it is unreadable as before', async () => {
    const mem = memory();
    const refused = icimsSite({ [ICIMS_1001]: fetchFail('blocked_by_robots') });
    const held = { pages: mem.pages, heldOpen: holding([ID_1001]) };
    const first = await read(icims, {}, ctx(serve(refused), held));
    mem.save(first);
    expect(first.kept).toEqual([ID_1001]);
    expect(first.unsure).toBeUndefined();
    const second = await read(icims, {}, ctx(serve(refused), held));
    mem.save(second);
    // Not kept: unreadable, so the read is unsure and the close is held back, then settles at
    // the next full read that misses it.
    expect(second.kept ?? []).not.toContain(ID_1001);
    expect(second.unsure).toBe(true);
    expect(second.skipped).toBeGreaterThanOrEqual(1);
  });

  it('starts again after a read: a refusal after it is the first', async () => {
    const mem = memory();
    const refused = icimsSite({ [ICIMS_1001]: fetchFail('blocked_by_robots') });
    const held = { pages: mem.pages, heldOpen: holding([ID_1001]) };
    mem.save(await read(icims, {}, ctx(serve(refused), held)));
    // Read at the next visit (the visit's cache was refreshed).
    mem.save(await read(icims, {}, ctx(serve(icimsSite()), held)));
    // Moved, so it is asked again, and refused once more: a first refusal again.
    const moved = movedTo('2026-12-01T09:00', '2026-12-07T09:00');
    const third = await read(icims, {}, ctx(serve({ ...refused, [sitemapAt]: moved }), held));
    expect(third.kept).toEqual([ID_1001]);
    expect(third.unsure).toBeUndefined();
  });
});

describe('pages read again at the next visit (#463)', () => {
  it('asks again for every page a visit read, once its memory is forgotten', async () => {
    const mem = memory();
    const first = await read(icims, {}, ctx(serve(icimsSite()), { pages: mem.pages }));
    const text = forgetSitemapReads(first.pages as string, NOW.getTime());
    expect(text).toBeDefined();
    mem.save({ ...first, pages: text as string });
    // The lastmods have not moved, yet each page this visit read is asked for again.
    const fetch = serve(icimsSite());
    await read(icims, {}, ctx(fetch, { pages: mem.pages, heldOpen: holding([ID_1001]) }));
    expect(jobPages(fetch).sort()).toEqual([ICIMS_1001, ICIMS_1002, ICIMS_1003].sort());
    // Only the pages read at that time; and none of a memory it cannot read.
    expect(forgetSitemapReads(first.pages as string, NOW.getTime() - 1)).toBe(first.pages);
    expect(forgetSitemapReads('not json', NOW.getTime())).toBeUndefined();
  });
});

describe('the list read once a visit (#463)', () => {
  it('reads robots.txt and the sitemap in the first run only; the next runs take what it carried', async () => {
    const site = bigSite(25);
    const firstRun = ctx(serve(site.answers));
    const first = await read(icimsNamed, {}, firstRun);
    const carried = adapter.carry?.(firstRun);
    expect(carried).toBeDefined();
    const fetch = serve(site.answers);
    const second = await read(
      icimsNamed,
      { cursor: first.next },
      ctx(fetch, { carried: carried as string }),
    );
    expect(urls(fetch).some((u) => u.endsWith('robots.txt') || u.endsWith('sitemap.xml'))).toBe(
      false,
    );
    expect(second.jobs).toHaveLength(SITEMAP_ADAPTER_LIMITS.pagesPerCall);
    // The pages the first run read are not read again.
    expect(urls(fetch)).not.toContain(site.loc(0));
  });

  it('reads the list again when what was carried is not its own', async () => {
    const site = bigSite(25);
    const first = await read(icimsNamed, {}, ctx(serve(site.answers)));
    const jazz = ctx(serve(jazzSite()));
    await read(jazzhr, {}, jazz);
    for (const carried of [adapter.carry?.(jazz) as string, 'not json', '{"v":1,"board":"x"}']) {
      const fetch = serve(site.answers);
      await read(icimsNamed, { cursor: first.next }, ctx(fetch, { carried }));
      expect(urls(fetch)[0]).toBe(`https://${ICIMS_HOST}/robots.txt`);
    }
  });

  it('carries the pages it read, so the visit’s end remembers every run’s', async () => {
    const site = bigSite(15);
    const mem = memory();
    const firstRun = ctx(serve(site.answers), { pages: mem.pages });
    const first = await read(icimsNamed, {}, firstRun);
    const second = await read(
      icimsNamed,
      { cursor: first.next },
      ctx(serve(site.answers), { carried: adapter.carry?.(firstRun) as string }),
    );
    expect(second.complete).toBe(true);
    mem.save(second);
    for (let i = 0; i < 15; i++) expect(mem.text).toContain(site.id(i));
  });
});

describe('the sitemap’s own byte limit (#463)', () => {
  it('asks for a sitemap with its own limit, and fails the read on a larger one', async () => {
    const fetch = serve(icimsSite());
    await read(icims, {}, ctx(fetch));
    const asked = fetch.mock.calls.find(([url]) => url === sitemapAt);
    expect(asked?.[1]).toEqual({ maxBytes: SITEMAP_LIMITS.maxChars });
    const pageAsked = fetch.mock.calls.find(([url]) => url === ICIMS_1001);
    expect(pageAsked?.[1]).toBeUndefined();
    const large = serve(icimsSite({ [sitemapAt]: fetchFail('too_large') }));
    await expect(adapter.listJobs(icims, {}, ctx(large))).rejects.toThrow(FeedFormatError);
  });
});

describe('a page the visit’s cached robots.txt refuses (#463)', () => {
  it('keeps its held job, sure, and reads it next time', async () => {
    const mem = memory();
    const refused = serve(icimsSite({ [ICIMS_1001]: fetchFail('blocked_by_robots') }));
    const result = await read(
      icims,
      {},
      ctx(refused, { pages: mem.pages, heldOpen: holding([ID_1001]) }),
    );
    mem.save(result);
    expect(result.kept).toEqual([ID_1001]);
    expect(result.unsure).toBeUndefined();
    // Only 1002's page, which has no posting, is unreadable.
    expect(result.skipped).toBe(1);
    // Remembered as refused, not as read (review round 1).
    const stored = JSON.parse(mem.text as string) as { pages: Record<string, unknown> };
    expect(stored.pages[ID_1001]).toEqual([null, null, null, 0, NOW.getTime()]);
  });
});

describe('more than the cap of held jobs (#463)', () => {
  it('names every held job of a board that holds more than it keeps', async () => {
    const n = SITEMAP_ADAPTER_LIMITS.maxUrls + 40;
    const site = bigSite(n);
    const held = Array.from({ length: n }, (_, i) => site.id(i));
    const context = ctx(serve(site.answers), { heldOpen: holding(held) });
    let result = await read(
      icimsNamed,
      { validator: `sitemap:${'0'.repeat(32)}:${Date.UTC(2026, 10, 1, 0, n)}:0` },
      context,
    );
    const named = new Set([...(result.kept ?? []), ...result.jobs.map((j) => j.jobId)]);
    while (!result.complete) {
      result = await read(icimsNamed, { cursor: result.next }, context);
      for (const id of [...(result.kept ?? []), ...result.jobs.map((j) => j.jobId)]) named.add(id);
    }
    expect(result.unsure).toBeUndefined();
    expect(named.size).toBe(n);
  });
});

describe('one posting (#391)', () => {
  it('reads only the page a ref names, never as the whole list', async () => {
    const fetch = serve({ [ICIMS_1001]: fixture('sitemap-icims-job.html') });
    const result = await read(
      { ...icims, job: '/jobs/1001/site-reliability-engineer/job' },
      {},
      ctx(fetch),
    );
    expect(urls(fetch)).toEqual([ICIMS_1001]);
    expect(result).toMatchObject({ complete: false, skipped: 0 });
    expect(result.jobs.map((j) => j.externalId)).toEqual(['1001']);
    const none = serve({});
    const other = await read({ ...icims, job: '/about' }, {}, ctx(none));
    expect(other).toMatchObject({ jobs: [], complete: false });
    expect(none).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
// A board row
// ---------------------------------------------------------------------------------------------

describe('a board row (#391)', () => {
  it('names a board only when it is whole and safe', () => {
    expect(sitemapRef(icims)).toEqual(icims);
    expect(sitemapRef({ ...icims, host: 'acme.example' })).toBeUndefined();
    expect(sitemapRef({ ...jazzhr, host: 'acme.applytojob.com.evil.example' })).toBeUndefined();
    expect(sitemapRef({ ...phenom, host: '10.0.0.1' })).toBeUndefined();
    expect(sitemapRef({ ...phenom, host: 'localhost' })).toBeUndefined();
    expect(sitemapRef({ ...phenom, platform: 'workday' })).toBeUndefined();
    // Review round 1: a name every object has is no platform.
    for (const platform of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(sitemapRef({ ...phenom, platform })).toBeUndefined();
    }
    expect(sitemapRef({ ...phenom, sitemap: 'https://other.example/sitemap.xml' })).toBeUndefined();
    expect(sitemapRef({ ...phenom, sitemap: '//other.example/sitemap.xml' })).toBeUndefined();
    // An employer's own site says where its job pages are.
    const site = { ats: 'sitemap', host: 'www.acme.example', platform: 'site' };
    expect(sitemapRef(site)).toBeUndefined();
    expect(sitemapRef({ ...site, jobPath: '/careers/jobs/' })).toBeDefined();
    expect(() => adapter.host({ ...phenom, host: '127.0.0.1' } as BoardRef)).toThrow(TypeError);
  });

  it('takes a board’s review only with a real date that has come (#463)', () => {
    const own = { reviewedOn: '2026-12-01', termsUrl: `https://${PHENOM_HOST}/terms` };
    expect(sitemapRef({ ...phenom, ...own })).toBeDefined();
    // Terms on the employer's main site, or its parent company's: where they live is the
    // reviewer's call (review round 1), not a rule of the row.
    for (const terms of [
      'https://acme.example/legal/terms',
      'https://parent-group.example/terms',
    ]) {
      expect(sitemapRef({ ...phenom, ...own, termsUrl: terms }), terms).toBeDefined();
    }
    // A date that is no day of the calendar.
    expect(sitemapRef({ ...phenom, ...own, reviewedOn: '2026-13-45' })).toBeUndefined();
    // A review dated after today is not one yet.
    const at = new Date('2026-12-08T12:00:00Z');
    expect(sitemapReviewed({ phenom: { byBoard: true } }, { ...phenom, ...own }, at)).toBe(true);
    expect(
      sitemapReviewed(
        { phenom: { byBoard: true } },
        { ...phenom, ...own, reviewedOn: '2026-12-10' },
        at,
      ),
    ).toBe(false);
  });

  it('knows each platform’s job pages and their IDs', () => {
    expect(jobPageId(icims, '/jobs/1001/x/job')).toBe('1001');
    expect(jobPageId(icims, '/jobs/intro')).toBeUndefined();
    expect(jobPageId(jazzhr, '/apply/Xb7kP2qR9s/Writer')).toBe('Xb7kP2qR9s');
    expect(jobPageId(jazzhr, '/apply')).toBeUndefined();
    expect(jobPageId(phenom, '/us/en/job/R-1/Title')).toBe('R-1');
    expect(jobPageId(phenom, '/job/R-1')).toBe('R-1');
    expect(jobPageId(phenom, '/us/en/search-results')).toBeUndefined();
    const site: SitemapBoard = { ...phenom, platform: 'site', jobPath: '/careers/' };
    expect(jobPageId(site, '/careers/engineer-42')).toBe('/careers/engineer-42');
    expect(jobPageId(site, '/careers/')).toBeUndefined();
    expect(jobPageId(site, '/blog/post')).toBeUndefined();
    // On a folder's boundary: `/careers` is not a prefix of `/careersblog`.
    const bare: SitemapBoard = { ...site, jobPath: '/careers' };
    expect(jobPageId(bare, '/careers/engineer-42')).toBe('/careers/engineer-42');
    expect(jobPageId(bare, '/careersblog/post')).toBeUndefined();
    expect(jobPageId(bare, '/careers')).toBeUndefined();
  });

  it('declares no host on the never-read list', () => {
    for (const domain of NEVER_READ.flatMap((e) => e.domains)) {
      expect(adapter.hosts.some((p) => p.test(domain))).toBe(false);
      expect(adapter.hosts.some((p) => p.test(`careers.${domain}`))).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The sitemap reader
// ---------------------------------------------------------------------------------------------

describe('parseSitemap (#391)', () => {
  it('reads a plain list: addresses, CDATA, escapes and dates', () => {
    const map = parseSitemap(fixture('sitemap-jazzhr.xml'));
    expect(map.kind).toBe('urlset');
    expect(map.entries).toEqual([
      { loc: JAZZ_WRITER, lastmod: Date.UTC(2026, 11, 2) },
      { loc: JAZZ_WAREHOUSE, lastmod: Date.UTC(2026, 11, 4) },
      { loc: `https://${JAZZ_HOST}/apply` },
    ]);
    expect(parseSitemap(fixture('sitemap-icims.xml')).entries[1]?.loc).toBe(ICIMS_1002);
  });

  it('reads an index, without what a comment holds', () => {
    const map = parseSitemap(fixture('sitemap-jazzhr-index.xml'));
    expect(map.kind).toBe('index');
    expect(map.entries.map((e) => e.loc)).toEqual([`https://${JAZZ_HOST}/sitemap-jobs.xml`]);
  });

  it('reads no entry inside a comment, and no end of the list either', () => {
    const map = parseSitemap(
      '<urlset><!-- <url><loc>https://a.example/old</loc></url> --><url><loc>https://a.example/1</loc></url><!-- </urlset> --><url><loc>https://a.example/2</loc></url></urlset>',
    );
    expect(map.entries.map((e) => e.loc)).toEqual(['https://a.example/1', 'https://a.example/2']);
    // A comment's opening inside a CDATA section is data.
    const cdata = parseSitemap(
      '<urlset><url><loc><![CDATA[https://a.example/<!--x]]></loc></url><url><loc>https://a.example/2</loc></url></urlset>',
    );
    expect(cdata.entries.map((e) => e.loc)).toEqual([
      'https://a.example/<!--x',
      'https://a.example/2',
    ]);
  });

  it('refuses a comment or a CDATA section cut short, and the structure inside a CDATA', () => {
    for (const text of [
      '<urlset><url><loc>https://a.example/</loc></url><!-- </urlset>',
      '<urlset><url><loc><![CDATA[https://a.example/</loc></url></urlset>',
      '<urlset><url><loc><![CDATA[https://a.example/</url><url><loc>https://b.example/]]></loc></url></urlset>',
      '<urlset><url><loc><![CDATA[x</urlset>]]></loc></url></urlset>',
      '<sitemapindex><sitemap><loc><![CDATA[x</sitemap>]]></loc></sitemap></sitemapindex>',
    ]) {
      expect(() => parseSitemap(text), text).toThrow(FeedFormatError);
    }
  });

  it('strips many comments and CDATA sections in one pass (#463)', () => {
    const n = 45_000;
    const body = Array.from(
      { length: n },
      (_, i) =>
        `<!-- c${i} --><url><loc><![CDATA[https://${ICIMS_HOST}/jobs/${i}/x/job]]></loc></url>`,
    ).join('');
    const started = performance.now();
    const map = parseSitemap(`<urlset>${body}</urlset>`);
    // Linear: a quadratic pass over 90,000 sections would take minutes, not this.
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(map.entries).toHaveLength(n);
  });

  it('refuses a DTD: no entity is ever expanded, no external one ever read', () => {
    const laughs = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><urlset><url><loc>&lol2;</loc></url></urlset>`;
    const external = `<?xml version="1.0"?><!DOCTYPE urlset [<!ENTITY x SYSTEM "file:///etc/passwd">]><urlset><url><loc>&x;</loc></url></urlset>`;
    for (const text of [laughs, external])
      expect(() => parseSitemap(text)).toThrow(FeedFormatError);
  });

  it('drops an entry whose address uses an entity XML does not define', () => {
    const map = parseSitemap(
      '<urlset><url><loc>https://a.example/&nbsp;x</loc></url><url><loc>https://a.example/?a=1&b=2</loc></url><url><loc>https://a.example/&#x41;</loc></url></urlset>',
    );
    expect(map.entries.map((e) => e.loc)).toEqual([
      'https://a.example/?a=1&b=2',
      'https://a.example/A',
    ]);
    expect(map.dropped).toBe(1);
  });

  it('refuses a file too large before scanning it (a gzip bomb, once decompressed, among them)', () => {
    const big = `<urlset>${' '.repeat(SITEMAP_LIMITS.maxChars)}</urlset>`;
    expect(() => parseSitemap(big)).toThrow(FeedFormatError);
  });

  it('refuses what is not a whole sitemap', () => {
    for (const text of [
      '<!doctype html><html><body>Not here</body></html>',
      '{"urls":[]}',
      '<urlset><url><loc>https://a.example/</loc></url>',
      '\u001f\u008b\u0008\u0000compressed',
      '\u001f�\u0008\u0000compressed',
    ]) {
      expect(() => parseSitemap(text), text.slice(0, 20)).toThrow(FeedFormatError);
    }
  });

  it('refuses more entries than the protocol allows', () => {
    const many = `<urlset>${'<url><loc>https://a.example/</loc></url>'.repeat(SITEMAP_LIMITS.maxEntries + 1)}</urlset>`;
    expect(() => parseSitemap(many)).toThrow(FeedFormatError);
  });

  it('drops an address that is too long, and an entry too large to be one', () => {
    const long = `https://a.example/${'a'.repeat(SITEMAP_LIMITS.maxLocChars)}`;
    const huge = `<url><loc>https://a.example/</loc><x>${'a'.repeat(SITEMAP_LIMITS.maxEntryChars)}</x></url>`;
    const map = parseSitemap(`<urlset><url><loc>${long}</loc></url>${huge}</urlset>`);
    expect(map.entries).toEqual([]);
    expect(map.dropped).toBe(2);
  });

  it('reads W3C dates only', () => {
    expect(sitemapDate('2026-12-01')).toBe(Date.UTC(2026, 11, 1));
    expect(sitemapDate('2026-12-01T09:30:00+01:00')).toBe(Date.UTC(2026, 11, 1, 8, 30));
    expect(sitemapDate('2026-12-01T09:30Z')).toBe(Date.UTC(2026, 11, 1, 9, 30));
    for (const text of ['yesterday', '12/01/2026', '2026-13-45', undefined]) {
      expect(sitemapDate(text)).toBeUndefined();
    }
  });

  it('reads robots.txt’s Sitemap lines, up to a limit', () => {
    const robots =
      'User-agent: *\nSITEMAP: https://a.example/1.xml\r\n  sitemap:https://a.example/2.xml\nSitemap: https://a.example/3.xml';
    expect(robotsSitemaps(robots, 2)).toEqual([
      'https://a.example/1.xml',
      'https://a.example/2.xml',
    ]);
  });
});

describe('reading the jobs with the classifier changes no visit’s decision (#380)', () => {
  it.each(CASES)('$name, with pages kept from an earlier read and without', async (c) => {
    const whole = await read(c.ref, {}, ctx(serve(c.site())));
    expectSameDiffs(whole.jobs);
    // Pages kept (`kept`): the jobs read are fewer, and the decisions on them still the same.
    const held = await read(
      c.ref,
      {},
      ctx(serve(c.site()), { heldOpen: holding(c.jobs), since: NOW }),
    );
    if (held.jobs.length > 0) expectSameDiffs(held.jobs);
  });
});
