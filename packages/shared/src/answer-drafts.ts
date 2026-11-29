import { z } from 'zod';
import { aiSource } from './ai.js';
import { jobId } from './crawl.js';
import { TAILORING_ERRORS, type TailoringError } from './tailoring.js';

/**
 * #160: AI-drafted answers to an application form's open questions, on the person's click in
 * the extension. One request drafts a form's open questions (one AI run), for any Greenhouse
 * posting: for a job in the person's list from what JobDeputy holds, else from the posting as
 * the page shows it. The drafts are for the form at hand: the extension fills them in, marked,
 * for the person to check and edit; the run is deleted a month on (its `ttl`), and the answers
 * the person submits are saved by #119's "Save N new answers".
 */

/** Questions one run drafts (as the task's ANSWER_QUESTIONS_MAX); more are left unanswered. */
export const ANSWER_DRAFT_QUESTIONS = 6;
/** Questions a request may name (the form's open ones; beyond the drafted, null). */
export const ANSWER_DRAFT_QUESTIONS_MAX = 20;
/** The longest question, form field ID, and posting description a request may carry. */
export const ANSWER_QUESTION_CHARS = 1_000;
export const ANSWER_FIELD_ID_CHARS = 200;
export const ANSWER_POSTING_CHARS = 20_000;
/** The posting's description a run keeps: as much as the task reads (its ANSWER_DESCRIPTION_CHARS). */
export const ANSWER_POSTING_KEPT_CHARS = 6_000;
/** Drafting runs a day, whatever the AI source: a guard for the shared tailoring queue. */
export const ANSWER_DRAFTS_PER_DAY = 50;

export const answerDraftQuestion = z.strictObject({
  /**
   * The form field's ID: the draft comes back by it, and the extension fills that field. As the
   * page has it (never trimmed: a changed ID would miss its field).
   */
  id: z.string().min(1).max(ANSWER_FIELD_ID_CHARS),
  question: z.string().trim().min(1).max(ANSWER_QUESTION_CHARS),
  /** The field's own limit, when the form shows one. */
  maxChars: z.number().int().min(1).max(100_000).optional(),
});
export type AnswerDraftQuestion = z.infer<typeof answerDraftQuestion>;

export const createAnswerDraftsInput = (allowTestProvider: boolean) =>
  z.strictObject({
    /** The job's ID as the extension computes it (`jobIdFor`): in the list or not. */
    jobId,
    /** The posting as the page shows it: used when the job isn't in the person's list. */
    posting: z.strictObject({
      companyKey: z.string().trim().min(1).max(300),
      companyName: z.string().trim().min(1).max(200),
      title: z.string().trim().min(1).max(300),
      description: z.string().trim().min(1).max(ANSWER_POSTING_CHARS),
    }),
    questions: z
      .array(answerDraftQuestion)
      .min(1)
      .max(ANSWER_DRAFT_QUESTIONS_MAX)
      // Each field once: drafts come back by its ID.
      .refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, {
        message: 'Each question once (by its ID)',
      }),
    /** Default: the user's AI setting. `none` is refused: drafting needs a model. */
    aiSource: aiSource(allowTestProvider).optional(),
  });

/** Why a drafting run could not give answers (the tailoring errors, worded for answers). */
export const ANSWER_DRAFT_ERRORS: Record<TailoringError, string> = {
  ...TAILORING_ERRORS,
  no_jobs: 'There was no job to draft answers for.',
  no_company: 'We could not find this company’s name, so no answers were drafted.',
  no_honest_draft:
    'No answer could be drafted honestly from your résumé, so none was kept. Answer these yourself.',
};
