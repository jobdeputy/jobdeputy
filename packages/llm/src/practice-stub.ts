import { CHAT_STUB_PAUSE_MS } from './chat-stub.js';
import type { ModelSource } from './models.js';
import type { PracticeStep } from './practice-prompt.js';
import { StubModel } from './stub-model.js';

/** What the pretend provider answers to each step: fixed, in the shape a real model is asked for. */
export const PRACTICE_STUB_TEXT: Record<PracticeStep, string> = {
  questions: `did: Tell me about a time when you fixed something slow.
would: What would you do first if a release failed for some customers?
gap: This job asks for a tool your résumé doesn't show. How would you learn it?
did: Tell me about a disagreement with a teammate.
would: Where would you start in a project with no tests?
did: What work are you most proud of?`,
  feedback: `[worked]
You said what you did, in order.
[stronger]
Say how it ended.
[job]
The posting asks for ownership, so say who decided.`,
  summary: `[well]
- You say what you did yourself.
[work]
- Finish each story with how it ended.`,
};

/**
 * Dev stacks only (never prod): the pretend `stub` provider (T08b2) in interview practice (#1213),
 * so an integration test drives every step without calling a provider.
 */
export function stubPracticeSource(modelId: string, step: PracticeStep): ModelSource {
  return {
    keySource: 'own',
    provider: 'stub',
    modelId,
    create: () =>
      new StubModel(() => ({ text: PRACTICE_STUB_TEXT[step], pauseMs: CHAT_STUB_PAUSE_MS / 10 })),
  };
}
