import type { CrawlExtraction, JobPosting, PartialReason } from '@jobdeputy/db';
import { looksLikeJavaScriptShell } from '../fetch/detect.js';
import {
  decodeBody,
  FETCH_LIMITS,
  FetchError,
  type FetchedPage,
  type FetchOptions,
} from '../fetch/fetcher.js';
import { type FilterPlace, type FilterProfile, headlineTitle } from '../relevance/code-filter.js';
import { type Board, boardKey, feedRequest } from './boards.js';
import { FeedFormatError, type FeedPage, parseFeed } from './feeds.js';
import { contentHash, descriptionHash, type ExtractedJob } from './job.js';
import { boardForUrl, readPage } from './read-page.js';

/** 0008: limits for reading one crawl's jobs. */
export const CRAWL_LIMITS = {
  /** Jobs saved per crawl. */
  maxJobs: 500,
  /** Requests after the first (more feed pages, or the board a page embeds). */
  maxExtraRequests: 10,
  /** Between two requests to the same host (Lever asks for `Crawl-delay: 1`). */
  hostGapMs: 1_000,
  /** From the first request; a new request starts only if it can finish within it. */
  budgetMs: 150_000,
} as const;
/** Bumped when extraction changes in a way worth re-reading jobs for. */
export const EXTRACTION_VERSION = 1;

export type FetchFn = (url: string, options?: FetchOptions) => Promise<FetchedPage>;

export interface ReadOptions {
  now: Date;
  /** Milliseconds, for the gap and the budget. Tests pass a fake clock. */
  clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** The longest one request can take (the fetcher's total timeout). */
  requestMs?: number;
  /**
   * #64: what to search for on a site read through its search (Amazon) when the link names
   * nothing: the user's roles, best first, each with its country (ISO 3166 alpha-3); and the
   * user's own country, for a link whose words name none.
   */
  search?: { terms: { words: string; country?: string }[]; country?: string };
}

/** Searches per crawl on a searched site: each gets an equal share of the crawl's jobs. */
export const MAX_SEARCHES = 3;

/** Our countries (alpha-2) in a searched site's codes (alpha-3); others search the default. */
const ALPHA3: Record<string, string> = { US: 'USA', GB: 'GBR', IN: 'IND', CA: 'CAN' };
const alpha3 = (place: FilterPlace | undefined) =>
  place ? ALPHA3[place.country.toUpperCase()] : undefined;

/**
 * #64: what a searched site is searched for: the user's active roles, highest priority first,
 * each in the country of its own first place (else the user's); without roles, the job their
 * headline names (as the keyword filter reads it). The user's country: their search's first
 * place, else their top role's.
 */
export function crawlSearch(profile: FilterProfile): NonNullable<ReadOptions['search']> {
  const roles = [...profile.roles].sort((a, b) => b.priority - a.priority);
  const home = alpha3(profile.search?.locations[0]) ?? alpha3(roles[0]?.locations?.[0]);
  const terms =
    roles.length > 0
      ? roles.map((r) => ({ words: r.title, country: alpha3(r.locations?.[0]) ?? home }))
      : [{ words: headlineTitle(profile.headline) ?? '', country: home }];
  return {
    terms: terms
      .filter((t) => t.words.trim() !== '')
      .map((t) => ({ words: t.words, ...(t.country ? { country: t.country } : {}) })),
    ...(home ? { country: home } : {}),
  };
}

export interface CrawlReading {
  /** The first response: the page, or the feed for a board link. Stored for 30 days. */
  page: FetchedPage;
  jobs: JobPosting[];
  extraction: CrawlExtraction;
  /** The job board read, if any. */
  board?: Board;
  /** Requests made (robots.txt not counted). */
  requests: number;
  /**
   * Everything the source lists was read: a job board or schema.org data, not partial.
   * Only then may jobs it no longer lists be closed (T07c).
   */
  complete: boolean;
}

const isHtml = (page: FetchedPage) =>
  page.contentType === 'text/html' || page.contentType === 'application/xhtml+xml';

/** Stops the reading early; what was read so far is kept. */
class Stop extends Error {
  constructor(readonly reason: PartialReason) {
    super(reason);
  }
}

/**
 * Every request of one crawl: counted, within the time budget, and at least `hostGapMs`
 * after the previous request to the same host.
 */
function pacer(fetch: FetchFn, options: ReadOptions) {
  const clock = options.clock ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const requestMs = options.requestMs ?? FETCH_LIMITS.totalTimeoutMs;
  const started = clock();
  const lastByHost = new Map<string, number>();
  let requests = 0;
  return {
    get requests() {
      return requests;
    },
    async fetch(url: string, fetchOptions: FetchOptions = {}): Promise<FetchedPage> {
      if (requests > CRAWL_LIMITS.maxExtraRequests) throw new Stop('max_pages');
      const host = new URL(url).host;
      const last = lastByHost.get(host);
      const wait = last === undefined ? 0 : Math.max(0, last + CRAWL_LIMITS.hostGapMs - clock());
      if (requests > 0 && clock() + wait + requestMs - started > CRAWL_LIMITS.budgetMs) {
        throw new Stop('time_budget');
      }
      if (wait > 0) await sleep(wait);
      requests += 1;
      try {
        return await fetch(url, fetchOptions);
      } finally {
        lastByHost.set(host, clock());
      }
    },
  };
}
type Pacer = ReturnType<typeof pacer>;

function unreadable(board: Board, error: FeedFormatError): FetchError {
  // The board changed its format: the same answer comes back, so no retry.
  return new FetchError('unreadable_feed', false, `${boardKey(board)}: ${error.message}`);
}

/**
 * Reads a board's feed, following its pages (Lever, Workday) within the limits. The first
 * page must succeed; a later one that fails or stops only makes the crawl partial.
 */
async function readBoard(
  board: Board,
  paced: Pacer,
  now: Date,
  byId = new Map<string, ExtractedJob>(),
  cap: number = CRAWL_LIMITS.maxJobs,
  /** Rows to read at most, new or not: a search that repeats another's jobs still stops. */
  rowCap = Number.POSITIVE_INFINITY,
) {
  let rows = 0;
  /** The site refused us (403, 429): nothing more is asked of it in this crawl. */
  let blocked = false;
  let first: FetchedPage | undefined;
  let skipped = 0;
  let partial: PartialReason | undefined;
  let offset = 0;
  for (;;) {
    const request = feedRequest(board, offset);
    let page: FetchedPage;
    let feed: FeedPage;
    try {
      page = await paced.fetch(
        request.url,
        request.json !== undefined ? { json: request.json } : {},
      );
      feed = parseFeed(board, decodeBody(page), offset, now);
    } catch (error) {
      if (first === undefined) {
        throw error instanceof FeedFormatError ? unreadable(board, error) : error;
      }
      if (error instanceof Stop) partial = error.reason;
      else if (error instanceof FetchError || error instanceof FeedFormatError) {
        partial = 'page_failed';
        blocked = error instanceof FetchError && error.code === 'blocked';
      } else throw error;
      break;
    }
    first ??= page;
    skipped += feed.skipped;
    rows += feed.jobs.length + feed.skipped;
    for (const job of feed.jobs) if (!byId.has(job.jobId)) byId.set(job.jobId, job);
    // Stop paging at a full crawl (or this search's share), a last page, or a feed that does
    // not move forward.
    if (byId.size >= cap) {
      const full = byId.size >= CRAWL_LIMITS.maxJobs;
      if (full && (byId.size > CRAWL_LIMITS.maxJobs || feed.nextOffset !== undefined)) {
        partial = 'max_jobs';
      }
      break;
    }
    if (rows >= rowCap) break;
    if (feed.nextOffset === undefined || feed.nextOffset <= offset) break;
    offset = feed.nextOffset;
  }
  return { page: first, jobs: [...byId.values()], skipped, partial, blocked };
}

/** A site read only through its search, never whole: what it no longer lists is not gone. */
const searchedSite = (board: Board) => board.ats === 'amazon' && board.job === undefined;

/**
 * #64: the searches for a searched site whose link names no words: one per role (up to
 * `MAX_SEARCHES`), in the user's country. A link's own words, or no roles, search as given.
 */
export function searches(board: Board, search: ReadOptions['search']): [Board, ...Board[]] {
  if (board.ats !== 'amazon' || board.job !== undefined) return [board];
  // The link's country wins; else the user's.
  const country = board.country ?? search?.country;
  const base = country ? { ...board, country } : board;
  if (board.query !== undefined) return [base];
  const seen = new Set<string>();
  const found: Board[] = [];
  for (const term of search?.terms ?? []) {
    const words = term.words.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (words === '' || seen.has(words.toLowerCase())) continue;
    seen.add(words.toLowerCase());
    // A link's place goes with the link's country (else the user's), not each role's.
    const where =
      board.country ?? (board.place ? search?.country : (term.country ?? search?.country));
    found.push({ ...board, query: words, ...(where ? { country: where } : {}) });
    if (found.length >= MAX_SEARCHES) break;
  }
  const [top, ...more] = found;
  return top === undefined ? [base] : [top, ...more];
}

/**
 * Reads each search in turn into one list (a job two searches find is one job), each up to
 * its share of the crawl. The first page of the first search must succeed; a later failure
 * only makes the crawl partial.
 */
async function readSearches([head, ...rest]: [Board, ...Board[]], paced: Pacer, now: Date) {
  // One board, or one search: read as it is, within the crawl's own limits only.
  if (rest.length === 0) return readBoard(head, paced, now);
  const byId = new Map<string, ExtractedJob>();
  // Each search gets an equal share of what is left (so one that finds few leaves room), and
  // reads at most that many rows (so one that repeats another's jobs leaves requests).
  const read = (board: Board, searchesLeft: number) => {
    const share = Math.ceil((CRAWL_LIMITS.maxJobs - byId.size) / searchesLeft);
    return readBoard(board, paced, now, byId, byId.size + share, share);
  };
  // The first search's first page must succeed: its errors fail the crawl.
  const first = await read(head, rest.length + 1);
  let { skipped, partial, blocked } = first;
  for (const [i, board] of rest.entries()) {
    // The crawl's own limits, or a site that refused us, stop the other searches; a page
    // that failed otherwise does not.
    if (blocked || (partial !== undefined && partial !== 'page_failed')) break;
    // Defensive: the shares keep the crawl from filling before the last search.
    if (byId.size >= CRAWL_LIMITS.maxJobs) {
      partial = 'max_jobs';
      break;
    }
    try {
      const next = await read(board, rest.length - i);
      skipped += next.skipped;
      partial = next.partial ?? partial;
      blocked = next.blocked;
    } catch (error) {
      if (error instanceof Stop) partial = error.reason;
      else if (error instanceof FetchError || error instanceof FeedFormatError) {
        partial ??= 'page_failed';
        blocked = error instanceof FetchError && error.code === 'blocked';
      } else throw error;
    }
  }
  return { page: first.page, jobs: [...byId.values()], skipped, partial };
}

/**
 * Reads the jobs a submitted link leads to, in 0008's order: a job-board link goes to
 * the board's feed without fetching the page; otherwise the page, then a board it
 * redirected to, its schema.org data, or the one board it embeds. Every request goes
 * through `fetch` (one fetcher per crawl: the SSRF checks, robots.txt, and limits).
 */
export async function readJobs(
  url: string,
  fetch: FetchFn,
  options: ReadOptions,
): Promise<CrawlReading> {
  const paced = pacer(fetch, options);
  const { now } = options;
  const linked = boardForUrl(url);
  if (linked) {
    const read = await readSearches(searches(linked, options.search), paced, now);
    return result(
      read.page,
      read.jobs,
      read.skipped,
      'ats_feed',
      paced.requests,
      read.partial,
      linked,
    );
  }

  const page = await paced.fetch(url);
  const text = isHtml(page) ? decodeBody(page) : '';
  const reading = readPage({ url: page.url, contentType: page.contentType, text }, now);
  switch (reading.kind) {
    case 'board': {
      const read = await readSearches(searches(reading.board, options.search), paced, now);
      return result(
        page,
        read.jobs,
        read.skipped,
        'ats_feed',
        paced.requests,
        read.partial,
        reading.board,
      );
    }
    case 'jobs':
      return result(page, reading.jobs, reading.skipped, 'schema_org', paced.requests);
    case 'none':
      // Only now: a script-built page can still embed a board or carry schema.org data.
      if (isHtml(page) && looksLikeJavaScriptShell(text)) {
        throw new FetchError('needs_browser', false);
      }
      return {
        page,
        jobs: [],
        extraction: { outcome: 'no_readable_jobs', skipped: 0 },
        requests: paced.requests,
        // Nothing was read, so nothing can be known to have gone.
        complete: false,
      };
  }
}

function result(
  page: FetchedPage,
  jobs: ExtractedJob[],
  skipped: number,
  method: 'ats_feed' | 'schema_org',
  requests: number,
  stopped?: PartialReason,
  board?: Board,
): CrawlReading {
  const kept = jobs.slice(0, CRAWL_LIMITS.maxJobs);
  const partial = jobs.length > kept.length ? 'max_jobs' : stopped;
  return {
    page,
    jobs: kept.map(toPosting),
    extraction: {
      outcome: 'read',
      method,
      ...(board ? { board: boardKey(board) } : {}),
      skipped,
      ...(partial ? { partial: { reason: partial } } : {}),
    },
    ...(board ? { board } : {}),
    requests,
    complete: partial === undefined && (board === undefined || !searchedSite(board)),
  };
}

/** The posting group of a `jobs` item. */
export function toPosting(job: ExtractedJob): JobPosting {
  const { method, ...fields } = job;
  return {
    ...fields,
    contentHash: contentHash(job),
    // Set together with the description, so a later full description clears the flag.
    ...(job.description !== undefined
      ? {
          descriptionHash: descriptionHash(job.description),
          descriptionTruncated: job.descriptionTruncated ?? false,
        }
      : {}),
    extraction: { method, version: EXTRACTION_VERSION },
  };
}
