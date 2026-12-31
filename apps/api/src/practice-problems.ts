import type { CallCount } from '@jobdeputy/db';
import type { ChatFailure } from '@jobdeputy/llm';
import { AI_KEY_ERRORS, type HttpResponse, problem } from '@jobdeputy/shared';
import { PRACTICE_STEPS, PRACTICE_STEPS_PER_MINUTE } from '@jobdeputy/shared/practice';
import type { ChatKeyProblem } from './chat-problems.js';

/**
 * #1213 (decision 0038): what interview practice says when it can't go on. Each has a `code` of its
 * own (docs/flows/practice.md). Never the key, an answer or a provider's own words.
 */

const WHERE = 'in Settings, under AI model';

/** 422: asking again changes nothing until the person changes their key or agrees. */
export function practiceKeyProblem(found: ChatKeyProblem, requestId: string): HttpResponse {
  const refuse = (title: string, code: string, detail: string) =>
    problem(422, title, { detail, code, requestId });
  switch (found.why) {
    case 'none':
      return refuse(
        'Practice needs your own AI key',
        'practice-needs-own-key',
        `Interview practice works with your own OpenAI or Anthropic key. Add one and choose it ${WHERE}.`,
      );
    case 'checking':
      return refuse(
        'Your key is being checked',
        'practice-key-checking',
        `Your key is still being checked. Try again in a minute. If it takes longer, check it again ${WHERE}.`,
      );
    case 'invalid':
      return refuse(
        'Your key does not work',
        'practice-key-invalid',
        `${found.reason ? `${AI_KEY_ERRORS[found.reason]} ` : ''}Check or replace your key ${WHERE}.`,
      );
    case 'no-agreement':
      return refuse(
        'Practice needs your agreement',
        'practice-needs-agreement',
        'To ask questions and give feedback, interview practice sends the job’s posting, your résumé, your confirmed skills and your answers to your AI provider with your key. Agree to that first.',
      );
  }
}

/** `no-answer`: the model wrote nothing that fits the step. */
export type PracticeFailure = ChatFailure | 'no-answer';

const FAILURES: Record<
  PracticeFailure | 'failed',
  { status: number; title: string; code: string; say: string }
> = {
  rejected: {
    status: 422,
    title: 'Your key was rejected',
    code: 'practice-key-rejected',
    say: `Your provider rejected your key. Check or replace it ${WHERE}.`,
  },
  'model-not-found': {
    status: 422,
    title: 'Your model was not found',
    code: 'practice-model-not-found',
    say: `Your key can't use the model you chose: it has no access to it, the name is wrong, or the provider has retired it. Change it ${WHERE}.`,
  },
  'no-credit': {
    status: 422,
    title: 'No credit left',
    code: 'practice-no-credit',
    say: 'Your key has no credit or quota left with your provider. Add some there, then try again.',
  },
  'model-refused': {
    status: 422,
    title: 'Your model refused the request',
    code: 'practice-model-refused',
    say: `Your provider refused the request for this model. Try another model ${WHERE}.`,
  },
  'no-tool-use': {
    status: 422,
    title: 'This model does not work with practice',
    code: 'practice-model-unsupported',
    say: `Interview practice can't use this model. Choose another one ${WHERE}.`,
  },
  busy: {
    status: 503,
    title: 'Your provider is busy',
    code: 'practice-busy',
    say: 'Your provider asks to slow down. Try again in a minute.',
  },
  'too-long': {
    status: 422,
    title: 'Too long for your model',
    code: 'practice-too-long',
    say: `The posting and your résumé are longer than your model can read. Choose another model ${WHERE}.`,
  },
  unavailable: {
    status: 503,
    title: 'Your provider did not answer',
    code: 'practice-unavailable',
    say: "Your provider couldn't finish the answer. Try again in a moment.",
  },
  'no-answer': {
    status: 502,
    title: 'No usable answer',
    code: 'practice-no-answer',
    say: `Your model gave no answer we could show. Try again, or choose another model ${WHERE}.`,
  },
  failed: {
    status: 500,
    title: 'Practice stopped',
    code: 'practice-failed',
    say: 'Something went wrong on our side. Please try again.',
  },
};

export function practiceFailureProblem(
  reason: PracticeFailure | 'failed',
  requestId: string,
): HttpResponse {
  const { status, title, code, say } = FAILURES[reason];
  return problem(status, title, { detail: say, code, requestId });
}

/** 429 with when to go on. */
export function tooMuchPractice(
  count: Extract<CallCount, { ok: false }>,
  perDay: number,
  seconds: number,
  requestId: string,
): HttpResponse {
  const whole = Math.max(1, Math.floor(perDay / PRACTICE_STEPS));
  return count.limit === 'calls_per_day'
    ? problem(429, 'Daily practice limit reached', {
        detail: `You've used today's interview practice, about ${whole} whole ${whole === 1 ? 'practice' : 'practices'}. You can practise more after ${count.resetAt}.`,
        code: 'practice-daily-limit',
        resetAt: count.resetAt,
        requestId,
      })
    : problem(429, 'One moment', {
        detail: `Practice takes ${PRACTICE_STEPS_PER_MINUTE} steps a minute. Try again in ${seconds} seconds.`,
        code: 'practice-minute-limit',
        retryAfter: seconds,
        requestId,
      });
}
