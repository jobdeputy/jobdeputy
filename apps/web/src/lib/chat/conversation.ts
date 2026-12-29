import {
  CHAT_CONVERSATION_MAX_CHARS,
  CHAT_MAX_EXCHANGES,
  CHAT_NOTICES,
  type ChatChange,
  type ChatEvent,
  type ChatTurn,
  chatChange,
  webAddress,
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

/** Why a card's change was not made, for the words that say so (words.ts). */
export const CARD_PROBLEMS = [
  'cooling-down',
  'full',
  'unsure',
  'offline',
  'signed-out',
  'forbidden',
  'failed',
] as const;
export type CardProblem = (typeof CARD_PROBLEMS)[number];

/**
 * A change the model suggested, and what became of it: `open` until the person chooses; `making`
 * while it is saved; then `done`, `dismissed`, `changed` (what it would change is not as it was) or
 * `refused`, which can be tried again.
 */
export interface ChatCard {
  change: ChatChange;
  state: 'open' | 'making' | 'done' | 'dismissed' | 'changed' | 'refused';
  problem?: CardProblem;
}
const CARD_STATES: readonly unknown[] = [
  'open',
  'making',
  'done',
  'dismissed',
  'changed',
  'refused',
] satisfies ChatCard['state'][];

export interface Exchange {
  id: number;
  message: string;
  /** What has arrived of it. */
  answer: string;
  state: 'answering' | 'done' | 'stopped' | 'failed';
  notices: ChatNotice[];
  /** Of a failed one; of a `done` one, why asking it again gave nothing (its answer stays, #1217). */
  problem?: ChatProblem;
  /** The addresses of jobs its lookups gave: all it may link to beside the app's own pages. */
  links?: string[];
  cards?: ChatCard[];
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

/** The cards kept, each checked as one from the endpoint is: any other is dropped. */
function cardsOf(kept: unknown): ChatCard[] {
  if (!Array.isArray(kept)) return [];
  return kept.flatMap((each: Partial<Record<keyof ChatCard, unknown>> | null): ChatCard[] => {
    const change = chatChange.safeParse(each?.change).data;
    if (!change || !CARD_STATES.includes(each?.state)) return [];
    const state = each?.state as ChatCard['state'];
    // The page was reloaded under it: saved or not, a new press reads what is saved first.
    if (state === 'making') return [{ change, state: 'open' }];
    const problem = CARD_PROBLEMS.find((known) => known === each?.problem);
    return [{ change, state, ...(problem ? { problem } : {}) }];
  });
}

const linksOf = (kept: unknown): string[] =>
  Array.isArray(kept)
    ? kept.flatMap((each) => (typeof each === 'string' ? (webAddress(each) ?? []) : []))
    : [];

/** The conversation this tab holds for the person; none when there is none that reads. */
export function loadConversation(userId: string): Exchange[] {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(conversationKey(userId)) ?? '[]');
    if (!Array.isArray(kept) || !kept.every(isExchange)) return [];
    // An answer the page was reloaded under: what had arrived stays, and it can be asked again.
    return kept.map(({ links, cards, ...each }) => ({
      ...each,
      ...(links ? { links: linksOf(links) } : {}),
      ...(cards ? { cards: cardsOf(cards) } : {}),
      ...(each.state === 'answering' ? { state: 'failed', problem: { code: 'cut-off' } } : {}),
    }));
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
