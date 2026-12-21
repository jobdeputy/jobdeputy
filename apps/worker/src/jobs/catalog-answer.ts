import { createHash } from 'node:crypto';
import {
  type Board,
  type BoardRef,
  type BoardRefusal,
  boardKey,
  boardRefusal,
  boardTarget,
  type CatalogOnlyBoard,
  catalogOnlyRefusal,
  contentHash,
  type ExtractedJob,
  isCatalogOnly,
  listedValues,
} from '@jobdeputy/catalog';
import type { CatalogBoard, CatalogJob, CrawlCatalog, JobPosting } from '@jobdeputy/db';
import {
  type CatalogSwitches,
  type CostMode,
  CRAWL_ERRORS,
  createLogger,
  TEST_BOARD_PREFIX,
  type TextSponsorship,
} from '@jobdeputy/shared';
import { atsJobKey } from '@jobdeputy/shared/job-id';
import { FetchError } from '../fetch/fetcher.js';
import { EXTRACTION_VERSION } from './crawl-jobs.js';

const logger = createLogger('crawl-catalog');

/**
 * #374 (docs/flows/catalog.md, "Jobs people bring themselves"): what a person's crawl reads of
 * the shared catalog, and the one write it may make there (a new board it read). Nothing about
 * the person is ever written to the catalog.
 */
export interface CrawlCatalogDeps {
  /** Throws while they cannot be read: the board is then not read on a guess. */
  switches: () => Promise<CatalogSwitches>;
  costMode: () => Promise<CostMode>;
  /** #385: `signal` stops a brought job's lookup past its time budget. */
  board: (boardKey: string, signal?: AbortSignal) => Promise<CatalogBoard | undefined>;
  /** The board's open jobs, or the one job (open or closed). */
  jobs: (boardKey: string, jobId?: string, signal?: AbortSignal) => Promise<CatalogJob[]>;
  /**
   * #385: a board's open jobs for a brought job's match, read in bounded pages
   * (`BROUGHT_MATCH_PAGES`); `complete` false past them.
   */
  matchCandidates: (
    boardKey: string,
    signal?: AbortSignal,
  ) => Promise<{ jobs: CatalogJob[]; complete: boolean }>;
  addBoard: (
    board: Pick<CatalogBoard, 'boardKey' | 'adapter' | 'ref' | 'lane'> & {
      discoveredBy: 'user' | 'list';
    },
    maxBoards: number,
  ) => Promise<'added' | 'exists' | 'full'>;
  /** #385: one more brought job from this site (`missingSite`) that matched nothing. */
  countMissing: (site: string) => Promise<void>;
}

/** What the crawl does with a board it is about to read. */
export type BoardGate =
  /**
   * Read the site. `known`: the catalog holds the board (so the crawl never adds it); `live`:
   * the catalog is on for its adapter and not cost-paused (only then is a board added).
   */
  | { kind: 'read'; known: boolean; live: boolean; maxBoards: number }
  /** A `failing` or `blocked` board is never read on demand: what the catalog last read. */
  | { kind: 'catalog'; catalog: CrawlCatalog };

/** A board no person's crawl reads, by any path: the crawl ends with `not_read`. */
export function refusedBoard(why: BoardRefusal): FetchError {
  logger.info('Board not read: the catalog says so', { why });
  return new FetchError('not_read', false);
}

/**
 * The catalog could not be read (an outage, a missing permission): our own failure, not the
 * web's. Retried; on the last attempt the crawl ends `internal` and the message is dead-lettered,
 * so the alarm fires. Never a read of the board on a guess. Its cause is logged, never shown.
 */
export class CatalogUnreadableError extends Error {
  override name = 'CatalogUnreadableError';
  constructor(cause: unknown) {
    super('The catalog could not be read', { cause });
    logger.warn('The catalog could not be read', { error: cause as Error });
  }
}

/**
 * Before a crawl reads a board it reached without a pasted link (a list run's company, a page
 * that redirects to the board or embeds it) or with one the API left to today's crawl: an
 * `opted_out`, `paused` or adapter-off board is refused; a `failing` or `blocked` one answers
 * from the catalog. Throws `refusedBoard` or `CatalogUnreadableError`.
 */
export async function gateBoard(board: Board, deps: CrawlCatalogDeps): Promise<BoardGate> {
  const target = boardTarget(board);
  let row: CatalogBoard | undefined;
  let switches: CatalogSwitches;
  let costMode: CostMode;
  try {
    [switches, costMode, row] = await Promise.all([
      deps.switches(),
      deps.costMode(),
      deps.board(target.boardKey),
    ]);
  } catch (error) {
    throw new CatalogUnreadableError(error);
  }
  // An adapter's trip only stops the catalog's own visits: it never refuses a person's read.
  const why = boardRefusal({ target, board: row, switches, costMode, tripped: false });
  if (why !== undefined) throw refusedBoard(why);
  // The catalog answers, and grows, only while it is on: not cost-paused, its adapter on.
  const live =
    switches.enabled &&
    costMode !== 'paused' &&
    (switches.adapters as Record<string, { enabled?: boolean } | undefined>)[target.adapter.id]
      ?.enabled === true;
  // A held board is answered only while the catalog answers (#374): otherwise it is read.
  if (
    live &&
    switches.answers &&
    row !== undefined &&
    (row.status === 'failing' || row.status === 'blocked')
  ) {
    // A posting the catalog has not seen on a board it cannot read: ask for the job's text, as
    // the API does (409 `not_seen`).
    if (target.posting) {
      let seen = false;
      try {
        seen =
          target.jobId !== undefined &&
          (await deps.jobs(target.boardKey, target.jobId)).some((j) => j.closedAt === undefined);
      } catch (error) {
        throw new CatalogUnreadableError(error);
      }
      if (!seen) throw new FetchError('not_seen', false);
    }
    // As the API answers: as of its last whole read only, and none at all for a board it
    // never read whole.
    const readAt = row.lastCompleteAt;
    if (readAt === undefined && !target.posting) {
      logger.info('Board not read: the catalog never read it whole', { status: row.status });
      throw new FetchError('not_read', false);
    }
    return {
      kind: 'catalog',
      catalog: {
        boardKey: target.boardKey,
        ...(target.jobId !== undefined ? { jobId: target.jobId } : {}),
        held: true,
        ...(readAt !== undefined ? { readAt } : {}),
      },
    };
  }
  return { kind: 'read', known: row !== undefined, live, maxBoards: switches.maxBoards };
}

/**
 * #392: before a crawl requests a board only the catalog reads (Gem), on any path (the pasted
 * link, a redirect hop, a list run's company page): the crawl reads it as a page, exactly as
 * before its adapter existed, unless its employer opted out or the maintainer paused it. Only
 * the board's row is read; the switches never refuse it. Throws `refusedBoard` or
 * `CatalogUnreadableError` (never a read on a guess).
 */
export async function gateCatalogOnlyBoard(
  board: CatalogOnlyBoard,
  deps: Pick<CrawlCatalogDeps, 'board'>,
): Promise<void> {
  await gateByRow(boardTarget(board).boardKey, deps);
}

/**
 * #462: the same before a crawl requests a page on a host no adapter names, by the sitemap board
 * of its host (`sitemapHostKey`): refused only for that board's opt-out or pause.
 */
export async function gateByRow(
  boardKey: string,
  deps: Pick<CrawlCatalogDeps, 'board'>,
): Promise<void> {
  let row: CatalogBoard | undefined;
  try {
    row = await deps.board(boardKey);
  } catch (error) {
    throw new CatalogUnreadableError(error);
  }
  const why = catalogOnlyRefusal(row);
  if (why !== undefined) throw refusedBoard(why);
}

/** #462: `gateByRow` once per board key for one crawl attempt, as `gateOncePerBoard`. */
export function gateOncePerKey(
  gate: (boardKey: string) => Promise<void>,
): (boardKey: string) => Promise<void> {
  return oncePer((key) => key, gate);
}

/**
 * `gateBoard` once per board for one crawl attempt (its catalog key): the link, a redirect hop,
 * an embed, the feed's pages and the postings' descriptions of one board ask it once. A failed
 * ask is not kept, so it is asked again.
 */
export function gateOncePerBoard<B extends BoardRef, T>(
  gate: (board: B) => Promise<T>,
): (board: B) => Promise<T> {
  return oncePer((board) => boardTarget(board).boardKey, gate);
}

function oncePer<A, T>(keyOf: (a: A) => string, gate: (a: A) => Promise<T>) {
  const asked = new Map<string, Promise<T>>();
  return (a: A): Promise<T> => {
    const key = keyOf(a);
    let answer = asked.get(key);
    if (answer === undefined) {
      answer = gate(a);
      asked.set(key, answer);
      answer.catch(() => asked.delete(key));
    }
    return answer;
  };
}

/**
 * The catalog's jobs as the person's `jobs` postings: the same `jobId` and `dedupeKey` a crawl
 * of the board makes (the board's per-person key, which on Workday's shared host differs from
 * the catalog's: 0034), with `catalogRef` to the catalog job. No description: it stays in S3.
 * A job without an external ID cannot be matched to a crawl's, and is left out. #551: a board only
 * the catalog reads (Gem, a sitemap) has no per-person key: its jobs keep the catalog's, and no
 * `ats` (a crawl of their links reads a page).
 */
export function postingsFromCatalog(jobs: CatalogJob[], board: BoardRef): JobPosting[] {
  const own = isCatalogOnly(board) || board.ats === 'sitemap' ? undefined : board;
  return jobs.flatMap((job) => {
    const companyKey = own ? boardKey(own) : job.boardKey;
    if (job.externalId === undefined || job.closedAt !== undefined) return [];
    const dedupeKey = atsJobKey(companyKey, job.externalId);
    // #380: the stored places, workplace, type and pay are the classifier's reading; a crawl's
    // posting holds the feed's own (`asListed`, else the stored ones, which are then the feed's).
    // Taking those keeps a person's posting from the catalog identical to a crawl's, and its hash
    // unchanged when the job is classified again.
    const { text: _text, ...feed } = listedValues(job);
    const salary = feed.salary !== undefined ? salaryInOrder(feed.salary) : undefined;
    // #399: the employer's record (the catalog looked). The text's word where the catalog read
    // one; never cleared from here: the catalog's text may be cut, and a word read from a whole
    // text stays.
    const said = textSponsorship(job.facets);
    return [
      {
        jobId: createHash('sha256').update(dedupeKey).digest('hex').slice(0, 32),
        dedupeKey,
        title: job.title,
        jobUrl: job.jobUrl,
        companyKey,
        locations: feed.locations,
        // As a crawl hashes it (the places in the feed's order, as listed), not the catalog's own
        // hash (its places sorted): a job read both ways is never "changed", nor scored again.
        contentHash: contentHash({
          title: job.title,
          jobUrl: job.jobUrl,
          ...(job.companyName !== undefined ? { companyName: job.companyName } : {}),
          ...(job.applyUrl !== undefined ? { applyUrl: job.applyUrl } : {}),
          ...feed,
          ...(salary !== undefined ? { salary } : {}),
        } as ExtractedJob),
        ...(own ? { ats: own.ats } : {}),
        externalId: job.externalId,
        ...(job.companyName !== undefined ? { companyName: job.companyName } : {}),
        ...(job.applyUrl !== undefined ? { applyUrl: job.applyUrl } : {}),
        ...(feed.workplace !== undefined ? { workplace: feed.workplace } : {}),
        ...(feed.employmentType !== undefined ? { employmentType: feed.employmentType } : {}),
        // Rebuilt in the order a crawl builds it (`salaryFrom`): a map read back from DynamoDB
        // need not keep its keys' order, and the hash is over its JSON.
        ...(salary !== undefined ? { salary } : {}),
        ...(job.postedAt !== undefined ? { postedAt: job.postedAt } : {}),
        extraction: { method: 'catalog', version: EXTRACTION_VERSION },
        origin: 'catalog' as const,
        catalogRef: { boardKey: job.boardKey, jobId: job.jobId },
        ...(job.sponsor !== undefined ? { employerSponsor: job.sponsor } : {}),
        employerSponsorRead: true as const,
        ...(said !== undefined ? { sponsorshipText: said } : {}),
      },
    ];
  });
}

type Salary = NonNullable<ExtractedJob['salary']>;
const salaryInOrder = (salary: Salary): Salary => ({
  ...(salary.min !== undefined ? { min: salary.min } : {}),
  ...(salary.max !== undefined ? { max: salary.max } : {}),
  currency: salary.currency,
  period: salary.period,
});

/**
 * After the crawl read a board on a supported platform that the catalog does not hold, and found
 * jobs there: adds it as `new` (with the board count, refused once the catalog is full), so only
 * a board that really answered joins. Only while the catalog is on. Who read it is never written;
 * a failure is logged, never the person's problem.
 */
export async function addReadBoard(
  board: Board,
  gate: Extract<BoardGate, { kind: 'read' }>,
  discoveredBy: 'user' | 'list',
  deps: CrawlCatalogDeps,
): Promise<void> {
  if (gate.known || !gate.live) return;
  const { job: _, ...ref } = board;
  const target = boardTarget(ref);
  if (target.boardKey.startsWith(TEST_BOARD_PREFIX)) return;
  try {
    const added = await deps.addBoard(
      {
        boardKey: target.boardKey,
        adapter: target.adapter.id,
        ref: ref as unknown as Record<string, unknown>,
        lane: target.adapter.host(ref),
        discoveredBy,
      },
      gate.maxBoards,
    );
    logger.info('Board read by a person’s crawl', { boardKey: target.boardKey, added });
  } catch (error) {
    logger.error('Could not add a board', { boardKey: target.boardKey, error: error as Error });
  }
}

/** #399: the text's word on sponsorship, as the catalog stored it (`facets.sponsorship`). */
export function textSponsorship(facets: CatalogJob['facets']): TextSponsorship {
  const said = facets?.sponsorship;
  return said === 'offered' || said === 'not_offered' ? said : undefined;
}
