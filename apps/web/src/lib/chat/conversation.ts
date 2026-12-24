import {
  CHAT_CONVERSATION_MAX_CHARS,
  CHAT_MAX_EXCHANGES,
  CHAT_NOTICES,
  type ChatEvent,
  type ChatTurn,
} from '@jobdeputy/shared/chat';
import { conversationKey } from './kept.ts';

/**
 * #857: a conversation as the panel shows it: exchanges, each a message and its answer. Only the
 * browser has it (kept.ts); `turnsToSend` is what goes with the next message.
 */

/** Why there is no whole answer: the endpoint's `code` (docs/flows/chat.md), or one of ours. */
export interface ChatProblem {
  code: string;
  /** When it may work again, where the answer says so (ISO). */
  until?: string;
}

export type ChatNotice = Extract<ChatEvent, { type: 'notice' }>['notice'];

export interface Exchange {
  id: number;
  message: string;
  /** What has arrived of it. */
  answer: string;
  state: 'answering' | 'done' | 'stopped' | 'failed';
  notices: ChatNotice[];
  problem?: ChatProblem;
}

const STATES: readonly string[] = ['answering', 'done', 'stopped', 'failed'];

/** What was kept, as it was saved: an older release may have kept another shape. */
function isExchange(value: unknown): value is Exchange {
  const each = (value ?? {}) as Partial<Record<keyof Exchange, unknown>>;
  const problem = each.problem as Partial<ChatProblem> | undefined;
  return (
    typeof each.id === 'number' &&
    typeof each.message === 'string' &&
    typeof each.answer === 'string' &&
    STATES.includes(each.state as string) &&
    Array.isArray(each.notices) &&
    each.notices.every((notice) => CHAT_NOTICES.includes(notice)) &&
    (problem === undefined || typeof problem?.code === 'string')
  );
}

/** The conversation this tab holds for the person; none when there is none that reads. */
export function loadConversation(userId: string): Exchange[] {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(conversationKey(userId)) ?? '[]');
    if (!Array.isArray(kept) || !kept.every(isExchange)) return [];
    // An answer the page was reloaded under: what had arrived stays, and it can be asked again.
    return kept.map((each) =>
      each.state === 'answering'
        ? { ...each, state: 'failed', problem: { code: 'cut-off' } }
        : each,
    );
  } catch {
    return [];
  }
}

export function saveConversation(userId: string, exchanges: readonly Exchange[]): void {
  try {
    if (exchanges.length === 0) sessionStorage.removeItem(conversationKey(userId));
    else sessionStorage.setItem(conversationKey(userId), JSON.stringify(exchanges));
  } catch {
    // Storage full or blocked: the conversation goes on, and a reload forgets it.
  }
}

/**
 * What goes with the next message: the newest exchanges that have an answer, within the contract's
 * two limits (the endpoint refuses more characters). `older`: some were left out.
 */
export function turnsToSend(exchanges: readonly Exchange[]): { turns: ChatTurn[]; older: boolean } {
  const answered = exchanges.filter((each) => each.answer.trim() !== '');
  const kept: Exchange[] = [];
  let chars = 0;
  for (const each of answered.toReversed()) {
    chars += each.message.length + each.answer.length;
    if (kept.length === CHAT_MAX_EXCHANGES || chars > CHAT_CONVERSATION_MAX_CHARS) break;
    kept.unshift(each);
  }
  return {
    turns: kept.flatMap(({ message, answer }): ChatTurn[] => [
      { role: 'user', text: message },
      { role: 'assistant', text: answer },
    ]),
    older: kept.length < answered.length,
  };
}
