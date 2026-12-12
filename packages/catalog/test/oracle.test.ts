import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  type AdapterFetch,
  adapterForUrl,
  boardFromHtml,
  boardFromUrl,
  FeedFormatError,
  linkTarget,
} from '../src/index.js';
import {
  ORACLE_HOST,
  ORACLE_MAX_JOBS,
  ORACLE_PAGE,
  oracle,
  oracleBoardFromUrl,
  oracleRequest,
  parseOracle,
} from '../src/oracle.js';

/**
 * #396: Oracle Recruiting Cloud's links, and what its career site's list and job resources
 * become. The fixtures keep the shapes of real answers (2026-12-10), trimmed and written for the
 * tests under the name `acme`; the contract suite (adapters.contract.test.ts) checks the rest.
 * Built, not registered: nothing that runs reaches it while it waits on a permission request.
 */

const NOW = new Date('2026-12-10T12:00:00Z');
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const HOST = 'acme.fa.us2.oraclecloud.com';
const SLUG = `${HOST}/CX_1`;
const ref = { ats: 'oracle' as const, slug: SLUG };
const read = (body: string, offset = 0, job?: string) =>
  parseOracle({ ...ref, ...(job ? { job } : {}) }, body, offset, NOW, `oracle:${SLUG}`);
const listOf = (requisitions: unknown[], total?: number) =>
  JSON.stringify({
    items: [
      {
        SiteNumber: 'CX_1',
        ...(total !== undefined ? { TotalJobsCount: total } : {}),
        requisitionList: requisitions,
      },
    ],
  });
const requisition = (id: number) => ({
  Id: String(id),
  Title: `Engineer ${id}`,
  PostedDate: '2026-12-01',
  PrimaryLocation: 'Austin, TX, United States',
  PrimaryLocationCountry: 'US',
});
const full = (from: number, total?: number) =>
  listOf(
    Array.from({ length: ORACLE_PAGE }, (_, i) => requisition(from + i)),
    total,
  );

describe("Oracle's site number: one case for the key, the request and the check (review round 1)", () => {
  it('reads a site number written in lowercase as the site it is', () => {
    const lower = oracleBoardFromUrl(
      new URL(`https://${HOST}/hcmUI/CandidateExperience/en/sites/cx_1/requisitions`),
    );
    expect(lower).toEqual({ ats: 'oracle', slug: SLUG });
    // A row written by hand in lowercase asks for the same site, and takes the same answer.
    const row = { ats: 'oracle' as const, slug: `${HOST}/cx_1` };
    expect(oracleRequest(row).url).toBe(oracleRequest(ref).url);
    expect(oracle.boardKey(row)).toBe(oracle.boardKey(ref));
    const { jobs } = parseOracle(row, listOf([requisition(1)], 1), 0, NOW, `oracle:${SLUG}`);
    expect(jobs.map((j) => j.jobUrl)).toEqual([
      `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1`,
    ]);
  });
});

describe("Oracle's links", () => {
  it.each([
    [`https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/requisitions`, { slug: SLUG }],
    [`https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1`, { slug: SLUG }],
    [
      `https://ACME.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/300101?utm_source=x`,
      { slug: SLUG, job: '300101' },
    ],
    [
      `https://${HOST}/hcmUI/CandidateExperience/fr-FR/sites/CX_1/requisitions/preview/300101`,
      { slug: SLUG, job: '300101' },
    ],
    [`https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/not-a-number`, { slug: SLUG }],
    [
      'https://acme-xyz.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/requisitions',
      { slug: 'acme-xyz.fa.ocs.oraclecloud.com/CX' },
    ],
  ])('%s', (url, expected) => {
    expect(oracleBoardFromUrl(new URL(url))).toEqual({ ats: 'oracle', ...expected });
    expect(oracle.boardFromUrl(new URL(url))).toEqual({ ats: 'oracle', ...expected });
  });

  it.each([
    `https://${HOST}/`,
    `https://${HOST}/hcmUI/faces/FuseWelcome`,
    `https://${HOST}/hcmRestApi/resources/latest/recruitingCEJobRequisitions`,
    `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1,limit=999/requisitions`,
    'https://acme.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1',
    'https://a.b.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1',
    'https://acme.fa.us2.oraclecloud.com.example.com/hcmUI/CandidateExperience/en/sites/CX_1',
    'https://careers.oracle.com/jobs/',
  ])('names no board: %s', (url) => {
    expect(oracleBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it('calls only the career site’s own host, with a site number that adds nothing to the finder', () => {
    expect(oracle.host(ref)).toBe(HOST);
    expect(ORACLE_HOST.test(HOST)).toBe(true);
    for (const host of ['fa.us2.oraclecloud.com', 'acme.fa.us2.oraclecloud.com.evil.example']) {
      expect(ORACLE_HOST.test(host)).toBe(false);
    }
    expect(oracleRequest(ref, 50).url).toBe(
      `https://${HOST}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=CX_1,limit=25,offset=50,sortBy=POSTING_DATES_DESC`,
    );
    expect(oracleRequest({ ...ref, job: '300101' }).url).toBe(
      `https://${HOST}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?onlyData=true&expand=secondaryLocations&finder=ById;Id=%22300101%22,siteNumber=CX_1`,
    );
    for (const slug of [
      HOST,
      `${HOST}/CX_1,limit=999`,
      `${HOST}/CX_1;x`,
      `evil.example/CX_1`,
      `${HOST}/`,
    ]) {
      expect(() => oracleRequest({ ats: 'oracle', slug })).toThrow(TypeError);
    }
    expect(() => oracleRequest({ ...ref, job: '1"' })).toThrow(TypeError);
  });

  it('is reached by nothing that runs: not the registry, not a person’s crawl', () => {
    const link = new URL(`https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/300101`);
    expect(adapterForUrl(link)).toBeUndefined();
    expect(linkTarget(link)).toBeUndefined();
    expect(boardFromUrl(link)).toBeUndefined();
    expect(boardFromHtml(`<a href="${link}">Jobs</a>`)).toBeUndefined();
  });
});

describe("Oracle's list", () => {
  it('reads every job: title, places, workplace, type, link and date; no description', () => {
    const { jobs, skipped, total } = read(fixture('oracle-list.json'));
    expect(skipped).toBe(0);
    expect(total).toBe(3);
    const [platform, data, sre] = jobs;
    expect(platform).toMatchObject({
      ats: 'oracle',
      externalId: '300101',
      dedupeKey: `ats:oracle:${SLUG}:300101`,
      title: 'Principal Software Engineer, Platform',
      // The street address among its places is not kept.
      locations: [
        { text: 'Austin, TX, United States', country: 'US' },
        { text: 'Bengaluru, Karnataka, India', country: 'IN' },
      ],
      workplace: 'hybrid',
      employmentType: 'full_time',
      // Built from the requisition's number on the board's own host.
      jobUrl: `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/300101`,
      postedAt: '2026-12-09T00:00:00.000Z',
      method: 'ats_feed',
    });
    // Not stated is nothing, never on site.
    expect(data?.workplace).toBeUndefined();
    expect(data?.employmentType).toBeUndefined();
    expect(sre).toMatchObject({ workplace: 'remote', employmentType: 'part_time' });
    for (const job of jobs) {
      // The short description is not the job's text: one job's read gives that.
      expect(job.description).toBeUndefined();
      expect(job.salary).toBeUndefined();
    }
  });

  it('reads a workplace only from the words Oracle uses for one', () => {
    const at = (code: unknown, name: unknown) =>
      read(listOf([{ ...requisition(1), WorkplaceTypeCode: code, WorkplaceType: name }], 1)).jobs[0]
        ?.workplace;
    expect(at('ORA_ON_SITE', '')).toBe('onsite');
    expect(at(null, 'On-site')).toBe('onsite');
    expect(at(null, 'Remote')).toBe('remote');
    for (const [code, name] of [
      [null, ''],
      [null, null],
      ['ORA_SOMETHING_NEW', 'Flexible'],
      [null, 'Office or remote'],
    ]) {
      expect(at(code, name)).toBeUndefined();
    }
  });

  it('pages: a full page reads on, the total ends it, a short page is the end', () => {
    expect(read(full(1, 60)).nextOffset).toBe(ORACLE_PAGE);
    expect(read(full(26, 60), 25).nextOffset).toBe(50);
    // A full page the total says is the last.
    expect(read(full(1, 25)).nextOffset).toBeUndefined();
    // A full page without a total reads on.
    expect(read(full(1)).nextOffset).toBe(ORACLE_PAGE);
    const short = read(listOf([requisition(51)], 51), 50);
    expect(short.nextOffset).toBeUndefined();
    expect(short.unsure).toBeUndefined();
  });

  it('is unsure when the list ends before its total: a job closed while it was read', () => {
    const early = read(listOf([requisition(51)], 60), 50);
    expect(early.nextOffset).toBeUndefined();
    expect(early.unsure).toBe(true);
  });

  it('refuses an empty page where the total says there are more', () => {
    expect(() => read(listOf([], 60), 50)).toThrow(FeedFormatError);
    // An empty board is an empty list with nothing more.
    expect(read(listOf([], 0)).jobs).toEqual([]);
  });

  it(`stops at ${ORACLE_MAX_JOBS} jobs: unsure, and over the cap`, () => {
    const last = read(
      full(ORACLE_MAX_JOBS - ORACLE_PAGE + 1, 9_000),
      ORACLE_MAX_JOBS - ORACLE_PAGE,
    );
    expect(last.nextOffset).toBeUndefined();
    expect(last).toMatchObject({ unsure: true, overCap: 1 });
  });

  it('reads the page through the adapter, and the cursor is where the next read starts', async () => {
    const answers: Record<string, string> = {
      [oracleRequest(ref, 0).url]: full(1, 30),
      [oracleRequest(ref, 25).url]: listOf([requisition(26)], 30),
    };
    const fetch = vi.fn<AdapterFetch>(async (url) => {
      const text = answers[url];
      if (text === undefined) throw new Error(`Unexpected request: ${url}`);
      return { url, text };
    });
    const first = await oracle.listJobs(ref, {}, { fetch, now: NOW });
    if ('unchanged' in first) throw new Error('A paged feed is never unchanged');
    expect(first).toMatchObject({ next: '25', complete: false });
    const next = await oracle.listJobs(ref, { cursor: '25' }, { fetch, now: NOW });
    if ('unchanged' in next) throw new Error('A paged feed is never unchanged');
    // The last page is not the whole list: no validator.
    expect(next).toMatchObject({ complete: true, unsure: true });
    expect(next.validator).toBeUndefined();
  });

  it('skips a job without a number or a title, or that is not an object', () => {
    const { jobs, skipped } = read(
      listOf(
        [{ ...requisition(1), Id: 'x' }, { ...requisition(2), Title: '' }, 'x', requisition(3)],
        4,
      ),
    );
    expect(jobs.map((j) => j.externalId)).toEqual(['3']);
    expect(skipped).toBe(3);
  });

  it('fails as a whole on another shape, another site, or too large an answer', () => {
    for (const body of [
      'not json',
      '[]',
      '{"items":[]}',
      '{"items":[{"requisitions":[]}]}',
      JSON.stringify({ items: [{ requisitionList: [] }, { requisitionList: [] }] }),
      JSON.stringify({ items: [{ SiteNumber: 'CX_2', requisitionList: [] }] }),
      JSON.stringify({
        items: [{ SiteNumber: 'CX_1', requisitionList: [], pad: 'x'.repeat(6 * 1024 * 1024) }],
      }),
    ]) {
      expect(() => read(body)).toThrow(FeedFormatError);
    }
  });
});

describe('One Oracle job', () => {
  it('reads its description, the time it was posted, and its places', () => {
    const { jobs } = read(fixture('oracle-job.json'), 0, '300101');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      externalId: '300101',
      title: 'Principal Software Engineer, Platform',
      postedAt: '2026-12-09T03:16:06.000Z',
      locations: [
        { text: 'Austin, TX, United States', country: 'US' },
        { text: 'Bengaluru, Karnataka, India', country: 'IN' },
      ],
      workplace: 'hybrid',
      employmentType: 'full_time',
    });
    const text = jobs[0]?.description ?? '';
    expect(text).toContain("Build the platform that runs Acme's services.");
    expect(text).toContain('Run the build system');
    expect(text).toContain('Ten years of distributed systems');
  });

  it('keeps no person, no internal field and no street address', () => {
    const stored = JSON.stringify(read(fixture('oracle-job.json'), 0, '300101').jobs);
    for (const dropped of [
      'Jane Example',
      'jane.example@example.com',
      'John Example',
      'Internal only',
      '1 Example Street',
      '78701',
    ]) {
      expect(stored).not.toContain(dropped);
    }
  });

  it('gives no job for a requisition the answer does not hold, or holds twice', () => {
    expect(read(fixture('oracle-job.json'), 0, '300999').jobs).toEqual([]);
    const job = JSON.parse(fixture('oracle-job.json')).items[0];
    expect(() => read(JSON.stringify({ items: [job, job] }), 0, '300101')).toThrow(FeedFormatError);
  });

  it('reads it through the adapter from the listed job’s number', async () => {
    const readJob = oracle.readJob;
    if (readJob === undefined) throw new Error('readJob is missing');
    const url = oracleRequest({ ...ref, job: '300101' }).url;
    const fetch = vi.fn<AdapterFetch>(async (asked) => ({
      url: asked,
      text: fixture('oracle-job.json'),
    }));
    const job = await readJob(
      ref,
      { jobUrl: 'https://x.example/', externalId: '300101' },
      { fetch, now: NOW },
    );
    expect(fetch.mock.calls.map(([asked]) => asked)).toEqual([url]);
    expect(job?.description).toBeTruthy();
    const none = vi.fn<AdapterFetch>();
    for (const externalId of [undefined, '', '30010x', '1"']) {
      expect(
        await readJob(
          ref,
          { jobUrl: 'https://x.example/', ...(externalId !== undefined ? { externalId } : {}) },
          { fetch: none, now: NOW },
        ),
      ).toBeUndefined();
    }
    expect(none).not.toHaveBeenCalled();
  });
});
