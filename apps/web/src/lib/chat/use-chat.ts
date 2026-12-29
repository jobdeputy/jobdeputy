import { type ChatEvent, webAddress } from '@jobdeputy/shared/chat';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@/lib/api/index.ts';
import { useAuth } from '@/lib/auth/index.ts';
import {
  type ChatCard,
  type ChatProblem,
  type Exchange,
  loadConversation,
  saveConversation,
  turnsToSend,
} from './conversation.ts';
import { makeChange } from './make-change.ts';
import { type ChatEndpoint, ChatFailed, sendMessage } from './stream.ts';

/**
 * An answer still going after this has lost its end: the endpoint stops at 55 seconds, whatever the
 * model does (docs/flows/chat.md, Limits).
 */
export const ANSWER_LIMIT_MS = 75_000;

export interface ChatState {
  exchanges: readonly Exchange[];
  /** An answer is on its way: one at a time. */
  answering: boolean;
  send: (message: string) => void;
  /** Ends the answer on its way; what has arrived stays. */
  stop: () => void;
  /** Asks the last message again, in place of its answer (never one with a card: it may be made). */
  retry: () => void;
  /** New conversation: this one is forgotten. */
  clear: () => void;
  /** The person's press on a card: makes its change, once. By its exchange and its place in it. */
  confirm: (exchange: number, card: number) => void;
  /** Puts a card away: nothing is changed. */
  dismiss: (exchange: number, card: number) => void;
}

const withoutProblem = ({ problem: _, ...each }: Exchange): Exchange => each;

/** What an event adds to an exchange; nothing for the others. */
function added(exchange: Exchange, event: ChatEvent): Partial<Exchange> {
  const { answer, notices, links = [], cards = [] } = exchange;
  if (event.type === 'text') return { answer: answer + event.text };
  if (event.type === 'notice' && !notices.includes(event.notice)) {
    return { notices: [...notices, event.notice] };
  }
  if (event.type === 'links') {
    return { links: [...new Set([...links, ...event.links.flatMap((l) => webAddress(l) ?? [])])] };
  }
  if (event.type === 'change') {
    return { cards: [...cards, { change: event.change, state: 'open' }] };
  }
  return {};
}

/**
 * #857: the open conversation of one person: kept in the tab as it goes, sent within the contract's
 * limits, its answers read as they arrive. `onEnd` hears how each answer ended, `onCard` what became
 * of a card the person chose on.
 */
export function useChat(
  endpoint: ChatEndpoint,
  userId: string,
  onEnd: (exchange: Exchange) => void,
  onCard: (card: ChatCard) => void,
): ChatState {
  const auth = useAuth();
  const api = useApi();
  const queries = useQueryClient();
  const [exchanges, setExchanges] = useState(() => loadConversation(userId));
  // The newest, for work that outlives a render. Saved in the same step as it changes, never in an
  // effect: one still waiting at sign-out would keep the conversation again after it was forgotten.
  const current = useRef(exchanges);
  const running = useRef<AbortController | null>(null);
  /** The whole answer being asked again: back in its place if nothing comes instead of it. */
  const replaced = useRef<Exchange | undefined>(undefined);
  const ended = useRef(onEnd);
  const chosen = useRef(onCard);
  useEffect(() => {
    ended.current = onEnd;
    chosen.current = onCard;
  });
  // Whether this is still on the screen: a change that ends after the person signed out must not
  // keep their conversation again.
  const here = useRef(true);

  const update = useCallback(
    (next: Exchange[]) => {
      current.current = next;
      saveConversation(userId, next);
      setExchanges(next);
    },
    [userId],
  );

  // Gone from the screen (signed out, another account): nothing more is read or kept.
  useEffect(() => {
    // Set on every mount: React's development check mounts, unmounts and mounts again.
    here.current = true;
    return () => {
      here.current = false;
      running.current?.abort();
      running.current = null;
    };
  }, []);

  const ask = useCallback(
    async (before: Exchange[], message: string, again?: Exchange) => {
      replaced.current = again;
      const control = new AbortController();
      running.current = control;
      const { turns, older } = turnsToSend(before);
      // Said once, where it first happens.
      const said = before.some((each) => each.notices.includes('older_dropped'));
      const id = (before.at(-1)?.id ?? 0) + 1;
      const asked: Exchange = {
        id,
        message,
        answer: '',
        state: 'answering',
        notices: older && !said ? ['older_dropped'] : [],
      };
      // As it is now: a card, here or further up, may have changed since the last event.
      const exchange = () => current.current.find((each) => each.id === id) ?? asked;
      const change = (part: Partial<Exchange>) => {
        // Stopped, cleared or signed out meanwhile: no longer this answer's to change.
        if (running.current !== control) return;
        update(current.current.map((each) => (each.id === id ? { ...each, ...part } : each)));
      };
      const end = (part: Pick<Exchange, 'state'> & { problem?: ChatProblem }) => {
        if (running.current !== control) return;
        const old = replaced.current;
        const kept = part.state === 'failed' && exchange().answer.trim() === '' ? old : undefined;
        if (kept) {
          const back = { ...kept, ...(part.problem ? { problem: part.problem } : {}) };
          update(current.current.map((each) => (each.id === id ? back : each)));
        } else change(part);
        replaced.current = undefined;
        running.current = null;
        ended.current(kept ? { ...exchange(), state: 'failed' } : exchange());
      };
      update([...before, asked]);
      const limit = setTimeout(() => {
        end({ state: 'failed', problem: { code: 'cut-off' } });
        control.abort();
      }, ANSWER_LIMIT_MS);
      try {
        const events = sendMessage(endpoint, {
          accessToken: () => auth.accessToken(),
          message,
          conversation: turns,
          signal: control.signal,
        });
        for await (const event of events) {
          change(added(exchange(), event));
        }
        // A model can spend its whole answer thinking (0036, Open): said, never an empty answer.
        // A card alone is one.
        const { answer, cards = [] } = exchange();
        if (answer.trim() === '' && cards.length === 0)
          end({ state: 'failed', problem: { code: 'empty' } });
        else end({ state: 'done' });
      } catch (error) {
        const problem = error instanceof ChatFailed ? error.problem : { code: 'unknown' };
        end({ state: 'failed', problem });
      } finally {
        clearTimeout(limit);
      }
    },
    [auth, endpoint, update],
  );

  const send = useCallback(
    (message: string) => {
      const text = message.trim();
      if (running.current || text === '') return;
      // What went wrong asking an earlier one again is over.
      void ask(
        current.current.map((each) => (each.state === 'done' ? withoutProblem(each) : each)),
        text,
      );
    },
    [ask],
  );
  const retry = useCallback(() => {
    const last = current.current.at(-1);
    const again = last?.state === 'failed' || (last?.state === 'done' && !last.cards?.length);
    if (running.current || !last || !again) return;
    const whole = last.state === 'done' ? last : undefined;
    void ask(current.current.slice(0, -1), last.message, whole && withoutProblem(whole));
  }, [ask]);
  const stop = useCallback(() => {
    const control = running.current;
    const last = current.current.at(-1);
    if (!control || !last) return;
    running.current = null;
    control.abort();
    const old = last.answer.trim() === '' ? replaced.current : undefined;
    replaced.current = undefined;
    if (old) {
      update([...current.current.slice(0, -1), old]);
      ended.current({ ...old, state: 'stopped' });
      return;
    }
    const stopped: Exchange = { ...last, state: 'stopped' };
    update([...current.current.slice(0, -1), stopped]);
    ended.current(stopped);
  }, [update]);
  const clear = useCallback(() => {
    running.current?.abort();
    running.current = null;
    update([]);
  }, [update]);

  const setCard = useCallback(
    (exchange: number, at: number, card: ChatCard) => {
      update(
        current.current.map((each) =>
          each.id === exchange && each.cards?.[at]
            ? { ...each, cards: each.cards.with(at, card) }
            : each,
        ),
      );
    },
    [update],
  );
  /** The card, while it can still be chosen on: never once it is being made, done or put away. */
  const choosable = useCallback((exchange: number, at: number) => {
    const card = current.current.find((each) => each.id === exchange)?.cards?.[at];
    return card && (card.state === 'open' || card.state === 'refused') ? card : undefined;
  }, []);
  const confirm = useCallback(
    async (exchange: number, at: number) => {
      const card = choosable(exchange, at);
      if (!card) return;
      const { change } = card;
      // At once, so a second press finds it no longer open.
      setCard(exchange, at, { change, state: 'making' });
      const wanted = () => here.current;
      const result: ChatCard = {
        change,
        ...(await makeChange({ api, queries, wanted }, change)),
      };
      // The conversation may be a new one meanwhile, with another card in this place.
      const now = current.current.find((each) => each.id === exchange)?.cards?.[at];
      if (!here.current || now?.change !== change) return;
      setCard(exchange, at, result);
      chosen.current(result);
    },
    [api, queries, choosable, setCard],
  );
  const dismiss = useCallback(
    (exchange: number, at: number) => {
      const card = choosable(exchange, at);
      if (!card) return;
      const put: ChatCard = { change: card.change, state: 'dismissed' };
      setCard(exchange, at, put);
      chosen.current(put);
    },
    [choosable, setCard],
  );

  return {
    confirm: (exchange, at) => void confirm(exchange, at),
    dismiss,
    exchanges,
    answering: exchanges.at(-1)?.state === 'answering',
    send,
    stop,
    retry,
    clear,
  };
}
