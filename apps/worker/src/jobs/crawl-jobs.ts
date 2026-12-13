import {
  type AdapterFetch,
  adapterFor,
  type Board,
  boardKey,
  contentHash,
  descriptionHash,
  type ExtractedJob,
  FeedFormatError,
  ForeignHostError,
  type ListResult,
} from '@jobdeputy/catalog';
import type { CrawlCatalog, CrawlExtraction, JobPosting, PartialReason } from '@jobdeputy/db';
import { looksLikeJavaScriptShell } from '../fetch/detect.js';
import {
  decodeBody,
  FETCH_LIMITS,
  FetchError,
  type FetchedPage,
  type FetchOptions,
} from '../fetch/fetcher.js';
import type { BoardGate } from './catalog-answer.js';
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
/**
 * #384: the longest one fetch can take, for the time budgets: the fetcher's own time limit, and
 * the host gap it waits outside that limit before each request (robots.txt and the page, on the
 * first hop and on each redirect).
 */
export const REQUEST_MS =
  FETCH_LIMITS.totalTimeoutMs + 2 * (FETCH_LIMITS.maxRedirects + 1) * FETCH_LIMITS.hostGapMs;
/** Bumped when extraction changes in a way worth re-reading jobs for. */
export const EXTRACTION_VERSION = 1;

export type FetchFn = (url: string, options?: FetchOptions) => Promise<FetchedPage>;

export interface ReadOptions {
  now: Date;
  /** Milliseconds, for the gap and the budget. Tests pass a fake clock. */
  clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** The longest one request can take (`REQUEST_MS`). */
  requestMs?: number;
  /**
   * #374: asked before any board is read, however the crawl reached it (the link, a redirect,
   * an embed). Throws when the board may not be read. Absent: no catalog to ask.
   */
  gate?: (board: Board) => Promise<BoardGate>;
  /**
   * #498: asked first, before `gate`, of any board the crawl reached (the link, a redirect, an
   * embed). Throws (`RefusedHostError`) for a board on a platform held until its adapter is on
   * (Workday's, until #503), so an embedded board is never followed. Absent: nothing is held.
   */
  hold?: (board: Board) => Promise<void>;
}

/** #374: the board is one the catalog answers for (`failing` or `blocked`): nothing is read. */
export class AnswerFromCatalog extends Error {
  override name = 'AnswerFromCatalog';
  constructor(
    readonly catalog: CrawlCatalog,
    readonly board: Board,
    /** The page that led to the board (a redirect or an embed), and the requests made so far. */
    readonly page: FetchedPage | undefined,
    readonly requests: number,
    /** False when answered before the page's own request went out (its robots.txt's hop). */
    readonly pageRequested = true,
  ) {
    super(`Answered from the catalog: ${catalog.boardKey}`);
  }
}

export interface CrawlReading {
  /** The first response: the page, or the feed for a board link. Stored for 30 days. */
  page: FetchedPage;
  jobs: JobPosting[];
  extraction: CrawlExtraction;
  /** The job board read, if any. */
  board?: Board;
  /** #374: what the catalog said of that board, when there is a catalog to ask. */
  gate?: Extract<BoardGate, { kind: 'read' }>;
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
  const requestMs = options.requestMs ?? REQUEST_MS;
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
      } catch (error) {
        // #374: a redirect hop the catalog answers for: the requests that led there count.
        if (error instanceof AnswerFromCatalog && error.requests === 0) {
          const counted = error.pageRequested ? requests : requests - 1;
          throw new AnswerFromCatalog(error.catalog, error.board, error.page, counted);
        }
        throw error;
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
 * Reads a board's feed through its source adapter, following its pages (Lever, Workday)
 * within the limits. The first page must succeed; a later one that fails or stops only makes
 * the crawl partial. Job IDs keep today's `boardKey()` (0034).
 */
async function readBoard(board: Board, paced: Pacer, now: Date) {
  const adapter = adapterFor(board);
  const byId = new Map<string, ExtractedJob>();
  let first: FetchedPage | undefined;
  let last: FetchedPage | undefined;
  let skipped = 0;
  let partial: PartialReason | undefined;
  let cursor: string | undefined;
  const fetch: AdapterFetch = async (url, options) => {
    const page = await paced.fetch(url, options?.json !== undefined ? { json: options.json } : {});
    last = page;
    return { url: page.url, text: decodeBody(page) };
  };
  const context = { fetch, now, companyKey: boardKey(board) };
  for (;;) {
    let list: ListResult;
    try {
      list = await adapter.listJobs(board, cursor === undefined ? {} : { cursor }, context);
    } catch (error) {
      if (first === undefined) {
        if (error instanceof FeedFormatError) throw unreadable(board, error);
        // A board whose address its adapter may not call: the same answer would come back.
        if (error instanceof ForeignHostError)
          throw new FetchError('invalid_url', false, error.message);
        throw error;
      }
      if (error instanceof Stop) partial = error.reason;
      else if (
        error instanceof FetchError ||
        // #374: a later page that redirects into a board the catalog answers for: this board's
        // first pages stand, the rest is not read.
        error instanceof AnswerFromCatalog ||
        error instanceof FeedFormatError ||
        error instanceof ForeignHostError
      )
        partial = 'page_failed';
      else throw error;
      break;
    }
    // No validator is sent, so a list always comes back, read from a response.
    const page: FetchedPage | undefined = last;
    if ('unchanged' in list || page === undefined) throw new Error('A feed read without a list');
    first ??= page;
    skipped += list.skipped;
    for (const job of list.jobs) if (!byId.has(job.jobId)) byId.set(job.jobId, job);
    // Stop paging at a full crawl or a last page (the adapter ends a feed that does not move).
    if (byId.size >= CRAWL_LIMITS.maxJobs) {
      if (byId.size > CRAWL_LIMITS.maxJobs || list.next !== undefined) partial = 'max_jobs';
      break;
    }
    if (list.next === undefined) {
      // A feed that stopped moving before its end (never a single posting: that ref is not a list).
      if (!list.complete && board.job === undefined) partial = 'page_failed';
      break;
    }
    cursor = list.next;
  }
  return { page: first, jobs: [...byId.values()], skipped, partial };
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
  const gated = async (board: Board, page?: FetchedPage) => {
    await options.hold?.(board);
    const gate = await options.gate?.(board);
    if (gate?.kind === 'catalog') {
      throw new AnswerFromCatalog(gate.catalog, board, page, paced.requests);
    }
    return gate;
  };
  const linked = boardForUrl(url);
  if (linked) {
    const gate = await gated(linked);
    const read = await readBoard(linked, paced, now);
    return result(
      read.page,
      read.jobs,
      read.skipped,
      'ats_feed',
      paced.requests,
      read.partial,
      linked,
      gate,
    );
  }

  const page = await paced.fetch(url);
  const text = isHtml(page) ? decodeBody(page) : '';
  const reading = readPage({ url: page.url, contentType: page.contentType, text }, now);
  switch (reading.kind) {
    case 'board': {
      // A page that redirected to a board, or embeds one: the board is asked about first.
      const gate = await gated(reading.board, page);
      const read = await readBoard(reading.board, paced, now);
      return result(
        page,
        read.jobs,
        read.skipped,
        'ats_feed',
        paced.requests,
        read.partial,
        reading.board,
        gate,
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
  gate?: BoardGate,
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
    ...(gate?.kind === 'read' ? { gate } : {}),
    requests,
    complete: partial === undefined,
  };
}

/** The posting group of a `jobs` item. */
export function toPosting(job: ExtractedJob): JobPosting {
  // #381: `revisedAt` is the catalog's, never a person's job's.
  const { method, revisedAt: _, ...fields } = job;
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
