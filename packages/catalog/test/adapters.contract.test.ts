import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  ADAPTERS,
  type AdapterContext,
  type AdapterFetch,
  adapterById,
  adapterFor,
  adapterForUrl,
  ashby,
  type BoardRef,
  boardKey,
  FeedFormatError,
  ForeignHostError,
  gem,
  greenhouse,
  hostChecked,
  type ListedJob,
  lever,
  listValidator,
  NeverReadError,
  pinpoint,
  type SourceAdapter,
  teamtailor,
  workable,
  workday,
} from '../src/index.js';
// #396 and #397: built, not registered, so not exported: imported by path.
import { keka } from '../src/keka.js';
import { ORACLE_PAGE, oracle, oracleRequest } from '../src/oracle.js';
// #395: built, not registered, so not exported: imported by path.
import { personio } from '../src/personio.js';
// #392: built, not registered, so not exported: imported by path.
import { recruitee } from '../src/recruitee.js';
// #392: built, not registered, so not exported: imported by path.
import { rippling } from '../src/rippling.js';
// #397: built, not registered, so not exported: imported by path.
import { zohoRecruit } from '../src/zohorecruit.js';
import { expectSameDiffs } from './diff-parity.js';

/**
 * The contract every source adapter passes (#368, docs/flows/catalog.md), on recorded answers:
 * a list, paging, one posting, a changed format, and an empty board. A new adapter adds one
 * case here.
 */

const NOW = new Date('2026-12-06T12:00:00Z');
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

/** A fetch that answers only the given URLs, and records every request. */
function serve(answers: Record<string, string>) {
  const fetch = vi.fn<AdapterFetch>(async (url) => {
    const text = answers[url];
    if (text === undefined) throw new Error(`Unexpected request: ${url}`);
    return { url, text };
  });
  return fetch;
}

const ctx = (fetch: AdapterFetch, over: Partial<AdapterContext> = {}): AdapterContext => ({
  fetch,
  now: NOW,
  ...over,
});

const leverOne = JSON.parse(fixture('lever-page.json'))[0];
/** A full Lever page (50 jobs), so a next page follows. */
const leverFull = JSON.stringify(
  Array.from({ length: 50 }, (_, i) => ({
    ...leverOne,
    id: `6ed76ce8-4156-4b60-b120-${String(i).padStart(12, '0')}`,
  })),
);
const workdayOne = JSON.parse(fixture('workday-list.json')).jobPostings[0];
/** A full Workday page (20 of 45 jobs), so a next page follows. */
const workdayFull = JSON.stringify({
  total: 45,
  jobPostings: Array.from({ length: 20 }, (_, i) => ({
    ...workdayOne,
    externalPath: `/job/US-CA-Santa-Clara/Engineer_JR30000${String(i).padStart(2, '0')}`,
  })),
});

interface Case {
  adapter: SourceAdapter;
  /** A whole board. */
  ref: BoardRef;
  /** The board's list: its first request and the recorded answer. */
  list: { url: string; body: string };
  /** A full page and where the next one starts; none for a feed read in one call. */
  page?: { body: string; next: string; nextUrl: string };
  /** A link to one posting: the request it makes and the answer. */
  single: { ref: BoardRef; url: string; body: string };
  /** `readJob`: a listed job, the request it makes and the answer. None: the list has descriptions. */
  posting?: { job: ListedJob; url: string; body: string; unaddressable: ListedJob[] };
  empty: string;
  /** Gives a validator: one call reads the list, and the answer changes with every posting. */
  validates: boolean;
  /** What a feed that changed its format answers. */
  changed: string;
  key: string;
  host: string;
  /** A link on the board's public site. */
  link: string;
  /**
   * #392: built but not in the registry (Rippling, #395 Personio, #396 Oracle, #397 Zoho Recruit
   * and Keka: terms not reviewed yet; #392 Recruitee: its API needs a token from February 2027).
   */
  unregistered?: true;
}

const LEVER = '6ed76ce8-4156-4b60-b120-403538bd0001';
const ASHBY_JOB = '34413f8d-26bf-4bbc-8ade-eb309a0e0001';
const WORKDAY_PATH = 'IN-Bengaluru/Firmware-Engineer_JR2000002';
const WORKDAY_API = 'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External';
const GEM_API = 'https://api.gem.com/job_board/v0/acme/job_posts/';
const GEM_POST = 'am9icG9zdDoT1vWK_HLHh0uQeFulPEmT';
const RIPPLING_API = 'https://api.rippling.com/platform/api/ats/v1/board/acme/jobs';
const RIPPLING_JOB = 'b175beaa-c416-40c0-a1bb-6008d63a318a';
const TEAMTAILOR_RSS = (offset: number) =>
  `https://acme.teamtailor.com/jobs.rss?offset=${offset}&per_page=100`;
/** A full Teamtailor page (100 items), so a next page follows. */
const teamtailorFull = (() => {
  const page = fixture('teamtailor-page.xml');
  const item = /<item>[\s\S]*?<\/item>/.exec(page)?.[0] ?? '';
  const items = Array.from({ length: 100 }, (_, i) =>
    item.replace('/jobs/8848061-', `/jobs/${9000000 + i}-`),
  );
  return page.replace(/<item>[\s\S]*<\/item>/, items.join('\n'));
})();
const PINPOINT_API = 'https://acme.pinpointhq.com/postings.json';
const PINPOINT_POSTING = '6fc547ee-7139-41eb-92c8-add28d890001';
const PERSONIO_API = 'https://acme.jobs.personio.de/xml?language=en';
const ORACLE_REF = { ats: 'oracle', slug: 'acme.fa.us2.oraclecloud.com/CX_1' } as const;
/** A full Oracle page (25 of 45 jobs), so a next page follows. */
const oracleFull = (() => {
  const list = JSON.parse(fixture('oracle-list.json'));
  const [one] = list.items[0].requisitionList;
  list.items[0].TotalJobsCount = 45;
  list.items[0].requisitionList = Array.from({ length: ORACLE_PAGE }, (_, i) => ({
    ...one,
    Id: String(310000 + i),
  }));
  return JSON.stringify(list);
})();
const ZOHO_RSS = 'https://acme.zohorecruit.in/jobs/Careers/rss';
const KEKA_API = 'https://acme.keka.com/careers/api/jobs/default/active';
const RECRUITEE_API = 'https://acme.recruitee.com/api/offers/';

const CASES: Case[] = [
  {
    adapter: greenhouse,
    ref: { ats: 'greenhouse', slug: 'acme' },
    list: {
      url: 'https://boards-api.greenhouse.io/v1/boards/acme/jobs',
      body: fixture('greenhouse-list.json'),
    },
    single: {
      ref: { ats: 'greenhouse', slug: 'acme', job: '4001001' },
      url: 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/4001001',
      body: fixture('greenhouse-job.json'),
    },
    posting: {
      job: { jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/4001001', externalId: '4001001' },
      url: 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/4001001',
      body: fixture('greenhouse-job.json'),
      unaddressable: [
        { jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/4001001' },
        { jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/4001001', externalId: '' },
      ],
    },
    empty: '{"jobs":[],"meta":{"total":0}}',
    changed: '{"results":[]}',
    validates: true,
    key: 'greenhouse:acme',
    host: 'boards-api.greenhouse.io',
    link: 'https://job-boards.greenhouse.io/acme',
  },
  {
    adapter: lever,
    ref: { ats: 'lever', slug: 'acme', eu: false },
    list: {
      url: 'https://api.lever.co/v0/postings/acme?mode=json&limit=50&skip=0',
      body: fixture('lever-page.json'),
    },
    page: {
      body: leverFull,
      next: '50',
      nextUrl: 'https://api.lever.co/v0/postings/acme?mode=json&limit=50&skip=50',
    },
    single: {
      ref: { ats: 'lever', slug: 'acme', eu: false, job: LEVER },
      url: `https://api.lever.co/v0/postings/acme/${LEVER}?mode=json`,
      body: JSON.stringify(leverOne),
    },
    posting: {
      job: { jobUrl: `https://jobs.lever.co/acme/${LEVER}`, externalId: LEVER },
      url: `https://api.lever.co/v0/postings/acme/${LEVER}?mode=json`,
      body: JSON.stringify(leverOne),
      unaddressable: [
        { jobUrl: `https://jobs.lever.co/acme/${LEVER}` },
        { jobUrl: `https://jobs.lever.co/acme/${LEVER}`, externalId: '' },
      ],
    },
    empty: '[]',
    changed: '{"postings":[]}',
    validates: false,
    key: 'lever:acme',
    host: 'api.lever.co',
    link: 'https://jobs.lever.co/acme',
  },
  {
    adapter: ashby,
    ref: { ats: 'ashby', slug: 'acme' },
    list: {
      url: 'https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true',
      body: fixture('ashby-board.json'),
    },
    single: {
      ref: { ats: 'ashby', slug: 'acme', job: ASHBY_JOB },
      url: 'https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true',
      body: fixture('ashby-board.json'),
    },
    empty: '{"apiVersion":"1","jobs":[]}',
    changed: '{"apiVersion":"2","postings":[]}',
    validates: true,
    key: 'ashby:acme',
    host: 'api.ashbyhq.com',
    link: 'https://jobs.ashbyhq.com/acme',
  },
  {
    adapter: workable,
    ref: { ats: 'workable', slug: 'acme' },
    list: {
      url: 'https://apply.workable.com/api/v1/widget/accounts/acme',
      body: fixture('workable-board.json'),
    },
    single: {
      ref: { ats: 'workable', slug: 'acme', job: 'A1B2C3D4E5' },
      url: 'https://apply.workable.com/api/v2/accounts/acme/jobs/A1B2C3D4E5',
      body: fixture('workable-job.json'),
    },
    posting: {
      job: { jobUrl: 'https://apply.workable.com/acme/j/A1B2C3D4E5/', externalId: 'A1B2C3D4E5' },
      url: 'https://apply.workable.com/api/v2/accounts/acme/jobs/A1B2C3D4E5',
      body: fixture('workable-job.json'),
      unaddressable: [
        { jobUrl: 'https://apply.workable.com/acme/j/A1B2C3D4E5/' },
        { jobUrl: 'https://apply.workable.com/acme/j/A1B2C3D4E5/', externalId: '' },
      ],
    },
    empty: '{"name":"Acme","jobs":[]}',
    changed: '{"results":[]}',
    validates: false,
    key: 'workable:acme',
    host: 'apply.workable.com',
    link: 'https://apply.workable.com/acme/',
  },
  {
    adapter: workday,
    ref: { ats: 'workday', host: 'acme.wd5.myworkdayjobs.com', tenant: 'acme', site: 'External' },
    list: { url: `${WORKDAY_API}/jobs`, body: fixture('workday-list.json') },
    page: { body: workdayFull, next: '20', nextUrl: `${WORKDAY_API}/jobs` },
    single: {
      ref: {
        ats: 'workday',
        host: 'acme.wd5.myworkdayjobs.com',
        tenant: 'acme',
        site: 'External',
        job: WORKDAY_PATH,
      },
      url: `${WORKDAY_API}/job/IN-Bengaluru/Firmware-Engineer_JR2000002`,
      body: fixture('workday-job.json'),
    },
    posting: {
      job: { jobUrl: `https://acme.wd5.myworkdayjobs.com/External/job/${WORKDAY_PATH}` },
      url: `${WORKDAY_API}/job/IN-Bengaluru/Firmware-Engineer_JR2000002`,
      body: fixture('workday-job.json'),
      unaddressable: [
        // Another employer's host, and a link that is not one.
        { jobUrl: `https://other.wd5.myworkdayjobs.com/External/job/${WORKDAY_PATH}` },
        // The same host, another site.
        { jobUrl: `https://acme.wd5.myworkdayjobs.com/Other/job/${WORKDAY_PATH}` },
        { jobUrl: 'not a url' },
      ],
    },
    empty: '{"total":0,"jobPostings":[]}',
    changed: '{"jobs":[]}',
    validates: false,
    key: 'workday:acme.wd5.myworkdayjobs.com/external',
    host: 'acme.wd5.myworkdayjobs.com',
    link: 'https://acme.wd5.myworkdayjobs.com/en-US/External',
  },
  {
    // #392: one call, every post with its description and `updated_at`.
    adapter: gem,
    ref: { ats: 'gem', slug: 'acme' },
    list: { url: GEM_API, body: fixture('gem-board.json') },
    single: {
      ref: { ats: 'gem', slug: 'acme', job: GEM_POST },
      url: `${GEM_API}${GEM_POST}`,
      body: fixture('gem-job.json'),
    },
    empty: '[]',
    changed: '{"job_posts":[]}',
    validates: true,
    key: 'gem:acme',
    host: 'api.gem.com',
    link: 'https://jobs.gem.com/acme',
  },
  {
    // #392: one call, a row per job and place, without descriptions; one job has its own. Built
    // and tested here, but not registered until the maintainer has reviewed Rippling's terms.
    adapter: rippling,
    unregistered: true,
    ref: { ats: 'rippling', slug: 'acme' },
    list: { url: RIPPLING_API, body: fixture('rippling-list.json') },
    single: {
      ref: { ats: 'rippling', slug: 'acme', job: RIPPLING_JOB },
      url: `${RIPPLING_API}/${RIPPLING_JOB}`,
      body: fixture('rippling-job.json'),
    },
    posting: {
      job: {
        jobUrl: `https://ats.rippling.com/acme/jobs/${RIPPLING_JOB}`,
        externalId: RIPPLING_JOB,
      },
      url: `${RIPPLING_API}/${RIPPLING_JOB}`,
      body: fixture('rippling-job.json'),
      unaddressable: [
        { jobUrl: `https://ats.rippling.com/acme/jobs/${RIPPLING_JOB}` },
        { jobUrl: `https://ats.rippling.com/acme/jobs/${RIPPLING_JOB}`, externalId: '' },
      ],
    },
    empty: '[]',
    changed: '{"jobs":[]}',
    validates: false,
    key: 'rippling:acme',
    host: 'api.rippling.com',
    link: 'https://ats.rippling.com/acme/jobs',
  },
  {
    // #395: an RSS feed of 100 items a page, every item with its description.
    adapter: teamtailor,
    ref: { ats: 'teamtailor', slug: 'acme' },
    list: { url: TEAMTAILOR_RSS(0), body: fixture('teamtailor-page.xml') },
    page: { body: teamtailorFull, next: '100', nextUrl: TEAMTAILOR_RSS(100) },
    single: {
      ref: { ats: 'teamtailor', slug: 'acme', job: '8848061' },
      url: TEAMTAILOR_RSS(0),
      body: fixture('teamtailor-page.xml'),
    },
    empty: '<?xml version="1.0"?><rss version="2.0"><channel><title>Acme</title></channel></rss>',
    changed: '<?xml version="1.0"?><feed><entry><title>A job</title></entry></feed>',
    validates: true,
    key: 'teamtailor:acme',
    host: 'acme.teamtailor.com',
    link: 'https://acme.teamtailor.com/jobs',
  },
  {
    // #395: one call, every posting with its description, workplace, type and shown pay.
    adapter: pinpoint,
    ref: { ats: 'pinpoint', slug: 'acme' },
    list: { url: PINPOINT_API, body: fixture('pinpoint-postings.json') },
    single: {
      ref: { ats: 'pinpoint', slug: 'acme', job: PINPOINT_POSTING },
      url: PINPOINT_API,
      body: fixture('pinpoint-postings.json'),
    },
    empty: '{"data":[]}',
    changed: '{"postings":[]}',
    validates: true,
    key: 'pinpoint:acme',
    host: 'acme.pinpointhq.com',
    link: 'https://acme.pinpointhq.com/',
  },
  {
    // #395: one call, every position with its description. Built and tested here, but not
    // registered until the maintainer has reviewed Personio's terms.
    adapter: personio,
    unregistered: true,
    ref: { ats: 'personio', slug: 'acme' },
    list: { url: PERSONIO_API, body: fixture('personio-feed.xml') },
    single: {
      ref: { ats: 'personio', slug: 'acme', job: '2919711' },
      url: PERSONIO_API,
      body: fixture('personio-feed.xml'),
    },
    empty: '<?xml version="1.0" encoding="UTF-8"?>\n<workzag-jobs>\n</workzag-jobs>',
    changed: '<?xml version="1.0"?><jobs><job><title>A job</title></job></jobs>',
    validates: true,
    key: 'personio:acme',
    host: 'acme.jobs.personio.de',
    link: 'https://acme.jobs.personio.de/',
  },
  {
    // #396: 25 jobs a page without descriptions, and one job with its description. Built and
    // tested here, but not registered until the maintainer has reviewed it.
    adapter: oracle,
    unregistered: true,
    ref: ORACLE_REF,
    list: { url: oracleRequest(ORACLE_REF, 0).url, body: fixture('oracle-list.json') },
    page: { body: oracleFull, next: '25', nextUrl: oracleRequest(ORACLE_REF, 25).url },
    single: {
      ref: { ...ORACLE_REF, job: '300101' },
      url: oracleRequest({ ...ORACLE_REF, job: '300101' }).url,
      body: fixture('oracle-job.json'),
    },
    posting: {
      job: {
        jobUrl:
          'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/300101',
        externalId: '300101',
      },
      url: oracleRequest({ ...ORACLE_REF, job: '300101' }).url,
      body: fixture('oracle-job.json'),
      unaddressable: [
        {
          jobUrl:
            'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/300101',
        },
        { jobUrl: 'https://acme.fa.us2.oraclecloud.com/', externalId: '' },
        { jobUrl: 'https://acme.fa.us2.oraclecloud.com/', externalId: '300101,limit=999' },
      ],
    },
    empty: '{"items":[{"SiteNumber":"CX_1","TotalJobsCount":0,"requisitionList":[]}]}',
    changed: '{"items":[{"SiteNumber":"CX_1","requisitions":[]}]}',
    validates: false,
    key: 'oracle:acme.fa.us2.oraclecloud.com/cx_1',
    host: 'acme.fa.us2.oraclecloud.com',
    link: 'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions',
  },
  {
    // #397: one RSS answer, every item with its description. Built and tested here, but not
    // registered until the maintainer has reviewed Zoho's terms.
    adapter: zohoRecruit,
    unregistered: true,
    ref: { ats: 'zohorecruit', slug: 'acme.zohorecruit.in' },
    list: { url: ZOHO_RSS, body: fixture('zohorecruit-feed.xml') },
    single: {
      ref: { ats: 'zohorecruit', slug: 'acme.zohorecruit.in', job: '500100000000100002' },
      url: ZOHO_RSS,
      body: fixture('zohorecruit-feed.xml'),
    },
    empty:
      "<?xml version='1.0' encoding='utf-8'?><rss version='2.0'><channel><title>Acme</title></channel></rss>",
    changed: '<?xml version="1.0"?><feed><entry><title>A job</title></entry></feed>',
    validates: true,
    key: 'zohorecruit:acme.zohorecruit.in',
    host: 'acme.zohorecruit.in',
    link: 'https://acme.zohorecruit.in/jobs/Careers',
  },
  {
    // #397: one JSON answer, every job with its description. Built and tested here, but not
    // registered until the maintainer has reviewed Keka's terms.
    adapter: keka,
    unregistered: true,
    ref: { ats: 'keka', slug: 'acme' },
    list: { url: KEKA_API, body: fixture('keka-jobs.json') },
    single: {
      ref: { ats: 'keka', slug: 'acme', job: '900102' },
      url: KEKA_API,
      body: fixture('keka-jobs.json'),
    },
    empty: '[]',
    changed: '{"jobs":[]}',
    validates: true,
    key: 'keka:acme',
    host: 'acme.keka.com',
    link: 'https://acme.keka.com/careers/',
  },
  {
    // #392: one JSON answer, every offer with its description. Built and tested here, but not
    // registered: its careers API needs each company's own token from 10 February 2027.
    adapter: recruitee,
    unregistered: true,
    ref: { ats: 'recruitee', slug: 'acme' },
    list: { url: RECRUITEE_API, body: fixture('recruitee-offers.json') },
    single: {
      ref: { ats: 'recruitee', slug: 'acme', job: 'product-designer' },
      url: RECRUITEE_API,
      body: fixture('recruitee-offers.json'),
    },
    empty: '{"offers":[]}',
    changed: '{"jobs":[]}',
    validates: true,
    key: 'recruitee:acme',
    host: 'acme.recruitee.com',
    link: 'https://acme.recruitee.com/',
  },
];

describe('the registry', () => {
  it('has every adapter once, and each case here', () => {
    const ids = ADAPTERS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    // #391: the sitemap adapter reads pages, not a feed: its contract is in sitemap.test.ts.
    expect(
      [...CASES.filter((c) => !c.unregistered).map((c) => c.adapter.id), 'sitemap'].sort(),
    ).toEqual([...ids].sort());
    // A built adapter that is not registered is reached by nothing that runs.
    for (const c of CASES.filter((c) => c.unregistered)) {
      expect(adapterById(c.adapter.id)).toBeUndefined();
      expect(adapterForUrl(new URL(c.link))).toBeUndefined();
      expect(() => adapterFor(c.ref)).toThrow(TypeError);
    }
    for (const adapter of ADAPTERS) expect(adapterById(adapter.id)).toBe(adapter);
    expect(adapterById('smartrecruiters')).toBeUndefined();
  });
});

describe.each(CASES)('$adapter.id adapter', (c) => {
  const { adapter } = c;

  it('declares its family, a gap, and where its terms are', () => {
    expect(adapter.family).toBe('feed');
    expect(adapter.policy.minGapMs).toBeGreaterThanOrEqual(1_000);
    expect(adapter.policy.termsUrl).toMatch(/^https:\/\//);
    // A review date only once someone read the terms: an unregistered adapter claims none.
    if (c.unregistered) expect(adapter.policy.reviewedOn).toBe('');
    else expect(adapter.policy.reviewedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // A list without descriptions needs a way to read one posting.
    if (!adapter.supports.descriptionInList) expect(adapter.readJob).toBeDefined();
  });

  it('knows its own links, the board key and the lane', () => {
    expect(adapter.boardFromUrl(new URL(c.link))).toMatchObject(c.ref);
    if (!c.unregistered) {
      expect(adapterForUrl(new URL(c.link))).toEqual({
        adapter,
        ref: expect.objectContaining(c.ref),
      });
      expect(adapterFor(c.ref)).toBe(adapter);
    }
    expect(adapter.boardKey(c.ref)).toBe(c.key);
    expect(adapter.host(c.ref)).toBe(c.host);
    expect(adapter.hosts.some((h) => h.test(adapter.host(c.ref)))).toBe(true);
    for (const other of CASES.filter((o) => o.adapter !== adapter)) {
      expect(adapter.boardFromUrl(new URL(other.link))).toBeUndefined();
      expect(() => adapter.boardKey(other.ref)).toThrow(TypeError);
    }
  });

  it('reads a list: its jobs, keyed by the board, and the end of the list', async () => {
    const fetch = serve({ [c.list.url]: c.list.body });
    const result = await adapter.listJobs(c.ref, {}, ctx(fetch));
    if ('unchanged' in result) throw new Error('A first read is never unchanged');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe(c.list.url);
    expect(result.jobs.length).toBeGreaterThan(0);
    expect(result.complete).toBe(true);
    expect(result.next).toBeUndefined();
    for (const job of result.jobs) {
      expect(job.method).toBe('ats_feed');
      expect(job.title).not.toBe('');
      // A listing without a posting ID is keyed by its link instead (0008).
      if (job.externalId !== undefined)
        expect(job.dedupeKey.startsWith(`ats:${c.key}:`)).toBe(true);
    }
  });

  it("builds job IDs from the caller's key when it gives one (the per-person crawl)", async () => {
    const fetch = serve({ [c.list.url]: c.list.body });
    const result = await adapter.listJobs(c.ref, {}, ctx(fetch, { companyKey: 'legacy:key' }));
    if ('unchanged' in result) throw new Error('A first read is never unchanged');
    const keyed = result.jobs.filter((job) => job.externalId !== undefined);
    expect(keyed.length).toBeGreaterThan(0);
    for (const job of keyed) expect(job.dedupeKey.startsWith('ats:legacy:key:')).toBe(true);
  });

  // A feed read in one call (Greenhouse, Ashby, Workable) has no pages: the list test above
  // shows it never gives a cursor.
  it.skipIf(c.page === undefined)(
    'pages: a full page gives the next cursor, and the cursor is where the next read starts',
    async () => {
      if (c.page === undefined) return;
      const first = await adapter.listJobs(c.ref, {}, ctx(serve({ [c.list.url]: c.page.body })));
      if ('unchanged' in first) throw new Error('A paged feed is never unchanged');
      expect(first.next).toBe(c.page.next);
      expect(first.complete).toBe(false);
      expect(first.validator).toBeUndefined();
      const fetch = serve({ [c.page.nextUrl]: c.empty });
      const next = await adapter.listJobs(c.ref, { cursor: c.page.next }, ctx(fetch));
      if ('unchanged' in next) throw new Error('A paged feed is never unchanged');
      expect(fetch.mock.calls[0]?.[0]).toBe(c.page.nextUrl);
      expect(next.complete).toBe(true);
      await expect(adapter.listJobs(c.ref, { cursor: 'x' }, ctx(fetch))).rejects.toThrow(
        RangeError,
      );
    },
  );

  it('reads one posting when a link names one', async () => {
    const fetch = serve({ [c.single.url]: c.single.body });
    const result = await adapter.listJobs(c.single.ref, {}, ctx(fetch));
    if ('unchanged' in result) throw new Error('One posting is never unchanged');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([c.single.url]);
    expect(result.jobs).toHaveLength(1);
    expect(result.validator).toBeUndefined();
    // One posting is never the whole list: nothing may be closed after it.
    expect(result.complete).toBe(false);
  });

  it('reads one listed job with its description, or says it cannot', async () => {
    if (c.posting === undefined) {
      expect(adapter.readJob).toBeUndefined();
      expect(adapter.supports.descriptionInList).toBe(true);
      return;
    }
    const readJob = adapter.readJob;
    if (readJob === undefined) throw new Error('readJob is missing');
    const fetch = serve({ [c.posting.url]: c.posting.body });
    const job = await readJob(c.ref, c.posting.job, ctx(fetch));
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([c.posting.url]);
    expect(job?.description).toBeTruthy();
    for (const listed of c.posting.unaddressable) {
      const none = serve({});
      expect(await readJob(c.ref, listed, ctx(none))).toBeUndefined();
      expect(none).not.toHaveBeenCalled();
    }
  });

  it('fails as a whole on a feed that changed its format', async () => {
    const fetch = serve({ [c.list.url]: c.changed });
    await expect(adapter.listJobs(c.ref, {}, ctx(fetch))).rejects.toThrow(FeedFormatError);
    const broken = serve({ [c.list.url]: 'not json' });
    await expect(adapter.listJobs(c.ref, {}, ctx(broken))).rejects.toThrow(FeedFormatError);
  });

  it("passes the fetcher's errors on unchanged, for the visit to sort (not now, blocked, failed)", async () => {
    // A 429 or 503 is "not now", a 403 or a challenge "blocked", a 404 a failed visit: the
    // visit worker reads that from the fetcher's own error, so no adapter may wrap or swallow it.
    const refused = new Error('HTTP 429');
    const fetch = vi.fn<AdapterFetch>(async () => {
      throw refused;
    });
    await expect(adapter.listJobs(c.ref, {}, ctx(fetch))).rejects.toBe(refused);
    await expect(adapter.listJobs(c.single.ref, {}, ctx(fetch))).rejects.toBe(refused);
    if (c.posting !== undefined && adapter.readJob !== undefined) {
      await expect(adapter.readJob(c.ref, c.posting.job, ctx(fetch))).rejects.toBe(refused);
    }
  });

  it('reads an empty board as complete, with no jobs', async () => {
    const result = await adapter.listJobs(c.ref, {}, ctx(serve({ [c.list.url]: c.empty })));
    if ('unchanged' in result) throw new Error('A first read is never unchanged');
    expect(result.jobs).toEqual([]);
    expect(result.complete).toBe(true);
  });

  it('answers "unchanged" for the same complete list, only where the answer shows every edit', async () => {
    const fetch = serve({ [c.list.url]: c.list.body });
    const first = await adapter.listJobs(c.ref, {}, ctx(fetch));
    if ('unchanged' in first) throw new Error('A first read is never unchanged');
    if (!c.validates) {
      expect(first.validator).toBeUndefined();
      expect(await adapter.listJobs(c.ref, { validator: 'list:x' }, ctx(fetch))).not.toEqual({
        unchanged: true,
      });
      return;
    }
    const validator = first.validator;
    if (validator === undefined) throw new Error('A complete list has a validator');
    expect(validator).toMatch(/^list:[0-9a-f]{32}$/);
    const again = await adapter.listJobs(c.ref, { validator }, ctx(fetch));
    expect(again).toEqual({ unchanged: true });
    // Another list (an empty one here) is not unchanged, and gives its own validator.
    const other = await adapter.listJobs(
      c.ref,
      { validator },
      ctx(serve({ [c.list.url]: c.empty })),
    );
    if ('unchanged' in other) throw new Error('A changed list is not unchanged');
    expect(other.validator).not.toBe(validator);
  });
});

describe('#397 review: a departed Keka tenant, and validators from the parsed jobs', () => {
  const ref: BoardRef = { ats: 'keka', slug: 'acme' };
  const gone = (url: string, text = '<html><body>Tenant not found</body></html>') =>
    vi.fn<AdapterFetch>(async () => ({ url, text }));

  it('refuses the board, not the adapter, when the list redirects to TenantNotFound.html', async () => {
    // A board-level refusal (`blocked`, never_read, `formatFailure: false`): it never counts
    // toward the adapter's trip, as a changed format (`FeedFormatError`) would.
    for (const url of [
      'https://acme.keka.com/careers/Content/TenantNotFound.html',
      'https://acme.keka.com/careers/content/tenantnotfound.HTML?x=1',
    ]) {
      const result = keka.listJobs(ref, {}, ctx(gone(url)));
      await expect(result).rejects.toThrow(NeverReadError);
      await expect(keka.listJobs(ref, {}, ctx(gone(url)))).rejects.not.toThrow(FeedFormatError);
    }
  });

  it('reads the final address only, never the body, and only its last segment', async () => {
    const list = 'https://acme.keka.com/careers/api/jobs/default/active';
    // The body names the page, the address does not: a changed format, as before.
    await expect(
      keka.listJobs(ref, {}, ctx(gone(list, '<a href="/TenantNotFound.html">x</a>'))),
    ).rejects.toThrow(FeedFormatError);
    await expect(
      keka.listJobs(
        ref,
        {},
        ctx(gone('https://acme.keka.com/careers/TenantNotFound.html/more', '<html></html>')),
      ),
    ).rejects.toThrow(FeedFormatError);
  });

  it('gives Zoho Recruit and Keka a validator that ignores what changes with no job', async () => {
    const zohoRef: BoardRef = { ats: 'zohorecruit', slug: 'acme.zohorecruit.in' };
    const zoho = fixture('zohorecruit-feed.xml');
    const zohoUrl = 'https://acme.zohorecruit.in/jobs/Careers/rss';
    const first = await zohoRecruit.listJobs(zohoRef, {}, ctx(serve({ [zohoUrl]: zoho })));
    if ('unchanged' in first) throw new Error('A first read is never unchanged');
    expect(first.validator).toMatch(/^list:[0-9a-f]{32}$/);
    // The channel's own time (when the feed was built) moves: still unchanged.
    const rebuilt = zoho.replace('Mon, 07 Dec 2026 10:00:13 IST', 'Thu, 10 Dec 2026 09:00:00 IST');
    expect(rebuilt).not.toBe(zoho);
    expect(
      await zohoRecruit.listJobs(
        zohoRef,
        { validator: first.validator as string },
        ctx(serve({ [zohoUrl]: rebuilt })),
      ),
    ).toEqual({ unchanged: true });
    // A description edited: changed.
    const edited = zoho.replace('Test what we ship.', 'Test what we ship, and more.');
    expect(
      await zohoRecruit.listJobs(
        zohoRef,
        { validator: first.validator as string },
        ctx(serve({ [zohoUrl]: edited })),
      ),
    ).not.toEqual({ unchanged: true });

    const kekaUrl = 'https://acme.keka.com/careers/api/jobs/default/active';
    const jobs = fixture('keka-jobs.json');
    const one = await keka.listJobs(ref, {}, ctx(serve({ [kekaUrl]: jobs })));
    if ('unchanged' in one) throw new Error('A first read is never unchanged');
    // A day later only `publishedSinceDays` has moved: unchanged.
    const later = jobs.replace(
      /"publishedSinceDays": (\d+)/g,
      (_m, n) => `"publishedSinceDays": ${Number(n) + 1}`,
    );
    expect(later).not.toBe(jobs);
    expect(
      await keka.listJobs(
        ref,
        { validator: one.validator as string },
        ctx(serve({ [kekaUrl]: later })),
      ),
    ).toEqual({ unchanged: true });
    const retitled = jobs.replace('"Support Engineer"', '"Support Lead"');
    expect(
      await keka.listJobs(
        ref,
        { validator: one.validator as string },
        ctx(serve({ [kekaUrl]: retitled })),
      ),
    ).not.toEqual({ unchanged: true });
  });

  it("leaves every other adapter's validator a hash of its whole answer", async () => {
    for (const c of CASES.filter(
      (c) => c.validates && !['zohorecruit', 'keka', 'recruitee'].includes(c.adapter.id),
    )) {
      const result = await c.adapter.listJobs(c.ref, {}, ctx(serve({ [c.list.url]: c.list.body })));
      if ('unchanged' in result) throw new Error('A first read is never unchanged');
      expect(result.validator).toBe(listValidator(c.list.body));
    }
  });
});

describe('the validator', () => {
  it('changes when only a posting the list carries no description for was edited', async () => {
    const list = JSON.parse(fixture('greenhouse-list.json'));
    const url = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs';
    const ref: BoardRef = { ats: 'greenhouse', slug: 'acme' };
    const first = await greenhouse.listJobs(ref, {}, ctx(serve({ [url]: JSON.stringify(list) })));
    if ('unchanged' in first || first.validator === undefined) throw new Error('No validator');
    // The description was edited: only the posting's own revision moves.
    list.jobs[0].updated_at = '2026-12-06T09:00:00-05:00';
    const edited = await greenhouse.listJobs(
      ref,
      { validator: first.validator },
      ctx(serve({ [url]: JSON.stringify(list) })),
    );
    expect('unchanged' in edited).toBe(false);
  });
});

describe('host checks', () => {
  it('refuses a host the adapter does not declare, before any request', async () => {
    const fetch = serve({});
    const ref: BoardRef = { ats: 'workday', host: 'internal.example', tenant: 'acme', site: 'X' };
    await expect(workday.listJobs(ref, {}, ctx(fetch))).rejects.toThrow(ForeignHostError);
    const checked = hostChecked(greenhouse, fetch);
    await expect(checked('https://example.com/feed')).rejects.toThrow(ForeignHostError);
    await expect(checked('not a url')).rejects.toThrow(ForeignHostError);
    await expect(checked('http://boards-api.greenhouse.io/v1/boards/acme/jobs')).rejects.toThrow(
      ForeignHostError,
    );
    await expect(
      checked('https://boards-api.greenhouse.io:8443/v1/boards/acme/jobs'),
    ).rejects.toThrow(ForeignHostError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('lets each declared host through', async () => {
    const fetch = serve({ 'https://api.eu.lever.co/v0/postings/acme?mode=json': '[]' });
    await expect(
      hostChecked(lever, fetch)('https://api.eu.lever.co/v0/postings/acme?mode=json'),
    ).resolves.toMatchObject({ text: '[]' });
  });
});

describe("Workday's catalog key (0034)", () => {
  const shared: BoardRef = {
    ats: 'workday',
    host: 'wd3.myworkdaysite.com',
    tenant: 'Acme',
    site: 'External',
  };

  it('adds the tenant on the shared host, where it is what names the employer', () => {
    expect(workday.boardKey(shared)).toBe('workday:wd3.myworkdaysite.com/acme/external');
    expect(workday.boardKey({ ...shared, tenant: 'globex' })).not.toBe(workday.boardKey(shared));
    expect(workday.host(shared)).toBe('wd3.myworkdaysite.com');
  });

  it("keeps today's key where the host names the employer, and never changes boardKey()", () => {
    const own: BoardRef = {
      ats: 'workday',
      host: 'acme.wd5.myworkdayjobs.com',
      tenant: 'acme',
      site: 'External',
    };
    expect(workday.boardKey(own)).toBe(boardKey(own));
    // The per-person key on the shared host is today's, without the tenant (#400).
    expect(boardKey(shared)).toBe('workday:wd3.myworkdaysite.com/external');
  });
});

describe('reading the jobs with the classifier changes no visit’s decision (#380)', () => {
  it.each(CASES)('$adapter.id', async (c) => {
    const result = await c.adapter.listJobs(c.ref, {}, ctx(serve({ [c.list.url]: c.list.body })));
    if ('unchanged' in result) throw new Error('A first read is never unchanged');
    expectSameDiffs(result.jobs);
  });

  // The visit stores a text list's validator as `r<readers' version>|<validator>` and trusts only
  // that shape (`trustedValidator` in the worker): a feed's own must never look like one.
  const withText = CASES.filter((c) => c.adapter.supports.descriptionInList);
  it.each(withText)(
    '$adapter.id: its list carries text, and its validator is a list hash',
    async (c) => {
      expect(c.adapter.family).toBe('feed');
      const result = await c.adapter.listJobs(c.ref, {}, ctx(serve({ [c.list.url]: c.list.body })));
      if ('unchanged' in result) throw new Error('A first read is never unchanged');
      if (result.validator !== undefined) {
        expect(result.validator).toMatch(/^list:[0-9a-f]{32}$/);
        expect(result.validator).not.toMatch(/^r\d+\|/);
      }
    },
  );

  it('covers Teamtailor, Pinpoint, Zoho Recruit and Keka, which validate a list that carries text', async () => {
    expect(withText.map((c) => c.adapter.id)).toEqual(
      expect.arrayContaining([
        'teamtailor',
        'pinpoint',
        'personio',
        'zohorecruit',
        'keka',
        'ashby',
        'gem',
      ]),
    );
    for (const id of ['teamtailor', 'pinpoint', 'zohorecruit', 'keka']) {
      const c = CASES.find((one) => one.adapter.id === id) as (typeof CASES)[number];
      const result = await c.adapter.listJobs(c.ref, {}, ctx(serve({ [c.list.url]: c.list.body })));
      expect('validator' in result && result.validator).toMatch(/^list:[0-9a-f]{32}$/);
    }
  });
});
