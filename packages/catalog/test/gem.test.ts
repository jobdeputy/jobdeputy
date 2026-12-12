import { readFileSync } from 'node:fs';
import { CATALOG_OFF, catalogSwitches } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  type AdapterFetch,
  BoardGoneError,
  boardFromHtml,
  boardFromUrl,
  boardRefusal,
  catalogJobId,
  FeedFormatError,
  gem,
  gemBoardFromUrl,
  linkTarget,
  parseGem,
  resolveLink,
  saysBoardGone,
} from '../src/index.js';

/**
 * #392: Gem's links, and what its Job Board API's posts become. The answers are recorded from a
 * real board (2026-12-10), trimmed to three posts and renamed `acme`; the contract suite
 * (adapters.contract.test.ts) checks the rest.
 */

const NOW = new Date('2026-12-06T12:00:00Z');
const board = fixture('gem-board.json');
const one = fixture('gem-job.json');
function fixture(name: string) {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}
const read = (body: string, job?: string) =>
  parseGem({ ats: 'gem', slug: 'acme', ...(job ? { job } : {}) }, body, 0, NOW, 'gem:acme');

describe("Gem's links", () => {
  it.each([
    ['https://jobs.gem.com/acme', { ats: 'gem', slug: 'acme' }],
    ['https://jobs.gem.com/acme/', { ats: 'gem', slug: 'acme' }],
    ['https://jobs.gem.com/acme?utm_source=x', { ats: 'gem', slug: 'acme' }],
    ['https://jobs.gem.com/acme/4003629005', { ats: 'gem', slug: 'acme', job: '4003629005' }],
    [
      'https://jobs.gem.com/acme/am9icG9zdDoT1vWK_HLHh0uQeFulPEmT',
      { ats: 'gem', slug: 'acme', job: 'am9icG9zdDoT1vWK_HLHh0uQeFulPEmT' },
    ],
    ['https://api.gem.com/job_board/v0/acme/job_posts/', { ats: 'gem', slug: 'acme' }],
    [
      'https://api.gem.com/job_board/v0/acme/job_posts/4003629005',
      { ats: 'gem', slug: 'acme', job: '4003629005' },
    ],
  ])('%s', (url, expected) => {
    expect(gemBoardFromUrl(new URL(url))).toEqual(expected);
    expect(gem.boardFromUrl(new URL(url))).toEqual(expected);
  });

  it.each([
    'https://jobs.gem.com/',
    'https://jobs.gem.com/robots.txt',
    'https://api.gem.com/job_board/v0/',
    // The API's own pages, and a board's other lists, are not its posts.
    'https://api.gem.com/job_board/v0/reference',
    'https://api.gem.com/job_board/v0/openapi.json',
    'https://api.gem.com/job_board/v0/acme',
    'https://api.gem.com/job_board/v0/acme/departments/',
    'https://api.gem.com/job_board/v0/openapi.json/job_posts/',
    'https://api.gem.com/v0/candidates',
    'https://jobs.gem.com.evil.example/acme',
    'https://www.gem.com/careers',
  ])('names no board: %s', (url) => {
    expect(gemBoardFromUrl(new URL(url))).toBeUndefined();
  });

  it("is not the per-person crawl's: its links and embeds stay pages there", () => {
    expect(boardFromUrl(new URL('https://jobs.gem.com/acme'))).toBeUndefined();
    expect(boardFromHtml('<a href="https://jobs.gem.com/acme">Jobs</a>')).toBeUndefined();
  });

  it("gives the catalog's key, and the ID a visit gives the post", async () => {
    const target = linkTarget(new URL('https://jobs.gem.com/Acme/4003629005'));
    if (target === undefined || target === 'never_read') throw new Error('No target');
    expect(target.boardKey).toBe('gem:acme');
    const fetch: AdapterFetch = async (url) => ({ url, text: board });
    const listed = await gem.listJobs({ ats: 'gem', slug: 'acme' }, {}, { fetch, now: NOW });
    if ('unchanged' in listed) throw new Error('A first read is never unchanged');
    const job = listed.jobs.find((j) => j.externalId === '4003629005');
    expect(target.jobId).toBe(job?.jobId);
    expect(catalogJobId('gem:acme', { ats: 'gem', slug: 'acme', job: '4003629005' })).toBe(
      job?.jobId,
    );
  });
});

describe('a Gem link and the catalog (only an opt-out or a pause refuses it)', () => {
  const target = linkTarget(new URL('https://jobs.gem.com/acme/4003629005'));
  if (target === undefined || target === 'never_read') throw new Error('No target');
  const ON = catalogSwitches.parse({
    enabled: true,
    adapters: { gem: { enabled: true } },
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

  it('is crawled as before its adapter: never answered from the catalog, never a visit, never refused for its switch', () => {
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

describe("Gem's posts", () => {
  it('reads every post: title, places, workplace, type, description, link and date', () => {
    const { jobs, skipped } = read(board);
    expect(skipped).toBe(0);
    expect(jobs.map((j) => j.title)).toEqual([
      'Software Engineer',
      'Director, Strategic Alliances',
      'Site Reliability Engineer (SRE)',
    ]);
    const [hybrid, remote, onsite] = jobs;
    expect(hybrid).toMatchObject({
      ats: 'gem',
      externalId: '4003629005',
      dedupeKey: 'ats:gem:acme:4003629005',
      locations: [{ text: 'San Francisco, United States' }],
      workplace: 'hybrid',
      employmentType: 'full_time',
      jobUrl: 'https://jobs.gem.com/acme/4003629005',
      // First published, not created.
      postedAt: '2025-02-12T00:10:05.000Z',
      method: 'ats_feed',
    });
    // The HTML, as text: headings and items on their own lines, no markup.
    expect(hybrid?.description).toContain('What you');
    expect(hybrid?.description).toContain('Build services in TypeScript');
    expect(hybrid?.description).not.toContain('<');
    expect(remote).toMatchObject({
      workplace: 'remote',
      locations: [{ text: 'United States - Remote' }],
    });
    // Every office is a place; `in_office` is on site; a contract is one.
    expect(onsite).toMatchObject({
      workplace: 'onsite',
      employmentType: 'contract',
      locations: [{ text: 'San Francisco, United States' }, { text: 'New York, United States' }],
    });
    // The feed has no pay, no company name and no apply link of its own.
    for (const job of jobs) {
      expect(job.salary).toBeUndefined();
      expect(job.companyName).toBeUndefined();
      expect(job.applyUrl).toBeUndefined();
    }
  });

  it('reads one post, and the same job as the list gives it', () => {
    const { jobs } = read(one, 'am9icG9zdDoT1vWK_HLHh0uQeFulPEmT');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toEqual(read(board).jobs[1]);
  });

  it("takes the post's own place without offices, the plain text without HTML, and the created date without a published one", () => {
    const [post] = JSON.parse(board);
    const bare = {
      ...post,
      offices: [],
      content: '',
      content_plain: 'Plain words.',
      first_published_at: null,
    };
    const [job] = read(JSON.stringify([bare])).jobs;
    expect(job).toMatchObject({
      locations: [{ text: 'San Francisco, United States' }],
      description: 'Plain words.',
      postedAt: '2025-02-11T18:02:41.000Z',
    });
  });

  it('skips a post without a title or a link, and keys a post by its ID', () => {
    const [post] = JSON.parse(board);
    const page = read(
      JSON.stringify([
        { ...post, title: '' },
        { ...post, id: 'x1', absolute_url: null },
        { ...post, id: 'x2', absolute_url: 'https://jobs.gem.com/acme/x2' },
      ]),
    );
    expect(page.skipped).toBe(2);
    expect(page.jobs.map((j) => j.externalId)).toEqual(['x2']);
  });

  it('fails as a whole on another shape', () => {
    expect(() => read('{"job_posts":[]}')).toThrow(FeedFormatError);
    expect(() => read('[]', 'x1')).toThrow(FeedFormatError);
    expect(() => read('{"error":"Not Found"}', 'x1')).toThrow(FeedFormatError);
  });

  // Defensive: Gem's answer for a removed or unknown board has not been seen (no request made).
  it.each([
    ['an error', '{"error":"Not Found"}'],
    ['a list of errors', '{"errors":[{"code":"not_found"}]}'],
    ['a message', '{"message":"Job board not found"}'],
    ['a detail', '{"detail":"Not found."}'],
    ['status 404', '{"status":404}'],
    ['status "404"', '{"status":"404"}'],
    ['status not_found', '{"status":"NOT_FOUND"}'],
    ['an error object', '{"error":{"code":"board_not_found","message":"x"}}'],
    ['a message that it does not exist', '{"message":"This job board doesn\'t exist"}'],
    ['a removed board', '{"error":"The board was removed"}'],
    ['an unknown board', '{"errors":[{"message":"Unknown job board acme"}]}'],
  ])("reads a list's error object (%s) as a board gone, not a changed format", (_, body) => {
    expect(() => read(body)).toThrow(BoardGoneError);
    expect(saysBoardGone(JSON.parse(body))).toBe(true);
  });

  it.each([
    ['another shape', '{"job_posts":[]}'],
    ['no error field', '{"data":{"posts":1}}'],
    ['an empty object', '{}'],
    ['an empty error', '{"error":"","errors":[],"message":"  "}'],
    ['another status', '{"status":500}'],
    ['an ok status', '{"status":"ok"}'],
    ['a not-found error beside a job list', '{"error":"Not Found","jobs":[]}'],
    // An outage or a refusal on every board must still trip the adapter.
    ['an internal error', '{"message":"Internal server error"}'],
    ['a rate limit', '{"error":"Too many requests"}'],
    ['a rate limit code', '{"errors":[{"code":"rate_limited"}]}'],
    ['a refusal', '{"detail":"Unauthorized"}'],
    ['an error that is no text', '{"error":true,"errors":[{"code":404}]}'],
    ['a message beside posts under a new name', '{"message":"ok","data":[{"id":"x1"}]}'],
    ['a string', '"Not Found"'],
    ['null', 'null'],
  ])('still fails a list of %s as a changed format', (_, body) => {
    expect(() => read(body)).toThrow(FeedFormatError);
  });

  it('reads an empty list as an empty board', () => {
    const page = read('[]');
    expect(page.jobs).toEqual([]);
    expect(page.skipped).toBe(0);
  });
});
