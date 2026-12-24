import { nextUtcMidnight } from '@jobdeputy/shared/crawl';
import { MAX_ROLES } from '@jobdeputy/shared/profile';
import { waitText } from '@/components/setup/parts.tsx';
import { copy, fill } from '@/copy/index.ts';
import { companyName } from '@/lib/api/jobs.ts';
import type { ChatCard, ChatProblem } from '@/lib/chat/conversation.ts';

/** The one thing to do about a problem: again, the key's page, the sign-in, or nothing for now. */
export type ChatStep = 'retry' | 'key' | 'sign-in' | 'none';

const STEPS: Readonly<Record<string, ChatStep>> = {
  'chat-needs-own-key': 'key',
  'chat-key-invalid': 'key',
  'chat-key-rejected': 'key',
  'chat-model-not-found': 'key',
  'chat-model-refused': 'key',
  'chat-no-tool-use': 'key',
  'chat-daily-limit': 'none',
  // Asked again it would be refused again.
  'chat-too-long': 'none',
  invalid: 'none',
  'account-deleted': 'none',
  'signed-out': 'sign-in',
};

/**
 * What the chat says of a problem, in the web's own words, and the step that goes with it. A code
 * it doesn't know gets one general sentence: never the endpoint's text, nor a provider's.
 */
export function problemWords(
  { code, until }: ChatProblem,
  now = Date.now(),
): { words: string; step: ChatStep } {
  const text: Readonly<Record<string, string>> = copy.chat.problems;
  const at = until === undefined ? Number.NaN : Date.parse(until);
  const known = Object.hasOwn(text, code) ? code : 'unknown';
  const step = STEPS[known] ?? 'retry';
  if (code === 'chat-minute-limit') {
    const seconds = Math.ceil((at - now) / 1000);
    return {
      words:
        seconds > 0
          ? fill(copy.chat.problems[code], { wait: waitText(seconds) })
          : copy.chat.problems['chat-minute-limit-now'],
      step,
    };
  }
  if (code === 'chat-daily-limit') {
    // Midnight UTC, as the clock here says it.
    const time = new Date(
      Number.isNaN(at) ? nextUtcMidnight(new Date(now)) : at,
    ).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    // A conversation kept past it: the day has begun again.
    if (at <= now) return { words: copy.chat.problems.unknown, step: 'retry' };
    return { words: fill(copy.chat.problems[code], { time }), step };
  }
  return { words: text[known] ?? copy.chat.problems.unknown, step };
}

/** What became of a card, in the words the app's own pages use where they refuse the same save. */
export function cardWords({ change, state, problem = 'failed' }: ChatCard): string {
  const text = copy.chat.card;
  if (state === 'open' || state === 'making') return '';
  if (state !== 'refused') return text[state];
  const errors = copy.setUp.errors;
  switch (problem) {
    case 'cooling-down':
      return copy.matchesPage.apply.coolingRefused;
    case 'full':
      return fill(copy.setUp.roles.full, { max: String(MAX_ROLES) });
    case 'unsure':
      return errors.unknownOutcome;
    case 'signed-out':
      return errors.signedOut;
    case 'forbidden':
      return errors.accountClosed;
    default: {
      if (change.kind !== 'stage')
        return problem === 'offline' ? errors.saveFailed : errors.tryLater;
      const words = copy.applicationsPage.stage[problem];
      return fill(words, { title: change.title, company: companyName(change) });
    }
  }
}
