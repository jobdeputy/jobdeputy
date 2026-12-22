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
  /** `postedAt`, when known. */
  t?: string;
  /** T08d: the LLM's score (0–100), when it has scored the job. */
  s?: number;
  /** #554: the person needs visa sponsorship there, and the job is known to offer it. */
  v?: 1;
}

/** #554: `v` from the filter's reasons (`sponsor_in_text`, `sponsor_record`), saved with the job. */
export function sponsorRank(reasons: readonly string[] | undefined): Pick<ShownEntry, 'v'> {
  return reasons?.some((r) => r === 'sponsor_in_text' || r === 'sponsor_record') ? { v: 1 } : {};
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
  t: z.string().max(64).optional(),
  s: z.number().int().optional(),
  v: z.literal(1).optional(),
});
type SameKeys<A, B> = [keyof A] extends [keyof B]
  ? [keyof B] extends [keyof A]
    ? true
    : never
  : never;
const _rankFieldsMatch: SameKeys<z.infer<typeof rankedJobSchema>, RankedJob> = true;
void _rankFieldsMatch;

/** A parsed cursor as a `RankedJob` (optional fields left out rather than undefined). */
export function toRankedJob({ jobId, p, t, s, v }: z.infer<typeof rankedJobSchema>): RankedJob {
  return {
    jobId,
    p,
    ...(t !== undefined ? { t } : {}),
    ...(s !== undefined ? { s } : {}),
    ...(v !== undefined ? { v } : {}),
  };
}

/**
 * Scored jobs first, higher score first (evidence beats none); then higher priority,
 * then a known visa sponsor for a person who needs one (#554), then newer, then by ID so the
 * order is always the same.
 */
export function compareRank(a: RankedJob, b: RankedJob): number {
  if ((a.s === undefined) !== (b.s === undefined)) return a.s === undefined ? 1 : -1;
  if (a.s !== undefined && b.s !== undefined && a.s !== b.s) return b.s - a.s;
  if (a.p !== b.p) return b.p - a.p;
  if (a.v !== b.v) return a.v === undefined ? 1 : -1;
  if ((a.t ?? '') !== (b.t ?? '')) return (b.t ?? '') < (a.t ?? '') ? -1 : 1;
  return a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0;
}

/** A company's shown jobs (`usage` `COMPANY#` `shown`), best first. */
export function rankShown(shown: Record<string, ShownEntry>): RankedJob[] {
  return Object.entries(shown)
    .map(([jobId, entry]) => ({ jobId, ...entry }))
    .sort(compareRank);
}
