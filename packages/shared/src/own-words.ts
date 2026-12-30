import { z } from 'zod';
import { expectedVersion } from './profile.js';
import type { StructuredResume } from './resume.js';
import { cutAtWord } from './text.js';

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

/** What tailoring reads of one job's words, and of all of them (characters), so a prompt has a size. */
export const OWN_WORDS_READ_PER_JOB = 3_000;
export const OWN_WORDS_READ = 12_000;

/** A résumé entry's own words: its ID in that résumé, and what the person wrote about it. */
export interface EntryWords {
  id: string;
  text: string;
}

/** A sentence that says what the person did not do, or that someone else did. */
const DENIED =
  /\b(?:not|never|nobody|cannot|no longer|no experience|(?:did|do|does|was|were|have|has|had|is|are|ca|could|would|wo)n['’]?t|(?:another|other|different) (?:team|person|department|company|group)|someone else|somebody else)\b/i;

/** A sentence about the person's health, leave or how a job ended: never a résumé's business. */
const PRIVATE =
  /\b(?:off sick|(?:sick|medical|maternity|paternity|parental|family|bereavement) leave|(?:was|were|got|been|being|felt) (?:sick|ill|pregnant|fired|laid off|let go|made redundant|depressed)|my (?:illness|health|pregnancy|surgery|divorce|disability|depression)|burn(?:ed|t) out)\b/i;

/**
 * The part of a person's words that can prove a skill or a number: every sentence but those that
 * deny something ("the Kafka part was another team, I never used it"), so naming a tool to say
 * they didn't use it never counts as using it. A sentence that does both proves nothing: too
 * little is safe here, too much is a false claim. English only: in other languages the model's
 * own rule stands alone. Private things (health, leave) are left out too. The model is given only
 * this part: shown the rest and told to leave it out, it still worked some of it in (#1267).
 */
export function claimedText(text: string): string {
  return text
    .split(/(?<=[.!?;])\s+|\n+/)
    .filter((sentence) => !DENIED.test(sentence) && !PRIVATE.test(sentence))
    .join('\n');
}

/**
 * A name as two spellings of it share it: one form of each accent (a PDF often splits them), no
 * case, no punctuation.
 */
const nameKey = (value: string) =>
  value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();

const yearOf = (date: string | undefined) => /\b(?:19|20)\d{2}\b/.exec(date ?? '')?.[0];

/** Both say when it started, in different years: two jobs, whatever their names. */
const otherTime = (a: { start?: string | undefined }, b: { start?: string | undefined }) => {
  const [one, two] = [yearOf(a.start), yearOf(b.start)];
  return one !== undefined && two !== undefined && one !== two;
};

/** Shares `room` out: each gets what it needs, or an even part of what the smaller ones leave. */
function shares(needs: readonly number[], room: number): number[] {
  const given = needs.map(() => 0);
  let left = room;
  const smallest = needs.map((need, i) => ({ need, i })).sort((a, b) => a.need - b.need);
  for (const [done, { need, i }] of smallest.entries()) {
    const part = Math.min(need, Math.floor(left / (smallest.length - done)));
    given[i] = part;
    left -= part;
  }
  return given;
}

/**
 * The words that belong to each experience entry of a résumé, in its order. The words are kept
 * with the person and not a file, so they are matched by employer, title and start; else by
 * employer and title where only one of each has them; else by an employer that both name once (a
 * title written another way). Never two that started in different years, and never a guess:
 * words that could be about two entries, or a job the résumé doesn't have, are left out.
 */
export function wordsForResume(
  experience: StructuredResume['experience'],
  jobs: readonly OwnWordsJob[],
): EntryWords[] {
  type Named = Pick<OwnWordsJob, 'employer' | 'title'> & { start?: string | undefined };
  const sameEmployer = (a: Named, b: Named) => nameKey(a.employer) === nameKey(b.employer);
  const sameJob = (a: Named, b: Named) =>
    sameEmployer(a, b) && nameKey(a.title) === nameKey(b.title);
  const sameStart = (a: Named, b: Named) =>
    a.start !== undefined && b.start !== undefined && nameKey(a.start) === nameKey(b.start);
  const matched = new Map<string, OwnWordsJob>();
  const taken = new Set<OwnWordsJob>();
  // The exact ones first, so a looser match never takes another entry's words.
  for (const same of [
    (a: Named, b: Named) => sameJob(a, b) && sameStart(a, b),
    sameJob,
    sameEmployer,
  ]) {
    for (const entry of experience) {
      if (matched.has(entry.id)) continue;
      const found = jobs.filter((job) => same(entry, job));
      const job = found[0];
      if (!job || found.length > 1 || taken.has(job) || otherTime(entry, job)) continue;
      if (experience.filter((other) => same(other, entry) || other === entry).length > 1) continue;
      matched.set(entry.id, job);
      taken.add(job);
    }
  }
  // Cut each answer, not the end of all of them: the last says what changed, and is the shortest.
  const written = experience.flatMap(({ id }) => {
    const job = matched.get(id);
    const answers = job ? OWN_WORDS_QUESTIONS.flatMap((question) => job[question] ?? []) : [];
    return answers.length > 0 ? [{ id, answers }] : [];
  });
  const size = (answers: readonly string[]) =>
    answers.reduce((sum, answer) => sum + answer.length + 1, 0);
  const rooms = shares(
    written.map(({ answers }) => Math.min(size(answers), OWN_WORDS_READ_PER_JOB)),
    OWN_WORDS_READ,
  );
  return written.map(({ id, answers }, i) => {
    const parts = shares(
      answers.map((answer) => answer.length),
      (rooms[i] ?? 0) - answers.length,
    );
    return { id, text: answers.map((answer, n) => cutAtWord(answer, parts[n] ?? 0)).join('\n') };
  });
}
