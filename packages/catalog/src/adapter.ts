import { createHash } from 'node:crypto';
import type { Board } from './boards.js';
import { contentHash, descriptionHash, type ExtractedJob } from './job.js';
import { isNeverRead } from './never-read.js';
import type { SitemapBoard } from './sitemap-adapter.js';

/**
 * A source adapter reads one kind of job source (decision 0034, docs/flows/catalog.md): it
 * knows the source's addresses and its format, and nothing about where jobs are stored. Adding
 * a platform is one new adapter and its contract tests.
 *
 * An adapter never fetches by itself. Every call gets a context whose `fetch` is the worker's
 * safe fetcher (SSRF checks, robots.txt, size and time limits, the honest user agent), and the
 * adapter only adds a check that the request goes to one of its own hosts.
 */

/**
 * #392: platforms only the catalog reads, through their adapters (`gem.ts`; `rippling.ts`, built
 * but not registered). #395: `teamtailor.ts` and `pinpoint.ts`; `personio.ts`, built but not
 * registered. #396: `oracle.ts`, built but not registered (its `slug` is `<host>/<site>`). #397:
 * `zohorecruit.ts`, registered (2026-12-11), and `keka.ts`, built but not registered. (#392:
 * Recruitee was dropped on 2026-12-11: its careers API needs each company's token from
 * 2027-02-10.) The
 * per-person crawl reads the five platforms of boards.ts and does not recognise these: a link to
 * one is crawled as any other page, and the catalog only ever refuses it for an opt-out or a
 * pause (`resolve.ts`, `catalogOnlyRefusal`).
 */
export const CATALOG_ONLY_ATS = [
  'gem',
  'rippling',
  'teamtailor',
  'pinpoint',
  'personio',
  'oracle',
  'zohorecruit',
  'keka',
] as const;

/** A board on one of those platforms. `job` is the posting's ID, as the platform's feed gives it. */
export type CatalogOnlyBoard = {
  [A in (typeof CATALOG_ONLY_ATS)[number]]: { ats: A; slug: string; job?: string };
}[(typeof CATALOG_ONLY_ATS)[number]];

/**
 * The board, and the posting when a link points at one: then only that posting is read. #391: a
 * site read through its sitemap (`SitemapBoard`) is a board of the catalog's only too, but not a
 * `CatalogOnlyBoard`: no link names one (its `boardFromUrl` gives none), so the per-person paths
 * that refuse a catalog-only board never meet it.
 */
export type BoardRef = Board | CatalogOnlyBoard | SitemapBoard;

/** #392: a board only the catalog reads (see `CATALOG_ONLY_ATS`). */
export function isCatalogOnly(ref: BoardRef): ref is CatalogOnlyBoard {
  return (CATALOG_ONLY_ATS as readonly string[]).includes(ref.ats);
}

/** What an adapter's `fetch` returns: the final URL and the decoded body. */
export interface AdapterResponse {
  url: string;
  text: string;
}

/** What one request may ask of the fetcher. */
export interface AdapterFetchOptions {
  /** A JSON body makes it a `POST`. */
  json?: unknown;
  /**
   * #463: a smaller limit on the body than the fetcher's own (a sitemap's). A larger body fails
   * as the fetcher's own limit does (`too_large`), before more of it is read.
   */
  maxBytes?: number;
}

/** The worker's safe fetcher, as an adapter uses it. */
export type AdapterFetch = (url: string, options?: AdapterFetchOptions) => Promise<AdapterResponse>;

export interface AdapterContext {
  fetch: AdapterFetch;
  now: Date;
  /**
   * The key a job's ID is built from. Defaults to the adapter's `boardKey()`. The per-person
   * crawl passes today's `boardKey()` from boards.ts, so no person's `companyKey` or `jobId`
   * changes (they differ only on Workday's shared host, 0034).
   */
  companyKey?: string;
  /**
   * #391, a catalog visit only: which of these job IDs the catalog holds open for the board. A
   * sitemap adapter does not read again a page it holds whose `lastmod` has not moved, and names
   * it in `kept` instead. Absent (the per-person crawl, the import's check): none are held.
   */
  heldOpen?: (jobIds: readonly string[]) => Promise<ReadonlySet<string>>;
  /**
   * #391, a catalog visit only: when the board's every open job was last seen (its last
   * complete read, `lastCompleteAt`). A sitemap adapter's fallback when no validator was saved.
   */
  since?: Date;
  /**
   * #463, a catalog visit only: what the board's last complete read left for the next one
   * (`ListResult.pages`), read when the adapter asks. `undefined`: none, or it could not be read.
   */
  pages?: () => Promise<string | undefined>;
  /**
   * #463, a catalog visit only: what this adapter left for the visit's next run (`carry`), from
   * the visit's place. Absent in a visit's first run.
   */
  carried?: string;
}

/** Where a read of a board's list starts, and what the last complete read saved. */
export interface ListFrom {
  /** The page to read next, from the previous call's `next`. */
  cursor?: string;
  /** From the last complete read: an equal read answers `{ unchanged: true }`. */
  validator?: string;
}

export type ListResult =
  | { unchanged: true }
  | {
      jobs: ExtractedJob[];
      /** Listings without a title or a usable link. */
      skipped: number;
      /** Where the next page starts, when there is one. */
      next?: string;
      /** This call read the end of the list. Never for a ref that names one posting. */
      complete: boolean;
      /** Saved after a complete read, and sent with the next one. */
      validator?: string;
      /** The board's total, when the feed says. */
      total?: number;
      /**
       * #391: IDs of jobs the list names but did not read again (`heldOpen` said the catalog
       * holds them open, and their page has not changed). The visit counts them as listed and
       * unchanged; one the catalog does not hold open is ignored.
       */
      kept?: string[];
      /**
       * #391, an adapter that reads a page per job: the pages this call read to an answer (a job,
       * or a page that is gone or expired). The visit counts them as listings read, and a call
       * that read one has moved on, even when it named no job.
       */
      pagesRead?: number;
      /**
       * #391: the read may have missed a job the list still names (a page it could not read this
       * time, or a list longer than the adapter keeps). The visit holds back what it misses.
       */
      unsure?: boolean;
      /**
       * #391: pages the list names past what the adapter keeps: a known limit, not a doubt (the
       * read stays sure). The visit logs it.
       */
      overCap?: number;
      /**
       * #463, with a complete read only: what the adapter keeps of the board for its next read
       * (the sitemap adapter's page memory). The visit saves it, and gives it back as `pages`.
       */
      pages?: string;
    };

/** A job as its list gave it: Workday reads a posting by its path, so the ID alone is not enough. */
export interface ListedJob {
  jobUrl: string;
  externalId?: string;
}

export interface SourceAdapter {
  /** `greenhouse`, `workday`, later `icims`, `usajobs`. */
  id: string;
  /** How its list is read. A paged feed is still `feed`: `listJobs` returns a cursor. */
  family: 'feed' | 'sitemap' | 'api';
  /** The only hosts it may call. */
  hosts: RegExp[];
  policy: {
    /** Between two requests to one host (the per-person crawl keeps its own, CRAWL_LIMITS). */
    minGapMs: number;
    /**
     * Where the source says what may be read, and when someone last read it (YYYY-MM-DD). An
     * adapter whose sources are reviewed one by one (#391, the sitemap adapter) has neither: its
     * `reviewed` is the gate.
     */
    termsUrl?: string;
    reviewedOn?: string;
  };
  supports: {
    descriptionInList: boolean;
    /** The source answers a conditional request; not used yet (the fetcher sends none). */
    etag: boolean;
    postedAt: 'exact' | 'date' | 'none';
  };
  /** The board (and posting) a link points at, from its address alone. */
  boardFromUrl(url: URL): BoardRef | undefined;
  /** The catalog's key for the board (`catalog-boards`). */
  boardKey(ref: BoardRef): string;
  /** The lane: the host this board's requests go to. */
  host(ref: BoardRef): string;
  /** One page of the board's list, or the one posting a ref with `job` names. */
  listJobs(ref: BoardRef, from: ListFrom, ctx: AdapterContext): Promise<ListResult>;
  /**
   * #391: whether this board's terms were reviewed, for an adapter that reviews its sources one
   * by one. False: the visit skips the board without a request and changes nothing of it.
   * Absent: the adapter's own review covers every board.
   */
  reviewed?(ref: BoardRef): boolean;
  /**
   * #463: what this run learned of the board that the visit's next run needs (the sitemap
   * adapter's list and the pages it read), asked when a run stops before the list's end. The visit
   * keeps it in its place and gives it back as `carried`.
   */
  carry?(ctx: AdapterContext): string | undefined;
  /** One posting with its description, for a list that has none. */
  readJob?(ref: BoardRef, job: ListedJob, ctx: AdapterContext): Promise<ExtractedJob | undefined>;
}

/** A request to a host the adapter does not declare. Never retried: it is a bug. */
export class ForeignHostError extends Error {
  override name = 'ForeignHostError';
}

/**
 * #391: the site's robots.txt disallows everything this board would be read from (its sitemaps,
 * or every job page). The visit ends `blocked` (`blocked_by_robots`), as a feed robots.txt
 * disallows does.
 */
export class BlockedByRobotsError extends Error {
  override name = 'BlockedByRobotsError';
}

/** #391: a board whose terms nobody has reviewed (`reviewed`). Never read. */
export class NotReviewedError extends Error {
  override name = 'NotReviewedError';
}

/**
 * #370: the host is on the never-read list: a policy, not a bug. A visit skips the board, as
 * `visitBlockedBy`'s `never_read` does; it never counts against the adapter.
 */
export class NeverReadError extends ForeignHostError {
  override name = 'NeverReadError';
}

/**
 * #392: the site answered, but says the board is not there (a removed or unknown board) in its
 * body rather than by a 404, which the worker's fetcher reports itself. The visit ends it as a
 * 404 ends: `failed`, `not_found`, not counted toward the adapter's trip. An adapter's reader
 * throws it only when the answer plainly says so; any other odd body is a `FeedFormatError`.
 */
export class BoardGoneError extends Error {
  override name = 'BoardGoneError';
}

/**
 * #380: every job the board lists links to another host: the employer moved off the platform (or
 * the board is another's). Not a changed format, so it never counts toward the adapter's trip.
 * The visit ends `blocked` (`moved`): tried weekly, its jobs closed after 30 days, as a board
 * that refuses us.
 */
export class BoardMovedError extends Error {
  override name = 'BoardMovedError';
}

/**
 * `ctx.fetch`, refusing any host the adapter does not declare before a request is made, so a bad
 * board row cannot point a request elsewhere. Where a declared host redirects is the safe
 * fetcher's to check (public addresses only, robots.txt), as for every crawl.
 */
export function hostChecked(adapter: Pick<SourceAdapter, 'id' | 'hosts'>, fetch: AdapterFetch) {
  return (url: string, options?: AdapterFetchOptions) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return Promise.reject(new ForeignHostError(`${adapter.id} may not call ${url}`));
    }
    const host = parsed.hostname.toLowerCase();
    // HTTPS on its default port only: a board row cannot add a port or another scheme. #370: a
    // host we never read is refused even if an adapter declares it.
    if (
      parsed.protocol !== 'https:' ||
      parsed.port !== '' ||
      !adapter.hosts.some((pattern) => pattern.test(host)) ||
      isNeverRead(host)
    ) {
      const error = isNeverRead(host)
        ? new NeverReadError(`${host} is never read`)
        : new ForeignHostError(`${adapter.id} may not call ${host}`);
      return Promise.reject(error);
    }
    return fetch(url, options);
  };
}

/**
 * A complete list's validator: a hash of the feed's whole answer. Only for a feed whose answer
 * changes whenever a posting does: one with the descriptions (Ashby), or with each posting's own
 * revision (Greenhouse's `updated_at`). A change that matters to nobody only costs one
 * comparison; a missed change would keep an old job, so the whole answer counts.
 */
export function listValidator(body: string): string {
  return `list:${createHash('sha256').update(body).digest('hex').slice(0, 32)}`;
}

/**
 * #397 review: a complete list's validator from the jobs it gave, for a feed whose answer moves
 * when no job does. Each job's ID, what a reader sees (`contentHash`), its description's hash
 * and its link, in ID order, and how many listings could not be read: what the visit compares,
 * so an equal one means the visit would change nothing. The same `list:` form as
 * `listValidator`.
 */
export function jobsValidator(jobs: readonly ExtractedJob[], skipped: number): string {
  const rows = jobs
    .map((job) =>
      [
        job.jobId,
        contentHash(job),
        job.description !== undefined ? descriptionHash(job.description) : '',
        job.jobUrl,
      ].join(' '),
    )
    .sort();
  const hash = createHash('sha256')
    .update(`${skipped}\n${rows.join('\n')}`)
    .digest('hex');
  return `list:${hash.slice(0, 32)}`;
}
