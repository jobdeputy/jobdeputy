/**
 * T08c: at most N jobs shown per company (`companyKey` until the shared company list
 * exists, #40). A snapshot, ranked again on every crawl and every scoring run: the best
 * candidates are `counted`, the rest `over_limit`. "Best" is the LLM's score (T08d) when
 * there is one, then the matching role's priority, then a title that names the role (#760), then
 * the newest posting.
 */

import { compareRank, type RankedJob, type ShownEntry } from '@jobdeputy/shared';

export interface LimitResult {
  /** The company's shown jobs after this crawl. */
  shown: Record<string, ShownEntry>;
  /** This crawl's candidates that are shown. */
  counted: string[];
  /** This crawl's candidates that are not. */
  overLimit: string[];
  /** Jobs other pages listed that were shown and now are not. */
  pushedOut: string[];
}

/**
 * Ranks one company's jobs after a crawl. `read` holds every job this crawl read for
 * the company (whatever the filter said), `candidates` the ones it kept. Jobs shown
 * before that this crawl did not read (other pages list them) keep competing; jobs it
 * read and dropped leave the list.
 */
export function applyCompanyLimit(
  previous: Record<string, ShownEntry>,
  read: Set<string>,
  candidates: RankedJob[],
  limit: number,
): LimitResult {
  const others: RankedJob[] = Object.entries(previous)
    .filter(([jobId]) => !read.has(jobId))
    .map(([jobId, e]) => ({ jobId, ...e }));
  const ranked = [...others, ...candidates].sort(compareRank);
  const kept = ranked.slice(0, limit);
  const keptIds = new Set(kept.map((j) => j.jobId));
  // Not `w` yet (#760): the release before this one copies a saved rank into a page's cursor and
  // refuses a field it doesn't know, and a rollback goes one release back (0030). Every release
  // from this one reads it, so the next can store it.
  const shown: Record<string, ShownEntry> = {};
  for (const j of kept) {
    shown[j.jobId] = {
      p: j.p,
      ...(j.t !== undefined ? { t: j.t } : {}),
      ...(j.s !== undefined ? { s: j.s } : {}),
    };
  }
  return {
    shown,
    counted: candidates.filter((j) => keptIds.has(j.jobId)).map((j) => j.jobId),
    overLimit: candidates.filter((j) => !keptIds.has(j.jobId)).map((j) => j.jobId),
    pushedOut: others.filter((j) => !keptIds.has(j.jobId)).map((j) => j.jobId),
  };
}
