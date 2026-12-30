import { z } from 'zod';
import { expectedVersion } from './profile.js';

/**
 * #1267: what the person did in each job, in their own words (`users` → `OWN_WORDS`), so a résumé
 * can be written from them and not from an older résumé an AI wrote. Kept as typed: nothing
 * rewrites, shortens or corrects them. Kept with the person, not a file: a new upload, another
 * default or a deleted résumé never loses them, so each job here has its own title and employer.
 */

/** Jobs kept, at most: as many as a résumé has. */
export const MAX_OWN_WORDS_JOBS = 12;
/**
 * One answer, at most. 12 jobs × 3 answers × 2,000 characters of 3 bytes (Devanagari, CJK) is
 * 216 kB, inside DynamoDB's 400 kB an item.
 */
export const OWN_WORDS_MAX = 2000;

/** The three questions: what they did, what they're proud of, and what changed because of them. */
export const OWN_WORDS_QUESTIONS = ['did', 'proud', 'changed'] as const;
export type OwnWordsQuestion = (typeof OWN_WORDS_QUESTIONS)[number];

const words = z.string().trim().min(1).max(OWN_WORDS_MAX).optional();
const name = z.string().trim().min(1).max(120);
/** As the résumé writes it, for example "Mar 2021" (`resumeExperience`). */
const date = z.string().trim().min(1).max(40).optional();

const ownWordsJobInput = z
  .strictObject({
    /** The app's own (a UUID): the same job keeps it when its title or dates are corrected. */
    id: z.uuid(),
    title: name,
    employer: name,
    start: date,
    end: date,
    did: words,
    proud: words,
    changed: words,
  })
  .refine((job) => OWN_WORDS_QUESTIONS.some((question) => job[question] !== undefined), {
    message: 'Answer at least one question.',
    path: ['did'],
  });

/**
 * `PUT /me/own-words` (the person's own, in the app): every job as it is to be, at the version
 * read. One left out is deleted.
 */
export const ownWordsInput = z.strictObject({
  version: expectedVersion,
  jobs: z
    .array(ownWordsJobInput)
    .max(MAX_OWN_WORDS_JOBS)
    .refine((jobs) => new Set(jobs.map((job) => job.id)).size === jobs.length, {
      message: 'Each job once.',
    }),
});
export type OwnWordsInput = z.infer<typeof ownWordsInput>;

/** One job's words, as stored and shown. */
export type OwnWordsJob = OwnWordsInput['jobs'][number] & {
  /** When the person last changed it (ISO time). */
  at: string;
};

/** `GET /me/own-words`: every job, with the item's version (0: none saved). */
export interface OwnWords {
  version: number;
  jobs: OwnWordsJob[];
}
