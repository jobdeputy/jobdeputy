import { z } from 'zod';
import { jobId } from './crawl.js';
import { TermIndex, termKey } from './match-score.js';
import { expectedVersion, SKILL_MAX } from './profile.js';

/**
 * #614: the person's answer to a skill a job asks for that their résumé lacks, kept so it is
 * asked once (`users` → `SKILL_ANSWERS`). "I have it" is not one of these: it adds the skill to
 * the profile's skills (`POST /me/profile/skills`, save_skills), which tailoring treats as
 * evidence. The two kept here are never evidence of anything:
 *
 * - `learning`: the person means to learn it. NOT a skill they have: never written to the
 *   profile's skills, never given to a draft as a confirmed skill, and the draft checks (which
 *   read the profile's skills alone) keep refusing it. Kept with the jobs that asked for it.
 * - `not_for_me`: the person doesn't want it; left out of later missing-skills lists.
 */
export const SKILL_ANSWER_KINDS = ['learning', 'not_for_me'] as const;
export type SkillAnswerKind = (typeof SKILL_ANSWER_KINDS)[number];

/** Answers kept, at most (each skill once). */
export const MAX_SKILL_ANSWERS = 200;
/** Jobs kept with a learning skill, at most: the newest are kept. */
export const MAX_LEARNING_JOBS = 20;

/** One kept answer, as stored and shown. `jobIds`: `learning` only, the jobs that asked for it. */
export interface SkillAnswer {
  skill: string;
  answer: SkillAnswerKind;
  jobIds?: string[];
  /** When the person last gave this answer (ISO time). */
  at: string;
}

/** `GET /me/skill-answers`: every answer, with the item's version (0: none saved). */
export interface SkillAnswers {
  version: number;
  entries: SkillAnswer[];
}

const skillText = z.string().trim().min(1).max(SKILL_MAX);

/**
 * `PUT /me/skill-answers` (the person's own, in the app): every answer as it is to be, at the
 * version read. What the app sends to undo an answer: the list without it.
 */
export const skillAnswersInput = z.strictObject({
  version: expectedVersion,
  entries: z
    .array(
      z.strictObject({
        skill: skillText,
        answer: z.enum(SKILL_ANSWER_KINDS),
        jobIds: z.array(jobId).max(MAX_LEARNING_JOBS).optional(),
      }),
    )
    .max(MAX_SKILL_ANSWERS),
});
export type SkillAnswersInput = z.infer<typeof skillAnswersInput>;

/**
 * An assistant's answers, each after the person gave it (save_skill_answers): `learning` or
 * `not_for_me` replaces any answer the skill had; `clear` removes it (the person changed their
 * mind). `jobId`: the job that asked for a learning skill.
 */
export const SKILL_ANSWER_CHANGES = ['learning', 'not_for_me', 'clear'] as const;
export const newSkillAnswersInput = z.strictObject({
  answers: z
    .array(
      z.strictObject({
        skill: skillText,
        answer: z.enum(SKILL_ANSWER_CHANGES),
        jobId: jobId.optional(),
      }),
    )
    .min(1)
    .max(10),
});
export type NewSkillAnswersInput = z.infer<typeof newSkillAnswersInput>;

/**
 * The key two names of one skill share, as the match score matches them ("K8s" and
 * "Kubernetes"): a missing keyword and an answer are the same skill when their keys are. Read
 * with a capital first, as a name: in running text "go" is a verb, but a skill "go" is Go.
 */
export function skillKey(skill: string): string {
  const name = skill.trim();
  return (
    termKey(name.charAt(0).toLocaleUpperCase('en') + name.slice(1)) || name.toLocaleLowerCase('en')
  );
}

/** Whether the profile's skills hold a skill: by name, or shown in one as the score reads it. */
export function holdsSkill(held: readonly string[]): (skill: string) => boolean {
  const keys = new Set(held.map(skillKey));
  const shown = new TermIndex(held.join('\n'));
  return (skill) => keys.has(skillKey(skill)) || shown.has(skill);
}

/** A job's missing keywords, as a score keeps them (`missingProven`, `missingUnproven`). */
export interface MissingKeywords {
  missingProven: string[];
  missingUnproven: string[];
}

/** The answers still in force: one whose skill the profile now shows is over (having it wins). */
export function openAnswers(
  answers: readonly SkillAnswer[],
  held: readonly string[],
): SkillAnswer[] {
  const have = holdsSkill(held);
  return answers.filter((a) => !have(a.skill));
}

/**
 * A score's missing keywords with the person's answers applied, for what is shown and asked:
 * one the profile's skills now show moves to `missingProven` (as scoring again would sort it);
 * one on the learning list moves to `missingLearning` (still missing, never shown true); one
 * answered `not_for_me` is left out. The score itself is never changed.
 */
export function sortMissing<T extends MissingKeywords>(
  score: T,
  answers: readonly SkillAnswer[],
  held: readonly string[],
): T & { missingLearning: string[] } {
  const have = holdsSkill(held);
  const byKey = new Map(answers.map((a) => [skillKey(a.skill), a.answer]));
  const missingProven = [...score.missingProven];
  const missingUnproven: string[] = [];
  const missingLearning: string[] = [];
  for (const term of score.missingUnproven) {
    const answer = byKey.get(skillKey(term));
    if (have(term)) missingProven.push(term);
    else if (answer === 'learning') missingLearning.push(term);
    else if (answer !== 'not_for_me') missingUnproven.push(term);
  }
  return { ...score, missingProven, missingUnproven, missingLearning };
}

/**
 * The learning-list skills to prepare for a job: those answered for it, and those it asks for
 * (`asked`: its keywords). A skill the profile now shows is not one.
 */
export function learningForJob(
  answers: readonly SkillAnswer[],
  job: { jobId: string; asked: readonly string[] },
  held: readonly string[],
): string[] {
  const asked = new Set(job.asked.map(skillKey));
  return openAnswers(answers, held)
    .filter(
      (a) =>
        a.answer === 'learning' &&
        (a.jobIds?.includes(job.jobId) === true || asked.has(skillKey(a.skill))),
    )
    .map((a) => a.skill);
}
