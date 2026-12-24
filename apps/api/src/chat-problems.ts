import type { ChatFailure } from '@jobdeputy/llm';
import { AI_KEY_ERRORS, type AiKeyError, type HttpResponse, problem } from '@jobdeputy/shared';

/**
 * #857 (decision 0036): what the in-app chat says when the person's own key can't answer. Each has
 * a `code` of its own (docs/flows/chat.md). Never the key, the message or a provider's own words.
 */

/** Why there is no key to answer with, before anything runs. */
export type ChatKeyProblem =
  /** They chose JobDeputy's free model, or no AI (or nothing yet), or their key is gone. */
  | { why: 'none' }
  /** Saved, and its check hasn't ended. */
  | { why: 'checking' }
  /** Its last check failed. */
  | { why: 'invalid'; reason?: AiKeyError }
  /** It works, and the person hasn't agreed to the chat using it (`chatConsentAt`). */
  | { why: 'no-agreement' };

const WHERE = 'in Settings, under AI model';

/** The refusal, 422: sending the message again changes nothing until the person changes their key or agrees. */
export function chatKeyProblem(found: ChatKeyProblem, requestId: string): HttpResponse {
  switch (found.why) {
    case 'none':
      return problem(422, 'The chat needs your own AI key', {
        detail: `The chat works with your own OpenAI or Anthropic key. Add one and choose it ${WHERE}.`,
        code: 'chat-needs-own-key',
        requestId,
      });
    case 'checking':
      return problem(422, 'Your key is being checked', {
        detail: `Your key is still being checked. Try again in a minute. If it takes longer, check it again ${WHERE}.`,
        code: 'chat-key-checking',
        requestId,
      });
    case 'invalid':
      return problem(422, 'Your key does not work', {
        detail: `${found.reason ? `${AI_KEY_ERRORS[found.reason]} ` : ''}Check or replace your key ${WHERE}.`,
        code: 'chat-key-invalid',
        requestId,
      });
    case 'no-agreement':
      return problem(422, 'The chat needs your agreement', {
        detail:
          'To answer you, the chat sends your messages, and what it looks up (your profile, jobs, résumés and applications), to your AI provider with your key. Agree to that first.',
        code: 'chat-needs-agreement',
        requestId,
      });
  }
}

/** What each failure of `runChat` says. `status` is as the API would answer it: the stream is a 200. */
const FAILURES: Record<ChatFailure, { status: number; title: string; code: string; say: string }> =
  {
    rejected: {
      status: 422,
      title: 'Your key was rejected',
      code: 'chat-key-rejected',
      say: `Your provider rejected your key. Check or replace it ${WHERE}.`,
    },
    'model-not-found': {
      status: 422,
      title: 'Your model was not found',
      code: 'chat-model-not-found',
      say: `Your key can't use the model you chose: it has no access to it, the name is wrong, or the provider has retired it. Change it ${WHERE}.`,
    },
    'no-credit': {
      status: 422,
      title: 'No credit left',
      code: 'chat-no-credit',
      say: 'Your key has no credit or quota left with your provider. Add some there, then send your message again.',
    },
    'model-refused': {
      status: 422,
      title: 'Your model refused the request',
      code: 'chat-model-refused',
      say: `Your provider refused the request for this model. Try another model ${WHERE}.`,
    },
    'no-tool-use': {
      status: 422,
      title: 'This model does not work with the chat',
      code: 'chat-no-tool-use',
      say: `This model can't look things up in JobDeputy, which the chat needs. Choose another model ${WHERE}.`,
    },
    busy: {
      status: 503,
      title: 'Your provider is busy',
      code: 'chat-busy',
      say: 'Your provider asks to slow down. Send your message again in a minute.',
    },
    'too-long': {
      status: 422,
      title: 'Too long for your model',
      code: 'chat-too-long',
      say: 'This conversation is longer than your model can read. Start a new one, or ask something shorter.',
    },
    unavailable: {
      status: 503,
      title: 'Your provider did not answer',
      code: 'chat-unavailable',
      say: "Your provider couldn't finish the answer. Send your message again in a moment.",
    },
  };

export function chatFailureProblem(reason: ChatFailure, requestId: string): HttpResponse {
  const { status, title, code, say } = FAILURES[reason];
  return problem(status, title, { detail: say, code, requestId });
}
