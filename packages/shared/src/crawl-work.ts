import { crawlsCompanies, STALE_LIST_MS } from './lists.js';

/**
 * Whether JobDeputy is still at work on a search: one rule for the web app (its progress and
 * "stalled") and the MCP server's overview (#122). The API's own rule for replacing a stopped
 * search (crawls.ts `isActive`) uses the same limits, measured from when the search was sent.
 */

/** A search stuck reading its link this long has stopped (3 attempts with backoff end well within it). */
export const STALLED_MS = 15 * 60 * 1000;

/** A list run crawling its companies has stopped once it hasn't moved on for this long. */
export const LIST_STALLED_MS = STALE_LIST_MS;

/** How long after a search ends its AI scoring may take to start. */
export const SCORING_START_MS = 5 * 60 * 1000;

/** The parts of a search (as the API shows it) the rule reads. */
export interface CrawlWork {
  status: string;
  kind?: string | undefined;
  list?: { crawlIds: string[] } | undefined;
  createdAt: string;
  updatedAt?: string | undefined;
  startedAt?: string | undefined;
  finishedAt?: string | undefined;
  relevance?: { status: string } | undefined;
  aiSource?: string | undefined;
  stats?: { jobsRelevant?: number | undefined } | undefined;
}

/** Reading the link (queued or running). */
export function isReading(crawl: Pick<CrawlWork, 'status'>): boolean {
  return crawl.status === 'queued' || crawl.status === 'running';
}

/**
 * When the current stage stops counting as work (epoch ms): reading from when the search started;
 * scoring, or waiting for it to start, from when the search ended. Null once it is done. The AI
 * scores a search's jobs in a separate step after it succeeds, only when it used AI and kept some
 * jobs, so a search like that with no scoring yet is still at work.
 */
export function workDeadline(crawl: CrawlWork): number | null {
  if (isReading(crawl)) {
    // A list run: crawling its companies, until it stops moving on; before that, 15 minutes
    // from when it was sent.
    if (crawlsCompanies(crawl)) {
      return Date.parse(crawl.updatedAt ?? crawl.createdAt) + LIST_STALLED_MS;
    }
    if (crawl.kind === 'list') return Date.parse(crawl.createdAt) + STALLED_MS;
    return Date.parse(crawl.startedAt ?? crawl.createdAt) + STALLED_MS;
  }
  if (crawl.status !== 'succeeded') return null;
  const ended = Date.parse(crawl.finishedAt ?? '');
  if (crawl.relevance) return crawl.relevance.status === 'running' ? ended + STALLED_MS : null;
  const scores = crawl.aiSource !== undefined && crawl.aiSource !== 'none';
  const kept = (crawl.stats?.jobsRelevant ?? 0) > 0;
  return scores && kept ? ended + SCORING_START_MS : null;
}

/** Still at work: reading the link, or scoring what it found (an unreadable date never is). */
export function isCrawling(crawl: CrawlWork, now = Date.now()): boolean {
  const deadline = workDeadline(crawl);
  return deadline !== null && now < deadline;
}
