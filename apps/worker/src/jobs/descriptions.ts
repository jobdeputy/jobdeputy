import {
  type AdapterFetch,
  adapterFor,
  type Board,
  boardKey,
  FeedFormatError,
  ForeignHostError,
} from '@jobdeputy/catalog';
import type { DescriptionStats, JobPosting } from '@jobdeputy/db';
import { decodeBody, FetchError } from '../fetch/fetcher.js';
import type { FetchFn } from './crawl-jobs.js';
import { AnswerFromCatalog, CRAWL_LIMITS, REQUEST_MS, toPosting } from './crawl-jobs.js';

/**
 * T08d3: Greenhouse, Workday and (#64) Workable lists have no descriptions. A crawl reads the posting of
 * each top candidate that has none yet, through the board adapter's `readJob` (its
 * single-posting endpoint), so the LLM scores it with its description. A posting that answers
 * 404 or 410 is gone.
 */
export const DESCRIPTION_LIMITS = {
  /** Postings read per crawl (as many as a scoring run takes). */
  maxRequests: 50,
  /** Left for saving the jobs and finishing the crawl once reading stops. */
  reserveMs: 30_000,
} as const;

export type Description = Required<
  Pick<JobPosting, 'description' | 'descriptionTruncated' | 'descriptionHash'>
>;

export interface DescriptionReading {
  descriptions: Map<string, Description>;
  /** Jobs whose posting answered 404 or 410. */
  gone: string[];
  stats: DescriptionStats;
}

export interface DescriptionOptions {
  now: Date;
  /** Milliseconds left before the worker must stop. */
  remainingMs: () => number;
  sleep: (ms: number) => Promise<void>;
  /** The longest one request can take (`REQUEST_MS`). */
  requestMs?: number;
}

/** The time or request budget is spent before a posting's request: the rest are skipped. */
class OutOfBudget extends Error {}

/**
 * Reads the postings of `jobs` (best first) one by one, at least `hostGapMs` apart, while
 * the limits allow. Only a posting that is gone or blocks us changes what happens next:
 * a gone job is reported, and a block (403, 429) stops the reading. Nothing here fails
 * the crawl.
 */
export async function readDescriptions(
  board: Board,
  jobs: JobPosting[],
  fetch: FetchFn,
  options: DescriptionOptions,
): Promise<DescriptionReading> {
  const requestMs = options.requestMs ?? REQUEST_MS;
  const adapter = adapterFor(board);
  const descriptions = new Map<string, Description>();
  const gone: string[] = [];
  const stats: DescriptionStats = { fetched: 0, gone: 0, failed: 0, skipped: 0 };
  let requests = 0;
  // The budget is checked, and the gap kept, only when a posting is really requested: a job
  // the board cannot read alone costs nothing.
  const fetchPosting: AdapterFetch = async (url, fetchOptions) => {
    const wait = CRAWL_LIMITS.hostGapMs;
    if (
      requests >= DESCRIPTION_LIMITS.maxRequests ||
      options.remainingMs() - DESCRIPTION_LIMITS.reserveMs < wait + requestMs
    ) {
      throw new OutOfBudget();
    }
    // The list (or the previous posting) came from the same host just before.
    await options.sleep(wait);
    requests += 1;
    const page =
      fetchOptions?.json !== undefined
        ? await fetch(url, { json: fetchOptions.json })
        : await fetch(url);
    return { url: page.url, text: decodeBody(page) };
  };
  const context = { fetch: fetchPosting, now: options.now, companyKey: boardKey(board) };
  for (const [i, job] of jobs.entries()) {
    if (adapter.readJob === undefined) {
      stats.failed += 1;
      continue;
    }
    // #385: only a brought job has no link: it has its text, and is never on a board.
    if (job.jobUrl === undefined) continue;
    try {
      const posting = await adapter.readJob(
        board,
        {
          jobUrl: job.jobUrl,
          ...(job.externalId !== undefined ? { externalId: job.externalId } : {}),
        },
        context,
      );
      const read = posting && toPosting(posting);
      if (read?.description === undefined || read.descriptionHash === undefined) {
        stats.failed += 1;
        continue;
      }
      descriptions.set(job.jobId, {
        description: read.description,
        descriptionTruncated: read.descriptionTruncated ?? false,
        descriptionHash: read.descriptionHash,
      });
      stats.fetched += 1;
    } catch (error) {
      if (error instanceof OutOfBudget) {
        stats.skipped += jobs.length - i;
        break;
      }
      if (error instanceof FetchError && error.code === 'not_found') {
        gone.push(job.jobId);
        stats.gone += 1;
      } else if (error instanceof FetchError && error.code === 'blocked') {
        stats.failed += 1;
        stats.skipped += jobs.length - i - 1;
        break;
      } else if (
        error instanceof FetchError ||
        error instanceof FeedFormatError ||
        // A posting the adapter may not ask for: this job's description is not read.
        error instanceof ForeignHostError ||
        // #374: a posting that redirects into a board the catalog answers for: not read either.
        error instanceof AnswerFromCatalog
      ) {
        stats.failed += 1;
      } else {
        throw error;
      }
    }
  }
  return { descriptions, gone, stats };
}
