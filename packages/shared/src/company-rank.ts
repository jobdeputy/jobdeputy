/**
 * T08c: how one company's shown jobs are ranked, shared by the crawl worker (which keeps the
 * best N per company) and the API (#49, which lists companies by their best job).
 */

import { z } from 'zod';
import { jobId } from './crawl.js';

/** What the company's `usage` item remembers about each shown job, to rank it again later. */
export interface ShownEntry {
  /** Priority of the role it matched (1–100). */
  p: number;
  /** #760: its title only has the role's words, about something else (the filter's `wordsOnly`). */
  w?: true;
  /** `postedAt`, when known. */
  t?: string;
  /** T08d: the LLM's score (0–100), when it has scored the job. */
  s?: number;
}

export interface RankedJob extends ShownEntry {
  jobId: string;
}

/**
 * #49: a `RankedJob` read back from a client (`GET /me/companies`' cursor). Kept beside the
 * interfaces so a new rank field is added to both; the type check below fails if they part.
 */
export const rankedJobSchema = z.strictObject({
  jobId,
  p: z.number().int(),
  w: z.literal(true).optional(),
  t: z.string().max(64).optional(),
  s: z.number().int().optional(),
});
type SameKeys<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : never
  : never;
const _rankFieldsMatch: SameKeys<z.infer<typeof rankedJobSchema>, RankedJob> = true;
void _rankFieldsMatch;

/** A parsed cursor as a `RankedJob` (optional fields left out rather than undefined). */
export function toRankedJob({ jobId, p, w, t, s }: z.infer<typeof rankedJobSchema>): RankedJob {
  return {
    jobId,
    p,
    ...(w ? { w } : {}),
    ...(t !== undefined ? { t } : {}),
    ...(s !== undefined ? { s } : {}),
  };
}

/**
 * Scored jobs first, higher score first (evidence beats none); then higher priority, then a title
 * that names the role before one that only has its words (#760),
 * then a known visa sponsor (`sponsor`, #554: worked out when Matches is read, never saved, only
 * for a person who needs one), then newer, then by ID so the order is always the same.
 */
export function compareRank(
  a: RankedJob & { sponsor?: boolean },
  b: RankedJob & { sponsor?: boolean },
): number {
  if ((a.s === undefined) !== (b.s === undefined)) return a.s === undefined ? 1 : -1;
  if (a.s !== undefined && b.s !== undefined && a.s !== b.s) return b.s - a.s;
  if (a.p !== b.p) return b.p - a.p;
  if (Boolean(a.w) !== Boolean(b.w)) return a.w ? 1 : -1;
  if (Boolean(a.sponsor) !== Boolean(b.sponsor)) return a.sponsor ? -1 : 1;
  if ((a.t ?? '') !== (b.t ?? '')) return (b.t ?? '') < (a.t ?? '') ? -1 : 1;
  return a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0;
}

/** #760: a job's rank with what the filter's verdict on it says of its title. */
export function withTitle(
  { w: _, ...rank }: RankedJob,
  job: { filter?: { wordsOnly?: true | undefined } | undefined },
): RankedJob {
  return { ...rank, ...(job.filter?.wordsOnly ? { w: true as const } : {}) };
}

/** A company's shown jobs (`usage` `COMPANY#` `shown`), best first. */
export function rankShown(shown: Record<string, ShownEntry>): RankedJob[] {
  return Object.entries(shown)
    .map(([jobId, entry]) => ({ jobId, ...entry }))
    .sort(compareRank);
}
