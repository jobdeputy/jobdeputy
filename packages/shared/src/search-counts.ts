import { z } from 'zod';
import { SKILL_MAX } from './profile.js';

// #1025: how many open jobs the person's saved search finds, for `GET /me/first-jobs`. "Match"
// means our rules keep the job for the saved roles and settings; no fit score is read or meant.

/** At most this many skills are listed. */
export const MAX_COUNTED_SKILLS = 8;
/** "Added this week": today and the six UTC days before it. */
export const ADDED_WITHIN_DAYS = 7;

const count = z.number().int().min(0);

export const countedJobsSchema = z.strictObject({
  total: count,
  /**
   * Those first seen by JobDeputy (`firstSeenAt`, not the posting's own date, which many lack)
   * today or in the six UTC days before. A new employer's jobs all count from the day it was
   * first read; a job posted again keeps its first day. So say "added", never "posted".
   */
  addedThisWeek: count,
  /** Those that name any skill: `topSkills` speaks for these only ("of the N that name skills"). */
  namingSkills: count,
  /** The skills most of them name, the most first: named, never "required". */
  topSkills: z
    .array(
      z.strictObject({
        skill: z.string().min(1).max(SKILL_MAX),
        /** How many of the jobs name it. */
        jobs: count,
        /**
         * Whether the person's profile has it, by the match score's names ("K8s" is "Kubernetes").
         * Absent when their profile could not be read: unknown, never "no".
         */
        inProfile: z.boolean().optional(),
      }),
    )
    .max(MAX_COUNTED_SKILLS),
});
export type CountedJobs = z.infer<typeof countedJobsSchema>;

export const searchCountsSchema = z.strictObject({
  /** Every open job that matches the saved search, also those Keep this job can't bring in. */
  matching: countedJobsSchema,
  /**
   * The part of `matching` that can be added with one click (Keep this job): its link names one
   * posting on a job board our crawl reads. Never more than `matching`.
   */
  addable: countedJobsSchema,
  /** The countries counted (ISO 3166-1 alpha-2): those searched that have published jobs. */
  countries: z.array(z.string()).min(1),
  /** The UTC day of the count, YYYY-MM-DD. */
  countedOn: z.iso.date(),
  /** Some jobs could not be read: every number is "at least". */
  partial: z.literal(true).optional(),
});
export type SearchCounts = z.infer<typeof searchCountsSchema>;
