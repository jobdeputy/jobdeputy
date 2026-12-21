import { TermIndex } from '@jobdeputy/shared';
import { z } from 'zod';
import {
  claimable,
  claimIssues,
  GREETING_WORD,
  type LetterContext,
  type LetterIssue,
} from '../letter-checks.js';
import type { ModelSource } from '../models.js';
import { dataBlock } from '../prompt.js';
import { evidenceText, plainText } from '../resume-checks.js';
import { defineTask, runTask, type TaskResult } from '../task.js';
import { resumePromptText, splitByEvidence } from './tailor-resume.js';

// #160: the person's own answers to an application form's open questions ("Why do you want to
// work here?"), drafted on their click for them to check and edit. Written only from their
// résumé, confirmed skills and the job, checked like a cover letter (letter-checks.ts
// `claimIssues`); 1 call plus at most 2 repairs of the answers that failed (decision 0002).

/** Calls per run (decision 0002): the drafts, then at most two repairs. */
export const ANSWER_DRAFTS_MAX_ITERATIONS = 3;
/**
 * Questions one run drafts (a form's open questions, beyond the ones saved answers fill): at
 * ANSWER_MAX_CHARS each, they fit one call's output (maxTokens, with the JSON around them).
 */
export const ANSWER_QUESTIONS_MAX = 6;
/** Characters of the job's description sent to the model (as job-keywords). */
export const ANSWER_DESCRIPTION_CHARS = 6_000;
/** The longest answer, whatever the form allows. */
export const ANSWER_MAX_CHARS = 1_500;
/** Saved answers sent as examples of the person's own voice. */
export const VOICE_MAX = 5;

/** Partial reasons that end the run rather than trying again. */
const STOPPING = new Set(['cancelled', 'timeout', 'output-limit']);

export interface DraftQuestion {
  /** The form field's ID: drafts come back by it. */
  id: string;
  question: string;
  /** The field's own limit, when the form shows one. */
  maxChars?: number;
}

export interface AnswerDraftsInput extends LetterContext {
  questions: DraftQuestion[];
  /** The person's own saved answers (#119), for their voice only, never their facts. */
  voice: { question: string; answer: string }[];
  /** A repair: the previous drafts of the questions still failing, and what was wrong. */
  repair?: { drafts: Record<string, string>; fixes: Record<string, string[]> };
}

export const answerDraftsOutput = z
  .object({
    answers: z
      .array(
        z
          .object({
            id: z.string().min(1).max(200),
            // Null, left out or empty (as models write it): the material doesn't show enough to
            // answer honestly. A long answer is the checks' to send back, never a reason to
            // refuse the whole reply.
            answer: z.preprocess(
              (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
              z.string().trim().max(3_000).nullish(),
            ),
          })
          .strict(),
      )
      // Room for a question answered twice (the first is kept), never a reason to refuse.
      .max(ANSWER_QUESTIONS_MAX * 2),
  })
  .strict();

export type AnswerDraftsOutput = z.infer<typeof answerDraftsOutput>;

/** An answer's own limit: the form's, else ANSWER_MAX_CHARS. */
const hasLimit = (q: DraftQuestion) => Number.isInteger(q.maxChars) && (q.maxChars ?? 0) > 0;
const limitOf = (q: DraftQuestion) =>
  hasLimit(q) ? Math.min(q.maxChars ?? ANSWER_MAX_CHARS, ANSWER_MAX_CHARS) : ANSWER_MAX_CHARS;

export const answerDraftsTask = defineTask<AnswerDraftsInput, AnswerDraftsOutput>({
  name: 'answer-drafts',
  version: 1,
  system: `You draft a person's answers to the open questions on a job application form, from their résumé, keeping every word true. The person will check and edit every answer before sending it.
Return one answer per question, by the question's id, in the person's own voice: first person, plain, specific.
Rules:
- Use only what the résumé and the confirmed skills show: their own employers, titles, schools, tools and numbers. Never invent employers, schools, titles, tools, achievements, or numbers.
- A question about why they want this job or this company is always answerable: say how their own experience fits what the job's description asks for, naming the company.
- Any other question the résumé does not show enough to answer honestly: answer null for it. Never fill a gap with something general or made up.
- Say about the company only what the job's description says; never praise it with claims of your own.
- Never write a "never claim" keyword at all, not even as something to learn.
- Never add qualities, impact, or scale the résumé does not state (for example "expert", "scalable", "robust").
- Keep within each question's limit (characters). Without one, write 60 to 180 words; a question asking for one fact (a number, a name, yes or no) gets a short answer.
- Never take a tool, name, or number from the question as the person's own: the question is the employer's. Answer from the résumé, and leave out what it doesn't show.
- The examples of the person's own answers show how they write, never facts to reuse.
- No placeholders such as [Company]. No links, emails, or phone numbers. No greeting or sign-off.
- Plain text only: no Markdown, headings, or bullet points.`,
  schema: answerDraftsOutput,
  limits: { maxTokens: 4_000, totalTokens: 40_000, timeoutMs: 120_000 },
  prompt: (input) => {
    const { company, resume, evidence, job, questions, voice, repair } = input;
    return [
      dataBlock('company', company),
      dataBlock(
        'job',
        [
          `title: ${job.title}`,
          `never claim: ${neverClaim(input).join('; ') || 'none'}`,
          `description: ${job.description.slice(0, ANSWER_DESCRIPTION_CHARS)}`,
        ].join('\n'),
      ),
      dataBlock('resume', resumePromptText(resume)),
      dataBlock('confirmed_skills', evidence.join('; ') || 'none'),
      ...(voice.length > 0
        ? [
            dataBlock(
              'their_own_answers',
              voice
                .slice(0, VOICE_MAX)
                .map((v) => `Q: ${v.question}\nA: ${v.answer}`)
                .join('\n\n'),
            ),
          ]
        : []),
      dataBlock(
        'questions',
        JSON.stringify(
          questions.map((q) => ({
            id: q.id,
            question: q.question,
            // The form's own limit only: without one, the system prompt's 60 to 180 words.
            ...(hasLimit(q) ? { limit: limitOf(q) } : {}),
          })),
        ),
      ),
      ...(repair
        ? [
            // In the output's own shape, so the reply keeps it ({"answers": [{id, answer}]}).
            dataBlock(
              'previous_drafts',
              JSON.stringify({
                answers: Object.entries(repair.drafts).map(([id, answer]) => ({ id, answer })),
              }),
            ),
            dataBlock(
              'fixes',
              Object.entries(repair.fixes)
                .map(([id, fixes]) => `${id}:\n${fixes.map((f) => `- ${f}`).join('\n')}`)
                .join('\n'),
            ),
            'Answer every question in questions. Those with a previous draft above: fix every item in fixes and keep the rest. The others: draft them. Return {"answers": [...]}, null where an honest answer is not possible.',
          ]
        : []),
      'Draft the answers to these questions.',
    ].join('\n\n');
  },
});

/** The job's keywords the checks refuse (as the cover letter's: claimable, without evidence). */
function neverClaim(context: LetterContext): string[] {
  const index = new TermIndex(evidenceText(context.resume, context.evidence));
  return splitByEvidence(claimable(context), index).unproven.map((k) => k.term);
}

/** A drafted answer as plain text, paragraph by paragraph (no Markdown, bullets or control characters). */
export function plainAnswer(answer: string): string {
  return answer
    .split(/\n\s*\n/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        // Each line's heading, bullet, or number mark goes: a list reads as sentences.
        .map((line) => plainText(line.replace(/^\s*(?:#{1,6}\s+|[-•*]\s+|\d+[.)]\s+)/, '')))
        .filter((line) => line !== '')
        .join(' '),
    )
    .filter((p) => p !== '')
    .join('\n\n');
}

/** A question asking why the person wants this job or company: always answerable. */
const ASKS_WHY =
  /\bwhy\b[^?]*\b(work|join|apply|applying|interested|this (role|job|position|company))\b|\bwhat (interests|excites|attracts|draws) you\b/i;

/** What's wrong with one drafted answer: the claims checks, a greeting, and its length. */
export function checkAnswer(
  context: LetterContext,
  question: DraftQuestion,
  answer: string,
): LetterIssue[] {
  // The question is the employer's, as the description is: its names and numbers are never
  // the person's to claim (only the résumé's, the confirmed skills' and the job's keywords).
  const issues = claimIssues(context, answer);
  if (GREETING_WORD.test(answer)) {
    issues.push({ kind: 'greeting', message: 'start with the answer itself: no greeting' });
  }
  const limit = limitOf(question);
  if (answer.length > limit) {
    issues.push({
      kind: 'length',
      message: `the answer has ${answer.length} characters: write at most ${limit}`,
    });
  }
  return issues;
}

export interface AnswerDraftsAttempt {
  iteration: number;
  result: TaskResult<AnswerDraftsOutput>;
  /** Each asked question's issues (none: it passed). */
  issues: Record<string, LetterIssue[]>;
}

export interface AnswerDraftsRun {
  /** Each question's answer: a checked draft, or null (none honest, or not enough material). */
  answers: Record<string, string | null>;
  /** ok: every question got a checked draft or an honest null; partial: some ran out of tries. */
  status: 'ok' | 'partial';
  attempts: AnswerDraftsAttempt[];
}

export interface AnswerDraftsOptions {
  /** Stores the call (usage) before the next one starts; may throw to stop the run. */
  onCall?: (attempt: AnswerDraftsAttempt) => Promise<void>;
  /** Asked before each call: false stops the run (for example, too little time left). */
  canStart?: () => boolean;
  signal?: AbortSignal;
}

/**
 * One drafting run (decision 0002): every question at once, then a repair of only the answers
 * that failed a check, at most ANSWER_DRAFTS_MAX_ITERATIONS calls. An answer that passes is kept
 * as it is; one still failing at the end is null, never an unchecked draft.
 */
export async function writeAnswerDrafts(
  input: Omit<AnswerDraftsInput, 'repair'>,
  source: ModelSource,
  options: AnswerDraftsOptions = {},
): Promise<AnswerDraftsRun> {
  // The model sees its own short IDs (q1..qN): a form's field IDs may be long, empty, or a word
  // like "constructor"; answers come back by the form's own.
  // Each form field once, by a non-empty ID (answers come back by it); the rest are dropped.
  const unique = input.questions.filter(
    (q, i, all) => q.id !== '' && all.findIndex((o) => o.id === q.id) === i,
  );
  const asked = unique.slice(0, ANSWER_QUESTIONS_MAX);
  const dropped = input.questions.filter((q) => !asked.includes(q));
  const questions = asked.map((q, i) => ({ ...q, id: `q${i + 1}` }));
  const formId = new Map(questions.map((q, i) => [q.id, asked[i]?.id ?? q.id]));
  const byId = new Map(questions.map((q) => [q.id, q]));
  const kept = new Map<string, string | null>();
  /** Each question's issues from earlier tries: a repair names them too, so none comes back. */
  const earlier = new Map<string, Set<string>>();
  const attempts: AnswerDraftsAttempt[] = [];
  let open = questions;
  let repair: AnswerDraftsInput['repair'];
  for (
    let iteration = 1;
    iteration <= ANSWER_DRAFTS_MAX_ITERATIONS && open.length > 0;
    iteration++
  ) {
    if (options.canStart && !options.canStart()) break;
    let result: TaskResult<AnswerDraftsOutput>;
    try {
      result = await runTask(
        answerDraftsTask,
        { ...input, questions: open, ...(repair ? { repair } : {}) },
        source,
        options.signal ? { signal: options.signal } : {},
      );
    } catch (error) {
      // As letters: a provider error on the first call goes to the queue; after that the run
      // ends with what it has, so a retry never repeats finished calls (decision 0002).
      if (attempts.length === 0) throw error;
      break;
    }
    const attempt: AnswerDraftsAttempt = { iteration, result, issues: Object.create(null) };
    attempts.push(attempt);
    if (result.status === 'ok') {
      const drafts: Record<string, string> = {};
      const fixes: Record<string, string[]> = {};
      const seen = new Set<string>();
      for (const { id, answer: given } of result.output.answers) {
        const question = byId.get(id);
        // Only the questions asked this time, each once; an answer already kept stays as it is.
        if (!question || !open.some((q) => q.id === id) || seen.has(id)) continue;
        seen.add(id);
        const answer = given ? plainAnswer(given) : '';
        const form = formId.get(id) ?? id;
        if (answer === '') {
          // "Why this company?" is always answerable: a missing answer is asked for again.
          if (ASKS_WHY.test(question.question)) {
            const message =
              'answer this question: say how their own experience fits what the job asks for, naming the company';
            attempt.issues[form] = [{ kind: 'unanswered', message }];
            fixes[id] = [message];
            continue;
          }
          kept.set(id, null);
          attempt.issues[form] = [];
          continue;
        }
        const issues = checkAnswer(input, question, answer);
        attempt.issues[form] = issues;
        if (issues.length === 0) kept.set(id, answer);
        else {
          drafts[id] = answer;
          const before = earlier.get(id) ?? new Set<string>();
          const now = issues.map((i) => i.message);
          fixes[id] = [
            ...now,
            ...[...before]
              .filter((m) => !now.includes(m))
              .map((m) => `keep fixed from an earlier draft: ${m}`),
          ];
          for (const m of now) before.add(m);
          earlier.set(id, before);
        }
      }
      open = open.filter((q) => !kept.has(q.id));
      repair = Object.keys(fixes).length > 0 ? { drafts, fixes } : undefined;
    }
    await options.onCall?.(attempt);
    const previous = attempts[attempts.length - 2];
    if (
      result.status === 'partial' &&
      (STOPPING.has(result.reason) || previous?.result.status === 'partial')
    )
      break;
  }
  // By the form's own IDs; never an unchecked draft: a question still open has no answer.
  const answers: Record<string, string | null> = Object.create(null);
  for (const q of questions) answers[formId.get(q.id) ?? q.id] = kept.get(q.id) ?? null;
  for (const q of dropped) if (q.id !== '' && !Object.hasOwn(answers, q.id)) answers[q.id] = null;
  return {
    answers,
    status: open.length === 0 && dropped.length === 0 ? 'ok' : 'partial',
    attempts,
  };
}
