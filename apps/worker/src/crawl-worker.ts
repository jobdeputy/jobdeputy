import { BatchProcessor, EventType, processPartialResponse } from '@aws-lambda-powertools/batch';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ChangeMessageVisibilityCommand, SQSClient } from '@aws-sdk/client-sqs';
import {
  adapterForUrl,
  type Board,
  boardKey,
  boardTarget,
  broughtBoards,
  type CatalogOnlyBoard,
  hostHeld,
  isCatalogOnly,
  isNeverRead,
  missingSite,
  sitemapHostKey,
} from '@jobdeputy/catalog';
import { readSponsorship } from '@jobdeputy/catalog/facts';
import {
  AccountRepository,
  ApplicantRepository,
  type AuditInput,
  CatalogBoardRepository,
  type CatalogJob,
  CatalogJobRepository,
  type ClosedJob,
  CompanyLimitRepository,
  type Crawl,
  type CrawlCatalog,
  type CrawlError,
  CrawlRepository,
  CrawlSettingsRepository,
  documentClient,
  type JobPosting,
  JobRepository,
  type JobSighting,
  ListRunRepository,
  PreferencesRepository,
  ProfileRepository,
  type SaveContext,
  type SaveStats,
  ssmCatalogSwitchesOrThrow,
  ssmCrawlLimits,
} from '@jobdeputy/db';
import {
  adaptersOnOrNone,
  CRAWL_ERRORS,
  CRAWL_PAGE_RETENTION_TAG,
  crawlKeys,
  crawlMessage,
  createLogger,
  LOGIN_ONLY_DOMAINS,
} from '@jobdeputy/shared';
import type { Context, SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import { ulid } from 'ulid';
import { withDeadline } from './deadline.js';
import { createFetcher, FetchError, type FetchedPage, RefusedHostError } from './fetch/fetcher.js';
import { BROUGHT_MATCH_PAGES, type BroughtReading, broughtReading } from './jobs/brought.js';
import {
  addReadBoard,
  CatalogUnreadableError,
  type CrawlCatalogDeps,
  gateBoard,
  gateByRow,
  gateCatalogOnlyBoard,
  gateOncePerBoard,
  gateOncePerKey,
  postingsFromCatalog,
  refusedBoard,
} from './jobs/catalog-answer.js';
import {
  AnswerFromCatalog,
  CRAWL_LIMITS,
  type CrawlReading,
  type FetchFn,
  readJobs,
} from './jobs/crawl-jobs.js';
import { type DescriptionReading, readDescriptions } from './jobs/descriptions.js';
import { boardForUrl } from './jobs/read-page.js';
import { advanceList, type ListRunDeps, type ListRunSummary, runList } from './lists/list-run.js';
import { LIST_FETCH_LIMITS } from './lists/read-list.js';
import {
  type FitInputs,
  type FitResult,
  fitInputsLoader,
  fitJobs,
  type ShownStore,
} from './relevance/fit.js';

const logger = createLogger('crawl-worker');

/** Matches the queue's maxReceiveCount: 3 attempts, then the dead-letter queue. */
export const MAX_RECEIVES = 3;
/** Seconds before attempt 2 and attempt 3 (a longer `Retry-After`, capped at 120 s, wins). */
export const RETRY_BACKOFF_SECONDS = [30, 120] as const;
/** Stop work this long before Lambda's own timeout. */
export const SAFETY_MARGIN_MS = 5_000;

export interface CrawlWorkerDeps {
  repo: Pick<CrawlRepository, 'start' | 'recordRetry' | 'finish' | 'getCrawl'>;
  /** #50: a list run's own step: read the list, choose its companies, start their crawls. */
  runList: (crawl: Crawl) => Promise<ListRunSummary | undefined>;
  /** #50: moves a list run on after one of its company crawls ended. */
  advanceList: (userId: string, listId: string) => Promise<void>;
  /** #50: marks a running list run as still moving (its `updatedAt`). */
  touchList: (userId: string, listId: string) => Promise<void>;
  isBeingDeleted: (userId: string) => Promise<boolean>;
  /**
   * A fresh fetcher for one crawl attempt (its robots.txt memory lasts that attempt). #374:
   * `beforeHop` is asked of each hop of a page before anything is requested for it (its robots.txt
   * included), each hop of a redirect included.
   */
  newFetcher: (beforeHop?: (url: URL, hop: { pageRequested: boolean }) => Promise<void>) => FetchFn;
  storePage: (key: string, page: FetchedPage) => Promise<void>;
  /** T07b: creates or updates the jobs (idempotent, so a retried crawl is safe). */
  saveJobs: (userId: string, jobs: JobPosting[], context: SaveContext) => Promise<SaveStats>;
  /** #374: the person's own jobs among these: when each was read and closed. */
  sightings: (userId: string, jobIds: string[]) => Promise<Map<string, JobSighting>>;
  /** #1037: which of these jobs the person put aside: the ranking leaves them out. */
  putAsideAmong: (userId: string, jobIds: string[]) => Promise<Set<string>>;
  /** T07c: the jobs the source listed as of its earlier crawls. */
  listedJobIds: (userId: string, sourceId: string) => Promise<string[]>;
  /**
   * T07c: the source no longer lists these; closes the ones no page lists, which expire
   * at `expiresAt` if untouched (T08c). Returns the jobs closed.
   */
  closeJobs: (
    userId: string,
    sourceId: string,
    jobIds: string[],
    expiresAt: number,
    /** #374: a catalog answer's read: its closes are dated by it. */
    closedAt?: string,
  ) => Promise<ClosedJob[]>;
  /** T08d3: which of these jobs already have a description. */
  withDescription: (userId: string, jobIds: string[]) => Promise<Set<string>>;
  /** T08d3: closes jobs whose posting is gone (404 or 410). Returns the jobs closed. */
  closeGone: (userId: string, jobIds: string[], expiresAt: number) => Promise<ClosedJob[]>;
  /** T08c: the user's roles, search settings, and limits, for the code filter. */
  fitInputs: (userId: string) => Promise<FitInputs>;
  /** T08c: each company's shown jobs (`usage` `COMPANY#`). */
  shown: ShownStore & {
    release: (userId: string, companyKey: string, jobIds: string[]) => Promise<void>;
  };
  /** T08c: jobs pushed out of their company's shown list by this crawl. */
  markOverLimit: (userId: string, jobIds: string[], expiresAt: number) => Promise<void>;
  /** #374: the shared catalog, where this function's env names it. */
  catalog?: CrawlCatalogDeps;
  /** Waits between requests to one host. */
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
  delayRetry: (record: SQSRecord, seconds: number) => Promise<void>;
  newId: () => string;
  remainingMs: () => number;
}

export type CrawlOutcome = 'succeeded' | 'failed' | 'skipped';

/**
 * The most job IDs a source remembers: a partial crawl adds to what it knew. Newest
 * first, so a page that keeps being partial keeps what it lists now.
 */
export const MAX_LISTED_JOB_IDS = 2_000;

export function listed(seen: string[], previous: string[]): string[] {
  return [...new Set([...seen, ...previous])].slice(0, MAX_LISTED_JOB_IDS);
}

/** Asks SQS for another attempt (the message is not deleted). */
export class RetryLaterError extends Error {
  override name = 'RetryLaterError';
}

/** #50: the crawl ended, but its list run was not moved on (retried by the message, never the crawl). */
export class ListHandOffError extends Error {
  override name = 'ListHandOffError';
}

/**
 * #374: hosts a person's crawl never calls, on any hop: the never-read list, except the
 * login-only sites (LinkedIn), whose redirect the fetcher ends as `login_required`, as a pasted
 * LinkedIn link is.
 */
export function refusedHost(host: string): boolean {
  const login = LOGIN_ONLY_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  return !login && isNeverRead(host);
}

/**
 * #498 (the maintainer's decision, 2026-12-12): for one crawl attempt, refuses a host on a
 * platform held until its adapter is on (`hostHeld`: Workday's, until #503) with
 * `RefusedHostError`, before anything is requested of it. The person sees the never-read words.
 * The switches are read once an attempt, and only for such a host; switches that can't be read,
 * or a stack without them, count as all off: held.
 */
export function heldHostCheck(
  catalog: Pick<CrawlCatalogDeps, 'switches'> | undefined,
): (host: string) => Promise<void> {
  let on: Promise<readonly string[]> | undefined;
  return async (host) => {
    // Most hosts are on no held platform: no switch is read for them.
    if (!hostHeld(host, NONE_ON)) return;
    on ??= adaptersOnOrNone(catalog?.switches, (error) =>
      logger.warn('Could not read the catalog switches; a held host is refused', {
        error: error as Error,
      }),
    );
    if (!hostHeld(host, await on)) return;
    logger.info('Host held until its adapter is on', { host });
    throw new RefusedHostError(host);
  };
}

/** No adapter on: `hostHeld` then says whether the host's platform is held at all. */
const NONE_ON: readonly string[] = [];

/** The host a board is read from (Workday's tenant host). */
function boardHost(board: Board): string {
  const { adapter, ref } = boardTarget(board);
  return adapter.host(ref);
}

/** The user-facing message, with a safe technical detail (for example "HTTP 502") when there is one. */
export function crawlErrorFrom(error: FetchError): CrawlError {
  // #374: a hop to a never-read site is that, not an unsafe redirect.
  if (error instanceof RefusedHostError) {
    return { code: 'never_read', message: CRAWL_ERRORS.never_read };
  }
  const base = CRAWL_ERRORS[error.code];
  return {
    code: error.code,
    message: error.message === base ? base : `${base} (${error.message})`,
  };
}

/**
 * T08d3: reads the postings of the top `max` candidates that have no description, in the
 * list or stored from an earlier crawl. Nothing to read: undefined.
 */
async function describeCandidates(
  userId: string,
  board: Board,
  fit: FitResult,
  max: number,
  fetch: FetchFn,
  deps: CrawlWorkerDeps,
): Promise<DescriptionReading | undefined> {
  const byId = new Map(fit.jobs.map((j) => [j.jobId, j]));
  const missing = fit.ranked.slice(0, max).flatMap((id) => {
    const job = byId.get(id);
    return job && job.description === undefined ? [job] : [];
  });
  if (missing.length === 0) return undefined;
  const stored = await deps.withDescription(
    userId,
    missing.map((j) => j.jobId),
  );
  const todo = missing.filter((j) => !stored.has(j.jobId));
  if (todo.length === 0) return undefined;
  return readDescriptions(board, todo, fetch, {
    now: deps.now(),
    remainingMs: deps.remainingMs,
    sleep: deps.sleep,
  });
}

/** What a crawl read: from the site, or (`answered`) from the catalog with no request. */
type Reading = Omit<CrawlReading, 'page'> & {
  page?: FetchedPage;
  answered?: CrawlCatalog;
  /** #374: an answer from the catalog, as of its last whole read (none for a held posting). */
  asOf?: { readAt?: string };
};

/** The board a pasted link names (the API answered it from the catalog, so it names one). */
function linkedBoard(url: string): Board {
  const board = boardForUrl(url);
  // A bug, never the person's: our own failure (logged, dead-lettered).
  if (board === undefined) throw new Error('No board in a catalog link');
  return board;
}

/**
 * #374: the catalog's open jobs of the board (or the one job the link names), with no request to
 * the site. A `failing` or `blocked` board's are what the catalog last read (`readAt`).
 */
async function fromCatalog(
  answer: CrawlCatalog,
  board: Board,
  deps: CrawlWorkerDeps,
  before?: { page?: FetchedPage | undefined; requests: number },
): Promise<Reading | undefined> {
  // Deployed with the catalog's API, so absent only in a misconfigured stage: never read the site.
  if (!deps.catalog) throw new CatalogUnreadableError(new Error('No catalog in this function'));
  let found: CatalogJob[];
  let row: Awaited<ReturnType<CrawlCatalogDeps['board']>>;
  try {
    [found, row] = await Promise.all([
      deps.catalog.jobs(answer.boardKey, answer.jobId),
      deps.catalog.board(answer.boardKey),
    ]);
  } catch (error) {
    throw new CatalogUnreadableError(error);
  }
  // Opted out or paused since the API answered: nothing of the board is given out any more.
  if (row?.status === 'opted_out' || row?.status === 'paused') throw refusedBoard(row.status);
  const open = found.filter((j) => j.closedAt === undefined);
  // The one posting closed since the API answered: a held board asks for the job's text, as the
  // API would now; otherwise the crawl reads the posting itself (undefined).
  if (answer.jobId !== undefined && open.length === 0) {
    if (answer.held || row?.status === 'failing' || row?.status === 'blocked') {
      throw new FetchError('not_seen', false);
    }
    return undefined;
  }
  // Newest first, so a board with more open jobs than a crawl keeps holds its newest.
  const all = postingsFromCatalog(found, board).sort((a, b) =>
    (b.postedAt ?? '').localeCompare(a.postedAt ?? ''),
  );
  // The crawl's own cap: a catalog answer never saves more than a read of the board would.
  const jobs = all.slice(0, CRAWL_LIMITS.maxJobs);
  const capped = all.length > jobs.length;
  // Complete only as the catalog's own read of the whole board (its mass-close guard included):
  // the open list of an `ok` board, every job of it kept. Otherwise the jobs it gives are added
  // to what the page listed, and nothing is closed. Each job is weighed against the person's own
  // reads after (`asOf`): an older read never undoes a newer one.
  const whole =
    answer.jobId === undefined &&
    !answer.held &&
    !capped &&
    all.length === open.length &&
    row?.status === 'ok' &&
    row.lastCompleteAt !== undefined;
  return {
    ...(before?.page ? { page: before.page } : {}),
    jobs,
    extraction: {
      outcome: 'read',
      method: 'catalog',
      board: boardKey(board),
      skipped: found.length - all.length,
      ...(capped ? { partial: { reason: 'max_jobs' as const } } : {}),
    },
    board,
    requests: before?.requests ?? 0,
    complete: whole,
    answered: answer,
    asOf: row?.lastCompleteAt !== undefined ? { readAt: row.lastCompleteAt } : {},
  };
}

/** `a` strictly later than the catalog's read `readAt` (any time is, when it has none). */
const later = (a: string, readAt: string | undefined) =>
  readAt === undefined || Date.parse(a) > Date.parse(readAt);

/**
 * #374: weighs an answer's jobs against the person's own: a job they closed after the catalog's
 * read (or hold closed, with no read to weigh) is left out, and so is one they read after it,
 * which the answer may not change (`newer`, still listed by this page). Neither takes part in
 * ranking, so the shown lists and the candidates are the person's newer reads'.
 */
async function weigh(
  userId: string,
  jobs: JobPosting[],
  asOf: { readAt?: string },
  deps: CrawlWorkerDeps,
): Promise<{ fresh: JobPosting[]; newer: string[] }> {
  if (jobs.length === 0) return { fresh: jobs, newer: [] };
  const held = await deps.sightings(
    userId,
    jobs.map((j) => j.jobId),
  );
  const fresh: JobPosting[] = [];
  const newer: string[] = [];
  for (const j of jobs) {
    const s = held.get(j.jobId);
    if (s?.closedAt !== undefined && later(s.closedAt, asOf.readAt)) continue;
    if (s !== undefined && s.closedAt === undefined && later(s.readAt, asOf.readAt)) {
      newer.push(j.jobId);
      continue;
    }
    fresh.push(j);
  }
  return { fresh, newer };
}

/** #374: the jobs among these the person read strictly after the catalog's read. */
async function readAfter(
  userId: string,
  jobIds: string[],
  asOf: { readAt?: string },
  deps: CrawlWorkerDeps,
): Promise<Set<string>> {
  if (jobIds.length === 0) return new Set();
  const held = await deps.sightings(userId, jobIds);
  return new Set(
    jobIds.filter((id) => {
      const s = held.get(id);
      return s !== undefined && later(s.readAt, asOf.readAt);
    }),
  );
}

export async function processRecord(
  record: SQSRecord,
  deps: CrawlWorkerDeps,
): Promise<CrawlOutcome> {
  const parsed = crawlMessage.safeParse(safeJson(record.body));
  if (!parsed.success) {
    // Nothing to retry: let it fail through to the dead-letter queue for inspection.
    logger.error('Malformed message', { messageId: record.messageId });
    throw new Error('Malformed message');
  }
  const { userId, crawlId } = parsed.data;
  const receiveCount = Number(record.attributes.ApproximateReceiveCount);

  // T12: nothing new is written for an account being deleted; its final sweep removes the rest.
  if (await deps.isBeingDeleted(userId)) {
    logger.info('Account is being deleted; skipping', { crawlId });
    return 'skipped';
  }
  // #50: a company crawl's end moves its list run on (queues the next company, or ends the list).
  // The crawl itself has ended by then: a failure here is the list's, never the crawl's. The
  // message comes back (`start` finds the crawl ended and moves the list on); on its last
  // receive it is dead-lettered at once, so the alarm says a list is stuck.
  const handOff = async (listId: string) => {
    try {
      await deps.advanceList(userId, listId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (receiveCount < MAX_RECEIVES) {
        const seconds = RETRY_BACKOFF_SECONDS[receiveCount - 1] ?? 0;
        await deps.delayRetry(record, seconds).catch(() => undefined);
        logger.warn('List run not moved on; will retry', { crawlId, receiveCount, reason });
      } else {
        logger.error('List run not moved on after the last attempt', { crawlId, reason });
        await deps.delayRetry(record, 0).catch(() => undefined);
      }
      throw new ListHandOffError(reason);
    }
  };
  const crawl = await deps.repo.start(userId, crawlId);
  if (!crawl) {
    logger.info('Crawl missing or already finished; skipping', { crawlId });
    // #50: a company crawl that ended, but whose list was not moved on (the attempt failed
    // after `finish`): move it on now.
    const ended = await deps.repo.getCrawl(userId, crawlId);
    if (ended?.parentCrawlId) await handOff(ended.parentCrawlId);
    return 'skipped';
  }
  const moveListOn = async () => {
    if (crawl.parentCrawlId) await handOff(crawl.parentCrawlId);
  };
  // #50: each attempt of a company crawl shows its list is still moving (a retried attempt can
  // wait out the queue's visibility timeout first).
  // Best effort: the crawl goes on if the mark fails.
  if (crawl.parentCrawlId) {
    await deps.touchList(userId, crawl.parentCrawlId).catch((error: unknown) => {
      logger.warn('List run not marked as moving', {
        crawlId,
        reason: error instanceof Error ? error.message : String(error),
      });
    });
  }
  // #385: a brought job's crawl reads no site (its `url` is its own source, `paste:<jobId>`).
  const host = crawl.kind === 'paste' ? 'a brought job' : new URL(crawl.url).hostname;
  let brought: BroughtReading | undefined;
  const audit = (
    name: string,
    summary: string,
    detail: AuditInput['detail'],
  ): Omit<AuditInput, 'userId'> => ({
    auditId: deps.newId(),
    name,
    entity: { type: 'crawl', id: crawlId },
    actor: 'system',
    summary,
    ...(detail ? { detail } : {}),
  });
  const fail = async (error: CrawlError) => {
    await deps.repo.finish(
      crawl,
      { status: 'failed', error },
      audit('crawl.failed', `Crawl failed: ${host} (${error.code})`, { code: error.code }),
    );
    await moveListOn();
    logger.info('Crawl failed', {
      crawlId,
      code: error.code,
      reason: error.message,
      attempts: crawl.attempts,
    });
    return 'failed' as const;
  };
  const retryLater = async (seconds: number, reason: string) => {
    await deps.delayRetry(record, seconds).catch(() => undefined);
    logger.warn('Attempt failed; will retry', { crawlId, receiveCount, seconds, reason });
    throw new RetryLaterError(reason);
  };

  const { catalog } = deps;
  // #498: a platform held until its adapter is on (Workday's, until #503) is never requested, on
  // any hop: a redirect, a board a page embeds, a list's company, a description, a robots.txt.
  const hold = heldHostCheck(catalog);
  // #374: the catalog is asked once per board in this attempt, before the board is requested at
  // all: by the link, by a page that embeds it, and on the redirect hop that would reach it.
  const gateOf = catalog ? gateOncePerBoard((b: Board) => gateBoard(b, catalog)) : undefined;
  // #392: a board only the catalog reads is asked only whether it was opted out or paused.
  const gateOnly = catalog
    ? gateOncePerBoard((b: CatalogOnlyBoard) => gateCatalogOnlyBoard(b, catalog))
    : undefined;
  // #462: a host no adapter names is asked as a sitemap board (`sitemap:<host>`), once a host.
  const gateHost = catalog ? gateOncePerKey((key) => gateByRow(key, catalog)) : undefined;
  // One fetcher for the crawl: it remembers robots.txt for the descriptions too.
  const fetch = deps.newFetcher(async (url, hop) => {
    // Held first: the catalog is not asked about a board that is not requested.
    await hold(url.hostname);
    if (!gateOf) return;
    const found = adapterForUrl(url);
    // #462: a sitemap board covers its whole host, its robots.txt included.
    if (found === undefined) {
      const key = sitemapHostKey(url);
      if (gateHost && key !== undefined) await gateHost(key);
    }
    // A robots.txt names no board (`boards.greenhouse.io/robots.txt` is not one).
    if (url.pathname === '/robots.txt') return;
    const board = boardForUrl(url.href);
    if (board === undefined) {
      // #392: a Gem link is read as a page, but never once its employer opted out.
      if (gateOnly && found && isCatalogOnly(found.ref)) await gateOnly(found.ref);
      return;
    }
    const answer = await gateOf(board);
    // A redirect into a `failing` or `blocked` board: the catalog answers, nothing is asked.
    if (answer.kind === 'catalog')
      throw new AnswerFromCatalog(answer.catalog, board, undefined, 0, hop.pageRequested);
  });
  try {
    if (crawl.kind === 'list') {
      const summary = await withDeadline(
        deps.runList(crawl),
        deps.remainingMs() - SAFETY_MARGIN_MS,
      );
      logger.info('List run started', { crawlId, attempts: crawl.attempts, ...summary });
      return 'succeeded';
    }
    const {
      page,
      jobs: read,
      extraction,
      board,
      requests,
      complete,
      gate,
      answered,
      asOf,
    } = await withDeadline(
      (async (): Promise<Reading> => {
        // #385: a job the person brought: their text, matched to the catalog's job when it has
        // it, and no request to any site. Never complete: it closes nothing.
        if (crawl.kind === 'paste') {
          const { paste } = crawl;
          if (paste?.description === undefined) {
            throw new Error('A brought job crawl without its text');
          }
          brought = await broughtReading({ ...paste, description: paste.description }, catalog);
          return {
            jobs: [brought.posting],
            extraction: { outcome: 'read', method: paste.origin, skipped: 0 },
            requests: 0,
            complete: false,
          };
        }
        // #374: the API found the link's board or job in the catalog: no request to the site
        // (unless the one job closed since, on a board that is read: then its posting is).
        if (crawl.catalog) {
          const answered = await fromCatalog(crawl.catalog, linkedBoard(crawl.url), deps);
          if (answered) return answered;
        }
        try {
          const reading = await readJobs(crawl.url, fetch, {
            now: deps.now(),
            sleep: deps.sleep,
            hold: (board) => hold(boardHost(board)),
            ...(gateOf ? { gate: gateOf } : {}),
          });
          await deps.storePage(crawlKeys(userId, crawlId).page, reading.page);
          return reading;
        } catch (error) {
          // A `failing` or `blocked` board, reached through a redirect, an embed or a list.
          if (error instanceof AnswerFromCatalog) {
            // The page that led there was read (a redirect or an embed): it is kept and counted.
            if (error.page) await deps.storePage(crawlKeys(userId, crawlId).page, error.page);
            const answered = await fromCatalog(error.catalog, error.board, deps, error);
            // Only a held board answers here, and it never leaves the posting to the site.
            if (!answered) throw new FetchError('not_seen', false);
            return answered;
          }
          throw error;
        }
      })(),
      deps.remainingMs() - SAFETY_MARGIN_MS,
    );
    const key = crawlKeys(userId, crawlId).page;
    const { saved, closed, listedJobIds, fit, share, described } = await withDeadline(
      (async () => {
        // #374: a catalog answer leaves out the jobs the person closed after its read (or holds
        // closed, with no read to weigh): they keep no place among the shown or the candidates.
        const { fresh: jobs, newer: kept } = asOf
          ? await weigh(userId, read, asOf, deps)
          : { fresh: read, newer: [] as string[] };
        // T08c: filter every job, rank each company's candidates, then save with the result.
        const inputs = await deps.fitInputs(userId);
        // #50: a list's company crawl keeps only its share of the list's one AI run.
        const share = crawl.listShare ?? inputs.relevanceMaxJobs;
        const expiresAt = Math.floor(deps.now().getTime() / 1000) + inputs.expiryDays * 86_400;
        const fit = await fitJobs(userId, jobs, inputs, deps.shown, deps.putAsideAmong);
        // T08d3: the top candidates' descriptions, where the board's list has none (never for
        // a catalog answer, which makes no request to the site).
        const described =
          board && !answered
            ? await describeCandidates(userId, board, fit, share, fetch, deps)
            : undefined;
        const found = withTextSponsorship(
          described
            ? fit.jobs.map((j) => ({ ...j, ...described.descriptions.get(j.jobId) }))
            : fit.jobs,
        );
        const context = {
          sourceId: crawl.sourceId,
          crawlId,
          expiresAt,
          ...(asOf ? { asOf } : {}),
        };
        const saved = await deps.saveJobs(userId, found, context);
        await deps.markOverLimit(userId, fit.pushedOut, expiresAt);
        // Closed jobs free their places in their company's shown list.
        const release = async (closedJobs: ClosedJob[]) => {
          const byCompany = new Map<string, string[]>();
          for (const j of closedJobs)
            byCompany.set(j.companyKey, [...(byCompany.get(j.companyKey) ?? []), j.jobId]);
          for (const [companyKey, ids] of byCompany)
            await deps.shown.release(userId, companyKey, ids);
        };
        if (described && described.gone.length > 0) {
          await release(await deps.closeGone(userId, described.gone, expiresAt));
        }
        const done = {
          saved,
          fit,
          share,
          described,
          listedJobIds: undefined as string[] | undefined,
        };
        if (extraction.outcome !== 'read') return { ...done, closed: 0 };
        // T07c: what this page lists now. Only a complete crawl can tell a job is gone;
        // a partial one keeps what it knew and adds what it read.
        const seen = [...jobs.map((j) => j.jobId), ...kept];
        const previous = await deps.listedJobIds(userId, crawl.sourceId);
        if (!complete) return { ...done, closed: 0, listedJobIds: listed(seen, previous) };
        const current = new Set(seen);
        const missing = previous.filter((id) => !current.has(id));
        // #374: the catalog's read closes only what the person last read before it; a job a
        // newer read of theirs found stays listed.
        const newer = asOf ? await readAfter(userId, missing, asOf, deps) : new Set<string>();
        const gone = missing.filter((id) => !newer.has(id));
        // As of the catalog's read, so its next answer of that read can open them again.
        const closedJobs =
          asOf?.readAt !== undefined
            ? await deps.closeJobs(userId, crawl.sourceId, gone, expiresAt, asOf.readAt)
            : await deps.closeJobs(userId, crawl.sourceId, gone, expiresAt);
        await release(closedJobs);
        return { ...done, closed: closedJobs.length, listedJobIds: [...seen, ...newer] };
      })(),
      deps.remainingMs() - SAFETY_MARGIN_MS,
    );
    const stats = {
      jobsFound: saved.found,
      jobsNew: saved.created,
      jobsUpdated: saved.updated,
      jobsClosed: closed,
      jobsRelevant: fit.relevant,
      jobsOverLimit: fit.overLimit,
      pagesFetched: requests,
      ...(described ? { descriptions: described.stats } : {}),
    };
    const gone = new Set(described?.gone);
    const ended = await deps.repo.finish(
      crawl,
      {
        status: 'succeeded',
        ...(page
          ? {
              result: {
                finalUrl: page.url,
                httpStatus: page.status,
                contentType: page.contentType,
                bytes: page.body.byteLength,
                s3Key: key,
              },
            }
          : {}),
        stats,
        // T08d: what the LLM scores next, when this crawl has an AI source. #50: a company
        // crawl of a list keeps its share for the list's AI run.
        ...((crawl.aiSource && crawl.aiSource !== 'none') || crawl.parentCrawlId
          ? { candidates: fit.ranked.filter((id) => !gone.has(id)).slice(0, share) }
          : {}),
        extraction,
        // #374: what the catalog answered (a held board's read date, for the search page), when
        // the worker found it itself: a redirect, an embed or a list run's company.
        ...(answered && !crawl.catalog ? { catalog: answered } : {}),
        source: {
          kind: crawl.kind === 'paste' ? 'pasted' : board ? 'ats_board' : 'unknown',
          ...(board ? { ats: board.ats } : {}),
          lastFound: saved.found,
          ...(listedJobIds !== undefined ? { listedJobIds } : {}),
        },
      },
      audit('crawl.succeeded', `Crawl succeeded: ${host}, ${saved.found} jobs`, {
        bytes: page?.body.byteLength ?? 0,
        jobsFound: saved.found,
        jobsNew: saved.created,
        jobsClosed: closed,
        jobsRelevant: fit.relevant,
        jobsOverLimit: fit.overLimit,
      }),
    );
    // #385: a brought job the catalog does not have counts its site, once: when the job is new
    // (bringing it again counts nothing), after the one end.
    const link = crawl.paste?.link;
    const fresh = (saved.madeHere ?? 0) > 0;
    // A link to a board an adapter reads (a posting since closed, say) is no missing site.
    const onAdapterBoard =
      link !== undefined &&
      broughtBoards(link, crawl.paste?.companyName ?? '').some((each) => !each.byName);
    if (
      ended &&
      fresh &&
      catalog &&
      brought?.looked &&
      !brought.match &&
      link !== undefined &&
      !onAdapterBoard
    ) {
      await catalog.countMissing(missingSite(link)).catch((error: unknown) => {
        logger.warn('Missing site not counted', { crawlId, error: error as Error });
      });
    }
    // #374: a board the catalog does not hold, read and found to list jobs, joins it.
    if (catalog && gate && board && read.length > 0) {
      await addReadBoard(board, gate, crawl.parentCrawlId ? 'list' : 'user', catalog);
    }
    logger.info('Crawl succeeded', {
      crawlId,
      bytes: page?.body.byteLength ?? 0,
      attempts: crawl.attempts,
      ...stats,
      outcome: extraction.outcome,
      method: extraction.method,
      board: extraction.board,
      skipped: extraction.skipped,
      partial: extraction.partial?.reason,
    });
    await moveListOn();
    return 'succeeded';
  } catch (error) {
    if (error instanceof RetryLaterError || error instanceof ListHandOffError) throw error;
    const lastAttempt = receiveCount >= MAX_RECEIVES;
    const backoff = RETRY_BACKOFF_SECONDS[receiveCount - 1] ?? 0;

    if (error instanceof FetchError) {
      const crawlError = crawlErrorFrom(error);
      // A board's format changed under us: worth a look, not an alarm.
      if (error.code === 'unreadable_feed')
        logger.error('Job board feed unreadable', { crawlId, reason: error.message });
      // Expected outcomes of crawling the web: recorded on the crawl, never dead-lettered.
      if (!error.retriable || lastAttempt) return await fail(crawlError);
      await deps.repo.recordRetry(userId, crawlId, crawlError);
      return await retryLater(Math.max(backoff, error.retryAfterSeconds ?? 0), crawlError.message);
    }

    // Our own failure (a bug, an AWS outage, the time limit): retry; on the last attempt,
    // end the crawl clearly, then dead-letter the message so the alarm fires.
    const reason = error instanceof Error ? error.message : String(error);
    if (!lastAttempt) return await retryLater(backoff, reason);
    logger.error('Crawl failed on its last attempt', { crawlId, reason });
    await fail({ code: 'internal', message: CRAWL_ERRORS.internal }).catch(() => undefined);
    await deps.delayRetry(record, 0).catch(() => undefined);
    throw error;
  }
}

function safeJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function queueUrlFromArn(arn: string): string {
  const [, , , region, account, name] = arn.split(':');
  return `https://sqs.${region}.amazonaws.com/${account}/${name}`;
}

/**
 * #374: the catalog's deps, where this function's env names the catalog (it always does once
 * deployed; tests and old stacks have none, and then no board is answered from or added to it).
 */
export function crawlCatalogDeps(
  client: ReturnType<typeof documentClient>,
  costMode: CrawlCatalogDeps['costMode'],
): CrawlCatalogDeps | undefined {
  const { CATALOG_BOARDS_TABLE_NAME, CATALOG_JOBS_TABLE_NAME, CATALOG_SWITCHES_PARAMETER } =
    process.env;
  if (!CATALOG_BOARDS_TABLE_NAME || !CATALOG_JOBS_TABLE_NAME || !CATALOG_SWITCHES_PARAMETER) {
    return undefined;
  }
  const boards = new CatalogBoardRepository(client, CATALOG_BOARDS_TABLE_NAME);
  const catalogJobs = new CatalogJobRepository(client, CATALOG_JOBS_TABLE_NAME);
  return {
    // Throws while they cannot be read: the board is then not read on a guess.
    switches: ssmCatalogSwitchesOrThrow(CATALOG_SWITCHES_PARAMETER),
    costMode,
    board: (key, signal) => boards.getBoard(key, signal ? { abortSignal: signal } : {}),
    jobs: async (key, jobId, signal) => {
      if (jobId === undefined) return catalogJobs.openJobs(key);
      const job = await catalogJobs.getJob(key, jobId, signal ? { abortSignal: signal } : {});
      return job ? [job] : [];
    },
    matchCandidates: (key, signal) =>
      catalogJobs.matchCandidates(key, {
        maxPages: BROUGHT_MATCH_PAGES,
        ...(signal ? { abortSignal: signal } : {}),
      }),
    addBoard: (board, maxBoards) => boards.addBoard(board, maxBoards),
    countMissing: (site) => boards.countMissing(site),
  };
}

const withCatalog = (catalog: CrawlCatalogDeps | undefined) => (catalog ? { catalog } : {});

let deps: CrawlWorkerDeps | undefined;
let currentContext: Context | undefined;
const processor = new BatchProcessor(EventType.SQS);

function defaultDeps(): CrawlWorkerDeps {
  const {
    CRAWLS_TABLE_NAME,
    SOURCES_TABLE_NAME,
    AUDIT_TABLE_NAME,
    USERS_TABLE_NAME,
    JOBS_TABLE_NAME,
    DOCUMENTS_BUCKET_NAME,
    PREFERENCES_TABLE_NAME,
    USAGE_TABLE_NAME,
    CRAWL_LIMITS_PARAMETER,
  } = process.env;
  if (
    !CRAWLS_TABLE_NAME ||
    !SOURCES_TABLE_NAME ||
    !AUDIT_TABLE_NAME ||
    !USERS_TABLE_NAME ||
    !JOBS_TABLE_NAME ||
    !DOCUMENTS_BUCKET_NAME ||
    !PREFERENCES_TABLE_NAME ||
    !USAGE_TABLE_NAME ||
    !CRAWL_LIMITS_PARAMETER
  ) {
    throw new Error('Table, bucket, and parameter names must be set');
  }
  const client = documentClient();
  const account = new AccountRepository(client, USERS_TABLE_NAME);
  const jobs = new JobRepository(client, JOBS_TABLE_NAME);
  const crawls = new CrawlRepository(client, {
    crawls: CRAWLS_TABLE_NAME,
    sources: SOURCES_TABLE_NAME,
    audit: AUDIT_TABLE_NAME,
    // Counting happens at submit; the worker only frees the crawl's active slot when it ends.
    usage: USAGE_TABLE_NAME,
  });
  const preferences = new PreferencesRepository(client, PREFERENCES_TABLE_NAME);
  const profiles = new ProfileRepository(client, USERS_TABLE_NAME);
  const crawlSettings = new CrawlSettingsRepository(client, PREFERENCES_TABLE_NAME);
  const shown = new CompanyLimitRepository(client, USAGE_TABLE_NAME);
  const limits = ssmCrawlLimits(CRAWL_LIMITS_PARAMETER);
  const s3 = new S3Client({});
  const sqs = new SQSClient({});
  const applicants = new ApplicantRepository(client, USERS_TABLE_NAME);
  const fitInputs = fitInputsLoader({ preferences, profiles, applicants, crawlSettings, limits });
  const storePage = async (key: string, page: FetchedPage) => {
    await s3.send(
      new PutObjectCommand({
        Bucket: DOCUMENTS_BUCKET_NAME,
        Key: key,
        Body: page.body,
        ContentType: page.charset
          ? `${page.contentType}; charset=${page.charset}`
          : page.contentType,
        // Expired by the bucket's lifecycle rule after 30 days.
        Tagging: `${CRAWL_PAGE_RETENTION_TAG.key}=${CRAWL_PAGE_RETENTION_TAG.value}`,
      }),
    );
  };
  const listRuns = new ListRunRepository(client, {
    crawls: CRAWLS_TABLE_NAME,
    sources: SOURCES_TABLE_NAME,
    audit: AUDIT_TABLE_NAME,
  });
  const catalog = crawlCatalogDeps(client, async () => (await limits()).costMode);
  const lists: ListRunDeps = {
    lists: listRuns,
    // #498: a list's companies on a platform held until its adapter is on are not picked.
    adaptersOn: () =>
      adaptersOnOrNone(catalog?.switches, (error) =>
        logger.warn('Could not read the catalog switches; held companies are skipped', {
          error: error as Error,
        }),
      ),
    getCrawl: (userId, crawlId) => crawls.getCrawl(userId, crawlId),
    getSource: (userId, sourceId) => crawls.getSource(userId, sourceId),
    finish: (crawl, outcome, audit) => crawls.finish(crawl, outcome, audit),
    newListFetcher: () => {
      const fetcher = createFetcher({ limits: LIST_FETCH_LIMITS, refuseHost: refusedHost });
      return (url, options) => fetcher.fetch(url, options);
    },
    storePage,
    fitInputs,
    limits,
    newId: ulid,
  };
  return {
    repo: crawls,
    runList: (crawl) => runList(crawl, lists),
    advanceList: (userId, listId) => advanceList(userId, listId, lists),
    touchList: (userId, listId) => listRuns.touch(userId, listId),
    isBeingDeleted: (userId) => account.isBeingDeleted(userId),
    newFetcher: (beforeHop) => {
      // #374: a site on the never-read list is never called, on any hop (a redirect included),
      // nor a board the catalog says is not read, its robots.txt included (`beforeHop`).
      const fetcher = createFetcher({
        refuseHost: refusedHost,
        ...(beforeHop ? { beforeHop } : {}),
      });
      return (url, options) => fetcher.fetch(url, options);
    },
    ...withCatalog(catalog),
    saveJobs: (userId, found, context) => jobs.save(userId, found, context),
    sightings: (userId, jobIds) => jobs.sightings(userId, jobIds),
    putAsideAmong: (userId, jobIds) => jobs.putAsideAmong(userId, jobIds),
    listedJobIds: async (userId, sourceId) => {
      const source = await crawls.getSource(userId, sourceId);
      return [...(source?.listedJobIds ?? [])];
    },
    closeJobs: (userId, sourceId, jobIds, expiresAt, closedAt) =>
      jobs.closeMissing(userId, sourceId, jobIds, expiresAt, closedAt),
    withDescription: (userId, jobIds) => jobs.withDescription(userId, jobIds),
    closeGone: (userId, jobIds, expiresAt) => jobs.closeGone(userId, jobIds, expiresAt),
    fitInputs,
    shown,
    markOverLimit: (userId, jobIds, expiresAt) => jobs.markOverLimit(userId, jobIds, expiresAt),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => new Date(),
    storePage,
    delayRetry: async (record, seconds) => {
      await sqs.send(
        new ChangeMessageVisibilityCommand({
          QueueUrl: queueUrlFromArn(record.eventSourceARN),
          ReceiptHandle: record.receiptHandle,
          VisibilityTimeout: seconds,
        }),
      );
    },
    newId: ulid,
    remainingMs: () => currentContext?.getRemainingTimeInMillis() ?? 60_000,
  };
}

export async function handler(event: SQSEvent, context: Context): Promise<SQSBatchResponse> {
  logger.addContext(context);
  currentContext = context;
  deps ??= defaultDeps();
  const current = deps;
  return processPartialResponse(
    event,
    (record: SQSRecord) => processRecord(record, current),
    processor,
    {
      context,
    },
  );
}

/**
 * #399: a crawled posting's text read for sponsorship, where it has a description and nothing
 * read it before (a catalog answer, a brought job). Read and silent, a stored word goes; with no
 * description the stored word stays. The employer's record is never touched here.
 */
export function withTextSponsorship(postings: JobPosting[]): JobPosting[] {
  return postings.map((posting) => {
    if (posting.sponsorshipTextRead || posting.description === undefined) return posting;
    const said = readSponsorship(posting.description);
    return {
      ...posting,
      ...(said !== undefined ? { sponsorshipText: said } : {}),
      // A cut description may have lost the line: a word it says is kept, but its silence never
      // clears one stored from the whole text.
      ...(posting.descriptionTruncated ? {} : { sponsorshipTextRead: true as const }),
    };
  });
}
