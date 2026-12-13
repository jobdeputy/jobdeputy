import {
  catalogOnlyRefusal,
  isCatalogOnly,
  type LinkAnswer,
  type LinkTarget,
  linkTarget,
  PASTE_FRESH_MS,
  type PasteVisit,
  pasteHeld,
  REVIVE_EVERY_MS,
  resolveLink,
  sitemapHostKey,
} from '@jobdeputy/catalog';
import {
  type CatalogBoard,
  CatalogBoardRepository,
  CatalogJobRepository,
  type CrawlCatalog,
  type documentClient,
  ssmCatalogSwitchesOrThrow,
} from '@jobdeputy/db';
import {
  adaptersOn,
  type CatalogSwitches,
  type CostMode,
  CRAWL_ERRORS,
  createLogger,
  type HttpResponse,
  problem,
  TEST_BOARD_PREFIX,
} from '@jobdeputy/shared';

const logger = createLogger('api-catalog-first');

/**
 * #374 (docs/flows/catalog.md, "Jobs people bring themselves"): a pasted link is checked against
 * the shared catalog before anything reads the site. What the crawl API reads of the catalog,
 * and the one write it may make there (a visit request, reason `user`). Nothing about the person
 * is ever written to the catalog.
 */
export interface CatalogDeps {
  switches: () => Promise<CatalogSwitches>;
  board: (boardKey: string) => Promise<CatalogBoard | undefined>;
  /** The catalog holds the posting, open (a closed one is not an answer). */
  hasJob: (boardKey: string, jobId: string) => Promise<boolean>;
  tripped: (adapterId: string) => Promise<boolean>;
  /** Absent where the function may only read the catalog (the MCP server). */
  requestVisit?: (boardKey: string, kind: PasteVisit, seq: number) => Promise<unknown>;
}

/**
 * The catalog's deps, where this function's env names the catalog. `CATALOG_READ_ONLY` (the MCP
 * server's `find_jobs`): it reads the catalog but never asks for a visit.
 */
export function catalogDeps(client: ReturnType<typeof documentClient>): CatalogDeps | undefined {
  const {
    CATALOG_BOARDS_TABLE_NAME,
    CATALOG_JOBS_TABLE_NAME,
    CATALOG_SWITCHES_PARAMETER,
    CATALOG_READ_ONLY,
  } = process.env;
  if (!CATALOG_BOARDS_TABLE_NAME || !CATALOG_JOBS_TABLE_NAME || !CATALOG_SWITCHES_PARAMETER) {
    return undefined;
  }
  const boards = new CatalogBoardRepository(client, CATALOG_BOARDS_TABLE_NAME);
  const jobs = new CatalogJobRepository(client, CATALOG_JOBS_TABLE_NAME);
  return {
    // Throws while they cannot be read: the link is answered 503, never crawled on a guess.
    switches: ssmCatalogSwitchesOrThrow(CATALOG_SWITCHES_PARAMETER),
    board: (boardKey) => boards.getBoard(boardKey),
    hasJob: (boardKey, jobId) => jobs.hasOpenJob(boardKey, jobId),
    tripped: (adapterId) => boards.adapterTripped(adapterId),
    ...(CATALOG_READ_ONLY === 'true' ? {} : { requestVisit: visitRequester(boards) }),
  };
}

function visitRequester(boards: CatalogBoardRepository): NonNullable<CatalogDeps['requestVisit']> {
  return (boardKey, kind, seq) =>
    boards.requestUserVisit(
      boardKey,
      kind,
      { seq },
      { freshMs: PASTE_FRESH_MS, reviveMs: REVIVE_EVERY_MS },
    );
}

/** What the crawl request does with the catalog's answer. */
export interface CatalogPlan {
  /**
   * Set when the catalog answers: the worker saves the catalog's jobs and reads nothing of the
   * site (a `held` board's are what the catalog last read, as of `readAt`).
   */
  catalog?: CrawlCatalog;
  /** A visit to ask for once the crawl is queued (it rides on that crawl's daily count). */
  visit?: { boardKey: string; kind: PasteVisit; seq: number };
}

/** A link on the never-read list: refused before any other check, whatever the switches say. */
export function neverReadProblem(url: URL, requestId: string): HttpResponse | undefined {
  return linkTarget(url) === 'never_read' ? neverRead(requestId) : undefined;
}

/**
 * #498 part 2: a pasted link on a platform held until its adapter is on (Workday's, until #503),
 * refused as a never-read site is (422 `never_read`, the same words), before any request,
 * whatever else the switches say. Switches that can't be read (or a stack without them) count as
 * all off: held, never a read on a guess.
 */
export async function pasteHeldProblem(
  url: URL,
  deps: Pick<CatalogDeps, 'switches'> | undefined,
  requestId: string,
): Promise<HttpResponse | undefined> {
  const target = linkTarget(url);
  if (!pasteHeld(target, NONE_ON)) return undefined;
  let on: readonly string[] = [];
  try {
    if (deps) on = adaptersOn(await deps.switches());
  } catch (error) {
    logger.warn('Could not read the catalog switches; a held link is refused', {
      error: error as Error,
    });
  }
  if (!pasteHeld(target, on)) return undefined;
  logger.info('Pasted link held until its adapter is on', {
    adapter: target !== undefined && target !== 'never_read' ? target.adapter.id : undefined,
  });
  return neverRead(requestId);
}

/** No adapter on: `pasteHeld` then says whether the link's platform is held at all (no read). */
const NONE_ON: readonly string[] = [];

const neverRead = (requestId: string) =>
  problem(422, 'This site is not read', {
    detail: CRAWL_ERRORS.never_read,
    code: 'never_read',
    requestId,
  });

/**
 * Asks the catalog what to do with a link. Undefined deps, or a link on no supported platform:
 * today's crawl. A board or job the catalog holds: answered from it by the worker. A board the
 * catalog does not read: refused (409). A read of the catalog that
 * fails: 503, rather than reading a board its employer may have asked us not to read.
 */
export async function catalogFirst(
  url: URL,
  deps: CatalogDeps | undefined,
  costMode: CostMode,
  now: Date,
  requestId: string,
): Promise<CatalogPlan | HttpResponse> {
  if (deps === undefined) return {};
  const target = linkTarget(url);
  if (target === 'never_read') return {};
  // #462: a link no adapter names may be on a sitemap board's host (`sitemap:<host>`); #392: a
  // board only the catalog reads (Gem). Either way today's crawl, unless the employer opted out
  // or the maintainer paused the board. Only the board's row is read, whatever the switches say.
  const rowOnly =
    target === undefined
      ? sitemapHostKey(url)
      : isCatalogOnly(target.ref)
        ? target.boardKey
        : undefined;
  if (target === undefined && rowOnly === undefined) return {};
  if (rowOnly !== undefined) {
    let row: CatalogBoard | undefined;
    try {
      row = await deps.board(rowOnly);
    } catch (error) {
      // #462 review: a host's sitemap row fails open here: the crawl worker asks the same row
      // before any request to the host, and fails closed there (retried, never a guess).
      if (target === undefined) {
        logger.warn('Could not read the sitemap board of a link; the crawl worker checks it', {
          boardKey: rowOnly,
          error: error as Error,
        });
        return {};
      }
      logger.error('Could not read the catalog for a link', { error: error as Error });
      return unavailable(requestId);
    }
    const why = catalogOnlyRefusal(row);
    // A link on no board's host is not logged: most pasted links are such.
    if (target !== undefined || why !== undefined) {
      logger.info('Link resolved against the catalog', {
        boardKey: rowOnly,
        answer: why !== undefined ? { kind: 'not_read', why } : { kind: 'crawl' },
      });
    }
    return why !== undefined ? notRead(requestId) : {};
  }
  if (target === undefined) return {};
  let board: CatalogBoard | undefined;
  let switches: CatalogSwitches;
  let jobKnown = false;
  let tripped = false;
  try {
    // The board is read even with the catalog off: an employer's opt-out holds for a pasted link
    // whatever the switches say. (A list run, or a page that leads to the board: #374 PR B.)
    [switches, board] = await Promise.all([deps.switches(), deps.board(target.boardKey)]);
    if (switches.enabled) {
      [jobKnown, tripped] = await Promise.all([
        board !== undefined && target.jobId !== undefined
          ? deps.hasJob(target.boardKey, target.jobId)
          : Promise.resolve(false),
        deps.tripped(target.adapter.id),
      ]);
    }
  } catch (error) {
    logger.error('Could not read the catalog for a link', { error: error as Error });
    return unavailable(requestId);
  }
  const answer = resolveLink({ target, board, jobKnown, switches, costMode, tripped, now });
  logger.info('Link resolved against the catalog', { boardKey: target.boardKey, answer });
  return plan(answer, target, board, requestId);
}

/** The catalog could not be read: never a read of a board its employer may have opted out of. */
const unavailable = (requestId: string) =>
  problem(503, 'Try again in a moment', {
    detail: 'JobDeputy could not check this link just now. Try again in a moment.',
    code: 'catalog-unavailable',
    requestId,
  });

const notRead = (requestId: string) =>
  problem(409, 'This job board is not read', {
    detail: CRAWL_ERRORS.not_read,
    code: 'not_read',
    requestId,
  });

function plan(
  answer: LinkAnswer,
  target: LinkTarget,
  board: CatalogBoard | undefined,
  requestId: string,
): CatalogPlan | HttpResponse {
  if (answer.kind === 'not_read') {
    if (answer.why === 'never_read') return neverRead(requestId);
    if (answer.why === 'not_seen') {
      return problem(409, 'This job is not known', {
        detail: CRAWL_ERRORS.not_seen,
        code: 'not_seen',
        requestId,
      });
    }
    return notRead(requestId);
  }
  const visit =
    // The dev test route's own boards are never visited for real.
    answer.visit !== undefined &&
    board !== undefined &&
    !target.boardKey.startsWith(TEST_BOARD_PREFIX)
      ? { boardKey: target.boardKey, kind: answer.visit, seq: board.visit.seq }
      : undefined;
  const catalog: CrawlCatalog | undefined =
    answer.kind === 'catalog'
      ? {
          boardKey: answer.boardKey,
          ...(answer.jobId !== undefined ? { jobId: answer.jobId } : {}),
          ...(answer.held ? { held: true as const } : {}),
          ...(answer.readAt !== undefined ? { readAt: answer.readAt } : {}),
        }
      : undefined;
  return { ...(catalog ? { catalog } : {}), ...(visit ? { visit } : {}) };
}

/** Asks for the paste's visit; a failure is logged, never the person's problem. */
export async function requestPasteVisit(
  deps: CatalogDeps | undefined,
  visit: CatalogPlan['visit'],
): Promise<void> {
  if (deps?.requestVisit === undefined || visit === undefined) return;
  try {
    const queued = await deps.requestVisit(visit.boardKey, visit.kind, visit.seq);
    logger.info('Visit asked for by a pasted link', {
      boardKey: visit.boardKey,
      kind: visit.kind,
      queued: queued !== undefined,
    });
  } catch (error) {
    logger.error('Could not ask for a visit', { boardKey: visit.boardKey, error: error as Error });
  }
}
