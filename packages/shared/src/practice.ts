import { z } from 'zod';
import { CHAT_BASE_PATH, chatUsage } from './chat.js';
import { jobId } from './crawl.js';

/**
 * #1213 (decision 0038): interview practice's contract, shared by its function and the web app
 * (docs/flows/practice.md). A practice is a few requests, one a step: the questions, the feedback
 * on each answer, the summary. The browser keeps the practice and sends what a step needs, so the
 * questions and answers it sends are untrusted; the job and the résumé are read by the server.
 */

/** `POST` here: a route of the chat's own REST API, which streams. */
export const PRACTICE_PATH = `/${CHAT_BASE_PATH}/practice`;

export const PRACTICE_QUESTIONS = 6;
export const PRACTICE_QUESTION_MAX_CHARS = 400;
export const PRACTICE_ANSWER_MAX_CHARS = 2_000;

export const PRACTICE_STEPS_PER_MINUTE = 5;
/** A whole practice: its questions, the feedback on each answer, its summary. */
export const PRACTICE_STEPS = PRACTICE_QUESTIONS + 2;
/** Five whole practices in a UTC day, for every tier; one in low-cost mode. */
export const PRACTICE_STEPS_PER_DAY = 5 * PRACTICE_STEPS;
export const LOW_COST_PRACTICE_STEPS_PER_DAY = PRACTICE_STEPS;

/** What the person did, what they would do, or what the job asks for that the résumé doesn't show. */
export const PRACTICE_KINDS = ['did', 'would', 'gap'] as const;
export type PracticeKind = (typeof PRACTICE_KINDS)[number];

export const practiceQuestion = z.strictObject({
  kind: z.enum(PRACTICE_KINDS),
  question: z.string().trim().min(1).max(PRACTICE_QUESTION_MAX_CHARS),
});
export type PracticeQuestion = z.infer<typeof practiceQuestion>;

const answer = z
  .string()
  .trim()
  .min(1, 'Write an answer first.')
  .max(
    PRACTICE_ANSWER_MAX_CHARS,
    `An answer can be at most ${PRACTICE_ANSWER_MAX_CHARS} characters.`,
  );

/** The body of `POST /chat/practice`. Any other field is refused. */
export const practiceRequest = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('questions'), jobId }),
  z.strictObject({ step: z.literal('feedback'), jobId, question: practiceQuestion, answer }),
  z.strictObject({
    step: z.literal('summary'),
    jobId,
    /** `answer: null`: skipped. */
    answers: z
      .array(z.strictObject({ question: practiceQuestion, answer: answer.nullable() }))
      .max(PRACTICE_QUESTIONS)
      .refine((all) => all.some((each) => each.answer !== null), 'Answer a question first.'),
  }),
]);
export type PracticeRequest = z.output<typeof practiceRequest>;

/** The feedback on an answer: what worked, how to make it stronger, what matters for this job. */
export const PRACTICE_PARTS = ['worked', 'stronger', 'job'] as const;
export type PracticePart = (typeof PRACTICE_PARTS)[number];

/** The summary: what they do well, and what to work on. */
export const PRACTICE_LISTS = ['well', 'work'] as const;
export type PracticeList = (typeof PRACTICE_LISTS)[number];

/** What a step gives, as the model writes it. */
export const practiceOutput = z.discriminatedUnion('type', [
  z.object({ type: z.literal('question'), question: practiceQuestion }),
  /** The next piece of a part's text. */
  z.object({ type: z.literal('part'), part: z.enum(PRACTICE_PARTS), text: z.string() }),
  /** One whole point of a list. */
  z.object({ type: z.literal('point'), list: z.enum(PRACTICE_LISTS), text: z.string() }),
]);
export type PracticeOutput = z.infer<typeof practiceOutput>;

/** One event of a step's answer. The last is always `done` or `error`. */
export const practiceEvent = z.discriminatedUnion('type', [
  ...practiceOutput.options,
  z.object({
    type: z.literal('notice'),
    /** `partial`: it stopped early, or gave less than asked for; `cut_short`: the longest answer. */
    notice: z.enum(['partial', 'cut_short']),
  }),
  z.object({
    type: z.literal('error'),
    problem: z.looseObject({
      title: z.string(),
      status: z.number(),
      detail: z.string().optional(),
      code: z.string().optional(),
      requestId: z.string().optional(),
    }),
  }),
  z.object({ type: z.literal('done'), usage: chatUsage }),
]);
export type PracticeEvent = z.infer<typeof practiceEvent>;
